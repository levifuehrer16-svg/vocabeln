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

function normalizeGermanCore(translation) {
  const first = String(translation || '')
    .split(/[,;/()]/)[0]
    .trim()
    .toLowerCase();
  if (first.length < 4) return '';
  return first.replace(/^(sich|etwas|jemanden|jemandem)\s+/i, '').trim();
}

function registerHintFromLevel(level) {
  const lvl = String(level || '').toUpperCase();
  if (lvl === 'A1' || lvl === 'A2') return 'Alltag';
  if (lvl === 'B1') return 'Standard';
  if (lvl === 'B2') return 'gehoben';
  if (lvl === 'C1' || lvl === 'C2') return 'Abitur / formell';
  return 'Standard';
}

/**
 * Liefert für eine Vokabel ihren kompakten „Wortast“ (2–4 verbundene Synonyme
 * mit Verwendungsnuance) oder null, wenn keine passenden Geschwister vorhanden sind.
 */
export function getSynonymBranch(vocab, allVocab = []) {
  if (!vocab || !vocab.word) return null;
  const lang = vocab.language === 'fr' ? 'fr' : 'en';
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

  const core = normalizeGermanCore(vocab.translation);
  if (!core || !Array.isArray(allVocab) || allVocab.length === 0) return null;

  const matches = [];
  const seen = new Set([wordLower]);
  for (const cand of allVocab) {
    if (!cand || !cand.word) continue;
    const candLang = cand.language === 'fr' ? 'fr' : 'en';
    if (candLang !== lang) continue;
    const candWordLower = String(cand.word).trim().toLowerCase();
    if (seen.has(candWordLower)) continue;
    if (normalizeGermanCore(cand.translation) === core) {
      seen.add(candWordLower);
      matches.push(cand);
      if (matches.length >= 3) break;
    }
  }

  if (matches.length === 0) return null;

  const combined = [vocab, ...matches].sort((a, b) => {
    const order = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };
    return (order[a.level] || 3) - (order[b.level] || 3);
  });

  return {
    rootLabel: core,
    siblings: combined.map((w) => ({
      word: w.word,
      nuance: registerHintFromLevel(w.level),
      level: w.level || 'B1',
      isCurrent: String(w.word).trim().toLowerCase() === wordLower,
    })),
  };
}
