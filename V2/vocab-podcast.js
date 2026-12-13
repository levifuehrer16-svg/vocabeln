/**
 * vocab-podcast.js — V2.3 TTS-Vokabel-Podcast Studio
 *
 * Features:
 *  - Audio-Engine mit Fenrir als Standard-Stimme (+ Kore, Puck, Aoede, Charon)
 *  - Automatische Quota-Downgrade-Kaskade + IndexedDB Audio-Cache
 *  - Strukturierte Podcast-Abschnitte: Kurze Stichpunkte + 3 interaktive Quizfragen direkt unter jedem Abschnitt
 *  - Spotify-Lyrics-Optik (aktive Zeile größer, fett, weißer Glow)
 *  - Sanftes Auto-Scroll, das bei manuellem Scrollen pausiert + schwebender Button „Zur Sprechstelle“
 */

import { FRENCH_ABITUR_SEED_CARDS } from './french-abitur-data.js';
import {
  AUDIO_ENGINE_VOICES,
  getSelectedVoiceId,
  setSelectedVoiceId,
  speakSegmentWithCascade,
  stopEngineAudio,
  getAudioCacheStats,
} from './audio-engine.js';
import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';
import { getLanguageMeta, normalizeLangCode, resolveTtsLocale } from './languages/registry.js';

const SVG = {
  play: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg class="lg-svg sm" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
  prev: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/></svg>',
  next: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>',
  stop: '<svg class="lg-svg sm" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  doc: '<svg class="lg-svg sm" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  locate: '<svg class="lg-svg xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createVocabPodcastController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress,
  getDailyLoopItems,
  getAllLoopItems,
  getSettings,
  getActiveLanguages,
  getCustomLanguages,
  onPodcastCompleted,
  onContextChanged,
  showToast,
}) {
  let hostEl = null;
  let sourceMode = 'daily_loop';
  let customItemsOverride = null;
  let selectedVoice = getSelectedVoiceId();
  let speed = 1.0;
  let pauseSec = 2.0;
  let loopEpisode = false;
  let maxWords = 15;

  let episodeSections = []; // [{ id, title, bullets, quiz: [3 questions], segmentIndices }]
  let episodeSegments = [];
  let quizAnswers = {}; // { [quizId]: { chosenIdx, correct } }
  let currentSegIdx = 0;
  let isPlaying = false;
  let isPaused = false;
  let activeRunToken = 0;
  let pauseTimeoutId = null;
  let lastProviderBadge = `Stimme: ${selectedVoice}`;
  let autoScrollEnabled = true;
  let programmaticScrollUntil = 0;
  let manualScrollHandler = null;

  function resolvePodcastItems() {
    const activeLangs = (typeof getActiveLanguages === 'function' ? getActiveLanguages() : null) ||
      getSettings?.()?.activeLanguages || ['en', 'fr'];
    const frActive = activeLangs.includes('fr');
    if (!frActive && (sourceMode === 'french_all' || sourceMode === 'french_abitur')) {
      sourceMode = 'daily_loop';
    }

    if (sourceMode === 'custom_override' && Array.isArray(customItemsOverride) && customItemsOverride.length) {
      return customItemsOverride.slice(0, maxWords);
    }
    if (sourceMode === 'daily_loop') {
      const today = getDailyLoopItems?.() || [];
      if (today.length) return today.slice(0, maxWords);
      const allLoop = getAllLoopItems?.() || [];
      if (allLoop.length) return allLoop.slice(0, maxWords);
    }
    if (sourceMode === 'all_loop') {
      const allLoop = getAllLoopItems?.() || [];
      if (allLoop.length) return allLoop.slice(0, maxWords);
    }
    if (sourceMode === 'french_all' && frActive) {
      const fr = getFrenchVocab?.() || [];
      if (fr.length) {
        return fr.slice(0, maxWords).map((w) => ({
          id: w.id,
          word: w.word,
          translation: w.translation,
          example: w.example || '',
          mnemonic: w.synonyms?.length ? `Synonyme: ${w.synonyms.join(', ')}. ${w.mnemonic || ''}` : w.mnemonic || '',
          language: 'fr',
        }));
      }
    }
    if (sourceMode === 'french_abitur' && frActive) {
      return (FRENCH_ABITUR_SEED_CARDS || []).slice(0, maxWords).map((c) => ({
        id: c.id,
        word: c.target_expression || c.word,
        translation: c.meaning_de || c.translation || '',
        example: c.reference_sentence || '',
        mnemonic: c.french_synonyms?.length
          ? `Synonyme: ${c.french_synonyms.join(', ')}. Grammatik: ${c.grammar_trigger || ''}`
          : c.grammar_trigger || '',
        language: 'fr',
      }));
    }
    if (sourceMode === 'learning_active') {
      const progress = getUserProgress?.() || {};
      const byId = new Map();
      for (const w of getAllVocab?.() || []) {
        if (w?.id && !byId.has(w.id)) byId.set(w.id, w);
      }
      for (const w of getFrenchVocab?.() || []) {
        if (w?.id && !byId.has(w.id)) byId.set(w.id, w);
      }
      const picked = Array.from(byId.values()).filter((w) => {
        const p = progress[w.id];
        return p?.status === 'learning' || p?.vocabScope === 'active';
      });
      if (picked.length) {
        return picked.slice(0, maxWords).map((w) => ({
          id: w.id,
          word: w.word,
          translation: w.translation,
          example: w.example || '',
          mnemonic: w.mnemonic || '',
          language: normalizeLangCode(w.language),
        }));
      }
    }
    return (getAllVocab?.() || []).slice(0, Math.min(9, maxWords)).map((w) => ({
      id: w.id,
      word: w.word,
      translation: w.translation,
      example: w.example || '',
      mnemonic: w.mnemonic || '',
      language: normalizeLangCode(w.language),
    }));
  }

  /**
   * Builds 3 multiple-choice quiz questions directly from a podcast section's vocabulary items.
   */
  function buildSectionQuiz(secIdx, chunkItems, allItems) {
    const distractorsPool = allItems.length >= 4 ? allItems : [...allItems, ...(getAllVocab?.() || []).slice(0, 6)];
    const questions = [];
    for (let q = 0; q < 3; q++) {
      const target = chunkItems[q % chunkItems.length];
      if (!target) continue;
      const wrong = distractorsPool
        .filter((x) => x && x.word !== target.word && x.translation !== target.translation)
        .slice(q * 2, q * 2 + 2);
      while (wrong.length < 2) {
        wrong.push({ word: 'option', translation: wrong.length === 0 ? 'anderer Begriff' : 'Gegenteil' });
      }

      const askWordToDe = q % 2 === 0;
      const correctAnswer = askWordToDe ? target.translation : target.word;
      const opts = [
        correctAnswer,
        askWordToDe ? wrong[0].translation : wrong[0].word,
        askWordToDe ? wrong[1].translation : wrong[1].word,
      ];
      // Deterministic shuffle per question index
      const rot = (secIdx + q) % 3;
      const rotated = opts.map((_, i) => opts[(i + rot) % 3]);
      const correctIdx = rotated.indexOf(correctAnswer);

      questions.push({
        id: `podq_${secIdx}_${q}`,
        prompt: askWordToDe
          ? `Was bedeutet „${target.word}“ aus diesem Abschnitt?`
          : `Welcher Ausdruck passt zu „${target.translation}“?`,
        options: rotated,
        correctIdx,
        explanation: target.example ? `Beispiel: ${target.example}` : `${target.word} = ${target.translation}`,
      });
    }
    return questions;
  }

  /**
   * Groups podcast items into bite-sized structured sections (3–5 words each),
   * each with crisp bullet summaries + 3 interactive quiz questions directly below!
   */
  function buildStructuredEpisode(items) {
    const segments = [];
    const sections = [];
    if (!items.length) return { segments, sections };

    const settings = getSettings?.() || {};
    const customLanguages = (typeof getCustomLanguages === 'function' ? getCustomLanguages() : null) ||
      settings.customLanguages || [];
    const chunkSize = items.length <= 5 ? items.length : Math.min(5, Math.max(3, Math.ceil(items.length / 3)));

    segments.push({
      id: 'intro',
      sectionIdx: 0,
      lang: 'de-DE',
      label: 'Intro',
      text: `Willkommen zu deinem Vokabel-Podcast mit ${selectedVoice}. Wir gehen ${items.length} ausgewählte Vokabeln in kompakten Abschnitten durch — sprich in den Pausen laut mit.`,
    });

    for (let s = 0; s < items.length; s += chunkSize) {
      const secIdx = sections.length;
      const chunk = items.slice(s, s + chunkSize);
      const segIndices = [];
      if (secIdx === 0) segIndices.push(0);

      chunk.forEach((item, localIdx) => {
        const globalNum = s + localIdx + 1;
        const langCode = normalizeLangCode(item.language);
        const meta = getLanguageMeta(langCode, { customLanguages, settings });
        const targetLang = resolveTtsLocale(langCode, { customLanguages, settings });
        const langLabel = meta.nameDe;
        const shortBadge = meta.shortBadge;

        segIndices.push(segments.length);
        segments.push({
          id: `w${globalNum}_prompt`,
          sectionIdx: secIdx,
          lang: 'de-DE',
          label: `Wort ${globalNum}/${items.length} · Frage`,
          text: `Nummer ${globalNum}: „${item.translation}“ — wie heißt das auf ${langLabel}?`,
          pauseAfterMs: Math.round(pauseSec * 1000),
        });

        segIndices.push(segments.length);
        segments.push({
          id: `w${globalNum}_target`,
          sectionIdx: secIdx,
          lang: targetLang,
          label: `${shortBadge} · Aussprache`,
          text: `${item.word}.`,
          pauseAfterMs: 420,
        });

        if (item.example) {
          segIndices.push(segments.length);
          segments.push({
            id: `w${globalNum}_ex`,
            sectionIdx: secIdx,
            lang: targetLang,
            label: `${shortBadge} · Beispielsatz`,
            text: item.example,
            pauseAfterMs: 450,
          });
        }
      });

      sections.push({
        id: `sec_${secIdx}`,
        title: `Abschnitt ${secIdx + 1} (Wörter ${s + 1}–${s + chunk.length})`,
        bullets: chunk.map((it) => {
          const code = normalizeLangCode(it.language);
          const meta = getLanguageMeta(code, { customLanguages, settings });
          return {
            word: it.word,
            translation: it.translation,
            lang: meta.shortBadge,
            tip: it.mnemonic ? it.mnemonic.slice(0, 95) : '',
          };
        }),
        quiz: buildSectionQuiz(secIdx, chunk, items),
        segmentIndices: segIndices,
      });
    }

    const lastSecIdx = Math.max(0, sections.length - 1);
    const outroIdx = segments.length;
    segments.push({
      id: 'outro',
      sectionIdx: lastSecIdx,
      lang: 'de-DE',
      label: 'Outro',
      text: `Stark durchgezogen! Alle ${items.length} Vokabeln sind im Ohr — beantworte unten die kurzen Check-Fragen zum Verankern.`,
    });
    sections[lastSecIdx]?.segmentIndices.push(outroIdx);

    return { segments, sections };
  }

  function rebuildEpisode() {
    const items = resolvePodcastItems();
    const built = buildStructuredEpisode(items);
    episodeSegments = built.segments;
    episodeSections = built.sections;
    if (currentSegIdx >= episodeSegments.length) currentSegIdx = 0;
    return items;
  }

  function stopPlayback() {
    activeRunToken += 1;
    isPlaying = false;
    isPaused = false;
    if (pauseTimeoutId) {
      clearTimeout(pauseTimeoutId);
      pauseTimeoutId = null;
    }
    stopEngineAudio();
    updateLyricsAndPlayerVisuals();
  }

  function waitMs(ms) {
    return new Promise((resolve) => {
      pauseTimeoutId = setTimeout(resolve, ms);
    });
  }

  async function runPlaybackLoop(token) {
    const settings = getSettings?.() || {};
    while (token === activeRunToken && isPlaying && currentSegIdx < episodeSegments.length) {
      const seg = episodeSegments[currentSegIdx];
      onContextChanged?.({
        type: 'podcast_line',
        title: `Podcast · ${seg.label}`,
        summary: seg.text,
      });
      updateLyricsAndPlayerVisuals({ scrollIfEnabled: true });

      const res = await speakSegmentWithCascade(seg.text, {
        lang: seg.lang,
        rate: speed,
        voiceId: selectedVoice,
        lessonId: `podcast_${sourceMode}`,
        blockId: seg.id,
        settings,
        preferCache: true,
      });
      if (res?.provider) lastProviderBadge = res.provider;
      updateLyricsAndPlayerVisuals();

      if (token !== activeRunToken || !isPlaying) return;
      if (seg.pauseAfterMs > 0) await waitMs(seg.pauseAfterMs);
      if (token !== activeRunToken || !isPlaying) return;
      currentSegIdx += 1;
    }

    if (token === activeRunToken && isPlaying) {
      onPodcastCompleted?.();
      if (loopEpisode && episodeSegments.length > 0) {
        currentSegIdx = 0;
        runPlaybackLoop(token);
      } else {
        isPlaying = false;
        currentSegIdx = 0;
        updateLyricsAndPlayerVisuals();
        showToast?.('Vokabel-Podcast abgeschlossen');
      }
    }
  }

  function startOrResumePlayback() {
    if (!episodeSegments.length) rebuildEpisode();
    if (!episodeSegments.length) {
      showToast?.('Keine Vokabeln für den Podcast gefunden.');
      return;
    }
    stopPlayback();
    isPlaying = true;
    isPaused = false;
    autoScrollEnabled = true;
    const token = ++activeRunToken;
    updateLyricsAndPlayerVisuals({ scrollIfEnabled: true });
    runPlaybackLoop(token);
  }

  function togglePlayPause() {
    if (isPlaying) {
      stopPlayback();
      isPaused = true;
      updateLyricsAndPlayerVisuals();
    } else {
      startOrResumePlayback();
    }
  }

  function jumpToSegment(idx) {
    currentSegIdx = Math.max(0, Math.min(episodeSegments.length - 1, idx));
    autoScrollEnabled = true;
    if (isPlaying) startOrResumePlayback();
    else updateLyricsAndPlayerVisuals({ scrollIfEnabled: true });
  }

  function scrollToActiveLyric(smooth = true) {
    const activeLine = hostEl?.querySelector(`.spotify-lyric-line[data-seg-idx="${currentSegIdx}"]`);
    if (activeLine) {
      programmaticScrollUntil = Date.now() + 700;
      activeLine.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
    }
  }

  function updateAutoScrollPill() {
    const btn = hostEl?.querySelector('#pod-autoscroll-pill');
    if (btn) {
      btn.classList.toggle('hidden', autoScrollEnabled || !isPlaying);
    }
  }

  function updateLyricsAndPlayerVisuals({ scrollIfEnabled = false } = {}) {
    if (!hostEl) return;
    const playBtn = hostEl.querySelector('#pod-play-btn');
    if (playBtn) {
      playBtn.innerHTML = isPlaying
        ? `${SVG.pause} <span>Pause</span>`
        : `${SVG.play} <span>${isPaused ? 'Weiter' : 'Abspielen'}</span>`;
    }
    const stopBtn = hostEl.querySelector('#pod-stop-btn');
    if (stopBtn) {
      stopBtn.classList.toggle('hidden', !(isPlaying || isPaused));
    }
    const provEl = hostEl.querySelector('#pod-provider-badge');
    if (provEl) provEl.textContent = lastProviderBadge;

    const progFill = hostEl.querySelector('#pod-progress-fill');
    if (progFill && episodeSegments.length) {
      progFill.style.width = `${Math.round(((currentSegIdx + 1) / episodeSegments.length) * 100)}%`;
    }

    hostEl.querySelectorAll('.spotify-lyric-line').forEach((el) => {
      const idx = Number(el.dataset.segIdx);
      el.classList.toggle('is-active', idx === currentSegIdx);
      el.classList.toggle('is-past', idx < currentSegIdx);
    });

    if (scrollIfEnabled && autoScrollEnabled) {
      scrollToActiveLyric(true);
    }
    updateAutoScrollPill();
  }

  function launchWithCustomItems(items) {
    customItemsOverride = Array.isArray(items) && items.length ? items : null;
    sourceMode = customItemsOverride ? 'custom_override' : 'daily_loop';
    stopPlayback();
    currentSegIdx = 0;
    rebuildEpisode();
    if (hostEl) render(hostEl);
  }

  function exportScriptTxt() {
    if (!episodeSegments.length) return;
    const lines = episodeSegments.map((s) => `[${s.label} · ${s.lang}]\n${s.text}\n`);
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vocabeln-podcast-skript.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast?.('Podcast-Skript exportiert');
  }

  function render(container) {
    if (!container) return;
    hostEl = container;
    const items = rebuildEpisode();

    const settings = getSettings?.() || {};
    const activeLangs = (typeof getActiveLanguages === 'function' ? getActiveLanguages() : null) ||
      settings.activeLanguages || ['en', 'fr'];
    const frActive = activeLangs.includes('fr');

    container.innerHTML = `
      <div class="pod-shell">
        <div class="manager-clean-head">
          <div class="manager-head-row">
            <div>
              <h1 style="margin:0;">Vokabel-Podcast</h1>
              <p class="muted" style="margin:0.2rem 0 0;">
                Spotify-Lyrics, Stichpunkte &amp; 3 Quizfragen je Abschnitt · <span id="pod-provider-badge">${escapeHtml(lastProviderBadge)}</span>
              </p>
            </div>
            <div class="btn-row">
              <span class="clean-word-meta" id="pod-cache-stat"></span>
              <button type="button" class="glass-pill-btn" id="pod-export-txt-btn">${SVG.doc} <span>Skript</span></button>
            </div>
          </div>

          <div class="pod-config-grid">
            <label class="input-group">
              <span>Vokabel-Quelle</span>
              <select id="pod-source-select">
                ${
                  customItemsOverride
                    ? `<option value="custom_override" ${
                        sourceMode === 'custom_override' ? 'selected' : ''
                      }>Aktuelle Auswahl (${customItemsOverride.length} Wörter)</option>`
                    : ''
                }
                <option value="daily_loop" ${sourceMode === 'daily_loop' ? 'selected' : ''}>Heutige Tagesrunde</option>
                <option value="all_loop" ${sourceMode === 'all_loop' ? 'selected' : ''}>Alle Wörter der Tagesrunde</option>
                ${
                  frActive
                    ? `<option value="french_all" ${sourceMode === 'french_all' ? 'selected' : ''}>Französisch-Wortliste (A2–C1)</option>
                       <option value="french_abitur" ${sourceMode === 'french_abitur' ? 'selected' : ''}>Französisch-Abitur C1</option>`
                    : ''
                }
                <option value="learning_active" ${sourceMode === 'learning_active' ? 'selected' : ''}>Alle „Am Lernen“ &amp; „Aktiv“-Wörter</option>
              </select>
            </label>

            <label class="input-group">
              <span>Stimme (Fenrir Standard)</span>
              <select id="pod-voice-select">
                ${AUDIO_ENGINE_VOICES.map(
                  (v) => `<option value="${v.id}" ${selectedVoice === v.id ? 'selected' : ''}>${escapeHtml(v.label)}</option>`
                ).join('')}
              </select>
            </label>

            <label class="input-group">
              <span>Tempo · Pause · Umfang</span>
              <div style="display:flex;gap:0.4rem;">
                <select id="pod-speed-select" class="select-sm">
                  ${[0.85, 0.95, 1.0, 1.15, 1.3].map((v) => `<option value="${v}" ${speed === v ? 'selected' : ''}>${v}×</option>`).join('')}
                </select>
                <select id="pod-pause-select" class="select-sm">
                  ${[0, 1.5, 2.0, 3.0].map((v) => `<option value="${v}" ${pauseSec === v ? 'selected' : ''}>${v}s</option>`).join('')}
                </select>
                <select id="pod-limit-select" class="select-sm">
                  ${[9, 15, 25, 40].map((v) => `<option value="${v}" ${maxWords === v ? 'selected' : ''}>${v} Wörter</option>`).join('')}
                </select>
              </div>
            </label>
          </div>
        </div>

        <!-- Single-Row Editorial Transport Bar -->
        <div class="card panel pod-player-card">
          <div class="pod-badge-row">
            <span class="lang-code-tag">${items.length} Wörter</span>
            <span class="clean-word-meta">${episodeSections.length} Abschnitte · Offline bereit</span>
            <button type="button" class="link-btn ${isPlaying || isPaused ? '' : 'hidden'}" id="pod-stop-btn" title="Zurücksetzen" style="margin-left:auto;">Stopp</button>
          </div>
          <div class="dl-progress-bar">
            <div class="dl-progress-fill" id="pod-progress-fill" style="width:${
              episodeSegments.length ? Math.round(((currentSegIdx + 1) / episodeSegments.length) * 100) : 0
            }%"></div>
          </div>
          <div class="pod-controls">
            <button type="button" class="glass-pill-btn" id="pod-prev-btn">${SVG.prev} <span>Zurück</span></button>
            <button type="button" class="btn btn-primary" id="pod-play-btn" style="display:inline-flex;align-items:center;gap:0.4rem;">
              ${isPlaying ? `${SVG.pause} <span>Pause</span>` : `${SVG.play} <span>Abspielen</span>`}
            </button>
            <button type="button" class="glass-pill-btn" id="pod-next-btn"><span>Weiter</span> ${SVG.next}</button>
            <label class="glass-icon-btn" title="Episode wiederholen" style="width:auto;padding:0 10px;cursor:pointer;">
              <input type="checkbox" id="pod-loop-toggle" ${loopEpisode ? 'checked' : ''} style="position:absolute;opacity:0;pointer-events:none;" />
              <svg class="lg-svg sm" viewBox="0 0 24 24" style="color:${loopEpisode ? 'var(--accent-primary)' : 'currentColor'}"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
            </label>
          </div>
        </div>

        <!-- Structured Sections: Spotify Lyrics + Short Bullet Points + 3 Quiz Questions under EACH section -->
        <div class="pod-sections-stack" id="pod-sections-stack">
          ${episodeSections
            .map(
              (sec) => `
            <section class="pod-section-block">
              <div class="vocab-col-header">
                <span class="vocab-col-title">${escapeHtml(sec.title)}</span>
                <span class="clean-word-meta">${sec.bullets.length} Schlüsselwörter</span>
              </div>

              <!-- Short Bullet Points Summary -->
              <ul class="pod-bullet-list">
                ${sec.bullets
                  .map(
                    (b) => `
                  <li>
                    <span class="lang-code-tag ${b.lang === 'FR' ? 'fr' : ''}">${b.lang}</span>
                    <strong>${escapeHtml(b.word)}</strong> — ${escapeHtml(b.translation)}
                    ${renderCrossMiniBadgeHtml(b.word, b.lang === 'FR' ? 'fr' : 'en', { compact: true })}
                    ${b.tip ? `<span class="muted"> (${escapeHtml(b.tip)})</span>` : ''}
                  </li>
                `
                  )
                  .join('')}
              </ul>

              <!-- Spotify-Lyrics Interactive Lines -->
              <div class="spotify-lyrics-box">
                ${sec.segmentIndices
                  .map((sIdx) => {
                    const seg = episodeSegments[sIdx];
                    if (!seg) return '';
                    const stateCls = sIdx === currentSegIdx ? 'is-active' : sIdx < currentSegIdx ? 'is-past' : '';
                    return `
                      <button type="button" class="spotify-lyric-line ${stateCls}" data-seg-idx="${sIdx}">
                        <span class="spotify-lyric-tag">${escapeHtml(seg.label)}</span>
                        <span class="spotify-lyric-text">${escapeHtml(seg.text)}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>

              <!-- 3 Interactive Quiz Questions Directly Under This Section -->
              <div class="pod-quiz-block">
                <div class="clean-word-meta" style="margin-bottom:0.45rem;text-transform:uppercase;">3 Check-Fragen zu diesem Abschnitt</div>
                ${sec.quiz
                  .map((q, qi) => {
                    const ans = quizAnswers[q.id];
                    return `
                      <div class="pod-quiz-item">
                        <div class="pod-quiz-prompt">${qi + 1}. ${escapeHtml(q.prompt)}</div>
                        <div class="pod-quiz-opts">
                          ${q.options
                            .map((opt, oi) => {
                              let cls = '';
                              if (ans) {
                                if (oi === q.correctIdx) cls = 'correct';
                                else if (oi === ans.chosenIdx) cls = 'wrong';
                              }
                              return `<button type="button" class="pod-quiz-opt ${cls}" data-qid="${q.id}" data-oi="${oi}" data-correct="${q.correctIdx}" data-prompt="${escapeHtml(q.prompt)}">${escapeHtml(opt)}</button>`;
                            })
                            .join('')}
                        </div>
                        ${ans ? `<div class="pod-quiz-feedback ${ans.correct ? 'ok' : 'err'}">${ans.correct ? 'Richtig!' : 'Nicht ganz.'} ${escapeHtml(q.explanation)}</div>` : ''}
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
            )
            .join('')}
        </div>

        <!-- Floating Auto-Scroll Resume Button (appears when user scrolls manually!) -->
        <button type="button" class="pod-autoscroll-pill hidden" id="pod-autoscroll-pill">
          ${SVG.locate} <span>Zur Sprechstelle</span>
        </button>
      </div>
    `;

    // Show cache stat asynchronously without jargon
    getAudioCacheStats().then((st) => {
      const el = container.querySelector('#pod-cache-stat');
      if (el && st.count > 0) {
        const mb = (st.totalBytes / (1024 * 1024)).toFixed(1);
        el.textContent = `Offline bereit: ${st.count} Clips (${mb} MB)`;
      }
    });

    // Detect manual scrolling to pause Auto-Scroll and show floating "Zur Sprechstelle" button
    if (manualScrollHandler) {
      window.removeEventListener('wheel', manualScrollHandler);
      window.removeEventListener('touchmove', manualScrollHandler);
      window.removeEventListener('scroll', manualScrollHandler);
    }
    manualScrollHandler = () => {
      if (!isPlaying) return;
      if (Date.now() < programmaticScrollUntil) return;
      if (autoScrollEnabled) {
        autoScrollEnabled = false;
        updateAutoScrollPill();
      }
    };
    window.addEventListener('wheel', manualScrollHandler, { passive: true });
    window.addEventListener('touchmove', manualScrollHandler, { passive: true });
    window.addEventListener('scroll', manualScrollHandler, { passive: true });

    container.querySelector('#pod-autoscroll-pill')?.addEventListener('click', () => {
      autoScrollEnabled = true;
      scrollToActiveLyric(true);
      updateAutoScrollPill();
    });

    container.querySelector('#pod-source-select')?.addEventListener('change', (e) => {
      sourceMode = e.target.value;
      stopPlayback();
      currentSegIdx = 0;
      render(container);
    });
    container.querySelector('#pod-voice-select')?.addEventListener('change', (e) => {
      selectedVoice = setSelectedVoiceId(e.target.value);
      lastProviderBadge = `Stimme: ${selectedVoice}`;
      updateLyricsAndPlayerVisuals();
      showToast?.(`Stimme auf ${selectedVoice} gesetzt`);
    });
    container.querySelector('#pod-speed-select')?.addEventListener('change', (e) => {
      speed = Number(e.target.value) || 1.0;
    });
    container.querySelector('#pod-pause-select')?.addEventListener('change', (e) => {
      pauseSec = Number(e.target.value) || 0;
      rebuildEpisode();
    });
    container.querySelector('#pod-limit-select')?.addEventListener('change', (e) => {
      maxWords = Number(e.target.value) || 15;
      stopPlayback();
      currentSegIdx = 0;
      render(container);
    });
    container.querySelector('#pod-loop-toggle')?.addEventListener('change', (e) => {
      loopEpisode = Boolean(e.target.checked);
    });
    container.querySelector('#pod-play-btn')?.addEventListener('click', togglePlayPause);
    container.querySelector('#pod-prev-btn')?.addEventListener('click', () => jumpToSegment(currentSegIdx - 1));
    container.querySelector('#pod-next-btn')?.addEventListener('click', () => jumpToSegment(currentSegIdx + 1));
    container.querySelector('#pod-stop-btn')?.addEventListener('click', () => {
      stopPlayback();
      currentSegIdx = 0;
      updateLyricsAndPlayerVisuals();
    });
    container.querySelector('#pod-export-txt-btn')?.addEventListener('click', exportScriptTxt);

    container.querySelectorAll('.spotify-lyric-line').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentSegIdx = Number(btn.dataset.segIdx) || 0;
        autoScrollEnabled = true;
        startOrResumePlayback();
      });
    });

    container.querySelectorAll('.pod-quiz-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qid = btn.dataset.qid;
        const chosenIdx = Number(btn.dataset.oi);
        const correctIdx = Number(btn.dataset.correct);
        quizAnswers[qid] = { chosenIdx, correct: chosenIdx === correctIdx };
        onContextChanged?.({
          type: 'podcast_quiz',
          title: 'Podcast Quiz-Frage',
          summary: `${btn.dataset.prompt} (Antwort gewählt: ${btn.textContent})`,
        });
        render(container);
      });
    });

    hydrateCrossTranslations(container, { settings: getSettings?.() || {} });
  }

  return {
    render,
    stop: stopPlayback,
    launchWithCustomItems,
  };
}
