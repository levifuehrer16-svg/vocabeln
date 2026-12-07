import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isFalseFriend,
  isGermanCognateUpgrade,
  getEffectiveLevel,
  selectSweetSpotDailyPackage,
} from '../sweet-spot.js';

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
