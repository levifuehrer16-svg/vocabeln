/**
 * book-reader.js — Hybrid PDF / LaTeX / Buch-Reader (V2.3.1)
 *
 * Features:
 *  1. Multi-Sprachen-Support (EN, FR, ES, LA, IT, PT, NL, RU, EL, JA, ZH, DE + Freitext-Sprache):
 *     Sprache direkt in der Toolbar, beim Upload & im KI-Prompt (Quell- & Zielsprache) wählbar.
 *  2. JSON-Reimport & Upgrade: Bestehende Lektionen verlustfrei auf scharfe PDFs oder LaTeX upgraden.
 *  3. Ultraschlanke Unterstreichung (max. 3–5 Wörter/Seite) & echte Null-Verschiebungs-Interlinearglossen:
 *     Glossen schweben per CSS ::before + Kollisions-Layout exakt über dem Wort, ohne dass Wörter
 *     horizontal auseinandergezogen werden.
 *  4. Klick & 400-ms Long-Press mit echter Live-/KI-Übersetzung:
 *     Lokales Stemming (EN/FR) + Multi-Provider KI-Kaskade (Gemini -> OpenAI -> Anthropic -> /api/translate -> Fallback).
 */

import {
  speakSegmentWithCascade,
  streamTextBySentences,
  stopEngineAudio,
  getSelectedVoiceId,
  listCachedAudioRefsForLesson,
} from './audio-engine.js';
import { recordLearnedWordOnCalendar } from './vocab-calendar.js';

export const BOOK_READER_STORAGE_KEY = 'vocabeln_book_reader_v1';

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
  return /noch nicht im lexikon|kontext-vokabel|übersetze mit ki|wird übersetzt|antippen zum bearbeiten/i.test(s);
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

  const prompt = `Übersetze das ${sourceLangLabel}-Wort "${cleanWord}" präzise ins ${targetLangLabel} im Kontext dieses Satzes: "${String(contextSentence || '').slice(0, 260)}".
Antworte AUSSCHLIESSLICH mit gültigem JSON:
{"translation":"kurze Übersetzung (1–4 Wörter)","contextMeaning":"1 kurzer Erklärungssatz im Kontext","example":"1 kurzes Beispiel in ${sourceLangLabel}"}`;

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

  // Tier 1: Gemini API
  if (settings?.geminiApiKey?.trim()) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        }
      );
      clearTimeout(t);
      if (res.ok) {
        const j = await res.json();
        const parsed = tryParseAiJson(j?.candidates?.[0]?.content?.parts?.[0]?.text || '');
        if (parsed) return { ...parsed, provider: 'KI (Gemini)' };
      }
    } catch {
      // fall through
    }
  }

  // Tier 2: OpenAI API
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

  // Tier 3: Anthropic Claude API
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
        const txt = j?.content?.[0]?.text || '';
        const parsed = tryParseAiJson(txt);
        if (parsed) return { ...parsed, provider: 'KI (Claude)' };
      }
    } catch {
      // fall through
    }
  }

  const sl = sourceLang || 'auto';
  const tl = targetLang || 'de';

  // Tier 4: Zero-Key Local APK / Node Server `/api/translate` proxy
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

  // Tier 5: Public fallback (direct Google gtx -> MyMemory)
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
 * Pure helper to build a multi-language AI prompt (for LaTeX zero-shift glossing or JSON word import).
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

  const trimmedSample = String(textSample || '').slice(0, 2200);

  if (kind === 'latex') {
    return `Du bist ein präziser Literatur- und Sprach-Assistent (${srcMeta.label} -> ${tgtMeta.label}).
Aufgabe: Wandle den folgenden Text in ${srcMeta.label} (oder mein beigefügtes Foto) in sauberen, druckfertigen LaTeX-Code mit winzigen ${tgtMeta.label}en Zwischenzeilen-Übersetzungen um.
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

  return `Du bist ein Sprach-Coach (${srcMeta.label} -> ${tgtMeta.label}). Analysiere diese Buchseite in ${srcMeta.label} (oder mein beigefügtes Foto) und wähle NUR die 5 wichtigsten, schwierigen/selteneren Wörter für das Textverständnis aus (keine einfachen Alltagswörter).
${grammarHint}Antworte AUSSCHLIESSLICH mit gültigem JSON zum direkten Re-Import in meine Vocabeln-App:
{
  "words": [
    {
      "word": "Originalwort (${srcMeta.label})",
      "translation": "kurze ${tgtMeta.label}e Übersetzung",
      "contextMeaning": "1 präziser Satz zur Bedeutung genau in dieser Buchstelle (auf ${tgtMeta.label})",
      "example": "1 neuer natürlicher Beispielsatz auf ${srcMeta.label}"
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
    pdfJsPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = () => {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          resolve(window.pdfjsLib);
        } else {
          resolve(null);
        }
      };
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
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
  let showPromptPanel = false;
  let pdfPreviewDataUrls = {};
  let autoFillInFlightPageKey = '';
  let isManualFillBusy = false;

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
    // Other languages (ES, LA, IT, etc.) have no EN/FR false-friend dictionary hits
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
    const limit = store.glossMode === 2 ? 10 : Math.max(3, Math.min(5, store.maxHighlightsPerPage || 4));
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
      const mergedCards = { ...(prev.cards || {}), ...(incoming.cards || {}) };
      const mergedUnderlines = { ...(prev.manualUnderlines || {}), ...(incoming.manualUnderlines || {}) };
      store.lessons[existingIdx] = {
        ...prev,
        ...incoming,
        id: prev.id,
        language: incoming.language || prev.language || 'en',
        customLanguageName: incoming.customLanguageName || prev.customLanguageName || '',
        pages: mergedPages,
        cards: mergedCards,
        manualUnderlines: mergedUnderlines,
        updatedAt: new Date().toISOString(),
      };
      store.activeLessonId = prev.id;
      store.activePageIdx = 0;
      saveStore();
      if (hostEl) render(hostEl);
      showToast?.(`Lektion „${store.lessons[existingIdx].title}“ auf PDF/LaTeX upgegradet — alle ${Object.keys(mergedCards).length} Karten erhalten!`);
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

  async function handlePdfUpload(file, { upgradeActive = false, selectedLang = '', customLangName = '' } = {}) {
    if (!file) return;
    showToast?.('PDF wird gelesen und scharf gerendert…');
    const pdfjs = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const extractedPages = [];

    if (pdfjs) {
      try {
        const pdf = await pdfjs.getDocument({ data: buf }).promise;
        const maxPages = Math.min(pdf.numPages, 25);
        for (let p = 1; p <= maxPages; p++) {
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          const text = content.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
          const pageId = `pdf_p${p}_${Date.now()}`;
          if (p <= 5) {
            try {
              const vp = page.getViewport({ scale: 1.5 });
              const canvas = document.createElement('canvas');
              canvas.width = vp.width;
              canvas.height = vp.height;
              const ctx = canvas.getContext('2d');
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              pdfPreviewDataUrls[pageId] = canvas.toDataURL('image/webp', 0.85);
            } catch {
              // ignore preview failure
            }
          }
          extractedPages.push({ id: pageId, label: `PDF Seite ${p}`, text: text || '(Kein eingebetteter PDF-Text — nutze KI-Prompt für Scan-PDF)', latex: '' });
        }
      } catch (err) {
        showToast?.(`PDF-Parser Hinweis: ${err.message}`);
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
        id: `pdf_p1_${Date.now()}`,
        label: 'PDF Seite 1',
        text: textChunks || 'PDF geladen (Offline-Modus ohne Text-Layer — füge Text oder LaTeX über den KI-Prompt ein).',
        latex: '',
      });
    }

    if (upgradeActive) {
      const lesson = getActiveLesson();
      lesson.format = 'pdf';
      lesson.pages = extractedPages;
      if (selectedLang) lesson.language = selectedLang;
      if (customLangName) lesson.customLanguageName = customLangName;
      lesson.updatedAt = new Date().toISOString();
      store.activePageIdx = 0;
      saveStore();
      showToast?.(`Lektion auf scharfes PDF (${extractedPages.length} Seiten) upgegradet — alle Karten behalten!`);
    } else {
      const lang = selectedLang || getActiveLesson()?.language || 'en';
      const newLesson = {
        id: `pdf_${Date.now()}`,
        title: file.name.replace(/\.pdf$/i, ''),
        language: lang,
        customLanguageName: lang === 'custom' ? customLangName : '',
        format: 'pdf',
        updatedAt: new Date().toISOString(),
        pages: extractedPages,
        cards: {},
        manualUnderlines: {},
        audioCacheRefs: [],
      };
      store.lessons.unshift(newLesson);
      store.activeLessonId = newLesson.id;
      store.activePageIdx = 0;
      saveStore();
      showToast?.(`PDF „${newLesson.title}“ geladen (${extractedPages.length} Seiten)`);
    }
    if (hostEl) render(hostEl);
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

    const card = existingCard && !forceAi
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

  function closePopover() {
    popoverReqToken += 1;
    activePopover = null;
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
            ${card.contextMeaning ? `<p class="br-popover-ctx">${escapeHtml(card.contextMeaning)}</p>` : ''}
            ${card.example ? `<p class="br-popover-ex">„${escapeHtml(card.example)}“</p>` : ''}
          `
        }

        <div class="br-popover-actions">
          <button type="button" class="glass-pill-btn" id="br-pop-speak">${SVG.audio} <span>Anhören</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-ai-translate" ${loading ? 'disabled' : ''}>${SVG.sparkles} <span>Mit KI übersetzen</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-edit">${SVG.edit} <span>Bearbeiten</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-loop">${SVG.loop} <span>+ Daily Loop</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-master">${SVG.check} <span>Kann ich</span></button>
        </div>
      </div>
    `;

    layer.querySelector('#br-popover-backdrop')?.addEventListener('click', closePopover);
    layer.querySelector('#br-pop-close')?.addEventListener('click', closePopover);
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
        <div class="manager-clean-head">
          <div class="manager-head-row">
            <div>
              <h1 style="margin:0;">Buch- &amp; PDF-Reader</h1>
              <p class="muted" style="margin:0.2rem 0 0;">
                Alle Sprachen · Klick = Übersetzung · 400 ms Long-Press = Live-Flashcard
              </p>
            </div>
            <div class="btn-row">
              <button type="button" class="glass-pill-btn" id="br-toggle-add-btn">+ Buch / PDF / LaTeX</button>
              <button type="button" class="glass-pill-btn" id="br-toggle-prompt-btn">${SVG.copy} <span>KI-Prompt</span></button>
              <button type="button" class="glass-pill-btn" id="br-export-json-btn">JSON Export</button>
              <button type="button" class="glass-pill-btn" id="br-import-json-btn">${SVG.upload} <span>JSON Upgrade</span></button>
              <input type="file" id="br-import-json-file" accept=".json,application/json" class="hidden" />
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

        <!-- Add / Upload PDF / LaTeX / Paste Panel -->
        ${
          showAddPanel
            ? `
          <div class="card panel br-panel-drawer">
            <h3 style="margin-top:0;">Neue Buchseite, PDF oder LaTeX hinzufügen / bestehende Lektion upgraden</h3>
            <div class="dl-quick-add-form">
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                <input type="text" id="br-new-title" placeholder="Buch- oder Kapiteltitel (z. B. El Principito · Kap. 1)" style="flex:1;min-width:200px;" />
                <select id="br-new-lang" class="select-sm">
                  ${renderLangOptionsHtml(lesson.language, READER_LANGUAGES)}
                </select>
                <input type="text" id="br-new-lang-custom" class="select-sm ${lesson.language === 'custom' ? '' : 'hidden'}" placeholder="Eigene Sprache (z. B. Schwedisch)" style="min-width:160px;" />
              </div>
              <textarea id="br-new-text" rows="5" placeholder="Buchseite in beliebiger Sprache hier einfügen ODER direkt LaTeX-Code (\\gloss{wort}{bedeutung} / \\overset{\\text{...}}{...})"></textarea>
              <div class="btn-row" style="flex-wrap:wrap;">
                <button type="button" class="btn btn-primary btn-sm" id="br-save-new-lesson-btn">Als neue Lektion speichern</button>
                <button type="button" class="btn btn-secondary btn-sm" id="br-append-page-btn">Als neue Seite anhängen</button>
                <button type="button" class="btn btn-secondary btn-sm" id="br-upload-pdf-new-btn">PDF hochladen (Neu)</button>
                <button type="button" class="btn btn-secondary btn-sm" id="br-upload-pdf-upgrade-btn">Aktuelle Lektion auf PDF upgraden</button>
                <input type="file" id="br-pdf-file-input" accept="application/pdf,.pdf" class="hidden" />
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
            <h3 style="margin-top:0;">Multi-Sprachen KI-Prompt (LaTeX-PDF &amp; seltene Buchwörter)</h3>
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
            <div class="btn-row">
              <button type="button" class="glass-pill-btn" id="br-fill-glosses-btn" title="Alle unterstrichenen Wörter dieser Seite live übersetzen">
                ${SVG.sparkles} <span>${isManualFillBusy ? 'Übersetze…' : 'Glossen füllen (KI)'}</span>
              </button>
              <button type="button" class="glass-icon-btn" id="br-prev-page" ${pageIdx <= 0 ? 'disabled' : ''}>‹</button>
              <span class="clean-word-meta">${pageIdx + 1} / ${lesson.pages.length}</span>
              <button type="button" class="glass-icon-btn" id="br-next-page" ${pageIdx >= lesson.pages.length - 1 ? 'disabled' : ''}>›</button>
            </div>
          </div>

          ${
            pdfImg
              ? `<div class="br-pdf-preview"><img src="${pdfImg}" alt="${escapeHtml(page.label)}" /></div>`
              : ''
          }

          <div class="br-text-canvas ${store.glossMode === 2 ? 'interlinear-spacing' : ''}" id="br-text-canvas">
            ${renderedBody}
          </div>

          <div class="br-hint-footer muted">
            Tipp: Ein <strong>Klick</strong> auf unterstrichene Wörter übersetzt &amp; öffnet die Karte · <strong>400 ms lang drücken</strong> auf jedes beliebige Wort erstellt sofort eine Live-Flashcard.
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

    // Run collision & edge-guard pass for zero-horizontal-shift interlinear glosses
    const canvasEl = container.querySelector('#br-text-canvas');
    if (canvasEl && store.glossMode === 2 && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => layoutInterlinearGlosses(canvasEl));
    }

    // Automatically translate missing highlighted glosses in background when entering Interlinear mode
    const pageKey = `${lesson.id}::${page.id}`;
    if (store.glossMode === 2 && autoFillInFlightPageKey !== pageKey) {
      autoFillInFlightPageKey = pageKey;
      fillMissingGlossesForPage(lesson, page, { manualTrigger: false });
    }

    // Toolbar events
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

    // Add / PDF Upload Drawer events
    const newLangSel = container.querySelector('#br-new-lang');
    const newLangCustom = container.querySelector('#br-new-lang-custom');
    newLangSel?.addEventListener('change', () => {
      newLangCustom?.classList.toggle('hidden', newLangSel.value !== 'custom');
    });

    let pdfUpgradeMode = false;
    const pdfInput = container.querySelector('#br-pdf-file-input');
    container.querySelector('#br-upload-pdf-new-btn')?.addEventListener('click', () => {
      pdfUpgradeMode = false;
      pdfInput?.click();
    });
    container.querySelector('#br-upload-pdf-upgrade-btn')?.addEventListener('click', () => {
      pdfUpgradeMode = true;
      pdfInput?.click();
    });
    pdfInput?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (f) {
        await handlePdfUpload(f, {
          upgradeActive: pdfUpgradeMode,
          selectedLang: newLangSel?.value || lesson.language || 'en',
          customLangName: newLangCustom?.value?.trim() || '',
        });
      }
      e.target.value = '';
    });

    container.querySelector('#br-save-new-lesson-btn')?.addEventListener('click', () => {
      const title = container.querySelector('#br-new-title')?.value?.trim() || `Buch-Lektion ${store.lessons.length + 1}`;
      const lang = newLangSel?.value || 'en';
      const customName = lang === 'custom' ? newLangCustom?.value?.trim() || '' : '';
      const content = container.querySelector('#br-new-text')?.value?.trim() || '';
      if (!content) {
        showToast?.('Bitte Text oder LaTeX-Code einfügen.');
        return;
      }
      const isLatex = /\\(gloss|overset|ruby|section|textbf|emph)\{/.test(content);
      const nl = {
        id: `lesson_${Date.now()}`,
        title,
        language: lang,
        customLanguageName: customName,
        format: isLatex ? 'latex' : 'text',
        updatedAt: new Date().toISOString(),
        pages: [{ id: `p1_${Date.now()}`, label: 'Seite 1', text: isLatex ? '' : content, latex: isLatex ? content : '' }],
        cards: {},
        manualUnderlines: {},
        audioCacheRefs: [],
      };
      store.lessons.unshift(nl);
      store.activeLessonId = nl.id;
      store.activePageIdx = 0;
      showAddPanel = false;
      autoFillInFlightPageKey = '';
      saveStore();
      render(container);
      showToast?.(`Lektion „${title}“ (${getLanguageMeta(lang, customName).label}) gespeichert`);
    });

    container.querySelector('#br-append-page-btn')?.addEventListener('click', () => {
      const content = container.querySelector('#br-new-text')?.value?.trim() || '';
      if (!content) {
        showToast?.('Bitte Seiteninhalt einfügen.');
        return;
      }
      const isLatex = /\\(gloss|overset|ruby|section|textbf|emph)\{/.test(content);
      const nextNum = lesson.pages.length + 1;
      lesson.pages.push({
        id: `p${nextNum}_${Date.now()}`,
        label: `Seite ${nextNum}`,
        text: isLatex ? '' : content,
        latex: isLatex ? content : '',
      });
      store.activePageIdx = lesson.pages.length - 1;
      showAddPanel = false;
      autoFillInFlightPageKey = '';
      saveStore();
      render(container);
      showToast?.(`Seite ${nextNum} hinzugefügt`);
    });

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
          // Open popover IMMEDIATELY with loading state + translate live with AI!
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
