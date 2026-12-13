/**
 * vocab-calendar.js — Vokabel-Kalender & 20er-Tagesdeck mit Mustererkennung (V2.3)
 *
 * 1. Vokabel-Kalender: Monatsübersicht aller neu gelernten / markierten Wörter nach Datum.
 * 2. 20er-Tagesdeck: Baut täglich ein Set aus 20 Vokabeln:
 *      - Fällige Wiederholungen (SM-2 & Daily Loop)
 *      - Maximal 5 neue oder schwierige Wörter per Mustererkennung
 *        (erkennt hohe Fehlversuchs-Muster, schwierige Kategorien & aktuelle Buch-Markierungen).
 */

import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';
import {
  getEffectiveLevel,
  isCardDueToday,
  isSevereFsrsTroublemaker,
  planDailyNewWordsForDate,
} from './sweet-spot.js';

export const VOCAB_CALENDAR_STORAGE_KEY = 'vocabeln_calendar_log_v1';

function getTodayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadCalendarLog() {
  try {
    const raw = localStorage.getItem(VOCAB_CALENDAR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {}; // { 'YYYY-MM-DD': [{ id, word, translation, language, source, savedAt }] }
}

function saveCalendarLog(log) {
  try {
    localStorage.setItem(VOCAB_CALENDAR_STORAGE_KEY, JSON.stringify(log));
  } catch {
    // ignore
  }
}

export function recordLearnedWordOnCalendar({ id, word, translation, language = 'en', source = 'study', dateKey = getTodayKey() }) {
  if (!word) return;
  const log = loadCalendarLog();
  if (!Array.isArray(log[dateKey])) log[dateKey] = [];
  const exists = log[dateKey].some((e) => (id && e.id === id) || e.word.toLowerCase() === String(word).toLowerCase());
  if (!exists) {
    log[dateKey].unshift({
      id: id || `cal_${Date.now()}`,
      word: String(word).trim(),
      translation: String(translation || '').trim(),
      language: language === 'fr' ? 'fr' : 'en',
      source,
      savedAt: new Date().toISOString(),
    });
    saveCalendarLog(log);
  }
}

/**
 * Kuratierte Tagespaket-Auswahl:
 *  - Fällige Wiederholungen im Sweet-Spot-Bereich (bis B1 + C1/C2-Kognaten) zuerst
 *  - Danach übrige fällige Wiederholungen
 *  - Anschließend neue Sweet-Spot-Wörter & ableitbare C1/C2-Upgrades bis zum Tagesziel
 */
export function buildTwentyCardDailySet({
  allEnVocab = [],
  allFrVocab = [],
  progressMap = {},
  bookCards = [],
  optedInLoopIds = [],
  dailyGoal = 20,
}) {
  const goal = Math.max(5, Math.min(100, Math.round(Number(dailyGoal) || 20)));
  const combined = [...allFrVocab, ...allEnVocab, ...bookCards];
  const byId = new Map();
  for (const w of combined) {
    if (w?.id && !byId.has(w.id)) byId.set(w.id, w);
  }

  const now = Date.now();
  const todayKey = getTodayKey();
  const reviews = [];
  const hardPatterns = { posCounts: {}, levelCounts: {}, langCounts: {} };

  // 1. Analyze error/difficulty patterns from existing progress + rank due sweet-spot reviews first
  for (const [id, p] of Object.entries(progressMap || {})) {
    const w = byId.get(id);
    if (!w || p.status === 'mastered') continue;
    const eff = getEffectiveLevel(w);
    const isHard = (p.timesAgain || 0) > 0 || (p.easeFactor && p.easeFactor < 2.2);
    if (isHard) {
      const pos = w.pos || 'Nomen';
      const lvl = eff.effectiveLevel || w.level || 'B1';
      const lang = w.language === 'fr' ? 'fr' : 'en';
      hardPatterns.posCounts[pos] = (hardPatterns.posCounts[pos] || 0) + (p.timesAgain || 1);
      hardPatterns.levelCounts[lvl] = (hardPatterns.levelCounts[lvl] || 0) + (p.timesAgain || 1);
      hardPatterns.langCounts[lang] = (hardPatterns.langCounts[lang] || 0) + (p.timesAgain || 1);
    }
    if (p.status === 'learning') {
      const isDue = isCardDueToday(p, todayKey, now);
      const isTroublemaker = isSevereFsrsTroublemaker(p);
      const sweetBoost = eff.isSweetSpot ? 120 : 0;
      const dueBoost = isDue ? 90 : 20;
      const hardBoost = isHard ? 35 : 0;
      const troubleBoost = isTroublemaker ? 65 : 0;
      reviews.push({
        item: w,
        eff,
        score: sweetBoost + dueBoost + hardBoost + troubleBoost + (p.timesAgain || 0) * 10,
        bucket: 'review',
      });
    }
  }

  // Also include opted-in loop words as high-priority reviews
  const reviewIds = new Set(reviews.map((r) => r.item.id));
  for (const id of optedInLoopIds || []) {
    if (!reviewIds.has(id) && byId.has(id)) {
      const w = byId.get(id);
      const eff = getEffectiveLevel(w);
      reviews.push({
        item: w,
        eff,
        score: (eff.isSweetSpot ? 140 : 85),
        bucket: 'review',
      });
      reviewIds.add(id);
    }
  }

  reviews.sort((a, b) => b.score - a.score);
  const reviewCap = Math.max(1, Math.round(goal * 0.75));
  const pickedReviews = reviews.slice(0, reviewCap);
  const pickedIds = new Set(pickedReviews.map((r) => r.item.id));

  // 2. Fill remaining slots up to dailyGoal with new sweet-spot & C1/C2 cognate upgrade words
  const topPos = Object.entries(hardPatterns.posCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const topLevel = Object.entries(hardPatterns.levelCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'B1';

  const newLightCandidates = [];
  const newChallengingCandidates = [];
  const extraLearningCandidates = [];
  for (const w of combined) {
    if (!w?.id || pickedIds.has(w.id)) continue;
    const p = progressMap[w.id];
    if (p?.status === 'mastered') continue;
    const eff = getEffectiveLevel(w);
    let score = eff.isSweetSpot ? 80 : 12;
    if (eff.isCognateUpgrade) score += 28;
    if (w.source === 'book_reader' || w.source === 'book_longpress') score += 55;
    if ((p?.timesAgain || 0) > 0) score += 40;
    if (topPos && w.pos === topPos) score += 18;
    if (eff.effectiveLevel === 'B1' || eff.effectiveLevel === 'A2') score += 16;
    if (w.language === 'fr') score += 10;

    if (p?.status === 'learning') {
      extraLearningCandidates.push({
        item: w,
        eff,
        score,
        bucket: (p?.timesAgain || 0) > 0 ? 'hard_pattern' : 'review',
      });
    } else if (eff.isSweetSpot) {
      newLightCandidates.push({
        item: w,
        eff,
        score,
        bucket: 'new_pattern',
      });
    } else {
      newChallengingCandidates.push({
        item: w,
        eff,
        score,
        bucket: 'new_pattern',
      });
    }
  }

  newLightCandidates.sort((a, b) => b.score - a.score);
  newChallengingCandidates.sort((a, b) => b.score - a.score);
  extraLearningCandidates.sort((a, b) => b.score - a.score);

  const remainingSlots = Math.max(0, goal - pickedReviews.length);
  const pickedNew = [
    ...newLightCandidates.slice(0, 3),
    ...newChallengingCandidates.slice(0, 5),
  ].slice(0, remainingSlots);
  const leftForExtra = Math.max(0, remainingSlots - pickedNew.length);
  const pickedExtra = extraLearningCandidates.slice(0, leftForExtra);
  const deck = [...pickedReviews, ...pickedNew, ...pickedExtra].slice(0, goal);

  const posPluralMap = {
    Verb: 'Verben',
    Nomen: 'Nomen',
    Adjektiv: 'Adjektive',
    Adverb: 'Adverbien',
    Konnektor: 'Konnektoren',
  };
  const topPosLabel = topPos ? posPluralMap[topPos] || topPos : '';
  const cognateCount = deck.filter((d) => d.eff?.isCognateUpgrade).length;

  return {
    deck,
    reviewCount: pickedReviews.length,
    newOrHardCount: pickedNew.length,
    cognateCount,
    patternHint: cognateCount > 0
      ? `Sweet-Spot bis B1 · ${cognateCount} C1/C2-Kognaten-Upgrade${cognateCount === 1 ? '' : 's'}${topPosLabel ? ` · Fokus ${topPosLabel}` : ''}`
      : topPosLabel
        ? `Sweet-Spot bis B1 · Fokus: ${topPosLabel} (${topLevel})`
        : `Sweet-Spot-Auswahl bis B1 (${goal} Karten/Tag)`,
  };
}

export function formatGermanDate(isoKey) {
  const m = String(isoKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(isoKey || '');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return String(isoKey || '');
  return new Intl.DateTimeFormat('de-DE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function addDaysToIsoKey(isoKey, deltaDays) {
  const m = String(isoKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(isoKey || '');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(deltaDays || 0)));
  return d.toISOString().slice(0, 10);
}

export function buildNewOnlyCalendarMap(
  log = {},
  progress = {},
  lookup = new Map(),
  todayKey = getTodayKey(),
  candidates = [],
  futureDays = 14,
  challengingQuota = 5,
  lightQuota = 3
) {
  const merged = {};
  const seenIds = new Set();

  for (const [k, arr] of Object.entries(log || {})) {
    if (!Array.isArray(arr)) continue;
    const onlyNew = arr.filter(
      (entry) =>
        entry &&
        entry.id &&
        entry.source !== 'learning' &&
        entry.source !== 'review' &&
        entry.source !== 'fsrs_troublemaker'
    );
    if (onlyNew.length > 0) {
      merged[k] = [...onlyNew];
      for (const entry of onlyNew) seenIds.add(entry.id);
    }
  }

  // Fallback nur für den allerersten Lernkontakt (reviewLog[0]), niemals für spätere FSRS-Wiederholungen
  for (const [id, entry] of Object.entries(progress || {})) {
    if (seenIds.has(id)) continue;
    const firstLog = Array.isArray(entry?.reviewLog) && entry.reviewLog.length > 0 ? entry.reviewLog[0] : null;
    const firstAt = firstLog?.at || firstLog?.timestamp || null;
    if (!firstAt) continue;
    const dateKey = String(firstAt).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const w = lookup.get(id);
    if (!w) continue;
    if (!merged[dateKey]) merged[dateKey] = [];
    merged[dateKey].push({
      id,
      word: w.word,
      translation: w.translation,
      language: w.language === 'fr' ? 'fr' : 'en',
      source: 'new_daily',
    });
    seenIds.add(id);
  }

  // Deterministische Vorausplanung der neuen Tagesvokabeln für heute + nächste Tage
  if (Array.isArray(candidates) && candidates.length > 0 && todayKey && /^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    const usedPlannedIds = new Set(seenIds);
    const cQuota = Math.max(0, Math.min(20, Math.round(Number(challengingQuota ?? 5))));
    const lQuota = Math.max(0, Math.min(20, Math.round(Number(lightQuota ?? 3))));
    for (let offset = 0; offset <= Math.max(0, futureDays); offset++) {
      const dateKey = addDaysToIsoKey(todayKey, offset);
      if (!merged[dateKey]) merged[dateKey] = [];
      const existingOnDay = new Set(merged[dateKey].map((x) => x.id));
      const plan = planDailyNewWordsForDate({
        dateKey,
        candidates,
        progress,
        challengingQuota: cQuota,
        lightQuota: lQuota,
        excludeIds: usedPlannedIds,
      });
      for (const entry of plan.all) {
        const w = entry.vocab;
        if (!w || !w.id || existingOnDay.has(w.id)) continue;
        merged[dateKey].push({
          id: w.id,
          word: w.word,
          translation: w.translation,
          language: w.language === 'fr' ? 'fr' : 'en',
          level: entry.eff?.effectiveLevel || w.level,
          source: 'planned_daily',
          isPlanned: true,
        });
        existingOnDay.add(w.id);
        usedPlannedIds.add(w.id);
      }
      if (merged[dateKey].length === 0) delete merged[dateKey];
    }
  }

  // Gravierende FSRS-Sorgenkinder bei Bedarf für heute zusätzlich einblenden (klar markiert)
  if (todayKey && /^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    const todayIds = new Set((merged[todayKey] || []).map((x) => x.id));
    for (const [id, entry] of Object.entries(progress || {})) {
      if (todayIds.has(id)) continue;
      if (!isSevereFsrsTroublemaker(entry)) continue;
      const w = lookup.get(id);
      if (!w) continue;
      const lapses = Math.max(
        Number(entry?.fsrs?.lapses || 0),
        Number(entry?.lapses || 0),
        Number(entry?.timesAgain || 0)
      );
      const stability = typeof entry?.fsrs?.stability === 'number' ? entry.fsrs.stability : null;
      const troubleReason = lapses >= 2
        ? `${lapses} Lapses`
        : stability !== null && stability < 1.5
          ? `Stabilität ${stability.toFixed(1)}d`
          : 'FSRS-Schwierig';
      if (!merged[todayKey]) merged[todayKey] = [];
      merged[todayKey].push({
        id,
        word: w.word,
        translation: w.translation,
        language: w.language === 'fr' ? 'fr' : 'en',
        source: 'fsrs_troublemaker',
        isTroublemaker: true,
        troubleReason,
      });
      todayIds.add(id);
    }
  }

  return merged;
}

export function createVocabCalendarController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress,
  getSettings,
  getBookCards,
  getOptedInLoopIds,
  onSpeakWord,
  onLaunchTwentyDeck,
}) {
  let viewDate = new Date();
  let selectedDateKey = getTodayKey();

  function getMergedCalendarMap() {
    const log = loadCalendarLog();
    const progress = getUserProgress?.() || {};
    const settings = getSettings?.() || {};
    const cQuota = settings.newChallengingPerDay ?? 5;
    const lQuota = settings.newLightPerDay ?? 3;
    const candidates = [...(getAllVocab?.() || []), ...(getFrenchVocab?.() || []), ...(getBookCards?.() || [])];
    const lookup = new Map();
    for (const w of candidates) {
      if (w?.id) lookup.set(w.id, w);
    }
    return buildNewOnlyCalendarMap(log, progress, lookup, getTodayKey(), candidates, 14, cQuota, lQuota);
  }

  function render(container) {
    if (!container) return;
    const calMap = getMergedCalendarMap();
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const monthName = viewDate.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    const firstDay = new Date(year, month, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayKey = getTodayKey();

    const dailyGoal = Math.max(5, Math.min(100, Number(getSettings?.()?.dailyLimit) || 20));
    const twenty = buildTwentyCardDailySet({
      allEnVocab: getAllVocab?.() || [],
      allFrVocab: getFrenchVocab?.() || [],
      progressMap: getUserProgress?.() || {},
      bookCards: getBookCards?.() || [],
      optedInLoopIds: getOptedInLoopIds?.() || [],
      dailyGoal,
    });

    const cells = [];
    for (let i = 0; i < startWeekday; i++) cells.push('<div class="vcal-cell empty"></div>');
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const count = (calMap[key] || []).length;
      const isSelected = key === selectedDateKey;
      const isToday = key === todayKey;
      cells.push(`
        <button type="button" class="vcal-cell ${count > 0 ? 'has-words' : ''} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}" data-date="${key}">
          <span class="vcal-day">${d}</span>
          ${count > 0 ? `<span class="vcal-dot">${count}</span>` : ''}
        </button>
      `);
    }

    const dayWords = calMap[selectedDateKey] || [];
    const troubleCount = dayWords.filter((w) => w.isTroublemaker || w.source === 'fsrs_troublemaker').length;
    const newWordsCount = dayWords.length - troubleCount;
    let srsReviewedCount = 0;
    const currentProgress = typeof getProgress === 'function' ? getProgress() || {} : {};
    for (const entry of Object.values(currentProgress)) {
      const rLog = Array.isArray(entry?.reviewLog) ? entry.reviewLog : [];
      if (rLog.length <= 1) continue;
      const hasRepeatOnDay = rLog.some((item, idx) => {
        if (idx === 0) return false;
        const ts = String(item?.at || item?.timestamp || '').slice(0, 10);
        return ts === selectedDateKey;
      });
      if (hasRepeatOnDay) srsReviewedCount++;
    }
    const isFutureDay = selectedDateKey > todayKey;
    const formattedSelectedDate = formatGermanDate(selectedDateKey);

    container.innerHTML = `
      <div class="vcal-wrap">
        <div class="vcal-grid-card">
          <div class="vcal-header">
            <button type="button" class="glass-icon-btn" id="vcal-prev-month">‹</button>
            <strong>${escapeHtml(monthName)}</strong>
            <button type="button" class="glass-icon-btn" id="vcal-next-month">›</button>
          </div>
          <div class="vcal-weekdays">
            <span>Mo</span><span>Di</span><span>Mi</span><span>Do</span><span>Fr</span><span>Sa</span><span>So</span>
          </div>
          <div class="vcal-days">${cells.join('')}</div>
        </div>

        <div class="vcal-day-detail">
          <div class="vocab-col-header">
            <span class="vocab-col-title">${
              isFutureDay
                ? `Geplant für ${escapeHtml(formattedSelectedDate)}`
                : `Tagesvokabeln am ${escapeHtml(formattedSelectedDate)}`
            }</span>
            <div class="vcal-honest-stats">
              <span class="vcal-honest-stat"><strong>${newWordsCount}</strong> ${isFutureDay ? 'Geplant' : 'Neu gelernt'}</span>
              ${
                !isFutureDay
                  ? `<span class="vcal-honest-stat"><strong>${srsReviewedCount}</strong> Wiederholt (SRS gepflegt)</span>`
                  : ''
              }
              ${
                troubleCount > 0
                  ? `<span class="vcal-honest-stat"><strong>${troubleCount}</strong> Sorgenkind${troubleCount === 1 ? '' : 'er'}</span>`
                  : ''
              }
            </div>
          </div>
          ${
            dayWords.length === 0
              ? `<p class="muted" style="font-size:0.84rem;padding:0.4rem 0;">Für diesen Tag sind noch keine neuen Wörter eingetragen.</p>`
              : `<div class="clean-vocab-list" style="max-height:220px;overflow-y:auto;">
                  ${dayWords
                    .map((w) => {
                      const isTrouble = w.isTroublemaker || w.source === 'fsrs_troublemaker';
                      const isPlanned = w.isPlanned || w.source === 'planned_daily';
                      return `
                    <div class="clean-word-row" style="padding:0.45rem 0.1rem;${isTrouble ? 'opacity:0.62;' : ''}">
                      <div class="clean-word-top">
                        <div>
                          <span class="lang-code-tag ${w.language === 'fr' ? 'fr' : ''}">${w.language === 'fr' ? 'FR' : 'EN'}</span>
                          <strong style="margin-left:0.35rem;${isTrouble ? 'color:var(--text-muted,#6b7280);' : ''}">${escapeHtml(w.word)}</strong>
                          <span class="muted" style="font-size:0.82rem;"> · ${escapeHtml(w.translation)}</span>
                          ${
                            isTrouble
                              ? `<span class="muted" style="font-size:0.74rem;margin-left:0.35rem;">· FSRS-Sorgenkind${w.troubleReason ? ` (${escapeHtml(w.troubleReason)})` : ''}</span>`
                              : isPlanned
                                ? `<span class="muted" style="font-size:0.74rem;margin-left:0.35rem;">· Geplant${w.level ? ` (${escapeHtml(w.level)})` : ''}</span>`
                                : ''
                          }
                          ${renderCrossMiniBadgeHtml(w.word, w.language === 'fr' ? 'fr' : 'en', { compact: true })}
                        </div>
                        <button type="button" class="glass-icon-btn vcal-speak-btn" data-word="${escapeHtml(w.word)}" data-lang="${w.language === 'fr' ? 'fr-FR' : 'en-GB'}">Hören</button>
                      </div>
                    </div>
                  `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      </div>
    `;

    hydrateCrossTranslations(container, { settings: getSettings?.() || {} });

    container.querySelector('#vcal-prev-month')?.addEventListener('click', () => {
      viewDate = new Date(year, month - 1, 1);
      render(container);
    });
    container.querySelector('#vcal-next-month')?.addEventListener('click', () => {
      viewDate = new Date(year, month + 1, 1);
      render(container);
    });
    container.querySelectorAll('.vcal-cell[data-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedDateKey = btn.dataset.date;
        render(container);
      });
    });
    container.querySelectorAll('.vcal-speak-btn').forEach((btn) => {
      btn.addEventListener('click', () => onSpeakWord?.(btn.dataset.word, btn.dataset.lang, 0.95));
    });
  }

  return {
    render,
    recordLearnedWordOnCalendar,
    getSnapshot: () => loadCalendarLog(),
    loadSnapshot: (snap) => {
      if (snap && typeof snap === 'object') {
        const merged = { ...loadCalendarLog(), ...snap };
        saveCalendarLog(merged);
      }
    },
  };
}
