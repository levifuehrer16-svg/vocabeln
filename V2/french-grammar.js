/**
 * French Abitur Micro-Grammar Analyzer, Synonym Matcher & Evaluators
 * Implements strict grammar-in-action validation for FRENCH_BRANCH_SPEC.md
 * (eliminating the "minor-chord effect": Subjonctif, Accords, Si-clauses, Gérondif, Pronouns, C1 Register).
 */

export function normalizeFrenchLoose(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSynonymCore(synonymEntry) {
  return String(synonymEntry || '')
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '')
    .replace(/…|\.\.\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsFrenchExpression(text, expression) {
  const hay = normalizeFrenchLoose(text);
  const expr = normalizeFrenchLoose(extractSynonymCore(expression));
  if (!hay || !expr) return false;
  if (hay.includes(expr)) return true;

  // Handle elision variants like "bien que" -> "bien qu'", "quoique" -> "quoiqu'"
  const elided = expr.replace(/\bque$/g, "qu'").replace(/\bquoique$/g, "quoiqu'");
  if (elided !== expr && hay.includes(elided)) return true;

  // Split on spaces and apostrophes so "s'épanouir" matches "s'est épanouie"
  const stopWords = new Set(['de', 'du', 'la', 'le', 'les', 'un', 'une', 'et', 'ou', 'ne', 'se', 'que', 'qu', 's', 'l', 'd', 'n', 'j', 'm', 't', 'c']);
  const parts = expr
    .split(/[\s']+/)
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok));
  if (!parts.length) return false;

  const hayWords = hay.split(/[\s']+/).filter(Boolean);
  const matchedParts = parts.filter((part) => {
    if (hay.includes(part)) return true;
    // French verb stem helper (-aindre/-eindre/-oindre -> -4, -dre/-tre -> -3, -ir/-er/-re -> -2)
    let stem = part;
    if (/(?:ain|ein|oin)dre$/.test(part) && part.length >= 7) stem = part.slice(0, -4);
    else if (part.endsWith('dre') && part.length >= 6) stem = part.slice(0, -3);
    else if (part.endsWith('tre') && part.length >= 6) stem = part.slice(0, -3);
    else if (/(?:er|ir|re)$/.test(part) && part.length >= 5) stem = part.slice(0, -2);
    else if (part.length >= 6) stem = part.slice(0, -2);
    else if (part.length >= 5) stem = part.slice(0, -1);
    return hayWords.some((w) => w.startsWith(stem));
  });
  return matchedParts.length >= Math.max(1, Math.ceil(parts.length * 0.65));
}

export function matchFrenchSynonyms(userInput, frenchSynonyms = []) {
  const input = String(userInput || '').trim();
  const list = Array.isArray(frenchSynonyms) ? frenchSynonyms : [];
  const matched = [];
  const missing = [];

  for (const entry of list) {
    const core = extractSynonymCore(entry);
    if (!core) continue;
    if (containsFrenchExpression(input, core)) {
      matched.push(core);
    } else {
      missing.push(core);
    }
  }

  return {
    matched,
    missing,
    matchedCount: matched.length,
    hasMinimumSynonyms: matched.length >= 1,
    hasTwoOrMore: matched.length >= 2,
  };
}

const SUBJONCTIF_TRIGGER_REGEX =
  /\b(bien qu['’]|bien que|quoiqu['’]|quoique|pour qu['’]|pour que|afin qu['’]|afin que|avant qu['’]|avant que|[àa] moins qu['’]|[àa] moins que|sans qu['’]|sans que|pourvu qu['’]|pourvu que|[àa] condition qu['’]|[àa] condition que|il faut qu['’]|il faut que|il est indispensable qu['’]|il est indispensable que|il est essentiel qu['’]|il est essentiel que|il est primordial qu['’]|il est primordial que|il est imp[ée]ratif qu['’]|il est imp[ée]ratif que|il est regrettable qu['’]|il est regrettable que|il est d[ée]plorable qu['’]|il est d[ée]plorable que|il est (?:grand )?temps qu['’]|il est (?:grand )?temps que|je doute qu['’]|je doute que|il ne semble pas qu['’]|il ne semble pas que|crain(?:s|t|dre|gnent) qu['’]|crain(?:s|t|dre|gnent) que|redout(?:e|ent|er) qu['’]|redout(?:e|ent|er) que)\s+([^,.;!?]{1,75})/gi;

const INDICATIF_TRAP_VERBS = [
  { regex: /\b(?:c['’]est|est)\b/i, wrong: 'est', fix: 'soit (Subjonctif von être)' },
  { regex: /\bsont\b/i, wrong: 'sont', fix: 'soient (Subjonctif von être)' },
  { regex: /\ba\s+(?:[ée]t[ée]|fait|investi|pris|mis|dit|vu|eu|permis|cr[ée][ée]|d[ée]cid[ée]|donn[ée]|r[ée]duit|augment[ée])(?=$|[\s,.;:!?])/i, wrong: 'a + Participe', fix: 'ait + Participe (Subjonctif passé)' },
  { regex: /\bont\s+(?:[ée]t[ée]|fait|investi|pris|mis|dit|vu|eu|permis|cr[ée][ée]|d[ée]cid[ée]|donn[ée]|r[ée]duit|augment[ée])(?=$|[\s,.;:!?])/i, wrong: 'ont + Participe', fix: 'aient + Participe (Subjonctif passé)' },
  { regex: /(?<!\b(?:ait|aient|aie|aies|ayons|ayez|soit|soient|a|ont)\s+)\bfait\b(?!\s+que)/i, wrong: 'fait', fix: 'fasse (Subjonctif von faire)' },
  { regex: /\bfont\b/i, wrong: 'font', fix: 'fassent (Subjonctif von faire)' },
  { regex: /\bpeut\b/i, wrong: 'peut', fix: 'puisse (Subjonctif von pouvoir)' },
  { regex: /\bpeuvent\b/i, wrong: 'peuvent', fix: 'puissent (Subjonctif von pouvoir)' },
  { regex: /\bva\b/i, wrong: 'va', fix: 'aille (Subjonctif von aller)' },
  { regex: /\bvont\b/i, wrong: 'vont', fix: 'aillent (Subjonctif von aller)' },
  { regex: /\bsait\b/i, wrong: 'sait', fix: 'sache (Subjonctif von savoir)' },
  { regex: /\bsavent\b/i, wrong: 'savent', fix: 'sachent (Subjonctif von savoir)' },
  { regex: /\bveut\b/i, wrong: 'veut', fix: 'veuille (Subjonctif von vouloir)' },
  { regex: /\bdoit\b/i, wrong: 'doit', fix: 'doive (Subjonctif von devoir)' },
  { regex: /\bprend\b/i, wrong: 'prend', fix: 'prenne (Subjonctif von prendre)' },
  { regex: /\bdevient\b/i, wrong: 'devient', fix: 'devienne (Subjonctif von devenir)' },
  { regex: /\bvient\b/i, wrong: 'vient', fix: 'vienne (Subjonctif von venir)' },
  { regex: /\b(?:il|elle|on)\s+a\b/i, wrong: 'a', fix: 'ait (Subjonctif von avoir)' },
  { regex: /\b(?:ils|elles)\s+ont\b/i, wrong: 'ont', fix: 'aient (Subjonctif von avoir)' },
];

/**
 * Performs strict French micro-grammar diff on a user sentence:
 * - Mode errors (Indicatif instead of Subjonctif)
 * - Si-clause errors ("Les si n'aiment pas les -rais")
 * - Accord errors (gender/number agreement on past participles & determiners)
 * - Pronoun placement errors
 * - Register upgrades (C1 elevation)
 */
export function analyzeFrenchMicroGrammar(sentence, card = null) {
  const raw = String(sentence || '').trim();
  const modeErrors = [];
  const accordErrors = [];
  const structureErrors = [];
  const registerUpgrades = [];

  if (!raw) {
    return {
      hasErrors: true,
      modeErrors,
      accordErrors,
      structureErrors: ['Kein französischer Satz eingegeben.'],
      grammarErrors: ['Kein französischer Satz eingegeben.'],
      registerUpgrades,
      triggerSatisfied: false,
    };
  }

  // 1. Subjonctif vs. Indicatif detection
  SUBJONCTIF_TRIGGER_REGEX.lastIndex = 0;
  let match;
  while ((match = SUBJONCTIF_TRIGGER_REGEX.exec(raw)) !== null) {
    const triggerPhrase = match[1];
    // Stop scanning at coordinating/relative clause boundaries to avoid false positives
    const clause = match[2].split(/\b(?:qui|mais|or|toutefois|n[ée]anmoins|cependant|pourtant|car)\b/i)[0];
    for (const trap of INDICATIF_TRAP_VERBS) {
      if (trap.regex.test(clause)) {
        modeErrors.push(
          `Modus-Fehler nach „${triggerPhrase}“: Indicatif („${trap.wrong}“) statt Subjonctif → nutze ${trap.fix}.`
        );
        break;
      }
    }
  }

  // Trap: "malgré que"
  if (/\bmalgr[ée]\s+qu['’e]/i.test(raw)) {
    structureErrors.push(
      'Grammatik-/Register-Falle: „malgré que“ vermeiden! Nutze „bien que / quoique + Subjonctif“ ODER „en dépit de / malgré + Nomen“.'
    );
  }

  // Trap: "sans que ... pas"
  if (/\bsans\s+qu['’e][^,.;!?]{1,50}\bpas\b/i.test(raw)) {
    structureErrors.push(
      'Doppelte Verneinung nach „sans que“: nach „sans que“ steht KEIN „pas“ (nur Subjonctif).'
    );
  }

  // 2. Si-clause error ("Les si n'aiment pas les -rais")
  const siCondMatch = raw.match(/\bsi\s+(?:j['’]|tu|il|elle|on|nous|vous|ils|elles|l['’][ée]tat|le\s+\w+|la\s+\w+|les\s+\w+)\s+(?:ne\s+)?([a-zàâçéèêëîïôûùüÿœæ]+(?:rais|rait|rions|riez|raient))(?=$|[\s,.;:!?])/i);
  if (siCondMatch) {
    modeErrors.push(
      `Si-Satz-Fehler: « si ... ${siCondMatch[1]} » — „Les si n’aiment pas les -rais!“ Nach « si » steht Imparfait (Typ II) oder Plus-que-parfait (Typ III), niemals Conditionnel.`
    );
  }

  // 3. Gérondif spelling traps (-ger verbs)
  if (/\ben\s+(?:[ée]changant|partagant|encouragant|prot[ée]gant|changant|engagant)(?=$|[\s,.;:!?])/i.test(raw)) {
    structureErrors.push(
      'Gérondif-Schreibfehler bei -ger-Verb: das „e“ vor -ant bleibt erhalten (z. B. « en échangeant », « en partageant »).'
    );
  }

  // 4. Accord errors (determiners & past participles — accent-safe word boundaries)
  if (/\btout\s+les\b/i.test(raw)) {
    accordErrors.push('Accord-Fehler: « tout les » → korrekt ist « tous les » (Plural).');
  }
  if (/\bbeaucoup\s+des\s+(?!autres\b)/i.test(raw)) {
    accordErrors.push('Präpositions-/Artikel-Fehler: nach Mengenangaben steht « de » ohne Artikel (« beaucoup de », besser C1: « bon nombre de »).');
  }
  if (/\b(?:elle|la\s+\w+|une\s+\w+|sa\s+fille|cette\s+\w+)\s+(?:est|s['’]est|s['’]y\s+est)\s+(?:all[ée]|venu|devenu|rest[ée]|parti|arriv[ée]|[ée]panoui|oppos[ée]|expos[ée])(?=$|[\s,.;:!?])/i.test(raw)) {
    accordErrors.push(
      'Accord du participe passé (feminin): Bei weiblichem Subjekt mit « être » fehlt das « -e » am Participe passé (z. B. s’est épanouie / s’y est opposée).'
    );
  }
  if (/\b(?:elles|les\s+(?:femmes|familles|filles|r[ée]formes|rumeurs|informations|s[ée]quelles|in[ée]galit[ée]s))(?:\s+\w+){0,2}\s+(?:sont|soient|se\s+sont|s['’]y\s+sont)\s+(?:(?:encore|souvent|toujours|peu\s+[àa]\s+peu|fermement)\s+)*(?:all[ée]e?|venue?|devenue?|rest[ée]e?|partie?|arriv[ée]e?|[ée]panouie?|oppos[ée]e?|expos[ée]e?|confront[ée]e?|touch[ée]e?|engendr[ée]e?)(?=$|[\s,.;:!?])/i.test(raw)) {
    accordErrors.push(
      'Accord du participe passé (f.pl.): Bei weiblichem Plural-Subjekt mit « être » fehlt die Endung « -es » (z. B. soient exposées / se sont opposées).'
    );
  }
  const codFplMatch = raw.match(
    /\bles\s+(?:fausses\s+)?(?:informations|rumeurs|s[ée]quelles|in[ée]galit[ée]s|mesures|cons[ée]quences|r[ée]formes)[^,.;!?]{0,30}\bqu['’e][^,.;!?]{1,40}\b(?:a|ont|avons|avez)\s+(relay[ée]e?s?|mises?|mis|diffus[ée]e?s?|propag[ée]e?s?|cr[ée][ée]e?s?|adopt[ée]e?s?|propos[ée]e?s?)(?=$|[\s,.;:!?])/i
  );
  if (codFplMatch && !/(?:es|[ée]es)$/i.test(codFplMatch[1])) {
    accordErrors.push(
      `Accord mit vorangestelltem COD (f.pl.): « ${codFplMatch[1]} » muss an das weibliche Plural-COD angepasst werden (z. B. mises / relayées).`
    );
  }
  if (/\bprivil[ée]gi(?:er|e|ent|ons|ez)\s+(?:de|d['’]|[àa])\b/i.test(raw)) {
    structureErrors.push(
      'Verbkonstruktion: « privilégier » ist direkt transitiv (ohne Präposition: « privilégier la qualité », nie « privilégier de »).'
    );
  }

  // 5. Double pronoun placement traps
  if (/\b(?:le\s+me|la\s+me|les\s+me|le\s+te|la\s+te|le\s+nous|les\s+nous|lui\s+le|lui\s+la|lui\s+les|leur\s+le|en\s+y|y\s+s['’]|en\s+s['’])\b/i.test(raw)) {
    structureErrors.push(
      'Pronomen-Reihenfolge falsch! Korrekte Ordnung vor dem Verb: me/te/se/nous/vous → le/la/les → lui/leur → y → en (z. B. s’y / s’en / nous les / la lui).'
    );
  }

  // 6. Verify card-specific grammar trigger if provided
  let triggerSatisfied = true;
  if (card?.grammar_trigger) {
    const trig = String(card.grammar_trigger).toLowerCase();
    if (trig.includes('gérondif') || trig.includes('gerondif')) {
      if (!/\ben\s+[a-zàâçéèêëîïôûùüÿœæ'-]+ant\b/i.test(raw)) {
        triggerSatisfied = false;
        structureErrors.push(
          `Grammar Trigger fehlt (${card.grammar_trigger}): Dein Satz enthält kein Gérondif (« en + ...-ant »).`
        );
      }
    } else if (trig.includes('si-clause') || trig.includes('si-satz')) {
      if (!/\bsi\b/i.test(raw) && !/\b(?:à condition que|dans l['’]hypothèse|au cas où|sans)\b/i.test(raw)) {
        triggerSatisfied = false;
        structureErrors.push(
          `Grammar Trigger fehlt (${card.grammar_trigger}): Baue einen vollständigen Si-Satz (Si + Imparfait/Plus-que-parfait → Conditionnel).`
        );
      }
    } else if (trig.includes('double pronoun') || trig.includes('pronoun "en"')) {
      if (!/\b(?:s['’]y|s['’]en|en\s+(?:sont|est|être|être|soient|soucient|affranchir|affranchissent)|nous\s+(?:la|le|les)|les\s+leur|la\s+lui|y\s+)/i.test(raw)) {
        triggerSatisfied = false;
        structureErrors.push(
          `Grammar Trigger fehlt (${card.grammar_trigger}): Setze das Objektpronomen (« y », « en » oder Doppelpronomen) aktiv vor dem Verb ein.`
        );
      }
    }
  }

  // 7. Register upgrades (non-blocking coaching suggestions for C1 Abitur level)
  if (/\bmais\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « mais » → ersetze durch « toutefois », « néanmoins » oder « cependant ».');
  }
  if (/\bparce\s+que\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « parce que » → gehobener: « étant donné que », « puisque » oder « en raison de ».');
  }
  if (/\bbeaucoup\s+de\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « beaucoup de » → C1-Abitur: « bon nombre de », « de nombreux » oder « une multitude de ».');
  }
  if (/\btr[èe]s\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « très » → präziser: « particulièrement », « nettement » oder « profondément ».');
  }
  if (/\b(?:et\s+aussi|en\s+plus)\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « et aussi / en plus » → C1-Konnektor: « en outre », « par ailleurs » oder « de surcroît ».');
  }
  if (/\bje\s+pense\s+que\b/i.test(raw)) {
    registerUpgrades.push('Register-Upgrade: « je pense que » → eleganter: « à mon sens », « il me semble que » oder « force est de constater que ».');
  }

  const grammarErrors = [...modeErrors, ...accordErrors, ...structureErrors];
  return {
    hasErrors: grammarErrors.length > 0,
    modeErrors,
    accordErrors,
    structureErrors,
    grammarErrors,
    registerUpgrades,
    triggerSatisfied: triggerSatisfied && modeErrors.length === 0 && accordErrors.length === 0,
  };
}

/**
 * Local deterministic fallback & safety guard for Prompt B:
 * French Mirror Test & Grammar Reflex Evaluator.
 * Returns strict JSON: { passed, grammar_errors, missing_synonyms, follow_up_question, feedback }
 */
export function evaluateFrenchMirrorLocally(card, transcriptEntries = []) {
  const userTexts = transcriptEntries
    .filter((e) => e.role === 'user')
    .map((e) => e.text);
  const combined = userTexts.join(' ').trim();
  const wordCount = combined.split(/\s+/).filter(Boolean).length;

  const synMatch = matchFrenchSynonyms(combined, card?.french_synonyms || []);
  const missingSynonyms = !synMatch.hasMinimumSynonyms;

  // Check if user explained the grammatical reflex (Subjonctif, Gérondif, Si-clause, Accord, Pronouns, etc.)
  const trigLower = String(card?.grammar_trigger || '').toLowerCase();
  const mentionsGrammarReflex =
    /(subjonctif|konjunktiv|indicatif|indikativ|g[ée]rondif|participe|accord|kongruenz|si-satz|imparfait|conditionnel|plus-que-parfait|pronomen|pronoun|doppelpronomen|\by\b|\ben\b|mise en relief|concordance|register|konnektor|transitiv|nominal|ausl[öo]ser|trigger|reflex|erzwingt|verlangt|weil|damit|einr[äa]umung|konzession|zweifel|bedingung)/i.test(
      combined
    );

  // Check if user wrote any French sentence inside their explanation and scan it for micro-grammar traps
  const micro = analyzeFrenchMicroGrammar(combined, null);
  const grammarErrors = [...micro.modeErrors, ...micro.accordErrors, ...micro.structureErrors];

  // Also flag specific trigger confusion (e.g., if Subjonctif card and user says "Indicatif reicht")
  if (trigLower.includes('subjonctif') && !/(subjonctif|konjunktiv)/i.test(combined)) {
    grammarErrors.push(
      `Grammatik-Reflex fehlt: Erkläre klar, warum hier der Subjonctif (${card.grammar_trigger}) zwingend ausgelöst wird.`
    );
  }
  if ((trigLower.includes('gérondif') || trigLower.includes('gerondif')) && !/(g[ée]rondif|gerondif|-ant|en\s+\w+ant)/i.test(combined)) {
    grammarErrors.push(
      'Grammatik-Reflex fehlt: Erkläre Bildung und Funktion des Gérondif (en + -ant, gleiches Subjekt).'
    );
  }
  if (trigLower.includes('si-clause') && !/(imparfait|conditionnel|plus-que-parfait|si-satz|rais)/i.test(combined)) {
    grammarErrors.push(
      'Grammatik-Reflex fehlt: Erkläre die Zeitenfolge im Si-Satz (kein -rais nach si!).'
    );
  }

  const passed =
    !missingSynonyms &&
    mentionsGrammarReflex &&
    grammarErrors.length === 0 &&
    wordCount >= 12;

  if (passed) {
    return {
      passed: true,
      grammar_errors: [],
      missing_synonyms: false,
      follow_up_question: null,
      feedback: `Très bien ! Du hast „${card.target_expression}“, die französischen Synonyme (${synMatch.matched.join(
        ', '
      )}) und den Grammatik-Reflex (${card.grammar_trigger}) glasklar erklärt.`,
    };
  }

  const followUps = [];
  if (missingSynonyms) {
    followUps.push(
      `Nenne mindestens 1–2 konkrete französische Synonyme für „${card.target_expression}“ und grenze ihr Register/ihre Nuance ab!`
    );
  }
  if (!mentionsGrammarReflex || grammarErrors.length > 0) {
    followUps.push(
      `Warum genau wird hier „${card.grammar_trigger}“ ausgelöst — und wie lautet dein fehlerfreier französischer Beispielsatz ohne Modus-/Accord-Fehler?`
    );
  }
  if (wordCount < 12) {
    followUps.push('Führe deine Erklärung noch etwas genauer aus, damit der Reflex beim freien Sprechen sitzt.');
  }

  return {
    passed: false,
    grammar_errors: grammarErrors,
    missing_synonyms: missingSynonyms,
    follow_up_question: followUps[0] || 'Ergänze noch den Grammatik-Reflex und ein französisches Synonym.',
    feedback: [
      missingSynonyms ? 'Französische Synonyme fehlen noch.' : null,
      grammarErrors.length ? `Grammatik-Hinweise: ${grammarErrors.join(' ')}` : null,
      !mentionsGrammarReflex ? `Erkläre den Auslöser (${card.grammar_trigger}) konkret.` : null,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/**
 * Strict Phase 4 Mastery evaluator for French Abitur live sentence transformations.
 * Any wrong verb mood, missing accord, missing target/trigger, or missing French synonym -> passed = false (resets streak to 0!).
 */
export function evaluateFrenchMasteryLocally(card, sentenceInput, synonymsInput) {
  const cleanSentence = String(sentenceInput || '').trim();
  const cleanSyn = String(synonymsInput || '').trim();
  const combinedForSyns = `${cleanSyn} ${cleanSentence}`.trim();

  const words = cleanSentence.split(/\s+/).filter(Boolean);
  const errors = [];

  if (words.length < 5) {
    errors.push('Bitte formuliere einen vollständigen französischen Transformationssatz (mind. 5 Wörter).');
  }

  const synMatch = matchFrenchSynonyms(combinedForSyns, card?.french_synonyms || []);
  const missingSynonyms = !synMatch.hasMinimumSynonyms;
  if (missingSynonyms) {
    errors.push(
      `Französisches Synonym fehlt! Nenne mind. 1 Synonym aus dem Registerfeld (z. B. ${extractSynonymCore(
        card?.french_synonyms?.[0]
      )}).`
    );
  }

  const micro = analyzeFrenchMicroGrammar(cleanSentence, card);
  if (micro.grammarErrors.length > 0) {
    errors.push(...micro.grammarErrors);
  }

  const hasTargetOrSynonymInSentence =
    containsFrenchExpression(cleanSentence, card?.target_expression || '') ||
    (card?.french_synonyms || []).some((s) => containsFrenchExpression(cleanSentence, s));

  if (!hasTargetOrSynonymInSentence) {
    errors.push(
      `Der Zielausdruck « ${card?.target_expression} » (oder eines seiner C1-Synonyme) wurde im Transformationssatz nicht aktiv verwendet.`
    );
  }

  return {
    passed: errors.length === 0,
    grammar_errors: micro.grammarErrors,
    missing_synonyms: missingSynonyms,
    matched_synonyms: synMatch.matched,
    register_upgrades: micro.registerUpgrades,
    errors,
  };
}
