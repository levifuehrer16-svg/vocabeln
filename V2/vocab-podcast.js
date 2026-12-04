/**
 * vocab-podcast.js — Integrierter TTS-Vokabel-Podcast Generator & Player (V2.2 Liquid Glass)
 *
 * Generiert automatisch eine zusammenhängende, zweisprachige Podcast-Folge
 * (Moderator DE + authentische EN/FR-Aussprache + aktive Denk-Pause + Beispielsatz)
 * für deine Daily-Loop VOCs, Französisch-Vokabeln oder Oxford 5000.
 */

import { FRENCH_ABITUR_SEED_CARDS } from './french-abitur-data.js';
import { stopAllAudio } from './ai-router.js';

const SVG = {
  play: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg class="lg-svg sm" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
  prev: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/></svg>',
  next: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>',
  stop: '<svg class="lg-svg sm" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  doc: '<svg class="lg-svg sm" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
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
  onPodcastCompleted,
  showToast,
}) {
  let hostEl = null;
  let sourceMode = 'daily_loop';
  let customItemsOverride = null;
  let ttsMode = 'auto';
  let speed = 1.0;
  let pauseSec = 2.0;
  let loopEpisode = false;
  let maxWords = 20;

  let episodeSegments = [];
  let currentSegIdx = 0;
  let isPlaying = false;
  let isPaused = false;
  let activeRunToken = 0;
  let currentCloudAudio = null;
  let pendingAndroidResolver = null;
  let pauseTimeoutId = null;

  if (typeof window !== 'undefined') {
    const prevHook = window.__onAndroidTtsDone;
    window.__onAndroidTtsDone = (utteranceId) => {
      if (typeof prevHook === 'function') {
        try {
          prevHook(utteranceId);
        } catch {
          // ignore
        }
      }
      if (pendingAndroidResolver && pendingAndroidResolver.id === utteranceId) {
        const res = pendingAndroidResolver.resolve;
        pendingAndroidResolver = null;
        res();
      }
    };
  }

  function resolvePodcastItems() {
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
    if (sourceMode === 'french_all') {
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
    if (sourceMode === 'french_abitur') {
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
      const all = [...(getFrenchVocab?.() || []), ...(getAllVocab?.() || [])];
      const picked = all.filter((w) => {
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
          language: w.language === 'fr' ? 'fr' : 'en',
        }));
      }
    }
    return (getAllVocab?.() || []).slice(0, Math.min(10, maxWords)).map((w) => ({
      id: w.id,
      word: w.word,
      translation: w.translation,
      example: w.example || '',
      mnemonic: w.mnemonic || '',
      language: w.language === 'fr' ? 'fr' : 'en',
    }));
  }

  function buildEpisodeScript(items) {
    const segments = [];
    const count = items.length;
    if (count === 0) return segments;

    const settings = getSettings?.() || {};
    const enLang = settings.speechLang === 'en-US' ? 'en-US' : 'en-GB';

    segments.push({
      id: 'intro',
      wordIndex: -1,
      role: 'host',
      lang: 'de-DE',
      label: 'Intro',
      text: `Willkommen zu deinem persönlichen Vokabel-Podcast! Heute festigen wir ${count} ausgewählte Vokabeln im aktiven Hör-Loop. Sprich in den kurzen Pausen laut mit — los geht's.`,
    });

    items.forEach((item, idx) => {
      const isFr = item.language === 'fr';
      const targetLang = isFr ? 'fr-FR' : enLang;
      const langLabel = isFr ? 'Französisch' : 'Englisch';
      const num = idx + 1;

      segments.push({
        id: `w${idx}_prompt`,
        wordIndex: idx,
        role: 'host',
        lang: 'de-DE',
        label: `Wort ${num}/${count} · Frage`,
        wordTitle: item.word,
        text: `Nummer ${num}: Auf Deutsch bedeutet es: ${item.translation}. Kurz überlegen — wie heißt das auf ${langLabel}?`,
        pauseAfterMs: Math.round(pauseSec * 1000),
      });

      segments.push({
        id: `w${idx}_target`,
        wordIndex: idx,
        role: 'native',
        lang: targetLang,
        label: `${isFr ? 'FR' : 'EN'} · Aussprache`,
        wordTitle: item.word,
        text: `${item.word}.`,
        pauseAfterMs: 450,
      });

      if (item.example) {
        segments.push({
          id: `w${idx}_example`,
          wordIndex: idx,
          role: 'native',
          lang: targetLang,
          label: `${isFr ? 'FR' : 'EN'} · Beispielsatz`,
          wordTitle: item.word,
          text: item.example,
          pauseAfterMs: 500,
        });
      }

      if (item.mnemonic) {
        segments.push({
          id: `w${idx}_tip`,
          wordIndex: idx,
          role: 'host',
          lang: 'de-DE',
          label: 'Merk-Tipp',
          wordTitle: item.word,
          text: `Merk-Tipp: ${item.mnemonic}`,
          pauseAfterMs: 400,
        });
      }
    });

    const summaryWords = items.slice(0, 8).map((i) => i.word).join(', ');
    segments.push({
      id: 'outro',
      wordIndex: count,
      role: 'host',
      lang: 'de-DE',
      label: 'Outro & Recap',
      text: `Stark durchgezogen! Du hast alle ${count} Vokabeln gehört — unter anderem: ${summaryWords}. Dein täglicher Loop ist damit bereit zum Abschließen.`,
    });

    return segments;
  }

  function rebuildEpisode() {
    const items = resolvePodcastItems();
    episodeSegments = buildEpisodeScript(items);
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
    if (pendingAndroidResolver) {
      const r = pendingAndroidResolver.resolve;
      pendingAndroidResolver = null;
      r();
    }
    if (currentCloudAudio) {
      try {
        currentCloudAudio.pause();
        currentCloudAudio.src = '';
      } catch {
        // ignore
      }
      currentCloudAudio = null;
    }
    stopAllAudio();
    if (typeof window !== 'undefined' && window.AndroidTTS?.stop) {
      try {
        window.AndroidTTS.stop();
      } catch {
        // ignore
      }
    }
    updatePlayerVisuals();
  }

  async function speakWithCloudTts(segment, settings) {
    if (ttsMode === 'openai' && settings.openaiApiKey?.trim()) {
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice: segment.role === 'host' ? 'nova' : 'onyx',
          input: segment.text,
          speed: Math.max(0.75, Math.min(1.5, speed)),
        }),
      });
      if (!res.ok) throw new Error(`OpenAI TTS HTTP ${res.status}`);
      return playAudioBlob(await res.blob());
    }
    if (ttsMode === 'elevenlabs' && settings.elevenlabsApiKey?.trim()) {
      const voiceId = segment.role === 'host' ? 'EXAVITQu4vr4xnSDxMaL' : 'JBFqnCBsd6RMkjVDRZzb';
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
        method: 'POST',
        headers: {
          'xi-api-key': settings.elevenlabsApiKey.trim(),
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: segment.text,
          model_id: 'eleven_multilingual_v2',
          voice_settings: { stability: 0.48, similarity_boost: 0.78 },
        }),
      });
      if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}`);
      return playAudioBlob(await res.blob());
    }
    return false;
  }

  function playAudioBlob(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.playbackRate = speed;
      currentCloudAudio = audio;
      const done = () => {
        URL.revokeObjectURL(url);
        if (currentCloudAudio === audio) currentCloudAudio = null;
        resolve(true);
      };
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done);
    });
  }

  function speakSegmentNativeOrWeb(segment) {
    return new Promise((resolve) => {
      if (typeof window !== 'undefined' && window.AndroidTTS) {
        const uid = `pod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        if (typeof window.AndroidTTS.speakWithCallback === 'function') {
          const safetyMs = Math.max(4000, Math.min(28000, segment.text.length * 115));
          const guard = setTimeout(() => {
            if (pendingAndroidResolver && pendingAndroidResolver.id === uid) {
              pendingAndroidResolver = null;
              resolve();
            }
          }, safetyMs);
          pendingAndroidResolver = {
            id: uid,
            resolve: () => {
              clearTimeout(guard);
              resolve();
            },
          };
          try {
            window.AndroidTTS.speakWithCallback(segment.text, segment.lang, Number(speed) || 1.0, uid);
            return;
          } catch {
            clearTimeout(guard);
            pendingAndroidResolver = null;
          }
        } else if (typeof window.AndroidTTS.speak === 'function') {
          window.AndroidTTS.speak(segment.text, segment.lang);
          const estMs = Math.max(2200, Math.round((segment.text.length * 72) / speed));
          pauseTimeoutId = setTimeout(resolve, estMs);
          return;
        }
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(segment.text);
          u.lang = segment.lang;
          u.rate = Math.max(0.7, Math.min(1.5, speed));
          const voices = window.speechSynthesis.getVoices() || [];
          const langPrefix = segment.lang.slice(0, 2).toLowerCase();
          const bestVoice =
            voices.find((v) => v.lang?.toLowerCase().replace('_', '-') === segment.lang.toLowerCase()) ||
            voices.find((v) => v.lang?.toLowerCase().startsWith(langPrefix));
          if (bestVoice) u.voice = bestVoice;

          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          u.onend = finish;
          u.onerror = finish;
          setTimeout(finish, Math.max(5000, segment.text.length * 130));
          window.speechSynthesis.speak(u);
          return;
        } catch {
          // ignore
        }
      }

      pauseTimeoutId = setTimeout(resolve, 2500);
    });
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
      updatePlayerVisuals();

      let playedCloud = false;
      if (ttsMode !== 'auto') {
        try {
          playedCloud = await speakWithCloudTts(seg, settings);
        } catch {
          playedCloud = false;
        }
      }
      if (!playedCloud && token === activeRunToken && isPlaying) {
        await speakSegmentNativeOrWeb(seg);
      }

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
        updatePlayerVisuals();
        showToast?.('Vokabel-Podcast abgeschlossen');
      }
    }
  }

  function startOrResumePlayback() {
    if (episodeSegments.length === 0) rebuildEpisode();
    if (episodeSegments.length === 0) {
      showToast?.('Keine Vokabeln für den Podcast gefunden.');
      return;
    }
    stopPlayback();
    isPlaying = true;
    isPaused = false;
    const token = ++activeRunToken;
    updatePlayerVisuals();
    runPlaybackLoop(token);
  }

  function togglePlayPause() {
    if (isPlaying) {
      stopPlayback();
      isPaused = true;
      updatePlayerVisuals();
    } else {
      startOrResumePlayback();
    }
  }

  function jumpToSegment(idx) {
    currentSegIdx = Math.max(0, Math.min(episodeSegments.length - 1, idx));
    if (isPlaying) startOrResumePlayback();
    else updatePlayerVisuals();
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

  function updatePlayerVisuals() {
    if (!hostEl) return;
    const playBtn = hostEl.querySelector('#pod-play-btn');
    if (playBtn) {
      playBtn.innerHTML = isPlaying
        ? `${SVG.pause} <span>Pause</span>`
        : `${SVG.play} <span>${isPaused ? 'Weiter' : 'Abspielen'}</span>`;
    }
    const seg = episodeSegments[currentSegIdx];
    const nowLabel = hostEl.querySelector('#pod-now-label');
    const nowText = hostEl.querySelector('#pod-now-text');
    const progFill = hostEl.querySelector('#pod-progress-fill');
    if (nowLabel && seg) nowLabel.textContent = `${seg.label} (${currentSegIdx + 1}/${episodeSegments.length})`;
    if (nowText && seg) nowText.textContent = seg.text;
    if (progFill && episodeSegments.length) {
      progFill.style.width = `${Math.round(((currentSegIdx + 1) / episodeSegments.length) * 100)}%`;
    }
    hostEl.querySelectorAll('.pod-seg-row').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.segIdx) === currentSegIdx);
    });
  }

  function render(container) {
    if (!container) return;
    hostEl = container;
    const items = rebuildEpisode();
    const settings = getSettings?.() || {};
    const hasOpenAi = Boolean(settings.openaiApiKey?.trim());
    const hasEleven = Boolean(settings.elevenlabsApiKey?.trim());
    const engineLabel =
      ttsMode === 'openai' && hasOpenAi
        ? 'OpenAI TTS-1'
        : ttsMode === 'elevenlabs' && hasEleven
          ? 'ElevenLabs v2'
          : typeof window !== 'undefined' && window.AndroidTTS
            ? 'Android Neural TTS (DE + EN/FR)'
            : 'Browser TTS (DE + EN/FR)';

    const currentSeg = episodeSegments[currentSegIdx] || episodeSegments[0];

    container.innerHTML = `
      <div class="pod-shell">
        <div class="manager-clean-head">
          <div class="manager-head-row">
            <div>
              <h1 style="margin:0;">Vokabel-Podcast</h1>
              <p class="muted" style="margin:0.2rem 0 0;">
                Zweisprachige TTS-Episode mit deinen gewählten Vokabeln · ${escapeHtml(engineLabel)}
              </p>
            </div>
            <button type="button" class="glass-pill-btn" id="pod-export-txt-btn">
              ${SVG.doc} <span>Skript</span>
            </button>
          </div>

          <div class="pod-config-grid">
            <label class="input-group">
              <span>Vokabel-Quelle</span>
              <select id="pod-source-select">
                ${
                  customItemsOverride
                    ? `<option value="custom_override" ${
                        sourceMode === 'custom_override' ? 'selected' : ''
                      }>Aktuelle Loop-Auswahl (${customItemsOverride.length} VOCs)</option>`
                    : ''
                }
                <option value="daily_loop" ${sourceMode === 'daily_loop' ? 'selected' : ''}>Heutige Daily-Loop VOCs</option>
                <option value="all_loop" ${sourceMode === 'all_loop' ? 'selected' : ''}>Alle meine gewollten Loop-VOCs</option>
                <option value="french_all" ${sourceMode === 'french_all' ? 'selected' : ''}>Französisch-Wortliste (A2–C1)</option>
                <option value="french_abitur" ${sourceMode === 'french_abitur' ? 'selected' : ''}>Französisch-Abitur C1</option>
                <option value="learning_active" ${sourceMode === 'learning_active' ? 'selected' : ''}>Alle „Am Lernen“ &amp; „Aktiv“ VOCs</option>
              </select>
            </label>

            <label class="input-group">
              <span>TTS-Modell</span>
              <select id="pod-tts-select">
                <option value="auto" ${ttsMode === 'auto' ? 'selected' : ''}>Offline Android / Browser TTS</option>
                <option value="openai" ${ttsMode === 'openai' ? 'selected' : ''}>OpenAI TTS-1 ${hasOpenAi ? '(Key aktiv)' : '(Key in Einstellungen)'}</option>
                <option value="elevenlabs" ${ttsMode === 'elevenlabs' ? 'selected' : ''}>ElevenLabs v2 ${hasEleven ? '(Key aktiv)' : '(Key in Einstellungen)'}</option>
              </select>
            </label>

            <label class="input-group">
              <span>Tempo · Pause · Umfang</span>
              <div style="display:flex;gap:0.4rem;">
                <select id="pod-speed-select" class="select-sm">
                  ${[0.85, 0.95, 1.0, 1.15, 1.3]
                    .map((v) => `<option value="${v}" ${speed === v ? 'selected' : ''}>${v}×</option>`)
                    .join('')}
                </select>
                <select id="pod-pause-select" class="select-sm">
                  ${[0, 1.5, 2.0, 3.0]
                    .map((v) => `<option value="${v}" ${pauseSec === v ? 'selected' : ''}>${v}s Pause</option>`)
                    .join('')}
                </select>
                <select id="pod-limit-select" class="select-sm">
                  ${[10, 20, 35, 50]
                    .map((v) => `<option value="${v}" ${maxWords === v ? 'selected' : ''}>${v} VOCs</option>`)
                    .join('')}
                </select>
              </div>
            </label>
          </div>
        </div>

        <div class="card panel pod-player-card">
          <div class="pod-now-playing">
            <div class="pod-badge-row">
              <span class="lang-code-tag">${items.length} VOCs</span>
              <span class="clean-word-meta">${episodeSegments.length} Segmente</span>
              <label style="margin-left:auto;font-size:0.8rem;display:flex;align-items:center;gap:0.3rem;cursor:pointer;">
                <input type="checkbox" id="pod-loop-toggle" ${loopEpisode ? 'checked' : ''} />
                Endlos-Schleife
              </label>
            </div>
            <div class="pod-now-label" id="pod-now-label">
              ${currentSeg ? `${escapeHtml(currentSeg.label)} (${currentSegIdx + 1}/${episodeSegments.length})` : 'Bereit'}
            </div>
            <div class="pod-now-text" id="pod-now-text">
              ${currentSeg ? escapeHtml(currentSeg.text) : 'Wähle Vokabeln aus und starte den Podcast.'}
            </div>
            <div class="dl-progress-bar" style="margin-top:0.85rem;">
              <div class="dl-progress-fill" id="pod-progress-fill" style="width:${
                episodeSegments.length ? Math.round(((currentSegIdx + 1) / episodeSegments.length) * 100) : 0
              }%"></div>
            </div>
          </div>

          <div class="pod-controls">
            <button type="button" class="glass-pill-btn" id="pod-prev-btn">${SVG.prev} <span>Zurück</span></button>
            <button type="button" class="btn btn-primary" id="pod-play-btn" style="display:inline-flex;align-items:center;gap:0.4rem;">
              ${isPlaying ? `${SVG.pause} <span>Pause</span>` : `${SVG.play} <span>Abspielen</span>`}
            </button>
            <button type="button" class="glass-pill-btn" id="pod-next-btn"><span>Weiter</span> ${SVG.next}</button>
            <button type="button" class="glass-pill-btn" id="pod-stop-btn" title="Stopp">${SVG.stop}</button>
          </div>
        </div>

        <div class="vocab-col-section">
          <div class="vocab-col-header">
            <span class="vocab-col-title">Transkript (antippen zum Springen)</span>
          </div>
          <div class="pod-transcript-list">
            ${episodeSegments
              .map(
                (seg, idx) => `
              <button type="button" class="pod-seg-row ${idx === currentSegIdx ? 'active' : ''}" data-seg-idx="${idx}">
                <span class="pod-seg-tag">${escapeHtml(seg.label)}</span>
                <span class="pod-seg-text">${escapeHtml(seg.text)}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#pod-source-select')?.addEventListener('change', (e) => {
      sourceMode = e.target.value;
      stopPlayback();
      currentSegIdx = 0;
      render(container);
    });
    container.querySelector('#pod-tts-select')?.addEventListener('change', (e) => {
      ttsMode = e.target.value;
      render(container);
    });
    container.querySelector('#pod-speed-select')?.addEventListener('change', (e) => {
      speed = Number(e.target.value) || 1.0;
    });
    container.querySelector('#pod-pause-select')?.addEventListener('change', (e) => {
      pauseSec = Number(e.target.value) || 0;
      rebuildEpisode();
    });
    container.querySelector('#pod-limit-select')?.addEventListener('change', (e) => {
      maxWords = Number(e.target.value) || 20;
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
      updatePlayerVisuals();
    });
    container.querySelector('#pod-export-txt-btn')?.addEventListener('click', exportScriptTxt);
    container.querySelectorAll('.pod-seg-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentSegIdx = Number(btn.dataset.segIdx) || 0;
        startOrResumePlayback();
      });
    });
  }

  return {
    render,
    stop: stopPlayback,
    launchWithCustomItems,
  };
}
