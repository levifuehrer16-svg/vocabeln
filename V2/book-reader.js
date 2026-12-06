/**
 * book-reader.js — Hybrid PDF / Foto / LaTeX / Kapitel-Reader (V2.3.2)
 *
 * Features:
 *  1. Großes Vollkapitel-Import-Modal (Vollbild-Modus, Auto-Seitenumbruch bei ~320 Wörtern, Drag & Drop)
 *  2. Multi-PDF & Foto-Import (pdf.js + nativer Android PdfRenderer Fallback + IndexedDB Medien-Cache)
 *  3. Urheberrechts-sichere KI-Vision- & Text-Analyse (automatischer Vokabel- & Lernstichpunkt-Fallback bei RECITATION)
 *  4. Multi-Sprachen-Support (EN, FR, ES, LA, IT, PT, NL, RU, EL, JA, ZH, DE + Freitext-Sprache)
 *  5. Null-Verschiebungs-Interlinearglossen (CSS ::before + layoutInterlinearGlosses) & EN<->FR Mini-Übersetzungen
 */

import {
  speakSegmentWithCascade,
  streamTextBySentences,
  stopEngineAudio,
  getSelectedVoiceId,
  listCachedAudioRefsForLesson,
} from './audio-engine.js';
import { recordLearnedWordOnCalendar } from './vocab-calendar.js';
import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';
import { geminiGenerateContent, GEMINI_TEXT_MODELS } from './gemini-client.js';

export const BOOK_READER_STORAGE_KEY = 'vocabeln_book_reader_v1';
const READER_MEDIA_DB_NAME = 'vocabeln_reader_media_v1';
const READER_MEDIA_STORE = 'pages';

export const READER_LANGUAGES = [
  { code: 'en', label: 'Englisch', ttsLang: 'en-GB', translateCode: 'en' },
  { code: 'fr', label: 'Französisch', ttsLang: 'fr-FR', translateCode: 'fr' },
  { code: 'es', label: 'Spanisch', ttsLang: 'es-ES', translateCode: 'es' },
  { code: 'la', label: 'Latein', ttsLang: 'it-IT', translateCode: 'la' },
  { code: 'it', label: 'Italienisch', ttsLang: 'it-IT', translateCode: 'it' },
  { code: 'pt', label: 'Portugiesisch', ttsLang: 'pt-PT', translateCode: 'pt' },
  { code: 'nl', label: 'Niederländisch', ttsLang: 'nl-NL', translateCode: 'nl' },
  { code: 'ru', label: 'Russisch', ttsLang: 'ru-RU', translateCode: 'ru' },
  { code: 'el', label: 'Griechisch / Altgriechisch', ttsLang: 'el-GR', translateCode: 'el' },
  { code: 'ja', label: 'Japanisch', ttsLang: 'ja-JP', translateCode: 'ja' },
  { code: 'zh', label: 'Chinesisch', ttsLang: 'zh-CN', translateCode: 'zh-CN' },
  { code: 'de', label: 'Deutsch', ttsLang: 'de-DE', translateCode: 'de' },
  { code: 'custom', label: 'Andere Sprache…', ttsLang: 'en-GB', translateCode: 'auto' },
];

export const PROMPT_TARGET_LANGUAGES = [
  { code: 'de', label: 'Deutsch', ttsLang: 'de-DE', translateCode: 'de' },
  { code: 'en', label: 'Englisch', ttsLang: 'en-GB', translateCode: 'en' },
  { code: 'fr', label: 'Französisch', ttsLang: 'fr-FR', translateCode: 'fr' },
  { code: 'es', label: 'Spanisch', ttsLang: 'es-ES', translateCode: 'es' },
  { code: 'it', label: 'Italienisch', ttsLang: 'it-IT', translateCode: 'it' },
];

export function getLanguageMeta(code = 'en', customName = '') {
  const cleanCode = String(code || 'en').trim().toLowerCase();
  const base = READER_LANGUAGES.find((l) => l.code === cleanCode) || READER_LANGUAGES[READER_LANGUAGES.length - 1];
  if (cleanCode === 'custom' || !READER_LANGUAGES.some((l) => l.code === cleanCode)) {
    const label = String(customName || '').trim() || (cleanCode !== 'custom' ? code.toUpperCase() : 'Beliebige Sprache');
    return {
      code: cleanCode || 'custom',
      label,
      ttsLang: 'en-GB',
      translateCode: cleanCode && cleanCode !== 'custom' && cleanCode.length <= 5 ? cleanCode : 'auto',
    };
  }
  return base;
}

function renderLangOptionsHtml(selectedCode, list = READER_LANGUAGES) {
  const sel = String(selectedCode || 'en').toLowerCase();
  return list
    .map((l) => `<option value="${escapeHtml(l.code)}" ${l.code === sel ? 'selected' : ''}>${escapeHtml(l.label)}</option>`)
    .join('');
}

const STOP_WORDS = new Set([
  'the','and','that','have','for','not','with','you','this','but','his','from','they','say','her','she',
  'will','one','all','would','there','their','what','out','about','who','get','which','when','make',
  'can','like','time','just','him','know','take','into','year','your','good','some','could','them',
  'see','other','than','then','now','look','only','come','its','over','think','also','back','after',
  'use','two','how','our','work','first','well','way','even','new','want','because','any','these',
  'give','day','most','were','been','was','are','had','has','very','much','more','such','here','where',
  'les','des','une','pour','dans','que','qui','pas','sur','avec','par','plus','tout','mais','comme',
  'son','ses','elle','nous','vous','ils','elles','être','avoir','faire','dire','cette','sont','était',
  'los','las','una','por','con','para','pero','como','más','este','esta','todo','muy','sin','sobre',
]);

const SVG = {
  audio: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  upload: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  copy: '<svg class="lg-svg xs" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  loop: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  check: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
  stop: '<svg class="lg-svg xs" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  sparkles: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>',
  edit: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  camera: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normWord(w) {
  return String(w || '')
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/giu, '');
}

function cleanShortGloss(rawGloss) {
  if (!rawGloss || isMissingOrPlaceholderTranslation(rawGloss)) return '';
  const noParens = String(rawGloss).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const firstPart = noParens.split(/[,;/·]/)[0].trim();
  if (!firstPart) return '';
  return firstPart.length > 16 ? `${firstPart.slice(0, 15).trim()}…` : firstPart;
}

export function isMissingOrPlaceholderTranslation(str) {
  const s = String(str || '').trim();
  if (!s) return true;
  return /noch nicht im lexikon|kontext-vokabel|übersetze mit ki|wird übersetzt|antippen zum bearbeiten|offline — mit ki/i.test(s);
}

/**
 * Detects copyright / recitation refusals across Gemini (finishReason: RECITATION) & chat models.
 */
export function isCopyrightRefusalText(text = '', finishReason = '') {
  const fr = String(finishReason || '').toUpperCase();
  if (fr === 'RECITATION' || fr === 'PROHIBITED_CONTENT' || fr === 'BLOCKLIST') {
    return true;
  }
  const s = String(text || '').trim();
  if (!s) return false;
  return /i\s+cannot\s+(reproduce|transcribe|provide|recite|output)|copyright(?:ed)?|urheberrecht|geschützt(?:es|en)?\s+(?:werk|material|text)|unable\s+to\s+(?:reproduce|transcribe|copy)|cannot\s+copy\s+verbatim|textausgabe\s+nicht\s+möglich/i.test(
    s
  );
}

/**
 * Splits a long chapter text or LaTeX source cleanly into readable ~320-word pages
 * without losing any words, honoring paragraph breaks and LaTeX section headers.
 */
export function splitLongChapterIntoPages(rawText, { isLatex = false, wordsPerPage = 320 } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return [''];

  const countWords = (s) => (String(s || '').trim() ? String(s || '').trim().split(/\s+/).length : 0);
  if (countWords(text) <= Math.max(420, wordsPerPage + 100)) {
    return [text];
  }

  const units = [];
  if (isLatex) {
    const blocks = text.split(/(?=\\(?:section|subsection)\*?\{)|\r?\n\s*\r?\n/);
    for (const b of blocks) {
      const clean = b.trim();
      if (clean) units.push(clean);
    }
  } else {
    let blocks = text.split(/\r?\n\s*\r?\n/).map((b) => b.trim()).filter(Boolean);
    if (blocks.length === 1 && text.includes('\n')) {
      blocks = text.split(/\r?\n/).map((b) => b.trim()).filter(Boolean);
    }
    for (const block of blocks) {
      if (countWords(block) <= wordsPerPage * 1.35) {
        units.push(block);
      } else {
        const sentences = block.split(/(?<=[.!?])\s+/);
        for (const sent of sentences) {
          if (countWords(sent) <= wordsPerPage) {
            units.push(sent);
          } else {
            const words = sent.split(/\s+/);
            for (let i = 0; i < words.length; i += wordsPerPage) {
              units.push(words.slice(i, i + wordsPerPage).join(' '));
            }
          }
        }
      }
    }
  }

  const pages = [];
  let current = [];
  let currentWords = 0;
  for (const u of units) {
    const uw = countWords(u);
    const startsSection = isLatex && /^\\(?:section|subsection)\*?\{/.test(u) && currentWords >= 160;
    if ((currentWords > 0 && currentWords + uw > wordsPerPage) || startsSection) {
      pages.push(current.join('\n\n'));
      current = [u];
      currentWords = uw;
    } else {
      current.push(u);
      currentWords += uw;
    }
  }
  if (current.length) pages.push(current.join('\n\n'));
  return pages.length ? pages : [text];
}

// ============================================================================
// INDEXEDDB PERSISTENT PAGE MEDIA (PHOTOS & PDF RENDERS)
// ============================================================================

let mediaDbPromise = null;
function openReaderMediaDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!mediaDbPromise) {
    mediaDbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(READER_MEDIA_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(READER_MEDIA_STORE)) {
            db.createObjectStore(READER_MEDIA_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return mediaDbPromise;
}

async function savePageMedia(pageId, dataUrl) {
  if (!pageId || !dataUrl) return;
  const db = await openReaderMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(READER_MEDIA_STORE, 'readwrite');
      tx.objectStore(READER_MEDIA_STORE).put({ id: pageId, dataUrl, savedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function loadPageMedia(pageId) {
  if (!pageId) return '';
  const db = await openReaderMediaDb();
  if (!db) return '';
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(READER_MEDIA_STORE, 'readonly');
      const req = tx.objectStore(READER_MEDIA_STORE).get(pageId);
      req.onsuccess = () => resolve(req.result?.dataUrl || '');
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

async function compressImageFileToJpegDataUrl(file, maxSide = 1400, quality = 0.82) {
  const rawDataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden'));
    reader.readAsDataURL(file);
  });

  if (typeof Image === 'undefined' || typeof document === 'undefined') return rawDataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 1000;
        const h = img.naturalHeight || img.height || 1000;
        const maxD = Math.max(w, h);
        const scale = maxD > maxSide ? maxSide / maxD : 1;
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

/**
 * Resolves exact words AND common inflected stems (plural, past tense, -ing, French elisions/agreements)
 * against the local dictionary index.
 */
export function lookupLocalDictionary(surfaceWord, language = 'en', dict = new Map()) {
  if (!dict || dict.size === 0) return null;
  const key = normWord(surfaceWord);
  if (!key || key.length < 2) return null;

  const direct = dict.get(key);
  if (direct) return direct;

  const candidates = [];
  if (language === 'en') {
    if (key.endsWith('ies') && key.length > 4) candidates.push(`${key.slice(0, -3)}y`);
    if (key.endsWith('es') && key.length > 3) candidates.push(key.slice(0, -2));
    if (key.endsWith('s') && key.length > 3) candidates.push(key.slice(0, -1));
    if (key.endsWith('ied') && key.length > 4) candidates.push(`${key.slice(0, -3)}y`);
    if (key.endsWith('ed') && key.length > 4) {
      const base = key.slice(0, -2);
      candidates.push(base, `${base}e`);
      if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
        candidates.push(base.slice(0, -1));
      }
    }
    if (key.endsWith('ing') && key.length > 5) {
      const base = key.slice(0, -3);
      candidates.push(base, `${base}e`);
      if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
        candidates.push(base.slice(0, -1));
      }
    }
    if (key.endsWith('ly') && key.length > 4) candidates.push(key.slice(0, -2));
    if (key.endsWith('er') && key.length > 4) candidates.push(key.slice(0, -2), `${key.slice(0, -2)}e`);
    if (key.endsWith('est') && key.length > 5) candidates.push(key.slice(0, -3), `${key.slice(0, -3)}e`);
  } else if (language === 'fr') {
    const strippedElision = key.replace(/^(?:l|d|s|qu|n|j|c|m|t)'/, '');
    if (strippedElision !== key) candidates.push(strippedElision);
    for (const base of [key, strippedElision]) {
      if (base.endsWith('ées') && base.length > 4) candidates.push(`${base.slice(0, -3)}é`, `${base.slice(0, -3)}er`);
      if (base.endsWith('ée') && base.length > 3) candidates.push(`${base.slice(0, -2)}é`, `${base.slice(0, -2)}er`);
      if (base.endsWith('es') && base.length > 3) candidates.push(base.slice(0, -2), base.slice(0, -1));
      if ((base.endsWith('s') || base.endsWith('x')) && base.length > 3) candidates.push(base.slice(0, -1));
      if (base.endsWith('e') && base.length > 3) candidates.push(base.slice(0, -1));
    }
  } else {
    if (key.endsWith('s') && key.length > 3) candidates.push(key.slice(0, -1));
  }

  for (const cand of candidates) {
    if (cand && dict.has(cand)) {
      return { ...dict.get(cand), _matchedStem: cand };
    }
  }
  return null;
}

/**
 * Multi-tier live translation:
 *  1) Gemini (contextual JSON)
 *  2) OpenAI (contextual JSON)
 *  3) Anthropic Claude (contextual JSON)
 *  4) Local APK / Node `/api/translate` proxy (zero API key, zero CORS!)
 *  5) Public Google gtx / MyMemory fallback (for pure static web)
 */
async function translateWordLive(
  surfaceWord,
  { sourceLang = 'en', sourceLangLabel = 'Englisch', targetLang = 'de', targetLangLabel = 'Deutsch', contextSentence = '', settings = {} }
) {
  const cleanWord = String(surfaceWord || '').trim();
  if (!cleanWord) return null;

  const prompt = `Privater Sprach-Lernassistent: Übersetze das ${sourceLangLabel}-Wort "${cleanWord}" präzise ins ${targetLangLabel} im Kontext dieses kurzen Studiensatzes: "${String(contextSentence || '').slice(0, 260)}".
Antworte AUSSCHLIESSLICH mit gültigem JSON:
{"translation":"kurze Übersetzung (1–4 Wörter)","contextMeaning":"1 kurzer Erklärungssatz im Kontext","example":"1 kurzes neues Beispiel in ${sourceLangLabel}"}`;

  const tryParseAiJson = (rawText) => {
    const m = String(rawText || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const obj = JSON.parse(m[0]);
    if (!obj?.translation || isMissingOrPlaceholderTranslation(obj.translation)) return null;
    return {
      translation: String(obj.translation).trim(),
      contextMeaning: String(obj.contextMeaning || '').trim(),
      example: String(obj.example || '').trim(),
    };
  };

  if (settings?.geminiApiKey?.trim()) {
    try {
      const res = await geminiGenerateContent({
        apiKey: settings.geminiApiKey,
        model: GEMINI_TEXT_MODELS[0],
        fallbackModels: GEMINI_TEXT_MODELS.slice(1),
        body: { contents: [{ role: 'user', parts: [{ text: prompt }] }] },
        timeoutMs: 10000,
      });
      if (res.ok) {
        const parsed = tryParseAiJson(res.text);
        if (parsed) return { ...parsed, provider: `KI (Gemini${res.surface === 'vertex' ? ' Vertex' : ''})` };
      }
    } catch {
      // fall through
    }
  }

  if (settings?.openaiApiKey?.trim()) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      clearTimeout(t);
      if (res.ok) {
        const j = await res.json();
        const parsed = tryParseAiJson(j?.choices?.[0]?.message?.content || '');
        if (parsed) return { ...parsed, provider: 'KI (OpenAI)' };
      }
    } catch {
      // fall through
    }
  }

  if (settings?.anthropicApiKey?.trim()) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'x-api-key': settings.anthropicApiKey.trim(),
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-3-5-haiku-latest',
          max_tokens: 240,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      clearTimeout(t);
      if (res.ok) {
        const j = await res.json();
        const parsed = tryParseAiJson(j?.content?.[0]?.text || '');
        if (parsed) return { ...parsed, provider: 'KI (Claude)' };
      }
    } catch {
      // fall through
    }
  }

  const sl = sourceLang || 'auto';
  const tl = targetLang || 'de';

  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `/api/translate?sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(cleanWord)}`,
      { signal: controller.signal }
    );
    clearTimeout(t);
    if (res.ok) {
      const j = await res.json();
      if (j?.ok && j.translation && j.translation.toLowerCase() !== cleanWord.toLowerCase()) {
        return {
          translation: String(j.translation).trim(),
          contextMeaning: contextSentence ? `Im Kontext: „${contextSentence.slice(0, 140)}“` : '',
          example: contextSentence || '',
          provider: 'Live-Übersetzung',
        };
      }
    }
  } catch {
    // fall through
  }

  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(cleanWord)}`,
      { signal: controller.signal }
    );
    clearTimeout(t);
    if (res.ok) {
      const arr = await res.json();
      const translated = Array.isArray(arr?.[0]) ? arr[0].map((seg) => seg?.[0] || '').join('').trim() : '';
      if (translated && translated.toLowerCase() !== cleanWord.toLowerCase()) {
        return {
          translation: translated,
          contextMeaning: contextSentence ? `Im Kontext: „${contextSentence.slice(0, 140)}“` : '',
          example: contextSentence || '',
          provider: 'Live-Übersetzung',
        };
      }
    }
  } catch {
    // fall through
  }

  try {
    const pair = `${sl === 'auto' ? 'en' : sl}|${tl}`;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(cleanWord)}&langpair=${encodeURIComponent(pair)}`,
      { signal: controller.signal }
    );
    clearTimeout(t);
    if (res.ok) {
      const j = await res.json();
      const translated = j?.responseData?.translatedText?.trim() || '';
      if (translated && translated.toLowerCase() !== cleanWord.toLowerCase()) {
        return {
          translation: translated,
          contextMeaning: contextSentence ? `Im Kontext: „${contextSentence.slice(0, 140)}“` : '',
          example: contextSentence || '',
          provider: 'Live-Übersetzung',
        };
      }
    }
  } catch {
    // offline
  }

  return null;
}

/**
 * Multimodal Vision AI caller (Gemini -> OpenAI -> Anthropic) with explicit copyright-refusal detection.
 */
async function callMultimodalAi({ imageDataUrl = '', prompt, settings = {} }) {
  const cleanB64 = imageDataUrl ? imageDataUrl.replace(/^data:image\/[a-zA-Z+]+;base64,/, '') : '';
  const mimeMatch = imageDataUrl ? imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/) : null;
  const mimeType = mimeMatch?.[1] || 'image/jpeg';

  // Tier 1: Gemini (AI Studio & Vertex Express AQ.* / AIza* via CORS-free proxy)
  if (settings?.geminiApiKey?.trim()) {
    try {
      const parts = [{ text: prompt }];
      if (cleanB64) parts.push({ inline_data: { mime_type: mimeType, data: cleanB64 } });
      const res = await geminiGenerateContent({
        apiKey: settings.geminiApiKey,
        model: GEMINI_TEXT_MODELS[0],
        fallbackModels: GEMINI_TEXT_MODELS.slice(1),
        body: { contents: [{ role: 'user', parts }] },
        timeoutMs: 24000,
      });
      if (res.ok) {
        const text = res.text || '';
        const finishReason = res.finishReason || '';
        if (isCopyrightRefusalText(text, finishReason)) {
          return { refused: true, provider: 'Gemini', finishReason, raw: text };
        }
        if (text.trim()) return { ok: true, text, provider: `KI (Gemini${res.surface === 'vertex' ? ' Vertex' : ''})` };
      }
    } catch {
      // fall through
    }
  }

  // Tier 2: OpenAI
  if (settings?.openaiApiKey?.trim()) {
    try {
      const content = [{ type: 'text', text: prompt }];
      if (imageDataUrl) {
        content.push({ type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } });
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22000);
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          messages: [{ role: 'user', content }],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const j = await res.json();
        const text = j?.choices?.[0]?.message?.content || '';
        const finishReason = j?.choices?.[0]?.finish_reason || '';
        if (isCopyrightRefusalText(text, finishReason)) {
          return { refused: true, provider: 'OpenAI', finishReason, raw: text };
        }
        if (text.trim()) return { ok: true, text, provider: 'KI (OpenAI)' };
      }
    } catch {
      // fall through
    }
  }

  // Tier 3: Anthropic Claude
  if (settings?.anthropicApiKey?.trim()) {
    try {
      const content = [];
      if (cleanB64) {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, data: cleanB64 },
        });
      }
      content.push({ type: 'text', text: prompt });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22000);
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'x-api-key': settings.anthropicApiKey.trim(),
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-3-5-haiku-latest',
          max_tokens: 1800,
          messages: [{ role: 'user', content }],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const j = await res.json();
        const text = j?.content?.[0]?.text || '';
        if (isCopyrightRefusalText(text, j?.stop_reason || '')) {
          return { refused: true, provider: 'Claude', raw: text };
        }
        if (text.trim()) return { ok: true, text, provider: 'KI (Claude)' };
      }
    } catch {
      // fall through
    }
  }

  return { ok: false, noKey: !(settings?.geminiApiKey?.trim() || settings?.openaiApiKey?.trim() || settings?.anthropicApiKey?.trim()) };
}

/**
 * Copyright-safe Vision OCR + vocabulary extraction for photographed book pages or scanned PDFs.
 * Automatically degrades to sparse Vocab + Study-Notes mode (zero verbatim text) on RECITATION.
 */
async function extractPageTextAndVocabWithAi(
  imageDataUrl,
  { sourceLangLabel = 'Englisch', targetLangLabel = 'Deutsch', settings = {} } = {}
) {
  const parseJsonPayload = (raw) => {
    const m = String(raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  };

  // Step A: Private-study OCR + challenging vocabulary extraction
  const ocrPrompt = `Privates persönliches Sprachstudium (Barrierefreiheit & Vokabelhilfe auf einem eigenen Lernfoto, keine Weitergabe).
Aufgabe für diese fotografierte Lernseite (${sourceLangLabel} -> ${targetLangLabel}):
1. Lies den sichtbaren Textausschnitt aus dem Foto für die interaktive Wort-für-Wort-Leseansicht.
2. Erstelle 2-3 knappe Lernstichpunkte auf ${targetLangLabel}.
3. Extrahiere die 6-10 anspruchsvollsten ${sourceLangLabel}-Vokabeln (keine simplen Alltagswörter).
Antworte AUSSCHLIESSLICH als gültiges JSON:
{
  "text": "erkannter Textausschnitt der Seite",
  "summary": "kurze Lernzusammenfassung in Stichpunkten (${targetLangLabel})",
  "words": [
    {"word":"Vokabel","translation":"kurze ${targetLangLabel}e Bedeutung","contextMeaning":"1 kurzer Erklärsatz","example":"1 selbst formulierter Beispielsatz auf ${sourceLangLabel}"}
  ]
}`;

  const firstTry = await callMultimodalAi({ imageDataUrl, prompt: ocrPrompt, settings });
  if (firstTry.ok) {
    const obj = parseJsonPayload(firstTry.text);
    if (obj && (obj.text || (Array.isArray(obj.words) && obj.words.length))) {
      return {
        text: String(obj.text || '').trim(),
        summary: String(obj.summary || '').trim(),
        words: Array.isArray(obj.words) ? obj.words : [],
        mode: 'ocr',
        provider: firstTry.provider,
      };
    }
    return {
      text: String(firstTry.text || '').trim(),
      summary: '',
      words: [],
      mode: 'ocr',
      provider: firstTry.provider,
    };
  }

  // Step B: Copyright-safe retry (zero verbatim transcription; only sparse vocab + own study notes!)
  const safeVocabPrompt = `Urheberrechtsfreundlicher Vokabel-Modus für privates Sprachstudium (${sourceLangLabel} -> ${targetLangLabel}):
Gib KEINEN Originaltext des Buches wortwörtlich wieder und zitiere keine Absätze!
Analysiere das beigefügte Lernfoto ausschließlich für:
1) 2-3 kurze Lernstichpunkte in eigenen Worten auf ${targetLangLabel} (summary), und
2) 6-10 anspruchsvolle einzelne Vokabeln daraus (words) mit selbst verfassten Beispielsätzen.
Antworte NUR mit gültigem JSON:
{
  "summary": "2-3 kurze Stichpunkte auf ${targetLangLabel} in eigenen Worten",
  "words": [
    {"word":"Einzelwort","translation":"kurze ${targetLangLabel}e Übersetzung","contextMeaning":"kurze Bedeutungsnotiz","example":"1 neu formulierter Beispielsatz auf ${sourceLangLabel}"}
  ]
}`;

  const safeTry = await callMultimodalAi({ imageDataUrl, prompt: safeVocabPrompt, settings });
  if (safeTry.ok) {
    const obj = parseJsonPayload(safeTry.text) || {};
    return {
      text: '',
      summary: String(obj.summary || '').trim(),
      words: Array.isArray(obj.words) ? obj.words : [],
      mode: 'vocab_only',
      provider: safeTry.provider,
    };
  }

  return { text: '', summary: '', words: [], mode: 'offline', noKey: firstTry.noKey };
}

/**
 * Pure helper to build a multi-language copyright-safe AI prompt (for LaTeX zero-shift glossing or JSON word import).
 */
export function buildBookAiPrompt({
  kind = 'latex',
  sourceLang = 'en',
  sourceCustomName = '',
  targetLang = 'de',
  masteredCount = 0,
  textSample = '',
} = {}) {
  const srcMeta = getLanguageMeta(sourceLang, sourceCustomName);
  const tgtMeta = PROMPT_TARGET_LANGUAGES.find((t) => t.code === targetLang) || PROMPT_TARGET_LANGUAGES[0];

  let grammarHint = '';
  if (srcMeta.code === 'la' || srcMeta.code === 'el') {
    grammarHint = `- Gib bei konjugierten/deklinierten Formen kurz die Grundform / Stammformen in der Erklärung mit an.\n`;
  } else if (['fr', 'es', 'it', 'pt'].includes(srcMeta.code)) {
    grammarHint = `- Gib bei Nomen das Geschlecht/Artikel und bei Verben den Infinitiv mit an.\n`;
  }

  const trimmedSample = String(textSample || '').slice(0, 3200);

  if (kind === 'latex') {
    return `Du bist ein präziser Literatur- und Sprach-Assistent (${srcMeta.label} -> ${tgtMeta.label}).
Privater Sprach-Lernkontext (keine Veröffentlichung): Arbeite AUSSCHLIESSLICH mit dem unten vom Lernenden bereitgestellten kurzen Textausschnitt/Foto und reproduziere keine externen Buchinhalte aus deinem Trainingswissen.
Aufgabe: Annotiere den bereitgestellten Text in ${srcMeta.label} (oder das beigefügte Foto) als sauberen LaTeX-Lernauszug mit winzigen ${tgtMeta.label}en Zwischenzeilen-Übersetzungen.
Wichtige Layout- & Lesefluss-Regeln:
- Markiere NUR die 4 bis 8 wirklich anspruchsvollen / sinnwichtigen Wörter (ab B2/C1 bzw. seltene Vokabeln; ich habe bereits ${masteredCount} Grundwörter gemeistert — einfache Alltagswörter NICHT übersetzen!).
- Definiere in der Präambel dieses Null-Verschiebungs-Makro (damit Wörter im Textfluss NIEMALS auseinanderrutschen):
  \\newcommand{\\gloss}[2]{\\leavevmode\\smash{\\raisebox{1.25ex}{\\makebox[0pt][l]{\\tiny\\sffamily\\color{gray}#2}}}#1}
- Setze \\linespread{1.85} für angenehmen vertikalen Platz zwischen den Zeilen.
- Nutze für jedes übersetzte Wort exakt: \\gloss{Originalwort}{kurze ${tgtMeta.label}e Bedeutung}
${grammarHint}- Gib am Ende eine kompakte Vokabelliste der markierten Wörter aus.

Text (${srcMeta.label}):
"""
${trimmedSample || '[Hier dein Foto anhängen oder Text einfügen]'}
"""`;
  }

  return `Du bist ein Sprach-Coach (${srcMeta.label} -> ${tgtMeta.label}) für privates Selbststudium.
Urheberrechts-Regel: Gib KEINEN Originaltext des Buches wieder und zitiere keine Absätze, sondern extrahiere AUSSCHLIESSLICH die 5–8 wichtigsten schwierigen/selteneren Vokabeln aus dem bereitgestellten Studientext/Foto.
${grammarHint}Antworte AUSSCHLIESSLICH mit gültigem JSON zum direkten Re-Import in meine Vocabeln-App:
{
  "words": [
    {
      "word": "Originalwort (${srcMeta.label})",
      "translation": "kurze ${tgtMeta.label}e Übersetzung",
      "contextMeaning": "1 präziser Satz zur Bedeutung genau in dieser Stelle (auf ${tgtMeta.label})",
      "example": "1 neuer selbst formulierter Beispielsatz auf ${srcMeta.label}"
    }
  ]
}

Text (${srcMeta.label}):
"""
${trimmedSample || '[Hier dein Foto anhängen oder Text einfügen]'}
"""`;
}

function createSampleLessons() {
  return [
    {
      id: 'lesson_demo_fable',
      title: 'Beispiel-Lektüre: Die Versammlung auf dem Hügelhof (EN)',
      language: 'en',
      customLanguageName: '',
      format: 'text',
      updatedAt: new Date().toISOString(),
      pages: [
        {
          id: 'p1',
          label: 'Seite 1',
          text:
            'At dusk, the elderly shepherd gathered the entire community inside the wooden barn to deliver a solemn warning. For decades, he explained, their relentless toil had yielded abundant harvests, yet the ledger remained shrouded in ambiguity. Whenever anyone questioned the uneven distribution of grain, the overseer offered plausible excuses and promised imminent reform. Still, the younger listeners began to discern a troubling contradiction between lofty rhetoric and daily deprivation.',
          latex: '',
        },
        {
          id: 'p2',
          label: 'Seite 2 (LaTeX-Beispiel)',
          text:
            'By winter, subtle amendments appeared on the barn wall. Although the assembly had initially embraced strict equality, gradual complacency allowed a shrewd clique to consolidate privilege and silence dissent.',
          latex:
            '\\section*{Kapitel 2 — Die stillen Änderungen}\nBy winter, subtle \\gloss{amendments}{Änderungen} appeared on the barn wall. Although the assembly had initially embraced strict equality, gradual \\ruby{complacency}{Selbstzufriedenheit} allowed a \\emph{shrewd} clique to \\overset{\\text{festigen}}{consolidate} privilege and silence \\ruby{dissent}{Widerspruch}.',
        },
      ],
      cards: {
        solemn: {
          id: 'book_solemn',
          word: 'solemn',
          translation: 'ernst, feierlich',
          contextMeaning: 'Hier: eine eindringliche, schwerwiegende Warnung ohne jeden Scherz.',
          example: 'He spoke in a solemn voice before the assembly.',
          language: 'en',
          provider: 'Lexikon',
          source: 'book_reader',
        },
        ambiguity: {
          id: 'book_ambiguity',
          word: 'ambiguity',
          translation: 'Mehrdeutigkeit, Unklarheit',
          contextMeaning: 'Bewusst unklare Buchführung, die Fragen erschwert.',
          example: 'The contract left too much room for ambiguity.',
          language: 'en',
          provider: 'Lexikon',
          source: 'book_reader',
        },
        complacency: {
          id: 'book_complacency',
          word: 'complacency',
          translation: 'Selbstgefälligkeit',
          contextMeaning: 'Unkritisches Zurücklehnen, während Rechte schwinden.',
          example: 'Complacency is the enemy of progress.',
          language: 'en',
          provider: 'Lexikon',
          source: 'book_reader',
        },
        dissent: {
          id: 'book_dissent',
          word: 'dissent',
          translation: 'Widerspruch',
          contextMeaning: 'Offene Kritik gegen die herrschende Gruppe.',
          example: 'Peaceful dissent strengthens democracy.',
          language: 'en',
          provider: 'Lexikon',
          source: 'book_reader',
        },
      },
      manualUnderlines: {},
      audioCacheRefs: [],
    },
  ];
}

function createDefaultStore() {
  return {
    version: 2,
    activeLessonId: 'lesson_demo_fable',
    activePageIdx: 0,
    glossMode: 1, // 0 = Pur, 1 = Fokus (max 3-5 Wörter/Seite), 2 = Interlinear (Null-Verschiebung)
    maxHighlightsPerPage: 4,
    promptTargetLang: 'de',
    lessons: createSampleLessons(),
  };
}

let pdfJsPromise = null;
async function loadPdfJs() {
  if (typeof window === 'undefined') return null;
  if (window.pdfjsLib) return window.pdfjsLib;
  if (!pdfJsPromise) {
    const cdns = [
      {
        lib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
        worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
      },
      {
        lib: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
        worker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
      },
      {
        lib: 'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js',
        worker: 'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
      },
    ];
    pdfJsPromise = (async () => {
      for (const cdn of cdns) {
        const loaded = await new Promise((resolve) => {
          const s = document.createElement('script');
          let done = false;
          const finish = (val) => {
            if (!done) {
              done = true;
              resolve(val);
            }
          };
          const timer = setTimeout(() => finish(null), 6000);
          s.src = cdn.lib;
          s.onload = () => {
            clearTimeout(timer);
            if (window.pdfjsLib) {
              window.pdfjsLib.GlobalWorkerOptions.workerSrc = cdn.worker;
              finish(window.pdfjsLib);
            } else {
              finish(null);
            }
          };
          s.onerror = () => {
            clearTimeout(timer);
            finish(null);
          };
          document.head.appendChild(s);
        });
        if (loaded) return loaded;
      }
      pdfJsPromise = null;
      return null;
    })();
  }
  return pdfJsPromise;
}

/**
 * Collision- & edge-guard pass for floating ::before interlinear glosses.
 * Guarantees glosses never overflow off the right margin or overlap horizontally on the same visual line.
 */
export function layoutInterlinearGlosses(canvasEl) {
  if (!canvasEl) return;
  const canvasRect = canvasEl.getBoundingClientRect();
  if (!canvasRect || canvasRect.width <= 0) return;

  const els = Array.from(canvasEl.querySelectorAll('.br-word.interlinear[data-gloss]'));
  for (const el of els) {
    el.classList.remove('gloss-align-right', 'gloss-hidden');
  }

  const lineRightOccupied = new Map();
  for (const el of els) {
    const gloss = (el.dataset.gloss || '').trim();
    if (!gloss) continue;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0) continue;

    const lineKey = Math.round(rect.top / 18);
    const estW = Math.min(gloss.length, 15) * 6.5 + 4;

    let effLeft = rect.left;
    let effRight = rect.left + estW;
    if (effRight > canvasRect.right - 4) {
      el.classList.add('gloss-align-right');
      effLeft = rect.right - estW;
      effRight = rect.right;
    }

    const prevRight = lineRightOccupied.get(lineKey) ?? -Infinity;
    const isManual = el.dataset.manual === '1';
    if (!isManual && effLeft < prevRight + 4) {
      el.classList.add('gloss-hidden');
    } else {
      lineRightOccupied.set(lineKey, Math.max(prevRight, effRight));
    }
  }
}

export function createBookReaderController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress,
  getSettings,
  onAddWordToLoop,
  onMarkMastered,
  onContextChanged,
  showToast,
}) {
  let store = loadStore();
  let hostEl = null;
  let activePopover = null; // { wordKey, card, loading, editing, wordEl }
  let popoverReqToken = 0;
  let isStreamingAudio = false;
  let streamToken = 0;
  let showAddPanel = false;
  let modalFullscreen = false;
  let draftChapterTitle = '';
  let draftChapterText = '';
  let autoSplitLongText = true;
  let showPromptPanel = false;
  let pdfPreviewDataUrls = {};
  let autoFillInFlightPageKey = '';
  let isManualFillBusy = false;
  let isAiAnalyzeBusy = false;
  let pdfUpgradeMode = false;

  function loadStore() {
    try {
      const raw = localStorage.getItem(BOOK_READER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.lessons) && parsed.lessons.length > 0) {
          return { ...createDefaultStore(), ...parsed };
        }
      }
    } catch {
      // ignore
    }
    return createDefaultStore();
  }

  function saveStore() {
    try {
      localStorage.setItem(BOOK_READER_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore
    }
  }

  function getActiveLesson() {
    return store.lessons.find((l) => l.id === store.activeLessonId) || store.lessons[0];
  }

  function buildDictionaryIndex(language = 'en') {
    const map = new Map();
    if (language === 'fr') {
      for (const w of getFrenchVocab?.() || []) {
        const k = normWord(w.word);
        if (k && !map.has(k)) map.set(k, w);
      }
      return map;
    }
    if (language === 'en') {
      for (const w of getAllVocab?.() || []) {
        const k = normWord(w.word);
        if (k && !map.has(k)) map.set(k, w);
      }
      return map;
    }
    return map;
  }

  function selectUltraLeanHighlights(text, lesson, pageId) {
    const progress = getUserProgress?.() || {};
    const dict = buildDictionaryIndex(lesson.language);
    const manualSet = new Set((lesson.manualUnderlines?.[pageId] || []).map(normWord));
    const cardKeys = new Set(Object.keys(lesson.cards || {}).map(normWord));

    const tokens = String(text || '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];
    const freq = new Map();
    for (const t of tokens) {
      const k = normWord(t);
      if (k.length < 4 || STOP_WORDS.has(k)) continue;
      freq.set(k, (freq.get(k) || 0) + 1);
    }

    const candidates = [];
    for (const [key, count] of freq.entries()) {
      const dictEntry = lookupLocalDictionary(key, lesson.language, dict);
      const prog = dictEntry ? progress[dictEntry.id] : null;
      if (prog?.status === 'mastered' && !manualSet.has(key)) continue;

      let score = 0;
      if (manualSet.has(key)) score += 1000;
      if (cardKeys.has(key)) score += 120;
      if (dictEntry) {
        const lvl = dictEntry.level || 'B1';
        if (lvl === 'C1') score += 90;
        else if (lvl === 'B2') score += 70;
        else if (lvl === 'B1') score += 35;
        else if (lvl === 'A1' || lvl === 'A2') score -= 40;
        if (prog?.timesAgain > 0) score += 55;
      } else if (key.length >= 7) {
        score += 55;
      }
      score += Math.min(20, count * 6);
      score += Math.min(18, (key.length - 5) * 2);

      if (score >= 45 || manualSet.has(key)) {
        candidates.push({ key, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const limit = Math.max(3, Math.min(5, store.maxHighlightsPerPage || 4));
    const chosen = new Set();
    for (const mk of manualSet) chosen.add(mk);
    for (const c of candidates) {
      if (chosen.size >= limit && !manualSet.has(c.key)) break;
      chosen.add(c.key);
    }
    return { chosen, dict, manualSet };
  }

  function extractSentenceContaining(text, word) {
    const sentences = String(text || '').split(/(?<=[.!?])\s+/);
    const escaped = String(word || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      const re = new RegExp(`(^|[^\\p{L}])${escaped}([^\\p{L}]|$)`, 'iu');
      return sentences.find((s) => re.test(s)) || '';
    } catch {
      return sentences.find((s) => s.toLowerCase().includes(String(word).toLowerCase())) || '';
    }
  }

  async function generateLiveFlashcard(surfaceWord, lesson, pageText, { forceAi = false } = {}) {
    const key = normWord(surfaceWord);
    const existing = lesson.cards?.[key];
    if (!forceAi && existing && !isMissingOrPlaceholderTranslation(existing.translation)) {
      return existing;
    }

    const dict = buildDictionaryIndex(lesson.language);
    const dictHit = forceAi ? null : lookupLocalDictionary(surfaceWord, lesson.language, dict);
    const contextSentence = extractSentenceContaining(pageText, surfaceWord);
    const srcMeta = getLanguageMeta(lesson.language, lesson.customLanguageName);
    const tgtMeta = PROMPT_TARGET_LANGUAGES.find((t) => t.code === (store.promptTargetLang || 'de')) || PROMPT_TARGET_LANGUAGES[0];

    let card = {
      id: existing?.id || `book_${lesson.id}_${key}`,
      word: surfaceWord,
      translation: dictHit?.translation || (existing && !isMissingOrPlaceholderTranslation(existing.translation) ? existing.translation : ''),
      contextMeaning:
        dictHit?.mnemonic ||
        (dictHit?._matchedStem ? `Grundform: ${dictHit.word}. ` : '') +
          (contextSentence ? `Im Text: „${contextSentence.slice(0, 140)}“` : ''),
      example: dictHit?.example || contextSentence || '',
      level: dictHit?.level || 'Buch',
      language: lesson.language || 'en',
      provider: dictHit ? 'Lexikon' : '',
      source: 'book_longpress',
      createdAt: existing?.createdAt || new Date().toISOString(),
    };

    if (isMissingOrPlaceholderTranslation(card.translation) || forceAi) {
      const live = await translateWordLive(surfaceWord, {
        sourceLang: srcMeta.translateCode,
        sourceLangLabel: srcMeta.label,
        targetLang: tgtMeta.translateCode,
        targetLangLabel: tgtMeta.label,
        contextSentence,
        settings: getSettings?.() || {},
      });
      if (live?.translation) {
        card.translation = live.translation;
        if (live.contextMeaning) card.contextMeaning = live.contextMeaning;
        if (live.example) card.example = live.example;
        card.provider = live.provider || 'Live-Übersetzung';
      } else if (!card.translation) {
        card.translation = 'Offline — mit KI nachschlagen oder bearbeiten';
        card.provider = 'Offline';
      }
    }

    if (!lesson.cards) lesson.cards = {};
    lesson.cards[key] = card;
    saveStore();
    if (!isMissingOrPlaceholderTranslation(card.translation)) {
      recordLearnedWordOnCalendar({
        id: card.id,
        word: card.word,
        translation: card.translation,
        language: card.language,
        source: 'book_longpress',
      });
    }
    return card;
  }

  function renderLatexToInteractiveHtml(latexSrc, lesson, pageId, plainFallback) {
    let src = String(latexSrc || '').trim();
    if (!src) return renderPlainTextToInteractiveHtml(plainFallback, lesson, pageId);

    const latexGlossMap = new Map();
    src = src.replace(/\\gloss\{([^}]+)\}\{([^}]+)\}/g, (_, word, gloss) => {
      const cleanW = word.replace(/[{}]/g, '').trim();
      latexGlossMap.set(normWord(cleanW), gloss.trim());
      return cleanW;
    });
    src = src.replace(/\\overset\{(?:\\tiny|\\scriptsize|\s)*(?:\\textsf|\\text)?\{([^}]+)\}\}\{(?:\\textbf|\\emph)?\{?([^}]+)\}?\}/g, (_, gloss, word) => {
      const cleanW = word.replace(/[{}]/g, '').trim();
      latexGlossMap.set(normWord(cleanW), gloss.trim());
      return cleanW;
    });
    src = src.replace(/\\ruby\{([^}]+)\}\{([^}]+)\}/g, (_, word, gloss) => {
      const cleanW = word.trim();
      latexGlossMap.set(normWord(cleanW), gloss.trim());
      return cleanW;
    });

    const lines = src.split(/\n+/);
    const strippedText = src.replace(/\\[a-zA-Z]+\*?(\{[^}]*\})?/g, ' ');
    const { chosen, dict, manualSet } = selectUltraLeanHighlights(strippedText, lesson, pageId);

    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';
        const secMatch = trimmed.match(/^\\section\*?\{([^}]+)\}$/);
        if (secMatch) return `<h3 class="br-latex-h3">${escapeHtml(secMatch[1])}</h3>`;
        const subMatch = trimmed.match(/^\\subsection\*?\{([^}]+)\}$/);
        if (subMatch) return `<h4 class="br-latex-h4">${escapeHtml(subMatch[1])}</h4>`;
        if (
          /^\\(begin|end)\{(itemize|enumerate|document)\}/.test(trimmed) ||
          /^\\(documentclass|usepackage|linespread|newcommand)/.test(trimmed)
        ) {
          return '';
        }
        const cleaned = trimmed
          .replace(/^\\item\s+/, '• ')
          .replace(/\\textbf\{([^}]+)\}/g, '$1')
          .replace(/\\emph\{([^}]+)\}/g, '$1')
          .replace(/\\textit\{([^}]+)\}/g, '$1');
        return `<p class="br-para">${tokenizeParagraphHtml(cleaned, lesson, chosen, dict, latexGlossMap, manualSet)}</p>`;
      })
      .join('');
  }

  function renderPlainTextToInteractiveHtml(text, lesson, pageId) {
    const { chosen, dict, manualSet } = selectUltraLeanHighlights(text, lesson, pageId);
    const paras = String(text || '').split(/\n{2,}|\r?\n/).filter((p) => p.trim());
    return paras.map((p) => `<p class="br-para">${tokenizeParagraphHtml(p, lesson, chosen, dict, null, manualSet)}</p>`).join('');
  }

  function tokenizeParagraphHtml(paragraph, lesson, chosenSet, dict, extraGlossMap, manualSet = new Set()) {
    const parts = String(paragraph || '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|[^\p{L}\p{N}]+/gu) || [];
    let wordsSinceLastGloss = 99;

    return parts
      .map((part) => {
        if (!/\p{L}/u.test(part)) return escapeHtml(part);
        const key = normWord(part);
        const card = lesson.cards?.[key];
        const dictHit = lookupLocalDictionary(part, lesson.language, dict);
        const latexGloss = extraGlossMap?.get(key);
        const isManual = Boolean(extraGlossMap?.has(key) || manualSet?.has(key));
        const isHighlighted = store.glossMode > 0 && (chosenSet.has(key) || isManual);

        const rawGloss = latexGloss || (!isMissingOrPlaceholderTranslation(card?.translation) ? card.translation : '') || dictHit?.translation || '';
        const shortGloss = cleanShortGloss(rawGloss);

        if (store.glossMode === 2 && isHighlighted && shortGloss) {
          const emitGloss = isManual || wordsSinceLastGloss >= 2;
          if (emitGloss) {
            wordsSinceLastGloss = 0;
            return `<span class="br-word underlined interlinear" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}" data-gloss="${escapeHtml(shortGloss)}" data-manual="${isManual ? '1' : '0'}">${escapeHtml(part)}</span>`;
          }
          wordsSinceLastGloss += 1;
          return `<span class="br-word underlined" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}">${escapeHtml(part)}</span>`;
        }

        wordsSinceLastGloss += 1;
        if (isHighlighted) {
          return `<span class="br-word underlined" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}"${shortGloss ? ` data-gloss="${escapeHtml(shortGloss)}"` : ''}>${escapeHtml(part)}</span>`;
        }
        return `<span class="br-word" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}">${escapeHtml(part)}</span>`;
      })
      .join('');
  }

  /**
   * Automatically translates missing highlighted words on the current page (max 8 per batch)
   * when entering Interlinear mode or when clicking "Glossen füllen (KI)".
   */
  async function fillMissingGlossesForPage(lesson, page, { manualTrigger = false } = {}) {
    const canvas = hostEl?.querySelector('#br-text-canvas');
    if (!canvas) return;
    const underlinedEls = Array.from(canvas.querySelectorAll('.br-word.underlined'));
    const missing = [];
    const seen = new Set();
    for (const el of underlinedEls) {
      const k = el.dataset.key;
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const hasGloss = el.dataset.gloss && !isMissingOrPlaceholderTranslation(el.dataset.gloss);
      const card = lesson.cards?.[k];
      if (!hasGloss && (!card || isMissingOrPlaceholderTranslation(card.translation))) {
        missing.push({ surface: el.dataset.word, key: k });
      }
    }
    if (!missing.length) {
      if (manualTrigger) showToast?.('Alle markierten Wörter haben bereits eine Übersetzung.');
      return;
    }

    if (manualTrigger) {
      isManualFillBusy = true;
      showToast?.(`Übersetze ${Math.min(missing.length, 8)} Wörter mit KI…`);
    }

    const batch = missing.slice(0, 8);
    const text = page.text || page.latex || '';
    for (let i = 0; i < batch.length; i += 2) {
      const slice = batch.slice(i, i + 2);
      await Promise.all(slice.map((item) => generateLiveFlashcard(item.surface, lesson, text, { forceAi: false })));
      if (hostEl && getActiveLesson()?.id === lesson.id) {
        const curCanvas = hostEl.querySelector('#br-text-canvas');
        if (curCanvas) {
          for (const item of slice) {
            const c = lesson.cards?.[item.key];
            const sg = cleanShortGloss(c?.translation);
            if (sg) {
              curCanvas.querySelectorAll(`.br-word.underlined[data-key="${CSS.escape(item.key)}"]`).forEach((node) => {
                node.dataset.gloss = sg;
                if (store.glossMode === 2) node.classList.add('interlinear');
              });
            }
          }
          layoutInterlinearGlosses(curCanvas);
        }
      }
    }

    isManualFillBusy = false;
    if (manualTrigger && hostEl) {
      render(hostEl);
      showToast?.(`${batch.length} Buch-Glossen aktualisiert!`);
    }
  }

  /**
   * 1-Click Copyright-Safe Page AI Analysis:
   * - On photo/scanned pages without text -> runs Vision OCR + copyright-safe Vocab fallback.
   * - On text pages -> extracts sparse challenging words[] JSON (never echoes text) and adds cards/glosses.
   */
  async function analyzePageWithAi(lesson, page) {
    if (isAiAnalyzeBusy) return;
    isAiAnalyzeBusy = true;
    if (hostEl) render(hostEl);

    try {
      const srcMeta = getLanguageMeta(lesson.language, lesson.customLanguageName);
      const tgtMeta = PROMPT_TARGET_LANGUAGES.find((t) => t.code === (store.promptTargetLang || 'de')) || PROMPT_TARGET_LANGUAGES[0];
      const settings = getSettings?.() || {};
      const imgData = pdfPreviewDataUrls[page.id] || (await loadPageMedia(page.id));
      if (imgData) pdfPreviewDataUrls[page.id] = imgData;

      const rawText = (page.text || '').trim();
      const needsVision =
        Boolean(imgData) &&
        (page.hasImage ||
          rawText.length < 80 ||
          /Kein eingebetteter PDF-Text|Foto-Seite|Offline-Modus/.test(rawText));

      if (needsVision && imgData) {
        showToast?.('KI analysiert Buchseite / Foto (urheberrechts-sicher)…');
        const res = await extractPageTextAndVocabWithAi(imgData, {
          sourceLangLabel: srcMeta.label,
          targetLangLabel: tgtMeta.label,
          settings,
        });
        if (res.noKey) {
          showToast?.('Bitte Gemini-, OpenAI- oder Claude-Key in Einstellungen hinterlegen (Foto bleibt geladen).');
          return;
        }
        if (res.summary) page.aiSummary = res.summary;
        if (res.text && res.text.length > 25) {
          page.text = res.text;
        } else if (res.mode === 'vocab_only' && res.words?.length) {
          page.text = `${res.summary ? `${res.summary}\n\n` : ''}Kernvokabeln dieser Seite: ${res.words
            .map((w) => w.word)
            .filter(Boolean)
            .join(' · ')}.`;
        }

        let added = 0;
        if (!lesson.cards) lesson.cards = {};
        if (!lesson.manualUnderlines) lesson.manualUnderlines = {};
        if (!Array.isArray(lesson.manualUnderlines[page.id])) lesson.manualUnderlines[page.id] = [];

        for (const w of res.words || []) {
          if (!w?.word || !w?.translation) continue;
          const k = normWord(w.word);
          lesson.cards[k] = {
            ...(lesson.cards[k] || {}),
            id: `book_${lesson.id}_${k}`,
            word: w.word,
            translation: w.translation,
            contextMeaning: w.contextMeaning || '',
            example: w.example || '',
            language: lesson.language,
            provider: res.provider || 'KI-Vision',
            source: 'book_ai_vision',
          };
          if (!lesson.manualUnderlines[page.id].includes(k)) {
            lesson.manualUnderlines[page.id].push(k);
          }
          recordLearnedWordOnCalendar({
            id: lesson.cards[k].id,
            word: w.word,
            translation: w.translation,
            language: lesson.language,
            source: 'book_ai_vision',
          });
          added++;
        }
        lesson.updatedAt = new Date().toISOString();
        saveStore();
        showToast?.(
          res.mode === 'vocab_only'
            ? `Urheberrechts-Modus: ${added} Vokabeln + Stichpunkte direkt aus dem Foto extrahiert!`
            : `KI-Erkennung fertig: ${added} Vokabeln markiert!`
        );
      } else {
        // Text page -> sparse JSON words[] extraction (no verbatim reproduction)
        const prompt = buildBookAiPrompt({
          kind: 'json',
          sourceLang: lesson.language,
          sourceCustomName: lesson.customLanguageName,
          targetLang: tgtMeta.code,
          masteredCount: Object.values(getUserProgress?.() || {}).filter((p) => p?.status === 'mastered').length,
          textSample: page.text || page.latex || '',
        });
        const aiRes = await callMultimodalAi({ prompt, settings });
        if (aiRes.ok) {
          const m = aiRes.text.match(/\{[\s\S]*\}/);
          if (m) {
            const parsed = JSON.parse(m[0]);
            if (Array.isArray(parsed?.words) && parsed.words.length) {
              if (!lesson.cards) lesson.cards = {};
              let added = 0;
              for (const w of parsed.words) {
                if (!w?.word || !w?.translation) continue;
                const k = normWord(w.word);
                lesson.cards[k] = {
                  ...(lesson.cards[k] || {}),
                  id: `book_${lesson.id}_${k}`,
                  word: w.word,
                  translation: w.translation,
                  contextMeaning: w.contextMeaning || '',
                  example: w.example || '',
                  language: lesson.language,
                  provider: aiRes.provider || 'KI-Analyse',
                  source: 'book_ai_import',
                };
                added++;
              }
              saveStore();
              showToast?.(`${added} Buch-Vokabeln per KI markiert!`);
              return;
            }
          }
        }
        await fillMissingGlossesForPage(lesson, page, { manualTrigger: true });
      }
    } catch (err) {
      showToast?.(`KI-Analyse Hinweis: ${err.message}`);
    } finally {
      isAiAnalyzeBusy = false;
      if (hostEl) render(hostEl);
    }
  }

  // ============================================================================
  // JSON EXPORT / UPGRADE-SAFE REIMPORT
  // ============================================================================

  async function exportActiveLessonJson() {
    const lesson = getActiveLesson();
    if (!lesson) return;
    const audioRefs = await listCachedAudioRefsForLesson(lesson.id);
    const payload = {
      schema: 'vocabeln_book_lesson_v1',
      exportedAt: new Date().toISOString(),
      lesson: { ...lesson, audioCacheRefs: audioRefs },
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    if (typeof window !== 'undefined' && window.AndroidBackup?.saveSnapshot) {
      navigator.clipboard?.writeText(jsonStr).catch(() => {});
    }
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${lesson.id}-lesson.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast?.(`Lektion exportiert (${Object.keys(lesson.cards || {}).length} Karten & ${audioRefs.length} Audio-Refs)`);
  }

  function importOrUpgradeLessonJson(rawJsonText) {
    const parsed = JSON.parse(rawJsonText);
    const incoming = parsed.lesson || parsed;

    if (Array.isArray(parsed.words) || Array.isArray(parsed.cards)) {
      const lesson = getActiveLesson();
      const arr = parsed.words || parsed.cards;
      let added = 0;
      if (!lesson.cards) lesson.cards = {};
      for (const item of arr) {
        if (!item?.word || !item?.translation) continue;
        const k = normWord(item.word);
        lesson.cards[k] = {
          ...(lesson.cards[k] || {}),
          id: `book_${lesson.id}_${k}`,
          word: item.word,
          translation: item.translation,
          contextMeaning: item.contextMeaning || item.context || '',
          example: item.example || '',
          language: lesson.language,
          provider: 'KI-Import',
          source: 'book_ai_import',
        };
        recordLearnedWordOnCalendar({
          id: lesson.cards[k].id,
          word: item.word,
          translation: item.translation,
          language: lesson.language,
          source: 'book_ai_import',
        });
        added++;
      }
      saveStore();
      if (hostEl) render(hostEl);
      showToast?.(`${added} Buch-Vokabeln nahtlos in die Lektion übernommen!`);
      return;
    }

    const targetId = incoming.id || store.activeLessonId;
    const existingIdx = store.lessons.findIndex((l) => l.id === targetId);
    if (existingIdx >= 0) {
      const prev = store.lessons[existingIdx];
      const mergedPages = Array.isArray(incoming.pages) && incoming.pages.length ? incoming.pages : prev.pages;
      const mergedCards = { ...(prev.cards || {}) };
      for (const [k, incCard] of Object.entries(incoming.cards || {})) {
        const oldCard = mergedCards[k] || {};
        mergedCards[k] = {
          ...incCard,
          ...oldCard,
          translation: oldCard.translation || incCard?.translation || '',
          contextMeaning: oldCard.contextMeaning || incCard?.contextMeaning || '',
          example: oldCard.example || incCard?.example || '',
          notes: oldCard.notes || incCard?.notes || '',
          userEdited: Boolean(oldCard.userEdited || incCard?.userEdited),
        };
      }
      const mergedUnderlines = { ...(prev.manualUnderlines || {}) };
      for (const [pid, incArr] of Object.entries(incoming.manualUnderlines || {})) {
        const prevArr = Array.isArray(mergedUnderlines[pid]) ? mergedUnderlines[pid] : [];
        const addArr = Array.isArray(incArr) ? incArr : [];
        mergedUnderlines[pid] = Array.from(new Set([...prevArr, ...addArr]));
      }
      const mergedAudioRefs = Array.from(
        new Set([...(Array.isArray(prev.audioCacheRefs) ? prev.audioCacheRefs : []), ...(Array.isArray(incoming.audioCacheRefs) ? incoming.audioCacheRefs : [])])
      );
      store.lessons[existingIdx] = {
        ...prev,
        ...incoming,
        id: prev.id,
        language: incoming.language || prev.language || 'en',
        customLanguageName: incoming.customLanguageName || prev.customLanguageName || '',
        pages: mergedPages,
        cards: mergedCards,
        manualUnderlines: mergedUnderlines,
        audioCacheRefs: mergedAudioRefs,
        updatedAt: new Date().toISOString(),
      };
      store.activeLessonId = prev.id;
      store.activePageIdx = 0;
      saveStore();
      if (hostEl) render(hostEl);
      showToast?.(`Lektion „${store.lessons[existingIdx].title}“ verlustfrei aktualisiert — alle ${Object.keys(mergedCards).length} Karten erhalten.`);
    } else if (incoming.title && (Array.isArray(incoming.pages) || incoming.text || incoming.latex)) {
      const newLesson = {
        id: incoming.id || `lesson_${Date.now()}`,
        title: incoming.title,
        language: incoming.language || 'en',
        customLanguageName: incoming.customLanguageName || '',
        format: incoming.latex ? 'latex' : incoming.format || 'text',
        updatedAt: new Date().toISOString(),
        pages: Array.isArray(incoming.pages)
          ? incoming.pages
          : [{ id: 'p1', label: 'Seite 1', text: incoming.text || '', latex: incoming.latex || '' }],
        cards: incoming.cards || {},
        manualUnderlines: incoming.manualUnderlines || {},
        audioCacheRefs: incoming.audioCacheRefs || [],
      };
      store.lessons.unshift(newLesson);
      store.activeLessonId = newLesson.id;
      store.activePageIdx = 0;
      saveStore();
      if (hostEl) render(hostEl);
      showToast?.(`Neue Lektion „${newLesson.title}“ importiert!`);
    } else {
      throw new Error('JSON-Format nicht erkannt (erwartet lesson/pages oder words[]).');
    }
  }

  // ============================================================================
  // MULTI-IMAGE & PDF IMPORT (PDF.JS + NATIVE ANDROID PDFRENDERER + AI VISION)
  // ============================================================================

  async function handleImageFilesUpload(files, { upgradeActive = false, selectedLang = '', customLangName = '' } = {}) {
    const imgFiles = Array.from(files || []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!imgFiles.length) return;
    showToast?.(`Verarbeite ${imgFiles.length} Foto(s) für den Reader…`);

    const lang = selectedLang || getActiveLesson()?.language || 'en';
    const srcMeta = getLanguageMeta(lang, customLangName);
    const tgtMeta = PROMPT_TARGET_LANGUAGES.find((t) => t.code === (store.promptTargetLang || 'de')) || PROMPT_TARGET_LANGUAGES[0];
    const settings = getSettings?.() || {};
    const hasAiKey = Boolean(settings.geminiApiKey?.trim() || settings.openaiApiKey?.trim() || settings.anthropicApiKey?.trim());

    const pages = [];
    const createdCards = {};
    const createdUnderlines = {};
    const nowBase = Date.now();

    for (let i = 0; i < imgFiles.length; i++) {
      const f = imgFiles[i];
      const pageId = `img_p${i + 1}_${nowBase}_${i}`;
      const dataUrl = await compressImageFileToJpegDataUrl(f, 1400, 0.82);
      pdfPreviewDataUrls[pageId] = dataUrl;
      await savePageMedia(pageId, dataUrl);

      pages.push({
        id: pageId,
        label: `Foto ${i + 1} (${f.name.replace(/\.[^.]+$/, '').slice(0, 22)})`,
        text: hasAiKey
          ? 'KI analysiert dieses Buchfoto (urheberrechts-sicher)…'
          : 'Foto-Seite gespeichert. Tippe auf „KI-Analyse“ (mit Key) oder nutze „KI-Prompt“ für Notizen.',
        latex: '',
        hasImage: true,
      });
    }

    let targetLesson;
    if (upgradeActive) {
      targetLesson = getActiveLesson();
      targetLesson.pages = [...(targetLesson.pages || []), ...pages];
      if (selectedLang) targetLesson.language = selectedLang;
      if (customLangName) targetLesson.customLanguageName = customLangName;
      targetLesson.updatedAt = new Date().toISOString();
      store.activePageIdx = Math.max(0, targetLesson.pages.length - pages.length);
    } else {
      const baseTitle =
        draftChapterTitle.trim() ||
        (imgFiles.length === 1 ? imgFiles[0].name.replace(/\.[^.]+$/, '') : `Buch-Fotos (${imgFiles.length} Seiten)`);
      targetLesson = {
        id: `img_${nowBase}`,
        title: baseTitle,
        language: lang,
        customLanguageName: lang === 'custom' ? customLangName : '',
        format: 'image',
        updatedAt: new Date().toISOString(),
        pages,
        cards: createdCards,
        manualUnderlines: createdUnderlines,
        audioCacheRefs: [],
      };
      store.lessons.unshift(targetLesson);
      store.activeLessonId = targetLesson.id;
      store.activePageIdx = 0;
    }

    showAddPanel = false;
    saveStore();
    if (hostEl) render(hostEl);

    if (hasAiKey) {
      for (let i = 0; i < Math.min(pages.length, 6); i++) {
        const pg = pages[i];
        const imgUrl = pdfPreviewDataUrls[pg.id];
        if (!imgUrl) continue;
        const aiOut = await extractPageTextAndVocabWithAi(imgUrl, {
          sourceLangLabel: srcMeta.label,
          targetLangLabel: tgtMeta.label,
          settings,
        });
        if (aiOut.summary) pg.aiSummary = aiOut.summary;
        if (aiOut.text && aiOut.text.length > 20) {
          pg.text = aiOut.text;
        } else if (aiOut.words?.length) {
          pg.text = `${aiOut.summary ? `${aiOut.summary}\n\n` : ''}Kernvokabeln dieser Seite: ${aiOut.words
            .map((w) => w.word)
            .filter(Boolean)
            .join(' · ')}.`;
        } else {
          pg.text = 'Foto-Seite bereit — nutze „KI-Analyse“ oder „KI-Prompt“ für detaillierte Vokabeln.';
        }

        if (!targetLesson.cards) targetLesson.cards = {};
        if (!targetLesson.manualUnderlines) targetLesson.manualUnderlines = {};
        if (!Array.isArray(targetLesson.manualUnderlines[pg.id])) targetLesson.manualUnderlines[pg.id] = [];

        for (const w of aiOut.words || []) {
          if (!w?.word || !w?.translation) continue;
          const k = normWord(w.word);
          targetLesson.cards[k] = {
            ...(targetLesson.cards[k] || {}),
            id: `book_${targetLesson.id}_${k}`,
            word: w.word,
            translation: w.translation,
            contextMeaning: w.contextMeaning || '',
            example: w.example || '',
            language: targetLesson.language,
            provider: aiOut.provider || 'KI-Vision',
            source: 'book_ai_vision',
          };
          if (!targetLesson.manualUnderlines[pg.id].includes(k)) {
            targetLesson.manualUnderlines[pg.id].push(k);
          }
        }
        saveStore();
        if (hostEl && getActiveLesson()?.id === targetLesson.id) render(hostEl);
      }
      showToast?.(`Fotos & KI-Vokabelanalyse abgeschlossen!`);
    } else {
      showToast?.(`${pages.length} Foto(s) scharf geladen — optional KI-Key für automatische Texterkennung eintragen.`);
    }
  }

  async function handlePdfUpload(file, { upgradeActive = false, selectedLang = '', customLangName = '' } = {}) {
    if (!file) return;
    showToast?.('PDF wird gelesen und gerendert…');
    const buf = await file.arrayBuffer();
    const extractedPages = [];
    const nowBase = Date.now();
    const pdfjs = await loadPdfJs();

    if (pdfjs) {
      try {
        const pdf = await pdfjs.getDocument({ data: buf }).promise;
        const maxPages = Math.min(pdf.numPages, 25);
        for (let p = 1; p <= maxPages; p++) {
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          // Preserve readable line & paragraph breaks using hasEOL & vertical Y deltas
          let lines = [];
          let curLine = '';
          let lastY = null;
          for (const item of content.items || []) {
            const y = Array.isArray(item.transform) ? item.transform[5] : null;
            if (lastY !== null && y !== null && Math.abs(y - lastY) > 14 && curLine.trim()) {
              lines.push(curLine.trim());
              if (Math.abs(y - lastY) > 26) lines.push('');
              curLine = '';
            }
            curLine += item.str || '';
            if (item.hasEOL) {
              if (curLine.trim()) lines.push(curLine.trim());
              curLine = '';
            } else if (!/\s$/.test(curLine)) {
              curLine += ' ';
            }
            if (y !== null) lastY = y;
          }
          if (curLine.trim()) lines.push(curLine.trim());
          const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

          const pageId = `pdf_p${p}_${nowBase}`;
          const isScan = text.length < 40;
          if (p <= 10 || isScan) {
            try {
              const vp = page.getViewport({ scale: 1.5 });
              const canvas = document.createElement('canvas');
              canvas.width = vp.width;
              canvas.height = vp.height;
              const ctx = canvas.getContext('2d');
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              const previewUrl = canvas.toDataURL('image/jpeg', 0.84);
              pdfPreviewDataUrls[pageId] = previewUrl;
              await savePageMedia(pageId, previewUrl);
            } catch {
              // ignore preview failure
            }
          }
          extractedPages.push({
            id: pageId,
            label: `PDF Seite ${p}`,
            text: text || '(Scan-PDF Seite — tippe auf „KI-Analyse“ zur Texterkennung)',
            latex: '',
            hasImage: Boolean(pdfPreviewDataUrls[pageId]),
          });
        }
      } catch (err) {
        showToast?.(`PDF.js Hinweis: ${err.message}`);
      }
    }

    // Offline / APK fallback via native Android PdfRenderer (/api/render-pdf)
    if (extractedPages.length === 0) {
      try {
        const nativeRes = await fetch('/api/render-pdf?maxPages=12', {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: buf,
        });
        if (nativeRes.ok) {
          const j = await nativeRes.json();
          if (j?.ok && Array.isArray(j.pages) && j.pages.length) {
            for (const rp of j.pages) {
              const pageId = `pdf_p${rp.page}_${nowBase}`;
              pdfPreviewDataUrls[pageId] = rp.imageDataUrl;
              await savePageMedia(pageId, rp.imageDataUrl);
              extractedPages.push({
                id: pageId,
                label: `PDF Seite ${rp.page}`,
                text: 'Gerenderte PDF-Seite — tippe auf „KI-Analyse“ um Text & Vokabeln auszulesen.',
                latex: '',
                hasImage: true,
              });
            }
          }
        }
      } catch {
        // fall through to ASCII fallback
      }
    }

    if (extractedPages.length === 0) {
      const rawAscii = new TextDecoder('latin1').decode(buf);
      const textChunks = (rawAscii.match(/\(([^()]{6,160})\)/g) || [])
        .map((m) => m.slice(1, -1))
        .filter((s) => /[a-zA-Z]{3,}/.test(s))
        .slice(0, 80)
        .join(' ');
      extractedPages.push({
        id: `pdf_p1_${nowBase}`,
        label: 'PDF Seite 1',
        text: textChunks || 'PDF geladen (Offline-Modus ohne Text-Layer — füge Text oder LaTeX über den KI-Prompt ein).',
        latex: '',
      });
    }

    let targetLesson;
    if (upgradeActive) {
      targetLesson = getActiveLesson();
      targetLesson.format = 'pdf';
      targetLesson.pages = extractedPages;
      if (selectedLang) targetLesson.language = selectedLang;
      if (customLangName) targetLesson.customLanguageName = customLangName;
      targetLesson.updatedAt = new Date().toISOString();
      store.activePageIdx = 0;
      saveStore();
      showToast?.(`Lektion auf scharfes PDF (${extractedPages.length} Seiten) upgegradet — alle Karten behalten!`);
    } else {
      const lang = selectedLang || getActiveLesson()?.language || 'en';
      targetLesson = {
        id: `pdf_${nowBase}`,
        title: draftChapterTitle.trim() || file.name.replace(/\.pdf$/i, ''),
        language: lang,
        customLanguageName: lang === 'custom' ? customLangName : '',
        format: 'pdf',
        updatedAt: new Date().toISOString(),
        pages: extractedPages,
        cards: {},
        manualUnderlines: {},
        audioCacheRefs: [],
      };
      store.lessons.unshift(targetLesson);
      store.activeLessonId = targetLesson.id;
      store.activePageIdx = 0;
      saveStore();
      showToast?.(`PDF „${targetLesson.title}“ geladen (${extractedPages.length} Seiten)`);
    }

    showAddPanel = false;
    if (hostEl) render(hostEl);

    // Run background AI Vision OCR on scanned pages if API keys exist
    const settings = getSettings?.() || {};
    const hasAiKey = Boolean(settings.geminiApiKey?.trim() || settings.openaiApiKey?.trim() || settings.anthropicApiKey?.trim());
    if (hasAiKey) {
      const srcMeta = getLanguageMeta(targetLesson.language, targetLesson.customLanguageName);
      const tgtMeta = PROMPT_TARGET_LANGUAGES.find((t) => t.code === (store.promptTargetLang || 'de')) || PROMPT_TARGET_LANGUAGES[0];
      const scanPages = extractedPages
        .filter((pg) => pdfPreviewDataUrls[pg.id] && /Scan-PDF|Gerenderte PDF-Seite/.test(pg.text))
        .slice(0, 6);
      for (const pg of scanPages) {
        const aiOut = await extractPageTextAndVocabWithAi(pdfPreviewDataUrls[pg.id], {
          sourceLangLabel: srcMeta.label,
          targetLangLabel: tgtMeta.label,
          settings,
        });
        if (aiOut.summary) pg.aiSummary = aiOut.summary;
        if (aiOut.text && aiOut.text.length > 25) {
          pg.text = aiOut.text;
        } else if (aiOut.words?.length) {
          pg.text = `${aiOut.summary ? `${aiOut.summary}\n\n` : ''}Kernvokabeln dieser Seite: ${aiOut.words
            .map((w) => w.word)
            .filter(Boolean)
            .join(' · ')}.`;
        }
        for (const w of aiOut.words || []) {
          if (!w?.word || !w?.translation) continue;
          const k = normWord(w.word);
          if (!targetLesson.cards) targetLesson.cards = {};
          targetLesson.cards[k] = {
            ...(targetLesson.cards[k] || {}),
            id: `book_${targetLesson.id}_${k}`,
            word: w.word,
            translation: w.translation,
            contextMeaning: w.contextMeaning || '',
            example: w.example || '',
            language: targetLesson.language,
            provider: aiOut.provider || 'KI-Vision',
            source: 'book_ai_vision',
          };
        }
        saveStore();
        if (hostEl && getActiveLesson()?.id === targetLesson.id) render(hostEl);
      }
    }
  }

  async function handleMediaUpload(fileList, opts = {}) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const imgs = files.filter((f) => (f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|heic|gif)$/i.test(f.name));
    const texts = files.filter((f) => /\.(txt|md|tex)$/i.test(f.name));

    if (texts.length && !pdfs.length && !imgs.length) {
      const content = await texts[0].text();
      draftChapterText = content;
      if (!draftChapterTitle) draftChapterTitle = texts[0].name.replace(/\.[^.]+$/, '');
      showAddPanel = true;
      if (hostEl) render(hostEl);
      return;
    }

    if (imgs.length) {
      await handleImageFilesUpload(imgs, opts);
    }
    for (const pdfFile of pdfs) {
      await handlePdfUpload(pdfFile, { ...opts, upgradeActive: opts.upgradeActive || imgs.length > 0 });
    }
  }

  function buildAiPrompt(kind = 'latex', overrides = {}) {
    const lesson = getActiveLesson();
    const page = lesson?.pages?.[store.activePageIdx] || lesson?.pages?.[0];
    const masteredCount = Object.values(getUserProgress?.() || {}).filter((p) => p?.status === 'mastered').length;
    return buildBookAiPrompt({
      kind,
      sourceLang: overrides.sourceLang || lesson?.language || 'en',
      sourceCustomName: overrides.sourceCustomName ?? lesson?.customLanguageName ?? '',
      targetLang: overrides.targetLang || store.promptTargetLang || 'de',
      masteredCount,
      textSample: page?.text || page?.latex || '',
    });
  }

  // ============================================================================
  // POPOVER & LIVE AI WORD TRANSLATION ON TAP / 400MS LONG-PRESS
  // ============================================================================

  async function openPopoverForWord(wordEl, lesson, page, { forceAi = false } = {}) {
    const surface = wordEl.dataset.word;
    const key = wordEl.dataset.key || normWord(surface);
    const dict = buildDictionaryIndex(lesson.language);
    const dictHit = lookupLocalDictionary(surface, lesson.language, dict);
    const existingCard = lesson.cards?.[key];
    const token = ++popoverReqToken;

    const initialTranslation =
      (!forceAi && existingCard && !isMissingOrPlaceholderTranslation(existingCard.translation) && existingCard.translation) ||
      (!forceAi && dictHit?.translation) ||
      (!forceAi && !isMissingOrPlaceholderTranslation(wordEl.dataset.gloss) ? wordEl.dataset.gloss : '');

    const card =
      existingCard && !forceAi
        ? { ...existingCard, translation: initialTranslation || existingCard.translation }
        : {
            id: dictHit?.id || `book_${lesson.id}_${key}`,
            word: surface,
            translation: initialTranslation || '',
            contextMeaning: dictHit?.mnemonic || extractSentenceContaining(page.text || page.latex, surface),
            example: dictHit?.example || '',
            language: lesson.language,
            provider: dictHit ? 'Lexikon' : '',
          };

    const needLiveTranslation = forceAi || isMissingOrPlaceholderTranslation(card.translation);
    activePopover = {
      wordKey: key,
      card,
      loading: needLiveTranslation,
      editing: false,
      wordEl,
    };

    onContextChanged?.({
      type: 'book_word',
      title: `${lesson.title} · Wort „${card.word}“`,
      summary: `Wort: ${card.word} (${card.translation || 'wird übersetzt…'}). Kontext: ${card.contextMeaning || ''}`,
    });
    renderPopover();

    if (needLiveTranslation) {
      const updated = await generateLiveFlashcard(surface, lesson, page.text || page.latex, { forceAi: true });
      if (token !== popoverReqToken || !activePopover) return;
      activePopover.card = updated;
      activePopover.loading = false;
      const sg = cleanShortGloss(updated.translation);
      if (sg && wordEl && document.contains(wordEl)) {
        wordEl.dataset.gloss = sg;
        if (store.glossMode === 2) wordEl.classList.add('interlinear');
        layoutInterlinearGlosses(hostEl?.querySelector('#br-text-canvas'));
      }
      renderPopover();
      refreshSavedCardsSection(lesson);
    }
  }

  let popoverEscHandler = null;
  function closePopover() {
    popoverReqToken += 1;
    activePopover = null;
    if (popoverEscHandler) {
      window.removeEventListener('keydown', popoverEscHandler);
      popoverEscHandler = null;
    }
    hostEl?.querySelector('#br-popover-layer')?.replaceChildren();
  }

  function refreshSavedCardsSection(lesson) {
    const listWrap = hostEl?.querySelector('#br-saved-cards-list');
    const titleEl = hostEl?.querySelector('#br-saved-cards-title');
    if (!listWrap || !lesson) return;
    const cards = Object.values(lesson.cards || {});
    if (titleEl) titleEl.textContent = `Gespeicherte Buch-Karten (${cards.length})`;
    listWrap.innerHTML =
      cards.length === 0
        ? `<p class="muted" style="font-size:0.84rem;padding:0.4rem 0;">Halte ein beliebiges Wort im Text 400 ms gedrückt, um deine erste Buch-Karte zu erstellen.</p>`
        : cards
            .map(
              (c) => `
          <div class="clean-word-row" style="padding:0.5rem 0.15rem;">
            <div class="clean-word-top">
              <div>
                <strong>${escapeHtml(c.word)}</strong>
                <span class="muted" style="font-size:0.84rem;"> · ${escapeHtml(c.translation)}</span>
                ${renderCrossMiniBadgeHtml(c.word, c.language || lesson.language, { compact: true })}
              </div>
              <div class="clean-word-actions">
                <button type="button" class="glass-icon-btn br-card-loop-btn" data-key="${escapeHtml(normWord(c.word))}">${SVG.loop}<span>+ Loop</span></button>
              </div>
            </div>
          </div>
        `
            )
            .join('');
    listWrap.querySelectorAll('.br-card-loop-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = lesson.cards?.[btn.dataset.key];
        if (c) onAddWordToLoop?.(c);
      });
    });
    hydrateCrossTranslations(listWrap, { settings: getSettings?.() || {} });
  }

  function renderPopover() {
    const layer = hostEl?.querySelector('#br-popover-layer');
    if (!layer) return;
    if (!activePopover) {
      layer.innerHTML = '';
      return;
    }
    const { card, wordKey, loading, editing } = activePopover;
    const lesson = getActiveLesson();
    const langMeta = getLanguageMeta(card.language || lesson.language, lesson.customLanguageName);

    layer.innerHTML = `
      <div class="br-popover-backdrop" id="br-popover-backdrop"></div>
      <div class="br-popover-card" role="dialog" aria-label="Vokabel-Flashcard">
        <div class="br-popover-head">
          <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
            <span class="lang-code-tag ${langMeta.code === 'fr' ? 'fr' : ''}">${escapeHtml(langMeta.code.toUpperCase())}</span>
            <strong class="br-popover-word">${escapeHtml(card.word)}</strong>
            ${card.provider ? `<span class="br-popover-provider">${escapeHtml(card.provider)}</span>` : ''}
          </div>
          <button type="button" class="glass-icon-btn" id="br-pop-close">✕</button>
        </div>

        ${
          loading
            ? `<div class="br-popover-loading">Übersetze mit KI…</div>`
            : editing
              ? `
            <form class="br-popover-edit-form" id="br-pop-edit-form">
              <input type="text" id="br-pop-edit-trans" value="${escapeHtml(card.translation)}" placeholder="Deutsche Übersetzung" required />
              <input type="text" id="br-pop-edit-ctx" value="${escapeHtml(card.contextMeaning || '')}" placeholder="Kontextbedeutung / Notiz" />
              <div class="btn-row">
                <button type="submit" class="btn btn-primary btn-sm">Speichern</button>
                <button type="button" class="btn btn-secondary btn-sm" id="br-pop-edit-cancel">Abbrechen</button>
              </div>
            </form>
          `
              : `
            <div class="br-popover-trans">${escapeHtml(card.translation || 'Noch keine Übersetzung')}</div>
            <div style="margin-top:0.25rem;">${renderCrossMiniBadgeHtml(card.word, langMeta.code, { compact: false })}</div>
            ${card.contextMeaning ? `<p class="br-popover-ctx">${escapeHtml(card.contextMeaning)}</p>` : ''}
            ${card.example ? `<p class="br-popover-ex">„${escapeHtml(card.example)}“</p>` : ''}
          `
        }

        <div class="br-popover-actions">
          <button type="button" class="glass-pill-btn" id="br-pop-speak">${SVG.audio} <span>Anhören</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-ai-translate" ${loading ? 'disabled' : ''}>${SVG.sparkles} <span>Mit KI übersetzen</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-edit">${SVG.edit} <span>Bearbeiten</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-loop">${SVG.loop} <span>+ Tagesrunde</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-master">${SVG.check} <span>Kann ich</span></button>
        </div>
      </div>
    `;

    hydrateCrossTranslations(layer, { settings: getSettings?.() || {} });

    layer.querySelector('#br-popover-backdrop')?.addEventListener('click', closePopover);
    layer.querySelector('#br-pop-close')?.addEventListener('click', closePopover);
    if (popoverEscHandler) window.removeEventListener('keydown', popoverEscHandler);
    popoverEscHandler = (ev) => {
      if (ev.key === 'Escape') closePopover();
    };
    window.addEventListener('keydown', popoverEscHandler);
    layer.querySelector('#br-pop-speak')?.addEventListener('click', () => {
      speakSegmentWithCascade(card.word, {
        lang: langMeta.ttsLang,
        voiceId: getSelectedVoiceId(),
        lessonId: lesson.id,
        blockId: `word_${wordKey}`,
        settings: getSettings?.() || {},
      });
    });
    layer.querySelector('#br-pop-ai-translate')?.addEventListener('click', () => {
      const page = lesson.pages?.[store.activePageIdx] || lesson.pages?.[0];
      if (activePopover?.wordEl && page) {
        openPopoverForWord(activePopover.wordEl, lesson, page, { forceAi: true });
      }
    });
    layer.querySelector('#br-pop-edit')?.addEventListener('click', () => {
      if (!activePopover) return;
      activePopover.editing = !activePopover.editing;
      renderPopover();
    });
    layer.querySelector('#br-pop-edit-cancel')?.addEventListener('click', () => {
      if (!activePopover) return;
      activePopover.editing = false;
      renderPopover();
    });
    layer.querySelector('#br-pop-edit-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!activePopover) return;
      const newTrans = layer.querySelector('#br-pop-edit-trans')?.value?.trim() || '';
      const newCtx = layer.querySelector('#br-pop-edit-ctx')?.value?.trim() || '';
      if (!newTrans) return;
      const updated = {
        ...activePopover.card,
        translation: newTrans,
        contextMeaning: newCtx,
        provider: 'Eigene Karte',
      };
      if (!lesson.cards) lesson.cards = {};
      lesson.cards[wordKey] = updated;
      saveStore();
      activePopover.card = updated;
      activePopover.editing = false;
      const sg = cleanShortGloss(newTrans);
      if (sg && activePopover.wordEl) {
        activePopover.wordEl.dataset.gloss = sg;
        layoutInterlinearGlosses(hostEl?.querySelector('#br-text-canvas'));
      }
      renderPopover();
      refreshSavedCardsSection(lesson);
      showToast?.(`„${updated.word}“ gespeichert`);
    });
    layer.querySelector('#br-pop-loop')?.addEventListener('click', () => {
      onAddWordToLoop?.(activePopover?.card || card);
      recordLearnedWordOnCalendar({
        id: card.id,
        word: card.word,
        translation: activePopover?.card?.translation || card.translation,
        language: card.language,
        source: 'book_reader',
      });
      closePopover();
    });
    layer.querySelector('#br-pop-master')?.addEventListener('click', () => {
      onMarkMastered?.(activePopover?.card || card);
      closePopover();
      if (hostEl) render(hostEl);
    });
  }

  function stopAudio() {
    streamToken += 1;
    isStreamingAudio = false;
    stopEngineAudio();
    const btn = hostEl?.querySelector('#br-stream-audio-btn');
    if (btn) btn.innerHTML = `${SVG.audio} <span>Seite vorlesen</span>`;
  }

  async function togglePageAudioStream(lesson, page) {
    if (isStreamingAudio) {
      stopAudio();
      return;
    }
    const text = (page.text || page.latex || '').replace(/\\[a-zA-Z]+\*?\{([^}]*)\}/g, '$1').trim();
    if (!text) return;
    isStreamingAudio = true;
    const myToken = ++streamToken;
    const btn = hostEl?.querySelector('#br-stream-audio-btn');
    if (btn) btn.innerHTML = `${SVG.stop} <span>Stopp</span>`;
    const langMeta = getLanguageMeta(lesson.language, lesson.customLanguageName);

    await streamTextBySentences(text, {
      lang: langMeta.ttsLang,
      rate: 0.95,
      voiceId: getSelectedVoiceId(),
      lessonId: lesson.id,
      blockId: page.id,
      settings: getSettings?.() || {},
      shouldContinue: () => myToken === streamToken && isStreamingAudio,
      onSentenceStart: (idx, total) => {
        const statusEl = hostEl?.querySelector('#br-audio-status');
        if (statusEl) statusEl.textContent = `Satz ${idx + 1}/${total} · ${langMeta.label} (${getSelectedVoiceId()})`;
      },
    });

    if (myToken === streamToken) {
      isStreamingAudio = false;
      const statusEl = hostEl?.querySelector('#br-audio-status');
      if (statusEl) statusEl.textContent = `Audio in IndexedDB gecacht`;
      if (btn) btn.innerHTML = `${SVG.audio} <span>Seite vorlesen</span>`;
    }
  }

  function formatChapterStats(text) {
    const clean = String(text || '').trim();
    const chars = clean.length;
    const words = clean ? clean.split(/\s+/).length : 0;
    const estPages = words ? Math.max(1, Math.ceil(words / 320)) : 0;
    return `${chars.toLocaleString('de-DE')} Zeichen · ${words.toLocaleString('de-DE')} Wörter · ~${estPages} Buchseite${estPages === 1 ? '' : 'n'}`;
  }

  function render(container) {
    if (!container) return;
    hostEl = container;
    const lesson = getActiveLesson();
    if (!lesson) return;
    const pageIdx = Math.max(0, Math.min((lesson.pages?.length || 1) - 1, store.activePageIdx || 0));
    store.activePageIdx = pageIdx;
    const page = lesson.pages[pageIdx];
    const langMeta = getLanguageMeta(lesson.language, lesson.customLanguageName);

    onContextChanged?.({
      type: 'book_page',
      title: `${lesson.title} · ${page.label}`,
      summary: (page.text || page.latex || '').slice(0, 500),
    });

    const renderedBody = page.latex
      ? renderLatexToInteractiveHtml(page.latex, lesson, page.id, page.text)
      : renderPlainTextToInteractiveHtml(page.text, lesson, page.id);

    const modeLabels = ['0 · Pur (nur Long-Press)', '1 · Fokus (max. 3–5/Seite)', '2 · Interlinear (Glossar)'];
    const pdfImg = pdfPreviewDataUrls[page.id];

    container.innerHTML = `
      <div class="br-shell">
        <!-- Always-mounted Media/PDF Picker (PDF + Fotos + Textdateien) -->
        <input type="file" id="br-pdf-file-input" accept="application/pdf,.pdf,image/*,.png,.jpg,.jpeg,.webp,.heic,.txt,.md,.tex" multiple class="hidden" />
        <input type="file" id="br-import-json-file" accept=".json,application/json" class="hidden" />

        <div class="manager-clean-head">
          <div class="manager-head-row">
            <div>
              <h1 style="margin:0;">Buch-, Foto- &amp; PDF-Reader</h1>
              <p class="muted" style="margin:0.2rem 0 0;">
                Ganze Kapitel · PDF &amp; Fotos · Klick = Übersetzung · 400 ms Long-Press = Live-Flashcard
              </p>
            </div>
            <div class="btn-row" style="flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" id="br-toggle-add-btn">+ Kapitel / Buch einfügen</button>
              <button type="button" class="glass-pill-btn" id="br-toolbar-upload-media-btn">${SVG.camera} <span>PDF / Fotos</span></button>
              <button type="button" class="glass-pill-btn" id="br-toggle-prompt-btn">${SVG.copy} <span>KI-Prompt</span></button>
              <button type="button" class="glass-pill-btn" id="br-export-json-btn">JSON Export</button>
              <button type="button" class="glass-pill-btn" id="br-import-json-btn">${SVG.upload} <span>JSON Upgrade</span></button>
            </div>
          </div>

          <!-- Lesson Selector, Multi-Language Switcher & Gloss Flow Slider -->
          <div class="br-toolbar">
            <select id="br-lesson-select" class="select-sm" style="max-width:240px;">
              ${store.lessons
                .map(
                  (l) =>
                    `<option value="${escapeHtml(l.id)}" ${l.id === lesson.id ? 'selected' : ''}>[${escapeHtml(
                      getLanguageMeta(l.language, l.customLanguageName).code.toUpperCase()
                    )}] ${escapeHtml(l.title)}</option>`
                )
                .join('')}
            </select>

            <select id="br-active-lang-select" class="select-sm" aria-label="Buchsprache wählen">
              ${renderLangOptionsHtml(lesson.language, READER_LANGUAGES)}
            </select>
            ${
              lesson.language === 'custom'
                ? `<input type="text" id="br-active-lang-custom" class="select-sm" value="${escapeHtml(
                    lesson.customLanguageName || ''
                  )}" placeholder="Sprachname (z. B. Schwedisch)" style="max-width:170px;" />`
                : ''
            }

            <div class="br-slider-wrap" title="Lesefluss-Regler: 0 = Pur, 1 = max. 3–5 Wörter unterstrichen, 2 = Interlinear ohne Verrutschen">
              <span class="clean-word-meta">Lesefluss:</span>
              <input type="range" id="br-gloss-slider" min="0" max="2" step="1" value="${store.glossMode}" style="width:92px;" />
              <span class="clean-word-meta" id="br-gloss-label">${modeLabels[store.glossMode]}</span>
            </div>

            <div class="btn-row" style="margin-left:auto;">
              <button type="button" class="glass-pill-btn" id="br-stream-audio-btn">${SVG.audio} <span>Seite vorlesen</span></button>
              <span class="clean-word-meta" id="br-audio-status">Stimme: ${escapeHtml(getSelectedVoiceId())}</span>
            </div>
          </div>
        </div>

        <!-- Large Chapter / PDF / Photo Import Modal -->
        ${
          showAddPanel
            ? `
          <div class="br-import-modal-backdrop" id="br-import-modal-backdrop">
            <div class="br-import-modal ${modalFullscreen ? 'fullscreen' : ''}" role="dialog" aria-label="Kapitel, PDF oder Buchfotos laden">
              <div class="br-import-modal-head">
                <div>
                  <h2 style="margin:0;font-size:1.15rem;">Kapitel, Text, PDF oder Buchfotos laden</h2>
                  <p class="muted" style="margin:0.15rem 0 0;font-size:0.8rem;">Füge beliebig lange Kapitel ein — lange Texte werden automatisch in handliche Buchseiten aufgeteilt.</p>
                </div>
                <div class="btn-row">
                  <button type="button" class="glass-pill-btn" id="br-modal-fullscreen-btn">${modalFullscreen ? 'Kompakt' : 'Vollbild'}</button>
                  <button type="button" class="glass-icon-btn" id="br-modal-close-btn">✕</button>
                </div>
              </div>

              <div class="br-import-modal-meta">
                <input type="text" id="br-new-title" value="${escapeHtml(draftChapterTitle)}" placeholder="Buch- oder Kapiteltitel (z. B. Animal Farm · Kapitel 3)" style="flex:1;min-width:220px;" />
                <select id="br-new-lang" class="select-sm">
                  ${renderLangOptionsHtml(lesson.language, READER_LANGUAGES)}
                </select>
                <input type="text" id="br-new-lang-custom" class="select-sm ${lesson.language === 'custom' ? '' : 'hidden'}" value="${escapeHtml(lesson.customLanguageName || '')}" placeholder="Eigene Sprache (z. B. Schwedisch)" style="min-width:160px;" />
              </div>

              <div class="br-dropzone" id="br-modal-dropzone">
                <span>Datei hier ablegen (PDF, Foto/JPG/PNG, TXT, TeX) oder direkt unten auswählen</span>
              </div>

              <textarea id="br-new-text" class="br-chapter-textarea" rows="12" placeholder="Hier ganze Buchkapitel in beliebiger Sprache (Englisch, Französisch, Spanisch, Latein …) oder LaTeX-Code (\\gloss{wort}{bedeutung}) einfügen…">${escapeHtml(draftChapterText)}</textarea>

              <div class="br-chapter-stats">
                <span id="br-chapter-stats-text">${escapeHtml(formatChapterStats(draftChapterText))}</span>
                <label style="display:inline-flex;align-items:center;gap:0.4rem;cursor:pointer;">
                  <input type="checkbox" id="br-auto-split-pages" ${autoSplitLongText ? 'checked' : ''} />
                  <span>Langes Kapitel automatisch in Seiten aufteilen (~320 Wörter/Seite)</span>
                </label>
              </div>

              <div class="btn-row" style="flex-wrap:wrap;justify-content:space-between;">
                <div class="btn-row" style="flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" id="br-save-new-lesson-btn">Als neue Lektion speichern</button>
                  <button type="button" class="btn btn-secondary btn-sm" id="br-append-page-btn">An aktuelle Lektion anhängen</button>
                </div>
                <div class="btn-row" style="flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm" id="br-upload-pdf-new-btn">${SVG.camera} PDF / Fotos (Neu)</button>
                  <button type="button" class="btn btn-secondary btn-sm" id="br-upload-pdf-upgrade-btn">PDF / Fotos anhängen / upgraden</button>
                </div>
              </div>
            </div>
          </div>
        `
            : ''
        }

        <!-- Multi-Language Hybrid AI Prompt & JSON Re-Import Panel -->
        ${
          showPromptPanel
            ? `
          <div class="card panel br-panel-drawer">
            <h3 style="margin-top:0;">Multi-Sprachen KI-Prompt (urheberrechts-sicher · LaTeX &amp; JSON)</h3>
            <p class="muted" style="margin:0 0 0.65rem;font-size:0.84rem;">
              Wähle Quell- &amp; Zielsprache für den Prompt (inkl. deinem Lernstand-Filter &amp; Null-Verschiebungs-LaTeX) und füge die JSON-Antwort direkt unten wieder ein.
            </p>
            <div class="br-lang-inline-row">
              <label style="font-size:0.8rem;display:flex;align-items:center;gap:0.35rem;">
                <span>Quellsprache:</span>
                <select id="br-prompt-source-lang" class="select-sm">
                  ${renderLangOptionsHtml(lesson.language, READER_LANGUAGES)}
                </select>
              </label>
              <input type="text" id="br-prompt-source-custom" class="select-sm ${lesson.language === 'custom' ? '' : 'hidden'}" value="${escapeHtml(lesson.customLanguageName || '')}" placeholder="z. B. Altgriechisch / Schwedisch" style="max-width:190px;" />
              <label style="font-size:0.8rem;display:flex;align-items:center;gap:0.35rem;">
                <span>Zielsprache:</span>
                <select id="br-prompt-target-lang" class="select-sm">
                  ${renderLangOptionsHtml(store.promptTargetLang || 'de', PROMPT_TARGET_LANGUAGES)}
                </select>
              </label>
            </div>
            <div class="btn-row" style="margin:0.65rem 0;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" id="br-copy-latex-prompt-btn">LaTeX Zwischenzeilen-Prompt kopieren</button>
              <button type="button" class="btn btn-secondary btn-sm" id="br-copy-json-prompt-btn">Spezialwörter-JSON-Prompt kopieren</button>
            </div>
            <textarea id="br-paste-ai-json" rows="4" placeholder='KI-Antwort hier einfügen (JSON mit {"words":[...]} ODER komplettes Lektions-Upgrade-JSON)'></textarea>
            <div class="btn-row" style="margin-top:0.5rem;">
              <button type="button" class="btn btn-emerald-soft btn-sm" id="br-apply-ai-json-btn">JSON jetzt übernehmen (verlustfrei)</button>
            </div>
          </div>
        `
            : ''
        }

        <!-- Reading Stage -->
        <article class="card panel br-reading-page">
          <div class="br-page-header">
            <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
              <span class="lang-code-tag ${langMeta.code === 'fr' ? 'fr' : ''}">${escapeHtml(langMeta.code.toUpperCase())}</span>
              <strong>${escapeHtml(lesson.title)}</strong>
              <span class="clean-word-meta">${escapeHtml(page.label)}</span>
            </div>
            <div class="btn-row" style="flex-wrap:wrap;">
              <button type="button" class="glass-pill-btn" id="br-ai-analyze-page-btn" ${isAiAnalyzeBusy ? 'disabled' : ''} title="Seite / Foto mit KI analysieren (Vokabeln & Notizen, urheberrechts-sicher)">
                ${SVG.sparkles} <span>${isAiAnalyzeBusy ? 'Analysiere…' : 'KI-Analyse'}</span>
              </button>
              <button type="button" class="glass-pill-btn" id="br-fill-glosses-btn" title="Alle unterstrichenen Wörter dieser Seite live übersetzen">
                ${SVG.sparkles} <span>${isManualFillBusy ? 'Übersetze…' : 'Glossen füllen (KI)'}</span>
              </button>
              <button type="button" class="glass-icon-btn" id="br-prev-page" ${pageIdx <= 0 ? 'disabled' : ''}>‹</button>
              <span class="clean-word-meta">${pageIdx + 1} / ${lesson.pages.length}</span>
              <button type="button" class="glass-icon-btn" id="br-next-page" ${pageIdx >= lesson.pages.length - 1 ? 'disabled' : ''}>›</button>
            </div>
          </div>

          <div id="br-pdf-preview-wrap" class="br-pdf-preview ${pdfImg ? '' : 'hidden'}">
            ${pdfImg ? `<img src="${pdfImg}" alt="${escapeHtml(page.label)}" />` : ''}
          </div>

          ${
            page.aiSummary
              ? `<div class="br-ai-summary-note"><strong>KI-Lernnotiz:</strong> ${escapeHtml(page.aiSummary)}</div>`
              : ''
          }

          <div class="br-text-canvas ${store.glossMode === 2 ? 'interlinear-spacing' : ''}" id="br-text-canvas">
            ${renderedBody}
          </div>

          <div class="br-hint-footer muted">
            Tipp: Ein <strong>Klick</strong> auf unterstrichene Wörter übersetzt &amp; öffnet die Karte · <strong>400 ms lang drücken</strong> auf jedes beliebige Wort erstellt sofort eine Live-Flashcard · <strong>3× schnell tippen</strong> überall öffnet den Screenshot-KI-Chat.
          </div>
        </article>

        <!-- Saved Cards in This Lesson -->
        <div class="vocab-col-section">
          <div class="vocab-col-header">
            <span class="vocab-col-title" id="br-saved-cards-title">Gespeicherte Buch-Karten (${Object.keys(lesson.cards || {}).length})</span>
            <span class="clean-word-meta">Bleiben bei PDF/LaTeX-Upgrades erhalten</span>
          </div>
          <div class="clean-vocab-list" id="br-saved-cards-list"></div>
        </div>

        <div id="br-popover-layer"></div>
      </div>
    `;

    refreshSavedCardsSection(lesson);

    // Lazy-load persisted image/PDF preview from IndexedDB if not in RAM cache
    if (!pdfImg && (page.hasImage || /^pdf_|^img_/.test(page.id))) {
      loadPageMedia(page.id).then((dataUrl) => {
        if (dataUrl && hostEl && getActiveLesson()?.pages?.[store.activePageIdx]?.id === page.id) {
          pdfPreviewDataUrls[page.id] = dataUrl;
          const wrap = hostEl.querySelector('#br-pdf-preview-wrap');
          if (wrap) {
            wrap.classList.remove('hidden');
            wrap.innerHTML = `<img src="${dataUrl}" alt="${escapeHtml(page.label)}" />`;
          }
        }
      });
    }

    const canvasEl = container.querySelector('#br-text-canvas');
    if (canvasEl && store.glossMode === 2 && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => layoutInterlinearGlosses(canvasEl));
    }

    const pageKey = `${lesson.id}::${page.id}`;
    if (store.glossMode === 2 && autoFillInFlightPageKey !== pageKey) {
      autoFillInFlightPageKey = pageKey;
      fillMissingGlossesForPage(lesson, page, { manualTrigger: false });
    }

    // Toolbar & global picker events
    const pdfInput = container.querySelector('#br-pdf-file-input');
    const triggerMediaPicker = (upgrade) => {
      pdfUpgradeMode = Boolean(upgrade);
      pdfInput?.click();
    };
    container.querySelector('#br-toolbar-upload-media-btn')?.addEventListener('click', () => triggerMediaPicker(false));
    pdfInput?.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (files && files.length) {
        const newLangSel = container.querySelector('#br-new-lang');
        const newLangCustom = container.querySelector('#br-new-lang-custom');
        await handleMediaUpload(files, {
          upgradeActive: pdfUpgradeMode,
          selectedLang: newLangSel?.value || lesson.language || 'en',
          customLangName: newLangCustom?.value?.trim() || lesson.customLanguageName || '',
        });
      }
      e.target.value = '';
    });

    container.querySelector('#br-toggle-add-btn')?.addEventListener('click', () => {
      showAddPanel = !showAddPanel;
      if (showAddPanel) showPromptPanel = false;
      render(container);
    });
    container.querySelector('#br-toggle-prompt-btn')?.addEventListener('click', () => {
      showPromptPanel = !showPromptPanel;
      if (showPromptPanel) showAddPanel = false;
      render(container);
    });
    container.querySelector('#br-lesson-select')?.addEventListener('change', (e) => {
      stopAudio();
      store.activeLessonId = e.target.value;
      store.activePageIdx = 0;
      autoFillInFlightPageKey = '';
      saveStore();
      render(container);
    });
    container.querySelector('#br-active-lang-select')?.addEventListener('change', (e) => {
      lesson.language = e.target.value;
      saveStore();
      render(container);
    });
    container.querySelector('#br-active-lang-custom')?.addEventListener('change', (e) => {
      lesson.customLanguageName = e.target.value.trim();
      saveStore();
      render(container);
    });
    container.querySelector('#br-gloss-slider')?.addEventListener('input', (e) => {
      store.glossMode = Number(e.target.value);
      autoFillInFlightPageKey = '';
      saveStore();
      render(container);
    });
    container.querySelector('#br-ai-analyze-page-btn')?.addEventListener('click', () => {
      analyzePageWithAi(lesson, page);
    });
    container.querySelector('#br-fill-glosses-btn')?.addEventListener('click', () => {
      fillMissingGlossesForPage(lesson, page, { manualTrigger: true });
    });
    container.querySelector('#br-prev-page')?.addEventListener('click', () => {
      if (store.activePageIdx > 0) {
        stopAudio();
        store.activePageIdx--;
        autoFillInFlightPageKey = '';
        saveStore();
        render(container);
      }
    });
    container.querySelector('#br-next-page')?.addEventListener('click', () => {
      if (store.activePageIdx < lesson.pages.length - 1) {
        stopAudio();
        store.activePageIdx++;
        autoFillInFlightPageKey = '';
        saveStore();
        render(container);
      }
    });
    container.querySelector('#br-stream-audio-btn')?.addEventListener('click', () => togglePageAudioStream(lesson, page));
    container.querySelector('#br-export-json-btn')?.addEventListener('click', exportActiveLessonJson);

    const jsonInput = container.querySelector('#br-import-json-file');
    container.querySelector('#br-import-json-btn')?.addEventListener('click', () => jsonInput?.click());
    jsonInput?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        importOrUpgradeLessonJson(await f.text());
      } catch (err) {
        showToast?.(`JSON-Import Fehler: ${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    // Large Chapter Modal events
    if (showAddPanel) {
      const newLangSel = container.querySelector('#br-new-lang');
      const newLangCustom = container.querySelector('#br-new-lang-custom');
      const titleInput = container.querySelector('#br-new-title');
      const textArea = container.querySelector('#br-new-text');
      const statsEl = container.querySelector('#br-chapter-stats-text');
      const splitChk = container.querySelector('#br-auto-split-pages');

      container.querySelector('#br-modal-close-btn')?.addEventListener('click', () => {
        showAddPanel = false;
        render(container);
      });
      container.querySelector('#br-import-modal-backdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'br-import-modal-backdrop') {
          showAddPanel = false;
          render(container);
        }
      });
      container.querySelector('#br-modal-fullscreen-btn')?.addEventListener('click', () => {
        modalFullscreen = !modalFullscreen;
        render(container);
      });
      titleInput?.addEventListener('input', () => {
        draftChapterTitle = titleInput.value;
      });
      textArea?.addEventListener('input', () => {
        draftChapterText = textArea.value;
        if (statsEl) statsEl.textContent = formatChapterStats(draftChapterText);
      });
      splitChk?.addEventListener('change', () => {
        autoSplitLongText = splitChk.checked;
      });
      newLangSel?.addEventListener('change', () => {
        newLangCustom?.classList.toggle('hidden', newLangSel.value !== 'custom');
      });

      const dropzone = container.querySelector('#br-modal-dropzone');
      dropzone?.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone?.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        if (e.dataTransfer?.files?.length) {
          await handleMediaUpload(e.dataTransfer.files, {
            upgradeActive: false,
            selectedLang: newLangSel?.value || lesson.language || 'en',
            customLangName: newLangCustom?.value?.trim() || '',
          });
        }
      });
      dropzone?.addEventListener('click', () => triggerMediaPicker(false));

      container.querySelector('#br-upload-pdf-new-btn')?.addEventListener('click', () => triggerMediaPicker(false));
      container.querySelector('#br-upload-pdf-upgrade-btn')?.addEventListener('click', () => triggerMediaPicker(true));

      container.querySelector('#br-save-new-lesson-btn')?.addEventListener('click', () => {
        const title = titleInput?.value?.trim() || `Buch-Lektion ${store.lessons.length + 1}`;
        const lang = newLangSel?.value || 'en';
        const customName = lang === 'custom' ? newLangCustom?.value?.trim() || '' : '';
        const content = textArea?.value?.trim() || '';
        if (!content) {
          showToast?.('Bitte Text oder LaTeX-Code einfügen.');
          return;
        }
        const isLatex = /\\(gloss|overset|ruby|section|textbf|emph)\{/.test(content);
        const chunks = autoSplitLongText ? splitLongChapterIntoPages(content, { isLatex, wordsPerPage: 320 }) : [content];
        const ts = Date.now();
        const pages = chunks.map((chunk, idx) => ({
          id: `p${idx + 1}_${ts}`,
          label: chunks.length > 1 ? `Seite ${idx + 1}` : 'Seite 1',
          text: isLatex ? '' : chunk,
          latex: isLatex ? chunk : '',
        }));
        const nl = {
          id: `lesson_${ts}`,
          title,
          language: lang,
          customLanguageName: customName,
          format: isLatex ? 'latex' : 'text',
          updatedAt: new Date().toISOString(),
          pages,
          cards: {},
          manualUnderlines: {},
          audioCacheRefs: [],
        };
        store.lessons.unshift(nl);
        store.activeLessonId = nl.id;
        store.activePageIdx = 0;
        showAddPanel = false;
        modalFullscreen = false;
        draftChapterTitle = '';
        draftChapterText = '';
        autoFillInFlightPageKey = '';
        saveStore();
        render(container);
        showToast?.(`Lektion „${title}“ (${pages.length} Seite${pages.length === 1 ? '' : 'n'}, ${getLanguageMeta(lang, customName).label}) gespeichert`);
      });

      container.querySelector('#br-append-page-btn')?.addEventListener('click', () => {
        const content = textArea?.value?.trim() || '';
        if (!content) {
          showToast?.('Bitte Kapitel- oder Seiteninhalt einfügen.');
          return;
        }
        const isLatex = /\\(gloss|overset|ruby|section|textbf|emph)\{/.test(content);
        const chunks = autoSplitLongText ? splitLongChapterIntoPages(content, { isLatex, wordsPerPage: 320 }) : [content];
        const startIdx = lesson.pages.length;
        const ts = Date.now();
        chunks.forEach((chunk, idx) => {
          const num = startIdx + idx + 1;
          lesson.pages.push({
            id: `p${num}_${ts}_${idx}`,
            label: `Seite ${num}`,
            text: isLatex ? '' : chunk,
            latex: isLatex ? chunk : '',
          });
        });
        store.activePageIdx = startIdx;
        showAddPanel = false;
        modalFullscreen = false;
        draftChapterTitle = '';
        draftChapterText = '';
        autoFillInFlightPageKey = '';
        saveStore();
        render(container);
        showToast?.(`${chunks.length} neue Seite(n) angehängt`);
      });
    }

    // Multi-Language KI-Prompt Drawer events
    const pSrcSel = container.querySelector('#br-prompt-source-lang');
    const pSrcCustom = container.querySelector('#br-prompt-source-custom');
    const pTgtSel = container.querySelector('#br-prompt-target-lang');

    pSrcSel?.addEventListener('change', () => {
      lesson.language = pSrcSel.value;
      pSrcCustom?.classList.toggle('hidden', pSrcSel.value !== 'custom');
      saveStore();
      render(container);
    });
    pSrcCustom?.addEventListener('change', () => {
      lesson.customLanguageName = pSrcCustom.value.trim();
      saveStore();
    });
    pTgtSel?.addEventListener('change', () => {
      store.promptTargetLang = pTgtSel.value;
      saveStore();
    });

    container.querySelector('#br-copy-latex-prompt-btn')?.addEventListener('click', async () => {
      const txt = buildAiPrompt('latex', {
        sourceLang: pSrcSel?.value || lesson.language,
        sourceCustomName: pSrcCustom?.value ?? lesson.customLanguageName,
        targetLang: pTgtSel?.value || store.promptTargetLang || 'de',
      });
      await navigator.clipboard?.writeText(txt).catch(() => {});
      showToast?.('Multi-Sprachen LaTeX-Prompt kopiert!');
    });
    container.querySelector('#br-copy-json-prompt-btn')?.addEventListener('click', async () => {
      const txt = buildAiPrompt('json', {
        sourceLang: pSrcSel?.value || lesson.language,
        sourceCustomName: pSrcCustom?.value ?? lesson.customLanguageName,
        targetLang: pTgtSel?.value || store.promptTargetLang || 'de',
      });
      await navigator.clipboard?.writeText(txt).catch(() => {});
      showToast?.('Spezialwörter-JSON-Prompt kopiert!');
    });
    container.querySelector('#br-apply-ai-json-btn')?.addEventListener('click', () => {
      const raw = container.querySelector('#br-paste-ai-json')?.value?.trim() || '';
      if (!raw) return;
      try {
        importOrUpgradeLessonJson(raw);
        showPromptPanel = false;
        render(container);
      } catch (err) {
        showToast?.(`JSON-Fehler: ${err.message}`);
      }
    });

    // Click (underlined words) + 400ms Long-Press (ANY word in text!)
    if (canvasEl) {
      let pressTimer = null;
      let longPressTriggered = false;
      let startX = 0;
      let startY = 0;

      const cancelLongPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      canvasEl.addEventListener('contextmenu', (e) => {
        if (e.target.closest?.('.br-word')) e.preventDefault();
      });

      canvasEl.addEventListener('pointerdown', (e) => {
        const wordEl = e.target.closest?.('.br-word');
        if (!wordEl) return;
        longPressTriggered = false;
        startX = e.clientX;
        startY = e.clientY;
        cancelLongPress();

        pressTimer = setTimeout(() => {
          longPressTriggered = true;
          const surface = wordEl.dataset.word;
          const key = wordEl.dataset.key || normWord(surface);
          if (!lesson.manualUnderlines) lesson.manualUnderlines = {};
          if (!Array.isArray(lesson.manualUnderlines[page.id])) lesson.manualUnderlines[page.id] = [];
          if (!lesson.manualUnderlines[page.id].includes(key)) {
            lesson.manualUnderlines[page.id].push(key);
          }
          wordEl.classList.add('underlined');
          wordEl.dataset.manual = '1';
          saveStore();
          openPopoverForWord(wordEl, lesson, page, { forceAi: false });
        }, 400);
      });

      canvasEl.addEventListener('pointermove', (e) => {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancelLongPress();
      });
      canvasEl.addEventListener('pointerup', cancelLongPress);
      canvasEl.addEventListener('pointercancel', cancelLongPress);

      canvasEl.addEventListener('click', (e) => {
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        const wordEl = e.target.closest?.('.br-word.underlined');
        if (wordEl) {
          openPopoverForWord(wordEl, lesson, page, { forceAi: false });
        }
      });
    }
  }

  function getAllBookCards() {
    const out = [];
    for (const l of store.lessons || []) {
      for (const c of Object.values(l.cards || {})) out.push(c);
    }
    return out;
  }

  return {
    render,
    stop: stopAudio,
    getAllBookCards,
    buildAiPrompt,
    lookupWordLocal: (surface, lang = 'en') => lookupLocalDictionary(surface, lang, buildDictionaryIndex(lang)),
    renderPageHtmlForTest: (text, lessonOverride = null) => {
      const l = lessonOverride || getActiveLesson();
      const page = l?.pages?.[0] || { id: 'p_test', text, latex: '' };
      return renderPlainTextToInteractiveHtml(text, l, page.id);
    },
    getSnapshot: () => store,
    loadSnapshot: (snap) => {
      if (snap && Array.isArray(snap.lessons) && snap.lessons.length) {
        const existingMap = new Map(store.lessons.map((l) => [l.id, l]));
        for (const inc of snap.lessons) {
          const prev = existingMap.get(inc.id);
          if (prev) {
            existingMap.set(inc.id, {
              ...prev,
              ...inc,
              cards: { ...(prev.cards || {}), ...(inc.cards || {}) },
              manualUnderlines: { ...(prev.manualUnderlines || {}), ...(inc.manualUnderlines || {}) },
            });
          } else {
            existingMap.set(inc.id, inc);
          }
        }
        store = { ...store, ...snap, lessons: Array.from(existingMap.values()) };
        saveStore();
        if (hostEl) render(hostEl);
      }
    },
  };
}
