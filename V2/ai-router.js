/**
 * ai-router.js — Multi-Modell Fallback-Architektur für Oxford 5000 Vokabeltrainer
 *
 * Automatische Fehlererkennung (HTTP 429, 402, 503, Timeouts, Quota-/Billing-Fehler)
 * und nahtloser Fallback für:
 *  1. TTS (Sprachausgabe): ElevenLabs / Gemini TTS / OpenAI TTS -> Downgrade -> Browser Web Speech API
 *  2. Bild-Verbildlichung: Pollinations -> Gemini/Imagen & OpenAI Downgrade -> LLM SVG-Zeichner -> Offline Symbol-Szene
 *  3. Text- & Eselsbrücken: Premium LLM -> Leichteres Modell -> Lokale vocab.json Eselsbrücke
 */

import {
  geminiGenerateContent,
  GEMINI_TEXT_MODELS,
  GEMINI_TTS_MODELS,
  decodeGeminiAudioBlob,
  buildGeminiTtsRequestBody,
  googleCloudTtsSynthesize,
  resolveChirp3HdVoice,
} from './gemini-client.js';
import { getSelectedVoiceId } from './audio-engine.js';
import { getLanguageMeta, resolveTtsLocale } from './languages/registry.js';

const DEFAULT_TIMEOUT_MS = 14000;

export class FallbackableError extends Error {
  constructor(message, { status = null, provider = 'unknown', reason = 'error' } = {}) {
    super(message);
    this.name = 'FallbackableError';
    this.status = status;
    this.provider = provider;
    this.reason = reason;
  }
}

/**
 * Erkennt HTTP 429, 402, 503, Timeouts, Quota- und Netzwerkfehler zuverlässig.
 */
export function isFallbackableStatus(status, bodyText = '') {
  if ([401, 402, 403, 404, 408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  return /quota|rate.?limit|exceeded|insufficient|billing|overloaded|unavailable|timeout/i.test(
    bodyText
  );
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new FallbackableError('Timeout überschritten', { reason: 'timeout' });
    }
    throw new FallbackableError(err.message || 'Netzwerkfehler', { reason: 'network' });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Baut einen textfreien, bildhaften Prompt (insbesondere für abstrakte Wörter).
 */
export function buildVisualPrompt(vocab) {
  const noText =
    'strictly no text, no letters, no words, no watermark, expressive editorial illustration, memorable visual metaphor';
  if (vocab.imagePrompt && vocab.imagePrompt.trim().length > 12) {
    return /no text/i.test(vocab.imagePrompt)
      ? vocab.imagePrompt.trim()
      : `${vocab.imagePrompt.trim()}, ${noText}`;
  }
  return `A vivid symbolic storytelling scene illustrating "${vocab.word}" (${vocab.translation}) using a concrete physical metaphor inspired by "${vocab.example || vocab.translation}", ${noText}`;
}

// ============================================================================
// 1. TTS (SPRACHAUSGABE) FALLBACK-KETTE
// ============================================================================

let currentAudioEl = null;

export function stopAllAudio() {
  if (currentAudioEl) {
    try {
      currentAudioEl.pause();
      currentAudioEl.src = '';
    } catch {
      // ignore
    }
    currentAudioEl = null;
  }
  if (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.stop === 'function') {
    try {
      window.AndroidTTS.stop();
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function playAudioUrl(url, { rate = 1.0, revokeAfter = false } = {}) {
  return new Promise((resolve, reject) => {
    stopAllAudio();
    const audio = new Audio(url);
    audio.volume = 1.0;
    audio.preservesPitch = true;
    audio.playbackRate = Math.max(0.7, Math.min(1.25, Number(rate) || 1.0));
    currentAudioEl = audio;
    const cleanup = () => {
      if (revokeAfter) URL.revokeObjectURL(url);
      if (currentAudioEl === audio) currentAudioEl = null;
    };
    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new FallbackableError('Audio-Wiedergabe fehlgeschlagen', { reason: 'playback' }));
    };
    audio.play().catch((err) => {
      cleanup();
      reject(new FallbackableError(err.message, { reason: 'autoplay' }));
    });
  });
}

function playBlobUrl(blob, rate = 1.0) {
  const url = URL.createObjectURL(blob);
  return playAudioUrl(url, { rate, revokeAfter: true });
}

function pcmBase64ToWavBlob(base64Pcm, sampleRate = 24000) {
  const binary = atob(base64Pcm);
  const pcmBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) pcmBytes[i] = binary.charCodeAt(i);

  const wavHeader = new ArrayBuffer(44);
  const view = new DataView(wavHeader);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.length, true);

  return new Blob([wavHeader, pcmBytes], { type: 'audio/wav' });
}

async function speakElevenLabs(text, apiKey, speechLang) {
  const voiceId = speechLang === 'en-GB' ? 'JBFqnCBsd6RMkjVDRZzb' : 'EXAVITQu4vr4xnSDxMaL';
  const res = await fetchWithTimeout(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey.trim(),
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: 'eleven_turbo_v2_5',
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
    },
    10000
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new FallbackableError(`ElevenLabs HTTP ${res.status}`, {
      status: res.status,
      provider: 'ElevenLabs',
      reason: isFallbackableStatus(res.status, errText) ? 'quota_or_limit' : 'api_error',
    });
  }
  const blob = await res.blob();
  await playBlobUrl(blob);
  return 'Audio via ElevenLabs';
}

async function speakOpenAI(text, apiKey, model = 'tts-1') {
  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/audio/speech',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        voice: 'alloy',
        input: text,
      }),
    },
    10000
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new FallbackableError(`OpenAI TTS (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: `OpenAI ${model}`,
      reason: isFallbackableStatus(res.status, errText) ? 'quota_or_limit' : 'api_error',
    });
  }
  const blob = await res.blob();
  await playBlobUrl(blob);
  return `Audio via OpenAI (${model})`;
}

async function speakGeminiTts(text, apiKey, model = GEMINI_TTS_MODELS[0]) {
  const voiceName = getSelectedVoiceId() || 'Fenrir';
  const fallbacks = GEMINI_TTS_MODELS.filter((m) => m !== model);
  const res = await geminiGenerateContent({
    apiKey,
    model,
    fallbackModels: fallbacks,
    body: buildGeminiTtsRequestBody(text, { voiceId: voiceName }),
    timeoutMs: 14000,
  });
  if (!res.ok || !res.data) {
    throw new FallbackableError(`Gemini TTS (${model}) HTTP ${res.status}: ${res.error || ''}`, {
      status: res.status,
      provider: `Gemini ${model}`,
      reason: isFallbackableStatus(res.status, res.error || '') ? 'quota_or_limit' : 'api_error',
    });
  }
  const part = res.data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) {
    throw new FallbackableError('Kein Audio-Chunk von Gemini erhalten', { provider: model });
  }
  const blob = decodeGeminiAudioBlob(part.inlineData.data, part.inlineData.mimeType || '');
  await playBlobUrl(blob);
  const tag = res.model?.includes('3.8-flash-lite')
    ? 'Gemini 3.8 Lite TTS'
    : res.model?.includes('3.8')
      ? 'Gemini 3.8 TTS'
      : 'Gemini TTS';
  return `Audio via ${tag} (${voiceName})`;
}

async function speakGoogleCloudChirp3(text, apiKey, lang = 'en-GB', voiceId = getSelectedVoiceId() || 'Fenrir') {
  const chirpVoice = resolveChirp3HdVoice(voiceId, lang);
  if (!chirpVoice) {
    throw new FallbackableError(`Google Cloud Chirp 3 HD unterstützt Sprache ${lang} nicht`, {
      status: 0,
      provider: 'Chirp 3 HD',
      reason: 'unsupported_lang',
    });
  }
  const res = await googleCloudTtsSynthesize({
    apiKey,
    text,
    lang,
    voiceName: chirpVoice,
    timeoutMs: 11000,
  });
  if (!res.ok || !res.audioContent) {
    throw new FallbackableError(`Google Cloud Chirp 3 HD HTTP ${res.status}: ${res.error || ''}`, {
      status: res.status,
      provider: chirpVoice,
      reason: isFallbackableStatus(res.status, res.error || '') ? 'quota_or_limit' : 'api_error',
    });
  }
  const bin = atob(res.audioContent);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'audio/mpeg' });
  await playBlobUrl(blob);
  return `Audio via Google Cloud Chirp 3 HD (${voiceId})`;
}

const dictionaryAudioCache = new Map();

/**
 * Stufe 2a (kostenlos, ohne API-Key): Authentische Muttersprachler-MP3 aus dem
 * Free Dictionary API (Wiktionary/Oxford/Cambridge Aufnahmen) für englische Einzelwörter.
 */
async function speakDictionaryAudio(text, speechLang = 'en-GB', rate = 0.95) {
  const clean = String(text || '').trim();
  const safeLang = resolveTtsLocale(speechLang);
  if (!safeLang.toLowerCase().startsWith('en')) {
    throw new FallbackableError('Wörterbuch-MP3 nur für Englisch verfügbar', {
      provider: 'DictionaryAPI',
      reason: 'unsupported_lang',
    });
  }
  // Nur für einzelne englische Wörter geeignet (Beispielsätze gehen an Online-TTS)
  if (!/^[a-zA-Z][a-zA-Z'-]{0,32}$/.test(clean)) {
    throw new FallbackableError('Kein Einzelwort für Wörterbuch-Audio', { reason: 'not_single_word' });
  }
  const enVariant = safeLang === 'en-US' ? 'en-US' : 'en-GB';
  const cacheKey = `${enVariant}::${clean.toLowerCase()}`;
  let audioUrl = dictionaryAudioCache.get(cacheKey);

  if (audioUrl === undefined) {
    const res = await fetchWithTimeout(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`,
      {},
      4500
    );
    if (!res.ok) {
      dictionaryAudioCache.set(cacheKey, null);
      throw new FallbackableError(`Dictionary API HTTP ${res.status}`, {
        status: res.status,
        provider: 'DictionaryAPI',
        reason: 'not_found',
      });
    }
    const entries = await res.json();
    const candidates = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      for (const ph of entry?.phonetics || []) {
        if (ph?.audio && /^https?:\/\//i.test(ph.audio)) {
          candidates.push(ph.audio);
        }
      }
    }
    const wantUk = enVariant === 'en-GB';
    const picked =
      candidates.find((u) => (wantUk ? /-uk\.mp3|\/uk\//i.test(u) : /-us\.mp3|\/us\//i.test(u))) ||
      candidates.find((u) => /-(uk|us|en)\.mp3/i.test(u)) ||
      candidates[0] ||
      null;
    dictionaryAudioCache.set(cacheKey, picked);
    audioUrl = picked;
  }

  if (!audioUrl) {
    throw new FallbackableError('Keine Studio-Aufnahme im Wörterbuch gefunden', {
      provider: 'DictionaryAPI',
      reason: 'no_audio',
    });
  }

  await playAudioUrl(audioUrl, { rate });
  return `Audio via Wörterbuch-MP3 (${enVariant})`;
}

/**
 * Stufe 2b (kostenlos, ohne API-Key): Online-TTS über lokalen /api/tts Proxy
 * für Wörter UND volle Beispielsätze in der jeweiligen Zielsprache.
 */
async function speakFreeOnlineEnglishTts(text, speechLang = 'en-GB', rate = 0.95) {
  const safeLang = resolveTtsLocale(speechLang);
  const url = `/api/tts?lang=${encodeURIComponent(safeLang)}&text=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, {}, 7000);
  if (!res.ok) {
    throw new FallbackableError(`Online-TTS HTTP ${res.status}`, {
      status: res.status,
      provider: 'Online-TTS',
      reason: isFallbackableStatus(res.status) ? 'quota_or_limit' : 'api_error',
    });
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('audio')) {
    throw new FallbackableError('Kein Audio-Stream erhalten', {
      provider: 'Online-TTS',
      reason: 'invalid_content_type',
    });
  }
  const blob = await res.blob();
  if (blob.size < 128) {
    throw new FallbackableError('Audio-Datei zu klein', {
      provider: 'Online-TTS',
      reason: 'empty_audio',
    });
  }
  await playBlobUrl(blob, rate);
  return `Audio via Online-TTS (${safeLang})`;
}

function loadSpeechVoices(timeoutMs = 700) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve([]);
      return;
    }
    const existing = window.speechSynthesis.getVoices();
    if (existing && existing.length > 0) {
      resolve(existing);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.speechSynthesis.removeEventListener?.('voiceschanged', onVoices);
      resolve(window.speechSynthesis.getVoices() || []);
    };
    const onVoices = () => finish();
    window.speechSynthesis.addEventListener?.('voiceschanged', onVoices);
    setTimeout(finish, timeoutMs);
  });
}

function scoreVoiceForLang(voice, targetLang) {
  const normLang = (voice.lang || '').toLowerCase().replace('_', '-');
  const normTarget = String(targetLang || 'en-gb').toLowerCase().replace('_', '-');
  const prefix = normTarget.split('-')[0];
  if (!normLang.startsWith(prefix)) return -1;
  let score = 10;
  if (normLang === normTarget) score += 40;
  else if (normLang.startsWith(`${prefix}-`)) score += 20;

  const name = voice.name || '';
  if (/natural|neural|online/i.test(name)) score += 35;
  if (/google/i.test(name)) score += 25;
  if (/libby|sonia|ryan|aria|guy|jenny|daniel|serena|samantha|ava|allison|kate|oliver|denise|henri|conrad|katja/i.test(name)) {
    score += 20;
  }
  if (/desktop|espeak|compact/i.test(name)) score -= 12;
  return score;
}

export async function getBrowserVoicesForLang(targetLang = 'en-GB') {
  const voices = await loadSpeechVoices(600);
  const resolved = resolveTtsLocale(targetLang).toLowerCase();
  const prefix = resolved.split('-')[0];
  return voices
    .filter((v) => (v.lang || '').toLowerCase().replace('_', '-').startsWith(prefix))
    .sort((a, b) => scoreVoiceForLang(b, resolved) - scoreVoiceForLang(a, resolved));
}

export async function getEnglishBrowserVoices(targetLang = 'en-GB') {
  return getBrowserVoicesForLang(targetLang);
}

export async function speakBrowserFallback(
  text,
  { lang = 'en-GB', rate = 0.95, preferredVoiceName = '' } = {}
) {
  stopAllAudio();
  const safeLang = resolveTtsLocale(lang);
  if (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
    try {
      window.AndroidTTS.speak(String(text || ''), safeLang);
      return `Audio via Android-TTS (${safeLang})`;
    } catch {
      // fall through to Web Speech API
    }
  }
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return 'Audio nicht unterstützt';
  }

  const matchedVoices = await getBrowserVoicesForLang(safeLang);

  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    // Strikt auf Zielsprache setzen — niemals stillschweigend die UI-Sprache übernehmen
    utterance.lang = safeLang;
    utterance.rate = Math.max(0.65, Math.min(1.3, Number(rate) || 0.95));
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    let chosenVoice = null;
    if (preferredVoiceName) {
      chosenVoice = matchedVoices.find((v) => v.name === preferredVoiceName) || null;
    }
    if (!chosenVoice && matchedVoices.length > 0) {
      chosenVoice = matchedVoices[0];
    }

    if (chosenVoice) {
      utterance.voice = chosenVoice;
      utterance.lang = chosenVoice.lang || safeLang;
    }

    const shortVoice = chosenVoice
      ? chosenVoice.name.replace(/Microsoft\s+|\s+Online\s*\(Natural\)|\s+-\s+(English|German|French|Spanish|Italian).*$/gi, '').trim()
      : `${safeLang} Standard`;
    const badgeLabel = chosenVoice
      ? `Audio via Browser-TTS (${shortVoice}, ${chosenVoice.lang})`
      : `Audio via Browser-TTS (${safeLang} — keine lokale Stimme)`;

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve(badgeLabel);
    };
    utterance.onend = done;
    utterance.onerror = done;
    // Sicherheits-Timeout, falls der Browser onend bei langen Texten verschluckt
    setTimeout(done, 12000);

    window.speechSynthesis.speak(utterance);
  });
}

/**
 * Zentrale TTS-Routing-Funktion mit 3-Stufen-Fallback + Test-Simulation.
 * Unterstützt beliebige Zielsprachen über resolveTtsLocale().
 */
export async function routeTTS(text, settings = {}) {
  const trace = [];
  const sim = settings.simulateFailure || 'none'; // 'none' | 'stage1' | 'stage1_2' | 'all_offline'
  const lang = resolveTtsLocale(settings.speechLang || 'en-GB', { settings });
  const rate = Number(settings.speechRate) || 0.95;

  // Stufe 1: Premium KI-TTS (Google Chirp 3 HD -> ElevenLabs -> Gemini 3.8 TTS -> OpenAI gpt-4o-mini-tts)
  if (settings.forceStandardTts) {
    trace.push('Stufe 1 übersprungen: Standard-Stimme per Einstellung aktiv');
  } else if (sim === 'stage1' || sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 1 (Premium KI-TTS): Simulierter HTTP 429 Quota-Fehler → Downgrade');
  } else {
    if (settings.googleTtsApiKey?.trim()) {
      try {
        const badge = await speakGoogleCloudChirp3(text, settings.googleTtsApiKey, lang);
        trace.push(`Google Cloud Chirp 3 HD (${lang}): OK`);
        return { badge, stage: 1, trace };
      } catch (err) {
        trace.push(`Google Cloud Chirp 3 HD fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.elevenlabsApiKey?.trim()) {
      try {
        const badge = await speakElevenLabs(text, settings.elevenlabsApiKey, lang);
        trace.push(`ElevenLabs (${lang}): OK`);
        return { badge, stage: 1, trace };
      } catch (err) {
        trace.push(`ElevenLabs fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.geminiApiKey?.trim()) {
      try {
        const badge = await speakGeminiTts(text, settings.geminiApiKey, GEMINI_TTS_MODELS[0]);
        trace.push('Gemini 3.8 Flash TTS: OK');
        return { badge, stage: 1, trace };
      } catch (err) {
        trace.push(`Gemini 3.8 Flash TTS fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.openaiApiKey?.trim()) {
      try {
        const badge = await speakOpenAI(text, settings.openaiApiKey, 'gpt-4o-mini-tts');
        trace.push('OpenAI gpt-4o-mini-tts: OK');
        return { badge, stage: 1, trace };
      } catch (err) {
        trace.push(`OpenAI gpt-4o-mini-tts fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  // Stufe 2: Modell-Downgrade & kostenlose Audio-Endpunkte (ohne API-Key)
  if (sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 2 (Downgrade & Online-TTS): Simulierter HTTP 503 → Browser-Fallback');
  } else {
    if (settings.geminiApiKey?.trim()) {
      try {
        const badge = await speakGeminiTts(
          text,
          settings.geminiApiKey,
          GEMINI_TTS_MODELS[1]
        );
        trace.push('Gemini 3.8 Flash-Lite TTS: OK');
        return { badge, stage: 2, trace };
      } catch (err) {
        trace.push(`Gemini 3.8 Flash-Lite TTS fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.openaiApiKey?.trim()) {
      try {
        const badge = await speakOpenAI(text, settings.openaiApiKey, 'tts-1');
        trace.push('OpenAI tts-1: OK');
        return { badge, stage: 2, trace };
      } catch (err) {
        trace.push(`OpenAI tts-1 fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    // Stufe 2a: Englische Wörterbuch-Studio-Aufnahme (nur für en-GB / en-US Einzelwörter)
    if (lang.toLowerCase().startsWith('en')) {
      try {
        const badge = await speakDictionaryAudio(text, lang, rate);
        trace.push(`Wörterbuch-Studio-MP3 (${lang}): OK`);
        return { badge, stage: 2, trace };
      } catch (err) {
        if (err.reason !== 'not_single_word') {
          trace.push(`Wörterbuch-Audio übersprungen (${err.status || err.reason})`);
        }
      }
    }
    // Stufe 2b: Kostenloses Online-TTS (Wörter & ganze Beispielsätze in Zielsprache)
    try {
      const badge = await speakFreeOnlineEnglishTts(text, lang, rate);
      trace.push(`Online-TTS (${lang}): OK`);
      return { badge, stage: 2, trace };
    } catch (err) {
      trace.push(`Online-TTS fehlgeschlagen (${err.status || err.reason})`);
    }
  }

  // Stufe 3: Unzerstörbarer Offline-Fallback (Browser Web Speech API in Zielsprache)
  const badge = await speakBrowserFallback(text, {
    lang,
    rate,
    preferredVoiceName: settings.preferredVoiceName || '',
  });
  trace.push(`Browser Web Speech API (${lang}): OK`);
  return { badge, stage: 3, trace };
}

// ============================================================================
// 2. BILD-GENERIERUNG & VERBILDLICHUNG FALLBACK-KETTE (4 STUFEN)
// ============================================================================

function preloadImageUrl(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        img.src = '';
        reject(new FallbackableError('Bild-Timeout', { reason: 'timeout' }));
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(url);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new FallbackableError('Bild konnte nicht geladen werden', { status: 503, reason: 'load_error' }));
      }
    };
    img.src = url;
  });
}

async function generateGeminiImage(prompt, apiKey, model) {
  const res = await geminiGenerateContent({
    apiKey,
    model,
    body: {
      contents: [{ role: 'user', parts: [{ text: `Create a memorable visual mnemonic illustration. ${prompt}` }] }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9' },
      },
    },
    timeoutMs: 18000,
  });
  if (!res.ok || !res.data) {
    throw new FallbackableError(`Gemini Image (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
      reason: isFallbackableStatus(res.status, res.error || '') ? 'quota_or_limit' : 'api_error',
    });
  }
  const part = res.data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new FallbackableError(`Kein Bild von ${model}`, { provider: model });
  return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
}

async function generateOpenAIImage(prompt, apiKey, model = 'gpt-image-1') {
  const body =
    model === 'dall-e-2'
      ? { model, prompt: prompt.slice(0, 950), size: '512x512', response_format: 'b64_json' }
      : model === 'dall-e-3'
        ? { model, prompt, size: '1024x1024', response_format: 'b64_json' }
        : { model, prompt, size: '1024x1024' };

  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/images/generations',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    20000
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new FallbackableError(`OpenAI (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
      reason: isFallbackableStatus(res.status, errText) ? 'quota_or_limit' : 'api_error',
    });
  }
  const data = await res.json();
  const item = data?.data?.[0];
  if (item?.b64_json) return `data:image/png;base64,${item.b64_json}`;
  if (item?.url) return item.url;
  throw new FallbackableError(`Keine Bilddaten von ${model}`, { provider: model });
}

function sanitizeSvgMarkup(rawText) {
  const match = rawText.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0];
  // Entferne potentiell unsichere Skripte oder Event-Handler
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/javascript:/gi, '');
  if (!/xmlns=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

async function generateSvgViaClaude(vocab, prompt, apiKey, model) {
  const langLabel = getLanguageMeta(vocab?.language || 'en').nameDe;
  const res = await fetchWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1800,
        messages: [
          {
            role: 'user',
            content: `Draw a clean, colorful, flat editorial SVG illustration (viewBox="0 0 768 432") as a visual mnemonic for the ${langLabel} vocabulary "${vocab.word}" (${vocab.translation}). Visual scene: ${prompt}. Use rich gradients and recognizable geometric/organic shapes. NO text or letters inside the SVG. Return ONLY raw <svg>...</svg> markup.`,
          },
        ],
      }),
    },
    18000
  );
  if (!res.ok) {
    throw new FallbackableError(`Claude SVG (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const data = await res.json();
  const text = data?.content?.map((c) => c.text || '').join('\n') || '';
  const svg = sanitizeSvgMarkup(text);
  if (!svg) throw new FallbackableError('Ungültiges SVG von Claude', { provider: model });
  return svg;
}

async function generateSvgViaOpenAI(vocab, prompt, apiKey, model = 'gpt-4o-mini') {
  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: `Create a colorful, modern editorial SVG illustration (viewBox="0 0 768 432") for the vocabulary word "${vocab.word}" (${vocab.translation}). Scene: ${prompt}. Strictly NO text or letters inside the SVG. Output ONLY valid <svg>...</svg>.`,
          },
        ],
      }),
    },
    16000
  );
  if (!res.ok) {
    throw new FallbackableError(`OpenAI SVG (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  const svg = sanitizeSvgMarkup(text);
  if (!svg) throw new FallbackableError('Ungültiges SVG von OpenAI', { provider: model });
  return svg;
}

async function generateSvgViaGemini(vocab, prompt, apiKey, model = GEMINI_TEXT_MODELS[0]) {
  const langLabel = getLanguageMeta(vocab?.language || 'en').nameDe;
  const res = await geminiGenerateContent({
    apiKey,
    model,
    fallbackModels: GEMINI_TEXT_MODELS.filter((m) => m !== model),
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Create a vivid, artistic flat SVG illustration (viewBox="0 0 768 432") for the ${langLabel} vocabulary "${vocab.word}" (${vocab.translation}). Scene: ${prompt}. Strictly NO text or letters inside the SVG. Return ONLY raw <svg>...</svg>.`,
            },
          ],
        },
      ],
    },
    timeoutMs: 16000,
  });
  if (!res.ok) {
    throw new FallbackableError(`Gemini SVG (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const svg = sanitizeSvgMarkup(res.text || '');
  if (!svg) throw new FallbackableError('Ungültiges SVG von Gemini', { provider: model });
  return svg;
}

/**
 * Stufe 4: Lokaler Offline Emoji-/Symbol-Szenario-Generator aus dem imagePrompt.
 * Analysiert den konkreten Bild-Prompt und baut eine mehrschichtige, thematisch passende SVG-Szene.
 */
export function buildStaticSymbolScene(vocab, prompt) {
  const text = `${prompt} ${vocab.word} ${vocab.translation} ${vocab.mnemonic || ''}`.toLowerCase();

  const keywordVisuals = [
    { re: /chain|prison|break|snap|abolish|dove|free|liberat/, emojis: ['⛓️‍💥', '✨', '🕊️'], palette: ['#0f172a', '#e11d48', '#fbbf24'] },
    { re: /hourglass|clock|time|schedule|domino|inevitable|watch|deadline|delay|postpone/, emojis: ['⏳', '🎲', '🌅'], palette: ['#1e1b4b', '#7c3aed', '#f59e0b'] },
    { re: /train|journey|compass|suitcase|travel|mountain|path|bridge|route|expedition/, emojis: ['🚂', '🧭', '🏔️'], palette: ['#0c4a6e', '#0284c7', '#f59e0b'] },
    { re: /lighthouse|ocean|wave|boat|ship|sea|fluctuate|sail|harbour|anchor/, emojis: ['🌊', '🗼', '⛵'], palette: ['#0f172a', '#0284c7', '#38bdf8'] },
    { re: /magnifying|scrutiny|detective|fox|curious|loupe|diamond|inspect|clue/, emojis: ['🔍', '⌚', '💡'], palette: ['#18181b', '#4f46e5', '#fbbf24'] },
    { re: /bamboo|tree|garden|sprout|flower|blossom|nature|resilient|forest|leaf/, emojis: ['🎋', '🌿', '🌼'], palette: ['#064e3b', '#10b981', '#fde047'] },
    { re: /umbrella|rain|storm|cloud|weather|deteriorate|thunder|lightning/, emojis: ['☔', '🌧️', '🌈'], palette: ['#1e293b', '#475569', '#38bdf8'] },
    { re: /cat|bird|animal|butterfly|owl|horse|dog|wolf|eagle/, emojis: ['🦊', '🦋', '🌿'], palette: ['#431407', '#ea580c', '#fde68a'] },
    { re: /ladder|moon|star|climb|summit|ambitious|achieve|flag|telescope|space/, emojis: ['🪜', '🌙', '✨'], palette: ['#1e1b4b', '#4338ca', '#facc15'] },
    { re: /scale|balance|compare|apple|fruit|food|chef|kitchen|harvest|bread/, emojis: ['⚖️', '🍎', '🍊'], palette: ['#451a03', '#d97706', '#fef08a'] },
    { re: /puzzle|coherent|gear|spark|trigger|machine|key|lightbulb|blueprint|invent/, emojis: ['🧩', '⚙️', '💡'], palette: ['#312e81', '#6366f1', '#f472b6'] },
    { re: /microphone|music|theater|spotlight|vivid|paint|brush|pen|violin|stage/, emojis: ['🎙️', '🎨', '✨'], palette: ['#4c0519', '#db2777', '#fbbf24'] },
    { re: /coffee|city|market|crowd|street|house|fence|village|cafe|lantern/, emojis: ['🏙️', '☕', '🏮'], palette: ['#0f172a', '#0d9488', '#fb923c'] },
    { re: /coin|gold|bank|vault|budget|economy|wealth|treasur|invest|chart/, emojis: ['💰', '📈', '🏛️'], palette: ['#1c1917', '#b45309', '#facc15'] },
    { re: /book|library|scroll|diploma|study|research|lab|microscope|flask|atom/, emojis: ['📚', '🔬', '🧪'], palette: ['#172554', '#2563eb', '#38bdf8'] },
    { re: /shield|armor|sword|castle|wall|fortress|guard|protect|rescue/, emojis: ['🛡️', '🏰', '⚔️'], palette: ['#1e293b', '#334155', '#f59e0b'] },
    { re: /heart|hug|handshake|friend|trust|empathy|kind|warm|candle/, emojis: ['🤝', '🕯️', '💛'], palette: ['#4c0519', '#e11d48', '#fde047'] },
  ];

  const matched = keywordVisuals.find((k) => k.re.test(text)) || {
    emojis: ['🧠', '✨', '🎯'],
    palette: ['#1e1b4b', '#4f46e5', '#34d399'],
  };

  const [bg1, bg2, accent] = matched.palette;
  const [e1, e2, e3] = matched.emojis;
  const excerpt = (vocab.imagePrompt || vocab.mnemonic || vocab.translation)
    .replace(/strictly no text.*/i, '')
    .replace(/no text.*/i, '')
    .trim()
    .slice(0, 88);

  const safeExcerpt = excerpt.replace(/[<>&"']/g, '');

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 768 432" width="768" height="432">
      <defs>
        <linearGradient id="gBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${bg1}" />
          <stop offset="100%" stop-color="${bg2}" />
        </linearGradient>
        <radialGradient id="gGlow" cx="50%" cy="42%" r="48%">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.35" />
          <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="768" height="432" fill="url(#gBg)" />
      <rect width="768" height="432" fill="url(#gGlow)" />
      <circle cx="140" cy="95" r="78" fill="#ffffff" opacity="0.06" />
      <circle cx="645" cy="340" r="125" fill="${accent}" opacity="0.12" />
      <path d="M0 345 Q 200 295 390 340 T 768 320 L 768 432 L 0 432 Z" fill="#000000" opacity="0.22" />
      <g transform="translate(384, 185)" text-anchor="middle">
        <circle cx="-135" cy="18" r="52" fill="#ffffff" opacity="0.12" />
        <circle cx="0" cy="-10" r="70" fill="#ffffff" opacity="0.18" stroke="${accent}" stroke-opacity="0.55" stroke-width="2.5" />
        <circle cx="135" cy="18" r="52" fill="#ffffff" opacity="0.12" />
        <text x="-135" y="34" font-size="46">${e1}</text>
        <text x="0" y="14" font-size="68">${e2}</text>
        <text x="135" y="34" font-size="46">${e3}</text>
      </g>
      <rect x="64" y="334" width="640" height="58" rx="16" fill="#000000" opacity="0.34" />
      <text x="384" y="369" text-anchor="middle" fill="#ffffff" opacity="0.92" font-family="system-ui, sans-serif" font-size="14" font-weight="600">${safeExcerpt}${excerpt.length >= 88 ? '…' : ''}</text>
    </svg>
  `.trim();

  return {
    type: 'svg',
    svg,
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    badge: 'Bild via Offline-Symbol-Szene',
    stage: 4,
  };
}

/**
 * Zentrale Bild-Routing-Funktion mit 4-Stufen-Fallback + Test-Simulation.
 */
export async function routeImage(vocab, settings = {}, { seed = null } = {}) {
  const prompt = buildVisualPrompt(vocab);
  const effectiveSeed = seed || Math.floor(Math.random() * 999999) + 1;
  const trace = [];
  const sim = settings.simulateFailure || 'none'; // 'none' | 'stage1' | 'stage1_2' | 'all_offline'

  // Stufe 1: Kostenlose Pollinations.ai Bild-API (ohne Key-Zwang)
  if (sim === 'stage1' || sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 1 (Pollinations.ai): Simulierter HTTP 429 → weiter zu Stufe 2');
  } else {
    const encoded = encodeURIComponent(prompt);
    const pollinationsUrls = [
      `https://image.pollinations.ai/prompt/${encoded}?width=768&height=432&seed=${effectiveSeed}&nologo=true&model=flux`,
      `https://gen.pollinations.ai/image/${encoded}?width=768&height=432&seed=${effectiveSeed}&nologo=true&model=flux`,
    ];
    for (let i = 0; i < pollinationsUrls.length; i++) {
      try {
        const loadedUrl = await preloadImageUrl(pollinationsUrls[i], 14000);
        trace.push(`Pollinations.ai (Endpunkt ${i + 1}): OK`);
        return {
          type: 'image',
          url: loadedUrl,
          prompt,
          seed: effectiveSeed,
          badge: 'Bild via Pollinations',
          endpoint: i === 0 ? 'https://image.pollinations.ai/prompt/...' : 'https://gen.pollinations.ai/image/...',
          model: 'flux (Pollinations.ai)',
          stage: 1,
          trace,
        };
      } catch (err) {
        trace.push(`Pollinations Endpunkt ${i + 1} fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  // Stufe 2: KI-Bild-APIs mit Key & Modell-Downgrade (Gemini/Imagen -> OpenAI)
  if (sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 2 (Gemini/OpenAI Image): Simulierter HTTP 402/429 → weiter zu Stufe 3');
  } else {
    if (settings.geminiApiKey?.trim()) {
      const geminiModels = [
        'gemini-3.1-flash-image-preview',
        'gemini-2.5-flash-image',
        'gemini-2.0-flash-exp-image-generation',
      ];
      for (const model of geminiModels) {
        try {
          const url = await generateGeminiImage(prompt, settings.geminiApiKey, model);
          trace.push(`Gemini Image (${model}): OK`);
          return {
            type: 'image',
            url,
            prompt,
            seed: effectiveSeed,
            badge: `Bild via ${model.replace('-preview', '')}`,
            endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            model,
            stage: 2,
            trace,
          };
        } catch (err) {
          trace.push(`${model} fehlgeschlagen (${err.status || err.reason})`);
        }
      }
    }

    if (settings.openaiApiKey?.trim()) {
      const openaiModels = ['gpt-image-1', 'dall-e-3', 'dall-e-2'];
      for (const model of openaiModels) {
        try {
          const url = await generateOpenAIImage(prompt, settings.openaiApiKey, model);
          trace.push(`OpenAI Image (${model}): OK`);
          return {
            type: 'image',
            url,
            prompt,
            seed: effectiveSeed,
            badge: `Bild via OpenAI ${model}`,
            endpoint: 'https://api.openai.com/v1/images/generations',
            model,
            stage: 2,
            trace,
          };
        } catch (err) {
          trace.push(`OpenAI ${model} fehlgeschlagen (${err.status || err.reason})`);
        }
      }
    }
  }

  // Stufe 3: Claude / GPT / Gemini SVG-Notfall-Zeichner
  if (sim === 'all_offline') {
    trace.push('Stufe 3 (LLM SVG-Notfall-Zeichner): Simulierter Offline-Zustand → weiter zu Stufe 4');
  } else {
    if (settings.anthropicApiKey?.trim()) {
      for (const model of ['claude-sonnet-4-20250514', 'claude-3-5-haiku-latest']) {
        try {
          const svg = await generateSvgViaClaude(vocab, prompt, settings.anthropicApiKey, model);
          trace.push(`Claude SVG (${model}): OK`);
          return {
            type: 'svg',
            svg,
            url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
            prompt,
            seed: effectiveSeed,
            badge: 'Bild via Claude-SVG-Fallback',
            stage: 3,
            trace,
          };
        } catch (err) {
          trace.push(`Claude SVG (${model}) fehlgeschlagen (${err.status || err.reason})`);
        }
      }
    }

    if (settings.openaiApiKey?.trim()) {
      try {
        const svg = await generateSvgViaOpenAI(vocab, prompt, settings.openaiApiKey, 'gpt-4o-mini');
        trace.push('GPT-4o-mini SVG: OK');
        return {
          type: 'svg',
          svg,
          url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          prompt,
          seed: effectiveSeed,
          badge: 'Bild via GPT-SVG-Fallback',
          stage: 3,
          trace,
        };
      } catch (err) {
        trace.push(`OpenAI SVG fehlgeschlagen (${err.status || err.reason})`);
      }
    }

    if (settings.geminiApiKey?.trim()) {
      try {
        const svg = await generateSvgViaGemini(vocab, prompt, settings.geminiApiKey, GEMINI_TEXT_MODELS[0]);
        trace.push('Gemini 3.8 Flash SVG: OK');
        return {
          type: 'svg',
          svg,
          url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          prompt,
          seed: effectiveSeed,
          badge: 'Bild via Gemini-SVG-Fallback',
          stage: 3,
          trace,
        };
      } catch (err) {
        trace.push(`Gemini SVG fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  // Stufe 4: Statischer Offline Emoji-/Symbol-Szenario-Fallback
  const offline = buildStaticSymbolScene(vocab, prompt);
  trace.push('Lokale Offline-Symbol-Szene: OK');
  return {
    ...offline,
    prompt,
    seed: effectiveSeed,
    endpoint: 'local://offline-symbol-scene-svg',
    model: 'Lokaler SVG-Symbol-Generator (Stufe 4)',
    trace,
  };
}

// ============================================================================
// 3. TEXT- & ESELSBRÜCKEN-FALLBACK-KETTE
// ============================================================================

async function askGeminiText(promptText, apiKey, model = GEMINI_TEXT_MODELS[0]) {
  const res = await geminiGenerateContent({
    apiKey,
    model,
    fallbackModels: GEMINI_TEXT_MODELS.filter((m) => m !== model),
    body: {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
    },
    timeoutMs: 12000,
  });
  if (!res.ok) {
    throw new FallbackableError(`Gemini Text (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const out = String(res.text || '').trim();
  if (!out) throw new FallbackableError(`Leere Antwort von ${model}`, { provider: model });
  return out;
}

async function askClaudeText(promptText, apiKey, model, maxTokens = 220) {
  const res = await fetchWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: promptText }],
      }),
    },
    12000
  );
  if (!res.ok) {
    throw new FallbackableError(`Claude (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const data = await res.json();
  const out = data?.content?.map((c) => c.text || '').join('').trim();
  if (!out) throw new FallbackableError(`Leere Antwort von ${model}`, { provider: model });
  return out;
}

async function askOpenAIText(promptText, apiKey, model, maxTokens = 220) {
  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: promptText }],
      }),
    },
    12000
  );
  if (!res.ok) {
    throw new FallbackableError(`OpenAI (${model}) HTTP ${res.status}`, {
      status: res.status,
      provider: model,
    });
  }
  const data = await res.json();
  const out = data?.choices?.[0]?.message?.content?.trim();
  if (!out) throw new FallbackableError(`Leere Antwort von ${model}`, { provider: model });
  return out;
}

/**
 * Erzeugt eine frische Eselsbrücke / Kurz-Erklärung mit automatischer Downgrade-Kette:
 * Hauptmodell (Gemini Pro / Claude Sonnet / GPT-4o)
 *   -> Downgrade (Gemini 2.5 Flash / Claude Haiku / GPT-4o-mini)
 *   -> Lokale Eselsbrücke aus vocab.json
 */
export async function routeMnemonicExplanation(vocab, settings = {}) {
  const trace = [];
  const sim = settings.simulateFailure || 'none';
  const langLabel = getLanguageMeta(vocab?.language || 'en').nameDe;
  const instruction = `Erstelle eine ultra-einprägsame, kurze deutsche Eselsbrücke (max. 2 Sätze) plus ein kurzes Merkbild für das ${langLabel}-Wort "${vocab.word}" (${vocab.pos || 'Vokabel'}, ${vocab.level || ''}, Bedeutung: "${vocab.translation}"). Kein Markdown, direkt auf den Punkt.`;

  // Stufe 1: Hauptmodelle
  if (sim === 'stage1' || sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 1 (Premium-LLM): Simulierter HTTP 429 → Downgrade');
  } else {
    if (settings.geminiApiKey?.trim()) {
      try {
        const text = await askGeminiText(instruction, settings.geminiApiKey, GEMINI_TEXT_MODELS[0]);
        trace.push('Gemini 3.8 Flash: OK');
        return { text, badge: 'Eselsbrücke via Gemini 3.8 Flash', stage: 1, trace };
      } catch (err) {
        trace.push(`Gemini 3.8 Flash fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.anthropicApiKey?.trim()) {
      try {
        const text = await askClaudeText(instruction, settings.anthropicApiKey, 'claude-sonnet-4-20250514');
        trace.push('Claude Sonnet: OK');
        return { text, badge: 'Eselsbrücke via Claude Sonnet', stage: 1, trace };
      } catch (err) {
        trace.push(`Claude Sonnet fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.openaiApiKey?.trim()) {
      try {
        const text = await askOpenAIText(instruction, settings.openaiApiKey, 'gpt-4o');
        trace.push('OpenAI GPT-4o: OK');
        return { text, badge: 'Eselsbrücke via GPT-4o', stage: 1, trace };
      } catch (err) {
        trace.push(`GPT-4o fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  // Stufe 2: Leichtere Downgrade-Modelle
  if (sim === 'stage1_2' || sim === 'all_offline') {
    trace.push('Stufe 2 (Downgrade-LLM): Simulierter HTTP 503 → Lokaler Fallback');
  } else {
    if (settings.geminiApiKey?.trim()) {
      try {
        const text = await askGeminiText(instruction, settings.geminiApiKey, GEMINI_TEXT_MODELS[1]);
        trace.push('Gemini Flash-Lite: OK');
        return { text, badge: 'Eselsbrücke via Gemini Flash-Lite', stage: 2, trace };
      } catch (err) {
        trace.push(`Gemini Flash-Lite fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.anthropicApiKey?.trim()) {
      try {
        const text = await askClaudeText(instruction, settings.anthropicApiKey, 'claude-3-5-haiku-latest');
        trace.push('Claude Haiku: OK');
        return { text, badge: 'Eselsbrücke via Claude Haiku', stage: 2, trace };
      } catch (err) {
        trace.push(`Claude Haiku fehlgeschlagen (${err.status || err.reason})`);
      }
    }
    if (settings.openaiApiKey?.trim()) {
      try {
        const text = await askOpenAIText(instruction, settings.openaiApiKey, 'gpt-4o-mini');
        trace.push('GPT-4o-mini: OK');
        return { text, badge: 'Eselsbrücke via GPT-4o-mini', stage: 2, trace };
      } catch (err) {
        trace.push(`GPT-4o-mini fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  // Stufe 3: Lokale Eselsbrücke aus data/vocab.json
  trace.push('Lokale Eselsbrücke: OK');
  return {
    text:
      vocab.mnemonic ||
      `Merke dir „${vocab.word}“ (${vocab.translation}) im Kontext: „${vocab.example}“`,
    badge: 'Eselsbrücke via Lokal',
    stage: 3,
    trace,
  };
}

/**
 * KI-Co-Pilot: Schlägt für eine Vokabel den passendsten Ordner aus der bestehenden Baumstruktur vor.
 * Nutzt verfügbare LLMs (Gemini / Claude / GPT) mit lokalem Themen-Fallback.
 */
export async function routeFolderSuggestion(vocab, folderOptions = [], settings = {}, fallbackFolderId = '') {
  const trace = [];
  const sim = settings.simulateFailure || 'none';
  const validIds = new Set(folderOptions.map((f) => f.id));
  const listText = folderOptions.map((f) => `${f.id} => ${f.pathLabel}`).join('\n');
  const langLabel = getLanguageMeta(vocab?.language || 'en').nameDe;
  const instruction = `Wähle aus folgender Ordnerliste exakt EINE passende folderId für das ${langLabel}-Wort "${vocab.word}" (${vocab.level || ''}, ${vocab.pos || ''}, Deutsch: "${vocab.translation}", Beispiel: "${vocab.example || ''}").\nAntworte NUR mit der exakten folderId ohne weiteren Text.\n\nOrdner:\n${listText}`;

  if (sim !== 'all_offline' && sim !== 'stage1_2') {
    const runners = [];
    if (settings.geminiApiKey?.trim()) {
      runners.push({
        name: 'Gemini 3.8 Flash',
        fn: () => askGeminiText(instruction, settings.geminiApiKey, GEMINI_TEXT_MODELS[0]),
      });
    }
    if (settings.anthropicApiKey?.trim()) {
      runners.push({
        name: 'Claude Haiku',
        fn: () => askClaudeText(instruction, settings.anthropicApiKey, 'claude-3-5-haiku-latest'),
      });
    }
    if (settings.openaiApiKey?.trim()) {
      runners.push({
        name: 'GPT-4o-mini',
        fn: () => askOpenAIText(instruction, settings.openaiApiKey, 'gpt-4o-mini'),
      });
    }

    for (const r of runners) {
      try {
        const raw = (await r.fn()).trim();
        const foundId = folderOptions.find((f) => raw.includes(f.id))?.id;
        if (foundId && validIds.has(foundId)) {
          trace.push(`KI-Ordner-Vorschlag (${r.name}): ${foundId}`);
          return { folderId: foundId, badge: `Ordner via ${r.name}`, stage: 2, trace };
        }
      } catch (err) {
        trace.push(`${r.name} fehlgeschlagen (${err.status || err.reason})`);
      }
    }
  }

  trace.push(`Lokaler Themen-Matcher: ${fallbackFolderId}`);
  return {
    folderId: fallbackFolderId,
    badge: 'Ordner via Lokaler Themen-Zuordnung',
    stage: 3,
    trace,
  };
}

function parseJsonFromAiText(rawText) {
  const text = String(rawText || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const objMatch = candidate.match(/\{[\s\S]*\}/);
    if (objMatch) return JSON.parse(objMatch[0]);
    throw new Error('Ungültiges JSON in KI-Antwort');
  }
}

/**
 * Universeller JSON-Router für die Anti-"Shelf-Help" Engine (Prompts A/B, Extractor, Briefing, Proof).
 * Versucht Gemini Flash -> Claude Haiku -> GPT-4o-mini -> lokaler Fallback.
 */
export async function routeStructuredJson(systemPrompt, userPrompt, settings = {}, localFallbackFn = null) {
  const trace = [];
  const sim = settings?.simulateFailure || 'none';
  const combinedPrompt = `${systemPrompt}\n\n${userPrompt}\n\nAntworte AUSSCHLIESSLICH mit validem JSON ohne Markdown-Erklärung.`;

  if (sim !== 'all_offline' && sim !== 'stage1_2') {
    const runners = [];
    if (settings?.geminiApiKey?.trim()) {
      runners.push({
        provider: 'Google Gemini',
        model: GEMINI_TEXT_MODELS[0],
        fn: () => askGeminiText(combinedPrompt, settings.geminiApiKey, GEMINI_TEXT_MODELS[0]),
      });
    }
    if (settings?.anthropicApiKey?.trim()) {
      runners.push({
        provider: 'Anthropic',
        model: 'claude-3-5-haiku-latest',
        fn: () => askClaudeText(combinedPrompt, settings.anthropicApiKey, 'claude-3-5-haiku-latest', 900),
      });
    }
    if (settings?.openaiApiKey?.trim()) {
      runners.push({
        provider: 'OpenAI',
        model: 'gpt-4o-mini',
        fn: () => askOpenAIText(combinedPrompt, settings.openaiApiKey, 'gpt-4o-mini', 900),
      });
    }

    for (const r of runners) {
      try {
        const raw = await r.fn();
        const data = parseJsonFromAiText(raw);
        trace.push(`${r.provider} (${r.model}) JSON OK`);
        return { data, tier: 2, provider: r.provider, model: r.model, logs: trace };
      } catch (err) {
        trace.push(`${r.provider} (${r.model}) fehlgeschlagen: ${err.message}`);
      }
    }
  } else {
    trace.push(`Simulierter Ausfall (${sim}): KI-Router übersprungen`);
  }

  const data = typeof localFallbackFn === 'function' ? localFallbackFn() : null;
  trace.push('Lokaler Regel-Evaluator (Fallback Stufe 3) genutzt');
  return {
    data,
    tier: 3,
    provider: 'Lokale Engine',
    model: 'rule-based-v1',
    logs: trace,
  };
}
