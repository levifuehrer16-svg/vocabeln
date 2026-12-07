import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchedulerService } from '../fsrs-scheduler.js';
import {
  FSRS_OPTIMIZER_THRESHOLD,
  collectReviewHistory,
  optimizeFsrs6WeightsAsync,
} from '../fsrs-optimizer.js';
import { checkParameters, default_w, Rating } from '../vendor/ts-fsrs.js';

function buildSyntheticCardSequences({ cardCount = 60, reviewsPerCard = 9, failRate = 0.25 } = {}) {
  const sequences = [];
  const startMs = Date.parse('2026-06-01T09:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  for (let c = 0; c < cardCount; c++) {
    const seq = [];
    let t = startMs + c * 60 * 1000;
    for (let r = 0; r < reviewsPerCard; r++) {
      // Systematische Lernkurve mit gelegentlichem Same-Day-Step + wachsenden Abständen
      const isFail = ((c * 7 + r * 3) % 100) < failRate * 100;
      const rating = r === 0 && isFail
        ? Rating.Again
        : isFail
          ? Rating.Again
          : (r % 4 === 0 ? Rating.Easy : Rating.Good);
      seq.push({ tsMs: t, rating });
      t += r === 0 ? 15 * 60 * 1000 : Math.max(1, r) * dayMs;
    }
    sequences.push(seq);
  }
  return sequences;
}

test('FSRS-6 Same-Day-Review-Logik aktiv & dynamische Gewichts-Umschaltung', () => {
  const svc = createSchedulerService();
  const infoBefore = svc.getActiveWeightsInfo();
  assert.equal(infoBefore.enableShortTerm, true);
  assert.equal(infoBefore.isPersonalized, false);
  assert.equal(infoBefore.parameterCount, 21);
  assert.equal(infoBefore.optimizerThreshold, FSRS_OPTIMIZER_THRESHOLD);

  // Same-Day Review: 09:00 Good, 14:00 Good (selber Tag, < 24h)
  const t1 = new Date('2026-12-07T09:00:00.000Z');
  const t2 = new Date('2026-12-07T14:00:00.000Z');
  const c0 = svc.createCard({ word_type: 'noun', deck_id: 'default', now: t1 });
  const r1 = svc.reviewCard(c0, 'Good', { now: t1, schedulerOptions: { enable_fuzz: false } }).card;
  const r2 = svc.reviewCard(r1, 'Good', { now: t2, schedulerOptions: { enable_fuzz: false } }).card;
  assert.ok(r2.stability > 0, 'Same-day review should preserve positive FSRS-6 stability');
  assert.equal(r2.reps, 2);

  // Gewichts-Umschaltung & Reset testen
  const custom = [...default_w];
  custom[0] = 0.35;
  const infoCustom = svc.setCustomWeights(custom);
  assert.equal(infoCustom.isPersonalized, true);
  assert.ok(Math.abs(infoCustom.weights[0] - 0.35) < 1e-6);

  const infoReset = svc.setCustomWeights(null);
  assert.equal(infoReset.isPersonalized, false);
  assert.deepEqual(infoReset.weights, [...default_w]);
});

test('FSRS-6 Optimizer: Unter 500 Reviews bleiben strikt die offiziellen Standard-Gewichte aktiv', async () => {
  const seqBelow = buildSyntheticCardSequences({ cardCount: 30, reviewsPerCard: 4 }); // 120 Reviews
  const res = await optimizeFsrs6WeightsAsync(seqBelow, { yieldMs: 0 });
  assert.equal(res.status, 'below_threshold');
  assert.equal(res.totalReviews, 120);
  assert.equal(res.isPersonalized, false);
  assert.deepEqual(res.weights, [...default_w]);
});

test('FSRS-6 Optimizer: Ab >= 500 Reviews werden 21 valide Parameter lokal optimiert', async () => {
  const seqAbove = buildSyntheticCardSequences({ cardCount: 68, reviewsPerCard: 8, failRate: 0.3 }); // 544 Reviews
  const tStart = Date.now();
  const res = await optimizeFsrs6WeightsAsync(seqAbove, { maxPasses: 2, yieldMs: 0 });
  const elapsedMs = Date.now() - tStart;

  assert.equal(res.totalReviews, 544);
  assert.equal(res.weights.length, 21);
  assert.doesNotThrow(() => checkParameters(res.weights));
  assert.ok(res.optimizedLoss <= res.baseLoss, `Expected optimizedLoss (${res.optimizedLoss}) <= baseLoss (${res.baseLoss})`);
  assert.ok(elapsedMs < 3000, `Expected background optimizer < 3000ms, took ${elapsedMs}ms`);
});

test('collectReviewHistory sammelt & dedupliziert reviewLog über Progress + Daily Loop', () => {
  const ts = '2026-12-07T10:00:00.000Z';
  const { totalReviews, cardSequences } = collectReviewHistory(
    {
      w1: { reviewLog: [{ timestamp: ts, rating: 'Good' }, { timestamp: ts, rating: 'Good' }] },
      w2: { reviewLog: [{ at: '2026-12-07T11:00:00.000Z', outcome: 'fail' }] },
    },
    {
      w3: { reviewLog: [{ timestamp: '2026-12-07T12:00:00.000Z', rating_code: 4 }] },
    }
  );
  assert.equal(totalReviews, 3);
  assert.equal(cardSequences.length, 3);
});
