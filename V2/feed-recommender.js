/**
 * Dopamine Recommendation Engine & Implicit Telemetry Analyzer ("Sucht-Sensor")
 *
 * Implements the 3 core psychological triggers for Comprehensible Input:
 *  1. 70 / 20 / 10 Flow-Zone Rule (70% at 75–85% comprehension, 20% easy 95%+ confidence boosters, 10% stretch)
 *  2. Topic Gravity ("Themen-Sog" driven by high dwellTime, replayCount & Aha! moments; dampened by rapid skips)
 *  3. Invisible Spaced Repetition (re-exposes tapped unknown words inside a NEW clip from a DIFFERENT speaker)
 */

import { CEFR_TO_DIFFICULTY, normalizeLemmaKey } from './feed-schema-data.js';

const CEFR_RANK = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };

/**
 * Computes a normalized TelemetryEvent record from raw playback interaction metrics.
 */
export function computeTelemetryEvent({
  userId = 'local-user',
  clip,
  dwellTimeSec = 0,
  replayCount = 0,
  wordTaps = [],
  longPressTranslations = 0,
  swipeSpeedMs = null,
  ahaMoment = false,
  comprehensionEstimate = null,
}) {
  const duration = Math.max(1, Number(clip?.durationSec) || 14);
  const safeDwell = Math.max(0, Number(dwellTimeSec) || 0);
  const dwellRatio = Number(Math.min(3.5, safeDwell / duration).toFixed(3));
  const replays = Math.max(0, Math.floor(Number(replayCount) || 0));
  const tapsCount = Array.isArray(wordTaps) ? wordTaps.length : 0;

  // Implicit signals:
  // - Fast skip (< 2.2s and < 22% watched, no taps, no Aha!) indicates boredom OR way too hard
  const isRapidSkip =
    swipeSpeedMs !== null && swipeSpeedMs < 2200 && dwellRatio < 0.22 && tapsCount === 0 && !ahaMoment;

  // - Deep engagement = high dwellRatio + replays + Aha! + selective word curiosity (1-3 taps)
  let engagementScore = 0;
  if (isRapidSkip) {
    engagementScore = -0.65;
  } else {
    engagementScore += Math.min(1.4, dwellRatio) * 0.55;
    engagementScore += Math.min(3, replays) * 0.35;
    engagementScore += ahaMoment ? 0.65 : 0;
    // 1-3 word taps signal sweet-spot curiosity; 6+ taps signal cognitive overload
    if (tapsCount >= 1 && tapsCount <= 3) engagementScore += 0.22;
    else if (tapsCount >= 6) engagementScore -= 0.25;
    if (longPressTranslations >= 3) engagementScore -= 0.15;
  }

  return {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    userId,
    clipId: clip?.id || 'unknown',
    language: clip?.language || 'fr',
    speakerHandle: clip?.speaker?.handle || '',
    timestamp: new Date().toISOString(),
    clipDurationSec: duration,
    dwellTimeSec: Number(safeDwell.toFixed(2)),
    dwellRatio,
    replayCount: replays,
    wordTaps: Array.isArray(wordTaps) ? wordTaps : [],
    longPressTranslations: Math.max(0, Number(longPressTranslations) || 0),
    swipeSpeedMs: swipeSpeedMs !== null ? Math.round(swipeSpeedMs) : null,
    isRapidSkip,
    ahaMoment: Boolean(ahaMoment),
    topicTags: Array.isArray(clip?.topicTags) ? [...clip.topicTags] : [],
    difficultyScore: Number(clip?.difficultyScore) || 0.5,
    comprehensionEstimate:
      comprehensionEstimate !== null ? Number(comprehensionEstimate.toFixed(3)) : null,
    engagementScore: Number(engagementScore.toFixed(3)),
  };
}

/**
 * Estimates the user's comprehension ratio (0.0–1.0) for a given clip.
 * Combines:
 *  - User's known vocabulary set (from Oxford 5000 / Anti-Shelf-Help mastered words)
 *  - User's tapped `interesting_unknown` / `wobbly` words in the feed
 *  - User's estimated CEFR level vs. clip difficultyScore & annotated words
 */
export function computeClipComprehension(
  clip,
  userVocabStatusMap = {},
  knownBaseWordsSet = new Set(),
  userLevel = 'B1'
) {
  const userRank = CEFR_RANK[userLevel] || 3;
  const clipDiff = Number(clip?.difficultyScore ?? CEFR_TO_DIFFICULTY[clip?.cefrLevel] ?? 0.5);

  // Structural baseline from CEFR alignment:
  // For a B1 learner (0.45): A2 clip (0.24) -> ~0.95 (Booster), B1/B2 clip (0.54–0.68) -> ~0.77–0.84 (Flow-Zone),
  // C1 clip (0.78–0.86) -> ~0.68–0.72 (Stretch).
  const userAbility = CEFR_TO_DIFFICULTY[userLevel] ?? 0.45;
  const diffGap = clipDiff - userAbility;
  let baseline = 0.87 - diffGap * 0.42;

  // Estimate actual total words across segments to weight unknown glossary/slang lemmas realistically
  const totalWords = Math.max(
    18,
    (clip?.segments || [])
      .map((s) => String(s.text || '').split(/\s+/).filter(Boolean).length)
      .reduce((a, b) => a + b, 0)
  );

  const glossaryEntries = Object.values(clip?.glossary || {});
  const lang = clip?.language || 'fr';
  let knownGlossary = 0;
  let unknownGlossary = 0;

  for (const entry of glossaryEntries) {
    const key = `${lang}:${normalizeLemmaKey(entry.lemma || entry.key || '')}`;
    const statusRec = userVocabStatusMap[key];
    const baseKnown = knownBaseWordsSet.has(normalizeLemmaKey(entry.lemma || ''));
    const wordRank = CEFR_RANK[entry.cefr] || 3;

    if (statusRec?.status === 'mastered' || statusRec?.status === 'known' || baseKnown) {
      knownGlossary += 1;
    } else if (statusRec?.status === 'interesting_unknown' || statusRec?.status === 'wobbly') {
      unknownGlossary += 1.15;
    } else if (wordRank > userRank) {
      unknownGlossary += 0.65;
    } else {
      knownGlossary += 0.5;
    }
  }

  // Subtract realistic lexical friction of unknown words relative to total clip length
  const unknownFraction = unknownGlossary / totalWords;
  const knownBonus = (knownGlossary / totalWords) * 0.4;
  baseline = baseline - unknownFraction * 0.65 + knownBonus;

  return Math.max(0.45, Math.min(0.99, Number(baseline.toFixed(3))));
}

/**
 * Classifies a clip into one of the three Flow-Zone buckets based on estimated comprehension:
 *  - 'confidence_booster': >= 0.91 (95%+ feel-good dopamine hit)
 *  - 'flow_zone':          0.72–0.90 (target 75–85% Comprehensible Input sweet spot)
 *  - 'stretch':            < 0.72 (10% i+1 challenge)
 */
export function classifyFlowBucket(comprehension) {
  if (comprehension >= 0.91) return 'confidence_booster';
  if (comprehension >= 0.72) return 'flow_zone';
  return 'stretch';
}

/**
 * Extracts dynamic user preferences, topic gravity weights, and Invisible Spaced Repetition candidates
 * from telemetryHistory + userVocabStatusMap.
 */
export function analyzeTelemetryProfile(telemetryHistory = [], userVocabStatusMap = {}, nowMs = Date.now()) {
  const history = Array.isArray(telemetryHistory) ? telemetryHistory : [];
  const topicScores = {};
  const seenClipIds = new Set();
  const recentClipIds = new Set();

  // Track recency decay: newer events influence topic gravity more strongly
  const recentWindow = history.slice(-40);
  recentWindow.forEach((ev, idx) => {
    if (!ev) return;
    if (ev.clipId) seenClipIds.add(ev.clipId);
    if (idx >= recentWindow.length - 6 && ev.clipId) recentClipIds.add(ev.clipId);

    const recencyWeight = 0.65 + (idx / Math.max(1, recentWindow.length)) * 0.75;
    const dwellBoost = Math.min(2.2, Number(ev.dwellRatio) || 0) * 1.1;
    const replayBoost = Math.min(4, Number(ev.replayCount) || 0) * 0.85;
    const ahaBoost = ev.ahaMoment ? 1.5 : 0;
    const skipPenalty = ev.isRapidSkip ? -1.2 : 0;
    const delta = (dwellBoost + replayBoost + ahaBoost + skipPenalty) * recencyWeight;

    for (const tag of ev.topicTags || []) {
      const cleanTag = String(tag).toLowerCase();
      topicScores[cleanTag] = (topicScores[cleanTag] || 1.0) + delta;
    }
  });

  // Normalize topic gravity weights (floor 0.35 so no topic vanishes completely; top topics soar to 3.0+)
  const topicGravity = {};
  for (const [tag, raw] of Object.entries(topicScores)) {
    topicGravity[tag] = Number(Math.max(0.35, Math.min(4.0, raw)).toFixed(2));
  }

  // Favorite topics sorted descending
  const favoriteTopics = Object.entries(topicGravity)
    .sort((a, b) => b[1] - a[1])
    .map(([tag, weight]) => ({ tag, weight }));

  // Adaptive difficulty shift:
  // If user skips hard clips rapidly -> nudge easier; if user enjoys stretch clips -> nudge slightly harder
  let difficultyShift = 0;
  const lastTen = history.slice(-10);
  const hardSkips = lastTen.filter((e) => e.isRapidSkip && e.difficultyScore >= 0.7).length;
  const easySkips = lastTen.filter((e) => e.isRapidSkip && e.difficultyScore <= 0.3).length;
  if (hardSkips >= 2) difficultyShift -= 0.08;
  if (easySkips >= 2) difficultyShift += 0.08;

  // Invisible Spaced Repetition candidates:
  // Words tapped as `interesting_unknown` or `wobbly` ready for re-exposure in a NEW clip by a DIFFERENT speaker.
  // In a live session we allow re-exposure quickly (after >= 10s in demo or after nextReexposureAt) so users
  // experience the magic immediately during a single sitting as well as hours/days later!
  const dueInvisibleSrsWords = [];
  for (const rec of Object.values(userVocabStatusMap || {})) {
    if (!rec || (rec.status !== 'interesting_unknown' && rec.status !== 'wobbly')) continue;
    const nextAt = rec.nextReexposureAt ? new Date(rec.nextReexposureAt).getTime() : 0;
    const isDue = !nextAt || nowMs >= nextAt;
    if (isDue) {
      dueInvisibleSrsWords.push({
        lemma: rec.lemma,
        normalizedLemma: normalizeLemmaKey(rec.lemma),
        language: rec.language,
        tapCount: rec.tapCount || 1,
        seenInClipIds: new Set(rec.seenInClipIds || []),
        lastSpeakerHandles: new Set(rec.lastSpeakerHandles || []),
      });
    }
  }
  dueInvisibleSrsWords.sort((a, b) => b.tapCount - a.tapCount);

  return {
    topicGravity,
    favoriteTopics,
    difficultyShift,
    seenClipIds,
    recentClipIds,
    dueInvisibleSrsWords,
    totalEvents: history.length,
  };
}

/**
 * CORE RECOMMENDATION ALGORITHM: `getNextFeedBatch(userId, telemetryHistory, options)`
 *
 * Selects and orders the next batch of clips combining:
 *  1. 70/20/10 Flow-Zone Distribution:
 *     - 70% Flow-Zone (75–85% estimated comprehension)
 *     - 20% Confidence Boosters (95%+ known words for quick dopamine hits)
 *     - 10% Stretch / Challenge (slightly above current level)
 *  2. Topic Gravity ("Themen-Sog"): heavily elevates topicTags with high dwellTime & replayCount
 *  3. Invisible Spaced Repetition: seamlessly weaves unseen clips from DIFFERENT speakers
 *     containing recently tapped words into Flow-Zone slots
 *
 * @param {string} userId
 * @param {Array<object>} telemetryHistory
 * @param {object} [options]
 * @returns {{ batch: Array<object>, profile: object, distribution: object }}
 */
export function getNextFeedBatch(
  userId,
  telemetryHistory = [],
  {
    clipsPool = [],
    userVocabStatusMap = {},
    knownBaseWordsSet = new Set(),
    languageFilter = 'fr', // 'fr' | 'en' | 'mix'
    userLevel = 'B1',
    batchSize = 10,
    excludeClipIds = [],
    nowMs = Date.now(),
  } = {}
) {
  const profile = analyzeTelemetryProfile(telemetryHistory, userVocabStatusMap, nowMs);
  const excludedSet = new Set(excludeClipIds || []);

  // Filter pool by language preference
  const langPool = clipsPool.filter((c) => {
    if (!c) return false;
    if (languageFilter === 'mix') return true;
    return c.language === languageFilter;
  });

  if (!langPool.length) {
    return {
      batch: [],
      profile,
      distribution: { flow: 0, booster: 0, stretch: 0, invisibleSrs: 0 },
    };
  }

  // Score every candidate clip across all 3 psychological triggers
  const scoredCandidates = langPool.map((clip) => {
    const rawComp = computeClipComprehension(clip, userVocabStatusMap, knownBaseWordsSet, userLevel);
    const comprehension = Math.max(0.45, Math.min(0.99, rawComp - profile.difficultyShift));
    const bucket = classifyFlowBucket(comprehension);

    // 1. Topic Gravity Score (Themen-Sog)
    let topicMultiplier = 1.0;
    const matchedTopics = [];
    for (const tag of clip.topicTags || []) {
      const w = profile.topicGravity[String(tag).toLowerCase()];
      if (w) {
        topicMultiplier = Math.max(topicMultiplier, w);
        matchedTopics.push({ tag, weight: w });
      }
    }

    // 2. Invisible Spaced Repetition Match (MUST be a new clip by a DIFFERENT speaker!)
    const clipLemmas = new Set([
      ...(clip.targetVocabLemmas || []).map(normalizeLemmaKey),
      ...Object.values(clip.glossary || {}).map((g) => normalizeLemmaKey(g.lemma || '')),
    ]);
    const matchedSrsWords = [];
    for (const due of profile.dueInvisibleSrsWords) {
      if (due.language !== clip.language) continue;
      if (!clipLemmas.has(due.normalizedLemma)) continue;
      const isNewClip = !due.seenInClipIds.has(clip.id);
      const isDifferentSpeaker = !due.lastSpeakerHandles.has(clip.speaker?.handle || '');
      if (isNewClip && isDifferentSpeaker) {
        matchedSrsWords.push(due.lemma);
      }
    }

    // 3. Flow-Zone proximity bonus (peaks sharply at 0.80 = center of 75–85% zone)
    const flowProximity = 1 - Math.min(1, Math.abs(comprehension - 0.80) * 3.2);

    // 4. Freshness & Anti-Repetition
    const isExcluded = excludedSet.has(clip.id);
    const isRecentlySeen = profile.recentClipIds.has(clip.id);
    const isAlreadySeen = profile.seenClipIds.has(clip.id);
    const noveltyFactor = isExcluded ? 0.15 : isRecentlySeen ? 0.35 : isAlreadySeen ? 0.72 : 1.25;

    // 5. Variable Reward Jitter (tiny controlled randomness so the feed always feels alive)
    const variableJitter = 0.92 + Math.random() * 0.16;

    const srsBonus = matchedSrsWords.length > 0 ? 2.4 + matchedSrsWords.length * 0.75 : 0;
    const aiFreshBonus = clip.isAiGenerated && !isAlreadySeen ? 1.8 : 0;

    const totalScore =
      (1.0 + flowProximity * 1.15) * topicMultiplier * noveltyFactor * variableJitter +
      srsBonus +
      aiFreshBonus;

    return {
      clip,
      comprehension,
      bucket,
      topicMultiplier: Number(topicMultiplier.toFixed(2)),
      matchedTopics,
      matchedSrsWords,
      isInvisibleSrs: matchedSrsWords.length > 0,
      totalScore: Number(totalScore.toFixed(3)),
    };
  });

  // Sort candidates within each bucket by totalScore descending
  const flowCandidates = scoredCandidates
    .filter((x) => x.bucket === 'flow_zone')
    .sort((a, b) => b.totalScore - a.totalScore);
  const boosterCandidates = scoredCandidates
    .filter((x) => x.bucket === 'confidence_booster')
    .sort((a, b) => b.totalScore - a.totalScore);
  const stretchCandidates = scoredCandidates
    .filter((x) => x.bucket === 'stretch')
    .sort((a, b) => b.totalScore - a.totalScore);

  // Target 70 / 20 / 10 quotas for batchSize
  const effectiveBatchSize = Math.min(batchSize, scoredCandidates.length);
  const targetBooster = Math.max(1, Math.round(effectiveBatchSize * 0.2));
  const targetStretch = Math.max(1, Math.round(effectiveBatchSize * 0.1));
  const targetFlow = Math.max(1, effectiveBatchSize - targetBooster - targetStretch);

  const pickedIds = new Set();
  const pickFrom = (list, count, forcedReason) => {
    const out = [];
    for (const cand of list) {
      if (out.length >= count) break;
      if (pickedIds.has(cand.clip.id)) continue;
      pickedIds.add(cand.clip.id);
      out.push({
        ...cand,
        slotType: cand.isInvisibleSrs ? 'invisible_srs' : forcedReason,
      });
    }
    return out;
  };

  // Prioritize Invisible Spaced Repetition hits inside Flow-Zone slots first!
  const srsSorted = [...scoredCandidates]
    .filter((x) => x.isInvisibleSrs)
    .sort((a, b) => b.totalScore - a.totalScore);

  const pickedSrs = pickFrom(srsSorted, Math.min(2, targetFlow), 'invisible_srs');
  const pickedFlow = [
    ...pickedSrs,
    ...pickFrom(flowCandidates, Math.max(0, targetFlow - pickedSrs.length), 'flow_zone'),
  ];
  const pickedBoosters = pickFrom(boosterCandidates, targetBooster, 'confidence_booster');
  const pickedStretch = pickFrom(stretchCandidates, targetStretch, 'stretch');

  // Fill any remaining slots if a bucket had fewer clips than quota
  const remainingNeeded =
    effectiveBatchSize - (pickedFlow.length + pickedBoosters.length + pickedStretch.length);
  const fallbackFill =
    remainingNeeded > 0
      ? pickFrom(
          [...scoredCandidates].sort((a, b) => b.totalScore - a.totalScore),
          remainingNeeded,
          'flow_zone'
        )
      : [];

  // Variable-Reward Interleaving Pattern:
  // Hook with a Flow/SRS clip -> Flow -> Confidence Booster -> Flow -> Stretch -> Confidence Booster -> Flow...
  // Ensures dopamine pacing (easy win right after stretch/effort, never two hard clips back-to-back).
  const flowQueue = [...pickedFlow, ...fallbackFill];
  const boosterQueue = [...pickedBoosters];
  const stretchQueue = [...pickedStretch];
  const ordered = [];

  const pattern = ['flow', 'flow', 'booster', 'flow', 'stretch', 'booster', 'flow', 'flow', 'flow', 'flow'];
  for (const slot of pattern) {
    if (ordered.length >= effectiveBatchSize) break;
    if (slot === 'booster' && boosterQueue.length) ordered.push(boosterQueue.shift());
    else if (slot === 'stretch' && stretchQueue.length) ordered.push(stretchQueue.shift());
    else if (flowQueue.length) ordered.push(flowQueue.shift());
    else if (boosterQueue.length) ordered.push(boosterQueue.shift());
    else if (stretchQueue.length) ordered.push(stretchQueue.shift());
  }
  while (ordered.length < effectiveBatchSize && (flowQueue.length || boosterQueue.length || stretchQueue.length)) {
    ordered.push(flowQueue.shift() || boosterQueue.shift() || stretchQueue.shift());
  }

  const batch = ordered.map((entry) => ({
    ...entry.clip,
    _meta: {
      userId,
      comprehensionPct: Math.round(entry.comprehension * 100),
      bucket: entry.bucket,
      slotType: entry.slotType,
      topicMultiplier: entry.topicMultiplier,
      matchedSrsWords: entry.matchedSrsWords,
      totalScore: entry.totalScore,
    },
  }));

  const distribution = {
    flow: batch.filter((c) => c._meta.bucket === 'flow_zone').length,
    booster: batch.filter((c) => c._meta.bucket === 'confidence_booster').length,
    stretch: batch.filter((c) => c._meta.bucket === 'stretch').length,
    invisibleSrs: batch.filter((c) => c._meta.matchedSrsWords.length > 0).length,
  };

  return { batch, profile, distribution };
}
