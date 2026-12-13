/**
 * FSRS-6 Scheduler Wrapper Service
 *
 * Wraps the official `ts-fsrs` (v5.4.2, FSRS-6 with 21 parameters w0–w20)
 * without modifying the FSRS core algorithm or inventing default weights.
 *
 * Extensions implemented in this wrapper layer:
 * 1. Word-type difficulty boost & shorter first intervals (configurable via fsrs-config.json)
 * 2. Leech protection (lapses >= threshold, max interval cap, UI hint, auto-resolve on consecutive Good)
 * 3. Per-deck desired_retention (validated within [0.88, 0.92])
 */

import {
  checkParameters,
  clipParameters,
  createEmptyCard,
  default_relearning_steps,
  default_w,
  fsrs,
  generatorParameters,
  Rating,
  State,
} from './vendor/ts-fsrs.js';

export const VALID_WORD_TYPES = Object.freeze([
  'noun',
  'verb',
  'irregular',
  'false_friend',
  'phrase',
]);

export const RATING_MAP = Object.freeze({
  Again: Rating.Again,
  Hard: Rating.Hard,
  Good: Rating.Good,
  Easy: Rating.Easy,
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
  [Rating.Again]: Rating.Again,
  [Rating.Hard]: Rating.Hard,
  [Rating.Good]: Rating.Good,
  [Rating.Easy]: Rating.Easy,
});

export const RATING_LABEL = Object.freeze({
  [Rating.Again]: 'Again',
  [Rating.Hard]: 'Hard',
  [Rating.Good]: 'Good',
  [Rating.Easy]: 'Easy',
});

export const STATE_TO_NAME = Object.freeze({
  [State.New]: 'New',
  [State.Learning]: 'Learning',
  [State.Review]: 'Review',
  [State.Relearning]: 'Relearning',
});

export const NAME_TO_STATE = Object.freeze({
  New: State.New,
  Learning: State.Learning,
  Review: State.Review,
  Relearning: State.Relearning,
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function loadFsrsConfigFromFile() {
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const res = await fetch(new URL('./fsrs-config.json', import.meta.url));
    if (!res.ok) {
      throw new Error(`Konnte fsrs-config.json nicht laden (HTTP ${res.status})`);
    }
    return res.json();
  }
  const fs = await import('node:fs/promises');
  const raw = await fs.readFile(new URL('./fsrs-config.json', import.meta.url), 'utf8');
  return JSON.parse(raw);
}

export const defaultConfig = await loadFsrsConfigFromFile();

function clampDifficulty(d) {
  return Math.max(1, Math.min(10, Number(d) || 1));
}

function toUtcDate(dateInput) {
  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) throw new Error('Ungültiges Datum');
    return new Date(dateInput.getTime());
  }
  if (dateInput === undefined || dateInput === null) {
    return new Date();
  }
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Ungültiges Datum: ${String(dateInput)}`);
  }
  return d;
}

function resolveRating(ratingInput) {
  const mapped = RATING_MAP[ratingInput];
  if (!mapped) {
    throw new Error(
      `Ungültiges Rating "${String(ratingInput)}". Erlaubt: Again, Hard, Good, Easy.`
    );
  }
  return mapped;
}

function normalizeWordType(wordType) {
  if (!wordType) return 'noun';
  const key = String(wordType).toLowerCase().trim();
  return VALID_WORD_TYPES.includes(key) ? key : 'noun';
}

function toFsrsCard(card, nowUtc) {
  const base = createEmptyCard(nowUtc);
  if (!card) return base;

  const stateNum =
    typeof card.state === 'number'
      ? card.state
      : NAME_TO_STATE[card.state] ?? State.New;

  return {
    ...base,
    due: card.due ? toUtcDate(card.due) : nowUtc,
    stability: Number(card.stability) || 0,
    difficulty: Number(card.difficulty) || 0,
    elapsed_days: Number(card.elapsed_days) || 0,
    scheduled_days: Number(card.scheduled_days) || 0,
    learning_steps: Number(card.learning_steps) || 0,
    reps: Number(card.reps) || 0,
    lapses: Number(card.lapses) || 0,
    state: stateNum,
    last_review: card.last_review ? toUtcDate(card.last_review) : undefined,
  };
}

function fromFsrsCard(fsrsCard, meta) {
  return {
    due: toUtcDate(fsrsCard.due).toISOString(),
    stability: Number(fsrsCard.stability.toFixed(6)),
    difficulty: Number(fsrsCard.difficulty.toFixed(6)),
    state: STATE_TO_NAME[fsrsCard.state] || 'New',
    reps: fsrsCard.reps,
    lapses: fsrsCard.lapses,
    last_review: fsrsCard.last_review ? toUtcDate(fsrsCard.last_review).toISOString() : null,
    elapsed_days: fsrsCard.elapsed_days,
    scheduled_days: fsrsCard.scheduled_days,
    learning_steps: fsrsCard.learning_steps,
    word_type: meta.word_type,
    deck_id: meta.deck_id,
    leech: Boolean(meta.leech),
    good_streak: Number(meta.good_streak) || 0,
    leech_hint: meta.leech ? meta.leech_hint : null,
  };
}

export function createSchedulerService(customConfig = null, initialCustomWeights = null) {
  const config = customConfig || defaultConfig;
  const minRet = config.retention?.min ?? 0.88;
  const maxRet = config.retention?.max ?? 0.92;
  const defaultRet = config.retention?.default ?? 0.9;
  const defaultShortTerm = config.shortTerm?.enabled !== false;

  let activeWeights =
    Array.isArray(initialCustomWeights) && initialCustomWeights.length === 21
      ? checkParameters(clipParameters(initialCustomWeights, default_relearning_steps.length, defaultShortTerm))
      : null;

  function validateDesiredRetention(retention) {
    if (typeof retention !== 'number' || Number.isNaN(retention)) {
      throw new Error(
        `Ungültige desired_retention: ${String(retention)}. Erlaubt ist ${minRet}–${maxRet}.`
      );
    }
    if (retention < minRet || retention > maxRet) {
      throw new Error(
        `desired_retention (${retention}) liegt außerhalb des erlaubten Bereichs [${minRet}, ${maxRet}].`
      );
    }
    return retention;
  }

  function getDeckRetention(deckId = 'default', overrideRetention = null) {
    if (overrideRetention !== null && overrideRetention !== undefined) {
      return validateDesiredRetention(overrideRetention);
    }
    const deckCfg = config.decks?.[deckId] || config.decks?.default;
    const ret = deckCfg?.desired_retention ?? defaultRet;
    return validateDesiredRetention(ret);
  }

  function buildFsrsInstance(retention, schedulerOptions = {}) {
    const validRetention = validateDesiredRetention(retention);
    const shortTermFlag =
      schedulerOptions.enable_short_term !== undefined
        ? Boolean(schedulerOptions.enable_short_term)
        : defaultShortTerm;
    const paramsInput = {
      request_retention: validRetention,
      enable_fuzz:
        schedulerOptions.enable_fuzz !== undefined
          ? Boolean(schedulerOptions.enable_fuzz)
          : config.fuzzing?.enabled !== false,
      enable_short_term: shortTermFlag,
      ...(activeWeights ? { w: activeWeights } : {}),
      ...(schedulerOptions.maximum_interval !== undefined
        ? { maximum_interval: Number(schedulerOptions.maximum_interval) }
        : {}),
    };
    return fsrs(paramsInput);
  }

  function createCard({
    word_type = 'noun',
    deck_id = 'default',
    now = new Date(),
  } = {}) {
    const nowUtc = toUtcDate(now);
    const empty = createEmptyCard(nowUtc);
    return fromFsrsCard(empty, {
      word_type: normalizeWordType(word_type),
      deck_id: String(deck_id || 'default'),
      leech: false,
      good_streak: 0,
      leech_hint: config.leech?.hint || null,
    });
  }

  function applyExtensions(prevCard, nextFsrsCard, rating, nowUtc) {
    const wordType = normalizeWordType(prevCard?.word_type);
    const deckId = String(prevCard?.deck_id || 'default');
    const isFirstReview = !prevCard || prevCard.state === 'New' || (prevCard.reps || 0) === 0;

    let adjustedCard = { ...nextFsrsCard };

    // Extension 1: Worttyp-/Schwierigkeits-Boost on initial review
    if (isFirstReview) {
      const wtCfg = config.word_types?.[wordType] || config.word_types?.noun || {
        difficultyBoost: 0,
        firstIntervalFactor: 1.0,
      };
      const diffBoost = Number(wtCfg.difficultyBoost) || 0;
      const intervalFactor = Number(wtCfg.firstIntervalFactor) || 1.0;

      if (diffBoost !== 0) {
        adjustedCard.difficulty = clampDifficulty(adjustedCard.difficulty + diffBoost);
      }
      if (intervalFactor > 0 && intervalFactor < 1.0) {
        const dueMs = toUtcDate(adjustedCard.due).getTime();
        const deltaMs = Math.max(0, dueMs - nowUtc.getTime());
        const scaledDeltaMs = Math.max(60 * 1000, Math.round(deltaMs * intervalFactor));
        adjustedCard.due = new Date(nowUtc.getTime() + scaledDeltaMs);
        if (adjustedCard.scheduled_days > 0) {
          adjustedCard.scheduled_days = Math.max(
            1,
            Math.round(adjustedCard.scheduled_days * intervalFactor)
          );
        }
      }
    }

    // Extension 2: Leech-Schutz
    const lapsesThreshold = config.leech?.lapsesThreshold ?? 8;
    const maxLeechDays = config.leech?.maxIntervalDays ?? 3;
    const resolveGoodStreak = config.leech?.resolveGoodStreak ?? 4;

    let isLeech = Boolean(prevCard?.leech) || adjustedCard.lapses >= lapsesThreshold;
    let goodStreak = Number(prevCard?.good_streak) || 0;

    if (isLeech) {
      if (rating === Rating.Good || rating === Rating.Easy) {
        goodStreak += 1;
      } else {
        goodStreak = 0;
      }

      if (goodStreak >= resolveGoodStreak) {
        isLeech = false;
        goodStreak = 0;
      } else {
        const maxDueMs = nowUtc.getTime() + maxLeechDays * MS_PER_DAY;
        if (toUtcDate(adjustedCard.due).getTime() > maxDueMs) {
          adjustedCard.due = new Date(maxDueMs);
          adjustedCard.scheduled_days = Math.min(adjustedCard.scheduled_days || maxLeechDays, maxLeechDays);
        }
      }
    }

    return fromFsrsCard(adjustedCard, {
      word_type: wordType,
      deck_id: deckId,
      leech: isLeech,
      good_streak: goodStreak,
      leech_hint: config.leech?.hint || 'Merkhilfe oder Beispielsatz ergänzen.',
    });
  }

  function reviewCard(
    card,
    ratingInput,
    {
      now = new Date(),
      duration_ms = 0,
      deck_id = undefined,
      desired_retention = undefined,
      schedulerOptions = {},
    } = {}
  ) {
    const nowUtc = toUtcDate(now);
    const rating = resolveRating(ratingInput);
    const activeDeckId = deck_id ?? card?.deck_id ?? 'default';
    const retention = getDeckRetention(activeDeckId, desired_retention);
    const scheduler = buildFsrsInstance(retention, schedulerOptions);

    const prevCardNormalized = card
      ? {
          ...card,
          word_type: normalizeWordType(card.word_type),
          deck_id: activeDeckId,
        }
      : createCard({ deck_id: activeDeckId, now: nowUtc });

    const fsrsInputCard = toFsrsCard(prevCardNormalized, nowUtc);
    const result = scheduler.next(fsrsInputCard, nowUtc, rating);

    const nextCard = applyExtensions(prevCardNormalized, result.card, rating, nowUtc);

    const reviewLog = {
      timestamp: nowUtc.toISOString(),
      rating: RATING_LABEL[rating],
      rating_code: rating,
      duration_ms: Math.max(0, Math.round(Number(duration_ms) || 0)),
      state: STATE_TO_NAME[result.log.state] || 'New',
      due: nextCard.due,
      stability: nextCard.stability,
      difficulty: nextCard.difficulty,
      elapsed_days: result.log.elapsed_days,
      scheduled_days: nextCard.scheduled_days,
      deck_id: activeDeckId,
      desired_retention: retention,
      word_type: nextCard.word_type,
      leech: nextCard.leech,
    };

    return { card: nextCard, log: reviewLog };
  }

  function previewCard(
    card,
    {
      now = new Date(),
      deck_id = undefined,
      desired_retention = undefined,
      schedulerOptions = {},
    } = {}
  ) {
    const nowUtc = toUtcDate(now);
    const activeDeckId = deck_id ?? card?.deck_id ?? 'default';
    const retention = getDeckRetention(activeDeckId, desired_retention);
    const scheduler = buildFsrsInstance(retention, schedulerOptions);

    const prevCardNormalized = card
      ? {
          ...card,
          word_type: normalizeWordType(card.word_type),
          deck_id: activeDeckId,
        }
      : createCard({ deck_id: activeDeckId, now: nowUtc });

    const fsrsInputCard = toFsrsCard(prevCardNormalized, nowUtc);
    const preview = scheduler.repeat(fsrsInputCard, nowUtc);

    const out = {};
    for (const r of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) {
      const nextCard = applyExtensions(prevCardNormalized, preview[r].card, r, nowUtc);
      const intervalMs = Math.max(0, toUtcDate(nextCard.due).getTime() - nowUtc.getTime());
      out[RATING_LABEL[r]] = {
        card: nextCard,
        intervalMs,
        intervalDays: intervalMs / MS_PER_DAY,
      };
    }
    return out;
  }

  function getRetrievability(card, now = new Date()) {
    if (!card || !card.stability || card.state === 'New') return 0;
    const nowUtc = toUtcDate(now);
    const activeDeckId = card?.deck_id ?? 'default';
    const retention = getDeckRetention(activeDeckId);
    const scheduler = buildFsrsInstance(retention);
    const fsrsCard = toFsrsCard(card, nowUtc);
    return Number(scheduler.get_retrievability(fsrsCard, nowUtc, false)) || 0;
  }

  function getActiveWeightsInfo() {
    const active = activeWeights ? [...activeWeights] : [...default_w];
    return {
      isPersonalized: Boolean(activeWeights),
      parameterCount: 21,
      enableShortTerm: defaultShortTerm,
      weights: active,
      defaultWeights: [...default_w],
      optimizerThreshold: config.optimizer?.threshold ?? 500,
    };
  }

  function setCustomWeights(weights) {
    if (weights === null || weights === undefined) {
      activeWeights = null;
      return getActiveWeightsInfo();
    }
    if (!Array.isArray(weights) || weights.length !== 21 || weights.some((v) => !Number.isFinite(Number(v)))) {
      throw new Error('FSRS-6 Gewichte müssen genau 21 endliche Zahlen (w0–w20) sein.');
    }
    const clamped = clipParameters(
      weights.map((v) => Number(v)),
      default_relearning_steps.length,
      defaultShortTerm
    );
    checkParameters(clamped);
    activeWeights = clamped;
    return getActiveWeightsInfo();
  }

  function getLibraryInfo() {
    const params = generatorParameters(activeWeights ? { w: activeWeights } : {});
    return {
      library: 'ts-fsrs',
      fsrsVersion: 'FSRS-6',
      parameterCount: params.w.length,
      decayParameterW20: params.w[20],
      defaultWeights: params.w,
      isPersonalized: Boolean(activeWeights),
      enableShortTerm: defaultShortTerm,
    };
  }

  return {
    config,
    createCard,
    reviewCard,
    previewCard,
    getRetrievability,
    getDeckRetention,
    validateDesiredRetention,
    getLibraryInfo,
    getActiveWeightsInfo,
    setCustomWeights,
  };
}

export const defaultSchedulerService = createSchedulerService();
