/**
 * exam-plan.js — Flexibler Klausur- & Abitur-Autopilot (reine ES-Modul-Engine).
 *
 * Baustein 1 + 2 + 5 aus „Abitur-Autopilot-5-Bausteine“:
 *   - Beliebige Prüfungsziele (Klausur, Vokabeltest, Mündlich, Abitur) mit
 *     Zieldatum, optionalem Notenpunkt-Ziel, Sprache und optionalem Ordner-Fokus.
 *   - Berechnet daysLeft, tägliches Soll-Pensum in Minuten und einen
 *     Prüfungs-Readiness-Score (0–100 %) mit Ampelstatus (green/yellow/red)
 *     aus offenen FSRS-Karten (gefiltert nach targetFolderIds) + Grammatik-
 *     Baustellen (grammar-tracker.js) + learner-profile.js.
 *   - 1-Klick-Tages-Autopilot (3-Schritte-Etappe) auf Basis von sweet-spot.js.
 *   - 3-Minuten-Notfallmodus (createEmergencySprint) & Wochenrückblick
 *     (computeWeeklyReview).
 *
 * Kein DOM, kein Netzwerk im Kern. Persistenz ausschließlich über den NEUEN
 * localStorage-Key `vocabeln_exam_plan_v1` (bestehende Keys bleiben unberührt).
 */

import { computeGrammarHealth, extractActiveBaustellen } from './learner-profile.js';
import { getFocusRule } from './grammar-tracker.js';
import { selectSweetSpotDailyPackage } from './sweet-spot.js';

export const EXAM_PLAN_KEY = 'vocabeln_exam_plan_v1';

export const EXAM_TYPES = Object.freeze(['klausur', 'vokabeltest', 'muendlich', 'abitur']);
export const DEFAULT_EXAM_TYPE = 'klausur';

export const EXAM_TYPE_LABELS = Object.freeze({
  klausur: 'Klausur',
  vokabeltest: 'Vokabeltest',
  muendlich: 'Mündlich',
  abitur: 'Abitur',
});

export const READINESS_GREEN_THRESHOLD = 78;
export const READINESS_YELLOW_THRESHOLD = 50;

const PROMPT_TYPE_BY_EXAM = {
  abitur: 'comment',
  klausur: 'comment',
  muendlich: 'monolog',
  vokabeltest: 'diktat',
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function clamp01(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function clampInt(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toDateOnlyIso(iso) {
  const s = String(iso || '');
  return s.length >= 10 ? s.slice(0, 10) : s;
}

/* ============================ Plan-Modell ============================ */

export function createDefaultExamPlan() {
  return {
    version: 1,
    examTitle: 'Englisch Klausur Q1',
    examType: DEFAULT_EXAM_TYPE,
    examDate: '',
    targetPoints: null,
    language: 'en',
    targetFolderIds: [],
    createdAt: null,
    updatedAt: null,
  };
}

/**
 * Validiert und normalisiert einen (ggf. aus localStorage geladenen) Plan.
 * Reine Funktion — liefert immer ein vollständiges, sicheres Plan-Objekt.
 */
export function normalizeExamPlan(raw) {
  const base = createDefaultExamPlan();
  if (!raw || typeof raw !== 'object') return base;

  const out = { ...base, ...raw };
  out.version = 1;

  out.examTitle =
    typeof raw.examTitle === 'string' && raw.examTitle.trim() ? raw.examTitle.trim() : base.examTitle;

  out.examType = EXAM_TYPES.includes(raw.examType) ? raw.examType : DEFAULT_EXAM_TYPE;

  out.examDate = typeof raw.examDate === 'string' ? raw.examDate.slice(0, 10) : '';

  const tp = Number(raw.targetPoints);
  out.targetPoints =
    Number.isFinite(tp) && tp >= 0 && tp <= 15 ? Math.round(tp) : null;

  out.language =
    typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : 'en';

  out.targetFolderIds = Array.isArray(raw.targetFolderIds)
    ? raw.targetFolderIds.filter((x) => typeof x === 'string' && x).map((x) => x)
    : [];

  out.createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : null;
  out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;

  return out;
}

/* ============================ Storage ============================ */

function resolveStorage(storage) {
  if (storage) return storage;
  if (typeof globalThis !== 'undefined' && typeof globalThis.localStorage !== 'undefined') {
    return globalThis.localStorage;
  }
  return null;
}

function readJson(storage, key, fallback) {
  const s = resolveStorage(storage);
  if (!s) return fallback;
  try {
    const raw = s.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(storage, key, value) {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.setItem(key, JSON.stringify(value));
  } catch {
    /* Quota/Privacy-Modus: still ignorieren. */
  }
}

export function loadExamPlan(storage) {
  return normalizeExamPlan(readJson(storage, EXAM_PLAN_KEY, null));
}

export function saveExamPlan(plan, storage) {
  writeJson(storage, EXAM_PLAN_KEY, normalizeExamPlan(plan));
}

/* ============================ Countdown & Filter ============================ */

/**
 * Ganze Kalendertage bis zum Zieldatum (0 = heute, negativ wird auf 0 geklemmt).
 * Liefert null, wenn kein gültiges Zieldatum gesetzt ist.
 */
export function computeDaysLeft(examDate, nowIso = new Date().toISOString()) {
  const d = toDateOnlyIso(examDate);
  if (!d) return null;
  const examMs = Date.parse(`${d}T00:00:00.000Z`);
  if (Number.isNaN(examMs)) return null;
  const nowMs = Date.parse(`${toDateOnlyIso(nowIso)}T00:00:00.000Z`);
  if (Number.isNaN(nowMs)) return null;
  return Math.max(0, Math.round((examMs - nowMs) / MS_PER_DAY));
}

/**
 * Filtert Vokabeln exakt nach einer Liste von Ordner-IDs. Leere Liste = alle.
 * (Controller kann vorher die Ziel-Ordner um Nachkommen erweitern.)
 */
export function filterVocabByTargetFolders(vocab, targetFolderIds) {
  const ids = Array.isArray(targetFolderIds) ? targetFolderIds.filter(Boolean) : [];
  if (ids.length === 0) return vocab || [];
  const set = new Set(ids);
  return (vocab || []).filter((w) => w && set.has(w.folderId));
}

/* ============================ Readiness & Pensum ============================ */

/**
 * Prüfungs-Readiness (0–100) + Ampelstatus + offene-Karten-Statistik.
 * Kombiniert Vokabel-Mastery (gefiltert) mit Grammatik-Gesundheit und —
 * falls verfügbar — dem Notenpunkt-Stand aus dem Lerner-Profil.
 */
export function computeReadiness({
  plan = {},
  vocab = [],
  progress = {},
  grammarProfile = {},
  rules = [],
  learnerProfile = null,
  nowIso = new Date().toISOString(),
} = {}) {
  const scoped = filterVocabByTargetFolders(vocab, plan.targetFolderIds);
  const total = scoped.length;
  let mastered = 0;
  let learning = 0;
  for (const w of scoped) {
    const st = progress?.[w.id]?.status || 'new';
    if (st === 'mastered') mastered += 1;
    else if (st === 'learning') learning += 1;
  }
  const openCards = total - mastered;
  const masteryRatio = total ? mastered / total : 0;
  const grammarHealth = computeGrammarHealth(grammarProfile, rules);
  const activeBaustellen = extractActiveBaustellen(grammarProfile, rules, 5);

  const learnerNp = Number(learnerProfile?.profil_meta?.aktueller_stand_notenpunkte);
  const hasLearner = Number.isFinite(learnerNp);
  const learnerRatio = hasLearner ? clamp01(learnerNp / 15) : null;

  const raw = hasLearner
    ? 0.5 * masteryRatio + 0.35 * grammarHealth + 0.15 * learnerRatio
    : 0.6 * masteryRatio + 0.4 * grammarHealth;

  const score = Math.round(clamp01(raw) * 100);
  const daysLeft = computeDaysLeft(plan.examDate, nowIso);

  let trafficLight = 'red';
  if (score >= READINESS_GREEN_THRESHOLD) trafficLight = 'green';
  else if (score >= READINESS_YELLOW_THRESHOLD) trafficLight = 'yellow';

  return {
    score,
    trafficLight,
    total,
    mastered,
    learning,
    openCards,
    masteryRatio,
    grammarHealth,
    activeBaustellen,
    daysLeft,
    learnerNotenpunkte: hasLearner ? learnerNp : null,
  };
}

/**
 * Tägliches Soll-Pensum in Minuten (ganzzahlig, geklemmt).
 */
export function computeDailyMinutes({
  openCards = 0,
  daysLeft = null,
  grammarBaustellen = 0,
  minutesPerCard = 0.5,
  minutesPerRule = 4,
  minMinutes = 3,
  maxMinutes = 45,
} = {}) {
  const effectiveDays = Math.max(1, daysLeft == null ? 1 : daysLeft);
  const cardsPerDay = Math.ceil(Math.max(0, Number(openCards) || 0) / effectiveDays);
  const ruleCount = Math.min(3, Math.max(0, Number(grammarBaustellen) || 0));
  const raw = cardsPerDay * minutesPerCard + ruleCount * minutesPerRule;
  return clampInt(raw, minMinutes, maxMinutes);
}

function promptTypeFor(examType) {
  return PROMPT_TYPE_BY_EXAM[examType] || 'comment';
}

/* ============================ 1-Klick-Tages-Etappe ============================ */

/**
 * Bündelt die heutige 3-Schritte-Etappe:
 *   1. Warm-up (fällige FSRS-Karten + Fokus-Grammatik)
 *   2. Kurzer Prüfungs-/Klausur-Impuls
 *   3. Live-Drill
 * Deterministisch (kein Netzwerk, optionaler shuffleFn für Tests).
 */
export function buildDailyEtappe({
  plan = {},
  vocab = [],
  progress = {},
  grammarProfile = {},
  rules = [],
  nowIso = new Date().toISOString(),
  todayKey = toDateOnlyIso(nowIso),
  shuffleFn = null,
} = {}) {
  const targetFolderIds = Array.isArray(plan.targetFolderIds) ? plan.targetFolderIds : [];
  const scoped = filterVocabByTargetFolders(vocab, targetFolderIds);

  const readiness = computeReadiness({
    plan: { ...plan, targetFolderIds },
    vocab,
    progress,
    grammarProfile,
    rules,
    learnerProfile: null,
    nowIso,
  });

  const dailyMinutes = computeDailyMinutes({
    openCards: readiness.openCards,
    daysLeft: readiness.daysLeft,
    grammarBaustellen: readiness.activeBaustellen.length,
  });

  const focusRule = getFocusRule(grammarProfile, rules, { includeUntested: true });
  const focusRuleId = focusRule?.rule?.id || null;

  const pkg = selectSweetSpotDailyPackage({
    candidates: scoped,
    progress,
    dailyGoal: Math.max(8, Math.min(20, Math.ceil(dailyMinutes))),
    todayKey,
    nowMs: Date.parse(nowIso) || Date.now(),
    prioritizeLearning: true,
    includeExtra: true,
    shuffleFn,
  });

  const vocabIds = Array.isArray(pkg?.ids) ? pkg.ids : [];
  const warmupMinutes = Math.max(2, Math.round(dailyMinutes * 0.3));
  const examMinutes = Math.max(2, Math.round(dailyMinutes * 0.4));
  const drillMinutes = Math.max(2, dailyMinutes - warmupMinutes - examMinutes);

  const steps = [
    {
      id: 'warmup',
      label: 'Warm-up: FSRS + Fokus-Grammatik',
      minutes: warmupMinutes,
      vocabIds: vocabIds.slice(0, 6),
      grammarRuleId: focusRuleId,
    },
    {
      id: 'exam',
      label: 'Kurzer Prüfungs-Impuls',
      minutes: examMinutes,
      vocabIds: [],
      grammarRuleId: null,
      promptType: promptTypeFor(plan.examType),
    },
    {
      id: 'drill',
      label: 'Live-Drill',
      minutes: drillMinutes,
      vocabIds: vocabIds.slice(0, 5),
      grammarRuleId: focusRuleId,
    },
  ];

  return {
    totalMinutes: steps.reduce((acc, s) => acc + s.minutes, 0),
    dailyMinutes,
    readiness,
    focusRule: focusRule ? { rule: focusRule.rule, state: focusRule.state } : null,
    vocabIds,
    steps,
  };
}

/* ============================ Notfallmodus ============================ */

/**
 * 3-Minuten-Notfallmodus („Flamme retten“): reduziert die heutige Etappe auf
 * ein minimales 3-Minuten-Paket, ohne den gespeicherten Klausur-Plan zu verändern.
 */
export function createEmergencySprint({ etappe = null } = {}) {
  const vocabIds = (etappe?.vocabIds || [])
    .slice()
    .filter(Boolean)
    .slice(0, 3);
  const grammarRuleId =
    etappe?.focusRule?.rule?.id ||
    etappe?.steps?.find((s) => s.grammarRuleId)?.grammarRuleId ||
    null;

  return {
    totalMinutes: 3,
    emergency: true,
    vocabIds,
    grammarRuleId,
    steps: [
      {
        id: 'emergency',
        label: 'Flamme retten (3 Min.)',
        minutes: 3,
        vocabIds,
        grammarRuleId,
      },
    ],
  };
}

/* ============================ Wochenrückblick ============================ */

function isWithinWindow(iso, fromMs, toMs) {
  if (!iso) return false;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t >= fromMs && t <= toMs;
}

/**
 * Wertet die letzten 7 Tage aus:
 *   - gemeisterte Wörter (progress.status === 'mastered', lastReviewed im Fenster)
 *   - verbesserte Grammatik-Regeln (≥1 Treffer im Fenster & aktuell nicht mehr critical)
 *   - Streak-Status
 */
export function computeWeeklyReview({
  progress = {},
  grammarProfile = {},
  grammarHistory = [],
  streak = {},
  nowIso = new Date().toISOString(),
  windowDays = 7,
} = {}) {
  const nowMs = Date.parse(nowIso) || Date.now();
  const fromMs = nowMs - windowDays * MS_PER_DAY;

  let masteredWords = 0;
  for (const id of Object.keys(progress || {})) {
    const p = progress[id];
    if (!p || p.status !== 'mastered') continue;
    const ts = p.lastReviewed || p.masteredAt || p.updatedAt;
    if (isWithinWindow(ts, fromMs, nowMs)) masteredWords += 1;
  }

  const improvedSet = new Set();
  for (const h of grammarHistory || []) {
    if (h?.result === 'hit' && isWithinWindow(h.ts, fromMs, nowMs)) {
      improvedSet.add(h.rule_id);
    }
  }
  let improvedRules = 0;
  for (const rid of improvedSet) {
    const st = grammarProfile?.[rid];
    if (st && st.status !== 'critical') improvedRules += 1;
  }

  const streakCount = Number(streak?.streakDays ?? streak?.count ?? 0);
  const streakStatus = streakCount > 0 ? 'active' : 'none';

  return {
    windowDays,
    fromIso: new Date(fromMs).toISOString(),
    toIso: new Date(nowMs).toISOString(),
    masteredWords,
    improvedRules,
    streakCount,
    streakStatus,
  };
}

/* ============================ Controller ============================ */

/**
 * App-Controller: verbindet Plan-Engine, Storage und App-Datenquellen für die UI.
 * @param {object} deps
 * @param {() => object[]} deps.getVocab liefert den aktiven Wortschatz (mit folderId).
 * @param {() => object} deps.getProgress liefert `state.progress`.
 * @param {() => object} deps.getGrammarProfile liefert das Grammatik-Profil.
 * @param {() => object[]} deps.getRules liefert den Regelkatalog.
 * @param {() => object} [deps.getLearnerProfile] liefert das Lerner-Profil.
 * @param {() => object} deps.getGrammarHistory liefert die Fehler-/Treffer-History.
 * @param {() => object} [deps.getStreak] liefert `{ streakDays, ... }`.
 * @param {(ids: string[]) => string[]} [deps.expandFolderIds] erweitert Ziel-Ordner um Nachkommen.
 * @param {StorageLike} [deps.storage] optionaler localStorage-Ersatz (Tests).
 */
export function createExamPlanController({
  getVocab,
  getProgress,
  getGrammarProfile,
  getRules,
  getLearnerProfile,
  getGrammarHistory,
  getStreak,
  expandFolderIds,
  storage,
}) {
  const currentStorage = () => resolveStorage(storage);
  const vocab = () => (typeof getVocab === 'function' ? getVocab() : getVocab || []);
  const progress = () => (typeof getProgress === 'function' ? getProgress() : {});
  const grammarProfile = () => (typeof getGrammarProfile === 'function' ? getGrammarProfile() : {});
  const rules = () => (typeof getRules === 'function' ? getRules() : getRules || []);
  const learnerProfile = () => (typeof getLearnerProfile === 'function' ? getLearnerProfile() : null);
  const grammarHistory = () => (typeof getGrammarHistory === 'function' ? getGrammarHistory() : []);
  const streak = () => (typeof getStreak === 'function' ? getStreak() : {});

  function expandTargetIds(ids) {
    if (typeof expandFolderIds === 'function') return expandFolderIds(ids || []);
    return (ids || []).filter(Boolean);
  }

  function getPlan() {
    return loadExamPlan(currentStorage());
  }

  function savePlan(patch = {}) {
    const base = getPlan();
    const next = normalizeExamPlan({ ...base, ...patch, updatedAt: new Date().toISOString() });
    saveExamPlan(next, currentStorage());
    return next;
  }

  function getSnapshot({ nowIso = new Date().toISOString() } = {}) {
    const plan = getPlan();
    const targetFolderIds = expandTargetIds(plan.targetFolderIds);
    const effectivePlan = { ...plan, targetFolderIds };

    const readiness = computeReadiness({
      plan: effectivePlan,
      vocab: vocab(),
      progress: progress(),
      grammarProfile: grammarProfile(),
      rules: rules(),
      learnerProfile: learnerProfile(),
      nowIso,
    });

    const dailyMinutes = computeDailyMinutes({
      openCards: readiness.openCards,
      daysLeft: readiness.daysLeft,
      grammarBaustellen: readiness.activeBaustellen.length,
    });

    const etappe = buildDailyEtappe({
      plan: effectivePlan,
      vocab: vocab(),
      progress: progress(),
      grammarProfile: grammarProfile(),
      rules: rules(),
      nowIso,
    });

    const weeklyReview = computeWeeklyReview({
      progress: progress(),
      grammarProfile: grammarProfile(),
      grammarHistory: grammarHistory(),
      streak: streak(),
      nowIso,
    });

    return { plan, targetFolderIds, readiness, dailyMinutes, etappe, weeklyReview };
  }

  return {
    getPlan,
    savePlan,
    resetPlan() {
      const def = createDefaultExamPlan();
      saveExamPlan(def, currentStorage());
      return def;
    },
    getSnapshot,
    getEmergencySprint({ nowIso } = {}) {
      return createEmergencySprint({ etappe: getSnapshot({ nowIso }).etappe });
    },
    getWeeklyReview({ nowIso } = {}) {
      return computeWeeklyReview({
        progress: progress(),
        grammarProfile: grammarProfile(),
        grammarHistory: grammarHistory(),
        streak: streak(),
        nowIso,
      });
    },
  };
}



