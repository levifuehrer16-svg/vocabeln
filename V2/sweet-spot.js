/**
 * sweet-spot.js — Kuratierte Tagesauswahl (Sweet-Spot bis B1) & C1/C2 Kognaten-Upgrade
 *
 * Erkennt C1- und C2-Vokabeln, die über Kognaten / Wortstamm-Ähnlichkeit zum Deutschen
 * oder explizite Tags leicht erratbar bzw. ableitbar sind, und stuft sie für Auswahl
 * und Darstellung wie A2–B1 ein („schnelles Upgrade“ im Tagespaket).
 */

export const SWEET_SPOT_LEVELS = Object.freeze(['A1', 'A2', 'B1']);

const GERMAN_STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'sich', 'und', 'oder', 'nicht', 'kein', 'keine', 'mit', 'von', 'vom', 'fuer', 'fur', 'zum', 'zur',
  'auf', 'aus', 'bei', 'nach', 'ueber', 'uber', 'unter', 'vor', 'hinter', 'neben', 'zwischen',
  'sehr', 'etwas', 'jemand', 'jemanden', 'jemandem', 'jmdn', 'jmdm', 'jmd', 'etw', 'einander',
  'werden', 'sein', 'haben', 'machen', 'geben', 'nehmen', 'gehen', 'stehen', 'lassen',
  'also', 'aber', 'doch', 'noch', 'schon', 'auch', 'als', 'wie', 'man', 'all', 'alle', 'alles',
]);

const POSITIVE_COGNATE_TAGS = new Set([
  'cognate',
  'kognat',
  'de-cognate',
  'german-cognate',
  'easy-cognate',
  'upgrade-b1',
  'ableitbar',
]);

const NEGATIVE_COGNATE_TAGS = new Set([
  'no-cognate',
  'non-cognate',
  'false_friend',
  'false-friend',
  'falsefriend',
  'falscher-freund',
]);

function normalizeTags(vocab) {
  if (!Array.isArray(vocab?.tags)) return [];
  return vocab.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean);
}

/**
 * Prüft, ob eine Vokabel als „Falscher Freund“ markiert oder beschrieben ist.
 * Falsche Freunde dürfen NIEMALS als leichtes Kognaten-Upgrade eingestuft werden.
 */
export function isFalseFriend(vocab) {
  if (!vocab) return false;
  if (vocab.falseFriend === true) return true;
  if (String(vocab.word_type || '').toLowerCase() === 'false_friend') return true;
  const tags = normalizeTags(vocab);
  if (tags.some((t) => t === 'false_friend' || t === 'false-friend' || t === 'falsefriend' || t === 'falscher-freund')) {
    return true;
  }
  const mnem = String(vocab.mnemonic || '');
  return /falscher?\s+freund/i.test(mnem);
}

function foldToAsciiCognate(raw) {
  let s = String(raw || '')
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');

  if (!s) return '';

  s = s
    .replace(/ph/g, 'f')
    .replace(/qu/g, 'kw')
    .replace(/c(?=[eiy])/g, 'z')
    .replace(/c/g, 'k')
    .replace(/y/g, 'i')
    .replace(/tz/g, 'z')
    .replace(/ck/g, 'k')
    .replace(/tion\b/g, 'zion')
    .replace(/([bcdfghjklmnpqrstvwxz])\1+/g, '$1');

  return s;
}

function stripCognateSuffix(norm, isGerman = false) {
  if (!norm || norm.length < 5) return norm;
  const pattern = isGerman
    ? /(isierung|ation|ologie|ografie|grafie|ismus|istat|itaet|itat|ieren|iert|isch|lich|ell|ant|ent|anz|enz|ment|ator|iv|os|oes|al|ar|or|ma|en|er|es|e)$/
    : /(ization|isation|ational|ically|ology|ography|graphy|ism|ist|ity|tion|sion|ment|ance|ence|able|ible|ious|ous|ive|ical|ik|ic|al|ar|ary|ory|ate|ize|ise|ify|ant|ent|ed|ing|er|or|ma|e)$/;
  const stripped = norm.replace(pattern, '');
  return stripped.length >= 4 ? stripped : norm;
}

function extractHeadTokens(word) {
  let clean = String(word || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^\s*(to|a|an|the|le|la|l'|les|un|une|des|se|s')\s+/i, '')
    .trim();

  if (clean.startsWith("s'") && clean.length > 3) {
    clean = clean.slice(2).trim();
  }

  return clean
    .split(/[\s\-/'’]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4);
}

function extractGermanCandidateTokens(translation) {
  return String(translation || '')
    .replace(/[()[\]„“"'.:;!?]+/g, ' ')
    .split(/[,;/\s]+/)
    .map((t) => t.trim())
    .filter((t) => {
      if (t.length < 4) return false;
      const asciiLower = t
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss');
      return !GERMAN_STOPWORDS.has(asciiLower) && !GERMAN_STOPWORDS.has(t.toLowerCase());
    });
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function initialLettersCompatible(a, b) {
  if (!a || !b) return false;
  if (a[0] === b[0]) return true;
  const sibilants = new Set(['k', 'z', 's']);
  const labials = new Set(['f', 'v']);
  return (sibilants.has(a[0]) && sibilants.has(b[0])) || (labials.has(a[0]) && labials.has(b[0]));
}

function tokensFormCognatePair(srcToken, deToken) {
  const normSrc = foldToAsciiCognate(srcToken);
  const normDe = foldToAsciiCognate(deToken);
  if (normSrc.length < 4 || normDe.length < 4) return false;
  if (!initialLettersCompatible(normSrc, normDe)) return false;

  const stemSrc = stripCognateSuffix(normSrc, false);
  const stemDe = stripCognateSuffix(normDe, true);

  if (stemSrc.length >= 4 && stemSrc === stemDe) return true;

  const minStemLen = Math.min(stemSrc.length, stemDe.length);
  const maxStemLen = Math.max(stemSrc.length, stemDe.length);
  if (
    minStemLen >= 4 &&
    (stemSrc.startsWith(stemDe) || stemDe.startsWith(stemSrc)) &&
    minStemLen / maxStemLen >= 0.65
  ) {
    return true;
  }

  if (minStemLen >= 4) {
    const stemDist = levenshtein(stemSrc, stemDe);
    const stemSim = 1 - stemDist / maxStemLen;
    if (stemSim >= 0.78) return true;
  }

  const minNormLen = Math.min(normSrc.length, normDe.length);
  const maxNormLen = Math.max(normSrc.length, normDe.length);
  if (minNormLen >= 5) {
    const normDist = levenshtein(normSrc, normDe);
    const normSim = 1 - normDist / maxNormLen;
    if (normSim >= 0.80) return true;
  }

  return false;
}

/**
 * Erkennt leicht ableitbare C1/C2-Vokabeln anhand expliziter Tags oder
 * deutscher Kognaten- und Wortstamm-Ähnlichkeit.
 */
export function isGermanCognateUpgrade(vocab) {
  if (!vocab || !vocab.word) return false;
  if (isFalseFriend(vocab)) return false;

  if (vocab.cognate === false || vocab.easyCognate === false) return false;
  const tags = normalizeTags(vocab);
  if (tags.some((t) => NEGATIVE_COGNATE_TAGS.has(t))) return false;

  if (vocab.cognate === true || vocab.easyCognate === true || vocab.germanCognate === true) {
    return true;
  }
  if (tags.some((t) => POSITIVE_COGNATE_TAGS.has(t))) {
    return true;
  }

  const srcTokens = extractHeadTokens(vocab.word);
  const deTokens = extractGermanCandidateTokens(vocab.translation);
  if (srcTokens.length === 0 || deTokens.length === 0) return false;

  for (const sTok of srcTokens) {
    for (const dTok of deTokens) {
      if (tokensFormCognatePair(sTok, dTok)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Bestimmt die effektive Niveaustufe einer Vokabel.
 * Ableitbare C1/C2-Kognaten werden als A2–B1-Upgrade (`effectiveLevel: 'B1'`) geführt.
 */
export function getEffectiveLevel(vocab) {
  const rawLevel = String(vocab?.level || 'B1').toUpperCase().trim() || 'B1';
  const isAdvanced = rawLevel === 'C1' || rawLevel === 'C2';
  if (isAdvanced && isGermanCognateUpgrade(vocab)) {
    return {
      rawLevel,
      effectiveLevel: 'B1',
      isSweetSpot: true,
      isCognateUpgrade: true,
      upgradeLabel: `${rawLevel} → B1 Upgrade`,
    };
  }
  return {
    rawLevel,
    effectiveLevel: rawLevel,
    isSweetSpot: SWEET_SPOT_LEVELS.includes(rawLevel),
    isCognateUpgrade: false,
    upgradeLabel: null,
  };
}

/**
 * Prüft, ob eine lernende Karte heute fällig ist (unterstützt FSRS due & legacy nextDueAt).
 */
export function isCardDueToday(progressEntry, todayKey, nowMs = Date.now()) {
  if (!progressEntry || progressEntry.status !== 'learning') return false;
  if (progressEntry.fsrs?.due) {
    const dueMs = Date.parse(progressEntry.fsrs.due);
    if (!Number.isNaN(dueMs) && dueMs <= nowMs) return true;
  }
  if (progressEntry.nextDueAt && progressEntry.nextDueAt <= todayKey) {
    return true;
  }
  return false;
}

function defaultShuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function hashDateKey(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function seededShuffleForDate(arr, dateKey) {
  const copy = [...arr];
  let seed = hashDateKey(dateKey) || 1;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Plant deterministisch für ein konkretes Kalenderdatum (heute oder kommende Tage)
 * die neuen Tagesvokabeln (~5 anspruchsvolle + bis zu 3 leichtere/ableitbare).
 */
export function planDailyNewWordsForDate({
  dateKey,
  candidates = [],
  progress = {},
  challengingQuota = 5,
  lightQuota = 3,
  excludeIds = null,
  shuffleFn = null,
} = {}) {
  const shuffle = typeof shuffleFn === 'function'
    ? shuffleFn
    : (arr) => seededShuffleForDate(arr, `${dateKey || 'default'}`);

  const newSweetSpot = [];
  const newCognateUpgrades = [];
  const newOther = [];

  for (const w of candidates) {
    if (!w || !w.id) continue;
    if (excludeIds && excludeIds.has(w.id)) continue;
    const status = progress[w.id]?.status || 'new';
    if (status !== 'new') continue;
    const eff = getEffectiveLevel(w);
    const enriched = { vocab: w, eff, progress: progress[w.id] };
    if (eff.isCognateUpgrade) newCognateUpgrades.push(enriched);
    else if (eff.isSweetSpot) newSweetSpot.push(enriched);
    else newOther.push(enriched);
  }

  const shuffledCore = shuffle(newSweetSpot);
  const shuffledUpgrades = shuffle(newCognateUpgrades);
  const shuffledOther = shuffle(newOther);

  const blendedLight = [];
  let ci = 0;
  let ui = 0;
  while (ci < shuffledCore.length || ui < shuffledUpgrades.length) {
    if (ci < shuffledCore.length) blendedLight.push(shuffledCore[ci++]);
    if (ci < shuffledCore.length) blendedLight.push(shuffledCore[ci++]);
    if (ui < shuffledUpgrades.length) blendedLight.push(shuffledUpgrades[ui++]);
  }

  const light = blendedLight.slice(0, Math.max(0, lightQuota));
  const challenging = shuffledOther.slice(0, Math.max(0, challengingQuota));
  return {
    light,
    challenging,
    all: [...light, ...challenging],
  };
}

/**
 * Erkennt gravierende FSRS-Sorgenkinder (hohe Lapses, Leech-Status oder schwache Stabilität/hohe Schwierigkeit).
 */
export function isSevereFsrsTroublemaker(entry) {
  if (!entry || entry.status !== 'learning') return false;
  const fsrs = entry.fsrs || {};
  const lapses = Math.max(Number(fsrs.lapses || 0), Number(entry.lapses || 0), Number(entry.timesAgain || 0));
  const reps = Math.max(Number(fsrs.reps || 0), Number(entry.repetitions || 0), Number(entry.timesSeen || 0));
  const stability = typeof fsrs.stability === 'number' ? fsrs.stability : null;
  const difficulty = typeof fsrs.difficulty === 'number' ? fsrs.difficulty : null;
  const ease = typeof entry.easeFactor === 'number' ? entry.easeFactor : null;

  if (fsrs.leech) return true;
  if (lapses >= 3) return true;
  if (reps >= 2 && stability !== null && stability < 1.5 && (difficulty === null || difficulty >= 7.0)) return true;
  if (lapses >= 2 && ((difficulty !== null && difficulty >= 8.0) || (ease !== null && ease < 1.8))) return true;
  return false;
}

function getDueUrgencyScore(progressEntry, nowMs) {
  let urgency = 0;
  if (progressEntry?.fsrs?.due) {
    const dueMs = Date.parse(progressEntry.fsrs.due);
    if (!Number.isNaN(dueMs)) {
      urgency += Math.max(0, (nowMs - dueMs) / (24 * 60 * 60 * 1000));
    }
  }
  urgency += (progressEntry?.timesAgain || 0) * 2;
  if (progressEntry?.fsrs?.leech) urgency += 5;
  if (isSevereFsrsTroublemaker(progressEntry)) urgency += 6;
  return urgency;
}

/**
 * Stellt das tägliche Sweet-Spot-Paket zusammen:
 *  1. Fällige Wiederholungen im Sweet-Spot-Bereich (bis B1 + C1/C2-Kognaten-Upgrades)
 *  2. Übrige fällige Wiederholungen (B2 / nicht-ableitbare C1/C2)
 *  3. Neue Karten im Sweet-Spot-Bereich (bis B1 + C1/C2-Kognaten-Upgrades)
 *  4. Noch nicht fällige Lernkarten (Sweet-Spot vor Übrigen)
 *  5. Übrige neue Karten (B2 / nicht-ableitbare C1/C2)
 */
export function selectSweetSpotDailyPackage({
  candidates = [],
  progress = {},
  dailyGoal = 20,
  challengingQuota = 5,
  lightQuota = 3,
  todayKey = new Date().toISOString().slice(0, 10),
  nowMs = Date.now(),
  prioritizeLearning = true,
  shuffleFn = null,
} = {}) {
  const shuffle = typeof shuffleFn === 'function' ? shuffleFn : defaultShuffle;
  const eligible = candidates.filter((w) => w && w.id && progress[w.id]?.status !== 'mastered');
  const limit = Math.max(1, Math.min(Math.round(Number(dailyGoal) || 20), eligible.length));

  const dueSweetSpot = [];
  const dueOther = [];
  const newSweetSpot = [];
  const newCognateUpgrades = [];
  const learningNonDueSweetSpot = [];
  const learningNonDueOther = [];
  const newOther = [];

  for (const w of eligible) {
    const p = progress[w.id];
    const eff = getEffectiveLevel(w);
    const enriched = { vocab: w, eff, progress: p };
    const status = p?.status || 'new';

    if (status === 'learning') {
      if (isCardDueToday(p, todayKey, nowMs)) {
        if (eff.isSweetSpot) dueSweetSpot.push(enriched);
        else dueOther.push(enriched);
      } else {
        if (eff.isSweetSpot) learningNonDueSweetSpot.push(enriched);
        else learningNonDueOther.push(enriched);
      }
    } else if (eff.isCognateUpgrade) {
      newCognateUpgrades.push(enriched);
    } else if (eff.isSweetSpot) {
      newSweetSpot.push(enriched);
    } else {
      newOther.push(enriched);
    }
  }

  const sortDue = (arr) =>
    shuffle(arr).sort(
      (a, b) => getDueUrgencyScore(b.progress, nowMs) - getDueUrgencyScore(a.progress, nowMs)
    );

  const orderedDueSweetSpot = sortDue(dueSweetSpot);
  const orderedDueOther = sortDue(dueOther);
  const newShuffle = typeof shuffleFn === 'function'
    ? shuffleFn
    : (arr) => seededShuffleForDate(arr, todayKey);
  const shuffledNewCore = newShuffle(newSweetSpot);
  const shuffledUpgrades = newShuffle(newCognateUpgrades);
  const shuffledNewOther = newShuffle(newOther);

  // Interleave upgraded C1/C2 cognates naturally among new sweet-spot cards (~1 upgrade per 3 cards when available)
  const blendedNewSweetSpot = [];
  let ci = 0;
  let ui = 0;
  while (ci < shuffledNewCore.length || ui < shuffledUpgrades.length) {
    if (ci < shuffledNewCore.length) blendedNewSweetSpot.push(shuffledNewCore[ci++]);
    if (ci < shuffledNewCore.length) blendedNewSweetSpot.push(shuffledNewCore[ci++]);
    if (ui < shuffledUpgrades.length) blendedNewSweetSpot.push(shuffledUpgrades[ui++]);
  }

  // Einstellbares Tageskontingent neuer Karten (Standard: 5 anspruchsvoll + 3 leicht/ableitbar)
  const NEW_CHALLENGING_QUOTA = Math.max(0, Math.min(20, Math.round(Number(challengingQuota ?? 5))));
  const NEW_LIGHT_QUOTA = Math.max(0, Math.min(20, Math.round(Number(lightQuota ?? 3))));
  const pickedNewLight = blendedNewSweetSpot.slice(0, NEW_LIGHT_QUOTA);
  const pickedNewChallenging = shuffledNewOther.slice(0, NEW_CHALLENGING_QUOTA);
  const curatedNewCards = [...pickedNewLight, ...pickedNewChallenging];

  const orderedList = prioritizeLearning
    ? [
        ...orderedDueSweetSpot,
        ...orderedDueOther,
        ...curatedNewCards,
        ...shuffle(learningNonDueSweetSpot),
        ...shuffle(learningNonDueOther),
      ]
    : [
        ...orderedDueSweetSpot,
        ...orderedDueOther,
        ...curatedNewCards,
        ...shuffle([...learningNonDueSweetSpot, ...learningNonDueOther]),
      ];

  const curatedNewIds = new Set(curatedNewCards.map((e) => e.vocab.id));
  const picked = [];
  const seen = new Set();
  for (const entry of orderedList) {
    const isCuratedNew = curatedNewIds.has(entry.vocab.id);
    if (picked.length >= limit && !(limit >= 10 && isCuratedNew)) {
      if (limit < 10 || !isCuratedNew) continue;
    }
    if (seen.has(entry.vocab.id)) continue;
    seen.add(entry.vocab.id);
    picked.push(entry);
  }

  return {
    items: picked.map((e) => e.vocab),
    ids: picked.map((e) => e.vocab.id),
    entries: picked,
    stats: {
      dueSweetSpotCount: picked.filter(
        (e) => e.progress?.status === 'learning' && isCardDueToday(e.progress, todayKey, nowMs) && e.eff.isSweetSpot
      ).length,
      dueOtherCount: picked.filter(
        (e) => e.progress?.status === 'learning' && isCardDueToday(e.progress, todayKey, nowMs) && !e.eff.isSweetSpot
      ).length,
      newSweetSpotCount: picked.filter(
        (e) => (e.progress?.status || 'new') !== 'learning' && e.eff.isSweetSpot
      ).length,
      newChallengingCount: picked.filter(
        (e) => (e.progress?.status || 'new') !== 'learning' && !e.eff.isSweetSpot
      ).length,
      cognateUpgradeCount: picked.filter((e) => e.eff.isCognateUpgrade).length,
    },
  };
}
