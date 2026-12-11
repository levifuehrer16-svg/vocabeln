import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ALPHA,
  START_SCORE,
  HISTORY_CAP,
  ewmaHit,
  ewmaMiss,
  deriveStatus,
  createEmptyProfile,
  applyEvaluations,
  getFocusRule,
  getTopPainPoints,
  getPastMistakes,
  searchErrorHistory,
  buildFocusDrillPrompt,
  localAnalyzeText,
  analyzeText,
  loadGrammarProfile,
  saveGrammarProfile,
  loadErrorHistory,
  appendErrorHistory,
  createGrammarTrackerController,
} from '../grammar-tracker.js';

const rules = JSON.parse(
  fs.readFileSync(new URL('../grammar-rules.json', import.meta.url), 'utf8')
);

function mkState(status, score = 0.5) {
  return {
    mastery_score: score,
    total_hits: 0,
    total_misses: 0,
    recent_streak: 0,
    slip_count: 0,
    status,
    last_tested: null,
  };
}

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('EWMA-Formel: hit steigt Richtung 1.0, miss fällt Richtung 0.0', () => {
  assert.ok(Math.abs(ALPHA - 0.25) < 1e-9);
  assert.ok(Math.abs(START_SCORE - 0.5) < 1e-9);
  assert.ok(Math.abs(ewmaHit(0.5) - 0.625) < 1e-9);
  assert.ok(Math.abs(ewmaMiss(0.5) - 0.375) < 1e-9);
});

test('deriveStatus: Schwellen und Grenzfälle exakt', () => {
  assert.equal(deriveStatus(0.9, 2), 'untested');
  assert.equal(deriveStatus(0.9, 5), 'mastered');
  assert.equal(deriveStatus(0.79, 5), 'unstable');
  assert.equal(deriveStatus(0.54, 10), 'critical');
  assert.equal(deriveStatus(0.9, 4), 'unstable');
  assert.equal(deriveStatus(0.5, 3), 'critical');
});

test('createEmptyProfile: alle Regeln starten mit 0.5 und untested', () => {
  const p = createEmptyProfile(rules);
  assert.equal(Object.keys(p).length, rules.length);
  for (const r of rules) {
    assert.equal(p[r.id].mastery_score, 0.5);
    assert.equal(p[r.id].status, 'untested');
  }
});

test('Hit-Kette: 5 Treffer führen zu mastered', () => {
  const id = rules[0].id;
  let p = createEmptyProfile(rules);
  for (let i = 0; i < 5; i++) p = applyEvaluations(p, [{ rule_id: id, result: 'hit' }]).profile;
  assert.ok(p[id].mastery_score > 0.8);
  assert.equal(p[id].status, 'mastered');
  assert.equal(p[id].total_hits, 5);
});

test('Miss-Kette: wiederholte Fehler führen zu critical', () => {
  const id = rules[0].id;
  let p = createEmptyProfile(rules);
  for (let i = 0; i < 6; i++) p = applyEvaluations(p, [{ rule_id: id, result: 'miss' }]).profile;
  assert.ok(p[id].mastery_score < 0.55);
  assert.equal(p[id].status, 'critical');
});

test('Flüchtigkeitsfehler: erster Miss nach mastered kippt Status NICHT', () => {
  const id = rules[0].id;
  let p = createEmptyProfile(rules);
  for (let i = 0; i < 5; i++) p = applyEvaluations(p, [{ rule_id: id, result: 'hit' }]).profile;
  assert.equal(p[id].status, 'mastered');
  const before = p[id].mastery_score;

  const slip = applyEvaluations(p, [{ rule_id: id, result: 'miss' }]);
  assert.equal(slip.profile[id].status, 'mastered');
  assert.equal(slip.profile[id].slip_count, 1);
  assert.equal(slip.slips.length, 1);
  assert.equal(slip.historyEntries[0].slip, true);
  assert.ok(Math.abs(slip.profile[id].mastery_score - before) < 1e-9);

  const second = applyEvaluations(slip.profile, [{ rule_id: id, result: 'miss' }]);
  assert.equal(second.profile[id].status, 'unstable');
  assert.ok(second.profile[id].mastery_score < before);
});

test('getFocusRule: wählt schwächste critical/unstable, ignoriert mastered/untested', () => {
  const p = {
    WORD_ORDER_SPO_PT: mkState('unstable', 0.6),
    NO_VERB_SPLIT: mkState('critical', 0.4),
    FRONTED_TIME_COMMA: mkState('mastered', 0.9),
    TENSE_CONSISTENCY: mkState('untested', 0.5),
    CONNECTOR_USAGE: mkState('critical', 0.3),
  };
  const focus = getFocusRule(p, rules);
  assert.equal(focus.rule.id, 'CONNECTOR_USAGE');

  const none = getFocusRule({ WORD_ORDER_SPO_PT: mkState('mastered', 0.9) }, rules);
  assert.equal(none, null);
});

test('getTopPainPoints: Sortierung critical > unstable > untested, dann Score', () => {
  const p = {
    WORD_ORDER_SPO_PT: mkState('unstable', 0.6),
    NO_VERB_SPLIT: mkState('critical', 0.5),
    FRONTED_TIME_COMMA: mkState('mastered', 0.9),
    TENSE_CONSISTENCY: mkState('untested', 0.5),
    CONNECTOR_USAGE: mkState('critical', 0.4),
  };
  const top = getTopPainPoints(p, rules, 3);
  assert.equal(top.length, 3);
  assert.equal(top[0].rule.id, 'CONNECTOR_USAGE');
  assert.equal(top[1].rule.id, 'NO_VERB_SPLIT');
  assert.equal(top[2].rule.id, 'WORD_ORDER_SPO_PT');
});

test('localAnalyzeText: erkennt fronted-time-miss, sauberer Text bleibt leer', () => {
  const bad = localAnalyzeText('Yesterday I went to the station.', rules);
  assert.ok(bad.evaluations.some((e) => e.rule_id === 'FRONTED_TIME_COMMA' && e.result === 'miss'));

  const clean = localAnalyzeText('The clans lived in the Highlands for centuries.', rules);
  assert.equal(clean.evaluations.length, 0);
});

test('analyzeText: offline ohne Keys -> lokaler Fallback (tier 3)', async () => {
  const res = await analyzeText('Yesterday I went to the station.', { rules, settings: {} });
  assert.equal(res.tier, 3);
  assert.equal(res.provider, 'Lokale Engine');
  assert.ok(res.data.evaluations.length > 0);
});

test('analyzeText: online-Router normalisiert Evaluations & filtert unbekannte IDs', async () => {
  const fakeRouter = {
    routeStructuredJson: async () => ({
      data: {
        evaluations: [
          { sentence: 'Yesterday I went to the station.', rule_id: 'FRONTED_TIME_COMMA', result: 'miss', correction: 'Yesterday, I went...', note: 'Komma' },
          { sentence: 'bad', rule_id: 'UNKNOWN_RULE', result: 'miss' },
        ],
      },
      tier: 2,
      provider: 'Fake',
      model: 'fake',
      logs: [],
    }),
  };
  const res = await analyzeText('hello', { rules, settings: { geminiApiKey: 'k' }, router: fakeRouter });
  assert.equal(res.tier, 2);
  assert.equal(res.data.evaluations.length, 1);
  assert.equal(res.data.evaluations[0].rule_id, 'FRONTED_TIME_COMMA');
  assert.equal(res.data.evaluations[0].correction, 'Yesterday, I went...');
});

test('Storage-Roundtrip: Profil persistiert und wird korrekt geladen', () => {
  const s = fakeStorage();
  const empty = loadGrammarProfile(rules, s);
  assert.equal(empty.WORD_ORDER_SPO_PT.mastery_score, 0.5);

  empty.WORD_ORDER_SPO_PT.mastery_score = 0.7;
  empty.WORD_ORDER_SPO_PT.total_hits = 3;
  saveGrammarProfile(empty, s);

  const loaded = loadGrammarProfile(rules, s);
  assert.ok(Math.abs(loaded.WORD_ORDER_SPO_PT.mastery_score - 0.7) < 1e-9);
  assert.equal(loaded.WORD_ORDER_SPO_PT.total_hits, 3);
});

test('Error-History: Cap bei HISTORY_CAP und Past-Mistake-Suche', () => {
  const s = fakeStorage();
  for (let i = 0; i < HISTORY_CAP + 10; i++) {
    appendErrorHistory([{ ts: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`, rule_id: 'X', result: 'miss' }], s);
  }
  assert.equal(loadErrorHistory(s).length, HISTORY_CAP);

  const found = searchErrorHistory([{ rule_id: 'FRONTED_TIME_COMMA', sentence: 'Yesterday I went to the station.', result: 'miss' }], 'station');
  assert.equal(found.length, 1);
  assert.equal(getPastMistakes([{ ts: '2026-01-01', rule_id: 'X', result: 'miss' }, { ts: '2026-01-02', rule_id: 'Y', result: 'hit' }]).length, 1);
});

test('buildFocusDrillPrompt: enthält Regel-ID und Fokus-Anweisung', () => {
  const prompt = buildFocusDrillPrompt(rules[0]);
  assert.ok(prompt.includes('WORD_ORDER_SPO_PT'));
  assert.ok(prompt.includes('Ignoriere alle anderen kleinen Fehler'));
});

test('Controller: analyzeAndTrack aktualisiert Profil + History (offline)', async () => {
  const s = fakeStorage();
  const ctrl = createGrammarTrackerController({
    getSettings: () => ({}),
    router: null,
    storage: s,
    getRules: () => rules,
  });
  const res = await ctrl.analyzeAndTrack('Yesterday I went to the station.', { sourceId: 'test' });
  assert.ok(res);
  assert.equal(res.tier, 3);
  assert.ok(res.applied >= 1);
  assert.equal(ctrl.getHistory().length, res.applied);
  const state = ctrl.getRuleStatus('FRONTED_TIME_COMMA');
  assert.equal(state.total_misses, 1);
  assert.equal(state.status, 'untested');
  assert.ok(state.mastery_score < 0.5);
});

