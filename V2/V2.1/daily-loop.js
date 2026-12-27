/**
 * daily-loop.js — Closed-Loop Daily Vocabulary Engine (Strict Opt-In)
 *
 * Nur explizit in der Wortliste (oder manuell) als "gewollt" markierte Vokabeln
 * gelangen in den täglichen Closed-Loop.
 *
 * 4-Schritt Closed Loop pro Tag:
 *   1. Auswahl (nur gewollte / fällige Loop-VOCs)
 *   2. Aktiver Recall-Kreislauf (unsichere Wörter loopen automatisch zurück, bis ALLE sitzen)
 *   3. Mini-Vokabel-Podcast (alle heutigen Loop-VOCs direkt als TTS-Podcast anhören)
 *   4. Loop schließen ✅ (SM-2 Intervall-Update, Streak, Auto-Backup & Samsung-Widget-Sync)
 */

import { FRENCH_ABITUR_SEED_CARDS } from './french-abitur-data.js';
import { defaultSchedulerService } from './fsrs-scheduler.js';
import { renderSrLabel, renderIconButton } from './a11y-helpers.js';

export const DAILY_LOOP_STORAGE_KEY = 'oxford5000_daily_loop_v1';

function getTodayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createDefaultStore() {
  return {
    version: 1,
    dailyCap: 10,
    optedInIds: [], // ONLY explicitly opted-in vocab IDs!
    customLoopWords: [], // Optional quick-added personal words directly in the loop
    srsById: {}, // { [id]: { intervalDays, reps, dueAtMs, lastOutcome, lapses } }
    session: {
      dateKey: getTodayKey(),
      queueIds: [],
      doneIds: [],
      missedCounts: {},
      podcastDone: false,
      closed: false,
      closedAt: null,
    },
    loopStreak: {
      count: 0,
      lastClosedDate: null,
      totalLoopsClosed: 0,
    },
  };
}

export function createDailyLoopController({
  getAllVocab,
  onSpeakWord,
  onStartPodcast,
  onGoToWordList,
  onAutoSaveBackup,
  onSyncWidget,
  showToast,
  onStateChanged,
}) {
  let store = loadStore();
  let revealAnswer = false;
  let direction = 'target_to_de'; // 'target_to_de' | 'de_to_target'
  let hostEl = null;

  function loadStore() {
    try {
      const raw = localStorage.getItem(DAILY_LOOP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...createDefaultStore(),
          ...parsed,
          optedInIds: Array.isArray(parsed.optedInIds) ? parsed.optedInIds : [],
          customLoopWords: Array.isArray(parsed.customLoopWords) ? parsed.customLoopWords : [],
          srsById: parsed.srsById && typeof parsed.srsById === 'object' ? parsed.srsById : {},
          session: {
            ...createDefaultStore().session,
            ...(parsed.session || {}),
          },
          loopStreak: {
            ...createDefaultStore().loopStreak,
            ...(parsed.loopStreak || {}),
          },
        };
      }
    } catch {
      // ignore storage errors
    }
    return createDefaultStore();
  }

  function saveStore() {
    try {
      localStorage.setItem(DAILY_LOOP_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage errors
    }
    syncSamsungWidget();
    onStateChanged?.();
  }

  function buildVocabLookupMap() {
    const map = new Map();
    for (const w of getAllVocab?.() || []) {
      map.set(w.id, {
        id: w.id,
        word: w.word,
        translation: w.translation,
        example: w.example || '',
        mnemonic: w.mnemonic || '',
        level: w.level || 'B2',
        language: 'en',
        source: 'word_list',
      });
    }
    for (const fc of FRENCH_ABITUR_SEED_CARDS || []) {
      map.set(fc.id, {
        id: fc.id,
        word: fc.target_expression || fc.word,
        translation: fc.meaning_de || fc.translation || '',
        example: fc.reference_sentence || '',
        mnemonic: fc.grammar_trigger
          ? `Grammatik: ${fc.grammar_trigger}${fc.french_synonyms?.length ? ` · Synonyme: ${fc.french_synonyms.join(', ')}` : ''}`
          : '',
        level: 'C1',
        language: 'fr',
        synonyms: fc.french_synonyms || [],
        grammarTrigger: fc.grammar_trigger || '',
        source: 'french_abitur',
      });
    }
    for (const cw of store.customLoopWords || []) {
      map.set(cw.id, cw);
    }
    return map;
  }

  function getOptedInItems() {
    const map = buildVocabLookupMap();
    const out = [];
    for (const id of store.optedInIds) {
      const item = map.get(id);
      if (item) out.push(item);
    }
    return out;
  }

  function isOptedIn(id) {
    return store.optedInIds.includes(id);
  }

  function toggleOptIn(id, { silent = false } = {}) {
    if (!id) return false;
    const idx = store.optedInIds.indexOf(id);
    let added = false;
    if (idx >= 0) {
      store.optedInIds.splice(idx, 1);
      // Also remove from active queue if not yet done
      store.session.queueIds = store.session.queueIds.filter((qId) => qId !== id);
    } else {
      store.optedInIds.unshift(id);
      added = true;
      // If today's loop is open and under cap, immediately add to queue
      ensureTodaySession(false);
      if (!store.session.closed && !store.session.queueIds.includes(id) && !store.session.doneIds.includes(id)) {
        if (store.session.queueIds.length + store.session.doneIds.length < store.dailyCap) {
          store.session.queueIds.push(id);
        }
      }
    }
    saveStore();
    if (!silent) {
      showToast?.(
        added
          ? '🔁 Vokabel in deinen Daily Closed-Loop aufgenommen!'
          : '↩ Vokabel aus deinem Daily Closed-Loop entfernt'
      );
    }
    if (hostEl) render(hostEl);
    return added;
  }

  function bulkAddToLoop(ids = []) {
    let addedCount = 0;
    for (const id of ids) {
      if (id && !store.optedInIds.includes(id)) {
        store.optedInIds.push(id);
        addedCount++;
      }
    }
    if (addedCount > 0) {
      ensureTodaySession(false);
      saveStore();
      showToast?.(`🔁 ${addedCount} gewollte Vokabeln zum Daily Loop hinzugefügt!`);
      if (hostEl) render(hostEl);
    } else {
      showToast?.('Alle gewählten Vokabeln sind bereits im Daily Loop.');
    }
    return addedCount;
  }

  function addCustomWordToLoop({ word, translation, example = '', language = 'en' }) {
    const cleanWord = String(word || '').trim();
    const cleanTrans = String(translation || '').trim();
    if (!cleanWord || !cleanTrans) return null;
    const id = `loop_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const item = {
      id,
      word: cleanWord,
      translation: cleanTrans,
      example: String(example || '').trim(),
      mnemonic: 'Eigenes Extra-Wort im Daily Loop',
      level: language === 'fr' ? 'FR' : 'EXTRA',
      language: language === 'fr' ? 'fr' : 'en',
      source: 'custom_loop',
    };
    store.customLoopWords.unshift(item);
    store.optedInIds.unshift(id);
    ensureTodaySession(false);
    if (!store.session.closed && !store.session.queueIds.includes(id)) {
      store.session.queueIds.unshift(id);
    }
    saveStore();
    showToast?.(`✅ "${cleanWord}" direkt zu deinem Daily Loop hinzugefügt!`);
    if (hostEl) render(hostEl);
    return item;
  }

  function ensureTodaySession(forceRebuild = false) {
    const today = getTodayKey();
    const now = Date.now();
    const optedIn = getOptedInItems();
    const validIds = new Set(optedIn.map((w) => w.id));

    if (store.session.dateKey !== today || forceRebuild) {
      // Pick due words first, then newly opted-in words (strictly optedIn only!)
      const due = [];
      const fresh = [];
      for (const item of optedIn) {
        const srs = store.srsById[item.id];
        if (!srs) {
          fresh.push(item.id);
        } else if ((srs.dueAtMs || 0) <= now) {
          due.push(item.id);
        }
      }
      let picked = [...due, ...fresh].slice(0, store.dailyCap);
      // If all opted-in words are scheduled in the future, allow optional practice of earliest due
      if (picked.length === 0 && optedIn.length > 0 && forceRebuild) {
        picked = [...optedIn]
          .sort((a, b) => (store.srsById[a.id]?.dueAtMs || 0) - (store.srsById[b.id]?.dueAtMs || 0))
          .slice(0, Math.min(store.dailyCap, optedIn.length))
          .map((w) => w.id);
      }

      store.session = {
        dateKey: today,
        queueIds: picked,
        doneIds: [],
        missedCounts: {},
        podcastDone: false,
        closed: false,
        closedAt: null,
      };
      revealAnswer = false;
      saveStore();
      return;
    }

    // Prune removed IDs and fill up if user just opted-in new words while queue was empty
    store.session.queueIds = store.session.queueIds.filter((id) => validIds.has(id));
    store.session.doneIds = store.session.doneIds.filter((id) => validIds.has(id));
    if (
      !store.session.closed &&
      store.session.queueIds.length === 0 &&
      store.session.doneIds.length === 0 &&
      optedIn.length > 0
    ) {
      const dueOrFresh = optedIn
        .filter((item) => {
          const srs = store.srsById[item.id];
          return !srs || (srs.dueAtMs || 0) <= now;
        })
        .slice(0, store.dailyCap)
        .map((w) => w.id);
      if (dueOrFresh.length > 0) {
        store.session.queueIds = dueOrFresh;
        saveStore();
      }
    }
  }

  function getTodayLoopItems() {
    ensureTodaySession(false);
    const map = buildVocabLookupMap();
    const combined = [...new Set([...store.session.doneIds, ...store.session.queueIds])];
    const items = combined.map((id) => map.get(id)).filter(Boolean);
    return items.length > 0 ? items : getOptedInItems().slice(0, store.dailyCap);
  }

  function answerCurrentCard(outcome) {
    ensureTodaySession(false);
    const currentId = store.session.queueIds[0];
    if (!currentId) return;

    store.session.queueIds.shift();
    revealAnswer = false;

    const prevSrs = store.srsById[currentId] || {
      intervalDays: 0,
      reps: 0,
      dueAtMs: 0,
      lapses: 0,
      reviewLog: [],
    };
    const isAbiturCard = String(currentId).startsWith('fr_abi_') || String(currentId).startsWith('abi_');
    const deckId = isAbiturCard ? 'abitur' : 'oxford5000';
    const fsrsRating = outcome === 'again' ? 'Again' : outcome === 'easy' ? 'Easy' : 'Good';
    const prevFsrsCard =
      prevSrs.fsrs ||
      defaultSchedulerService.createCard({
        word_type: 'noun',
        deck_id: deckId,
        now: new Date(),
      });

    const { card: nextFsrsCard, log: fsrsLog } = defaultSchedulerService.reviewCard(
      prevFsrsCard,
      fsrsRating,
      {
        now: new Date(),
        deck_id: deckId,
      }
    );

    if (outcome === 'again') {
      // CLOSED-LOOP GUARANTEE: Weak words stay in today's loop until mastered!
      const insertPos = Math.min(2, store.session.queueIds.length);
      store.session.queueIds.splice(insertPos, 0, currentId);
      store.session.missedCounts[currentId] = (store.session.missedCounts[currentId] || 0) + 1;
      store.srsById[currentId] = {
        ...prevSrs,
        lapses: nextFsrsCard.lapses,
        lastOutcome: 'again',
        fsrs: nextFsrsCard,
        reviewLog: [...(prevSrs.reviewLog || []), fsrsLog].slice(-50),
      };
      showToast?.('🔁 Kommt in dieser Runde gleich nochmal — bis es sitzt!');
    } else {
      store.srsById[currentId] = {
        intervalDays: Math.max(1, nextFsrsCard.scheduled_days || 1),
        reps: nextFsrsCard.reps,
        dueAtMs: new Date(nextFsrsCard.due).getTime(),
        lapses: nextFsrsCard.lapses,
        lastOutcome: outcome,
        fsrs: nextFsrsCard,
        reviewLog: [...(prevSrs.reviewLog || []), fsrsLog].slice(-50),
      };
      if (!store.session.doneIds.includes(currentId)) {
        store.session.doneIds.push(currentId);
      }
    }

    saveStore();
    if (hostEl) render(hostEl);
  }

  function closeDailyLoop() {
    ensureTodaySession(false);
    if (store.session.queueIds.length > 0) {
      showToast?.('Erst noch die offenen Karten im Loop abschließen!');
      return;
    }
    const today = getTodayKey();
    if (!store.session.closed) {
      store.session.closed = true;
      store.session.closedAt = new Date().toISOString();
      const prevDate = store.loopStreak.lastClosedDate;
      if (prevDate !== today) {
        const yesterday = new Date(Date.now() - 86400000);
        const yKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(
          yesterday.getDate()
        ).padStart(2, '0')}`;
        store.loopStreak.count = prevDate === yKey ? (store.loopStreak.count || 0) + 1 : 1;
        store.loopStreak.lastClosedDate = today;
        store.loopStreak.totalLoopsClosed = (store.loopStreak.totalLoopsClosed || 0) + 1;
      }
      saveStore();
      onAutoSaveBackup?.({ silent: true, reason: 'daily_loop_closed' });
      showToast?.(`🎉 Tages-Loop geschlossen! Streak: ${store.loopStreak.count} Tage · Backup & Widget aktualisiert`);
    }
    if (hostEl) render(hostEl);
  }

  function markPodcastListened() {
    store.session.podcastDone = true;
    saveStore();
    if (hostEl) render(hostEl);
  }

  function syncSamsungWidget() {
    if (typeof window === 'undefined' || !window.AndroidWidget || typeof window.AndroidWidget.updateWidget !== 'function') {
      return;
    }
    try {
      const todayItems = getTodayLoopItems();
      const map = buildVocabLookupMap();
      const nextId = store.session.queueIds[0];
      const activeItem = (nextId && map.get(nextId)) || todayItems[0] || (getAllVocab?.() || [])[0];
      const totalToday = store.session.doneIds.length + store.session.queueIds.length;
      const doneToday = store.session.doneIds.length;
      const streak = store.loopStreak?.count || 0;

      const statusText = store.session.closed
        ? `Loop ✅ fertig (${doneToday}/${totalToday}) · 🔥 ${streak}T`
        : totalToday > 0
          ? `Daily Loop: ${doneToday}/${totalToday} · 🔥 ${streak}T`
          : `${store.optedInIds.length} im Loop · 🔥 ${streak}T`;

      const widgetQueue = (todayItems.length ? todayItems : (getAllVocab?.() || []).slice(0, 12))
        .slice(0, 15)
        .map((w) => ({
          word: w.word,
          translation: w.translation,
        }));

      window.AndroidWidget.updateWidget(
        activeItem ? activeItem.word : 'Vocabeln V2',
        activeItem ? activeItem.translation : 'Tippe hier für deinen Daily Loop',
        statusText,
        JSON.stringify(widgetQueue)
      );

      if (typeof window.AndroidWidget.updateStreakWidget === 'function') {
        const todayKey = getTodayKey();
        const securedToday = Boolean(store.session.closed) || store.loopStreak?.lastDate === todayKey;
        window.AndroidWidget.updateStreakWidget(streak, securedToday, securedToday ? todayKey : '');
      }
    } catch {
      // ignore bridge errors
    }
  }

  function getStats() {
    ensureTodaySession(false);
    return {
      optedInCount: store.optedInIds.length,
      doneToday: store.session.doneIds.length,
      remainingToday: store.session.queueIds.length,
      closed: Boolean(store.session.closed),
      streak: store.loopStreak?.count || 0,
    };
  }

  function render(container) {
    if (!container) return;
    hostEl = container;
    ensureTodaySession(false);

    const map = buildVocabLookupMap();
    const optedInItems = getOptedInItems();
    const totalSession = store.session.doneIds.length + store.session.queueIds.length;
    const doneCount = store.session.doneIds.length;
    const pct = totalSession > 0 ? Math.round((doneCount / totalSession) * 100) : 0;
    const currentId = store.session.queueIds[0] || null;
    const currentItem = currentId ? map.get(currentId) : null;

    const step1Done = optedInItems.length > 0;
    const step2Done = step1Done && store.session.queueIds.length === 0 && doneCount > 0;
    const step3Done = Boolean(store.session.podcastDone);
    const step4Done = Boolean(store.session.closed);

    container.innerHTML = `
      <div class="dl-shell">
        <div class="card panel dl-hero">
          <div class="panel-header">
            <div>
              <span class="dl-kicker">CLOSED-LOOP TAGESROUTINE · NUR DEINE GEWOLLTEN VOCs</span>
              <h1 style="margin:0.2rem 0 0.25rem;">🔁 Tägliches Closed-Loop Training</h1>
              <p class="muted" style="margin:0;">
                Kein Überladen durch 4.400 Wörter: Hier landen <strong>ausschließlich</strong> Vokabeln, die du in der Wortliste extra in deinen Loop holst.
              </p>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-secondary btn-sm" id="dl-open-wordlist-btn">
                📖 In Wortliste auswählen
              </button>
              <button type="button" class="btn btn-primary btn-sm" id="dl-start-podcast-btn" ${
                optedInItems.length === 0 ? 'disabled' : ''
              }>
                🎙️ Loop als Podcast (${Math.max(totalSession, optedInItems.length)})
              </button>
            </div>
          </div>

          <div class="dl-steps-bar">
            <div class="dl-step ${step1Done ? 'done' : 'active'}">
              <span>1</span> <strong>Auswahl</strong> <small>${optedInItems.length} gewollt</small>
            </div>
            <div class="dl-step ${step2Done ? 'done' : step1Done ? 'active' : ''}">
              <span>2</span> <strong>Recall-Loop</strong> <small>${doneCount}/${totalSession}</small>
            </div>
            <div class="dl-step ${step3Done ? 'done' : step2Done ? 'active' : ''}">
              <span>3</span> <strong>TTS-Podcast</strong> <small>${step3Done ? 'Gehört ✓' : 'Bereit'}</small>
            </div>
            <div class="dl-step ${step4Done ? 'done' : step2Done ? 'active' : ''}">
              <span>4</span> <strong>Loop schließen</strong> <small>🔥 ${store.loopStreak.count} Tage</small>
            </div>
          </div>

          <div class="dl-progress-wrap">
            <div class="dl-progress-bar"><div class="dl-progress-fill" style="width:${pct}%"></div></div>
            <span class="muted" style="font-size:0.82rem;font-weight:700;">${pct}% heute geschafft</span>
          </div>
        </div>

        ${
          optedInItems.length === 0
            ? `
          <div class="card panel dl-empty">
            <h2>Noch keine Extra-Vokabeln im Daily Loop</h2>
            <p class="muted">
              Öffne die <strong>📖 Wortliste</strong> und tippe bei genau den Wörtern, die du wirklich täglich meistern willst, auf <strong>„+ In Loop“</strong> — oder füge hier direkt dein erstes eigenes Wort hinzu.
            </p>
            <div class="btn-row" style="justify-content:center;margin-top:0.8rem;">
              <button type="button" class="btn btn-primary" id="dl-empty-wordlist-btn">📖 Wortliste öffnen &amp; VOCs wählen</button>
              <button type="button" class="btn btn-secondary" id="dl-seed-fr-btn">🇫🇷 5 Französisch-Abitur-VOCs starten</button>
            </div>
          </div>
        `
            : currentItem
              ? `
          <div class="card panel dl-card-stage">
            <div class="dl-card-meta">
              <span class="badge-level ${escapeHtml(currentItem.level)}">${escapeHtml(currentItem.level)}</span>
              <span class="status-tag learning">${currentItem.language === 'fr' ? '🇫🇷 Französisch' : '🇬🇧 Englisch'}</span>
              ${
                (store.session.missedCounts[currentItem.id] || 0) > 0
                  ? `<span class="status-tag" style="background:rgba(245,158,11,0.18);color:#f59e0b;">🔁 Wiederholung in dieser Runde</span>`
                  : ''
              }
              <div style="margin-left:auto;display:flex;gap:0.4rem;">
                <button type="button" class="btn btn-secondary btn-sm" id="dl-toggle-dir-btn">
                  ${direction === 'target_to_de' ? '🔄 Ziel → DE' : '🔄 DE → Ziel'}
                </button>
                ${renderIconButton({
                  id: 'dl-speak-btn',
                  className: 'icon-btn',
                  icon: '🔊',
                  label: `${currentItem.word} vorlesen`,
                  title: 'Vorlesen',
                })}
              </div>
            </div>

            <div class="dl-flashcard ${revealAnswer ? 'revealed' : ''}" id="dl-flashcard-box">
              <div class="dl-prompt-label">${
                direction === 'target_to_de' ? 'Was bedeutet dieser Ausdruck?' : 'Wie heißt das in der Zielsprache?'
              }</div>
              <div class="dl-prompt-word">
                ${escapeHtml(direction === 'target_to_de' ? currentItem.word : currentItem.translation)}
              </div>

              ${
                revealAnswer
                  ? `
                <div class="dl-answer-box">
                  <div class="dl-answer-main">${escapeHtml(
                    direction === 'target_to_de' ? currentItem.translation : currentItem.word
                  )}</div>
                  ${
                    currentItem.example
                      ? `<p class="dl-answer-example">„${escapeHtml(currentItem.example)}“</p>`
                      : ''
                  }
                  ${
                    currentItem.mnemonic
                      ? `<p class="muted" style="margin:0.35rem 0 0;font-size:0.85rem;">💡 ${escapeHtml(
                          currentItem.mnemonic
                        )}</p>`
                      : ''
                  }
                </div>
              `
                  : `
                <button type="button" class="btn btn-primary" id="dl-reveal-btn" style="margin-top:1rem;">
                  👁️ Lösung aufdecken
                </button>
              `
              }
            </div>

            ${
              revealAnswer
                ? `
              <div class="dl-rate-row">
                <button type="button" class="btn btn-danger-soft" id="dl-rate-again">
                  🔁 Unsicher (bleibt im Loop)
                </button>
                <button type="button" class="btn btn-primary" id="dl-rate-good">
                  ✅ Sitzt (weiter)
                </button>
                <button type="button" class="btn btn-emerald-soft" id="dl-rate-easy">
                  ⚡ Perfekt (längeres Intervall)
                </button>
              </div>
            `
                : ''
            }
          </div>
        `
              : `
          <div class="card panel dl-complete-card">
            <h2>${store.session.closed ? '🎉 Heutiger Closed-Loop abgeschlossen!' : '✅ Alle heutigen Karten gemeistert!'}</h2>
            <p class="muted">
              ${
                store.session.closed
                  ? `Starke Leistung! Streak: <strong>${store.loopStreak.count} Tage</strong>. Dein Lernstand & Samsung-Widget sind aktuell.`
                  : 'Höre dir jetzt noch kurz den generierten Vokabel-Podcast an oder schließe den Tages-Loop direkt ab.'
              }
            </p>
            <div class="btn-row" style="justify-content:center;margin-top:0.8rem;flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="dl-finish-podcast-btn">
                🎙️ Heutige VOCs als TTS-Podcast hören
              </button>
              ${
                !store.session.closed
                  ? `<button type="button" class="btn btn-primary" id="dl-close-loop-btn">🔒 Tages-Loop jetzt abschließen &amp; sichern</button>`
                  : `<button type="button" class="btn btn-secondary" id="dl-extra-round-btn">🔁 Extra-Runde mit allen Loop-VOCs</button>`
              }
            </div>
          </div>
        `
        }

        <div class="dl-bottom-grid">
          <div class="card panel">
            <h3 style="margin-top:0;">➕ Extra-Wort direkt in den Daily Loop</h3>
            <div class="dl-quick-add-form">
              ${renderSrLabel('dl-add-word', 'Vokabel (Zielsprache)')}
              <input type="text" id="dl-add-word" placeholder="Vokabel (z. B. néanmoins / ubiquitous)" />
              ${renderSrLabel('dl-add-trans', 'Deutsche Bedeutung')}
              <input type="text" id="dl-add-trans" placeholder="Deutsche Bedeutung" />
              ${renderSrLabel('dl-add-example', 'Optionaler Beispielsatz')}
              <input type="text" id="dl-add-example" placeholder="Optionaler Beispielsatz" />
              <div style="display:flex;gap:0.5rem;align-items:center;">
                ${renderSrLabel('dl-add-lang', 'Sprache der neuen Vokabel')}
                <select id="dl-add-lang" class="select-sm">
                  <option value="en">🇬🇧 Englisch</option>
                  <option value="fr">🇫🇷 Französisch</option>
                </select>
                <button type="button" class="btn btn-primary btn-sm" id="dl-add-submit-btn">+ In Loop aufnehmen</button>
              </div>
            </div>
          </div>

          <div class="card panel">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
              <h3 style="margin:0;">📋 Deine gewollten Loop-VOCs (${optedInItems.length})</h3>
              <label style="font-size:0.82rem;display:flex;align-items:center;gap:0.35rem;">
                Tages-Cap:
                <select id="dl-cap-select" class="select-sm">
                  ${[5, 10, 15, 20, 30]
                    .map(
                      (n) => `<option value="${n}" ${store.dailyCap === n ? 'selected' : ''}>${n}/Tag</option>`
                    )
                    .join('')}
                </select>
              </label>
            </div>
            <div class="dl-opted-list">
              ${
                optedInItems.length === 0
                  ? '<p class="muted" style="font-size:0.85rem;">Noch leer — wähle Wörter gezielt aus der Wortliste aus.</p>'
                  : optedInItems
                      .slice(0, 40)
                      .map((item) => {
                        const srs = store.srsById[item.id];
                        const isDone = store.session.doneIds.includes(item.id);
                        return `
                          <div class="dl-opted-chip">
                            <div>
                              <strong>${escapeHtml(item.word)}</strong>
                              <small class="muted"> · ${escapeHtml(item.translation)}</small>
                              ${
                                isDone
                                  ? '<span class="status-tag mastered" style="margin-left:0.35rem;">Heute ✓</span>'
                                  : srs?.intervalDays
                                    ? `<span class="status-tag learning" style="margin-left:0.35rem;">${srs.intervalDays}T</span>`
                                    : ''
                              }
                            </div>
                            ${renderIconButton({
                              className: 'icon-btn dl-remove-btn',
                              icon: '✕',
                              label: `${item.word} aus Loop entfernen`,
                              title: 'Aus Loop entfernen',
                              attrs: { 'data-id': item.id },
                            })}
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    `;

    // Wire events
    container.querySelector('#dl-open-wordlist-btn')?.addEventListener('click', () => onGoToWordList?.());
    container.querySelector('#dl-empty-wordlist-btn')?.addEventListener('click', () => onGoToWordList?.());
    container.querySelector('#dl-seed-fr-btn')?.addEventListener('click', () => {
      const ids = (FRENCH_ABITUR_SEED_CARDS || []).slice(0, 5).map((c) => c.id);
      bulkAddToLoop(ids);
    });
    container.querySelector('#dl-start-podcast-btn')?.addEventListener('click', () => {
      onStartPodcast?.(getTodayLoopItems());
    });
    container.querySelector('#dl-finish-podcast-btn')?.addEventListener('click', () => {
      onStartPodcast?.(getTodayLoopItems());
    });
    container.querySelector('#dl-toggle-dir-btn')?.addEventListener('click', () => {
      direction = direction === 'target_to_de' ? 'de_to_target' : 'target_to_de';
      revealAnswer = false;
      render(container);
    });
    container.querySelector('#dl-speak-btn')?.addEventListener('click', () => {
      if (currentItem) {
        onSpeakWord?.(currentItem.word, currentItem.language === 'fr' ? 'fr-FR' : 'en-GB');
      }
    });
    container.querySelector('#dl-reveal-btn')?.addEventListener('click', () => {
      revealAnswer = true;
      if (currentItem) {
        onSpeakWord?.(currentItem.word, currentItem.language === 'fr' ? 'fr-FR' : 'en-GB');
      }
      render(container);
    });
    container.querySelector('#dl-rate-again')?.addEventListener('click', () => answerCurrentCard('again'));
    container.querySelector('#dl-rate-good')?.addEventListener('click', () => answerCurrentCard('good'));
    container.querySelector('#dl-rate-easy')?.addEventListener('click', () => answerCurrentCard('easy'));
    container.querySelector('#dl-close-loop-btn')?.addEventListener('click', () => closeDailyLoop());
    container.querySelector('#dl-extra-round-btn')?.addEventListener('click', () => {
      ensureTodaySession(true);
      render(container);
    });

    container.querySelector('#dl-add-submit-btn')?.addEventListener('click', () => {
      const w = container.querySelector('#dl-add-word')?.value || '';
      const t = container.querySelector('#dl-add-trans')?.value || '';
      const ex = container.querySelector('#dl-add-example')?.value || '';
      const lang = container.querySelector('#dl-add-lang')?.value || 'en';
      if (!w.trim() || !t.trim()) {
        showToast?.('Bitte Vokabel und deutsche Bedeutung eingeben.');
        return;
      }
      addCustomWordToLoop({ word: w, translation: t, example: ex, language: lang });
    });

    container.querySelector('#dl-cap-select')?.addEventListener('change', (e) => {
      store.dailyCap = Number(e.target.value) || 10;
      saveStore();
      render(container);
    });

    container.querySelectorAll('.dl-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => toggleOptIn(btn.dataset.id));
    });
  }

  return {
    render,
    isOptedIn,
    toggleOptIn,
    bulkAddToLoop,
    addCustomWordToLoop,
    getOptedInItems,
    getTodayLoopItems,
    markPodcastListened,
    syncSamsungWidget,
    getStats,
    getSnapshot: () => store,
    loadSnapshot: (snap) => {
      if (snap && typeof snap === 'object') {
        store = { ...createDefaultStore(), ...snap };
        saveStore();
        if (hostEl) render(hostEl);
      }
    },
  };
}
