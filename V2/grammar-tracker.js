/**
 * Adaptiver Grammatik-Tracker (FSRS-inspiriert) — reine ES-Modul-Engine.
 *
 * Misst die Stabilität einzelner Grammatikregeln über die Zeit via EWMA
 * (exponentiell gewichteter gleitender Durchschnitt), trennt echte Baustellen
 * von Flüchtigkeitsfehlern und steuert den Gemini-Live-Fokus-Drill.
 *
 * Keine Framework-Abhängigkeiten, kein DOM, kein Netz im Kernmodul.
 * Der LLM-Aufruf ist per Dependency-Injection (`router`) angebunden, damit
 * die Engine deterministisch und offline testbar bleibt.
 */

export const ALPHA = 0.25;
export const START_SCORE = 0.5;
export const PROFILE_KEY = 'vocabeln_grammar_profile_v1';
export const HISTORY_KEY = 'vocabeln_grammar_history_v1';
export const HISTORY_CAP = 500;
export const UNTESTED_POINTS = 3;
export const CRITICAL_THRESHOLD = 0.55;
export const MASTERED_THRESHOLD = 0.8;
export const MASTERED_MIN_POINTS = 5;

export const STATUS_ORDER = { critical: 0, unstable: 1, untested: 2, mastered: 3 };

/* ============================ Scoring-Engine ============================ */

/** EWMA-Schritt bei korrekt angewendeter Regel (Score steigt Richtung 1.0). */
export function ewmaHit(score) {
  return score + ALPHA * (1 - score);
}

/** EWMA-Schritt bei Fehler (Score fällt Richtung 0.0). */
export function ewmaMiss(score) {
  return score - ALPHA * score;
}

/**
 * Status-Klassifizierung gemäß Spezifikation §5.
 * @param {number} score 0.0–1.0
 * @param {number} points total_hits + total_misses
 */
export function deriveStatus(score, points) {
  if (points < UNTESTED_POINTS) return 'untested';
  if (score < CRITICAL_THRESHOLD) return 'critical';
  if (score >= MASTERED_THRESHOLD && points >= MASTERED_MIN_POINTS) return 'mastered';
  return 'unstable';
}

export function createEmptyProfile(rules) {
  const profile = {};
  for (const rule of rules || []) {
    if (!rule?.id) continue;
    profile[rule.id] = {
      mastery_score: START_SCORE,
      total_hits: 0,
      total_misses: 0,
      recent_streak: 0,
      slip_count: 0,
      status: 'untested',
      last_tested: null,
    };
  }
  return profile;
}

/**
 * Wendet Hit/Miss-Evaluationen auf das Profil an und liefert das neue Profil
 * sowie die History-Einträge zurück. Reine Funktion (mutiert das Input-Profil nicht).
 *
 * Flüchtigkeitsfehler-Logik: Ein `miss` bei einer Regel mit Status `mastered`
 * wird als `slip` markiert und aktualisiert den `mastery_score` noch NICHT —
 * erst ein zweiter konsekutiver Fehler lässt den Status zurückfallen.
 *
 * @returns {{ profile: object, historyEntries: object[], slips: object[] }}
 */
export function applyEvaluations(profile, evaluations, { now } = {}) {
  const next = JSON.parse(JSON.stringify(profile || {}));
  const historyEntries = [];
  const slips = [];
  const ts = now || new Date().toISOString();

  for (const ev of evaluations || []) {
    const ruleId = ev?.rule_id;
    if (!ruleId || !next[ruleId]) continue;

    const result = ev?.result === 'miss' ? 'miss' : ev?.result === 'hit' ? 'hit' : null;
    if (!result) continue;

    const entry = next[ruleId];
    let slip = false;

    if (result === 'hit') {
      entry.mastery_score = ewmaHit(entry.mastery_score);
      entry.total_hits += 1;
      entry.recent_streak = Math.max(1, entry.recent_streak + 1);
      entry.slip_count = 0;
    } else {
      entry.total_misses += 1;
      entry.recent_streak = Math.min(-1, entry.recent_streak - 1);
      if (entry.status === 'mastered' && entry.slip_count === 0) {
        // Erster Fehler nach "mastered" -> Flüchtigkeitsfehler, kein EWMA-Update.
        slip = true;
        entry.slip_count = 1;
      } else {
        entry.mastery_score = ewmaMiss(entry.mastery_score);
        entry.slip_count = 0;
      }
    }

    entry.status = deriveStatus(entry.mastery_score, entry.total_hits + entry.total_misses);
    entry.last_tested = ts;

    const historyEntry = {
      ts,
      rule_id: ruleId,
      result,
      sentence: ev?.sentence ?? '',
      correction: ev?.correction ?? null,
      note: ev?.note ?? null,
      source_id: ev?.source_id ?? null,
      slip,
    };
    historyEntries.push(historyEntry);
    if (slip) slips.push(historyEntry);
  }

  return { profile: next, historyEntries, slips };
}

/* ============================ Queries ============================ */

export function getRuleStatus(profile, id) {
  return (profile && profile[id]) || null;
}

/**
 * Die schwächste Regel mit Status `critical` oder `unstable` (niedrigster
 * mastery_score). Optional inkl. `untested`. Liefert { rule, state } oder null.
 */
export function getFocusRule(profile, rules, { includeUntested = false } = {}) {
  const allowed = includeUntested
    ? ['critical', 'unstable', 'untested']
    : ['critical', 'unstable'];
  const candidates = (rules || [])
    .map((rule) => ({ rule, state: getRuleStatus(profile, rule?.id) }))
    .filter((x) => x.state && allowed.includes(x.state.status))
    .sort((a, b) => a.state.mastery_score - b.state.mastery_score);
  return candidates[0] || null;
}

/** Top-n Baustellen, sortiert nach Status-Schwere, dann niedrigster Score. */
export function getTopPainPoints(profile, rules, n = 3) {
  return (rules || [])
    .map((rule) => ({ rule, state: getRuleStatus(profile, rule?.id) }))
    .filter((x) => x.state)
    .sort((a, b) => {
      const ao = STATUS_ORDER[a.state.status] ?? 9;
      const bo = STATUS_ORDER[b.state.status] ?? 9;
      if (ao !== bo) return ao - bo;
      return a.state.mastery_score - b.state.mastery_score;
    })
    .slice(0, n);
}

export function getPastMistakes(history, limit = 20) {
  return (history || [])
    .filter((h) => h?.result === 'miss')
    .slice()
    .sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')))
    .slice(0, limit);
}

export function searchErrorHistory(history, query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  return (history || []).filter((h) => {
    const hay = [h.rule_id, h.sentence, h.correction, h.note].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

/* ============================ Prompt-Builder ============================ */

export function buildFocusDrillPrompt(rule) {
  const id = rule?.id || 'UNKNOWN';
  const name = rule?.name || id;
  const description = rule?.description || '';
  return (
    `Du bist ein englischer Sprachcoach. Der Nutzer übt heute AUSSCHLIESSLICH ` +
    `die Regel \`${id}\` (${name}${description ? `: ${description}` : ''}). ` +
    `Ignoriere alle anderen kleinen Fehler. Gib dem Nutzer kurze deutsche Sätze ` +
    `oder Stichpunkte, die er laut auf Englisch formulieren muss. Wenn die Regel ` +
    `verletzt wird, korrigiere nur diesen Punkt kurz und lass ihn den Satz sofort wiederholen.`
  );
}

/* ============================ Analyzer ============================ */

function splitSentences(text) {
  const parts = String(text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.slice(0, 60);
}

/**
 * Deterministischer Offline-Fallback: läuft nur die regex-basierten
 * `offline_checks` der Regeln. Konservativ: erzeugt ausschließlich `miss`-Einträge,
 * keine unsicheren `hit`-Vermutungen.
 */
export function localAnalyzeText(text, rules, textId = 'local') {
  const evaluations = [];
  const sentences = splitSentences(text);

  for (const sentence of sentences) {
    const seenRule = new Set();
    for (const rule of rules || []) {
      if (seenRule.has(rule.id)) continue;
      for (const check of rule.offline_checks || []) {
        if (check?.result !== 'miss' || !check.pattern) continue;
        let re;
        try {
          re = new RegExp(check.pattern, check.flags || '');
        } catch {
          continue;
        }
        if (re.test(sentence)) {
          evaluations.push({
            sentence,
            rule_id: rule.id,
            result: 'miss',
            correction: null,
            note: check.note || 'Regel prüfen.',
            slip: false,
          });
          seenRule.add(rule.id);
          break;
        }
      }
    }
  }

  return { text_id: textId, evaluations };
}

function normalizeEvaluations(data, rules) {
  const validIds = new Set((rules || []).map((r) => r.id).filter(Boolean));
  const raw = Array.isArray(data?.evaluations) ? data.evaluations : [];
  const out = [];
  for (const ev of raw) {
    const ruleId = ev?.rule_id;
    const result = ev?.result === 'miss' ? 'miss' : ev?.result === 'hit' ? 'hit' : null;
    if (!ruleId || !validIds.has(ruleId) || !result) continue;
    out.push({
      sentence: typeof ev.sentence === 'string' ? ev.sentence : '',
      rule_id: ruleId,
      result,
      correction: ev?.correction ?? null,
      note: ev?.note ?? null,
      slip: false,
    });
  }
  return out;
}

function hasAnyApiKey(settings) {
  return Boolean(
    settings?.geminiApiKey?.trim?.() ||
      settings?.anthropicApiKey?.trim?.() ||
      settings?.openaiApiKey?.trim?.()
  );
}

/**
 * Analysiert einen Text gegen den Regelkatalog.
 *
 * Online: `router.routeStructuredJson(systemPrompt, text, settings, localFallback)`
 * (Gemini → Claude → OpenAI → lokaler Regel-Evaluator).
 * Offline/ohne Keys: deterministische `localAnalyzeText`-Heuristik.
 *
 * @returns {Promise<{ data, tier, provider, model, logs }>}
 */
export async function analyzeText(text, { rules, sourceId = 'unknown', settings = {}, router } = {}) {
  const localFallback = () => localAnalyzeText(text, rules, sourceId);
  const usableRouter = router?.routeStructuredJson;

  if (!usableRouter || !hasAnyApiKey(settings)) {
    return {
      data: localFallback(),
      tier: 3,
      provider: 'Lokale Engine',
      model: 'rule-based-v1',
      logs: ['Keine API-Keys oder kein Router: lokaler Regel-Evaluator genutzt.'],
    };
  }

  const ids = (rules || []).map((r) => r.id).filter(Boolean).join(', ');
  const systemPrompt =
    `Du bist ein englischer Grammatik-Analyzer für Abitur-LK. ` +
    `Prüfe den Text satzweise AUSSCHLIESSLICH gegen diese Regel-IDs: ${ids || 'keine'}. ` +
    `Bewerte NUR Sätze, in denen eine dieser Regeln tatsächlich relevant ist. ` +
    `Liefere sowohl "hit" als auch "miss", damit klar ist, was bereits funktioniert. ` +
    `Antworte ausschließlich mit validem JSON im Format: ` +
    `{"text_id": string, "evaluations": [{"sentence": string, "rule_id": string, ` +
    `"result": "hit"|"miss", "correction": string|null, "note": string|null}]}.`;

  try {
    const res = await usableRouter(systemPrompt, text, settings, localFallback);
    const evaluations = normalizeEvaluations(res?.data, rules);
    return {
      ...res,
      data: { text_id: sourceId, evaluations },
    };
  } catch (err) {
    return {
      data: localFallback(),
      tier: 3,
      provider: 'Lokale Engine',
      model: 'rule-based-v1',
      logs: [`Analyzer-Fehler, lokaler Fallback: ${err?.message || err}`],
    };
  }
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

export function loadGrammarProfile(rules, storage) {
  const empty = createEmptyProfile(rules || []);
  const saved = readJson(storage, PROFILE_KEY, null);
  if (!saved || typeof saved !== 'object') return empty;
  const profile = {};
  for (const rule of rules || []) {
    const id = rule?.id;
    if (!id) continue;
    const base = empty[id];
    const prev = saved[id];
    if (prev && typeof prev === 'object') {
      profile[id] = {
        mastery_score: Number.isFinite(Number(prev.mastery_score))
          ? Math.min(1, Math.max(0, Number(prev.mastery_score)))
          : base.mastery_score,
        total_hits: Number.isFinite(Number(prev.total_hits)) ? Math.max(0, Number(prev.total_hits)) : 0,
        total_misses: Number.isFinite(Number(prev.total_misses)) ? Math.max(0, Number(prev.total_misses)) : 0,
        recent_streak: Number.isFinite(Number(prev.recent_streak)) ? Number(prev.recent_streak) : 0,
        slip_count: Number.isFinite(Number(prev.slip_count)) ? Math.max(0, Number(prev.slip_count)) : 0,
        status: base.status,
        last_tested: prev.last_tested || null,
      };
      profile[id].status = deriveStatus(
        profile[id].mastery_score,
        profile[id].total_hits + profile[id].total_misses
      );
    } else {
      profile[id] = base;
    }
  }
  return profile;
}

export function saveGrammarProfile(profile, storage) {
  writeJson(storage, PROFILE_KEY, profile);
}

export function loadErrorHistory(storage) {
  const saved = readJson(storage, HISTORY_KEY, []);
  return Array.isArray(saved) ? saved.slice(-HISTORY_CAP) : [];
}

export function appendErrorHistory(entries, storage) {
  if (!Array.isArray(entries) || entries.length === 0) return loadErrorHistory(storage);
  const current = loadErrorHistory(storage);
  const next = [...current, ...entries].slice(-HISTORY_CAP);
  writeJson(storage, HISTORY_KEY, next);
  return next;
}

/* ============================ Controller ============================ */

/**
 * App-Controller: verbindet Analyzer, Scoring, Storage und Queries für die UI.
 * @param {object} deps
 * @param {() => object} deps.getSettings liefert `state.settings` (mit API-Keys).
 * @param {{ routeStructuredJson: Function }} deps.router AI-Router (injected).
 * @param {StorageLike} [deps.storage] optionaler localStorage-Ersatz (Tests).
 * @param {() => object[]} deps.getRules liefert den Regelkatalog.
 */
export function createGrammarTrackerController({ getSettings, router, storage, getRules }) {
  const ruleList = () => (typeof getRules === 'function' ? getRules() : getRules || []);
  const currentStorage = () => resolveStorage(storage);

  return {
    getRules: ruleList,
    getProfile: () => loadGrammarProfile(ruleList(), currentStorage()),
    getHistory: () => loadErrorHistory(currentStorage()),

    getFocusRule: (opts) =>
      getFocusRule(loadGrammarProfile(ruleList(), currentStorage()), ruleList(), opts),
    getTopPainPoints: (n) =>
      getTopPainPoints(loadGrammarProfile(ruleList(), currentStorage()), ruleList(), n),
    getRuleStatus: (id) => getRuleStatus(loadGrammarProfile(ruleList(), currentStorage()), id),
    getPastMistakes: (limit) => getPastMistakes(loadErrorHistory(currentStorage()), limit),
    searchErrorHistory: (query) => searchErrorHistory(loadErrorHistory(currentStorage()), query),

    /**
     * Analysiert einen freien Text asynchron und aktualisiert Profil + History.
     * Non-blocking aufrufbar (Fehler werden intern abgefangen).
     */
    async analyzeAndTrack(text, { sourceId = 'unknown' } = {}) {
      const trimmed = String(text || '').trim();
      if (!trimmed) return null;
      const rules = ruleList();
      const result = await analyzeText(trimmed, {
        rules,
        sourceId,
        settings: getSettings?.() || {},
        router,
      });
      const profile = loadGrammarProfile(rules, currentStorage());
      const { profile: next, historyEntries, slips } = applyEvaluations(
        profile,
        result?.data?.evaluations || [],
        { now: new Date().toISOString() }
      );
      saveGrammarProfile(next, currentStorage());
      appendErrorHistory(historyEntries, currentStorage());
      return { ...result, applied: historyEntries.length, slips: slips.length, profile: next };
    },

    resetProfile() {
      const empty = createEmptyProfile(ruleList());
      saveGrammarProfile(empty, currentStorage());
      return empty;
    },
  };
}



