/**
 * cross-translate.js — Shared EN <-> FR Mini-Translation Engine (V2.3.2)
 *
 * Provides instant offline German-pivot EN<->FR mini-translations across all vocab cards
 * and lists, backed by localStorage caching + zero-key batched `/api/translate` hydration.
 */

export const CROSS_TRANS_STORAGE_KEY = 'vocabeln_cross_trans_cache_v1';
const MAX_CACHE_ENTRIES = 5000;

const enToFrLocal = new Map();
const frToEnLocal = new Map();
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

/**
 * Builds two fast offline lookup maps (EN->FR and FR->EN) via shared German translations
 * plus any explicit frTranslation / enTranslation fields on cards.
 */
export function initCrossTranslationIndex(enVocabList = [], frVocabList = [], extraFrList = []) {
  enToFrLocal.clear();
  frToEnLocal.clear();

  const enByDe = new Map();
  const frByDe = new Map();

  const cleanFrItems = [];
  for (const item of frVocabList || []) {
    if (!item) continue;
    const word = String(item.word || item.french_term || '').trim();
    const trans = String(item.translation || item.meaning_de || '').trim();
    if (!word) continue;
    cleanFrItems.push({ word, trans, enTranslation: item.enTranslation });
    const fk = normWordKey(word);
    if (item.enTranslation && fk && !frToEnLocal.has(fk)) {
      frToEnLocal.set(fk, cleanShortCrossGloss(item.enTranslation));
    }
    for (const de of normalizeGermanMeanings(trans)) {
      if (!frByDe.has(de)) frByDe.set(de, word);
    }
  }

  for (const fc of extraFrList || []) {
    if (!fc) continue;
    const word = String(fc.word || fc.french_term || '').trim();
    const trans = String(fc.translation || fc.meaning_de || '').trim();
    if (!word) continue;
    cleanFrItems.push({ word, trans, enTranslation: fc.enTranslation });
    const fk = normWordKey(word);
    if (fc.enTranslation && fk && !frToEnLocal.has(fk)) {
      frToEnLocal.set(fk, cleanShortCrossGloss(fc.enTranslation));
    }
    for (const de of normalizeGermanMeanings(trans)) {
      if (!frByDe.has(de)) frByDe.set(de, word);
    }
  }

  const cleanEnItems = [];
  for (const item of enVocabList || []) {
    if (!item || item.language === 'fr') continue;
    const word = String(item.word || '').trim();
    const trans = String(item.translation || '').trim();
    if (!word) continue;
    cleanEnItems.push({ word, trans, frTranslation: item.frTranslation });
    const ek = normWordKey(word);
    if (item.frTranslation && ek && !enToFrLocal.has(ek)) {
      enToFrLocal.set(ek, cleanShortCrossGloss(item.frTranslation));
    }
    for (const de of normalizeGermanMeanings(trans)) {
      if (!enByDe.has(de)) enByDe.set(de, word);
    }
  }

  for (const item of cleanEnItems) {
    const ek = normWordKey(item.word);
    if (!ek || enToFrLocal.has(ek)) continue;
    for (const de of normalizeGermanMeanings(item.trans)) {
      const frHit = frByDe.get(de);
      if (frHit) {
        const shortHit = cleanShortCrossGloss(frHit);
        if (shortHit) {
          enToFrLocal.set(ek, shortHit);
          break;
        }
      }
    }
  }

  for (const item of cleanFrItems) {
    const fk = normWordKey(item.word);
    if (!fk || frToEnLocal.has(fk)) continue;
    for (const de of normalizeGermanMeanings(item.trans)) {
      const enHit = enByDe.get(de);
      if (enHit) {
        const shortHit = cleanShortCrossGloss(enHit);
        if (shortHit) {
          frToEnLocal.set(fk, shortHit);
          break;
        }
      }
    }
  }

  return { enToFrCount: enToFrLocal.size, frToEnCount: frToEnLocal.size };
}

/**
 * Synchronously resolves EN->FR or FR->EN mini-translation from cache or local pivot index.
 * Returns null when language is not 'en' or 'fr', or '' when not yet resolved.
 */
export function getCrossMiniTranslationSync(word, language) {
  const from = String(language || '').toLowerCase();
  if (from !== 'en' && from !== 'fr') return null;
  const cleanWord = String(word || '').trim();
  if (!cleanWord) return null;

  const to = from === 'en' ? 'fr' : 'en';
  const cache = readCache();
  const cKey = makeCacheKey(from, to, cleanWord);
  if (typeof cache[cKey] === 'string' && cache[cKey]) {
    return cleanShortCrossGloss(cache[cKey]);
  }

  const norm = normWordKey(cleanWord);
  const localMap = from === 'en' ? enToFrLocal : frToEnLocal;
  const hit = localMap.get(norm);
  if (hit) return cleanShortCrossGloss(hit);

  return '';
}

export function renderCrossMiniBadgeHtml(word, language, { compact = false } = {}) {
  const from = String(language || '').toLowerCase();
  if ((from !== 'en' && from !== 'fr') || !String(word || '').trim()) return '';
  const to = from === 'en' ? 'fr' : 'en';
  const toLabel = to === 'fr' ? 'Französisch' : 'Englisch';
  const cached = getCrossMiniTranslationSync(word, from) || '';
  const isReady = Boolean(cached);

  return `<span class="mini-cross-pill ${compact ? 'compact' : ''} ${isReady ? '' : 'is-pending'}" data-cross-word="${escapeHtml(
    String(word).trim()
  )}" data-cross-from="${from}" data-cross-to="${to}" data-cross-ready="${isReady ? '1' : '0'}" title="Mini-Übersetzung (${toLabel}) · Tippen zum Anhören"><span class="mini-cross-tag ${to}">${to.toUpperCase()}</span><span class="mini-cross-val">${
    isReady ? escapeHtml(cached) : '…'
  }</span></span>`;
}

async function translateSingleFallback(word, fromLang, toLang) {
  // 1. Local proxy
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `/api/translate?sl=${encodeURIComponent(fromLang)}&tl=${encodeURIComponent(toLang)}&q=${encodeURIComponent(word)}`,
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
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(fromLang)}&tl=${encodeURIComponent(
        toLang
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
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=${encodeURIComponent(`${fromLang}|${toLang}`)}`,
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
  const fromLabel = fromLang === 'fr' ? 'Französisch' : 'Englisch';
  const toLabel = toLang === 'fr' ? 'Französisch' : 'Englisch';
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
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          settings.geminiApiKey.trim()
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        }
      );
      if (res.ok) {
        const j = await res.json();
        const out = parseBatchObj(j?.candidates?.[0]?.content?.parts?.[0]?.text || '');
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
  const from = String(fromLang || '').toLowerCase();
  const to = String(toLang || '').toLowerCase();
  if ((from !== 'en' && from !== 'fr') || (to !== 'en' && to !== 'fr') || from === to) {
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
    const syncVal = getCrossMiniTranslationSync(w, from);
    if (syncVal) {
      results[nk] = syncVal;
    } else {
      missing.push(w);
    }
  }

  if (!missing.length) return results;

  const cache = readCache();
  let cacheDirty = false;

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
          `/api/translate?sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}&q=${encodeURIComponent(joined)}`,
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

  const grouped = {
    'en->fr': new Map(),
    'fr->en': new Map(),
  };

  for (const el of pendingEls) {
    const word = (el.dataset.crossWord || '').trim();
    const from = (el.dataset.crossFrom || '').toLowerCase();
    const to = (el.dataset.crossTo || '').toLowerCase();
    if (!word || (from !== 'en' && from !== 'fr') || (to !== 'en' && to !== 'fr')) continue;

    // Immediate sync re-check in case cache was populated
    const syncVal = getCrossMiniTranslationSync(word, from);
    if (syncVal) {
      const valNode = el.querySelector('.mini-cross-val');
      if (valNode) valNode.textContent = syncVal;
      el.dataset.crossReady = '1';
      el.classList.remove('is-pending');
      continue;
    }

    const pairKey = `${from}->${to}`;
    const map = grouped[pairKey];
    if (map && map.size < maxItems) {
      const nk = normWordKey(word);
      if (!map.has(nk)) map.set(nk, word);
    }
  }

  const jobs = [];
  for (const [pairKey, wordMap] of Object.entries(grouped)) {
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
    const toLang = (pill.dataset.crossTo || 'en').toLowerCase();
    if (val && val !== '…') {
      speakFn(val, toLang === 'fr' ? 'fr-FR' : 'en-GB', 0.92);
    }
  });
}
