import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isFalseFriend,
  isGermanCognateUpgrade,
  getEffectiveLevel,
  selectSweetSpotDailyPackage,
  isSevereFsrsTroublemaker,
} from '../sweet-spot.js';
import { buildNewOnlyCalendarMap } from '../vocab-calendar.js';
import { getSynonymBranch } from '../synonym-branches.js';

const vocabJson = JSON.parse(
  fs.readFileSync(new URL('../data/vocab.json', import.meta.url), 'utf8')
);
const byWord = new Map(vocabJson.map((w) => [w.word.toLowerCase(), w]));

test('C1/C2 Kognaten-Upgrade: erkennt leicht aus dem Deutschen ableitbare C1/C2-Vokabeln', () => {
  for (const word of ['pragmatic', 'coherent', 'eloquent', 'nuance', 'turbulent', 'catalyst']) {
    const item = byWord.get(word);
    assert.ok(item, `Missing ${word} in vocab.json`);
    assert.equal(item.level, 'C1');
    assert.equal(isGermanCognateUpgrade(item), true, `Expected ${word} (${item.translation}) to be cognate`);
    const eff = getEffectiveLevel(item);
    assert.equal(eff.effectiveLevel, 'B1');
    assert.equal(eff.isSweetSpot, true);
    assert.equal(eff.isCognateUpgrade, true);
    assert.equal(eff.upgradeLabel, 'C1 → B1 Upgrade');
  }

  const c2Synth = { id: 'c2-synth-1', word: 'paradigm', translation: 'Paradigma, Denkmuster', level: 'C2' };
  assert.equal(isGermanCognateUpgrade(c2Synth), true);
  assert.equal(getEffectiveLevel(c2Synth).effectiveLevel, 'B1');
  assert.equal(getEffectiveLevel(c2Synth).upgradeLabel, 'C2 → B1 Upgrade');

  const taggedSynth = { id: 'c2-tag-1', word: 'zeitgeist', translation: 'Geist der Zeit', level: 'C2', tags: ['cognate'] };
  assert.equal(isGermanCognateUpgrade(taggedSynth), true);
  assert.equal(getEffectiveLevel(taggedSynth).effectiveLevel, 'B1');
});

test('C1/C2 Kognaten-Upgrade: stuft nicht-ableitbare C1-Wörter und Falsche Freunde NICHT hoch', () => {
  for (const word of ['abolish', 'scrutiny', 'ubiquitous', 'alleviate', 'arbitrary']) {
    const item = byWord.get(word);
    assert.ok(item, `Missing ${word} in vocab.json`);
    assert.equal(isGermanCognateUpgrade(item), false, `Did not expect ${word} (${item.translation}) to be cognate`);
    const eff = getEffectiveLevel(item);
    assert.equal(eff.effectiveLevel, 'C1');
    assert.equal(eff.isSweetSpot, false);
  }

  const falseFriendExplicit = {
    id: 'ff-1',
    word: 'concise',
    translation: 'konzis, knapp',
    level: 'C1',
    falseFriend: true,
  };
  assert.equal(isFalseFriend(falseFriendExplicit), true);
  assert.equal(isGermanCognateUpgrade(falseFriendExplicit), false);

  const falseFriendMnem = {
    id: 'ff-2',
    word: 'actual',
    translation: 'aktuell',
    level: 'C1',
    mnemonic: 'Klassischer Falscher Freund zu deutsch aktuell!',
  };
  assert.equal(isFalseFriend(falseFriendMnem), true);
  assert.equal(isGermanCognateUpgrade(falseFriendMnem), false);
});

test('Tagespaket-Sortierung: Fällige Sweet-Spot-Karten zuerst, dann weitere Fällige, dann neue Sweet-Spot & Kognaten-Upgrades', () => {
  const today = '2026-12-07';
  const candidates = [
    { id: 'new_c1_hard', word: 'scrutiny', translation: 'genaue Prüfung', level: 'C1' },
    { id: 'new_b2', word: 'sustainable', translation: 'nachhaltig', level: 'B2' },
    { id: 'new_b1', word: 'achieve', translation: 'erreichen', level: 'B1' },
    { id: 'new_c1_cog', word: 'pragmatic', translation: 'pragmatisch', level: 'C1' },
    { id: 'due_c1_hard', word: 'ubiquitous', translation: 'allgegenwärtig', level: 'C1' },
    { id: 'due_b1', word: 'prepare', translation: 'vorbereiten', level: 'B1' },
    { id: 'due_c2_cog', word: 'coherent', translation: 'kohärent', level: 'C2' },
  ];

  const progress = {
    due_c1_hard: { status: 'learning', nextDueAt: '2026-12-06', fsrs: { due: '2026-12-06T08:00:00.000Z' } },
    due_b1: { status: 'learning', nextDueAt: '2026-12-07', fsrs: { due: '2026-12-07T08:00:00.000Z' } },
    due_c2_cog: { status: 'learning', nextDueAt: '2026-12-05', fsrs: { due: '2026-12-05T08:00:00.000Z' } },
  };

  const pkg = selectSweetSpotDailyPackage({
    candidates,
    progress,
    dailyGoal: 6,
    todayKey: today,
    nowMs: Date.parse('2026-12-07T12:00:00.000Z'),
    shuffleFn: (arr) => [...arr],
  });

  // First two MUST be due sweet-spot (due_c2_cog is oldest overdue sweet-spot, then due_b1)
  assert.deepEqual(pkg.ids.slice(0, 2), ['due_c2_cog', 'due_b1']);
  // Next MUST be due non-sweet-spot (due_c1_hard)
  assert.equal(pkg.ids[2], 'due_c1_hard');
  // Next MUST be new sweet-spot (new_b1 + new_c1_cog), BEFORE new B2/C1 non-cognate
  assert.ok(pkg.ids.slice(3, 5).includes('new_b1'));
  assert.ok(pkg.ids.slice(3, 5).includes('new_c1_cog'));
  // Remaining 1 slot out of 6 goes to new_b2 or new_c1_hard
  assert.equal(pkg.ids.length, 6);
  assert.equal(pkg.stats.dueSweetSpotCount, 2);
  assert.equal(pkg.stats.dueOtherCount, 1);
  assert.equal(pkg.stats.cognateUpgradeCount, 2);
});

test('Festes Tageskontingent neuer Karten (~5 anspruchsvoll + max. 3 leicht/ableitbar) nach fälligen Wiederholungen', () => {
  const today = '2026-12-07';
  const candidates = [
    { id: 'due_1', word: 'prepare', translation: 'vorbereiten', level: 'B1' },
    { id: 'due_2', word: 'scrutiny', translation: 'genaue Prüfung', level: 'C1' },
    // 6 light / cognate new words
    { id: 'light_1', word: 'achieve', translation: 'erreichen', level: 'B1' },
    { id: 'light_2', word: 'decide', translation: 'entscheiden', level: 'A2' },
    { id: 'light_3', word: 'pragmatic', translation: 'pragmatisch', level: 'C1' },
    { id: 'light_4', word: 'coherent', translation: 'kohärent', level: 'C2' },
    { id: 'light_5', word: 'simple', translation: 'einfach', level: 'A2' },
    // 8 challenging new words (B2 / non-cognate C1/C2)
    { id: 'hard_1', word: 'ubiquitous', translation: 'allgegenwärtig', level: 'C1' },
    { id: 'hard_2', word: 'alleviate', translation: 'lindern', level: 'C1' },
    { id: 'hard_3', word: 'arbitrary', translation: 'willkürlich', level: 'C1' },
    { id: 'hard_4', word: 'abolish', translation: 'abschaffen', level: 'B2' },
    { id: 'hard_5', word: 'sustainable', translation: 'nachhaltig', level: 'B2' },
    { id: 'hard_6', word: 'ephemeral', translation: 'flüchtig', level: 'C2' },
    { id: 'hard_7', word: 'mitigate', translation: 'abmildern', level: 'C1' },
  ];

  const progress = {
    due_1: { status: 'learning', nextDueAt: '2026-12-07', fsrs: { due: '2026-12-07T08:00:00.000Z' } },
    due_2: { status: 'learning', nextDueAt: '2026-12-06', fsrs: { due: '2026-12-06T08:00:00.000Z' } },
  };

  const pkg = selectSweetSpotDailyPackage({
    candidates,
    progress,
    dailyGoal: 20,
    todayKey: today,
    nowMs: Date.parse('2026-12-07T12:00:00.000Z'),
    shuffleFn: (arr) => [...arr],
  });

  // Due reviews first
  assert.deepEqual(pkg.ids.slice(0, 2), ['due_1', 'due_2']);
  // Fixed new quota: max 3 light/cognate + max 5 challenging = 8 new cards (total 10)
  assert.equal(pkg.stats.newSweetSpotCount, 3);
  assert.equal(pkg.stats.newChallengingCount, 5);
  assert.equal(pkg.ids.length, 10);
});

test('Kalender zeigt strikt nur neue Vokabeln an, niemals FSRS-Wiederholungen', () => {
  const log = {
    '2026-12-07': [
      { id: 'new_1', word: 'scrutiny', translation: 'Prüfung', language: 'en', source: 'new_daily' },
      { id: 'rep_1', word: 'prepare', translation: 'vorbereiten', language: 'en', source: 'learning' },
    ],
  };
  const progress = {
    rep_2: {
      status: 'learning',
      lastReviewed: '2026-12-07T10:00:00.000Z',
      reviewLog: [
        { at: '2026-12-01T09:00:00.000Z', rating: 3 },
        { at: '2026-12-07T10:00:00.000Z', rating: 3 },
      ],
    },
  };
  const lookup = new Map([
    ['rep_2', { id: 'rep_2', word: 'coherent', translation: 'kohärent', language: 'en' }],
  ]);

  const map = buildNewOnlyCalendarMap(log, progress, lookup);
  assert.deepEqual(
    (map['2026-12-07'] || []).map((x) => x.id),
    ['new_1']
  );
  // First-ever learning contact for rep_2 stays on 2026-12-01, NOT 2026-12-07
  assert.deepEqual(
    (map['2026-12-01'] || []).map((x) => x.id),
    ['rep_2']
  );
});

test('Gravierende FSRS-Sorgenkinder erscheinen heute klar markiert im Kalender, normale Wiederholungen nicht', () => {
  const progress = {
    normal_rep: {
      status: 'learning',
      repetitions: 3,
      lapses: 0,
      fsrs: { lapses: 0, reps: 3, stability: 8.5, difficulty: 4.5 },
      reviewLog: [{ at: '2026-12-01T09:00:00.000Z', rating: 3 }],
    },
    trouble_card: {
      status: 'learning',
      repetitions: 4,
      lapses: 4,
      timesAgain: 4,
      fsrs: { lapses: 4, reps: 4, stability: 0.6, difficulty: 8.8 },
      reviewLog: [{ at: '2026-12-02T09:00:00.000Z', rating: 1 }],
    },
  };
  assert.equal(isSevereFsrsTroublemaker(progress.normal_rep), false);
  assert.equal(isSevereFsrsTroublemaker(progress.trouble_card), true);

  const lookup = new Map([
    ['normal_rep', { id: 'normal_rep', word: 'prepare', translation: 'vorbereiten', language: 'en' }],
    ['trouble_card', { id: 'trouble_card', word: 'ubiquitous', translation: 'allgegenwärtig', language: 'en' }],
  ]);

  const map = buildNewOnlyCalendarMap({}, progress, lookup, '2026-12-07');
  const todayList = map['2026-12-07'] || [];
  assert.equal(todayList.length, 1);
  assert.equal(todayList[0].id, 'trouble_card');
  assert.equal(todayList[0].isTroublemaker, true);
  assert.equal(todayList[0].source, 'fsrs_troublemaker');
  assert.match(todayList[0].troubleReason, /4 Lapses/);
});

test('Kalender plant neue Tagesvokabeln deterministisch für heute und kommende Tage ohne Überschneidung', () => {
  const candidates = [];
  for (let i = 1; i <= 15; i++) {
    candidates.push({ id: `hard_${i}`, word: `hardword${i}`, translation: `schwer${i}`, level: 'C1' });
  }
  for (let i = 1; i <= 10; i++) {
    candidates.push({ id: `light_${i}`, word: `lightword${i}`, translation: `leicht${i}`, level: 'B1' });
  }
  const lookup = new Map(candidates.map((c) => [c.id, c]));

  const map = buildNewOnlyCalendarMap({}, {}, lookup, '2026-12-07', candidates, 2);
  const day0 = (map['2026-12-07'] || []).map((x) => x.id);
  const day1 = (map['2026-12-08'] || []).map((x) => x.id);
  const day2 = (map['2026-12-09'] || []).map((x) => x.id);

  assert.equal(day0.length, 8);
  assert.equal(day1.length, 8);
  assert.equal(day2.length, 8);

  const uniqueAll = new Set([...day0, ...day1, ...day2]);
  assert.equal(uniqueAll.size, 24, 'Upcoming days must not repeat planned new words');
});

test('Wortast-Synonyme: verbindet Wörter mit klaren Verwendungsnuancen', () => {
  const branch = getSynonymBranch({ id: 'x1', word: 'alleviate', translation: 'lindern', level: 'C1' }, vocabJson);
  assert.ok(branch, 'Expected curated Wortast for alleviate');
  assert.equal(branch.siblings.length, 4);
  assert.equal(branch.siblings.find((s) => s.word === 'alleviate')?.isCurrent, true);
  assert.ok(branch.siblings.some((s) => s.word === 'mitigate' && /Risiko/i.test(s.nuance)));
});




