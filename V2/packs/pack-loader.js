/**
 * pack-loader.js — Lazy Language Pack Loader & Synthetic Folder Builder (Phase 2)
 *
 * Lädt Sprachpakete (z. B. Englisch Oxford 5000, Französisch Abitur) ausschließlich dann,
 * wenn die jeweilige Sprache in `activeLanguages` aktiviert ist. Bereits geladene
 * Pakete werden im Speicher gepuffert, sodass Sprachwechsel verzögerungsfrei bleiben.
 */

import { getLanguageMeta, normalizeLangCode } from '../languages/registry.js';

export const DEFAULT_PACK_CATALOG = Object.freeze([
  {
    id: 'en-oxford',
    language: 'en',
    title: 'Englisch · Oxford 5000 (A1–C1)',
    description: '4.400 kuratierte Vokabeln mit Themen-Ordnern, Beispielsätzen & Eselsbrücken.',
    wordCount: 4400,
    vocabUrl: './data/vocab.json',
    foldersUrl: './data/folders.json',
    entitlement: null,
    capabilities: ['abitur', 'feed'],
  },
  {
    id: 'fr-abitur',
    language: 'fr',
    title: 'Französisch · Oberstufe & Abitur (A2–C1)',
    description: '283 Oberstufen-Vokabeln + C1-Abitur-Konnektoren & Grammatik-Drills.',
    wordCount: 283,
    vocabUrl: './data/french-vocab.json',
    foldersUrl: null,
    includeAbiturSeeds: true,
    entitlement: null,
    capabilities: ['abitur', 'grammar', 'feed'],
  },
]);

const packDataCache = new Map();
let cachedCatalog = null;

function resolveFetch(fetchFn) {
  if (typeof fetchFn === 'function') return fetchFn;
  if (typeof fetch === 'function') return fetch.bind(globalThis);
  return null;
}

export function clearPackLoaderCache() {
  packDataCache.clear();
  cachedCatalog = null;
}

export async function loadPackCatalog({ fetchFn = null, cacheBust = '' } = {}) {
  if (Array.isArray(cachedCatalog) && cachedCatalog.length) return cachedCatalog;
  const doFetch = resolveFetch(fetchFn);
  if (!doFetch) {
    cachedCatalog = [...DEFAULT_PACK_CATALOG];
    return cachedCatalog;
  }
  try {
    const suffix = cacheBust ? `?v=${encodeURIComponent(cacheBust)}` : '';
    const res = await doFetch(`./packs/catalog.json${suffix}`);
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.packs) && json.packs.length) {
        cachedCatalog = json.packs;
        return cachedCatalog;
      }
    }
  } catch {
    // fall back to static catalog
  }
  cachedCatalog = [...DEFAULT_PACK_CATALOG];
  return cachedCatalog;
}

export function buildSyntheticLanguageFolder(langCode, customLanguages = []) {
  const norm = normalizeLangCode(langCode, 'en');
  const meta = getLanguageMeta(norm, { customLanguages });
  return {
    id: `f-lang-${norm}`,
    name: `${meta.nameDe} (${meta.shortBadge})`,
    parentId: null,
    icon: '📁',
    language: norm,
    isLanguageRoot: true,
  };
}

async function fetchJsonSafe(doFetch, url, cacheBust) {
  if (!doFetch || !url) return null;
  const sep = url.includes('?') ? '&' : '?';
  const fullUrl = cacheBust ? `${url}${sep}v=${encodeURIComponent(cacheBust)}` : url;
  const res = await doFetch(fullUrl);
  if (!res || !res.ok) {
    throw new Error(`${url} HTTP ${res ? res.status : 0}`);
  }
  return res.json();
}

export async function loadActivePacks({
  activeLanguages = ['en', 'fr'],
  customLanguages = [],
  catalog = null,
  fetchFn = null,
  cacheBust = '',
} = {}) {
  const doFetch = resolveFetch(fetchFn);
  const activeSet = new Set(
    (Array.isArray(activeLanguages) ? activeLanguages : ['en', 'fr'])
      .map((c) => normalizeLangCode(c, ''))
      .filter(Boolean)
  );
  if (activeSet.size === 0) activeSet.add('en');

  const resolvedCatalog = Array.isArray(catalog) && catalog.length
    ? catalog
    : await loadPackCatalog({ fetchFn: doFetch, cacheBust });

  const enVocab = [];
  const frVocab = [];
  const extraPackVocab = [];
  const folders = [];
  const loadedPackIds = [];

  for (const pack of resolvedCatalog) {
    const lang = normalizeLangCode(pack.language, '');
    if (!lang || !activeSet.has(lang)) continue;

    let cached = packDataCache.get(pack.id);
    if (!cached) {
      const [vocabData, folderData] = await Promise.all([
        pack.vocabUrl ? fetchJsonSafe(doFetch, pack.vocabUrl, cacheBust).catch((err) => {
          if (lang === 'en') throw err;
          return [];
        }) : Promise.resolve([]),
        pack.foldersUrl ? fetchJsonSafe(doFetch, pack.foldersUrl, cacheBust) : Promise.resolve([]),
      ]);
      cached = {
        vocab: Array.isArray(vocabData) ? vocabData : [],
        folders: Array.isArray(folderData) ? folderData : [],
      };
      packDataCache.set(pack.id, cached);
    }

    loadedPackIds.push(pack.id);

    if (Array.isArray(cached.folders) && cached.folders.length) {
      folders.push(...cached.folders);
    }

    const mappedVocab = cached.vocab.map((item) => ({
      ...item,
      language: normalizeLangCode(item.language || lang, lang),
      packId: item.packId || pack.id,
    }));

    if (lang === 'en') {
      enVocab.push(...mappedVocab);
    } else if (lang === 'fr') {
      frVocab.push(...mappedVocab);
    } else {
      extraPackVocab.push(...mappedVocab);
    }
  }

  // Ensure every active language without a dedicated pack folder tree gets a clean root folder
  for (const lang of activeSet) {
    const hasPackFolderTree = resolvedCatalog.some(
      (p) => normalizeLangCode(p.language, '') === lang && Boolean(p.foldersUrl)
    );
    if (!hasPackFolderTree) {
      const synth = buildSyntheticLanguageFolder(lang, customLanguages);
      if (!folders.some((f) => f.id === synth.id)) {
        folders.push(synth);
      }
    }
  }

  return {
    activeLanguages: Array.from(activeSet),
    loadedPackIds,
    enVocab,
    frVocab,
    extraPackVocab,
    folders,
    hasEnPack: activeSet.has('en'),
    hasFrPack: activeSet.has('fr'),
  };
}
