import { routeStructuredJson } from './ai-router.js';

export const ASH_STORAGE_KEY = 'oxford5000_anti_shelf_help_v1';
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const DAILY_NEW_CAP = 10;
const DEFAULT_MASTERY_THRESHOLD = 7;

export const ASH_STATES = {
  NEW: 'NEW',
  STUDIED: 'STUDIED',
  APPLIED: 'APPLIED',
  TAUGHT: 'TAUGHT',
  MASTERED: 'MASTERED',
  EXPIRED_DECAYED: 'EXPIRED_DECAYED',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayIso() {
  return new Date().toISOString().slice(0, 10);
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ash-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function addHoursIso(baseMs, hours) {
  return new Date(baseMs + hours * 3600 * 1000).toISOString();
}

function toLocalDateTimeInputValue(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function formatCountdown(deadlineIso) {
  if (!deadlineIso) {
    return { expired: true, remainingMs: 0, label: '00:00:00', urgencyClass: 'ash-badge-decayed' };
  }
  const remainingMs = new Date(deadlineIso).getTime() - Date.now();
  if (remainingMs <= 0) {
    return { expired: true, remainingMs: 0, label: '00:00:00 (Verfallen)', urgencyClass: 'ash-badge-decayed' };
  }
  const totalSec = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const label = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  let urgencyClass = 'ash-badge-green';
  if (hours < 6) urgencyClass = 'ash-badge-red';
  else if (hours < 24) urgencyClass = 'ash-badge-amber';
  return { expired: false, remainingMs, label, urgencyClass };
}

function normalizeToken(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function redactTargetWord(text, targetWord) {
  if (!text || !targetWord) return String(text || '');
  const clean = String(targetWord).trim();
  const variants = [clean];
  if (clean.endsWith('y') && clean.length >= 3) {
    variants.push(clean.slice(0, -1) + 'ies', clean.slice(0, -1) + 'ied');
  }
  if (clean.endsWith('e') && clean.length >= 4) {
    variants.push(clean.slice(0, -1) + 'ing', clean.slice(0, -1) + 'ed');
  }
  const escaped = variants.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return String(text).replace(new RegExp(`\\b(?:${escaped})\\w*\\b`, 'gi'), '_____');
}

function containsTargetWordOrStem(text, targetWord) {
  const cleanText = normalizeToken(text);
  const cleanTarget = normalizeToken(targetWord);
  if (!cleanText || !cleanTarget) return false;
  if (cleanText.includes(cleanTarget)) return true;
  const root = cleanTarget.length >= 5 ? cleanTarget.slice(0, Math.max(4, cleanTarget.length - 2)) : cleanTarget;
  return cleanText.split(' ').some((tok) => tok.startsWith(root));
}

function speakEnglish(text) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech error
  }
}

function buildSituationalPrimingPrompt(vocab, topicProblem) {
  const focus = topicProblem || 'deinem aktuellen Alltagsziel';
  const posLabel =
    vocab.pos === 'verb'
      ? 'ein passendes englisches Verb'
      : vocab.pos === 'noun'
        ? 'ein präzises englisches Nomen'
        : vocab.pos === 'adjective'
          ? 'ein treffendes englisches Adjektiv'
          : 'einen treffenden englischen Ausdruck';
  const hintRaw = vocab.contextHint || vocab.exampleGerman || '';
  const safeHint = hintRaw ? redactTargetWord(hintRaw, vocab.word) : '';
  const clozeExample = vocab.example ? redactTargetWord(vocab.example, vocab.word) : '';

  if (clozeExample && clozeExample.includes('_____')) {
    return `Stell dir diese Situation für „${focus}“ vor: Wie vervollständigst du folgenden englischen Gedanken spontan mit ${posLabel}? Kontext: „${clozeExample}“${safeHint ? ` (Hinweis: ${safeHint})` : ''}`;
  }
  const semanticCue = safeHint || (vocab.translation ? `Sinnrichtung: ${redactTargetWord(vocab.translation, vocab.word).split(/[,;]/)[0].trim()}` : '');
  return `Denke dich in dein konkretes Szenario („${focus}“): Welches ${posLabel} auf Englisch drückt diesen Gedanken aus, bevor du die Karte siehst?${semanticCue ? ` (${semanticCue})` : ''}`;
}

function buildIcsContent({ title, description, startIso }) {
  const start = new Date(startIso);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const safeDesc = String(description || '')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
  const safeTitle = String(title || 'Englisch Action Step')
    .replace(/\r?\n/g, ' ')
    .replace(/,/g, '\\,');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Oxford5000//Anti-Shelf-Help Engine//DE',
    'BEGIN:VEVENT',
    `UID:${makeUuid()}@oxford5000.local`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${safeTitle}`,
    `DESCRIPTION:${safeDesc}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function buildGoogleCalendarUrl({ title, description, startIso }) {
  const start = new Date(startIso);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title || 'Englisch Action Step',
    details: description || '',
    dates: `${fmt(start)}/${fmt(end)}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function createAntiShelfHelpController({
  getAllVocab,
  getSettings,
  updateRouterStatus,
  showToast,
  onStatsChanged,
}) {
  let hostEl = null;
  let countdownInterval = null;
  let activeMic = null;

  const defaultState = () => ({
    activeTopic: null,
    items: {},
    dailySessions: {},
    extractedModules: [],
    interviewDraft: null,
    uiPhase: 'phase1',
    studyCursor: null,
    phase3TargetId: null,
    phase3Mode: 'proof_a',
    mirrorSession: null,
    phase4TargetId: null,
    phase4State: null,
    unlockConfirmOpen: false,
    gatekeeperError: '',
  });

  let store = loadFromStorage();

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(ASH_STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        items: parsed?.items && typeof parsed.items === 'object' ? parsed.items : {},
        dailySessions:
          parsed?.dailySessions && typeof parsed.dailySessions === 'object' ? parsed.dailySessions : {},
        extractedModules: Array.isArray(parsed?.extractedModules) ? parsed.extractedModules : [],
      };
    } catch {
      return defaultState();
    }
  }

  function saveToStorage() {
    try {
      localStorage.setItem(ASH_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage quota errors
    }
  }

  function getTodaySession() {
    const today = getTodayIso();
    if (!store.dailySessions[today]) {
      store.dailySessions[today] = {
        studiedVocabIds: [],
        reflections: { surprised: '', misused: '', commitExpression: '' },
        actionStep: '',
        actionScheduledAt: toLocalDateTimeInputValue(Date.now() + 18 * 3600 * 1000),
        actionExported: false,
        briefing: null,
        briefingAnswer: '',
        briefingFeedback: '',
      };
    }
    return store.dailySessions[today];
  }

  function getVocabMap() {
    const map = new Map();
    for (const w of getAllVocab()) {
      map.set(w.id, w);
    }
    return map;
  }

  function getTopicItems() {
    if (!store.activeTopic) return [];
    const topicId = store.activeTopic.id;
    return Object.values(store.items).filter((it) => it.topic_id === topicId);
  }

  function evaluateDecay({ silent = false } = {}) {
    const now = Date.now();
    let decayedCount = 0;
    for (const item of Object.values(store.items)) {
      if (item.state === ASH_STATES.STUDIED && item.application_deadline_at) {
        const deadline = new Date(item.application_deadline_at).getTime();
        if (now > deadline) {
          item.state = ASH_STATES.EXPIRED_DECAYED;
          decayedCount += 1;
        }
      }
    }
    if (decayedCount > 0) {
      saveToStorage();
      if (!silent) {
        showToast?.(`⏰ Ungenutztes Wissen verfällt nach 48h (${decayedCount}× EXPIRED_DECAYED — Re-Study nötig)`);
      }
      onStatsChanged?.();
    }
    return decayedCount;
  }

  function selectTailoredVocabForTopic(problemText, history = [], count = 30) {
    const all = getAllVocab();
    const corpus = `${problemText} ${history.map((h) => h.answer || '').join(' ')}`.toLowerCase();
    const keywords = corpus
      .split(/[\s,.;:!?()]+/)
      .filter((t) => t.length >= 3);

    const scored = all.map((w) => {
      let score = 0;
      const hay = `${w.word} ${w.translation} ${w.folderId || ''} ${w.example || ''} ${w.contextHint || ''}`.toLowerCase();
      for (const kw of keywords) {
        if (hay.includes(kw)) score += 6;
      }
      if (w.level === 'B2') score += 3;
      else if (w.level === 'C1') score += 2.5;
      else if (w.level === 'B1') score += 2;
      else score += 0.5;
      if (w.example && w.example.length > 12) score += 1;
      return { w, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, count).map((x) => x.w);
  }

  function createTopicFromInterviewResult(problemStatement, history, aiResult) {
    const nowMs = Date.now();
    const topicId = makeUuid();
    const activeUntil = new Date(nowMs + NINETY_DAYS_MS).toISOString();
    const title = aiResult?.recommended_single_deck_title || `90-Tage-Fokus: ${problemStatement.slice(0, 48)}`;

    store.activeTopic = {
      id: topicId,
      title,
      problemStatement,
      focusSummary: aiResult?.focus_summary || problemStatement,
      rationale:
        aiResult?.rationale ||
        'Dieses einzelne Fokus-Deck verhindert Themen-Wechsel und richtet deinen Wortschatz exakt auf dein aktuelles Problem aus.',
      interviewAnswers: history,
      created_at: new Date(nowMs).toISOString(),
      active_until: activeUntil,
      locked: true,
    };

    const allVocab = getAllVocab();
    const byLower = new Map(allVocab.map((w) => [w.word.toLowerCase(), w]));
    const picked = [];
    const seenIds = new Set();

    if (Array.isArray(aiResult?.core_vocab_items)) {
      for (const entry of aiResult.core_vocab_items) {
        const term = String(typeof entry === 'string' ? entry : entry?.word || '')
          .trim()
          .toLowerCase();
        const found = byLower.get(term);
        if (found && !seenIds.has(found.id)) {
          picked.push(found);
          seenIds.add(found.id);
        }
      }
    }

    const tailored = selectTailoredVocabForTopic(problemStatement, history, 32);
    for (const w of tailored) {
      if (picked.length >= 30) break;
      if (!seenIds.has(w.id)) {
        picked.push(w);
        seenIds.add(w.id);
      }
    }

    for (const w of picked) {
      store.items[w.id] = {
        id: makeUuid(),
        vocab_id: w.id,
        topic_id: topicId,
        state: ASH_STATES.NEW,
        studied_at: null,
        application_deadline_at: null,
        applied_at: null,
        application_proof: '',
        taught_at: null,
        consecutive_flawless_count: 0,
        mastery_threshold: DEFAULT_MASTERY_THRESHOLD,
        last_mastery_day: null,
        priming_guess: '',
        franklin_word: '',
        franklin_meaning: '',
        franklin_sentence: '',
      };
    }

    store.interviewDraft = null;
    store.studyCursor = null;
    store.uiPhase = 'phase2';
    saveToStorage();
    onStatsChanged?.();
  }

  function buildLocalInterviewStep(problemStatement, history) {
    const step = history.length + 1;
    if (step === 1) {
      return {
        done: false,
        question: `Schritt 1/4: In welcher konkreten Situation rund um „${problemStatement}“ brauchst du die Wörter zuerst?`,
        options: [
          { key: 'A', label: 'Direkte 1:1-Gespräche / Calls unter Zeitdruck' },
          { key: 'B', label: 'Präzise E-Mails, Berichte oder schriftliche Antworten' },
          { key: 'C', label: 'Rückfragen souverän verstehen & spontan parieren' },
          { key: 'D', label: 'Fachbegriffe & Nuancen sicher ohne Stocken abrufen' },
        ],
      };
    }
    if (step === 2) {
      return {
        done: false,
        question: 'Schritt 2/4: Wie hoch ist der Druck / welches Register gilt in diesem Setting?',
        options: [
          { key: 'A', label: 'Professionell & höflich-bestimmt (Business / Kunde)' },
          { key: 'B', label: 'Dringend & präzise (Arzt / Termin / akutes Problem)' },
          { key: 'C', label: 'Akademisch / argumentativ (Abitur / Prüfung / Analyse)' },
          { key: 'D', label: 'Alltagsnah & direkt (Gespräch auf Augenhöhe)' },
        ],
      };
    }
    if (step === 3) {
      return {
        done: false,
        question: 'Schritt 3/4: Wo hakt es beim aktiven Englisch-Sprechen oder -Schreiben am meisten?',
        options: [
          { key: 'A', label: 'Passives Verstehen klappt, aber im Moment selbst fehlt das Wort' },
          { key: 'B', label: 'Unsicherheit bei Verben/Kollokationen statt starrer Einzelwörter' },
          { key: 'C', label: 'Feine Bedeutungsunterschiede (Register, höflich ablehnen/begründen)' },
          { key: 'D', label: 'Zu wenig Anwendung innerhalb von 48 Stunden im echten Alltag' },
        ],
      };
    }
    const core = selectTailoredVocabForTopic(problemStatement, history, 10).map((w) => w.word);
    return {
      done: true,
      question: 'Schritt 4/4: Welche Tageszeit reservierst du für deine max. 10 Vokabeln + Umsetzung?',
      options: [
        { key: 'A', label: 'Morgens (10 Min. Rekonstruktion + Anwendung am selben Tag)' },
        { key: 'B', label: 'Mittags-Slot vor den ersten Calls/Aufgaben' },
        { key: 'C', label: 'Früher Abend (mit Kalender-Blocker für morgen)' },
        { key: 'D', label: 'Direkt nach dem Frühstück als fixes 90-Tage-Ritual' },
      ],
      synthesis: {
        focus_summary: `Just-in-Time 90-Tage-Fokus für: ${problemStatement}`,
        recommended_single_deck_title: `90-Tage-Fokus: ${problemStatement.slice(0, 44)}`,
        rationale:
          'Eine einzige kuratierte Lernspur mit täglichem 10-Wörter-Limit, Franklin-Rekonstruktion und 48h-Anwendungszwang statt passivem Kartenstapel.',
        core_vocab_items: core,
      },
    };
  }

  async function startInterview(problemText) {
    const clean = String(problemText || '').trim();
    if (clean.length < 5) {
      store.gatekeeperError = 'Bitte beschreibe dein konkretes Alltags- oder Praxisproblem (mind. 5 Zeichen).';
      renderCurrent();
      return;
    }
    store.gatekeeperError = '';
    store.interviewDraft = {
      problemStatement: clean,
      history: [],
      loading: true,
      currentQ: null,
    };
    saveToStorage();
    renderCurrent();

    const sysPrompt = `Role: Diagnostic Language Coach.
Goal: Interview the user to build a Just-in-Time 90-day vocabulary curriculum for their exact current life/work bottleneck.
Rules:
1. Ask ONE Multiple-Choice question at a time in German (4 concise options A-D; option E will be custom input in UI).
2. Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`;

    const res = await routeStructuredJson(
      sysPrompt,
      `Nutzerproblem: "${clean}". Stelle Interview-Frage 1 von 4.`,
      getSettings?.(),
      () => buildLocalInterviewStep(clean, [])
    );

    updateRouterStatus?.('Onboarding KI-Interview (Phase 1)', res.tier, res.logs);
    const data = res.data || buildLocalInterviewStep(clean, []);
    store.interviewDraft = {
      problemStatement: clean,
      history: [],
      loading: false,
      currentQ: {
        question: data.question,
        options: Array.isArray(data.options) && data.options.length ? data.options : buildLocalInterviewStep(clean, []).options,
      },
    };
    saveToStorage();
    renderCurrent();
  }

  async function submitInterviewAnswer(answerLabel, forceFinish = false) {
    const draft = store.interviewDraft;
    if (!draft || draft.loading) return;
    const cleanAnswer = String(answerLabel || '').trim();
    if (!cleanAnswer) {
      showToast?.('Bitte Option A–D wählen oder eigene Antwort E eingeben.');
      return;
    }

    const updatedHistory = [
      ...draft.history,
      { question: draft.currentQ?.question || '', answer: cleanAnswer },
    ];
    draft.history = updatedHistory;
    draft.loading = true;
    saveToStorage();
    renderCurrent();

    const shouldFinish = forceFinish || updatedHistory.length >= 4;

    if (shouldFinish) {
      const sysFinish = `Role: Diagnostic Language Coach.
Output strict JSON containing: {"focus_summary": string, "recommended_single_deck_title": string, "rationale": string, "core_vocab_items": string[]} (max 10 high-utility English words).`;
      const userFinish = `Problem: "${draft.problemStatement}"\nInterview-Antworten:\n${updatedHistory
        .map((h, idx) => `${idx + 1}. ${h.question} -> ${h.answer}`)
        .join('\n')}`;

      const localDone = buildLocalInterviewStep(draft.problemStatement, updatedHistory.slice(0, 3)).synthesis || {
        focus_summary: draft.problemStatement,
        recommended_single_deck_title: `90-Tage-Fokus: ${draft.problemStatement.slice(0, 42)}`,
        rationale: 'Fokussierter 1-Deck-Lernpfad gegen passives "Shelf-Help"-Wischen.',
        core_vocab_items: selectTailoredVocabForTopic(draft.problemStatement, updatedHistory, 10).map((w) => w.word),
      };

      const res = await routeStructuredJson(sysFinish, userFinish, getSettings?.(), () => localDone);
      updateRouterStatus?.('90-Tage-Fokus generiert (Phase 1)', res.tier, res.logs);
      createTopicFromInterviewResult(draft.problemStatement, updatedHistory, res.data || localDone);
      showToast?.('🔒 90-Tage-Fokus gesperrt! Starte jetzt Phase 2 (max. 10 Wörter heute).');
      renderCurrent();
      return;
    }

    const nextIdx = updatedHistory.length + 1;
    const sysNext = `Role: Diagnostic Language Coach.
Ask question ${nextIdx} of 4 in German as ONE Multiple-Choice question (A-D) to narrow the user's real-world situation.
Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`;
    const userNext = `Problem: "${draft.problemStatement}"\nBisherige Antworten:\n${updatedHistory
      .map((h, idx) => `${idx + 1}. ${h.question} -> ${h.answer}`)
      .join('\n')}`;

    const localNext = buildLocalInterviewStep(draft.problemStatement, updatedHistory);
    const res = await routeStructuredJson(sysNext, userNext, getSettings?.(), () => localNext);
    updateRouterStatus?.(`KI-Interview Frage ${nextIdx}/4`, res.tier, res.logs);
    const data = res.data || localNext;
    draft.loading = false;
    draft.currentQ = {
      question: data.question || localNext.question,
      options: Array.isArray(data.options) && data.options.length ? data.options : localNext.options,
    };
    saveToStorage();
    renderCurrent();
  }

  async function runContentExtractor(sourceName, sourceNotes) {
    const cleanSource = String(sourceName || '').trim();
    if (!cleanSource) {
      showToast?.('Bitte Quelle, Expert:in, Podcast oder Artikel eingeben.');
      return;
    }
    const topic = store.activeTopic;
    if (!topic) return;

    const sysPrompt = `Role: "Bucharchitekt" Vocabulary Extractor.
Extract high-leverage English vocabulary, idioms, and mental models for the user's 90-day focus from the given source.
Return JSON: {"module_title": string, "mental_models": string[], "extracted_words": [{"word": string, "idiom_or_usage": string}]}.`;
    const userPrompt = `90-Tage-Fokus: ${topic.problemStatement}\nQuelle/Expert:in: ${cleanSource}\nKontext/Auszug: ${sourceNotes || 'keiner'}`;

    const localFallback = () => {
      const candidates = selectTailoredVocabForTopic(`${cleanSource} ${sourceNotes} ${topic.problemStatement}`, [], 5);
      return {
        module_title: `Bucharchitekt: ${cleanSource}`,
        mental_models: [
          `Präzise Problembenennung vor Lösungsangebot (${cleanSource})`,
          'Aktive Rekonstruktion im eigenen Arbeitskontext statt passivem Nachschlagen',
        ],
        extracted_words: candidates.map((w) => ({
          word: w.word,
          idiom_or_usage: w.example || w.translation,
        })),
      };
    };

    const res = await routeStructuredJson(sysPrompt, userPrompt, getSettings?.(), localFallback);
    updateRouterStatus?.('Bucharchitekt Extraktor', res.tier, res.logs);
    const result = res.data || localFallback();

    const allByLower = new Map(getAllVocab().map((w) => [w.word.toLowerCase(), w]));
    let addedCount = 0;
    const attachedWords = [];

    for (const ew of result.extracted_words || []) {
      const term = String(ew?.word || '').trim();
      if (!term) continue;
      attachedWords.push({ word: term, usage: ew.idiom_or_usage || '' });
      const found = allByLower.get(term.toLowerCase());
      if (found && !store.items[found.id]) {
        store.items[found.id] = {
          id: makeUuid(),
          vocab_id: found.id,
          topic_id: topic.id,
          state: ASH_STATES.NEW,
          studied_at: null,
          application_deadline_at: null,
          applied_at: null,
          application_proof: '',
          taught_at: null,
          consecutive_flawless_count: 0,
          mastery_threshold: DEFAULT_MASTERY_THRESHOLD,
          last_mastery_day: null,
          priming_guess: '',
          franklin_word: '',
          franklin_meaning: '',
          franklin_sentence: '',
        };
        addedCount += 1;
      }
    }

    store.extractedModules.unshift({
      id: makeUuid(),
      source: cleanSource,
      module_title: result.module_title || `Bucharchitekt: ${cleanSource}`,
      mental_models: result.mental_models || [],
      words: attachedWords,
      created_at: new Date().toISOString(),
    });
    saveToStorage();
    showToast?.(`🏛️ Bucharchitekt: ${attachedWords.length} Ausdrücke extrahiert (${addedCount} neu ins Fokus-Deck)!`);
    renderCurrent();
  }

  function ensureStudyCursor() {
    const topicItems = getTopicItems();
    const vocabMap = getVocabMap();
    const todaySession = getTodaySession();
    if (todaySession.studiedVocabIds.length >= DAILY_NEW_CAP) {
      store.studyCursor = null;
      return null;
    }

    if (store.studyCursor?.vocabId) {
      const existing = store.items[store.studyCursor.vocabId];
      if (
        existing &&
        (existing.state === ASH_STATES.NEW || existing.state === ASH_STATES.EXPIRED_DECAYED) &&
        vocabMap.has(existing.vocab_id)
      ) {
        return store.studyCursor;
      }
    }

    const candidates = topicItems
      .filter((it) => it.state === ASH_STATES.EXPIRED_DECAYED || it.state === ASH_STATES.NEW)
      .sort((a, b) => {
        if (a.state === ASH_STATES.EXPIRED_DECAYED && b.state !== ASH_STATES.EXPIRED_DECAYED) return -1;
        if (b.state === ASH_STATES.EXPIRED_DECAYED && a.state !== ASH_STATES.EXPIRED_DECAYED) return 1;
        return 0;
      });

    if (!candidates.length) {
      store.studyCursor = null;
      return null;
    }

    const nextItem = candidates[0];
    store.studyCursor = {
      vocabId: nextItem.vocab_id,
      step: 'priming',
      primingGuess: '',
      franklinWord: '',
      franklinMeaning: '',
      franklinSentence: '',
    };
    saveToStorage();
    return store.studyCursor;
  }

  async function generateDailyBriefing() {
    const topic = store.activeTopic;
    if (!topic) return;
    const vocabMap = getVocabMap();
    const topicItems = getTopicItems();
    const activeWords = topicItems
      .filter((it) => it.state === ASH_STATES.STUDIED || it.state === ASH_STATES.APPLIED || it.state === ASH_STATES.NEW)
      .slice(0, 5)
      .map((it) => vocabMap.get(it.vocab_id))
      .filter(Boolean);

    const wordsText = activeWords.map((w) => `${w.word} (${w.translation})`).join(', ');
    const sysPrompt = `Role: Language Briefing Author.
Write a short, realistic English micro-briefing (4-5 sentences) tailored to the user's 90-day focus incorporating 3-5 active vocabulary words, plus ONE open-ended active recall question in German (NO Multiple Choice!).
Return JSON: {"title": string, "english_text": string, "target_words": string[], "recall_question": string, "expected_hint": string}.`;

    const localFallback = () => {
      const w1 = activeWords[0]?.word || 'negotiate';
      const w2 = activeWords[1]?.word || 'clarify';
      const w3 = activeWords[2]?.word || 'feasible';
      return {
        title: `Daily Briefing: ${topic.title}`,
        english_text: `In today's real-world brief for "${topic.problemStatement}", your goal is to ${w1} realistic expectations early. Before you promise results, make sure you ${w2} every critical constraint and confirm whether the timeline is truly ${w3}. Clear framing builds trust faster than vague reassurance.`,
        target_words: [w1, w2, w3],
        recall_question: `Welche Kernaussage enthält das Briefing und welchen der Ausdrücke (${w1}, ${w2}, ${w3}) kannst du heute aktiv einsetzen? Formuliere 1 eigenen englischen Antwortsatz (ohne Multiple Choice).`,
        expected_hint: w1,
      };
    };

    const res = await routeStructuredJson(
      sysPrompt,
      `90-Tage-Fokus: ${topic.problemStatement}\nAktive Wörter: ${wordsText}`,
      getSettings?.(),
      localFallback
    );
    const session = getTodaySession();
    session.briefing = res.data || localFallback();
    session.briefingAnswer = '';
    session.briefingFeedback = '';
    saveToStorage();
    updateRouterStatus?.('Daily Briefing erstellt', res.tier, res.logs);
    renderCurrent();
  }

  async function validateApplicationProof(vocabId, proofText, modeLabel) {
    const cleanProof = String(proofText || '').trim();
    const vocab = getVocabMap().get(vocabId);
    const item = store.items[vocabId];
    if (!vocab || !item) return;

    const wordCount = cleanProof.split(/\s+/).filter(Boolean).length;
    if (wordCount < 4) {
      showToast?.('Bitte schreibe oder sprich einen vollständigen Satz aus mindestens 4 Wörtern.');
      return;
    }

    const sysPrompt = `Role: Real-World Usage Validator.
Check if the user naturally and grammatically used the target word "${vocab.word}" (${vocab.translation}) in a genuine context (${modeLabel}).
Return JSON: {"valid": boolean, "feedback": string}.`;

    const localEval = () => {
      const usedWord = containsTargetWordOrStem(cleanProof, vocab.word);
      if (!usedWord) {
        return {
          valid: false,
          feedback: `Das Zielwort „${vocab.word}“ (oder dessen Wortstamm) fehlt in deinem Satz. Nutze es aktiv im Kontext!`,
        };
      }
      return {
        valid: true,
        feedback: `Stark! „${vocab.word}“ wurde im eigenen Kontext angewendet (${modeLabel}). Weiter zum Spiegeltest!`,
      };
    };

    const res = await routeStructuredJson(
      sysPrompt,
      `Zielwort: ${vocab.word}\nNachweis (${modeLabel}): "${cleanProof}"`,
      getSettings?.(),
      localEval
    );
    updateRouterStatus?.('48h Anwendungs-Nachweis geprüft', res.tier, res.logs);

    const verdict = res.data || localEval();
    if (!verdict.valid) {
      showToast?.(`⚠️ Nachweis noch unvollständig: ${verdict.feedback}`);
      item.last_feedback = verdict.feedback;
      saveToStorage();
      renderCurrent();
      return;
    }

    item.state = ASH_STATES.APPLIED;
    item.applied_at = new Date().toISOString();
    item.application_proof = cleanProof;
    item.last_feedback = verdict.feedback;
    store.phase3Mode = 'mirror';
    store.mirrorSession = {
      vocabId,
      round: 1,
      transcript: [],
      lastEval: null,
    };
    saveToStorage();
    onStatsChanged?.();
    showToast?.(`✅ ${vocab.word} -> APPLIED! Jetzt fehlt noch der Spiegeltest.`);
    renderCurrent();
  }

  function evaluateMirrorLocally(vocab, transcriptEntries) {
    const combined = transcriptEntries
      .filter((e) => e.role === 'user')
      .map((e) => e.text)
      .join(' ');
    const clean = combined.trim();
    const words = clean.split(/\s+/).filter(Boolean);
    const hasUsageCue = /(nutzt|verwendet|situation|wenn|kontext|gespräch|alltag|business|beispiel|for example|when|use)/i.test(
      clean
    );
    const hasDiffOrNuance = /(unterschied|im gegensatz|statt|ähnlich|formal|höflich|nuance|difference|instead|register|bedeutet)/i.test(
      clean
    );

    const gaps = [];
    if (words.length < 10) gaps.push('Erklärung ist noch zu knapp/oberflächlich.');
    if (!hasUsageCue) gaps.push('Konkreter Anwendungskontext (wann/wo man es nutzt) fehlt.');
    if (!hasDiffOrNuance) gaps.push('Abgrenzung/Nuance zu ähnlichen Ausdrücken fehlt.');

    if (gaps.length === 0 || (transcriptEntries.filter((e) => e.role === 'user').length >= 2 && words.length >= 14)) {
      return {
        passed: true,
        gaps_detected: [],
        follow_up_question: null,
        feedback: `Bestanden! Du hast „${vocab.word}“ (${vocab.translation}) mit Kontext und Nuance klar erklärt — echtes Verständnis nachgewiesen.`,
      };
    }

    return {
      passed: false,
      gaps_detected: gaps,
      follow_up_question: !hasDiffOrNuance
        ? `Guter Anfang — aber worin liegt genau der Unterschied von „${vocab.word}“ zu einem einfacheren Synonym, und in welchem Tonfall nutzt man es?`
        : `Wann genau würdest du „${vocab.word}“ in deinem 90-Tage-Fokus einsetzen und welches typische Missverständnis vermeidest du damit?`,
      feedback: `Noch nicht ganz tief genug für den Spiegeltest: ${gaps.join(' ')}`,
    };
  }

  async function submitMirrorExplanation(explanationText) {
    const session = store.mirrorSession;
    if (!session) return;
    const vocab = getVocabMap().get(session.vocabId);
    const item = store.items[session.vocabId];
    if (!vocab || !item) return;

    const clean = String(explanationText || '').trim();
    if (clean.length < 8) {
      showToast?.('Bitte erkläre das Wort ausführlicher in eigenen Worten (Text oder Mikrofon).');
      return;
    }

    session.transcript.push({ role: 'user', text: clean });

    const sysPrompt = `Role: Critical Student / Socratic Evaluator.
Task: The user is trying to teach you the meaning, nuance, register, and usage of the target expression "${vocab.word}" (German meaning reference: "${vocab.translation}").
Rules:
1. Evaluate the user's transcribed/written explanation strictly.
2. Check for: exact meaning, appropriate context/register, and false-friend traps.
3. Return JSON: { "passed": boolean, "gaps_detected": string[], "follow_up_question": string | null, "feedback": string }.
4. Set passed = true ONLY if the user demonstrated deep, practical understanding without vague guessing.`;

    const userPrompt = session.transcript
      .map((t) => `${t.role === 'user' ? 'Lehrende/r' : 'Schüler-KI'}: ${t.text}`)
      .join('\n');

    const res = await routeStructuredJson(sysPrompt, userPrompt, getSettings?.(), () =>
      evaluateMirrorLocally(vocab, session.transcript)
    );
    updateRouterStatus?.('Spiegeltest Socratic Evaluator', res.tier, res.logs);

    const evaluation = res.data || evaluateMirrorLocally(vocab, session.transcript);
    session.lastEval = evaluation;

    if (evaluation.passed) {
      item.state = ASH_STATES.TAUGHT;
      item.taught_at = new Date().toISOString();
      item.last_feedback = evaluation.feedback;
      saveToStorage();
      onStatsChanged?.();
      showToast?.(`🪞 Spiegeltest bestanden! „${vocab.word}“ ist jetzt TAUGHT -> bereit für Phase 4 Mastery.`);
    } else {
      session.round += 1;
      if (evaluation.follow_up_question) {
        session.transcript.push({ role: 'ai', text: evaluation.follow_up_question });
      }
      saveToStorage();
      showToast?.('🪞 Scharfe Rückfrage der KI — beantworte die Lücke für TAUGHT.');
    }
    renderCurrent();
  }

  function startMasteryDrill(vocabId) {
    store.phase4TargetId = vocabId;
    store.phase4State = {
      vocabId,
      hintUsed: false,
      input: '',
      feedback: null,
      passedThisRun: false,
    };
    saveToStorage();
    renderCurrent();
  }

  function triggerMasteryHint() {
    if (!store.phase4State) return;
    const item = store.items[store.phase4State.vocabId];
    if (!item) return;
    store.phase4State.hintUsed = true;
    item.consecutive_flawless_count = 0;
    if (item.state === ASH_STATES.MASTERED) item.state = ASH_STATES.TAUGHT;
    store.phase4State.feedback = {
      ok: false,
      text: '💡 Hinweis aufgedeckt — laut 7×-Null-Fehler-Regel wurde dein Streak streng auf 0 zurückgesetzt!',
    };
    saveToStorage();
    onStatsChanged?.();
    renderCurrent();
  }

  function evaluateMasteryAnswer(answerText) {
    const p4 = store.phase4State;
    if (!p4) return;
    const item = store.items[p4.vocabId];
    const vocab = getVocabMap().get(p4.vocabId);
    if (!item || !vocab) return;

    const clean = String(answerText || '').trim();
    if (!clean) {
      showToast?.('Bitte englisches Zielwort oder Antwortsatz aktiv eintippen/sprechen.');
      return;
    }

    const expected = normalizeToken(vocab.word);
    const actual = normalizeToken(clean);
    const exactOrUsedInSentence =
      actual === expected ||
      (actual.split(' ').length >= 3 && actual.split(' ').includes(expected));

    if (p4.hintUsed || !exactOrUsedInSentence) {
      item.consecutive_flawless_count = 0;
      if (item.state === ASH_STATES.MASTERED) item.state = ASH_STATES.TAUGHT;
      p4.feedback = {
        ok: false,
        text: `❌ Fehler / ungenauer Kern („${clean}“ vs. „${vocab.word}“) — Serie auf 0 / ${item.mastery_threshold} zurückgesetzt!`,
      };
      p4.passedThisRun = false;
      saveToStorage();
      onStatsChanged?.();
      renderCurrent();
      return;
    }

    const today = getTodayIso();
    const sameDayNotice =
      item.last_mastery_day === today
        ? ' (Hinweis: Im Echtbetrieb zählen getrennte Tage — heute als Übungswiederholung gezählt.)'
        : '';

    item.consecutive_flawless_count = (item.consecutive_flawless_count || 0) + 1;
    item.last_mastery_day = today;

    if (item.consecutive_flawless_count >= (item.mastery_threshold || DEFAULT_MASTERY_THRESHOLD)) {
      item.state = ASH_STATES.MASTERED;
      p4.feedback = {
        ok: true,
        text: `🏆 MEISTERTAT! ${item.consecutive_flawless_count}/${item.mastery_threshold} fehlerfreie Abrufe — „${vocab.word}“ ist jetzt MASTERED!`,
      };
    } else {
      p4.feedback = {
        ok: true,
        text: `✅ Fehlerfrei! Streak jetzt ${item.consecutive_flawless_count} / ${item.mastery_threshold}.${sameDayNotice}`,
      };
    }
    p4.passedThisRun = true;
    saveToStorage();
    onStatsChanged?.();
    renderCurrent();
  }

  function getSummaryStats() {
    evaluateDecay({ silent: true });
    const items = getTopicItems();
    const counts = { NEW: 0, STUDIED: 0, APPLIED: 0, TAUGHT: 0, MASTERED: 0, EXPIRED_DECAYED: 0 };
    for (const it of items) {
      if (counts[it.state] !== undefined) counts[it.state] += 1;
    }
    const todaySession = getTodaySession();
    return {
      hasTopic: Boolean(store.activeTopic),
      topicTitle: store.activeTopic?.title || '',
      dailyStudied: todaySession.studiedVocabIds.length,
      dailyCap: DAILY_NEW_CAP,
      counts,
    };
  }

  function renderHeaderBanner(stats) {
    const topic = store.activeTopic;
    const daysLeft = topic
      ? Math.max(0, Math.ceil((new Date(topic.active_until).getTime() - Date.now()) / (24 * 3600 * 1000)))
      : 0;
    const phases = [
      { id: 'phase1', label: '1. Auswählen', badge: topic ? '90d 🔒' : 'Start' },
      { id: 'phase2', label: '2. Studieren', badge: `${stats.dailyStudied}/${DAILY_NEW_CAP}` },
      { id: 'phase3', label: '3. Anwenden & Spiegel', badge: `${stats.counts.STUDIED + stats.counts.APPLIED}` },
      { id: 'phase4', label: '4. Meistern', badge: `${stats.counts.TAUGHT + stats.counts.MASTERED}` },
    ];

    return `
      <div class="card panel ash-header-card">
        <div class="ash-title-row">
          <div>
            <span class="badge badge-accent">Anti-„Shelf-Help“ Engine</span>
            <h2 class="ash-main-title">${
              topic ? escapeHtml(topic.title) : 'Phase 1: 90-Tage-Problemfokus wählen'
            }</h2>
            <p class="muted ash-sub">
              ${
                topic
                  ? `Problemfokus: „${escapeHtml(topic.problemStatement)}“ · Noch <strong>${daysLeft} Tage</strong> im Single-Focus-Lock (bis ${escapeHtml(
                      topic.active_until.slice(0, 10)
                    )})`
                  : 'Kein passives Kartenwischen: Jede Vokabel durchläuft Priming → Franklin-Rekonstruktion → 48h-Echtwelt → Spiegeltest → 7× Mastery.'
              }
            </p>
          </div>
          ${
            topic
              ? `<div class="ash-lock-actions">
                  ${
                    store.unlockConfirmOpen
                      ? `<div class="ash-confirm-inline">
                          <span>90-Tage-Fokus wirklich ersetzen?</span>
                          <button type="button" class="btn btn-rose btn-sm" id="ash-confirm-replace-btn">Ja, neu wählen</button>
                          <button type="button" class="btn btn-secondary btn-sm" id="ash-cancel-replace-btn">Abbrechen</button>
                        </div>`
                      : `<button type="button" class="btn btn-secondary btn-sm" id="ash-replace-focus-btn" title="Single-Focus-Regel: Nur 1 aktives 90-Tage-Thema gleichzeitig">🔓 Fokus ersetzen</button>`
                  }
                </div>`
              : ''
          }
        </div>

        <div class="ash-state-pills" aria-label="Status-Maschine Übersicht">
          <span class="ash-state-chip">NEW <b>${stats.counts.NEW}</b></span>
          <span class="ash-state-chip">STUDIED (48h) <b>${stats.counts.STUDIED}</b></span>
          <span class="ash-state-chip">APPLIED <b>${stats.counts.APPLIED}</b></span>
          <span class="ash-state-chip">TAUGHT <b>${stats.counts.TAUGHT}</b></span>
          <span class="ash-state-chip">MASTERED <b>${stats.counts.MASTERED}</b></span>
          <span class="ash-state-chip ${stats.counts.EXPIRED_DECAYED > 0 ? 'danger' : ''}">EXPIRED_DECAYED <b>${stats.counts.EXPIRED_DECAYED}</b></span>
        </div>

        <div class="ash-phase-tabs" role="tablist">
          ${phases
            .map(
              (p) => `
              <button type="button" class="ash-phase-btn ${store.uiPhase === p.id ? 'active' : ''}" data-ash-phase="${
                p.id
              }" ${!topic && p.id !== 'phase1' ? 'disabled title="Erst Phase 1 (90-Tage-Fokus) abschließen"' : ''}>
                <span>${p.label}</span>
                <span class="ash-phase-pill">${p.badge}</span>
              </button>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderPhase1() {
    const topic = store.activeTopic;
    const draft = store.interviewDraft;

    let onboardingHtml = '';
    if (draft && !topic) {
      const q = draft.currentQ;
      onboardingHtml = `
        <div class="card panel ash-card">
          <div class="panel-header">
            <div>
              <h3>🤖 KI-Kontext-Interview (Nur hier Multiple Choice!)</h3>
              <p class="muted">Zielproblem: „${escapeHtml(draft.problemStatement)}“</p>
            </div>
            <span class="badge">${draft.history.length + 1} / 4</span>
          </div>
          ${
            draft.loading
              ? `<p class="muted">⏳ Diagnostik-Coach analysiert deinen Kontext…</p>`
              : `
                <p class="ash-question-text">${escapeHtml(q?.question || '')}</p>
                <div class="ash-mc-grid">
                  ${(q?.options || [])
                    .map(
                      (opt) => `
                      <button type="button" class="ash-mc-option" data-ash-mc-answer="${escapeHtml(
                        `${opt.key}: ${opt.label}`
                      )}">
                        <span class="ash-mc-key">${escapeHtml(opt.key)}</span>
                        <span>${escapeHtml(opt.label)}</span>
                      </button>`
                    )
                    .join('')}
                </div>
                <div class="ash-custom-e">
                  <label class="field-label" for="ash-interview-e-input">Option E: Eigene Beschreibung</label>
                  <div class="ash-inline-form">
                    <input type="text" id="ash-interview-e-input" placeholder="Eigene Situation konkret formulieren…" />
                    <button type="button" class="btn btn-secondary" id="ash-interview-e-btn">E übernehmen →</button>
                  </div>
                </div>
                ${
                  draft.history.length >= 2
                    ? `<div style="margin-top:0.75rem;">
                        <button type="button" class="btn btn-dark btn-sm" id="ash-interview-finish-early-btn">🎯 Nach ${draft.history.length} Antworten jetzt 90-Tage-Fokus generieren</button>
                      </div>`
                    : ''
                }
              `
          }
        </div>
      `;
    } else if (!topic) {
      onboardingHtml = `
        <div class="card panel ash-card">
          <h3>🔒 Feature 1.1: 90-Tage-Problem-Gatekeeper (Just-in-Time)</h3>
          <p class="ash-gatekeeper-prompt">
            „Welches konkrete Problem im echten Leben hilft dir dieses Vokabel-Thema genau jetzt zu lösen?“
          </p>
          <textarea id="ash-problem-input" rows="3" placeholder="Beispiel: Kundengespräche & Preisverhandlungen auf Englisch führen, ohne bei Rückfragen zu stocken…"></textarea>
          ${store.gatekeeperError ? `<p class="ash-error-text" id="ash-gatekeeper-error">${escapeHtml(store.gatekeeperError)}</p>` : ''}
          <div class="ash-preset-chips">
            <button type="button" class="chip" data-ash-preset="Kundengespräche & Preisverhandlungen auf Englisch verhandeln">💼 Kundengespräche verhandeln</button>
            <button type="button" class="chip" data-ash-preset="Arztgespräche & medizinische Termine souverän auf Englisch meistern">🩺 Arztgespräche im Alltag</button>
            <button type="button" class="chip" data-ash-preset="Englisch-Abitur Erörterung & mündliche Prüfung präzise argumentieren">🎓 Abitur Argumentation (B2/C1)</button>
          </div>
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-start-interview-btn">KI-Kontext-Interview starten →</button>
          </div>
        </div>
      `;
    } else {
      onboardingHtml = `
        <div class="card panel ash-card">
          <div class="panel-header">
            <div>
              <h3>✅ Aktiver 90-Tage-Fokus gesperrt (1-Deck-Regel)</h3>
              <p class="muted">${escapeHtml(topic.focusSummary)}</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase2-btn">Zu Phase 2 (Studieren) →</button>
          </div>
          <p>${escapeHtml(topic.rationale)}</p>
          <p class="muted" style="margin-top:0.4rem;">Parallele Ablenkungs-Decks sind blockiert, bis du diesen 90-Tage-Fokus abschließt oder oben explizit ersetzt.</p>
        </div>
      `;
    }

    const extractorHtml = topic
      ? `
      <div class="card panel ash-card">
        <h3>🏛️ Feature 2.5: „Bucharchitekt“ — AI Content Extractor</h3>
        <p class="muted">Nenne eine Person, einen Podcast, ein Buch oder füge Text ein — extrahiert gezielt Hochhebel-Vokabular & Mental Models für deinen Fokus.</p>
        <div class="ash-extractor-grid">
          <input type="text" id="ash-extractor-source" placeholder="Quelle / Expert:in (z. B. Chris Voss Negotiation, Financial Times…)" />
          <textarea id="ash-extractor-notes" rows="2" placeholder="Optional: Schlüsselzitate oder Fachbegriffe einfügen…"></textarea>
        </div>
        <div class="btn-row" style="margin-top:0.6rem;">
          <button type="button" class="btn btn-secondary" id="ash-run-extractor-btn">🏛️ Vokabeln & Mental Models extrahieren</button>
        </div>
        ${
          store.extractedModules.length
            ? `<div class="ash-extracted-list">
                ${store.extractedModules
                  .slice(0, 3)
                  .map(
                    (m) => `
                  <div class="ash-extracted-card">
                    <strong>${escapeHtml(m.module_title)}</strong>
                    <div class="ash-extracted-tags">
                      ${(m.words || []).map((w) => `<span class="badge">${escapeHtml(w.word)}</span>`).join('')}
                    </div>
                    ${
                      m.mental_models?.length
                        ? `<p class="muted" style="font-size:0.84rem;margin-top:0.35rem;">Mental Models: ${escapeHtml(
                            m.mental_models.join(' · ')
                          )}</p>`
                        : ''
                    }
                  </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>
    `
      : '';

    return onboardingHtml + extractorHtml;
  }

  function renderPhase2() {
    const session = getTodaySession();
    const studiedTodayCount = session.studiedVocabIds.length;
    const capReached = studiedTodayCount >= DAILY_NEW_CAP;
    const cursor = ensureStudyCursor();
    const vocabMap = getVocabMap();
    const vocab = cursor ? vocabMap.get(cursor.vocabId) : null;
    const item = cursor ? store.items[cursor.vocabId] : null;

    let studyCardHtml = '';
    if (capReached) {
      studyCardHtml = `
        <div class="card panel ash-card ash-cap-locked">
          <h3>🛑 Tagesdosis erreicht: ${studiedTodayCount} / ${DAILY_NEW_CAP} Vokabeln</h3>
          <p>Hippocampus-Konsolidierung über Nacht aktiv. Passives Weiterkonsumieren über 10 neue Wörter hinaus ist gesperrt.</p>
          <p class="muted">Nutze jetzt die 3 Schluss-Reflexionen, exportiere deinen Action Step in den Kalender oder wechsle in Phase 3 (48h Anwendung).</p>
        </div>
      `;
    } else if (!cursor || !vocab || !item) {
      studyCardHtml = `
        <div class="card panel ash-card">
          <h3>🎯 Alle aktuellen Fokus-Wörter studiert!</h3>
          <p class="muted">Nutze in Phase 1 den „Bucharchitekt“-Extractor für neues Fachvokabular oder trainiere deine offenen Wörter in Phase 3 &amp; 4.</p>
          <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase3-btn">Zu Phase 3 (48h Apply Queue) →</button>
        </div>
      `;
    } else if (cursor.step === 'priming') {
      const primingQ = buildSituationalPrimingPrompt(vocab, store.activeTopic?.problemStatement);
      studyCardHtml = `
        <div class="card panel ash-card" data-ash-study-step="priming">
          <div class="panel-header">
            <div>
              <span class="badge badge-accent">Schritt 1/3 · Pre-Study Priming (Dopamin-Trigger)</span>
              ${
                item.state === ASH_STATES.EXPIRED_DECAYED
                  ? `<span class="badge ash-badge-decayed">🔁 Re-Study nach 48h-Verfall</span>`
                  : ''
              }
            </div>
            <span class="muted">Tagesdosis: <strong>${studiedTodayCount} / ${DAILY_NEW_CAP}</strong></span>
          </div>
          <p class="ash-priming-prompt">${escapeHtml(primingQ)}</p>
          <label class="field-label" for="ash-priming-guess">Dein spontaner Rate-Versuch / mentaler Suchanker (kein Multiple Choice, kein „Wusste ich“):</label>
          <input type="text" id="ash-priming-guess" value="${escapeHtml(
            cursor.primingGuess || ''
          )}" placeholder="Schreibe deine Vermutung oder ein englisches Stichwort…" />
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-priming-reveal-btn">Antwort aufdecken &amp; einprägen →</button>
          </div>
        </div>
      `;
    } else if (cursor.step === 'reveal') {
      studyCardHtml = `
        <div class="card panel ash-card" data-ash-study-step="reveal">
          <div class="panel-header">
            <span class="badge badge-accent">Schritt 2/3 · Bewusstes Einprägen</span>
            <span class="badge">${escapeHtml(vocab.level)} · ${escapeHtml(vocab.pos || 'word')}</span>
          </div>
          <div class="ash-reveal-box">
            <div class="ash-reveal-word-row">
              <h2 class="ash-reveal-word">${escapeHtml(vocab.word)}</h2>
              <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-study-btn">🔊 Anhören</button>
            </div>
            ${vocab.phonetic ? `<p class="muted">${escapeHtml(vocab.phonetic)}</p>` : ''}
            <p class="ash-reveal-translation"><strong>Bedeutung:</strong> ${escapeHtml(vocab.translation)}</p>
            ${vocab.example ? `<p class="ash-reveal-example">„${escapeHtml(vocab.example)}“</p>` : ''}
            ${vocab.contextHint ? `<p class="muted">${escapeHtml(vocab.contextHint)}</p>` : ''}
          </div>
          <p class="muted">Kein „Wusste ich“-Abhaken: Du musst das Wort gleich ohne Vorlage rekonstruieren.</p>
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-hide-franklin-btn">🙈 Karte komplett ausblenden &amp; rekonstruieren →</button>
          </div>
        </div>
      `;
    } else if (cursor.step === 'franklin') {
      studyCardHtml = `
        <div class="card panel ash-card" data-ash-study-step="franklin">
          <div class="panel-header">
            <span class="badge badge-accent">Schritt 3/3 · Verdeckte Franklin-Rekonstruktion</span>
            <span class="muted">Vorlage verborgen 🔒</span>
          </div>
          <p class="muted">Rekonstruiere Wort, Bedeutung und einen eigenen englischen Beispielsatz frei aus dem Gedächtnis:</p>
          <div class="ash-franklin-form">
            <div>
              <label class="field-label" for="ash-franklin-word">1. Englisches Zielwort</label>
              <input type="text" id="ash-franklin-word" value="${escapeHtml(cursor.franklinWord || '')}" placeholder="Exaktes englisches Wort eintippen…" />
            </div>
            <div>
              <label class="field-label" for="ash-franklin-meaning">2. Bedeutung in eigenen Worten</label>
              <input type="text" id="ash-franklin-meaning" value="${escapeHtml(cursor.franklinMeaning || '')}" placeholder="Was bedeutet es genau?" />
            </div>
            <div>
              <label class="field-label" for="ash-franklin-sentence">3. Eigener englischer Anwendungssatz</label>
              <textarea id="ash-franklin-sentence" rows="2" placeholder="Schreibe einen eigenen englischen Satz für deinen 90-Tage-Fokus…">${escapeHtml(
                cursor.franklinSentence || ''
              )}</textarea>
            </div>
          </div>
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-franklin-compare-btn">🔍 Vergleichen &amp; Lücken prüfen</button>
          </div>
        </div>
      `;
    } else {
      const wordMatch = normalizeToken(cursor.franklinWord) === normalizeToken(vocab.word);
      const sentenceHasWord = containsTargetWordOrStem(cursor.franklinSentence, vocab.word);
      studyCardHtml = `
        <div class="card panel ash-card" data-ash-study-step="compare">
          <div class="panel-header">
            <span class="badge badge-accent">Side-by-Side Vergleich (Franklin-Check)</span>
            <span class="badge ${wordMatch && sentenceHasWord ? 'ash-badge-green' : 'ash-badge-amber'}">${
              wordMatch ? 'Zielwort exakt' : 'Schreibweise prüfen!'
            }</span>
          </div>
          <div class="ash-compare-grid">
            <div class="ash-compare-col">
              <h4>Deine Rekonstruktion</h4>
              <p><strong>Wort:</strong> ${escapeHtml(cursor.franklinWord)}</p>
              <p><strong>Bedeutung:</strong> ${escapeHtml(cursor.franklinMeaning)}</p>
              <p><strong>Eigener Satz:</strong> ${escapeHtml(cursor.franklinSentence)}</p>
            </div>
            <div class="ash-compare-col ref">
              <h4>Original-Referenz</h4>
              <p><strong>Wort:</strong> ${escapeHtml(vocab.word)}</p>
              <p><strong>Bedeutung:</strong> ${escapeHtml(vocab.translation)}</p>
              <p><strong>Beispiel:</strong> ${escapeHtml(vocab.example || '—')}</p>
            </div>
          </div>
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-secondary" id="ash-franklin-retry-btn">↩️ Nochmal verdeckt schreiben</button>
            <button type="button" class="btn btn-primary" id="ash-commit-studied-btn">⏱️ Als STUDIED speichern &amp; 48h-Timer starten</button>
          </div>
        </div>
      `;
    }

    const synthesisHtml = `
      <div class="card panel ash-card">
        <div class="panel-header">
          <div>
            <h3>🧠 Tägliche Synthese (3 Reflexionen + 1 Kalender-Schritt)</h3>
            <p class="muted">Verankert die maximal 10 heutigen Wörter in echte Handlung (kein passiver In-App To-Do-Speicher).</p>
          </div>
          <span class="badge">Dosis: ${studiedTodayCount}/${DAILY_NEW_CAP}</span>
        </div>
        <div class="ash-reflection-grid">
          <div>
            <label class="field-label" for="ash-ref-surprised">1. Was hat mich heute sprachlich überrascht?</label>
            <textarea id="ash-ref-surprised" rows="2">${escapeHtml(session.reflections?.surprised || '')}</textarea>
          </div>
          <div>
            <label class="field-label" for="ash-ref-misused">2. Welches Wort habe ich bisher falsch verwendet oder falsch eingeschätzt?</label>
            <textarea id="ash-ref-misused" rows="2">${escapeHtml(session.reflections?.misused || '')}</textarea>
          </div>
          <div>
            <label class="field-label" for="ash-ref-commit">3. Welchen einen Ausdruck setze ich heute konkret ein?</label>
            <textarea id="ash-ref-commit" rows="2">${escapeHtml(session.reflections?.commitExpression || '')}</textarea>
          </div>
        </div>

        <div class="ash-action-step-box">
          <h4>📅 Feature 2.4: Konkreter Action Step (innerhalb 48h in deinen Kalender)</h4>
          <div class="ash-inline-form">
            <input type="text" id="ash-action-step" value="${escapeHtml(
              session.actionStep || ''
            )}" placeholder="z. B. Heute 3 neue Verhandlungs-Phrasen in echter E-Mail an Kunden verwenden" />
            <input type="datetime-local" id="ash-action-datetime" value="${escapeHtml(
              session.actionScheduledAt || toLocalDateTimeInputValue(Date.now() + 18 * 3600 * 1000)
            )}" />
          </div>
          <div class="btn-row" style="margin-top:0.65rem;">
            <button type="button" class="btn btn-primary btn-sm" id="ash-download-ics-btn">📅 .ics Kalender-Export laden</button>
            <button type="button" class="btn btn-secondary btn-sm" id="ash-open-gcal-btn">🗓️ Google Calendar Termin öffnen</button>
            <button type="button" class="btn btn-secondary btn-sm" id="ash-save-synthesis-btn">💾 Reflexion sichern</button>
          </div>
        </div>
      </div>
    `;

    const b = session.briefing;
    const briefingHtml = `
      <div class="card panel ash-card">
        <div class="panel-header">
          <div>
            <h3>📰 Feature 2.5: Automated Daily Briefing</h3>
            <p class="muted">Kurzer englischer Lesetext mit deinen Fokus-Wörtern + offene aktive Abruf-Frage (kein MC).</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="ash-generate-briefing-btn">📰 Briefing generieren</button>
        </div>
        ${
          b
            ? `<div class="ash-briefing-body">
                <h4>${escapeHtml(b.title)}</h4>
                <p class="ash-briefing-text">${escapeHtml(b.english_text)}</p>
                <div class="btn-row" style="margin:0.45rem 0;">
                  <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-briefing-btn">🔊 Briefing vorlesen</button>
                  ${(b.target_words || []).map((w) => `<span class="badge badge-accent">${escapeHtml(w)}</span>`).join('')}
                </div>
                <p><strong>Aktive Abruf-Frage:</strong> ${escapeHtml(b.recall_question)}</p>
                <div class="ash-inline-form" style="margin-top:0.45rem;">
                  <input type="text" id="ash-briefing-answer" value="${escapeHtml(
                    session.briefingAnswer || ''
                  )}" placeholder="Formuliere deine englische Antwort…" />
                  <button type="button" class="btn btn-primary btn-sm" id="ash-check-briefing-btn">Antwort prüfen</button>
                </div>
                ${session.briefingFeedback ? `<p class="ash-feedback-ok">${escapeHtml(session.briefingFeedback)}</p>` : ''}
              </div>`
            : `<p class="muted">Klicke auf „Briefing generieren“, um deinen heutigen Mikro-Lesetext zu starten.</p>`
        }
      </div>
    `;

    return `
      <div class="card panel ash-dose-bar">
        <span>📅 Tagesdosis-Regel: <strong>${studiedTodayCount} / ${DAILY_NEW_CAP}</strong> neue Wörter heute</span>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.min(
          100,
          (studiedTodayCount / DAILY_NEW_CAP) * 100
        )}%"></div></div>
      </div>
      ${studyCardHtml}
      ${synthesisHtml}
      ${briefingHtml}
    `;
  }

  function renderPhase3() {
    const vocabMap = getVocabMap();
    const items = getTopicItems();
    const studiedQueue = items
      .filter((it) => it.state === ASH_STATES.STUDIED)
      .sort((a, b) => new Date(a.application_deadline_at) - new Date(b.application_deadline_at));
    const appliedQueue = items.filter((it) => it.state === ASH_STATES.APPLIED);
    const decayedQueue = items.filter((it) => it.state === ASH_STATES.EXPIRED_DECAYED);

    if (!store.phase3TargetId && (studiedQueue.length || appliedQueue.length)) {
      if (studiedQueue.length) {
        store.phase3TargetId = studiedQueue[0].vocab_id;
        store.phase3Mode = 'proof_a';
      } else if (appliedQueue.length) {
        store.phase3TargetId = appliedQueue[0].vocab_id;
        store.phase3Mode = 'mirror';
        store.mirrorSession = { vocabId: appliedQueue[0].vocab_id, round: 1, transcript: [], lastEval: null };
      }
    }

    const activeItem = store.phase3TargetId ? store.items[store.phase3TargetId] : null;
    const activeVocab = store.phase3TargetId ? vocabMap.get(store.phase3TargetId) : null;

    let workAreaHtml = '';
    if (activeItem && activeVocab && activeItem.state === ASH_STATES.STUDIED) {
      const cd = formatCountdown(activeItem.application_deadline_at);
      const isRoleplay = store.phase3Mode === 'proof_b';
      workAreaHtml = `
        <div class="card panel ash-card">
          <div class="panel-header">
            <div>
              <span class="badge badge-accent">STUDIED → APPLIED (48h Nachweis)</span>
              <h3>${escapeHtml(activeVocab.word)} <span class="muted">(${escapeHtml(activeVocab.translation)})</span></h3>
            </div>
            <span class="badge ${cd.urgencyClass}" data-ash-countdown="${escapeHtml(
              activeItem.application_deadline_at
            )}">⏱️ ${cd.label}</span>
          </div>
          <div class="segmented" style="margin-bottom:0.75rem;">
            <button type="button" class="seg-btn ${!isRoleplay ? 'active' : ''}" id="ash-mode-proof-a">Option A: Echtwelt-Satz loggen</button>
            <button type="button" class="seg-btn ${isRoleplay ? 'active' : ''}" id="ash-mode-proof-b">Option B: Live-Situations-Simulation</button>
          </div>
          ${
            isRoleplay
              ? `<p class="ash-roleplay-prompt">🎭 <strong>Micro-Roleplay (ohne Hilfen):</strong> Reagiere in 1–2 englischen Sätzen direkt auf diese Situation zu deinem Fokus („${escapeHtml(
                  store.activeTopic?.problemStatement || 'Praxis'
                )}“) und baue „<strong>${escapeHtml(
                  activeVocab.word
                )}</strong>“ natürlich ein: <em>„Can we revisit the current timeline and agree on the next concrete step?“</em></p>`
              : `<p>Kopiere oder sprich den echten Satz ein, in dem du „<strong>${escapeHtml(
                  activeVocab.word
                )}</strong>“ heute wirklich (Mail, Chat, Call, Gespräch) eingesetzt hast:</p>`
          }
          <textarea id="ash-proof-input" rows="3" placeholder="Dein englischer Echtwelt- oder Simulationssatz mit „${escapeHtml(
            activeVocab.word
          )}“…"></textarea>
          ${activeItem.last_feedback ? `<p class="ash-feedback-warn">${escapeHtml(activeItem.last_feedback)}</p>` : ''}
          <div class="btn-row" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="ash-proof-mic-btn">🎙️ Einsprechen (EN)</button>
            <button type="button" class="btn btn-primary" id="ash-submit-proof-btn">Anwendung prüfen → APPLIED</button>
          </div>
        </div>
      `;
    } else if (activeItem && activeVocab && activeItem.state === ASH_STATES.APPLIED) {
      const mSess =
        store.mirrorSession?.vocabId === activeVocab.id
          ? store.mirrorSession
          : { vocabId: activeVocab.id, round: 1, transcript: [], lastEval: null };
      store.mirrorSession = mSess;
      workAreaHtml = `
        <div class="card panel ash-card">
          <div class="panel-header">
            <div>
              <span class="badge badge-accent">Feature 3.2 · Spiegeltest (APPLIED → TAUGHT)</span>
              <h3>Erkläre „${escapeHtml(activeVocab.word)}“ (Runde ${mSess.round})</h3>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-mirror-btn">🔊 Aussprache</button>
          </div>
          <p class="ash-mirror-prompt">
            „Erkläre mir in eigenen Worten, was <strong>${escapeHtml(
              activeVocab.word
            )}</strong> genau bedeutet, wann man es nutzt und worin der Unterschied zu ähnlichen Wörtern liegt.“
          </p>
          ${
            mSess.transcript.length
              ? `<div class="ash-mirror-chat">
                  ${mSess.transcript
                    .map(
                      (msg) => `
                    <div class="ash-chat-msg ${msg.role}">
                      <strong>${msg.role === 'user' ? 'Du' : 'Kritischer Schüler (KI)'}:</strong>
                      <span>${escapeHtml(msg.text)}</span>
                    </div>`
                    )
                    .join('')}
                </div>`
              : ''
          }
          ${
            mSess.lastEval && !mSess.lastEval.passed
              ? `<div class="ash-feedback-warn">
                  <strong>Lücken erkannt:</strong> ${escapeHtml((mSess.lastEval.gaps_detected || []).join(' · '))}
                </div>`
              : ''
          }
          <textarea id="ash-mirror-input" rows="3" placeholder="Erkläre Bedeutung, Register/Anlass und Unterschied zu ähnlichen Ausdrücken…"></textarea>
          <div class="btn-row" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="ash-mirror-mic-btn">🎙️ Mündlich erklären</button>
            <button type="button" class="btn btn-primary" id="ash-submit-mirror-btn">🪞 Erklärung prüfen (Prompt B)</button>
          </div>
        </div>
      `;
    } else if (activeItem && activeItem.state === ASH_STATES.TAUGHT) {
      workAreaHtml = `
        <div class="card panel ash-card">
          <h3>🪞 „${escapeHtml(activeVocab?.word || '')}“ ist TAUGHT!</h3>
          <p>${escapeHtml(activeItem.last_feedback || 'Spiegeltest erfolgreich bestanden.')}</p>
          <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase4-btn">Zu Phase 4 (7× Mastery-Serie) →</button>
        </div>
      `;
    } else {
      workAreaHtml = `
        <div class="card panel ash-card">
          <h3>⏳ Keine offenen 48h-Wörter gewählt</h3>
          <p class="muted">Studiere in Phase 2 neue Wörter (dann startet jeweils der 48h-Timer) oder wähle unten ein Wort aus.</p>
        </div>
      `;
    }

    return `
      ${workAreaHtml}
      <div class="card panel ash-card">
        <h3>⏱️ 48h-Anwendungs-Warteschlange (${studiedQueue.length} STUDIED · ${appliedQueue.length} bereit für Spiegeltest)</h3>
        ${
          !studiedQueue.length && !appliedQueue.length
            ? `<p class="muted">Aktuell warten keine Wörter in Phase 3.</p>`
            : `<div class="ash-queue-list">
                ${studiedQueue
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    const cd = formatCountdown(it.application_deadline_at);
                    return `
                      <div class="ash-queue-row">
                        <div>
                          <strong>${escapeHtml(w.word)}</strong> <span class="muted">(${escapeHtml(w.translation)})</span>
                          <span class="badge ${cd.urgencyClass}" data-ash-countdown="${escapeHtml(
                            it.application_deadline_at
                          )}">⏱️ ${cd.label}</span>
                        </div>
                        <div class="btn-row">
                          <button type="button" class="btn btn-secondary btn-sm" data-ash-sim-decay="${escapeHtml(
                            w.id
                          )}" title="QA / Demo: Simuliert Ablauf der 48h-Frist">⏩ 48h Verfall simulieren</button>
                          <button type="button" class="btn btn-primary btn-sm" data-ash-open-proof="${escapeHtml(
                            w.id
                          )}">Anwenden →</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
                ${appliedQueue
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    return `
                      <div class="ash-queue-row">
                        <div>
                          <strong>${escapeHtml(w.word)}</strong> <span class="badge badge-accent">APPLIED</span>
                          <span class="muted">Nachweis: „${escapeHtml((it.application_proof || '').slice(0, 60))}“</span>
                        </div>
                        <button type="button" class="btn btn-primary btn-sm" data-ash-open-mirror="${escapeHtml(
                          w.id
                        )}">🪞 Spiegeltest →</button>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
      ${
        decayedQueue.length
          ? `<div class="card panel ash-card ash-decay-panel">
              <h3>🚨 EXPIRED_DECAYED — Verfallen nach 48h (${decayedQueue.length})</h3>
              <p class="muted">Ungenutztes Wissen verfällt nach 48 Stunden. Diese Wörter müssen in Phase 2 erneut aktiv rekonstruiert werden.</p>
              <div class="ash-queue-list">
                ${decayedQueue
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    return `
                      <div class="ash-queue-row">
                        <div>
                          <strong>${escapeHtml(w.word)}</strong> <span class="badge ash-badge-decayed">EXPIRED_DECAYED</span>
                        </div>
                        <button type="button" class="btn btn-rose btn-sm" data-ash-restudy="${escapeHtml(
                          w.id
                        )}">🔁 Neu studieren (Phase 2)</button>
                      </div>`;
                  })
                  .join('')}
              </div>
            </div>`
          : ''
      }
    `;
  }

  function renderPhase4() {
    const vocabMap = getVocabMap();
    const items = getTopicItems();
    const masteryPool = items.filter((it) => it.state === ASH_STATES.TAUGHT || it.state === ASH_STATES.MASTERED);
    const activeTaught = items.filter((it) => it.state === ASH_STATES.TAUGHT);

    if (!store.phase4State && activeTaught.length) {
      store.phase4TargetId = activeTaught[0].vocab_id;
      store.phase4State = {
        vocabId: activeTaught[0].vocab_id,
        hintUsed: false,
        input: '',
        feedback: null,
        passedThisRun: false,
      };
    }

    const p4 = store.phase4State;
    const activeVocab = p4 ? vocabMap.get(p4.vocabId) : null;
    const activeItem = p4 ? store.items[p4.vocabId] : null;

    let drillHtml = '';
    if (p4 && activeVocab && activeItem) {
      const cloze = activeVocab.example
        ? redactTargetWord(activeVocab.example, activeVocab.word)
        : `Setze das passende englische Wort für „${activeVocab.translation}“ ein: _____`;
      const streak = activeItem.consecutive_flawless_count || 0;
      const threshold = activeItem.mastery_threshold || DEFAULT_MASTERY_THRESHOLD;
      const dots = Array.from({ length: threshold }, (_, i) => i < streak);

      drillHtml = `
        <div class="card panel ash-card">
          <div class="panel-header">
            <div>
              <span class="badge badge-accent">Phase 4 · „Practice Until You Cannot Get It Wrong“</span>
              <h3>Aktive Produktion (Kein Multiple Choice!)</h3>
            </div>
            <div class="ash-streak-dots" title="Fehlerfreie Abrufe über getrennte Tage">
              ${dots.map((filled) => `<span class="ash-dot ${filled ? 'filled' : ''}"></span>`).join('')}
              <strong style="margin-left:0.35rem;">${streak} / ${threshold}</strong>
            </div>
          </div>
          <p class="ash-mastery-cloze">Lückentext / Kontext: „${escapeHtml(cloze)}“</p>
          <p class="muted">Deutsche Bedeutung: <strong>${escapeHtml(
            redactTargetWord(activeVocab.translation, activeVocab.word)
          )}</strong> (${escapeHtml(activeVocab.pos || 'word')})</p>
          ${
            p4.hintUsed
              ? `<p class="ash-feedback-warn">💡 Hinweis: Anfangsbuchstabe „${escapeHtml(
                  activeVocab.word.slice(0, 2)
                )}…“ (${activeVocab.word.length} Buchstaben) — Streak wurde auf 0 zurückgesetzt.</p>`
              : ''
          }
          <input type="text" id="ash-mastery-input" value="${escapeHtml(
            p4.input || ''
          )}" placeholder="Englisches Zielwort oder vollständigen Antwortsatz fehlerfrei eintippen…" />
          ${
            p4.feedback
              ? `<p class="${p4.feedback.ok ? 'ash-feedback-ok' : 'ash-feedback-warn'}">${escapeHtml(
                  p4.feedback.text
                )}</p>`
              : ''
          }
          <div class="btn-row" style="margin-top:0.8rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="ash-mastery-mic-btn">🎙️ Sprechen (EN)</button>
            <button type="button" class="btn btn-secondary btn-sm" id="ash-mastery-hint-btn">💡 Hinweis zeigen (Serie → 0!)</button>
            <button type="button" class="btn btn-primary" id="ash-mastery-check-btn">Fehlerfrei prüfen →</button>
          </div>
        </div>
      `;
    } else {
      drillHtml = `
        <div class="card panel ash-card">
          <h3>🏆 Phase 4 Wartepool</h3>
          <p class="muted">Bestehe zuerst in Phase 3 den Spiegeltest (APPLIED → TAUGHT), damit Wörter hier ins 7× Null-Fehler-Training gelangen.</p>
        </div>
      `;
    }

    return `
      ${drillHtml}
      <div class="card panel ash-card">
        <h3>📊 Mastery-Fortschritt (${masteryPool.length} Wörter in TAUGHT/MASTERED)</h3>
        ${
          !masteryPool.length
            ? `<p class="muted">Noch keine Wörter im Status TAUGHT oder MASTERED.</p>`
            : `<div class="ash-queue-list">
                ${masteryPool
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    const isMastered = it.state === ASH_STATES.MASTERED;
                    return `
                      <div class="ash-queue-row">
                        <div>
                          <strong>${escapeHtml(w.word)}</strong>
                          <span class="badge ${isMastered ? 'ash-badge-green' : 'badge-accent'}">${it.state}</span>
                          <span class="muted">Streak: ${it.consecutive_flawless_count || 0}/${
                      it.mastery_threshold || DEFAULT_MASTERY_THRESHOLD
                    }</span>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" data-ash-drill-mastery="${escapeHtml(
                          w.id
                        )}">Trainieren</button>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  function startMicForElement(inputId, lang = 'en-US') {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast?.('🎙️ Browser-Mikrofon (Web Speech API) hier nicht verfügbar — bitte Textfeld nutzen.');
      return;
    }
    try {
      if (activeMic) activeMic.stop();
      const rec = new SpeechRec();
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (evt) => {
        const spoken = evt.results?.[0]?.[0]?.transcript || '';
        const el = document.getElementById(inputId);
        if (el && spoken) {
          el.value = el.value ? `${el.value} ${spoken}` : spoken;
          showToast?.(`🎙️ Erkannt: „${spoken}“`);
        }
      };
      rec.onerror = () => showToast?.('🎙️ Mikrofon konnte nichts verstehen — Textfeld bleibt aktiv.');
      activeMic = rec;
      rec.start();
      showToast?.('🎙️ Aufnahme läuft — bitte deutlich sprechen…');
    } catch {
      showToast?.('🎙️ Mikrofon-Start fehlgeschlagen.');
    }
  }

  function wireEvents() {
    if (!hostEl) return;

    hostEl.querySelectorAll('[data-ash-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        store.uiPhase = btn.dataset.ashPhase;
        saveToStorage();
        renderCurrent();
      });
    });

    document.getElementById('ash-replace-focus-btn')?.addEventListener('click', () => {
      store.unlockConfirmOpen = true;
      renderCurrent();
    });
    document.getElementById('ash-cancel-replace-btn')?.addEventListener('click', () => {
      store.unlockConfirmOpen = false;
      renderCurrent();
    });
    document.getElementById('ash-confirm-replace-btn')?.addEventListener('click', () => {
      store.activeTopic = null;
      store.interviewDraft = null;
      store.studyCursor = null;
      store.unlockConfirmOpen = false;
      store.uiPhase = 'phase1';
      saveToStorage();
      onStatsChanged?.();
      renderCurrent();
    });

    // Phase 1 events
    hostEl.querySelectorAll('[data-ash-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = document.getElementById('ash-problem-input');
        if (ta) ta.value = chip.dataset.ashPreset || '';
      });
    });
    document.getElementById('ash-start-interview-btn')?.addEventListener('click', () => {
      const ta = document.getElementById('ash-problem-input');
      startInterview(ta?.value || '');
    });
    hostEl.querySelectorAll('[data-ash-mc-answer]').forEach((optBtn) => {
      optBtn.addEventListener('click', () => {
        submitInterviewAnswer(optBtn.dataset.ashMcAnswer, false);
      });
    });
    document.getElementById('ash-interview-e-btn')?.addEventListener('click', () => {
      const inp = document.getElementById('ash-interview-e-input');
      submitInterviewAnswer(`E: ${inp?.value || ''}`, false);
    });
    document.getElementById('ash-interview-finish-early-btn')?.addEventListener('click', () => {
      const inp = document.getElementById('ash-interview-e-input');
      const custom = inp?.value?.trim();
      submitInterviewAnswer(custom ? `E: ${custom}` : 'Fokus auf Basis der bisherigen Antworten abschließen', true);
    });
    document.getElementById('ash-goto-phase2-btn')?.addEventListener('click', () => {
      store.uiPhase = 'phase2';
      renderCurrent();
    });
    document.getElementById('ash-run-extractor-btn')?.addEventListener('click', () => {
      const src = document.getElementById('ash-extractor-source')?.value || '';
      const notes = document.getElementById('ash-extractor-notes')?.value || '';
      runContentExtractor(src, notes);
    });

    // Phase 2 events
    document.getElementById('ash-goto-phase3-btn')?.addEventListener('click', () => {
      store.uiPhase = 'phase3';
      renderCurrent();
    });
    document.getElementById('ash-priming-reveal-btn')?.addEventListener('click', () => {
      const guess = document.getElementById('ash-priming-guess')?.value?.trim() || '';
      if (!guess) {
        showToast?.('Bitte tippe zuerst deine spontane Vermutung ein (Priming vor Aufdecken!).');
        return;
      }
      store.studyCursor.primingGuess = guess;
      store.studyCursor.step = 'reveal';
      saveToStorage();
      renderCurrent();
    });
    document.getElementById('ash-speak-study-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.studyCursor?.vocabId);
      if (w) speakEnglish(w.word);
    });
    document.getElementById('ash-hide-franklin-btn')?.addEventListener('click', () => {
      store.studyCursor.step = 'franklin';
      saveToStorage();
      renderCurrent();
    });
    document.getElementById('ash-franklin-compare-btn')?.addEventListener('click', () => {
      const fw = document.getElementById('ash-franklin-word')?.value?.trim() || '';
      const fm = document.getElementById('ash-franklin-meaning')?.value?.trim() || '';
      const fs = document.getElementById('ash-franklin-sentence')?.value?.trim() || '';
      if (!fw || !fm || fs.split(/\s+/).filter(Boolean).length < 3) {
        showToast?.('Bitte Wort, eigene Bedeutung und einen ganzen englischen Beispielsatz (mind. 3 Wörter) eingeben.');
        return;
      }
      store.studyCursor.franklinWord = fw;
      store.studyCursor.franklinMeaning = fm;
      store.studyCursor.franklinSentence = fs;
      store.studyCursor.step = 'compare';
      saveToStorage();
      renderCurrent();
    });
    document.getElementById('ash-franklin-retry-btn')?.addEventListener('click', () => {
      store.studyCursor.step = 'franklin';
      saveToStorage();
      renderCurrent();
    });
    document.getElementById('ash-commit-studied-btn')?.addEventListener('click', () => {
      const c = store.studyCursor;
      const item = c ? store.items[c.vocabId] : null;
      if (!item) return;
      const nowMs = Date.now();
      item.state = ASH_STATES.STUDIED;
      item.studied_at = new Date(nowMs).toISOString();
      item.application_deadline_at = new Date(nowMs + FORTY_EIGHT_HOURS_MS).toISOString();
      item.priming_guess = c.primingGuess;
      item.franklin_word = c.franklinWord;
      item.franklin_meaning = c.franklinMeaning;
      item.franklin_sentence = c.franklinSentence;

      const session = getTodaySession();
      if (!session.studiedVocabIds.includes(c.vocabId)) {
        session.studiedVocabIds.push(c.vocabId);
      }
      store.studyCursor = null;
      saveToStorage();
      onStatsChanged?.();
      showToast?.('⏱️ STUDIED gespeichert — 48-Stunden-Anwendungs-Timer läuft!');
      renderCurrent();
    });

    const syncSynthesisFields = () => {
      const session = getTodaySession();
      session.reflections = {
        surprised: document.getElementById('ash-ref-surprised')?.value || '',
        misused: document.getElementById('ash-ref-misused')?.value || '',
        commitExpression: document.getElementById('ash-ref-commit')?.value || '',
      };
      session.actionStep = document.getElementById('ash-action-step')?.value || '';
      session.actionScheduledAt = document.getElementById('ash-action-datetime')?.value || session.actionScheduledAt;
      saveToStorage();
      return session;
    };

    document.getElementById('ash-save-synthesis-btn')?.addEventListener('click', () => {
      syncSynthesisFields();
      showToast?.('💾 Tages-Reflexion & Action Step gesichert.');
    });

    const validateCalendarRange = (dtStr) => {
      const ms = new Date(dtStr).getTime();
      const now = Date.now();
      if (Number.isNaN(ms) || ms < now - 60000 || ms > now + FORTY_EIGHT_HOURS_MS + 60000) {
        return new Date(now + 12 * 3600 * 1000).toISOString();
      }
      return new Date(ms).toISOString();
    };

    document.getElementById('ash-download-ics-btn')?.addEventListener('click', () => {
      const session = syncSynthesisFields();
      if (!session.actionStep?.trim()) {
        showToast?.('Bitte zuerst deinen 1 konkreten Action Step eintragen.');
        return;
      }
      const startIso = validateCalendarRange(session.actionScheduledAt);
      const ics = buildIcsContent({
        title: `Englisch Action Step: ${session.actionStep.slice(0, 60)}`,
        description: `Anti-Shelf-Help Umsetzung (${store.activeTopic?.title || 'Oxford 5000'}).`,
        startIso,
      });
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `oxford-action-step-${getTodayIso()}.ics`;
      a.click();
      URL.revokeObjectURL(url);
      session.actionExported = true;
      saveToStorage();
      showToast?.('📅 .ics Kalender-Termin innerhalb von 48h heruntergeladen!');
    });

    document.getElementById('ash-open-gcal-btn')?.addEventListener('click', () => {
      const session = syncSynthesisFields();
      const startIso = validateCalendarRange(session.actionScheduledAt);
      const url = buildGoogleCalendarUrl({
        title: `Englisch Action Step: ${session.actionStep || 'Vokabeln anwenden'}`,
        description: `90-Tage-Fokus: ${store.activeTopic?.problemStatement || ''}`,
        startIso,
      });
      window.open(url, '_blank', 'noopener,noreferrer');
    });

    document.getElementById('ash-generate-briefing-btn')?.addEventListener('click', generateDailyBriefing);
    document.getElementById('ash-speak-briefing-btn')?.addEventListener('click', () => {
      const b = getTodaySession().briefing;
      if (b?.english_text) speakEnglish(b.english_text);
    });
    document.getElementById('ash-check-briefing-btn')?.addEventListener('click', () => {
      const session = getTodaySession();
      const ans = document.getElementById('ash-briefing-answer')?.value?.trim() || '';
      if (ans.split(/\s+/).filter(Boolean).length < 4) {
        showToast?.('Bitte einen vollständigen englischen Antwortsatz schreiben (kein MC).');
        return;
      }
      session.briefingAnswer = ans;
      const usedAny = (session.briefing?.target_words || []).some((tw) => containsTargetWordOrStem(ans, tw));
      session.briefingFeedback = usedAny
        ? '✅ Stark! Aktives Fokus-Wort aus dem Briefing korrekt im eigenen Satz verwendet.'
        : `💡 Satz verstanden — versuche beim nächsten Mal gezielt eines der Wörter (${(
            session.briefing?.target_words || []
          ).join(', ')}) einzubauen.`;
      saveToStorage();
      renderCurrent();
    });

    // Phase 3 events
    document.getElementById('ash-mode-proof-a')?.addEventListener('click', () => {
      store.phase3Mode = 'proof_a';
      renderCurrent();
    });
    document.getElementById('ash-mode-proof-b')?.addEventListener('click', () => {
      store.phase3Mode = 'proof_b';
      renderCurrent();
    });
    document.getElementById('ash-proof-mic-btn')?.addEventListener('click', () => {
      startMicForElement('ash-proof-input', 'en-US');
    });
    document.getElementById('ash-submit-proof-btn')?.addEventListener('click', () => {
      const txt = document.getElementById('ash-proof-input')?.value || '';
      const modeLabel = store.phase3Mode === 'proof_b' ? 'Situations-Micro-Roleplay' : 'Echtwelt-Nachweis';
      validateApplicationProof(store.phase3TargetId, txt, modeLabel);
    });

    document.getElementById('ash-speak-mirror-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.mirrorSession?.vocabId || store.phase3TargetId);
      if (w) speakEnglish(w.word);
    });
    document.getElementById('ash-mirror-mic-btn')?.addEventListener('click', () => {
      startMicForElement('ash-mirror-input', 'de-DE');
    });
    document.getElementById('ash-submit-mirror-btn')?.addEventListener('click', () => {
      const txt = document.getElementById('ash-mirror-input')?.value || '';
      submitMirrorExplanation(txt);
    });
    document.getElementById('ash-goto-phase4-btn')?.addEventListener('click', () => {
      store.uiPhase = 'phase4';
      if (store.phase3TargetId) startMasteryDrill(store.phase3TargetId);
      else renderCurrent();
    });

    hostEl.querySelectorAll('[data-ash-open-proof]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.phase3TargetId = btn.dataset.ashOpenProof;
        store.phase3Mode = 'proof_a';
        renderCurrent();
      });
    });
    hostEl.querySelectorAll('[data-ash-open-mirror]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ashOpenMirror;
        store.phase3TargetId = id;
        store.phase3Mode = 'mirror';
        store.mirrorSession = { vocabId: id, round: 1, transcript: [], lastEval: null };
        renderCurrent();
      });
    });
    hostEl.querySelectorAll('[data-ash-sim-decay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ashSimDecay;
        const it = store.items[id];
        if (!it) return;
        it.application_deadline_at = new Date(Date.now() - 5000).toISOString();
        evaluateDecay({ silent: false });
        if (store.phase3TargetId === id) store.phase3TargetId = null;
        renderCurrent();
      });
    });
    hostEl.querySelectorAll('[data-ash-restudy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ashRestudy;
        const it = store.items[id];
        if (!it) return;
        it.state = ASH_STATES.NEW;
        it.studied_at = null;
        it.application_deadline_at = null;
        store.studyCursor = {
          vocabId: id,
          step: 'priming',
          primingGuess: '',
          franklinWord: '',
          franklinMeaning: '',
          franklinSentence: '',
        };
        store.uiPhase = 'phase2';
        saveToStorage();
        onStatsChanged?.();
        renderCurrent();
      });
    });

    // Phase 4 events
    document.getElementById('ash-mastery-mic-btn')?.addEventListener('click', () => {
      startMicForElement('ash-mastery-input', 'en-US');
    });
    document.getElementById('ash-mastery-hint-btn')?.addEventListener('click', triggerMasteryHint);
    document.getElementById('ash-mastery-check-btn')?.addEventListener('click', () => {
      const val = document.getElementById('ash-mastery-input')?.value || '';
      if (store.phase4State) store.phase4State.input = val;
      evaluateMasteryAnswer(val);
    });
    hostEl.querySelectorAll('[data-ash-drill-mastery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        startMasteryDrill(btn.dataset.ashDrillMastery);
      });
    });
  }

  function startTicker() {
    if (countdownInterval) return;
    countdownInterval = setInterval(() => {
      if (!hostEl) return;
      const decayed = evaluateDecay({ silent: false });
      if (decayed > 0) {
        renderCurrent();
        return;
      }
      hostEl.querySelectorAll('[data-ash-countdown]').forEach((el) => {
        const cd = formatCountdown(el.dataset.ashCountdown);
        el.textContent = `⏱️ ${cd.label}`;
        el.className = `badge ${cd.urgencyClass}`;
      });
    }, 1000);
  }

  function stop() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    if (activeMic) {
      try {
        activeMic.stop();
      } catch {
        // ignore
      }
      activeMic = null;
    }
  }

  function renderCurrent() {
    if (!hostEl) return;
    evaluateDecay({ silent: true });
    const stats = getSummaryStats();
    let bodyHtml = '';
    if (!store.activeTopic || store.uiPhase === 'phase1') bodyHtml = renderPhase1();
    else if (store.uiPhase === 'phase2') bodyHtml = renderPhase2();
    else if (store.uiPhase === 'phase3') bodyHtml = renderPhase3();
    else bodyHtml = renderPhase4();

    hostEl.innerHTML = renderHeaderBanner(stats) + bodyHtml;
    wireEvents();
  }

  function render(containerEl) {
    if (containerEl) hostEl = containerEl;
    if (!hostEl) return;
    renderCurrent();
    startTicker();
  }

  function getSnapshot() {
    return store;
  }

  function loadSnapshot(data) {
    if (!data || typeof data !== 'object') return;
    store = {
      ...defaultState(),
      ...data,
      items: data.items && typeof data.items === 'object' ? data.items : {},
      dailySessions: data.dailySessions && typeof data.dailySessions === 'object' ? data.dailySessions : {},
      extractedModules: Array.isArray(data.extractedModules) ? data.extractedModules : [],
    };
    saveToStorage();
    onStatsChanged?.();
  }

  return {
    render,
    stop,
    getSnapshot,
    loadSnapshot,
    getSummaryStats,
    evaluateDecay,
  };
}
