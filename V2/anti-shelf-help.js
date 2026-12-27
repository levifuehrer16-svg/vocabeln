import { routeStructuredJson } from './ai-router.js';
import { renderSrLabel } from './a11y-helpers.js';
import {
  FRENCH_ABITUR_FOCUS_TITLE,
  ABITUR_TOPICS,
  ABITUR_TOPIC_ENUM,
  FRENCH_ABITUR_SEED_CARDS,
  getAbiturTopicById,
  getSeedCardsForTopic,
  normalizeFrenchCard,
  deriveGrammarReflexBadge,
} from './french-abitur-data.js';
import {
  normalizeFrenchLoose,
  extractSynonymCore,
  containsFrenchExpression,
  matchFrenchSynonyms,
  analyzeFrenchMicroGrammar,
  evaluateFrenchMirrorLocally,
  evaluateFrenchMasteryLocally,
} from './french-grammar.js';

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

function speakWithBrowser(text, lang = 'en-US') {
  if (typeof window === 'undefined' || !text) return;
  if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
    try {
      window.AndroidTTS.speak(String(text), lang);
      return;
    } catch {
      // fall back to Web Speech API
    }
  }
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = lang === 'fr-FR' ? 0.92 : 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech error
  }
}

function speakEnglish(text) {
  speakWithBrowser(text, 'en-US');
}

function speakFrench(text) {
  if (typeof window === 'undefined' || !text) return;
  const clean = String(text).trim();
  if (!clean) return;
  if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
    try {
      window.AndroidTTS.speak(clean, 'fr-FR');
      return;
    } catch {
      // fall through
    }
  }
  try {
    const audio = new Audio(`/api/tts?lang=fr-FR&text=${encodeURIComponent(clean.slice(0, 420))}`);
    audio.onerror = () => speakWithBrowser(clean, 'fr-FR');
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => speakWithBrowser(clean, 'fr-FR'));
    }
  } catch {
    speakWithBrowser(clean, 'fr-FR');
  }
}

function speakCardText(vocab, text) {
  if (vocab?.language === 'fr') {
    speakFrench(text || vocab.target_expression || vocab.word);
  } else {
    speakEnglish(text || vocab?.word || '');
  }
}

function isFrenchCard(vocab) {
  return vocab?.language === 'fr';
}

function buildSituationalPrimingPrompt(vocab, topicProblem) {
  if (isFrenchCard(vocab)) {
    if (vocab.priming_prompt) return vocab.priming_prompt;
    const topicInfo = getAbiturTopicById(vocab.abitur_topic);
    return `Mündliches Abitur / Referat („${topicInfo.title}“): Wie formulierst du diesen Gedanken auf C1-Niveau (${vocab.translation}) und löst dabei automatisch den Reflex „${vocab.grammar_trigger}“ aus?`;
  }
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
  const safeTitle = String(title || 'Sprach-Action Step')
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
    text: title || 'Sprach-Action Step',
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
    frenchCards: {},
    selectedAbiturTopic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    frenchGenerating: false,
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

  function isFrenchActive() {
    return store.activeTopic?.language === 'fr';
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(ASH_STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        items: parsed?.items && typeof parsed.items === 'object' ? parsed.items : {},
        frenchCards: parsed?.frenchCards && typeof parsed.frenchCards === 'object' ? parsed.frenchCards : {},
        dailySessions:
          parsed?.dailySessions && typeof parsed.dailySessions === 'object' ? parsed.dailySessions : {},
        extractedModules: Array.isArray(parsed?.extractedModules) ? parsed.extractedModules : [],
        frenchGenerating: false,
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
    for (const fc of FRENCH_ABITUR_SEED_CARDS) {
      map.set(fc.id, fc);
    }
    for (const fc of Object.values(store.frenchCards || {})) {
      if (fc?.id) map.set(fc.id, fc);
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

  function makeProgressItem(vocab, topicId) {
    return {
      id: makeUuid(),
      vocab_id: vocab.id,
      topic_id: topicId,
      language: vocab.language || 'en',
      abitur_topic: vocab.abitur_topic || null,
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
      franklin_synonyms: '',
      franklin_sentence: '',
      franklin_grammar_diff: null,
    };
  }

  function createTopicFromInterviewResult(problemStatement, history, aiResult) {
    const nowMs = Date.now();
    const topicId = makeUuid();
    const activeUntil = new Date(nowMs + NINETY_DAYS_MS).toISOString();
    const title = aiResult?.recommended_single_deck_title || `90-Tage-Fokus: ${problemStatement.slice(0, 48)}`;

    store.activeTopic = {
      id: topicId,
      language: 'en',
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
      store.items[w.id] = makeProgressItem(w, topicId);
    }

    store.interviewDraft = null;
    store.studyCursor = null;
    store.uiPhase = 'phase2';
    saveToStorage();
    onStatsChanged?.();
  }

  function createFrenchAbiturTopic(startTopicId = ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE, history = [], aiResult = null) {
    const nowMs = Date.now();
    const topicId = makeUuid();
    const activeUntil = new Date(nowMs + NINETY_DAYS_MS).toISOString();
    const startTopic = getAbiturTopicById(startTopicId);

    const stumblingSummary = history.length
      ? history.map((h) => h.answer).join(' · ')
      : 'Subjonctif-Auslöser, Zeitenfolge (Si-Sätze), Doppelpronomen, Accord du participe passé & C1-Synonyme';

    store.activeTopic = {
      id: topicId,
      language: 'fr',
      abitur_topic: startTopic.id,
      topic_cycle: ABITUR_TOPICS.map((t) => t.id),
      title: FRENCH_ABITUR_FOCUS_TITLE,
      problemStatement:
        aiResult?.focus_summary ||
        `Bayerisches G9 Französisch-Abitur & Referate: Minor-Chord-Effekt beim freien Sprechen eliminieren und C1-Wortschatz mit französischen Synonymen automatisieren (Startthema: ${startTopic.title}).`,
      focusSummary:
        aiResult?.focus_summary ||
        `Systematischer 9-Themen-Abiturzyklus ab „${startTopic.germanLabel}“ · Schwerpunkt: ${stumblingSummary}`,
      rationale:
        aiResult?.rationale ||
        'Jede C1-Karte koppelt einen gehobenen Abitur-Ausdruck samt 2–3 zwingenden französischen Synonymen direkt an einen gesprochenen Grammatik-Reflex (Subjonctif, Gérondif, Si-Satz, Accord, Doppelpronomen).',
      interviewAnswers: history,
      created_at: new Date(nowMs).toISOString(),
      active_until: activeUntil,
      locked: true,
    };

    store.selectedAbiturTopic = startTopic.id;

    // Seed all 9 Abitur topics into the active 90-day focus, ordered starting with startTopic
    const startIdx = ABITUR_TOPICS.findIndex((t) => t.id === startTopic.id);
    const orderedTopics = [
      ...ABITUR_TOPICS.slice(Math.max(0, startIdx)),
      ...ABITUR_TOPICS.slice(0, Math.max(0, startIdx)),
    ];

    for (const t of orderedTopics) {
      for (const card of getSeedCardsForTopic(t.id)) {
        store.items[card.id] = makeProgressItem(card, topicId);
      }
    }

    // If Prompt A / AI onboarding returned additional valid French cards, persist and enroll them too
    const extraCards = Array.isArray(aiResult?.cards)
      ? aiResult.cards
      : Array.isArray(aiResult?.core_vocab_items)
        ? aiResult.core_vocab_items
        : [];
    for (const rawCard of extraCards) {
      if (rawCard && typeof rawCard === 'object' && (rawCard.target_expression || rawCard.word)) {
        const normalized = normalizeFrenchCard(rawCard, startTopic.id);
        if (normalized && !store.items[normalized.id]) {
          store.frenchCards[normalized.id] = normalized;
          store.items[normalized.id] = makeProgressItem(normalized, topicId);
        }
      }
    }

    store.interviewDraft = null;
    store.studyCursor = null;
    store.phase3TargetId = null;
    store.phase4TargetId = null;
    store.phase4State = null;
    store.uiPhase = 'phase2';
    saveToStorage();
    onStatsChanged?.();
  }

  function switchActiveAbiturTopic(abiturTopicId) {
    const topic = store.activeTopic;
    if (!topic || !isFrenchActive()) return;
    const target = getAbiturTopicById(abiturTopicId);
    topic.abitur_topic = target.id;
    store.selectedAbiturTopic = target.id;

    // Ensure all seed cards for this topic are registered in the active 90-day focus
    for (const card of getSeedCardsForTopic(target.id)) {
      if (!store.items[card.id] || store.items[card.id].topic_id !== topic.id) {
        store.items[card.id] = makeProgressItem(card, topic.id);
      }
    }
    store.studyCursor = null;
    saveToStorage();
    showToast?.(`🇫🇷 Aktives Abitur-Thema gewechselt: ${target.germanLabel}`);
    renderCurrent();
  }

  /**
   * Prompt A: French Abitur Card & Grammar Generator (exact specification from FRENCH_BRANCH_SPEC.md)
   */
  async function generateFrenchCardsForTopic(abiturTopicId) {
    const topic = store.activeTopic;
    if (!topic || !isFrenchActive() || store.frenchGenerating) return;
    const abiTopic = getAbiturTopicById(abiturTopicId || topic.abitur_topic);

    store.frenchGenerating = true;
    renderCurrent();

    const sysPrompt = `Role: Bavarian G9 French Abitur Coach & Neuro-Linguistic Curriculum Architect.
Task: Generate up to 10 high-leverage French study items for the topic "${abiTopic.id}" (${abiTopic.title}: ${abiTopic.description}).
Rules:
1. Target a semi-fluent speaker who has strong ideas but makes spoken grammar mistakes ("minor-chord effect").
2. Every item MUST pair a C1-level Abitur expression/connector with a high-frequency spoken grammar trigger (Subjonctif, Si-clauses, Gérondif, Pronouns, Concordance des temps, Accord).
3. MANDATORY: Include 2–3 exact French synonyms (\`french_synonyms\`) with register note for every single vocabulary item or connector.
4. Provide a "Spoken Fluency Chunk" (\`chunk_template\`) that buys thinking time while locking in correct grammar automatically.
5. Output strict JSON matching the \`VocabCard\` schema:
{
  "cards": [
    {
      "language": "fr",
      "abitur_topic": "${abiTopic.id}",
      "target_expression": string,
      "translation": string,
      "french_synonyms": [string, string, string],
      "grammar_trigger": string,
      "grammar_rule_short": string,
      "chunk_template": string,
      "reference_sentence": string,
      "priming_prompt": string,
      "examiner_question": string,
      "transformation_prompt": string
    }
  ]
}`;

    const existingExprs = getTopicItems()
      .map((it) => getVocabMap().get(it.vocab_id)?.target_expression)
      .filter(Boolean)
      .slice(0, 20)
      .join(', ');

    const userPrompt = `Thema: ${abiTopic.germanLabel} (${abiTopic.description})
Stolpersteine aus dem Diagnostik-Interview: ${(topic.interviewAnswers || []).map((a) => a.answer).join(' | ') || 'Subjonctif, Accord, Si-Sätze, Doppelpronomen, C1-Synonyme'}
Bereits vorhandene Ausdrücke (bitte neue generieren): ${existingExprs || 'keine'}
Erzeuge bis zu 10 neue, prüfungsrelevante C1-Karten als striktes JSON.`;

    const localFallback = () => ({
      cards: getSeedCardsForTopic(abiTopic.id).slice(0, 5),
    });

    const res = await routeStructuredJson(sysPrompt, userPrompt, getSettings?.(), localFallback);
    updateRouterStatus?.(`Prompt A: Französisch-Abitur (${abiTopic.title})`, res.tier, res.logs);

    const rawList = Array.isArray(res.data?.cards)
      ? res.data.cards
      : Array.isArray(res.data)
        ? res.data
        : [];

    const existingLower = new Set(
      getTopicItems()
        .map((it) => normalizeFrenchLoose(getVocabMap().get(it.vocab_id)?.target_expression || ''))
        .filter(Boolean)
    );

    let added = 0;
    for (const raw of rawList.slice(0, 10)) {
      const normalized = normalizeFrenchCard(raw, abiTopic.id);
      if (!normalized) continue;
      const key = normalizeFrenchLoose(normalized.target_expression);
      if (existingLower.has(key) && store.items[normalized.id]) continue;
      if (existingLower.has(key)) continue;
      store.frenchCards[normalized.id] = normalized;
      store.items[normalized.id] = makeProgressItem(normalized, topic.id);
      existingLower.add(key);
      added += 1;
    }

    store.frenchGenerating = false;
    topic.abitur_topic = abiTopic.id;
    store.studyCursor = null;
    saveToStorage();
    onStatsChanged?.();

    if (added > 0) {
      showToast?.(`🇫🇷 Prompt A: ${added} neue C1-Karten für „${abiTopic.title}“ ins Fokus-Deck geladen!`);
    } else {
      showToast?.(
        `🇫🇷 Kuratierte C1-Karten für „${abiTopic.title}“ sind bereits aktiv (für weitere KI-Karten API-Key in ⚙️ hinterlegen).`
      );
    }
    renderCurrent();
  }

  function buildLocalFrenchInterviewStep(startTopicId, history) {
    const step = history.length + 1;
    const topicInfo = getAbiturTopicById(startTopicId);
    if (step === 1) {
      return {
        done: false,
        question:
          'Schritt 1/4 (Minor-Chord-Diagnose): Welcher gesprochene Grammatik-Stolperstein bremst deine guten Ideen im Französischen am stärksten aus?',
        options: [
          { key: 'A', label: 'Subjonctif-Auslöser (z. B. bien que, pour que, je doute que → rutsche oft in den Indicatif)' },
          { key: 'B', label: 'Zeitenfolge & Si-Sätze (Imparfait vs. Conditionnel, Concordance des temps)' },
          { key: 'C', label: 'Doppelpronomen (s’y / s’en / la lui) & Accord du participe passé' },
          { key: 'D', label: 'Konnektor-Monotonie (zu oft mais / parce que / aussi statt C1-Synonymen)' },
        ],
      };
    }
    if (step === 2) {
      return {
        done: false,
        question: 'Schritt 2/4 (Prüfungs- & Referat-Kontext): Wofür brauchst du die flüssige C1-Grammatik als Nächstes?',
        options: [
          { key: 'A', label: 'Mündliches Referat / GFS (freies Argumentieren & Rückfragen parieren)' },
          { key: 'B', label: 'Mündliches Abitur / Kolloquium im bayerischen G9' },
          { key: 'C', label: 'Schriftliche Abitur-Erörterung & Mediation (C1-Register & Synonyme)' },
          { key: 'D', label: 'Spontane Unterrichtsbeiträge & Debatten ohne Grammatik-Patzer' },
        ],
      };
    }
    if (step === 3) {
      return {
        done: false,
        question: `Schritt 3/4 (9-Themen-Zyklus ab „${topicInfo.germanLabel}“): Welches zweite Abitur-Themenfeld steht bei dir bald an?`,
        options: [
          { key: 'A', label: 'Société multiculturelle (Banlieues, Laïcité, Integration)' },
          { key: 'B', label: 'Environnement et Avenir (Transition écologique, Le nucléaire)' },
          { key: 'C', label: 'Littérature & Cinéma (Monsieur Ibrahim, Intouchables, La Haine)' },
          { key: 'D', label: 'Systematisch alle 9 bayerischen G9-Abiturthemen der Reihe nach' },
        ],
      };
    }
    return {
      done: true,
      question: 'Schritt 4/4 (48h-Umsetzung): Wie wendest du deine max. 10 C1-Chunks innerhalb von 48 Stunden aktiv an?',
      options: [
        { key: 'A', label: '2-Minuten-Sprachmemo auf Französisch + Abitur-Prüfer-Mikrodebatte (Option B)' },
        { key: 'B', label: 'Direkt im Französisch-Unterricht oder in Referat-Stichpunkten (Option A)' },
        { key: 'C', label: 'Morgendliche 10-Minuten-Rekonstruktion + täglicher Spiegeltest per Mikrofon' },
        { key: 'D', label: 'Kombination aus Referat-Notizen und strengem 7×-Transformations-Drill' },
      ],
      synthesis: {
        focus_summary: `Bayerisches G9 Französisch-Abitur (Start: ${topicInfo.title}) — Fokus gegen Minor-Chord-Effekt mit C1-Synonymen & Grammatik-Reflexen.`,
        recommended_single_deck_title: FRENCH_ABITUR_FOCUS_TITLE,
        rationale:
          'Ein einziger 90-Tage-Fokus über alle 9 bayerischen Abiturthemen: Jede Karte automatisiert C1-Wortschatz, 2–3 zwingende französische Synonyme und einen gesprochenen Grammatik-Auslöser.',
      },
    };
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

  async function startInterview(problemText, { language = 'en', abiturTopicId = ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE } = {}) {
    const isFr = language === 'fr';
    const clean = isFr
      ? String(problemText || FRENCH_ABITUR_FOCUS_TITLE).trim()
      : String(problemText || '').trim();

    if (!isFr && clean.length < 5) {
      store.gatekeeperError = 'Bitte beschreibe dein konkretes Alltags- oder Praxisproblem (mind. 5 Zeichen).';
      renderCurrent();
      return;
    }
    store.gatekeeperError = '';
    store.interviewDraft = {
      language: isFr ? 'fr' : 'en',
      abiturTopicId: isFr ? abiturTopicId : null,
      problemStatement: clean,
      history: [],
      loading: true,
      currentQ: null,
    };
    saveToStorage();
    renderCurrent();

    const sysPrompt = isFr
      ? `Role: Bavarian G9 French Abitur Diagnostic Coach.
Goal: Interview a semi-fluent learner preparing for the Bavarian G9 French Abitur & oral presentations (Referate) to pinpoint their spoken grammar stumbling blocks (Subjonctif triggers, tense sequence/Si-clauses, double pronouns, accord, connector monotony).
Rules:
1. Ask ONE sharp Multiple-Choice question at a time in German (4 concise options A-D; option E is custom input).
2. Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`
      : `Role: Diagnostic Language Coach.
Goal: Interview the user to build a Just-in-Time 90-day vocabulary curriculum for their exact current life/work bottleneck.
Rules:
1. Ask ONE Multiple-Choice question at a time in German (4 concise options A-D; option E will be custom input in UI).
2. Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`;

    const localFirst = () =>
      isFr ? buildLocalFrenchInterviewStep(abiturTopicId, []) : buildLocalInterviewStep(clean, []);

    const res = await routeStructuredJson(
      sysPrompt,
      isFr
        ? `Fokus: "${clean}" (Startthema: ${getAbiturTopicById(abiturTopicId).germanLabel}). Stelle Diagnostik-Frage 1 von 4 zu gesprochenen Grammatik-Stolpersteinen (Minor-Chord-Effekt) & Referaten.`
        : `Nutzerproblem: "${clean}". Stelle Interview-Frage 1 von 4.`,
      getSettings?.(),
      localFirst
    );

    updateRouterStatus?.(isFr ? 'Französisch-Abitur Diagnostik (Phase 1)' : 'Onboarding KI-Interview (Phase 1)', res.tier, res.logs);
    const fallbackData = localFirst();
    const data = res.data || fallbackData;
    store.interviewDraft = {
      language: isFr ? 'fr' : 'en',
      abiturTopicId: isFr ? abiturTopicId : null,
      problemStatement: clean,
      history: [],
      loading: false,
      currentQ: {
        question: data.question || fallbackData.question,
        options: Array.isArray(data.options) && data.options.length ? data.options : fallbackData.options,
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

    const isFr = draft.language === 'fr';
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
      if (isFr) {
        const abiTopic = getAbiturTopicById(draft.abiturTopicId);
        const sysFinishFr = `Role: Bavarian G9 French Abitur Coach & Neuro-Linguistic Curriculum Architect.
Task: Synthesize the diagnostic interview and optionally generate up to 5 tailored C1 French cards for "${abiTopic.id}".
Rules:
1. Target spoken grammar stumbling blocks ("minor-chord effect").
2. Every card MUST include mandatory 2–3 \`french_synonyms\`, \`grammar_trigger\`, \`chunk_template\`, and \`reference_sentence\`.
3. Output strict JSON: {"focus_summary": string, "rationale": string, "cards": [{"language":"fr","abitur_topic":"${abiTopic.id}","target_expression":string,"translation":string,"french_synonyms":[string,string],"grammar_trigger":string,"chunk_template":string,"reference_sentence":string}]}.`;
        const userFinishFr = `Fokus: "${draft.problemStatement}"\nStartthema: ${abiTopic.germanLabel}\nDiagnostik-Antworten:\n${updatedHistory
          .map((h, idx) => `${idx + 1}. ${h.question} -> ${h.answer}`)
          .join('\n')}`;
        const localDoneFr = buildLocalFrenchInterviewStep(draft.abiturTopicId, updatedHistory.slice(0, 3)).synthesis;
        const res = await routeStructuredJson(sysFinishFr, userFinishFr, getSettings?.(), () => localDoneFr);
        updateRouterStatus?.('Französisch-Abitur 90-Tage-Fokus generiert', res.tier, res.logs);
        createFrenchAbiturTopic(draft.abiturTopicId, updatedHistory, res.data || localDoneFr);
        showToast?.('🇫🇷🔒 Französisch-Abitur 90-Tage-Fokus gesperrt! Starte Phase 2 (max. 10 C1-Karten/Tag).');
        renderCurrent();
        return;
      }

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
    const sysNext = isFr
      ? `Role: Bavarian G9 French Abitur Diagnostic Coach.
Ask question ${nextIdx} of 4 in German as ONE Multiple-Choice question (A-D) targeting spoken grammar bottlenecks (Subjonctif, tense sequence, pronouns, connector monotony) and upcoming oral exams/Referate.
Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`
      : `Role: Diagnostic Language Coach.
Ask question ${nextIdx} of 4 in German as ONE Multiple-Choice question (A-D) to narrow the user's real-world situation.
Return strict JSON: {"question": string, "options": [{"key":"A","label":string},{"key":"B","label":string},{"key":"C","label":string},{"key":"D","label":string}]}.`;
    const userNext = `Problem: "${draft.problemStatement}"\nBisherige Antworten:\n${updatedHistory
      .map((h, idx) => `${idx + 1}. ${h.question} -> ${h.answer}`)
      .join('\n')}`;

    const localNext = isFr
      ? buildLocalFrenchInterviewStep(draft.abiturTopicId, updatedHistory)
      : buildLocalInterviewStep(draft.problemStatement, updatedHistory);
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

    if (isFrenchActive()) {
      const abiTopic = getAbiturTopicById(topic.abitur_topic);
      const sysFr = `Role: Bavarian G9 French Abitur "Bucharchitekt" Extractor.
Extract up to 5 C1 French expressions/chunks from the given French article, book, film, or podcast for the topic "${abiTopic.id}".
Every extracted item MUST include mandatory 2–3 french_synonyms, grammar_trigger, chunk_template, and reference_sentence.
Return JSON: {"module_title": string, "mental_models": string[], "extracted_cards": [{"target_expression": string, "translation": string, "french_synonyms": [string, string], "grammar_trigger": string, "chunk_template": string, "reference_sentence": string}]}.`;
      const userFr = `Abitur-Thema: ${abiTopic.germanLabel}\nQuelle: ${cleanSource}\nTextauszug/Notizen: ${sourceNotes || 'keiner'}`;

      const localFrFallback = () => {
        const seed = getSeedCardsForTopic(abiTopic.id).slice(0, 3);
        return {
          module_title: `Bucharchitekt FR: ${cleanSource}`,
          mental_models: [
            `C1-Argumentation statt B1-Monotonie (${cleanSource})`,
            'Grammatik-Auslöser direkt als gesprochenen Chunk automatisieren',
          ],
          extracted_cards: seed,
        };
      };

      const res = await routeStructuredJson(sysFr, userFr, getSettings?.(), localFrFallback);
      updateRouterStatus?.('Bucharchitekt Extraktor (FR)', res.tier, res.logs);
      const result = res.data || localFrFallback();
      let addedCount = 0;
      const attachedWords = [];
      for (const raw of result.extracted_cards || []) {
        const card = normalizeFrenchCard(raw, abiTopic.id);
        if (!card) continue;
        attachedWords.push({ word: card.target_expression, usage: card.chunk_template });
        if (!store.items[card.id]) {
          store.frenchCards[card.id] = card;
          store.items[card.id] = makeProgressItem(card, topic.id);
          addedCount += 1;
        }
      }
      store.extractedModules.unshift({
        id: makeUuid(),
        source: cleanSource,
        module_title: result.module_title || `Bucharchitekt FR: ${cleanSource}`,
        mental_models: result.mental_models || [],
        words: attachedWords,
        created_at: new Date().toISOString(),
      });
      saveToStorage();
      showToast?.(`🏛️ Bucharchitekt FR: ${attachedWords.length} C1-Chunks extrahiert (${addedCount} neu im Deck)!`);
      renderCurrent();
      return;
    }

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
        store.items[found.id] = makeProgressItem(found, topic.id);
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
        existing.topic_id === store.activeTopic?.id &&
        (existing.state === ASH_STATES.NEW || existing.state === ASH_STATES.EXPIRED_DECAYED) &&
        vocabMap.has(existing.vocab_id)
      ) {
        return store.studyCursor;
      }
    }

    const activeAbiTopic = isFrenchActive() ? store.activeTopic?.abitur_topic : null;
    const candidates = topicItems
      .filter(
        (it) =>
          (it.state === ASH_STATES.EXPIRED_DECAYED || it.state === ASH_STATES.NEW) &&
          vocabMap.has(it.vocab_id)
      )
      .sort((a, b) => {
        if (a.state === ASH_STATES.EXPIRED_DECAYED && b.state !== ASH_STATES.EXPIRED_DECAYED) return -1;
        if (b.state === ASH_STATES.EXPIRED_DECAYED && a.state !== ASH_STATES.EXPIRED_DECAYED) return 1;
        if (activeAbiTopic) {
          const aMatch = (vocabMap.get(a.vocab_id)?.abitur_topic || a.abitur_topic) === activeAbiTopic;
          const bMatch = (vocabMap.get(b.vocab_id)?.abitur_topic || b.abitur_topic) === activeAbiTopic;
          if (aMatch && !bMatch) return -1;
          if (bMatch && !aMatch) return 1;
        }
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
      franklinSynonyms: '',
      franklinSentence: '',
      franklinDiff: null,
      loadingDiff: false,
    };
    saveToStorage();
    return store.studyCursor;
  }

  async function runFranklinCompare() {
    const cursor = store.studyCursor;
    if (!cursor) return;
    const vocab = getVocabMap().get(cursor.vocabId);
    if (!vocab) return;

    const fw = document.getElementById('ash-franklin-word')?.value?.trim() || '';
    const fs = document.getElementById('ash-franklin-sentence')?.value?.trim() || '';

    if (isFrenchCard(vocab)) {
      const fSyn = document.getElementById('ash-franklin-synonyms')?.value?.trim() || '';
      if (!fw || !fSyn || fs.split(/\s+/).filter(Boolean).length < 4) {
        showToast?.(
          'Bitte Zielausdruck, mind. 1–2 französische Synonyme UND einen vollständigen französischen Abitur-Satz (mind. 4 Wörter) eingeben.'
        );
        return;
      }

      cursor.franklinWord = fw;
      cursor.franklinSynonyms = fSyn;
      cursor.franklinSentence = fs;
      cursor.loadingDiff = true;
      cursor.step = 'compare';
      saveToStorage();
      renderCurrent();

      const localMicro = analyzeFrenchMicroGrammar(fs, vocab);
      const localSyn = matchFrenchSynonyms(`${fSyn} ${fs}`, vocab.french_synonyms);

      const sysDiff = `Role: Strict Bavarian G9 French Abitur Micro-Grammar Examiner.
Task: Perform a strict micro-grammar diff on the student's French sentence and synonym recall.
Target expression: "${vocab.target_expression}"
Mandatory French synonyms: ${JSON.stringify(vocab.french_synonyms)}
Required grammar trigger: "${vocab.grammar_trigger}"
Rules:
1. Flag ANY verb mood errors (Indicatif instead of Subjonctif, Si + Conditionnel).
2. Flag ANY gender/number agreement errors (accord du participe passé, determiners).
3. Suggest 1-2 C1 register upgrades if basic B1 words appear.
4. Check if the student recalled valid French synonyms.
Return strict JSON: {"mode_errors": string[], "accord_errors": string[], "register_upgrades": string[], "synonyms_valid": boolean, "corrected_sentence": string, "summary": string}.`;

      const localDiffFallback = () => ({
        mode_errors: localMicro.modeErrors,
        accord_errors: [...localMicro.accordErrors, ...localMicro.structureErrors],
        register_upgrades: localMicro.registerUpgrades,
        synonyms_valid: localSyn.hasMinimumSynonyms,
        corrected_sentence: vocab.reference_sentence,
        summary: localMicro.hasErrors
          ? 'Grammatik-Stolpersteine erkannt — korrigiere Modus/Accord vor dem Abspeichern!'
          : localSyn.hasMinimumSynonyms
            ? 'Sehr sauberer Abitur-Satz ohne erkannte Minor-Chord-Fehler + gültige französische Synonyme!'
            : 'Grammatik wirkt solide, aber es fehlt noch mind. 1–2 gültige französische Synonyme aus dem Registerfeld.',
      });

      const res = await routeStructuredJson(
        sysDiff,
        `Rekonstruierter Ausdruck: "${fw}"\nRekonstruierte Synonyme: "${fSyn}"\nAbitur-Satz: "${fs}"`,
        getSettings?.(),
        localDiffFallback
      );
      updateRouterStatus?.('Franklin Micro-Grammar Diff (FR)', res.tier, res.logs);

      const aiDiff = res.data || localDiffFallback();
      // Always merge deterministic grammar traps so glaring Indicatif/Accord errors are never missed
      const mergedMode = Array.from(new Set([...localMicro.modeErrors, ...(aiDiff.mode_errors || [])]));
      const mergedAccord = Array.from(
        new Set([...localMicro.accordErrors, ...localMicro.structureErrors, ...(aiDiff.accord_errors || [])])
      );
      const mergedUpgrades = Array.from(
        new Set([...localMicro.registerUpgrades, ...(aiDiff.register_upgrades || [])])
      );

      cursor.loadingDiff = false;
      cursor.franklinDiff = {
        mode_errors: mergedMode,
        accord_errors: mergedAccord,
        register_upgrades: mergedUpgrades,
        synonyms_valid: Boolean(localSyn.hasMinimumSynonyms || aiDiff.synonyms_valid),
        matched_synonyms: localSyn.matched,
        corrected_sentence: aiDiff.corrected_sentence || vocab.reference_sentence,
        summary: aiDiff.summary || localDiffFallback().summary,
      };
      saveToStorage();
      renderCurrent();
      return;
    }

    // English Anti-Shelf-Help Franklin flow (unchanged!)
    const fm = document.getElementById('ash-franklin-meaning')?.value?.trim() || '';
    if (!fw || !fm || fs.split(/\s+/).filter(Boolean).length < 3) {
      showToast?.('Bitte Wort, eigene Bedeutung und einen ganzen englischen Beispielsatz (mind. 3 Wörter) eingeben.');
      return;
    }
    cursor.franklinWord = fw;
    cursor.franklinMeaning = fm;
    cursor.franklinSentence = fs;
    cursor.step = 'compare';
    saveToStorage();
    renderCurrent();
  }

  async function generateDailyBriefing() {
    const topic = store.activeTopic;
    if (!topic) return;
    const vocabMap = getVocabMap();
    const topicItems = getTopicItems();

    if (isFrenchActive()) {
      const abiTopic = getAbiturTopicById(topic.abitur_topic);
      const activeCards = topicItems
        .filter((it) => it.state === ASH_STATES.STUDIED || it.state === ASH_STATES.APPLIED || it.state === ASH_STATES.NEW)
        .map((it) => vocabMap.get(it.vocab_id))
        .filter((c) => c && c.abitur_topic === abiTopic.id)
        .slice(0, 4);
      const pool = activeCards.length ? activeCards : getSeedCardsForTopic(abiTopic.id).slice(0, 3);
      const wordsText = pool.map((w) => `${w.target_expression} (${w.grammar_trigger})`).join(', ');

      const sysFr = `Role: Bavarian G9 French Abitur Editorial Author.
Write a short C1-level French argumentative micro-briefing (4-5 sentences) on the topic "${abiTopic.title}" (${abiTopic.description}) naturally incorporating 3 of these expressions: ${wordsText}.
Add ONE open-ended oral exam recall question in German requiring a French answer with a specific grammar trigger (NO Multiple Choice!).
Return JSON: {"title": string, "language": "fr", "text": string, "target_words": string[], "recall_question": string, "expected_hint": string}.`;

      const localFrFallback = () => {
        const c1 = pool[0];
        const c2 = pool[1] || pool[0];
        const c3 = pool[2] || pool[0];
        return {
          title: `Briefing Abitur C1 : ${abiTopic.title}`,
          language: 'fr',
          text: `${c1.reference_sentence} ${c2 !== c1 ? c2.reference_sentence : ''} ${c3 !== c1 && c3 !== c2 ? c3.reference_sentence : ''}`.trim(),
          target_words: Array.from(new Set([c1.target_expression, c2.target_expression, c3.target_expression])),
          recall_question: `Prüfer-Rückfrage zu „${abiTopic.title}“: ${abiTopic.examinerPrompt} — Antworte in 1–2 französischen C1-Sätzen mit mindestens einem der Ausdrücke (${c1.target_expression}) und achte streng auf ${c1.grammar_trigger}!`,
          expected_hint: c1.target_expression,
        };
      };

      const res = await routeStructuredJson(
        sysFr,
        `Abitur-Thema: ${abiTopic.germanLabel}\nAktive C1-Ausdrücke: ${wordsText}`,
        getSettings?.(),
        localFrFallback
      );
      const session = getTodaySession();
      const b = res.data || localFrFallback();
      session.briefing = {
        ...b,
        language: 'fr',
        english_text: b.text || b.french_text || b.english_text || localFrFallback().text,
      };
      session.briefingAnswer = '';
      session.briefingFeedback = '';
      saveToStorage();
      updateRouterStatus?.('Französisch-Abitur Briefing erstellt', res.tier, res.logs);
      renderCurrent();
      return;
    }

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

    if (isFrenchCard(vocab)) {
      const localMicro = analyzeFrenchMicroGrammar(cleanProof, vocab);
      const usedTargetOrSyn =
        containsFrenchExpression(cleanProof, vocab.target_expression) ||
        (vocab.french_synonyms || []).some((s) => containsFrenchExpression(cleanProof, s));

      const sysFrProof = `Role: Bavarian G9 French Abitur Examiner (${modeLabel}).
Check if the student naturally and grammatically used "${vocab.target_expression}" (or one of its synonyms ${JSON.stringify(
        vocab.french_synonyms
      )}) with correct "${vocab.grammar_trigger}" in response to topic "${vocab.abitur_topic}".
Flag ANY Subjonctif/Indicatif error, Si-clause error, or Accord error.
Return JSON: {"valid": boolean, "grammar_errors": string[], "feedback": string}.`;

      const localFrEval = () => {
        if (!usedTargetOrSyn) {
          return {
            valid: false,
            grammar_errors: [],
            feedback: `Der Zielausdruck « ${vocab.target_expression} » (oder eines seiner Synonyme) fehlt in deinem französischen Satz.`,
          };
        }
        if (localMicro.hasErrors) {
          return {
            valid: false,
            grammar_errors: localMicro.grammarErrors,
            feedback: `Grammatik-Check nicht bestanden (Minor-Chord-Fehler): ${localMicro.grammarErrors.join(' ')}`,
          };
        }
        return {
          valid: true,
          grammar_errors: [],
          feedback: `Très bien ! « ${vocab.target_expression} » wurde grammatikalisch sauber (${vocab.grammar_trigger}) angewendet (${modeLabel}). Weiter zum Spiegeltest!`,
        };
      };

      const res = await routeStructuredJson(
        sysFrProof,
        `Zielausdruck: ${vocab.target_expression}\nGrammar Trigger: ${vocab.grammar_trigger}\nPrüferfrage: ${
          vocab.examiner_question || ''
        }\nAntwort (${modeLabel}): "${cleanProof}"`,
        getSettings?.(),
        localFrEval
      );
      updateRouterStatus?.('48h Französisch-Nachweis geprüft', res.tier, res.logs);

      const aiVerdict = res.data || localFrEval();
      const hardErrors = Array.from(new Set([...localMicro.grammarErrors, ...(aiVerdict.grammar_errors || [])]));
      const passed = Boolean(aiVerdict.valid) && usedTargetOrSyn && localMicro.modeErrors.length === 0 && localMicro.accordErrors.length === 0;

      if (!passed) {
        const msg =
          !usedTargetOrSyn
            ? `Der Zielausdruck « ${vocab.target_expression} » fehlt in deiner Antwort.`
            : hardErrors.length
              ? `Grammatik-Fehler blockiert APPLIED: ${hardErrors.join(' ')}`
              : aiVerdict.feedback || 'Bitte Satz grammatikalisch präzisieren.';
        showToast?.(`⚠️ ${msg}`);
        item.last_feedback = msg;
        saveToStorage();
        renderCurrent();
        return;
      }

      item.state = ASH_STATES.APPLIED;
      item.applied_at = new Date().toISOString();
      item.application_proof = cleanProof;
      item.last_feedback = aiVerdict.feedback || localFrEval().feedback;
      store.phase3Mode = 'mirror';
      store.mirrorSession = {
        vocabId,
        round: 1,
        transcript: [],
        lastEval: null,
      };
      saveToStorage();
      onStatsChanged?.();
      showToast?.(`✅ « ${vocab.target_expression} » -> APPLIED! Jetzt zum Französisch-Spiegeltest.`);
      renderCurrent();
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
    if (isFrenchCard(vocab)) {
      return evaluateFrenchMirrorLocally(vocab, transcriptEntries);
    }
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

    const isFr = isFrenchCard(vocab);
    // Prompt B verbatim from FRENCH_BRANCH_SPEC.md when French card is active
    const sysPrompt = isFr
      ? `Role: Strict yet encouraging French Abitur Examiner ("Spiegeltest" Evaluator).
Task: Evaluate the user's spoken/written explanation of "${vocab.target_expression}", its French synonyms ${JSON.stringify(
          vocab.french_synonyms || []
        )}, and its grammar trigger "${vocab.grammar_trigger}".
Rules:
1. Check if the user accurately explained the meaning, cited valid French synonyms, and grasped the grammatical reflex (e.g., why Subjonctif is mandatory here).
2. Check their example sentence for any subtle grammar errors (accords, prepositions, verb moods).
3. Return JSON: { "passed": boolean, "grammar_errors": string[], "missing_synonyms": boolean, "follow_up_question": string | null, "feedback": string }.
4. Set passed = true ONLY when both the French synonyms and the grammatical reflex are rock-solid.`
      : `Role: Critical Student / Socratic Evaluator.
Task: The user is trying to teach you the meaning, nuance, register, and usage of the target expression "${vocab.word}" (German meaning reference: "${vocab.translation}").
Rules:
1. Evaluate the user's transcribed/written explanation strictly.
2. Check for: exact meaning, appropriate context/register, and false-friend traps.
3. Return JSON: { "passed": boolean, "gaps_detected": string[], "follow_up_question": string | null, "feedback": string }.
4. Set passed = true ONLY if the user demonstrated deep, practical understanding without vague guessing.`;

    const userPrompt = session.transcript
      .map((t) => `${t.role === 'user' ? 'Lehrende/r' : isFr ? 'Abitur-Prüfer (KI)' : 'Schüler-KI'}: ${t.text}`)
      .join('\n');

    const localEval = evaluateMirrorLocally(vocab, session.transcript);
    const res = await routeStructuredJson(sysPrompt, userPrompt, getSettings?.(), () => localEval);
    updateRouterStatus?.(
      isFr ? 'Prompt B: Französisch-Spiegeltest Evaluator' : 'Spiegeltest Socratic Evaluator',
      res.tier,
      res.logs
    );

    let evaluation = res.data || localEval;
    if (isFr) {
      // Enforce strict invariant: passed = true ONLY when both French synonyms and grammatical reflex are rock-solid
      const mergedGrammarErrors = Array.from(
        new Set([...(localEval.grammar_errors || []), ...(evaluation.grammar_errors || [])])
      );
      const missingSynonyms = Boolean(evaluation.missing_synonyms || localEval.missing_synonyms);
      const strictPassed = Boolean(evaluation.passed) && !missingSynonyms && mergedGrammarErrors.length === 0;
      evaluation = {
        passed: strictPassed,
        grammar_errors: mergedGrammarErrors,
        missing_synonyms: missingSynonyms,
        follow_up_question: strictPassed
          ? null
          : evaluation.follow_up_question || localEval.follow_up_question,
        feedback: strictPassed
          ? evaluation.feedback || localEval.feedback
          : evaluation.feedback || localEval.feedback,
      };
    }

    session.lastEval = evaluation;

    if (evaluation.passed) {
      item.state = ASH_STATES.TAUGHT;
      item.taught_at = new Date().toISOString();
      item.last_feedback = evaluation.feedback;
      saveToStorage();
      onStatsChanged?.();
      showToast?.(
        `🪞 Spiegeltest bestanden! „${vocab.target_expression || vocab.word}“ ist jetzt TAUGHT -> bereit für Phase 4 Mastery.`
      );
    } else {
      session.round += 1;
      if (evaluation.follow_up_question) {
        session.transcript.push({ role: 'ai', text: evaluation.follow_up_question });
      }
      saveToStorage();
      showToast?.('🪞 Rückfrage des Prüfers — ergänze Synonyme & Grammatik-Reflex für TAUGHT.');
    }
    renderCurrent();
  }

  function startMasteryDrill(vocabId) {
    store.phase4TargetId = vocabId;
    store.phase4State = {
      vocabId,
      hintUsed: false,
      input: '',
      synonymsInput: '',
      feedback: null,
      passedThisRun: false,
      loading: false,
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

  async function evaluateMasteryAnswer(answerText, synonymsText = '') {
    const p4 = store.phase4State;
    if (!p4) return;
    const item = store.items[p4.vocabId];
    const vocab = getVocabMap().get(p4.vocabId);
    if (!item || !vocab) return;

    const clean = String(answerText || '').trim();
    if (!clean) {
      showToast?.(
        isFrenchCard(vocab)
          ? 'Bitte deinen transformierten französischen Satz aktiv eintippen/einsprechen.'
          : 'Bitte englisches Zielwort oder Antwortsatz aktiv eintippen/sprechen.'
      );
      return;
    }

    if (isFrenchCard(vocab)) {
      const cleanSyn = String(synonymsText || '').trim();
      p4.input = clean;
      p4.synonymsInput = cleanSyn;
      p4.loading = true;
      renderCurrent();

      const localCheck = evaluateFrenchMasteryLocally(vocab, clean, cleanSyn);

      const sysP4 = `Role: Strict Bavarian G9 French Abitur Mastery Examiner.
Task: Grade a live sentence transformation drill for "${vocab.target_expression}" (${vocab.grammar_trigger}).
Transformation prompt: "${vocab.transformation_prompt || ''}"
Mandatory synonyms pool: ${JSON.stringify(vocab.french_synonyms || [])}
Rules:
1. ANY wrong verb mood (Indicatif after Subjonctif trigger, Si + Conditionnel), ANY missing accord, or missing French synonym MUST set passed = false.
2. Return strict JSON: {"passed": boolean, "grammar_errors": string[], "missing_synonyms": boolean, "feedback": string}.`;

      const res = await routeStructuredJson(
        sysP4,
        `Transformierter Satz: "${clean}"\nGenannte Synonyme: "${cleanSyn}"`,
        getSettings?.(),
        () => ({
          passed: localCheck.passed,
          grammar_errors: localCheck.grammar_errors,
          missing_synonyms: localCheck.missing_synonyms,
          feedback: localCheck.passed
            ? `Parfait ! Fehlerfreie Satztransformation + gültige Synonyme (${localCheck.matched_synonyms.join(', ')}).`
            : localCheck.errors.join(' '),
        })
      );
      updateRouterStatus?.('Phase 4 Transformation & Synonym-Check (FR)', res.tier, res.logs);

      const aiVerdict = res.data || {};
      const mergedErrors = Array.from(
        new Set([...(localCheck.errors || []), ...(aiVerdict.grammar_errors || [])])
      );
      const missingSynonyms = Boolean(localCheck.missing_synonyms || aiVerdict.missing_synonyms);
      const isFlawless =
        !p4.hintUsed &&
        localCheck.passed &&
        aiVerdict.passed !== false &&
        !missingSynonyms &&
        mergedErrors.length === 0;

      p4.loading = false;

      if (!isFlawless) {
        item.consecutive_flawless_count = 0;
        if (item.state === ASH_STATES.MASTERED) item.state = ASH_STATES.TAUGHT;
        const reasonText = p4.hintUsed
          ? 'Hinweis genutzt — Serie auf 0 zurückgesetzt!'
          : mergedErrors.join(' ') || aiVerdict.feedback || 'Grammatik- oder Synonym-Lücke erkannt.';
        p4.feedback = {
          ok: false,
          text: `❌ Serie auf 0 / ${item.mastery_threshold} zurückgesetzt! ${reasonText}`,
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
          text: `🏆 MEISTERTAT (C1)! ${item.consecutive_flawless_count}/${item.mastery_threshold} fehlerfreie Transformationen + Synonyme — « ${vocab.target_expression} » ist MASTERED!`,
        };
      } else {
        p4.feedback = {
          ok: true,
          text: `✅ Fehlerfreie Transformation & Synonyme! Streak jetzt ${item.consecutive_flawless_count} / ${item.mastery_threshold}.${sameDayNotice}`,
        };
      }
      p4.passedThisRun = true;
      saveToStorage();
      onStatsChanged?.();
      renderCurrent();
      return;
    }

    // English Mastery Flow (unchanged!)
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
      language: store.activeTopic?.language || 'en',
      abiturTopic: store.activeTopic?.abitur_topic || null,
      topicTitle: store.activeTopic?.title || '',
      dailyStudied: todaySession.studiedVocabIds.length,
      dailyCap: DAILY_NEW_CAP,
      counts,
    };
  }

  function renderHeaderBanner(stats) {
    const topic = store.activeTopic;
    const isFr = isFrenchActive();
    const activeAbiTopic = isFr ? getAbiturTopicById(topic.abitur_topic) : null;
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
      <div class="card panel ash-header-card ${isFr ? 'ash-french-theme' : ''}">
        <div class="ash-title-row">
          <div>
            <div class="ash-badge-row">
              <span class="badge badge-accent">Anti-„Shelf-Help“ Engine</span>
              ${
                isFr
                  ? `<span class="badge ash-fr-badge">🇫🇷 Französisch-Abitur &amp; Grammatik-Ast</span>
                     <span class="badge ash-topic-pill">${escapeHtml(activeAbiTopic.germanLabel)}</span>`
                  : ''
              }
            </div>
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

  function renderFrenchTopicSelectorGrid({ activeTopicId, showProgress = false }) {
    const vocabMap = getVocabMap();
    const topicItems = showProgress ? getTopicItems() : [];
    return `
      <div class="ash-abitur-topic-grid" role="list" aria-label="9 Bayerische G9 Französisch-Abitur-Themen">
        ${ABITUR_TOPICS.map((t) => {
          const isSelected = t.id === activeTopicId;
          let progressLabel = '';
          if (showProgress) {
            const matching = topicItems.filter(
              (it) => (vocabMap.get(it.vocab_id)?.abitur_topic || it.abitur_topic) === t.id
            );
            const done = matching.filter((it) => it.state !== ASH_STATES.NEW && it.state !== ASH_STATES.EXPIRED_DECAYED).length;
            progressLabel = `<span class="ash-topic-count">${done}/${matching.length}</span>`;
          }
          return `
            <button
              type="button"
              class="ash-abitur-topic-card ${isSelected ? 'active' : ''}"
              data-ash-abitur-topic="${escapeHtml(t.id)}"
              title="${escapeHtml(t.description)}"
            >
              <div class="ash-abitur-topic-head">
                <strong>${escapeHtml(t.germanLabel)}</strong>
                ${progressLabel}
              </div>
              <small>${escapeHtml(t.description)}</small>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderPhase1() {
    const topic = store.activeTopic;
    const draft = store.interviewDraft;

    let onboardingHtml = '';
    if (draft && !topic) {
      const q = draft.currentQ;
      const isFrDraft = draft.language === 'fr';
      onboardingHtml = `
        <div class="card panel ash-card ${isFrDraft ? 'ash-french-card' : ''}">
          <div class="panel-header">
            <div>
              <h3>${
                isFrDraft
                  ? '🇫🇷 Französisch-Abitur Diagnostik-Interview (Nur hier Multiple Choice!)'
                  : '🤖 KI-Kontext-Interview (Nur hier Multiple Choice!)'
              }</h3>
              <p class="muted">${
                isFrDraft
                  ? `Fokus: „${escapeHtml(draft.problemStatement)}“ · Startthema: <strong>${escapeHtml(
                      getAbiturTopicById(draft.abiturTopicId).germanLabel
                    )}</strong>`
                  : `Zielproblem: „${escapeHtml(draft.problemStatement)}“`
              }</p>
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
                    <input type="text" id="ash-interview-e-input" placeholder="${
                      isFrDraft
                        ? 'z. B. Nächste Woche Referat über Les Banlieues, verwechsle oft Subjonctif & Indicatif…'
                        : 'Eigene Situation konkret formulieren…'
                    }" />
                    <button type="button" class="btn btn-secondary" id="ash-interview-e-btn">E übernehmen →</button>
                  </div>
                </div>
                <div class="btn-row" style="margin-top:0.75rem;">
                  <button type="button" class="btn btn-secondary btn-sm" id="ash-interview-cancel-btn">↩ Zurück zur Fokuswahl</button>
                  ${
                    draft.history.length >= 2
                      ? `<button type="button" class="btn btn-dark btn-sm" id="ash-interview-finish-early-btn">🎯 Nach ${draft.history.length} Antworten jetzt 90-Tage-Fokus generieren</button>`
                      : ''
                  }
                </div>
              `
          }
        </div>
      `;
    } else if (!topic) {
      const selectedAbi = getAbiturTopicById(store.selectedAbiturTopic);
      onboardingHtml = `
        <div class="card panel ash-card ash-french-featured">
          <div class="panel-header">
            <div>
              <span class="badge ash-fr-badge">🇫🇷 Vorkonfigurierter 90-Tage-Fokus · Bayerisches G9 Abitur</span>
              <h3>${escapeHtml(FRENCH_ABITUR_FOCUS_TITLE)}</h3>
              <p class="muted">
                Eliminiere den „Minor-Chord-Effekt“ (starke Ideen durch gesprochene Grammatikfehler zerstört):
                Automatisiere <strong>Subjonctif, Gérondif, Si-Sätze, Accords &amp; Doppelpronomen</strong> kombiniert mit
                <strong>C1-Wortschatz + zwingenden französischen Synonymen</strong> über alle 9 bayerischen Abiturthemen.
              </p>
            </div>
          </div>
          <p class="field-label" style="margin-top:0.5rem;">Wähle dein Startthema im 9-Themen-Abiturzyklus (aktiv: <strong>${escapeHtml(
            selectedAbi.germanLabel
          )}</strong>):</p>
          ${renderFrenchTopicSelectorGrid({ activeTopicId: selectedAbi.id, showProgress: false })}
          <div class="btn-row" style="margin-top:0.9rem;">
            <button type="button" class="btn btn-primary" id="ash-start-french-interview-btn">🇫🇷 Diagnostik-Interview (Französisch-Abitur) starten →</button>
            <button type="button" class="btn btn-secondary" id="ash-lock-french-direct-btn">🔒 Direkt 90-Tage-Fokus sperren (45 C1-Karten · 9 Themen)</button>
          </div>
        </div>

        <div class="card panel ash-card">
          <h3>🔒 Feature 1.1: 90-Tage-Problem-Gatekeeper (Englisch · Just-in-Time)</h3>
          <p class="ash-gatekeeper-prompt">
            „Welches konkrete Problem im echten Leben hilft dir dieses Vokabel-Thema genau jetzt zu lösen?“
          </p>
          ${renderSrLabel('ash-problem-input', 'Konkretes Problem im echten Leben beschreiben')}
          <textarea id="ash-problem-input" rows="3" placeholder="Beispiel: Kundengespräche & Preisverhandlungen auf Englisch führen, ohne bei Rückfragen zu stocken…"></textarea>
          ${store.gatekeeperError ? `<p class="ash-error-text" id="ash-gatekeeper-error">${escapeHtml(store.gatekeeperError)}</p>` : ''}
          <div class="ash-preset-chips">
            <button type="button" class="chip" data-ash-preset="Kundengespräche & Preisverhandlungen auf Englisch verhandeln">💼 Kundengespräche verhandeln</button>
            <button type="button" class="chip" data-ash-preset="Arztgespräche & medizinische Termine souverän auf Englisch meistern">🩺 Arztgespräche im Alltag</button>
            <button type="button" class="chip" data-ash-preset="Englisch-Abitur Erörterung & mündliche Prüfung präzise argumentieren">🎓 Englisch-Abitur Argumentation (B2/C1)</button>
          </div>
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-start-interview-btn">KI-Kontext-Interview starten →</button>
          </div>
        </div>
      `;
    } else if (isFrenchActive()) {
      const currentAbi = getAbiturTopicById(topic.abitur_topic);
      onboardingHtml = `
        <div class="card panel ash-card ash-french-card">
          <div class="panel-header">
            <div>
              <span class="badge ash-fr-badge">🇫🇷 Aktiver 90-Tage-Fokus gesperrt (9-Themen-Zyklus)</span>
              <h3>${escapeHtml(topic.title)}</h3>
              <p class="muted">${escapeHtml(topic.focusSummary)}</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase2-btn">Zu Phase 2 (Studieren) →</button>
          </div>
          <p>${escapeHtml(topic.rationale)}</p>
          <p class="field-label" style="margin-top:0.8rem;">Systematischer 9-Themen-Abiturzyklus (klicke ein Thema zum Aktivieren in Phase 2):</p>
          ${renderFrenchTopicSelectorGrid({ activeTopicId: currentAbi.id, showProgress: true })}
          <div class="ash-prompt-a-bar">
            <div>
              <strong>🤖 Prompt A · Französisch-Abitur &amp; Grammatik-Generator</strong>
              <p class="muted" style="margin:0.2rem 0 0;font-size:0.84rem;">
                Generiert bis zu 10 weitere C1-Karten für <strong>${escapeHtml(
                  currentAbi.germanLabel
                )}</strong> inkl. zwingender 2–3 französischer Synonyme, Grammar Trigger &amp; Spoken Fluency Chunk.
              </p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="ash-generate-fr-cards-btn" ${
              store.frenchGenerating ? 'disabled' : ''
            }>
              ${
                store.frenchGenerating
                  ? '⏳ Generiere C1-Karten…'
                  : `✨ Bis zu 10 C1-Karten für „${escapeHtml(currentAbi.title)}“ generieren`
              }
            </button>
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
        <h3>🏛️ Feature 2.5: „Bucharchitekt“ — AI Content Extractor ${isFrenchActive() ? '(Französisch C1)' : ''}</h3>
        <p class="muted">${
          isFrenchActive()
            ? 'Nenne einen Artikel (Le Monde, ARTE, France Inter), ein Werk (Monsieur Ibrahim, La Haine) oder füge Auszüge ein — extrahiert C1-Chunks samt französischen Synonymen & Grammatik-Auslösern.'
            : 'Nenne eine Person, einen Podcast, ein Buch oder füge Text ein — extrahiert gezielt Hochhebel-Vokabular & Mental Models für deinen Fokus.'
        }</p>
        <div class="ash-extractor-grid">
          ${renderSrLabel(
            'ash-extractor-source',
            isFrenchActive() ? 'Quelle oder Werk für C1-Extraktion' : 'Quelle, Buch oder Expertin/Experte'
          )}
          <input type="text" id="ash-extractor-source" placeholder="${
            isFrenchActive()
              ? 'Quelle (z. B. Le Monde – Laïcité, ARTE – Transition écologique, Monsieur Ibrahim…)'
              : 'Quelle / Expert:in (z. B. Chris Voss Negotiation, Financial Times…)'
          }" />
          ${renderSrLabel('ash-extractor-notes', 'Optionale Schlüsselzitate oder Textauszug')}
          <textarea id="ash-extractor-notes" rows="2" placeholder="Optional: Schlüsselzitate oder Textauszug einfügen…"></textarea>
        </div>
        <div class="btn-row" style="margin-top:0.6rem;">
          <button type="button" class="btn btn-secondary" id="ash-run-extractor-btn">🏛️ ${
            isFrenchActive() ? 'C1-Chunks & Synonyme extrahieren' : 'Vokabeln & Mental Models extrahieren'
          }</button>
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
    const isFrTopic = isFrenchActive();
    const isFr = isFrenchCard(vocab);

    let frenchTopicBarHtml = '';
    if (isFrTopic) {
      const currentAbi = getAbiturTopicById(store.activeTopic?.abitur_topic);
      const nextIdx = (ABITUR_TOPICS.findIndex((t) => t.id === currentAbi.id) + 1) % ABITUR_TOPICS.length;
      const nextAbi = ABITUR_TOPICS[nextIdx];
      frenchTopicBarHtml = `
        <div class="card panel ash-fr-topic-strip">
          <div>
            <span class="badge ash-fr-badge">🇫🇷 Aktives Abitur-Thema (${currentAbi.number}/9)</span>
            <strong>${escapeHtml(currentAbi.title)}</strong>
            <span class="muted">· ${escapeHtml(currentAbi.description)}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="ash-next-abitur-topic-btn" data-next-topic="${escapeHtml(
            nextAbi.id
          )}">Nächstes Thema (${nextAbi.number}. ${escapeHtml(nextAbi.title)}) →</button>
        </div>
      `;
    }

    let studyCardHtml = '';
    if (capReached) {
      studyCardHtml = `
        <div class="card panel ash-card ash-cap-locked">
          <h3>🛑 Tagesdosis erreicht: ${studiedTodayCount} / ${DAILY_NEW_CAP} ${isFrTopic ? 'C1-Ausdrücke' : 'Vokabeln'}</h3>
          <p>Hippocampus-Konsolidierung über Nacht aktiv. Passives Weiterkonsumieren über 10 neue Items hinaus ist gesperrt.</p>
          <p class="muted">Nutze jetzt die 3 Schluss-Reflexionen, exportiere deinen Action Step in den Kalender oder wechsle in Phase 3 (48h Anwendung &amp; Spiegeltest).</p>
        </div>
      `;
    } else if (!cursor || !vocab || !item) {
      studyCardHtml = `
        <div class="card panel ash-card">
          <h3>🎯 Alle aktuellen Fokus-Wörter studiert!</h3>
          <p class="muted">${
            isFrTopic
              ? 'Wechsle oben zum nächsten der 9 Abiturthemen, generiere in Phase 1 mit Prompt A neue C1-Karten oder trainiere deine offenen Karten in Phase 3 & 4.'
              : 'Nutze in Phase 1 den „Bucharchitekt“-Extractor für neues Fachvokabular oder trainiere deine offenen Wörter in Phase 3 & 4.'
          }</p>
          <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase3-btn">Zu Phase 3 (48h Apply Queue) →</button>
        </div>
      `;
    } else if (cursor.step === 'priming') {
      const primingQ = buildSituationalPrimingPrompt(vocab, store.activeTopic?.problemStatement);
      const cardTopic = isFr ? getAbiturTopicById(vocab.abitur_topic) : null;
      studyCardHtml = `
        <div class="card panel ash-card ${isFr ? 'ash-french-card' : ''}" data-ash-study-step="priming">
          <div class="panel-header">
            <div class="ash-badge-row">
              <span class="badge badge-accent">Schritt 1/3 · Pre-Study Priming ${isFr ? '(Abitur-Debatte / Referat)' : '(Dopamin-Trigger)'}</span>
              ${cardTopic ? `<span class="badge ash-topic-pill">🇫🇷 ${escapeHtml(cardTopic.germanLabel)}</span>` : ''}
              ${
                item.state === ASH_STATES.EXPIRED_DECAYED
                  ? `<span class="badge ash-badge-decayed">🔁 Re-Study nach 48h-Verfall</span>`
                  : ''
              }
            </div>
            <span class="muted">Tagesdosis: <strong>${studiedTodayCount} / ${DAILY_NEW_CAP}</strong></span>
          </div>
          <p class="ash-priming-prompt">${escapeHtml(primingQ)}</p>
          <label class="field-label" for="ash-priming-guess">${
            isFr
              ? 'Dein spontaner französischer Formulierungsversuch vor dem Aufdecken (C1-Register + Grammatikstruktur, kein Multiple Choice):'
              : 'Dein spontaner Rate-Versuch / mentaler Suchanker (kein Multiple Choice, kein „Wusste ich“):'
          }</label>
          <input type="text" id="ash-priming-guess" value="${escapeHtml(
            cursor.primingGuess || ''
          )}" placeholder="${
            isFr
              ? 'z. B. Bien que le gouvernement ait investi… (spontaner Versuch auf Französisch)'
              : 'Schreibe deine Vermutung oder ein englisches Stichwort…'
          }" />
          <div class="btn-row" style="margin-top:0.85rem;">
            <button type="button" class="btn btn-primary" id="ash-priming-reveal-btn">Antwort aufdecken &amp; einprägen →</button>
          </div>
        </div>
      `;
    } else if (cursor.step === 'reveal') {
      if (isFr) {
        const cardTopic = getAbiturTopicById(vocab.abitur_topic);
        const reflexBadge = vocab.grammar_reflex_badge || deriveGrammarReflexBadge(vocab.grammar_trigger);
        studyCardHtml = `
          <div class="card panel ash-card ash-french-card" data-ash-study-step="reveal">
            <div class="panel-header">
              <div class="ash-badge-row">
                <span class="badge badge-accent">Schritt 2/3 · Bewusstes Einprägen (C1 + Grammatik-Reflex)</span>
                <span class="badge ash-topic-pill">🇫🇷 ${escapeHtml(cardTopic.germanLabel)}</span>
              </div>
              <span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>
            </div>

            <div class="ash-reveal-box ash-french-reveal">
              <div class="ash-reveal-word-row">
                <div>
                  <h2 class="ash-reveal-word">${escapeHtml(vocab.target_expression)}</h2>
                  <p class="ash-reveal-translation" style="margin:0.2rem 0 0;"><strong>Bedeutung:</strong> ${escapeHtml(
                    vocab.translation
                  )}</p>
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-study-btn">🔊 Ausdruck (FR)</button>
                  <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-ref-btn">🔊 Satz (FR)</button>
                </div>
              </div>

              <div class="ash-synonyms-box">
                <span class="ash-box-label">Synonymes en français (Pflicht für Abitur-Variation &amp; Register)</span>
                <div class="ash-synonym-pills">
                  ${(vocab.french_synonyms || [])
                    .map((syn) => `<span class="ash-synonym-pill">${escapeHtml(syn)}</span>`)
                    .join('')}
                </div>
              </div>

              <div class="ash-chunk-box">
                <span class="ash-box-label">🗣️ Spoken Fluency Chunk (kauft Denkzeit &amp; erzwingt korrekte Grammatik)</span>
                <p class="ash-chunk-text">${escapeHtml(vocab.chunk_template)}</p>
              </div>

              <div class="ash-grammar-rule-line">
                <span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>
                <span><strong>${escapeHtml(vocab.grammar_trigger)}:</strong> ${escapeHtml(
          vocab.grammar_rule_short || ''
        )}</span>
              </div>

              <div class="ash-ref-sentence-box">
                <span class="ash-box-label">🎓 Abitur-Referenzsatz (${escapeHtml(cardTopic.title)})</span>
                <p class="ash-reveal-example">« ${escapeHtml(vocab.reference_sentence)} »</p>
              </div>
            </div>

            <p class="muted">Kein passives Abhaken: Gleich wird die Karte komplett ausgeblendet — du rekonstruierst Ausdruck, <strong>1–2 französische Synonyme</strong> und einen fehlerfreien Abitur-Satz mit dem exakten Grammatik-Trigger.</p>
            <div class="btn-row" style="margin-top:0.85rem;">
              <button type="button" class="btn btn-primary" id="ash-hide-franklin-btn">🙈 Karte komplett ausblenden &amp; rekonstruieren →</button>
            </div>
          </div>
        `;
      } else {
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
      }
    } else if (cursor.step === 'franklin') {
      if (isFr) {
        const reflexBadge = vocab.grammar_reflex_badge || deriveGrammarReflexBadge(vocab.grammar_trigger);
        studyCardHtml = `
          <div class="card panel ash-card ash-french-card" data-ash-study-step="franklin">
            <div class="panel-header">
              <span class="badge badge-accent">Schritt 3/3 · Verdeckte Franklin-Rekonstruktion (Grammatik &amp; Synonyme)</span>
              <span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>
            </div>
            <p class="muted">Vorlage verborgen 🔒 — Rekonstruiere Zielausdruck, <strong>mind. 1–2 französische Synonyme</strong> und einen grammatikalisch fehlerfreien Abitur-Satz mit dem Trigger <strong>${escapeHtml(
              vocab.grammar_trigger
            )}</strong>:</p>
            <div class="ash-franklin-form">
              <div>
                <label class="field-label" for="ash-franklin-word">1. Französischer Zielausdruck / Chunk</label>
                <input type="text" id="ash-franklin-word" value="${escapeHtml(
                  cursor.franklinWord || ''
                )}" placeholder="Exakten französischen Ausdruck aus dem Gedächtnis eingeben…" />
              </div>
              <div>
                <label class="field-label" for="ash-franklin-synonyms">2. Mindestens 1–2 französische Synonyme (Synonymes en français)</label>
                <input type="text" id="ash-franklin-synonyms" value="${escapeHtml(
                  cursor.franklinSynonyms || ''
                )}" placeholder="z. B. quoique, en dépit de…" />
              </div>
              <div>
                <label class="field-label" for="ash-franklin-sentence">3. Vollständiger Abitur-Argumentationssatz (mit ${escapeHtml(
                  vocab.grammar_trigger
                )})</label>
                <textarea id="ash-franklin-sentence" rows="3" placeholder="Schreibe einen fehlerfreien französischen Abitur-Satz (achte auf Modus, Accord &amp; C1-Register)…">${escapeHtml(
                  cursor.franklinSentence || ''
                )}</textarea>
              </div>
            </div>
            <div class="btn-row" style="margin-top:0.85rem;">
              <button type="button" class="btn btn-secondary btn-sm" id="ash-franklin-mic-btn">🎙️ Satz einsprechen (FR)</button>
              <button type="button" class="btn btn-primary" id="ash-franklin-compare-btn">🔍 Micro-Grammar Diff &amp; Synonyme prüfen</button>
            </div>
          </div>
        `;
      } else {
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
      }
    } else {
      if (isFr) {
        const diff = cursor.franklinDiff;
        const hasGrammarIssues =
          (diff?.mode_errors?.length || 0) > 0 || (diff?.accord_errors?.length || 0) > 0;
        const synOk = Boolean(diff?.synonyms_valid);
        const reflexBadge = vocab.grammar_reflex_badge || deriveGrammarReflexBadge(vocab.grammar_trigger);

        studyCardHtml = `
          <div class="card panel ash-card ash-french-card" data-ash-study-step="compare">
            <div class="panel-header">
              <div class="ash-badge-row">
                <span class="badge badge-accent">Side-by-Side Vergleich &amp; Micro-Grammar Diff</span>
                <span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>
              </div>
              <span class="badge ${!hasGrammarIssues && synOk ? 'ash-badge-green' : 'ash-badge-amber'}">${
                cursor.loadingDiff
                  ? '⏳ Prüfe Grammatik…'
                  : !hasGrammarIssues && synOk
                    ? '✅ Grammatik & Synonyme stark'
                    : '⚠️ Grammatik/Synonyme prüfen!'
              }</span>
            </div>

            ${
              cursor.loadingDiff
                ? `<p class="muted">⏳ Führe strengen französischen Micro-Grammar-Diff (Modus, Accord, Register &amp; Synonyme) durch…</p>`
                : `
                  <div class="ash-compare-grid">
                    <div class="ash-compare-col">
                      <h4>Deine Rekonstruktion</h4>
                      <p><strong>Ausdruck:</strong> ${escapeHtml(cursor.franklinWord)}</p>
                      <p><strong>Synonyme (FR):</strong> ${escapeHtml(cursor.franklinSynonyms)}</p>
                      <p><strong>Dein Abitur-Satz:</strong> ${escapeHtml(cursor.franklinSentence)}</p>
                    </div>
                    <div class="ash-compare-col ref">
                      <h4>Original-Referenz (C1)</h4>
                      <p><strong>Ausdruck:</strong> ${escapeHtml(vocab.target_expression)}</p>
                      <p><strong>Synonymes en français:</strong> ${escapeHtml((vocab.french_synonyms || []).join(' · '))}</p>
                      <p><strong>Fluency Chunk:</strong> ${escapeHtml(vocab.chunk_template)}</p>
                      <p><strong>Referenzsatz:</strong> « ${escapeHtml(vocab.reference_sentence)} »</p>
                    </div>
                  </div>

                  <div class="ash-micro-diff-box ${hasGrammarIssues || !synOk ? 'has-issues' : 'clean'}">
                    <h4>🔬 Micro-Grammar Diff</h4>
                    <p style="margin:0.25rem 0 0.5rem;">${escapeHtml(diff?.summary || '')}</p>
                    ${
                      diff?.mode_errors?.length
                        ? `<div class="ash-diff-group error">
                            <strong>⚠️ Modus-Fehler (Indicatif statt Subjonctif / Si-Falle):</strong>
                            <ul>${diff.mode_errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
                          </div>`
                        : ''
                    }
                    ${
                      diff?.accord_errors?.length
                        ? `<div class="ash-diff-group error">
                            <strong>⚠️ Accord- &amp; Struktur-Fehler:</strong>
                            <ul>${diff.accord_errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
                          </div>`
                        : ''
                    }
                    <div class="ash-diff-group ${synOk ? 'ok' : 'error'}">
                      <strong>${
                        synOk
                          ? `✅ Französische Synonyme erkannt (${escapeHtml(
                              (diff?.matched_synonyms || []).join(', ') || 'gültig'
                            )})`
                          : '⚠️ Französische Synonyme fehlen oder stimmen noch nicht!'
                      }</strong>
                    </div>
                    ${
                      diff?.register_upgrades?.length
                        ? `<div class="ash-diff-group upgrade">
                            <strong>💎 C1 Register-Upgrades:</strong>
                            <ul>${diff.register_upgrades.map((u) => `<li>${escapeHtml(u)}</li>`).join('')}</ul>
                          </div>`
                        : ''
                    }
                  </div>
                `
            }

            <div class="btn-row" style="margin-top:0.85rem;">
              <button type="button" class="btn btn-secondary" id="ash-franklin-retry-btn">↩️ Nochmal verdeckt korrigieren</button>
              <button type="button" class="btn btn-primary" id="ash-commit-studied-btn" ${
                cursor.loadingDiff ? 'disabled' : ''
              }>⏱️ Als STUDIED speichern &amp; 48h-Timer starten</button>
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
    }

    const synthesisHtml = `
      <div class="card panel ash-card">
        <div class="panel-header">
          <div>
            <h3>🧠 Tägliche Synthese (3 Reflexionen + 1 Kalender-Schritt)</h3>
            <p class="muted">Verankert die maximal 10 heutigen ${
              isFrTopic ? 'C1-Ausdrücke & Grammatik-Reflexe' : 'Wörter'
            } in echte Handlung (kein passiver In-App To-Do-Speicher).</p>
          </div>
          <span class="badge">Dosis: ${studiedTodayCount}/${DAILY_NEW_CAP}</span>
        </div>
        <div class="ash-reflection-grid">
          <div>
            <label class="field-label" for="ash-ref-surprised">1. Was hat mich heute sprachlich überrascht?</label>
            <textarea id="ash-ref-surprised" rows="2">${escapeHtml(session.reflections?.surprised || '')}</textarea>
          </div>
          <div>
            <label class="field-label" for="ash-ref-misused">2. ${
              isFrTopic
                ? 'Welchen Grammatik-Auslöser (z. B. Subjonctif, Accord) oder Ausdruck habe ich bisher falsch verwendet?'
                : 'Welches Wort habe ich bisher falsch verwendet oder falsch eingeschätzt?'
            }</label>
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
            ${renderSrLabel('ash-action-step', 'Konkreter Action Step innerhalb von 48 Stunden')}
            <input type="text" id="ash-action-step" value="${escapeHtml(
              session.actionStep || ''
            )}" placeholder="${
              isFrTopic
                ? 'z. B. Heute 2-Minuten-Sprachmemo über Les Banlieues mit « quoique + Subjonctif » aufnehmen'
                : 'z. B. Heute 3 neue Verhandlungs-Phrasen in echter E-Mail an Kunden verwenden'
            }" />
            ${renderSrLabel('ash-action-datetime', 'Datum und Uhrzeit für den Action Step')}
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
            <h3>📰 Feature 2.5: Automated Daily Briefing ${isFrTopic ? '(Französisch-Abitur C1)' : ''}</h3>
            <p class="muted">${
              isFrTopic
                ? 'Kurzer französischer C1-Lesetext zu deinem aktuellen Abitur-Thema + mündliche Prüfer-Abruf-Frage (kein MC).'
                : 'Kurzer englischer Lesetext mit deinen Fokus-Wörtern + offene aktive Abruf-Frage (kein MC).'
            }</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="ash-generate-briefing-btn">📰 Briefing generieren</button>
        </div>
        ${
          b
            ? `<div class="ash-briefing-body">
                <h4>${escapeHtml(b.title)}</h4>
                <p class="ash-briefing-text">${escapeHtml(b.english_text || b.text || '')}</p>
                <div class="btn-row" style="margin:0.45rem 0;">
                  <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-briefing-btn">🔊 Briefing vorlesen (${
                    b.language === 'fr' || isFrTopic ? 'FR' : 'EN'
                  })</button>
                  ${(b.target_words || []).map((w) => `<span class="badge badge-accent">${escapeHtml(w)}</span>`).join('')}
                </div>
                <p><strong>Aktive Abruf-Frage:</strong> ${escapeHtml(b.recall_question)}</p>
                <div class="ash-inline-form" style="margin-top:0.45rem;">
                  ${renderSrLabel('ash-briefing-answer', 'Antwort auf die aktive Abruf-Frage')}
                  <input type="text" id="ash-briefing-answer" value="${escapeHtml(
                    session.briefingAnswer || ''
                  )}" placeholder="${
                    b.language === 'fr' || isFrTopic
                      ? 'Formuliere deine französische C1-Antwort…'
                      : 'Formuliere deine englische Antwort…'
                  }" />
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
        <span>📅 Tagesdosis-Regel: <strong>${studiedTodayCount} / ${DAILY_NEW_CAP}</strong> neue ${
      isFrTopic ? 'C1-Ausdrücke' : 'Wörter'
    } heute</span>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.min(
          100,
          (studiedTodayCount / DAILY_NEW_CAP) * 100
        )}%"></div></div>
      </div>
      ${frenchTopicBarHtml}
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
    const isFr = isFrenchCard(activeVocab);

    let workAreaHtml = '';
    if (activeItem && activeVocab && activeItem.state === ASH_STATES.STUDIED) {
      const cd = formatCountdown(activeItem.application_deadline_at);
      const isRoleplay = store.phase3Mode === 'proof_b';
      const reflexBadge = isFr
        ? activeVocab.grammar_reflex_badge || deriveGrammarReflexBadge(activeVocab.grammar_trigger)
        : '';
      const cardTopic = isFr ? getAbiturTopicById(activeVocab.abitur_topic) : null;
      const exprLabel = activeVocab.target_expression || activeVocab.word;

      workAreaHtml = `
        <div class="card panel ash-card ${isFr ? 'ash-french-card' : ''}">
          <div class="panel-header">
            <div>
              <div class="ash-badge-row">
                <span class="badge badge-accent">STUDIED → APPLIED (48h Nachweis)</span>
                ${isFr ? `<span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>` : ''}
                ${cardTopic ? `<span class="badge ash-topic-pill">🇫🇷 ${escapeHtml(cardTopic.germanLabel)}</span>` : ''}
              </div>
              <h3>${escapeHtml(exprLabel)} <span class="muted">(${escapeHtml(activeVocab.translation)})</span></h3>
            </div>
            <span class="badge ${cd.urgencyClass}" data-ash-countdown="${escapeHtml(
              activeItem.application_deadline_at
            )}">⏱️ ${cd.label}</span>
          </div>
          <div class="segmented" style="margin-bottom:0.75rem;">
            <button type="button" class="seg-btn ${!isRoleplay ? 'active' : ''}" id="ash-mode-proof-a">${
              isFr ? 'Option A: Unterricht / Referat / Sprachmemo loggen' : 'Option A: Echtwelt-Satz loggen'
            }</button>
            <button type="button" class="seg-btn ${isRoleplay ? 'active' : ''}" id="ash-mode-proof-b">${
              isFr ? 'Option B: Mündliche Abitur-Mikrodebatte' : 'Option B: Live-Situations-Simulation'
            }</button>
          </div>
          ${
            isFr
              ? isRoleplay
                ? `<div class="ash-examiner-box">
                    <div class="ash-reveal-word-row">
                      <strong>🎓 Bayerischer Abitur-Prüfer (${escapeHtml(cardTopic?.title || '')}) — ohne Hilfen:</strong>
                      <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-examiner-btn">🔊 Prüferfrage (FR)</button>
                    </div>
                    <p style="margin:0.4rem 0 0;"><em>« ${escapeHtml(
                      activeVocab.examiner_question || cardTopic?.examinerPrompt || ''
                    )} »</em></p>
                    <p class="muted" style="margin:0.35rem 0 0;font-size:0.86rem;">Antworte per Mikrofon oder Text mit « <strong>${escapeHtml(
                      exprLabel
                    )}</strong> » und korrektem <strong>${escapeHtml(activeVocab.grammar_trigger)}</strong>.</p>
                  </div>`
                : `<p>Logge den echten französischen Satz aus dem <strong>Französisch-Unterricht</strong>, deiner <strong>Referat-Vorbereitung</strong> oder einer <strong>Sprachmemo</strong> (innerhalb von 48h) mit « <strong>${escapeHtml(
                    exprLabel
                  )}</strong> » (${escapeHtml(activeVocab.grammar_trigger)}):</p>`
              : isRoleplay
                ? `<p class="ash-roleplay-prompt">🎭 <strong>Micro-Roleplay (ohne Hilfen):</strong> Reagiere in 1–2 englischen Sätzen direkt auf diese Situation zu deinem Fokus („${escapeHtml(
                    store.activeTopic?.problemStatement || 'Praxis'
                  )}“) und baue „<strong>${escapeHtml(
                    activeVocab.word
                  )}</strong>“ natürlich ein: <em>„Can we revisit the current timeline and agree on the next concrete step?“</em></p>`
                : `<p>Kopiere oder sprich den echten Satz ein, in dem du „<strong>${escapeHtml(
                    activeVocab.word
                  )}</strong>“ heute wirklich (Mail, Chat, Call, Gespräch) eingesetzt hast:</p>`
          }
          ${renderSrLabel(
            'ash-proof-input',
            isFr
              ? `Französischer Abitur-Satz mit ${exprLabel}`
              : `Englischer Echtwelt- oder Simulationssatz mit ${activeVocab.word}`
          )}
          <textarea id="ash-proof-input" rows="3" placeholder="${
            isFr
              ? `Dein französischer Abitur-Satz mit « ${escapeHtml(exprLabel)} » (${escapeHtml(
                  activeVocab.grammar_trigger
                )})…`
              : `Dein englischer Echtwelt- oder Simulationssatz mit „${escapeHtml(activeVocab.word)}“…`
          }"></textarea>
          ${activeItem.last_feedback ? `<p class="ash-feedback-warn">${escapeHtml(activeItem.last_feedback)}</p>` : ''}
          <div class="btn-row" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="ash-proof-mic-btn">🎙️ Einsprechen (${
              isFr ? 'FR' : 'EN'
            })</button>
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
      const exprLabel = activeVocab.target_expression || activeVocab.word;
      const reflexBadge = isFr
        ? activeVocab.grammar_reflex_badge || deriveGrammarReflexBadge(activeVocab.grammar_trigger)
        : '';

      workAreaHtml = `
        <div class="card panel ash-card ${isFr ? 'ash-french-card' : ''}">
          <div class="panel-header">
            <div>
              <div class="ash-badge-row">
                <span class="badge badge-accent">Feature 3.2 · Spiegeltest (APPLIED → TAUGHT)</span>
                ${isFr ? `<span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>` : ''}
              </div>
              <h3>Erkläre „${escapeHtml(exprLabel)}“ (Runde ${mSess.round})</h3>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="ash-speak-mirror-btn">🔊 Aussprache (${
              isFr ? 'FR' : 'EN'
            })</button>
          </div>
          ${
            isFr
              ? `<div class="ash-mirror-prompt">
                  <p style="margin:0 0 0.4rem;">Erkläre deinem strengen Abitur-Prüfer per Sprache oder Text:</p>
                  <ol style="margin:0;padding-left:1.25rem;font-weight:500;">
                    <li>Was « <strong>${escapeHtml(exprLabel)}</strong> » bedeutet und wie sich seine <strong>französischen Synonyme</strong> in Nuance/Register unterscheiden.</li>
                    <li><strong>Warum</strong> hier genau <strong>${escapeHtml(
                      activeVocab.grammar_trigger
                    )}</strong> ausgelöst wird, damit es beim Sprechen zum automatischen Reflex wird (+ 1 fehlerfreier Beispielsatz).</li>
                  </ol>
                </div>`
              : `<p class="ash-mirror-prompt">
                  „Erkläre mir in eigenen Worten, was <strong>${escapeHtml(
                    activeVocab.word
                  )}</strong> genau bedeutet, wann man es nutzt und worin der Unterschied zu ähnlichen Wörtern liegt.“
                </p>`
          }
          ${
            mSess.transcript.length
              ? `<div class="ash-mirror-chat">
                  ${mSess.transcript
                    .map(
                      (msg) => `
                    <div class="ash-chat-msg ${msg.role}">
                      <strong>${
                        msg.role === 'user' ? 'Du' : isFr ? 'Abitur-Prüfer (Prompt B)' : 'Kritischer Schüler (KI)'
                      }:</strong>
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
                  ${
                    isFr
                      ? `<strong>Prüfer-Diagnose:</strong>
                         ${mSess.lastEval.missing_synonyms ? '<span class="badge ash-badge-red">Französische Synonyme fehlen!</span> ' : ''}
                         ${
                           mSess.lastEval.grammar_errors?.length
                             ? `<div>Grammatik-Fehler: ${escapeHtml(mSess.lastEval.grammar_errors.join(' · '))}</div>`
                             : ''
                         }
                         <div>${escapeHtml(mSess.lastEval.feedback || '')}</div>`
                      : `<strong>Lücken erkannt:</strong> ${escapeHtml((mSess.lastEval.gaps_detected || []).join(' · '))}`
                  }
                </div>`
              : ''
          }
          ${renderSrLabel('ash-mirror-input', `Eigene Erklärung für ${exprLabel}`)}
          <textarea id="ash-mirror-input" rows="3" placeholder="${
            isFr
              ? 'Erkläre Bedeutung, nenne französische Synonyme + Registerunterschied, erkläre den Grammatik-Reflex und gib einen Beispielsatz…'
              : 'Erkläre Bedeutung, Register/Anlass und Unterschied zu ähnlichen Ausdrücken…'
          }"></textarea>
          <div class="btn-row" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="ash-mirror-mic-btn">🎙️ Mündlich erklären (DE)</button>
            ${
              isFr
                ? `<button type="button" class="btn btn-secondary btn-sm" id="ash-mirror-mic-fr-btn">🎙️ Beispielsatz (FR)</button>`
                : ''
            }
            <button type="button" class="btn btn-primary" id="ash-submit-mirror-btn">🪞 Erklärung prüfen (Prompt B)</button>
          </div>
        </div>
      `;
    } else if (activeItem && activeItem.state === ASH_STATES.TAUGHT) {
      workAreaHtml = `
        <div class="card panel ash-card">
          <h3>🪞 „${escapeHtml(activeVocab?.target_expression || activeVocab?.word || '')}“ ist TAUGHT!</h3>
          <p>${escapeHtml(activeItem.last_feedback || 'Spiegeltest erfolgreich bestanden.')}</p>
          <button type="button" class="btn btn-primary btn-sm" id="ash-goto-phase4-btn">Zu Phase 4 (7× Mastery-Serie) →</button>
        </div>
      `;
    } else {
      workAreaHtml = `
        <div class="card panel ash-card">
          <h3>⏳ Keine offenen 48h-Wörter gewählt</h3>
          <p class="muted">Studiere in Phase 2 neue ${
            isFrenchActive() ? 'C1-Ausdrücke' : 'Wörter'
          } (dann startet jeweils der 48h-Timer) oder wähle unten ein Element aus.</p>
        </div>
      `;
    }

    return `
      ${workAreaHtml}
      <div class="card panel ash-card">
        <h3>⏱️ 48h-Anwendungs-Warteschlange (${studiedQueue.length} STUDIED · ${appliedQueue.length} bereit für Spiegeltest)</h3>
        ${
          !studiedQueue.length && !appliedQueue.length
            ? `<p class="muted">Aktuell warten keine Einträge in Phase 3.</p>`
            : `<div class="ash-queue-list">
                ${studiedQueue
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    const cd = formatCountdown(it.application_deadline_at);
                    const badgeHtml = isFrenchCard(w)
                      ? `<span class="ash-grammar-reflex-badge compact">${escapeHtml(
                          w.grammar_reflex_badge || deriveGrammarReflexBadge(w.grammar_trigger)
                        )}</span>`
                      : '';
                    return `
                      <div class="ash-queue-row">
                        <div class="ash-badge-row">
                          <strong>${escapeHtml(w.target_expression || w.word)}</strong>
                          <span class="muted">(${escapeHtml(w.translation)})</span>
                          ${badgeHtml}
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
                    const badgeHtml = isFrenchCard(w)
                      ? `<span class="ash-grammar-reflex-badge compact">${escapeHtml(
                          w.grammar_reflex_badge || deriveGrammarReflexBadge(w.grammar_trigger)
                        )}</span>`
                      : '';
                    return `
                      <div class="ash-queue-row">
                        <div class="ash-badge-row">
                          <strong>${escapeHtml(w.target_expression || w.word)}</strong>
                          <span class="badge badge-accent">APPLIED</span>
                          ${badgeHtml}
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
              <p class="muted">Ungenutztes Wissen verfällt nach 48 Stunden. Diese Einträge müssen in Phase 2 erneut aktiv rekonstruiert werden.</p>
              <div class="ash-queue-list">
                ${decayedQueue
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    return `
                      <div class="ash-queue-row">
                        <div>
                          <strong>${escapeHtml(w.target_expression || w.word)}</strong> <span class="badge ash-badge-decayed">EXPIRED_DECAYED</span>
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
        synonymsInput: '',
        feedback: null,
        passedThisRun: false,
        loading: false,
      };
    }

    const p4 = store.phase4State;
    const activeVocab = p4 ? vocabMap.get(p4.vocabId) : null;
    const activeItem = p4 ? store.items[p4.vocabId] : null;
    const isFr = isFrenchCard(activeVocab);

    let drillHtml = '';
    if (p4 && activeVocab && activeItem) {
      const streak = activeItem.consecutive_flawless_count || 0;
      const threshold = activeItem.mastery_threshold || DEFAULT_MASTERY_THRESHOLD;
      const dots = Array.from({ length: threshold }, (_, i) => i < streak);

      if (isFr) {
        const cardTopic = getAbiturTopicById(activeVocab.abitur_topic);
        const reflexBadge = activeVocab.grammar_reflex_badge || deriveGrammarReflexBadge(activeVocab.grammar_trigger);
        drillHtml = `
          <div class="card panel ash-card ash-french-card">
            <div class="panel-header">
              <div>
                <div class="ash-badge-row">
                  <span class="badge badge-accent">Phase 4 · Live-Satztransformation (Kein Multiple Choice!)</span>
                  <span class="ash-grammar-reflex-badge">${escapeHtml(reflexBadge)}</span>
                  <span class="badge ash-topic-pill">🇫🇷 ${escapeHtml(cardTopic.germanLabel)}</span>
                </div>
                <h3>Strenge Grammatik- &amp; Synonym-Rechenschaft</h3>
              </div>
              <div class="ash-streak-dots" title="Fehlerfreie Abrufe über getrennte Tage">
                ${dots.map((filled) => `<span class="ash-dot ${filled ? 'filled' : ''}"></span>`).join('')}
                <strong style="margin-left:0.35rem;">${streak} / ${threshold}</strong>
              </div>
            </div>

            <p class="ash-mastery-cloze">🎯 Transformations-Aufgabe: ${escapeHtml(
              activeVocab.transformation_prompt ||
                `Formuliere einen fehlerfreien Abitur-Satz mit « ${activeVocab.target_expression} » (${activeVocab.grammar_trigger}) und nenne mind. 1 französisches Synonym.`
            )}</p>
            <p class="muted" style="font-size:0.86rem;">Null-Fehler-Regel: Jeder Modusfehler (z. B. Indicatif nach bien que), fehlender Accord oder fehlendes französisches Synonym setzt deinen Streak auf <strong>0</strong> zurück.</p>

            ${
              p4.hintUsed
                ? `<p class="ash-feedback-warn">💡 Hinweis (Streak → 0): Chunk-Anker « ${escapeHtml(
                    activeVocab.chunk_template
                  )} » · Erstes Synonym beginnt mit „${escapeHtml(
                    extractSynonymCore(activeVocab.french_synonyms?.[0]).slice(0, 3)
                  )}…“</p>`
                : ''
            }

            <div class="ash-franklin-form">
              <div>
                <label class="field-label" for="ash-mastery-input">1. Transformierter französischer Abitur-Satz</label>
                <textarea id="ash-mastery-input" rows="2" placeholder="Schreibe oder sprich den fehlerfrei transformierten französischen Satz…">${escapeHtml(
                  p4.input || ''
                )}</textarea>
              </div>
              <div>
                <label class="field-label" for="ash-mastery-synonyms">2. Französische Synonyme aus dem Gedächtnis (mind. 1–2)</label>
                <input type="text" id="ash-mastery-synonyms" value="${escapeHtml(
                  p4.synonymsInput || ''
                )}" placeholder="z. B. quoique, en dépit de…" />
              </div>
            </div>

            ${
              p4.feedback
                ? `<p class="${p4.feedback.ok ? 'ash-feedback-ok' : 'ash-feedback-warn'}">${escapeHtml(
                    p4.feedback.text
                  )}</p>`
                : ''
            }
            <div class="btn-row" style="margin-top:0.8rem;">
              <button type="button" class="btn btn-secondary btn-sm" id="ash-mastery-mic-btn">🎙️ Sprechen (FR)</button>
              <button type="button" class="btn btn-secondary btn-sm" id="ash-mastery-hint-btn">💡 Hinweis zeigen (Serie → 0!)</button>
              <button type="button" class="btn btn-primary" id="ash-mastery-check-btn" ${p4.loading ? 'disabled' : ''}>${
                p4.loading ? '⏳ Prüfe Transformation…' : 'Fehlerfrei prüfen →'
              }</button>
            </div>
          </div>
        `;
      } else {
        const cloze = activeVocab.example
          ? redactTargetWord(activeVocab.example, activeVocab.word)
          : `Setze das passende englische Wort für „${activeVocab.translation}“ ein: _____`;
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
            ${renderSrLabel('ash-mastery-input', 'Englisches Zielwort oder vollständigen Antwortsatz eingeben')}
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
      }
    } else {
      drillHtml = `
        <div class="card panel ash-card">
          <h3>🏆 Phase 4 Wartepool</h3>
          <p class="muted">Bestehe zuerst in Phase 3 den Spiegeltest (APPLIED → TAUGHT), damit ${
            isFrenchActive() ? 'C1-Ausdrücke' : 'Wörter'
          } hier ins 7× Null-Fehler-Training gelangen.</p>
        </div>
      `;
    }

    return `
      ${drillHtml}
      <div class="card panel ash-card">
        <h3>📊 Mastery-Fortschritt (${masteryPool.length} Einträge in TAUGHT/MASTERED)</h3>
        ${
          !masteryPool.length
            ? `<p class="muted">Noch keine Einträge im Status TAUGHT oder MASTERED.</p>`
            : `<div class="ash-queue-list">
                ${masteryPool
                  .map((it) => {
                    const w = vocabMap.get(it.vocab_id);
                    if (!w) return '';
                    const isMastered = it.state === ASH_STATES.MASTERED;
                    const badgeHtml = isFrenchCard(w)
                      ? `<span class="ash-grammar-reflex-badge compact">${escapeHtml(
                          w.grammar_reflex_badge || deriveGrammarReflexBadge(w.grammar_trigger)
                        )}</span>`
                      : '';
                    return `
                      <div class="ash-queue-row">
                        <div class="ash-badge-row">
                          <strong>${escapeHtml(w.target_expression || w.word)}</strong>
                          <span class="badge ${isMastered ? 'ash-badge-green' : 'badge-accent'}">${it.state}</span>
                          ${badgeHtml}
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
          showToast?.(`🎙️ Erkannt (${lang}): „${spoken}“`);
        }
      };
      rec.onerror = () => showToast?.('🎙️ Mikrofon konnte nichts verstehen — Textfeld bleibt aktiv.');
      activeMic = rec;
      rec.start();
      showToast?.(`🎙️ Aufnahme läuft (${lang}) — bitte deutlich sprechen…`);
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
      store.phase3TargetId = null;
      store.phase4TargetId = null;
      store.phase4State = null;
      store.mirrorSession = null;
      store.unlockConfirmOpen = false;
      store.uiPhase = 'phase1';
      saveToStorage();
      onStatsChanged?.();
      renderCurrent();
    });

    // Phase 1 French Abitur topic selector & launch buttons
    hostEl.querySelectorAll('[data-ash-abitur-topic]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.ashAbiturTopic;
        if (!tid) return;
        if (store.activeTopic && isFrenchActive()) {
          switchActiveAbiturTopic(tid);
        } else {
          store.selectedAbiturTopic = tid;
          saveToStorage();
          renderCurrent();
        }
      });
    });

    document.getElementById('ash-start-french-interview-btn')?.addEventListener('click', () => {
      startInterview(FRENCH_ABITUR_FOCUS_TITLE, {
        language: 'fr',
        abiturTopicId: store.selectedAbiturTopic || ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
      });
    });

    document.getElementById('ash-lock-french-direct-btn')?.addEventListener('click', () => {
      createFrenchAbiturTopic(store.selectedAbiturTopic || ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE);
      showToast?.('🇫🇷🔒 Französisch-Abitur 90-Tage-Fokus gesperrt (45 C1-Karten · 9 Themen)! Starte Phase 2.');
      renderCurrent();
    });

    document.getElementById('ash-generate-fr-cards-btn')?.addEventListener('click', () => {
      generateFrenchCardsForTopic(store.activeTopic?.abitur_topic);
    });

    document.getElementById('ash-interview-cancel-btn')?.addEventListener('click', () => {
      store.interviewDraft = null;
      saveToStorage();
      renderCurrent();
    });

    // Phase 1 English events
    hostEl.querySelectorAll('[data-ash-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = document.getElementById('ash-problem-input');
        if (ta) ta.value = chip.dataset.ashPreset || '';
      });
    });
    document.getElementById('ash-start-interview-btn')?.addEventListener('click', () => {
      const ta = document.getElementById('ash-problem-input');
      startInterview(ta?.value || '', { language: 'en' });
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
    document.getElementById('ash-next-abitur-topic-btn')?.addEventListener('click', (evt) => {
      const nextId = evt.currentTarget?.dataset?.nextTopic;
      if (nextId) switchActiveAbiturTopic(nextId);
    });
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
      if (w) speakCardText(w, w.target_expression || w.word);
    });
    document.getElementById('ash-speak-ref-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.studyCursor?.vocabId);
      if (w) speakCardText(w, w.reference_sentence || w.example);
    });
    document.getElementById('ash-hide-franklin-btn')?.addEventListener('click', () => {
      store.studyCursor.step = 'franklin';
      saveToStorage();
      renderCurrent();
    });
    document.getElementById('ash-franklin-mic-btn')?.addEventListener('click', () => {
      startMicForElement('ash-franklin-sentence', 'fr-FR');
    });
    document.getElementById('ash-franklin-compare-btn')?.addEventListener('click', () => {
      runFranklinCompare();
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
      item.franklin_meaning = c.franklinMeaning || '';
      item.franklin_synonyms = c.franklinSynonyms || '';
      item.franklin_sentence = c.franklinSentence;
      item.franklin_grammar_diff = c.franklinDiff || null;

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
      const prefix = isFrenchActive() ? 'Französisch-Abitur Action Step' : 'Englisch Action Step';
      const ics = buildIcsContent({
        title: `${prefix}: ${session.actionStep.slice(0, 60)}`,
        description: `Anti-Shelf-Help Umsetzung (${store.activeTopic?.title || 'Sprachfokus'}).`,
        startIso,
      });
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${isFrenchActive() ? 'franzoesisch-abitur' : 'oxford'}-action-step-${getTodayIso()}.ics`;
      a.click();
      URL.revokeObjectURL(url);
      session.actionExported = true;
      saveToStorage();
      showToast?.('📅 .ics Kalender-Termin innerhalb von 48h heruntergeladen!');
    });

    document.getElementById('ash-open-gcal-btn')?.addEventListener('click', () => {
      const session = syncSynthesisFields();
      const startIso = validateCalendarRange(session.actionScheduledAt);
      const prefix = isFrenchActive() ? 'Französisch-Abitur Action Step' : 'Englisch Action Step';
      const url = buildGoogleCalendarUrl({
        title: `${prefix}: ${session.actionStep || 'Vokabeln anwenden'}`,
        description: `90-Tage-Fokus: ${store.activeTopic?.problemStatement || ''}`,
        startIso,
      });
      window.open(url, '_blank', 'noopener,noreferrer');
    });

    document.getElementById('ash-generate-briefing-btn')?.addEventListener('click', generateDailyBriefing);
    document.getElementById('ash-speak-briefing-btn')?.addEventListener('click', () => {
      const b = getTodaySession().briefing;
      const txt = b?.english_text || b?.text;
      if (!txt) return;
      if (b?.language === 'fr' || isFrenchActive()) speakFrench(txt);
      else speakEnglish(txt);
    });
    document.getElementById('ash-check-briefing-btn')?.addEventListener('click', () => {
      const session = getTodaySession();
      const ans = document.getElementById('ash-briefing-answer')?.value?.trim() || '';
      const isFrBrief = session.briefing?.language === 'fr' || isFrenchActive();
      if (ans.split(/\s+/).filter(Boolean).length < 4) {
        showToast?.(
          isFrBrief
            ? 'Bitte einen vollständigen französischen Antwortsatz schreiben (kein MC).'
            : 'Bitte einen vollständigen englischen Antwortsatz schreiben (kein MC).'
        );
        return;
      }
      session.briefingAnswer = ans;
      if (isFrBrief) {
        const micro = analyzeFrenchMicroGrammar(ans, null);
        const usedAny = (session.briefing?.target_words || []).some((tw) => containsFrenchExpression(ans, tw));
        if (micro.hasErrors) {
          session.briefingFeedback = `⚠️ Grammatik-Hinweis: ${micro.grammarErrors.join(' ')}`;
        } else if (usedAny) {
          session.briefingFeedback = '✅ Très bien ! Aktiver C1-Ausdruck aus dem Briefing grammatikalisch sauber eingesetzt.';
        } else {
          session.briefingFeedback = `💡 Grammatikalisch sauber — baue beim nächsten Mal gezielt einen der Ausdrücke (${(
            session.briefing?.target_words || []
          ).join(', ')}) ein.`;
        }
      } else {
        const usedAny = (session.briefing?.target_words || []).some((tw) => containsTargetWordOrStem(ans, tw));
        session.briefingFeedback = usedAny
          ? '✅ Stark! Aktives Fokus-Wort aus dem Briefing korrekt im eigenen Satz verwendet.'
          : `💡 Satz verstanden — versuche beim nächsten Mal gezielt eines der Wörter (${(
              session.briefing?.target_words || []
            ).join(', ')}) einzubauen.`;
      }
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
    document.getElementById('ash-speak-examiner-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.phase3TargetId);
      if (w) speakFrench(w.examiner_question || getAbiturTopicById(w.abitur_topic).examinerPrompt);
    });
    document.getElementById('ash-proof-mic-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.phase3TargetId);
      startMicForElement('ash-proof-input', isFrenchCard(w) ? 'fr-FR' : 'en-US');
    });
    document.getElementById('ash-submit-proof-btn')?.addEventListener('click', () => {
      const txt = document.getElementById('ash-proof-input')?.value || '';
      const w = getVocabMap().get(store.phase3TargetId);
      const modeLabel = isFrenchCard(w)
        ? store.phase3Mode === 'proof_b'
          ? 'Mündliche Abitur-Mikrodebatte'
          : 'Unterricht / Referat / Sprachmemo'
        : store.phase3Mode === 'proof_b'
          ? 'Situations-Micro-Roleplay'
          : 'Echtwelt-Nachweis';
      validateApplicationProof(store.phase3TargetId, txt, modeLabel);
    });

    document.getElementById('ash-speak-mirror-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.mirrorSession?.vocabId || store.phase3TargetId);
      if (w) speakCardText(w, w.target_expression || w.word);
    });
    document.getElementById('ash-mirror-mic-btn')?.addEventListener('click', () => {
      startMicForElement('ash-mirror-input', 'de-DE');
    });
    document.getElementById('ash-mirror-mic-fr-btn')?.addEventListener('click', () => {
      startMicForElement('ash-mirror-input', 'fr-FR');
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
          franklinSynonyms: '',
          franklinSentence: '',
          franklinDiff: null,
          loadingDiff: false,
        };
        store.uiPhase = 'phase2';
        saveToStorage();
        onStatsChanged?.();
        renderCurrent();
      });
    });

    // Phase 4 events
    document.getElementById('ash-mastery-mic-btn')?.addEventListener('click', () => {
      const w = getVocabMap().get(store.phase4State?.vocabId);
      startMicForElement('ash-mastery-input', isFrenchCard(w) ? 'fr-FR' : 'en-US');
    });
    document.getElementById('ash-mastery-hint-btn')?.addEventListener('click', triggerMasteryHint);
    document.getElementById('ash-mastery-check-btn')?.addEventListener('click', () => {
      const val = document.getElementById('ash-mastery-input')?.value || '';
      const synVal = document.getElementById('ash-mastery-synonyms')?.value || '';
      if (store.phase4State) {
        store.phase4State.input = val;
        store.phase4State.synonymsInput = synVal;
      }
      evaluateMasteryAnswer(val, synVal);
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
      frenchCards: data.frenchCards && typeof data.frenchCards === 'object' ? data.frenchCards : {},
      dailySessions: data.dailySessions && typeof data.dailySessions === 'object' ? data.dailySessions : {},
      extractedModules: Array.isArray(data.extractedModules) ? data.extractedModules : [],
      frenchGenerating: false,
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
