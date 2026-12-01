/**
 * Dopamine Audio/Video Swipe Feed — Database Schema & Authentic Native-Speaker Clip Library
 *
 * Fits seamlessly into the localStorage-first PWA architecture while also exporting a
 * normalized SQL DDL schema (`DOPAMINE_FEED_SQL_SCHEMA`) ready for PostgreSQL / Supabase migration.
 */

export const FEED_STORAGE_KEY = 'oxford5000_dopamine_feed_v1';

/**
 * Reference SQL Schema (PostgreSQL / Supabase) for Clips, User-Vocab-Status & Telemetry-Events.
 * Mirrors the exact client-side JSON document schema used in localStorage.
 */
export const DOPAMINE_FEED_SQL_SCHEMA = `
-- 1. Native-Speaker Audio/Video Clips
CREATE TABLE IF NOT EXISTS feed_clips (
  id                TEXT PRIMARY KEY,
  language          TEXT NOT NULL CHECK (language IN ('fr', 'en')),
  speaker_handle    TEXT NOT NULL,
  speaker_name      TEXT NOT NULL,
  speaker_city      TEXT,
  speaker_accent    TEXT,
  media_type        TEXT NOT NULL DEFAULT 'audio_visual',
  audio_url         TEXT,
  video_url         TEXT,
  duration_sec      REAL NOT NULL,
  topic_tags        TEXT[] NOT NULL DEFAULT '{}',
  difficulty_score  REAL NOT NULL CHECK (difficulty_score >= 0 AND difficulty_score <= 1),
  cefr_level        TEXT NOT NULL,
  segments_json     JSONB NOT NULL,
  target_lemmas     TEXT[] NOT NULL DEFAULT '{}',
  is_ai_generated   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. User Vocabulary Status (Implicit Word Taps + Invisible Spaced Repetition)
CREATE TABLE IF NOT EXISTS user_vocab_status (
  user_id           TEXT NOT NULL,
  lemma             TEXT NOT NULL,
  language          TEXT NOT NULL CHECK (language IN ('fr', 'en')),
  status            TEXT NOT NULL CHECK (status IN ('known', 'interesting_unknown', 'wobbly', 'mastered')),
  tap_count         INTEGER NOT NULL DEFAULT 0,
  last_tapped_at    TIMESTAMPTZ,
  next_reexposure_at TIMESTAMPTZ,
  seen_in_clip_ids  TEXT[] NOT NULL DEFAULT '{}',
  last_speaker_handles TEXT[] NOT NULL DEFAULT '{}',
  context_note      TEXT,
  translation_de    TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, language, lemma)
);

-- 3. Implicit Telemetry Events ("Sucht-Sensor")
CREATE TABLE IF NOT EXISTS feed_telemetry_events (
  id                UUID PRIMARY KEY,
  user_id           TEXT NOT NULL,
  clip_id           TEXT NOT NULL REFERENCES feed_clips(id) ON DELETE CASCADE,
  language          TEXT NOT NULL,
  clip_duration_sec REAL NOT NULL,
  dwell_time_sec    REAL NOT NULL,
  dwell_ratio       REAL NOT NULL,
  replay_count      INTEGER NOT NULL DEFAULT 0,
  word_taps         JSONB NOT NULL DEFAULT '[]',
  long_press_count  INTEGER NOT NULL DEFAULT 0,
  swipe_speed_ms    INTEGER,
  aha_moment        BOOLEAN NOT NULL DEFAULT FALSE,
  topic_tags        TEXT[] NOT NULL DEFAULT '{}',
  difficulty_score  REAL NOT NULL,
  comprehension_est REAL,
  engagement_score  REAL NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_telemetry_user_time ON feed_telemetry_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vocab_reexposure ON user_vocab_status (user_id, status, next_reexposure_at);
`;

export const FEED_TOPICS = [
  { id: 'alltag', label: 'Alltag', emoji: '☕' },
  { id: 'humor', label: 'Humor', emoji: '😂' },
  { id: 'kochen', label: 'Kochen & Essen', emoji: '🥐' },
  { id: 'reisen', label: 'Reisen', emoji: '🚆' },
  { id: 'storytelling', label: 'Storytelling', emoji: '🎙️' },
  { id: 'kultur', label: 'Kultur & Slang', emoji: '🎬' },
];

export const CEFR_TO_DIFFICULTY = {
  A1: 0.12,
  A2: 0.25,
  B1: 0.45,
  B2: 0.68,
  C1: 0.85,
  C2: 0.95,
};

/**
 * Normalizes a word to a clean lookup lemma (accent-preserving for display, normalized key for matching).
 */
export function normalizeLemmaKey(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9'-]/g, '')
    .trim();
}

/**
 * Tokenizes a subtitle sentence while preserving punctuation and attaching rich glossary annotations
 * when a word matches an entry in the clip's glossary.
 */
export function buildInteractiveTokens(text, glossary = {}) {
  const normalizedGlossary = new Map();
  for (const [k, v] of Object.entries(glossary || {})) {
    normalizedGlossary.set(normalizeLemmaKey(k), { key: k, ...v });
  }

  // Split into words (including French/English apostrophes and hyphens) and separators
  const parts = String(text || '').match(/[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ0-9]+(?:[’'-][A-Za-zÀ-ÖØ-öø-ÿœŒæÆ0-9]+)*|[^A-Za-zÀ-ÖØ-öø-ÿœŒæÆ0-9]+/g) || [];
  return parts.map((chunk) => {
    const isWord = /[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]/.test(chunk);
    if (!isWord) {
      return { surface: chunk, isWord: false };
    }
    const cleanKey = normalizeLemmaKey(chunk);
    // Also check stripped elision prefix like "l'ambiance" -> "ambiance", "d'accord" -> "accord"
    const withoutElision = cleanKey.includes("'") ? cleanKey.split("'").slice(1).join("'") : cleanKey;
    const hit = normalizedGlossary.get(cleanKey) || normalizedGlossary.get(withoutElision) || null;
    return {
      surface: chunk,
      isWord: true,
      lemma: hit?.lemma || (withoutElision.length >= 3 ? withoutElision : cleanKey),
      translationDe: hit?.translationDe || '',
      contextNote: hit?.contextNote || '',
      cefr: hit?.cefr || 'A2',
      isSlang: Boolean(hit?.isSlang),
    };
  });
}

/**
 * Curated Library of 24 Authentic Native-Speaker Clips (12 French + 12 English).
 * Deliberately spans Easy (Confidence Boosters ~0.18–0.30), Flow-Zone (~0.45–0.70), and Stretch (~0.78–0.90)
 * AND shares key slang/idiom lemmas across DIFFERENT speakers to power Invisible Spaced Repetition!
 */
export const CURATED_FEED_CLIPS = [
  // =========================================================================
  // FRENCH AUTHENTIC CLIPS (12) — Paris, Lyon, Marseille, Montréal
  // =========================================================================
  {
    id: 'fr-reel-01',
    language: 'fr',
    speaker: {
      name: 'Camille',
      handle: '@camille.paris',
      city: 'Paris 11e',
      accent: 'Parisien naturel',
      avatarEmoji: '🥐',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #1e3a8a 48%, #7c2d12 100%)',
    durationSec: 13,
    topicTags: ['alltag', 'humor'],
    difficultyScore: 0.24,
    cefrLevel: 'A2',
    hookLine: 'Le matin dans le métro parisien...',
    targetVocabLemmas: ['du coup', 'flemme', 'café'],
    glossary: {
      'du coup': { lemma: 'du coup', translationDe: 'also / deswegen / folglich', contextNote: 'Das meistgenutzte französische Füll- und Übergangswort im echten Alltag!', cefr: 'B1', isSlang: true },
      'flemme': { lemma: 'flemme', translationDe: 'Null-Bock / Faulheit', contextNote: '« Avoir la flemme » = absolut keine Lust haben (extrem häufig im Alltag).', cefr: 'B1', isSlang: true },
      'raté': { lemma: 'rater', translationDe: 'verpasst', contextNote: 'Umgangssprachlich für einen Zug, Bus oder Termin verpassen.', cefr: 'A2', isSlang: false },
      'métro': { lemma: 'métro', translationDe: 'U-Bahn', contextNote: 'Pariser Lebensader – morgens immer im Sprint.', cefr: 'A1', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.5,
        text: "Franchement, ce matin j'avais trop la flemme de me lever.",
        translationDe: 'Ganz ehrlich, heute Morgen hatte ich absolut keinen Bock aufzustehen.',
      },
      {
        startSec: 4.5,
        endSec: 9.0,
        text: "Du coup, j'ai raté mon métro à deux secondes près.",
        translationDe: 'Deswegen habe ich meine U-Bahn um zwei Sekunden verpasst.',
      },
      {
        startSec: 9.0,
        endSec: 13.0,
        text: "Mais bon, j'ai pris un café chaud et la journée repart bien !",
        translationDe: 'Aber naja, ich habe mir einen heißen Kaffee geholt und der Tag läuft wieder!',
      },
    ],
  },
  {
    id: 'fr-reel-02',
    language: 'fr',
    speaker: {
      name: 'Théo',
      handle: '@theo.cuisine',
      city: 'Lyon',
      accent: 'Lyonnais chaleureux',
      avatarEmoji: '🍳',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #1c1917 0%, #9a3412 52%, #ca8a04 100%)',
    durationSec: 15,
    topicTags: ['kochen', 'alltag'],
    difficultyScore: 0.54,
    cefrLevel: 'B1',
    hookLine: 'Mon secret pour des pâtes de minuit 🍝',
    targetVocabLemmas: ['carrément', 'bluffant', 'poêle', 'du coup'],
    glossary: {
      'carrément': { lemma: 'carrément', translationDe: 'total / absolut / echt krass', contextNote: 'Verstärker im gesprochenen Französisch (wie „voll“ oder „definitiv“).', cefr: 'B2', isSlang: true },
      'bluffant': { lemma: 'bluffant', translationDe: 'verblüffend / haut dich um', contextNote: 'Sehr beliebt, wenn etwas überraschend gut schmeckt oder klappt.', cefr: 'B2', isSlang: true },
      'poêle': { lemma: 'poêle', translationDe: 'Bratpfanne', contextNote: 'Achtung: la poêle (Pfanne) vs. le poêle (Ofen).', cefr: 'B1', isSlang: false },
      'du coup': { lemma: 'du coup', translationDe: 'also / folglich', contextNote: 'Verbindet locker Ursache und Folge beim Erzählen.', cefr: 'B1', isSlang: true },
      'gousse': { lemma: 'gousse', translationDe: 'Knoblauchzehe', contextNote: 'Une gousse d’ail — unverzichtbar beim Kochen.', cefr: 'B2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "Quand il est minuit et que t'as rien dans le frigo, écoute cette astuce.",
        translationDe: 'Wenn es Mitternacht ist und du nichts im Kühlschrank hast, hör dir diesen Trick an.',
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: "Tu fais revenir une gousse d'ail dans la poêle avec un peu de beurre demi-sel.",
        translationDe: 'Du brätst eine Knoblauchzehe mit etwas gesalzener Butter in der Pfanne an.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "Du coup, les pâtes deviennent carrément crémeuses, le résultat est bluffant !",
        translationDe: 'Dadurch werden die Nudeln total cremig, das Ergebnis haut dich echt um!',
      },
    ],
  },
  {
    id: 'fr-reel-03',
    language: 'fr',
    speaker: {
      name: 'Inès',
      handle: '@ines.marseille',
      city: 'Marseille',
      accent: 'Sud / Marseille',
      avatarEmoji: '🌊',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0c4a6e 0%, #0284c7 50%, #0f172a 100%)',
    durationSec: 16,
    topicTags: ['reisen', 'storytelling'],
    difficultyScore: 0.62,
    cefrLevel: 'B2',
    hookLine: 'Le train qui m’a sauvé mes vacances...',
    targetVocabLemmas: ['ouf', 'galère', 'bourre', 'kiffer'],
    glossary: {
      'ouf': { lemma: 'ouf', translationDe: 'verrückt / krass (Verlan von fou)', contextNote: '« Un truc de ouf » = etwas total Verrücktes/Geniales.', cefr: 'B2', isSlang: true },
      'galère': { lemma: 'galère', translationDe: 'Stress / Mühe / Chaos', contextNote: '« Quelle galère ! » = Was für ein Mist/Aufwand!', cefr: 'B2', isSlang: true },
      'bourre': { lemma: 'bourre', translationDe: 'zu spät dran (être à la bourre)', contextNote: 'Typischer Alltagsslang für „in Verzug sein“.', cefr: 'B2', isSlang: true },
      'kiffer': { lemma: 'kiffer', translationDe: 'lieben / mega feiern', contextNote: 'Aus dem Arabischen ins moderne Französisch gewandert — super geläufig.', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.5,
        text: "Hier, j'étais complètement à la bourre pour mon TGV vers Marseille, quelle galère !",
        translationDe: 'Gestern war ich komplett zu spät dran für meinen TGV nach Marseille, was für ein Stress!',
      },
      {
        startSec: 5.5,
        endSec: 11.0,
        text: "Mais un truc de ouf : le contrôleur m'a attendue et m'a même trouvé une place fenêtre.",
        translationDe: 'Aber was für ein verrücktes Ding: Der Schaffner hat auf mich gewartet und mir sogar einen Fensterplatz gesucht.',
      },
      {
        startSec: 11.0,
        endSec: 16.0,
        text: "Avec la vue sur la mer au coucher du soleil, j'ai trop kiffé le trajet.",
        translationDe: 'Mit dem Meerblick bei Sonnenuntergang habe ich die Fahrt mega gefeiert.',
      },
    ],
  },
  {
    id: 'fr-reel-04',
    language: 'fr',
    speaker: {
      name: 'Lucas',
      handle: '@lucas.standup',
      city: 'Paris',
      accent: 'Stand-up rapide',
      avatarEmoji: '🎤',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #312e81 0%, #6d28d9 52%, #18181b 100%)',
    durationSec: 15,
    topicTags: ['humor', 'kultur'],
    difficultyScore: 0.66,
    cefrLevel: 'B2',
    hookLine: 'Pourquoi les Français disent « bref » toutes les 10 secondes',
    targetVocabLemmas: ['bref', 'grave', 'abusé', 'flemme'],
    glossary: {
      'bref': { lemma: 'bref', translationDe: 'kurz gesagt / wie auch immer', contextNote: 'Rettet dich in jedem Gespräch, wenn du den Faden verloren hast.', cefr: 'B1', isSlang: true },
      'grave': { lemma: 'grave', translationDe: 'total / voll / extrem', contextNote: 'Als Antwort allein: « Grave ! » = „Absolut, stimmt total!“', cefr: 'B2', isSlang: true },
      'abusé': { lemma: 'abusé', translationDe: 'übertrieben / krass / unverschämt', contextNote: '« C’est abusé ! » = Das ist echt übertrieben!', cefr: 'B2', isSlang: true },
      'flemme': { lemma: 'flemme', translationDe: 'keine Lust / Null-Bock', contextNote: 'Wiederholung von anderem Sprecher (Invisible Spaced Repetition!).', cefr: 'B1', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "En France, quand quelqu'un dit « bref », c'est abusé : il va encore parler vingt minutes.",
        translationDe: 'In Frankreich, wenn jemand „kurz gesagt“ sagt, ist es echt übertrieben: Er redet noch zwanzig Minuten weiter.',
      },
      {
        startSec: 5.0,
        endSec: 10.0,
        text: "Et si t'as la flemme d'écouter toute l'histoire, tu dis juste « ah ouais, grave ! »",
        translationDe: 'Und wenn du keinen Bock hast, die ganze Geschichte anzuhören, sagst du einfach „ah ja, voll!“',
      },
      {
        startSec: 10.0,
        endSec: 15.0,
        text: "Franchement, avec ces deux mots, tu passes pour un vrai Parisien en trois jours.",
        translationDe: 'Ganz ehrlich, mit diesen zwei Wörtern gehst du in drei Tagen als echter Pariser durch.',
      },
    ],
  },
  {
    id: 'fr-reel-05',
    language: 'fr',
    speaker: {
      name: 'Mélanie',
      handle: '@melanie.montreal',
      city: 'Montréal',
      accent: 'Québécois vivant',
      avatarEmoji: '🍁',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #14532d 0%, #0f766e 50%, #1e1b4b 100%)',
    durationSec: 16,
    topicTags: ['kultur', 'reisen'],
    difficultyScore: 0.70,
    cefrLevel: 'B2',
    hookLine: 'Ce qui choque les Français en arrivant au Québec !',
    targetVocabLemmas: ['dépaysement', 'chaleureux', 'carrément', 'tutoyer'],
    glossary: {
      'dépaysement': { lemma: 'dépaysement', translationDe: 'Tapetenwechsel / kulturelles Eintauchen', contextNote: 'C1-Abitur-Lieblingswort für das Gefühl, in einer völlig anderen Welt zu sein.', cefr: 'C1', isSlang: false },
      'tutoyer': { lemma: 'tutoyer', translationDe: 'duzen', contextNote: 'Gegenteil: vouvoyer (siezen). In Québec duzt man fast jeden sofort.', cefr: 'B2', isSlang: false },
      'carrément': { lemma: 'carrément', translationDe: 'geradezu / total', contextNote: 'Neuer Kontext (Québec-Kultur) von neuer Sprecherin!', cefr: 'B2', isSlang: true },
      'chaleureux': { lemma: 'chaleureux', translationDe: 'herzlich / warmherzig', contextNote: 'Un accueil chaleureux = ein herzlicher Empfang.', cefr: 'B2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.5,
        text: "Le plus grand dépaysement à Montréal, c'est qu'au café, tout le monde te tutoie direct.",
        translationDe: 'Der größte Kulturschock in Montréal ist, dass dich im Café sofort alle duzen.',
      },
      {
        startSec: 5.5,
        endSec: 11.0,
        text: "Au début, un Parisien trouve ça carrément surprenant, presque trop familier.",
        translationDe: 'Am Anfang findet ein Pariser das total überraschend, fast zu vertraut.',
      },
      {
        startSec: 11.0,
        endSec: 16.0,
        text: "Mais dès que tu goûtes à cet accueil si chaleureux, tu n'as plus envie de repartir.",
        translationDe: 'Aber sobald du diese so herzliche Art erlebst, willst du gar nicht mehr weg.',
      },
    ],
  },
  {
    id: 'fr-reel-06',
    language: 'fr',
    speaker: {
      name: 'Sami',
      handle: '@sami.boulanger',
      city: 'Bordeaux',
      accent: 'Sud-Ouest détendu',
      avatarEmoji: '🥖',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #451a03 0%, #b45309 50%, #1f2937 100%)',
    durationSec: 14,
    topicTags: ['kochen', 'kultur'],
    difficultyScore: 0.22,
    cefrLevel: 'A2',
    hookLine: 'La règle d’or à la boulangerie 🥖',
    targetVocabLemmas: ['croustillant', 'chaud', 'matin'],
    glossary: {
      'croustillant': { lemma: 'croustillant', translationDe: 'knusprig', contextNote: 'Perfektes Adjektiv für frisches Baguette oder Croissants.', cefr: 'B1', isSlang: false },
      'tradition': { lemma: 'tradition', translationDe: 'Baguette de tradition', contextNote: 'In Frankreich bestellt man « une tradition » statt einfach « une baguette »!', cefr: 'B1', isSlang: false },
      'four': { lemma: 'four', translationDe: 'Backofen', contextNote: 'Sortie du four = frisch aus dem Ofen.', cefr: 'A2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.8,
        text: "Petit conseil simple : à la boulangerie, demande toujours une tradition bien cuite.",
        translationDe: 'Kleiner einfacher Tipp: Bestell in der Bäckerei immer ein gut durchgebackenes Baguette Tradition.',
      },
      {
        startSec: 4.8,
        endSec: 9.6,
        text: "Quand elle sort du four, elle est encore chaude et super croustillante.",
        translationDe: 'Wenn es aus dem Ofen kommt, ist es noch warm und super knusprig.',
      },
      {
        startSec: 9.6,
        endSec: 14.0,
        text: "Impossible de rentrer chez soi sans manger le bout en chemin !",
        translationDe: 'Unmöglich, nach Hause zu kommen, ohne unterwegs das Endstück abzuknabbern!',
      },
    ],
  },
  {
    id: 'fr-reel-07',
    language: 'fr',
    speaker: {
      name: 'Chloé',
      handle: '@chloe.cinema',
      city: 'Paris 5e',
      accent: 'Étudiante Sorbonne',
      avatarEmoji: '🎬',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #111827 0%, #be123c 52%, #1e1b4b 100%)',
    durationSec: 17,
    topicTags: ['storytelling', 'kultur'],
    difficultyScore: 0.84,
    cefrLevel: 'C1',
    hookLine: 'Ce détail dans « Intouchables » que personne ne remarque...',
    targetVocabLemmas: ['nuancer', 'bien que', 'bouleversant', 'kiffer'],
    glossary: {
      'bien que': { lemma: 'bien que', translationDe: 'obwohl (+ Subjonctif!)', contextNote: 'Abitur-C1-Konnektor: verlangt direkt den Subjonctif (soit).', cefr: 'C1', isSlang: false },
      'bouleversant': { lemma: 'bouleversant', translationDe: 'tief bewegend / erschütternd', contextNote: 'Stärker und eleganter als „triste“ oder „émouvant“.', cefr: 'C1', isSlang: false },
      'nuancer': { lemma: 'nuancer', translationDe: 'differenzieren / abwägen', contextNote: 'Gold-Verb für jede französische Filmkritik oder Erörterung.', cefr: 'C1', isSlang: false },
      'kiffer': { lemma: 'kiffer', translationDe: 'feiern / lieben', contextNote: 'Kontrastiert lockeres Jugendregister mit C1-Analyse (Invisible SRS!).', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.8,
        text: "Bien que le film soit une comédie que tout le monde a kiffée, sa mise en scène reste bouleversante.",
        translationDe: 'Obwohl der Film eine Komödie ist, die alle gefeiert haben, bleibt seine Inszenierung tief bewegend.',
      },
      {
        startSec: 5.8,
        endSec: 11.5,
        text: "Il faut quand même nuancer : certains critiques trouvent que la banlieue y est un peu caricaturée.",
        translationDe: 'Man muss dennoch differenzieren: Manche Kritiker finden, dass die Banlieue etwas klischeehaft wirkt.',
      },
      {
        startSec: 11.5,
        endSec: 17.0,
        text: "Mais c'est justement ce mélange d'humour et d'humanité qui crée le déclic.",
        translationDe: 'Aber genau diese Mischung aus Humor und Menschlichkeit sorgt für den Aha-Moment.',
      },
    ],
  },
  {
    id: 'fr-reel-08',
    language: 'fr',
    speaker: {
      name: 'Nabil',
      handle: '@nabil.daily',
      city: 'Lille',
      accent: 'Nord dynamique',
      avatarEmoji: '⚡',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #064e3b 0%, #059669 48%, #0f172a 100%)',
    durationSec: 15,
    topicTags: ['alltag', 'storytelling'],
    difficultyScore: 0.58,
    cefrLevel: 'B2',
    hookLine: 'Arrête de te prendre la tête en parlant français !',
    targetVocabLemmas: ['prendre la tête', 'ouf', 'déclic', 'grave'],
    glossary: {
      'tête': { lemma: 'prendre la tête', translationDe: 'sich den Kopf zerbrechen / stressen', contextNote: '« Ne te prends pas la tête ! » = Mach dir keinen Stress!', cefr: 'B2', isSlang: true },
      'déclic': { lemma: 'déclic', translationDe: 'Aha-Moment / Durchbruch', contextNote: '« Avoir le déclic » = plötzlich macht es Klick!', cefr: 'B2', isSlang: false },
      'ouf': { lemma: 'ouf', translationDe: 'krass / wahnsinnig', contextNote: 'Wiederbegegnung im neuen Kontext (Sprachenlernen) durch neuen Sprecher!', cefr: 'B2', isSlang: true },
      'grave': { lemma: 'grave', translationDe: 'total / extrem', contextNote: '« Ça aide grave » = Das hilft extrem.', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.2,
        text: "Sérieux, arrête de te prendre la tête sur chaque petite faute de grammaire.",
        translationDe: 'Im Ernst, hör auf, dir über jeden kleinen Grammatikfehler den Kopf zu zerbrechen.',
      },
      {
        startSec: 5.2,
        endSec: 10.4,
        text: "Le vrai déclic arrive quand tu écoutes des gens parler normalement, ça aide grave.",
        translationDe: 'Der echte Durchbruch kommt, wenn du Leuten beim normalen Reden zuhörst, das hilft extrem.',
      },
      {
        startSec: 10.4,
        endSec: 15.0,
        text: "Ton cerveau retient le rythme sans effort, c'est un truc de ouf !",
        translationDe: 'Dein Gehirn speichert den Rhythmus mühelos, das ist echt krass!',
      },
    ],
  },
  {
    id: 'fr-reel-09',
    language: 'fr',
    speaker: {
      name: 'Juliette',
      handle: '@juliette.voyage',
      city: 'Nice',
      accent: 'Côte d’Azur fluide',
      avatarEmoji: '🚆',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0369a1 0%, #38bdf8 45%, #1e293b 100%)',
    durationSec: 15,
    topicTags: ['reisen', 'humor'],
    difficultyScore: 0.56,
    cefrLevel: 'B1',
    hookLine: 'Ma valise a disparu à l’aéroport, mais...',
    targetVocabLemmas: ['galère', 'improviser', 'bref', 'bourre'],
    glossary: {
      'galère': { lemma: 'galère', translationDe: 'Chaos / Stress', contextNote: 'Neuer Reise-Kontext von neuer Sprecherin (Invisible SRS!).', cefr: 'B2', isSlang: true },
      'improviser': { lemma: 'improviser', translationDe: 'improvisieren', contextNote: 'Lockeres Verb für spontanes Lösungen-Finden.', cefr: 'B1', isSlang: false },
      'bref': { lemma: 'bref', translationDe: 'kurz gesagt', contextNote: 'Fasst eine chaotische Geschichte lässig zusammen.', cefr: 'B1', isSlang: true },
      'bourre': { lemma: 'bourre', translationDe: 'zu spät dran (à la bourre)', contextNote: 'Alltags-Idiom für Zeitdruck am Flughafen.', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "J'arrive à la bourre à l'aéroport et là, surprise : ma valise part sans moi !",
        translationDe: 'Ich komme zu spät zum Flughafen und dann Überraschung: Mein Koffer fliegt ohne mich los!',
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: "Sur le coup, quelle galère, j'avais juste un chargeur et une brosse à dents.",
        translationDe: 'Im ersten Moment, was für ein Chaos, ich hatte nur ein Ladegerät und eine Zahnbürste.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "Bref, j'ai dû tout improviser sur place et c'était finalement mon meilleur week-end.",
        translationDe: 'Kurz gesagt, ich musste vor Ort alles improvisieren und es war am Ende mein bestes Wochenende.',
      },
    ],
  },
  {
    id: 'fr-reel-10',
    language: 'fr',
    speaker: {
      name: 'Romain',
      handle: '@romain.chef',
      city: 'Toulouse',
      accent: 'Toulousain souriant',
      avatarEmoji: '🧀',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #713f12 0%, #ea580c 48%, #1c1917 100%)',
    durationSec: 15,
    topicTags: ['kochen', 'humor'],
    difficultyScore: 0.64,
    cefrLevel: 'B2',
    hookLine: 'Ne coupe JAMAIS le fromage comme ça en France !',
    targetVocabLemmas: ['sacrilège', 'bluffant', 'abusé', 'convivial'],
    glossary: {
      'sacrilège': { lemma: 'sacrilège', translationDe: 'Frevel / absolutes Tabu', contextNote: 'In Frankreich humorvoll bei Essens-Regeln benutzt!', cefr: 'C1', isSlang: false },
      'abusé': { lemma: 'abusé', translationDe: 'total übertrieben / geht gar nicht', contextNote: 'Zweiter Sprecher für „abusé“ im Essens-Kontext!', cefr: 'B2', isSlang: true },
      'bluffant': { lemma: 'bluffant', translationDe: 'verblüffend', contextNote: 'Zweiter Sprecher für „bluffant“ (Invisible SRS!).', cefr: 'B2', isSlang: true },
      'convivial': { lemma: 'convivial', translationDe: 'gesellig / gemütlich', contextNote: 'Schlüsselwort der französischen Tischkultur.', cefr: 'B2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.2,
        text: "Si tu coupes juste la pointe du brie chez des Français, c'est un vrai sacrilège !",
        translationDe: 'Wenn du bei Franzosen nur die Spitze vom Brie abschneidest, ist das ein echter Frevel!',
      },
      {
        startSec: 5.2,
        endSec: 10.2,
        text: "Tout le monde va rigoler en disant que c'est abusé, parce que la pointe est le meilleur morceau.",
        translationDe: 'Alle werden lachen und sagen, dass das gar nicht geht, weil die Spitze das beste Stück ist.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "Le secret convivial ? Coupe toujours des parts égales — c'est bluffant comme ça crée le respect !",
        translationDe: 'Das gesellige Geheimnis? Schneide immer gleiche Stücke — verblüffend, wie viel Respekt das bringt!',
      },
    ],
  },
  {
    id: 'fr-reel-11',
    language: 'fr',
    speaker: {
      name: 'Amina',
      handle: '@amina.debat',
      city: 'Strasbourg',
      accent: 'Clair & articulé',
      avatarEmoji: '🇪🇺',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #1e3a8a 0%, #4338ca 52%, #0f172a 100%)',
    durationSec: 17,
    topicTags: ['kultur', 'storytelling'],
    difficultyScore: 0.86,
    cefrLevel: 'C1',
    hookLine: 'Strasbourg : traverser un pont et changer de pays à vélo',
    targetVocabLemmas: ['quoique', 'incontournable', 'dépaysement', 'nuancer'],
    glossary: {
      'quoique': { lemma: 'quoique', translationDe: 'obgleich / wenngleich (+ Subjonctif)', contextNote: 'Gehobenes C1-Synonym für bien que — verlangt Subjonctif!', cefr: 'C1', isSlang: false },
      'incontournable': { lemma: 'incontournable', translationDe: 'unverzichtbar / unumgänglich', contextNote: 'Top-Abiturwort für deutsch-französische Beziehungen.', cefr: 'C1', isSlang: false },
      'dépaysement': { lemma: 'dépaysement', translationDe: 'kultureller Tapetenwechsel', contextNote: 'Neuer Sprecher (Strasbourg) für Invisible SRS!', cefr: 'C1', isSlang: false },
      'nuancer': { lemma: 'nuancer', translationDe: 'differenzieren', contextNote: 'Wichtiger Debatten-Ausdruck im C1-Register.', cefr: 'C1', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 6.0,
        text: "À Strasbourg, tu traverses le Rhin à vélo en dix minutes : petit dépaysement garanti sans passeport.",
        translationDe: 'In Straßburg überquerst du den Rhein mit dem Rad in zehn Minuten: kleiner Tapetenwechsel garantiert ohne Pass.',
      },
      {
        startSec: 6.0,
        endSec: 11.8,
        text: "Quoique nos habitudes soient parfois différentes, cette amitié reste incontournable pour l'Europe.",
        translationDe: 'Obgleich unsere Gewohnheiten manchmal verschieden sind, bleibt diese Freundschaft unverzichtbar für Europa.',
      },
      {
        startSec: 11.8,
        endSec: 17.0,
        text: "Et dans la vraie vie, ça aide à nuancer tous les vieux clichés entre voisins.",
        translationDe: 'Und im echten Leben hilft es, all die alten Klischees zwischen Nachbarn zu differenzieren.',
      },
    ],
  },
  {
    id: 'fr-reel-12',
    language: 'fr',
    speaker: {
      name: 'Hugo',
      handle: '@hugo.campus',
      city: 'Grenoble',
      accent: 'Naturel & posé',
      avatarEmoji: '🏔️',
      voiceLang: 'fr-FR',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #0d9488 50%, #1e293b 100%)',
    durationSec: 13,
    topicTags: ['alltag', 'reisen'],
    difficultyScore: 0.28,
    cefrLevel: 'A2',
    hookLine: 'Pause café face aux Alpes après les cours',
    targetVocabLemmas: ['détendre', 'super', 'balade'],
    glossary: {
      'balade': { lemma: 'balade', translationDe: 'Spaziergang / kleine Tour', contextNote: 'Lockerer als „une promenade“ — im Alltag fast immer „une balade“.', cefr: 'A2', isSlang: false },
      'détendre': { lemma: 'détendre', translationDe: 'entspannen', contextNote: 'Se détendre = abschalten, runterkommen.', cefr: 'B1', isSlang: false },
      'souffler': { lemma: 'souffler', translationDe: 'durchatmen', contextNote: 'Im Alltag: « Ça fait du bien de souffler un peu. »', cefr: 'B1', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.5,
        text: "Après quatre heures de cours, j'adore faire une petite balade près des montagnes.",
        translationDe: 'Nach vier Stunden Unterricht mache ich total gern einen kleinen Spaziergang bei den Bergen.',
      },
      {
        startSec: 4.5,
        endSec: 9.0,
        text: "Ça fait vraiment du bien de souffler un peu et de se détendre sans écran.",
        translationDe: 'Es tut echt gut, kurz durchzuatmen und ohne Bildschirm zu entspannen.',
      },
      {
        startSec: 9.0,
        endSec: 13.0,
        text: "Vingt minutes dehors et tu retrouves toute ton énergie !",
        translationDe: 'Zwanzig Minuten draußen und du hast all deine Energie zurück!',
      },
    ],
  },

  // =========================================================================
  // ENGLISH AUTHENTIC CLIPS (12) — London, Brooklyn, Dublin, Melbourne
  // =========================================================================
  {
    id: 'en-reel-01',
    language: 'en',
    speaker: {
      name: 'Maya',
      handle: '@maya.brooklyn',
      city: 'Brooklyn, NYC',
      accent: 'NYC conversational',
      avatarEmoji: '☕',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #18181b 0%, #3b0764 52%, #9d174d 100%)',
    durationSec: 14,
    topicTags: ['alltag', 'humor'],
    difficultyScore: 0.25,
    cefrLevel: 'A2',
    hookLine: 'Why my 5-minute coffee run always takes 40 minutes',
    targetVocabLemmas: ['low-key', 'catch up', 'run into'],
    glossary: {
      'low-key': { lemma: 'low-key', translationDe: 'irgendwie / heimlich / dezent', contextNote: 'Mega-häufiger US/UK-Alltagsslang („I low-key love it“).', cefr: 'B2', isSlang: true },
      'bumped': { lemma: 'bump into', translationDe: 'zufällig über den Weg laufen', contextNote: 'Natürlicher als „met by chance“.', cefr: 'B1', isSlang: false },
      'catch': { lemma: 'catch up', translationDe: 'sich auf den neuesten Stand bringen / quatschen', contextNote: '« Let’s catch up soon! » — Klassiker im echten Leben.', cefr: 'B1', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.8,
        text: "I literally stepped out for a five-minute coffee and bumped into my old neighbor.",
        translationDe: 'Ich bin buchstäblich nur für fünf Minuten Kaffee holen gegangen und meinem alten Nachbarn über den Weg gelaufen.',
      },
      {
        startSec: 4.8,
        endSec: 9.6,
        text: "Forty minutes later, my iced latte is melted, but we needed to catch up.",
        translationDe: 'Vierzig Minuten später ist mein Iced Latte geschmolzen, aber wir mussten uns einfach auf den neuesten Stand bringen.',
      },
      {
        startSec: 9.6,
        endSec: 14.0,
        text: "Honestly, I low-key love those unplanned street chats way more than scheduled calls.",
        translationDe: 'Ehrlich gesagt mag ich diese ungeplanten Straßengespräche heimlich viel lieber als geplante Calls.',
      },
    ],
  },
  {
    id: 'en-reel-02',
    language: 'en',
    speaker: {
      name: 'Oliver',
      handle: '@ollie.london',
      city: 'East London',
      accent: 'British colloquial',
      avatarEmoji: '🌧️',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #1d4ed8 48%, #334155 100%)',
    durationSec: 15,
    topicTags: ['humor', 'alltag'],
    difficultyScore: 0.58,
    cefrLevel: 'B2',
    hookLine: 'What British people ACTUALLY mean when they say "not bad"',
    targetVocabLemmas: ['gutted', 'faff', 'spot on', 'wing it'],
    glossary: {
      'gutted': { lemma: 'gutted', translationDe: 'am Boden zerstört / mega enttäuscht', contextNote: 'Sehr typisch britischer Alltagsslang (« I was absolutely gutted »).', cefr: 'B2', isSlang: true },
      'faff': { lemma: 'faff', translationDe: 'unnötiges Herumgetue / Aufwand', contextNote: '« Such a faff » = was für ein nerviger Kleinkram!', cefr: 'C1', isSlang: true },
      'spot': { lemma: 'spot on', translationDe: 'absolut treffend / genau richtig', contextNote: 'Britisches Lob für etwas, das 100% stimmt.', cefr: 'B2', isSlang: true },
      'wing': { lemma: 'wing it', translationDe: 'improvisieren / einfach mal machen', contextNote: 'Wenn man ohne große Vorbereitung souverän durchzieht.', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.2,
        text: "If a Brit says your dinner was 'not bad', mate, that means it was absolutely spot on.",
        translationDe: 'Wenn ein Brite sagt, dein Abendessen war „nicht schlecht“, Kumpel, heißt das, es war absolut genial.',
      },
      {
        startSec: 5.2,
        endSec: 10.4,
        text: "And if I miss the last Tube after all that faff, I'm properly gutted.",
        translationDe: 'Und wenn ich nach all dem nervigen Aufwand die letzte U-Bahn verpasse, bin ich richtig enttäuscht.',
      },
      {
        startSec: 10.4,
        endSec: 15.0,
        text: "No point panicking though — you just grab a night bus and wing it.",
        translationDe: 'Bringt aber nichts, in Panik zu geraten — du nimmst einfach den Nachtbus und improvisierst.',
      },
    ],
  },
  {
    id: 'en-reel-03',
    language: 'en',
    speaker: {
      name: 'Priya',
      handle: '@priya.kitchen',
      city: 'Manchester',
      accent: 'Northern UK warm',
      avatarEmoji: '🍛',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #451a03 0%, #c2410c 50%, #7c2d12 100%)',
    durationSec: 15,
    topicTags: ['kochen', 'alltag'],
    difficultyScore: 0.52,
    cefrLevel: 'B1',
    hookLine: 'One spice trick that changes every weekday stir-fry',
    targetVocabLemmas: ['game-changer', 'sizzle', 'on the fly', 'low-key'],
    glossary: {
      'game-changer': { lemma: 'game-changer', translationDe: 'echter Durchbruch / Wendepunkt', contextNote: 'Super idiomatisch für etwas, das alles sofort besser macht.', cefr: 'B2', isSlang: true },
      'sizzle': { lemma: 'sizzle', translationDe: 'brutzeln / zischen', contextNote: 'Lautmalerisches Koch-Verb.', cefr: 'B2', isSlang: false },
      'fly': { lemma: 'on the fly', translationDe: 'spontan / nebenbei / aus dem Stegreif', contextNote: 'Alltagsidiom für schnelles Reagieren ohne Rezept.', cefr: 'B2', isSlang: true },
      'low-key': { lemma: 'low-key', translationDe: 'irgendwie / erstaunlich', contextNote: 'Zweiter Sprecher im Koch-Kontext (Invisible Spaced Repetition!).', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "Hear that sizzle? Always bloom your crushed garlic and ginger in hot oil first.",
        translationDe: 'Hörst du dieses Brutzeln? Röste zerdrückten Knoblauch und Ingwer immer zuerst in heißem Öl an.',
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: "Even if you're throwing dinner together on the fly, that thirty-second step is a total game-changer.",
        translationDe: 'Selbst wenn du das Abendessen spontan zusammenwirfst, ist dieser 30-Sekunden-Schritt ein totaler Game-Changer.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "Add a splash of lime at the end and it low-key tastes like takeout from a top spot.",
        translationDe: 'Ein Spritzer Limette am Ende und es schmeckt echt wie aus einem Top-Restaurant.',
      },
    ],
  },
  {
    id: 'en-reel-04',
    language: 'en',
    speaker: {
      name: 'Liam',
      handle: '@liam.dublin',
      city: 'Dublin',
      accent: 'Irish storyteller',
      avatarEmoji: '🍀',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #052e16 0%, #15803d 48%, #0f172a 100%)',
    durationSec: 16,
    topicTags: ['reisen', 'storytelling'],
    difficultyScore: 0.65,
    cefrLevel: 'B2',
    hookLine: 'How a missed ferry led to the best night in Galway',
    targetVocabLemmas: ['wing it', 'wrap my head around', 'gutted', 'unfold'],
    glossary: {
      'gutted': { lemma: 'gutted', translationDe: 'total enttäuscht', contextNote: 'Neuer Sprecher (Dublin) im Reisekontext — Invisible SRS!', cefr: 'B2', isSlang: true },
      'wing': { lemma: 'wing it', translationDe: 'spontan improvisieren', contextNote: 'Zweiter Sprecher für „wing it“!', cefr: 'B2', isSlang: true },
      'wrap': { lemma: 'wrap my head around', translationDe: 'begreifen / fassen können', contextNote: '« I still can’t wrap my head around it » = Ich fasse es immer noch nicht.', cefr: 'C1', isSlang: true },
      'unfold': { lemma: 'unfold', translationDe: 'sich entfalten / entwickeln', contextNote: 'Starkes Storytelling-Verb für unerwartete Wendungen.', cefr: 'B2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.5,
        text: "When we missed the last ferry to the Aran Islands, I was gutted — rain sideways, zero hotel.",
        translationDe: 'Als wir die letzte Fähre zu den Aran-Inseln verpasst haben, war ich am Boden zerstört — waagerechter Regen, kein Hotel.',
      },
      {
        startSec: 5.5,
        endSec: 11.0,
        text: "So we decided to wing it, ducked into a tiny pub, and live fiddle music started right beside us.",
        translationDe: 'Also beschlossen wir zu improvisieren, schlüpften in einen winzigen Pub und direkt neben uns begann Live-Geigenmusik.',
      },
      {
        startSec: 11.0,
        endSec: 16.0,
        text: "I still can't wrap my head around how the best travel nights unfold once the plan falls apart.",
        translationDe: 'Ich kann immer noch nicht fassen, wie die besten Reisenächte entstehen, sobald der Plan platzt.',
      },
    ],
  },
  {
    id: 'en-reel-05',
    language: 'en',
    speaker: {
      name: 'Chloe',
      handle: '@chloe.melb',
      city: 'Melbourne',
      accent: 'Australian lively',
      avatarEmoji: '🦘',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #172554 0%, #0ea5e9 48%, #0f172a 100%)',
    durationSec: 15,
    topicTags: ['kultur', 'humor'],
    difficultyScore: 0.70,
    cefrLevel: 'B2',
    hookLine: 'Why Australians shorten literally EVERY single word',
    targetVocabLemmas: ['arvo', 'dead serious', 'nuance', 'spot on'],
    glossary: {
      'arvo': { lemma: 'arvo', translationDe: 'Nachmittag (Aussie Slang für afternoon)', contextNote: '« See you this arvo! » — Kultiger australischer Alltagsslang.', cefr: 'C1', isSlang: true },
      'serious': { lemma: 'dead serious', translationDe: 'todernst / wirklich ernst gemeint', contextNote: '« I’m dead serious » = Ich mein’s absolut ernst!', cefr: 'B2', isSlang: true },
      'nuance': { lemma: 'nuance', translationDe: 'feiner Bedeutungsunterschied', contextNote: 'Wichtiges C1-Wort für Sprache & Kultur.', cefr: 'C1', isSlang: false },
      'spot': { lemma: 'spot on', translationDe: 'genau auf den Punkt', contextNote: 'Neuer Sprecher (Australien) für Invisible SRS!', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.2,
        text: "I'm dead serious: in Melbourne nobody says afternoon, we say 'this arvo' and move on.",
        translationDe: 'Ich mein’s todernst: In Melbourne sagt niemand afternoon, wir sagen „this arvo“ und weiter geht’s.',
      },
      {
        startSec: 5.2,
        endSec: 10.4,
        text: "Breakfast is brekkie, sunglasses are sunnies — it's all about relaxed nuance and speed.",
        translationDe: 'Frühstück ist brekkie, Sonnenbrillen sind sunnies — es geht komplett um entspannte Nuance und Tempo.',
      },
      {
        startSec: 10.4,
        endSec: 15.0,
        text: "Once you catch the rhythm, your ear becomes spot on within a week.",
        translationDe: 'Sobald du den Rhythmus raus hast, sitzt dein Gehör innerhalb einer Woche punktgenau.',
      },
    ],
  },
  {
    id: 'en-reel-06',
    language: 'en',
    speaker: {
      name: 'Devon',
      handle: '@devon.pod',
      city: 'Austin, TX',
      accent: 'Podcast host crisp',
      avatarEmoji: '🎧',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #1e1b4b 0%, #4f46e5 50%, #111827 100%)',
    durationSec: 16,
    topicTags: ['storytelling', 'kultur'],
    difficultyScore: 0.84,
    cefrLevel: 'C1',
    hookLine: 'Why your brain remembers stories 10x better than word lists',
    targetVocabLemmas: ['counterintuitive', 'stick', 'game-changer', 'wrap my head around'],
    glossary: {
      'counterintuitive': { lemma: 'counterintuitive', translationDe: 'gegen die Intuition / überraschend widersinnig', contextNote: 'Beliebtes C1-Podcast- & Essay-Wort.', cefr: 'C1', isSlang: false },
      'stick': { lemma: 'stick', translationDe: 'hängen bleiben / sich einprägen', contextNote: '« That phrase really stuck with me. »', cefr: 'B2', isSlang: false },
      'game-changer': { lemma: 'game-changer', translationDe: 'Wendepunkt / Durchbruch', contextNote: 'Zweiter Sprecher im Lern-Kontext (Invisible SRS!).', cefr: 'B2', isSlang: true },
      'wrap': { lemma: 'wrap my head around', translationDe: 'wirklich begreifen', contextNote: 'Zweiter Sprecher für „wrap my head around“!', cefr: 'C1', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.5,
        text: "Here's something counterintuitive: memorizing dry lists almost never makes phrases stick.",
        translationDe: 'Hier ist etwas gegen die Intuition: Trockene Listen auswendig zu lernen lässt Ausdrücke fast nie hängen bleiben.',
      },
      {
        startSec: 5.5,
        endSec: 11.0,
        text: "Once I wrapped my head around comprehensible input, listening to real banter became a total game-changer.",
        translationDe: 'Als ich Comprehensible Input wirklich verstanden hatte, wurde echtes Zuhören zum totalen Game-Changer.',
      },
      {
        startSec: 11.0,
        endSec: 16.0,
        text: "Emotion tags the memory — that's why one funny clip beats fifty boring flashcards.",
        translationDe: 'Emotion markiert die Erinnerung — deshalb schlägt ein lustiger Clip fünfzig langweilige Karteikarten.',
      },
    ],
  },
  {
    id: 'en-reel-07',
    language: 'en',
    speaker: {
      name: 'Hannah',
      handle: '@hannah.trains',
      city: 'Edinburgh',
      accent: 'Scottish clear',
      avatarEmoji: '🚂',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #134e4a 0%, #0284c7 50%, #1e293b 100%)',
    durationSec: 13,
    topicTags: ['reisen', 'alltag'],
    difficultyScore: 0.22,
    cefrLevel: 'A2',
    hookLine: 'Window seat on the Highland train — pure calm',
    targetVocabLemmas: ['scenery', 'cozy', 'worth'],
    glossary: {
      'scenery': { lemma: 'scenery', translationDe: 'Landschaft / Ausblick', contextNote: 'Immer unzählbar im Englischen (nie „sceneries“).', cefr: 'B1', isSlang: false },
      'cozy': { lemma: 'cozy', translationDe: 'gemütlich / kuschelig', contextNote: 'UK auch „cosy“ geschrieben.', cefr: 'A2', isSlang: false },
      'worth': { lemma: 'worth', translationDe: 'es wert sein', contextNote: '« Totally worth the early wake-up. »', cefr: 'B1', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.5,
        text: "I woke up at six for the train to the Highlands, and it was totally worth it.",
        translationDe: 'Ich bin um sechs für den Zug in die Highlands aufgestanden und es hat sich total gelohnt.',
      },
      {
        startSec: 4.5,
        endSec: 9.0,
        text: "With hot tea and a cozy window seat, the scenery looks like a movie.",
        translationDe: 'Mit heißem Tee und einem gemütlichen Fensterplatz sieht die Landschaft aus wie im Film.',
      },
      {
        startSec: 9.0,
        endSec: 13.0,
        text: "Sometimes slowing down is the best part of any trip.",
        translationDe: 'Manchmal ist das Entschleunigen der beste Teil jeder Reise.',
      },
    ],
  },
  {
    id: 'en-reel-08',
    language: 'en',
    speaker: {
      name: 'Marcus',
      handle: '@marcus.bakes',
      city: 'Chicago',
      accent: 'Midwest friendly',
      avatarEmoji: '🍕',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #7c2d12 0%, #dc2626 48%, #18181b 100%)',
    durationSec: 14,
    topicTags: ['kochen', 'humor'],
    difficultyScore: 0.56,
    cefrLevel: 'B1',
    hookLine: 'Never fold a Chicago deep-dish pizza unless you want drama',
    targetVocabLemmas: ['dead serious', 'messy', 'on the fly', 'crispy'],
    glossary: {
      'serious': { lemma: 'dead serious', translationDe: 'todernst', contextNote: 'Zweiter Sprecher (US-Kontext) für Invisible Spaced Repetition!', cefr: 'B2', isSlang: true },
      'crispy': { lemma: 'crispy', translationDe: 'knusprig / kross', contextNote: 'Perfektes Food-Adjektiv für Kruste & Teig.', cefr: 'B1', isSlang: false },
      'fly': { lemma: 'on the fly', translationDe: 'mal eben nebenbei / unterwegs', contextNote: 'Wiederbegegnung bei neuem Sprecher!', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.8,
        text: "Look, I'm dead serious: you cannot eat Chicago deep-dish on the fly while walking.",
        translationDe: 'Schau, ich mein’s todernst: Chicago Deep-Dish kannst du nicht mal eben im Gehen essen.',
      },
      {
        startSec: 4.8,
        endSec: 9.6,
        text: "The crust is super crispy on the outside, and the cheese stretches half a meter.",
        translationDe: 'Die Kruste ist außen super knusprig und der Käse zieht sich einen halben Meter.',
      },
      {
        startSec: 9.6,
        endSec: 14.0,
        text: "Grab a fork, sit down, and accept that your napkin won't survive!",
        translationDe: 'Schnapp dir eine Gabel, setz dich hin und akzeptier, dass deine Serviette nicht überlebt!',
      },
    ],
  },
  {
    id: 'en-reel-09',
    language: 'en',
    speaker: {
      name: 'Zara',
      handle: '@zara.tech',
      city: 'San Francisco',
      accent: 'Fast startup casual',
      avatarEmoji: '🚀',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #6366f1 50%, #0f172a 100%)',
    durationSec: 15,
    topicTags: ['alltag', 'storytelling'],
    difficultyScore: 0.68,
    cefrLevel: 'B2',
    hookLine: 'Our demo crashed 2 minutes before going live...',
    targetVocabLemmas: ['burnout', 'faff', 'pull off', 'wing it'],
    glossary: {
      'pull': { lemma: 'pull off', translationDe: 'etwas Schwieriges tatsächlich schaffen', contextNote: '« We somehow pulled it off! » — extrem häufiges Phrasal Verb.', cefr: 'B2', isSlang: true },
      'faff': { lemma: 'faff', translationDe: 'herumfummeln / Zeit verlieren', contextNote: 'Neuer Sprecher (Tech-Story) für Invisible SRS!', cefr: 'C1', isSlang: true },
      'burnout': { lemma: 'burnout', translationDe: 'völlige Erschöpfung', contextNote: 'Alltagswort in Tech & Studium.', cefr: 'B2', isSlang: false },
      'wing': { lemma: 'wing it', translationDe: 'spontan durchziehen', contextNote: 'Dritter Kontext für „wing it“.', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "Two minutes before our big presentation, the laptop froze — zero time to faff around.",
        translationDe: 'Zwei Minuten vor unserer großen Präsentation fror der Laptop ein — null Zeit zum Herumfummeln.',
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: "I closed the slides, grabbed a whiteboard marker, and decided to wing it live.",
        translationDe: 'Ich machte die Folien zu, schnappte mir einen Whiteboard-Stift und improvisierte einfach live.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "Not only did we pull it off, the client said it felt way more genuine.",
        translationDe: 'Wir haben es nicht nur durchgezogen, der Kunde meinte sogar, es wirkte viel authentischer.',
      },
    ],
  },
  {
    id: 'en-reel-10',
    language: 'en',
    speaker: {
      name: 'Sam',
      handle: '@sam.streetfood',
      city: 'Toronto',
      accent: 'Canadian upbeat',
      avatarEmoji: '🌮',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #365314 0%, #ca8a04 48%, #1c1917 100%)',
    durationSec: 13,
    topicTags: ['kochen', 'reisen'],
    difficultyScore: 0.26,
    cefrLevel: 'A2',
    hookLine: 'Best hidden taco window in Kensington Market',
    targetVocabLemmas: ['fresh', 'spicy', 'hidden gem'],
    glossary: {
      'gem': { lemma: 'hidden gem', translationDe: 'Geheimtipp', contextNote: 'Das Top-Wort für kleine, geniale Restaurants oder Orte auf Reisen!', cefr: 'B1', isSlang: false },
      'spicy': { lemma: 'spicy', translationDe: 'scharf / würzig', contextNote: 'Achtung: nicht „hot“ allein sagen, „spicy“ ist eindeutig.', cefr: 'A2', isSlang: false },
      'line': { lemma: 'line', translationDe: 'Warteschlange (US/CA; UK: queue)', contextNote: '« Worth the line » = Das Anstehen lohnt sich.', cefr: 'A2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 4.5,
        text: "Found a tiny hidden gem in Toronto with the freshest street tacos ever.",
        translationDe: 'Ich habe einen winzigen Geheimtipp in Toronto mit den frischesten Street-Tacos überhaupt gefunden.',
      },
      {
        startSec: 4.5,
        endSec: 9.0,
        text: "The green salsa is pretty spicy, so ask for extra lime on the side.",
        translationDe: 'Die grüne Salsa ist ziemlich scharf, also frag nach extra Limette dazu.',
      },
      {
        startSec: 9.0,
        endSec: 13.0,
        text: "There's always a short line at lunch, and every bite is worth the wait.",
        translationDe: 'Mittags gibt es immer eine kurze Schlange, und jeder Bissen ist das Warten wert.',
      },
    ],
  },
  {
    id: 'en-reel-11',
    language: 'en',
    speaker: {
      name: 'Nadia',
      handle: '@nadia.books',
      city: 'Oxford',
      accent: 'RP articulate',
      avatarEmoji: '📚',
      voiceLang: 'en-GB',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #27272a 0%, #7c3aed 48%, #0f172a 100%)',
    durationSec: 16,
    topicTags: ['kultur', 'storytelling'],
    difficultyScore: 0.85,
    cefrLevel: 'C1',
    hookLine: 'Why sarcasm is the hardest final boss of fluency',
    targetVocabLemmas: ['deadpan', 'nuance', 'counterintuitive', 'pull off'],
    glossary: {
      'deadpan': { lemma: 'deadpan', translationDe: 'staubtrocken / mit völlig ernster Miene', contextNote: 'Typisch für britischen Humor (« deadpan delivery »).', cefr: 'C1', isSlang: false },
      'nuance': { lemma: 'nuance', translationDe: 'feine Abstufung / Zwischenton', contextNote: 'Neuer Sprecher (Oxford) für Invisible SRS!', cefr: 'C1', isSlang: false },
      'counterintuitive': { lemma: 'counterintuitive', translationDe: 'überraschend widersinnig', contextNote: 'Wiederholung im neuen Kontext!', cefr: 'C1', isSlang: false },
      'pull': { lemma: 'pull off', translationDe: 'souverän hinbekommen', contextNote: 'Wiederbegegnung bei neuem Sprecher!', cefr: 'B2', isSlang: true },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.5,
        text: "Deadpan British sarcasm relies entirely on subtle vocal nuance, not the words on the page.",
        translationDe: 'Staubtrockener britischer Sarkasmus lebt komplett von feinen stimmlichen Nuancen, nicht von den Wörtern auf dem Papier.',
      },
      {
        startSec: 5.5,
        endSec: 11.0,
        text: "It sounds counterintuitive, but smiling too wide actually ruins the joke before you pull it off.",
        translationDe: 'Es klingt widersinnig, aber zu breit zu lächeln ruiniert den Witz, bevor du ihn rüberbringst.',
      },
      {
        startSec: 11.0,
        endSec: 16.0,
        text: "Once you hear the tiny pause before 'brilliant', you'll never miss the irony again.",
        translationDe: 'Sobald du die winzige Pause vor „brilliant“ heraushörst, verpasst du die Ironie nie wieder.',
      },
    ],
  },
  {
    id: 'en-reel-12',
    language: 'en',
    speaker: {
      name: 'Jake',
      handle: '@jake.berlin',
      city: 'Berlin / NYC',
      accent: 'Expat conversational',
      avatarEmoji: '🚲',
      voiceLang: 'en-US',
    },
    mediaType: 'audio_visual',
    visualTheme: 'linear-gradient(155deg, #0f172a 0%, #be185d 50%, #1e1b4b 100%)',
    durationSec: 15,
    topicTags: ['humor', 'reisen'],
    difficultyScore: 0.60,
    cefrLevel: 'B2',
    hookLine: 'Moving to Germany: my biggest culture-shock laugh',
    targetVocabLemmas: ['catch up', 'low-key', 'unfold', 'stare'],
    glossary: {
      'catch': { lemma: 'catch up', translationDe: 'aufholen / sich austauschen', contextNote: 'Neuer Kontext für „catch up“!', cefr: 'B1', isSlang: false },
      'low-key': { lemma: 'low-key', translationDe: 'ehrlich gesagt / dezent', contextNote: 'Neuer Sprecher im Expat-Humor-Kontext!', cefr: 'B2', isSlang: true },
      'stare': { lemma: 'stare', translationDe: 'starren / anstarren', contextNote: 'Klassischer „German Stare“-Witz unter Expats.', cefr: 'B1', isSlang: false },
      'unfold': { lemma: 'unfold', translationDe: 'sich entwickeln', contextNote: 'Zweiter Sprecher für „unfold“!', cefr: 'B2', isSlang: false },
    },
    segments: [
      {
        startSec: 0,
        endSec: 5.0,
        text: "My first week in Germany, I crossed on a red light at midnight and got the legendary stare.",
        translationDe: 'In meiner ersten Woche in Deutschland ging ich um Mitternacht bei Rot über die Ampel und bekam den legendären Blick.',
      },
      {
        startSec: 5.0,
        endSec: 10.2,
        text: "Now when friends visit to catch up, I watch the exact same moment unfold every time.",
        translationDe: 'Wenn mich jetzt Freunde besuchen zum Quatschen, sehe ich jedes Mal genau denselben Moment ablaufen.',
      },
      {
        startSec: 10.2,
        endSec: 15.0,
        text: "And honestly, I low-key wait for the green man myself now too!",
        translationDe: 'Und ehrlich gesagt warte ich inzwischen heimlich selbst auch aufs grüne Ampelmännchen!',
      },
    ],
  },
];

/**
 * Validates and normalizes an AI-generated clip (from POST /api/feed/generate)
 * to conform strictly to the FeedClip schema.
 */
export function normalizeFeedClip(raw, fallbackLang = 'fr') {
  if (!raw || typeof raw !== 'object') return null;
  const language = raw.language === 'en' ? 'en' : fallbackLang === 'en' ? 'en' : 'fr';
  const rawSegments = Array.isArray(raw.segments) ? raw.segments : [];
  const cleanSegments = rawSegments
    .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 2)
    .map((s, idx, arr) => {
      const approxDur = Number(raw.durationSec) || arr.length * 5;
      const step = approxDur / Math.max(1, arr.length);
      return {
        startSec: Number.isFinite(Number(s.startSec)) ? Number(s.startSec) : Number((idx * step).toFixed(1)),
        endSec: Number.isFinite(Number(s.endSec)) ? Number(s.endSec) : Number(((idx + 1) * step).toFixed(1)),
        text: s.text.trim(),
        translationDe: String(s.translationDe || 'Deutsche Übersetzung wird geladen…').trim(),
      };
    });

  if (!cleanSegments.length) return null;

  const durationSec = Math.max(
    8,
    Math.min(35, Number(raw.durationSec) || cleanSegments[cleanSegments.length - 1].endSec || 15)
  );

  const glossary = raw.glossary && typeof raw.glossary === 'object' ? raw.glossary : {};
  const targetVocabLemmas = Array.isArray(raw.targetVocabLemmas) && raw.targetVocabLemmas.length
    ? raw.targetVocabLemmas.map((x) => String(x || '').trim()).filter(Boolean)
    : Object.keys(glossary).slice(0, 4);

  return {
    id: String(raw.id || `ai-reel-${language}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    language,
    speaker: {
      name: String(raw.speaker?.name || (language === 'fr' ? 'Léa (KI-Native)' : 'Alex (AI-Native)')).trim(),
      handle: String(raw.speaker?.handle || (language === 'fr' ? '@lea.live.ai' : '@alex.live.ai')).trim(),
      city: String(raw.speaker?.city || (language === 'fr' ? 'Paris' : 'London')).trim(),
      accent: String(raw.speaker?.accent || (language === 'fr' ? 'Naturel & spontané' : 'Natural conversational')).trim(),
      avatarEmoji: String(raw.speaker?.avatarEmoji || '✨'),
      voiceLang: language === 'fr' ? 'fr-FR' : 'en-GB',
    },
    mediaType: raw.videoUrl ? 'video' : 'audio_visual',
    videoUrl: raw.videoUrl || null,
    audioUrl: raw.audioUrl || raw.audioDataUrl || null,
    visualTheme:
      raw.visualTheme ||
      (language === 'fr'
        ? 'linear-gradient(155deg, #172554 0%, #6d28d9 50%, #9d174d 100%)'
        : 'linear-gradient(155deg, #0f172a 0%, #0284c7 48%, #4338ca 100%)'),
    durationSec,
    topicTags:
      Array.isArray(raw.topicTags) && raw.topicTags.length
        ? raw.topicTags.map((t) => String(t).toLowerCase())
        : ['alltag', 'storytelling'],
    difficultyScore: Math.max(0.15, Math.min(0.95, Number(raw.difficultyScore) || 0.58)),
    cefrLevel: String(raw.cefrLevel || 'B2').toUpperCase(),
    hookLine: String(raw.hookLine || 'Personalisierter KI-Clip für deine Wackel-Vokabeln ✨').trim(),
    targetVocabLemmas,
    glossary,
    segments: cleanSegments,
    isAiGenerated: true,
    ttsProvider: raw.ttsProvider || 'proxy_or_browser',
  };
}
