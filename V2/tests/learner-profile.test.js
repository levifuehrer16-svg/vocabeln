import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEARNER_PROFILE_KEY,
  createDefaultLearnerProfile,
  loadLearnerProfile,
  saveLearnerProfile,
  computeGrammarHealth,
  extractActiveBaustellen,
  computeNotenpunkte,
  updateLearnerProfileFromSignals,
  recordDrillSessionUpdate,
  buildLearnerSystemPrompt,
  createLearnerProfileController,
} from '../learner-profile.js';

const rules = [
  { id: 'FRONTED_TIME_COMMA', name: 'Fronted Time Comma' },
  { id: 'IF_CLAUSE_TYPE_3', name: 'If-Clause Type 3' },
  { id: 'CONNECTOR_USAGE', name: 'Connector Usage' },
];

function state(status, score = 0.5, hits = 0, misses = 0) {
  return { mastery_score: score, total_hits: hits, total_misses: misses, status };
}

const grammarProfile = {
  FRONTED_TIME_COMMA: state('critical', 0.3, 1, 5),
  IF_CLAUSE_TYPE_3: state('unstable', 0.6, 2, 2),
  CONNECTOR_USAGE: state('mastered', 0.9, 5, 0),
};

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('createDefaultLearnerProfile: Spec-Form, Arrays geklont', () => {
  const a = createDefaultLearnerProfile();
  const b = createDefaultLearnerProfile();
  assert.equal(a.profil_meta.ziel, 'Englisch Abitur-LK');
  assert.equal(a.lern_rhythmus.durchschnittliche_session_min, 14);
  assert.deepEqual(a.sprache_und_stil.lieblings_themen, ['Technologie & KI', 'Psychologie', 'Gesellschaftskritik']);
  assert.equal(a.sprache_und_stil.aktive_grammatik_baustellen.length, 0);
  a.sprache_und_stil.lieblings_themen.push('X');
  assert.equal(b.sprache_und_stil.lieblings_themen.length, 3);
});

test('computeNotenpunkte: deterministische 0–15-Skala inkl. neutralem Fallback', () => {
  assert.equal(computeNotenpunkte({ grammarHealth: 0.5, masteryRatio: 0.5, retention: 0.9 }), 9.5);
  assert.equal(computeNotenpunkte({ grammarHealth: 0.85, masteryRatio: 0.85, retention: 0.9 }), 13.3);
  assert.equal(computeNotenpunkte({ grammarHealth: 1, masteryRatio: 1, retention: 0.92 }), 14.9);
  assert.equal(computeNotenpunkte({ grammarHealth: 0.5, masteryRatio: null, retention: 0.9 }), 9.5);
});

test('extractActiveBaustellen: nur critical/unstable, sortiert nach Schwere dann Score', () => {
  assert.deepEqual(extractActiveBaustellen(grammarProfile, rules, 5), [
    'FRONTED_TIME_COMMA',
    'IF_CLAUSE_TYPE_3',
  ]);
  assert.deepEqual(extractActiveBaustellen({}, rules, 5), []);
});

test('computeGrammarHealth: neutral 0.5 ohne Tests, sonst Mittel über getestete Regeln', () => {
  assert.ok(Math.abs(computeGrammarHealth(grammarProfile, rules) - 0.6) < 1e-9);
  assert.equal(computeGrammarHealth({ FRONTED_TIME_COMMA: state('untested', 0.5) }, rules), 0.5);
  assert.equal(computeGrammarHealth({}, rules), 0.5);
});
test('updateLearnerProfileFromSignals: Baustellen + Notenpunkte + Rhythmus-EWMA', () => {
  const next = updateLearnerProfileFromSignals(createDefaultLearnerProfile(), {
    grammarProfile,
    rules,
    signals: { masteryRatio: 0.8, retention: 0.9, avgSessionMinutes: 20 },
    nowIso: '2026-12-12T00:00:00.000Z',
  });
  assert.deepEqual(next.sprache_und_stil.aktive_grammatik_baustellen, [
    'FRONTED_TIME_COMMA',
    'IF_CLAUSE_TYPE_3',
  ]);
  assert.equal(next.profil_meta.aktueller_stand_notenpunkte, 11.6);
  assert.equal(next.lern_rhythmus.durchschnittliche_session_min, 15.5);
  assert.equal(next.updated_at, '2026-12-12T00:00:00.000Z');
});

test('recordDrillSessionUpdate: Themen hochziehen, Füllwörter erkennen, Schwelle wachsen', () => {
  const next = recordDrillSessionUpdate(createDefaultLearnerProfile(), {
    transcript: 'I basically think technology and AI are very important for the environment and society.',
    durationMs: 30 * 60000,
    nowIso: '2026-12-12T00:00:00.000Z',
  });
  assert.equal(next.sprache_und_stil.lieblings_themen[0], 'Technologie & KI');
  assert.ok(next.sprache_und_stil.lieblings_themen.includes('Umwelt & Natur'));
  assert.equal(next.sprache_und_stil.typische_fuellwoerter[0], 'very important');
  assert.ok(next.sprache_und_stil.typische_fuellwoerter.includes('basically'));
  assert.equal(next.lern_rhythmus.durchschnittliche_session_min, 18);
  assert.equal(next.lern_rhythmus.abbruch_schwelle_min, 24);
});

test('buildLearnerSystemPrompt: enthält Profil-Felder + aktive Baustellen', () => {
  const prof = updateLearnerProfileFromSignals(createDefaultLearnerProfile(), {
    grammarProfile,
    rules,
    signals: { masteryRatio: 0.8, retention: 0.9 },
  });
  const prompt = buildLearnerSystemPrompt(prof);
  assert.ok(prompt.includes('Englisch Abitur-LK'));
  assert.ok(prompt.includes('Aktive Grammatik-Baustellen'));
  assert.ok(prompt.includes('FRONTED_TIME_COMMA'));
  assert.ok(prompt.includes('Verhaltensregeln'));
});

test('Storage-Roundtrip: Profil persistiert und wird korrekt geladen', () => {
  const s = fakeStorage();
  const def = loadLearnerProfile(s);
  assert.equal(def.profil_meta.ziel, 'Englisch Abitur-LK');

  def.profil_meta.aktueller_stand_notenpunkte = 12.5;
  def.sprache_und_stil.aktive_grammatik_baustellen = ['FRONTED_TIME_COMMA'];
  saveLearnerProfile(def, s);

  const loaded = loadLearnerProfile(s);
  assert.equal(loaded.profil_meta.aktueller_stand_notenpunkte, 12.5);
  assert.deepEqual(loaded.sprache_und_stil.aktive_grammatik_baustellen, ['FRONTED_TIME_COMMA']);
  assert.equal(s.getItem(LEARNER_PROFILE_KEY).includes('12.5'), true);
});

test('Controller: refresh + buildSystemPrompt + recordDrillSession (netzwerkfrei)', () => {
  const s = fakeStorage();
  const ctrl = createLearnerProfileController({
    getGrammarProfile: () => grammarProfile,
    getRules: () => rules,
    getFsrsSignals: () => ({ masteryRatio: 0.8, retention: 0.9, avgSessionMinutes: null }),
    storage: s,
  });

  const refreshed = ctrl.refresh();
  assert.deepEqual(refreshed.sprache_und_stil.aktive_grammatik_baustellen, [
    'FRONTED_TIME_COMMA',
    'IF_CLAUSE_TYPE_3',
  ]);
  assert.equal(refreshed.profil_meta.aktueller_stand_notenpunkte, 11.6);

  const prompt = ctrl.buildSystemPrompt();
  assert.ok(prompt.includes('FRONTED_TIME_COMMA'));

  const after = ctrl.recordDrillSession({ transcript: 'I like technology', durationMs: 30 * 60000 });
  assert.equal(after.lern_rhythmus.durchschnittliche_session_min, 18);

  assert.equal(ctrl.reset().sprache_und_stil.aktive_grammatik_baustellen.length, 0);
});

