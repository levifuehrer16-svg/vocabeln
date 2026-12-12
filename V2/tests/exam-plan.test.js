import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXAM_PLAN_KEY,
  EXAM_TYPES,
  DEFAULT_EXAM_TYPE,
  createDefaultExamPlan,
  normalizeExamPlan,
  loadExamPlan,
  saveExamPlan,
  computeDaysLeft,
  filterVocabByTargetFolders,
  computeReadiness,
  computeDailyMinutes,
  buildDailyEtappe,
  createEmergencySprint,
  computeWeeklyReview,
  createExamPlanController,
} from '../exam-plan.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const NOW = '2026-12-12T09:00:00.000Z';

const rules = [
  { id: 'R1', name: 'Regel Eins' },
  { id: 'R2', name: 'Regel Zwei' },
];

const grammarProfile = {
  R1: { mastery_score: 0.3, total_hits: 1, total_misses: 5, status: 'critical' },
  R2: { mastery_score: 0.9, total_hits: 5, total_misses: 0, status: 'mastered' },
};

const vocab = [
  { id: 'w1', folderId: 'folderA', word: 'alpha', translation: 'Alpha', level: 'B1' },
  { id: 'w2', folderId: 'folderA', word: 'beta', translation: 'Beta', level: 'B2' },
  { id: 'w3', folderId: 'folderB', word: 'gamma', translation: 'Gamma', level: 'B1' },
];

const progress = {
  w1: { status: 'mastered', lastReviewed: '2026-12-10T10:00:00.000Z' },
  w2: { status: 'learning' },
};

test('createDefaultExamPlan & normalizeExamPlan: Spec-Form, Typ-Fallback, Punkte-Klemme', () => {
  const def = createDefaultExamPlan();
  assert.equal(def.examTitle, 'Englisch Klausur Q1');
  assert.equal(def.examType, DEFAULT_EXAM_TYPE);
  assert.equal(def.examType, 'klausur');
  assert.deepEqual(def.targetFolderIds, []);

  assert.equal(normalizeExamPlan(null).examType, 'klausur');
  assert.equal(normalizeExamPlan({ examType: 'foo' }).examType, 'klausur');
  assert.equal(normalizeExamPlan({ examType: 'abitur' }).examType, 'abitur');
  assert.equal(normalizeExamPlan({ targetPoints: 16 }).targetPoints, null);
  assert.equal(normalizeExamPlan({ targetPoints: 3.7 }).targetPoints, 4);
  assert.deepEqual(
    normalizeExamPlan({ targetFolderIds: ['a', '', 'b', 7] }).targetFolderIds,
    ['a', 'b']
  );
  assert.ok(EXAM_TYPES.includes('muendlich'));
});

test('computeDaysLeft: ganze Tage, null bei fehlendem/ungültigem Datum, Klemme bei Vergangenheit', () => {
  assert.equal(computeDaysLeft('2026-12-22', NOW), 10);
  assert.equal(computeDaysLeft('2026-12-12', NOW), 0);
  assert.equal(computeDaysLeft('2026-12-01', NOW), 0);
  assert.equal(computeDaysLeft('', NOW), null);
  assert.equal(computeDaysLeft('not-a-date', NOW), null);
});

test('filterVocabByTargetFolders: leere Liste = alle, sonst exakter Ordner-Filter', () => {
  assert.equal(filterVocabByTargetFolders(vocab, []).length, 3);
  assert.deepEqual(
    filterVocabByTargetFolders(vocab, ['folderA']).map((w) => w.id),
    ['w1', 'w2']
  );
  assert.deepEqual(
    filterVocabByTargetFolders(vocab, ['folderB']).map((w) => w.id),
    ['w3']
  );
});

test('computeReadiness: Ampel aus Mastery + Grammatik, Ordner-Filter ändert Scope', () => {
  const all = computeReadiness({ plan: {}, vocab, progress, grammarProfile, rules, nowIso: NOW });
  assert.equal(all.total, 3);
  assert.equal(all.openCards, 2);
  assert.equal(all.mastered, 1);
  assert.equal(all.trafficLight, 'red');

  const scoped = computeReadiness({
    plan: { targetFolderIds: ['folderA'] },
    vocab,
    progress,
    grammarProfile,
    rules,
    nowIso: NOW,
  });
  assert.equal(scoped.total, 2);
  assert.equal(scoped.openCards, 1);
  assert.equal(scoped.mastered, 1);
  assert.equal(scoped.trafficLight, 'yellow');

  const masteredAll = computeReadiness({
    plan: {},
    vocab,
    progress: {
      w1: { status: 'mastered' },
      w2: { status: 'mastered' },
      w3: { status: 'mastered' },
    },
    grammarProfile: {
      R1: { mastery_score: 0.9, total_hits: 5, total_misses: 0, status: 'mastered' },
      R2: { mastery_score: 0.9, total_hits: 5, total_misses: 0, status: 'mastered' },
    },
    rules,
    nowIso: NOW,
  });
  assert.equal(masteredAll.trafficLight, 'green');
  assert.ok(masteredAll.score >= 78);
});

test('computeDailyMinutes: deterministisch und geklemmt', () => {
  assert.equal(computeDailyMinutes({ openCards: 40, daysLeft: 10, grammarBaustellen: 1 }), 6);
  assert.equal(computeDailyMinutes({ openCards: 1000, daysLeft: 1, grammarBaustellen: 3 }), 45);
  assert.equal(computeDailyMinutes({ openCards: 0, daysLeft: null, grammarBaustellen: 0 }), 3);
  assert.equal(computeDailyMinutes({ openCards: 40, daysLeft: 5, grammarBaustellen: 0 }), 4);
});

test('buildDailyEtappe: 3 Schritte, Ordner-Filter respektiert, Fokus-Regel gewählt', () => {
  const etappe = buildDailyEtappe({
    plan: { examDate: '2026-12-22', examType: 'klausur', targetFolderIds: ['folderA'] },
    vocab,
    progress,
    grammarProfile,
    rules,
    nowIso: NOW,
    todayKey: '2026-12-12',
    shuffleFn: (arr) => [...arr],
  });

  assert.equal(etappe.steps.length, 3);
  assert.equal(etappe.steps[0].id, 'warmup');
  assert.equal(etappe.steps[1].id, 'exam');
  assert.equal(etappe.steps[2].id, 'drill');
  assert.equal(etappe.steps[1].promptType, 'comment');
  assert.equal(etappe.focusRule.rule.id, 'R1');
  assert.equal(etappe.totalMinutes, etappe.steps.reduce((a, s) => a + s.minutes, 0));
  assert.equal(etappe.readiness.openCards, 1);

  // Nur Ordner A (w2), nie w3 (Ordner B) oder gemeistertes w1
  assert.ok(etappe.vocabIds.includes('w2'));
  assert.ok(!etappe.vocabIds.includes('w3'));
  assert.ok(!etappe.vocabIds.includes('w1'));
});

test('createEmergencySprint: 3 Minuten, ≤3 Wörter, mutiert Etappe nicht', () => {
  const etappe = buildDailyEtappe({
    plan: { examDate: '2026-12-22', examType: 'klausur', targetFolderIds: ['folderA'] },
    vocab,
    progress,
    grammarProfile,
    rules,
    nowIso: NOW,
    todayKey: '2026-12-12',
    shuffleFn: (arr) => [...arr],
  });
  const before = etappe.vocabIds.length;

  const sprint = createEmergencySprint({ etappe });
  assert.equal(sprint.totalMinutes, 3);
  assert.equal(sprint.emergency, true);
  assert.equal(sprint.steps[0].id, 'emergency');
  assert.ok(sprint.vocabIds.length <= 3);
  assert.equal(etappe.vocabIds.length, before);
});

test('computeWeeklyReview: gemeisterte Wörter + verbesserte Regeln + Streak', () => {
  const weekly = computeWeeklyReview({
    progress: {
      a: { status: 'mastered', lastReviewed: '2026-12-10T00:00:00.000Z' },
      b: { status: 'mastered', lastReviewed: '2026-12-11T00:00:00.000Z' },
      c: { status: 'mastered', lastReviewed: '2026-11-01T00:00:00.000Z' },
      d: { status: 'learning', lastReviewed: '2026-12-10T00:00:00.000Z' },
    },
    grammarProfile,
    grammarHistory: [
      { ts: '2026-12-10T00:00:00.000Z', rule_id: 'R1', result: 'hit' },
      { ts: '2026-12-11T00:00:00.000Z', rule_id: 'R2', result: 'hit' },
      { ts: '2026-12-10T00:00:00.000Z', rule_id: 'R1', result: 'miss' },
      { ts: '2026-11-01T00:00:00.000Z', rule_id: 'R2', result: 'hit' },
    ],
    streak: { streakDays: 7 },
    nowIso: NOW,
  });
  assert.equal(weekly.masteredWords, 2);
  assert.equal(weekly.improvedRules, 1);
  assert.equal(weekly.streakCount, 7);
  assert.equal(weekly.streakStatus, 'active');
});

test('Storage-Roundtrip & Controller: Klausur-Modus mit Ordner-Filter', () => {
  const s = fakeStorage();
  assert.equal(loadExamPlan(s).examTitle, 'Englisch Klausur Q1');

  saveExamPlan(
    {
      examTitle: 'Französisch Vokabeltest',
      examType: 'vokabeltest',
      examDate: '2026-12-20',
      targetPoints: 12,
      targetFolderIds: ['folderA'],
    },
    s
  );
  const loaded = loadExamPlan(s);
  assert.equal(loaded.examTitle, 'Französisch Vokabeltest');
  assert.equal(loaded.examType, 'vokabeltest');
  assert.equal(loaded.targetPoints, 12);
  assert.deepEqual(loaded.targetFolderIds, ['folderA']);
  assert.ok(s.getItem(EXAM_PLAN_KEY).includes('vokabeltest'));

  const makeDeps = (overrides = {}) => ({
    getVocab: () => vocab,
    getProgress: () => progress,
    getGrammarProfile: () => grammarProfile,
    getRules: () => rules,
    getLearnerProfile: () => null,
    getGrammarHistory: () => [],
    getStreak: () => ({ streakDays: 3 }),
    expandFolderIds: (ids) => ids,
    storage: s,
    ...overrides,
  });

  const ctrl = createExamPlanController(makeDeps());
  ctrl.savePlan({ examType: 'klausur', targetFolderIds: ['folderA'] });
  const snap = ctrl.getSnapshot({ nowIso: NOW });
  assert.equal(snap.plan.examType, 'klausur');
  assert.equal(snap.readiness.total, 2);
  assert.equal(snap.readiness.openCards, 1);
  assert.equal(snap.readiness.daysLeft, 8); // 12-12 -> 12-20
  assert.ok(snap.etappe.vocabIds.includes('w2'));

  // expandFolderIds wird angewendet (Nachkommen-Erweiterung)
  const ctrlExpand = createExamPlanController(
    makeDeps({
      expandFolderIds: (ids) => (ids.includes('folderA') ? ['folderA', 'folderA-child'] : ids),
    })
  );
  ctrlExpand.savePlan({ targetFolderIds: ['folderA'] });
  assert.deepEqual(ctrlExpand.getSnapshot({ nowIso: NOW }).targetFolderIds, [
    'folderA',
    'folderA-child',
  ]);
});

