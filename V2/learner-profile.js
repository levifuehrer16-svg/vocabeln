/**
 * learner-profile.js — Das „Lebende Lerner-Profil“ (selbst-anpassend).
 *
 * Aktives Gedächtnis der App: wird nach jeder Übung automatisch aktualisiert und
 * vor jedem KI-Gespräch (Gemini Live / Text-Analyse) unsichtbar als
 * System-Prompt-Block mitgegeben. Bewusst deterministisch & netzwerkfrei testbar.
 *
 * Persistenz: localStorage-Key `vocabeln_learner_profile_v1` (NEU — ergänzt die
 * bestehenden Schlüssel, ersetzt keinen davon).
 */

export const LEARNER_PROFILE_KEY = 'vocabeln_learner_profile_v1';

const DEFAULT_TOPICS = ['Technologie & KI', 'Psychologie', 'Gesellschaftskritik'];
const DEFAULT_FILL_WORDS = ['like', 'basically', 'very important'];
const DEFAULT_GOAL_UPGRADES = ['crucial', 'nevertheless', 'it is widely argued that'];

// Keyword -> Thema-Heuristik (deterministisch, offline) für das
// „lieblings_themen“-Update nach einem Live-Drill.
const TOPIC_KEYWORDS = {
  'Technologie & KI': [' ai', 'artificial intelligence', 'machine learning', 'technolog', 'digital', 'algorithm', 'computer', 'software', 'robot', 'internet', ' app'],
  Psychologie: ['psycholog', 'emotion', 'anxiety', 'motivation', 'stress', 'memory', 'behavior', 'behaviour', 'mind'],
  Gesellschaftskritik: ['society', 'politic', 'poverty', 'inequality', 'social', 'justice'],
  'Bildung & Lernen': ['school', 'learn', 'study', 'education', 'exam'],
  'Umwelt & Natur': ['environment', 'nature', 'climate', 'sustainab', 'energy'],
};

// Füllwörter-Erkennung (offline, englisch) für „typische_fuellwoerter“.
const FILL_WORD_PATTERNS = [
  { token: 'very important', canonical: 'very important' },
  { token: 'basically', canonical: 'basically' },
  { token: 'you know', canonical: 'you know' },
  { token: 'kind of', canonical: 'kind of' },
  { token: 'sort of', canonical: 'sort of' },
  { token: 'i mean', canonical: 'I mean' },
  { token: 'actually', canonical: 'actually' },
  { token: 'literally', canonical: 'literally' },
  { token: 'stuff', canonical: 'stuff' },
  { token: ' like ', canonical: 'like' },
  { token: 'things', canonical: 'things' },
];

function clamp01(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function round1(v) {
  return Math.round(Number(v) * 10) / 10;
}

function cleanStringArray(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const out = value.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
  return out.length ? out : [...fallback];
}

export function createDefaultLearnerProfile() {
  return {
    profil_meta: {
      ziel: 'Englisch Abitur-LK',
      pruefungsdatum: '',
      aktuelles_niveau_geschaetzt: 'B2',
      wunsch_notenpunkte: 13,
      aktueller_stand_notenpunkte: 10,
    },
    lern_rhythmus: {
      beste_tageszeit: '19:00 - 21:00',
      durchschnittliche_session_min: 14,
      abbruch_schwelle_min: 22,
      reaktion_auf_druck: 'braucht kurze Etappen und ehrliches, direktes Feedback ohne Lobhudelei',
    },
    sprache_und_stil: {
      lieblings_themen: [...DEFAULT_TOPICS],
      typische_fuellwoerter: [...DEFAULT_FILL_WORDS],
      ziel_upgrades: [...DEFAULT_GOAL_UPGRADES],
      aktive_grammatik_baustellen: [],
    },
    ki_verhalten_regeln: [
      'Nicht babbeln oder lange loben – direkt auf den Punkt kommen.',
      'Beispiele und Diskussionsfragen bevorzugt aus Technologie & Psychologie wählen.',
      'Wenn der Nutzer müde wirkt (kurze Sätze, späte Uhrzeit), automatisch auf 5-Minuten-Sprint umschalten.',
    ],
    updated_at: null,
  };
}
function mergeLearnerProfile(base, patch) {
  const out = JSON.parse(JSON.stringify(base || createDefaultLearnerProfile()));
  if (!patch || typeof patch !== 'object') return out;

  const meta = patch.profil_meta;
  if (meta && typeof meta === 'object') {
    if (typeof meta.ziel === 'string' && meta.ziel.trim()) out.profil_meta.ziel = meta.ziel.trim();
    if (typeof meta.pruefungsdatum === 'string') out.profil_meta.pruefungsdatum = meta.pruefungsdatum;
    if (typeof meta.aktuelles_niveau_geschaetzt === 'string' && meta.aktuelles_niveau_geschaetzt.trim()) {
      out.profil_meta.aktuelles_niveau_geschaetzt = meta.aktuelles_niveau_geschaetzt.trim();
    }
    if (Number.isFinite(Number(meta.wunsch_notenpunkte))) {
      out.profil_meta.wunsch_notenpunkte = Number(meta.wunsch_notenpunkte);
    }
    if (Number.isFinite(Number(meta.aktueller_stand_notenpunkte))) {
      out.profil_meta.aktueller_stand_notenpunkte = Number(meta.aktueller_stand_notenpunkte);
    }
  }

  const rhythm = patch.lern_rhythmus;
  if (rhythm && typeof rhythm === 'object') {
    if (typeof rhythm.beste_tageszeit === 'string' && rhythm.beste_tageszeit.trim()) {
      out.lern_rhythmus.beste_tageszeit = rhythm.beste_tageszeit.trim();
    }
    if (Number.isFinite(Number(rhythm.durchschnittliche_session_min))) {
      out.lern_rhythmus.durchschnittliche_session_min = Number(rhythm.durchschnittliche_session_min);
    }
    if (Number.isFinite(Number(rhythm.abbruch_schwelle_min))) {
      out.lern_rhythmus.abbruch_schwelle_min = Number(rhythm.abbruch_schwelle_min);
    }
    if (typeof rhythm.reaktion_auf_druck === 'string' && rhythm.reaktion_auf_druck.trim()) {
      out.lern_rhythmus.reaktion_auf_druck = rhythm.reaktion_auf_druck.trim();
    }
  }

  const style = patch.sprache_und_stil;
  if (style && typeof style === 'object') {
    out.sprache_und_stil.lieblings_themen = cleanStringArray(style.lieblings_themen, DEFAULT_TOPICS);
    out.sprache_und_stil.typische_fuellwoerter = cleanStringArray(style.typische_fuellwoerter, DEFAULT_FILL_WORDS);
    out.sprache_und_stil.ziel_upgrades = cleanStringArray(style.ziel_upgrades, DEFAULT_GOAL_UPGRADES);
    out.sprache_und_stil.aktive_grammatik_baustellen = cleanStringArray(style.aktive_grammatik_baustellen, []);
  }

  if (Array.isArray(patch.ki_verhalten_regeln)) {
    out.ki_verhalten_regeln = patch.ki_verhalten_regeln.filter((x) => typeof x === 'string' && x.trim());
  }

  out.updated_at = typeof patch.updated_at === 'string' ? patch.updated_at : out.updated_at;
  return out;
}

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

export function loadLearnerProfile(storage) {
  const saved = readJson(storage, LEARNER_PROFILE_KEY, null);
  return mergeLearnerProfile(createDefaultLearnerProfile(), saved);
}

export function saveLearnerProfile(profile, storage) {
  writeJson(storage, LEARNER_PROFILE_KEY, profile);
}
/**
 * Durchschnittlicher mastery_score über getestete Regeln; 0.5 (neutral),
 * wenn noch nichts getestet wurde.
 */
export function computeGrammarHealth(grammarProfile, rules) {
  const entries = (rules || [])
    .map((r) => grammarProfile?.[r?.id])
    .filter((s) => s && typeof s === 'object');
  if (!entries.length) return 0.5;
  const tested = entries.filter((s) => (s.total_hits || 0) + (s.total_misses || 0) > 0);
  const pool = tested.length ? tested : entries;
  const sum = pool.reduce((acc, s) => acc + clamp01(s.mastery_score), 0);
  return sum / pool.length;
}

/**
 * Liefert die IDs der aktuell kritischen/unsicheren Regeln („Baustellen“),
 * sortiert nach Schwere (critical > unstable), dann niedrigster Score.
 */
export function extractActiveBaustellen(grammarProfile, rules, limit = 5) {
  const order = { critical: 0, unstable: 1 };
  return (rules || [])
    .map((r) => ({ id: r?.id, state: grammarProfile?.[r?.id] }))
    .filter((x) => x.id && x.state && (x.state.status === 'critical' || x.state.status === 'unstable'))
    .sort((a, b) => {
      const ao = order[a.state.status] ?? 9;
      const bo = order[b.state.status] ?? 9;
      if (ao !== bo) return ao - bo;
      return clamp01(a.state.mastery_score) - clamp01(b.state.mastery_score);
    })
    .slice(0, limit)
    .map((x) => x.id);
}

/**
 * Deterministische Notenpunkte-Schätzung (0–15) aus Grammatik-Gesundheit,
 * FSRS-Vokabelstand (masteryRatio) und FSRS-Ziel-Retention.
 * Fehlende Signale (null) fallen auf neutrale Werte zurück.
 */
export function computeNotenpunkte({ grammarHealth = 0.5, masteryRatio = null, retention = null } = {}) {
  const g = clamp01(grammarHealth);
  const m = masteryRatio == null ? 0.5 : clamp01(masteryRatio);
  const r = retention == null ? 0.9 : clamp01(retention);
  const combined = 0.45 * g + 0.45 * m + 0.1 * r;
  return round1(3 + 12 * combined);
}

/**
 * Aktualisiert ein Profil aus Grammatik- + FSRS-Signalen (ohne Netzwerk).
 */
export function updateLearnerProfileFromSignals(
  profile,
  { grammarProfile, rules, signals = {}, nowIso = new Date().toISOString() } = {}
) {
  const next = mergeLearnerProfile(createDefaultLearnerProfile(), profile);
  next.sprache_und_stil.aktive_grammatik_baustellen = extractActiveBaustellen(grammarProfile, rules, 5);
  next.profil_meta.aktueller_stand_notenpunkte = computeNotenpunkte({
    grammarHealth: computeGrammarHealth(grammarProfile, rules),
    masteryRatio: signals.masteryRatio,
    retention: signals.retention,
  });

  if (signals.avgSessionMinutes != null && Number.isFinite(Number(signals.avgSessionMinutes))) {
    const s = Number(signals.avgSessionMinutes);
    const prev = Number(next.lern_rhythmus.durchschnittliche_session_min) || 14;
    next.lern_rhythmus.durchschnittliche_session_min = round1(prev + 0.25 * (s - prev));
  }

  next.updated_at = nowIso;
  return next;
}
/**
 * Aktualisiert Rhythmus/Stil eines Profils anhand eines beendeten Live-Drills.
 */
export function recordDrillSessionUpdate(
  profile,
  { transcript = '', durationMs = null, nowIso = new Date().toISOString() } = {}
) {
  const next = mergeLearnerProfile(createDefaultLearnerProfile(), profile);
  const text = String(transcript || '').toLowerCase();
  const mins = durationMs == null ? null : Math.max(1, Math.round(Number(durationMs) / 60000));

  if (mins != null) {
    const prev = Number(next.lern_rhythmus.durchschnittliche_session_min) || 14;
    next.lern_rhythmus.durchschnittliche_session_min = round1(prev + 0.25 * (mins - prev));
    const schwelle = Number(next.lern_rhythmus.abbruch_schwelle_min) || 22;
    if (mins > schwelle) {
      next.lern_rhythmus.abbruch_schwelle_min = Math.min(45, Math.round(schwelle + 2));
    } else if (mins < schwelle - 5) {
      next.lern_rhythmus.abbruch_schwelle_min = Math.max(10, Math.round(schwelle - 1));
    }
  }

  if (text) {
    const scores = {};
    for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
      let hits = 0;
      for (const kw of keywords) {
        if (text.includes(kw)) hits += 1;
      }
      if (hits > 0) scores[topic] = hits;
    }
    const ranked = Object.entries(scores)
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t);
    if (ranked.length) {
      const merged = [...ranked, ...next.sprache_und_stil.lieblings_themen].filter(
        (v, i, a) => a.indexOf(v) === i
      );
      next.sprache_und_stil.lieblings_themen = merged.slice(0, 4);
    }

    const used = FILL_WORD_PATTERNS.filter((p) => text.includes(p.token)).map((p) => p.canonical);
    if (used.length) {
      const merged = [...used, ...next.sprache_und_stil.typische_fuellwoerter].filter(
        (v, i, a) => a.indexOf(v) === i
      );
      next.sprache_und_stil.typische_fuellwoerter = merged.slice(0, 5);
    }
  }

  next.updated_at = nowIso;
  return next;
}

/**
 * Erzeugt den unsichtbaren System-Prompt-Block, der vor jedem KI-Gespräch
 * (Gemini Live / Text-Analyse) mitgegeben wird.
 */
export function buildLearnerSystemPrompt(profile) {
  const p = mergeLearnerProfile(createDefaultLearnerProfile(), profile);
  const meta = p.profil_meta;
  const rhythm = p.lern_rhythmus;
  const style = p.sprache_und_stil;

  const lines = ['[Lerner-Profil — privat, nur für den Coach sichtbar]'];
  lines.push(
    `Ziel: ${meta.ziel}. Aktueller Stand: ~${meta.aktueller_stand_notenpunkte} NP ` +
      `(Wunsch: ${meta.wunsch_notenpunkte} NP). Niveau: ${meta.aktuelles_niveau_geschaetzt}.` +
      (meta.pruefungsdatum ? ` Prüfungsdatum: ${meta.pruefungsdatum}.` : '')
  );
  lines.push(
    `Lernrhythmus: beste Tageszeit ${rhythm.beste_tageszeit}, durchschnittliche Session ` +
      `${rhythm.durchschnittliche_session_min} min, Abbruchschwelle ${rhythm.abbruch_schwelle_min} min.`
  );
  lines.push(`Stil: Lieblingsthemen ${style.lieblings_themen.join(', ')}.`);
  if (style.typische_fuellwoerter.length) {
    lines.push(`Typische Füllwörter (reduzieren): ${style.typische_fuellwoerter.join(', ')}.`);
  }
  if (style.ziel_upgrades.length) {
    lines.push(`Ziel-Upgrades (fördern): ${style.ziel_upgrades.join(', ')}.`);
  }
  if (style.aktive_grammatik_baustellen.length) {
    lines.push(`Aktive Grammatik-Baustellen: ${style.aktive_grammatik_baustellen.join(', ')}.`);
  }
  lines.push(`Reaktion auf Druck: ${rhythm.reaktion_auf_druck}.`);
  if (p.ki_verhalten_regeln.length) {
    lines.push('Verhaltensregeln:');
    for (const rule of p.ki_verhalten_regeln) lines.push(`- ${rule}`);
  }
  return lines.join('\n');
}

/**
 * App-Controller: verbindet Speicher, Grammatik-Tracker und FSRS-Signale.
 * @param {object} deps
 * @param {() => object} deps.getGrammarProfile liefert `{ [ruleId]: {status, mastery_score, ...} }`.
 * @param {() => object[]} deps.getRules liefert den Regelkatalog.
 * @param {() => object} [deps.getFsrsSignals] liefert `{ masteryRatio, retention, avgSessionMinutes }`.
 * @param {StorageLike} [deps.storage] optionaler localStorage-Ersatz (Tests).
 */
export function createLearnerProfileController({ getGrammarProfile, getRules, getFsrsSignals, storage }) {
  const currentStorage = () => resolveStorage(storage);
  const rules = () => (typeof getRules === 'function' ? getRules() : getRules || []);
  const grammarProfile = () => (typeof getGrammarProfile === 'function' ? getGrammarProfile() : {});
  const fsrsSignals = () => (typeof getFsrsSignals === 'function' ? getFsrsSignals() : {});

  function getProfile() {
    return loadLearnerProfile(currentStorage());
  }

  function refresh() {
    const next = updateLearnerProfileFromSignals(getProfile(), {
      grammarProfile: grammarProfile(),
      rules: rules(),
      signals: fsrsSignals(),
    });
    saveLearnerProfile(next, currentStorage());
    return next;
  }

  function recordDrillSession({ transcript = '', durationMs = null } = {}) {
    const withDrill = recordDrillSessionUpdate(getProfile(), { transcript, durationMs });
    const next = updateLearnerProfileFromSignals(withDrill, {
      grammarProfile: grammarProfile(),
      rules: rules(),
      signals: fsrsSignals(),
    });
    saveLearnerProfile(next, currentStorage());
    return next;
  }

  return {
    getProfile,
    refresh,
    buildSystemPrompt: () => buildLearnerSystemPrompt(refresh()),
    recordDrillSession,
    updateMeta(patch = {}) {
      const next = getProfile();
      if (patch && typeof patch === 'object') {
        next.profil_meta = { ...next.profil_meta, ...patch };
      }
      saveLearnerProfile(next, currentStorage());
      return next;
    },
    reset() {
      const def = createDefaultLearnerProfile();
      saveLearnerProfile(def, currentStorage());
      return def;
    },
  };
}



