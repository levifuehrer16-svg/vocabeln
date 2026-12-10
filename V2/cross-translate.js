/**
 * cross-translate.js — Modular Multi-Language Mini-Translation Engine
 *
 * Provides instant offline German-pivot mini-translations between any active
 * target languages across all vocab cards and lists, backed by localStorage
 * caching + zero-key batched `/api/translate` hydration.
 * Automatically stays hidden when fewer than 2 target languages are active.
 */

import { geminiGenerateContent, GEMINI_TEXT_MODELS } from './gemini-client.js';
import { getLanguageMeta, normalizeLangCode, resolveTtsLocale } from './languages/registry.js';

export const CROSS_TRANS_STORAGE_KEY = 'vocabeln_cross_trans_cache_v1';
const MAX_CACHE_ENTRIES = 5000;

// Dynamic map: `${from}->${to}` => Map<normWord, shortGloss>
const pairLocalMaps = new Map();
let activeCrossLanguages = ['en', 'fr'];
let customCrossLanguages = [];
let memoryCache = null;
let speakHandlerInstalled = false;
const inflightRequests = new Map();

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normWordKey(w) {
  return String(w || '')
    .trim()
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ');
}

function cleanShortCrossGloss(raw) {
  const s = String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  const first = s.split(/[,;/·\n]/)[0].trim();
  if (!first) return '';
  return first.length > 28 ? `${first.slice(0, 27).trim()}…` : first;
}

function normalizeGermanMeanings(translation) {
  const parts = String(translation || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/[,;/·]/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 3);

  const out = new Set();
  for (const p of parts) {
    out.add(p);
    const stripped = p
      .replace(/^(?:der|die|das|ein|eine|einer|eines|einem|einen|sich|etw\.?|jdn\.?|jdm\.?)\s+/i, '')
      .trim();
    if (stripped.length >= 3) out.add(stripped);
  }
  return Array.from(out);
}

function readCache() {
  if (memoryCache) return memoryCache;
  memoryCache = {};
  if (typeof localStorage === 'undefined') return memoryCache;
  try {
    const raw = localStorage.getItem(CROSS_TRANS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        memoryCache = parsed;
      }
    }
  } catch {
    memoryCache = {};
  }
  return memoryCache;
}

function writeCache(cache) {
  memoryCache = cache;
  const keys = Object.keys(cache);
  if (keys.length > MAX_CACHE_ENTRIES) {
    const removeCount = keys.length - MAX_CACHE_ENTRIES;
    for (let i = 0; i < removeCount; i++) {
      delete cache[keys[i]];
    }
  }
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CROSS_TRANS_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore quota errors
  }
}

function makeCacheKey(fromLang, toLang, word) {
  return `${fromLang}->${toLang}:${normWordKey(word)}`;
}

function getOrCreatePairMap(fromLang, toLang) {
  const key = `${fromLang}->${toLang}`;
  let map = pairLocalMaps.get(key);
  if (!map) {
    map = new Map();
    pairLocalMaps.set(key, map);
  }
  return map;
}

export function setCrossActiveLanguages(langs = [], customLanguages = []) {
  const list = Array.isArray(langs) ? langs : [];
  const clean = [];
  const seen = new Set();
  for (const raw of list) {
    const code = normalizeLangCode(raw, '');
    if (code && !seen.has(code)) {
      seen.add(code);
      clean.push(code);
    }
  }
  activeCrossLanguages = clean;
  customCrossLanguages = Array.isArray(customLanguages) ? customLanguages : [];
  return [...activeCrossLanguages];
}

export function getCrossActiveLanguages() {
  return [...activeCrossLanguages];
}

export function clearCrossTranslationMemory() {
  pairLocalMaps.clear();
  memoryCache = null;
}

export function resolveCrossTargetLang(fromLang) {
  const from = normalizeLangCode(fromLang, '');
  if (!from || activeCrossLanguages.length < 2) return null;
  if (!activeCrossLanguages.includes(from)) return null;
  const other = activeCrossLanguages.find((code) => code !== from);
  return other || null;
}

/**
 * Builds fast offline German-pivot lookup maps across all active languages.
 * Supports both:
 *  - initCrossTranslationIndex(enList, frList, extraFrList)
 *  - initCrossTranslationIndex(allVocabList, extraList, activeLanguages, customLanguages)
 */
export function initCrossTranslationIndex(
  primaryList = [],
  secondaryList = [],
  extraOrActiveLangs = [],
  customLanguagesArg = null
) {
  pairLocalMaps.clear();
  if (Array.isArray(customLanguagesArg)) {
    customCrossLanguages = customLanguagesArg;
  }

  let extraItems = [];
  if (Array.isArray(extraOrActiveLangs) && extraOrActiveLangs.length && typeof extraOrActiveLangs[0] === 'string') {
    setCrossActiveLanguages(extraOrActiveLangs, customLanguagesArg || customCrossLanguages);
  } else if (Array.isArray(extraOrActiveLangs)) {
    extraItems = extraOrActiveLangs;
  }

  const itemsByLang = new Map();
  const deToWordByLang = new Map();

  const registerItem = (item, fallbackLang) => {
    if (!item) return;
    const lang = normalizeLangCode(item.language || fallbackLang, fallbackLang);
    const word = String(item.word || item.target_expression || item.french_term || '').trim();
    const trans = String(item.translation || item.meaning_de || '').trim();
    if (!word) return;

    if (!itemsByLang.has(lang)) itemsByLang.set(lang, []);
    itemsByLang.get(lang).push({ word, trans });

    if (!deToWordByLang.has(lang)) deToWordByLang.set(lang, new Map());
    const deMap = deToWordByLang.get(lang);
    for (const de of normalizeGermanMeanings(trans)) {
      if (!deMap.has(de)) deMap.set(de, word);
    }

    const nk = normWordKey(word);
    if (item.frTranslation && nk && lang !== 'fr') {
      const m = getOrCreatePairMap(lang, 'fr');
      if (!m.has(nk)) m.set(nk, cleanShortCrossGloss(item.frTranslation));
    }
    if (item.enTranslation && nk && lang !== 'en') {
      const m = getOrCreatePairMap(lang, 'en');
      if (!m.has(nk)) m.set(nk, cleanShortCrossGloss(item.enTranslation));
    }
  };

  for (const item of primaryList || []) registerItem(item, 'en');
  for (const item of secondaryList || []) registerItem(item, 'fr');
  for (const item of extraItems || []) registerItem(item, 'fr');

  const langs = Array.from(itemsByLang.keys());
  for (const fromLang of langs) {
    const items = itemsByLang.get(fromLang) || [];
    for (const toLang of langs) {
      if (fromLang === toLang) continue;
      const targetDeMap = deToWordByLang.get(toLang);
      if (!targetDeMap) continue;
      const pMap = getOrCreatePairMap(fromLang, toLang);
      for (const item of items) {
        const nk = normWordKey(item.word);
        if (!nk || pMap.has(nk)) continue;
        for (const de of normalizeGermanMeanings(item.trans)) {
          const hit = targetDeMap.get(de);
          if (hit) {
            const shortHit = cleanShortCrossGloss(hit);
            if (shortHit) {
              pMap.set(nk, shortHit);
              break;
            }
          }
        }
      }
    }
  }

  return {
    enToFrCount: pairLocalMaps.get('en->fr')?.size || 0,
    frToEnCount: pairLocalMaps.get('fr->en')?.size || 0,
    pairCount: pairLocalMaps.size,
  };
}

/**
 * Synchronously resolves cross-language mini-translation from cache or local pivot index.
 * Returns null when fewer than 2 languages are active or source is inactive, or '' when not yet resolved.
 */
export function getCrossMiniTranslationSync(word, language, targetLanguage = null) {
  const from = normalizeLangCode(language, '');
  const to = targetLanguage ? normalizeLangCode(targetLanguage, '') : resolveCrossTargetLang(from);
  if (!from || !to || from === to) return null;
  const cleanWord = String(word || '').trim();
  if (!cleanWord) return null;

  const cache = readCache();
  const cKey = makeCacheKey(from, to, cleanWord);
  if (typeof cache[cKey] === 'string' && cache[cKey]) {
    return cleanShortCrossGloss(cache[cKey]);
  }

  const norm = normWordKey(cleanWord);
  const localMap = pairLocalMaps.get(`${from}->${to}`);
  const hit = localMap?.get(norm);
  if (hit) return cleanShortCrossGloss(hit);

  return '';
}

export function renderCrossMiniBadgeHtml(word, language, { compact = false, targetLanguage = null } = {}) {
  const from = normalizeLangCode(language, '');
  const to = targetLanguage ? normalizeLangCode(targetLanguage, '') : resolveCrossTargetLang(from);
  if (!from || !to || from === to || !String(word || '').trim()) return '';

  const toMeta = getLanguageMeta(to, { customLanguages: customCrossLanguages });
  const toLabel = toMeta.nameDe || to.toUpperCase();
  const toTag = toMeta.shortBadge || to.toUpperCase();
  const cached = getCrossMiniTranslationSync(word, from, to) || '';
  const isReady = Boolean(cached);

  return `<span class="mini-cross-pill ${compact ? 'compact' : ''} ${isReady ? '' : 'is-pending'}" data-cross-word="${escapeHtml(
    String(word).trim()
  )}" data-cross-from="${escapeHtml(from)}" data-cross-to="${escapeHtml(to)}" data-cross-ready="${isReady ? '1' : '0'}" title="Mini-Übersetzung (${escapeHtml(toLabel)}) · Tippen zum Anhören"><span class="mini-cross-tag ${escapeHtml(to)}">${escapeHtml(toTag)}</span><span class="mini-cross-val">${
    isReady ? escapeHtml(cached) : '…'
  }</span></span>`;
}

async function translateSingleFallback(word, fromLang, toLang) {
  const fromMeta = getLanguageMeta(fromLang, { customLanguages: customCrossLanguages });
  const toMeta = getLanguageMeta(toLang, { customLanguages: customCrossLanguages });
  const sl = fromMeta.translateCode || fromLang;
  const tl = toMeta.translateCode || toLang;

  // 1. Local proxy
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `/api/translate?sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(word)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const j = await res.json();
      const short = cleanShortCrossGloss(j?.translation);
      if (short) return short;
    }
  } catch {
    // fall through
  }

  // 2. Direct Google gtx
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(
        tl
      )}&dt=t&q=${encodeURIComponent(word)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const arr = await res.json();
      const raw = Array.isArray(arr?.[0]) ? arr[0].map((s) => s?.[0] || '').join('').trim() : '';
      const short = cleanShortCrossGloss(raw);
      if (short) return short;
    }
  } catch {
    // fall through
  }

  // 3. MyMemory
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const j = await res.json();
      const short = cleanShortCrossGloss(j?.responseData?.translatedText);
      if (short) return short;
    }
  } catch {
    // offline
  }
  return '';
}

async function tryAiJsonBatch(words, fromLang, toLang, settings) {
  if (!words.length) return {};
  const fromLabel = getLanguageMeta(fromLang, { customLanguages: customCrossLanguages }).nameDe;
  const toLabel = getLanguageMeta(toLang, { customLanguages: customCrossLanguages }).nameDe;
  const prompt = `Übersetze jedes dieser ${fromLabel}-Wörter kurz und natürlich ins ${toLabel} (1-3 Wörter pro Eintrag). Antworte NUR als JSON-Objekt {"translations":{"wort":"übersetzung"}}:\n${JSON.stringify(
    words
  )}`;

  const parseBatchObj = (txt) => {
    const m = String(txt || '').match(/\{[\s\S]*\}/);
    if (!m) return {};
    const parsed = JSON.parse(m[0]);
    const map = parsed?.translations || parsed || {};
    const out = {};
    for (const w of words) {
      const hit = map[w] ?? map[normWordKey(w)];
      const clean = cleanShortCrossGloss(hit);
      if (clean) out[normWordKey(w)] = clean;
    }
    return out;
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
        const out = parseBatchObj(res.text);
        if (Object.keys(out).length) return out;
      }
    } catch {
      // fall through
    }
  }

  if (settings?.openaiApiKey?.trim()) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.ok) {
        const j = await res.json();
        const out = parseBatchObj(j?.choices?.[0]?.message?.content || '');
        if (Object.keys(out).length) return out;
      }
    } catch {
      // fall through
    }
  }

  return {};
}

export async function fetchCrossTranslationBatch(words = [], fromLang = 'en', toLang = 'fr', settings = {}) {
  const from = normalizeLangCode(fromLang, '');
  const to = normalizeLangCode(toLang, '');
  if (!from || !to || from === to) {
    return {};
  }

  const results = {};
  const missing = [];
  const seen = new Set();

  for (const rawW of words) {
    const w = String(rawW || '').trim();
    const nk = normWordKey(w);
    if (!nk || seen.has(nk)) continue;
    seen.add(nk);
    const syncVal = getCrossMiniTranslationSync(w, from, to);
    if (syncVal) {
      results[nk] = syncVal;
    } else {
      missing.push(w);
    }
  }

  if (!missing.length) return results;

  const cache = readCache();
  let cacheDirty = false;
  const fromTrans = getLanguageMeta(from, { customLanguages: customCrossLanguages }).translateCode || from;
  const toTrans = getLanguageMeta(to, { customLanguages: customCrossLanguages }).translateCode || to;

  // Batch up to 8 words joined by '\n' via /api/translate
  for (let i = 0; i < missing.length; i += 8) {
    const chunk = missing.slice(i, i + 8);
    let unresolved = [...chunk];

    if (typeof fetch === 'function') {
      try {
        const joined = chunk.join('\n');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(
          `/api/translate?sl=${encodeURIComponent(fromTrans)}&tl=${encodeURIComponent(toTrans)}&q=${encodeURIComponent(joined)}`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        if (res.ok) {
          const j = await res.json();
          const lines = String(j?.translation || '')
            .split(/\r?\n/)
            .map((l) => cleanShortCrossGloss(l));
          if (j?.ok && lines.length === chunk.length) {
            const nextUnresolved = [];
            chunk.forEach((w, idx) => {
              const val = lines[idx];
              if (val) {
                const nk = normWordKey(w);
                results[nk] = val;
                cache[makeCacheKey(from, to, w)] = val;
                cacheDirty = true;
              } else {
                nextUnresolved.push(w);
              }
            });
            unresolved = nextUnresolved;
          }
        }
      } catch {
        // fall through to individual / AI fallback
      }
    }

    if (unresolved.length && (settings?.geminiApiKey?.trim() || settings?.openaiApiKey?.trim())) {
      const aiMap = await tryAiJsonBatch(unresolved, from, to, settings);
      const nextUnresolved = [];
      for (const w of unresolved) {
        const nk = normWordKey(w);
        if (aiMap[nk]) {
          results[nk] = aiMap[nk];
          cache[makeCacheKey(from, to, w)] = aiMap[nk];
          cacheDirty = true;
        } else {
          nextUnresolved.push(w);
        }
      }
      unresolved = nextUnresolved;
    }

    // Individual fallback capped at 4 concurrent
    for (let j = 0; j < unresolved.length; j += 4) {
      const slice = unresolved.slice(j, j + 4);
      await Promise.all(
        slice.map(async (w) => {
          const reqKey = makeCacheKey(from, to, w);
          let p = inflightRequests.get(reqKey);
          if (!p) {
            p = translateSingleFallback(w, from, to).finally(() => inflightRequests.delete(reqKey));
            inflightRequests.set(reqKey, p);
          }
          const val = await p;
          if (val) {
            const nk = normWordKey(w);
            results[nk] = val;
            cache[reqKey] = val;
            cacheDirty = true;
          }
        })
      );
    }
  }

  if (cacheDirty) writeCache(cache);
  return results;
}

/**
 * Hydrates pending `.mini-cross-pill[data-cross-ready="0"]` badges inside rootEl asynchronously.
 */
export async function hydrateCrossTranslations(rootEl, { settings = {}, maxItems = 32 } = {}) {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
  const pendingEls = Array.from(rootEl.querySelectorAll('.mini-cross-pill[data-cross-ready="0"]'));
  if (!pendingEls.length) return;

  const grouped = new Map();

  for (const el of pendingEls) {
    const word = (el.dataset.crossWord || '').trim();
    const from = normalizeLangCode(el.dataset.crossFrom || '', '');
    const to = normalizeLangCode(el.dataset.crossTo || '', '');
    if (!word || !from || !to || from === to) continue;

    // Immediate sync re-check in case cache was populated
    const syncVal = getCrossMiniTranslationSync(word, from, to);
    if (syncVal) {
      const valNode = el.querySelector('.mini-cross-val');
      if (valNode) valNode.textContent = syncVal;
      el.dataset.crossReady = '1';
      el.classList.remove('is-pending');
      continue;
    }

    const pairKey = `${from}->${to}`;
    let map = grouped.get(pairKey);
    if (!map) {
      map = new Map();
      grouped.set(pairKey, map);
    }
    if (map.size < maxItems) {
      const nk = normWordKey(word);
      if (!map.has(nk)) map.set(nk, word);
    }
  }

  const jobs = [];
  for (const [pairKey, wordMap] of grouped.entries()) {
    if (!wordMap.size) continue;
    const [from, to] = pairKey.split('->');
    const wordList = Array.from(wordMap.values());
    jobs.push(
      fetchCrossTranslationBatch(wordList, from, to, settings).then((resolved) => {
        if (typeof document !== 'undefined' && !document.contains(rootEl)) return;
        const targets = rootEl.querySelectorAll(
          `.mini-cross-pill[data-cross-from="${from}"][data-cross-to="${to}"][data-cross-ready="0"]`
        );
        targets.forEach((el) => {
          const nk = normWordKey(el.dataset.crossWord || '');
          const trans = resolved[nk];
          if (trans) {
            const valNode = el.querySelector('.mini-cross-val');
            if (valNode) valNode.textContent = trans;
            el.dataset.crossReady = '1';
            el.classList.remove('is-pending');
          } else {
            el.classList.add('is-offline');
          }
        });
      })
    );
  }

  if (jobs.length) {
    await Promise.allSettled(jobs);
  }
}

export function installCrossMiniSpeakHandler(speakFn) {
  if (typeof document === 'undefined' || speakHandlerInstalled || typeof speakFn !== 'function') return;
  speakHandlerInstalled = true;
  document.addEventListener('click', (e) => {
    const pill = e.target?.closest?.('.mini-cross-pill[data-cross-ready="1"]');
    if (!pill) return;
    e.stopPropagation();
    e.preventDefault();
    const val = pill.querySelector('.mini-cross-val')?.textContent?.trim() || '';
    const toLang = normalizeLangCode(pill.dataset.crossTo || 'en', 'en');
    if (val && val !== '…') {
      const ttsLocale = resolveTtsLocale(toLang, { customLanguages: customCrossLanguages });
      speakFn(val, ttsLocale, 0.92);
    }
  });
}
