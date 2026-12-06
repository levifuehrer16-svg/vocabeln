import assert from 'node:assert/strict';
import { createSchedulerService } from '../fsrs-scheduler.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Deterministic PRNG (Mulberry32) for reproducible 1000-review simulation.
 */
function createRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runSimulation({ totalReviews = 1000, targetRetention = 0.9, fixedRecallRate = 0.9 } = {}) {
  const svc = createSchedulerService();
  const rng = createRng(20261206);
  const start = new Date('2026-01-01T08:00:00.000Z');

  // Pool of 120 vocabulary cards
  const cards = Array.from({ length: 120 }, (_, idx) =>
    svc.createCard({
      word_type: idx % 5 === 0 ? 'verb' : 'noun',
      deck_id: 'default',
      now: start,
    })
  );

  let reviewCount = 0;
  let recalledCount = 0;
  let predictedRetentionSum = 0;
  let maturePredictedSum = 0;
  let matureCount = 0;

  // Always pick the earliest due card
  while (reviewCount < totalReviews) {
    cards.sort((a, b) => new Date(a.due).getTime() - new Date(b.due).getTime());
    const idx = 0;
    const card = cards[idx];
    const now = new Date(Math.max(start.getTime(), new Date(card.due).getTime()));

    // Predicted retrievability right before answering
    const isMature = card.state === 'Review' && card.reps >= 2;
    const predictedR = card.state === 'New' ? fixedRecallRate : svc.getRetrievability(card, now);

    const recalled = rng() < fixedRecallRate;
    const rating = recalled ? 'Good' : 'Again';

    if (recalled) recalledCount += 1;
    predictedRetentionSum += predictedR;
    if (isMature) {
      maturePredictedSum += predictedR;
      matureCount += 1;
    }

    const { card: nextCard } = svc.reviewCard(card, rating, {
      now,
      desired_retention: targetRetention,
      duration_ms: 1200 + Math.round(rng() * 1800),
    });

    cards[idx] = nextCard;
    reviewCount += 1;
  }

  const meanPredictedR = predictedRetentionSum / reviewCount;
  const meanMaturePredictedR = matureCount > 0 ? maturePredictedSum / matureCount : meanPredictedR;
  const observedRecallRate = recalledCount / reviewCount;
  const diff = Math.abs(meanMaturePredictedR - targetRetention);

  console.log('=== FSRS-6 1000-Review Simulation ===');
  console.log(`Total Reviews:              ${reviewCount}`);
  console.log(`Target Retention:           ${(targetRetention * 100).toFixed(2)}%`);
  console.log(`Fixed Recall Rate:          ${(fixedRecallRate * 100).toFixed(2)}%`);
  console.log(`Observed Recall Rate:       ${(observedRecallRate * 100).toFixed(2)}%`);
  console.log(`Mean Predicted R (all):     ${(meanPredictedR * 100).toFixed(2)}%`);
  console.log(`Mean Predicted R (Review):  ${(meanMaturePredictedR * 100).toFixed(2)}% (${matureCount} reviews)`);
  console.log(`Deviation from Target:      ${(diff * 100).toFixed(2)}%`);

  assert.equal(reviewCount, 1000);
  assert.ok(
    diff <= 0.03,
    `Expected mean predicted retention (${meanMaturePredictedR.toFixed(4)}) within 3% of target (${targetRetention})`
  );
}

runSimulation();
