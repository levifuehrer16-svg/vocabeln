/**
 * gemini-client.js — Unified Google Gemini (AI Studio + Vertex Express AQ.* / AIza*) & Google Cloud TTS Client (V2.3.3)
 *
 * Solves all modern Google API key edge cases in one place:
 *  - Supports BOTH new `AQ.` Auth Keys (AI Studio & Vertex AI Express Mode) AND legacy `AIza...` keys.
 *  - Always authenticates via the official `x-goog-api-key` header (NEVER `Authorization: Bearer`, which Google rejects with 401).
 *  - Automatically detects & caches the working surface (`studio` -> `generativelanguage.googleapis.com` vs
 *    `vertex` -> `aiplatform.googleapis.com/v1/publishers/google`) per key fingerprint on 401/403/404 failover.
 *  - Uses the local CORS-free `/api/gemini` & `/api/google-tts` proxy inside the Android APK (`127.0.0.1`) and local Node server,
 *    with automatic fallback to direct browser `fetch()` when hosted statically (e.g. Firebase Hosting).
 */

export const GEMINI_ENDPOINT_CACHE_KEY = 'vocabeln_gemini_endpoint_v1';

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
  const safeModel = encodeURIComponent(String(model || 'gemini-2.5-flash').trim());
  if (surface === 'vertex') {
    return `${VERTEX_BASE}/${safeModel}:generateContent`;
  }
  return `${STUDIO_BASE}/${safeModel}:generateContent`;
}

/**
 * Returns ordered candidate attempts [{ surface, model, url }] prioritizing cached surface first,
 * then trying AI Studio (generativelanguage) and Vertex AI Express (aiplatform) cleanly.
 */
export function buildGeminiCandidateRoutes(apiKey, model = 'gemini-2.5-flash', fallbackModels = []) {
  const cleanKey = normalizeApiKey(apiKey);
  const cached = getCachedSurface(cleanKey);
  const surfaces = cached === 'vertex' ? ['vertex', 'studio'] : ['studio', 'vertex'];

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
  model = 'gemini-2.5-flash',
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

    lastStatus = res.status;
    lastError = res.data?.error?.message || res.rawText?.slice(0, 180) || `HTTP ${res.status}`;

    // If rate-limited (429) on the cached surface, try fallback models on same surface, or stop if none left
    if (res.status === 400 && !/model|publisher/i.test(lastError)) {
      // Malformed request body won't be fixed by retrying other endpoints
      break;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: lastError || 'Gemini Anfrage fehlgeschlagen',
  };
}

/**
 * Unified Google Cloud Text-to-Speech call via local CORS-free `/api/google-tts` proxy or direct `x-goog-api-key`.
 */
export async function googleCloudTtsSynthesize({
  apiKey,
  text,
  lang = 'de-DE',
  voiceName,
  timeoutMs = 10000,
}) {
  const cleanKey = normalizeApiKey(apiKey);
  if (!cleanKey || !text) {
    return { ok: false, status: 0, error: 'Kein Google Cloud TTS API-Key' };
  }

  const payload = {
    input: { text },
    voice: { languageCode: lang, name: voiceName },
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

/**
 * Live connection & Fenrir TTS diagnostic probe for the Settings modal.
 */
export async function testGeminiConnection(apiKey, { testTts = true, voiceId = 'Fenrir' } = {}) {
  const cleanKey = normalizeApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, error: 'Bitte zuerst einen Google Gemini API-Key (AQ.… oder AIza…) einfügen.' };
  }
  clearCachedGeminiSurface(cleanKey);
  const t0 = Date.now();

  const textRes = await geminiGenerateContent({
    apiKey: cleanKey,
    model: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.0-flash', 'gemini-2.5-flash-lite'],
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
  let ttsError = '';
  if (testTts) {
    const ttsRes = await geminiGenerateContent({
      apiKey: cleanKey,
      model: 'gemini-2.5-flash-preview-tts',
      body: {
        contents: [{ role: 'user', parts: [{ text: 'Say naturally: Ready.' }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId || 'Fenrir' } },
          },
        },
      },
      timeoutMs: 12000,
    });
    const hasAudio = Boolean(ttsRes.data?.candidates?.[0]?.content?.parts?.some((p) => p?.inlineData?.data));
    ttsOk = ttsRes.ok && hasAudio;
    if (!ttsOk) ttsError = ttsRes.error || 'Kein Audio-Chunk';
  }

  return {
    ok: true,
    surface: textRes.surface,
    surfaceLabel: textRes.surface === 'vertex' ? 'Vertex AI Express' : 'Google AI Studio',
    textModel: textRes.model,
    via: textRes.via,
    ttsOk,
    ttsVoice: voiceId || 'Fenrir',
    ttsError,
    latencyMs: Date.now() - t0,
  };
}
