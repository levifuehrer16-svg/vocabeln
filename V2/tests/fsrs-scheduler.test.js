import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchedulerService } from '../fsrs-scheduler.js';

const BASE_NOW = new Date('2026-12-06T12:00:00.000Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;

test('FSRS-6 library check: 21 parameters w0-w20 including trainable decay w20', () => {
  const svc = createSchedulerService();
  const info = svc.getLibraryInfo();
  assert.equal(info.library, 'ts-fsrs');
  assert.equal(info.fsrsVersion, 'FSRS-6');
  assert.equal(info.parameterCount, 21);
  assert.equal(typeof info.decayParameterW20, 'number');
  assert.ok(info.decayParameterW20 > 0);
});

test('Unit 1: Neue Karte + Good ergibt due in der Zukunft (UTC)', () => {
  const svc = createSchedulerService();
  const card = svc.createCard({ word_type: 'noun', deck_id: 'default', now: BASE_NOW });
  const { card: nextCard, log } = svc.reviewCard(card, 'Good', {
    now: BASE_NOW,
    duration_ms: 1450,
  });

  assert.ok(new Date(nextCard.due).getTime() > BASE_NOW.getTime(), 'due must be in the future');
  assert.equal(nextCard.last_review, BASE_NOW.toISOString());
  assert.equal(nextCard.reps, 1);
  assert.equal(log.rating, 'Good');
  assert.equal(log.duration_ms, 1450);
  assert.ok(log.timestamp.endsWith('Z'), 'timestamp must be UTC ISO');
});

test('Unit 2: Again senkt die Stability einer gelernten Karte', () => {
  const svc = createSchedulerService();
  let card = svc.createCard({ word_type: 'noun', deck_id: 'default', now: BASE_NOW });

  // Graduate card to Review state with high stability
  let t = new Date(BASE_NOW);
  card = svc.reviewCard(card, 'Easy', { now: t }).card;
  t = new Date(card.due);
  card = svc.reviewCard(card, 'Good', { now: t }).card;
  const stabilityBeforeAgain = card.stability;
  assert.ok(stabilityBeforeAgain > 5, 'expected stability > 5 before lapse');

  // Now rate Again
  t = new Date(card.due);
  const { card: lapsedCard } = svc.reviewCard(card, 'Again', { now: t });
  assert.ok(
    lapsedCard.stability < stabilityBeforeAgain,
    `expected stability (${lapsedCard.stability}) < previous (${stabilityBeforeAgain})`
  );
  assert.equal(lapsedCard.state, 'Relearning');
  assert.equal(lapsedCard.lapses, 1);
});

test('Unit 3: Easy ergibt ein längeres Intervall als Good', () => {
  const svc = createSchedulerService();
  const card = svc.createCard({ word_type: 'noun', deck_id: 'default', now: BASE_NOW });

  const goodRes = svc.reviewCard(card, 'Good', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  });
  const easyRes = svc.reviewCard(card, 'Easy', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  });

  const goodIntervalMs = new Date(goodRes.card.due).getTime() - BASE_NOW.getTime();
  const easyIntervalMs = new Date(easyRes.card.due).getTime() - BASE_NOW.getTime();
  assert.ok(
    easyIntervalMs > goodIntervalMs,
    `expected Easy interval (${easyIntervalMs}ms) > Good interval (${goodIntervalMs}ms)`
  );
});

test('Unit 4: Höheres desired_retention ergibt kürzere Intervalle', () => {
  const svc = createSchedulerService();

  // Build identical Review cards for oxford5000 (0.88) vs abitur (0.92)
  const cardLow = svc.createCard({ word_type: 'noun', deck_id: 'oxford5000', now: BASE_NOW });
  const cardHigh = svc.createCard({ word_type: 'noun', deck_id: 'abitur', now: BASE_NOW });

  const rLow1 = svc.reviewCard(cardLow, 'Easy', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  }).card;
  const rHigh1 = svc.reviewCard(cardHigh, 'Easy', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  }).card;

  const rLow2 = svc.reviewCard(rLow1, 'Good', {
    now: new Date(rLow1.due),
    schedulerOptions: { enable_fuzz: false },
  }).card;
  const rHigh2 = svc.reviewCard(rHigh1, 'Good', {
    now: new Date(rHigh1.due),
    schedulerOptions: { enable_fuzz: false },
  }).card;

  assert.ok(
    rHigh2.scheduled_days < rLow2.scheduled_days,
    `expected 0.92 retention interval (${rHigh2.scheduled_days}d) < 0.88 retention interval (${rLow2.scheduled_days}d)`
  );
});

test('Ext 1: Ein Verb startet schwieriger und mit kürzerem ersten Intervall als ein Nomen', () => {
  const svc = createSchedulerService();
  const nounCard = svc.createCard({ word_type: 'noun', deck_id: 'default', now: BASE_NOW });
  const verbCard = svc.createCard({ word_type: 'verb', deck_id: 'default', now: BASE_NOW });

  const nounRes = svc.reviewCard(nounCard, 'Easy', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  }).card;
  const verbRes = svc.reviewCard(verbCard, 'Easy', {
    now: BASE_NOW,
    schedulerOptions: { enable_fuzz: false },
  }).card;

  assert.ok(
    verbRes.difficulty > nounRes.difficulty,
    `expected verb difficulty (${verbRes.difficulty}) > noun difficulty (${nounRes.difficulty})`
  );
  assert.ok(
    new Date(verbRes.due).getTime() < new Date(nounRes.due).getTime(),
    `expected verb first due (${verbRes.due}) < noun first due (${nounRes.due})`
  );
});

test('Ext 2: Karte wird bei 8 Lapses zum Leech, Intervall bleibt <= 3 Tage, und löst sich nach 4 Good in Folge', () => {
  const svc = createSchedulerService();
  let t = new Date(BASE_NOW);
  let card = svc.createCard({ word_type: 'noun', deck_id: 'default', now: t });

  // Graduate to Review
  card = svc.reviewCard(card, 'Easy', { now: t, schedulerOptions: { enable_fuzz: false } }).card;

  // Trigger 8 lapses (Review -> Again -> Good back to Review -> Again ...)
  for (let i = 0; i < 8; i++) {
    t = new Date(card.due);
    card = svc.reviewCard(card, 'Again', { now: t, schedulerOptions: { enable_fuzz: false } }).card;
    if (i < 7) {
      // Graduate back from Relearning to Review so next Again counts as a lapse
      t = new Date(card.due);
      card = svc.reviewCard(card, 'Good', { now: t, schedulerOptions: { enable_fuzz: false } }).card;
      if (card.state !== 'Review') {
        t = new Date(card.due);
        card = svc.reviewCard(card, 'Good', { now: t, schedulerOptions: { enable_fuzz: false } }).card;
      }
    }
  }

  assert.equal(card.lapses, 8);
  assert.equal(card.leech, true);
  assert.ok(card.leech_hint, 'expected leech_hint to be present');

  // Even with Easy, interval must stay <= maxIntervalDays (3 days) while leech is active
  t = new Date(card.due);
  const leechEasy = svc.reviewCard(card, 'Easy', {
    now: t,
    schedulerOptions: { enable_fuzz: false },
  }).card;
  const intervalDays = (new Date(leechEasy.due).getTime() - t.getTime()) / MS_PER_DAY;
  assert.ok(intervalDays <= 3, `expected leech interval (${intervalDays}d) <= 3d`);

  // 4 Good in a row resolve the leech flag (note: leechEasy already counted 1, let's test 4 Good from a fresh leech state)
  for (let g = 0; g < 4; g++) {
    t = new Date(card.due);
    card = svc.reviewCard(card, 'Good', { now: t, schedulerOptions: { enable_fuzz: false } }).card;
  }
  assert.equal(card.leech, false, 'expected leech flag to be cleared after 4 Good in a row');
});

test('Ext 3: Ungültige desired_retention wird abgelehnt (außerhalb 0.88-0.92)', () => {
  const svc = createSchedulerService();
  const card = svc.createCard({ word_type: 'noun', deck_id: 'default', now: BASE_NOW });

  assert.throws(() => svc.validateDesiredRetention(0.87), /außerhalb/i);
  assert.throws(() => svc.validateDesiredRetention(0.93), /außerhalb/i);
  assert.throws(() => svc.validateDesiredRetention(Number.NaN), /Ungültige/i);
  assert.throws(
    () => svc.reviewCard(card, 'Good', { now: BASE_NOW, desired_retention: 0.95 }),
    /außerhalb/i
  );
  assert.equal(svc.getDeckRetention('abitur'), 0.92);
  assert.equal(svc.getDeckRetention('oxford5000'), 0.88);
  assert.equal(svc.getDeckRetention('default'), 0.9);
});
