/**
 * synonym-branches.js — Schlanke, minimalistische „Wortäste“ für Synonyme
 *
 * Verbindet bedeutungsgleiche/-ähnliche Wörter direkt mit einer klaren
 * Verwendungsnuance („wann benutzt man welches Wort?“), damit sich im Kopf
 * echte Wortäste statt isolierter Einzelvokabeln bilden.
 */

const CURATED_BRANCHES = [
  {
    rootLabel: 'vermindern / lindern',
    lang: 'en',
    members: [
      { word: 'reduce', nuance: 'allgemein', level: 'B1' },
      { word: 'alleviate', nuance: 'Schmerz / Leid', level: 'C1' },
      { word: 'mitigate', nuance: 'Risiko / Folgen', level: 'C1' },
      { word: 'curb', nuance: 'begrenzen / bremsen', level: 'C1' },
    ],
  },
  {
    rootLabel: 'auslösen / anstoßen',
    lang: 'en',
    members: [
      { word: 'cause', nuance: 'allgemein', level: 'A2' },
      { word: 'trigger', nuance: 'sofort / Reaktion', level: 'B2' },
      { word: 'provoke', nuance: 'bewusst / Konflikt', level: 'B2' },
      { word: 'spark', nuance: 'Debatte / Anstoß', level: 'C1' },
    ],
  },
  {
    rootLabel: 'abschaffen / beenden',
    lang: 'en',
    members: [
      { word: 'end', nuance: 'allgemein', level: 'A1' },
      { word: 'abandon', nuance: 'Plan aufgeben', level: 'B2' },
      { word: 'abolish', nuance: 'Gesetz / System', level: 'C1' },
      { word: 'eliminate', nuance: 'restlos beseitigen', level: 'B2' },
    ],
  },
  {
    rootLabel: 'genau / gründlich',
    lang: 'en',
    members: [
      { word: 'exact', nuance: 'Zahl / Fakt', level: 'B1' },
      { word: 'accurate', nuance: 'fehlerfrei / treffend', level: 'B2' },
      { word: 'precise', nuance: 'Detail / Maß', level: 'B2' },
      { word: 'thorough', nuance: 'gründlich', level: 'B2' },
    ],
  },
  {
    rootLabel: 'wichtig / entscheidend',
    lang: 'en',
    members: [
      { word: 'important', nuance: 'allgemein', level: 'A1' },
      { word: 'significant', nuance: 'merklich / bedeutend', level: 'B2' },
      { word: 'essential', nuance: 'unverzichtbar', level: 'B1' },
      { word: 'crucial', nuance: 'ausschlaggebend', level: 'B2' },
    ],
  },
  {
    rootLabel: 'verändern / anpassen',
    lang: 'en',
    members: [
      { word: 'change', nuance: 'allgemein', level: 'A1' },
      { word: 'adapt', nuance: 'anpassen', level: 'B1' },
      { word: 'alter', nuance: 'leicht abändern', level: 'B2' },
      { word: 'transform', nuance: 'grundlegend wandeln', level: 'B2' },
    ],
  },
  {
    rootLabel: 'unterstützen / fördern',
    lang: 'en',
    members: [
      { word: 'support', nuance: 'allgemein', level: 'A2' },
      { word: 'encourage', nuance: 'ermutigen', level: 'B1' },
      { word: 'foster', nuance: 'langfristig fördern', level: 'C1' },
      { word: 'endorse', nuance: 'offiziell befürworten', level: 'C1' },
    ],
  },
  {
    rootLabel: 'verbessern / steigern',
    lang: 'en',
    members: [
      { word: 'improve', nuance: 'allgemein', level: 'A2' },
      { word: 'enhance', nuance: 'Qualität / Wirkung', level: 'B2' },
      { word: 'boost', nuance: 'schnell ankurbeln', level: 'B2' },
      { word: 'refine', nuance: 'verfeinern', level: 'C1' },
    ],
  },
  {
    rootLabel: 'zeigen / belegen',
    lang: 'en',
    members: [
      { word: 'show', nuance: 'allgemein', level: 'A1' },
      { word: 'demonstrate', nuance: 'klar beweisen', level: 'B2' },
      { word: 'illustrate', nuance: 'anschaulich erklären', level: 'B2' },
      { word: 'reveal', nuance: 'enthüllen', level: 'B2' },
    ],
  },
  {
    rootLabel: 'vermeiden / umgehen',
    lang: 'en',
    members: [
      { word: 'avoid', nuance: 'allgemein', level: 'B1' },
      { word: 'prevent', nuance: 'verhindern', level: 'B1' },
      { word: 'evade', nuance: 'geschickt ausweichen', level: 'C1' },
      { word: 'bypass', nuance: 'Regel / Weg umgehen', level: 'C1' },
    ],
  },
  {
    rootLabel: 'ablehnen / bestreiten',
    lang: 'en',
    members: [
      { word: 'refuse', nuance: 'allgemein', level: 'B1' },
      { word: 'reject', nuance: 'klar zurückweisen', level: 'B2' },
      { word: 'deny', nuance: 'Wahrheit bestreiten', level: 'B1' },
      { word: 'contradict', nuance: 'logisch widersprechen', level: 'C1' },
    ],
  },
  {
    rootLabel: 'häufig / überall',
    lang: 'en',
    members: [
      { word: 'common', nuance: 'allgemein', level: 'A2' },
      { word: 'widespread', nuance: 'weit verbreitet', level: 'B2' },
      { word: 'prevalent', nuance: 'vorherrschend', level: 'C1' },
      { word: 'ubiquitous', nuance: 'allgegenwärtig', level: 'C1' },
    ],
  },
  {
    rootLabel: 'flüchtig / kurz',
    lang: 'en',
    members: [
      { word: 'short', nuance: 'allgemein', level: 'A1' },
      { word: 'brief', nuance: 'knapp (Zeit/Text)', level: 'B1' },
      { word: 'temporary', nuance: 'vorübergehend', level: 'B1' },
      { word: 'ephemeral', nuance: 'kurzlebig (gehoben)', level: 'C2' },
    ],
  },
  {
    rootLabel: 'nachhaltig / dauerhaft',
    lang: 'en',
    members: [
      { word: 'lasting', nuance: 'allgemein', level: 'B2' },
      { word: 'sustainable', nuance: 'Umwelt / langfristig', level: 'B2' },
      { word: 'permanent', nuance: 'endgültig', level: 'B1' },
      { word: 'persistent', nuance: 'hartnäckig', level: 'C1' },
    ],
  },
  {
    rootLabel: 'vermindern / begrenzen',
    lang: 'fr',
    members: [
      { word: 'réduire', nuance: 'allgemein', level: 'B1' },
      { word: 'atténuer', nuance: 'abmildern', level: 'C1' },
      { word: 'limiter', nuance: 'begrenzen', level: 'B1' },
    ],
  },
  {
    rootLabel: 'zeigen / belegen',
    lang: 'fr',
    members: [
      { word: 'montrer', nuance: 'allgemein', level: 'A2' },
      { word: 'démontrer', nuance: 'beweisen', level: 'B2' },
      { word: 'illustrer', nuance: 'veranschaulichen', level: 'B2' },
    ],
  },
];

const CURATED_BY_WORD = new Map();
for (const branch of CURATED_BRANCHES) {
  for (const m of branch.members) {
    const key = `${branch.lang}:${m.word.toLowerCase()}`;
    CURATED_BY_WORD.set(key, branch);
  }
}

import {
  geminiGenerateContent,
  normalizeApiKey,
  GEMINI_FAST_TEXT_MODELS,
} from './gemini-client.js';
import { getLanguageMeta, normalizeLangCode } from './languages/registry.js';

const SYN_AI_CACHE_KEY = 'vocabeln_synonym_ai_v1';

function readSynAiCache() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SYN_AI_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSynAiCacheEntry(wordKey, entry) {
  if (typeof localStorage === 'undefined' || !wordKey) return;
  try {
    const cache = readSynAiCache();
    cache[wordKey] = entry;
    localStorage.setItem(SYN_AI_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedSynonymAi(vocab) {
  if (!vocab?.word) return null;
  const lang = normalizeLangCode(vocab.language);
  const key = `${lang}:${String(vocab.word).trim().toLowerCase()}`;
  const hit = readSynAiCache()[key];
  return hit && typeof hit === 'object' ? hit : null;
}

function extractGermanTokens(translation) {
  return String(translation || '')
    .split(/[,;/()]/)
    .map((s) =>
      s
        .trim()
        .toLowerCase()
        .replace(/^(sich|etwas|jemanden|jemandem|jdn|jdm|etw|zu)\s+/i, '')
        .trim()
    )
    .filter((s) => s.length >= 4);
}

function registerHintFromLevel(level) {
  const lvl = String(level || '').toUpperCase();
  if (lvl === 'A1' || lvl === 'A2') return 'Alltag';
  if (lvl === 'B1') return 'Standard';
  if (lvl === 'B2') return 'gehoben';
  if (lvl === 'C1' || lvl === 'C2') return 'Abitur / formell';
  return 'Standard';
}

const EN_SYNONYM_MAP = {
  sustain: ['maintain', 'uphold', 'support', 'keep up'],
  maintain: ['sustain', 'preserve', 'uphold', 'keep'],
  prepare: ['arrange', 'ready', 'equip', 'plan'],
  remember: ['recall', 'recollect', 'retain', 'keep in mind'],
  journey: ['trip', 'voyage', 'expedition', 'excursion'],
  achieve: ['accomplish', 'attain', 'fulfill', 'reach'],
  create: ['produce', 'generate', 'design', 'craft'],
  develop: ['evolve', 'expand', 'cultivate', 'advance'],
  decide: ['determine', 'resolve', 'choose', 'settle'],
  explain: ['clarify', 'illustrate', 'elaborate', 'account for'],
  understand: ['comprehend', 'grasp', 'perceive', 'fathom'],
  believe: ['trust', 'assume', 'maintain', 'be convinced'],
  consider: ['contemplate', 'weigh', 'regard', 'ponder'],
  require: ['demand', 'necessitate', 'need', 'call for'],
  provide: ['supply', 'furnish', 'deliver', 'offer'],
  allow: ['permit', 'enable', 'authorize', 'let'],
  prevent: ['hinder', 'avert', 'obstruct', 'deter'],
  include: ['comprise', 'encompass', 'incorporate', 'involve'],
  increase: ['raise', 'boost', 'expand', 'surge'],
  decrease: ['decline', 'diminish', 'drop', 'shrink'],
  compare: ['contrast', 'liken', 'weigh', 'measure'],
  connect: ['link', 'associate', 'relate', 'bridge'],
  protect: ['shield', 'safeguard', 'defend', 'preserve'],
  destroy: ['demolish', 'ruin', 'devastate', 'eradicate'],
  discover: ['uncover', 'detect', 'unearth', 'find'],
  manage: ['handle', 'oversee', 'administer', 'direct'],
  expect: ['anticipate', 'foresee', 'predict', 'await'],
  suggest: ['propose', 'recommend', 'advise', 'imply'],
  accept: ['adopt', 'embrace', 'acknowledge', 'receive'],
  refuse: ['decline', 'reject', 'turn down', 'deny'],
  agree: ['concur', 'consent', 'approve', 'align'],
  argue: ['contend', 'debate', 'dispute', 'assert'],
  claim: ['assert', 'contend', 'allege', 'maintain'],
  confirm: ['verify', 'validate', 'substantiate', 'affirm'],
  obtain: ['acquire', 'secure', 'gain', 'procure'],
  establish: ['found', 'institute', 'set up', 'form'],
  implement: ['execute', 'enforce', 'apply', 'carry out'],
  evaluate: ['assess', 'appraise', 'judge', 'review'],
  analyze: ['examine', 'scrutinize', 'dissect', 'inspect'],
  emphasize: ['highlight', 'stress', 'underscore', 'accentuate'],
  indicate: ['signify', 'suggest', 'point to', 'reveal'],
  influence: ['affect', 'shape', 'sway', 'impact'],
  overcome: ['conquer', 'surmount', 'defeat', 'prevail over'],
  struggle: ['strive', 'grapple', 'battle', 'contend'],
  benefit: ['profit', 'gain', 'advantage', 'aid'],
  contribute: ['donate', 'supply', 'add to', 'foster'],
  encourage: ['foster', 'inspire', 'urge', 'motivate'],
  challenge: ['question', 'dispute', 'confront', 'test'],
  inevitable: ['unavoidable', 'inescapable', 'certain', 'bound to happen'],
  reluctant: ['hesitant', 'unwilling', 'disinclined', 'averse'],
  ambiguous: ['vague', 'equivocal', 'unclear', 'obscure'],
  abundant: ['plentiful', 'ample', 'copious', 'rich'],
  adequate: ['sufficient', 'satisfactory', 'ample', 'suitable'],
  apparent: ['evident', 'obvious', 'clear', 'manifest'],
  coherent: ['logical', 'consistent', 'lucid', 'unified'],
  compelling: ['convincing', 'persuasive', 'gripping', 'forceful'],
  comprehensive: ['thorough', 'exhaustive', 'extensive', 'complete'],
  deliberate: ['intentional', 'calculated', 'purposeful', 'planned'],
  diverse: ['varied', 'assorted', 'manifold', 'distinct'],
  efficient: ['effective', 'productive', 'streamlined', 'capable'],
  feasible: ['viable', 'practical', 'workable', 'achievable'],
  flexible: ['adaptable', 'versatile', 'pliable', 'resilient'],
  genuine: ['authentic', 'sincere', 'real', 'bona fide'],
  hostile: ['antagonistic', 'aggressive', 'unfriendly', 'adverse'],
  inherent: ['intrinsic', 'innate', 'built-in', 'essential'],
  intricate: ['complex', 'elaborate', 'detailed', 'convoluted'],
  legitimate: ['valid', 'lawful', 'authentic', 'justified'],
  notable: ['remarkable', 'prominent', 'striking', 'noteworthy'],
  obsolete: ['outdated', 'antiquated', 'archaic', 'defunct'],
  persistent: ['tenacious', 'relentless', 'steadfast', 'enduring'],
  plausible: ['credible', 'believable', 'reasonable', 'likely'],
  profound: ['deep', 'intense', 'far-reaching', 'insightful'],
  resilient: ['tough', 'adaptable', 'buoyant', 'hardy'],
  scarce: ['rare', 'sparse', 'insufficient', 'limited'],
  subtle: ['nuanced', 'delicate', 'understated', 'faint'],
  sufficient: ['adequate', 'enough', 'ample', 'satisfactory'],
  trivial: ['minor', 'insignificant', 'petty', 'negligible'],
  ubiquitous: ['omnipresent', 'pervasive', 'universal', 'widespread'],
  vulnerable: ['susceptible', 'exposed', 'defenseless', 'fragile'],
  widespread: ['prevalent', 'extensive', 'common', 'pervasive'],
};

function isSameMorphologicalRoot(a, b) {
  const x = String(a || '').trim().toLowerCase();
  const y = String(b || '').trim().toLowerCase();
  if (!x || !y) return false;
  if (x === y) return true;
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length <= y.length ? y : x;
  if (shorter.length >= 5 && longer.startsWith(shorter.slice(0, shorter.length - 1))) {
    const tail = longer.slice(shorter.length - 1);
    if (/^(e|es|ed|ing|er|ers|ly|ily|ity|ness|ment|tion|ation|able|ible|al|s)$/.test(tail)) {
      return true;
    }
  }
  return false;
}

/**
 * Liefert für eine Vokabel ihren kompakten „Wortast“ (2–4 verbundene Synonyme
 * mit Verwendungsnuance) oder null, wenn keine passenden Geschwister vorhanden sind.
 */
export function getSynonymBranch(vocab, allVocab = []) {
  if (!vocab || !vocab.word) return null;
  const lang = normalizeLangCode(vocab.language);
  const wordLower = String(vocab.word).trim().toLowerCase();

  const curated = CURATED_BY_WORD.get(`${lang}:${wordLower}`);
  if (curated) {
    return {
      rootLabel: curated.rootLabel,
      siblings: curated.members.map((m) => ({
        word: m.word,
        nuance: m.nuance,
        level: m.level,
        isCurrent: m.word.toLowerCase() === wordLower,
      })),
    };
  }

  const tokens = extractGermanTokens(vocab.translation);
  if (lang === 'en' && Array.isArray(EN_SYNONYM_MAP[wordLower])) {
    const mapped = EN_SYNONYM_MAP[wordLower];
    return {
      rootLabel: tokens[0] || vocab.word,
      siblings: [
        { word: vocab.word, nuance: registerHintFromLevel(vocab.level), level: vocab.level || 'B1', isCurrent: true },
        ...mapped.map((sw) => ({ word: sw, nuance: 'Synonym', level: vocab.level || 'B1', isCurrent: false })),
      ],
    };
  }

  if (tokens.length > 0 && Array.isArray(allVocab) && allVocab.length > 0) {
    const tokenSet = new Set(tokens);
    const vocabPos = String(vocab.pos || '').trim().toLowerCase();
    const matches = [];
    const seen = new Set([wordLower]);
    for (const cand of allVocab) {
      if (!cand || !cand.word) continue;
      const candLang = normalizeLangCode(cand.language);
      if (candLang !== lang) continue;
      const candPos = String(cand.pos || '').trim().toLowerCase();
      if (vocabPos && candPos && vocabPos !== candPos) continue;
      const candWordLower = String(cand.word).trim().toLowerCase();
      if (seen.has(candWordLower) || isSameMorphologicalRoot(wordLower, candWordLower)) continue;
      const candTokens = extractGermanTokens(cand.translation);
      if (candTokens.some((t) => tokenSet.has(t))) {
        seen.add(candWordLower);
        matches.push(cand);
        if (matches.length >= 3) break;
      }
    }

    if (matches.length > 0) {
      const combined = [vocab, ...matches].sort((a, b) => {
        const order = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };
        return (order[a.level] || 3) - (order[b.level] || 3);
      });

      return {
        rootLabel: tokens[0],
        siblings: combined.map((w) => ({
          word: w.word,
          nuance: registerHintFromLevel(w.level),
          level: w.level || 'B1',
          isCurrent: String(w.word).trim().toLowerCase() === wordLower,
        })),
      };
    }
  }

  // Fallback: explizite Synonyme auf dem Vokabel-Objekt
  const rawSyns = Array.isArray(vocab.synonyms)
    ? vocab.synonyms
    : Array.isArray(vocab.french_synonyms)
      ? vocab.french_synonyms
      : [];
  const cleanSyns = rawSyns.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4);
  if (cleanSyns.length > 0) {
    return {
      rootLabel: tokens[0] || vocab.word,
      siblings: [
        { word: vocab.word, nuance: registerHintFromLevel(vocab.level), level: vocab.level || 'B1', isCurrent: true },
        ...cleanSyns.map((sw) => ({ word: sw, nuance: 'Synonym', level: vocab.level || 'B1', isCurrent: false })),
      ],
    };
  }

  return null;
}

export function getWordSynonymsList(vocab, allVocab = []) {
  const branch = getSynonymBranch(vocab, allVocab);
  const cachedAi = getCachedSynonymAi(vocab);
  const rawSyns = Array.isArray(vocab?.synonyms)
    ? vocab.synonyms
    : Array.isArray(vocab?.french_synonyms)
      ? vocab.french_synonyms
      : [];

  const wordLower = String(vocab?.word || '').trim().toLowerCase();
  const seen = new Set(wordLower ? [wordLower] : []);
  const words = [];

  for (const s of rawSyns) {
    const clean = String(s || '').trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      words.push(clean);
    }
  }
  if (branch?.siblings?.length) {
    for (const sib of branch.siblings) {
      const clean = String(sib.word || '').trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        words.push(clean);
      }
    }
  }
  if (Array.isArray(cachedAi?.synonyms)) {
    for (const s of cachedAi.synonyms) {
      const clean = String(s || '').trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        words.push(clean);
      }
    }
  }

  return {
    words: words.slice(0, 5),
    branch,
    cachedAi,
  };
}

export async function explainSynonymNuancesWithAi(vocab, existingWords = [], settings = {}) {
  if (!vocab?.word) return { synonyms: [], explanation: 'Keine Vokabel aktiv.', source: 'local' };
  const lang = normalizeLangCode(vocab.language);
  const cacheKey = `${lang}:${String(vocab.word).trim().toLowerCase()}`;
  const cached = getCachedSynonymAi(vocab);
  if (cached?.explanation) {
    return { ...cached, source: 'cache' };
  }

  const langLabel = getLanguageMeta(lang).nameDe;
  const knownSyns = (existingWords || []).filter(Boolean).slice(0, 5);
  const prompt = [
    `Sprache: ${langLabel}. Zielwort: "${vocab.word}" (Bedeutung: "${vocab.translation || ''}", Niveau: ${vocab.level || 'B2'}).`,
    knownSyns.length
      ? `Vorhandene Synonyme: ${knownSyns.join(', ')}.`
      : `Nenne zuerst 3–4 passende ${langLabel}-Synonyme zu "${vocab.word}".`,
    'Antworte EXAKT in diesem knappen Format auf Deutsch:',
    'SYNONYMS: wort1, wort2, wort3',
    '- <zielwort>: <wann genau benutzt? (max 10 Wörter)>',
    '- <synonym1>: <Unterschied/Kontext (max 10 Wörter)>',
    '- <synonym2>: <Unterschied/Kontext (max 10 Wörter)>',
  ].join('\n');

  const geminiKey = normalizeApiKey(settings?.geminiApiKey);
  let rawText = '';
  let sourceLabel = 'Lokal';

  if (geminiKey) {
    try {
      const res = await geminiGenerateContent({
        apiKey: geminiKey,
        model: GEMINI_FAST_TEXT_MODELS[0],
        fallbackModels: GEMINI_FAST_TEXT_MODELS.slice(1),
        body: { contents: [{ role: 'user', parts: [{ text: prompt }] }] },
        timeoutMs: 14000,
      });
      if (res.ok && res.text) {
        rawText = res.text.trim();
        sourceLabel = 'Flash-Modell';
      }
    } catch {
      // fall through to OpenAI / local
    }
  }

  if (!rawText && settings?.openaiApiKey?.trim()) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.3,
          max_tokens: 180,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.ok) {
        const j = await res.json();
        rawText = j?.choices?.[0]?.message?.content?.trim() || '';
        if (rawText) sourceLabel = 'GPT-4o-mini';
      }
    } catch {
      // ignore
    }
  }

  let parsedSyns = [...knownSyns];
  let explanation = '';

  if (rawText) {
    const lines = rawText.split('\n').map((l) => l.trim()).filter(Boolean);
    const synLine = lines.find((l) => /^SYNONYMS\s*:/i.test(l));
    if (synLine) {
      const extracted = synLine
        .replace(/^SYNONYMS\s*:/i, '')
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter((s) => s && s.toLowerCase() !== String(vocab.word).trim().toLowerCase());
      if (extracted.length > 0) {
        parsedSyns = Array.from(new Set([...knownSyns, ...extracted])).slice(0, 5);
      }
    }
    explanation = lines
      .filter((l) => !/^SYNONYMS\s*:/i.test(l))
      .slice(0, 4)
      .join('\n');
  }

  if (!explanation) {
    explanation = knownSyns.length
      ? `${vocab.word} (${registerHintFromLevel(vocab.level)}): „${vocab.translation || ''}“ · Verwandt: ${knownSyns.join(', ')}. (Für KI-Nuancen API-Key in Einstellungen hinterlegen.)`
      : `Für „${vocab.word}“ (${vocab.translation || ''}) liegt noch kein KI-Vergleich vor. Hinterlege einen Gemini-Key für automatische Synonyme & Nuancen.`;
  }

  const entry = { synonyms: parsedSyns, explanation, source: sourceLabel, updatedAt: Date.now() };
  if (rawText) {
    writeSynAiCacheEntry(cacheKey, entry);
  }
  return entry;
}
