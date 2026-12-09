/**
 * gemini-client.js — Unified Google Gemini 3.8 (AI Studio + Vertex Express AQ.* / AIza*) & Google Cloud TTS Client (V2.3.4)
 *
 * Solves all modern Google API key & Gemini 3.8 TTS edge cases in one place:
 *  - Supports BOTH new `AQ.` Auth Keys (AI Studio & Vertex AI Express Mode) AND legacy `AIza...` keys.
 *  - Always authenticates via the official `x-goog-api-key` header (NEVER `Authorization: Bearer`, which Google rejects with 401).
 *  - Automatically detects & caches the working surface (`studio` -> `generativelanguage.googleapis.com` vs
 *    `vertex` -> `aiplatform.googleapis.com/v1/publishers/google`) per key fingerprint on 401/403/404 failover.
 *  - Uses current GA models (`gemini-3.8-flash`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`) with clean fallback chain.
 *  - Smart `decodeGeminiAudioBlob()` checks `RIFF`/MP3/OGG magic bytes so WAV responses from Gemini 3.8 TTS are NEVER double-wrapped.
 *  - Uses the local CORS-free `/api/gemini` & `/api/google-tts` proxy inside the Android APK (`127.0.0.1`) and local Node server,
 *    with automatic fallback to direct browser `fetch()` when hosted statically (e.g. Firebase Hosting).
 */

export const GEMINI_ENDPOINT_CACHE_KEY = 'vocabeln_gemini_endpoint_v1';

export const GEMINI_TEXT_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];

export const GEMINI_FAST_TEXT_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-2.5-flash',
];

export const GEMINI_TTS_MODELS = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

export const GEMINI_LIVE_MODELS = [
  'models/gemini-2.5-flash-native-audio-latest',
  'models/gemini-3.1-flash-live-preview',
  'models/gemini-4-live',
  'models/gemini-3.8-live',
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
];

export const GEMINI_LIVE_VOICES = [
  'Fenrir',
  'Kore',
  'Puck',
  'Aoede',
  'Charon',
  'Leda',
  'Orus',
  'Zephyr',
];

const STUDIO_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const VERTEX_BASE = 'https://aiplatform.googleapis.com/v1/publishers/google/models';

export function normalizeApiKey(raw) {
  return String(raw || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, '');
}

export function isAqAuthKey(apiKey) {
  return /^AQ\./i.test(normalizeApiKey(apiKey));
}

function keyFingerprint(apiKey) {
  const k = normalizeApiKey(apiKey);
  if (!k) return '';
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) {
    h ^= k.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${k.slice(0, 4)}_${(h >>> 0).toString(36)}`;
}

function readSurfaceCache() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(GEMINI_ENDPOINT_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function getCachedSurface(apiKey) {
  const fp = keyFingerprint(apiKey);
  if (!fp) return null;
  const cache = readSurfaceCache();
  const hit = cache[fp];
  return hit === 'studio' || hit === 'vertex' ? hit : null;
}

function setCachedSurface(apiKey, surface) {
  const fp = keyFingerprint(apiKey);
  if (!fp || (surface !== 'studio' && surface !== 'vertex')) return;
  if (typeof localStorage === 'undefined') return;
  try {
    const cache = readSurfaceCache();
    cache[fp] = surface;
    localStorage.setItem(GEMINI_ENDPOINT_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
}

export function clearCachedGeminiSurface(apiKey = '') {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!apiKey) {
      localStorage.removeItem(GEMINI_ENDPOINT_CACHE_KEY);
      return;
    }
    const cache = readSurfaceCache();
    delete cache[keyFingerprint(apiKey)];
    localStorage.setItem(GEMINI_ENDPOINT_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
}

export function isLocalProxyAvailable() {
  if (typeof window === 'undefined' || !window.location) return false;
  const host = String(window.location.hostname || '').toLowerCase();
  const proto = String(window.location.protocol || '').toLowerCase();
  return (proto === 'http:' || proto === 'https:') && (host === '127.0.0.1' || host === 'localhost');
}

export function buildGeminiUrl(surface, model) {
  const safeModel = encodeURIComponent(String(model || GEMINI_TEXT_MODELS[0]).trim());
  if (surface === 'vertex') {
    return `${VERTEX_BASE}/${safeModel}:generateContent`;
  }
  return `${STUDIO_BASE}/${safeModel}:generateContent`;
}

/**
 * Returns ordered candidate attempts [{ surface, model, url }] prioritizing cached surface first,
 * then trying AI Studio (generativelanguage) and Vertex AI Express (aiplatform) cleanly.
 */
export function buildGeminiCandidateRoutes(
  apiKey,
  model = GEMINI_TEXT_MODELS[0],
  fallbackModels = [],
  { preferVertex = false, allowVertexFallback } = {}
) {
  const cleanKey = normalizeApiKey(apiKey);
  const cached = getCachedSurface(cleanKey);
  const aqKey = isAqAuthKey(cleanKey);
  const useVertexFallback = allowVertexFallback !== undefined ? Boolean(allowVertexFallback) : aqKey;
  const startWithVertex = Boolean(preferVertex) || (aqKey && cached === 'vertex');
  const surfaces = startWithVertex
    ? ['vertex', 'studio']
    : useVertexFallback
      ? ['studio', 'vertex']
      : ['studio'];

  const models = [];
  for (const m of [model, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]) {
    const cm = String(m || '').trim();
    if (cm && !models.includes(cm)) models.push(cm);
  }

  const routes = [];
  for (const surface of surfaces) {
    for (const m of models) {
      routes.push({ surface, model: m, url: buildGeminiUrl(surface, m) });
    }
  }
  return routes;
}

async function fetchWithAbort(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchGeminiAttempt({ apiKey, surface, model, body, timeoutMs }) {
  const useProxy = isLocalProxyAvailable();

  if (useProxy) {
    try {
      const proxyRes = await fetchWithAbort(
        '/api/gemini',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey, surface, model, body }),
        },
        timeoutMs
      );
      // Only fall through to direct fetch if local server has no /api/gemini route (404 with offline_apk_mode)
      const rawText = await proxyRes.text().catch(() => '');
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      if (!(proxyRes.status === 404 && parsed?.error === 'offline_apk_mode')) {
        return { status: proxyRes.status, ok: proxyRes.ok, data: parsed, rawText, via: 'proxy' };
      }
    } catch {
      // Fall through to direct fetch if proxy unreachable
    }
  }

  // Direct browser fetch using official `x-goog-api-key` header (works cleanly for AQ.* & AIza*)
  const url = buildGeminiUrl(surface, model);
  try {
    const res = await fetchWithAbort(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      },
      timeoutMs
    );
    const rawText = await res.text().catch(() => '');
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }
    return { status: res.status, ok: res.ok, data: parsed, rawText, via: 'direct' };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      data: null,
      rawText: err?.message || 'network_error',
      via: 'direct',
      networkError: true,
    };
  }
}

export function extractGeminiResponseText(data) {
  const cand = data?.candidates?.[0];
  const parts = cand?.content?.parts || [];
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
}

/**
 * Unified Gemini generateContent call with automatic AI Studio <-> Vertex Express failover,
 * model fallback, `x-goog-api-key` auth, and local zero-CORS proxy support.
 */
export async function geminiGenerateContent({
  apiKey,
  model = GEMINI_TEXT_MODELS[0],
  fallbackModels = [],
  body,
  timeoutMs = 15000,
}) {
  const cleanKey = normalizeApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, status: 0, error: 'Kein Gemini API-Key hinterlegt' };
  }

  const routes = buildGeminiCandidateRoutes(cleanKey, model, fallbackModels);
  let lastError = '';
  let lastStatus = 0;
  let studioError = '';
  let studioStatus = 0;

  for (const route of routes) {
    const res = await dispatchGeminiAttempt({
      apiKey: cleanKey,
      surface: route.surface,
      model: route.model,
      body,
      timeoutMs,
    });

    if (res.ok && res.data) {
      setCachedSurface(cleanKey, route.surface);
      const cand = res.data?.candidates?.[0];
      const finishReason = cand?.finishReason || res.data?.promptFeedback?.blockReason || '';
      const text = extractGeminiResponseText(res.data);
      return {
        ok: true,
        status: res.status,
        data: res.data,
        text,
        finishReason,
        surface: route.surface,
        model: route.model,
        via: res.via,
      };
    }

    const errMsg = res.data?.error?.message || res.rawText?.slice(0, 180) || `HTTP ${res.status}`;
    if (route.surface === 'studio' && !studioError) {
      studioStatus = res.status;
      studioError = errMsg;
    }
    lastStatus = res.status;
    lastError = errMsg;

    // If rate-limited (429) on the cached surface, try fallback models on same surface, or stop if none left
    if (res.status === 400 && !/model|publisher/i.test(lastError)) {
      // Malformed request body won't be fixed by retrying other endpoints
      break;
    }
  }

  return {
    ok: false,
    status: studioStatus || lastStatus,
    error: studioError || lastError || 'Gemini Anfrage fehlgeschlagen',
  };
}

/**
 * Streams text chunks from Gemini SSE (`streamGenerateContent?alt=sse`) when supported,
 * with automatic fallback to standard `geminiGenerateContent`.
 */
export async function geminiStreamText({
  apiKey,
  model = GEMINI_FAST_TEXT_MODELS[0],
  fallbackModels = GEMINI_FAST_TEXT_MODELS.slice(1),
  body,
  onChunk = null,
  timeoutMs = 18000,
}) {
  const cleanKey = normalizeApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, status: 0, error: 'Kein Gemini API-Key hinterlegt' };
  }

  const routes = buildGeminiCandidateRoutes(cleanKey, model, fallbackModels);
  const firstRoute = routes[0];
  if (firstRoute && typeof fetch === 'function') {
    const base = firstRoute.surface === 'vertex' ? VERTEX_BASE : STUDIO_BASE;
    const url = `${base}/${encodeURIComponent(firstRoute.model)}:streamGenerateContent?alt=sse`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res.ok && res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let finishReason = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') continue;
            try {
              const chunk = JSON.parse(jsonStr);
              const piece = extractGeminiResponseText(chunk);
              if (piece) {
                fullText += piece;
                onChunk?.(fullText);
              }
              const fr = chunk?.candidates?.[0]?.finishReason;
              if (fr) finishReason = fr;
            } catch {
              // ignore partial SSE JSON frame
            }
          }
        }
        if (fullText.trim()) {
          setCachedSurface(cleanKey, firstRoute.surface);
          return { ok: true, status: res.status, text: fullText, finishReason, model: firstRoute.model };
        }
      }
    } catch {
      if (timer) clearTimeout(timer);
      // Fall back cleanly to standard generateContent
    }
  }

  return geminiGenerateContent({ apiKey: cleanKey, model, fallbackModels, body, timeoutMs });
}

/**
 * Strips any SSML/XML markup from text so Google Cloud Chirp 3 HD receives pure plaintext only.
 */
export function stripSsmlToPlainText(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a canonical Google Cloud Chirp 3 HD voice name for supported Studio voices.
 */
export function resolveChirp3HdVoice(voiceId = 'Fenrir', lang = 'de-DE') {
  const allowed = ['Fenrir', 'Kore', 'Puck', 'Aoede', 'Charon', 'Sadaltager'];
  const cleanVoice = allowed.includes(voiceId) ? voiceId : 'Fenrir';
  const norm = String(lang || 'de-DE').trim().toLowerCase();
  let langCode = 'de-DE';
  if (norm.startsWith('fr')) langCode = 'fr-FR';
  else if (norm === 'en-us' || norm === 'en_us') langCode = 'en-US';
  else if (norm.startsWith('en')) langCode = 'en-GB';
  return `${langCode}-Chirp3-HD-${cleanVoice}`;
}

/**
 * Unified Google Cloud Text-to-Speech call via local CORS-free `/api/google-tts` proxy or direct `x-goog-api-key`.
 * Always transmits strictly plaintext (`input: { text }`, zero SSML tags) for Chirp 3 HD compatibility.
 */
export async function googleCloudTtsSynthesize({
  apiKey,
  text,
  lang = 'de-DE',
  voiceName,
  timeoutMs = 10000,
}) {
  const cleanKey = normalizeApiKey(apiKey);
  const plainText = stripSsmlToPlainText(text);
  if (!cleanKey || !plainText) {
    return { ok: false, status: 0, error: 'Kein Google Cloud TTS API-Key oder Text' };
  }

  const derivedLangCode =
    (/^([a-z]{2}-[A-Z]{2})-/.exec(String(voiceName || '')) || [])[1] || lang;

  const payload = {
    input: { text: plainText },
    voice: { languageCode: derivedLangCode, name: voiceName },
    audioConfig: { audioEncoding: 'MP3' },
  };

  if (isLocalProxyAvailable()) {
    try {
      const proxyRes = await fetchWithAbort(
        '/api/google-tts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: cleanKey, body: payload }),
        },
        timeoutMs
      );
      const rawText = await proxyRes.text().catch(() => '');
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      if (!(proxyRes.status === 404 && parsed?.error === 'offline_apk_mode')) {
        if (proxyRes.ok && parsed?.audioContent) {
          return { ok: true, status: proxyRes.status, audioContent: parsed.audioContent };
        }
        return { ok: false, status: proxyRes.status, error: parsed?.error?.message || rawText.slice(0, 140) };
      }
    } catch {
      // fall through
    }
  }

  try {
    const res = await fetchWithAbort(
      'https://texttospeech.googleapis.com/v1/text:synthesize',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: txt.slice(0, 140) };
    }
    const j = await res.json();
    if (j?.audioContent) return { ok: true, status: res.status, audioContent: j.audioContent };
    return { ok: false, status: res.status, error: 'Kein audioContent erhalten' };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'Netzwerkfehler' };
  }
}

function decodeBase64ToBytes(base64Data) {
  const clean = String(base64Data || '').replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  throw new Error('Base64-Dekodierung nicht verfügbar');
}

function wrapPcm16MonoToWavBytes(pcmBytes, sampleRate = 24000) {
  const wavBuffer = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(wavBuffer);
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
  new Uint8Array(wavBuffer, 44).set(pcmBytes);
  return new Uint8Array(wavBuffer);
}

/**
 * Decodes Gemini TTS inlineData into a browser-playable audio Blob.
 * Inspects actual magic bytes so pre-wrapped WAV responses from `gemini-3.8-flash-tts`
 * (`RIFF....WAVE`) are NEVER double-wrapped, while headerless PCM (`audio/L16`) from legacy/streaming
 * responses cleanly receives a 44-byte WAV header at the parsed sample rate (default 24 kHz).
 */
export function decodeGeminiAudioBlob(base64Data, mimeType = '') {
  const bytes = decodeBase64ToBytes(base64Data);
  if (bytes.length < 4) {
    throw new Error('Ungültige Audio-Daten (zu kurz)');
  }
  const hasRiffHeader =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46; // "RIFF"
  const hasId3Header =
    bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33; // "ID3"
  const hasMp3Sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  const hasOggHeader =
    bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53; // "OggS"
  const hasFlacHeader =
    bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43; // "fLaC"

  if (hasRiffHeader) {
    return new Blob([bytes], { type: 'audio/wav' });
  }
  if (hasId3Header || hasMp3Sync) {
    return new Blob([bytes], { type: 'audio/mpeg' });
  }
  if (hasOggHeader) {
    return new Blob([bytes], { type: 'audio/ogg' });
  }
  if (hasFlacHeader) {
    return new Blob([bytes], { type: 'audio/flac' });
  }

  const lowerMime = String(mimeType || '').toLowerCase();
  if (/audio\/(mpeg|mp3|ogg|webm|mp4|aac|flac)/.test(lowerMime)) {
    return new Blob([bytes], { type: lowerMime.split(';')[0] });
  }

  // Raw 16-bit mono PCM (audio/L16 or headerless WAV payload): wrap with 44-byte RIFF/WAV header
  const rateMatch = lowerMime.match(/rate=(\d{4,6})/);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]) || 24000)) : 24000;
  const wavBytes = wrapPcm16MonoToWavBytes(bytes, sampleRate);
  return new Blob([wavBytes], { type: 'audio/wav' });
}

/**
 * Builds a clean Gemini 3.8 / 2.5 TTS request payload.
 * Sends verbatim text (NO style-instruction prefix that Gemini 3.8 would read aloud,
 * and NO systemInstruction which Gemini TTS rejects with HTTP 400).
 */
export function buildGeminiTtsRequestBody(text, { voiceId = 'Fenrir' } = {}) {
  const cleanText = String(text || '').trim();
  return {
    contents: [{ role: 'user', parts: [{ text: cleanText }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId || 'Fenrir' } },
      },
    },
  };
}

/**
 * Live connection & Gemini 3.8 Fenrir TTS diagnostic probe for the Settings modal.
 * Returns decoded `ttsBlob` so the UI can immediately play the studio voice aloud!
 */
export async function testGeminiConnection(
  apiKey,
  { testTts = true, voiceId = 'Fenrir', sampleText = 'Bonjour ! Ich bin Fenrir mit Gemini Studio-Audio. Alles ist bereit.' } = {}
) {
  const cleanKey = normalizeApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, error: 'Bitte zuerst einen Google Gemini API-Key (AQ.… oder AIza…) einfügen.' };
  }
  clearCachedGeminiSurface(cleanKey);
  const t0 = Date.now();

  const textRes = await geminiGenerateContent({
    apiKey: cleanKey,
    model: GEMINI_TEXT_MODELS[0],
    fallbackModels: GEMINI_TEXT_MODELS.slice(1),
    body: {
      contents: [{ role: 'user', parts: [{ text: 'Antworte nur mit: OK' }] }],
      generationConfig: { maxOutputTokens: 8 },
    },
    timeoutMs: 12000,
  });

  if (!textRes.ok) {
    return {
      ok: false,
      status: textRes.status,
      latencyMs: Date.now() - t0,
      error: textRes.error,
    };
  }

  let ttsOk = false;
  let ttsModel = '';
  let ttsBlob = null;
  let ttsError = '';
  if (testTts) {
    const chosenVoice = voiceId || 'Fenrir';
    const ttsRes = await geminiGenerateContent({
      apiKey: cleanKey,
      model: GEMINI_TTS_MODELS[0],
      fallbackModels: GEMINI_TTS_MODELS.slice(1),
      body: buildGeminiTtsRequestBody(sampleText, { voiceId: chosenVoice }),
      timeoutMs: 15000,
    });
    const part = ttsRes.data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
    if (ttsRes.ok && part?.inlineData?.data) {
      try {
        ttsBlob = decodeGeminiAudioBlob(part.inlineData.data, part.inlineData.mimeType || '');
        ttsOk = Boolean(ttsBlob && ttsBlob.size > 44);
        ttsModel = ttsRes.model || GEMINI_TTS_MODELS[0];
      } catch (err) {
        ttsError = err?.message || 'Audio-Dekodierung fehlgeschlagen';
      }
    } else {
      ttsError = ttsRes.error || `HTTP ${ttsRes.status || 0}: Kein Audio-Chunk`;
    }
  }

  return {
    ok: true,
    surface: textRes.surface,
    surfaceLabel: textRes.surface === 'vertex' ? 'Vertex AI Express' : 'Google AI Studio',
    textModel: textRes.model,
    via: textRes.via,
    ttsOk,
    ttsModel,
    ttsVoice: voiceId || 'Fenrir',
    ttsBlob,
    ttsError,
    latencyMs: Date.now() - t0,
  };
}
