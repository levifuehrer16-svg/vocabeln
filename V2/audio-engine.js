/**
 * audio-engine.js — Unified Studio TTS Audio Engine (V2.3.4)
 *
 * Features:
 *  - Stimmen-Auswahl mit "Fenrir" als Standard (+ Kore, Puck, Aoede, Charon, Sadaltager)
 *  - Automatische Quota-Downgrade-Kaskade:
 *      1. Gemini 3.8 Studio TTS (`gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts` -> 2.5 fallback · Fenrir/Kore/...)
 *      2. ElevenLabs Multilingual v2 (`eleven_multilingual_v2`)
 *      3. Google Cloud TTS Downgrade (Neural2 -> WaveNet -> Standard)
 *      4. OpenAI Studio TTS (`gpt-4o-mini-tts` -> `tts-1`)
 *      5. Native Android Neural TTS (APK) / Browser-„Natural“-Stimme
 *  - Dauerhafter IndexedDB Audio-Cache gekoppelt an PDF-Seite / LaTeX-Block / Feed-Clip / Segment-Key
 *  - Transparenter Diagnose-Trace bei jedem Fallback (keine stummen Fehler mehr!)
 */

import {
  geminiGenerateContent,
  googleCloudTtsSynthesize,
  normalizeApiKey,
  GEMINI_TTS_MODELS,
  decodeGeminiAudioBlob,
  buildGeminiTtsRequestBody,
  stripSsmlToPlainText,
  resolveChirp3HdVoice,
} from './gemini-client.js';
import { resolveTtsLocale } from './languages/registry.js';

export const AUDIO_ENGINE_VOICES = [
  { id: 'Fenrir', label: 'Fenrir (Standard · markant & ruhig)', cloudDe: 'de-DE-Neural2-B', cloudEn: 'en-GB-Neural2-B', cloudFr: 'fr-FR-Neural2-B', chirpDe: 'de-DE-Chirp3-HD-Fenrir', chirpEnGb: 'en-GB-Chirp3-HD-Fenrir', chirpEnUs: 'en-US-Chirp3-HD-Fenrir', chirpFr: 'fr-FR-Chirp3-HD-Fenrir', openai: 'onyx' },
  { id: 'Kore', label: 'Kore (klar & freundlich)', cloudDe: 'de-DE-Neural2-C', cloudEn: 'en-GB-Neural2-A', cloudFr: 'fr-FR-Neural2-A', chirpDe: 'de-DE-Chirp3-HD-Kore', chirpEnGb: 'en-GB-Chirp3-HD-Kore', chirpEnUs: 'en-US-Chirp3-HD-Kore', chirpFr: 'fr-FR-Chirp3-HD-Kore', openai: 'nova' },
  { id: 'Puck', label: 'Puck (lebendig & modern)', cloudDe: 'de-DE-Neural2-D', cloudEn: 'en-GB-Neural2-D', cloudFr: 'fr-FR-Neural2-D', chirpDe: 'de-DE-Chirp3-HD-Puck', chirpEnGb: 'en-GB-Chirp3-HD-Puck', chirpEnUs: 'en-US-Chirp3-HD-Puck', chirpFr: 'fr-FR-Chirp3-HD-Puck', openai: 'echo' },
  { id: 'Aoede', label: 'Aoede (warm & erzählerisch)', cloudDe: 'de-DE-Neural2-F', cloudEn: 'en-GB-Neural2-C', cloudFr: 'fr-FR-Neural2-C', chirpDe: 'de-DE-Chirp3-HD-Aoede', chirpEnGb: 'en-GB-Chirp3-HD-Aoede', chirpEnUs: 'en-US-Chirp3-HD-Aoede', chirpFr: 'fr-FR-Chirp3-HD-Aoede', openai: 'shimmer' },
  { id: 'Charon', label: 'Charon (tief & fokussiert)', cloudDe: 'de-DE-Neural2-B', cloudEn: 'en-GB-Neural2-B', cloudFr: 'fr-FR-Neural2-B', chirpDe: 'de-DE-Chirp3-HD-Charon', chirpEnGb: 'en-GB-Chirp3-HD-Charon', chirpEnUs: 'en-US-Chirp3-HD-Charon', chirpFr: 'fr-FR-Chirp3-HD-Charon', openai: 'alloy' },
  { id: 'Sadaltager', label: 'Sadaltager (sachlich & präzise)', cloudDe: 'de-DE-Neural2-D', cloudEn: 'en-GB-Neural2-D', cloudFr: 'fr-FR-Neural2-D', chirpDe: 'de-DE-Chirp3-HD-Sadaltager', chirpEnGb: 'en-GB-Chirp3-HD-Sadaltager', chirpEnUs: 'en-US-Chirp3-HD-Sadaltager', chirpFr: 'fr-FR-Chirp3-HD-Sadaltager', openai: 'ash' },
];

export const AUDIO_VOICE_STORAGE_KEY = 'vocabeln_tts_voice_v1';
const IDB_NAME = 'vocabeln_audio_cache_v1';
const IDB_STORE = 'audio_blobs';

let dbPromise = null;
let activeAudioEl = null;
let pendingAndroidCb = null;

if (typeof window !== 'undefined') {
  const prev = window.__onAndroidTtsDone;
  window.__onAndroidTtsDone = (uid) => {
    if (typeof prev === 'function') {
      try {
        prev(uid);
      } catch {
        // ignore
      }
    }
    if (pendingAndroidCb && pendingAndroidCb.id === uid) {
      const resolve = pendingAndroidCb.resolve;
      pendingAndroidCb = null;
      resolve();
    }
  };
}

export function getSelectedVoiceId() {
  try {
    const saved = localStorage.getItem(AUDIO_VOICE_STORAGE_KEY);
    if (saved && AUDIO_ENGINE_VOICES.some((v) => v.id === saved)) return saved;
  } catch {
    // ignore
  }
  return 'Fenrir';
}

export function setSelectedVoiceId(voiceId) {
  const valid = AUDIO_ENGINE_VOICES.some((v) => v.id === voiceId) ? voiceId : 'Fenrir';
  try {
    localStorage.setItem(AUDIO_VOICE_STORAGE_KEY, valid);
  } catch {
    // ignore
  }
  return valid;
}

function getVoiceMeta(voiceId = getSelectedVoiceId()) {
  return AUDIO_ENGINE_VOICES.find((v) => v.id === voiceId) || AUDIO_ENGINE_VOICES[0];
}

// ============================================================================
// INDEXEDDB PERSISTENT AUDIO CACHE (coupled to PDF page / LaTeX block)
// ============================================================================

function openAudioDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        const store = db.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
        store.createIndex('lessonId', 'lessonId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

export function buildAudioCacheKey({ lessonId = 'global', blockId = 'seg', voice = getSelectedVoiceId(), lang = 'en-GB', text = '' }) {
  // Compact deterministic hash for text content
  let h = 5381;
  const str = String(text || '').trim();
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h) ^ str.charCodeAt(i);
  }
  return `${lessonId}::${blockId}::${voice}::${lang}::${(h >>> 0).toString(36)}`;
}

export async function getCachedAudio(cacheKey) {
  const db = await openAudioDb();
  if (!db || !cacheKey) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(cacheKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedAudio({ cacheKey, lessonId = 'global', blockId = 'seg', voice = 'Fenrir', lang = 'en-GB', provider = 'cache', blob }) {
  const db = await openAudioDb();
  if (!db || !cacheKey || !blob) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({
        cacheKey,
        lessonId,
        blockId,
        voice,
        lang,
        provider,
        blob,
        size: blob.size || 0,
        savedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function listCachedAudioRefsForLesson(lessonId) {
  const db = await openAudioDb();
  if (!db || !lessonId) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const idx = tx.objectStore(IDB_STORE).index('lessonId');
      const req = idx.getAll(lessonId);
      req.onsuccess = () => {
        const rows = (req.result || []).map((r) => ({
          cacheKey: r.cacheKey,
          blockId: r.blockId,
          voice: r.voice,
          lang: r.lang,
          provider: r.provider,
          size: r.size,
          savedAt: r.savedAt,
        }));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getAudioCacheStats() {
  const db = await openAudioDb();
  if (!db) return { count: 0, totalBytes: 0 };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const rows = req.result || [];
        resolve({
          count: rows.length,
          totalBytes: rows.reduce((sum, r) => sum + (r.size || 0), 0),
        });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    } catch {
      resolve({ count: 0, totalBytes: 0 });
    }
  });
}

// ============================================================================
// AUDIO PLAYBACK & HELPERS
// ============================================================================

export function stopEngineAudio() {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (pendingAndroidCb) {
    const r = pendingAndroidCb.resolve;
    pendingAndroidCb = null;
    r();
  }
  if (typeof window !== 'undefined' && window.AndroidTTS?.stop) {
    try {
      window.AndroidTTS.stop();
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function playAudioBlob(blob, rate = 1.0) {
  return new Promise((resolve, reject) => {
    stopEngineAudio();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = Math.max(0.65, Math.min(1.5, Number(rate) || 1.0));
    activeAudioEl = audio;
    const cleanup = () => {
      URL.revokeObjectURL(url);
      if (activeAudioEl === audio) activeAudioEl = null;
    };
    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error('Audio-Wiedergabe fehlgeschlagen'));
    };
    audio.play().catch((err) => {
      cleanup();
      reject(err);
    });
  });
}

const playBlob = playAudioBlob;

async function fetchWithRetry(url, options, { retries = 2, timeoutMs = 12000 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 429 || res.status === 402 || res.status === 403 || res.status === 401) {
        // Quota / auth error: immediately cascade downgrade (no pointless retry!)
        const body = await res.text().catch(() => '');
        const e = new Error(`HTTP ${res.status}: ${body.slice(0, 120)}`);
        e.quotaOrAuth = true;
        throw e;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (err?.quotaOrAuth || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('Netzwerkfehler');
}

// ============================================================================
// QUOTA-DOWNGRADE CASCADE PROVIDERS
// ============================================================================

async function synthGeminiTts(text, { apiKey, voiceId = 'Fenrir' }) {
  const chosenVoice = voiceId || 'Fenrir';
  const res = await geminiGenerateContent({
    apiKey,
    model: GEMINI_TTS_MODELS[0],
    fallbackModels: GEMINI_TTS_MODELS.slice(1),
    body: buildGeminiTtsRequestBody(text, { voiceId: chosenVoice }),
    timeoutMs: 15000,
  });
  if (!res.ok || !res.data) {
    throw new Error(res.error || `Gemini TTS HTTP ${res.status}`);
  }
  const part = res.data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new Error('Kein Gemini Audio-Chunk');
  const blob = decodeGeminiAudioBlob(part.inlineData.data, part.inlineData.mimeType || '');
  const tag = res.model?.includes('3.8-flash-lite')
    ? 'Gemini 3.8 Lite TTS'
    : res.model?.includes('3.8')
      ? 'Gemini 3.8 TTS'
      : 'Gemini TTS';
  return { blob, provider: `${tag} (${chosenVoice})` };
}

async function synthGoogleCloudTier(text, { apiKey, lang = 'de-DE', voiceName, tierLabel }) {
  const res = await googleCloudTtsSynthesize({
    apiKey,
    text,
    lang,
    voiceName,
    timeoutMs: 10000,
  });
  if (!res.ok || !res.audioContent) {
    throw new Error(res.error || `Google Cloud TTS HTTP ${res.status}`);
  }
  const bin = atob(res.audioContent);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return { blob: new Blob([arr], { type: 'audio/mpeg' }), provider: `Google Cloud ${tierLabel}` };
}

async function synthElevenLabsTts(text, { apiKey, lang = 'en-GB' }) {
  const voiceId = lang.startsWith('fr')
    ? 'EXAVITQu4vr4xnSDxMaL'
    : lang.startsWith('de')
      ? 'pNInz6obpgDQGcFmaJgB'
      : 'JBFqnCBsd6RMkjVDRZzb';
  const res = await fetchWithRetry(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': normalizeApiKey(apiKey),
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
    },
    { retries: 0, timeoutMs: 11000 }
  );
  return { blob: await res.blob(), provider: 'ElevenLabs Multilingual v2' };
}

async function synthOpenAiTts(text, { apiKey, voice = 'onyx', speed = 1.0 }) {
  const cleanKey = normalizeApiKey(apiKey);
  const safeSpeed = Math.max(0.75, Math.min(1.5, speed));
  let lastErr = null;
  for (const model of ['gpt-4o-mini-tts', 'tts-1']) {
    try {
      const res = await fetchWithRetry(
        'https://api.openai.com/v1/audio/speech',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            voice,
            input: text,
            speed: safeSpeed,
          }),
        },
        { retries: 0, timeoutMs: 11000 }
      );
      return { blob: await res.blob(), provider: `OpenAI ${model} (${voice})` };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('OpenAI TTS fehlgeschlagen');
}

/**
 * Picks the highest-quality free Browser "Natural" voice, strictly prioritizing
 * Microsoft Edge Natural voices (e.g. Conrad / Katja Online Natural for de-DE) & exact language match.
 */
export function pickBestNaturalBrowserVoice(lang = 'de-DE') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const want = String(lang || 'de-DE').toLowerCase().replace('_', '-');
  const prefix = want.slice(0, 2);

  let best = null;
  let bestScore = -1;
  for (const v of voices) {
    const vl = String(v.lang || '').toLowerCase().replace('_', '-');
    if (!vl.startsWith(prefix)) continue;
    let score = 20;
    if (vl === want) score += 45;
    const name = v.name || '';
    if (/online\s*\(natural\)|natural/i.test(name)) score += 90;
    if (/conrad|katja|amala|florian|seraphina/i.test(name) && prefix === 'de') score += 50;
    if (/libby|sonia|ryan|aria|jenny|guy/i.test(name) && prefix === 'en') score += 40;
    if (/denise|henri|eloise|remy|vivienne/i.test(name) && prefix === 'fr') score += 40;
    if (/neural|google/i.test(name)) score += 28;
    if (/espeak|compact/i.test(name)) score -= 25;
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

function speakLocalNativeOrNatural(text, { lang = 'de-DE', rate = 1.0 }) {
  return new Promise((resolve) => {
    // 1. Native Android APK Neural TTS
    if (typeof window !== 'undefined' && window.AndroidTTS) {
      const uid = `ae_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (typeof window.AndroidTTS.speakWithCallback === 'function') {
        const guard = setTimeout(() => {
          if (pendingAndroidCb && pendingAndroidCb.id === uid) {
            pendingAndroidCb = null;
            resolve({ provider: `Android Neural TTS (${lang})` });
          }
        }, Math.max(4000, Math.min(30000, text.length * 115)));
        pendingAndroidCb = {
          id: uid,
          resolve: () => {
            clearTimeout(guard);
            resolve({ provider: `Android Neural TTS (${lang})` });
          },
        };
        try {
          window.AndroidTTS.speakWithCallback(text, lang, Number(rate) || 1.0, uid);
          return;
        } catch {
          clearTimeout(guard);
          pendingAndroidCb = null;
        }
      } else if (typeof window.AndroidTTS.speakWithRate === 'function') {
        window.AndroidTTS.speakWithRate(text, lang, Number(rate) || 1.0);
        setTimeout(() => resolve({ provider: `Android TTS (${lang})` }), Math.max(1800, Math.round((text.length * 68) / rate)));
        return;
      }
    }

    // 2. Browser Natural Voice (Conrad/Katja Online Natural for de-DE, Libby/Denise Natural for EN/FR)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang;
        u.rate = Math.max(0.65, Math.min(1.5, Number(rate) || 1.0));
        const chosen = pickBestNaturalBrowserVoice(lang);
        if (chosen) {
          u.voice = chosen;
          u.lang = chosen.lang || lang;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const shortName = chosen ? chosen.name.replace(/Microsoft\s+/i, '').trim() : lang;
          resolve({ provider: `Natural Browser-TTS (${shortName})` });
        };
        u.onend = finish;
        u.onerror = finish;
        setTimeout(finish, Math.max(4500, text.length * 130));
        window.speechSynthesis.speak(u);
        return;
      } catch {
        // ignore
      }
    }

    setTimeout(() => resolve({ provider: 'Silent Fallback' }), 1500);
  });
}

const inflightPrefetches = new Map();

function pickChirp3VoiceForMeta(voiceMeta, lang = 'de-DE') {
  const resolved = resolveChirp3HdVoice(voiceMeta.id, lang);
  if (!resolved) return null;
  const norm = String(lang || 'de-DE').toLowerCase();
  if (norm.startsWith('fr') && voiceMeta.chirpFr) return voiceMeta.chirpFr;
  if ((norm === 'en-us' || norm === 'en_us') && voiceMeta.chirpEnUs) return voiceMeta.chirpEnUs;
  if (norm.startsWith('en') && voiceMeta.chirpEnGb) return voiceMeta.chirpEnGb;
  if (norm.startsWith('de') && voiceMeta.chirpDe) return voiceMeta.chirpDe;
  return resolved;
}

async function resolveCloudAudioBlob(cleanText, { lang = 'de-DE', rate = 1.0, voiceMeta, settings = {}, trace = [] }) {
  const plainText = stripSsmlToPlainText(cleanText) || cleanText;
  const geminiKey = normalizeApiKey(settings?.geminiApiKey);
  const explicitGoogleTtsKey = normalizeApiKey(settings?.googleTtsApiKey);
  const googleTtsKey = explicitGoogleTtsKey || geminiKey;
  const elevenKey = normalizeApiKey(settings?.elevenlabsApiKey);
  const openaiKey = normalizeApiKey(settings?.openaiApiKey);

  const tryChirp3 = async () => {
    if (!googleTtsKey) return null;
    const chirpVoice = pickChirp3VoiceForMeta(voiceMeta, lang);
    if (!chirpVoice) {
      trace.push(`Chirp 3 HD (${lang}): Sprache nicht unterstützt, übersprungen`);
      return null;
    }
    try {
      const { blob } = await synthGoogleCloudTier(plainText, {
        apiKey: googleTtsKey,
        lang,
        voiceName: chirpVoice,
        tierLabel: 'Chirp 3 HD',
      });
      return { blob, provider: `Google Cloud Chirp 3 HD (${voiceMeta.id})` };
    } catch (err) {
      trace.push(`Chirp 3 HD (${chirpVoice}): ${err.message}`);
      return null;
    }
  };

  const tryGemini38 = async () => {
    if (!geminiKey) return null;
    try {
      return await synthGeminiTts(plainText, { apiKey: geminiKey, voiceId: voiceMeta.id });
    } catch (err) {
      trace.push(`Gemini 3.8 TTS (${voiceMeta.id}): ${err.message}`);
      return null;
    }
  };

  // 2. Primary Studio Tier: Chirp 3 HD (plaintext) / Gemini 3.8 Flash TTS
  if (explicitGoogleTtsKey) {
    const chirpRes = await tryChirp3();
    if (chirpRes) return chirpRes;
    const gemRes = await tryGemini38();
    if (gemRes) return gemRes;
  } else {
    const gemRes = await tryGemini38();
    if (gemRes) return gemRes;
    const chirpRes = await tryChirp3();
    if (chirpRes) return chirpRes;
  }

  // 3. Google Cloud TTS Quota Downgrade (Neural2 -> WaveNet -> Standard, plaintext)
  if (googleTtsKey) {
    const targetLocale = resolveTtsLocale(lang, { settings });
    const langPrefix = targetLocale.slice(0, 2).toLowerCase();
    const baseCloudVoice =
      langPrefix === 'fr'
        ? voiceMeta.cloudFr
        : langPrefix === 'en'
          ? voiceMeta.cloudEn
          : langPrefix === 'de'
            ? voiceMeta.cloudDe
            : null;
    const tiers = baseCloudVoice
      ? [
          { name: baseCloudVoice, label: 'Neural2' },
          { name: baseCloudVoice.replace('Neural2', 'Wavenet'), label: 'WaveNet' },
          { name: baseCloudVoice.replace('Neural2', 'Standard'), label: 'Standard' },
        ]
      : [{ name: '', label: `Cloud (${targetLocale})` }];
    for (const tier of tiers) {
      try {
        return await synthGoogleCloudTier(plainText, {
          apiKey: googleTtsKey,
          lang: targetLocale,
          voiceName: tier.name,
          tierLabel: tier.label,
        });
      } catch (err) {
        trace.push(`Google Cloud ${tier.label}: ${err.message}`);
        if (/401|403|API_KEY|PERMISSION|not enabled/i.test(String(err.message || ''))) {
          break;
        }
      }
    }
  }

  // 4. Paid Secondary Providers: ElevenLabs (eleven_multilingual_v2) & OpenAI (gpt-4o-mini-tts -> tts-1)
  if (elevenKey) {
    try {
      return await synthElevenLabsTts(plainText, { apiKey: elevenKey, lang });
    } catch (err) {
      trace.push(`ElevenLabs: ${err.message}`);
    }
  }

  if (openaiKey) {
    try {
      return await synthOpenAiTts(plainText, { apiKey: openaiKey, voice: voiceMeta.openai, speed: rate });
    } catch (err) {
      trace.push(`OpenAI TTS: ${err.message}`);
    }
  }

  return null;
}

/**
 * Prefetches a sentence into IndexedDB cache without playing it.
 */
export async function prefetchSegmentToCache(
  text,
  { lang = 'de-DE', rate = 1.0, voiceId = getSelectedVoiceId(), lessonId = 'global', blockId = 'seg', settings = {} } = {}
) {
  const clean = stripSsmlToPlainText(text) || String(text || '').trim();
  if (!clean) return false;
  const hasAnyKey = Boolean(
    normalizeApiKey(settings?.googleTtsApiKey) ||
      normalizeApiKey(settings?.geminiApiKey) ||
      normalizeApiKey(settings?.elevenlabsApiKey) ||
      normalizeApiKey(settings?.openaiApiKey)
  );
  if (!hasAnyKey) return false;

  const voiceMeta = getVoiceMeta(voiceId);
  const cacheKey = buildAudioCacheKey({ lessonId, blockId, voice: voiceMeta.id, lang, text: clean });
  if (inflightPrefetches.has(cacheKey)) return inflightPrefetches.get(cacheKey);

  const task = (async () => {
    try {
      const existing = await getCachedAudio(cacheKey);
      if (existing?.blob) return true;
      const cloudRes = await resolveCloudAudioBlob(clean, { lang, rate, voiceMeta, settings, trace: [] });
      if (cloudRes?.blob) {
        await saveCachedAudio({ cacheKey, lessonId, blockId, voice: voiceMeta.id, lang, provider: cloudRes.provider, blob: cloudRes.blob });
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inflightPrefetches.delete(cacheKey);
    }
  })();

  inflightPrefetches.set(cacheKey, task);
  return task;
}

/**
 * Generates (or loads from IndexedDB cache) and plays a single audio segment
 * Cascade: IndexedDB -> Chirp 3 HD / Gemini 3.8 TTS -> Neural2/WaveNet/Standard -> ElevenLabs -> OpenAI -> Android/Natural Browser.
 */
export async function speakSegmentWithCascade(
  text,
  {
    lang = 'de-DE',
    rate = 1.0,
    voiceId = getSelectedVoiceId(),
    lessonId = 'global',
    blockId = 'seg',
    settings = {},
    preferCache = true,
  } = {}
) {
  const clean = stripSsmlToPlainText(text) || String(text || '').trim();
  if (!clean) return { provider: 'empty', fromCache: false, cacheKey: null };

  const routing = settings?.ttsRouting || {};
  const lid = String(lessonId || '');
  const scopeStandard =
    Boolean(settings?.forceStandardTts) ||
    (lid.startsWith('podcast') && routing.podcast === 'standard') ||
    (lid.startsWith('reader') && routing.reader === 'standard');

  if (scopeStandard) {
    const localRes = await speakLocalNativeOrNatural(clean, { lang, rate });
    return { provider: `${localRes.provider} (Standard)`, fromCache: false, usedCloud: false, fallbackReason: '', cacheKey: null, trace: ['Standard-Stimme per Einstellung gewählt'] };
  }

  const voiceMeta = getVoiceMeta(voiceId);
  const cacheKey = buildAudioCacheKey({ lessonId, blockId, voice: voiceMeta.id, lang, text: clean });

  // 1. Check IndexedDB Cache first!
  if (preferCache) {
    const cached = await getCachedAudio(cacheKey);
    if (cached?.blob) {
      try {
        await playBlob(cached.blob, rate);
        return { provider: `${cached.provider} (Cache)`, fromCache: true, usedCloud: true, fallbackReason: '', cacheKey, trace: [] };
      } catch {
        // fall through if blob playback fails
      }
    }
  }

  const trace = [];
  const cloudRes = await resolveCloudAudioBlob(clean, { lang, rate, voiceMeta, settings, trace });
  if (cloudRes?.blob) {
    await saveCachedAudio({ cacheKey, lessonId, blockId, voice: voiceMeta.id, lang, provider: cloudRes.provider, blob: cloudRes.blob });
    await playBlob(cloudRes.blob, rate);
    return { provider: cloudRes.provider, fromCache: false, usedCloud: true, fallbackReason: '', cacheKey, trace };
  }

  // 5. Free Android Neural TTS / Natural Browser Voice (Conrad/Katja Online Natural)
  const localRes = await speakLocalNativeOrNatural(clean, { lang, rate });
  const fallbackReason = trace[0] || '';
  return { provider: localRes.provider, fromCache: false, usedCloud: false, fallbackReason, cacheKey, trace };
}

/**
 * Splits a longer uncached passage into clean sentences for smooth sentence-by-sentence streaming.
 */
export function splitIntoStreamSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Streams a multi-sentence text block sentence-by-sentence with i+1 lookahead prefetch and exponential backoff.
 */
export async function streamTextBySentences(
  text,
  { lang = 'en-GB', rate = 0.95, voiceId = getSelectedVoiceId(), lessonId = 'global', blockId = 'page', settings = {}, onSentenceStart, shouldContinue } = {}
) {
  const sentences = splitIntoStreamSentences(text);
  const backoffDelays = [300, 750];

  for (let i = 0; i < sentences.length; i++) {
    if (shouldContinue && !shouldContinue()) break;
    onSentenceStart?.(i, sentences.length, sentences[i]);

    // Prefetch next sentence (i+1) silently while speaking sentence i
    if (i + 1 < sentences.length) {
      prefetchSegmentToCache(sentences[i + 1], {
        lang,
        rate,
        voiceId,
        lessonId,
        blockId: `${blockId}_s${i + 1}`,
        settings,
      }).catch(() => {});
    }

    let attempt = 0;
    while (attempt <= backoffDelays.length) {
      try {
        await speakSegmentWithCascade(sentences[i], {
          lang,
          rate,
          voiceId,
          lessonId,
          blockId: `${blockId}_s${i}`,
          settings,
        });
        break;
      } catch (err) {
        if (err?.quotaOrAuth || attempt >= backoffDelays.length || (shouldContinue && !shouldContinue())) {
          break;
        }
        await new Promise((r) => setTimeout(r, backoffDelays[attempt]));
        attempt++;
      }
    }
  }
}
