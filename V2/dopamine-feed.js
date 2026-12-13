/**
 * Immersive Vertical Swipe-Feed ("Dopamine Audio/Video Feed") + Implicit Telemetry Sensor
 *
 * Implements Components 1, 2, 3 & 4 wiring:
 *  - Fullscreen TikTok/Reels vertical scroll-snap feed with auto-playing native clips
 *  - Comprehensible-Input interactive subtitles (target language default, subtle unknown-word glow,
 *    tap word -> pause + instant translation/context + save as interesting_unknown,
 *    long-press -> full sentence translation)
 *  - Zero quiz interruptions (swipe, tap words, long-press, optional "Aha!-Moment" heart)
 *  - Invisible implicit telemetry ("Sucht-Sensor": dwellTime, replayCount, wordTaps, swipeSpeed, topicTags)
 *  - Live recommendation batching via `getNextFeedBatch()` + dynamic AI clip generation via `POST /api/feed/generate`
 */

import {
  FEED_STORAGE_KEY,
  CURATED_FEED_CLIPS,
  FEED_TOPICS,
  buildInteractiveTokens,
  normalizeLemmaKey,
  normalizeFeedClip,
} from './feed-schema-data.js';
import {
  computeTelemetryEvent,
  computeClipComprehension,
  analyzeTelemetryProfile,
  getNextFeedBatch,
} from './feed-recommender.js';
import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';
import { speakSegmentWithCascade, stopEngineAudio, getSelectedVoiceId } from './audio-engine.js';

const CEFR_RANK = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createDopamineFeedController({
  getAllVocab,
  getUserProgress,
  getSettings,
  updateRouterStatus,
  showToast,
}) {
  let hostEl = null;
  let observer = null;
  let playbackTimer = null;
  let currentAudioEl = null;
  let keydownBound = false;

  const defaultStore = () => ({
    userId: 'local-learner-1',
    languageFilter: 'fr', // 'fr' | 'en' | 'mix'
    userLevel: 'B1',
    muted: false,
    userVocabStatus: {}, // { ["fr:flemme"]: UserVocabStatus }
    telemetryHistory: [], // TelemetryEvent[]
    customClips: [], // AI-generated FeedClip[]
    showAlgoHud: false,
    isFullscreen: false,
  });

  let store = loadStore();

  // Ephemeral runtime state for the active feed session
  let feedQueue = []; // Current ordered clips in the vertical viewport
  let lastDistribution = { flow: 0, booster: 0, stretch: 0, invisibleSrs: 0 };
  let activeIndex = -1;
  let isPaused = false;
  let audioNeedsUnlock = false;
  let isGeneratingClip = false;
  let activePopover = null; // { clipId, surface, lemma, translationDe, contextNote, cefr, isSlang }
  let revealedSentences = new Set(); // Set<`${clipId}:${segIdx}`>
  let audioRequestToken = 0;
  let shownFeedFallbackToast = false;

  // Active card telemetry tracker ("Sucht-Sensor")
  let activeSession = null;

  function loadStore() {
    try {
      const raw = localStorage.getItem(FEED_STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      return {
        ...defaultStore(),
        ...parsed,
        userVocabStatus:
          parsed?.userVocabStatus && typeof parsed.userVocabStatus === 'object' ? parsed.userVocabStatus : {},
        telemetryHistory: Array.isArray(parsed?.telemetryHistory) ? parsed.telemetryHistory.slice(-200) : [],
        customClips: Array.isArray(parsed?.customClips) ? parsed.customClips.slice(0, 30) : [],
      };
    } catch {
      return defaultStore();
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(FEED_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage quota errors
    }
  }

  function getKnownBaseWordsSet() {
    const set = new Set();
    try {
      const progress = getUserProgress?.() || {};
      const all = getAllVocab?.() || [];
      for (const w of all) {
        if (progress[w.id]?.status === 'mastered') {
          set.add(normalizeLemmaKey(w.word));
        }
      }
    } catch {
      // ignore
    }
    return set;
  }

  function lookupFallbackWordTranslation(surface, language) {
    const key = normalizeLemmaKey(surface);
    if (!key) return null;
    if (language === 'en') {
      const all = getAllVocab?.() || [];
      const hit = all.find((w) => normalizeLemmaKey(w.word) === key);
      if (hit) {
        return {
          translationDe: hit.translation,
          contextNote: hit.example ? `Beispiel: „${hit.example}“` : 'Aus deinem Oxford-5000-Wortschatz.',
          cefr: hit.level || 'B1',
        };
      }
    }
    return null;
  }

  function getFullClipsPool() {
    return [...(store.customClips || []), ...CURATED_FEED_CLIPS];
  }

  /**
   * Stops any active audio or speech synthesis cleanly.
   */
  function stopPlaybackAudio() {
    audioRequestToken += 1;
    if (playbackTimer) {
      clearInterval(playbackTimer);
      playbackTimer = null;
    }
    try {
      stopEngineAudio();
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.stop === 'function') {
      try {
        window.AndroidTTS.stop();
      } catch {
        // ignore
      }
    }
    if (currentAudioEl) {
      try {
        currentAudioEl.pause();
        currentAudioEl.src = '';
      } catch {
        // ignore
      }
      currentAudioEl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    hostEl?.querySelectorAll('video.df-video-bg').forEach((v) => {
      try {
        v.pause();
      } catch {
        // ignore
      }
    });
  }

  /**
   * Flushes invisible telemetry ("Sucht-Sensor") for the card the user is leaving.
   */
  function flushActiveTelemetry(reason = 'swipe') {
    if (!activeSession || !activeSession.clip) return;
    const now = Date.now();
    const elapsedSinceEnterMs = Math.max(100, now - activeSession.enteredAtMs);

    // Count dwell time accurately (active elapsed seconds across loops)
    const dwellTimeSec = Math.max(
      activeSession.accumulatedDwellSec,
      Math.min(activeSession.clip.durationSec * 3, elapsedSinceEnterMs / 1000)
    );

    const event = computeTelemetryEvent({
      userId: store.userId,
      clip: activeSession.clip,
      dwellTimeSec,
      replayCount: activeSession.replayCount,
      wordTaps: activeSession.wordTaps,
      longPressTranslations: activeSession.longPressTranslations,
      swipeSpeedMs: reason === 'swipe' ? elapsedSinceEnterMs : null,
      ahaMoment: activeSession.ahaMoment,
      comprehensionEstimate: (activeSession.clip._meta?.comprehensionPct || 80) / 100,
    });

    store.telemetryHistory.push(event);
    if (store.telemetryHistory.length > 200) {
      store.telemetryHistory = store.telemetryHistory.slice(-200);
    }
    saveStore();

    // Best-effort async telemetry sync to Node backend (gracefully ignored on static hosting)
    try {
      fetch('/api/feed/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // ignore offline/static
    }

    activeSession = null;
  }

  /**
   * Saves a tapped word as `interesting_unknown` in UserVocabStatus so Invisible Spaced Repetition
   * surfaces it again inside a NEW clip by a DIFFERENT speaker!
   */
  function recordWordTap(clip, token) {
    const lemma = token.lemma || token.surface;
    const norm = normalizeLemmaKey(lemma);
    if (!norm) return;
    const key = `${clip.language}:${norm}`;
    const existing = store.userVocabStatus[key];
    const seenClips = new Set(existing?.seenInClipIds || []);
    seenClips.add(clip.id);
    const seenSpeakers = new Set(existing?.lastSpeakerHandles || []);
    if (clip.speaker?.handle) seenSpeakers.add(clip.speaker.handle);

    // Schedule re-exposure soon (15s minimum so invisible SRS can kick in naturally a few swipes later!)
    const nextReexposureAt = new Date(Date.now() + 15 * 1000).toISOString();

    store.userVocabStatus[key] = {
      userId: store.userId,
      lemma,
      language: clip.language,
      status: 'interesting_unknown',
      tapCount: (existing?.tapCount || 0) + 1,
      lastTappedAt: new Date().toISOString(),
      nextReexposureAt,
      seenInClipIds: Array.from(seenClips),
      lastSpeakerHandles: Array.from(seenSpeakers),
      translationDe: token.translationDe || existing?.translationDe || '',
      contextNote: token.contextNote || existing?.contextNote || '',
    };

    if (activeSession && activeSession.clip?.id === clip.id) {
      activeSession.wordTaps.push({
        lemma,
        surface: token.surface,
        atSec: Number((activeSession.currentSec || 0).toFixed(1)),
      });
    }
    saveStore();
  }

  function hasCloudTtsConfigured() {
    const s = getSettings?.() || {};
    if (s.simulateFailure === 'all_offline') return false;
    return Boolean(
      s.geminiApiKey?.trim() ||
        s.googleTtsApiKey?.trim() ||
        s.elevenlabsApiKey?.trim() ||
        s.openaiApiKey?.trim()
    );
  }

  function updateCardAudioBadge(clipId, label, isStudio = false) {
    if (!hostEl || !clipId) return;
    const pill = hostEl.querySelector(`.df-audio-engine-pill[data-audio-pill="${CSS.escape(clipId)}"]`);
    if (!pill) return;
    pill.textContent = label;
    pill.style.borderColor = isStudio ? 'rgba(56,189,248,0.55)' : 'rgba(255,255,255,0.22)';
    pill.style.background = isStudio ? 'rgba(14,165,233,0.24)' : 'rgba(15,23,42,0.45)';
  }

  /**
   * Speaks or plays audio for a clip:
   *  1. Embedded ElevenLabs MP3 data URL (if present)
   *  2. Studio Cloud TTS via `audio-engine.js` (Gemini 3.8 Flash TTS Fenrir -> ElevenLabs -> OpenAI gpt-4o-mini-tts -> Google Cloud + IndexedDB Cache)
   *  3. Native offline AndroidTTS / `/api/tts` / Web Speech API fallback
   */
  function startClipAudio(clip) {
    if (store.muted || !clip) return;
    const fullText = (clip.segments || []).map((s) => s.text).join(' ').trim();
    if (!fullText) return;
    const voiceLang = clip.speaker?.voiceLang || (clip.language === 'fr' ? 'fr-FR' : 'en-GB');
    const isEmbeddedDataAudio = typeof clip.audioUrl === 'string' && clip.audioUrl.startsWith('data:audio/');
    const reqToken = ++audioRequestToken;

    // 1. Studio Cloud TTS (Gemini 3.8 Flash TTS / ElevenLabs / OpenAI) with IndexedDB caching!
    if (!isEmbeddedDataAudio && hasCloudTtsConfigured()) {
      const voiceId = getSelectedVoiceId() || 'Fenrir';
      updateCardAudioBadge(clip.id, `${voiceId} lädt…`, true);
      speakSegmentWithCascade(fullText, {
        lang: voiceLang,
        rate: clip.language === 'fr' ? 0.96 : 0.98,
        voiceId,
        lessonId: 'feed_clips',
        blockId: clip.id,
        settings: getSettings?.() || {},
        preferCache: true,
      })
        .then((res) => {
          if (reqToken !== audioRequestToken) return;
          const providerLabel = res?.provider || 'Audio';
          updateCardAudioBadge(clip.id, providerLabel, Boolean(res?.usedCloud));
          updateRouterStatus?.(providerLabel, res?.usedCloud ? 1 : 3, res?.trace || []);
          if (!res?.usedCloud && res?.fallbackReason && !shownFeedFallbackToast) {
            shownFeedFallbackToast = true;
            showToast?.(`KI-Stimme Fallback (${res.fallbackReason.slice(0, 62)}) — prüfe Key in Einstellungen`);
          }
        })
        .catch(() => {
          if (reqToken !== audioRequestToken) return;
          updateCardAudioBadge(clip.id, 'Offline-Stimme', false);
        });
      return;
    }

    // 2. Inside Android APK without Cloud Key: use native offline Android TextToSpeech unless MP3 is embedded
    if (!isEmbeddedDataAudio && typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
      try {
        updateCardAudioBadge(clip.id, 'Android Offline-TTS', false);
        window.AndroidTTS.speak(fullText, voiceLang);
        return;
      } catch {
        // fall through
      }
    }

    if (isEmbeddedDataAudio) {
      updateCardAudioBadge(clip.id, `${clip.ttsProvider || 'Studio MP3'}`, true);
    } else {
      updateCardAudioBadge(clip.id, 'Standard-TTS', false);
    }

    const url =
      clip.audioUrl || `/api/tts?lang=${encodeURIComponent(voiceLang)}&text=${encodeURIComponent(fullText.slice(0, 420))}`;

    const fallbackToBrowserSpeech = () => {
      if (store.muted || isPaused || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(fullText);
        utter.lang = voiceLang;
        utter.rate = clip.language === 'fr' ? 0.96 : 0.98;
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore
      }
    };

    try {
      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.onerror = () => fallbackToBrowserSpeech();
      currentAudioEl = audio;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          if (err?.name === 'NotAllowedError') {
            audioNeedsUnlock = true;
            updateUnlockBanner();
          } else {
            fallbackToBrowserSpeech();
          }
        });
      }
    } catch {
      fallbackToBrowserSpeech();
    }
  }

  function speakSingleWord(word, language) {
    if (!word) return;
    const lang = language === 'fr' ? 'fr-FR' : 'en-GB';
    if (hasCloudTtsConfigured()) {
      speakSegmentWithCascade(String(word), {
        lang,
        rate: 0.94,
        voiceId: getSelectedVoiceId() || 'Fenrir',
        lessonId: 'feed_words',
        blockId: lang,
        settings: getSettings?.() || {},
        preferCache: true,
      }).catch(() => {});
      return;
    }
    if (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
      try {
        window.AndroidTTS.speak(String(word), lang);
        return;
      } catch {
        // fall through
      }
    }
    try {
      const audio = new Audio(`/api/tts?lang=${lang}&text=${encodeURIComponent(word)}`);
      audio.onerror = () => {
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(word);
          u.lang = lang;
          window.speechSynthesis.speak(u);
        }
      };
      audio.play().catch(() => {});
    } catch {
      // ignore
    }
  }

  function updateUnlockBanner() {
    const el = hostEl?.querySelector('#df-audio-unlock-btn');
    if (el) el.classList.toggle('hidden', !audioNeedsUnlock);
  }

  /**
   * Synchronizes the active card's progress bar, animated waveform, and active subtitle line.
   */
  function updateActiveCardVisuals() {
    if (!hostEl || !activeSession) return;
    const clip = activeSession.clip;
    const cardEl = hostEl.querySelector(`.df-card[data-feed-index="${activeIndex}"]`);
    if (!cardEl) return;

    const pct = Math.min(100, (activeSession.currentSec / Math.max(1, clip.durationSec)) * 100);
    const fill = cardEl.querySelector('.df-progress-fill');
    if (fill) fill.style.width = `${pct.toFixed(1)}%`;

    cardEl.classList.toggle('is-paused', isPaused);

    const segs = clip.segments || [];
    let currentSegIdx = segs.findIndex(
      (s) => activeSession.currentSec >= s.startSec && activeSession.currentSec < s.endSec
    );
    if (currentSegIdx < 0) currentSegIdx = Math.max(0, segs.length - 1);

    cardEl.querySelectorAll('.df-subtitle-line').forEach((lineEl, idx) => {
      lineEl.classList.toggle('active', idx === currentSegIdx);
      lineEl.classList.toggle('past', idx < currentSegIdx);
    });
  }

  function startPlaybackLoop(clip, { resetTime = true } = {}) {
    stopPlaybackAudio();
    if (!activeSession || activeSession.clip.id !== clip.id) return;
    if (resetTime) activeSession.currentSec = 0;
    isPaused = false;

    const cardEl = hostEl?.querySelector(`.df-card[data-feed-index="${activeIndex}"]`);
    const videoEl = cardEl?.querySelector('video.df-video-bg');
    if (videoEl) {
      videoEl.muted = store.muted;
      videoEl.play().catch(() => {});
    } else {
      startClipAudio(clip);
    }

    updateActiveCardVisuals();

    playbackTimer = setInterval(() => {
      if (!activeSession || isPaused) return;
      activeSession.currentSec += 0.15;
      activeSession.accumulatedDwellSec += 0.15;

      if (activeSession.currentSec >= clip.durationSec) {
        // Seamless TikTok-style loop + implicit replayCount increment!
        activeSession.currentSec = 0;
        activeSession.replayCount += 1;
        const badge = hostEl?.querySelector(`.df-card[data-feed-index="${activeIndex}"] .df-replay-count`);
        if (badge) badge.textContent = String(activeSession.replayCount);
        if (!store.muted && !videoEl) {
          startClipAudio(clip);
        }
      }
      updateActiveCardVisuals();
    }, 150);
  }

  function pausePlayback() {
    isPaused = true;
    if (currentAudioEl) {
      try {
        currentAudioEl.pause();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.stop === 'function') {
      try {
        window.AndroidTTS.stop();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore
      }
    }
    updateActiveCardVisuals();
  }

  function resumePlayback() {
    if (!activeSession) return;
    activePopover = null;
    renderPopoverOverlay();
    isPaused = false;
    if (currentAudioEl && currentAudioEl.paused && currentAudioEl.currentTime > 0 && !currentAudioEl.ended) {
      currentAudioEl.play().catch(() => {});
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    } else if (!currentAudioEl) {
      startClipAudio(activeSession.clip);
    }
    updateActiveCardVisuals();
  }

  /**
   * Activates a card when the user swipes/scrolls to it.
   */
  function activateCard(index) {
    if (index < 0 || index >= feedQueue.length) return;
    if (index === activeIndex && activeSession) return;

    // 1. Flush implicit telemetry for the previous card
    if (activeSession) {
      flushActiveTelemetry('swipe');
    }

    activeIndex = index;
    activePopover = null;
    renderPopoverOverlay();

    const clip = feedQueue[index];
    activeSession = {
      clip,
      enteredAtMs: Date.now(),
      currentSec: 0,
      accumulatedDwellSec: 0,
      replayCount: 0,
      wordTaps: [],
      longPressTranslations: 0,
      ahaMoment: false,
    };

    startPlaybackLoop(clip, { resetTime: true });

    // Infinite Scroll: when 2 cards from end, automatically fetch next personalized batch!
    if (index >= feedQueue.length - 2) {
      appendNextPersonalizedBatch();
    }

    if (store.showAlgoHud) {
      renderAlgoHud();
    }
  }

  /**
   * Calls `getNextFeedBatch(userId, telemetryHistory, ...)` to build or extend the swipe queue.
   */
  function buildInitialFeed() {
    const result = getNextFeedBatch(store.userId, store.telemetryHistory, {
      clipsPool: getFullClipsPool(),
      userVocabStatusMap: store.userVocabStatus,
      knownBaseWordsSet: getKnownBaseWordsSet(),
      languageFilter: store.languageFilter,
      userLevel: store.userLevel,
      batchSize: 10,
      excludeClipIds: [],
    });
    feedQueue = result.batch;
    lastDistribution = result.distribution;
    activeIndex = -1;
  }

  function appendNextPersonalizedBatch() {
    const recentIds = feedQueue.slice(-6).map((c) => c.id);
    const result = getNextFeedBatch(store.userId, store.telemetryHistory, {
      clipsPool: getFullClipsPool(),
      userVocabStatusMap: store.userVocabStatus,
      knownBaseWordsSet: getKnownBaseWordsSet(),
      languageFilter: store.languageFilter,
      userLevel: store.userLevel,
      batchSize: 6,
      excludeClipIds: recentIds,
    });
    if (!result.batch.length) return;
    const startIdx = feedQueue.length;
    feedQueue = [...feedQueue, ...result.batch];
    lastDistribution = result.distribution;

    const track = hostEl?.querySelector('#df-viewport');
    if (track) {
      const frag = document.createElement('div');
      frag.innerHTML = result.batch.map((clip, i) => renderCardHtml(clip, startIdx + i)).join('');
      while (frag.firstElementChild) {
        const cardEl = frag.firstElementChild;
        track.appendChild(cardEl);
        observer?.observe(cardEl);
        wireCardInteractions(cardEl, startIdx + Number(cardEl.dataset.feedIndex) - startIdx);
      }
    }
  }

  /**
   * Triggers Component 4: KI-Content-Pipeline (`POST /api/feed/generate`)
   * using the user's current wobbly/tapped words & highest-gravity favorite topics.
   */
  function buildOfflinePersonalizedClip(targetLang, wobblyWords, favoriteTopics, userLevel) {
    const isFr = targetLang === 'fr';
    const topic = favoriteTopics?.[0] || 'alltag';
    const w1 = wobblyWords?.[0] || (isFr ? 'carrément' : 'low-key');
    const w2 = wobblyWords?.[1] || (isFr ? 'franchement' : 'fair enough');
    const id = `local-${targetLang}-${Date.now()}`;
    if (isFr) {
      return {
        id,
        language: 'fr',
        speaker: {
          handle: '@chloe.lyon',
          name: 'Chloé',
          city: 'Lyon',
          accent: 'Französisch (Rhône-Alpes)',
          avatar: '🎙️',
          moodTag: 'Offline KI-Mix',
        },
        visual: {
          gradient: 'linear-gradient(155deg, #17153b 0%, #2e236c 52%, #433d8b 100%)',
          accentColor: '#c8acd6',
          sceneEmoji: '🥐',
        },
        durationSec: 13,
        topicTags: [topic, 'alltag', 'storytelling'],
        difficultyScore: 0.56,
        cefrLevel: userLevel || 'B2',
        targetLemmas: [w1, w2].filter(Boolean),
        isAiGenerated: true,
        segments: [
          {
            startSec: 0,
            endSec: 4.5,
            text: `Franchement, ce matin j'étais ${w1} surprise en ouvrant mon téléphone !`,
            translationDe: `Ehrlich gesagt war ich heute Morgen total überrascht, als ich mein Handy aufmachte!`,
            glossary: {
              [w1]: {
                translationDe: store.userVocabStatus?.[`fr:${normalizeLemmaKey(w1)}`]?.translationDe || 'Wackel-Vokabel im echten Kontext',
                contextNote: 'Automatisch aus deinen angetippten Wörtern neu in einen Alltags-Clip gemischt.',
                level: userLevel || 'B2',
              },
            },
          },
          {
            startSec: 4.5,
            endSec: 9.0,
            text: `On parlait justement de ${w2} au café du coin avec mes potes.`,
            translationDe: `Wir haben gerade noch mit meinen Freunden im Café um die Ecke genau darüber gesprochen.`,
            glossary: {
              [w2]: {
                translationDe: store.userVocabStatus?.[`fr:${normalizeLemmaKey(w2)}`]?.translationDe || 'Wackel-Vokabel (Spaced Repetition)',
                contextNote: 'Unsichtbare Wiederholung durch eine neue Sprecherin in einem neuen Kontext.',
                level: userLevel || 'B2',
              },
              potes: {
                translationDe: 'Kumpels / Freunde',
                contextNote: 'Alltags-Slang — viel häufiger als das Lehrbuchwort « amis ».',
                level: 'B1',
              },
            },
          },
          {
            startSec: 9.0,
            endSec: 13.0,
            text: `Bref, tu vois le genre — c'est ça qui rend la langue vivante !`,
            translationDe: `Kurz gesagt, du weißt schon, was ich meine — genau das macht die Sprache lebendig!`,
            glossary: {
              bref: {
                translationDe: 'kurz gesagt / jedenfalls',
                contextNote: 'Super-natürliches französisches Füllwort am Ende einer Story.',
                level: 'B1',
              },
            },
          },
        ],
      };
    }

    return {
      id,
      language: 'en',
      speaker: {
        handle: '@sam.london',
        name: 'Sam',
        city: 'London',
        accent: 'British (London)',
        avatar: '🎧',
        moodTag: 'Offline AI Mix',
      },
      visual: {
        gradient: 'linear-gradient(155deg, #0f172a 0%, #1e3a5f 55%, #0ea5e9 100%)',
        accentColor: '#7dd3fc',
        sceneEmoji: '☕',
      },
      durationSec: 13,
      topicTags: [topic, 'alltag', 'humor'],
      difficultyScore: 0.56,
      cefrLevel: userLevel || 'B2',
      targetLemmas: [w1, w2].filter(Boolean),
      isAiGenerated: true,
      segments: [
        {
          startSec: 0,
          endSec: 4.5,
          text: `Honestly, I was ${w1} impressed when my flatmate pulled that off this morning.`,
          translationDe: `Ehrlich gesagt war ich ziemlich beeindruckt, als mein Mitbewohner das heute Morgen hinbekommen hat.`,
          glossary: {
            [w1]: {
              translationDe: store.userVocabStatus?.[`en:${normalizeLemmaKey(w1)}`]?.translationDe || 'Wackel-Vokabel im echten Kontext',
              contextNote: 'Automatisch aus deinen angetippten Wörtern neu gemischt (Offline-Modus).',
              level: userLevel || 'B2',
            },
          },
        },
        {
          startSec: 4.5,
          endSec: 9.0,
          text: `I thought, ${w2}, that's actually way smoother than I expected.`,
          translationDe: `Ich dachte: Okay, fair enough — das lief tatsächlich viel glatter als erwartet.`,
          glossary: {
            [w2]: {
              translationDe: store.userVocabStatus?.[`en:${normalizeLemmaKey(w2)}`]?.translationDe || 'Wackel-Vokabel (Spaced Repetition)',
              contextNote: 'Unsichtbare Wiederholung durch einen neuen Sprecher.',
              level: userLevel || 'B2',
            },
          },
        },
        {
          startSec: 9.0,
          endSec: 13.0,
          text: `Anyway, grab a coffee and keep swiping — you've got this!`,
          translationDe: `Jedenfalls, schnapp dir einen Kaffee und wisch weiter — du schaffst das!`,
          glossary: {},
        },
      ],
    };
  }

  async function generatePersonalizedAiClip() {
    if (isGeneratingClip) return;
    isGeneratingClip = true;
    updateGenerateBtnState();

    const profile = analyzeTelemetryProfile(store.telemetryHistory, store.userVocabStatus);
    const targetLang =
      store.languageFilter === 'mix'
        ? activeSession?.clip?.language || 'fr'
        : store.languageFilter;

    const wobblyWords = Object.values(store.userVocabStatus || {})
      .filter((r) => r.language === targetLang && (r.status === 'interesting_unknown' || r.status === 'wobbly'))
      .sort((a, b) => (b.tapCount || 0) - (a.tapCount || 0))
      .slice(0, 3)
      .map((r) => r.lemma);

    const favoriteTopics = profile.favoriteTopics.slice(0, 2).map((t) => t.tag);
    const settings = getSettings?.() || {};

    try {
      let json = null;
      try {
        const res = await fetch('/api/feed/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language: targetLang,
            wobblyWords,
            favoriteTopics: favoriteTopics.length ? favoriteTopics : ['alltag', 'humor'],
            userLevel: store.userLevel,
            apiKeys: {
              openai: settings.openaiApiKey || '',
              gemini: settings.geminiApiKey || '',
              anthropic: settings.anthropicApiKey || '',
              elevenlabs: settings.elevenlabsApiKey || '',
            },
          }),
        });
        const parsed = await res.json();
        if (res.ok && parsed?.clip) {
          json = parsed;
        }
      } catch {
        // Offline APK / static hosting: fall back seamlessly to local generator below
      }

      if (!json) {
        json = {
          clip: buildOfflinePersonalizedClip(
            targetLang,
            wobblyWords,
            favoriteTopics.length ? favoriteTopics : ['alltag', 'humor'],
            store.userLevel
          ),
          llmProvider: 'local-offline',
          ttsProvider: typeof window !== 'undefined' && window.AndroidTTS ? 'Android-TTS' : 'Browser-TTS',
        };
      }

      const normalized = normalizeFeedClip(json.clip, targetLang);
      if (!normalized) throw new Error('Ungültiges Clip-Format');

      store.customClips.unshift(normalized);
      if (store.customClips.length > 30) store.customClips = store.customClips.slice(0, 30);
      saveStore();

      updateRouterStatus?.(
        `KI-Feed Clip (${json.llmProvider} · ${json.ttsProvider})`,
        json.llmProvider?.startsWith('local') ? 3 : 1,
        [`Generated personalized ${targetLang.toUpperCase()} clip targeting [${wobblyWords.join(', ') || 'flow'}]`]
      );

      // Inject directly as the very next clip in the swipe feed and scroll smoothly into it!
      const insertAt = Math.max(0, activeIndex + 1);
      const comp = computeClipComprehension(
        normalized,
        store.userVocabStatus,
        getKnownBaseWordsSet(),
        store.userLevel
      );
      const enriched = {
        ...normalized,
        _meta: {
          userId: store.userId,
          comprehensionPct: Math.round(comp * 100),
          bucket: 'flow_zone',
          slotType: wobblyWords.length ? 'invisible_srs' : 'ai_custom',
          topicMultiplier: 2.0,
          matchedSrsWords: wobblyWords,
          totalScore: 9.9,
        },
      };
      feedQueue.splice(insertAt, 0, enriched);
      renderFeedShell();
      scrollToCard(insertAt);
      showToast?.(
        `Neuer KI-Clip von ${normalized.speaker.name} (${json.ttsProvider}) für deine Wackel-Wörter bereit!`
      );
    } catch (err) {
      showToast?.(`KI-Clip-Generator fehlgeschlagen: ${err.message}`);
    } finally {
      isGeneratingClip = false;
      updateGenerateBtnState();
    }
  }

  function updateGenerateBtnState() {
    const btn = hostEl?.querySelector('#df-generate-ai-btn');
    if (btn) {
      btn.disabled = isGeneratingClip;
      btn.innerHTML = isGeneratingClip ? '<small>KI…</small>' : '<small>KI-Clip</small>';
    }
  }

  function scrollToCard(idx) {
    const viewport = hostEl?.querySelector('#df-viewport');
    const card = hostEl?.querySelector(`.df-card[data-feed-index="${idx}"]`);
    if (viewport && card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function isWordHighlightedAsUnknown(token, clipLanguage) {
    if (!token.isWord) return false;
    const key = `${clipLanguage}:${normalizeLemmaKey(token.lemma || token.surface)}`;
    const status = store.userVocabStatus[key]?.status;
    if (status === 'known' || status === 'mastered') return false;
    if (status === 'interesting_unknown' || status === 'wobbly') return true;
    const userRank = CEFR_RANK[store.userLevel] || 3;
    const wordRank = CEFR_RANK[token.cefr] || 2;
    return token.isSlang || (Boolean(token.translationDe) && wordRank >= userRank);
  }

  function renderCardHtml(clip, idx) {
    const meta = clip._meta || {};
    const slotPill =
      meta.slotType === 'confidence_booster'
        ? 'Confidence-Booster (95%+)'
        : meta.slotType === 'stretch'
          ? 'Stretch i+1'
          : meta.matchedSrsWords?.length
            ? `Kontext-Echo · ${meta.comprehensionPct || 80}%`
            : `Flow-Zone · ${meta.comprehensionPct || 80}%`;

    const segmentsHtml = (clip.segments || [])
      .map((seg, segIdx) => {
        const tokens = buildInteractiveTokens(seg.text, clip.glossary);
        const tokensHtml = tokens
          .map((tok, tokIdx) => {
            if (!tok.isWord) return escapeHtml(tok.surface);
            const isUnknown = isWordHighlightedAsUnknown(tok, clip.language);
            const savedKey = `${clip.language}:${normalizeLemmaKey(tok.lemma || tok.surface)}`;
            const isSaved = store.userVocabStatus[savedKey]?.status === 'interesting_unknown';
            return `<span class="df-word ${isUnknown ? 'df-word-unknown' : ''} ${
              isSaved ? 'df-word-saved' : ''
            }" data-seg="${segIdx}" data-tok="${tokIdx}" data-lemma="${escapeHtml(
              tok.lemma
            )}" data-surface="${escapeHtml(tok.surface)}">${escapeHtml(tok.surface)}</span>`;
          })
          .join('');

        const revKey = `${clip.id}:${segIdx}`;
        const isRevealed = revealedSentences.has(revKey);

        return `
          <div class="df-subtitle-line ${segIdx === 0 ? 'active' : ''}" data-seg-idx="${segIdx}">
            <div class="df-subtitle-target">${tokensHtml}</div>
            <div class="df-subtitle-translation ${isRevealed ? '' : 'hidden'}">${escapeHtml(
          seg.translationDe
        )}</div>
          </div>
        `;
      })
      .join('');

    const bars = Array.from({ length: 18 }, (_, i) => {
      const delay = (i * 0.08).toFixed(2);
      const height = 28 + ((i * 37) % 62);
      return `<span class="df-wave-bar" style="--bar-h:${height}%;animation-delay:${delay}s"></span>`;
    }).join('');

    return `
      <article class="df-card" data-feed-index="${idx}" data-clip-id="${escapeHtml(clip.id)}" style="background:${escapeHtml(
      clip.visualTheme || 'linear-gradient(155deg, #0f172a, #1e3a8a)'
    )}">
        ${
          clip.videoUrl
            ? `<video class="df-video-bg" src="${escapeHtml(clip.videoUrl)}" playsinline loop preload="metadata"></video>`
            : `<div class="df-ambient-stage" aria-hidden="true">
                <div class="df-ambient-orb orb-1"></div>
                <div class="df-ambient-orb orb-2"></div>
                <div class="df-speaker-emblem">${escapeHtml((clip.speaker?.name || 'N').slice(0, 2).toUpperCase())}</div>
                <div class="df-waveform">${bars}</div>
              </div>`
        }

        <div class="df-progress-track"><div class="df-progress-fill"></div></div>

        <div class="df-card-overlay">
          <div class="df-card-top-meta">
            <span class="df-flow-pill">${escapeHtml(String(slotPill || '').replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '').trim())}</span>
            ${clip.isAiGenerated ? `<span class="df-ai-pill">KI-Clip</span>` : ''}
            <span class="df-lang-pill df-audio-engine-pill" data-audio-pill="${escapeHtml(clip.id)}">${
      hasCloudTtsConfigured() ? escapeHtml(getSelectedVoiceId() || 'Fenrir') : 'Standard-TTS'
    }</span>
            <span class="df-lang-pill">${clip.language === 'fr' ? 'FR' : 'EN'} · ${escapeHtml(
      clip.cefrLevel || 'B2'
    )}</span>
          </div>

          <div class="df-pause-indicator" aria-hidden="true">Pausiert — Tippen zum Fortsetzen</div>

          <div class="df-card-bottom">
            <div class="df-content-col">
              <div class="df-speaker-row">
                <span class="df-avatar">${escapeHtml((clip.speaker?.name || 'N').slice(0, 2).toUpperCase())}</span>
                <div>
                  <strong>${escapeHtml(clip.speaker?.name || 'Native')}</strong>
                  <span class="df-handle">${escapeHtml(clip.speaker?.handle || '')} · ${escapeHtml(
      clip.speaker?.city || ''
    )}</span>
                  <div class="df-accent-note">${escapeHtml(clip.speaker?.accent || '')}</div>
                </div>
              </div>

              <p class="df-hook-line">${escapeHtml(String(clip.hookLine || '').replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '').trim())}</p>

              <div class="df-subtitles-box" data-clip-id="${escapeHtml(clip.id)}">
                ${segmentsHtml}
              </div>

              <div class="df-gesture-hint">
                Wort antippen = Pause &amp; Kontext · Satz gedrückt halten = Übersetzung · ↑/↓ Wischen
              </div>

              <div class="df-topic-row">
                ${(clip.topicTags || []).map((tag) => `<span class="df-topic-tag">#${escapeHtml(tag)}</span>`).join('')}
              </div>
            </div>

            <aside class="df-action-rail" aria-label="Clip-Interaktionen">
              <button type="button" class="df-rail-btn df-aha-btn" data-action="aha" title="Aha!-Moment markieren (boostet dieses Thema)">
                <span class="df-rail-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></span>
                <small>Aha!</small>
              </button>
              <button type="button" class="df-rail-btn" data-action="replay" title="Clip wiederholen (zählt implizit als Replay)">
                <span class="df-rail-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg></span>
                <small class="df-replay-count">0</small>
              </button>
              <button type="button" class="df-rail-btn" data-action="toggle-play" title="Pause / Weiter">
                <span class="df-rail-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg></span>
                <small>Play</small>
              </button>
              <button type="button" class="df-rail-btn" data-action="next" title="Nächster Clip (↓)">
                <span class="df-rail-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg></span>
                <small>Weiter</small>
              </button>
            </aside>
          </div>
        </div>
      </article>
    `;
  }

  function renderPopoverOverlay() {
    const slot = hostEl?.querySelector('#df-popover-slot');
    if (!slot) return;
    if (!activePopover) {
      slot.innerHTML = '';
      slot.classList.add('hidden');
      return;
    }
    const p = activePopover;
    slot.classList.remove('hidden');
    slot.innerHTML = `
      <div class="df-word-popover" role="dialog" aria-label="Wort-Kontext">
        <div class="df-popover-head">
          <div>
            <strong>${escapeHtml(p.surface)}</strong>
            ${p.isSlang ? `<span class="df-slang-tag">Slang / Echt</span>` : ''}
            <span class="df-cefr-tag">${escapeHtml(p.cefr || 'B1')}</span>
          </div>
          <div class="btn-row">
            <button type="button" class="df-pop-btn" id="df-pop-speak-btn" title="Wort anhören" aria-label="Wort anhören"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg></button>
            <button type="button" class="df-pop-btn primary" id="df-pop-resume-btn">▶ Weiter</button>
          </div>
        </div>
        <p class="df-pop-translation">${escapeHtml(p.translationDe)}</p>
        <div style="margin-bottom:0.35rem;">${renderCrossMiniBadgeHtml(p.surface, p.language === 'fr' ? 'fr' : 'en', { compact: true })}</div>
        ${p.contextNote ? `<p class="df-pop-context">${escapeHtml(p.contextNote)}</p>` : ''}
        <p class="df-pop-saved">Gespeichert als <strong>Interessant / Unbekannt</strong> — taucht bald unsichtbar bei einem anderen Sprecher wieder auf.</p>
      </div>
    `;
    hydrateCrossTranslations(slot, { settings: getSettings?.() || {} });
    document.getElementById('df-pop-speak-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      speakSingleWord(p.surface, p.language);
    });
    document.getElementById('df-pop-resume-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      resumePlayback();
    });
  }

  function renderAlgoHud() {
    const slot = hostEl?.querySelector('#df-algo-hud');
    if (!slot) return;
    slot.classList.toggle('hidden', !store.showAlgoHud);
    if (!store.showAlgoHud) return;

    const profile = analyzeTelemetryProfile(store.telemetryHistory, store.userVocabStatus);
    const savedWords = Object.values(store.userVocabStatus || {})
      .filter((w) => w.status === 'interesting_unknown' || w.status === 'wobbly')
      .slice(0, 8);
    const lastEv = store.telemetryHistory[store.telemetryHistory.length - 1];

    slot.innerHTML = `
      <div class="df-hud-card">
        <div class="df-hud-header">
          <strong>Dopamin-Algorithmus &amp; Sucht-Sensor (Live)</strong>
          <button type="button" class="df-top-pill" id="df-close-hud-btn">✕</button>
        </div>
        <div class="df-hud-grid">
          <div>
            <small>70 / 20 / 10 Flow-Batch</small>
            <div>Flow: <b>${lastDistribution.flow}</b> · Booster: <b>${lastDistribution.booster}</b> · Stretch: <b>${lastDistribution.stretch}</b> · Invisible SRS: <b>${lastDistribution.invisibleSrs}</b></div>
          </div>
          <div>
            <small>Themen-Sog (Topic Gravity)</small>
            <div class="df-hud-pills">
              ${
                profile.favoriteTopics.length
                  ? profile.favoriteTopics
                      .slice(0, 5)
                      .map((t) => `<span class="df-hud-pill">#${escapeHtml(t.tag)} <b>${t.weight}×</b></span>`)
                      .join('')
                  : '<span class="muted">Wische oder tippe „Aha!“, um Themen-Sog aufzubauen…</span>'
              }
            </div>
          </div>
          <div>
            <small>Unsichtbares Spaced Repetition (${savedWords.length} gemerkte Wörter)</small>
            <div class="df-hud-pills">
              ${
                savedWords.length
                  ? savedWords
                      .map((w) => `<span class="df-hud-pill">${escapeHtml(w.lemma)} (${w.tapCount}×)</span>`)
                      .join('')
                  : '<span class="muted">Tippe ein unbekanntes Wort im Untertitel an…</span>'
              }
            </div>
          </div>
          <div>
            <small>Letztes Telemetrie-Event (${store.telemetryHistory.length} gesamt)</small>
            <div>${
              lastEv
                ? `Dwell: <b>${lastEv.dwellTimeSec}s</b> (${Math.round(lastEv.dwellRatio * 100)}%) · Replays: <b>${
                    lastEv.replayCount
                  }</b> · Taps: <b>${lastEv.wordTaps?.length || 0}</b> · Score: <b>${lastEv.engagementScore}</b>`
                : 'Wartet auf ersten Swipe…'
            }</div>
          </div>
        </div>
      </div>
    `;
    document.getElementById('df-close-hud-btn')?.addEventListener('click', () => {
      store.showAlgoHud = false;
      saveStore();
      renderAlgoHud();
    });
  }

  function wireCardInteractions(cardEl, index) {
    const clip = feedQueue[index];
    if (!clip) return;

    // Long-press detection on subtitle lines -> translate whole sentence!
    cardEl.querySelectorAll('.df-subtitle-line').forEach((lineEl) => {
      let pressTimer = null;
      let longPressTriggered = false;
      const segIdx = Number(lineEl.dataset.segIdx);

      const startPress = () => {
        longPressTriggered = false;
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => {
          longPressTriggered = true;
          const revKey = `${clip.id}:${segIdx}`;
          const transEl = lineEl.querySelector('.df-subtitle-translation');
          if (revealedSentences.has(revKey)) {
            revealedSentences.delete(revKey);
            transEl?.classList.add('hidden');
          } else {
            revealedSentences.add(revKey);
            transEl?.classList.remove('hidden');
            if (activeSession && activeSession.clip.id === clip.id) {
              activeSession.longPressTranslations += 1;
            }
            showToast?.('Ganzer Satz übersetzt (Long-Press)');
          }
        }, 420);
      };

      const cancelPress = () => {
        clearTimeout(pressTimer);
      };

      lineEl.addEventListener('pointerdown', startPress);
      lineEl.addEventListener('pointerup', cancelPress);
      lineEl.addEventListener('pointerleave', cancelPress);
      lineEl.addEventListener('pointercancel', cancelPress);

      // Single word tap -> Pause + Instant Translation & Context + Save as interesting_unknown!
      lineEl.querySelectorAll('.df-word').forEach((wordEl) => {
        wordEl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (longPressTriggered) {
            longPressTriggered = false;
            return;
          }
          const sIdx = Number(wordEl.dataset.seg);
          const tIdx = Number(wordEl.dataset.tok);
          const seg = clip.segments?.[sIdx];
          const tokens = buildInteractiveTokens(seg?.text || '', clip.glossary);
          const tok = tokens[tIdx] || {
            surface: wordEl.dataset.surface,
            lemma: wordEl.dataset.lemma,
            translationDe: '',
            contextNote: '',
            cefr: clip.cefrLevel,
            isSlang: false,
          };

          const dictFallback = !tok.translationDe ? lookupFallbackWordTranslation(tok.surface, clip.language) : null;
          const translationDe =
            tok.translationDe ||
            dictFallback?.translationDe ||
            `Im Satzkontext: „${seg?.translationDe || 'Antippen gemerkt'}“`;
          const contextNote =
            tok.contextNote ||
            dictFallback?.contextNote ||
            `Authentischer Gebrauch von ${clip.speaker?.name || 'Native'} (${clip.speaker?.city || ''}).`;

          // 1. Pause clip immediately
          pausePlayback();

          // 2. Save as interesting_unknown + track implicit wordTap
          recordWordTap(clip, { ...tok, translationDe, contextNote });
          wordEl.classList.add('df-word-saved');

          // 3. Show glassmorphic popover right above subtitles
          activePopover = {
            clipId: clip.id,
            language: clip.language,
            surface: tok.surface,
            lemma: tok.lemma,
            translationDe,
            contextNote,
            cefr: tok.cefr || dictFallback?.cefr || clip.cefrLevel,
            isSlang: tok.isSlang,
          };
          renderPopoverOverlay();
          if (store.showAlgoHud) renderAlgoHud();
        });
      });
    });

    // Right-rail minimal Reels actions
    cardEl.querySelector('[data-action="aha"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const isNowActive = !btn.classList.contains('liked');
      btn.classList.toggle('liked', isNowActive);
      const icon = btn.querySelector('.df-rail-icon');
      if (icon) {
        icon.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="${isNowActive ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
      }
      if (activeSession && activeSession.clip.id === clip.id) {
        activeSession.ahaMoment = isNowActive;
      }
      if (isNowActive) {
        showToast?.(`Aha!-Moment markiert — mehr Clips zu #${(clip.topicTags || ['alltag']).join(' #')} werden bevorzugt.`);
      }
    });

    cardEl.querySelector('[data-action="replay"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeSession && activeSession.clip.id === clip.id) {
        activeSession.replayCount += 1;
        const badge = cardEl.querySelector('.df-replay-count');
        if (badge) badge.textContent = String(activeSession.replayCount);
        audioNeedsUnlock = false;
        updateUnlockBanner();
        startPlaybackLoop(clip, { resetTime: true });
      }
    });

    cardEl.querySelector('[data-action="toggle-play"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isPaused) resumePlayback();
      else pausePlayback();
    });

    cardEl.querySelector('[data-action="next"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      scrollToCard(index + 1);
    });

    // Tapping empty background toggles pause/play or closes open popover
    cardEl.addEventListener('click', () => {
      if (audioNeedsUnlock) {
        audioNeedsUnlock = false;
        updateUnlockBanner();
        if (activeSession) startClipAudio(activeSession.clip);
        return;
      }
      if (activePopover) {
        resumePlayback();
        return;
      }
      if (isPaused) resumePlayback();
      else pausePlayback();
    });
  }

  function renderFeedShell() {
    if (!hostEl) return;
    if (observer) {
      observer.disconnect();
      observer = null;
    }

    hostEl.innerHTML = `
      <div class="df-shell ${store.isFullscreen ? 'df-fullscreen' : ''}" id="df-shell">
        <header class="df-topbar">
          <div class="df-topbar-left">
            <div class="df-lang-switch" role="tablist" aria-label="Feed-Sprache">
              <button type="button" class="df-top-pill ${store.languageFilter === 'fr' ? 'active' : ''}" data-df-lang="fr">FR</button>
              <button type="button" class="df-top-pill ${store.languageFilter === 'en' ? 'active' : ''}" data-df-lang="en">EN</button>
              <button type="button" class="df-top-pill ${store.languageFilter === 'mix' ? 'active' : ''}" data-df-lang="mix">Mix</button>
            </div>
            <select id="df-level-select" class="df-level-select" aria-label="Verständnis-Niveau">
              <option value="A2" ${store.userLevel === 'A2' ? 'selected' : ''}>Level A2</option>
              <option value="B1" ${store.userLevel === 'B1' ? 'selected' : ''}>Level B1</option>
              <option value="B2" ${store.userLevel === 'B2' ? 'selected' : ''}>Level B2</option>
              <option value="C1" ${store.userLevel === 'C1' ? 'selected' : ''}>Level C1</option>
            </select>
          </div>
          <div class="df-topbar-right">
            <button type="button" class="df-top-pill ${audioNeedsUnlock ? '' : 'hidden'}" id="df-audio-unlock-btn">Ton aktivieren</button>
            <button type="button" class="df-top-pill" id="df-mute-btn" title="Ton an/aus" aria-label="Ton an/aus">${store.muted ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>' : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>'}</button>
            <button type="button" class="df-top-pill accent" id="df-generate-ai-btn" title="Neuen Muttersprachler-Clip für deine Wackel-Vokabeln per KI generieren"><small>KI-Clip</small></button>
            <button type="button" class="df-top-pill ${store.showAlgoHud ? 'active' : ''}" id="df-hud-btn" title="Algorithmus &amp; Lern-Metriken" aria-label="Lern-Metriken"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg></button>
            <button type="button" class="df-top-pill" id="df-fullscreen-btn" title="Vollbild umschalten" aria-label="Vollbild umschalten">${
              store.isFullscreen ? '✕' : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
            }</button>
          </div>
        </header>

        <div id="df-algo-hud" class="df-algo-hud hidden"></div>

        <div class="df-viewport" id="df-viewport" aria-label="Immersiver Sprach-Swipe-Feed">
          ${feedQueue.map((clip, idx) => renderCardHtml(clip, idx)).join('')}
        </div>

        <div id="df-popover-slot" class="df-popover-slot hidden"></div>
      </div>
    `;

    // Wire topbar controls
    hostEl.querySelectorAll('[data-df-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.dfLang;
        if (nextLang === store.languageFilter) return;
        flushActiveTelemetry('switch_lang');
        stopPlaybackAudio();
        store.languageFilter = nextLang;
        saveStore();
        buildInitialFeed();
        renderFeedShell();
        activateCard(0);
      });
    });

    document.getElementById('df-level-select')?.addEventListener('change', (e) => {
      flushActiveTelemetry('switch_level');
      stopPlaybackAudio();
      store.userLevel = e.target.value;
      saveStore();
      buildInitialFeed();
      renderFeedShell();
      activateCard(0);
    });

    document.getElementById('df-audio-unlock-btn')?.addEventListener('click', () => {
      audioNeedsUnlock = false;
      updateUnlockBanner();
      if (activeSession) startClipAudio(activeSession.clip);
    });

    document.getElementById('df-mute-btn')?.addEventListener('click', () => {
      store.muted = !store.muted;
      saveStore();
      const btn = document.getElementById('df-mute-btn');
      if (btn) btn.innerHTML = store.muted ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>' : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
      if (store.muted) stopPlaybackAudio();
      else if (activeSession && !isPaused) startPlaybackLoop(activeSession.clip, { resetTime: false });
    });

    document.getElementById('df-generate-ai-btn')?.addEventListener('click', generatePersonalizedAiClip);

    document.getElementById('df-hud-btn')?.addEventListener('click', () => {
      store.showAlgoHud = !store.showAlgoHud;
      saveStore();
      document.getElementById('df-hud-btn')?.classList.toggle('active', store.showAlgoHud);
      renderAlgoHud();
    });

    document.getElementById('df-fullscreen-btn')?.addEventListener('click', () => {
      store.isFullscreen = !store.isFullscreen;
      saveStore();
      const shell = document.getElementById('df-shell');
      shell?.classList.toggle('df-fullscreen', store.isFullscreen);
      const btn = document.getElementById('df-fullscreen-btn');
      if (btn) btn.innerHTML = store.isFullscreen ? '✕' : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    });

    // Observe vertical scroll-snap viewport to auto-play active card & flush telemetry
    const viewport = hostEl.querySelector('#df-viewport');
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.62) {
            const idx = Number(entry.target.dataset.feedIndex);
            if (Number.isFinite(idx)) {
              activateCard(idx);
            }
          }
        }
      },
      { root: viewport, threshold: [0.65] }
    );

    hostEl.querySelectorAll('.df-card').forEach((cardEl, idx) => {
      observer.observe(cardEl);
      wireCardInteractions(cardEl, idx);
    });

    renderAlgoHud();
    renderPopoverOverlay();
  }

  function handleKeyDown(e) {
    if (!hostEl || hostEl.closest('.hidden')) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      scrollToCard(Math.min(feedQueue.length - 1, activeIndex + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      scrollToCard(Math.max(0, activeIndex - 1));
    } else if (e.key === ' ') {
      e.preventDefault();
      if (isPaused) resumePlayback();
      else pausePlayback();
    } else if (e.key === 'Escape' && store.isFullscreen) {
      store.isFullscreen = false;
      saveStore();
      document.getElementById('df-shell')?.classList.remove('df-fullscreen');
    }
  }

  function render(containerEl) {
    if (containerEl) hostEl = containerEl;
    if (!hostEl) return;
    if (!feedQueue.length) {
      buildInitialFeed();
    }
    renderFeedShell();
    activateCard(Math.max(0, activeIndex));
    if (!keydownBound) {
      window.addEventListener('keydown', handleKeyDown);
      keydownBound = true;
    }
  }

  function stop() {
    flushActiveTelemetry('leave_tab');
    stopPlaybackAudio();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (store.isFullscreen) {
      store.isFullscreen = false;
      document.getElementById('df-shell')?.classList.remove('df-fullscreen');
    }
  }

  function getSnapshot() {
    return store;
  }

  function loadSnapshot(data) {
    if (!data || typeof data !== 'object') return;
    store = {
      ...defaultStore(),
      ...data,
      userVocabStatus:
        data.userVocabStatus && typeof data.userVocabStatus === 'object' ? data.userVocabStatus : {},
      telemetryHistory: Array.isArray(data.telemetryHistory) ? data.telemetryHistory.slice(-200) : [],
      customClips: Array.isArray(data.customClips) ? data.customClips.slice(0, 30) : [],
    };
    saveStore();
  }

  return {
    render,
    stop,
    getSnapshot,
    loadSnapshot,
  };
}
