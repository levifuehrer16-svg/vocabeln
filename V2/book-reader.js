/**
 * book-reader.js — Hybrid PDF / LaTeX / Buch-Reader mit ultraschlanker Unterstreichung & Long-Press (V2.3)
 *
 * Features:
 *  1. JSON-Reimport & Upgrade: Bestehende Lektionen (auch ältere mit Bildern) per JSON auf scharfe
 *     PDF-Seiten oder LaTeX-Code upgraden, OHNE vorhandene Karten oder Lernfortschritt zu verlieren.
 *  2. Echter PDF-Seiten-Upload (lazy pdf.js Renderer + Text-Extraktor) & natives LaTeX-Rendering
 *     (\overset, \ruby, \section, \textbf, \emph, itemize) direkt im Reader.
 *  3. Ultraschlanke Unterstreichung (Standard: max. 3–5 sinnwichtige unbekannte Wörter/Seite)
 *     abgeglichen mit deinem Lernstand (Oxford 5000 + Französisch + Quizze) + Lesefluss-Regler:
 *       0 = Pur (nur Long-Press)
 *       1 = Fokus (Standard: max. 3–5 Wörter/Seite unterstrichen)
 *       2 = Interlinear (dezente <ruby>-Übersetzungen zwischen den Zeilen)
 *  4. Klick auf unterstrichenes Wort -> kompaktes Liquid-Glass Popover (Klick außerhalb schließt).
 *     Long-Press (~400 ms) auf JEDES beliebige Wort -> unterstreicht es sofort, generiert live
 *     eine Flashcard (Übersetzung, Kontextbedeutung, Beispiel), öffnet das Popover & speichert sie.
 *  5. Hybrid 1-Klick KI-Prompt (LaTeX-Interlinear ODER JSON-Vokabel-Upgrade) + IndexedDB Audio-Streaming.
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

const STOP_WORDS = new Set([
  'the','and','that','have','for','not','with','you','this','but','his','from','they','say','her','she',
  'will','one','all','would','there','their','what','out','about','who','get','which','when','make',
  'can','like','time','just','him','know','take','into','year','your','good','some','could','them',
  'see','other','than','then','now','look','only','come','its','over','think','also','back','after',
  'use','two','how','our','work','first','well','way','even','new','want','because','any','these',
  'give','day','most','were','been','was','are','had','has','very','much','more','such','here','where',
  'les','des','une','pour','dans','que','qui','pas','sur','avec','par','plus','tout','mais','comme',
  'son','ses','elle','nous','vous','ils','elles','être','avoir','faire','dire','cette','sont','était',
]);

const SVG = {
  audio: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  upload: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  copy: '<svg class="lg-svg xs" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  loop: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  check: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
  stop: '<svg class="lg-svg xs" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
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
    .replace(/^[^a-zà-öø-ÿœæ]+|[^a-zà-öø-ÿœæ]+$/gi, '');
}

function createSampleLessons() {
  return [
    {
      id: 'lesson_demo_fable',
      title: 'Beispiel-Lektüre: Die Versammlung auf dem Hügelhof (EN)',
      language: 'en',
      format: 'text', // 'text' | 'latex' | 'pdf'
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
            '\\section*{Kapitel 2 — Die stillen Änderungen}\nBy winter, subtle \\overset{\\text{Änderungen}}{\\textbf{amendments}} appeared on the barn wall. Although the assembly had initially embraced strict equality, gradual \\ruby{complacency}{Selbstzufriedenheit} allowed a \\emph{shrewd} clique to \\overset{\\text{festigen}}{consolidate} privilege and silence \\ruby{dissent}{Widerspruch}.',
        },
      ],
      // Cards attached to this lesson (preserved across PDF/LaTeX JSON upgrades!)
      cards: {
        solemn: {
          id: 'book_solemn',
          word: 'solemn',
          translation: 'ernst, feierlich',
          contextMeaning: 'Hier: eine eindringliche, schwerwiegende Warnung ohne jeden Scherz.',
          example: 'He spoke in a solemn voice before the assembly.',
          language: 'en',
          source: 'book_reader',
        },
        ambiguity: {
          id: 'book_ambiguity',
          word: 'ambiguity',
          translation: 'Mehrdeutigkeit, Unklarheit',
          contextMeaning: 'Bewusst unklare Buchführung, die Fragen erschwert.',
          example: 'The contract left too much room for ambiguity.',
          language: 'en',
          source: 'book_reader',
        },
        complacency: {
          id: 'book_complacency',
          word: 'complacency',
          translation: 'Selbstgefälligkeit, Sorglosigkeit',
          contextMeaning: 'Unkritisches Zurücklehnen, während Rechte schwinden.',
          example: 'Complacency is the enemy of progress.',
          language: 'en',
          source: 'book_reader',
        },
        dissent: {
          id: 'book_dissent',
          word: 'dissent',
          translation: 'Widerspruch, abweichende Meinung',
          contextMeaning: 'Offene Kritik gegen die herrschende Gruppe.',
          example: 'Peaceful dissent strengthens democracy.',
          language: 'en',
          source: 'book_reader',
        },
      },
      manualUnderlines: {}, // { [pageId]: ['word1', ...] }
      audioCacheRefs: [],
    },
  ];
}

function createDefaultStore() {
  return {
    version: 1,
    activeLessonId: 'lesson_demo_fable',
    activePageIdx: 0,
    glossMode: 1, // 0 = Pur, 1 = Fokus (max 3-5 Wörter/Seite), 2 = Interlinear (<ruby>)
    maxHighlightsPerPage: 4,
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
  let activePopover = null; // { wordKey, card, x, y }
  let isStreamingAudio = false;
  let streamToken = 0;
  let activeStreamSentenceIdx = -1;
  let showAddPanel = false;
  let showPromptPanel = false;
  let pdfPreviewDataUrls = {}; // { [pageId]: dataUrl } in memory for crisp PDF preview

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
    const list = language === 'fr' ? [...(getFrenchVocab?.() || []), ...(getAllVocab?.() || [])] : [...(getAllVocab?.() || []), ...(getFrenchVocab?.() || [])];
    for (const w of list) {
      const key = normWord(w.word);
      if (key && !map.has(key)) map.set(key, w);
    }
    return map;
  }

  /**
   * Ultraschlanke Unterstreichung (max. 3–5 sinnwichtige unbekannte Wörter pro Seite):
   * Gleiche gegen den gesamten Lernstand ab (mastered Wörter bleiben unmarkiert!).
   */
  function selectUltraLeanHighlights(text, lesson, pageId) {
    const progress = getUserProgress?.() || {};
    const dict = buildDictionaryIndex(lesson.language);
    const manualSet = new Set((lesson.manualUnderlines?.[pageId] || []).map(normWord));
    const cardKeys = new Set(Object.keys(lesson.cards || {}).map(normWord));

    const tokens = String(text || '').match(/[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+)*/g) || [];
    const freq = new Map();
    for (const t of tokens) {
      const k = normWord(t);
      if (k.length < 4 || STOP_WORDS.has(k)) continue;
      freq.set(k, (freq.get(k) || 0) + 1);
    }

    const candidates = [];
    for (const [key, count] of freq.entries()) {
      const dictEntry = dict.get(key);
      const prog = dictEntry ? progress[dictEntry.id] : null;
      // Already mastered -> NEVER clutter the reading flow!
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
      } else if (key.length >= 8) {
        // Rare literary word not in Oxford 5000 (e.g. specialized book term)
        score += 55;
      }
      score += Math.min(20, count * 6);
      score += Math.min(18, (key.length - 5) * 2);

      if (score >= 45 || manualSet.has(key)) {
        candidates.push({ key, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const limit = store.glossMode === 2 ? 12 : Math.max(3, Math.min(5, store.maxHighlightsPerPage || 4));
    const chosen = new Set();
    // Always keep manually long-pressed words
    for (const mk of manualSet) chosen.add(mk);
    for (const c of candidates) {
      if (chosen.size >= limit && !manualSet.has(c.key)) break;
      chosen.add(c.key);
    }
    return { chosen, dict };
  }

  function extractSentenceContaining(text, word) {
    const sentences = String(text || '').split(/(?<=[.!?])\s+/);
    const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return sentences.find((s) => re.test(s)) || '';
  }

  /**
   * Generates a live flashcard on Long-Press (~400ms) for ANY word in the text.
   * Uses local dictionary immediately, and optionally enriches via Gemini/OpenAI if API key is present.
   */
  async function generateLiveFlashcard(surfaceWord, lesson, pageText) {
    const key = normWord(surfaceWord);
    const existing = lesson.cards?.[key];
    if (existing) return existing;

    const dict = buildDictionaryIndex(lesson.language);
    const dictHit = dict.get(key);
    const contextSentence = extractSentenceContaining(pageText, surfaceWord);

    let card = {
      id: `book_${lesson.id}_${key}`,
      word: surfaceWord,
      translation: dictHit?.translation || 'Kontext-Vokabel (antippen zum Bearbeiten)',
      contextMeaning: dictHit?.mnemonic || (contextSentence ? `Im Text: „${contextSentence.slice(0, 140)}“` : 'Direkt beim Lesen markiert.'),
      example: dictHit?.example || contextSentence || '',
      level: dictHit?.level || 'Buch',
      language: lesson.language || 'en',
      source: 'book_longpress',
      createdAt: new Date().toISOString(),
    };

    // Optional live AI enrichment if user entered a Gemini/OpenAI API key
    const settings = getSettings?.() || {};
    if (!dictHit && (settings.geminiApiKey?.trim() || settings.openaiApiKey?.trim())) {
      try {
        const prompt = `Übersetze das ${lesson.language === 'fr' ? 'französische' : 'englische'} Wort "${surfaceWord}" im Kontext dieses Satzes: "${contextSentence}". Antworte NUR als kompaktes JSON: {"translation":"kurze deutsche Übersetzung (max 4 Wörter)","contextMeaning":"1 kurzer Satz Kontextbedeutung auf Deutsch","example":"1 kurzes neues Beispiel in der Zielsprache"}`;
        if (settings.geminiApiKey?.trim()) {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            }
          );
          if (res.ok) {
            const j = await res.json();
            const rawTxt = j?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const match = rawTxt.match(/\{[\s\S]*\}/);
            if (match) {
              const parsed = JSON.parse(match[0]);
              if (parsed.translation) card.translation = parsed.translation;
              if (parsed.contextMeaning) card.contextMeaning = parsed.contextMeaning;
              if (parsed.example) card.example = parsed.example;
            }
          }
        }
      } catch {
        // Silent fallback to instant local card
      }
    }

    if (!lesson.cards) lesson.cards = {};
    lesson.cards[key] = card;
    saveStore();
    recordLearnedWordOnCalendar({
      id: card.id,
      word: card.word,
      translation: card.translation,
      language: card.language,
      source: 'book_longpress',
    });
    return card;
  }

  /**
   * Native offline LaTeX -> Interactive Reader HTML Renderer.
   * Renders \section*{}, \textbf{}, \emph{}, \overset{\text{gloss}}{word}, \ruby{word}{gloss}, itemize
   * while making EVERY single word clickable / long-pressable!
   */
  function renderLatexToInteractiveHtml(latexSrc, lesson, pageId, plainFallback) {
    let src = String(latexSrc || '').trim();
    if (!src) return renderPlainTextToInteractiveHtml(plainFallback, lesson, pageId);

    const latexGlossMap = new Map();
    // Extract \overset{\text{gloss}}{word} and \ruby{word}{gloss}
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
    const { chosen, dict } = selectUltraLeanHighlights(src.replace(/\\[a-zA-Z]+\*?(\{[^}]*\})?/g, ' '), lesson, pageId);

    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';
        const secMatch = trimmed.match(/^\\section\*?\{([^}]+)\}$/);
        if (secMatch) return `<h3 class="br-latex-h3">${escapeHtml(secMatch[1])}</h3>`;
        const subMatch = trimmed.match(/^\\subsection\*?\{([^}]+)\}$/);
        if (subMatch) return `<h4 class="br-latex-h4">${escapeHtml(subMatch[1])}</h4>`;
        if (/^\\(begin|end)\{(itemize|enumerate|document)\}/.test(trimmed) || /^\\(documentclass|usepackage|linespread)/.test(trimmed)) {
          return '';
        }
        const cleaned = trimmed
          .replace(/^\\item\s+/, '• ')
          .replace(/\\textbf\{([^}]+)\}/g, '$1')
          .replace(/\\emph\{([^}]+)\}/g, '$1')
          .replace(/\\textit\{([^}]+)\}/g, '$1');
        return `<p class="br-para">${tokenizeParagraphHtml(cleaned, lesson, chosen, dict, latexGlossMap)}</p>`;
      })
      .join('');
  }

  function renderPlainTextToInteractiveHtml(text, lesson, pageId) {
    const { chosen, dict } = selectUltraLeanHighlights(text, lesson, pageId);
    const paras = String(text || '').split(/\n{2,}|\r?\n/).filter((p) => p.trim());
    return paras.map((p) => `<p class="br-para">${tokenizeParagraphHtml(p, lesson, chosen, dict, null)}</p>`).join('');
  }

  function tokenizeParagraphHtml(paragraph, lesson, chosenSet, dict, extraGlossMap) {
    const parts = String(paragraph || '').match(/[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+)*|[^A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+/g) || [];
    return parts
      .map((part) => {
        if (!/[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]/.test(part)) return escapeHtml(part);
        const key = normWord(part);
        const card = lesson.cards?.[key];
        const dictHit = dict.get(key);
        const latexGloss = extraGlossMap?.get(key);
        const isHighlighted = store.glossMode > 0 && (chosenSet.has(key) || Boolean(latexGloss));
        const glossText = latexGloss || card?.translation || dictHit?.translation || '';
        const shortGloss = glossText.split(/[,;/]/)[0].trim().slice(0, 22);

        if (store.glossMode === 2 && isHighlighted && shortGloss) {
          return `<span class="br-word underlined interlinear" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}"><ruby>${escapeHtml(part)}<rt>${escapeHtml(shortGloss)}</rt></ruby></span>`;
        }
        if (isHighlighted) {
          return `<span class="br-word underlined" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}">${escapeHtml(part)}</span>`;
        }
        return `<span class="br-word" data-word="${escapeHtml(part)}" data-key="${escapeHtml(key)}">${escapeHtml(part)}</span>`;
      })
      .join('');
  }

  // ============================================================================
  // JSON EXPORT / UPGRADE-SAFE REIMPORT (NEVER LOSES CARDS OR PROGRESS!)
  // ============================================================================

  async function exportActiveLessonJson() {
    const lesson = getActiveLesson();
    if (!lesson) return;
    const audioRefs = await listCachedAudioRefsForLesson(lesson.id);
    const payload = {
      schema: 'vocabeln_book_lesson_v1',
      exportedAt: new Date().toISOString(),
      lesson: {
        ...lesson,
        audioCacheRefs: audioRefs,
      },
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    if (typeof window !== 'undefined' && window.AndroidBackup?.saveSnapshot) {
      // Also copy to clipboard for easy sharing / AI upgrade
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

  /**
   * Upgrades an existing lesson (e.g., old image-based lesson -> sharp PDF/LaTeX or AI rare words)
   * while STRICTLY preserving all existing flashcards, manual underlines, and progress!
   */
  function importOrUpgradeLessonJson(rawJsonText) {
    const parsed = JSON.parse(rawJsonText);
    const incoming = parsed.lesson || parsed;

    // Case 1: AI rare-words glossary import ({ words: [{ word, translation, contextMeaning, example }] })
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

    // Case 2: Full Lesson Upgrade / Reimport (ID-matched -> preserves ALL old cards & underlines!)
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
        language: incoming.language === 'fr' ? 'fr' : 'en',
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

  async function handlePdfUpload(file, { upgradeActive = false } = {}) {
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
          // Render crisp page preview onto offscreen canvas for first 5 pages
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
              // text-only fallback
            }
          }
          extractedPages.push({ id: pageId, label: `PDF Seite ${p}`, text: text || '(Kein eingebetteter PDF-Text — nutze KI-Prompt für Scan-PDF)', latex: '' });
        }
      } catch (err) {
        showToast?.(`PDF-Parser Hinweis: ${err.message}`);
      }
    }

    if (extractedPages.length === 0) {
      // Lightweight offline fallback text scan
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
      lesson.updatedAt = new Date().toISOString();
      store.activePageIdx = 0;
      saveStore();
      showToast?.(`Lektion auf scharfes PDF (${extractedPages.length} Seiten) upgegradet — alle Karten behalten!`);
    } else {
      const newLesson = {
        id: `pdf_${Date.now()}`,
        title: file.name.replace(/\.pdf$/i, ''),
        language: 'en',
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

  function buildAiPrompt(kind = 'latex') {
    const lesson = getActiveLesson();
    const page = lesson?.pages?.[store.activePageIdx] || lesson?.pages?.[0];
    const masteredCount = Object.values(getUserProgress?.() || {}).filter((p) => p?.status === 'mastered').length;
    const langLabel = lesson?.language === 'fr' ? 'Französisch' : 'Englisch';
    const textSample = (page?.text || '').slice(0, 2200);

    if (kind === 'latex') {
      return `Du bist ein präziser Literatur- und Sprach-Assistent (${langLabel} -> Deutsch).
Aufgabe: Wandle die folgende Buchseite (oder mein beigefügtes Buchfoto) in sauberen, druckfertigen LaTeX-Code mit winzigen deutschen Zwischenzeilen-Übersetzungen um.
Wichtige Regeln für den Lesefluss:
- Markiere NUR die 4 bis 8 wirklich anspruchsvollen / sinnwichtigen Wörter ab Niveau B2/C1 (ich habe bereits ${masteredCount} Grundwörter gemeistert — einfache Alltagswörter NICHT übersetzen!).
- Nutze für jedes glossierte Wort exakt das Format: \\overset{\\text{kurze dt. Bedeutung}}{Zielwort}
- Setze \\linespread{1.75} für angenehmen Zeilenabstand.
- Gib am Ende eine kompakte Tabelle der seltenen Buchwörter aus.

Text der Buchseite:
"""
${textSample || '[Hier dein Buchfoto anhängen oder Text einfügen]'}
"""`;
    }

    return `Du bist ein Sprach-Coach (${langLabel} -> Deutsch). Analysiere diese Buchseite (oder mein beigefügtes Foto) und wähle NUR die 5 wichtigsten, schwierigen/selteneren Wörter für das Textverständnis aus (Niveau B2/C1, keine einfachen Wörter).
Antworte AUSSCHLIESSLICH mit gültigem JSON zum direkten Re-Import in meine Vocabeln-App:
{
  "words": [
    {
      "word": "Originalwort",
      "translation": "kurze deutsche Übersetzung",
      "contextMeaning": "1 präziser Satz zur Bedeutung genau in dieser Buchstelle",
      "example": "1 neuer natürlicher Beispielsatz"
    }
  ]
}

Text der Buchseite:
"""
${textSample || '[Hier dein Buchfoto anhängen oder Text einfügen]'}
"""`;
  }

  function openPopoverForWord(wordEl, lesson, page) {
    const surface = wordEl.dataset.word;
    const key = wordEl.dataset.key || normWord(surface);
    const dict = buildDictionaryIndex(lesson.language);
    const dictHit = dict.get(key);
    const card = lesson.cards?.[key] || {
      id: dictHit?.id || `book_${lesson.id}_${key}`,
      word: surface,
      translation: dictHit?.translation || 'Noch nicht im Lexikon — lang drücken (400 ms) für Live-Karte',
      contextMeaning: dictHit?.mnemonic || extractSentenceContaining(page.text || page.latex, surface),
      example: dictHit?.example || '',
      language: lesson.language,
    };

    const rect = wordEl.getBoundingClientRect();
    activePopover = { wordKey: key, card, rect };
    onContextChanged?.({
      type: 'book_word',
      title: `${lesson.title} · Wort „${card.word}“`,
      summary: `Wort: ${card.word} (${card.translation}). Kontext: ${card.contextMeaning || ''}`,
    });
    renderPopover();
  }

  function closePopover() {
    activePopover = null;
    hostEl?.querySelector('#br-popover-layer')?.replaceChildren();
  }

  function renderPopover() {
    const layer = hostEl?.querySelector('#br-popover-layer');
    if (!layer) return;
    if (!activePopover) {
      layer.innerHTML = '';
      return;
    }
    const { card, wordKey } = activePopover;
    const lesson = getActiveLesson();
    const langTag = card.language === 'fr' ? 'fr-FR' : 'en-GB';

    layer.innerHTML = `
      <div class="br-popover-backdrop" id="br-popover-backdrop"></div>
      <div class="br-popover-card" role="dialog" aria-label="Vokabel-Flashcard">
        <div class="br-popover-head">
          <div>
            <span class="lang-code-tag ${card.language === 'fr' ? 'fr' : ''}">${card.language === 'fr' ? 'FR' : 'EN'}</span>
            <strong class="br-popover-word">${escapeHtml(card.word)}</strong>
          </div>
          <button type="button" class="glass-icon-btn" id="br-pop-close">✕</button>
        </div>
        <div class="br-popover-trans">${escapeHtml(card.translation)}</div>
        ${card.contextMeaning ? `<p class="br-popover-ctx">${escapeHtml(card.contextMeaning)}</p>` : ''}
        ${card.example ? `<p class="br-popover-ex">„${escapeHtml(card.example)}“</p>` : ''}
        <div class="br-popover-actions">
          <button type="button" class="glass-pill-btn" id="br-pop-speak">${SVG.audio} <span>Anhören</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-loop">${SVG.loop} <span>+ Daily Loop</span></button>
          <button type="button" class="glass-pill-btn" id="br-pop-master">${SVG.check} <span>Kann ich</span></button>
        </div>
      </div>
    `;

    layer.querySelector('#br-popover-backdrop')?.addEventListener('click', closePopover);
    layer.querySelector('#br-pop-close')?.addEventListener('click', closePopover);
    layer.querySelector('#br-pop-speak')?.addEventListener('click', () => {
      speakSegmentWithCascade(card.word, {
        lang: langTag,
        voiceId: getSelectedVoiceId(),
        lessonId: lesson.id,
        blockId: `word_${wordKey}`,
        settings: getSettings?.() || {},
      });
    });
    layer.querySelector('#br-pop-loop')?.addEventListener('click', () => {
      onAddWordToLoop?.(card);
      recordLearnedWordOnCalendar({
        id: card.id,
        word: card.word,
        translation: card.translation,
        language: card.language,
        source: 'book_reader',
      });
      closePopover();
    });
    layer.querySelector('#br-pop-master')?.addEventListener('click', () => {
      onMarkMastered?.(card);
      closePopover();
      if (hostEl) render(hostEl);
    });
  }

  function stopAudio() {
    streamToken += 1;
    isStreamingAudio = false;
    activeStreamSentenceIdx = -1;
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

    await streamTextBySentences(text, {
      lang: lesson.language === 'fr' ? 'fr-FR' : 'en-GB',
      rate: 0.95,
      voiceId: getSelectedVoiceId(),
      lessonId: lesson.id,
      blockId: page.id,
      settings: getSettings?.() || {},
      shouldContinue: () => myToken === streamToken && isStreamingAudio,
      onSentenceStart: (idx, total) => {
        activeStreamSentenceIdx = idx;
        const statusEl = hostEl?.querySelector('#br-audio-status');
        if (statusEl) statusEl.textContent = `Satz ${idx + 1}/${total} · Stimme: ${getSelectedVoiceId()}`;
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
                Ultraschlanke Unterstreichung (Lesefluss zuerst) · Klick = Karte · 400 ms Long-Press = Live-Flashcard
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

          <!-- Lesson Selector & Gloss Flow Slider -->
          <div class="br-toolbar">
            <select id="br-lesson-select" class="select-sm" style="max-width:280px;">
              ${store.lessons
                .map(
                  (l) =>
                    `<option value="${escapeHtml(l.id)}" ${l.id === lesson.id ? 'selected' : ''}>[${l.language.toUpperCase()}] ${escapeHtml(l.title)}</option>`
                )
                .join('')}
            </select>

            <div class="br-slider-wrap" title="Lesefluss-Regler: 0 = Pur, 1 = max. 3–5 Wörter unterstrichen, 2 = Interlinear">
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

        <!-- Optional Add / Upload PDF / LaTeX / Paste Panel -->
        ${
          showAddPanel
            ? `
          <div class="card panel br-panel-drawer">
            <h3 style="margin-top:0;">Neue Buchseite, PDF oder LaTeX hinzufügen / bestehende Lektion upgraden</h3>
            <div class="dl-quick-add-form">
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                <input type="text" id="br-new-title" placeholder="Buch- oder Kapiteltitel (z. B. Animal Farm · Kap. 1)" style="flex:1;min-width:200px;" />
                <select id="br-new-lang" class="select-sm">
                  <option value="en">Englisch (EN)</option>
                  <option value="fr">Französisch (FR)</option>
                </select>
              </div>
              <textarea id="br-new-text" rows="5" placeholder="Buchseite hier einfügen (z. B. per Samsung Kamera Live-Text) ODER direkt LaTeX-Code (\\overset{\\text{...}}{...} / \\ruby{...}{...})"></textarea>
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

        <!-- Optional Hybrid AI Prompt & JSON Re-Import Panel -->
        ${
          showPromptPanel
            ? `
          <div class="card panel br-panel-drawer">
            <h3 style="margin-top:0;">Hybrid KI-Prompt (LaTeX-PDF &amp; seltene Buchwörter)</h3>
            <p class="muted" style="margin:0 0 0.65rem;font-size:0.84rem;">
              Kopiere den fertigen Prompt inkl. deinem Lernstand-Filter in ChatGPT / Gemini / Claude — oder füge die JSON-Antwort direkt unten wieder ein.
            </p>
            <div class="btn-row" style="margin-bottom:0.65rem;flex-wrap:wrap;">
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
            <div>
              <span class="lang-code-tag ${lesson.language === 'fr' ? 'fr' : ''}">${lesson.language.toUpperCase()}</span>
              <strong style="margin-left:0.4rem;">${escapeHtml(lesson.title)}</strong>
              <span class="clean-word-meta" style="margin-left:0.45rem;">${escapeHtml(page.label)}</span>
            </div>
            <div class="btn-row">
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
            Tipp: Ein <strong>Klick</strong> auf unterstrichene Wörter öffnet die Karte · <strong>400 ms lang drücken</strong> auf jedes beliebige Wort erstellt sofort eine neue Live-Flashcard.
          </div>
        </article>

        <!-- Saved Cards in This Lesson -->
        <div class="vocab-col-section">
          <div class="vocab-col-header">
            <span class="vocab-col-title">Gespeicherte Buch-Karten (${Object.keys(lesson.cards || {}).length})</span>
            <span class="clean-word-meta">Bleiben bei PDF/LaTeX-Upgrades erhalten</span>
          </div>
          <div class="clean-vocab-list">
            ${
              Object.values(lesson.cards || {}).length === 0
                ? `<p class="muted" style="font-size:0.84rem;padding:0.4rem 0;">Halte ein beliebiges Wort im Text 400 ms gedrückt, um deine erste Buch-Karte zu erstellen.</p>`
                : Object.values(lesson.cards || {})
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
                    .join('')
            }
          </div>
        </div>

        <div id="br-popover-layer"></div>
      </div>
    `;

    // Wire toolbar controls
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
      saveStore();
      render(container);
    });
    container.querySelector('#br-gloss-slider')?.addEventListener('input', (e) => {
      store.glossMode = Number(e.target.value);
      saveStore();
      render(container);
    });
    container.querySelector('#br-prev-page')?.addEventListener('click', () => {
      if (store.activePageIdx > 0) {
        stopAudio();
        store.activePageIdx--;
        saveStore();
        render(container);
      }
    });
    container.querySelector('#br-next-page')?.addEventListener('click', () => {
      if (store.activePageIdx < lesson.pages.length - 1) {
        stopAudio();
        store.activePageIdx++;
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

    // Add / PDF Upload events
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
      if (f) await handlePdfUpload(f, { upgradeActive: pdfUpgradeMode });
      e.target.value = '';
    });

    container.querySelector('#br-save-new-lesson-btn')?.addEventListener('click', () => {
      const title = container.querySelector('#br-new-title')?.value?.trim() || `Buch-Lektion ${store.lessons.length + 1}`;
      const lang = container.querySelector('#br-new-lang')?.value === 'fr' ? 'fr' : 'en';
      const content = container.querySelector('#br-new-text')?.value?.trim() || '';
      if (!content) {
        showToast?.('Bitte Text oder LaTeX-Code einfügen.');
        return;
      }
      const isLatex = /\\(overset|ruby|section|textbf|emph)\{/.test(content);
      const nl = {
        id: `lesson_${Date.now()}`,
        title,
        language: lang,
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
      saveStore();
      render(container);
      showToast?.(`Lektion „${title}“ gespeichert`);
    });

    container.querySelector('#br-append-page-btn')?.addEventListener('click', () => {
      const content = container.querySelector('#br-new-text')?.value?.trim() || '';
      if (!content) {
        showToast?.('Bitte Seiteninhalt einfügen.');
        return;
      }
      const isLatex = /\\(overset|ruby|section|textbf|emph)\{/.test(content);
      const nextNum = lesson.pages.length + 1;
      lesson.pages.push({
        id: `p${nextNum}_${Date.now()}`,
        label: `Seite ${nextNum}`,
        text: isLatex ? '' : content,
        latex: isLatex ? content : '',
      });
      store.activePageIdx = lesson.pages.length - 1;
      showAddPanel = false;
      saveStore();
      render(container);
      showToast?.(`Seite ${nextNum} hinzugefügt`);
    });

    // Prompt & AI JSON re-import events
    container.querySelector('#br-copy-latex-prompt-btn')?.addEventListener('click', async () => {
      const txt = buildAiPrompt('latex');
      await navigator.clipboard?.writeText(txt).catch(() => {});
      showToast?.('LaTeX Zwischenzeilen-Prompt kopiert — einfach in ChatGPT/Gemini einfügen!');
    });
    container.querySelector('#br-copy-json-prompt-btn')?.addEventListener('click', async () => {
      const txt = buildAiPrompt('json');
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

    container.querySelectorAll('.br-card-loop-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = lesson.cards?.[btn.dataset.key];
        if (c) onAddWordToLoop?.(c);
      });
    });

    // Wire Click (underlined words) + 400ms Long-Press (ANY word in the text!)
    const canvas = container.querySelector('#br-text-canvas');
    if (canvas) {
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

      canvas.addEventListener('pointerdown', (e) => {
        const wordEl = e.target.closest?.('.br-word');
        if (!wordEl) return;
        longPressTriggered = false;
        startX = e.clientX;
        startY = e.clientY;
        cancelLongPress();

        pressTimer = setTimeout(async () => {
          longPressTriggered = true;
          const surface = wordEl.dataset.word;
          const key = wordEl.dataset.key || normWord(surface);
          if (!lesson.manualUnderlines) lesson.manualUnderlines = {};
          if (!Array.isArray(lesson.manualUnderlines[page.id])) lesson.manualUnderlines[page.id] = [];
          if (!lesson.manualUnderlines[page.id].includes(key)) {
            lesson.manualUnderlines[page.id].push(key);
          }
          wordEl.classList.add('underlined');
          saveStore();
          showToast?.(`Live-Karte wird für „${surface}“ erstellt…`);
          await generateLiveFlashcard(surface, lesson, page.text || page.latex);
          openPopoverForWord(wordEl, lesson, page);
        }, 400);
      });

      canvas.addEventListener('pointermove', (e) => {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancelLongPress();
      });
      canvas.addEventListener('pointerup', cancelLongPress);
      canvas.addEventListener('pointercancel', cancelLongPress);

      canvas.addEventListener('click', (e) => {
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        const wordEl = e.target.closest?.('.br-word.underlined');
        if (wordEl) {
          openPopoverForWord(wordEl, lesson, page);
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
    getSnapshot: () => store,
    loadSnapshot: (snap) => {
      if (snap && Array.isArray(snap.lessons) && snap.lessons.length) {
        // Non-destructive merge by lesson ID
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
