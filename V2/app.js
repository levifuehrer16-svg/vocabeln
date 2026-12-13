import {
  routeTTS,
  routeImage,
  routeMnemonicExplanation,
  routeFolderSuggestion,
  buildVisualPrompt,
  stopAllAudio,
  getEnglishBrowserVoices,
  routeStructuredJson,
} from './ai-router.js';
import { createAbiturController } from './abitur.js';
import { createAntiShelfHelpController } from './anti-shelf-help.js';
import { createDopamineFeedController } from './dopamine-feed.js';
import { createDailyLoopController } from './daily-loop.js';
import { createVocabPodcastController } from './vocab-podcast.js';
import { createBackupSyncController } from './backup-sync.js';
import { initQuickShareController } from './quick-share.js';
import { createBookReaderController } from './book-reader.js';
import { createVocabCalendarController, recordLearnedWordOnCalendar, formatGermanDate } from './vocab-calendar.js';
import { createUxAssistantController, APP_VERSION } from './ux-assistant.js';
import { defaultSchedulerService } from './fsrs-scheduler.js';
import { createFsrsOptimizerController } from './fsrs-optimizer.js';
import {
  getEffectiveLevel,
  isCardDueToday,
  isSevereFsrsTroublemaker,
  selectSweetSpotDailyPackage,
  planDailyNewWordsForDate,
} from './sweet-spot.js';
import { getSynonymBranch, getWordSynonymsList, explainSynonymNuancesWithAi } from './synonym-branches.js';
import { FRENCH_ABITUR_SEED_CARDS } from './french-abitur-data.js';
import {
  initCrossTranslationIndex,
  setCrossActiveLanguages,
  renderCrossMiniBadgeHtml,
  hydrateCrossTranslations,
  installCrossMiniSpeakHandler,
} from './cross-translate.js';
import { createEntitlementService } from './entitlement-service.js';
import {
  DEFAULT_NATIVE_LANG,
  normalizeLangCode,
  getAllLanguages,
  getLanguageMeta,
  resolveTtsLocale,
  resolveSpeechRecLocale,
  getDirectionLabels,
  isAbiturSupported,
  hasStarterWordsForLanguage,
  getStarterWordsForLanguage,
  createCustomLanguageEntry,
} from './languages/registry.js';
import { loadActivePacks } from './packs/pack-loader.js';
import { speakSegmentWithCascade, getSelectedVoiceId, setSelectedVoiceId, playAudioBlob } from './audio-engine.js';
import { testGeminiConnection, normalizeApiKey, clearCachedGeminiSurface } from './gemini-client.js';
import { initFirebaseApp } from './firebase-config.js';
import {
  getRootFolderId,
  findDeepestFolderId,
  getFolderById,
  getDescendantIds,
  buildFolderOptions,
  getFolderPathLabel,
  inferDefaultFolderId,
  resolveWordFolderId,
  canMoveFolder,
  renderRecursiveFolderTree,
} from './folder-tree.js';
import { createGrammarTrackerController, buildFocusDrillPrompt } from './grammar-tracker.js';
import { createGrammarDashboard } from './grammar-dashboard.js';
import { createLearnerProfileController } from './learner-profile.js';
import { createExamPlanController } from './exam-plan.js';
import { createExamAutopilotUi } from './exam-autopilot-ui.js';
import { createOralExamController } from './oral-exam.js';
import { createWordUpgradeController } from './word-upgrade.js';

let grammarRules = [];

const STORAGE_KEY = 'oxford5000_ai_router_app_v1';
const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];
const OPTIMAL_DAILY_GOAL = 20;
const MIN_DAILY_GOAL = 5;
const MAX_DAILY_GOAL = 100;

function clampDailyGoal(val) {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num) || num <= 0) return OPTIMAL_DAILY_GOAL;
  return Math.max(MIN_DAILY_GOAL, Math.min(MAX_DAILY_GOAL, num));
}

const DEFAULT_SETTINGS = {
  dailyLimit: OPTIMAL_DAILY_GOAL,
  selectedLevels: [...CEFR_LEVELS],
  prioritizeLearning: true,
  geminiApiKey: '',
  googleTtsApiKey: '',
  openaiApiKey: '',
  anthropicApiKey: '',
  elevenlabsApiKey: '',
  simulateFailure: 'none',
  speechLang: 'en-GB',
  speechRate: 0.95,
  preferredVoiceName: '',
  autoLoadImage: false,
  autoSpeak: false,
  listeningMode: false,
  reverseDirection: false,
  clozeMode: false,
  micMode: false,
  dailyFolderId: 'ALL',
  theme: 'light',
  nativeLang: DEFAULT_NATIVE_LANG,
  activeLanguages: ['en', 'fr'],
  customLanguages: [],
  onboardingCompleted: false,
};

function addDaysToToday(days = 1) {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatShortTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(
    2,
    '0'
  )}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/**
 * Echter Fisher-Yates-Shuffle ohne Duplikate
 */
function fisherYatesShuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildDailyDeckIds(
  vocabList,
  progress,
  levels,
  limit,
  prioritizeLearning = false,
  folderFilterId = 'ALL',
  folders = [],
  challengingQuota = null,
  lightQuota = null
) {
  const lvlSet = new Set(levels?.length ? levels : CEFR_LEVELS);
  const rootId = getRootFolderId(folders);
  const allowedFolders =
    folderFilterId && folderFilterId !== 'ALL' && folderFilterId !== rootId
      ? getDescendantIds(folders, folderFilterId)
      : null;

  const candidates = (vocabList || []).filter((w) => {
    if ((progress?.[w.id]?.status || 'new') !== 'new') return false;
    const eff = getEffectiveLevel(w);
    const levelMatch =
      lvlSet.has(w.level) ||
      (w.level === 'C2' && lvlSet.has('C1')) ||
      ((lvlSet.has('B1') || lvlSet.has('A2')) && eff.isCognateUpgrade);
    if (!levelMatch) return false;
    if (allowedFolders && !allowedFolders.has(w.folderId)) return false;
    return true;
  });

  if (candidates.length === 0) return [];
  const count = Math.max(1, Math.min(clampDailyGoal(limit), candidates.length));
  const cQuota = challengingQuota ?? state.settings?.newChallengingPerDay ?? 5;
  const lQuota = lightQuota ?? state.settings?.newLightPerDay ?? 3;
  const pkg = selectSweetSpotDailyPackage({
    candidates,
    progress,
    dailyGoal: count,
    challengingQuota: cQuota,
    lightQuota: lQuota,
    todayKey: getTodayKey(),
    prioritizeLearning,
  });
  return pkg.ids;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildWordMatchRegex(word) {
  const clean = word.trim();
  const stems = [clean];
  if (clean.length > 4 && clean.endsWith('e')) stems.push(clean.slice(0, -1));
  if (clean.length > 4 && clean.endsWith('y')) stems.push(clean.slice(0, -1) + 'i');
  const pattern = stems
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  return new RegExp(`\\b((?:${pattern})[a-z]*)\\b`, 'gi');
}

function maskTargetWord(sentence, word) {
  const safeSentence = escapeHtml(sentence || '');
  if (!word) return safeSentence;
  return safeSentence.replace(buildWordMatchRegex(word), '<span class="cloze-blank">_____</span>');
}

function highlightTargetWord(sentence, word) {
  const safeSentence = escapeHtml(sentence || '');
  if (!word) return safeSentence;
  return safeSentence.replace(buildWordMatchRegex(word), '<span class="highlight-word">$1</span>');
}

// ============================================================================
// APP STATE & LOCALSTORAGE (STRIKTE TRENNUNG: SOFTCODE JSON + USER-DELTA)
// ============================================================================

let baseFolders = [];
let baseVocab = [];
let baseFrenchVocab = [];
let baseExtraPackVocab = [];
let softcodeDefaultSettings = { ...DEFAULT_SETTINGS };
let state = loadState();
let ui = {
  activeTab: 'loop',
  dailyEngineMode: 'classic',
  lastTodayView: 'loop',
  lastLearnView: 'manager',
  lastAbiturView: 'abitur',
  isFlipped: false,
  showContextHint: false,
  listeningRevealed: false,
  imageLoadingFor: null,
  showPromptDetails: false,
  lastAudioBadge: '',
  lastRouterBadge: 'Sprach- & Lern-Engine bereit',
  lastRouterStage: 1,
  lastRouterTrace: ['System gestartet — Bereit für automatische Multi-Modell-Fallbacks.'],
  liveMnemonics: {}, // { [wordId]: { text, badge } }
  editingMnemonicFor: null,
  triageLevels: [...CEFR_LEVELS],
  triageFolderId: 'ALL',
  triageIncludeLearning: false,
  triagePeek: false,
  triageHistory: [],
  triageBusy: false,
  activeFolderId: null,
  folderSearchQuery: '',
  micTranscript: '',
  micVerdict: null, // { ok: boolean, message: string }
  micActive: false,
  clozeInput: '',
  clozeVerdict: null, // { ok: boolean, message: string }
  managerQuery: '',
  managerLangMode: 'split', // 'split' | 'all' | language code
  managerStatus: 'all',
  managerLevel: 'ALL',
  managerPos: 'ALL',
  managerSort: 'default',
  managerVisibleCount: 40,
  managerFrVisibleCount: 40,
  managerVisibleByLang: {},
  expandedWordId: null,
  cardMoreMenuOpen: false,
  cardShownForId: null,
  cardShownAtMs: 0,
};

function getFreshState() {
  return {
    progress: {},
    customFolders: [],
    folderOverrides: {},
    deletedFolderIds: [],
    wordOverrides: {},
    deletedWordIds: [],
    customWords: [],
    customMnemonics: {},
    recentTriage: [],
    settings: { ...softcodeDefaultSettings },
    dailyDeck: null,
    imageCache: {},
    streak: { count: 0, lastActiveDate: null, reviewedToday: 0, todayDate: getTodayKey() },
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getFreshState();
    const parsed = JSON.parse(raw);
    const base = getFreshState();
    const parsedSettings = parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {};
    const hasExplicitOnboarding = parsedSettings.onboardingCompleted !== undefined;
    const rawActive =
      Array.isArray(parsedSettings.activeLanguages) && parsedSettings.activeLanguages.length
        ? parsedSettings.activeLanguages.map((c) => normalizeLangCode(c)).filter(Boolean)
        : ['en', 'fr'];
    const mergedSettings = {
      ...softcodeDefaultSettings,
      ...parsedSettings,
      nativeLang: parsedSettings.nativeLang || DEFAULT_NATIVE_LANG,
      activeLanguages: Array.from(new Set(rawActive)),
      customLanguages: Array.isArray(parsedSettings.customLanguages) ? parsedSettings.customLanguages : [],
      onboardingCompleted: hasExplicitOnboarding ? Boolean(parsedSettings.onboardingCompleted) : true,
    };
    return {
      ...base,
      ...parsed,
      // Legacy-Feld für einmalige Migration nach dem Laden von data/folders.json merken
      _legacyFolders: Array.isArray(parsed.folders) ? parsed.folders : null,
      customFolders: Array.isArray(parsed.customFolders) ? parsed.customFolders : [],
      folderOverrides: parsed.folderOverrides && typeof parsed.folderOverrides === 'object' ? parsed.folderOverrides : {},
      deletedFolderIds: Array.isArray(parsed.deletedFolderIds) ? parsed.deletedFolderIds : [],
      wordOverrides: parsed.wordOverrides || {},
      deletedWordIds: Array.isArray(parsed.deletedWordIds) ? parsed.deletedWordIds : [],
      recentTriage: Array.isArray(parsed.recentTriage) ? parsed.recentTriage : [],
      settings: mergedSettings,
      streak: { ...base.streak, ...(parsed.streak || {}) },
      progress: parsed.progress || {},
      customWords: Array.isArray(parsed.customWords) ? parsed.customWords : [],
      customMnemonics: parsed.customMnemonics || {},
      imageCache: parsed.imageCache || {},
    };
  } catch {
    return getFreshState();
  }
}

const entitlementService = createEntitlementService({
  onStateChange: () => {
    renderWidgetGlassSettingsUi();
    renderSettingsLanguageGrid();
    renderEntitlementSettingsUi();
  },
  onPaywallRequired: (payload) => openEntitlementPaywall(payload),
});

function getCustomLanguages() {
  return Array.isArray(state.settings?.customLanguages) ? state.settings.customLanguages : [];
}

function getActiveLanguages() {
  const list =
    Array.isArray(state.settings?.activeLanguages) && state.settings.activeLanguages.length
      ? state.settings.activeLanguages
      : ['en', 'fr'];
  const cleaned = Array.from(new Set(list.map((c) => normalizeLangCode(c)).filter(Boolean)));
  return cleaned.length ? cleaned : ['en'];
}

function getPrimaryLearningLang() {
  return getActiveLanguages()[0] || 'en';
}

function refreshCrossIndex() {
  const active = getActiveLanguages();
  const customLangs = getCustomLanguages();
  setCrossActiveLanguages(active, customLangs);
  initCrossTranslationIndex(getAllVocab(), [], active, customLangs);
}

function populateLanguageSelects(selectedVal = null) {
  const active = getActiveLanguages();
  const customLangs = getCustomLanguages();
  const allLangs = getAllLanguages(customLangs);
  const byCode = new Map(allLangs.map((l) => [l.code, l]));
  const optionCodes = [...active];
  if (selectedVal && !optionCodes.includes(normalizeLangCode(selectedVal))) {
    optionCodes.push(normalizeLangCode(selectedVal));
  }
  const optionsHtml = optionCodes
    .map((code) => {
      const m = byCode.get(code) || getLanguageMeta(code, { customLanguages: customLangs, settings: state.settings });
      return `<option value="${escapeHtml(code)}">${escapeHtml(m.nameDe)} (${escapeHtml(m.shortBadge)})</option>`;
    })
    .join('');

  for (const id of ['new-lang', 'ed-lang']) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const prev = selectedVal || sel.value;
    sel.innerHTML = optionsHtml;
    if (prev && optionCodes.includes(prev)) sel.value = prev;
    else if (optionCodes.length) sel.value = optionCodes[0];
  }
}

function syncLanguageAwareChrome() {
  const activeLangs = getActiveLanguages();
  const abiturOk = isAbiturSupported(activeLangs);
  const abiturNavBtn = document.querySelector('.nav-tab[data-tab="abitur"]');
  if (abiturNavBtn) abiturNavBtn.classList.toggle('hidden', !abiturOk);
  if (
    !abiturOk &&
    (ui.activeTab === 'abitur' || ui.activeTab === 'feed' || (ui.activeTab === 'daily' && ui.dailyEngineMode === 'ash'))
  ) {
    ui.activeTab = 'loop';
    ui.dailyEngineMode = 'classic';
  }
  populateLanguageSelects();
}

async function syncActiveLanguagePacks({ bust } = {}) {
  const activeLanguages = getActiveLanguages();
  const customLanguages = getCustomLanguages();
  const packs = await loadActivePacks({
    activeLanguages,
    customLanguages,
    cacheBust: bust || Date.now(),
  });
  baseFolders = packs.folders || [];
  baseVocab = packs.enVocab || [];
  baseFrenchVocab = packs.frVocab || [];
  baseExtraPackVocab = packs.extraPackVocab || [];
  if (ui.activeFolderId && !getFolderById(getAllFolders(), ui.activeFolderId)) {
    ui.activeFolderId = findDeepestFolderId(getAllFolders()) || getRootFolderId(getAllFolders());
  }
  refreshCrossIndex();
  syncLanguageAwareChrome();
}

function loadStarterWordsForLanguage(langCode) {
  const code = normalizeLangCode(langCode);
  const starter = getStarterWordsForLanguage(code);
  if (!starter.length) {
    showToast('Für diese Sprache ist noch kein Starter-Set hinterlegt');
    return 0;
  }
  const existingIds = new Set((state.customWords || []).map((w) => w.id));
  let added = 0;
  for (const item of starter) {
    if (!existingIds.has(item.id)) {
      state.customWords.push({ ...item, folderId: `f-lang-${code}` });
      existingIds.add(item.id);
      added++;
    }
  }
  persistState();
  refreshCrossIndex();
  ensureDailyDeck(true);
  syncTodayNewWordsToLoop();
  renderAll();
  const meta = getLanguageMeta(code, { customLanguages: getCustomLanguages(), settings: state.settings });
  showToast(
    added > 0
      ? `${added} Starter-Vokabeln für ${meta.nameDe} geladen`
      : `Starter-Wortschatz für ${meta.nameDe} bereits geladen`
  );
  return added;
}

/**
 * Einmalige verlustfreie Migration eines älteren localStorage-Snapshots (state.folders)
 * in die saubere Delta-Struktur (customFolders + folderOverrides), sodass neue Einträge
 * in data/folders.json künftig immer automatisch nachgeladen werden!
 */
function migrateLegacyFolders() {
  if (!Array.isArray(state._legacyFolders)) {
    delete state._legacyFolders;
    delete state.folders;
    return;
  }
  const baseById = new Map(baseFolders.map((f) => [f.id, f]));
  const existingCustomIds = new Set((state.customFolders || []).map((f) => f.id));
  for (const lf of state._legacyFolders) {
    if (!lf?.id) continue;
    const bf = baseById.get(lf.id);
    if (!bf) {
      if (!existingCustomIds.has(lf.id)) {
        state.customFolders.push({
          id: lf.id,
          name: lf.name || 'Ordner',
          parentId: lf.parentId ?? getRootFolderId(baseFolders),
          icon: lf.icon || '📁',
        });
        existingCustomIds.add(lf.id);
      }
    } else if (
      (lf.name && lf.name !== bf.name) ||
      (lf.icon && lf.icon !== bf.icon) ||
      (lf.parentId ?? null) !== (bf.parentId ?? null)
    ) {
      state.folderOverrides[lf.id] = {
        ...(state.folderOverrides[lf.id] || {}),
        name: lf.name || bf.name,
        icon: lf.icon || bf.icon,
        parentId: lf.parentId ?? null,
      };
    }
  }
  delete state._legacyFolders;
  delete state.folders;
  persistState();
}

function persistState() {
  try {
    const safeCache = {};
    let inlineCount = 0;
    for (const [id, entry] of Object.entries(state.imageCache || {})) {
      if (entry?.url?.startsWith('data:image/') && !entry.url.startsWith('data:image/svg')) {
        if (inlineCount < 4) {
          safeCache[id] = entry;
          inlineCount++;
        }
      } else {
        safeCache[id] = entry;
      }
    }
    const cleanState = { ...state, imageCache: safeCache };
    delete cleanState._legacyFolders;
    delete cleanState.folders;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cleanState));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vocabeln:state-changed'));
    }
  } catch {
    // ignore quota errors gracefully
  }
}

/**
 * Intelligente ID-basierte Merge-Logik für Ordner:
 * Softcode (data/folders.json) + Nutzer-Overrides + eigene Ordner (localStorage) minus gelöschte IDs.
 */
function getAllFolders() {
  const deleted = new Set(state.deletedFolderIds || []);
  const overrides = state.folderOverrides || {};
  const map = new Map();
  for (const f of baseFolders) {
    if (!deleted.has(f.id)) map.set(f.id, f);
  }
  for (const cf of state.customFolders || []) {
    if (cf?.id && !deleted.has(cf.id)) map.set(cf.id, cf);
  }
  const out = [];
  for (const f of map.values()) {
    const ov = overrides[f.id];
    out.push(ov ? { ...f, ...ov, id: f.id } : { ...f });
  }
  return out;
}

/**
 * Diff-Helfer für den Live-JSON-Editor: übersetzt eine bearbeitete Ordner-Gesamtliste
 * sauber zurück in Nutzer-Deltas (customFolders, folderOverrides, deletedFolderIds).
 */
function applyFoldersSnapshotFromJson(parsedFolders) {
  if (!Array.isArray(parsedFolders) || parsedFolders.length === 0) return;
  const baseById = new Map(baseFolders.map((f) => [f.id, f]));
  const seenIds = new Set();
  const nextCustom = [];
  const nextOverrides = {};

  for (const pf of parsedFolders) {
    if (!pf?.id) continue;
    seenIds.add(pf.id);
    const bf = baseById.get(pf.id);
    if (!bf) {
      nextCustom.push({
        id: pf.id,
        name: pf.name || 'Ordner',
        parentId: pf.parentId ?? getRootFolderId(baseFolders),
        icon: pf.icon || '📁',
      });
    } else if (
      pf.name !== bf.name ||
      (pf.icon || '📁') !== (bf.icon || '📁') ||
      (pf.parentId ?? null) !== (bf.parentId ?? null)
    ) {
      nextOverrides[pf.id] = {
        name: pf.name || bf.name,
        icon: pf.icon || bf.icon || '📁',
        parentId: pf.parentId ?? null,
      };
    }
  }
  const rootId = getRootFolderId(baseFolders);
  const nextDeleted = [];
  for (const bf of baseFolders) {
    if (bf.id !== rootId && !seenIds.has(bf.id)) {
      nextDeleted.push(bf.id);
    }
  }
  state.customFolders = nextCustom;
  state.folderOverrides = nextOverrides;
  state.deletedFolderIds = nextDeleted;
}

/**
 * Intelligente ID-basierte Merge-Logik für Vokabeln:
 * Softcode (data/vocab.json) + Nutzer-Overrides + eigene Vokabeln (localStorage) minus gelöschte IDs.
 */
function getAllVocab() {
  const activeSet = new Set(getActiveLanguages());
  const deleted = new Set(state.deletedWordIds || []);
  const folders = getAllFolders();
  const overrides = state.wordOverrides || {};
  const map = new Map();

  if (activeSet.has('en')) {
    for (const w of baseVocab || []) {
      if (w?.id && !deleted.has(w.id)) {
        map.set(w.id, { ...w, language: normalizeLangCode(w.language || 'en') });
      }
    }
  }

  if (activeSet.has('fr')) {
    const seenFrWords = new Set();
    for (const w of baseFrenchVocab || []) {
      if (w?.id && !deleted.has(w.id)) {
        const entry = { ...w, language: 'fr' };
        map.set(w.id, entry);
        if (w.word) seenFrWords.add(String(w.word).toLowerCase());
      }
    }
    for (const fc of FRENCH_ABITUR_SEED_CARDS || []) {
      const term = fc.target_expression || fc.word || '';
      if (!term || deleted.has(fc.id) || seenFrWords.has(term.toLowerCase())) continue;
      seenFrWords.add(term.toLowerCase());
      map.set(fc.id, {
        id: fc.id,
        language: 'fr',
        word: term,
        ipa: '',
        pos: 'Konnektor',
        level: 'C1',
        translation: fc.meaning_de || fc.translation || '',
        synonyms: fc.french_synonyms || [],
        example: fc.reference_sentence || '',
        exampleDe: '',
        mnemonic: fc.grammar_trigger ? `Grammatik: ${fc.grammar_trigger}` : '',
        category: fc.abitur_topic || 'Abitur',
      });
    }
  }

  for (const w of baseExtraPackVocab || []) {
    if (!w?.id || deleted.has(w.id)) continue;
    const lang = normalizeLangCode(w.language || 'en');
    if (activeSet.has(lang)) {
      map.set(w.id, { ...w, language: lang });
    }
  }

  for (const cw of state.customWords || []) {
    if (!cw?.id || deleted.has(cw.id)) continue;
    const lang = normalizeLangCode(cw.language || 'en');
    if (activeSet.has(lang)) {
      map.set(cw.id, { ...cw, language: lang });
    }
  }

  const out = [];
  for (const w of map.values()) {
    const ov = overrides[w.id];
    const merged = ov ? { ...w, ...ov, id: w.id } : { ...w };
    merged.language = normalizeLangCode(merged.language || 'en');
    if (!merged.folderId && merged.language !== 'en') {
      const langFolderId = `f-lang-${merged.language}`;
      if (folders.some((f) => f.id === langFolderId)) {
        merged.folderId = langFolderId;
      }
    }
    merged.folderId = resolveWordFolderId(merged, folders);
    out.push(merged);
  }
  return out;
}

function getFrenchVocab() {
  return getAllVocab().filter((w) => w.language === 'fr');
}

function getVocabById(id) {
  const inActive = getAllVocab().find((w) => w.id === id);
  if (inActive) return inActive;
  const cw = (state.customWords || []).find((w) => w?.id === id);
  if (!cw) return null;
  const ov = state.wordOverrides?.[id];
  const merged = ov ? { ...cw, ...ov, id: cw.id } : { ...cw };
  merged.language = normalizeLangCode(merged.language || 'en');
  return merged;
}

function speakLanguageText(text, langTag = 'en-GB', rate = 0.95, scope = 'vocab') {
  const clean = String(text || '').trim();
  if (!clean) return;
  const safeRate = Math.max(0.65, Math.min(1.4, Number(rate) || 0.95));
  const targetLang = langTag || (state.settings?.speechLang === 'en-US' ? 'en-US' : 'en-GB');
  const forceStandard = state.settings?.ttsRouting?.[scope] === 'standard';

  const hasCloudTtsKey = Boolean(
    state.settings?.geminiApiKey?.trim() ||
      state.settings?.googleTtsApiKey?.trim() ||
      state.settings?.elevenlabsApiKey?.trim() ||
      state.settings?.openaiApiKey?.trim()
  );

  // 1. Unified Cloud + Gemini 3.8 Fenrir TTS Engine (skipped if user selected Standard-Stimme for this scope)
  if (!forceStandard && hasCloudTtsKey && state.settings?.simulateFailure !== 'all_offline') {
    speakSegmentWithCascade(clean, {
      lang: targetLang,
      rate: safeRate,
      voiceId: getSelectedVoiceId(),
      lessonId: 'vocab_tts',
      blockId: targetLang,
      settings: state.settings,
      preferCache: true,
    })
      .then((res) => {
        if (res?.provider) {
          ui.lastAudioBadge = res.provider;
          updateRouterStatus(res.provider, res.usedCloud ? 1 : 3, res.trace || []);
          if (!res.usedCloud && res.fallbackReason && !ui._shownCloudTtsFallbackHint) {
            ui._shownCloudTtsFallbackHint = true;
            showToast(`KI-Stimme Fallback (${res.fallbackReason.slice(0, 65)}) — prüfe den Key in den Einstellungen`);
          }
        }
      })
      .catch(() => {});
    return;
  }

  // 2. Native Android High-Quality Neural TTS (with custom rate support!)
  if (typeof window !== 'undefined' && window.AndroidTTS) {
    try {
      if (typeof window.AndroidTTS.speakWithRate === 'function') {
        window.AndroidTTS.speakWithRate(clean, targetLang, safeRate);
        return;
      }
      if (typeof window.AndroidTTS.speak === 'function') {
        window.AndroidTTS.speak(clean, targetLang);
        return;
      }
    } catch {
      // fall through
    }
  }

  // 3. Any Non-English Language or Custom Playback Speed via Browser Web Speech API
  if (!targetLang.toLowerCase().startsWith('en') || Math.abs(safeRate - 0.95) > 0.12) {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = targetLang;
        u.rate = safeRate;
        const voices = window.speechSynthesis.getVoices() || [];
        const prefix = targetLang.split('-')[0].toLowerCase();
        const best =
          voices.find((v) => v.lang?.toLowerCase().replace('_', '-') === targetLang.toLowerCase()) ||
          voices.find((v) => v.lang?.toLowerCase().startsWith(prefix));
        if (best) u.voice = best;
        window.speechSynthesis.speak(u);
        return;
      } catch {
        // fall through
      }
    }
  }

  // 4. Default multi-stage router
  routeTTS(clean, { ...state.settings, speechLang: targetLang, speechRate: safeRate }).catch(() => {});
}

function getYesterdayKey() {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  return `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(
    y.getDate()
  ).padStart(2, '0')}`;
}

function awardStreakIfGoalReached(streakObj, goal, today, yesterday, { announce = false } = {}) {
  const reviewedToday = streakObj.todayDate === today ? Number(streakObj.reviewedToday || 0) : 0;
  let count = Number(streakObj.count || 0);
  let lastActiveDate = streakObj.lastActiveDate || null;
  let streakAwardedDate = streakObj.streakAwardedDate || null;

  if (reviewedToday >= goal && streakAwardedDate !== today) {
    const hadYesterday = lastActiveDate === yesterday || streakAwardedDate === yesterday;
    count = hadYesterday ? count + 1 : 1;
    lastActiveDate = today;
    streakAwardedDate = today;
    if (announce && typeof showToast === 'function') {
      showToast(
        `Tagesziel erreicht (${reviewedToday}/${goal}) · Streak: ${count} ${count === 1 ? 'Tag' : 'Tage'} gesichert`
      );
    }
  }

  return {
    count,
    lastActiveDate,
    streakAwardedDate,
    reviewedToday,
    todayDate: today,
  };
}

function bumpStreak(increment = 1) {
  const today = getTodayKey();
  const yesterday = getYesterdayKey();
  const goal = clampDailyGoal(state.settings?.dailyLimit);
  const prevReviewed = state.streak?.todayDate === today ? Number(state.streak?.reviewedToday || 0) : 0;
  const nextReviewed = Math.max(0, prevReviewed + Math.max(0, Number(increment) || 0));

  state.streak = awardStreakIfGoalReached(
    {
      ...state.streak,
      reviewedToday: nextReviewed,
      todayDate: today,
    },
    goal,
    today,
    yesterday,
    { announce: increment > 0 }
  );
}

function reconcileStreakWithDailyGoal({ announce = false } = {}) {
  const today = getTodayKey();
  const yesterday = getYesterdayKey();
  const goal = clampDailyGoal(state.settings?.dailyLimit);
  state.streak = awardStreakIfGoalReached(
    { ...(state.streak || {}) },
    goal,
    today,
    yesterday,
    { announce }
  );
}

function getUnifiedStreakSnapshot() {
  const today = getTodayKey();
  const goal = clampDailyGoal(state.settings?.dailyLimit);
  const streakDays = Number(state.streak?.count || 0);
  const loopStats = typeof dailyLoopController !== 'undefined' ? dailyLoopController.getStats() : null;
  const reviewedToday = state.streak?.todayDate === today ? Number(state.streak?.reviewedToday || 0) : 0;
  const doneInLoop = Number(loopStats?.doneToday || 0);
  const completedToday = reviewedToday >= goal;
  const loopRemaining = Number(loopStats?.remainingToday || 0);
  const deckFallback = Array.isArray(state.dailyDeck?.queue) ? state.dailyDeck.queue.length : 0;
  const remainingCards = loopRemaining > 0 ? loopRemaining : deckFallback;
  const cardsNeededForStreak = completedToday ? 0 : Math.max(1, goal - reviewedToday);
  return {
    streakDays,
    completedToday,
    remainingCards,
    cardsNeededForStreak,
    reviewedToday,
    dailyGoal: goal,
    doneInLoop,
  };
}

function getWidgetDailyWordsSnapshot() {
  const unified = getUnifiedStreakSnapshot();
  const vocabMap = new Map(getAllVocab().map((w) => [w.id, w]));
  const items = [];
  const seenWords = new Set();

  const pushEntry = (w, done) => {
    if (!w || !w.word) return;
    const key = String(w.word).trim().toLowerCase();
    if (!key || seenWords.has(key)) return;
    seenWords.add(key);
    const eff = getEffectiveLevel(w);
    const prog = state.progress?.[w.id];
    const isTroublemaker = isSevereFsrsTroublemaker(prog);
    const isNew = (prog?.status || 'new') === 'new';
    const isHard = isTroublemaker || (!eff.isSweetSpot && ['B2', 'C1', 'C2'].includes(w.level));
    const tag = isHard ? 'Schwer' : isNew ? 'Neu' : '';
    items.push({
      word: w.word,
      translation: w.translation || '',
      done: Boolean(done),
      level: eff.effectiveLevel,
      upgraded: eff.isCognateUpgrade,
      tag,
      priority: isHard ? 2 : isNew ? 1 : 0,
    });
  };

  // Ausschließlich die heutigen Tagesvokabeln (fällige Wiederholungen + feste Neuwörter-Auswahl)
  const deck = state.dailyDeck;
  if (deck) {
    for (const id of deck.queue || []) {
      pushEntry(vocabMap.get(id), false);
    }
    for (const id of deck.completedIds || []) {
      pushEntry(vocabMap.get(id), true);
    }
  }

  if (items.length === 0 && typeof buildDailyDeckIds === 'function') {
    const ids = buildDailyDeckIds(
      getAllVocab(),
      state.progress,
      state.settings.selectedLevels,
      state.settings.dailyLimit,
      !!state.settings.prioritizeLearning,
      state.settings.dailyFolderId || 'ALL',
      getAllFolders()
    );
    for (const id of ids) {
      pushEntry(vocabMap.get(id), false);
    }
  }

  // Auf dem großen Widget immer die neuen und schweren Vokabeln sichtbar nach vorn sortieren
  const widgetOrdered = [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return (b.priority || 0) - (a.priority || 0);
  });

  const nextOpen = widgetOrdered.find((it) => !it.done) || widgetOrdered[0] || null;
  const progressText = unified.completedToday
    ? `Tagesziel ${unified.reviewedToday}/${unified.dailyGoal} ✓ · ${unified.streakDays}T Serie`
    : `Heute ${unified.reviewedToday}/${unified.dailyGoal} · Noch ${unified.cardsNeededForStreak} · ${unified.streakDays}T`;

  return {
    activeWord: nextOpen ? nextOpen.word : 'Vocabeln V2',
    activeTranslation: nextOpen ? nextOpen.translation : 'Tippe zum Starten',
    progressText,
    words: widgetOrdered.slice(0, 15),
  };
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById('app-toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 2400);
}

function updateRouterStatus(badge, stage = 1, trace = []) {
  ui.lastRouterBadge = badge;
  ui.lastRouterStage = stage;
  if (trace && trace.length) {
    ui.lastRouterTrace = trace;
  }
  renderRouterStrip();
}

function renderRouterStrip() {
  const badgeEl = document.getElementById('router-status-badge');
  const dotEl = document.getElementById('router-dot');
  const simEl = document.getElementById('sim-indicator');
  const traceEl = document.getElementById('router-trace-panel');

  if (badgeEl) badgeEl.textContent = ui.lastRouterBadge;
  if (dotEl) dotEl.className = `status-dot ${ui.lastRouterStage > 1 ? 'fallback' : ''}`;
  if (simEl) {
    const sim = state.settings.simulateFailure;
    simEl.classList.toggle('hidden', !sim || sim === 'none');
    simEl.textContent =
      sim === 'all_offline'
        ? 'SIMULATION: OFFLINE'
        : sim === 'stage1_2'
          ? 'SIMULATION: HTTP 503'
          : 'SIMULATION: HTTP 429';
  }
  if (traceEl) {
    traceEl.innerHTML = ui.lastRouterTrace
      .map((line, idx) => `<div>${idx + 1}. ${escapeHtml(line)}</div>`)
      .join('');
  }
}

// ============================================================================
// DAILY DECK MANAGEMENT
// ============================================================================

function syncDeckAfterRemoval(wordId) {
  if (!state.dailyDeck) return;
  const wasActiveCard = state.dailyDeck.queue[0] === wordId;
  const beforeLen = state.dailyDeck.queue.length;
  state.dailyDeck.queue = state.dailyDeck.queue.filter((id) => id !== wordId);
  state.dailyDeck.reQueuedIds = (state.dailyDeck.reQueuedIds || []).filter((id) => id !== wordId);
  if (state.dailyDeck.queue.length !== beforeLen) {
    // Halte totalInitial immer exakt konsistent mit completed + verbleibenden Karten
    state.dailyDeck.totalInitial =
      (state.dailyDeck.completedIds?.length || 0) + state.dailyDeck.queue.length;
  }
  if (wasActiveCard) {
    // Neue nachrückende Karte startet immer wieder auf der Vorderseite (Active Recall)
    ui.isFlipped = false;
    ui.showContextHint = false;
    ui.listeningRevealed = false;
    ui.showPromptDetails = false;
    ui.micTranscript = '';
    ui.micVerdict = null;
    ui.clozeInput = '';
    ui.clozeVerdict = null;
  }
}

function ensureDailyDeck(forceRebuild = false) {
  const vocab = getAllVocab();
  if (vocab.length === 0) return;

  const today = getTodayKey();
  if (!forceRebuild && state.dailyDeck && state.dailyDeck.date === today) {
    const validIds = new Set(vocab.map((w) => w.id));
    state.dailyDeck.queue = state.dailyDeck.queue.filter(
      (id) => validIds.has(id) && state.progress[id]?.status !== 'mastered'
    );
    const inDeck = new Set([
      ...state.dailyDeck.queue,
      ...(state.dailyDeck.completedIds || []),
      ...(state.dailyDeck.reQueuedIds || []),
    ]);
    const todayPlan = planDailyNewWordsForDate({
      dateKey: today,
      candidates: vocab,
      progress: state.progress,
      challengingQuota: state.settings.newChallengingPerDay ?? 5,
      lightQuota: state.settings.newLightPerDay ?? 3,
    });
    for (const entry of todayPlan.all) {
      const id = entry?.vocab?.id;
      if (id && validIds.has(id) && !inDeck.has(id) && (state.progress[id]?.status || 'new') === 'new') {
        state.dailyDeck.queue.push(id);
        inDeck.add(id);
      }
    }
    state.dailyDeck.totalInitial =
      (state.dailyDeck.completedIds?.length || 0) + state.dailyDeck.queue.length;
    persistState();
    return;
  }

  const ids = buildDailyDeckIds(
    vocab,
    state.progress,
    state.settings.selectedLevels,
    state.settings.dailyLimit,
    !!state.settings.prioritizeLearning,
    state.settings.dailyFolderId || 'ALL',
    getAllFolders(),
    state.settings.newChallengingPerDay ?? 5,
    state.settings.newLightPerDay ?? 3
  );

  state.dailyDeck = {
    date: today,
    queue: ids,
    completedIds: [],
    reQueuedIds: [],
    totalInitial: ids.length,
    sessionStats: { again: 0, good: 0, perfect: 0 },
  };
  ui.isFlipped = false;
  ui.showContextHint = false;
  ui.listeningRevealed = false;
  ui.showPromptDetails = false;
  ui.micTranscript = '';
  ui.micVerdict = null;
  ui.clozeInput = '';
  ui.clozeVerdict = null;
  persistState();
  syncTodayNewWordsToLoop(ids);
}

function syncTodayNewWordsToLoop(deckIds = null) {
  if (typeof dailyLoopController === 'undefined' || typeof dailyLoopController.bulkAddToLoop !== 'function') return;
  const ids = Array.isArray(deckIds)
    ? deckIds
    : [...(state.dailyDeck?.queue || []), ...(state.dailyDeck?.completedIds || [])];
  const newOnlyIds = ids.filter((id) => (state.progress?.[id]?.status || 'new') === 'new');
  if (newOnlyIds.length > 0) {
    dailyLoopController.bulkAddToLoop(newOnlyIds, { silent: true, enqueueToday: true });
  }
}

function orderExtraDailyCards(extraCount = 5) {
  const vocab = getAllVocab();
  if (!state.dailyDeck) ensureDailyDeck(false);
  const deck = state.dailyDeck;
  if (!deck) return 0;

  const alreadyUsed = new Set([
    ...(deck.queue || []),
    ...(deck.completedIds || []),
    ...(deck.reQueuedIds || []),
  ]);
  const available = vocab.filter((w) => w?.id && !alreadyUsed.has(w.id) && state.progress?.[w.id]?.status !== 'mastered');
  if (available.length === 0) return 0;

  const pkg = selectSweetSpotDailyPackage({
    candidates: available,
    progress: state.progress,
    dailyGoal: Math.max(1, extraCount),
    challengingQuota: Math.ceil(extraCount * 0.6),
    lightQuota: Math.floor(extraCount * 0.4),
    includeExtra: true,
    todayKey: getTodayKey(),
    shuffleFn: fisherYatesShuffle,
  });
  const addedIds = pkg.ids.slice(0, extraCount);
  if (addedIds.length === 0) return 0;
  deck.queue.push(...addedIds);
  deck.totalInitial = (deck.completedIds?.length || 0) + deck.queue.length;
  persistState();
  return addedIds.length;
}

function inferWordType(vocab) {
  if (!vocab) return 'noun';
  if (vocab.word_type) return vocab.word_type;
  if (vocab.falseFriend) return 'false_friend';
  const pos = String(vocab.pos || '').toLowerCase();
  if (vocab.irregular || pos.includes('irregular')) return 'irregular';
  if (pos.includes('verb')) return 'verb';
  if (pos.includes('phrase') || pos.includes('idiom') || String(vocab.word || '').trim().includes(' ')) {
    return 'phrase';
  }
  return 'noun';
}

function getDeckIdForVocab(vocab) {
  if (vocab?.deck_id) return vocab.deck_id;
  return 'oxford5000';
}

function getFsrsCardFromProgress(prev, vocab) {
  const wordType = inferWordType(vocab);
  const deckId = getDeckIdForVocab(vocab);
  if (prev?.fsrs && prev.fsrs.due) {
    return {
      ...prev.fsrs,
      word_type: prev.fsrs.word_type || wordType,
      deck_id: prev.fsrs.deck_id || deckId,
    };
  }
  return defaultSchedulerService.createCard({
    word_type: wordType,
    deck_id: deckId,
    now: new Date(),
  });
}

function mapUiRatingToFsrs(rating) {
  switch (String(rating || '').toLowerCase()) {
    case 'again':
      return 'Again';
    case 'hard':
      return 'Hard';
    case 'good':
      return 'Good';
    case 'easy':
    case 'perfect':
      return 'Easy';
    default:
      return 'Good';
  }
}

function rateDailyCard(wordId, rating, sourceMode = null) {
  const vocab = getVocabById(wordId);
  const prev = state.progress[wordId] || {
    status: 'new',
    repetitions: 0,
    interval: 0,
    timesSeen: 0,
    reviewLog: [],
    vocabScope: 'passive',
  };
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const mode =
    sourceMode ||
    (state.settings.clozeMode
      ? 'cloze'
      : state.settings.micMode
        ? 'mic'
        : state.settings.reverseDirection
          ? 'de-en'
          : 'card');

  const prevLog = Array.isArray(prev.reviewLog) ? prev.reviewLog : [];
  const promoteToActive =
    (rating === 'good' || rating === 'easy' || rating === 'perfect') &&
    (mode === 'cloze' || mode === 'de-en' || prev.vocabScope === 'active');
  const nextScope = promoteToActive ? 'active' : prev.vocabScope || 'passive';

  const fsrsRating = mapUiRatingToFsrs(rating);
  const prevFsrsCard = getFsrsCardFromProgress(prev, vocab);
  const durationMs = ui.cardShownAtMs ? Math.max(0, Math.min(600000, Date.now() - ui.cardShownAtMs)) : 0;

  const { card: nextFsrsCard, log: fsrsLog } = defaultSchedulerService.reviewCard(
    prevFsrsCard,
    fsrsRating,
    {
      now: nowDate,
      duration_ms: durationMs,
      deck_id: getDeckIdForVocab(vocab),
    }
  );

  const nextDueAt = nextFsrsCard.due.slice(0, 10);
  const isMastered =
    rating === 'perfect' ||
    (rating === 'easy' && nextFsrsCard.state === 'Review' && nextFsrsCard.scheduled_days >= 21);
  const outcome =
    rating === 'again'
      ? 'fail'
      : rating === 'hard'
        ? 'hard'
        : rating === 'good'
          ? 'ok'
          : 'perfect';

  state.progress[wordId] = {
    ...prev,
    status: rating === 'again' ? 'learning' : isMastered ? 'mastered' : 'learning',
    repetitions: nextFsrsCard.reps,
    interval: nextFsrsCard.scheduled_days,
    lapses: nextFsrsCard.lapses,
    nextDueAt,
    lastReviewed: nextFsrsCard.last_review || now,
    timesSeen: (prev.timesSeen || 0) + 1,
    timesAgain: rating === 'again' ? (prev.timesAgain || 0) + 1 : prev.timesAgain || 0,
    vocabScope: rating === 'again' ? prev.vocabScope || 'passive' : nextScope,
    fsrs: nextFsrsCard,
    reviewLog: [
      ...prevLog,
      {
        ...fsrsLog,
        at: now,
        outcome,
        mode,
        nextDueAt,
      },
    ].slice(-100),
  };

  const deck = state.dailyDeck;
  if (deck && deck.queue[0] === wordId) {
    const rest = deck.queue.slice(1);
    if (rating === 'again') {
      deck.queue = [...rest, wordId];
      if (!deck.reQueuedIds.includes(wordId)) deck.reQueuedIds.push(wordId);
    } else {
      deck.queue = rest;
      if (!deck.completedIds.includes(wordId)) deck.completedIds.push(wordId);
      deck.reQueuedIds = deck.reQueuedIds.filter((id) => id !== wordId);
    }
    deck.sessionStats[rating] = (deck.sessionStats[rating] || 0) + 1;
  }

  const prevStatus = prev.status || 'new';
  const prevTimesSeen = Number(prev.timesSeen || 0);
  const isFirstLearningContact = prevStatus === 'new' && prevTimesSeen === 0;

  ui.cardShownForId = null;
  ui.cardShownAtMs = 0;
  if (isFirstLearningContact && vocab && typeof recordLearnedWordOnCalendar === 'function') {
    recordLearnedWordOnCalendar({
      id: vocab.id,
      word: vocab.word,
      translation: vocab.translation,
      language: normalizeLangCode(vocab.language || 'en'),
      source: 'new_daily',
      dateKey: getTodayKey(),
    });
  }
  bumpStreak();
  if (typeof fsrsOptimizerController !== 'undefined') {
    fsrsOptimizerController.notifyReviewRecorded();
  }
  ui.isFlipped = false;
  ui.cardMoreMenuOpen = false;
  ui.showContextHint = false;
  ui.listeningRevealed = false;
  ui.showPromptDetails = false;
  ui.micTranscript = '';
  ui.micVerdict = null;
  ui.clozeInput = '';
  ui.clozeVerdict = null;
  stopAllAudio();
  persistState();
  renderAll();

  if (
    !state.settings.reverseDirection &&
    (state.settings.autoSpeak || state.settings.listeningMode) &&
    state.dailyDeck?.queue?.[0]
  ) {
    const nextVocab = getVocabById(state.dailyDeck.queue[0]);
    if (nextVocab) handleSpeak(nextVocab.word, 'vocab', nextVocab.language);
  }
  if (state.settings.micMode && ui.activeTab === 'daily' && state.dailyDeck?.queue?.[0]) {
    startMicForActiveCard();
  }
}

// ============================================================================
// AI ROUTER ACTIONS (AUDIO, IMAGE, LIVE MNEMONIC & HANDS-FREE MIC)
// ============================================================================

let micRecognition = null;

function stopMicRecognition() {
  ui.micActive = false;
  if (micRecognition) {
    try {
      micRecognition.onend = null;
      micRecognition.stop();
    } catch {
      // ignore
    }
    micRecognition = null;
  }
}

function evaluateSpokenExplanation(transcript, vocab) {
  const cleanSpoken = String(transcript || '')
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanSpoken) return null;

  // Sprachkommandos nach dem Umdrehen
  if (ui.isFlipped) {
    if (/\b(nochmal|wiederholen|falsch|nein)\b/.test(cleanSpoken)) {
      return { command: 'again' };
    }
    if (/\b(perfekt|abhaken|kann ich|meister|raus)\b/.test(cleanSpoken)) {
      return { command: 'perfect' };
    }
    if (/\b(gut|weiter|ok|okay|ja|passt|nächste)\b/.test(cleanSpoken)) {
      return { command: 'good' };
    }
    return null;
  }

  const isRev = !!state.settings.reverseDirection || !!state.settings.clozeMode;
  if (isRev) {
    const target = vocab.word.toLowerCase();
    const ok =
      cleanSpoken.includes(target) ||
      (target.length >= 5 && cleanSpoken.includes(target.slice(0, -1)));
    return {
      ok,
      message: ok
        ? `Ja! Richtig ausgesprochen: „${transcript}“`
        : `Knapp daneben — gehört: „${transcript}“ (Gesucht: ${vocab.word})`,
    };
  }

  // EN -> DE: Prüfe Schlüsselbegriffe aus der deutschen Übersetzung & Eselsbrücke
  const rawTargets = `${vocab.translation}`
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/[,;/\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !['der', 'die', 'das', 'ein', 'eine', 'sich', 'und', 'oder', 'nicht', 'mit', 'von', 'für', 'zum', 'zur', 'auf'].includes(t));

  const matched = rawTargets.filter((kw) => {
    const stem = kw.length > 5 ? kw.slice(0, Math.max(4, kw.length - 2)) : kw;
    return cleanSpoken.includes(stem);
  });

  const ok = matched.length > 0;
  return {
    ok,
    message: ok
      ? `Ja! Passt („${transcript}“ → Treffer: ${matched[0]}) — sag „Gut“ oder „Perfekt“ für weiter!`
      : `Nein / unklar — gehört: „${transcript}“ (Lösung: ${vocab.translation}) — sag „Nochmal“ oder „Gut“.`,
  };
}

function startMicForActiveCard() {
  if (!state.settings.micMode || ui.activeTab !== 'daily') {
    stopMicRecognition();
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    ui.micVerdict = {
      ok: false,
      message:
        'Spracherkennung (SpeechRecognition) wird in diesem Browser nicht unterstützt — Chrome/Edge empfohlen.',
    };
    renderDailyStage();
    return;
  }
  stopMicRecognition();
  const id = state.dailyDeck?.queue?.[0];
  const vocab = id ? getVocabById(id) : null;
  if (!vocab) return;

  const rec = new SpeechRec();
  rec.lang =
    state.settings.reverseDirection || state.settings.clozeMode
      ? resolveSpeechRecLocale(vocab.language || 'en', {
          customLanguages: getCustomLanguages(),
          settings: state.settings,
        })
      : 'de-DE';
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  micRecognition = rec;
  ui.micActive = true;

  rec.onresult = (event) => {
    let finalStr = '';
    let interimStr = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0]?.transcript || '';
      if (event.results[i].isFinal) finalStr += t;
      else interimStr += t;
    }
    const text = (finalStr || interimStr).trim();
    if (!text) return;
    ui.micTranscript = text;
    const liveEl = document.getElementById('mic-live-text');
    if (liveEl) liveEl.textContent = `Gehört: „${text}“`;

    if (finalStr.trim()) {
      const curId = state.dailyDeck?.queue?.[0];
      const curVocab = curId ? getVocabById(curId) : null;
      if (!curVocab) return;
      const evalRes = evaluateSpokenExplanation(finalStr.trim(), curVocab);
      if (evalRes?.command) {
        rateDailyCard(curVocab.id, evalRes.command, 'mic');
        return;
      }
      if (evalRes) {
        ui.micVerdict = evalRes;
        ui.isFlipped = true;
        renderDailyStage();
      }
    }
  };

  rec.onerror = (event) => {
    if (event.error === 'not-allowed') {
      state.settings.micMode = false;
      persistState();
      stopMicRecognition();
      renderDailyControls();
      showToast('Mikrofon-Berechtigung verweigert — oben am Regler wieder einschaltbar');
    }
  };

  rec.onend = () => {
    ui.micActive = false;
    if (state.settings.micMode && ui.activeTab === 'daily' && state.dailyDeck?.queue?.[0]) {
      setTimeout(() => {
        if (state.settings.micMode && ui.activeTab === 'daily') startMicForActiveCard();
      }, 450);
    }
  };

  try {
    rec.start();
  } catch {
    // ignore double-start
  }
}

async function handleSpeak(text, scope = 'vocab', langHint = null) {
  const forceStandardTts = state.settings?.ttsRouting?.[scope] === 'standard';
  const speechLang = langHint
    ? resolveTtsLocale(langHint, {
        customLanguages: getCustomLanguages(),
        settings: state.settings,
      })
    : state.settings.speechLang;
  const result = await routeTTS(text, { ...state.settings, speechLang, forceStandardTts });
  ui.lastAudioBadge = result.badge;
  updateRouterStatus(result.badge, result.stage, result.trace);
  const audioBadge = document.getElementById('card-audio-badge');
  if (audioBadge) audioBadge.textContent = result.badge;
}

async function handleLoadVisual(vocab, forceNewSeed = false) {
  if (!vocab || ui.imageLoadingFor === vocab.id) return;
  ui.imageLoadingFor = vocab.id;
  renderDailyStage();

  const existing = state.imageCache[vocab.id];
  const seed = forceNewSeed
    ? Math.floor(Math.random() * 999999) + 1
    : existing?.seed || Math.floor(Math.random() * 999999) + 1;

  try {
    const result = await routeImage(vocab, state.settings, { seed });
    state.imageCache[vocab.id] = {
      url: result.url,
      prompt: result.prompt,
      badge: result.badge,
      endpoint: result.endpoint || 'local://fallback',
      model: result.model || result.badge,
      stage: result.stage,
      seed: result.seed,
      updatedAt: Date.now(),
    };
    persistState();
    updateRouterStatus(result.badge, result.stage, result.trace);
  } finally {
    ui.imageLoadingFor = null;
    renderDailyStage();
  }
}

async function handleLiveMnemonic(vocab) {
  const btn = document.getElementById('live-mnemonic-btn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Lädt…';
  }
  const res = await routeMnemonicExplanation(vocab, state.settings);
  ui.liveMnemonics[vocab.id] = { text: res.text, badge: res.badge };
  updateRouterStatus(res.badge, res.stage, res.trace);
  renderDailyStage();
}

// ============================================================================
// APPEARANCE & FARB-ANPASSUNG (Hintergrund, Schrift, Kästchen-Füllung, Akzent)
// ============================================================================

const APPEARANCE_PRESETS = {
  light: {
    default_light: { label: 'Standard Hell', bg: '#FAF9F6', surface: '#FFFFFF', fg: '#18181B', accent: '#1E4D7B' },
    warm_paper: { label: 'Warmes Papier', bg: '#F4EFE4', surface: '#FCF9F2', fg: '#26211A', accent: '#7A4B2A' },
    crisp_white: { label: 'Klar Weiß', bg: '#FFFFFF', surface: '#F6F7F9', fg: '#0A0A0C', accent: '#2F75C3' },
  },
  dark: {
    default_dark: { label: 'Standard Dunkel', bg: '#121214', surface: '#1B1B1E', fg: '#F4F3EF', accent: '#6BA3D6' },
    oled_black: { label: 'Tiefschwarz', bg: '#070708', surface: '#141417', fg: '#FFFFFF', accent: '#2F71E3' },
    slate_night: { label: 'Schiefer-Nacht', bg: '#0F172A', surface: '#1E293B', fg: '#F1F5F9', accent: '#38BDF8' },
  },
  eink: {
    eink_paper: { label: 'E-Ink Buchpapier', bg: '#F5F2EA', surface: '#FAF8F2', fg: '#1E1E1C', accent: '#1E1E1C' },
    eink_sepia: { label: 'E-Ink Warm-Sepia', bg: '#EFE8D8', surface: '#F7F2E7', fg: '#241F18', accent: '#3B3226' },
    eink_pure: { label: 'E-Ink Hellgrau', bg: '#F2F2F0', surface: '#FFFFFF', fg: '#141414', accent: '#141414' },
  },
};

const DEFAULT_THEME_PRESET_KEY = {
  light: 'default_light',
  dark: 'default_dark',
  eink: 'eink_paper',
};

function normalizeHexColor(raw, fallback = '#FFFFFF') {
  let s = String(raw || '').trim();
  if (!s) return fallback;
  if (!s.startsWith('#')) s = `#${s}`;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(s)) {
    return s.toUpperCase();
  }
  return fallback;
}

function getReadableOnAccent(hex) {
  const clean = normalizeHexColor(hex, '#1E4D7B').slice(1);
  const chan = (offset) => {
    const c = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lumBg = 0.2126 * chan(0) + 0.7152 * chan(2) + 0.0722 * chan(4);
  const lumDark = 0.006; // #121214 relative luminance
  const contrastWithDark = (Math.max(lumBg, lumDark) + 0.05) / (Math.min(lumBg, lumDark) + 0.05);
  const contrastWithWhite = (1.0 + 0.05) / (lumBg + 0.05);
  return contrastWithDark >= contrastWithWhite ? '#121214' : '#FFFFFF';
}

function getAppearanceSettings() {
  if (!state.settings.appearance || typeof state.settings.appearance !== 'object') {
    state.settings.appearance = {};
  }
  const ap = state.settings.appearance;
  if (!['default', 'strong'].includes(ap.contrast)) ap.contrast = 'default';
  if (!['editorial', 'serif', 'handwriting', 'sans', 'mono'].includes(ap.font)) ap.font = 'editorial';
  const fs = Number(ap.fontSize);
  ap.fontSize = Number.isFinite(fs) && fs >= 13 && fs <= 22 ? fs : 16;
  if (!ap.themes || typeof ap.themes !== 'object') ap.themes = {};
  for (const tKey of ['light', 'dark', 'eink']) {
    const defPresetKey = DEFAULT_THEME_PRESET_KEY[tKey];
    const defPreset = APPEARANCE_PRESETS[tKey][defPresetKey];
    const cur = ap.themes[tKey] || {};
    ap.themes[tKey] = {
      preset: cur.preset || defPresetKey,
      bg: normalizeHexColor(cur.bg, defPreset.bg),
      fg: normalizeHexColor(cur.fg, defPreset.fg),
      surface: normalizeHexColor(cur.surface, defPreset.surface),
      accent: normalizeHexColor(cur.accent, defPreset.accent),
    };
  }
  return ap;
}

function applyAppearanceTokens(activeTheme) {
  const themeKey = ['light', 'dark', 'eink'].includes(activeTheme) ? activeTheme : 'light';
  const ap = getAppearanceSettings();
  const tCfg = ap.themes[themeKey];
  const strong = ap.contrast === 'strong';
  const root = document.documentElement;
  const st = root.style;

  root.dataset.font = ap.font;
  root.dataset.contrast = strong ? 'strong' : 'default';
  const effectiveFontSize =
    themeKey === 'eink' && ap.fontSize === 16 ? 16.5 : ap.fontSize;
  st.setProperty('--user-font-size', `${effectiveFontSize}px`);

  st.setProperty('--bg-canvas', tCfg.bg);
  st.setProperty('--bg', tCfg.bg);
  st.setProperty('--bg-surface', tCfg.surface);
  st.setProperty('--surface', tCfg.surface);
  st.setProperty('--bg-subtle', `color-mix(in srgb, ${tCfg.surface} 91%, ${tCfg.fg})`);
  st.setProperty('--surface-soft', `color-mix(in srgb, ${tCfg.surface} 91%, ${tCfg.fg})`);
  st.setProperty('--surface-alt', `color-mix(in srgb, ${tCfg.surface} 91%, ${tCfg.fg})`);
  st.setProperty('--glass-pill-bg', `color-mix(in srgb, ${tCfg.surface} 91%, ${tCfg.fg})`);
  st.setProperty('--text-primary', tCfg.fg);
  st.setProperty('--text', tCfg.fg);
  st.setProperty('--text-secondary', `color-mix(in srgb, ${tCfg.fg} ${strong ? 90 : 76}%, ${tCfg.bg})`);
  st.setProperty('--text-muted', `color-mix(in srgb, ${tCfg.fg} ${strong ? 76 : 58}%, ${tCfg.bg})`);
  st.setProperty('--muted', `color-mix(in srgb, ${tCfg.fg} ${strong ? 76 : 58}%, ${tCfg.bg})`);
  const borderMix = strong ? 36 : themeKey === 'eink' ? 28 : 16;
  const borderExpr = `color-mix(in srgb, ${tCfg.fg} ${borderMix}%, ${tCfg.surface})`;
  st.setProperty('--border-hairline', borderExpr);
  st.setProperty('--border', borderExpr);
  st.setProperty('--glass-border', borderExpr);
  st.setProperty('--accent-primary', tCfg.accent);
  st.setProperty('--primary', tCfg.accent);
  st.setProperty('--accent-hover', `color-mix(in srgb, ${tCfg.accent} 82%, #000000)`);
  st.setProperty('--primary-hover', `color-mix(in srgb, ${tCfg.accent} 82%, #000000)`);
  st.setProperty('--accent-soft', `color-mix(in srgb, ${tCfg.accent} 14%, ${tCfg.surface})`);
  st.setProperty('--primary-soft', `color-mix(in srgb, ${tCfg.accent} 14%, ${tCfg.surface})`);
  st.setProperty('--on-accent', getReadableOnAccent(tCfg.accent));
  st.setProperty(
    '--glass-bg',
    themeKey === 'eink' ? tCfg.bg : `color-mix(in srgb, ${tCfg.bg} 93%, transparent)`
  );
}

function syncAppearanceSettingsUi() {
  const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
  const ap = getAppearanceSettings();
  const tCfg = ap.themes[activeTheme];
  const themeNames = { light: 'Hell', dark: 'Dunkel', eink: 'E-Ink' };

  const titleEl = document.getElementById('appearance-active-theme-label');
  if (titleEl) titleEl.textContent = `Farben · ${themeNames[activeTheme]}`;

  document.querySelectorAll('.contrast-seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.contrastChoice === ap.contrast);
  });
  const fontSel = document.getElementById('setting-appearance-font');
  if (fontSel) fontSel.value = ap.font;
  const sizeSel = document.getElementById('setting-appearance-fontsize');
  if (sizeSel) sizeSel.value = String(ap.fontSize);

  const presetSel = document.getElementById('setting-theme-preset');
  if (presetSel) {
    const presets = APPEARANCE_PRESETS[activeTheme];
    presetSel.innerHTML =
      Object.entries(presets)
        .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
        .join('') + '<option value="custom">Benutzerdefiniert</option>';
    presetSel.value = presets[tCfg.preset] ? tCfg.preset : 'custom';
  }

  for (const k of ['bg', 'fg', 'surface', 'accent']) {
    const val = normalizeHexColor(tCfg[k], '#FFFFFF');
    const picker = document.getElementById(`color-picker-${k}`);
    const hexInp = document.getElementById(`color-hex-${k}`);
    if (picker) picker.value = val;
    if (hexInp) hexInp.value = val;
  }

  const prevBox = document.getElementById('appearance-live-preview');
  const prevCard = document.getElementById('appearance-preview-card');
  const prevPill = document.getElementById('appearance-preview-pill');
  if (prevBox) prevBox.style.backgroundColor = tCfg.bg;
  if (prevCard) {
    prevCard.style.backgroundColor = tCfg.surface;
    prevCard.style.color = tCfg.fg;
  }
  if (prevPill) {
    prevPill.style.backgroundColor = tCfg.accent;
    prevPill.style.color = getReadableOnAccent(tCfg.accent);
  }
}

// ============================================================================
// VOLLBILD-LERNBOX HILFSFUNKTIONEN (Fortschritt & SVGs für alle 3 Lern-Modi)
// ============================================================================

const CARD_EXPAND_SVG = '<svg class="lg-svg sm" viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
const CARD_DOTS_SVG = '<svg class="lg-svg sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>';

let fsFitRaf = null;

function fitFullscreenCard() {
  if (typeof document === 'undefined' || !document.body.classList.contains('learning-fullscreen')) {
    const c = typeof document !== 'undefined' ? document.querySelector('main.container') : null;
    if (c) c.style.removeProperty('--fs-scale');
    return;
  }
  const containerEl = document.querySelector('main.container');
  if (!containerEl) return;
  if (fsFitRaf) cancelAnimationFrame(fsFitRaf);
  fsFitRaf = requestAnimationFrame(() => {
    fsFitRaf = null;
    if (!document.body.classList.contains('learning-fullscreen')) return;
    const steps = [1, 0.93, 0.86, 0.79, 0.72, 0.66];
    for (const s of steps) {
      containerEl.style.setProperty('--fs-scale', String(s));
      if (containerEl.scrollHeight <= containerEl.clientHeight + 2) {
        break;
      }
    }
  });
}

function updateFullscreenTopBar() {
  const titleEl = document.getElementById('fs-mode-title');
  const counterEl = document.getElementById('fs-progress-counter');
  const fillEl = document.getElementById('fs-progress-fill');
  const pctEl = document.getElementById('fs-progress-pct');
  if (!counterEl || !fillEl) return;

  let done = 0;
  let total = 0;
  let modeTitle = 'Neue Vokabeln';
  if (ui.activeTab === 'loop') {
    modeTitle = 'Tagesrunde';
    if (typeof dailyLoopController !== 'undefined' && typeof dailyLoopController.getProgressSummary === 'function') {
      const sum = dailyLoopController.getProgressSummary();
      done = sum.done || 0;
      total = sum.total || 0;
    }
  } else if (ui.activeTab === 'triage') {
    modeTitle = 'Schnell-Sortierung';
    const queue = getTriageQueue();
    const lvlSet = new Set(ui.triageLevels);
    const pool = getAllVocab().filter((w) => lvlSet.has(w.level));
    total = pool.length;
    done = Math.max(0, total - queue.length);
  } else {
    done = state.dailyDeck?.completedIds?.length || 0;
    total = state.dailyDeck?.totalInitial || 0;
  }

  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  if (titleEl) titleEl.textContent = modeTitle;
  counterEl.textContent = `${done} von ${total}`;
  fillEl.style.width = `${pct}%`;
  if (pctEl) pctEl.textContent = `${pct}%`;
  fitFullscreenCard();
}

if (typeof window !== 'undefined') {
  window.__updateFullscreenTopBar = updateFullscreenTopBar;
  window.__fitFullscreenCard = fitFullscreenCard;
  window.addEventListener('resize', () => {
    if (document.body.classList.contains('learning-fullscreen')) fitFullscreenCard();
  });
}

// ============================================================================
// RENDERING: HEADER & STATS
// ============================================================================

function renderHeaderStats() {
  const vocab = getAllVocab();
  let mastered = 0;
  let unseen = 0;
  for (const w of vocab) {
    const st = state.progress[w.id]?.status || 'new';
    if (st === 'mastered') mastered++;
    else if (st === 'new') unseen++;
  }
  const pct = vocab.length ? Math.round((mastered / vocab.length) * 100) : 0;

  document.getElementById('mastery-counter').textContent = `${mastered}/${vocab.length}`;
  document.getElementById('mastery-bar-fill').style.width = `${pct}%`;
  document.getElementById('unseen-pill').textContent = String(unseen);
  document.getElementById('total-pill').textContent = String(vocab.length);
  const loopPill = document.getElementById('loop-pill');
  if (loopPill) {
    const loopRemaining =
      typeof dailyLoopController !== 'undefined' ? Number(dailyLoopController.getStats()?.remainingToday || 0) : 0;
    const dueFallback = Array.isArray(state.dailyDeck?.queue) ? state.dailyDeck.queue.length : 0;
    const dueToday = loopRemaining > 0 ? loopRemaining : dueFallback;
    loopPill.classList.toggle('hidden', dueToday <= 0);
    loopPill.textContent = dueToday > 99 ? '99+' : String(dueToday);
  }
  const unified = getUnifiedStreakSnapshot();
  const streakCount = unified.streakDays;
  const streakChipEl = document.getElementById('streak-chip');
  document.getElementById('streak-count').textContent = `${streakCount} ${streakCount === 1 ? 'Tag' : 'Tage'}`;
  const streakStatusEl = document.getElementById('streak-status-label');
  if (streakStatusEl) {
    streakStatusEl.textContent = unified.completedToday
      ? '· Heute gesichert ✓'
      : `· ${unified.reviewedToday}/${unified.dailyGoal}`;
  }
  if (streakChipEl) {
    streakChipEl.classList.toggle('is-secured', unified.completedToday);
    streakChipEl.title = unified.completedToday
      ? `Heute gesichert ✓ (${streakCount} ${streakCount === 1 ? 'Tag' : 'Tage'} · ${unified.reviewedToday}/${unified.dailyGoal})`
      : `Noch ${unified.cardsNeededForStreak} ${unified.cardsNeededForStreak === 1 ? 'Karte' : 'Karten'} bis Streak-Sicherung (${unified.reviewedToday}/${unified.dailyGoal})`;
  }
  if (typeof window !== 'undefined' && window.AndroidWidget && vocab.length > 0) {
    try {
      const todayKey = getTodayKey();
      const widgetSnap = getWidgetDailyWordsSnapshot();
      if (typeof window.AndroidWidget.updateWidget === 'function') {
        window.AndroidWidget.updateWidget(
          widgetSnap.activeWord,
          widgetSnap.activeTranslation,
          widgetSnap.progressText,
          JSON.stringify(widgetSnap.words)
        );
      }
      if (typeof window.AndroidWidget.updateStreakWidget === 'function') {
        window.AndroidWidget.updateStreakWidget(streakCount, unified.completedToday, unified.completedToday ? todayKey : '');
      } else if (typeof window.AndroidWidget.syncStreakState === 'function') {
        window.AndroidWidget.syncStreakState(streakCount, unified.completedToday, unified.remainingCards);
      }
    } catch {
      // ignore bridge errors
    }
  }

  syncLanguageAwareChrome();
  // Active 5-tab state + sub-navigation mapping
  const mainTab = resolveMainTab(ui.activeTab, ui.dailyEngineMode);
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === mainTab);
  });
  ['daily', 'triage', 'folders', 'manager', 'reader', 'loop', 'podcast', 'abitur', 'feed'].forEach((tab) => {
    document.getElementById(`view-${tab}`)?.classList.toggle('hidden', ui.activeTab !== tab);
  });

  const activeSubKey =
    ui.activeTab === 'daily'
      ? ui.dailyEngineMode === 'ash'
        ? 'daily-ash'
        : 'daily-classic'
      : ui.activeTab;

  document.getElementById('subnav-today')?.classList.toggle('hidden', mainTab !== 'today');
  document.getElementById('subnav-learn')?.classList.toggle('hidden', mainTab !== 'learn');
  document.getElementById('subnav-abitur')?.classList.toggle('hidden', mainTab !== 'abitur');
  document.querySelectorAll('.subnav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.subview === activeSubKey);
  });

  // Theme (Hell, Dunkel, E-Ink Papier-Modus + optionale Schreibschrift)
  const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
  const isDark = activeTheme === 'dark';
  const isEink = activeTheme === 'eink';
  document.documentElement.setAttribute('data-theme', activeTheme);
  document.documentElement.classList.toggle('eink-handwriting', isEink && !!state.settings.einkHandwriting);
  applyAppearanceTokens(activeTheme);
  document.querySelectorAll('.theme-choice-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeChoice === activeTheme);
  });
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.innerHTML = isDark
      ? '<svg class="lg-svg sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg><span>Design: Dunkel</span>'
      : isEink
        ? '<svg class="lg-svg sm" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="14" y2="12"/></svg><span>Design: E-Ink</span>'
        : '<svg class="lg-svg sm" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg><span>Design: Hell</span>';
  }

  renderRouterStrip();
  updateFullscreenTopBar();
}

// ============================================================================
// RENDERING: TAB 1 (DAILY TRAINER)
// ============================================================================

function renderDailyControls() {
  const vocab = getAllVocab();
  const folders = getAllFolders();
  const rootId = getRootFolderId(folders);
  const lvlSet = new Set(state.settings.selectedLevels);
  const folderId = state.settings.dailyFolderId || 'ALL';
  const allowedFolders =
    folderId !== 'ALL' && folderId !== rootId
      ? getDescendantIds(folders, folderId)
      : null;

  const avail = vocab.filter((w) => {
    if (state.progress[w.id]?.status === 'mastered') return false;
    const eff = getEffectiveLevel(w);
    const levelMatch =
      lvlSet.has(w.level) ||
      (w.level === 'C2' && lvlSet.has('C1')) ||
      ((lvlSet.has('B1') || lvlSet.has('A2')) && eff.isCognateUpgrade);
    return levelMatch && (!allowedFolders || allowedFolders.has(w.folderId));
  }).length;

  const folderSuffix =
    folderId !== 'ALL' && folderId !== rootId
      ? ` · ${getFolderPathLabel(folders, folderId)}`
      : '';

  document.getElementById(
    'deck-subtitle'
  ).textContent = `Sweet-Spot-Auswahl (Fällige bis B1 & Kognaten-Upgrades zuerst) · ${avail} offene Vokabeln (${vocab.length} gesamt)${folderSuffix}`;

  const chipsEl = document.getElementById('daily-level-chips');
  chipsEl.innerHTML = CEFR_LEVELS.map((lvl) => {
    const active = state.settings.selectedLevels.includes(lvl);
    return `<button type="button" class="cefr-chip ${active ? 'active' : ''}" data-level="${lvl}">${lvl}</button>`;
  }).join('');

  chipsEl.querySelectorAll('.cefr-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = btn.dataset.level;
      const cur = state.settings.selectedLevels;
      if (cur.includes(lvl)) {
        if (cur.length === 1) return;
        state.settings.selectedLevels = cur.filter((l) => l !== lvl);
      } else {
        state.settings.selectedLevels = CEFR_LEVELS.filter((l) => [...cur, lvl].includes(l));
      }
      ensureDailyDeck(true);
      renderAll();
    });
  });

  // Ordner-Filter-Dropdown synchronisieren
  const folderSel = document.getElementById('daily-folder-filter');
  if (folderSel) {
    const opts = buildFolderOptions(folders);
    folderSel.innerHTML =
      '<option value="ALL">Alle Ordner (gesamter Baum)</option>' +
      opts
        .map(
          (o) =>
            `<option value="${escapeHtml(o.id)}" ${o.id === folderId ? 'selected' : ''}>${escapeHtml(
              o.indentLabel
            )}</option>`
        )
        .join('');
    folderSel.value = folderId;
  }

  // Globaler Mikrofon-Schieberegler OBEN
  const micWrap = document.getElementById('global-mic-wrap');
  const micChk = document.getElementById('global-mic-toggle');
  const micLbl = document.getElementById('global-mic-label');
  if (micWrap && micChk && micLbl) {
    const on = !!state.settings.micMode;
    micChk.checked = on;
    micWrap.classList.toggle('active', on);
    micLbl.textContent = on ? 'Mikrofon: An' : 'Mikrofon: Aus';
  }

  const dailyGoal = clampDailyGoal(state.settings.dailyLimit);
  document.getElementById('daily-limit-num').value = dailyGoal;
  document.getElementById('daily-limit-slider').value = dailyGoal;
  const prioEl = document.getElementById('daily-prioritize-learning');
  if (prioEl) prioEl.checked = !!state.settings.prioritizeLearning;

  const todayKey = getTodayKey();
  const dueCount = vocab.filter((w) => isCardDueToday(state.progress[w.id], todayKey)).length;
  const dueBtn = document.getElementById('practice-due-btn');
  if (dueBtn) {
    dueBtn.classList.toggle('hidden', dueCount === 0);
    dueBtn.textContent = `Fällige (${dueCount})`;
  }

  const activeVocabCount = vocab.filter((w) => state.progress[w.id]?.vocabScope === 'active').length;
  const activeBtn = document.getElementById('practice-active-btn');
  if (activeBtn) {
    activeBtn.classList.toggle('hidden', activeVocabCount === 0);
    activeBtn.textContent = `Aktiv üben (${activeVocabCount})`;
  }

  const hardCount = vocab.filter(
    (w) => (state.progress[w.id]?.timesAgain || 0) > 0 && state.progress[w.id]?.status !== 'mastered'
  ).length;
  const hardBtn = document.getElementById('practice-hard-btn');
  if (hardBtn) {
    hardBtn.classList.toggle('hidden', hardCount === 0);
    hardBtn.textContent = `Schwierige üben (${hardCount})`;
  }

  const clozeBtn = document.getElementById('quick-cloze-btn');
  if (clozeBtn) {
    const on = !!state.settings.clozeMode;
    clozeBtn.textContent = on ? 'Einsetzen: An' : 'Einsetzen: Aus';
    clozeBtn.classList.toggle('btn-emerald-soft', on);
    clozeBtn.classList.toggle('btn-secondary', !on);
  }

  const dirBtn = document.getElementById('quick-direction-btn');
  if (dirBtn) {
    const rev = !!state.settings.reverseDirection;
    const curId = state.dailyDeck?.queue?.[0];
    const curVocab = curId ? getVocabById(curId) : null;
    const dirMeta = getDirectionLabels(
      curVocab?.language || getPrimaryLearningLang(),
      state.settings.nativeLang || 'de',
      getCustomLanguages()
    );
    dirBtn.textContent = rev
      ? `${dirMeta.nativeShort} → ${dirMeta.targetShort}`
      : `${dirMeta.targetShort} → ${dirMeta.nativeShort}`;
    dirBtn.classList.toggle('btn-emerald-soft', rev);
    dirBtn.classList.toggle('btn-secondary', !rev);
  }

  const listenBtn = document.getElementById('quick-listening-btn');
  if (listenBtn) {
    const on = !!state.settings.listeningMode;
    listenBtn.textContent = on ? 'Hör-Modus: An' : 'Hör-Modus: Aus';
    listenBtn.classList.toggle('btn-emerald-soft', on);
    listenBtn.classList.toggle('btn-secondary', !on);
  }

  const autoImgBtn = document.getElementById('quick-autoimg-btn');
  if (autoImgBtn) {
    const on = !!state.settings.autoLoadImage;
    autoImgBtn.textContent = on ? 'Auto-Bild: An' : 'Auto-Bild: Aus';
    autoImgBtn.classList.toggle('btn-emerald-soft', on);
    autoImgBtn.classList.toggle('btn-secondary', !on);
  }

  renderDailyMissionBar();
}

function renderDailyMissionBar() {
  const bar = document.getElementById('daily-mission-bar');
  if (!bar) return;
  const today = getTodayKey();
  const reviewedToday = state.streak?.todayDate === today ? state.streak.reviewedToday || 0 : 0;
  const target = clampDailyGoal(state.settings.dailyLimit);
  const todayStart = new Date(`${today}T00:00:00`).getTime();
  const triagedToday = (Array.isArray(state.recentTriage) ? state.recentTriage : []).filter(
    (x) => (x.at || 0) >= todayStart
  ).length;

  let abiDoneToday = false;
  let abiDoneCount = 0;
  try {
    const raw = localStorage.getItem('oxford5000_abitur_progress_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      const completed = parsed?.completed || {};
      abiDoneCount = Object.keys(completed).length;
      abiDoneToday = Object.values(completed).some((c) => c?.completedDate === today);
    }
  } catch {
    // ignore
  }

  const vocabDone = reviewedToday >= target;
  const triageDone = triagedToday >= 5;
  const showAbiMission = isAbiturSupported(getActiveLanguages());

  bar.innerHTML = `
    <span class="muted">Tages-Plan:</span>
    <div class="daily-mission-items">
      <button type="button" class="dm-chip ${vocabDone ? 'done' : ''}" data-dm-tab="daily">
        ${vocabDone ? '✓ ' : ''}Vokabeln: ${reviewedToday}/${target}
      </button>
      <button type="button" class="dm-chip ${triageDone ? 'done' : ''}" data-dm-tab="triage">
        ${triageDone ? '✓ ' : ''}Sortierung: ${triagedToday}
      </button>
      ${
        showAbiMission
          ? `<button type="button" class="dm-chip ${abiDoneToday ? 'done' : ''}" data-dm-tab="abitur">
               ${abiDoneToday ? '✓ ' : ''}Abitur: ${abiDoneCount}/15${abiDoneToday ? ' (heute)' : ''}
             </button>`
          : ''
      }
    </div>
  `;

  bar.querySelectorAll('[data-dm-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.dmTab;
      if (tab !== ui.activeTab) {
        switchToTab(tab);
      }
    });
  });
}

function renderDailyStage() {
  updateFullscreenTopBar();
  const deck = state.dailyDeck;
  const stage = document.getElementById('daily-stage');
  const progressBox = document.getElementById('round-progress');

  const totalInitial = deck?.totalInitial || 0;
  const completed = deck?.completedIds?.length || 0;
  const remaining = deck?.queue?.length || 0;
  const reQueued = deck?.reQueuedIds?.length || 0;

  progressBox.classList.toggle('hidden', totalInitial === 0);
  if (totalInitial > 0) {
    const pct = Math.min(100, Math.round((completed / totalInitial) * 100));
    document.getElementById(
      'round-progress-label'
    ).textContent = `Heutige Runde: ${completed} / ${totalInitial} abgeschlossen`;
    document.getElementById('round-remaining').textContent = `Noch ${remaining} offen`;
    document.getElementById('round-progress-fill').style.width = `${pct}%`;
    const rqEl = document.getElementById('requeue-pill');
    rqEl.classList.toggle('hidden', reQueued === 0);
    rqEl.textContent = `${reQueued}× Nochmal am Ende`;
  }

  const currentId = deck?.queue?.[0];
  const vocab = currentId ? getVocabById(currentId) : null;

  if (!vocab) {
    if (totalInitial > 0) {
      const s = deck.sessionStats || { again: 0, good: 0, perfect: 0 };
      stage.innerHTML = `
        <div class="card state-card celebration-card">
          <h2>Tagesziel erreicht</h2>
          <p class="muted">${
            totalInitial === 1
              ? 'Deine Vokabel der heutigen Runde wurde erfolgreich durchgearbeitet.'
              : `Alle ${totalInitial} Vokabeln deiner heutigen Runde erfolgreich durchgearbeitet.`
          }</p>
          <div class="triage-stats-grid" style="max-width:420px;margin:1.3rem auto;">
            <div class="stat-box"><strong style="color:var(--rose)">${s.again}</strong><span>Nochmal</span></div>
            <div class="stat-box"><strong style="color:var(--primary)">${s.good}</strong><span>Gut</span></div>
            <div class="stat-box"><strong class="text-emerald">${s.perfect}</strong><span>Gekonnt</span></div>
          </div>
          <div class="btn-row" style="justify-content:center;margin-top:1.1rem;">
            <button type="button" class="btn btn-primary" id="bonus-round-btn">Extra-Karten nachbestellen (+5)</button>
            <button type="button" class="btn btn-secondary" id="goto-triage-btn">Zur Schnell-Sortierung</button>
          </div>
        </div>
      `;
      document.getElementById('bonus-round-btn')?.addEventListener('click', () => {
        const added = orderExtraDailyCards(5);
        if (added > 0) {
          showToast(`${added} Extra-Karten nachbestellt`);
        } else {
          showToast('Keine weiteren offenen Karten verfügbar');
        }
        renderAll();
      });
      document.getElementById('goto-triage-btn')?.addEventListener('click', () => {
        switchToTab('triage');
      });
    } else if (getAllVocab().length === 0) {
      const primCode = getPrimaryLearningLang();
      const primMeta = getLanguageMeta(primCode, { customLanguages: getCustomLanguages(), settings: state.settings });
      const canStarter = hasStarterWordsForLanguage(primCode);
      stage.innerHTML = `
        <div class="card state-card">
          <h2>Noch keine ${escapeHtml(primMeta.nameDe)}-Vokabeln</h2>
          <p class="muted">Lege eigene Wörter in der Wortliste an${canStarter ? ' oder lade zuerst das Starter-Set.' : '.'}</p>
          <div class="btn-row" style="justify-content:center;margin-top:1.1rem;">
            ${
              canStarter
                ? `<button type="button" class="btn btn-primary" id="daily-load-starter-btn">Starter-Set laden (${escapeHtml(primMeta.nameDe)})</button>`
                : ''
            }
            <button type="button" class="btn ${canStarter ? 'btn-secondary' : 'btn-primary'}" id="daily-goto-manager-btn">Zur Wortliste</button>
          </div>
        </div>
      `;
      document.getElementById('daily-load-starter-btn')?.addEventListener('click', () => {
        loadStarterWordsForLanguage(primCode);
      });
      document.getElementById('daily-goto-manager-btn')?.addEventListener('click', () => {
        switchToTab('manager');
      });
    } else {
      stage.innerHTML = `
        <div class="card state-card">
          <div class="state-icon">✓</div>
          <h2>Alle Vokabeln dieser Levels sind gemeistert!</h2>
          <p class="muted">Wähle oben weitere CEFR-Levels aus oder setze gemeisterte Wörter in der Wortliste zurück.</p>
          <div class="btn-row" style="justify-content:center;margin-top:1.1rem;">
            <button type="button" class="btn btn-dark" id="enable-all-lvls-btn">Alle CEFR-Levels (A1–C1) aktivieren</button>
          </div>
        </div>
      `;
      document.getElementById('enable-all-lvls-btn')?.addEventListener('click', () => {
        state.settings.selectedLevels = [...CEFR_LEVELS];
        ensureDailyDeck(true);
        renderAll();
      });
    }
    return;
  }

  const promptPreview = buildVisualPrompt(vocab);
  const cachedImg = vocab.customImageUrl
    ? {
        url: vocab.customImageUrl,
        prompt: vocab.imagePrompt || promptPreview,
        badge: 'Manuelles Bild (100% eigene Kontrolle)',
        endpoint: 'local://manual-user-media',
        model: 'Manueller Upload / URL / SVG',
        stage: 0,
      }
    : state.imageCache[vocab.id];
  const isLoadingImg = ui.imageLoadingFor === vocab.id;
  const liveMnem = ui.liveMnemonics[vocab.id];
  const personalMnem = state.customMnemonics?.[vocab.id];
  const activeMnemonicText =
    personalMnem || liveMnem?.text || vocab.mnemonic || 'Keine Eselsbrücke hinterlegt.';
  const activeMnemonicBadge = personalMnem
    ? 'Eigene Eselsbrücke'
    : liveMnem?.badge || 'Eselsbrücke via Lokal (data/vocab.json)';
  const isEditingMnem = ui.editingMnemonicFor === vocab.id;

  const inspectorHtml = ui.showPromptDetails
    ? `<div class="ai-inspector-box">
         <div class="ai-inspector-meta">
           <span><strong>Modell:</strong> ${escapeHtml(cachedImg?.model || 'Noch nicht ausgeführt')}</span>
           <span><strong>Endpunkt:</strong> ${escapeHtml(cachedImg?.endpoint || 'On-Demand / Pollinations.ai')}</span>
           <span><strong>Stufe:</strong> ${cachedImg?.stage ?? '—'}</span>
         </div>
         <label style="font-size:0.74rem;font-weight:700;">Transparenter imagePrompt (direkt umschreibbar):</label>
         <textarea id="inspector-prompt-input" rows="2">${escapeHtml(
           vocab.imagePrompt || cachedImg?.prompt || promptPreview
         )}</textarea>
         <div class="btn-row end">
           <button type="button" class="btn btn-secondary btn-sm" id="inspector-save-only-btn">Nur Prompt speichern</button>
           <button type="button" class="btn btn-primary btn-sm" id="inspector-rerun-btn">Speichern &amp; neu generieren</button>
         </div>
       </div>`
    : '';

  let visualBlockHtml = '';
  if (!cachedImg && !isLoadingImg) {
    visualBlockHtml = `
      <div class="visual-frame">
        <div class="visual-cta" style="border:none;border-radius:0;">
          <div>
            <strong style="font-size:0.88rem;display:block;">Visuelle Eselsbrücke</strong>
            <small class="muted">Konkrete Bild-Metapher ohne Text (Manuell oder KI-Fallback)</small>
          </div>
          <div class="btn-row">
            <button type="button" class="link-btn" id="toggle-prompt-btn">
              ${ui.showPromptDetails ? 'KI-Inspektor schließen' : 'KI-Inspektor & Prompt'}
            </button>
            <button type="button" class="btn btn-primary btn-sm" id="gen-img-btn">
              Bild erstellen
            </button>
          </div>
        </div>
        ${inspectorHtml}
      </div>
    `;
  } else {
    visualBlockHtml = `
      <div class="visual-frame">
        <div class="visual-media-wrap">
          ${
            isLoadingImg
              ? `<div class="visual-loader">
                  <strong>Bild-Metapher wird gezeichnet…</strong>
                  <small class="muted">AI-Router prüft Pollinations → KI-Bild → SVG → Symbol-Szene</small>
                 </div>`
              : `<img src="${escapeHtml(cachedImg.url)}" alt="Visuelle Eselsbrücke für ${escapeHtml(
                  vocab.word
                )}" />
                 <span class="visual-overlay-badge">${escapeHtml(
                   cachedImg.badge || 'Bild via Pollinations'
                 )}</span>`
          }
        </div>
        <div class="visual-toolbar">
          <button type="button" class="link-btn" id="toggle-prompt-btn">
            ${ui.showPromptDetails ? 'KI-Inspektor schließen' : 'KI-Inspektor & Prompt bearbeiten'}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="regen-img-btn" ${
            isLoadingImg ? 'disabled' : ''
          }>
            Neues Bild
          </button>
        </div>
        ${inspectorHtml}
      </div>
    `;
  }

  if (!ui.isFlipped || ui.cardShownForId !== vocab.id) {
    ui.cardShownForId = vocab.id;
    ui.cardShownAtMs = Date.now();
  }
  const prevProg = state.progress[vocab.id];
  const prevFsrsCard = getFsrsCardFromProgress(prevProg, vocab);
  const fsrsPreview = defaultSchedulerService.previewCard(prevFsrsCard, {
    deck_id: getDeckIdForVocab(vocab),
  });
  const fmtFsrsInterval = (item) => {
    const mins = Math.round(item.intervalMs / 60000);
    if (mins < 60) return `${Math.max(1, mins)} Min.`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} Std.`;
    const days = Math.max(1, Math.round(item.intervalDays));
    return days === 1 ? 'Morgen wieder' : `In ${days} Tagen`;
  };
  const nextAgainHint = fmtFsrsInterval(fsrsPreview.Again);
  const nextHardHint = fmtFsrsInterval(fsrsPreview.Hard);
  const nextGoodHint = fmtFsrsInterval(fsrsPreview.Good);
  const nextEasyHint = fmtFsrsInterval(fsrsPreview.Easy);
  const isLeechCard = Boolean(prevFsrsCard.leech);
  const leechHintText =
    prevFsrsCard.leech_hint || defaultSchedulerService.config.leech?.hint || '';

  const isReQueuedCard = (deck?.reQueuedIds || []).includes(vocab.id);
  const isCloze = !!state.settings.clozeMode;
  const isReverse = !isCloze && !!state.settings.reverseDirection;
  const isListeningHidden =
    !isCloze && !isReverse && !!state.settings.listeningMode && !ui.listeningRevealed;
  const isActiveScope = prevProg?.vocabScope === 'active';
  const reviewLog = Array.isArray(prevProg?.reviewLog) ? prevProg.reviewLog : [];
  const recentLogText =
    reviewLog.length > 0
      ? reviewLog
          .slice(-3)
          .reverse()
          .map((r) => `${r.outcome === 'fail' ? '✕' : '✓'} ${formatShortTimestamp(r.at)}`)
          .join(' · ')
      : 'Noch keine Abfrage protokolliert';

  const vocabLang = normalizeLangCode(vocab.language || 'en');
  const vocabMeta = getLanguageMeta(vocabLang, { customLanguages: getCustomLanguages(), settings: state.settings });
  const dirAttr = vocabMeta.dir === 'rtl' ? ' dir="rtl"' : '';
  const dirMeta = getDirectionLabels(vocabLang, state.settings.nativeLang || 'de', getCustomLanguages());
  const vocabIpa = vocab.phonetic || vocab.ipa || vocab.reading || '';
  const speakChipTag =
    vocabLang === 'en' ? (state.settings.speechLang === 'en-GB' ? 'UK' : 'US') : vocabMeta.shortBadge;

  const micBannerHtml = state.settings.micMode
    ? `<div class="mic-live-banner ${ui.micVerdict && !ui.micVerdict.ok ? 'verdict-fail' : ''}">
         <strong id="mic-live-text">${
           ui.micVerdict
             ? escapeHtml(ui.micVerdict.message)
             : ui.micTranscript
               ? `Gehört: „${escapeHtml(ui.micTranscript)}“`
               : isReverse || isCloze
                 ? 'Mikrofon aktiv — sprich das gesuchte Wort laut aus (oben am Regler ausschaltbar)'
                 : 'Mikrofon aktiv — erkläre kurz die deutsche Bedeutung (oben am Regler ausschaltbar)'
         }</strong>
       </div>`
    : '';

  const effLevel = getEffectiveLevel(vocab);
  const isDueReviewCard = prevProg?.status === 'learning' || Number(prevProg?.timesSeen || 0) > 0;

  stage.innerHTML = `
    <div class="flip-scene">
      <div class="swipe-preview-badge" id="swipe-preview-badge" aria-hidden="true"></div>
      <div class="flip-card ${ui.isFlipped ? 'flipped is-flipped-swipeable' : ''}" id="active-flashcard">
        <!-- VORDERSEITE -->
        <div class="flip-face flip-front" id="card-front">
          <div class="face-top">
            <div class="btn-row">
              <span class="badge-level ${escapeHtml(vocab.level)}">${escapeHtml(vocab.level)}</span>
              ${
                effLevel.isCognateUpgrade
                  ? `<span class="cognate-upgrade-pill" title="Aus dem Deutschen leicht ableitbar · im Tages-Paket als A2–B1 eingestuft">${escapeHtml(
                      vocab.level
                    )} → B1</span>`
                  : ''
              }
              <span class="muted" style="font-size:0.78rem;font-weight:600;letter-spacing:0.01em;">${
                isDueReviewCard ? 'Wiederholung' : 'Neu'
              }</span>
              <span class="badge-pos" title="Ordner-Pfad">${escapeHtml(
                getFolderById(getAllFolders(), vocab.folderId)?.name || 'Root'
              )}</span>
              ${
                isActiveScope
                  ? '<span class="requeue-pill" style="background:var(--emerald-soft);color:var(--emerald);">Aktiv</span>'
                  : ''
              }
              ${
                isReQueuedCard
                  ? '<span class="requeue-pill">↻ Wiederholung dieser Runde</span>'
                  : ''
              }
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="muted">${
                isCloze
                  ? 'Satz-Einsetz-Übung'
                  : isReverse
                    ? escapeHtml(`${dirMeta.nativeShort} → ${dirMeta.targetShort}`)
                    : isListeningHidden
                      ? 'Hör-Modus'
                      : 'Abfrage'
              }</span>
              <button type="button" class="icon-btn card-fs-toggle-btn" id="daily-card-front-fs-btn" title="Vollbild-Lernbox" aria-label="Vollbild umschalten">
                ${CARD_EXPAND_SVG}
              </button>
            </div>
          </div>

          <div class="word-hero">
            ${
              isCloze
                ? `<div class="cloze-exercise-box">
                     <p class="box-label" style="margin-bottom:0.35rem;">Setze das passende Wort (${escapeHtml(
                       vocab.pos
                     )}) in den Satz ein:</p>
                     <p style="margin:0;font-size:0.98rem;font-weight:700;line-height:1.5;">„${maskTargetWord(
                       vocab.example || `Use the word (${vocab.translation}) here.`,
                       vocab.word
                     )}“</p>
                     <p class="muted" style="margin:0.35rem 0 0;font-size:0.82rem;">Bedeutung: <strong>${escapeHtml(
                       vocab.translation
                     )}</strong></p>
                     <div class="cloze-input-row">
                       <input type="text" id="cloze-answer-input" value="${escapeHtml(
                         ui.clozeInput
                       )}" placeholder="Gesuchtes Wort eintippen..." autocomplete="off" />
                       <button type="button" class="btn btn-primary btn-sm" id="cloze-check-btn">✓ Prüfen</button>
                     </div>
                     ${
                       ui.clozeVerdict
                         ? `<div class="cloze-verdict ${ui.clozeVerdict.ok ? 'ok' : 'miss'}">${escapeHtml(
                             ui.clozeVerdict.message
                           )}</div>`
                         : ''
                     }
                   </div>`
                : isReverse
                  ? `<h2 class="word-display reverse-prompt">${escapeHtml(vocab.translation)}</h2>
                     <span class="reverse-pos-pill">${escapeHtml(vocab.pos)}</span>
                     <p class="muted" style="margin:0.45rem 0 0;font-size:0.8rem;">Wie heißt das Wort auf ${escapeHtml(
                       vocabMeta.nameDe
                     )}? Tippe zum Auflösen.</p>`
                  : isListeningHidden
                    ? `<div class="listening-mask">
                         <div class="listening-wave" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg></div>
                         <p class="listening-title">Erst hören, dann aufdecken</p>
                         <small class="muted">Schreibweise ist im Hör-Modus verdeckt<span class="kbd-only"> — drücke <kbd>A</kbd> zum Anhören</span></small>
                       </div>`
                    : `<h2 class="word-display"${dirAttr}>${escapeHtml(vocab.word)}</h2>
                       ${vocabIpa ? `<p class="word-phonetic">${escapeHtml(vocabIpa)}</p>` : ''}`
            }
            <div class="audio-btn-wrap">
              <div class="btn-row" style="justify-content:center;">
                ${
                  isReverse || isCloze
                    ? ''
                    : `<button type="button" class="audio-pill-btn" id="front-speak-btn">
                         <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg> Anhören (${escapeHtml(
                           speakChipTag
                         )})
                       </button>`
                }
                ${
                  isListeningHidden
                    ? `<button type="button" class="audio-pill-btn subtle-hint-btn" id="reveal-word-btn">
                         Schreibweise zeigen
                       </button>`
                    : ''
                }
                ${
                  isCloze
                    ? ''
                    : `<button type="button" class="audio-pill-btn subtle-hint-btn" id="context-hint-btn">
                         ${ui.showContextHint ? 'Kontext ausblenden' : 'Kontext-Hinweis<span class="kbd-only"> (C)</span>'}
                       </button>`
                }
              </div>
              ${
                isReverse || isCloze
                  ? ''
                  : `<span class="mini-provider-badge" id="card-audio-badge">${escapeHtml(
                      ui.lastAudioBadge || 'Audio bereit'
                    )}</span>`
              }
            </div>
            ${
              !isCloze && ui.showContextHint && vocab.example
                ? `<div class="context-cloze-box">„${maskTargetWord(vocab.example, vocab.word)}“</div>`
                : ''
            }
            ${micBannerHtml}
          </div>

          <div class="flip-hint">
            Karte antippen<span class="kbd-only"> oder <kbd>Leertaste</kbd> drücken</span> zum Umdrehen
          </div>
        </div>

        <!-- RÜCKSEITE: Fokussierte Lern-Inhalte + Dreipunkt-Menü für Zusatzoptionen -->
        <div class="flip-face flip-back" id="card-back">
          <div class="back-scroll-safe">
            <div class="back-header">
              <div>
                <div class="back-word-row">
                  <h2 class="back-word" id="back-word-tap"${dirAttr} title="Antippen für Merkbild">${escapeHtml(
                    vocab.word
                  )}</h2>
                  <button type="button" class="icon-btn" id="back-speak-btn" aria-label="Wort vorlesen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg></button>
                </div>
                <p class="back-translation">${escapeHtml(vocab.translation)}</p>
                ${renderCrossMiniBadgeHtml(vocab.word, vocabLang)}
              </div>
              <div class="btn-row">
                <span class="badge-level ${escapeHtml(vocab.level)}">${escapeHtml(vocab.level)}</span>
                <span class="badge-pos">${escapeHtml(vocab.pos)}</span>
                <button type="button" class="icon-btn" id="flip-back-btn" title="Umdrehen">↩</button>
                <button type="button" class="icon-btn card-fs-toggle-btn" id="daily-card-back-fs-btn" title="Vollbild-Lernbox" aria-label="Vollbild umschalten">
                  ${CARD_EXPAND_SVG}
                </button>
                <button
                  type="button"
                  class="icon-btn card-more-menu-btn ${ui.cardMoreMenuOpen ? 'is-active' : ''}"
                  id="card-more-menu-btn"
                  aria-label="Weitere Karten-Optionen"
                  aria-expanded="${ui.cardMoreMenuOpen || isEditingMnem || ui.showPromptDetails ? 'true' : 'false'}"
                  title="Weitere Optionen (Bearbeiten, Merkbild, Verlauf)"
                >
                  ${CARD_DOTS_SVG}
                </button>
              </div>
            </div>

            ${micBannerHtml}

            <div class="back-essential-grid">
              <div class="back-col-primary">
                ${(() => {
                  const allPool = getAllVocab();
                  const synData = getWordSynonymsList(vocab, allPool);
                  const wordsHtml = synData.words.length
                    ? synData.words
                        .map(
                          (sw) =>
                            `<button type="button" class="syn-word-chip" data-speak-synonym="${escapeHtml(sw)}" title="Anhören">${escapeHtml(sw)}</button>`
                        )
                        .join(', ')
                    : '<span class="muted">über KI-Erklärung laden</span>';
                  const showPanel = ui.showSynAiFor === vocab.id;
                  const isLoading = ui.synAiLoadingFor === vocab.id;
                  const aiExp = synData.cachedAi?.explanation || '';
                  return `
                    <div class="syn-split-row">
                      <div class="syn-split-left">
                        <div class="syn-label">Synonyme:</div>
                        <div class="syn-words-list">${wordsHtml}</div>
                      </div>
                      <button type="button" class="syn-wannwas-btn ${showPanel ? 'is-active' : ''}" id="card-wannwas-btn" ${isLoading ? 'disabled' : ''}>
                        <span class="syn-wannwas-title"><svg class="lg-svg sm" viewBox="0 0 24 24" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg><span>${isLoading ? 'Lädt…' : 'Wann was? (KI-Erklärung)'}</span></span>
                        <small>Flash-Modell</small>
                      </button>
                    </div>
                    ${
                      showPanel && aiExp
                        ? `<div class="syn-ai-result">${escapeHtml(aiExp).replace(/\n/g, '<br/>')}</div>`
                        : ''
                    }
                  `;
                })()}

                <div class="example-box">
                  <div>
                    <p class="box-label">Beispielsatz</p>
                    <p class="example-text">„${highlightTargetWord(vocab.example, vocab.word)}“</p>
                  </div>
                  <button type="button" class="icon-btn" id="example-speak-btn" title="Beispielsatz vorlesen" aria-label="Beispielsatz vorlesen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg></button>
                </div>
              </div>

              <div class="back-col-secondary">
                <div class="mnemonic-box">
                  <div class="mnemonic-top">
                    <span class="box-label" style="margin:0;">Eselsbrücke (Merkhilfe)</span>
                  </div>
                  <p class="mnemonic-text">${escapeHtml(activeMnemonicText)}</p>
                </div>
              </div>
            </div>
          </div>

          <!-- Dreipunkt-Überlaufmenü: Sekundäre Werkzeuge & Details -->
          <div class="card-more-popover ${
            ui.cardMoreMenuOpen || isEditingMnem || ui.showPromptDetails ? '' : 'hidden'
          }" id="card-more-menu-popover" role="dialog" aria-label="Weitere Karten-Optionen">
            <div class="card-more-popover-head">
              <strong>Optionen &amp; Details</strong>
              <button type="button" class="icon-btn" id="card-more-menu-close" aria-label="Menü schließen">✕</button>
            </div>
            <div class="btn-row" style="flex-wrap:wrap;gap:6px;">
              <button
                type="button"
                class="btn btn-sm ${isActiveScope ? 'btn-emerald-soft' : 'btn-secondary'}"
                id="toggle-active-scope-btn"
                title="Zwischen Aktiv-Wortschatz (aktiv anwenden/einsetzen) und Passiv-Wortschatz umschalten"
              >
                ${isActiveScope ? 'Aktiv-Wort' : 'Passiv → Aktiv'}
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="card-edit-word-btn" title="Alle Felder dieser Vokabel manuell oder mit KI bearbeiten">
                Bearbeiten
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="edit-mnemonic-btn">Eigene Eselsbrücke</button>
              <button type="button" class="btn btn-secondary btn-sm" id="live-mnemonic-btn">KI-Eselsbrücke</button>
            </div>
            ${
              isEditingMnem
                ? `<div class="mnemonic-editor">
                     <textarea id="personal-mnemonic-input" rows="2" placeholder="Deine eigene Merkhilfe für ${escapeHtml(
                       vocab.word
                     )}...">${escapeHtml(personalMnem || vocab.mnemonic || '')}</textarea>
                     <div class="btn-row end" style="margin-top:0.4rem;">
                       ${
                         personalMnem
                           ? '<button type="button" class="btn btn-secondary btn-sm" id="reset-mnemonic-btn">Standard</button>'
                           : ''
                       }
                       <button type="button" class="btn btn-secondary btn-sm" id="cancel-mnemonic-btn">Abbrechen</button>
                       <button type="button" class="btn btn-dark btn-sm" id="save-mnemonic-btn">Speichern</button>
                     </div>
                   </div>`
                : ''
            }
            <div class="review-log-strip">
              <span><strong>Verlauf (${reviewLog.length}×):</strong> ${escapeHtml(recentLogText)}</span>
              <span>${
                prevProg?.nextDueAt
                  ? `Nächste FSRS-6 Abfrage: <strong>${escapeHtml(formatGermanDate(prevProg.nextDueAt))}</strong>`
                  : 'Neu im Spaced Repetition'
              }</span>
              <span class="mini-provider-badge">${escapeHtml(activeMnemonicBadge)}</span>
            </div>
            <div class="visual-section">${visualBlockHtml}</div>
          </div>
        </div>
      </div>
    </div>

    ${
      isLeechCard
        ? `<div class="leech-warning-banner">${escapeHtml(leechHintText)} (Fehlversuche: ${prevFsrsCard.lapses} · Max. Intervall 3 Tage)</div>`
        : ''
    }

    <!-- Spaced Repetition Buttons (FSRS-6) -->
    <div class="srs-bar ${ui.isFlipped ? '' : 'locked'}">
      <button type="button" class="srs-btn again" id="rate-again" ${ui.isFlipped ? '' : 'disabled'}>
        <strong>↩ Nochmal</strong>
        <small>${nextAgainHint}<span class="kbd-only"> · <kbd>1</kbd></span></small>
      </button>
      <button type="button" class="srs-btn hard" id="rate-hard" ${ui.isFlipped ? '' : 'disabled'}>
        <strong>Schwer</strong>
        <small>${nextHardHint}<span class="kbd-only"> · <kbd>2</kbd></span></small>
      </button>
      <button type="button" class="srs-btn good" id="rate-good" ${ui.isFlipped ? '' : 'disabled'}>
        <strong>Gut</strong>
        <small>${nextGoodHint}<span class="kbd-only"> · <kbd>3</kbd></span></small>
      </button>
      <button type="button" class="srs-btn perfect" id="rate-perfect" ${
        ui.isFlipped ? '' : 'disabled'
      }>
        <strong>✓ Einfach</strong>
        <small>${nextEasyHint}<span class="kbd-only"> · <kbd>4</kbd></span></small>
      </button>
    </div>
    ${
      ui.isFlipped
        ? '<div class="swipe-hint-touch">Wischen: Links = Nochmal · Unten = Schwer · Rechts = Gut · Oben = Einfach</div>'
        : ''
    }
  `;

  // Event Bindings
  const flipCardAction = () => {
    ui.isFlipped = !ui.isFlipped;
    if (!ui.isFlipped) ui.cardMoreMenuOpen = false;
    renderDailyStage();
    if (ui.isFlipped && state.settings.autoLoadImage && !state.imageCache[vocab.id]) {
      handleLoadVisual(vocab, false);
    }
  };

  document.getElementById('card-front')?.addEventListener('click', (e) => {
    if (e.target.closest('button, input, textarea')) return;
    flipCardAction();
  });
  document.getElementById('flip-back-btn')?.addEventListener('click', flipCardAction);
  document.getElementById('daily-card-front-fs-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.__toggleLearningFullscreen?.();
  });
  document.getElementById('daily-card-back-fs-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.__toggleLearningFullscreen?.();
  });
  document.getElementById('card-more-menu-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    ui.cardMoreMenuOpen = !ui.cardMoreMenuOpen;
    renderDailyStage();
  });
  document.getElementById('card-more-menu-close')?.addEventListener('click', (e) => {
    e.stopPropagation();
    ui.cardMoreMenuOpen = false;
    ui.editingMnemonicFor = null;
    ui.showPromptDetails = false;
    renderDailyStage();
  });
  updateFullscreenTopBar();

  stage.querySelectorAll('.wortast-node[data-speak-synonym], .syn-word-chip[data-speak-synonym]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleSpeak(btn.dataset.speakSynonym, 'vocab', vocab.language);
    });
  });

  document.getElementById('card-wannwas-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (ui.synAiLoadingFor === vocab.id) return;
    if (ui.showSynAiFor === vocab.id) {
      ui.showSynAiFor = null;
      renderDailyStage();
      return;
    }
    const synData = getWordSynonymsList(vocab, getAllVocab());
    ui.showSynAiFor = vocab.id;
    if (synData.cachedAi?.explanation) {
      renderDailyStage();
      return;
    }
    ui.synAiLoadingFor = vocab.id;
    renderDailyStage();
    try {
      await explainSynonymNuancesWithAi(vocab, synData.words, state.settings);
    } finally {
      ui.synAiLoadingFor = null;
      renderDailyStage();
    }
  });

  // Satz-Einsetz-Übung (Cloze) prüfen
  const runClozeCheck = () => {
    const inp = document.getElementById('cloze-answer-input');
    const typed = (inp?.value || '').trim();
    ui.clozeInput = typed;
    if (!typed) return;
    const normTyped = typed.toLowerCase();
    const normTarget = vocab.word.toLowerCase();
    const stem = normTarget.length > 4 && normTarget.endsWith('e') ? normTarget.slice(0, -1) : normTarget;
    const ok =
      normTyped === normTarget ||
      (normTyped.startsWith(stem) && normTyped.length <= normTarget.length + 4);
    ui.clozeVerdict = {
      ok,
      message: ok
        ? `Perfekt eingesetzt („${typed}“) — als Aktiv-Wortschatz vermerkt.`
        : `Gesucht war „${vocab.word}“ — Karte wurde umgedreht zum Vergleichen.`,
    };
    if (ok) {
      const p = state.progress[vocab.id] || {
        status: 'learning',
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        timesSeen: 0,
        reviewLog: [],
      };
      state.progress[vocab.id] = { ...p, vocabScope: 'active' };
      persistState();
    }
    ui.isFlipped = true;
    renderDailyStage();
  };
  document.getElementById('cloze-check-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    runClozeCheck();
  });
  document.getElementById('cloze-answer-input')?.addEventListener('input', (e) => {
    ui.clozeInput = e.target.value;
  });
  document.getElementById('cloze-answer-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runClozeCheck();
    }
  });

  // Aktiv / Passiv Wortschatz-Schalter direkt auf der Karte
  document.getElementById('toggle-active-scope-btn')?.addEventListener('click', () => {
    const prev = state.progress[vocab.id] || {
      status: 'learning',
      repetitions: 0,
      interval: 0,
      easeFactor: 2.5,
      timesSeen: 0,
      reviewLog: [],
    };
    const nextScope = prev.vocabScope === 'active' ? 'passive' : 'active';
    state.progress[vocab.id] = { ...prev, vocabScope: nextScope };
    persistState();
    renderDailyControls();
    renderDailyStage();
    showToast(
      nextScope === 'active'
        ? `„${vocab.word}“ auf Aktiv-Wortschatz umgestellt!`
        : `„${vocab.word}“ auf Passiv-Wortschatz gesetzt`
    );
  });

  document.getElementById('card-edit-word-btn')?.addEventListener('click', () => {
    openVocabEditor(vocab.id);
  });

  // Transparenter KI-Inspektor: Prompt direkt umschreiben & neu generieren
  const saveInspectorPrompt = (andRegen) => {
    const val = document.getElementById('inspector-prompt-input')?.value?.trim() || '';
    if (!state.wordOverrides) state.wordOverrides = {};
    state.wordOverrides[vocab.id] = {
      ...(state.wordOverrides[vocab.id] || {}),
      imagePrompt: val,
    };
    if (andRegen && state.wordOverrides[vocab.id].customImageUrl) {
      delete state.wordOverrides[vocab.id].customImageUrl;
    }
    persistState();
    const updated = getVocabById(vocab.id);
    if (andRegen && updated) {
      showToast('Neuer imagePrompt gespeichert — Bild wird neu generiert…');
      handleLoadVisual(updated, true);
    } else {
      showToast('imagePrompt gespeichert');
      renderDailyStage();
    }
  };
  document.getElementById('inspector-save-only-btn')?.addEventListener('click', () => {
    saveInspectorPrompt(false);
  });
  document.getElementById('inspector-rerun-btn')?.addEventListener('click', () => {
    saveInspectorPrompt(true);
  });

  document.getElementById('front-speak-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    handleSpeak(vocab.word, 'vocab', vocab.language);
  });
  document.getElementById('reveal-word-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    ui.listeningRevealed = true;
    renderDailyStage();
  });
  document.getElementById('context-hint-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    ui.showContextHint = !ui.showContextHint;
    renderDailyStage();
  });
  document.getElementById('back-speak-btn')?.addEventListener('click', () => handleSpeak(vocab.word, 'vocab', vocab.language));
  document
    .getElementById('example-speak-btn')
    ?.addEventListener('click', () => handleSpeak(vocab.example, 'examples', vocab.language));

  document.getElementById('back-word-tap')?.addEventListener('click', () => {
    if (!state.imageCache[vocab.id]) handleLoadVisual(vocab, false);
  });
  document
    .getElementById('gen-img-btn')
    ?.addEventListener('click', () => handleLoadVisual(vocab, false));
  document
    .getElementById('regen-img-btn')
    ?.addEventListener('click', () => handleLoadVisual(vocab, true));
  document.getElementById('toggle-prompt-btn')?.addEventListener('click', () => {
    ui.showPromptDetails = !ui.showPromptDetails;
    renderDailyStage();
  });
  document
    .getElementById('live-mnemonic-btn')
    ?.addEventListener('click', () => handleLiveMnemonic(vocab));
  document.getElementById('edit-mnemonic-btn')?.addEventListener('click', () => {
    ui.editingMnemonicFor = ui.editingMnemonicFor === vocab.id ? null : vocab.id;
    renderDailyStage();
    document.getElementById('personal-mnemonic-input')?.focus();
  });
  document.getElementById('cancel-mnemonic-btn')?.addEventListener('click', () => {
    ui.editingMnemonicFor = null;
    renderDailyStage();
  });
  document.getElementById('save-mnemonic-btn')?.addEventListener('click', () => {
    const val = document.getElementById('personal-mnemonic-input')?.value?.trim() || '';
    if (!state.customMnemonics) state.customMnemonics = {};
    if (val) {
      state.customMnemonics[vocab.id] = val;
      showToast('Eigene Eselsbrücke gespeichert');
    } else {
      delete state.customMnemonics[vocab.id];
    }
    ui.editingMnemonicFor = null;
    persistState();
    renderDailyStage();
  });
  document.getElementById('reset-mnemonic-btn')?.addEventListener('click', () => {
    if (state.customMnemonics) delete state.customMnemonics[vocab.id];
    ui.editingMnemonicFor = null;
    persistState();
    renderDailyStage();
    showToast('↩ Standard-Eselsbrücke wiederhergestellt');
  });

  document.getElementById('rate-again')?.addEventListener('click', () => rateDailyCard(vocab.id, 'again'));
  document.getElementById('rate-hard')?.addEventListener('click', () => rateDailyCard(vocab.id, 'hard'));
  document.getElementById('rate-good')?.addEventListener('click', () => rateDailyCard(vocab.id, 'good'));
  document
    .getElementById('rate-perfect')
    ?.addEventListener('click', () => rateDailyCard(vocab.id, 'perfect'));

  if (ui.isFlipped) {
    const cardEl = document.getElementById('active-flashcard');
    const badgeEl = document.getElementById('swipe-preview-badge');
    if (cardEl && badgeEl) {
      let startX = 0;
      let startY = 0;
      let activePointerId = null;
      let dragging = false;
      const THRESHOLD = 68;
      const META = {
        again: 'Nochmal',
        hard: 'Schwer',
        good: 'Gut',
        perfect: 'Einfach',
      };
      const detectDir = (dx, dy) => {
        if (Math.abs(dx) < 18 && Math.abs(dy) < 18) return null;
        if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'again' : 'good';
        return dy > 0 ? 'hard' : 'perfect';
      };
      const resetSwipe = () => {
        activePointerId = null;
        dragging = false;
        cardEl.classList.remove('is-swiping');
        cardEl.classList.add('is-swipe-snapback');
        cardEl.style.transform = '';
        badgeEl.classList.remove('is-visible');
        badgeEl.removeAttribute('data-rating');
      };
      cardEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.target.closest('button, input, textarea, select, a, label, .wortast-node')) return;
        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        dragging = false;
        cardEl.classList.remove('is-swipe-snapback');
      });
      cardEl.addEventListener('pointermove', (e) => {
        if (activePointerId !== e.pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) > 10) {
          dragging = true;
          cardEl.classList.add('is-swiping');
          try {
            cardEl.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
        if (!dragging) return;
        const clampDx = Math.max(-140, Math.min(140, dx));
        const clampDy = Math.max(-140, Math.min(140, dy));
        cardEl.style.transform = `rotateY(180deg) translate3d(${-clampDx * 0.45}px, ${clampDy * 0.45}px, 0)`;
        const dir = detectDir(dx, dy);
        if (dir) {
          badgeEl.dataset.rating = dir;
          badgeEl.textContent = META[dir];
          badgeEl.classList.add('is-visible');
        } else {
          badgeEl.classList.remove('is-visible');
        }
      });
      const finishSwipe = (e) => {
        if (activePointerId !== e.pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const dir = dragging && dist >= THRESHOLD ? detectDir(dx, dy) : null;
        resetSwipe();
        if (dir) {
          rateDailyCard(vocab.id, dir);
        }
      };
      cardEl.addEventListener('pointerup', finishSwipe);
      cardEl.addEventListener('pointercancel', resetSwipe);
    }
  }
  hydrateCrossTranslations(stage, { settings: state.settings });
}

// ============================================================================
// RENDERING: TAB 2 (SCHNELL-CHECK / TRIAGE)
// ============================================================================

function getTriageQueue() {
  const lvlSet = new Set(ui.triageLevels);
  const folders = getAllFolders();
  const rootId = getRootFolderId(folders);
  const folderId = ui.triageFolderId || 'ALL';
  const allowedFolders =
    folderId !== 'ALL' && folderId !== rootId
      ? getDescendantIds(folders, folderId)
      : null;

  return getAllVocab().filter((w) => {
    if (!lvlSet.has(w.level)) return false;
    if (allowedFolders && !allowedFolders.has(w.folderId)) return false;
    const st = state.progress[w.id]?.status || 'new';
    if (st === 'mastered') return false;
    if (!ui.triageIncludeLearning && st === 'learning') return false;
    return true;
  });
}

function executeTriageDecision(decision) {
  const queue = getTriageQueue();
  const word = queue[0];
  if (!word || ui.triageBusy) return;

  ui.triageBusy = true;
  const cardEl = document.getElementById('triage-active-card');
  if (cardEl) {
    cardEl.classList.add(decision === 'mastered' ? 'fly-right' : 'fly-left');
  }

  const prevEntry = state.progress[word.id] ? { ...state.progress[word.id] } : null;

  setTimeout(() => {
    const now = new Date().toISOString();
    const prevLog = Array.isArray(prevEntry?.reviewLog) ? prevEntry.reviewLog : [];
    const nextDueAt = decision === 'mastered' ? addDaysToToday(30) : getTodayKey();
    state.progress[word.id] = {
      ...(prevEntry || {
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        timesSeen: 0,
        vocabScope: 'passive',
      }),
      status: decision,
      lastReviewed: now,
      nextDueAt,
      timesSeen: (prevEntry?.timesSeen || 0) + 1,
      reviewLog: [
        ...prevLog,
        { at: now, outcome: decision === 'mastered' ? 'perfect' : 'fail', mode: 'triage', nextDueAt },
      ].slice(-15),
    };

    if (decision === 'mastered') {
      syncDeckAfterRemoval(word.id);
    }

    ui.triageHistory.push({ wordId: word.id, prevEntry, decision });
    if (!Array.isArray(state.recentTriage)) state.recentTriage = [];
    state.recentTriage = [
      { wordId: word.id, prevEntry, decision, at: Date.now() },
      ...state.recentTriage.filter((item) => item.wordId !== word.id),
    ].slice(0, 12);
    ui.triagePeek = false;
    ui.triageBusy = false;
    bumpStreak();
    persistState();
    renderAll();
  }, 220);
}

function restoreTriagedWord(wordId) {
  const recent = Array.isArray(state.recentTriage) ? state.recentTriage : [];
  const recIdx = recent.findIndex((item) => item.wordId === wordId);
  const histIdx = ui.triageHistory.findLastIndex
    ? ui.triageHistory.findLastIndex((h) => h.wordId === wordId)
    : ui.triageHistory.map((h) => h.wordId).lastIndexOf(wordId);
  const prevEntry =
    (histIdx >= 0 ? ui.triageHistory[histIdx].prevEntry : null) ??
    (recIdx >= 0 ? recent[recIdx].prevEntry : null);

  if (!prevEntry) {
    delete state.progress[wordId];
  } else {
    state.progress[wordId] = prevEntry;
  }
  if (recIdx >= 0) state.recentTriage.splice(recIdx, 1);
  if (histIdx >= 0) ui.triageHistory.splice(histIdx, 1);

  const w = getVocabById(wordId);
  persistState();
  ensureDailyDeck(false);
  renderAll();
  showToast(`↩ „${w?.word || wordId}“ wieder zurückgeholt`);
}

function undoTriage() {
  if (ui.triageBusy) return;
  if (ui.triageHistory.length > 0) {
    const last = ui.triageHistory[ui.triageHistory.length - 1];
    restoreTriagedWord(last.wordId);
    return;
  }
  if (Array.isArray(state.recentTriage) && state.recentTriage.length > 0) {
    restoreTriagedWord(state.recentTriage[0].wordId);
  }
}

function renderTriageRecentBox() {
  const box = document.getElementById('triage-recent-box');
  if (!box) return;
  const recent = (Array.isArray(state.recentTriage) ? state.recentTriage : []).filter((item) =>
    Boolean(getVocabById(item.wordId))
  );
  if (recent.length === 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="triage-recent-head">
      <div>
        <strong style="font-size:0.9rem;">Zuletzt sortiert (${recent.length})</strong>
        <small class="muted" style="display:block;">Versehentlich abgelegt? Mit einem Klick wieder zurückholen.</small>
      </div>
      <button type="button" class="link-btn" id="triage-open-mastered-btn">
        Alle Gekonnten in der Wortliste →
      </button>
    </div>
    <div class="triage-recent-list">
      ${recent
        .map((item) => {
          const w = getVocabById(item.wordId);
          const isMastered = item.decision === 'mastered';
          return `
            <div class="triage-recent-row">
              <div class="triage-recent-meta">
                <span class="badge-level ${escapeHtml(w.level)}">${escapeHtml(w.level)}</span>
                <strong>${escapeHtml(w.word)}</strong>
                <span class="muted">— ${escapeHtml(w.translation)}</span>
                <span class="status-pill ${isMastered ? 'mastered' : 'learning'}">${
            isMastered ? '✓ Gekonnt' : 'Noch lernen'
          }</span>
              </div>
              <button type="button" class="btn btn-secondary btn-sm triage-restore-btn" data-id="${escapeHtml(
                w.id
              )}">
                Zurückholen
              </button>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  box.querySelectorAll('.triage-restore-btn').forEach((btn) => {
    btn.addEventListener('click', () => restoreTriagedWord(btn.dataset.id));
  });
  box.querySelector('#triage-open-mastered-btn')?.addEventListener('click', () => {
    ui.activeTab = 'manager';
    ui.managerStatus = 'mastered';
    ui.managerLevel = 'ALL';
    ui.managerPos = 'ALL';
    ui.managerQuery = '';
    document.getElementById('manager-search').value = '';
    document.getElementById('manager-level-select').value = 'ALL';
    document.getElementById('manager-pos-select').value = 'ALL';
    renderAll();
  });
}

function renderTriage() {
  const chipsEl = document.getElementById('triage-level-chips');
  chipsEl.innerHTML = CEFR_LEVELS.map((lvl) => {
    const active = ui.triageLevels.includes(lvl);
    return `<button type="button" class="cefr-chip ${active ? 'active' : ''}" data-level="${lvl}">${lvl}</button>`;
  }).join('');

  chipsEl.querySelectorAll('.cefr-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = btn.dataset.level;
      if (ui.triageLevels.includes(lvl)) {
        if (ui.triageLevels.length === 1) return;
        ui.triageLevels = ui.triageLevels.filter((l) => l !== lvl);
      } else {
        ui.triageLevels = CEFR_LEVELS.filter((l) => [...ui.triageLevels, lvl].includes(l));
      }
      renderTriage();
    });
  });

  document.getElementById('triage-include-learning').checked = ui.triageIncludeLearning;
  const triageFolderSel = document.getElementById('triage-folder-filter');
  if (triageFolderSel) {
    const curF = ui.triageFolderId || 'ALL';
    const opts = buildFolderOptions(getAllFolders());
    triageFolderSel.innerHTML =
      '<option value="ALL">Alle Ordner</option>' +
      opts
        .map(
          (o) =>
            `<option value="${escapeHtml(o.id)}" ${o.id === curF ? 'selected' : ''}>${escapeHtml(
              o.indentLabel
            )}</option>`
        )
        .join('');
    triageFolderSel.value = curF;
  }
  const hasUndoable =
    ui.triageHistory.length > 0 || (Array.isArray(state.recentTriage) && state.recentTriage.length > 0);
  document.getElementById('triage-undo-btn').classList.toggle('hidden', !hasUndoable);
  renderTriageRecentBox();

  const queue = getTriageQueue();
  const lvlSet = new Set(ui.triageLevels);
  const poolInLevels = getAllVocab().filter((w) => lvlSet.has(w.level));
  const sortedInLevels = poolInLevels.length - queue.length;
  const triagePct = poolInLevels.length
    ? Math.round((sortedInLevels / poolInLevels.length) * 100)
    : 0;
  const tpLabel = document.getElementById('triage-progress-label');
  const tpRatio = document.getElementById('triage-progress-ratio');
  const tpFill = document.getElementById('triage-progress-fill');
  if (tpLabel) tpLabel.textContent = `Sortiert: ${triagePct}%`;
  if (tpRatio) tpRatio.textContent = `${sortedInLevels} / ${poolInLevels.length} sortiert`;
  if (tpFill) tpFill.style.width = `${triagePct}%`;

  const learnedCount = ui.triageHistory.filter((h) => h.decision === 'learning').length;
  const masteredCount = ui.triageHistory.filter((h) => h.decision === 'mastered').length;

  document.getElementById('triage-stat-learning').textContent = String(learnedCount);
  const openStatEl = document.getElementById('triage-stat-open');
  if (openStatEl) {
    const unseenSpan = document.getElementById('unseen-pill');
    if (unseenSpan) unseenSpan.textContent = String(queue.length);
    else openStatEl.textContent = String(queue.length);
  }
  document.getElementById('triage-stat-mastered').textContent = String(masteredCount);

  const stage = document.getElementById('triage-stage');
  const current = queue[0];
  const next = queue[1];

  if (!current) {
    updateFullscreenTopBar();
    stage.innerHTML = `
      <div class="card state-card">
        <h2>Alles aussortiert</h2>
        <p class="muted">Keine weiteren ungesichteten Wörter in den gewählten CEFR-Levels.</p>
        <div class="btn-row" style="justify-content:center;margin-top:1.1rem;">
          <button type="button" class="btn btn-primary" id="triage-to-daily-btn">Zum Tagesdeck →</button>
        </div>
      </div>
    `;
    document.getElementById('triage-to-daily-btn')?.addEventListener('click', () => {
      ensureDailyDeck(false);
      switchToTab('daily-classic');
    });
    return;
  }

  const curLang = normalizeLangCode(current.language || 'en');
  const curMeta = getLanguageMeta(curLang, { customLanguages: getCustomLanguages(), settings: state.settings });
  const curDirAttr = curMeta.dir === 'rtl' ? ' dir="rtl"' : '';
  const curIpa = current.phonetic || current.ipa || current.reading || '';

  stage.innerHTML = `
    <div class="triage-stack">
      ${next ? '<div class="triage-under-card" aria-hidden="true"></div>' : ''}
      <div class="triage-card" id="triage-active-card">
        <span class="stamp stamp-right hidden" id="stamp-right">Kann ich schon!</span>
        <span class="stamp stamp-left hidden" id="stamp-left">Noch lernen</span>

        <div class="face-top">
          <div class="btn-row">
            <span class="badge-level ${escapeHtml(current.level)}">${escapeHtml(current.level)}</span>
            <span class="badge-pos">${escapeHtml(current.pos)}</span>
            <span class="badge-pos">${escapeHtml(curMeta.shortBadge)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="icon-btn" id="triage-speak-btn" aria-label="Vorlesen">
              <svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
            </button>
            <button type="button" class="icon-btn card-fs-toggle-btn" id="triage-card-fs-btn" title="Vollbild-Lernbox" aria-label="Vollbild umschalten">
              ${CARD_EXPAND_SVG}
            </button>
          </div>
        </div>

        <div class="word-hero" style="margin:1.2rem 0;">
          <h2 class="word-display flashcard-word"${curDirAttr}>${escapeHtml(current.word)}</h2>
          ${curIpa ? `<p class="word-phonetic phonetic">${escapeHtml(curIpa)}</p>` : ''}
          <div class="peek-box">
            ${
              ui.triagePeek
                ? `<div class="peek-reveal">
                     <strong>${escapeHtml(current.translation)}</strong>
                     <div>${renderCrossMiniBadgeHtml(current.word, curLang, { compact: true })}</div>
                     <small class="muted">„${escapeHtml(current.example)}“</small>
                   </div>`
                : `<button type="button" class="btn btn-secondary btn-sm" id="triage-peek-btn">Kurz spicken<span class="kbd-only"> (Leertaste)</span></button>`
            }
          </div>
        </div>

        <div class="triage-swipe-hints">
          <span class="triage-hint-left">← Nach links: Lernen<span class="kbd-only"> (Pfeil links)</span></span>
          <span class="triage-hint-right">Nach rechts: Gekonnt →<span class="kbd-only"> (Pfeil rechts)</span></span>
        </div>
      </div>
    </div>

    <div class="triage-buttons">
      <button type="button" class="triage-action learn" id="triage-btn-learn">
        <div>
          <strong>Noch lernen</strong>
          <small>Ins tägliche Deck aufnehmen</small>
        </div>
        <kbd>←</kbd>
      </button>
      <button type="button" class="triage-action known" id="triage-btn-known">
        <div>
          <strong>Kann ich schon</strong>
          <small>Als gekonnt ablegen</small>
        </div>
        <kbd>→</kbd>
      </button>
    </div>
  `;

  updateFullscreenTopBar();

  document
    .getElementById('triage-card-fs-btn')
    ?.addEventListener('click', (e) => {
      e.stopPropagation();
      window.__toggleLearningFullscreen?.();
    });
  document
    .getElementById('triage-speak-btn')
    ?.addEventListener('click', () => handleSpeak(current.word, 'vocab', current.language));
  document.getElementById('triage-peek-btn')?.addEventListener('click', () => {
    ui.triagePeek = true;
    renderTriage();
  });
  document
    .getElementById('triage-btn-learn')
    ?.addEventListener('click', () => executeTriageDecision('learning'));
  document
    .getElementById('triage-btn-known')
    ?.addEventListener('click', () => executeTriageDecision('mastered'));

  // Pointer Swipe Gesten
  const cardEl = document.getElementById('triage-active-card');
  const stampR = document.getElementById('stamp-right');
  const stampL = document.getElementById('stamp-left');
  let startX = null;
  let deltaX = 0;

  cardEl?.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    startX = e.clientX;
    cardEl.setPointerCapture(e.pointerId);
  });
  cardEl?.addEventListener('pointermove', (e) => {
    if (startX === null) return;
    deltaX = e.clientX - startX;
    const rot = Math.max(-12, Math.min(12, deltaX * 0.05));
    cardEl.style.transform = `translateX(${deltaX}px) rotate(${rot}deg)`;
    stampR?.classList.toggle('hidden', deltaX <= 45);
    stampL?.classList.toggle('hidden', deltaX >= -45);
  });
  const endDrag = () => {
    if (startX === null) return;
    startX = null;
    if (deltaX > 95) {
      executeTriageDecision('mastered');
    } else if (deltaX < -95) {
      executeTriageDecision('learning');
    } else {
      cardEl.style.transition = 'transform 0.22s ease';
      cardEl.style.transform = '';
      stampR?.classList.add('hidden');
      stampL?.classList.add('hidden');
      setTimeout(() => {
        if (cardEl) cardEl.style.transition = '';
      }, 220);
    }
    deltaX = 0;
  };
  cardEl?.addEventListener('pointerup', endDrag);
  cardEl?.addEventListener('pointercancel', endDrag);
  hydrateCrossTranslations(stage, { settings: state.settings });
}

// ============================================================================
// RENDERING: TAB 3 (WORTLISTE & VERWALTUNG)
// ============================================================================

const MGR_SVG = {
  audio: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  loop: '<svg class="lg-svg xs" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  check: '<svg class="lg-svg xs" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
  more: '<svg class="lg-svg xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
};

function renderManager() {
  const activeLangs = getActiveLanguages();
  const customLangs = getCustomLanguages();
  const combinedAll = getAllVocab();

  const wordsByLang = new Map();
  for (const code of activeLangs) wordsByLang.set(code, []);
  for (const w of combinedAll) {
    const code = normalizeLangCode(w.language || 'en');
    if (!wordsByLang.has(code)) wordsByLang.set(code, []);
    wordsByLang.get(code).push(w);
  }

  const isLegacyEnFrPair =
    activeLangs.length === 2 && activeLangs.includes('en') && activeLangs.includes('fr');
  if (isLegacyEnFrPair) {
    if (!['split', 'en', 'fr'].includes(ui.managerLangMode)) ui.managerLangMode = 'split';
  } else if (activeLangs.length >= 2) {
    if (ui.managerLangMode === 'split' || (ui.managerLangMode !== 'all' && !activeLangs.includes(ui.managerLangMode))) {
      ui.managerLangMode = 'all';
    }
  } else {
    ui.managerLangMode = activeLangs[0] || 'en';
  }
  const langMode = ui.managerLangMode;

  const activePool =
    langMode === 'split' || langMode === 'all' ? combinedAll : wordsByLang.get(langMode) || [];

  const counts = { all: activePool.length, new: 0, learning: 0, mastered: 0, hard: 0, active: 0, loop: 0 };
  const byLevel = Object.fromEntries(CEFR_LEVELS.map((l) => [l, { total: 0, mastered: 0 }]));

  for (const w of activePool) {
    const entry = state.progress[w.id];
    const st = entry?.status || 'new';
    counts[st] = (counts[st] || 0) + 1;
    if ((entry?.timesAgain || 0) > 0 && st !== 'mastered') counts.hard++;
    if (entry?.vocabScope === 'active') counts.active++;
    if (typeof dailyLoopController !== 'undefined' && dailyLoopController.isOptedIn(w.id)) counts.loop++;
    if (byLevel[w.level]) {
      byLevel[w.level].total++;
      if (st === 'mastered') byLevel[w.level].mastered++;
    }
  }

  const langCountSummary = activeLangs
    .map((code) => {
      const m = getLanguageMeta(code, { customLanguages: customLangs, settings: state.settings });
      return `${(wordsByLang.get(code) || []).length} ${m.nameDe}`;
    })
    .join(' · ');
  document.getElementById('manager-summary').textContent =
    `${langCountSummary} · ${counts.mastered} gemeistert · ${counts.loop} im Daily Loop`;

  // Update Language Column Switcher pills dynamically
  const langBar = document.getElementById('manager-lang-tabs');
  if (langBar) {
    const pills = [];
    if (isLegacyEnFrPair) {
      pills.push({ mode: 'split', label: 'EN + FR Spalten' });
    } else if (activeLangs.length >= 2) {
      pills.push({ mode: 'all', label: `Alle Sprachen (${combinedAll.length})` });
    }
    for (const code of activeLangs) {
      const m = getLanguageMeta(code, { customLanguages: customLangs, settings: state.settings });
      pills.push({ mode: code, label: `${m.nameDe} (${(wordsByLang.get(code) || []).length})` });
    }
    langBar.innerHTML = pills
      .map(
        (p) =>
          `<button type="button" class="lang-pill ${p.mode === langMode ? 'active' : ''}" data-lang-mode="${escapeHtml(
            p.mode
          )}">${escapeHtml(p.label)}</button>`
      )
      .join('');
    langBar.querySelectorAll('.lang-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.managerLangMode = btn.dataset.langMode;
        ui.managerVisibleCount = 40;
        ui.managerFrVisibleCount = 40;
        ui.managerVisibleByLang = {};
        renderManager();
      });
    });
  }

  const resetBtn = document.getElementById('reset-mastered-btn');
  resetBtn.classList.toggle('hidden', counts.mastered === 0);
  resetBtn.textContent = `Mastered zurücksetzen (${counts.mastered})`;

  // CEFR Progress Meters (compact, clean)
  const cefrGrid = document.getElementById('cefr-progress-grid');
  cefrGrid.innerHTML = CEFR_LEVELS.map((lvl) => {
    const info = byLevel[lvl];
    const pct = info.total ? Math.round((info.mastered / info.total) * 100) : 0;
    const isActive = ui.managerLevel === lvl;
    return `
      <button type="button" class="cefr-meter ${isActive ? 'active' : ''}" data-filter-lvl="${lvl}" title="Nach Level ${lvl} filtern">
        <div class="cefr-meter-top">
          <span>${lvl}</span>
          <span>${info.mastered}/${info.total}</span>
        </div>
        <div class="cefr-meter-bar"><div class="cefr-meter-fill" style="width:${pct}%"></div></div>
      </button>
    `;
  }).join('');

  cefrGrid.querySelectorAll('[data-filter-lvl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = btn.dataset.filterLvl;
      ui.managerLevel = ui.managerLevel === lvl ? 'ALL' : lvl;
      ui.managerVisibleCount = 40;
      ui.managerFrVisibleCount = 40;
      ui.managerVisibleByLang = {};
      document.getElementById('manager-level-select').value = ui.managerLevel;
      renderManager();
    });
  });

  // Status Filter Tabs (clean, no emojis)
  const statuses = [
    { id: 'all', label: 'Alle' },
    { id: 'loop', label: 'Daily Loop' },
    { id: 'new', label: 'Neu' },
    { id: 'learning', label: 'Am Lernen' },
    { id: 'active', label: 'Aktiv' },
    { id: 'hard', label: 'Schwierig' },
    { id: 'mastered', label: 'Gemeistert' },
  ];
  const segEl = document.getElementById('manager-status-tabs');
  segEl.innerHTML = statuses
    .map(
      (s) =>
        `<button type="button" class="seg-btn ${
          ui.managerStatus === s.id ? 'active' : ''
        }" data-status="${s.id}">${s.label} (${counts[s.id] ?? 0})</button>`
    )
    .join('');

  segEl.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.managerStatus = btn.dataset.status;
      ui.managerVisibleCount = 40;
      ui.managerFrVisibleCount = 40;
      ui.managerVisibleByLang = {};
      renderManager();
    });
  });

  const q = ui.managerQuery.trim().toLowerCase();
  const applyFilters = (list) => {
    const out = list.filter((w) => {
      const entry = state.progress[w.id];
      const st = entry?.status || 'new';
      if (ui.managerStatus === 'loop') {
        if (!(typeof dailyLoopController !== 'undefined' && dailyLoopController.isOptedIn(w.id))) return false;
      } else if (ui.managerStatus === 'hard') {
        if (!((entry?.timesAgain || 0) > 0 && st !== 'mastered')) return false;
      } else if (ui.managerStatus === 'active') {
        if (entry?.vocabScope !== 'active') return false;
      } else if (ui.managerStatus !== 'all' && st !== ui.managerStatus) {
        return false;
      }
      if (ui.managerLevel !== 'ALL' && w.level !== ui.managerLevel) return false;
      if (ui.managerPos !== 'ALL' && w.pos !== ui.managerPos) return false;
      if (!q) return true;
      return (
        String(w.word || '').toLowerCase().includes(q) ||
        String(w.translation || '').toLowerCase().includes(q) ||
        String(w.example || '').toLowerCase().includes(q) ||
        String(w.mnemonic || '').toLowerCase().includes(q) ||
        (Array.isArray(w.synonyms) && w.synonyms.some((s) => s.toLowerCase().includes(q))) ||
        String(state.customMnemonics?.[w.id] || '').toLowerCase().includes(q)
      );
    });
    if (ui.managerSort === 'az') {
      out.sort((a, b) => a.word.localeCompare(b.word));
    } else if (ui.managerSort === 'level') {
      out.sort(
        (a, b) =>
          CEFR_LEVELS.indexOf(a.level) - CEFR_LEVELS.indexOf(b.level) ||
          a.word.localeCompare(b.word)
      );
    }
    return out;
  };

  const displayLangCodes =
    langMode === 'split' || langMode === 'all' ? activeLangs : [langMode];
  const filteredByLang = new Map();
  const filteredAll = [];
  for (const code of displayLangCodes) {
    const f = applyFilters(wordsByLang.get(code) || []);
    filteredByLang.set(code, f);
    filteredAll.push(...f);
  }

  const ffBtn = document.getElementById('filter-false-friends-btn');
  if (ffBtn) {
    const activeFf = ui.managerQuery.trim().toLowerCase() === 'falscher freund';
    ffBtn.classList.toggle('btn-primary', activeFf);
    ffBtn.classList.toggle('btn-secondary', !activeFf);
  }

  const hasCustomFilter =
    q.length > 0 ||
    ui.managerStatus !== 'all' ||
    ui.managerLevel !== 'ALL' ||
    ui.managerPos !== 'ALL';
  const trainFilteredBtn = document.getElementById('train-filtered-btn');
  if (trainFilteredBtn) {
    trainFilteredBtn.classList.toggle('hidden', !hasCustomFilter || filteredAll.length === 0);
    trainFilteredBtn.textContent = `Filter üben (${filteredAll.length})`;
  }
  const markActiveBtn = document.getElementById('mark-filtered-active-btn');
  if (markActiveBtn) {
    const notYetActive = filteredAll.filter((w) => state.progress[w.id]?.vocabScope !== 'active').length;
    markActiveBtn.classList.toggle(
      'hidden',
      !hasCustomFilter || filteredAll.length === 0 || ui.managerStatus === 'active' || notYetActive === 0
    );
    markActiveBtn.textContent = `Alle als Aktiv (${notYetActive})`;
  }
  const addLoopBtn = document.getElementById('add-filtered-loop-btn');
  if (addLoopBtn && typeof dailyLoopController !== 'undefined') {
    const notYetLoop = filteredAll.filter((w) => !dailyLoopController.isOptedIn(w.id)).length;
    addLoopBtn.classList.toggle(
      'hidden',
      !hasCustomFilter || filteredAll.length === 0 || ui.managerStatus === 'loop' || notYetLoop === 0
    );
    addLoopBtn.textContent = `Gefilterte in Loop (${Math.min(notYetLoop, 30)})`;
  }
  const clearFiltersBtn = document.getElementById('clear-filters-btn');
  if (clearFiltersBtn) {
    clearFiltersBtn.classList.toggle('hidden', !hasCustomFilter);
  }
  ui.lastFilteredIds = filteredAll.map((w) => w.id);

  const renderCleanRow = (w) => {
    const langCode = normalizeLangCode(w.language || 'en');
    const langMeta = getLanguageMeta(langCode, { customLanguages: customLangs, settings: state.settings });
    const entry = state.progress[w.id];
    const st = entry?.status || 'new';
    const inLoop = typeof dailyLoopController !== 'undefined' && dailyLoopController.isOptedIn(w.id);
    const isExpanded = ui.expandedWordId === w.id;
    const ipaText = w.ipa || w.phonetic || w.reading || '';
    const langTag = resolveTtsLocale(langCode, { customLanguages: customLangs, settings: state.settings });
    const dirAttr = langMeta.dir === 'rtl' ? ' dir="rtl"' : '';

    return `
      <div class="clean-word-row">
        <div class="clean-word-top">
          <div class="clean-word-main">
            <div class="clean-word-head">
              <span class="clean-word-term"${dirAttr}>${escapeHtml(w.word)}</span>
              ${ipaText ? `<span class="clean-word-ipa">${escapeHtml(ipaText)}</span>` : ''}
              <span class="clean-word-meta">${escapeHtml(w.level || 'B1')} · ${escapeHtml(w.pos || '')}</span>
              ${st === 'mastered' ? `<span class="clean-word-meta" style="color:var(--status-success);">Gemeistert</span>` : ''}
            </div>
            <div class="clean-word-trans">${escapeHtml(w.translation)}</div>
            ${renderCrossMiniBadgeHtml(w.word, langCode, { compact: true })}
            ${
              Array.isArray(w.synonyms) && w.synonyms.length
                ? `<div class="clean-word-syns">Synonyme: ${escapeHtml(w.synonyms.join(', '))}</div>`
                : ''
            }
            ${w.example ? `<div class="clean-word-example">${escapeHtml(w.example)}</div>` : ''}
          </div>
          <div class="clean-word-actions">
            <button
              type="button"
              class="glass-icon-btn speak-row-btn"
              data-word="${escapeHtml(w.word)}"
              data-lang="${escapeHtml(langTag)}"
              title="Vorlesen (${escapeHtml(langMeta.nameDe)})"
            >${MGR_SVG.audio}</button>
            <button
              type="button"
              class="glass-icon-btn loop-row-btn ${inLoop ? 'active' : ''}"
              data-id="${escapeHtml(w.id)}"
              title="In Daily Loop aufnehmen / entfernen"
            >${MGR_SVG.loop}<span>${inLoop ? 'Loop' : '+ Loop'}</span></button>
            <button
              type="button"
              class="glass-icon-btn status-toggle-btn ${st === 'mastered' ? 'active' : ''}"
              data-id="${escapeHtml(w.id)}"
              data-next="${st === 'mastered' ? 'new' : 'mastered'}"
              title="${st === 'mastered' ? 'Zurücksetzen' : 'Als gemeistert markieren'}"
            >${MGR_SVG.check}</button>
            <button
              type="button"
              class="glass-icon-btn expand-row-btn ${isExpanded ? 'active' : ''}"
              data-id="${escapeHtml(w.id)}"
              title="Details, Langsam-Audio & Bearbeiten"
            >${MGR_SVG.more}</button>
          </div>
        </div>
        ${
          isExpanded
            ? `
          <div class="clean-word-drawer">
            ${w.exampleDe ? `<div><strong>Übersetzung Satz:</strong> ${escapeHtml(w.exampleDe)}</div>` : ''}
            <div><strong>Merk-Tipp:</strong> ${escapeHtml(
              state.customMnemonics?.[w.id] || w.mnemonic || 'Noch kein Merk-Tipp hinterlegt.'
            )}</div>
            <div class="btn-row" style="margin-top:0.25rem;">
              <button type="button" class="btn btn-secondary btn-sm speak-slow-row-btn" data-word="${escapeHtml(
                w.word
              )}" data-lang="${escapeHtml(langTag)}">Langsam (0.72×)</button>
              ${
                w.example
                  ? `<button type="button" class="btn btn-secondary btn-sm speak-example-row-btn" data-text="${escapeHtml(
                      w.example
                    )}" data-lang="${escapeHtml(langTag)}">Beispielsatz hören</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-sm scope-row-btn" data-id="${escapeHtml(w.id)}">${
                entry?.vocabScope === 'active' ? 'Aktiv-Wortschatz' : 'Als Aktiv markieren'
              }</button>
              <button type="button" class="btn btn-secondary btn-sm edit-row-btn" data-id="${escapeHtml(
                w.id
              )}">Bearbeiten</button>
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;
  };

  const getVisibleLimit = (code) => {
    if (code === 'en') return ui.managerVisibleCount;
    if (code === 'fr') return ui.managerFrVisibleCount;
    return ui.managerVisibleByLang?.[code] || 40;
  };

  const renderColumnBlock = (code, list) => {
    const meta = getLanguageMeta(code, { customLanguages: customLangs, settings: state.settings });
    const title =
      code === 'en'
        ? 'Englisch (Oxford 5000)'
        : code === 'fr'
          ? 'Französisch (A2–C1)'
          : meta.nameDe;
    const loadMoreId =
      code === 'en' ? 'load-more-en-btn' : code === 'fr' ? 'load-more-fr-btn' : `load-more-${code}-btn`;
    const visibleCount = getVisibleLimit(code);
    const slice = list.slice(0, visibleCount);
    const more = list.length - slice.length;
    return `
      <div class="vocab-col-section">
        <div class="vocab-col-header">
          <div class="vocab-col-title">
            <span class="lang-code-tag ${code === 'fr' ? 'fr' : ''}">${escapeHtml(meta.shortBadge)}</span>
            <span>${escapeHtml(title)}</span>
          </div>
          <span class="clean-word-meta">${list.length} Wörter</span>
        </div>
        ${
          slice.length === 0
            ? hasStarterWordsForLanguage(code) && (wordsByLang.get(code) || []).length === 0
              ? `<div class="manager-empty-starter" style="margin-top:8px;">
                   <p class="muted" style="margin:0 0 10px;">Noch keine ${escapeHtml(meta.nameDe)}-Vokabeln vorhanden.</p>
                   <div class="btn-row" style="justify-content:center;">
                     <button type="button" class="btn btn-primary btn-sm load-starter-lang-btn" data-starter-lang="${escapeHtml(code)}">Starter-Wortschatz laden (${escapeHtml(meta.nameDe)})</button>
                     <button type="button" class="btn btn-secondary btn-sm empty-add-word-btn" data-add-lang="${escapeHtml(code)}">+ Eigene Vokabel</button>
                   </div>
                 </div>`
              : `<p class="muted" style="padding:0.75rem 0.25rem;font-size:0.86rem;">Keine passenden Vokabeln gefunden.</p>`
            : `<div class="clean-vocab-list">${slice.map(renderCleanRow).join('')}</div>`
        }
        ${
          more > 0
            ? `<div style="text-align:center;margin-top:0.75rem;">
                 <button type="button" class="btn btn-secondary btn-sm load-more-lang-btn" id="${escapeHtml(
                   loadMoreId
                 )}" data-load-lang="${escapeHtml(code)}">
                   Weitere ${Math.min(40, more)} von ${more} anzeigen
                 </button>
               </div>`
            : ''
        }
      </div>
    `;
  };

  const listEl = document.getElementById('manager-word-list');
  if (activePool.length === 0) {
    const emptyCode = displayLangCodes[0] || getPrimaryLearningLang();
    const emptyMeta = getLanguageMeta(emptyCode, { customLanguages: customLangs, settings: state.settings });
    const canStarter = hasStarterWordsForLanguage(emptyCode);
    listEl.innerHTML = `
      <div class="manager-empty-starter">
        <h3 style="margin:0 0 6px;">Noch keine ${escapeHtml(emptyMeta.nameDe)}-Vokabeln angelegt</h3>
        <p class="muted" style="margin:0 0 12px;">Lege deine ersten eigenen Wörter an${canStarter ? ' oder lade den Starter-Wortschatz für den schnellen Einstieg.' : '.'}</p>
        <div class="btn-row" style="justify-content:center;">
          ${
            canStarter
              ? `<button type="button" class="btn btn-primary btn-sm load-starter-lang-btn" id="manager-load-starter-btn" data-starter-lang="${escapeHtml(emptyCode)}">Starter-Wortschatz laden (${escapeHtml(emptyMeta.nameDe)})</button>`
              : ''
          }
          <button type="button" class="btn ${canStarter ? 'btn-secondary' : 'btn-primary'} btn-sm empty-add-word-btn" id="manager-empty-add-btn" data-add-lang="${escapeHtml(emptyCode)}">+ Erste Vokabel anlegen</button>
        </div>
      </div>
    `;
    listEl.querySelectorAll('.load-starter-lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => loadStarterWordsForLanguage(btn.dataset.starterLang));
    });
    listEl.querySelectorAll('.empty-add-word-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        openVocabEditor(null, ui.activeFolderId || getRootFolderId(getAllFolders()));
        const edLangEl = document.getElementById('ed-lang');
        if (edLangEl && btn.dataset.addLang) edLangEl.value = btn.dataset.addLang;
      });
    });
    return;
  }

  if (filteredAll.length === 0) {
    listEl.innerHTML = `<div class="card state-card"><p class="muted">Keine Vokabeln für diesen Filter gefunden.</p></div>`;
    return;
  }

  if ((langMode === 'split' || langMode === 'all') && displayLangCodes.length >= 2) {
    listEl.innerHTML = `
      <div class="vocab-split-grid">
        ${displayLangCodes.map((code) => renderColumnBlock(code, filteredByLang.get(code) || [])).join('')}
      </div>
    `;
  } else {
    const singleCode = displayLangCodes[0] || activeLangs[0] || 'en';
    listEl.innerHTML = renderColumnBlock(singleCode, filteredByLang.get(singleCode) || []);
  }
  hydrateCrossTranslations(listEl, { settings: state.settings, maxItems: 32 });

  listEl.querySelectorAll('.load-more-lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.loadLang;
      if (code === 'en') ui.managerVisibleCount += 40;
      else if (code === 'fr') ui.managerFrVisibleCount += 40;
      else ui.managerVisibleByLang[code] = (ui.managerVisibleByLang?.[code] || 40) + 40;
      renderManager();
    });
  });

  listEl.querySelectorAll('.load-starter-lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => loadStarterWordsForLanguage(btn.dataset.starterLang));
  });

  listEl.querySelectorAll('.empty-add-word-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openVocabEditor(null, ui.activeFolderId || getRootFolderId(getAllFolders()));
      const edLangEl = document.getElementById('ed-lang');
      if (edLangEl && btn.dataset.addLang) edLangEl.value = btn.dataset.addLang;
    });
  });

  listEl.querySelectorAll('.loop-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      dailyLoopController.toggleOptIn(btn.dataset.id);
      renderManager();
      renderHeaderStats();
    });
  });

  listEl.querySelectorAll('.speak-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => speakLanguageText(btn.dataset.word, btn.dataset.lang, 0.95));
  });

  listEl.querySelectorAll('.speak-slow-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => speakLanguageText(btn.dataset.word, btn.dataset.lang, 0.72));
  });

  listEl.querySelectorAll('.speak-example-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => speakLanguageText(btn.dataset.text, btn.dataset.lang, 0.92));
  });

  listEl.querySelectorAll('.scope-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const prev = state.progress[id] || {
        status: 'learning',
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        timesSeen: 0,
        reviewLog: [],
      };
      const nextScope = prev.vocabScope === 'active' ? 'passive' : 'active';
      state.progress[id] = { ...prev, vocabScope: nextScope };
      const w = getVocabById(id);
      persistState();
      renderAll();
      showToast(
        nextScope === 'active'
          ? `„${w?.word || id}“ auf Aktiv-Wortschatz gesetzt`
          : `„${w?.word || id}“ auf Passiv gesetzt`
      );
    });
  });

  listEl.querySelectorAll('.edit-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => openVocabEditor(btn.dataset.id));
  });

  listEl.querySelectorAll('.expand-row-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.expandedWordId = ui.expandedWordId === btn.dataset.id ? null : btn.dataset.id;
      renderManager();
    });
  });

  listEl.querySelectorAll('.status-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const next = btn.dataset.next;
      if (next === 'new') {
        delete state.progress[id];
        showToast('Vokabel ins Training zurückgesetzt');
      } else {
        state.progress[id] = {
          ...(state.progress[id] || { repetitions: 0, interval: 0, easeFactor: 2.5, timesSeen: 0 }),
          status: 'mastered',
          lastReviewed: new Date().toISOString(),
        };
        syncDeckAfterRemoval(id);
        showToast('Als gemeistert markiert');
      }
      persistState();
      renderAll();
    });
  });
}

// ============================================================================
// SETTINGS MODAL & FALLBACK TESTER
// ============================================================================

async function populateEnglishVoiceSelect(lang) {
  const sel = document.getElementById('setting-voice-name');
  if (!sel) return;
  const voices = await getEnglishBrowserVoices(lang || state.settings.speechLang || 'en-GB');
  const current = state.settings.preferredVoiceName || '';
  sel.innerHTML =
    '<option value="">Automatisch beste englische Stimme</option>' +
    voices
      .map(
        (v) =>
          `<option value="${escapeHtml(v.name)}" ${v.name === current ? 'selected' : ''}>${escapeHtml(
            v.name
          )} (${escapeHtml(v.lang)})</option>`
      )
      .join('');
}

function renderFsrsOptimizerSettingsUi() {
  const txtEl = document.getElementById('fsrs-opt-progress-text');
  const fillEl = document.getElementById('fsrs-opt-progress-fill');
  const statusEl = document.getElementById('fsrs-opt-status-text');
  const runBtn = document.getElementById('fsrs-opt-run-btn');
  const resetBtn = document.getElementById('fsrs-opt-reset-btn');
  if (!txtEl || !fillEl || !statusEl) return;

  const st =
    typeof fsrsOptimizerController !== 'undefined'
      ? fsrsOptimizerController.getStatus()
      : { totalReviews: 0, threshold: 500, pct: 0, isPersonalized: false, isRunning: false, status: 'below_threshold' };

  txtEl.textContent = `${st.totalReviews} / ${st.threshold}`;
  fillEl.style.width = `${st.pct}%`;
  fillEl.classList.toggle('is-ready', st.totalReviews >= st.threshold || st.isPersonalized);

  if (runBtn) {
    runBtn.disabled = st.totalReviews < st.threshold || st.isRunning;
    runBtn.textContent = st.isRunning ? 'Optimiert im Hintergrund…' : 'Parameter lokal optimieren';
  }
  if (resetBtn) {
    resetBtn.classList.toggle('hidden', !st.isPersonalized);
  }

  if (st.isRunning) {
    statusEl.textContent = `Lokaler FSRS-6-Optimizer berechnet persönliche Parameter (w₀–w₂₀) aus ${st.totalReviews} Reviews…`;
  } else if (st.totalReviews < st.threshold) {
    const remaining = Math.max(0, st.threshold - st.totalReviews);
    statusEl.textContent = `Aktiv: Offizielle FSRS-6 Standard-Gewichte (Same-Day-Review aktiv). Noch ${remaining} Reviews bis zur automatischen Optimierung aller 21 Parameter.`;
  } else if (st.isPersonalized) {
    const lossNote =
      st.baseLoss && st.optimizedLoss
        ? ` · Log-Loss ${st.baseLoss.toFixed(4)} → ${st.optimizedLoss.toFixed(4)}`
        : '';
    statusEl.textContent = `Aktiv: Persönliche FSRS-6 Parameter (w₀–w₂₀), lokal aus ${st.lastOptimizedReviewCount || st.totalReviews} Reviews optimiert${lossNote}.`;
  } else {
    statusEl.textContent = `Schwelle (${st.threshold}+) erreicht (${st.totalReviews} Reviews): Offizielle Standard-Gewichte bieten aktuell die beste Vorhersagegenauigkeit.`;
  }
}

function updateDailyGoalInputsUi() {
  const goal = clampDailyGoal(state.settings.dailyLimit);
  const unified = getUnifiedStreakSnapshot();
  const sSlider = document.getElementById('setting-daily-goal-slider');
  const sNum = document.getElementById('setting-daily-goal');
  const sStatus = document.getElementById('setting-daily-goal-status');
  if (sSlider) sSlider.value = String(goal);
  if (sNum) sNum.value = String(goal);
  if (sStatus) {
    sStatus.textContent = unified.completedToday
      ? `Heute: ${unified.reviewedToday} / ${goal} ✓ (Streak gesichert)`
      : `Heute: ${unified.reviewedToday} / ${goal} (noch ${unified.cardsNeededForStreak})`;
  }
  const dNum = document.getElementById('daily-limit-num');
  const dSlider = document.getElementById('daily-limit-slider');
  if (dNum) dNum.value = String(goal);
  if (dSlider) dSlider.value = String(goal);
}

function applyDailyGoalChange(val, { rebuildDeck = true, silent = false } = {}) {
  const prevGoal = clampDailyGoal(state.settings.dailyLimit);
  const nextGoal = clampDailyGoal(val);
  state.settings.dailyLimit = nextGoal;
  if (typeof dailyLoopController !== 'undefined' && typeof dailyLoopController.setDailyCap === 'function') {
    dailyLoopController.setDailyCap(nextGoal);
  }
  reconcileStreakWithDailyGoal({ announce: !silent });
  updateDailyGoalInputsUi();
  if (rebuildDeck && prevGoal !== nextGoal) {
    ensureDailyDeck(true);
  }
  persistState();
  if (!silent) renderAll();
  return nextGoal;
}

let pendingPaywallAction = null;
let onboardingDraftLanguages = ['en', 'fr'];

function activateSettingsTab(targetTab) {
  const target = ['general', 'learning', 'ai', 'widgets'].includes(targetTab) ? targetTab : 'general';
  document.querySelectorAll('.settings-tab-btn').forEach((b) => {
    const active = b.dataset.settingsTab === target;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.settings-tab-page').forEach((page) => {
    page.classList.toggle('hidden', page.dataset.settingsPage !== target);
  });
}

function renderEntitlementSettingsUi() {
  const modeSel = document.getElementById('setting-entitlement-mode');
  const statusEl = document.getElementById('entitlement-provider-status');
  const devMode = entitlementService.getDevMode();
  const info = entitlementService.getCustomerInfo();
  const proUnlocked = entitlementService.hasEntitlement('pro');
  if (modeSel) modeSel.value = devMode;
  if (statusEl) {
    if (info.provider && info.provider !== 'local_dev') {
      statusEl.textContent = proUnlocked
        ? 'Status: Google Play / Vocabeln Pro aktiv.'
        : 'Status: Google Play Basis-Version (Free).';
    } else if (devMode === 'free_preview') {
      statusEl.textContent = proUnlocked
        ? 'Status: Free-Vorschau · Pro lokal per Demo entsperrt.'
        : 'Status: Free-Vorschau aktiv (1 Lernsprache, App-Icon 1).';
    } else {
      statusEl.textContent = 'Status: Entwicklungs-Modus (alle Inhalte freigeschaltet).';
    }
  }
}

function openEntitlementPaywall({ policy, title, description, ctaLabel, onUnlocked } = {}) {
  pendingPaywallAction = typeof onUnlocked === 'function' ? onUnlocked : null;
  const modal = document.getElementById('entitlement-paywall-modal');
  const titleEl = document.getElementById('paywall-title');
  const descEl = document.getElementById('paywall-description');
  const ctaEl = document.getElementById('paywall-unlock-btn');
  const noteEl = document.getElementById('paywall-provider-note');
  if (titleEl) titleEl.textContent = title || policy?.title || 'Vocabeln Pro freischalten';
  if (descEl) {
    descEl.textContent =
      description ||
      policy?.description ||
      'Schalte mehrere parallele Lernsprachen und weitere App-Icon-Varianten frei.';
  }
  if (ctaEl) ctaEl.textContent = ctaLabel || 'Pro jetzt freischalten';
  const info = entitlementService.getCustomerInfo();
  if (noteEl) {
    noteEl.textContent =
      info.provider && info.provider !== 'local_dev'
        ? 'Bereits gekaufte In-App-Freischaltungen kannst du jederzeit wiederherstellen.'
        : 'Entwicklungs-Vorschau: Schaltet Pro lokal frei (bereit für Google Play Billing / RevenueCat).';
  }
  modal?.classList.remove('hidden');
}

async function toggleActiveLanguage(langCode) {
  const code = normalizeLangCode(langCode);
  const current = getActiveLanguages();
  const isRemoving = current.includes(code);
  if (isRemoving && current.length <= 1) {
    showToast('Mindestens eine Lernsprache muss aktiv bleiben');
    return;
  }
  const applyUpdate = async () => {
    const next = isRemoving ? current.filter((c) => c !== code) : [...current, code];
    state.settings.activeLanguages = next;
    if (ui.managerLangMode && !['split', 'all', ...next].includes(ui.managerLangMode)) {
      ui.managerLangMode = next.length === 2 && next.includes('en') && next.includes('fr') ? 'split' : 'all';
    }
    persistState();
    await syncActiveLanguagePacks();
    ensureDailyDeck(true);
    syncTodayNewWordsToLoop();
    renderSettingsLanguageGrid();
    renderAll();
    const meta = getLanguageMeta(code, { customLanguages: getCustomLanguages(), settings: state.settings });
    showToast(isRemoving ? `${meta.nameDe} ausgeblendet` : `${meta.nameDe} aktiviert`);
  };
  if (!isRemoving && current.length >= 1) {
    entitlementService.requestAccess(
      'unlimited_languages',
      { nextCount: current.length + 1 },
      { onAllowed: applyUpdate }
    );
  } else {
    await applyUpdate();
  }
}

function renderSettingsLanguageGrid() {
  const grid = document.getElementById('settings-language-grid');
  if (!grid) return;
  const active = new Set(getActiveLanguages());
  const allLangs = getAllLanguages(getCustomLanguages());
  const needProForAdditional =
    active.size >= 1 &&
    !entitlementService.canUse('unlimited_languages', { nextCount: active.size + 1 }).allowed;

  grid.innerHTML = allLangs
    .map((lang) => {
      const isActive = active.has(lang.code);
      const showPro = !isActive && needProForAdditional;
      let subtitle = lang.isCustom ? 'Eigene Sprache' : lang.nativeName;
      if (lang.hasBuiltinPack) subtitle = 'Basis-Deck enthalten';
      else if (hasStarterWordsForLanguage(lang.code)) subtitle = 'Starter-Set verfügbar';
      return `
        <button
          type="button"
          class="lang-chip-card ${isActive ? 'active' : ''}"
          data-lang-toggle="${escapeHtml(lang.code)}"
          aria-pressed="${isActive ? 'true' : 'false'}"
        >
          <span class="lang-chip-card-top">
            <span class="lang-code-badge">${escapeHtml(lang.shortBadge)}</span>
            ${
              isActive
                ? '<span class="clean-word-meta">Aktiv</span>'
                : showPro
                  ? '<span class="lang-code-badge">Pro</span>'
                  : ''
            }
          </span>
          <span class="lang-chip-name">${escapeHtml(lang.nameDe)}</span>
          <span class="lang-chip-meta">${escapeHtml(subtitle)}</span>
        </button>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleActiveLanguage(btn.dataset.langToggle);
    });
  });
}

function renderOnboardingLanguageGrid() {
  const grid = document.getElementById('onboarding-language-grid');
  const hintEl = document.getElementById('onboarding-limit-hint');
  if (!grid) return;
  const selected = new Set(onboardingDraftLanguages);
  const allLangs = getAllLanguages(getCustomLanguages());
  const proLimited = !entitlementService.canUse('unlimited_languages', { nextCount: 2 }).allowed;
  if (hintEl) hintEl.classList.toggle('hidden', !proLimited);

  grid.innerHTML = allLangs
    .map((lang) => {
      const isSelected = selected.has(lang.code);
      const showPro = !isSelected && selected.size >= 1 && proLimited;
      const metaLabel = lang.hasBuiltinPack
        ? 'Basis-Deck'
        : hasStarterWordsForLanguage(lang.code)
          ? 'Starter-Set'
          : lang.nativeName;
      return `
        <button
          type="button"
          class="lang-chip-card ${isSelected ? 'active' : ''}"
          data-onboard-lang="${escapeHtml(lang.code)}"
          aria-pressed="${isSelected ? 'true' : 'false'}"
        >
          <span class="lang-chip-card-top">
            <span class="lang-code-badge">${escapeHtml(lang.shortBadge)}</span>
            ${isSelected ? '<span class="clean-word-meta">Gewählt</span>' : showPro ? '<span class="lang-code-badge">Pro</span>' : ''}
          </span>
          <span class="lang-chip-name">${escapeHtml(lang.nameDe)}</span>
          <span class="lang-chip-meta">${escapeHtml(metaLabel)}</span>
        </button>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-onboard-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = normalizeLangCode(btn.dataset.onboardLang);
      if (onboardingDraftLanguages.includes(code)) {
        if (onboardingDraftLanguages.length <= 1) return;
        onboardingDraftLanguages = onboardingDraftLanguages.filter((c) => c !== code);
      } else {
        onboardingDraftLanguages = [...onboardingDraftLanguages, code];
      }
      renderOnboardingLanguageGrid();
    });
  });
}

function openLanguageOnboardingModal() {
  const current = getActiveLanguages();
  onboardingDraftLanguages = current.length ? [...current] : ['en', 'fr'];
  renderOnboardingLanguageGrid();
  document.getElementById('language-onboarding-modal')?.classList.remove('hidden');
}

function openSettingsModal() {
  document.getElementById('key-gemini').value = state.settings.geminiApiKey || '';
  const aiVoiceEl = document.getElementById('setting-ai-voice');
  if (aiVoiceEl) aiVoiceEl.value = getSelectedVoiceId() || 'Fenrir';
  const gTtsEl = document.getElementById('key-google-tts');
  if (gTtsEl) gTtsEl.value = state.settings.googleTtsApiKey || '';
  document.getElementById('key-openai').value = state.settings.openaiApiKey || '';
  document.getElementById('key-anthropic').value = state.settings.anthropicApiKey || '';
  document.getElementById('key-elevenlabs').value = state.settings.elevenlabsApiKey || '';
  const apiStatusEl = document.getElementById('api-connection-status');
  if (apiStatusEl) {
    apiStatusEl.textContent = state.settings.geminiApiKey
      ? `Gemini-Key gespeichert (${state.settings.geminiApiKey.slice(0, 6)}…) · Stimme: ${getSelectedVoiceId()}`
      : 'Keys werden beim Einfügen automatisch gespeichert.';
  }
  updateDailyGoalInputsUi();
  const cQuotaEl = document.getElementById('setting-new-challenging-quota');
  if (cQuotaEl) cQuotaEl.value = String(state.settings.newChallengingPerDay ?? 5);
  const lQuotaEl = document.getElementById('setting-new-light-quota');
  if (lQuotaEl) lQuotaEl.value = String(state.settings.newLightPerDay ?? 3);
  renderFsrsOptimizerSettingsUi();
  const resetPassEl = document.getElementById('setting-reset-passcode');
  if (resetPassEl) resetPassEl.value = state.settings.resetPasscode || '';
  document.getElementById('setting-simulate').value = state.settings.simulateFailure || 'none';
  document.getElementById('setting-speech-lang').value = state.settings.speechLang || 'en-GB';
  document.getElementById('setting-speech-rate').value = state.settings.speechRate || 0.95;
  document.getElementById('speech-rate-val').textContent = `${Number(
    state.settings.speechRate || 0.95
  ).toFixed(2)}×`;
  populateEnglishVoiceSelect(state.settings.speechLang || 'en-GB');
  const ttsRouting = state.settings.ttsRouting || {};
  const ttsVocabEl = document.getElementById('setting-tts-vocab');
  if (ttsVocabEl) ttsVocabEl.value = ttsRouting.vocab === 'standard' ? 'standard' : 'ai';
  const ttsExEl = document.getElementById('setting-tts-examples');
  if (ttsExEl) ttsExEl.value = ttsRouting.examples === 'standard' ? 'standard' : 'ai';
  const ttsPodEl = document.getElementById('setting-tts-podcast');
  if (ttsPodEl) ttsPodEl.value = ttsRouting.podcast === 'standard' ? 'standard' : 'ai';
  const ttsReadEl = document.getElementById('setting-tts-reader');
  if (ttsReadEl) ttsReadEl.value = ttsRouting.reader === 'ai' ? 'ai' : 'standard';
  const einkHwEl = document.getElementById('setting-eink-handwriting');
  if (einkHwEl) einkHwEl.checked = !!state.settings.einkHandwriting;
  document.getElementById('setting-autoload-img').checked = !!state.settings.autoLoadImage;
  document.getElementById('setting-autospeak').checked = !!state.settings.autoSpeak;
  const cachedImgCount = Object.keys(state.imageCache || {}).length;
  const customMnemCount = Object.keys(state.customMnemonics || {}).length;
  const storageEl = document.getElementById('settings-storage-summary');
  if (storageEl) {
    storageEl.textContent = `${cachedImgCount} Merkbild(er) im lokalen Cache · ${customMnemCount} eigene Eselsbrücke(n) · ${getAllVocab().length} Vokabeln aktiv`;
  }
  document.getElementById('fallback-test-output').classList.add('hidden');
  syncAppearanceSettingsUi();
  renderSettingsLanguageGrid();
  renderEntitlementSettingsUi();
  renderWidgetGlassSettingsUi();
  document.getElementById('settings-modal').classList.remove('hidden');
}

const DEFAULT_WIDGET_APPEARANCE = {
  iconVariant: 1,
  iconOpacity: 88,
  large: { opacity: 72, whiteAlpha: 14, blackAlpha: 72 },
  small: { opacity: 72, whiteAlpha: 10, blackAlpha: 75, flameSwap: false },
};

let activeWidgetGlassTarget = 'large';

function getWidgetAppearance() {
  const raw = state.settings?.widgetAppearance || {};
  const clampPct = (v, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : def;
  };
  const variantNum = Number(raw.iconVariant);
  const legacyOpacity = raw.widgetOpacity !== undefined ? raw.widgetOpacity : DEFAULT_WIDGET_APPEARANCE.large.opacity;
  const legacyWhite = raw.whiteAlpha !== undefined ? raw.whiteAlpha : DEFAULT_WIDGET_APPEARANCE.large.whiteAlpha;
  const legacyBlack = raw.blackAlpha !== undefined ? raw.blackAlpha : DEFAULT_WIDGET_APPEARANCE.large.blackAlpha;
  const rawLarge = raw.large || {};
  const rawSmall = raw.small || {};
  return {
    iconVariant: [1, 2, 3, 4, 5, 6].includes(variantNum) ? variantNum : 1,
    iconOpacity: clampPct(raw.iconOpacity, DEFAULT_WIDGET_APPEARANCE.iconOpacity),
    large: {
      opacity: clampPct(rawLarge.opacity, legacyOpacity),
      whiteAlpha: clampPct(rawLarge.whiteAlpha, legacyWhite),
      blackAlpha: clampPct(rawLarge.blackAlpha, legacyBlack),
    },
    small: {
      opacity: clampPct(rawSmall.opacity, legacyOpacity),
      whiteAlpha: clampPct(rawSmall.whiteAlpha, DEFAULT_WIDGET_APPEARANCE.small.whiteAlpha),
      blackAlpha: clampPct(rawSmall.blackAlpha, legacyBlack),
      flameSwap: Boolean(rawSmall.flameSwap),
    },
  };
}

function buildPreviewGlassGradient(cfg, isAmber = false) {
  const master = cfg.opacity / 100;
  const wAlpha = (cfg.whiteAlpha / 100) * master;
  const bAlpha = (cfg.blackAlpha / 100) * master;
  const wTop = wAlpha.toFixed(3);
  const wBot = (wAlpha * (wAlpha >= 0.5 ? (wAlpha - 0.5) * 2 : 0)).toFixed(3);
  const bTop = bAlpha.toFixed(3);
  const bBot = (bAlpha * (0.72 + 0.28 * bAlpha)).toFixed(3);
  const rgb = isAmber ? '180,108,22' : '20,24,32';
  return `linear-gradient(180deg, rgba(255,255,255,${wTop}) 0%, rgba(255,255,255,${wBot}) 100%), linear-gradient(180deg, rgba(${rgb},${bTop}) 0%, rgba(${rgb},${bBot}) 100%)`;
}

function renderWidgetGlassSettingsUi() {
  const cfg = getWidgetAppearance();
  const targetCfg = activeWidgetGlassTarget === 'small' ? cfg.small : cfg.large;

  document.querySelectorAll('#widget-icon-variant-group .widget-icon-option').forEach((btn) => {
    const variantNum = Number(btn.dataset.iconVariant) || 1;
    const isSelected = variantNum === cfg.iconVariant;
    const isUnlocked = entitlementService.canSelectAppIconVariant(variantNum);
    btn.classList.toggle('active', isSelected);
    btn.classList.toggle('is-locked', !isUnlocked);
    btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    const lockPill = btn.querySelector('[data-icon-lock]');
    if (lockPill) lockPill.classList.toggle('hidden', isUnlocked);
  });

  document.querySelectorAll('#widget-glass-target-tabs .widget-target-tab').forEach((btn) => {
    const isSel = btn.dataset.widgetTarget === activeWidgetGlassTarget;
    btn.classList.toggle('active', isSel);
    btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
  });

  const bindVal = (sliderId, valId, pct) => {
    const s = document.getElementById(sliderId);
    const v = document.getElementById(valId);
    if (s) s.value = String(pct);
    if (v) v.textContent = `${pct}%`;
  };
  bindVal('setting-widget-opacity', 'setting-widget-opacity-val', targetCfg.opacity);
  bindVal('setting-widget-white-alpha', 'setting-widget-white-alpha-val', targetCfg.whiteAlpha);
  bindVal('setting-widget-black-alpha', 'setting-widget-black-alpha-val', targetCfg.blackAlpha);

  const variantMeta = entitlementService.getAppIconVariantMeta(cfg.iconVariant);
  const iconImg = document.getElementById('preview-app-icon-img');
  if (iconImg) {
    const targetSrc = variantMeta?.previewSrc || 'assets/icon-variants/variant-1.jpg';
    if (iconImg.getAttribute('src') !== targetSrc) iconImg.setAttribute('src', targetSrc);
    iconImg.style.opacity = '1';
  }

  const applyNowBtn = document.getElementById('apply-app-icon-now-btn');
  const statusEl = document.getElementById('app-icon-launcher-status');
  const bridge = typeof window !== 'undefined' ? window.AndroidWidget : null;
  let launcherStatus = null;
  if (bridge && typeof bridge.getActiveLauncherIconStatus === 'function') {
    try {
      launcherStatus = JSON.parse(bridge.getActiveLauncherIconStatus());
    } catch {
      launcherStatus = null;
    }
  }
  const hasNativeSwitcher = Boolean(bridge && typeof bridge.setAppIconVariant === 'function');
  if (applyNowBtn) {
    applyNowBtn.classList.toggle('hidden', !(hasNativeSwitcher && typeof bridge?.applyAppIconNow === 'function'));
  }
  if (statusEl) {
    const chosenLabel = variantMeta?.label || `Variante ${cfg.iconVariant}`;
    if (!hasNativeSwitcher) {
      statusEl.textContent = `Vorschau: ${chosenLabel} (Launcher-Icon-Wechsel in der Android-App)`;
    } else if (launcherStatus?.pending) {
      statusEl.textContent = `Vorgemerkt: ${chosenLabel} — tippe „App-Icon jetzt übernehmen“ oder verlasse die App (falls Startbildschirm-Verknüpfung alt bleibt, einmal neu platzieren)`;
    } else if (launcherStatus && Number.isFinite(launcherStatus.activeVariant)) {
      const activeLabel = entitlementService.getAppIconVariantMeta(launcherStatus.activeVariant)?.label || chosenLabel;
      statusEl.textContent = `Im Launcher aktiv: ${activeLabel} (One UI: Verknüpfung auf Startbildschirm ggf. einmal neu aus App-Übersicht ziehen)`;
    } else {
      statusEl.textContent = `Ausgewählt: ${chosenLabel} — wechselt beim Verlassen der App`;
    }
  }

  const largePreview = document.getElementById('preview-large-widget');
  const streakPreview = document.getElementById('preview-streak-widget');
  if (largePreview) largePreview.style.background = buildPreviewGlassGradient(cfg.large, false);
  if (streakPreview) streakPreview.style.background = buildPreviewGlassGradient(cfg.small, !cfg.small.flameSwap);

  const flamePreview = document.getElementById('preview-streak-flame');
  if (flamePreview) {
    flamePreview.style.fill = cfg.small.flameSwap ? '#111111' : '#F59E0B';
  }
  const swapBtn = document.getElementById('toggle-small-flame-swap-btn');
  if (swapBtn) {
    swapBtn.textContent = cfg.small.flameSwap
      ? 'Getauscht: Schwarz (aktiv) / Bernstein (aus)'
      : 'Standard: Bernstein (aktiv) / Schwarz (aus)';
  }
}

function applyWidgetAppearanceChange(patch = {}, { pushAndroid = true, target = null } = {}) {
  const current = getWidgetAppearance();
  const next = {
    iconVariant: patch.iconVariant !== undefined ? patch.iconVariant : current.iconVariant,
    iconOpacity: patch.iconOpacity !== undefined ? patch.iconOpacity : current.iconOpacity,
    large: { ...current.large },
    small: { ...current.small },
  };
  const tgt = target || activeWidgetGlassTarget;
  if (patch.opacity !== undefined) next[tgt].opacity = patch.opacity;
  if (patch.whiteAlpha !== undefined) next[tgt].whiteAlpha = patch.whiteAlpha;
  if (patch.blackAlpha !== undefined) next[tgt].blackAlpha = patch.blackAlpha;
  if (patch.flameSwap !== undefined) next.small.flameSwap = Boolean(patch.flameSwap);
  if (patch.large) next.large = { ...next.large, ...patch.large };
  if (patch.small) next.small = { ...next.small, ...patch.small };

  state.settings.widgetAppearance = next;
  const normalized = getWidgetAppearance();
  state.settings.widgetAppearance = normalized;
  persistState();
  renderWidgetGlassSettingsUi();

  if (pushAndroid && typeof window !== 'undefined' && window.AndroidWidget) {
    try {
      if (typeof window.AndroidWidget.updateWidgetAppearanceSplit === 'function') {
        window.AndroidWidget.updateWidgetAppearanceSplit(
          normalized.large.opacity,
          normalized.large.whiteAlpha,
          normalized.large.blackAlpha,
          normalized.small.opacity,
          normalized.small.whiteAlpha,
          normalized.small.blackAlpha,
          normalized.iconVariant,
          normalized.iconOpacity
        );
      } else if (typeof window.AndroidWidget.updateWidgetAppearance === 'function') {
        window.AndroidWidget.updateWidgetAppearance(
          normalized.large.opacity,
          normalized.large.whiteAlpha,
          normalized.large.blackAlpha,
          normalized.iconVariant,
          normalized.iconOpacity
        );
      }
      if (patch.iconVariant !== undefined && typeof window.AndroidWidget.setAppIconVariant === 'function') {
        window.AndroidWidget.setAppIconVariant(normalized.iconVariant);
      }
      if (typeof window.AndroidWidget.setSmallWidgetFlameSwap === 'function') {
        window.AndroidWidget.setSmallWidgetFlameSwap(Boolean(normalized.small.flameSwap));
      }
    } catch {
      // ignore bridge errors in browser mode
    }
    if (patch.iconVariant !== undefined) {
      renderWidgetGlassSettingsUi();
    }
  }
}

function saveSettingsFromModal({ silent = false } = {}) {
  const prevGemini = state.settings.geminiApiKey || '';
  state.settings.geminiApiKey = normalizeApiKey(document.getElementById('key-gemini')?.value || '');
  const aiVoiceVal = document.getElementById('setting-ai-voice')?.value;
  if (aiVoiceVal) setSelectedVoiceId(aiVoiceVal);
  state.settings.googleTtsApiKey = normalizeApiKey(document.getElementById('key-google-tts')?.value || '');
  state.settings.openaiApiKey = normalizeApiKey(document.getElementById('key-openai')?.value || '');
  state.settings.anthropicApiKey = normalizeApiKey(document.getElementById('key-anthropic')?.value || '');
  state.settings.elevenlabsApiKey = normalizeApiKey(document.getElementById('key-elevenlabs')?.value || '');
  const resetPassVal = document.getElementById('setting-reset-passcode')?.value;
  if (resetPassVal !== undefined) state.settings.resetPasscode = String(resetPassVal || '').trim();
  if (prevGemini !== state.settings.geminiApiKey) {
    clearCachedGeminiSurface(state.settings.geminiApiKey);
    ui._shownCloudTtsFallbackHint = false;
  }
  const goalInputVal = document.getElementById('setting-daily-goal')?.value;
  if (goalInputVal !== undefined && goalInputVal !== '') {
    applyDailyGoalChange(goalInputVal, { rebuildDeck: true, silent: true });
  }
  state.settings.simulateFailure = document.getElementById('setting-simulate').value;
  state.settings.speechLang = document.getElementById('setting-speech-lang').value;
  state.settings.speechRate = Number(document.getElementById('setting-speech-rate').value) || 0.95;
  state.settings.preferredVoiceName = document.getElementById('setting-voice-name')?.value || '';
  state.settings.ttsRouting = {
    vocab: document.getElementById('setting-tts-vocab')?.value || 'ai',
    examples: document.getElementById('setting-tts-examples')?.value || 'ai',
    podcast: document.getElementById('setting-tts-podcast')?.value || 'ai',
    reader: document.getElementById('setting-tts-reader')?.value || 'standard',
  };
  const einkHwEl = document.getElementById('setting-eink-handwriting');
  if (einkHwEl) state.settings.einkHandwriting = !!einkHwEl.checked;
  state.settings.autoLoadImage = document.getElementById('setting-autoload-img').checked;
  state.settings.autoSpeak = document.getElementById('setting-autospeak').checked;
  persistState();
  if (!silent) renderAll();
}

async function runFallbackDiagnostics() {
  saveSettingsFromModal();
  const out = document.getElementById('fallback-test-output');
  out.classList.remove('hidden');
  out.textContent = 'Starte künstlichen Fallback-Test für Bild, Text & Audio…';

  const sampleWord = getAllVocab()[0];

  const simSettings = {
    ...state.settings,
    simulateFailure:
      state.settings.simulateFailure === 'none'
        ? 'all_offline'
        : state.settings.simulateFailure,
  };

  const [imgRes, textRes, ttsRes] = await Promise.all([
    routeImage(sampleWord, simSettings),
    routeMnemonicExplanation(sampleWord, simSettings),
    routeTTS(sampleWord.word, simSettings),
  ]);

  // Zeige das Ergebnis direkt im Status-Badge
  updateRouterStatus(imgRes.badge, imgRes.stage, [
    `[Test-Modus: ${simSettings.simulateFailure}]`,
    ...imgRes.trace,
    ...textRes.trace,
    ...ttsRes.trace,
  ]);

  out.textContent = [
    `Fallback-Test für "${sampleWord.word}" (Modus: ${simSettings.simulateFailure})`,
    '',
    `[Bild-Kette] → ${imgRes.badge} (Stufe ${imgRes.stage})`,
    ...imgRes.trace.map((t) => `   • ${t}`),
    '',
    `[Text-Kette] → ${textRes.badge} (Stufe ${textRes.stage})`,
    ...textRes.trace.map((t) => `   • ${t}`),
    '',
    `[Audio-Kette] → ${ttsRes.badge} (Stufe ${ttsRes.stage})`,
    ...ttsRes.trace.map((t) => `   • ${t}`),
  ].join('\n');
}

// ============================================================================
// STATS DASHBOARD MODAL
// ============================================================================

function openStatsModal() {
  const modal = document.getElementById('stats-modal');
  const body = document.getElementById('stats-modal-body');
  const subtitle = document.getElementById('stats-modal-subtitle');
  if (!modal || !body) return;

  const vocab = getAllVocab();
  const total = vocab.length;
  let mastered = 0;
  let learning = 0;
  let hard = 0;
  let falseFriends = 0;
  let falseFriendsMastered = 0;

  const byLevel = Object.fromEntries(CEFR_LEVELS.map((l) => [l, { total: 0, mastered: 0, learning: 0 }]));
  const posOrder = ['Nomen', 'Verb', 'Adjektiv', 'Adverb'];
  const byPos = Object.fromEntries(posOrder.map((p) => [p, { total: 0, mastered: 0 }]));

  let activeCount = 0;
  let passiveKnownCount = 0;

  for (const w of vocab) {
    const entry = state.progress[w.id];
    const st = entry?.status || 'new';
    const isMastered = st === 'mastered';
    const isLearning = st === 'learning';
    if (isMastered) mastered++;
    else if (isLearning) learning++;
    if ((entry?.timesAgain || 0) > 0 && !isMastered) hard++;
    if (entry?.vocabScope === 'active') activeCount++;
    else if (isMastered || isLearning) passiveKnownCount++;

    const mn = (state.customMnemonics?.[w.id] || w.mnemonic || '').toLowerCase();
    if (mn.includes('falscher freund')) {
      falseFriends++;
      if (isMastered) falseFriendsMastered++;
    }

    if (byLevel[w.level]) {
      byLevel[w.level].total++;
      if (isMastered) byLevel[w.level].mastered++;
      else if (isLearning) byLevel[w.level].learning++;
    }
    if (!byPos[w.pos]) byPos[w.pos] = { total: 0, mastered: 0 };
    byPos[w.pos].total++;
    if (isMastered) byPos[w.pos].mastered++;
  }

  const pct = total ? Math.round((mastered / total) * 100) : 0;
  const cachedImgs = Object.keys(state.imageCache || {}).length;
  const customMnCount = Object.keys(state.customMnemonics || {}).length;
  const today = getTodayKey();
  const dailyGoal = clampDailyGoal(state.settings.dailyLimit);
  const reviewedToday = state.streak?.todayDate === today ? state.streak.reviewedToday || 0 : 0;

  // 7-Tage FSRS-6 Wiederholungs-Vorschau (Heute inkl. überfällig + nächste 6 Tage)
  const forecast = [];
  const baseDate = new Date();
  baseDate.setHours(0, 0, 0, 0);
  const weekdayShort = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  for (let offset = 0; offset < 7; offset++) {
    const d = new Date(baseDate.getTime() + offset * 86400000);
    const key = d.toISOString().slice(0, 10);
    forecast.push({
      offset,
      key,
      label: offset === 0 ? 'Heute' : offset === 1 ? 'Morgen' : weekdayShort[d.getDay()],
      count: 0,
    });
  }
  const forecastMap = new Map(forecast.map((f) => [f.key, f]));
  for (const w of vocab) {
    const entry = state.progress[w.id];
    if (entry?.status === 'learning' && entry?.nextDueAt) {
      if (entry.nextDueAt <= today) {
        forecast[0].count++;
      } else if (forecastMap.has(entry.nextDueAt)) {
        forecastMap.get(entry.nextDueAt).count++;
      }
    }
  }
  const maxForecast = Math.max(1, ...forecast.map((f) => f.count));

  if (subtitle) {
    subtitle.textContent = `${total} Vokabeln im Bestand · ${mastered} gekonnt (${pct}%) · ${activeCount} Aktiv · ${passiveKnownCount} Passiv`;
  }

  body.innerHTML = `
    <div class="stats-kpi-grid">
      <div class="stats-kpi-card">
        <strong>${mastered} <span style="font-size:0.82rem;color:var(--emerald)">(${pct}%)</span></strong>
        <small>Gekonnt</small>
      </div>
      <div class="stats-kpi-card">
        <strong>${activeCount} / ${passiveKnownCount}</strong>
        <small>Aktiv vs. Passiv</small>
      </div>
      <div class="stats-kpi-card">
        <strong>${state.streak?.count || 0} ${(state.streak?.count || 0) === 1 ? 'Tag' : 'Tage'}</strong>
        <small>Heute: ${reviewedToday}/${dailyGoal} · ${learning} am Lernen</small>
      </div>
      <div class="stats-kpi-card">
        <strong>${falseFriendsMastered}/${falseFriends}</strong>
        <small>Falsche Freunde</small>
      </div>
    </div>

    <div class="settings-section">
      <h3>7-Tage FSRS-6 Wiederholungs-Vorschau</h3>
      <div class="sm2-forecast-grid" id="sm2-forecast-grid">
        ${forecast
          .map((f) => {
            const hPct = f.count > 0 ? Math.max(14, Math.round((f.count / maxForecast) * 100)) : 4;
            const isToday = f.offset === 0;
            const canLaunch = isToday && f.count > 0;
            return `
              <button
                type="button"
                class="sm2-forecast-col ${canLaunch ? 'clickable' : ''}"
                ${canLaunch ? 'data-launch-due-today="1"' : 'disabled'}
                title="${f.label} (${f.key}): ${f.count} fällige Karte(n)${canLaunch ? ' — Klicken zum sofort Üben!' : ''}"
              >
                <span class="sm2-forecast-val">${f.count}</span>
                <div class="sm2-forecast-bar-wrap">
                  <div class="sm2-forecast-bar-fill ${isToday && f.count > 0 ? 'due-today' : ''}" style="height:${hPct}%"></div>
                </div>
                <span class="sm2-forecast-day">${escapeHtml(f.label)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>

    <div class="settings-section">
      <h3>Fortschritt nach CEFR-Level (Klick → Wortliste)</h3>
      <div class="stats-breakdown-list">
        ${CEFR_LEVELS.map((lvl) => {
          const d = byLevel[lvl];
          const p = d.total ? Math.round((d.mastered / d.total) * 100) : 0;
          return `
            <button type="button" class="stats-row-btn" data-jump-level="${lvl}">
              <div class="stats-row-top">
                <span><span class="cefr-badge level-${lvl}">${lvl}</span> · ${d.mastered} / ${d.total} gemeistert${d.learning ? ` · ${d.learning} am Lernen` : ''}</span>
                <span class="muted">${p}%</span>
              </div>
              <div class="stats-row-bar"><div class="stats-row-fill" style="width:${p}%"></div></div>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <div class="settings-section">
      <h3>Wortarten-Verteilung (Klick → Wortliste)</h3>
      <div class="stats-breakdown-list">
        ${Object.entries(byPos)
          .filter(([, d]) => d.total > 0)
          .map(([pos, d]) => {
            const p = d.total ? Math.round((d.mastered / d.total) * 100) : 0;
            return `
              <button type="button" class="stats-row-btn" data-jump-pos="${escapeHtml(pos)}">
                <div class="stats-row-top">
                  <span>${escapeHtml(pos)} · ${d.mastered} / ${d.total} gemeistert</span>
                  <span class="muted">${p}%</span>
                </div>
                <div class="stats-row-bar"><div class="stats-row-fill pos-fill" style="width:${p}%"></div></div>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>

    <p class="muted" style="font-size:0.76rem;margin:0;">
      Lokal gespeichert: ${cachedImgs} Merkbilder im Cache · ${customMnCount} eigene Eselsbrücken · ${state.customWords.length} eigene Vokabeln
    </p>
  `;

  body.querySelector('[data-launch-due-today]')?.addEventListener('click', () => {
    modal.classList.add('hidden');
    ui.activeTab = 'daily';
    document.getElementById('practice-due-btn')?.click();
  });

  body.querySelectorAll('[data-jump-level]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeTab = 'manager';
      ui.managerLevel = btn.dataset.jumpLevel;
      ui.managerPos = 'ALL';
      ui.managerStatus = 'all';
      ui.managerQuery = '';
      ui.managerVisibleCount = 40;
      document.getElementById('manager-search').value = '';
      document.getElementById('manager-level-select').value = ui.managerLevel;
      document.getElementById('manager-pos-select').value = 'ALL';
      modal.classList.add('hidden');
      renderAll();
    });
  });

  body.querySelectorAll('[data-jump-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeTab = 'manager';
      ui.managerPos = btn.dataset.jumpPos;
      ui.managerLevel = 'ALL';
      ui.managerStatus = 'all';
      ui.managerQuery = '';
      ui.managerVisibleCount = 40;
      document.getElementById('manager-search').value = '';
      document.getElementById('manager-level-select').value = 'ALL';
      document.getElementById('manager-pos-select').value = ui.managerPos;
      modal.classList.add('hidden');
      renderAll();
    });
  });

  modal.classList.remove('hidden');
}

// ============================================================================
// TAB 3: UNENDLICH TIEFE AKKORDEON-ORDNERSTRUKTUR + VOLLER EDITOR + LIVE-JSON
// ============================================================================

function renderFolders() {
  const stage = document.getElementById('folder-tree-stage');
  if (!stage) return;
  const folders = getAllFolders();
  const rootId = getRootFolderId(folders);
  if (!ui.activeFolderId || !getFolderById(folders, ui.activeFolderId)) {
    ui.activeFolderId = findDeepestFolderId(folders) || rootId;
  }

  renderRecursiveFolderTree({
    container: stage,
    folders,
    activeFolderId: ui.activeFolderId,
    vocabList: getAllVocab(),
    progress: state.progress,
    searchQuery: ui.folderSearchQuery || '',
    callbacks: {
      onToggleFolder: (folderId) => {
        const cur = getFolderById(folders, folderId);
        if (!cur) return;
        // Echtes Auto-Collapse-Akkordeon: Klick auf bereits aktiven Ordner klappt auf Elternordner ein;
        // Klick auf jeden anderen (z. B. Geschwister-)Ordner öffnet nur dessen Pfad und klappt alle Geschwister + Unterbäume ein!
        if (ui.activeFolderId === folderId && cur.parentId) {
          ui.activeFolderId = cur.parentId;
        } else {
          ui.activeFolderId = folderId;
        }
        renderFolders();
      },
      onSelectFolder: (folderId) => {
        ui.activeFolderId = folderId;
        renderFolders();
      },
      onTrainFolderDaily: (folderId) => {
        state.settings.dailyFolderId = folderId;
        state.settings.selectedLevels = [...CEFR_LEVELS];
        ensureDailyDeck(true);
        persistState();
        switchToTab('daily-classic');
        showToast(`Tagesdeck für „${getFolderById(folders, folderId)?.name || 'Ordner'}“ gestartet`);
      },
      onTrainFolderTriage: (folderId) => {
        ui.triageFolderId = folderId;
        ui.triageLevels = [...CEFR_LEVELS];
        switchToTab('triage');
        showToast(`Schnell-Sortierung für „${getFolderById(folders, folderId)?.name || 'Ordner'}“ gestartet`);
      },
      onCreateSubfolder: (parentId) => openFolderActionModal('create', parentId),
      onCreateWordInFolder: (folderId) => openVocabEditor(null, folderId),
      onExportFolder: (folderId) => {
        const target = getFolderById(folders, folderId);
        const subtreeIds = getDescendantIds(folders, folderId);
        const subtreeFolders = folders.filter((f) => subtreeIds.has(f.id));
        const subtreeWords = getAllVocab().filter((w) => subtreeIds.has(resolveWordFolderId(w, folders)));
        const payload = {
          exportedAt: new Date().toISOString(),
          folderPath: getFolderPathLabel(folders, folderId),
          rootFolderId: folderId,
          folders: subtreeFolders,
          wordCount: subtreeWords.length,
          words: subtreeWords.map((w) => ({
            ...w,
            progress: state.progress[w.id] || null,
          })),
        };
        const slug = (target?.name || folderId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `oxford5000-ordner-${slug || 'export'}-${subtreeWords.length}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast(`⬇ Ordner „${target?.name || folderId}“ (${subtreeWords.length} Vokabeln) als JSON exportiert`);
      },
      onRenameFolder: (folderId) => openFolderActionModal('rename', folderId),
      onMoveFolder: (folderId) => openFolderActionModal('move', folderId),
      onDeleteFolder: (folderId) => {
        const curFolders = getAllFolders();
        const curRootId = getRootFolderId(curFolders);
        if (folderId === curRootId) return;
        const target = getFolderById(curFolders, folderId);
        if (!target) return;
        const fallbackParent = target.parentId || curRootId;
        // Unterordner & manuell zugewiesene Wörter sicher eine Ebene nach oben verschieben
        for (const f of curFolders) {
          if (f.parentId === folderId) {
            const customMatch = (state.customFolders || []).find((cf) => cf.id === f.id);
            if (customMatch) {
              customMatch.parentId = fallbackParent;
            } else {
              if (!state.folderOverrides) state.folderOverrides = {};
              state.folderOverrides[f.id] = {
                ...(state.folderOverrides[f.id] || {}),
                parentId: fallbackParent,
              };
            }
          }
        }
        for (const [wid, ov] of Object.entries(state.wordOverrides || {})) {
          if (ov?.folderId === folderId) ov.folderId = fallbackParent;
        }
        for (const cw of state.customWords || []) {
          if (cw.folderId === folderId) cw.folderId = fallbackParent;
        }
        // Falls Basis-Wörter explizit in diesem gelöschten Ordner lagen, auf Elternordner umhängen
        for (const bw of baseVocab) {
          if (bw.folderId === folderId && !state.wordOverrides?.[bw.id]?.folderId) {
            if (!state.wordOverrides) state.wordOverrides = {};
            state.wordOverrides[bw.id] = {
              ...(state.wordOverrides[bw.id] || {}),
              folderId: fallbackParent,
            };
          }
        }
        state.customFolders = (state.customFolders || []).filter((f) => f.id !== folderId);
        if (baseFolders.some((bf) => bf.id === folderId)) {
          if (!Array.isArray(state.deletedFolderIds)) state.deletedFolderIds = [];
          if (!state.deletedFolderIds.includes(folderId)) state.deletedFolderIds.push(folderId);
        }
        if (state.folderOverrides?.[folderId]) delete state.folderOverrides[folderId];
        if (ui.activeFolderId === folderId) ui.activeFolderId = fallbackParent;
        if (state.settings.dailyFolderId === folderId) state.settings.dailyFolderId = 'ALL';
        persistState();
        renderAll();
        showToast(`Ordner „${target.name}“ gelöscht (Inhalte nach oben verschoben)`);
      },
      onSpeakWord: (word, lang) => handleSpeak(word, 'vocab', lang),
      onEditWord: (wordId) => openVocabEditor(wordId),
      onDropWordIntoFolder: (wordId, targetFolderId) => {
        if (!state.wordOverrides) state.wordOverrides = {};
        state.wordOverrides[wordId] = {
          ...(state.wordOverrides[wordId] || {}),
          folderId: targetFolderId,
        };
        const w = getVocabById(wordId);
        const f = getFolderById(getAllFolders(), targetFolderId);
        persistState();
        renderFolders();
        showToast(`„${w?.word || wordId}“ verschoben nach „${f?.name || targetFolderId}“`);
      },
    },
  });
}

function openFolderActionModal(mode, targetId) {
  const modal = document.getElementById('folder-action-modal');
  const titleEl = document.getElementById('folder-modal-title');
  const subEl = document.getElementById('folder-modal-subtitle');
  const nameWrap = document.getElementById('fm-name-wrap');
  const iconWrap = document.getElementById('fm-icon-wrap');
  const parentWrap = document.getElementById('fm-parent-wrap');
  const nameInp = document.getElementById('fm-name');
  const iconInp = document.getElementById('fm-icon');
  const parentSel = document.getElementById('fm-parent-select');
  const folders = getAllFolders();
  const target = getFolderById(folders, targetId);

  document.getElementById('fm-mode').value = mode;
  document.getElementById('fm-target-id').value = targetId;

  if (mode === 'create') {
    titleEl.textContent = 'Neuen Unterordner erstellen';
    subEl.textContent = `Wird angelegt unter: ${getFolderPathLabel(folders, targetId)}`;
    nameWrap.classList.remove('hidden');
    iconWrap.classList.remove('hidden');
    parentWrap.classList.add('hidden');
    nameInp.value = '';
    iconInp.value = '📁';
  } else if (mode === 'rename') {
    titleEl.textContent = 'Ordner umbenennen';
    subEl.textContent = getFolderPathLabel(folders, targetId);
    nameWrap.classList.remove('hidden');
    iconWrap.classList.remove('hidden');
    parentWrap.classList.add('hidden');
    nameInp.value = target?.name || '';
    iconInp.value = target?.icon || '📁';
  } else if (mode === 'move') {
    titleEl.textContent = '⇄ Ordner verschieben';
    subEl.textContent = `Verschiebe „${target?.name || ''}“ in einen neuen Elternordner`;
    nameWrap.classList.add('hidden');
    iconWrap.classList.add('hidden');
    parentWrap.classList.remove('hidden');
    const opts = buildFolderOptions(folders).filter((o) =>
      canMoveFolder(folders, targetId, o.id)
    );
    parentSel.innerHTML = opts
      .map(
        (o) =>
          `<option value="${escapeHtml(o.id)}" ${o.id === target?.parentId ? 'selected' : ''}>${escapeHtml(
            o.indentLabel
          )}</option>`
      )
      .join('');
  }

  modal.classList.remove('hidden');
  if (mode !== 'move') nameInp.focus();
}

function openVocabEditor(wordId = null, presetFolderId = null) {
  const modal = document.getElementById('vocab-editor-modal');
  const existing = wordId ? getVocabById(wordId) : null;
  const entry = existing ? state.progress[existing.id] : null;
  const folders = getAllFolders();
  const targetLang = normalizeLangCode(existing?.language || getPrimaryLearningLang(), getPrimaryLearningLang());
  populateLanguageSelects(targetLang);

  document.getElementById('vocab-editor-title').textContent = existing
    ? `Vokabel bearbeiten: ${existing.word}`
    : 'Neue Vokabel anlegen (Manuell & KI-Co-Pilot)';
  document.getElementById('ed-word-id').value = existing?.id || '';
  document.getElementById('ed-word').value = existing?.word || '';
  document.getElementById('ed-phonetic').value = existing?.phonetic || '';
  const edLangEl = document.getElementById('ed-lang');
  if (edLangEl) edLangEl.value = targetLang;
  document.getElementById('ed-pos').value = existing?.pos || 'Verb';
  document.getElementById('ed-level').value = existing?.level || 'B2';
  document.getElementById('ed-translation').value = existing?.translation || '';
  document.getElementById('ed-status').value = entry?.status || 'new';
  document.getElementById('ed-scope').value = entry?.vocabScope || 'passive';
  document.getElementById('ed-example').value = existing?.example || '';
  document.getElementById('ed-mnemonic').value =
    (existing && state.customMnemonics?.[existing.id]) || existing?.mnemonic || '';
  document.getElementById('ed-image-prompt').value = existing?.imagePrompt || '';
  document.getElementById('ed-custom-img-url').value = existing?.customImageUrl || '';
  document.getElementById('ed-custom-svg').value = '';
  document.getElementById('ed-img-file').value = '';

  const folderSel = document.getElementById('ed-folder');
  const targetFolder = existing?.folderId || presetFolderId || ui.activeFolderId || getRootFolderId(folders);
  folderSel.innerHTML = buildFolderOptions(folders)
    .map(
      (o) =>
        `<option value="${escapeHtml(o.id)}" ${o.id === targetFolder ? 'selected' : ''}>${escapeHtml(
          o.indentLabel
        )}</option>`
    )
    .join('');

  const previewEl = document.getElementById('ed-img-preview');
  const previewUrl = existing?.customImageUrl || (existing && state.imageCache[existing.id]?.url) || '';
  if (previewUrl) {
    previewEl.innerHTML = `<img src="${escapeHtml(previewUrl)}" alt="Vorschau" />`;
    previewEl.classList.remove('hidden');
  } else {
    previewEl.innerHTML = '';
    previewEl.classList.add('hidden');
  }

  const logBox = document.getElementById('ed-review-log-box');
  const logs = Array.isArray(entry?.reviewLog) ? entry.reviewLog : [];
  if (logs.length > 0) {
    logBox.classList.remove('hidden');
    logBox.innerHTML = `<strong>Spaced-Repetition-Verlauf (${logs.length} Abfragen):</strong><br />${logs
      .slice(-6)
      .reverse()
      .map(
        (r) =>
          `${r.outcome === 'fail' ? 'Nochmal' : r.outcome === 'perfect' ? 'Abgehakt' : 'OK'} · ${formatShortTimestamp(
            r.at
          )} (${escapeHtml(r.mode || 'card')})`
      )
      .join(' &nbsp;|&nbsp; ')}`;
  } else {
    logBox.classList.add('hidden');
    logBox.innerHTML = '';
  }

  document.getElementById('ed-delete-word-btn').classList.toggle('hidden', !existing);
  modal.classList.remove('hidden');
  document.getElementById('ed-word').focus();
}

function openJsonEditor() {
  const modal = document.getElementById('json-editor-modal');
  const ta = document.getElementById('json-editor-textarea');
  const statusEl = document.getElementById('json-status-msg');
  const mergedFolders = getAllFolders();
  const snapshot = {
    meta: {
      app: 'Oxford 5000 Transparent Trainer',
      architecture: 'Hardcoded Engine + Softcoded JSON (data/folders.json & data/vocab.json) + localStorage ID-Merge',
      exportedAt: new Date().toISOString(),
      baseFolderCount: baseFolders.length,
      baseVocabCount: baseVocab.length,
      totalMergedFolders: mergedFolders.length,
      totalMergedVocab: getAllVocab().length,
    },
    folders: mergedFolders,
    customFolders: state.customFolders || [],
    folderOverrides: state.folderOverrides || {},
    deletedFolderIds: state.deletedFolderIds || [],
    customWords: state.customWords || [],
    wordOverrides: state.wordOverrides || {},
    deletedWordIds: state.deletedWordIds || [],
    customMnemonics: state.customMnemonics || {},
    progress: state.progress || {},
    streak: state.streak || {},
    antiShelfHelp: antiShelfHelpController.getSnapshot(),
    dopamineFeed: dopamineFeedController.getSnapshot(),
    settings: {
      ...state.settings,
      // Sensible Keys im Editor-Vorschau-Text nicht versehentlich preisgeben, außer sie sind leer
      geminiApiKey: state.settings.geminiApiKey ? '***SAVED***' : '',
      googleTtsApiKey: state.settings.googleTtsApiKey ? '***SAVED***' : '',
      openaiApiKey: state.settings.openaiApiKey ? '***SAVED***' : '',
      anthropicApiKey: state.settings.anthropicApiKey ? '***SAVED***' : '',
      elevenlabsApiKey: state.settings.elevenlabsApiKey ? '***SAVED***' : '',
    },
  };
  ta.value = JSON.stringify(snapshot, null, 2);
  if (statusEl) {
    statusEl.textContent = `✓ Gültiges JSON · ${mergedFolders.length} Ordner (${baseFolders.length} Softcode) · ${Object.keys(state.progress || {}).length} Lernstände`;
  }
  modal.classList.remove('hidden');
}

// ============================================================================
// RENDER ALL & EVENT WIRING
// ============================================================================

const abiturController = createAbiturController({
  getSettings: () => state.settings,
  getVocabStats: () => {
    const vocab = getAllVocab();
    const remainingAll = vocab.filter((w) => state.progress[w.id]?.status !== 'mastered').length;
    const remainingB2C1 = vocab.filter(
      (w) => (w.level === 'B2' || w.level === 'C1') && state.progress[w.id]?.status !== 'mastered'
    ).length;
    const today = getTodayKey();
    const reviewedToday = state.streak?.todayDate === today ? state.streak.reviewedToday || 0 : 0;
    const todayStart = new Date(`${today}T00:00:00`).getTime();
    const triagedToday = (Array.isArray(state.recentTriage) ? state.recentTriage : []).filter(
      (x) => (x.at || 0) >= todayStart
    ).length;
    return {
      remainingAll,
      remainingB2C1,
      reviewedToday,
      triagedToday,
      dailyLimit: clampDailyGoal(state.settings.dailyLimit),
    };
  },
  applyStudyPlan: ({ dailyLimit, levels }) => {
    state.settings.dailyLimit = clampDailyGoal(Number(dailyLimit) || 25);
    state.settings.selectedLevels = levels?.length ? levels : ['B2', 'C1'];
    ui.triageLevels = [...state.settings.selectedLevels];
    dailyLoopController?.setDailyCap?.(state.settings.dailyLimit);
    ensureDailyDeck(true);
    persistState();
    renderAll();
    showToast(
      `Lernplan aktiv: ${state.settings.dailyLimit} Vokabeln/Tag (${state.settings.selectedLevels.join('/')})`
    );
  },
  getVocabLookup: () => {
    const map = new Map();
    for (const w of getAllVocab()) {
      if (w.level === 'B2' || w.level === 'C1') {
        map.set(w.word.toLowerCase(), w);
      }
    }
    return map;
  },
  queueVocabWord: (vocabWord) => {
    const prev = state.progress[vocabWord.id];
    state.progress[vocabWord.id] = {
      ...(prev || { repetitions: 0, interval: 0, easeFactor: 2.5, timesSeen: 0 }),
      status: 'learning',
      lastReviewed: new Date().toISOString(),
    };
    if (state.dailyDeck && Array.isArray(state.dailyDeck.queue)) {
      if (!state.dailyDeck.queue.includes(vocabWord.id)) {
        state.dailyDeck.queue.unshift(vocabWord.id);
        state.dailyDeck.totalInitial =
          (state.dailyDeck.completedIds?.length || 0) + state.dailyDeck.queue.length;
      }
    }
    persistState();
    renderHeaderStats();
    showToast(`„${vocabWord.word}“ (${vocabWord.level}) ins Tages-Deck aufgenommen!`);
  },
  updateRouterStatus,
  showToast,
  onMediationText: (text, sourceId) => {
    void grammarTrackerController
      .analyzeAndTrack(text, { sourceId })
      .then((res) => {
        if (res) {
          learnerProfileController.refresh();
          renderAll();
        }
      })
      .catch(() => {});
  },
});

const antiShelfHelpController = createAntiShelfHelpController({
  getAllVocab,
  getSettings: () => state.settings,
  updateRouterStatus,
  showToast,
  onStatsChanged: () => renderHeaderStats(),
});

const dopamineFeedController = createDopamineFeedController({
  getAllVocab,
  getUserProgress: () => state.progress || {},
  getSettings: () => state.settings,
  updateRouterStatus,
  showToast,
});

function collectUnifiedBackupSnapshot() {
  let abiturProgress = null;
  try {
    const rawAbi = localStorage.getItem('oxford5000_abitur_progress_v1');
    if (rawAbi) abiturProgress = JSON.parse(rawAbi);
  } catch {
    // ignore
  }
  return {
    schemaVersion: 3,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    progress: state.progress,
    customWords: state.customWords,
    customMnemonics: state.customMnemonics || {},
    recentTriage: state.recentTriage || [],
    streak: state.streak,
    abiturProgress,
    antiShelfHelp: antiShelfHelpController.getSnapshot(),
    dopamineFeed: dopamineFeedController.getSnapshot(),
    dailyLoop: dailyLoopController.getSnapshot(),
    bookReader: bookReaderController.getSnapshot(),
    vocabCalendar: vocabCalendarController.getSnapshot(),
  };
}

function applyUnifiedBackupSnapshot(parsed, sourceLabel = 'Backup') {
  if (!parsed || typeof parsed !== 'object') return;
  if (parsed.progress && typeof parsed.progress === 'object') {
    state.progress = { ...state.progress, ...parsed.progress };
  }
  if (Array.isArray(parsed.customWords)) {
    const ids = new Set(state.customWords.map((w) => w.id));
    for (const cw of parsed.customWords) {
      if (cw?.id && !ids.has(cw.id)) state.customWords.push(cw);
    }
  }
  if (parsed.customMnemonics && typeof parsed.customMnemonics === 'object') {
    state.customMnemonics = {
      ...(state.customMnemonics || {}),
      ...parsed.customMnemonics,
    };
  }
  if (Array.isArray(parsed.recentTriage)) {
    state.recentTriage = parsed.recentTriage;
  }
  if (parsed.streak) state.streak = parsed.streak;
  if (parsed.abiturProgress && typeof parsed.abiturProgress === 'object') {
    localStorage.setItem('oxford5000_abitur_progress_v1', JSON.stringify(parsed.abiturProgress));
    abiturController.reloadFromStorage();
  }
  if (parsed.antiShelfHelp && typeof parsed.antiShelfHelp === 'object') {
    antiShelfHelpController.loadSnapshot(parsed.antiShelfHelp);
  }
  if (parsed.dopamineFeed && typeof parsed.dopamineFeed === 'object') {
    dopamineFeedController.loadSnapshot(parsed.dopamineFeed);
  }
  if (parsed.dailyLoop && typeof parsed.dailyLoop === 'object') {
    dailyLoopController.loadSnapshot(parsed.dailyLoop);
  }
  if (parsed.bookReader && typeof parsed.bookReader === 'object') {
    bookReaderController.loadSnapshot(parsed.bookReader);
  }
  if (parsed.vocabCalendar && typeof parsed.vocabCalendar === 'object') {
    vocabCalendarController.loadSnapshot(parsed.vocabCalendar);
  }
  if (typeof fsrsOptimizerController !== 'undefined') {
    fsrsOptimizerController.init();
  }
  persistState();
  ensureDailyDeck(true);
  renderAll();
  dailyLoopController.syncSamsungWidget();
  updateRouterStatus('Lernstand erfolgreich wiederhergestellt', 1, [`Geladen aus ${sourceLabel}`]);
}

const backupSyncController = createBackupSyncController({
  collectFullSnapshot: collectUnifiedBackupSnapshot,
  applyFullSnapshot: applyUnifiedBackupSnapshot,
  hasMeaningfulLocalProgress: () => {
    const pCount = Object.keys(state.progress || {}).length;
    const loopCount = dailyLoopController.getStats().optedInCount;
    return pCount > 0 || loopCount > 0 || (state.customWords?.length || 0) > 0;
  },
  showToast,
  updateRouterStatus,
});

initQuickShareController({
  buildFullSnapshot: collectUnifiedBackupSnapshot,
  applyFullSnapshot: applyUnifiedBackupSnapshot,
  showToast,
});

const uxAssistantController = createUxAssistantController({
  getSettings: () => state.settings,
  collectFullSnapshot: collectUnifiedBackupSnapshot,
  applyFullSnapshot: applyUnifiedBackupSnapshot,
  saveLearningState: (opts) => backupSyncController.saveLearningState(opts),
  getLearningVocabContext: () => {
    const out = [];
    const seen = new Set();
    const pushItem = (v, tag = '') => {
      if (!v?.word || seen.has(v.id || v.word)) return;
      seen.add(v.id || v.word);
      out.push({
        id: v.id,
        word: v.word,
        translation: v.translation || '',
        language: normalizeLangCode(v.language || 'en'),
        level: v.level || '',
        tag,
      });
    };
    const deckIds = state.dailyDeck?.queue || [];
    for (const id of deckIds.slice(0, 15)) {
      const v = getVocabById(id);
      if (v) pushItem(v, state.dailyDeck?.mode === 'srs-review' ? 'SRS fällig' : 'Heutiges Deck');
    }
    if (typeof dailyLoopController !== 'undefined' && typeof dailyLoopController.getTodayLoopItems === 'function') {
      for (const item of dailyLoopController.getTodayLoopItems().slice(0, 15)) {
        pushItem(item, 'Tagesrunde');
      }
    }
    return out;
  },
  showToast,
});

const fsrsOptimizerController = createFsrsOptimizerController({
  schedulerService: defaultSchedulerService,
  getProgressMap: () => state.progress || {},
  getDailyLoopSrsMap: () =>
    typeof dailyLoopController !== 'undefined' ? dailyLoopController.getSnapshot()?.srsById || {} : {},
  onStateChange: () => {
    renderFsrsOptimizerSettingsUi();
  },
});

const dailyLoopController = createDailyLoopController({
  getAllVocab,
  getFrenchVocab,
  getSettings: () => state.settings,
  getActiveLanguages,
  getCustomLanguages,
  onSpeakWord: (text, lang, rate) => speakLanguageText(text, lang, rate),
  onStartPodcast: (items) => {
    vocabPodcastController.launchWithCustomItems(items);
    ui.activeTab = 'podcast';
    renderAll();
  },
  onGoToWordList: () => {
    ui.activeTab = 'manager';
    renderAll();
  },
  onAutoSaveBackup: (opts) => backupSyncController.saveLearningState(opts),
  showToast,
  getUnifiedStreak: getUnifiedStreakSnapshot,
  getWidgetDailyWords: getWidgetDailyWordsSnapshot,
  onCardReviewed: () => {
    bumpStreak();
    fsrsOptimizerController.notifyReviewRecorded();
    persistState();
  },
  onStateChanged: () => renderHeaderStats(),
});

const bookReaderController = createBookReaderController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress: () => state.progress || {},
  getSettings: () => state.settings,
  onAddWordToLoop: (card) => {
    dailyLoopController.addCustomWordToLoop({
      word: card.word,
      translation: card.translation,
      example: card.example || card.contextMeaning || '',
      language: card.language || 'en',
    });
  },
  onMarkMastered: (card) => {
    const existing = getVocabById(card.id) || getAllVocab().find((w) => w.word.toLowerCase() === String(card.word || '').toLowerCase());
    const targetId = existing?.id || card.id;
    state.progress[targetId] = {
      ...(state.progress[targetId] || { repetitions: 1, interval: 7, easeFactor: 2.5, timesSeen: 1 }),
      status: 'mastered',
      lastReviewed: new Date().toISOString(),
    };
    recordLearnedWordOnCalendar({
      id: targetId,
      word: card.word,
      translation: card.translation,
      language: card.language || 'en',
      source: 'book_mastered',
    });
    persistState();
    renderHeaderStats();
    showToast(`„${card.word}“ als gemeistert markiert`);
  },
  onContextChanged: (ctx) => uxAssistantController.setActiveLearningContext(ctx),
  showToast,
});

const vocabCalendarController = createVocabCalendarController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress: () => state.progress || {},
  getSettings: () => state.settings,
  getBookCards: () => bookReaderController.getAllBookCards(),
  getOptedInLoopIds: () => (dailyLoopController.getOptedInItems() || []).map((w) => w.id),
  onSpeakWord: (text, lang, rate) => speakLanguageText(text, lang, rate),
  onLaunchTwentyDeck: (items) => {
    const ids = (items || []).map((w) => w.id).filter(Boolean);
    if (ids.length) {
      dailyLoopController.bulkAddToLoop(ids);
      showToast(`Tagespaket (${ids.length} Wörter) in deine Tagesrunde geladen`);
      renderAll();
    }
  },
});

const grammarTrackerController = createGrammarTrackerController({
  getSettings: () => state.settings,
  router: { routeStructuredJson },
  getRules: () => grammarRules,
});

const learnerProfileController = createLearnerProfileController({
  getGrammarProfile: () => grammarTrackerController.getProfile(),
  getRules: () => grammarRules,
  getFsrsSignals: () => {
    const vocab = getAllVocab();
    let progressed = 0;
    let mastered = 0;
    for (const w of vocab) {
      const p = state.progress[w.id];
      if (!p) continue;
      progressed += 1;
      if (p.status === 'mastered') mastered += 1;
    }
    return {
      masteryRatio: progressed ? mastered / progressed : null,
      retention: defaultSchedulerService.getDeckRetention('default'),
      avgSessionMinutes: null,
    };
  },
});

const grammarDashboard = createGrammarDashboard({
  getProfile: () => grammarTrackerController.getProfile(),
  getRules: () => grammarTrackerController.getRules(),
  getTopPainPoints: (n) => grammarTrackerController.getTopPainPoints(n),
  onStartDrill: (rule) => {
    const focusPrompt = buildFocusDrillPrompt(rule);
    const profilePrompt = learnerProfileController.buildSystemPrompt();
    const startRes = uxAssistantController.startFocusedLiveDrill({
      systemText: `${profilePrompt}\n\n${focusPrompt}`,
      onEnd: async ({ transcript, durationMs }) => {
        try {
          if (transcript) {
            await grammarTrackerController.analyzeAndTrack(transcript, {
              sourceId: `live-drill:${rule?.id || 'unknown'}`,
            });
          }
          learnerProfileController.recordDrillSession({
            transcript: transcript || '',
            durationMs,
          });
        } finally {
          renderAll();
        }
      },
    });
    Promise.resolve(startRes).then((started) => {
      if (started !== false) {
        showToast(`Live-Drill „${rule?.name || rule?.id}“ gestartet — sprich los, der Coach hört zu.`);
      }
    });
  },
});

const examPlanController = createExamPlanController({
  getVocab: getAllVocab,
  getProgress: () => state.progress || {},
  getGrammarProfile: () => grammarTrackerController.getProfile(),
  getRules: () => grammarRules,
  getLearnerProfile: () => learnerProfileController.getProfile(),
  getGrammarHistory: () => grammarTrackerController.getHistory(),
  getStreak: getUnifiedStreakSnapshot,
  expandFolderIds: (ids) => {
    const folders = getAllFolders();
    const out = new Set();
    for (const id of ids || []) {
      out.add(id);
      const descendants = getDescendantIds(folders, id);
      if (descendants) for (const d of descendants) out.add(d);
    }
    return [...out];
  },
});

const examAutopilotUi = createExamAutopilotUi({
  controller: examPlanController,
  getFolders: getAllFolders,
  showToast,
  onStartEtappe: (snapshot) => {
    const ids = (snapshot?.etappe?.vocabIds || []).filter(Boolean);
    if (ids.length) dailyLoopController.bulkAddToLoop(ids, { enqueueToday: true });
    showToast(
      `Etappe gestartet — ${snapshot?.etappe?.totalMinutes || 0} Min., ${ids.length} Wörter für heute`
    );
    renderAll();
  },
  onEmergencySprint: () => {
    const sprint = examPlanController.getEmergencySprint();
    if (sprint?.vocabIds?.length) {
      dailyLoopController.bulkAddToLoop(sprint.vocabIds, { enqueueToday: true });
    }
    showToast('Flamme gerettet — 3-Minuten-Notfallmodus aktiv');
    renderAll();
  },
});

const oralExamController = createOralExamController({
  uxAssistant: uxAssistantController,
  routeStructuredJson,
  getSettings: () => state.settings,
  getExamLanguage: () => getPrimaryLearningLang(),
  showToast,
});

const wordUpgradeController = createWordUpgradeController({
  showToast,
  addVocabCard: ({ word, translation, level, pos, example }) => {
    const language = getPrimaryLearningLang();
    state.customWords.push({
      id: `custom-${language}-${Date.now()}`,
      language,
      word,
      phonetic: '',
      pos: pos || 'phrase',
      level: level || 'C1',
      translation,
      example: example || '',
      mnemonic: '',
      imagePrompt: '',
    });
    persistState();
    refreshCrossIndex();
    ensureDailyDeck(false);
    renderAll();
    showToast(`„${word}“ ins FSRS-Deck geschoben`);
  },
});

async function loadGrammarRules() {
  try {
    const res = await fetch(`./grammar-rules.json?v=${Date.now()}`);
    if (res && res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) grammarRules = data;
    }
  } catch {
    /* Grammatik-Regeln sind optional; Offline-Fallback bleibt aktiv. */
  }
}

const vocabPodcastController = createVocabPodcastController({
  getAllVocab,
  getFrenchVocab,
  getUserProgress: () => state.progress || {},
  getDailyLoopItems: () => dailyLoopController.getTodayLoopItems(),
  getAllLoopItems: () => dailyLoopController.getOptedInItems(),
  getSettings: () => state.settings,
  getActiveLanguages,
  getCustomLanguages,
  onPodcastCompleted: () => dailyLoopController.markPodcastListened(),
  onContextChanged: (ctx) => uxAssistantController.setActiveLearningContext(ctx),
  showToast,
});

function resolveMainTab(viewId, engineMode = 'classic') {
  if (viewId === 'loop' || (viewId === 'daily' && engineMode !== 'ash')) return 'today';
  if (viewId === 'triage' || viewId === 'manager' || viewId === 'folders') return 'learn';
  if (viewId === 'reader') return 'reader';
  if (viewId === 'podcast') return 'podcast';
  if (viewId === 'abitur' || viewId === 'feed' || (viewId === 'daily' && engineMode === 'ash')) return 'abitur';
  return 'today';
}

function prepareDailyReviewSession() {
  const todayKey = getTodayKey();
  const vocab = getAllVocab();
  const dueCandidates = vocab.filter(
    (w) => state.progress[w.id]?.status === 'learning' && isCardDueToday(state.progress[w.id], todayKey)
  );
  if (dueCandidates.length > 0) {
    const pkg = selectSweetSpotDailyPackage({
      candidates: dueCandidates,
      progress: state.progress,
      dailyGoal: dueCandidates.length,
      todayKey,
      prioritizeLearning: true,
      shuffleFn: fisherYatesShuffle,
    });
    if (pkg.ids.length > 0) {
      state.dailyDeck = {
        date: todayKey,
        mode: 'srs-review',
        queue: pkg.ids,
        completedIds: [],
        reQueuedIds: [],
        totalInitial: pkg.ids.length,
        sessionStats: { again: 0, good: 0, perfect: 0 },
      };
      ui.isFlipped = false;
      persistState();
      return;
    }
  }
  state.dailyDeck = {
    date: todayKey,
    mode: 'srs-review',
    queue: [],
    completedIds: [],
    reQueuedIds: [],
    totalInitial: 0,
    sessionStats: { again: 0, good: 0, perfect: 0 },
  };
  ui.isFlipped = false;
  persistState();
}

function switchToTab(target) {
  let nextView = ui.activeTab;
  let nextMode = ui.dailyEngineMode;
  const abiturOk = isAbiturSupported(getActiveLanguages());
  if (!abiturOk && ['abitur', 'feed', 'daily-ash'].includes(target)) {
    target = 'loop';
    showToast('Abitur-Bereich benötigt Englisch oder Französisch als aktive Lernsprache');
  }
  if (target === 'today') {
    const remembered = ui.lastTodayView || 'loop';
    if (remembered === 'daily-classic') {
      nextView = 'daily';
      nextMode = 'classic';
    } else {
      nextView = 'loop';
    }
  } else if (target === 'daily-review') {
    prepareDailyReviewSession();
    nextView = 'daily';
    nextMode = 'classic';
    ui.lastTodayView = 'daily-classic';
  } else if (target === 'daily-classic') {
    if (state.dailyDeck?.mode === 'srs-review') {
      ensureDailyDeck(true);
    } else {
      ensureDailyDeck(false);
    }
    nextView = 'daily';
    nextMode = 'classic';
    ui.lastTodayView = 'daily-classic';
  } else if (target === 'loop') {
    nextView = 'loop';
    ui.lastTodayView = 'loop';
  } else if (target === 'learn') {
    nextView = ui.lastLearnView || 'manager';
  } else if (target === 'triage' || target === 'manager' || target === 'folders') {
    nextView = target;
    ui.lastLearnView = target;
  } else if (target === 'reader') {
    nextView = 'reader';
  } else if (target === 'podcast') {
    nextView = 'podcast';
  } else if (target === 'abitur') {
    const remembered = ui.lastAbiturView || 'abitur';
    if (remembered === 'daily-ash') {
      nextView = 'daily';
      nextMode = 'ash';
    } else if (remembered === 'feed') {
      nextView = 'feed';
    } else {
      nextView = 'abitur';
    }
  } else if (target === 'daily-ash') {
    nextView = 'daily';
    nextMode = 'ash';
    ui.lastAbiturView = 'daily-ash';
  } else if (target === 'feed') {
    nextView = 'feed';
    ui.lastAbiturView = 'feed';
  } else if (target === 'daily') {
    nextView = 'daily';
    nextMode = ui.dailyEngineMode === 'ash' ? 'ash' : 'classic';
  }
  ui.activeTab = nextView;
  ui.dailyEngineMode = nextMode;
  if (!(['loop', 'triage'].includes(nextView) || (nextView === 'daily' && nextMode === 'classic'))) {
    window.__toggleLearningFullscreen?.(false);
  }
  stopAllAudio();
  renderAll();
}

if (typeof window !== 'undefined') {
  window.__openAppTab = (tabName) => {
    if (tabName === 'widget-settings') {
      openSettingsModal();
      activateSettingsTab('widgets');
      setTimeout(() => {
        document.getElementById('settings-widget-glass-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return;
    }
    const allowed = new Set([
      'today', 'learn', 'reader', 'podcast', 'abitur',
      'daily', 'daily-classic', 'daily-review', 'daily-ash', 'triage', 'folders', 'manager', 'loop', 'feed',
    ]);
    if (allowed.has(tabName)) {
      switchToTab(tabName);
    }
  };
}

function renderAll() {
  renderHeaderStats();
  if (ui.activeTab !== 'abitur') {
    abiturController.stop();
  }
  if (ui.activeTab !== 'abitur') {
    oralExamController.stop();
  }
  if (ui.activeTab !== 'daily' || ui.dailyEngineMode !== 'ash') {
    antiShelfHelpController.stop();
  }
  if (ui.activeTab !== 'feed') {
    dopamineFeedController.stop();
  }
  if (ui.activeTab !== 'podcast') {
    vocabPodcastController.stop();
  }
  if (ui.activeTab !== 'reader') {
    bookReaderController.stop();
  }
  if (ui.activeTab !== 'daily') {
    stopMicRecognition();
  }
  if (ui.activeTab === 'daily') {
    const isAsh = ui.dailyEngineMode === 'ash';
    const ashStage = document.getElementById('ash-stage');
    const classicWrap = document.getElementById('classic-daily-wrap');
    const ashBtn = document.getElementById('mode-ash-btn');
    const classicBtn = document.getElementById('mode-classic-btn');
    ashStage?.classList.toggle('hidden', !isAsh);
    classicWrap?.classList.toggle('hidden', isAsh);
    ashBtn?.classList.toggle('active', isAsh);
    classicBtn?.classList.toggle('active', !isAsh);
    if (isAsh) {
      antiShelfHelpController.render(ashStage);
    } else {
      renderDailyControls();
      renderDailyStage();
    }
  } else if (ui.activeTab === 'triage') {
    renderTriage();
  } else if (ui.activeTab === 'folders') {
    renderFolders();
  } else if (ui.activeTab === 'manager') {
    renderManager();
  } else if (ui.activeTab === 'reader') {
    bookReaderController.render(document.getElementById('reader-stage'));
  } else if (ui.activeTab === 'loop') {
    examAutopilotUi.render(document.getElementById('exam-autopilot-stage'));
    dailyLoopController.render(document.getElementById('loop-stage'));
    vocabCalendarController.render(document.getElementById('vocab-calendar-stage'));
    grammarDashboard.render(document.getElementById('grammar-dashboard-stage'));
  } else if (ui.activeTab === 'podcast') {
    vocabPodcastController.render(document.getElementById('podcast-stage'));
  } else if (ui.activeTab === 'abitur') {
    abiturController.render();
    oralExamController.render(document.getElementById('oral-exam-stage'));
    wordUpgradeController.render(document.getElementById('word-upgrade-stage'));
  } else if (ui.activeTab === 'feed') {
    dopamineFeedController.render(document.getElementById('feed-stage'));
  }
}

function wireStaticEvents() {
  // Navigation Tabs (5 fixed HIG main tabs + sub-segments + brand/streak shortcuts)
  document.getElementById('brand-btn').addEventListener('click', () => {
    switchToTab('today');
  });
  document.getElementById('streak-chip')?.addEventListener('click', openStatsModal);
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchToTab(btn.dataset.tab);
    });
  });
  document.querySelectorAll('.subnav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.subview === 'abitur') ui.lastAbiturView = 'abitur';
      switchToTab(btn.dataset.subview);
    });
  });

  document.getElementById('mode-ash-btn')?.addEventListener('click', () => {
    ui.dailyEngineMode = 'ash';
    renderAll();
  });
  document.getElementById('mode-classic-btn')?.addEventListener('click', () => {
    ui.dailyEngineMode = 'classic';
    renderAll();
  });

  // Theme Toggle
  document.getElementById('theme-toggle').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    persistState();
    renderHeaderStats();
    syncAppearanceSettingsUi();
  });

  // Fokus-Timer (Klick = Start/Pause, Doppelklick = Reset)
  let timerSeconds = 0;
  let timerInterval = null;
  const timerBtn = document.getElementById('timer-toggle-btn');
  const timerDisp = document.getElementById('timer-display');
  const renderTimer = () => {
    const mins = String(Math.floor(timerSeconds / 60)).padStart(2, '0');
    const secs = String(timerSeconds % 60).padStart(2, '0');
    if (timerDisp) timerDisp.textContent = `${mins}:${secs}`;
  };
  timerBtn?.addEventListener('click', () => {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
      timerBtn.classList.remove('running');
    } else {
      timerBtn.classList.add('running');
      timerInterval = setInterval(() => {
        timerSeconds++;
        renderTimer();
      }, 1000);
    }
  });
  timerBtn?.addEventListener('dblclick', () => {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
      timerBtn.classList.remove('running');
    }
    timerSeconds = 0;
    renderTimer();
    showToast('Fokus-Timer zurückgesetzt');
  });

  // Router Trace Toggle & Live JSON Editor
  document.getElementById('toggle-trace-btn').addEventListener('click', () => {
    document.getElementById('router-trace-panel').classList.toggle('hidden');
  });
  document.getElementById('open-json-editor-btn')?.addEventListener('click', openJsonEditor);

  // Globaler Mikrofon-Schieberegler OBEN (Hands-Free Durchjagen)
  document.getElementById('global-mic-toggle')?.addEventListener('change', (e) => {
    state.settings.micMode = e.target.checked;
    ui.micTranscript = '';
    ui.micVerdict = null;
    persistState();
    renderDailyControls();
    renderDailyStage();
    if (state.settings.micMode) {
      showToast('Mikrofon-Modus AN — sprich die Erklärung laut aus!');
      startMicForActiveCard();
    } else {
      stopMicRecognition();
      showToast('Mikrofon-Modus AUS');
    }
  });

  // Fällige SM-2 Karten gezielt üben
  document.getElementById('practice-due-btn')?.addEventListener('click', () => {
    const todayKey = getTodayKey();
    const dueIds = fisherYatesShuffle(
      getAllVocab()
        .filter((w) => {
          const p = state.progress[w.id];
          return p?.status === 'learning' && p?.nextDueAt && p.nextDueAt <= todayKey;
        })
        .map((w) => w.id)
    );
    if (dueIds.length === 0) return;
    state.dailyDeck = {
      date: todayKey,
      queue: dueIds,
      completedIds: [],
      reQueuedIds: [],
      totalInitial: dueIds.length,
      sessionStats: { again: 0, good: 0, perfect: 0 },
    };
    ui.isFlipped = false;
    persistState();
    renderAll();
    showToast(`${dueIds.length} heute fällige FSRS-6 Vokabel(n) gestartet`);
  });

  // Gezielt Aktiv-Wortschatz im Einsetz-Modus üben
  document.getElementById('practice-active-btn')?.addEventListener('click', () => {
    const activeIds = fisherYatesShuffle(
      getAllVocab()
        .filter((w) => state.progress[w.id]?.vocabScope === 'active')
        .map((w) => w.id)
    );
    if (activeIds.length === 0) return;
    state.settings.clozeMode = true;
    state.settings.reverseDirection = false;
    state.settings.listeningMode = false;
    state.dailyDeck = {
      date: getTodayKey(),
      queue: activeIds,
      completedIds: [],
      reQueuedIds: [],
      totalInitial: activeIds.length,
      sessionStats: { again: 0, good: 0, perfect: 0 },
    };
    ui.isFlipped = false;
    ui.clozeInput = '';
    ui.clozeVerdict = null;
    persistState();
    renderAll();
    showToast(`Aktiv-Wortschatz-Übung (${activeIds.length} Wörter im Einsetz-Modus) gestartet`);
  });

  // Daily Deck Controls
  document.getElementById('practice-hard-btn')?.addEventListener('click', () => {
    const hardIds = fisherYatesShuffle(
      getAllVocab()
        .filter(
          (w) =>
            (state.progress[w.id]?.timesAgain || 0) > 0 &&
            state.progress[w.id]?.status !== 'mastered'
        )
        .map((w) => w.id)
    );
    if (hardIds.length === 0) return;
    state.dailyDeck = {
      date: getTodayKey(),
      queue: hardIds,
      completedIds: [],
      reQueuedIds: [],
      totalInitial: hardIds.length,
      sessionStats: { again: 0, good: 0, perfect: 0 },
    };
    ui.isFlipped = false;
    ui.showContextHint = false;
    ui.showPromptDetails = false;
    persistState();
    renderAll();
    showToast(
      `Fokus-Runde mit ${
        hardIds.length === 1 ? '1 schwierigen Vokabel' : `${hardIds.length} schwierigen Vokabeln`
      } gestartet`
    );
  });
  const toggleClozeMode = () => {
    state.settings.clozeMode = !state.settings.clozeMode;
    if (state.settings.clozeMode) {
      state.settings.reverseDirection = false;
      state.settings.listeningMode = false;
    }
    ui.isFlipped = false;
    ui.clozeInput = '';
    ui.clozeVerdict = null;
    persistState();
    renderDailyControls();
    renderDailyStage();
    showToast(
      state.settings.clozeMode
        ? 'Satz-Einsetz-Modus aktiv — Zielwort aktiv eintippen!'
        : 'Satz-Einsetz-Modus deaktiviert'
    );
  };
  document.getElementById('quick-cloze-btn')?.addEventListener('click', toggleClozeMode);

  const toggleDirectionMode = () => {
    state.settings.reverseDirection = !state.settings.reverseDirection;
    if (state.settings.reverseDirection) {
      state.settings.listeningMode = false;
      state.settings.clozeMode = false;
      ui.listeningRevealed = false;
    }
    ui.isFlipped = false;
    ui.showContextHint = false;
    persistState();
    renderDailyControls();
    renderDailyStage();
    const curId = state.dailyDeck?.queue?.[0];
    const curVocab = curId ? getVocabById(curId) : null;
    const dirMeta = getDirectionLabels(
      curVocab?.language || getPrimaryLearningLang(),
      state.settings.nativeLang || 'de',
      getCustomLanguages()
    );
    showToast(
      state.settings.reverseDirection
        ? `Richtung: ${dirMeta.nativeToTarget} (${dirMeta.targetName} aktiv abrufen)`
        : `Richtung: ${dirMeta.targetToNative} (Standard)`
    );
  };
  document.getElementById('quick-direction-btn')?.addEventListener('click', toggleDirectionMode);

  const toggleListeningMode = () => {
    state.settings.listeningMode = !state.settings.listeningMode;
    if (state.settings.listeningMode) {
      state.settings.reverseDirection = false;
      state.settings.clozeMode = false;
    }
    ui.listeningRevealed = false;
    persistState();
    renderDailyControls();
    renderDailyStage();
    showToast(
      state.settings.listeningMode
        ? 'Hör-Modus aktiviert — erst hören, dann aufdecken'
        : 'Hör-Modus deaktiviert'
    );
    if (state.settings.listeningMode && !ui.isFlipped && state.dailyDeck?.queue?.[0]) {
      const cur = getVocabById(state.dailyDeck.queue[0]);
      if (cur) handleSpeak(cur.word, 'vocab', cur.language);
    }
  };
  document.getElementById('quick-listening-btn')?.addEventListener('click', toggleListeningMode);
  document.getElementById('quick-autoimg-btn')?.addEventListener('click', () => {
    state.settings.autoLoadImage = !state.settings.autoLoadImage;
    persistState();
    renderDailyControls();
  });
  document.getElementById('toggle-filters-btn').addEventListener('click', () => {
    document.getElementById('deck-filters-body').classList.toggle('hidden');
  });
  document.getElementById('reshuffle-btn').addEventListener('click', () => {
    ensureDailyDeck(true);
    renderAll();
  });
  document.getElementById('preset-b2c1')?.addEventListener('click', () => {
    state.settings.selectedLevels = ['B2', 'C1'];
    ensureDailyDeck(true);
    renderAll();
    showToast('Abitur-Fokus aktiv: nur B2 & C1');
  });
  document.getElementById('preset-b1b2').addEventListener('click', () => {
    state.settings.selectedLevels = ['B1', 'B2'];
    ensureDailyDeck(true);
    renderAll();
  });
  document.getElementById('preset-all').addEventListener('click', () => {
    state.settings.selectedLevels = [...CEFR_LEVELS];
    ensureDailyDeck(true);
    renderAll();
  });

  const handleLimitChange = (val) => {
    applyDailyGoalChange(val, { rebuildDeck: true, silent: false });
  };
  document.getElementById('daily-limit-num').addEventListener('change', (e) => {
    handleLimitChange(e.target.value);
  });
  document.getElementById('daily-limit-slider').addEventListener('input', (e) => {
    document.getElementById('daily-limit-num').value = e.target.value;
  });
  document.getElementById('daily-limit-slider').addEventListener('change', (e) => {
    handleLimitChange(e.target.value);
  });
  document.getElementById('daily-prioritize-learning')?.addEventListener('change', (e) => {
    state.settings.prioritizeLearning = e.target.checked;
    ensureDailyDeck(true);
    renderAll();
  });
  document.getElementById('daily-folder-filter')?.addEventListener('change', (e) => {
    state.settings.dailyFolderId = e.target.value || 'ALL';
    ensureDailyDeck(true);
    renderAll();
  });
  document.getElementById('triage-folder-filter')?.addEventListener('change', (e) => {
    ui.triageFolderId = e.target.value || 'ALL';
    renderTriage();
  });

  // Folder Tree Tab Controls
  document.getElementById('folder-search-input')?.addEventListener('input', (e) => {
    ui.folderSearchQuery = e.target.value;
    renderFolders();
  });
  document.getElementById('folders-new-word-btn')?.addEventListener('click', () => {
    const folders = getAllFolders();
    openVocabEditor(null, ui.activeFolderId || getRootFolderId(folders));
  });
  document.getElementById('folders-open-json-btn')?.addEventListener('click', openJsonEditor);
  document.getElementById('folders-demo-deep-btn')?.addEventListener('click', () => {
    const folders = getAllFolders();
    const deep = findDeepestFolderId(folders) || getRootFolderId(folders);
    ui.activeFolderId = deep;
    renderFolders();
    showToast(`Tiefster Beispielpfad geöffnet (${getFolderPathLabel(folders, deep)})`);
  });
  document.getElementById('folders-ai-sort-btn')?.addEventListener('click', async () => {
    const folders = getAllFolders();
    const rootId = getRootFolderId(folders);
    const opts = buildFolderOptions(folders);
    const vocab = getAllVocab();
    // Sortiere benutzerdefinierte oder im Root liegende Wörter automatisch in thematische Unterordner
    const candidates = vocab
      .filter((w) => w.folderId === rootId || w.id.startsWith('custom-'))
      .slice(0, 12);
    if (candidates.length === 0) {
      showToast('Alle Vokabeln sind bereits sauber in Themen-Unterordnern einsortiert!');
      return;
    }
    let moved = 0;
    for (const w of candidates) {
      const fallback = inferDefaultFolderId(w, folders);
      const res = await routeFolderSuggestion(w, opts, state.settings, fallback);
      if (res.folderId && res.folderId !== w.folderId) {
        if (!state.wordOverrides) state.wordOverrides = {};
        state.wordOverrides[w.id] = { ...(state.wordOverrides[w.id] || {}), folderId: res.folderId };
        moved++;
      }
      updateRouterStatus(res.badge, res.stage, res.trace);
    }
    persistState();
    renderAll();
    showToast(`KI-Auto-Sortieren: ${moved} Vokabel(n) in passende Themen-Ordner einsortiert`);
  });

  // Triage Controls
  document.getElementById('triage-include-learning').addEventListener('change', (e) => {
    ui.triageIncludeLearning = e.target.checked;
    renderTriage();
  });
  document.getElementById('triage-preset-b2c1')?.addEventListener('click', () => {
    ui.triageLevels = ['B2', 'C1'];
    renderTriage();
  });
  document.getElementById('triage-preset-a1a2').addEventListener('click', () => {
    ui.triageLevels = ['A1', 'A2'];
    renderTriage();
  });
  document.getElementById('triage-preset-b1b2').addEventListener('click', () => {
    ui.triageLevels = ['B1', 'B2'];
    renderTriage();
  });
  document.getElementById('triage-preset-all').addEventListener('click', () => {
    ui.triageLevels = [...CEFR_LEVELS];
    renderTriage();
  });
  document.getElementById('triage-undo-btn').addEventListener('click', undoTriage);

  // Manager Controls
  document.getElementById('manager-search').addEventListener('input', (e) => {
    ui.managerQuery = e.target.value;
    ui.managerVisibleCount = 40;
    renderManager();
  });
  document.getElementById('manager-search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ui.managerQuery = '';
      ui.managerVisibleCount = 40;
      e.target.value = '';
      e.target.blur();
      renderManager();
    }
  });
  document.getElementById('filter-false-friends-btn')?.addEventListener('click', () => {
    const isAlready = ui.managerQuery.trim().toLowerCase() === 'falscher freund';
    ui.managerQuery = isAlready ? '' : 'Falscher Freund';
    ui.managerVisibleCount = 40;
    document.getElementById('manager-search').value = ui.managerQuery;
    renderManager();
  });
  document.getElementById('clear-filters-btn')?.addEventListener('click', () => {
    ui.managerQuery = '';
    ui.managerStatus = 'all';
    ui.managerLevel = 'ALL';
    ui.managerPos = 'ALL';
    ui.managerSort = 'default';
    ui.managerVisibleCount = 40;
    document.getElementById('manager-search').value = '';
    document.getElementById('manager-level-select').value = 'ALL';
    document.getElementById('manager-pos-select').value = 'ALL';
    document.getElementById('manager-sort-select').value = 'default';
    renderManager();
  });
  document.getElementById('random-word-btn')?.addEventListener('click', () => {
    const pool = getAllVocab().filter((w) => state.progress[w.id]?.status !== 'mastered');
    const source = pool.length > 0 ? pool : getAllVocab();
    if (source.length === 0) return;
    const pick = source[Math.floor(Math.random() * source.length)];
    ui.managerQuery = pick.word;
    ui.managerStatus = 'all';
    ui.managerLevel = 'ALL';
    ui.managerPos = 'ALL';
    ui.managerVisibleCount = 40;
    ui.expandedWordId = pick.id;
    document.getElementById('manager-search').value = pick.word;
    document.getElementById('manager-level-select').value = 'ALL';
    document.getElementById('manager-pos-select').value = 'ALL';
    renderManager();
    showToast(`Zufallswort: ${pick.word} (${pick.level})`);
  });
  document.getElementById('train-filtered-btn')?.addEventListener('click', () => {
    const ids = fisherYatesShuffle(ui.lastFilteredIds || []);
    if (ids.length === 0) return;
    state.dailyDeck = {
      date: getTodayKey(),
      queue: ids,
      completedIds: [],
      reQueuedIds: [],
      totalInitial: ids.length,
      sessionStats: { again: 0, good: 0, perfect: 0 },
    };
    ui.isFlipped = false;
    ui.showContextHint = false;
    ui.showPromptDetails = false;
    persistState();
    switchToTab('daily-classic');
    showToast(
      `Filter-Deck mit ${ids.length === 1 ? '1 Vokabel' : `${ids.length} Vokabeln`} gestartet`
    );
  });
  document.getElementById('mark-filtered-active-btn')?.addEventListener('click', () => {
    const ids = ui.lastFilteredIds || [];
    if (ids.length === 0) return;
    let changed = 0;
    for (const id of ids) {
      const prev = state.progress[id] || {
        status: 'learning',
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        timesSeen: 0,
        reviewLog: [],
      };
      if (prev.vocabScope !== 'active') {
        state.progress[id] = { ...prev, vocabScope: 'active' };
        changed++;
      }
    }
    if (changed === 0) return;
    persistState();
    renderAll();
    showToast(`${changed} gefilterte Vokabel(n) in deinen Aktiv-Wortschatz übernommen!`);
  });
  document.getElementById('manager-level-select').addEventListener('change', (e) => {
    ui.managerLevel = e.target.value;
    ui.managerVisibleCount = 40;
    renderManager();
  });
  document.getElementById('manager-pos-select').addEventListener('change', (e) => {
    ui.managerPos = e.target.value;
    ui.managerVisibleCount = 40;
    renderManager();
  });
  document.getElementById('manager-sort-select').addEventListener('change', (e) => {
    ui.managerSort = e.target.value;
    ui.managerVisibleCount = 40;
    renderManager();
  });
  document.getElementById('reset-mastered-btn').addEventListener('click', () => {
    for (const [id, entry] of Object.entries(state.progress)) {
      if (entry?.status === 'mastered') delete state.progress[id];
    }
    persistState();
    ensureDailyDeck(false);
    renderAll();
  });

  const addForm = document.getElementById('add-word-form');
  document.getElementById('open-add-word-btn').addEventListener('click', () => {
    addForm.classList.toggle('hidden');
  });
  document.getElementById('export-json-btn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(getAllVocab(), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oxford5000-vocab-${getAllVocab().length}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`⬇ ${getAllVocab().length} Vokabeln als JSON exportiert`);
  });

  document.getElementById('export-csv-btn')?.addEventListener('click', () => {
    const vocab = getAllVocab();
    const q = ui.managerQuery.trim().toLowerCase();
    const rows = vocab.filter((w) => {
      const entry = state.progress[w.id];
      const st = entry?.status || 'new';
      if (ui.managerStatus === 'hard') {
        if (!((entry?.timesAgain || 0) > 0 && st !== 'mastered')) return false;
      } else if (ui.managerStatus === 'active') {
        if (entry?.vocabScope !== 'active') return false;
      } else if (ui.managerStatus !== 'all' && st !== ui.managerStatus) return false;
      if (ui.managerLevel !== 'ALL' && w.level !== ui.managerLevel) return false;
      if (ui.managerPos !== 'ALL' && w.pos !== ui.managerPos) return false;
      if (!q) return true;
      return (
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        (w.example || '').toLowerCase().includes(q)
      );
    });
    const csvEsc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const header = ['Word', 'Phonetic', 'Level', 'POS', 'Scope', 'Translation', 'Example', 'Mnemonic'].join(',');
    const body = rows
      .map((w) =>
        [
          w.word,
          w.phonetic,
          w.level,
          w.pos,
          state.progress[w.id]?.vocabScope === 'active' ? 'Aktiv' : 'Passiv',
          w.translation,
          w.example,
          state.customMnemonics?.[w.id] || w.mnemonic,
        ]
          .map(csvEsc)
          .join(',')
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + '\n' + body], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oxford5000-export-${rows.length}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`${rows.length} Vokabeln als Anki/Excel-CSV exportiert`);
  });
  const importFileInput = document.getElementById('import-json-file');
  document.getElementById('import-json-btn').addEventListener('click', () => {
    importFileInput.click();
  });
  importFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error('JSON muss ein Array sein.');
      const existing = new Set(getAllVocab().map((w) => w.word.toLowerCase()));
      let added = 0;
      for (const item of parsed) {
        if (!item?.word || !item?.translation) continue;
        const key = String(item.word).trim().toLowerCase();
        if (existing.has(key)) continue;
        existing.add(key);
        state.customWords.push({
          id: item.id || `imp-${Date.now()}-${added}`,
          word: String(item.word).trim(),
          phonetic: item.phonetic || '',
          pos: item.pos || 'Nomen',
          level: [...CEFR_LEVELS, 'C2'].includes(item.level) ? item.level : 'B1',
          translation: String(item.translation).trim(),
          example: item.example || '',
          mnemonic: item.mnemonic || '',
          imagePrompt: item.imagePrompt || '',
        });
        added++;
      }
      persistState();
      updateRouterStatus(`JSON Import: ${added} neue Vokabel(n) geladen`, 1, [
        `Importiert aus ${file.name}: +${added} Wörter`,
      ]);
      renderAll();
    } catch (err) {
      updateRouterStatus(`Import-Fehler: ${err.message}`, 3, [err.message]);
    } finally {
      e.target.value = '';
    }
  });
  document.getElementById('cancel-add-word-btn').addEventListener('click', () => {
    addForm.classList.add('hidden');
  });
  addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const word = document.getElementById('new-word').value.trim();
    const translation = document.getElementById('new-translation').value.trim();
    const language = normalizeLangCode(
      document.getElementById('new-lang')?.value || getPrimaryLearningLang(),
      getPrimaryLearningLang()
    );
    if (!word || !translation) return;

    state.customWords.push({
      id: `custom-${language}-${Date.now()}`,
      language,
      word,
      phonetic: '',
      pos: document.getElementById('new-pos').value,
      level: document.getElementById('new-level').value,
      translation,
      example: document.getElementById('new-example').value.trim(),
      mnemonic: document.getElementById('new-mnemonic').value.trim(),
      imagePrompt: document.getElementById('new-image-prompt').value.trim(),
    });
    addForm.reset();
    populateLanguageSelects();
    const newLangEl = document.getElementById('new-lang');
    if (newLangEl) newLangEl.value = language;
    addForm.classList.add('hidden');
    persistState();
    refreshCrossIndex();
    ensureDailyDeck(false);
    renderAll();
    showToast(`„${word}“ (${language.toUpperCase()}) gespeichert`);
  });

  // Vocab Editor Modal, JSON Editor Modal & Folder Action Modal
  const vocabEditorModal = document.getElementById('vocab-editor-modal');
  const jsonEditorModal = document.getElementById('json-editor-modal');
  const folderActionModal = document.getElementById('folder-action-modal');

  const closeVocabEditor = () => vocabEditorModal?.classList.add('hidden');
  document.getElementById('close-vocab-editor-btn')?.addEventListener('click', closeVocabEditor);
  document.getElementById('cancel-vocab-editor-btn')?.addEventListener('click', closeVocabEditor);
  vocabEditorModal?.addEventListener('click', (e) => {
    if (e.target === vocabEditorModal) closeVocabEditor();
  });

  const setEditorImagePreview = (url) => {
    const p = document.getElementById('ed-img-preview');
    if (!p) return;
    if (url) {
      p.innerHTML = `<img src="${escapeHtml(url)}" alt="Bildvorschau" />`;
      p.classList.remove('hidden');
    } else {
      p.innerHTML = '';
      p.classList.add('hidden');
    }
  };

  document.getElementById('ed-custom-img-url')?.addEventListener('input', (e) => {
    setEditorImagePreview(e.target.value.trim());
  });
  // Clipboard Paste Support für Screenshots/Bilder direkt im Editor!
  vocabEditorModal?.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type?.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        const reader = new FileReader();
        reader.onload = () => {
          document.getElementById('ed-custom-img-url').value = String(reader.result || '');
          setEditorImagePreview(String(reader.result || ''));
          showToast('Bild aus Zwischenablage übernommen!');
        };
        reader.readAsDataURL(blob);
        break;
      }
    }
  });
  document.getElementById('ed-img-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById('ed-custom-img-url').value = String(reader.result || '');
      setEditorImagePreview(String(reader.result || ''));
      showToast(`Datei „${file.name}“ geladen`);
    };
    reader.readAsDataURL(file);
  });
  document.getElementById('ed-custom-svg')?.addEventListener('input', (e) => {
    const raw = e.target.value.trim();
    if (raw.startsWith('<svg') && raw.includes('</svg>')) {
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`;
      document.getElementById('ed-custom-img-url').value = dataUrl;
      setEditorImagePreview(dataUrl);
    }
  });

  // KI-Co-Pilot Buttons im Vokabel-Editor (schreiben direkt in editierbare Felder!)
  document.getElementById('ed-ai-mnemonic-btn')?.addEventListener('click', async () => {
    const draftVocab = {
      word: document.getElementById('ed-word').value.trim() || 'word',
      pos: document.getElementById('ed-pos').value,
      level: document.getElementById('ed-level').value,
      translation: document.getElementById('ed-translation').value.trim() || 'Bedeutung',
      example: document.getElementById('ed-example').value.trim(),
      mnemonic: document.getElementById('ed-mnemonic').value.trim(),
    };
    const res = await routeMnemonicExplanation(draftVocab, state.settings);
    document.getElementById('ed-mnemonic').value = res.text;
    updateRouterStatus(res.badge, res.stage, res.trace);
    showToast(`${res.badge} in das Feld eingefügt`);
  });

  document.getElementById('ed-ai-folder-btn')?.addEventListener('click', async () => {
    const folders = getAllFolders();
    const draftVocab = {
      word: document.getElementById('ed-word').value.trim(),
      pos: document.getElementById('ed-pos').value,
      level: document.getElementById('ed-level').value,
      translation: document.getElementById('ed-translation').value.trim(),
      example: document.getElementById('ed-example').value.trim(),
    };
    const fallback = inferDefaultFolderId(draftVocab, folders);
    const res = await routeFolderSuggestion(draftVocab, buildFolderOptions(folders), state.settings, fallback);
    if (res.folderId) {
      document.getElementById('ed-folder').value = res.folderId;
      updateRouterStatus(res.badge, res.stage, res.trace);
      showToast(`Vorschlag: ${getFolderPathLabel(folders, res.folderId)}`);
    }
  });

  document.getElementById('ed-ai-image-btn')?.addEventListener('click', async () => {
    const draftVocab = {
      word: document.getElementById('ed-word').value.trim() || 'concept',
      translation: document.getElementById('ed-translation').value.trim() || 'Konzept',
      example: document.getElementById('ed-example').value.trim(),
      mnemonic: document.getElementById('ed-mnemonic').value.trim(),
      imagePrompt: document.getElementById('ed-image-prompt').value.trim(),
    };
    showToast('KI-Merkbild wird generiert…');
    const res = await routeImage(draftVocab, state.settings);
    document.getElementById('ed-image-prompt').value = res.prompt;
    document.getElementById('ed-custom-img-url').value = res.url;
    setEditorImagePreview(res.url);
    updateRouterStatus(res.badge, res.stage, res.trace);
    showToast(`${res.badge}`);
  });

  document.getElementById('ed-delete-word-btn')?.addEventListener('click', () => {
    const id = document.getElementById('ed-word-id').value;
    if (!id) return;
    if (!Array.isArray(state.deletedWordIds)) state.deletedWordIds = [];
    if (!state.deletedWordIds.includes(id)) state.deletedWordIds.push(id);
    state.customWords = (state.customWords || []).filter((w) => w.id !== id);
    syncDeckAfterRemoval(id);
    persistState();
    closeVocabEditor();
    renderAll();
    showToast('Vokabel gelöscht');
  });

  document.getElementById('vocab-editor-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const existingId = document.getElementById('ed-word-id').value.trim();
    const language = normalizeLangCode(
      document.getElementById('ed-lang')?.value || getPrimaryLearningLang(),
      getPrimaryLearningLang()
    );
    const payload = {
      language,
      word: document.getElementById('ed-word').value.trim(),
      phonetic: document.getElementById('ed-phonetic').value.trim(),
      pos: document.getElementById('ed-pos').value,
      level: document.getElementById('ed-level').value,
      translation: document.getElementById('ed-translation').value.trim(),
      folderId: document.getElementById('ed-folder').value || getRootFolderId(getAllFolders()),
      example: document.getElementById('ed-example').value.trim(),
      mnemonic: document.getElementById('ed-mnemonic').value.trim(),
      imagePrompt: document.getElementById('ed-image-prompt').value.trim(),
      customImageUrl: document.getElementById('ed-custom-img-url').value.trim(),
    };
    if (!payload.word || !payload.translation) return;

    const targetId = existingId || `custom-${language}-${Date.now()}`;
    if (existingId) {
      if (!state.wordOverrides) state.wordOverrides = {};
      state.wordOverrides[existingId] = { ...(state.wordOverrides[existingId] || {}), ...payload };
      if (state.customMnemonics && payload.mnemonic) {
        state.customMnemonics[existingId] = payload.mnemonic;
      }
    } else {
      state.customWords.push({
        id: targetId,
        ...payload,
        example: payload.example || '',
      });
    }

    const chosenStatus = document.getElementById('ed-status').value;
    const chosenScope = document.getElementById('ed-scope').value;
    const prevP = state.progress[targetId] || {
      repetitions: 0,
      interval: 0,
      easeFactor: 2.5,
      timesSeen: 0,
      reviewLog: [],
    };
    if (chosenStatus === 'new' && chosenScope === 'passive' && !prevP.reviewLog?.length) {
      delete state.progress[targetId];
    } else {
      state.progress[targetId] = {
        ...prevP,
        status: chosenStatus,
        vocabScope: chosenScope,
        lastReviewed: new Date().toISOString(),
      };
      if (chosenStatus === 'mastered') syncDeckAfterRemoval(targetId);
    }

    persistState();
    refreshCrossIndex();
    ensureDailyDeck(false);
    closeVocabEditor();
    renderAll();
    showToast(`„${payload.word}“ gespeichert`);
  });

  // Live JSON Editor Modal Events
  const closeJsonEditor = () => jsonEditorModal?.classList.add('hidden');
  document.getElementById('close-json-editor-btn')?.addEventListener('click', closeJsonEditor);
  document.getElementById('close-json-editor-footer-btn')?.addEventListener('click', closeJsonEditor);
  jsonEditorModal?.addEventListener('click', (e) => {
    if (e.target === jsonEditorModal) closeJsonEditor();
  });
  document.getElementById('json-format-btn')?.addEventListener('click', () => {
    const ta = document.getElementById('json-editor-textarea');
    const stEl = document.getElementById('json-status-msg');
    try {
      ta.value = JSON.stringify(JSON.parse(ta.value), null, 2);
      if (stEl) stEl.textContent = '✓ Formatiert & valide';
    } catch (err) {
      if (stEl) stEl.textContent = `✗ Syntaxfehler: ${err.message}`;
    }
  });
  document.getElementById('json-copy-btn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById('json-editor-textarea').value);
      showToast('JSON in Zwischenablage kopiert');
    } catch {
      showToast('Kopieren im Browser blockiert');
    }
  });
  document.getElementById('json-download-btn')?.addEventListener('click', () => {
    const raw = document.getElementById('json-editor-textarea').value;
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oxford5000-full-transparent-state-${getTodayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('⬇ Vollständiges JSON exportiert');
  });
  document.getElementById('json-apply-btn')?.addEventListener('click', () => {
    const ta = document.getElementById('json-editor-textarea');
    const stEl = document.getElementById('json-status-msg');
    try {
      const parsed = JSON.parse(ta.value);
      if (Array.isArray(parsed.folders) && parsed.folders.length > 0) {
        applyFoldersSnapshotFromJson(parsed.folders);
      } else {
        if (Array.isArray(parsed.customFolders)) state.customFolders = parsed.customFolders;
        if (parsed.folderOverrides && typeof parsed.folderOverrides === 'object') {
          state.folderOverrides = parsed.folderOverrides;
        }
        if (Array.isArray(parsed.deletedFolderIds)) state.deletedFolderIds = parsed.deletedFolderIds;
      }
      if (Array.isArray(parsed.customWords)) state.customWords = parsed.customWords;
      if (parsed.wordOverrides && typeof parsed.wordOverrides === 'object') {
        state.wordOverrides = parsed.wordOverrides;
      }
      if (Array.isArray(parsed.deletedWordIds)) state.deletedWordIds = parsed.deletedWordIds;
      if (parsed.customMnemonics && typeof parsed.customMnemonics === 'object') {
        state.customMnemonics = parsed.customMnemonics;
      }
      if (parsed.progress && typeof parsed.progress === 'object') state.progress = parsed.progress;
      if (parsed.streak && typeof parsed.streak === 'object') state.streak = parsed.streak;
      if (parsed.settings && typeof parsed.settings === 'object') {
        const cleanSet = { ...parsed.settings };
        for (const k of ['geminiApiKey', 'googleTtsApiKey', 'openaiApiKey', 'anthropicApiKey', 'elevenlabsApiKey']) {
          if (cleanSet[k] === '***SAVED***') cleanSet[k] = state.settings[k] || '';
        }
        state.settings = { ...softcodeDefaultSettings, ...cleanSet };
      }
      persistState();
      ensureDailyDeck(false);
      closeJsonEditor();
      renderAll();
      showToast('✓ Live-JSON validiert und sofort übernommen!');
    } catch (err) {
      if (stEl) stEl.textContent = `✗ Ungültiges JSON: ${err.message}`;
    }
  });

  // Folder Action Modal (Erstellen / Umbenennen / Verschieben)
  const closeFolderModal = () => folderActionModal?.classList.add('hidden');
  document.getElementById('close-folder-modal-btn')?.addEventListener('click', closeFolderModal);
  document.getElementById('cancel-folder-modal-btn')?.addEventListener('click', closeFolderModal);
  folderActionModal?.addEventListener('click', (e) => {
    if (e.target === folderActionModal) closeFolderModal();
  });
  document.getElementById('folder-action-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const mode = document.getElementById('fm-mode').value;
    const targetId = document.getElementById('fm-target-id').value;
    const name = document.getElementById('fm-name').value.trim();
    const icon = document.getElementById('fm-icon').value.trim() || '📁';
    const folders = getAllFolders();
    const rootId = getRootFolderId(folders);

    if (mode === 'create') {
      if (!name) return;
      const newId = `f-custom-${Date.now()}`;
      if (!Array.isArray(state.customFolders)) state.customFolders = [];
      state.customFolders.push({ id: newId, name, parentId: targetId || rootId, icon });
      ui.activeFolderId = newId;
      showToast(`Unterordner „${name}“ erstellt`);
    } else if (mode === 'rename') {
      if (!name) return;
      const customTarget = (state.customFolders || []).find((cf) => cf.id === targetId);
      if (customTarget) {
        customTarget.name = name;
        customTarget.icon = icon;
      } else if (getFolderById(folders, targetId)) {
        if (!state.folderOverrides) state.folderOverrides = {};
        state.folderOverrides[targetId] = {
          ...(state.folderOverrides[targetId] || {}),
          name,
          icon,
        };
      }
      showToast(`Ordner umbenannt in „${name}“`);
    } else if (mode === 'move') {
      const newParent = document.getElementById('fm-parent-select').value;
      const f = getFolderById(folders, targetId);
      if (f && canMoveFolder(folders, targetId, newParent)) {
        const customTarget = (state.customFolders || []).find((cf) => cf.id === targetId);
        if (customTarget) {
          customTarget.parentId = newParent;
        } else {
          if (!state.folderOverrides) state.folderOverrides = {};
          state.folderOverrides[targetId] = {
            ...(state.folderOverrides[targetId] || {}),
            parentId: newParent,
          };
        }
        ui.activeFolderId = targetId;
        showToast(`⇄ Ordner „${f.name}“ verschoben`);
      }
    }
    persistState();
    closeFolderModal();
    renderAll();
  });

  // Settings Modal, Shortcuts Modal & Stats Modal
  const modal = document.getElementById('settings-modal');
  const shortcutsModal = document.getElementById('shortcuts-modal');
  const statsModal = document.getElementById('stats-modal');
  document.getElementById('mastery-chip')?.addEventListener('click', openStatsModal);
  document.getElementById('close-stats-btn')?.addEventListener('click', () => {
    statsModal?.classList.add('hidden');
  });
  statsModal?.addEventListener('click', (e) => {
    if (e.target === statsModal) statsModal.classList.add('hidden');
  });
  document.getElementById('open-shortcuts-btn')?.addEventListener('click', () => {
    shortcutsModal?.classList.remove('hidden');
  });
  document.getElementById('close-shortcuts-btn')?.addEventListener('click', () => {
    shortcutsModal?.classList.add('hidden');
  });
  shortcutsModal?.addEventListener('click', (e) => {
    if (e.target === shortcutsModal) shortcutsModal.classList.add('hidden');
  });
  document.getElementById('settings-btn').addEventListener('click', openSettingsModal);

  // Einstellungen: Horizontale Seiten-Tabs oben
  document.querySelectorAll('.settings-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activateSettingsTab(btn.dataset.settingsTab);
    });
  });

  // Design-Auswahl (Hell, Dunkel, E-Ink) + E-Ink Schreibschrift + Farb-Anpassung
  document.querySelectorAll('.theme-choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const choice = btn.dataset.themeChoice;
      if (!['light', 'dark', 'eink'].includes(choice)) return;
      state.settings.theme = choice;
      persistState();
      renderHeaderStats();
      syncAppearanceSettingsUi();
    });
  });
  document.getElementById('setting-eink-handwriting')?.addEventListener('change', (e) => {
    state.settings.einkHandwriting = !!e.target.checked;
    persistState();
    renderHeaderStats();
  });

  document.querySelectorAll('.contrast-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ap = getAppearanceSettings();
      ap.contrast = btn.dataset.contrastChoice === 'strong' ? 'strong' : 'default';
      persistState();
      renderHeaderStats();
      syncAppearanceSettingsUi();
    });
  });

  document.getElementById('setting-appearance-font')?.addEventListener('change', (e) => {
    const ap = getAppearanceSettings();
    ap.font = e.target.value || 'editorial';
    persistState();
    renderHeaderStats();
    syncAppearanceSettingsUi();
  });

  document.getElementById('setting-appearance-fontsize')?.addEventListener('change', (e) => {
    const ap = getAppearanceSettings();
    ap.fontSize = Number(e.target.value) || 16;
    persistState();
    renderHeaderStats();
    syncAppearanceSettingsUi();
  });

  document.getElementById('setting-theme-preset')?.addEventListener('change', (e) => {
    const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
    const presetKey = e.target.value;
    const preset = APPEARANCE_PRESETS[activeTheme]?.[presetKey];
    if (!preset) return;
    const ap = getAppearanceSettings();
    ap.themes[activeTheme] = {
      preset: presetKey,
      bg: preset.bg,
      fg: preset.fg,
      surface: preset.surface,
      accent: preset.accent,
    };
    persistState();
    renderHeaderStats();
    syncAppearanceSettingsUi();
  });

  for (const colorKey of ['bg', 'fg', 'surface', 'accent']) {
    document.getElementById(`color-picker-${colorKey}`)?.addEventListener('input', (e) => {
      const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
      const ap = getAppearanceSettings();
      const val = normalizeHexColor(e.target.value, ap.themes[activeTheme][colorKey]);
      ap.themes[activeTheme][colorKey] = val;
      ap.themes[activeTheme].preset = 'custom';
      const hexInp = document.getElementById(`color-hex-${colorKey}`);
      if (hexInp) hexInp.value = val;
      const presetSel = document.getElementById('setting-theme-preset');
      if (presetSel) presetSel.value = 'custom';
      persistState();
      applyAppearanceTokens(activeTheme);
      syncAppearanceSettingsUi();
    });

    const hexInp = document.getElementById(`color-hex-${colorKey}`);
    hexInp?.addEventListener('input', (e) => {
      const raw = String(e.target.value || '').trim();
      const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
      if (!/^#[0-9a-fA-F]{6}$/.test(cleaned)) return;
      const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
      const ap = getAppearanceSettings();
      const val = cleaned.toUpperCase();
      ap.themes[activeTheme][colorKey] = val;
      ap.themes[activeTheme].preset = 'custom';
      const picker = document.getElementById(`color-picker-${colorKey}`);
      if (picker) picker.value = val;
      const presetSel = document.getElementById('setting-theme-preset');
      if (presetSel) presetSel.value = 'custom';
      persistState();
      applyAppearanceTokens(activeTheme);
      syncAppearanceSettingsUi();
    });
    hexInp?.addEventListener('blur', () => {
      syncAppearanceSettingsUi();
    });
  }

  document.getElementById('reset-appearance-theme-btn')?.addEventListener('click', () => {
    const activeTheme = ['light', 'dark', 'eink'].includes(state.settings.theme) ? state.settings.theme : 'light';
    const defKey = DEFAULT_THEME_PRESET_KEY[activeTheme];
    const preset = APPEARANCE_PRESETS[activeTheme][defKey];
    const ap = getAppearanceSettings();
    ap.themes[activeTheme] = {
      preset: defKey,
      bg: preset.bg,
      fg: preset.fg,
      surface: preset.surface,
      accent: preset.accent,
    };
    persistState();
    renderHeaderStats();
    syncAppearanceSettingsUi();
    showToast('Design-Farben auf Standard zurückgesetzt');
  });

  // Fokus-Vollbildmodus nur für die Lernbox (ohne Browser-Fullscreen-API + Swipe-Down zum Beenden)
  const toggleLearningFullscreen = (force = null) => {
    const next = force === null ? !document.body.classList.contains('learning-fullscreen') : Boolean(force);
    document.body.classList.toggle('learning-fullscreen', next);
    document.body.classList.toggle('focus-fullscreen-active', next);
    document.documentElement.classList.toggle('learning-fullscreen-lock', next);
    ['daily-stage', 'loop-stage', 'triage-stage'].forEach((id) => {
      document.getElementById(id)?.classList.toggle('is-fullscreen', next);
    });
    if (next) {
      const containerEl = document.querySelector('main.container');
      if (containerEl) containerEl.scrollTop = 0;
      updateFullscreenTopBar();
    }
  };
  if (typeof window !== 'undefined') {
    window.__toggleLearningFullscreen = toggleLearningFullscreen;
  }
  document.getElementById('daily-fullscreen-btn')?.addEventListener('click', () => toggleLearningFullscreen(true));
  document.getElementById('exit-learning-fullscreen-btn')?.addEventListener('click', () => toggleLearningFullscreen(false));
  document.getElementById('fs-close-btn')?.addEventListener('click', () => toggleLearningFullscreen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('learning-fullscreen')) {
      toggleLearningFullscreen(false);
    }
  });

  // Wischgeste nach unten auf Griff-/Kopfzeile (> 50px) oder oben auf ungedrehter Karte (> 60px) beendet Fokus-Vollbild
  let fsDownPtr = null;
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!document.body.classList.contains('learning-fullscreen')) return;
      if (typeof e.button === 'number' && e.button > 0) return;
      if (e.target.closest('button, input, textarea, select, a, label, .card-more-popover')) return;
      const inTopBar = Boolean(e.target.closest('#learning-fs-topbar'));
      const inFlippedCard = ui.isFlipped && Boolean(e.target.closest('#active-flashcard'));
      if (!inTopBar && inFlippedCard) return;
      const containerEl = document.querySelector('main.container');
      const startScrollTop = containerEl ? containerEl.scrollTop : 0;
      if (!inTopBar && startScrollTop > 2) return;
      fsDownPtr = { id: e.pointerId, x: e.clientX, y: e.clientY, inTopBar };
    },
    { passive: true }
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      if (!fsDownPtr || fsDownPtr.id !== e.pointerId) return;
      const dx = e.clientX - fsDownPtr.x;
      const dy = e.clientY - fsDownPtr.y;
      const minDy = fsDownPtr.inTopBar ? 50 : 60;
      const wasInTopBar = fsDownPtr.inTopBar;
      fsDownPtr = null;
      if (!document.body.classList.contains('learning-fullscreen')) return;
      const containerEl = document.querySelector('main.container');
      if (!wasInTopBar && containerEl && containerEl.scrollTop > 2) return;
      if (dy > minDy && Math.abs(dy) > Math.abs(dx) * 1.35) {
        toggleLearningFullscreen(false);
      }
    },
    { passive: true }
  );
  document.addEventListener('pointercancel', () => {
    fsDownPtr = null;
  });
  document.getElementById('close-settings-btn').addEventListener('click', () => {
    modal.classList.add('hidden');
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
  document.getElementById('setting-daily-goal-slider')?.addEventListener('input', (e) => {
    const val = clampDailyGoal(e.target.value);
    const numEl = document.getElementById('setting-daily-goal');
    if (numEl) numEl.value = String(val);
    const stEl = document.getElementById('setting-daily-goal-status');
    const today = getTodayKey();
    const rev = state.streak?.todayDate === today ? Number(state.streak?.reviewedToday || 0) : 0;
    if (stEl) {
      stEl.textContent = rev >= val
        ? `Heute: ${rev} / ${val} ✓ (Streak gesichert)`
        : `Heute: ${rev} / ${val} (noch ${val - rev})`;
    }
  });
  document.getElementById('setting-daily-goal-slider')?.addEventListener('change', (e) => {
    applyDailyGoalChange(e.target.value, { rebuildDeck: true, silent: false });
  });
  document.getElementById('setting-daily-goal')?.addEventListener('change', (e) => {
    applyDailyGoalChange(e.target.value, { rebuildDeck: true, silent: false });
  });
  document.getElementById('reset-daily-goal-optimum-btn')?.addEventListener('click', () => {
    applyDailyGoalChange(OPTIMAL_DAILY_GOAL, { rebuildDeck: true, silent: false });
    showToast('Tagesziel auf Optimum (20 Karten/Tag) zurückgesetzt');
  });
  const bindNewQuotaInput = (id, key, label) => {
    document.getElementById(id)?.addEventListener('change', (e) => {
      const val = Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0)));
      e.target.value = String(val);
      state.settings[key] = val;
      persistState();
      ensureDailyDeck(true);
      syncTodayNewWordsToLoop();
      renderAll();
      dailyLoopController?.syncSamsungWidget?.();
      showToast(`${label}: ${val} pro Tag gespeichert`);
    });
  };
  bindNewQuotaInput('setting-new-challenging-quota', 'newChallengingPerDay', 'Anspruchsvolle Neuwörter');
  bindNewQuotaInput('setting-new-light-quota', 'newLightPerDay', 'Leichte / Ableitbare Neuwörter');
  document.querySelectorAll('#widget-icon-variant-group .widget-icon-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.iconVariant) || 1;
      const label = entitlementService.getAppIconVariantMeta(v)?.label || `Variante ${v}`;
      entitlementService.requestAccess('custom_app_icons', { variant: v }, {
        onAllowed: () => {
          applyWidgetAppearanceChange({ iconVariant: v });
          const hasAndroidBridge =
            typeof window !== 'undefined' && typeof window.AndroidWidget?.setAppIconVariant === 'function';
          showToast(
            hasAndroidBridge
              ? `App-Icon „${label}“ gewählt — tippe „App-Icon jetzt übernehmen“ oder verlasse die App`
              : `App-Icon „${label}“ in der Vorschau gespeichert (Launcher-Wechsel nur in der Android-App)`
          );
        },
      });
    });
  });
  document.getElementById('apply-app-icon-now-btn')?.addEventListener('click', () => {
    const cfg = getWidgetAppearance();
    const label = entitlementService.getAppIconVariantMeta(cfg.iconVariant)?.label || `Variante ${cfg.iconVariant}`;
    if (typeof window !== 'undefined' && typeof window.AndroidWidget?.applyAppIconNow === 'function') {
      try {
        window.AndroidWidget.applyAppIconNow(cfg.iconVariant);
        showToast(`App-Icon „${label}“ wird jetzt übernommen…`);
      } catch {
        showToast(`App-Icon „${label}“ konnte nicht direkt angewendet werden`);
      }
    } else {
      showToast(`App-Icon „${label}“: Launcher-Wechsel ist nur in der Android-App verfügbar`);
    }
  });
  document.getElementById('toggle-small-flame-swap-btn')?.addEventListener('click', () => {
    const cur = getWidgetAppearance();
    applyWidgetAppearanceChange({ flameSwap: !cur.small.flameSwap }, { pushAndroid: true, target: 'small' });
    showToast(cur.small.flameSwap
      ? 'Kleines Widget: Bernstein (aktiv) / Schwarz (aus)'
      : 'Kleines Widget getauscht: Schwarz (aktiv) / Bernstein (aus)');
  });
  document.querySelectorAll('#widget-glass-target-tabs .widget-target-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeWidgetGlassTarget = btn.dataset.widgetTarget === 'small' ? 'small' : 'large';
      renderWidgetGlassSettingsUi();
    });
  });
  const bindGlassSlider = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', (e) => {
      applyWidgetAppearanceChange({ [key]: Number(e.target.value) }, { pushAndroid: false });
    });
    el.addEventListener('change', (e) => {
      applyWidgetAppearanceChange({ [key]: Number(e.target.value) }, { pushAndroid: true });
    });
  };
  bindGlassSlider('setting-widget-opacity', 'opacity');
  bindGlassSlider('setting-widget-white-alpha', 'whiteAlpha');
  bindGlassSlider('setting-widget-black-alpha', 'blackAlpha');
  document.getElementById('reset-widget-glass-btn')?.addEventListener('click', () => {
    applyWidgetAppearanceChange(
      {
        iconVariant: DEFAULT_WIDGET_APPEARANCE.iconVariant,
        iconOpacity: DEFAULT_WIDGET_APPEARANCE.iconOpacity,
        large: { ...DEFAULT_WIDGET_APPEARANCE.large },
        small: { ...DEFAULT_WIDGET_APPEARANCE.small },
      },
      { pushAndroid: true }
    );
    showToast('Standard-Glas für Icon & Widgets wiederhergestellt');
  });

  // Entitlement Test-Schalter & Paywall Modal
  document.getElementById('setting-entitlement-mode')?.addEventListener('change', (e) => {
    const mode = e.target.value === 'free_preview' ? 'free_preview' : 'all_unlocked';
    entitlementService.setDevMode(mode);
    renderEntitlementSettingsUi();
    renderWidgetGlassSettingsUi();
    renderSettingsLanguageGrid();
    showToast(
      mode === 'free_preview'
        ? 'Free-Vorschau aktiv: Zusatz-Icons & 2. Sprache gesperrt'
        : 'Dev-Modus: Alle Pro-Funktionen freigeschaltet'
    );
  });

  const paywallModal = document.getElementById('entitlement-paywall-modal');
  const closePaywallModal = () => {
    pendingPaywallAction = null;
    paywallModal?.classList.add('hidden');
  };
  document.getElementById('paywall-cancel-btn')?.addEventListener('click', closePaywallModal);
  paywallModal?.addEventListener('click', (e) => {
    if (e.target === paywallModal) closePaywallModal();
  });
  document.getElementById('paywall-unlock-btn')?.addEventListener('click', async () => {
    const res = await entitlementService.purchaseFeature('custom_app_icons');
    if (res?.ok || res?.unlocked) {
      const action = pendingPaywallAction;
      pendingPaywallAction = null;
      paywallModal?.classList.add('hidden');
      renderEntitlementSettingsUi();
      renderWidgetGlassSettingsUi();
      renderSettingsLanguageGrid();
      if (typeof action === 'function') await action();
      showToast('Vocabeln Pro freigeschaltet');
    } else if (res?.error) {
      showToast(res.error);
    }
  });
  document.getElementById('paywall-restore-btn')?.addEventListener('click', async () => {
    const res = await entitlementService.restorePurchases();
    renderEntitlementSettingsUi();
    renderWidgetGlassSettingsUi();
    renderSettingsLanguageGrid();
    if (res?.restored) {
      paywallModal?.classList.add('hidden');
      showToast('Käufe erfolgreich wiederhergestellt');
    } else {
      showToast('Keine aktiven Käufe gefunden');
    }
  });

  // Lern-Sprachen & eigene Sprache in den Einstellungen
  const customLangForm = document.getElementById('custom-lang-form');
  document.getElementById('toggle-custom-lang-form-btn')?.addEventListener('click', () => {
    customLangForm?.classList.toggle('hidden');
  });
  document.getElementById('cancel-custom-lang-btn')?.addEventListener('click', () => {
    customLangForm?.classList.add('hidden');
  });
  document.getElementById('save-custom-lang-btn')?.addEventListener('click', async () => {
    const nameEl = document.getElementById('custom-lang-name');
    const codeEl = document.getElementById('custom-lang-code');
    const bcpEl = document.getElementById('custom-lang-bcp47');
    const rtlEl = document.getElementById('custom-lang-rtl');
    const nameDe = (nameEl?.value || '').trim();
    if (!nameDe) {
      showToast('Bitte gib einen Sprachnamen ein (z. B. Schwedisch)');
      nameEl?.focus();
      return;
    }
    const entry = createCustomLanguageEntry({
      code: (codeEl?.value || '').trim(),
      nameDe,
      bcp47: (bcpEl?.value || '').trim(),
      dir: rtlEl?.checked ? 'rtl' : 'ltr',
    });
    const curActive = getActiveLanguages();
    const doSave = async () => {
      const existingCustom = getCustomLanguages().filter((c) => c.code !== entry.code);
      state.settings.customLanguages = [...existingCustom, entry];
      if (!curActive.includes(entry.code)) {
        state.settings.activeLanguages = [...curActive, entry.code];
      }
      persistState();
      await syncActiveLanguagePacks();
      ensureDailyDeck(true);
      if (nameEl) nameEl.value = '';
      if (codeEl) codeEl.value = '';
      if (bcpEl) bcpEl.value = '';
      if (rtlEl) rtlEl.checked = false;
      customLangForm?.classList.add('hidden');
      renderSettingsLanguageGrid();
      renderAll();
      showToast(`${entry.nameDe} (${entry.shortBadge}) hinzugefügt`);
    };
    if (!curActive.includes(entry.code) && curActive.length >= 1) {
      entitlementService.requestAccess(
        'unlimited_languages',
        { nextCount: curActive.length + 1 },
        { onAllowed: doSave }
      );
    } else {
      await doSave();
    }
  });
  document.getElementById('reopen-onboarding-btn')?.addEventListener('click', () => {
    document.getElementById('settings-modal')?.classList.add('hidden');
    openLanguageOnboardingModal();
  });

  // Language Onboarding Modal Events
  const onboardingModal = document.getElementById('language-onboarding-modal');
  const finishOnboardingWithLanguages = async (langs) => {
    const normalized = Array.from(new Set((langs || []).map((l) => normalizeLangCode(l)).filter(Boolean)));
    state.settings.activeLanguages = normalized.length ? normalized : ['en', 'fr'];
    state.settings.onboardingCompleted = true;
    persistState();
    onboardingModal?.classList.add('hidden');
    await syncActiveLanguagePacks();
    ensureDailyDeck(true);
    syncTodayNewWordsToLoop();
    renderAll();
  };
  document.getElementById('onboarding-skip-btn')?.addEventListener('click', () => {
    finishOnboardingWithLanguages(['en', 'fr']);
  });
  document.getElementById('close-onboarding-btn')?.addEventListener('click', () => {
    finishOnboardingWithLanguages(onboardingDraftLanguages.length ? onboardingDraftLanguages : ['en', 'fr']);
  });
  onboardingModal?.addEventListener('click', (e) => {
    if (e.target === onboardingModal) {
      finishOnboardingWithLanguages(onboardingDraftLanguages.length ? onboardingDraftLanguages : ['en', 'fr']);
    }
  });
  document.getElementById('onboarding-confirm-btn')?.addEventListener('click', () => {
    const chosen = onboardingDraftLanguages.length ? onboardingDraftLanguages : ['en'];
    if (chosen.length > 1) {
      entitlementService.requestAccess(
        'unlimited_languages',
        { nextCount: chosen.length },
        { onAllowed: () => finishOnboardingWithLanguages(chosen) }
      );
    } else {
      finishOnboardingWithLanguages(chosen);
    }
  });
  document.getElementById('fsrs-opt-run-btn')?.addEventListener('click', async () => {
    const res = await fsrsOptimizerController.runOptimization({ force: true });
    renderFsrsOptimizerSettingsUi();
    if (res.isPersonalized) {
      showToast('Persönliche FSRS-6 Parameter (w₀–w₂₀) lokal aktiviert');
    } else if (res.totalReviews >= res.threshold) {
      showToast('FSRS-6 Prüfung abgeschlossen — Standard-Gewichte weiterhin optimal');
    }
  });
  document.getElementById('fsrs-opt-reset-btn')?.addEventListener('click', () => {
    fsrsOptimizerController.resetToDefaults();
    renderFsrsOptimizerSettingsUi();
    showToast('Offizielle FSRS-6 Standard-Gewichte wiederhergestellt');
  });
  document.getElementById('setting-speech-rate').addEventListener('input', (e) => {
    document.getElementById('speech-rate-val').textContent = `${Number(e.target.value).toFixed(2)}×`;
  });
  document.getElementById('setting-speech-lang')?.addEventListener('change', (e) => {
    populateEnglishVoiceSelect(e.target.value);
  });
  document.getElementById('test-voice-btn')?.addEventListener('click', async () => {
    const tempSettings = {
      ...state.settings,
      speechLang: document.getElementById('setting-speech-lang').value,
      speechRate: Number(document.getElementById('setting-speech-rate').value) || 0.95,
      preferredVoiceName: document.getElementById('setting-voice-name')?.value || '',
      simulateFailure: document.getElementById('setting-simulate').value,
    };
    const res = await routeTTS(
      'Good afternoon. This is a clear English pronunciation test for your Oxford vocabulary trainer.',
      tempSettings
    );
    updateRouterStatus(res.badge, res.stage, res.trace);
    showToast(`${res.badge}`);
  });
  abiturController.init();
  document.getElementById('save-settings-btn').addEventListener('click', () => {
    saveSettingsFromModal();
    modal.classList.add('hidden');
  });
  for (const keyInputId of ['key-gemini', 'key-google-tts', 'key-openai', 'key-anthropic', 'key-elevenlabs']) {
    const keyEl = document.getElementById(keyInputId);
    if (!keyEl) continue;
    let keySaveTimer = null;
    keyEl.addEventListener('input', () => {
      if (keySaveTimer) clearTimeout(keySaveTimer);
      keySaveTimer = setTimeout(() => {
        saveSettingsFromModal({ silent: true });
      }, 250);
    });
    keyEl.addEventListener('change', () => {
      if (keySaveTimer) clearTimeout(keySaveTimer);
      saveSettingsFromModal({ silent: true });
      const statusEl = document.getElementById('api-connection-status');
      if (statusEl) statusEl.textContent = '✓ Key lokal gespeichert — klicke „live anhören“ zum Testen.';
    });
  }
  document.getElementById('setting-ai-voice')?.addEventListener('change', (e) => {
    const chosen = setSelectedVoiceId(e.target.value);
    const statusEl = document.getElementById('api-connection-status');
    if (statusEl) statusEl.textContent = `✓ KI-Stimme auf ${chosen} umgestellt — klicke „live anhören“ zum Probehören.`;
  });
  document.getElementById('test-api-connection-btn')?.addEventListener('click', async () => {
    saveSettingsFromModal({ silent: true });
    const btn = document.getElementById('test-api-connection-btn');
    const statusEl = document.getElementById('api-connection-status');
    const apiKey = state.settings.geminiApiKey;
    const chosenVoice = getSelectedVoiceId() || 'Fenrir';
    if (!apiKey) {
      if (statusEl) statusEl.textContent = 'Bitte zuerst einen Gemini API-Key (AQ.… oder AIza…) einfügen.';
      showToast('Bitte zuerst einen Gemini API-Key eintragen.');
      return;
    }
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = `Prüfe Gemini 3.8 + ${chosenVoice} Studio-TTS (AI Studio & Vertex Express)…`;
    try {
      const res = await testGeminiConnection(apiKey, {
        testTts: true,
        voiceId: chosenVoice,
        sampleText: `Bonjour ! Ich bin ${chosenVoice} mit Gemini Studio-Audio. Deine Aussprache klingt jetzt glasklar.`,
      });
      if (res.ok) {
        let playNote = '';
        if (res.ttsOk && res.ttsBlob) {
          try {
            await playAudioBlob(res.ttsBlob, state.settings.speechRate || 0.95);
            playNote = ' (wurde abgespielt)';
          } catch {
            playNote = ' (Audio bereit)';
          }
        }
        const ttsMsg = res.ttsOk
          ? `${res.ttsModel || 'gemini-3.8-flash-tts'} · ${res.ttsVoice} aktiv${playNote}`
          : `Text aktiv · Studio-TTS blockiert (${res.ttsError?.slice(0, 80) || 'Quota/Billing prüfen'})`;
        const summary = `✓ Verbunden via ${res.surfaceLabel} (${res.textModel}, ${res.latencyMs} ms) · ${ttsMsg}`;
        if (statusEl) statusEl.textContent = summary;
        updateRouterStatus(
          res.ttsOk ? `${res.ttsModel || 'Gemini 3.8 TTS'} (${res.ttsVoice})` : `Gemini ${res.surfaceLabel}`,
          1,
          [summary]
        );
        showToast(res.ttsOk ? `${res.ttsVoice} (${res.ttsModel}) läuft!` : `✓ Text OK · TTS-Hinweis: ${res.ttsError?.slice(0, 60)}`);
      } else {
        const errTxt = `✗ Verbindung fehlgeschlagen (HTTP ${res.status || 0}): ${res.error || 'Key prüfen'}`;
        if (statusEl) statusEl.textContent = errTxt;
        showToast(errTxt);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('run-fallback-test-btn').addEventListener('click', runFallbackDiagnostics);

  document.getElementById('live-dictation-btn')?.addEventListener('click', () => {
    uxAssistantController.toggleLiveDictation();
  });

  document.getElementById('ux-ai-chat-btn')?.addEventListener('click', () => {
    uxAssistantController.toggleChatDrawer();
  });

  document.getElementById('app-update-migrate-btn')?.addEventListener('click', () => {
    uxAssistantController.performSafeUpdateAndMigrate();
  });

  document.getElementById('quick-save-progress-btn')?.addEventListener('click', () => {
    backupSyncController.saveLearningState({ silent: false, downloadInBrowser: true });
  });

  document.getElementById('add-filtered-loop-btn')?.addEventListener('click', () => {
    const ids = (ui.lastFilteredIds || []).filter((id) => !dailyLoopController.isOptedIn(id)).slice(0, 30);
    dailyLoopController.bulkAddToLoop(ids);
    renderManager();
    renderHeaderStats();
  });

  document.getElementById('export-progress-btn').addEventListener('click', () => {
    backupSyncController.saveLearningState({ silent: false, downloadInBrowser: true });
  });

  const progressFileInput = document.getElementById('import-progress-file');
  document.getElementById('import-progress-btn').addEventListener('click', () => {
    backupSyncController.triggerLoadFromBackup(progressFileInput);
  });
  progressFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      applyUnifiedBackupSnapshot(parsed, file.name);
      showToast('Backup inkl. Daily Loop & Abitur-Katalog wiederhergestellt');
    } catch (err) {
      updateRouterStatus(`Backup-Fehler: ${err.message}`, 3, [err.message]);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('clear-img-cache-btn').addEventListener('click', () => {
    state.imageCache = {};
    persistState();
    renderAll();
  });
  {
    const resetModal = document.getElementById('reset-confirm-modal');
    const stepInd = document.getElementById('reset-step-indicator');
    const step1 = document.getElementById('reset-step-1');
    const step2 = document.getElementById('reset-step-2');
    const step3 = document.getElementById('reset-step-3');
    const ackBox = document.getElementById('reset-ack-checkbox');
    const next1Btn = document.getElementById('reset-next-step1-btn');
    const next2Btn = document.getElementById('reset-next-step2-btn');
    const finalBtn = document.getElementById('reset-final-confirm-btn');
    const passInput = document.getElementById('reset-passcode-input');
    const passHint = document.getElementById('reset-passcode-hint');
    const passErr = document.getElementById('reset-passcode-error');
    let finalLockTimer = null;

    const closeResetModal = () => {
      if (finalLockTimer) {
        clearInterval(finalLockTimer);
        finalLockTimer = null;
      }
      resetModal?.classList.add('hidden');
    };

    const showResetStep = (step) => {
      if (finalLockTimer) {
        clearInterval(finalLockTimer);
        finalLockTimer = null;
      }
      step1?.classList.toggle('hidden', step !== 1);
      step2?.classList.toggle('hidden', step !== 2);
      step3?.classList.toggle('hidden', step !== 3);
      next1Btn?.classList.toggle('hidden', step !== 1);
      next2Btn?.classList.toggle('hidden', step !== 2);
      finalBtn?.classList.toggle('hidden', step !== 3);
      if (stepInd) {
        stepInd.textContent =
          step === 1
            ? 'Schritt 1 von 3 · Sicherheitsprüfung'
            : step === 2
              ? 'Schritt 2 von 3 · Passwort-Freigabe'
              : 'Schritt 3 von 3 · Endgültige Bestätigung';
      }
      if (step === 1) {
        if (ackBox) ackBox.checked = false;
        if (next1Btn) next1Btn.disabled = true;
      } else if (step === 2) {
        const hasCustom = Boolean(String(state.settings.resetPasscode || '').trim());
        if (passHint) {
          passHint.textContent = hasCustom
            ? 'Bitte gib dein festgelegtes Lösch-Passwort ein:'
            : 'Bitte gib zur Freigabe das Sicherheits-Passwort „LÖSCHEN“ ein (oder lege in den Einstellungen ein eigenes fest):';
        }
        if (passInput) {
          passInput.value = '';
          setTimeout(() => passInput.focus(), 40);
        }
        passErr?.classList.add('hidden');
      } else if (step === 3 && finalBtn) {
        let secs = 2;
        finalBtn.disabled = true;
        finalBtn.textContent = `Endgültig löschen (${secs}s)`;
        finalLockTimer = setInterval(() => {
          secs -= 1;
          if (secs <= 0) {
            clearInterval(finalLockTimer);
            finalLockTimer = null;
            finalBtn.disabled = false;
            finalBtn.textContent = 'Endgültig löschen';
          } else {
            finalBtn.textContent = `Endgültig löschen (${secs}s)`;
          }
        }, 1000);
      }
    };

    document.getElementById('reset-all-btn')?.addEventListener('click', () => {
      const learnedCount = Object.keys(state.progress || {}).length;
      const streakDays = Number(state.streak?.count || 0);
      const impactEl = document.getElementById('reset-impact-summary');
      if (impactEl) {
        impactEl.textContent = `Betroffen: ${learnedCount} gelernte Vokabeln und ${streakDays} Streak-Tage.`;
      }
      showResetStep(1);
      resetModal?.classList.remove('hidden');
    });

    ackBox?.addEventListener('change', () => {
      if (next1Btn) next1Btn.disabled = !ackBox.checked;
    });

    document.getElementById('reset-backup-first-btn')?.addEventListener('click', () => {
      backupSyncController.saveLearningState({ silent: false, downloadInBrowser: true });
    });

    next1Btn?.addEventListener('click', () => {
      if (ackBox?.checked) showResetStep(2);
    });

    const verifyPassAndAdvance = () => {
      const entered = String(passInput?.value || '').trim();
      const customPass = String(state.settings.resetPasscode || '').trim();
      const expected = customPass || 'LÖSCHEN';
      const matches = customPass ? entered === expected : entered.toUpperCase() === expected;
      if (!matches) {
        if (passErr) {
          passErr.textContent = customPass
            ? 'Passwort stimmt nicht überein.'
            : 'Ungültig — bitte „LÖSCHEN“ eingeben.';
          passErr.classList.remove('hidden');
        }
        return;
      }
      showResetStep(3);
    };

    next2Btn?.addEventListener('click', verifyPassAndAdvance);
    passInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        verifyPassAndAdvance();
      }
    });

    finalBtn?.addEventListener('click', () => {
      const keepSettings = { ...state.settings };
      const keepCustom = [...state.customWords];
      state = getFreshState();
      state.settings = keepSettings;
      state.customWords = keepCustom;
      ui.triageHistory = [];
      ensureDailyDeck(true);
      persistState();
      renderAll();
      closeResetModal();
      modal.classList.add('hidden');
      showToast('Lernstand vollständig zurückgesetzt');
    });

    document.getElementById('reset-cancel-btn')?.addEventListener('click', closeResetModal);
    document.getElementById('reset-modal-close-btn')?.addEventListener('click', closeResetModal);
  }

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!modal.classList.contains('hidden')) {
      if (e.key === 'Escape') modal.classList.add('hidden');
      return;
    }
    if (shortcutsModal && !shortcutsModal.classList.contains('hidden')) {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        shortcutsModal.classList.add('hidden');
      }
      return;
    }
    if (vocabEditorModal && !vocabEditorModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeVocabEditor();
      return;
    }
    if (jsonEditorModal && !jsonEditorModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeJsonEditor();
      return;
    }
    if (folderActionModal && !folderActionModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeFolderModal();
      return;
    }
    if (statsModal && !statsModal.classList.contains('hidden')) {
      if (e.key === 'Escape' || e.key.toLowerCase() === 's') {
        e.preventDefault();
        statsModal.classList.add('hidden');
      }
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      shortcutsModal?.classList.remove('hidden');
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      openStatsModal();
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.code === 'Digit1') {
        e.preventDefault();
        switchToTab('daily-classic');
        return;
      }
      if (e.code === 'Digit2') {
        e.preventDefault();
        switchToTab('triage');
        return;
      }
      if (e.code === 'Digit3') {
        e.preventDefault();
        switchToTab('folders');
        return;
      }
      if (e.code === 'Digit4') {
        e.preventDefault();
        switchToTab('manager');
        return;
      }
      if (e.code === 'Digit5') {
        e.preventDefault();
        switchToTab('abitur');
        return;
      }
      if (e.code === 'Digit6') {
        e.preventDefault();
        switchToTab('feed');
        return;
      }
    }

    if (ui.activeTab === 'manager' && e.key === '/') {
      e.preventDefault();
      document.getElementById('manager-search')?.focus();
      return;
    }

    if (ui.activeTab === 'triage') {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        executeTriageDecision('mastered');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        executeTriageDecision('learning');
      } else if (e.code === 'Space') {
        e.preventDefault();
        ui.triagePeek = !ui.triagePeek;
        renderTriage();
      } else if (e.key.toLowerCase() === 'a') {
        const w = getTriageQueue()[0];
        if (w) handleSpeak(w.word, 'vocab', w.language);
      } else if (e.key.toLowerCase() === 'z') {
        undoTriage();
      }
      return;
    }

    if (ui.activeTab === 'daily' && ui.dailyEngineMode === 'classic') {
      const id = state.dailyDeck?.queue?.[0];
      const w = id ? getVocabById(id) : null;
      if (!w) return;

      if (e.code === 'Space') {
        e.preventDefault();
        ui.isFlipped = !ui.isFlipped;
        renderDailyStage();
        if (ui.isFlipped && state.settings.autoLoadImage && !state.imageCache[w.id]) {
          handleLoadVisual(w, false);
        }
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        handleSpeak(w.word, 'vocab', w.language);
      } else if (e.key.toLowerCase() === 'r' && ui.isFlipped && w.example) {
        e.preventDefault();
        handleSpeak(w.example, 'examples', w.language);
      } else if (e.key.toLowerCase() === 'c' && !ui.isFlipped) {
        e.preventDefault();
        ui.showContextHint = !ui.showContextHint;
        renderDailyStage();
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        toggleListeningMode();
      } else if (e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggleDirectionMode();
      } else if (e.key.toLowerCase() === 'e') {
        e.preventDefault();
        toggleClozeMode();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const micToggle = document.getElementById('global-mic-toggle');
        if (micToggle) {
          micToggle.checked = !micToggle.checked;
          micToggle.dispatchEvent(new Event('change'));
        }
      } else if (e.key.toLowerCase() === 'i' && ui.isFlipped) {
        e.preventDefault();
        handleLoadVisual(w, !!state.imageCache[w.id]);
      } else if (ui.isFlipped && e.key === '1') {
        e.preventDefault();
        rateDailyCard(w.id, 'again');
      } else if (ui.isFlipped && e.key === '2') {
        e.preventDefault();
        rateDailyCard(w.id, 'hard');
      } else if (ui.isFlipped && e.key === '3') {
        e.preventDefault();
        rateDailyCard(w.id, 'good');
      } else if (ui.isFlipped && e.key === '4') {
        e.preventDefault();
        rateDailyCard(w.id, 'perfect');
      }
    }
  });
}

// ============================================================================
// PWA INSTALLATION & SERVICE WORKER
// ============================================================================

let deferredInstallPrompt = null;

function updatePwaInstallUi() {
  const topBtn = document.getElementById('pwa-install-btn');
  const setBtn = document.getElementById('settings-pwa-install-btn');
  const statusEl = document.getElementById('pwa-status-text');
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (topBtn) {
    topBtn.classList.toggle('hidden', isStandalone || !deferredInstallPrompt);
  }
  if (statusEl) {
    if (isStandalone) {
      statusEl.textContent = 'Läuft bereits im installierten App-Modus (Standalone + Offline-Cache).';
    } else if (deferredInstallPrompt) {
      statusEl.textContent = 'Installationsbereit — tippe auf „Jetzt als App installieren“ für Startbildschirm / Desktop.';
    } else {
      statusEl.textContent =
        'Offline-PWA aktiv: Auf iPhone/iPad (Safari) über „Teilen → Zum Home-Bildschirm“ oder im Browser-Menü „App installieren“.';
    }
  }
  if (setBtn) {
    setBtn.disabled = isStandalone;
    setBtn.textContent = isStandalone
      ? 'Bereits als App installiert'
      : deferredInstallPrompt
        ? 'Jetzt als App installieren'
        : 'Installations-Anleitung anzeigen';
  }
}

async function triggerPwaInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    updatePwaInstallUi();
    if (res?.outcome === 'accepted') {
      showToast('Vocabeln wird als eigenständige App installiert.');
    }
    return;
  }
  const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  showToast(
    isApple
      ? 'Safari: Unten auf Teilen → „Zum Home-Bildschirm“ tippen!'
      : 'Browser-Menü (⋮) → „App installieren“ / „Zum Startbildschirm hinzufügen“ wählen!'
  );
}

function initPwa() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // ignore on unsupported environments
    });
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updatePwaInstallUi();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updatePwaInstallUi();
    showToast('Oxford 5000 erfolgreich als App installiert!');
  });
  document.getElementById('pwa-install-btn')?.addEventListener('click', triggerPwaInstall);
  document.getElementById('settings-pwa-install-btn')?.addEventListener('click', triggerPwaInstall);
  updatePwaInstallUi();
}

// ============================================================================
// INIT
// ============================================================================

async function init() {
  initPwa();
  await loadGrammarRules();
  learnerProfileController.refresh();
  wireStaticEvents();
  initFirebaseApp().catch(() => {});
  let openWidgetSettingsOnStart = false;
  try {
    const bust = Date.now();
    const settingsRes = await fetch(`./data/settings.json?v=${bust}`).catch(() => null);
    if (settingsRes && settingsRes.ok) {
      const loadedDefaults = await settingsRes.json().catch(() => null);
      if (loadedDefaults && typeof loadedDefaults === 'object') {
        softcodeDefaultSettings = { ...DEFAULT_SETTINGS, ...loadedDefaults };
        state.settings = { ...softcodeDefaultSettings, ...(state.settings || {}) };
      }
    }
    state.settings.dailyLimit = clampDailyGoal(state.settings.dailyLimit);

    await syncActiveLanguagePacks({ bust });
    installCrossMiniSpeakHandler((text, lang, rate) => speakLanguageText(text, lang, rate));

    migrateLegacyFolders();
    const mergedFolders = getAllFolders();
    if (!ui.activeFolderId || !getFolderById(mergedFolders, ui.activeFolderId)) {
      ui.activeFolderId = findDeepestFolderId(mergedFolders) || getRootFolderId(mergedFolders);
    }

    ensureDailyDeck(false);
    syncTodayNewWordsToLoop();

    // Complete pending "Jetzt aktualisieren" auto-migration if triggered, else auto-restore on fresh install
    const migrated = uxAssistantController.completePendingMigrationAfterReload();
    if (!migrated) {
      const prevLangSig = JSON.stringify(getActiveLanguages());
      await backupSyncController.tryAutoRestoreOnStartup().catch(() => {});
      if (JSON.stringify(getActiveLanguages()) !== prevLangSig) {
        await syncActiveLanguagePacks({ bust });
      }
    }

    state.settings.dailyLimit = clampDailyGoal(state.settings.dailyLimit);
    dailyLoopController.setDailyCap?.(state.settings.dailyLimit);
    reconcileStreakWithDailyGoal({ announce: false });
    fsrsOptimizerController.init();

    // Honor deep-link tab when launched from the Samsung One UI Home-Screen Widget (?tab=loop, ?tab=daily-review, ?tab=podcast, ?tab=widget-settings)
    try {
      const params = new URLSearchParams(window.location.search);
      const deepTab = params.get('tab') || (window.location.hash || '').replace(/^#/, '');
      if (deepTab === 'widget-settings') {
        openWidgetSettingsOnStart = true;
      } else if (['today', 'learn', 'reader', 'podcast', 'abitur', 'daily', 'daily-classic', 'daily-review', 'daily-ash', 'triage', 'folders', 'manager', 'loop', 'feed'].includes(deepTab)) {
        if (deepTab === 'today' || deepTab === 'loop') ui.activeTab = 'loop';
        else if (deepTab === 'learn') ui.activeTab = ui.lastLearnView || 'manager';
        else if (deepTab === 'daily-review') {
          prepareDailyReviewSession();
          ui.activeTab = 'daily';
          ui.dailyEngineMode = 'classic';
          ui.lastTodayView = 'daily-classic';
        } else if (deepTab === 'daily' || deepTab === 'daily-classic') {
          ui.activeTab = 'daily';
          ui.dailyEngineMode = 'classic';
        } else if (deepTab === 'daily-ash') {
          ui.activeTab = 'daily';
          ui.dailyEngineMode = 'ash';
        } else {
          ui.activeTab = deepTab;
        }
      }
    } catch {
      // ignore
    }

    syncLanguageAwareChrome();
    renderAll();
    dailyLoopController.syncSamsungWidget();

    if (openWidgetSettingsOnStart) {
      openSettingsModal();
      activateSettingsTab('widgets');
      setTimeout(() => {
        document.getElementById('settings-widget-glass-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else {
      const hasExistingData =
        Object.keys(state.progress || {}).length > 0 || (state.customWords || []).length > 0;
      if (hasExistingData && !state.settings.onboardingCompleted) {
        state.settings.onboardingCompleted = true;
        persistState();
      } else if (!state.settings.onboardingCompleted && !hasExistingData) {
        openLanguageOnboardingModal();
      }
    }
  } catch (err) {
    const fallbackEl = document.getElementById('loop-stage') || document.getElementById('daily-stage');
    if (fallbackEl) {
      fallbackEl.innerHTML = `
      <div class="card state-card">
        <h2>Fehler beim Laden der Lerndaten</h2>
        <p class="muted">${escapeHtml(err.message)}</p>
      </div>
    `;
    }
  }
}

init();
