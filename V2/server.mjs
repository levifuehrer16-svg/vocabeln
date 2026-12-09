import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// In-Memory Audio-Cache für schnelle, wiederholte englische Aussprache
const ttsCache = new Map();
const MAX_TTS_CACHE = 400;

function splitForTts(text, maxLen = 175) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf(' ', maxLen);
    if (cut < 40) cut = maxLen;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

async function fetchTtsMp3(text, lang) {
  // Unterstützte Lern-Sprachen: en-GB, en-US und fr-FR (niemals Deutsch!)
  const safeLang = lang === 'fr-FR' ? 'fr-FR' : lang === 'en-US' ? 'en-US' : 'en-GB';
  const cacheKey = `${safeLang}::${text.toLowerCase()}`;
  if (ttsCache.has(cacheKey)) {
    return ttsCache.get(cacheKey);
  }

  const chunks = splitForTts(text);
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(
      safeLang
    )}&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream TTS HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    buffers.push(Buffer.from(ab));
  }

  const merged = Buffer.concat(buffers);
  if (merged.length < 128) {
    throw new Error('Leere Audio-Antwort vom TTS-Endpunkt');
  }

  if (ttsCache.size >= MAX_TTS_CACHE) {
    const oldestKey = ttsCache.keys().next().value;
    ttsCache.delete(oldestKey);
  }
  ttsCache.set(cacheKey, merged);
  return merged;
}

// In-Memory Ring-Buffer für implizite Feed-Telemetrie (max. 500 Events)
const feedTelemetryLog = [];
const MAX_TELEMETRY_LOG = 500;

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

/**
 * Generates an expressive ElevenLabs audio clip (natural pauses, emotions & speaker boost)
 * using ElevenLabs API v1 (`eleven_multilingual_v2`), returning a base64 MP3 data URL.
 */
async function synthesizeWithElevenLabs(scriptText, language, apiKey) {
  if (!apiKey) return null;
  // Multilingual expressive voices (Charlotte / Rachel / Adam defaults)
  const voiceId = language === 'fr' ? 'XB0fDUnXU5powFXDhCwa' : '21m00Tcm4TlvDq8ikWAM';
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text: scriptText,
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: 0.42, // Lower stability -> more expressive emotions, pauses & natural speech cadence
        similarity_boost: 0.78,
        style: 0.38,
        use_speaker_boost: true,
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`ElevenLabs HTTP ${res.status}`);
  }
  const ab = await res.arrayBuffer();
  const base64 = Buffer.from(ab).toString('base64');
  return `data:audio/mpeg;base64,${base64}`;
}

/**
 * Deterministic native-speaker micro-story fallback when no external LLM key is provided,
 * guaranteeing that POST /api/feed/generate always produces an authentic, playable clip
 * weaving in the user's exact wobblyWords and favoriteTopics.
 */
function buildFallbackGeneratedClip({ language = 'fr', wobblyWords = [], favoriteTopics = [], userLevel = 'B2' }) {
  const isFr = language !== 'en';
  const topic = (favoriteTopics[0] || 'alltag').toLowerCase();
  const w1 = String(wobblyWords[0] || (isFr ? 'du coup' : 'low-key')).trim();
  const w2 = String(wobblyWords[1] || (isFr ? 'carrément' : 'wing it')).trim();
  const id = `ai-reel-${language}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  if (isFr) {
    const speakers = [
      { name: 'Manon', handle: '@manon.lyon.ai', city: 'Lyon', accent: 'Spontané & expressif', avatarEmoji: '🎙️' },
      { name: 'Yanis', handle: '@yanis.paris.ai', city: 'Paris 10e', accent: 'Naturel & rapide', avatarEmoji: '☕' },
      { name: 'Clara', handle: '@clara.nantes.ai', city: 'Nantes', accent: 'Chaleureux & drôle', avatarEmoji: '✨' },
    ];
    const speaker = speakers[Math.floor(Math.random() * speakers.length)];
    return {
      id,
      language: 'fr',
      speaker: { ...speaker, voiceLang: 'fr-FR' },
      mediaType: 'audio_visual',
      visualTheme: 'linear-gradient(155deg, #172554 0%, #6d28d9 52%, #be185d 100%)',
      durationSec: 15,
      topicTags: Array.from(new Set([topic, 'storytelling'])).slice(0, 2),
      difficultyScore: userLevel === 'C1' ? 0.78 : 0.58,
      cefrLevel: userLevel || 'B2',
      hookLine: `Anecdote vraie (${topic}) avec « ${w1} » ✨`,
      targetVocabLemmas: [w1, w2],
      glossary: {
        [w1]: {
          lemma: w1,
          translationDe: `Zielwort aus deinem Feed (« ${w1} »)`,
          contextNote: 'Unsichtbares Spaced Repetition: neuer Sprecher, neuer Alltagskontext!',
          cefr: userLevel || 'B2',
          isSlang: true,
        },
        [w2]: {
          lemma: w2,
          translationDe: `Wackel-Ausdruck (« ${w2} »)`,
          contextNote: 'Natürlich in eine spontane Muttersprachler-Anekdote eingebaut.',
          cefr: userLevel || 'B2',
          isSlang: true,
        },
      },
      segments: [
        {
          startSec: 0,
          endSec: 5.0,
          text: `Attends, je te raconte un truc rapide sur ${topic} — hier soir, j'ai pensé à « ${w1} » en plein milieu d'une discussion.`,
          translationDe: `Warte, ich erzähle dir kurz was zum Thema ${topic} — gestern Abend musste ich mitten im Gespräch an „${w1}“ denken.`,
        },
        {
          startSec: 5.0,
          endSec: 10.2,
          text: `Franchement, tout le monde a rigolé... et tu sais quoi ? Avec « ${w2} », la phrase sonne dix fois plus naturelle.`,
          translationDe: `Ganz ehrlich, alle haben gelacht... und weißt du was? Mit „${w2}“ klingt der Satz zehnmal natürlicher.`,
        },
        {
          startSec: 10.2,
          endSec: 15.0,
          text: `Bref, réécoute juste le rythme une fois — ton oreille va capter ça tout de suite !`,
          translationDe: `Kurz gesagt, hör dir einfach nochmal den Rhythmus an — dein Ohr schnappt das sofort auf!`,
        },
      ],
      isAiGenerated: true,
    };
  }

  const speakersEn = [
    { name: 'Toby', handle: '@toby.soho.ai', city: 'London', accent: 'Casual British', avatarEmoji: '🎙️' },
    { name: 'Elena', handle: '@elena.nyc.ai', city: 'NYC', accent: 'Fast conversational', avatarEmoji: '🗽' },
  ];
  const speaker = speakersEn[Math.floor(Math.random() * speakersEn.length)];
  return {
    id,
    language: 'en',
    speaker: { ...speaker, voiceLang: 'en-GB' },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #0284c7 48%, #4338ca 100%)',
    durationSec: 15,
    topicTags: Array.from(new Set([topic, 'storytelling'])).slice(0, 2),
    difficultyScore: userLevel === 'C1' ? 0.78 : 0.58,
    cefrLevel: userLevel || 'B2',
    hookLine: `Real-life ${topic} story using "${w1}" ✨`,
    targetVocabLemmas: [w1, w2],
    glossary: {
      [w1]: {
        lemma: w1,
        translationDe: `Dein Fokus-Ausdruck (« ${w1} »)`,
        contextNote: 'Unsichtbares Spaced Repetition: neuer Sprecher, neuer natürlicher Kontext!',
        cefr: userLevel || 'B2',
        isSlang: true,
      },
      [w2]: {
        lemma: w2,
        translationDe: `Wackel-Ausdruck (« ${w2} »)`,
        contextNote: 'Im echten Alltags-Rhythmus mit natürlichen Pausen verwendet.',
        cefr: userLevel || 'B2',
        isSlang: true,
      },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: `Okay wait, quick ${topic} story — yesterday I literally had to use "${w1}" in the middle of a noisy café.`,
        translationDe: `Okay warte, kurze ${topic}-Geschichte — gestern musste ich mitten in einem lauten Café buchstäblich „${w1}“ benutzen.`,
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: `And honestly... the second I threw in "${w2}", everyone laughed and kept the conversation rolling.`,
        translationDe: `Und ehrlich... in der Sekunde, als ich „${w2}“ eingeworfen habe, lachten alle und das Gespräch lief einfach weiter.`,
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: `Funny how one real phrase beats a whole textbook chapter, right?`,
        translationDe: `Lustig, wie ein echter Ausdruck ein ganzes Lehrbuchkapitel schlägt, oder?`,
      },
    ],
    isAiGenerated: true,
  };
}

async function generateDialogueWithLlm({ language, wobblyWords, favoriteTopics, userLevel, apiKeys = {} }) {
  const langLabel = language === 'en' ? 'English' : 'French';
  const systemPrompt = `You are a native ${langLabel} short-form audio creator (TikTok/Reels storyteller).
Generate ONE short (13–18 seconds, 3 spoken segments) ultra-authentic monologue or mini-dialogue in ${langLabel}.
Rules:
1. Sound 100% like a real native speaker (natural fillers, humor, tiny pauses "...", everyday slang — ZERO stiff textbook phrasing).
2. Seamlessly weave in these user wobbly/tapped words: ${JSON.stringify(wobblyWords.slice(0, 3))}.
3. Match the user's favorite topics: ${JSON.stringify(favoriteTopics.slice(0, 2))} and target CEFR level "${userLevel}".
4. Return STRICT JSON ONLY matching this exact schema:
{
  "language": "${language}",
  "speaker": { "name": string, "handle": string, "city": string, "accent": string, "avatarEmoji": string },
  "durationSec": number,
  "topicTags": string[],
  "difficultyScore": number,
  "cefrLevel": string,
  "hookLine": string,
  "targetVocabLemmas": string[],
  "glossary": { "<word>": { "lemma": string, "translationDe": string, "contextNote": string, "cefr": string, "isSlang": boolean } },
  "segments": [
    { "startSec": 0, "endSec": 5, "text": string, "translationDe": string },
    { "startSec": 5, "endSec": 10.5, "text": string, "translationDe": string },
    { "startSec": 10.5, "endSec": 15.5, "text": string, "translationDe": string }
  ]
}`;

  const userMsg = `Create a fresh ${langLabel} native clip on topics [${favoriteTopics.join(', ') || 'alltag, humor'}] weaving in [${wobblyWords.join(', ') || (language === 'fr' ? 'du coup, carrément' : 'low-key, wing it')}].`;

  const openaiKey = apiKeys.openai || process.env.OPENAI_API_KEY || '';
  const geminiKey = apiKeys.gemini || process.env.GEMINI_API_KEY || '';
  const anthropicKey = apiKeys.anthropic || process.env.ANTHROPIC_API_KEY || '';

  if (openaiKey) {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        temperature: 0.9,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMsg },
        ],
      }),
    });
    if (r.ok) {
      const json = await r.json();
      const rawText = json.choices?.[0]?.message?.content || '';
      return { clip: JSON.parse(rawText), llmProvider: 'openai:gpt-4o-mini' };
    }
  }

  if (geminiKey) {
    const cleanGemKey = String(geminiKey).trim();
    const payload = JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userMsg }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.9 },
    });
    const endpoints = [
      { url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent', label: 'gemini:3.8-flash' },
      { url: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash:generateContent', label: 'gemini-vertex:3.8-flash' },
      { url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', label: 'gemini:2.5-flash' },
      { url: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent', label: 'gemini-vertex:2.5-flash' },
    ];
    for (const ep of endpoints) {
      const r = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanGemKey,
        },
        body: payload,
      });
      if (r.ok) {
        const json = await r.json();
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return { clip: JSON.parse(rawText), llmProvider: ep.label };
      }
    }
  }

  if (anthropicKey) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': anthropicKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-latest',
        max_tokens: 900,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMsg }],
      }),
    });
    if (r.ok) {
      const json = await r.json();
      const rawText = json.content?.[0]?.text || '';
      const firstBrace = rawText.indexOf('{');
      const lastBrace = rawText.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return { clip: JSON.parse(rawText.slice(firstBrace, lastBrace + 1)), llmProvider: 'anthropic:claude-haiku' };
      }
    }
  }

  return {
    clip: buildFallbackGeneratedClip({ language, wobblyWords, favoriteTopics, userLevel }),
    llmProvider: 'local-native-template',
  };
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const cleanUrl = reqUrl.pathname;

  // KI-Content-Pipeline: Generiert dynamisch einen authentischen Muttersprachler-Clip (LLM + ElevenLabs/TTS)
  if (cleanUrl === '/api/feed/generate' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const language = body.language === 'en' ? 'en' : 'fr';
      const wobblyWords = Array.isArray(body.wobblyWords) ? body.wobblyWords.slice(0, 5) : [];
      const favoriteTopics = Array.isArray(body.favoriteTopics) ? body.favoriteTopics.slice(0, 3) : ['alltag'];
      const userLevel = String(body.userLevel || 'B2');
      const apiKeys = body.apiKeys && typeof body.apiKeys === 'object' ? body.apiKeys : {};

      let generated;
      try {
        generated = await generateDialogueWithLlm({ language, wobblyWords, favoriteTopics, userLevel, apiKeys });
      } catch {
        generated = {
          clip: buildFallbackGeneratedClip({ language, wobblyWords, favoriteTopics, userLevel }),
          llmProvider: 'local-native-template-fallback',
        };
      }

      const clip = generated.clip;
      const fullScript = (clip.segments || []).map((s) => s.text).join(' ');
      const elevenKey = apiKeys.elevenlabs || process.env.ELEVENLABS_API_KEY || '';
      let ttsProvider = 'server_tts_proxy';
      let audioDataUrl = null;

      if (elevenKey && fullScript) {
        try {
          audioDataUrl = await synthesizeWithElevenLabs(fullScript, language, elevenKey);
          ttsProvider = 'elevenlabs:eleven_multilingual_v2';
        } catch {
          ttsProvider = 'server_tts_proxy_fallback';
        }
      }

      const voiceLang = language === 'fr' ? 'fr-FR' : 'en-GB';
      sendJson(res, 200, {
        ok: true,
        llmProvider: generated.llmProvider,
        ttsProvider,
        clip: {
          ...clip,
          isAiGenerated: true,
          ttsProvider,
          audioUrl: audioDataUrl || `/api/tts?lang=${voiceLang}&text=${encodeURIComponent(fullScript.slice(0, 420))}`,
        },
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message || 'Feed generation failed' });
    }
    return;
  }

  // Impliziter Telemetrie-Endpunkt ("Sucht-Sensor")
  if (cleanUrl === '/api/feed/telemetry') {
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const events = Array.isArray(body.events) ? body.events : body.event ? [body.event] : [body];
        for (const ev of events) {
          if (ev && ev.clipId) {
            feedTelemetryLog.push({ ...ev, receivedAt: new Date().toISOString() });
            if (feedTelemetryLog.length > MAX_TELEMETRY_LOG) feedTelemetryLog.shift();
          }
        }
        sendJson(res, 200, { ok: true, stored: feedTelemetryLog.length });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, count: feedTelemetryLog.length, events: feedTelemetryLog.slice(-50) });
      return;
    }
  }

  // CORS-freier Proxy für Google Gemini (AI Studio & Vertex Express AQ.* / AIza*) via x-goog-api-key
  if (cleanUrl === '/api/gemini' && req.method === 'POST') {
    try {
      const payload = await readJsonBody(req, 14 * 1024 * 1024);
      const apiKey = String(payload?.apiKey || process.env.GEMINI_API_KEY || '').trim();
      const model = String(payload?.model || 'gemini-2.5-flash').trim();
      const surface = payload?.surface === 'vertex' && apiKey.startsWith('AQ.') ? 'vertex' : 'studio';
      const body = payload?.body;
      if (!apiKey || !body) {
        sendJson(res, 400, { error: { message: 'missing_apiKey_or_body' } });
        return;
      }
      if (!/^[A-Za-z0-9._-]{2,80}$/.test(model)) {
        sendJson(res, 400, { error: { message: 'invalid_model' } });
        return;
      }
      const targetUrl =
        surface === 'vertex'
          ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`
          : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
      const respText = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(respText);
    } catch (err) {
      sendJson(res, 502, { error: { message: err.message || 'gemini_proxy_failed' } });
    }
    return;
  }

  // CORS-freier Proxy für Google Cloud Text-to-Speech via x-goog-api-key
  if (cleanUrl === '/api/google-tts' && req.method === 'POST') {
    try {
      const payload = await readJsonBody(req, 512 * 1024);
      const apiKey = String(payload?.apiKey || process.env.GOOGLE_TTS_API_KEY || process.env.GEMINI_API_KEY || '').trim();
      const body = payload?.body;
      if (!apiKey || !body) {
        sendJson(res, 400, { error: { message: 'missing_apiKey_or_body' } });
        return;
      }
      const upstream = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
      const respText = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(respText);
    } catch (err) {
      sendJson(res, 502, { error: { message: err.message || 'google_tts_proxy_failed' } });
    }
    return;
  }

  // Kostenloser Multi-Language Übersetzungs-Proxy für den Buch-Reader (ohne API-Key & ohne CORS)
  if (cleanUrl === '/api/translate') {
    const q = (reqUrl.searchParams.get('q') || '').trim().slice(0, 1200);
    const sl = (reqUrl.searchParams.get('sl') || 'auto').trim();
    const tl = (reqUrl.searchParams.get('tl') || 'de').trim();
    if (!q) {
      sendJson(res, 400, { ok: false, error: 'Missing q parameter' });
      return;
    }
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
        sl
      )}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
      });
      if (upstream.ok) {
        const arr = await upstream.json();
        const translated = Array.isArray(arr?.[0])
          ? arr[0].map((seg) => seg?.[0] || '').join('').trim()
          : '';
        if (translated) {
          sendJson(res, 200, { ok: true, translation: translated, provider: 'Google Translate' });
          return;
        }
      }
      const pair = `${sl === 'auto' ? 'en' : sl}|${tl}`;
      const mmRes = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(pair)}`
      );
      if (mmRes.ok) {
        const mm = await mmRes.json();
        const mmText = mm?.responseData?.translatedText?.trim() || '';
        if (mmText) {
          sendJson(res, 200, { ok: true, translation: mmText, provider: 'MyMemory' });
          return;
        }
      }
      sendJson(res, 502, { ok: false, error: 'Keine Übersetzung gefunden' });
    } catch (err) {
      sendJson(res, 502, { ok: false, error: err.message || 'Translate upstream failed' });
    }
    return;
  }

  // Kostenloser TTS-Proxy (en-GB / en-US / fr-FR) für Wörter & Beispielsätze
  if (cleanUrl === '/api/tts') {
    const text = (reqUrl.searchParams.get('text') || '').trim().slice(0, 450);
    const reqLang = reqUrl.searchParams.get('lang');
    const lang = reqLang === 'fr-FR' ? 'fr-FR' : reqLang === 'en-US' ? 'en-US' : 'en-GB';
    if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing text parameter' }));
      return;
    }
    try {
      const mp3 = await fetchTtsMp3(text, lang);
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': mp3.length,
        'Cache-Control': 'public, max-age=86400',
        'X-TTS-Lang': lang,
      });
      res.end(mp3);
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'TTS upstream failed' }));
    }
    return;
  }

  const relPath = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const fullPath = path.resolve(__dirname, relPath);

  if (!fullPath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Oxford 5000 App läuft auf http://127.0.0.1:${PORT}/`);
});
