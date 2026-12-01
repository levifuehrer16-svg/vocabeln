/**
 * Bavarian G9 French Abitur & Fluency Grammar Engine — Data Model & Curated C1 Seed Deck
 * Strictly implements FRENCH_BRANCH_SPEC.md Section 1 (VocabCard extension & 9 Abitur topics).
 */

export const FRENCH_ABITUR_FOCUS_TITLE =
  'Bayerisches Französisch-Abitur & Referate (Flüssige Grammatik & C1-Wortschatz)';

export const ABITUR_TOPIC_ENUM = {
  LA_FRANCOPHONIE: 'LA_FRANCOPHONIE',
  PARIS_ET_PROVINCE: 'PARIS_ET_PROVINCE',
  SOCIETE_MULTICULTURELLE: 'SOCIETE_MULTICULTURELLE',
  LITTERATURE_ET_CINEMA: 'LITTERATURE_ET_CINEMA',
  RELATIONS_FRANCO_ALLEMANDES: 'RELATIONS_FRANCO_ALLEMANDES',
  MODES_DE_VIE: 'MODES_DE_VIE',
  MONDE_DU_TRAVAIL: 'MONDE_DU_TRAVAIL',
  MEDIAS_ET_COMMUNICATION: 'MEDIAS_ET_COMMUNICATION',
  ENVIRONNEMENT_ET_AVENIR: 'ENVIRONNEMENT_ET_AVENIR',
};

export const ABITUR_TOPICS = [
  {
    id: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    number: 1,
    title: 'La Francophonie',
    germanLabel: '1. La Francophonie',
    description:
      'Verbreitung weltweit, Kolonialgeschichte Maghreb/Westafrika, DROM-COM wie La Réunion, Kanada/Québec',
    examinerPrompt:
      'La francophonie est-elle aujourd’hui un espace de coopération équitable ou encore marquée par l’héritage colonial ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    number: 2,
    title: 'Paris et Province',
    germanLabel: '2. Paris et Province',
    description: 'Zentralismus, Stadtentwicklung, Tourismus, Wohnungsnot, Leben auf dem Land',
    examinerPrompt:
      'Le centralisme parisien est-il un atout pour le rayonnement de la France ou un frein pour la province ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    number: 3,
    title: 'Société multiculturelle',
    germanLabel: '3. Société multiculturelle',
    description: 'Einwanderung, Integration, les banlieues, soziale Ungleichheit, laïcité',
    examinerPrompt:
      'Dans quelle mesure le principe de laïcité favorise-t-il ou complique-t-il le vivre-ensemble dans les banlieues ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    number: 4,
    title: 'Littérature et Cinéma',
    germanLabel: '4. Littérature et Cinéma',
    description:
      'Monsieur Ibrahim et les fleurs du Coran, Intouchables, La Haine – Identität, Familie, interreligiöses Zusammenleben',
    examinerPrompt:
      'En quoi la relation entre Momo et Monsieur Ibrahim dépasse-t-elle les frontières religieuses et générationnelles ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    number: 5,
    title: 'Relations franco-allemandes',
    germanLabel: '5. Relations franco-allemandes',
    description: 'Erbfeindschaft zu Freundschaft, Élysée-Vertrag, kulturelle Unterschiede, EU-Zusammenarbeit',
    examinerPrompt:
      'Le couple franco-allemand reste-t-il le véritable moteur de l’Union européenne malgré les divergences politiques actuelles ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    number: 6,
    title: 'Modes de vie',
    germanLabel: '6. Modes de vie',
    description: 'Moderne Familienmodelle, Rollenbilder/Gleichberechtigung, Konsumverhalten, Jugendkultur',
    examinerPrompt:
      'Les jeunes générations parviennent-elles réellement à concilier quête d’authenticité et société de consommation ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    number: 7,
    title: 'Monde du travail',
    germanLabel: '7. Monde du travail',
    description: 'Jugendarbeitslosigkeit, Streikkultur, Arbeitsbedingungen, télétravail, Vier-Tage-Woche',
    examinerPrompt:
      'Le télétravail et la semaine de quatre jours sont-ils une solution durable ou creusent-ils de nouvelles inégalités ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    number: 8,
    title: 'Médias et Communication',
    germanLabel: '8. Médias et Communication',
    description: 'Soziale Netzwerke, Influencer, Fake News, Wandel des Journalismus, KI',
    examinerPrompt:
      'L’intelligence artificielle et les réseaux sociaux menacent-ils définitivement la crédibilité du journalisme traditionnel ?',
  },
  {
    id: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    number: 9,
    title: 'Environnement et Avenir',
    germanLabel: '9. Environnement et Avenir',
    description: 'Klimawandel, transition écologique, le nucléaire, Umweltpolitik',
    examinerPrompt:
      'Faut-il miser sur le nucléaire pour réussir la transition écologique ou accélérer la sortie vers les énergies renouvelables ?',
  },
];

export function deriveGrammarReflexBadge(grammarTrigger = '') {
  const lower = String(grammarTrigger || '').toLowerCase();
  if (lower.includes('subjonctif')) return '⚡ Subjonctif-Auslöser';
  if (lower.includes('gérondif') || lower.includes('gerondif')) return '⚡ Gérondif-Reflex';
  if (lower.includes('si-clause') || lower.includes('si-satz') || lower.includes('conditionnel')) {
    return '⚡ Si-Satz-Reflex';
  }
  if (lower.includes('accord') || lower.includes('participe')) return '⚡ Accord-Falle';
  if (lower.includes('pronoun') || lower.includes('pronomen')) return '⚡ Doppelpronomen';
  if (lower.includes('concordance') || lower.includes('temps')) return '⚡ Concordance des temps';
  if (lower.includes('mise en relief') || lower.includes('cliv')) return '⚡ Mise en relief';
  return `⚡ ${String(grammarTrigger || 'Grammatik-Reflex').slice(0, 28)}`;
}

/**
 * Curated C1 Bavarian G9 Abitur Cards — 5 per topic (45 total),
 * every single card carrying mandatory french_synonyms (3 entries + register note),
 * grammar_trigger, chunk_template, reference_sentence, oral priming, examiner question,
 * and Phase 4 live transformation prompt.
 */
export const FRENCH_ABITUR_SEED_CARDS = [
  // ==================== 1. LA_FRANCOPHONIE ====================
  {
    id: 'fr-abi-01-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    target_expression: 'bien que',
    word: 'bien que',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'obwohl, wenngleich (Einräumung mit Subjonctif)',
    french_synonyms: [
      'quoique (gehoben, + Subjonctif)',
      'malgré le fait que (neutral-argumentativ, + Subjonctif)',
      'en dépit de (schriftsprachlich, + Nomen)',
    ],
    grammar_trigger: 'Subjonctif présent after concession',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Nach bien que / quoique steht IMMER der Subjonctif (nie Indicatif: soit, ait, fasse, puisse).',
    chunk_template: "Bien qu'il soit indéniable que + [Subjonctif], il convient de nuancer...",
    reference_sentence:
      "Bien que le français soit parlé sur cinq continents, son avenir démographique se joue principalement en Afrique subsaharienne.",
    example:
      "Bien que le français soit parlé sur cinq continents, son avenir démographique se joue principalement en Afrique subsaharienne.",
    priming_prompt:
      "Du hältst ein Referat über La Francophonie. Wie leitest du den Einwand ein: 'Obwohl Französisch auf fünf Kontinenten gesprochen wird, entscheidet sich seine Zukunft vor allem in Afrika' – und erzwingst dabei automatisch den Subjonctif?",
    examiner_question:
      'Selon vous, le français reste-t-il vraiment une langue mondiale influente face à la domination de l’anglais ?',
    transformation_prompt:
      "Reformuliere mit « bien que » (+ Subjonctif) UND nenne mind. 1 Synonym (z. B. quoique / en dépit de): « Le français est présent partout, mais l'anglais domine les sciences. »",
  },
  {
    id: 'fr-abi-01-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    target_expression: 'en préservant',
    word: 'en préservant',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'indem man bewahrt / unter Wahrung von',
    french_synonyms: [
      'en sauvegardant (gehoben, schützend)',
      'en perpétuant (bildungssprachlich, Traditionen fortführen)',
      'tout en maintenant (nuanciert, gleichzeitig bewahrend)',
    ],
    grammar_trigger: 'Gérondif (en + participe présent)',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: 'Gérondif = en + nous-Stamm + -ant (gleiches Subjekt in Haupt- und Nebensatz; ersetzt schwerfällige dass-Sätze).',
    chunk_template: 'En préservant + [Nomen], on parvient à + [Infinitif]...',
    reference_sentence:
      'En préservant la diversité linguistique au Québec et à La Réunion, la francophonie renforce sa légitimité culturelle.',
    example:
      'En préservant la diversité linguistique au Québec et à La Réunion, la francophonie renforce sa légitimité culturelle.',
    priming_prompt:
      "Referat über Québec und La Réunion: Wie drückst du elegant mit einem Gérondif aus: 'Indem sie die sprachliche Vielfalt bewahrt, stärkt die Frankophonie ihre kulturelle Legitimität'?",
    examiner_question:
      'Comment les territoires d’outre-mer comme La Réunion peuvent-ils valoriser leur identité créole au sein de la République ?',
    transformation_prompt:
      "Verbinde beide Sätze mit einem Gérondif (« en préservant » oder Synonym « en sauvegardant / en perpétuant »): « Le Québec protège sa langue. Ainsi, il affirme son identité. »",
  },
  {
    id: 'fr-abi-01-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    target_expression: 'mettre en lumière',
    word: 'mettre en lumière',
    pos: 'Wendung',
    level: 'C1',
    translation: 'beleuchten, ans Licht bringen, deutlich hervorheben',
    french_synonyms: [
      'mettre en évidence (analytisch, sachlich)',
      'souligner (neutral-gehoben, betonen)',
      'révéler au grand jour (expressiv, aufdecken)',
    ],
    grammar_trigger: 'Accord du participe passé avec COD antéposé',
    grammar_reflex_badge: '⚡ Accord-Falle',
    grammar_rule_short: 'Steht das direkte Objekt (que / les / la) VOR avoir, passt sich das Participe passé an (les tensions qu’il a mises en lumière).',
    chunk_template: "Les enjeux que cette étude a mis(es) en lumière montrent que...",
    reference_sentence:
      "Les séquelles coloniales que les historiens ont mises en lumière continuent d'influencer les relations avec le Maghreb.",
    example:
      "Les séquelles coloniales que les historiens ont mises en lumière continuent d'influencer les relations avec le Maghreb.",
    priming_prompt:
      "Prüfungsgespräch zur Kolonialgeschichte im Maghreb: Wie sagst du gehoben 'Die kolonialen Nachwirkungen (les séquelles, f.pl.), die die Historiker ans Licht gebracht haben' – inklusive korrektem Accord du participe passé?",
    examiner_question:
      'Pourquoi la mémoire coloniale reste-t-elle un sujet aussi sensible entre la France et les pays du Maghreb ?',
    transformation_prompt:
      "Setze ins Passé composé mit korrektem Accord (COD vorangestellt) und einem Synonym für « mettre en lumière »: « Les inégalités (f.pl.) que l'auteure met en lumière sont frappantes. »",
  },
  {
    id: 'fr-abi-01-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    target_expression: 'il est indispensable que',
    word: 'il est indispensable que',
    pos: 'Wendung',
    level: 'C1',
    translation: 'es ist unerlässlich, dass',
    french_synonyms: [
      'il est primordial que (gehoben, vorrangig, + Subj.)',
      'il importe que (schriftsprachlich, + Subj.)',
      'il est impératif que (nachdrücklich, + Subj.)',
    ],
    grammar_trigger: 'Subjonctif présent after necessity',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Unpersönliche Notwendigkeit (il faut / il est indispensable / primordial que) verlangt zwingend den Subjonctif.',
    chunk_template: 'Il est indispensable que les États + [Subjonctif] afin de...',
    reference_sentence:
      "Il est indispensable que la coopération francophone devienne un partenariat d'égal à égal avec l'Afrique de l'Ouest.",
    example:
      "Il est indispensable que la coopération francophone devienne un partenariat d'égal à égal avec l'Afrique de l'Ouest.",
    priming_prompt:
      "Abschluss-Plädoyer im Referat über Westafrika: Ersetze das simple 'il faut que' durch einen C1-Notwendigkeits-Chunk ('Es ist unerlässlich, dass die Kooperation auf Augenhöhe wird') im Subjonctif.",
    examiner_question:
      'Que devrait changer la France dans sa politique africaine pour regagner la confiance de la jeunesse francophone ?',
    transformation_prompt:
      "Wandle in einen C1-Satz mit « il est indispensable que » (+ Subjonctif) und nenne ein französisches Synonym: « La France doit écouter ses partenaires africains. »",
  },
  {
    id: 'fr-abi-01-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LA_FRANCOPHONIE,
    target_expression: 'se heurter à',
    word: 'se heurter à',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'stoßen auf (Widerstand, Hindernisse, Grenzen)',
    french_synonyms: [
      'être confronté à (neutral-gehoben, konfrontiert sein mit)',
      'faire face à (argumentativ, sich stellen)',
      'buter contre (bildhaft, an etwas scheitern)',
    ],
    grammar_trigger: 'Double pronoun placement (y / en / se)',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: 'Bei se heurter à wird « à + Sache » durch « y » ersetzt und steht direkt vor dem Verb: s’y heurter / ils s’y heurtent.',
    chunk_template: "Cette politique s'y heurte malheureusement encore lorsqu'il s'agit de...",
    reference_sentence:
      "Les jeunes diplômés des DROM-COM se heurtent à un chômage élevé, et les réformes locales s'y heurtent depuis des décennies.",
    example:
      "Les jeunes diplômés des DROM-COM se heurtent à un chômage élevé, et les réformes locales s'y heurtent depuis des décennies.",
    priming_prompt:
      "Diskussion über die DROM-COM (La Réunion): Wie vermeidest du Wortwiederholung und sagst elegant 'Sie stoßen dort/darauf (auf diese Hindernisse)' mit se + y vor dem Verb?",
    examiner_question:
      'Quels obstacles économiques freinent encore le développement des départements d’outre-mer ?',
    transformation_prompt:
      "Ersetze « à ces obstacles » durch das Pronomen « y » mit « se heurter à » und gib ein französisches Synonym an: « Les projets locaux se heurtent à ces obstacles. »",
  },

  // ==================== 2. PARIS_ET_PROVINCE ====================
  {
    id: 'fr-abi-02-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    target_expression: 'si les pouvoirs publics investissaient',
    word: 'si les pouvoirs publics investissaient',
    pos: 'Wendung',
    level: 'C1',
    translation: 'wenn die öffentliche Hand investieren würde (Hypothese Typ II)',
    french_synonyms: [
      'à condition que les autorités investissent (gehoben, + Subj.)',
      'dans l’hypothèse où l’État investirait (C1, + Conditionnel)',
      'au cas où les collectivités investiraient (vorsichtig-hypothetisch)',
    ],
    grammar_trigger: 'Si-clause Type II (Si + Imparfait -> Conditionnel présent)',
    grammar_reflex_badge: '⚡ Si-Satz-Reflex',
    grammar_rule_short: '« Les si n’aiment pas les -rais »: Nach si steht im Typ II IMMER Imparfait, im Hauptsatz Conditionnel présent.',
    chunk_template: 'Si les pouvoirs publics + [Imparfait], la province pourrait + [Infinitif]...',
    reference_sentence:
      'Si les pouvoirs publics investissaient davantage dans les trains régionaux, la fracture entre Paris et la province diminuerait sensiblement.',
    example:
      'Si les pouvoirs publics investissaient davantage dans les trains régionaux, la fracture entre Paris et la province diminuerait sensiblement.',
    priming_prompt:
      "Debatte über Paris vs. Provinz: Formuliere eine Hypothese Typ II ('Wenn die öffentliche Hand mehr in Regionalzüge investieren würde, würde die Kluft sinken') — ohne die typische Falle 'si + conditionnel'!",
    examiner_question:
      'Comment pourrait-on rendre les villes moyennes et les zones rurales plus attractives pour les jeunes actifs ?',
    transformation_prompt:
      "Korrigiere die Si-Falle (Typ II: Imparfait + Conditionnel) und nenne eine C1-Alternative für « si »: « Si l'État construirait plus de logements, les loyers baissent. »",
  },
  {
    id: 'fr-abi-02-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    target_expression: 'engendrer',
    word: 'engendrer',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'hervorrufen, nach sich ziehen, verursachen (C1 statt faire/causer)',
    french_synonyms: [
      'entraîner (neutral-argumentativ, zur Folge haben)',
      'susciter (gehoben, auslösen – v.a. Gefühle/Debatten)',
      'provoquer (deutlich, hervorrufen)',
    ],
    grammar_trigger: 'Accord du participe passé (Passif avec être)',
    grammar_reflex_badge: '⚡ Accord-Falle',
    grammar_rule_short: 'Im Passiv mit être richtet sich das Participe passé immer nach dem Subjekt (la crise engendrée / les tensions sont engendrées).',
    chunk_template: 'Ce phénomène risque d’engendrer + [Nomen], ce qui accentue...',
    reference_sentence:
      'La flambée des loyers parisiens a engendré une gentrification massive, dont les conséquences sont souvent sous-estimées.',
    example:
      'La flambée des loyers parisiens a engendré une gentrification massive, dont les conséquences sont souvent sous-estimées.',
    priming_prompt:
      "Referat zur Wohnungsnot in Paris: Ersetze das banale Verb 'causer/faire' durch ein C1-Verb für 'verursachen/nach sich ziehen' im Satz über die Mietpreisexplosion und Gentrifizierung.",
    examiner_question:
      'Quelles sont les conséquences sociales du tourisme de masse et de plateformes comme Airbnb à Paris ?',
    transformation_prompt:
      "Ersetze « cause » durch « engendrer » im Passiv (mit korrektem Accord!) und nenne 1 Synonym: « Le surtourisme cause une hausse (f.) des loyers. »",
  },
  {
    id: 'fr-abi-02-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    target_expression: 'afin que',
    word: 'afin que',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'damit, auf dass (gehobener Finalsatz mit Subjonctif)',
    french_synonyms: [
      'pour que (standard, + Subjonctif)',
      'de sorte que (konsekutiv/final, + Subj. bei Absicht)',
      'dans le but que (formell-argumentativ, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif présent after purpose (but)',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Bei zwei verschiedenen Subjekten verlangen afin que / pour que zwingend den Subjonctif (bei gleichem Subjekt: afin de + Inf.).',
    chunk_template: 'Il faudrait décentraliser... afin que les régions puissent + [Infinitif].',
    reference_sentence:
      "Il convient de renforcer la décentralisation afin que les territoires ruraux puissent offrir des services publics dignes de ce nom.",
    example:
      "Il convient de renforcer la décentralisation afin que les territoires ruraux puissent offrir des services publics dignes de ce nom.",
    priming_prompt:
      "Mündliches Abitur zum Zentralismus: Wie verbindest du Maßnahme und Ziel mit Subjektwechsel ('damit die ländlichen Regionen öffentliche Dienste anbieten können') im gehobenen Register?",
    examiner_question:
      'La décentralisation menée en France depuis les années 1980 vous paraît-elle suffisante ?',
    transformation_prompt:
      "Verbinde mit « afin que » (+ Subjonctif von pouvoir/avoir) und nenne ein französisches Synonym: « L'État aide la province. Les jeunes y trouvent un emploi. »",
  },
  {
    id: 'fr-abi-02-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    target_expression: 'en dépit de',
    word: 'en dépit de',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'trotz, ungeachtet (+ Nomen, sehr gehobenes Abitur-Register)',
    french_synonyms: [
      'malgré (standard, + Nomen)',
      'nonobstant (sehr gehoben/juristisch, + Nomen)',
      'quand bien même (konzessiv-hypothetisch, + Conditionnel)',
    ],
    grammar_trigger: 'Nominalization instead of faulty "malgré que"',
    grammar_reflex_badge: '⚡ Nominalstil-Reflex',
    grammar_rule_short: 'NIEMALS « malgré que » sagen! Entweder en dépit de / malgré + Nomen ODER bien que + Subjonctif.',
    chunk_template: 'En dépit de + [Nomen], force est de constater que...',
    reference_sentence:
      'En dépit de son rayonnement culturel exceptionnel, la capitale souffre d’une saturation des transports et d’une crise du logement.',
    example:
      'En dépit de son rayonnement culturel exceptionnel, la capitale souffre d’une saturation des transports et d’une crise du logement.',
    priming_prompt:
      "Referat über Paris: Vermeide das umgangssprachliche 'malgré que' und leite den Kontrast nominal ein: 'Trotz ihrer kulturellen Strahlkraft leidet die Hauptstadt unter Wohnungsnot.'",
    examiner_question:
      'Pourquoi Paris attire-t-elle toujours autant d’étudiants et de touristes malgré le coût de la vie exorbitant ?',
    transformation_prompt:
      "Ersetze das fehlerhafte « malgré que » durch « en dépit de + Nomen » und nenne 1 Synonym: « Malgré que la vie est chère, Paris reste attractive. »",
  },
  {
    id: 'fr-abi-02-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.PARIS_ET_PROVINCE,
    target_expression: 'c’est précisément … qui',
    word: 'c’est précisément … qui',
    pos: 'Wendung',
    level: 'C1',
    translation: 'gerade … ist es, der/die/das (Mise en relief für mündliche Überzeugungskraft)',
    french_synonyms: [
      'ce qui explique …, c’est (strukturiert-analytisch)',
      'c’est bel et bien … qui (nachdrücklich-rhetorisch)',
      'voilà précisément ce qui (mündlich-präsentierend)',
    ],
    grammar_trigger: 'Mise en relief (Cleft sentence & Verb agreement)',
    grammar_reflex_badge: '⚡ Mise en relief',
    grammar_rule_short: 'Mit « c’est … qui » (Subjekt) oder « c’est … que » (Objekt) betonst du Argumente mündlich wie ein Muttersprachler.',
    chunk_template: "C'est précisément + [Kernargument] + qui explique pourquoi...",
    reference_sentence:
      "C'est précisément la désertification médicale qui pousse de nombreuses familles à hésiter avant de s'installer à la campagne.",
    example:
      "C'est précisément la désertification médicale qui pousse de nombreuses familles à hésiter avant de s'installer à la campagne.",
    priming_prompt:
      "Im Referat über das Landleben willst du den Hauptgrund rhetorisch hervorheben: 'Gerade der Ärztemangel (la désertification médicale) ist es, der viele Familien zögern lässt.'",
    examiner_question:
      'Qu’est-ce qui freine encore l’exode urbain des jeunes familles vers la campagne française ?',
    transformation_prompt:
      "Hebe das Subjekt mittels Mise en relief (« C'est précisément ... qui ») hervor und gib eine alternative Betonungsform an: « Le manque de transports isole les villages. »",
  },

  // ==================== 3. SOCIETE_MULTICULTURELLE ====================
  {
    id: 'fr-abi-03-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    target_expression: 'quoique',
    word: 'quoique',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'obgleich, wenngleich (C1-Variante zu bien que)',
    french_synonyms: [
      'bien que (standard-gehoben, + Subjonctif)',
      'encore que (einschränkend-gehoben, + Subjonctif)',
      'malgré le fait que (argumentativ, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif passé after concession',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Für abgeschlossene Handlungen nach quoique / bien que steht der Subjonctif passé (ait / soit + Participe passé).',
    chunk_template: 'Quoique le gouvernement ait + [Participe passé], les inégalités persistent...',
    reference_sentence:
      "Quoique le gouvernement ait investi des milliards dans les banlieues, le chômage des jeunes y demeure nettement supérieur à la moyenne.",
    example:
      "Quoique le gouvernement ait investi des milliards dans les banlieues, le chômage des jeunes y demeure nettement supérieur à la moyenne.",
    priming_prompt:
      "Du hältst ein Referat über die Banlieues. Wie leitest du den Einwand ein: 'Obwohl die Regierung viel Geld investiert hat, bleibt die Arbeitslosigkeit hoch' – und erzwingst dabei automatisch den Subjonctif passé?",
    examiner_question:
      'Les plans de rénovation urbaine suffisent-ils à briser la ségrégation sociale dans les banlieues françaises ?',
    transformation_prompt:
      "Reformuliere mit « quoique » (+ Subjonctif passé!) und einem Synonym für « rester » (z. B. demeurer): « L'État a investi beaucoup d'argent, mais les problèmes restent graves. »",
  },
  {
    id: 'fr-abi-03-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    target_expression: 'il ne semble pas que',
    word: 'il ne semble pas que',
    pos: 'Wendung',
    level: 'C1',
    translation: 'es scheint nicht, dass (Zweifel/Verneinung erzwingt Subjonctif)',
    french_synonyms: [
      'je doute que (persönlicher Zweifel, + Subjonctif)',
      'il est peu probable que (sachlich-abwägend, + Subjonctif)',
      'il n’est pas certain que (vorsichtig-diplomatisch, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif after negated opinion / doubt',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Verneinte Meinung/Wahrscheinlichkeit (ne pas penser / il ne semble pas / je doute que) löst den Subjonctif aus!',
    chunk_template: 'Il ne semble pas que cette approche soit suffisante pour...',
    reference_sentence:
      "Il ne semble pas que le modèle strictement assimilationniste puisse à lui seul garantir l'égalité des chances.",
    example:
      "Il ne semble pas que le modèle strictement assimilationniste puisse à lui seul garantir l'égalité des chances.",
    priming_prompt:
      "Prüfungsfrage zur Integrationspolitik: Wie äußerst du diplomatischen Zweifel ('Es scheint nicht, dass dieses Modell allein Chancengleichheit garantieren kann') mit zwingendem Subjonctif?",
    examiner_question:
      'Le modèle républicain d’intégration fonctionne-t-il encore dans la France du XXIe siècle ?',
    transformation_prompt:
      "Setze in die verneinte Form mit « il ne semble pas que » (+ Subjonctif!) und nenne 1 Synonym: « Cette mesure résout les discriminations. »",
  },
  {
    id: 'fr-abi-03-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    target_expression: 'favoriser l’inclusion tout en',
    word: 'favoriser l’inclusion tout en',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'Inklusion fördern und zugleich … (kontrastierendes Gérondif)',
    french_synonyms: [
      'promouvoir la cohésion sociale (gehoben, gesellschaftlichen Zusammenhalt fördern)',
      'encourager le vivre-ensemble (Abitur-Schlüsselbegriff)',
      'renforcer l’intégration (sachlich-politisch)',
    ],
    grammar_trigger: 'Gérondif with "tout en" (simultaneity / contrast)',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: '« tout en + -ant » betont Gleichzeitigkeit oder Gegensatz (« und zugleich / obwohl man ... ») — ideal für Abitur-Nuancierung.',
    chunk_template: "Il s'agit de favoriser l'inclusion tout en respectant + [Prinzip]...",
    reference_sentence:
      "L'école publique vise à favoriser l'inclusion tout en garantissant la neutralité religieuse exigée par la laïcité.",
    example:
      "L'école publique vise à favoriser l'inclusion tout en garantissant la neutralité religieuse exigée par la laïcité.",
    priming_prompt:
      "Debatte über laïcité in der Schule: Wie verbindest du zwei Werte elegant mit 'tout en + Gérondif' ('Inklusion fördern und zugleich die religiöse Neutralität garantieren')?",
    examiner_question:
      'Comment l’école française peut-elle défendre la laïcité sans donner le sentiment d’exclure certains élèves ?',
    transformation_prompt:
      "Verbinde mit « tout en + Gérondif » und einem Synonym für « favoriser l'inclusion »: « La laïcité unit les citoyens. Elle respecte la liberté de conscience. »",
  },
  {
    id: 'fr-abi-03-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    target_expression: 'en être victime',
    word: 'en être victime',
    pos: 'Wendung',
    level: 'C1',
    translation: 'dessen Opfer sein / davon betroffen sein (Pronomen en)',
    french_synonyms: [
      'subir de plein fouet (expressiv, voll abbekommen)',
      'pâtir de (gehoben, leiden unter)',
      'être touché par (neutral-sachlich)',
    ],
    grammar_trigger: 'Pronoun "en" replacing "de + noun"',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: '« être victime de + Nomen » wird bei Rückbezug durch « en » vor dem Verb ersetzt (beaucoup de jeunes en sont victimes).',
    chunk_template: 'Nombreux sont ceux qui en sont encore victimes malgré...',
    reference_sentence:
      "La discrimination à l'embauche est officiellement interdite, pourtant de nombreux habitants des quartiers populaires en sont toujours victimes.",
    example:
      "La discrimination à l'embauche est officiellement interdite, pourtant de nombreux habitants des quartiers populaires en sont toujours victimes.",
    priming_prompt:
      "Referat über Diskriminierung bei der Jobsuche: Vermeide die Wiederholung von 'de cette discrimination' und sage flüssig mit Pronomen 'en': 'Doch viele Bewohner der Banlieues sind noch immer Opfer davon.'",
    examiner_question:
      'Quelles mesures concrètes pourraient réduire la discrimination à l’embauche liée au nom ou au code postal ?',
    transformation_prompt:
      "Ersetze « de ces préjugés » durch das Pronomen « en » und gib 1 französisches Synonym für « être victime de » an: « Beaucoup de candidats sont victimes de ces préjugés. »",
  },
  {
    id: 'fr-abi-03-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE,
    target_expression: 'à moins que … ne',
    word: 'à moins que … ne',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'es sei denn, dass (C1-Bedingung mit ne explétif + Subjonctif)',
    french_synonyms: [
      'sauf si (standard, + Indicatif!)',
      'si … ne … pas (neutral, Bedingungssatz)',
      'à défaut de (gehoben, + Infinitif/Nomen)',
    ],
    grammar_trigger: 'Subjonctif + ne explétif after "à moins que"',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: '« à moins que » verlangt IMMER Subjonctif (+ elegantes ne explétif ohne Verneinungssinn; Achtung: sauf si steht mit Indicatif!).',
    chunk_template: "La situation ne s'améliorera pas, à moins que l'on ne + [Subjonctif]...",
    reference_sentence:
      "Le sentiment d'exclusion risque de s'aggraver, à moins que les pouvoirs publics n'investissent durablement dans l'éducation.",
    example:
      "Le sentiment d'exclusion risque de s'aggraver, à moins que les pouvoirs publics n'investissent durablement dans l'éducation.",
    priming_prompt:
      "Schlussfolgerung im Referat über soziale Ungleichheit: Wie formulierst du eine Warnung auf C1-Niveau ('es sei denn, die öffentliche Hand investiert nachhaltig in Bildung') mit Subjonctif?",
    examiner_question:
      'Que risque-t-il de se passer si le fossé social entre centres-villes et banlieues continue de se creuser ?',
    transformation_prompt:
      "Forme mit « à moins que ... ne » (+ Subjonctif) um und nenne das Synonym mit Indicatif: « Les tensions augmenteront si l'école ne change pas. »",
  },

  // ==================== 4. LITTERATURE_ET_CINEMA ====================
  {
    id: 'fr-abi-04-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    target_expression: 'incarner',
    word: 'incarner',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'verkörpern, sinnbildlich darstellen (Figurenanalyse)',
    french_synonyms: [
      'symboliser (analytisch, symbolisieren)',
      'personnifier (literarisch, personifizieren)',
      'représenter de manière emblématique (argumentativ-gehoben)',
    ],
    grammar_trigger: 'Concordance des temps (Analyse au présent vs. passé)',
    grammar_reflex_badge: '⚡ Concordance des temps',
    grammar_rule_short: 'Literatur- und Filmanalysen stehen im Présent de narration; Vorzeitigkeit wird sauber mit Passé composé markiert.',
    chunk_template: 'À travers son attitude, ce personnage incarne + [Abstraktum]...',
    reference_sentence:
      "Dans Monsieur Ibrahim et les fleurs du Coran, le vieil épicier incarne une sagesse soufie qui transcende les dogmes religieux.",
    example:
      "Dans Monsieur Ibrahim et les fleurs du Coran, le vieil épicier incarne une sagesse soufie qui transcende les dogmes religieux.",
    priming_prompt:
      "Charakterisierung von Monsieur Ibrahim im Abitur: Ersetze 'est un exemple pour' durch ein starkes C1-Analyseverb ('verkörpert eine Weisheit, die religiöse Dogmen überwindet').",
    examiner_question:
      'En quoi Monsieur Ibrahim joue-t-il un rôle de père de substitution pour Momo ?',
    transformation_prompt:
      "Formuliere eine C1-Figurenanalyse zu Intouchables oder Monsieur Ibrahim mit « incarner » und einem Synonym (« symboliser / personnifier ») im korrekten Analyse-Tempus.",
  },
  {
    id: 'fr-abi-04-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    target_expression: 'avant que … ne',
    word: 'avant que … ne',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'bevor (zeitlicher Nebensatz mit Subjonctif)',
    french_synonyms: [
      'avant de (bei gleichem Subjekt, + Infinitif)',
      'jusqu’à ce que (bis, + Subjonctif)',
      'en attendant que (während/bis, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif présent after "avant que"',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: '« avant que » verlangt IMMER Subjonctif (im Gegensatz zu « après que » + Indicatif!).',
    chunk_template: "Avant que le protagoniste ne prenne conscience de..., il...",
    reference_sentence:
      "Dans La Haine, la tension monte inexorablement avant que le destin des trois jeunes ne bascule dans la tragédie.",
    example:
      "Dans La Haine, la tension monte inexorablement avant que le destin des trois jeunes ne bascule dans la tragédie.",
    priming_prompt:
      "Filmanalyse zu 'La Haine': Wie beschreibst du den Spannungsaufbau ('bevor das Schicksal der drei Jugendlichen in die Tragödie kippt') mit Subjektwechsel und zwingendem Subjonctif?",
    examiner_question:
      'Pourquoi le film La Haine utilise-t-il le noir et blanc et un compte à rebours horaire ?',
    transformation_prompt:
      "Verbinde mit « avant que ... ne » (+ Subjonctif von comprendre/partir) und nenne eine Alternative: « Monsieur Ibrahim transmet sa philosophie à Momo. Il meurt. »",
  },
  {
    id: 'fr-abi-04-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    target_expression: 's’épanouir',
    word: 's’épanouir',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'aufblühen, sich persönlich entfalten',
    french_synonyms: [
      's’accomplir (gehoben, sich verwirklichen)',
      'se développer pleinement (neutral-klar)',
      'trouver son équilibre (nuanciert, zu sich finden)',
    ],
    grammar_trigger: 'Accord du participe passé des verbes pronominaux',
    grammar_reflex_badge: '⚡ Accord-Falle',
    grammar_rule_short: 'Reflexive Verben nutzen im Passé composé être: wenn « se » direktes Objekt ist (s’épanouir), stimmt das Partizip überein (elle s’est épanouie).',
    chunk_template: "Grâce à cette rencontre décisive, il/elle s'est véritablement épanoui(e)...",
    reference_sentence:
      "Au contact de Driss dans Intouchables, Philippe retrouve le goût de vivre et sa fille s'est peu à peu épanouie.",
    example:
      "Au contact de Driss dans Intouchables, Philippe retrouve le goût de vivre et sa fille s'est peu à peu épanouie.",
    priming_prompt:
      "Gespräch über 'Intouchables' oder 'Monsieur Ibrahim': Wie sagst du im Passé composé 'Seine Tochter / Momo ist dank dieser Begegnung aufgeblüht' – mit korrektem Accord beim reflexiven Verb?",
    examiner_question:
      'Dans Intouchables, qui aide réellement l’autre : Philippe ou Driss ?',
    transformation_prompt:
      "Setze mit weiblichem Subjekt (« la jeune fille » / « elles ») ins Passé composé mit korrektem Accord und nenne ein Synonym für « s'épanouir ».",
  },
  {
    id: 'fr-abi-04-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    target_expression: 'le seul … qui',
    word: 'le seul … qui',
    pos: 'Wendung',
    level: 'C1',
    translation: 'der/die einzige …, der/die (Superlativ-Relativsatz mit Subjonctif)',
    french_synonyms: [
      'l’unique personne qui (gehoben, + Subjonctif)',
      'le premier … qui (Superlativ-Konstruktion, + Subjonctif)',
      'le plus authentique qui (Superlativ, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif after superlative / le seul qui',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Nach le seul / l’unique / le meilleur + Relativpronomen steht der Subjonctif, um subjektive Bewertung auszudrücken.',
    chunk_template: "Il est le seul personnage qui sache + [Infinitif]...",
    reference_sentence:
      "Monsieur Ibrahim est le seul adulte qui sache écouter Momo sans le juger et qui lui offre une véritable tendresse.",
    example:
      "Monsieur Ibrahim est le seul adulte qui sache écouter Momo sans le juger et qui lui offre une véritable tendresse.",
    priming_prompt:
      "Mündliche Prüfung zu 'Monsieur Ibrahim': Wie hebst du Momos Bezugsperson hervor: 'Er ist der einzige Erwachsene, der Momo zuhören kann (savoir)' – mit dem eleganten Subjonctif?",
    examiner_question:
      'Pourquoi Momo se confie-t-il plus facilement à Monsieur Ibrahim qu’à son propre père ?',
    transformation_prompt:
      "Nutze « le seul ... qui » (+ Subjonctif von pouvoir/comprendre/savoir) und ein Synonym (« l'unique ... qui ») über Driss in Intouchables.",
  },
  {
    id: 'fr-abi-04-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.LITTERATURE_ET_CINEMA,
    target_expression: 'remettre en question',
    word: 'remettre en question',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'in Frage stellen, kritisch hinterfragen',
    french_synonyms: [
      'remettre en cause (sehr häufiges C1-Synonym)',
      'contester (stärker, anfechten)',
      'interroger de manière critique (akademisch-analytisch)',
    ],
    grammar_trigger: 'Double pronoun placement (le / la / les + lui / leur)',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: 'Reihenfolge vor dem Verb: me/te/se/nous/vous → le/la/les → lui/leur → y → en (z. B. il la lui fait remettre en question).',
    chunk_template: 'Ce film nous amène à remettre en question nos préjugés en...',
    reference_sentence:
      "La Haine remet en question la légitimité des institutions, et le réalisateur nous la fait percevoir à travers le regard des jeunes.",
    example:
      "La Haine remet en question la légitimité des institutions, et le réalisateur nous la fait percevoir à travers le regard des jeunes.",
    priming_prompt:
      "Interpretation von 'La Haine' oder 'Intouchables': Wie sagst du 'Der Film stellt unsere Vorurteile in Frage' und ersetzt 'nos préjugés' im nächsten Teilsatz korrekt durch ein Pronomen?",
    examiner_question:
      'Dans quelle mesure le cinéma français contemporain sert-il de miroir critique de la société ?',
    transformation_prompt:
      "Formuliere mit « remettre en question » + Doppelpronomen (z. B. « il nous les fait... ») und nenne ein französisches Synonym.",
  },

  // ==================== 5. RELATIONS_FRANCO_ALLEMANDES ====================
  {
    id: 'fr-abi-05-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    target_expression: 'si … n’avaient pas signé',
    word: 'si … n’avaient pas signé',
    pos: 'Wendung',
    level: 'C1',
    translation: 'hätten … nicht unterzeichnet (Irrealis der Vergangenheit, Typ III)',
    french_synonyms: [
      'sans la signature de (nominal, + Conditionnel passé)',
      'à défaut d’avoir signé (sehr gehoben)',
      'n’eût été la volonté de (literarisch-C2)',
    ],
    grammar_trigger: 'Si-clause Type III (Plus-que-parfait -> Conditionnel passé)',
    grammar_reflex_badge: '⚡ Si-Satz-Reflex',
    grammar_rule_short: 'Historische Hypothese (Typ III): Si + Plus-que-parfait → Hauptsatz im Conditionnel passé (aurait pu / n’aurait jamais existé).',
    chunk_template: "Si de Gaulle et Adenauer n'avaient pas + [Participe], l'Europe n'aurait pas...",
    reference_sentence:
      "Si Charles de Gaulle et Konrad Adenauer n'avaient pas signé le traité de l'Élysée en 1963, la réconciliation européenne aurait pris bien plus de temps.",
    example:
      "Si Charles de Gaulle et Konrad Adenauer n'avaient pas signé le traité de l'Élysée en 1963, la réconciliation européenne aurait pris bien plus de temps.",
    priming_prompt:
      "Abitur-Referat zum Élysée-Vertrag (1963): Formuliere eine historische Hypothese Typ III ('Wenn de Gaulle und Adenauer den Vertrag nicht unterzeichnet hätten, hätte die Versöhnung länger gedauert').",
    examiner_question:
      'Le traité de l’Élysée de 1963 et le traité d’Aix-la-Chapelle de 2019 ont-ils encore un impact concret pour les jeunes aujourd’hui ?',
    transformation_prompt:
      "Baue einen fehlerfreien Si-Satz Typ III (Plus-que-parfait + Conditionnel passé) zum Élysée-Vertrag und nenne eine nominale Alternative (« sans ... »).",
  },
  {
    id: 'fr-abi-05-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    target_expression: 'surmonter',
    word: 'surmonter',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'überwinden (Erbfeindschaft, Vorurteile, Differenzen)',
    french_synonyms: [
      'dépasser (gehoben, hinter sich lassen)',
      'venir à bout de (idiomatisch, bewältigen)',
      'transcender (bildungssprachlich, übersteigen)',
    ],
    grammar_trigger: 'Concordance des temps (Après avoir + Participe passé)',
    grammar_reflex_badge: '⚡ Concordance des temps',
    grammar_rule_short: 'Vorzeitigkeit bei gleichem Subjekt: « après + Infinitif passé » (après avoir surmonté l’ennemi héréditaire) statt umständlicher Nebensätze.',
    chunk_template: 'Après avoir surmonté + [Konflikt], les deux pays ont su...',
    reference_sentence:
      "Après avoir surmonté une inimitié héréditaire séculaire, la France et l'Allemagne sont devenues des partenaires incontournables au sein de l'UE.",
    example:
      "Après avoir surmonté une inimitié héréditaire séculaire, la France et l'Allemagne sont devenues des partenaires incontournables au sein de l'UE.",
    priming_prompt:
      "Einstieg ins Referat über die deutsch-französische Freundschaft: Wie sagst du flüssig mit Infinitif passé 'Nachdem sie eine jahrhundertealte Erbfeindschaft überwunden hatten, wurden beide Länder Partner'?",
    examiner_question:
      'Quels malentendus culturels persistent encore aujourd’hui entre Français et Allemands dans le monde politique ou professionnel ?',
    transformation_prompt:
      "Nutze « après avoir surmonté » (Infinitif passé) und nenne mindestens 1 C1-Synonym (« dépasser / transcender ») im Kontext EU-Zusammenarbeit.",
  },
  {
    id: 'fr-abi-05-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    target_expression: 'toutefois',
    word: 'toutefois',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'jedoch, gleichwohl, allerdings (C1 statt ständigem mais)',
    french_synonyms: [
      'néanmoins (sehr gehoben, nichtsdestotrotz)',
      'cependant (standard-gehoben, jedoch)',
      'or (logisch-argumentativ, nun aber)',
    ],
    grammar_trigger: 'Register upgrade & Concession nuance (Indicatif!)',
    grammar_reflex_badge: '⚡ Konnektor-Upgrade',
    grammar_rule_short: 'Anders als bien que stehen toutefois / néanmoins / cependant mit dem Indicatif und eliminieren monotones « mais ».',
    chunk_template: 'Il convient toutefois de souligner que + [Indicatif]...',
    reference_sentence:
      "La coopération culturelle via ARTE et l'OFAJ est exemplaire ; il convient toutefois de reconnaître des divergences sur l'énergie nucléaire.",
    example:
      "La coopération culturelle via ARTE et l'OFAJ est exemplaire ; il convient toutefois de reconnaître des divergences sur l'énergie nucléaire.",
    priming_prompt:
      "Im Kolloquium lobst du ARTE und das DFJW (OFAJ), willst aber ohne das schwache Wort 'mais' einlenken: 'Allerdings muss man Differenzen bei der Atomenergie anerkennen.'",
    examiner_question:
      'Les désaccords entre Paris et Berlin sur le nucléaire ou la défense menacent-ils l’amitié franco-allemande ?',
    transformation_prompt:
      "Ersetze « mais » durch « toutefois » (oder « néanmoins ») in einem Abitur-Satz zu kulturellen Unterschieden und nenne 2 weitere C1-Synonyme.",
  },
  {
    id: 'fr-abi-05-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    target_expression: 'pourvu que',
    word: 'pourvu que',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'vorausgesetzt, dass / sofern nur (+ Subjonctif)',
    french_synonyms: [
      'à condition que (präzise Bedingung, + Subjonctif)',
      'sous réserve que (formell-diplomatisch, + Subjonctif)',
      'dans la mesure où (einschränkend, + Indicatif)',
    ],
    grammar_trigger: 'Subjonctif présent after condition',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Bedingungen mit « pourvu que » oder « à condition que » erzwingen IMMER den Subjonctif (z. B. fassent, sachent, maintiennent).',
    chunk_template: "Le moteur franco-allemand restera efficace, pourvu que les gouvernements + [Subjonctif]...",
    reference_sentence:
      "L'Union européenne pourra relever les défis géopolitiques, pourvu que Paris et Berlin fassent preuve de solidarité.",
    example:
      "L'Union européenne pourra relever les défis géopolitiques, pourvu que Paris et Berlin fassent preuve de solidarité.",
    priming_prompt:
      "Schlusssatz zur EU-Zusammenarbeit: Formuliere eine Bedingung mit Subjonctif ('vorausgesetzt, dass Paris und Berlin Solidarität zeigen – faire preuve de').",
    examiner_question:
      'Quel rôle le couple franco-allemand doit-il jouer face aux crises internationales actuelles ?',
    transformation_prompt:
      "Formuliere eine Bedingung mit « pourvu que » (+ Subjonctif von faire/avoir/savoir) und nenne ein französisches Synonym mit Subjonctif.",
  },
  {
    id: 'fr-abi-05-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.RELATIONS_FRANCO_ALLEMANDES,
    target_expression: 'en échangeant',
    word: 'en échangeant',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'indem man sich austauscht (Gérondif für Kooperation)',
    french_synonyms: [
      'en dialoguant (kommunikativ-gehoben)',
      'en coopérant étroitement (politisch-sachlich)',
      'en confrontant leurs points de vue (argumentativ-C1)',
    ],
    grammar_trigger: 'Gérondif (means / manner)',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: 'Gérondif nach -ger Verben behält das « e » vor -ant (en échangeant, en partageant, en encourageant)!',
    chunk_template: 'En échangeant régulièrement avec..., les jeunes parviennent à...',
    reference_sentence:
      "En échangeant grâce aux programmes scolaires de l'OFAJ, les lycéens déconstruisent durablement les clichés réciproques.",
    example:
      "En échangeant grâce aux programmes scolaires de l'OFAJ, les lycéens déconstruisent durablement les clichés réciproques.",
    priming_prompt:
      "Prüfungsthema Schüleraustausch/DFJW: Drücke mit Gérondif aus ('Indem sie sich über Programme des DFJW austauschen, bauen Schüler Klischees ab') — achte auf die Schreibung von échangeant!",
    examiner_question:
      'Pourquoi de moins en moins d’élèves choisissent-ils d’apprendre la langue du pays voisin ?',
    transformation_prompt:
      "Nutze das Gérondif « en échangeant » (Achtung: -eant!) und nenne 1 Synonym in einem Satz über Vorurteile zwischen Frankreich und Deutschland.",
  },

  // ==================== 6. MODES_DE_VIE ====================
  {
    id: 'fr-abi-06-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    target_expression: 'remettre en cause les stéréotypes',
    word: 'remettre en cause les stéréotypes',
    pos: 'Wendung',
    level: 'C1',
    translation: 'Geschlechter- und Rollenklischees in Frage stellen',
    french_synonyms: [
      'déconstruire les clichés (modern-soziologisch)',
      'briser les rôles traditionnels (expressiv)',
      's’affranchir des normes dépassées (sehr gehoben, sich befreien von)',
    ],
    grammar_trigger: 'Subjonctif after necessity (Il est temps que)',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: '« Il est temps que » (Es wird Zeit, dass) verlangt zwingend den Subjonctif (z. B. remettions, prenions).',
    chunk_template: 'Il est grand temps que notre société remette en cause...',
    reference_sentence:
      "Il est grand temps que notre société remette en cause les stéréotypes de genre qui freinent encore l'égalité salariale.",
    example:
      "Il est grand temps que notre société remette en cause les stéréotypes de genre qui freinent encore l'égalité salariale.",
    priming_prompt:
      "Referat über Gleichberechtigung & Rollenbilder: Wie sagst du überzeugend 'Es wird höchste Zeit, dass unsere Gesellschaft Geschlechterklischees in Frage stellt' mit Subjonctif?",
    examiner_question:
      'L’égalité femmes-hommes est-elle selon vous véritablement atteinte dans la vie quotidienne en France ?',
    transformation_prompt:
      "Verbinde « Il est temps que » + Subjonctif mit « remettre en cause les stéréotypes » und gib 1 französisches Synonym an.",
  },
  {
    id: 'fr-abi-06-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    target_expression: 'privilégier',
    word: 'privilégier',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'bevorzugen, den Vorrang geben (C1 statt préférer)',
    french_synonyms: [
      'opter pour (entscheidungsorientiert, sich entscheiden für)',
      'favoriser (neutral-gehoben)',
      'accorder la priorité à (sehr gehoben, Priorität einräumen)',
    ],
    grammar_trigger: 'Direct transitive verb (no preposition!)',
    grammar_reflex_badge: '⚡ Präpositions-Reflex',
    grammar_rule_short: '« privilégier » steht direkt mit COD (ohne à/de: privilégier la qualité à la quantité — nie « privilégier de »).',
    chunk_template: 'De plus en plus de jeunes privilégient + [Nomen] au détriment de...',
    reference_sentence:
      'Face à la surconsommation, de nombreux jeunes privilégient désormais la seconde main et les circuits courts.',
    example:
      'Face à la surconsommation, de nombreux jeunes privilégient désormais la seconde main et les circuits courts.',
    priming_prompt:
      "Diskussion über Konsumverhalten der Jugend: Ersetze das simple 'préférer' durch ein C1-Verb für 'den Vorrang geben / bevorzugen' im Kontext Second-Hand und regionale Produkte.",
    examiner_question:
      'La consommation responsable chez les jeunes est-elle une vraie conviction ou un simple effet de mode ?',
    transformation_prompt:
      "Ersetze « préfèrent » durch « privilégier » (ohne falsche Präposition!) und nenne 1 Synonym: « Les jeunes préfèrent la qualité au lieu de la quantité. »",
  },
  {
    id: 'fr-abi-06-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    target_expression: 'il est regrettable que',
    word: 'il est regrettable que',
    pos: 'Wendung',
    level: 'C1',
    translation: 'es ist bedauerlich, dass (Gefühlsurteil mit Subjonctif)',
    french_synonyms: [
      'il est déplorable que (stärker-kritisch, + Subjonctif)',
      'il est dommage que (neutral-mündlich, + Subjonctif)',
      'on ne peut que regretter que (sehr elegant-C1, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif after emotion / judgment',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Alle Gefühls- und Werturteile (regrettable, déplorable, choquant, étonnant que) triggern automatisch den Subjonctif.',
    chunk_template: 'Il est regrettable que la charge mentale pèse encore sur...',
    reference_sentence:
      "Il est regrettable que les familles monoparentales soient encore si souvent exposées à la précarité financière.",
    example:
      "Il est regrettable que les familles monoparentales soient encore si souvent exposées à la précarité financière.",
    priming_prompt:
      "Referat über moderne Familienmodelle (familles recomposées / monoparentales): Drücke Bedauern auf C1-Niveau aus ('Es ist bedauerlich, dass Alleinerziehende noch so oft Armut ausgesetzt sind') mit Subjonctif + Accord!",
    examiner_question:
      'Comment les politiques familiales devraient-elles s’adapter à la diversité des nouveaux modèles familiaux ?',
    transformation_prompt:
      "Leite mit « il est regrettable que » (+ Subjonctif von être/devoir) ein und nenne ein gehobenes Synonym: « Les femmes assument encore la majorité des tâches ménagères. »",
  },
  {
    id: 'fr-abi-06-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    target_expression: 's’en affranchir',
    word: 's’en affranchir',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'sich davon lösen / sich davon emanzipieren',
    french_synonyms: [
      's’émanciper de (soziologisch-gehoben)',
      'se libérer de (neutral-klar)',
      'prendre ses distances par rapport à (nuanciert)',
    ],
    grammar_trigger: 'Double pronoun placement (s’ + en)',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: 'Reflexivpronomen steht immer vor « en »: s’en affranchir / ils s’en affranchissent / ils s’en sont affranchis.',
    chunk_template: "Même si les normes sociales restent fortes, les jeunes cherchent à s'en affranchir.",
    reference_sentence:
      "Les diktats esthétiques sur les réseaux sont omniprésents, mais une partie de la jeunesse parvient peu à peu à s'en affranchir.",
    example:
      "Les diktats esthétiques sur les réseaux sont omniprésents, mais une partie de la jeunesse parvient peu à peu à s'en affranchir.",
    priming_prompt:
      "Mündliche Prüfung zur Jugendkultur: Wie sagst du mit Doppelpronomen (se + en) 'Ein Teil der Jugend schafft es, sich davon (von diesen Normen) zu befreien'?",
    examiner_question:
      'Les jeunes sont-ils aujourd’hui plus libres que leurs parents dans leurs choix de vie ?',
    transformation_prompt:
      "Ersetze « de ces diktats » durch das Doppelpronomen « s'en » mit « s'affranchir » und nenne 1 Synonym.",
  },
  {
    id: 'fr-abi-06-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MODES_DE_VIE,
    target_expression: 'en adoptant',
    word: 'en adoptant',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'indem man (einen Lebensstil / eine Haltung) annimmt',
    french_synonyms: [
      'en optant pour (entscheidungsorientiert)',
      'en embrassant (gehoben, sich zu eigen machen)',
      'en mettant en pratique (konkret umsetzend)',
    ],
    grammar_trigger: 'Gérondif expressing condition / means',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: 'Ein Gérondif am Satzanfang ersetzt stilvoll einen ganzen Si-Satz (« En adoptant... = Si l’on adopte... »).',
    chunk_template: 'En adoptant un mode de vie plus sobre, on contribue à...',
    reference_sentence:
      'En adoptant une consommation plus sobre, les citoyens envoient un signal fort aux grandes entreprises.',
    example:
      'En adoptant une consommation plus sobre, les citoyens envoient un signal fort aux grandes entreprises.',
    priming_prompt:
      "Referat über Konsumverhalten: Ersetze einen schwerfälligen Si-Satz durch ein elegantes Gérondif am Satzanfang ('Indem sie einen maßvolleren Konsum annehmen, senden Bürger ein starkes Signal').",
    examiner_question:
      'La sobriété choisie peut-elle devenir un modèle majoritaire dans nos sociétés ?',
    transformation_prompt:
      "Forme den Si-Satz in ein Gérondif mit « en adoptant » um und gib ein Synonym an: « Si on adopte de nouvelles habitudes, on réduit son empreinte. »",
  },

  // ==================== 7. MONDE_DU_TRAVAIL ====================
  {
    id: 'fr-abi-07-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    target_expression: 'concilier',
    word: 'concilier',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'vereinbaren, in Einklang bringen (z. B. Beruf & Privatleben)',
    french_synonyms: [
      'harmoniser (gehoben, harmonisieren)',
      'conjuguer (elegant-C1, verbinden)',
      'allier (knapp-gehoben, verknüpfen)',
    ],
    grammar_trigger: 'Direct object construction (concilier A et B)',
    grammar_reflex_badge: '⚡ Kollokations-Reflex',
    grammar_rule_short: 'Immer « concilier A et B » (oder « concilier A avec B ») — schlüssiger C1-Anker für Télétravail & Vier-Tage-Woche.',
    chunk_template: 'Le télétravail permet de mieux concilier vie professionnelle et vie privée, à condition que...',
    reference_sentence:
      "La semaine de quatre jours permettrait aux salariés de mieux concilier vie professionnelle et vie familiale sans nuire à la productivité.",
    example:
      "La semaine de quatre jours permettrait aux salariés de mieux concilier vie professionnelle et vie familiale sans nuire à la productivité.",
    priming_prompt:
      "Debatte über Homeoffice & Vier-Tage-Woche: Wie drückst du gehoben aus 'ermöglicht es den Arbeitnehmern, Berufs- und Privatleben besser zu vereinbaren'?",
    examiner_question:
      'La semaine de quatre jours est-elle réaliste dans tous les secteurs économiques ?',
    transformation_prompt:
      "Nutze « concilier » im Conditionnel présent und nenne 1–2 französische Synonyme (« conjuguer / allier ») in einem Satz zum Télétravail.",
  },
  {
    id: 'fr-abi-07-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    target_expression: 'craindre que … ne',
    word: 'craindre que … ne',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'befürchten, dass (+ ne explétif + Subjonctif)',
    french_synonyms: [
      'redouter que (stärker-gehoben, + Subjonctif)',
      'appréhender que (bildungssprachlich, + Subjonctif)',
      'avoir peur que (neutral-mündlich, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif + ne explétif after fear',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Nach craindre / redouter que steht im bejahten Satz der Subjonctif + stilistisches « ne » (ohne pas!).',
    chunk_template: "Les syndicats craignent que cette réforme n'entraîne + [Subjonctif]...",
    reference_sentence:
      "De nombreux salariés craignent que le télétravail généralisé n'accentue l'isolement et ne brouille la frontière entre travail et repos.",
    example:
      "De nombreux salariés craignent que le télétravail généralisé n'accentue l'isolement et ne brouille la frontière entre travail et repos.",
    priming_prompt:
      "Kolloquium zu Homeoffice & Streikkultur: Wie formulierst du eine Befürchtung auf C1-Niveau ('Viele Beschäftigte befürchten, dass flächendeckendes Homeoffice die Isolation verstärkt') mit Subjonctif?",
    examiner_question:
      'Pourquoi la culture de la grève et des manifestations reste-t-elle si ancrée en France par rapport à l’Allemagne ?',
    transformation_prompt:
      "Forme mit « craindre que ... ne » (+ Subjonctif!) um und nenne ein gehobenes Synonym (« redouter que »): « Les jeunes ont peur que le chômage augmente. »",
  },
  {
    id: 'fr-abi-07-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    target_expression: 'si les entreprises proposaient',
    word: 'si les entreprises proposaient',
    pos: 'Wendung',
    level: 'C1',
    translation: 'wenn die Unternehmen anbieten würden (Si-Satz Typ II)',
    french_synonyms: [
      'en supposant que les employeurs proposent (gehoben, + Subj.)',
      'dans le cas où les entreprises proposeraient (formell, + Cond.)',
      'pour peu que les entreprises proposent (nuanciert, + Subj.)',
    ],
    grammar_trigger: 'Si-clause Type II (Imparfait -> Conditionnel présent)',
    grammar_reflex_badge: '⚡ Si-Satz-Reflex',
    grammar_rule_short: 'Nach « si » niemals Conditionnel! Erst Imparfait (proposaient), dann Conditionnel (attireraient / réduiraient).',
    chunk_template: 'Si les entreprises proposaient davantage de..., les jeunes diplômés...',
    reference_sentence:
      "Si les entreprises proposaient davantage de formations en alternance, le chômage des jeunes reculerait nettement en France.",
    example:
      "Si les entreprises proposaient davantage de formations en alternance, le chômage des jeunes reculerait nettement en France.",
    priming_prompt:
      "Referat zur Jugendarbeitslosigkeit (Vergleich duale Ausbildung / alternance): Formuliere eine Hypothese Typ II ohne Conditionnel nach 'si'!",
    examiner_question:
      'Le système allemand de formation en alternance pourrait-il résoudre le chômage des jeunes en France ?',
    transformation_prompt:
      "Korrigiere den Fehler und ergänze ein französisches Synonym für « si »: « Si les entreprises offriraient plus de CDI, les jeunes seraient plus sereins. »",
  },
  {
    id: 'fr-abi-07-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    target_expression: 'sans que',
    word: 'sans que',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'ohne dass (+ Subjonctif bei Subjektwechsel)',
    french_synonyms: [
      'sans pour autant (bei gleichem Subjekt, + Infinitif)',
      'sans même que (verstärkt, + Subjonctif)',
      'alors même que … ne … pas (kontrastiv, + Indicatif)',
    ],
    grammar_trigger: 'Subjonctif after "sans que"',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: '« sans que » verlangt IMMER Subjonctif — und NIEMALS ein zusätzliches « pas » (sans qu’il soit nötig, nie « sans qu’il ne soit pas »).',
    chunk_template: "Les employés travaillent davantage, sans que leur salaire soit revalorisé.",
    reference_sentence:
      "Les cadences se sont intensifiées dans certains secteurs, sans que les conditions de travail aient été réellement améliorées.",
    example:
      "Les cadences se sont intensifiées dans certains secteurs, sans que les conditions de travail aient été réellement améliorées.",
    priming_prompt:
      "Debatte über Arbeitsbedingungen & Streiks: Wie drückst du aus 'Das Arbeitstempo hat zugenommen, ohne dass die Arbeitsbedingungen verbessert worden wären' — mit Subjonctif passé und ohne doppelte Verneinung?",
    examiner_question:
      'Les mouvements sociaux récents traduisent-ils un rejet du travail ou une demande de meilleure reconnaissance ?',
    transformation_prompt:
      "Verbinde mit « sans que » (+ Subjonctif, kein « pas »!) und nenne eine Alternative: « La productivité augmente. Les salaires ne suivent pas. »",
  },
  {
    id: 'fr-abi-07-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MONDE_DU_TRAVAIL,
    target_expression: 's’y opposer',
    word: 's’y opposer',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'sich dem widersetzen / dagegen sein (Pronomen y)',
    french_synonyms: [
      'rejeter fermement (deutlich ablehnen)',
      'manifester son désaccord (diplomatisch-gehoben)',
      'contester vigoureusement (argumentativ-C1)',
    ],
    grammar_trigger: 'Double pronoun placement (s’ + y) & Accord',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: 'Bei « s’opposer à + Sache » steht « y » vor dem Verb: les syndicats s’y sont opposés (Accord mit Subjekt!).',
    chunk_template: "Bien que le patronat soutienne ce projet, les syndicats s'y opposent...",
    reference_sentence:
      "Lorsque la réforme des retraites a été présentée, une large majorité de syndicats s'y est fermement opposée.",
    example:
      "Lorsque la réforme des retraites a été présentée, une large majorité de syndicats s'y est fermement opposée.",
    priming_prompt:
      "Gespräch über französische Streikkultur: Vermeide Wortwiederholung von 'à cette réforme' und sage im Passé composé 'Die Gewerkschaften haben sich ihr widersetzt' (Doppelpronomen + Accord!).",
    examiner_question:
      'Le dialogue social à la française laisse-t-il assez de place au compromis ?',
    transformation_prompt:
      "Ersetze « à cette réforme » durch « y » im Passé composé (« elles s'y sont... » mit Accord!) und nenne ein französisches Synonym.",
  },

  // ==================== 8. MEDIAS_ET_COMMUNICATION ====================
  {
    id: 'fr-abi-08-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    target_expression: 'démêler le vrai du faux',
    word: 'démêler le vrai du faux',
    pos: 'Wendung',
    level: 'C1',
    translation: 'Wahrheit von Lüge trennen / Fakten von Fake News unterscheiden',
    french_synonyms: [
      'distinguer les faits de la désinformation (analytisch-sachlich)',
      'faire preuve d’esprit critique (Abitur-Schlüsselchunk)',
      'vérifier la fiabilité des sources (journalistisch-präzise)',
    ],
    grammar_trigger: 'Subjonctif after "il devient difficile que / pour que"',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Verbinde die Wendung mit einem Ziel-Subjonctif (« pour que les citoyens sachent démêler le vrai du faux »).',
    chunk_template: "Face aux infox générées par l'IA, il est essentiel que chacun sache démêler le vrai du faux.",
    reference_sentence:
      "À l'ère des deepfakes et des algorithmes, l'éducation aux médias est cruciale pour que les jeunes sachent démêler le vrai du faux.",
    example:
      "À l'ère des deepfakes et des algorithmes, l'éducation aux médias est cruciale pour que les jeunes sachent démêler le vrai du faux.",
    priming_prompt:
      "Referat über Fake News & KI: Wie drückst du idiomatisch-gehoben aus 'damit Jugendliche Wahrheit und Lüge auseinanderhalten können (savoir)' mit Subjonctif?",
    examiner_question:
      'Qui est responsable de la lutte contre la désinformation : les plateformes, l’État ou les utilisateurs ?',
    transformation_prompt:
      "Nutze « démêler le vrai du faux » nach « afin que / pour que » (+ Subjonctif von savoir/pouvoir) und nenne 1 französisches Synonym.",
  },
  {
    id: 'fr-abi-08-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    target_expression: 'en amplifiant',
    word: 'en amplifiant',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'indem sie verstärken / aufbauschen (Algorithmen, Polarisierung)',
    french_synonyms: [
      'en exacerbant (sehr gehoben, verschärfen)',
      'en accentuant (analytisch, verstärken)',
      'en relayant massivement (medienbezogen, massenhaft weiterverbreiten)',
    ],
    grammar_trigger: 'Gérondif (cause / consequence)',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: 'Gérondif verdichtet Medienkritik flüssig ohne Schachtelsätze: « en amplifiant les contenus polémiques, les algorithmes... ».',
    chunk_template: 'En amplifiant les réactions émotionnelles, les réseaux sociaux finissent par...',
    reference_sentence:
      "En amplifiant les contenus les plus polarisants, les algorithmes enferment les internautes dans des bulles de filtre.",
    example:
      "En amplifiant les contenus les plus polarisants, les algorithmes enferment les internautes dans des bulles de filtre.",
    priming_prompt:
      "Abitur-Gespräch zu sozialen Netzwerken: Verbinde Ursache und Wirkung mit einem Gérondif ('Indem sie polarisierende Inhalte verstärken, sperren Algorithmen Nutzer in Filterblasen ein').",
    examiner_question:
      'Les réseaux sociaux favorisent-ils le débat démocratique ou la polarisation de l’opinion publique ?',
    transformation_prompt:
      "Verbinde mit einem Gérondif (« en amplifiant » oder « en exacerbant ») und gib 1 weiteres Synonym an: « Les plateformes renforcent les rumeurs. Elles fragilisent la démocratie. »",
  },
  {
    id: 'fr-abi-08-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    target_expression: 'je doute que',
    word: 'je doute que',
    pos: 'Wendung',
    level: 'C1',
    translation: 'ich bezweifle, dass (kritische Stellungnahme mit Subjonctif)',
    french_synonyms: [
      'il est douteux que (unpersönlich-akademisch, + Subjonctif)',
      'je ne suis pas convaincu que (diplomatisch, + Subjonctif)',
      'je reste sceptique quant au fait que (C1-Debatte, + Subjonctif)',
    ],
    grammar_trigger: 'Subjonctif présent after doubt',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: '« je doute que » verlangt IMMER Subjonctif — Achtung: « je ne doute pas que » steht meist im Indicatif (oder Subj. bei Nuance).',
    chunk_template: "Je doute que l'intelligence artificielle puisse remplacer + [Nomen]...",
    reference_sentence:
      "Je doute que l'intelligence artificielle puisse un jour remplacer l'investigation de terrain et l'éthique du journaliste.",
    example:
      "Je doute que l'intelligence artificielle puisse un jour remplacer l'investigation de terrain et l'éthique du journaliste.",
    priming_prompt:
      "Prüfer fragt, ob KI Journalisten ersetzt. Wie widersprichst du eloquent auf C1-Niveau ('Ich bezweifle, dass KI jemals die Recherche vor Ort ersetzen kann') mit Subjonctif?",
    examiner_question:
      'Les influenceurs sont-ils devenus des sources d’information plus crédibles que la presse traditionnelle pour les jeunes ?',
    transformation_prompt:
      "Formuliere eine kritische Antwort über Influencer mit « je doute que » (+ Subjonctif von être/pouvoir/offrir) und nenne 1 Synonym.",
  },
  {
    id: 'fr-abi-08-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    target_expression: 'les informations qu’ils ont relayées',
    word: 'les informations qu’ils ont relayées',
    pos: 'Wendung',
    level: 'C1',
    translation: 'die Informationen, die sie weiterverbreitet haben',
    french_synonyms: [
      'diffuser (neutral, verbreiten)',
      'propager (kritisch, Gerüchte/Fake News streuen)',
      'véhiculer (gehoben, transportieren/vermitteln)',
    ],
    grammar_trigger: 'Accord du participe passé avec avoir (COD antéposé)',
    grammar_reflex_badge: '⚡ Accord-Falle',
    grammar_rule_short: 'COD « les informations » (f.pl.) steht vor « ont relayées » → zwingend -ées am Participe passé!',
    chunk_template: "Les rumeurs que certains influenceurs ont relayées sans vérification...",
    reference_sentence:
      "Les fausses informations que certains influenceurs ont relayées ont immédiatement nui à la réputation de l'institution.",
    example:
      "Les fausses informations que certains influenceurs ont relayées ont immédiatement nui à la réputation de l'institution.",
    priming_prompt:
      "Referat über Influencer & Fake News: Wie sagst du grammatikalisch fehlerfrei 'Die falschen Informationen (f.pl.), die manche Influencer weiterverbreitet haben' – inklusive hör-/sichtbarem Accord?",
    examiner_question:
      'Faut-il encadrer plus strictement par la loi l’activité commerciale et informative des influenceurs ?',
    transformation_prompt:
      "Setze ins Passé composé mit korrektem Accord (-ées) und nenne ein französisches Synonym für « relayer »: « Les rumeurs (f.pl.) que ce compte relaie sont dangereuses. »",
  },
  {
    id: 'fr-abi-08-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.MEDIAS_ET_COMMUNICATION,
    target_expression: 'en outre',
    word: 'en outre',
    pos: 'Konnektor',
    level: 'C1',
    translation: 'darüber hinaus, außerdem (C1-Steigerung statt aussi/et)',
    french_synonyms: [
      'de surcroît (sehr gehoben, obendrein)',
      'par ailleurs (elegant-strukturierend, im Übrigen)',
      'qui plus est (rhetorisch-steigernd, was noch hinzukommt)',
    ],
    grammar_trigger: 'Discourse structuring & C1 register upgrade',
    grammar_reflex_badge: '⚡ Konnektor-Upgrade',
    grammar_rule_short: 'Vermeide monotones « et aussi » im Referat: variiere sauber zwischen en outre, par ailleurs und de surcroît.',
    chunk_template: 'En outre, il convient de ne pas négliger le rôle de...',
    reference_sentence:
      "Les réseaux sociaux réduisent la capacité de concentration ; en outre, ils exposent les mineurs au cyberharcèlement.",
    example:
      "Les réseaux sociaux réduisent la capacité de concentration ; en outre, ils exposent les mineurs au cyberharcèlement.",
    priming_prompt:
      "Im Referat über soziale Medien hast du schon ein Argument genannt. Leite das zweite, stärkere Argument (Cybermobbing) ohne 'aussi' oder 'en plus' auf C1-Niveau ein!",
    examiner_question:
      'Faut-il interdire les réseaux sociaux aux moins de 15 ans ?',
    transformation_prompt:
      "Ersetze « et aussi » durch « en outre » (oder « de surcroît ») und nenne 2 weitere C1-Synonyme: « L'IA aide les journalistes et aussi elle pose des questions éthiques. »",
  },

  // ==================== 9. ENVIRONNEMENT_ET_AVENIR ====================
  {
    id: 'fr-abi-09-01',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    target_expression: 'bien que le nucléaire soit',
    word: 'bien que le nucléaire soit',
    pos: 'Wendung',
    level: 'C1',
    translation: 'obwohl die Kernenergie … ist (Konzession mit Subjonctif)',
    french_synonyms: [
      'quoique l’énergie nucléaire soit (gehoben, + Subjonctif)',
      'même si le nucléaire est (Achtung: + Indicatif!)',
      'en dépit du faible bilan carbone du nucléaire (nominal, C1)',
    ],
    grammar_trigger: 'Subjonctif présent vs. Indicatif (bien que vs. même si)',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Goldene Abitur-Regel: « bien que / quoique » + Subjonctif (soit), aber « même si » + Indicatif (est)!',
    chunk_template: 'Bien que le nucléaire soit faiblement émetteur de CO₂, la question des déchets...',
    reference_sentence:
      "Bien que le nucléaire soit peu émetteur de gaz à effet de serre, la gestion des déchets radioactifs demeure un défi majeur.",
    example:
      "Bien que le nucléaire soit peu émetteur de gaz à effet de serre, la gestion des déchets radioactifs demeure un défi majeur.",
    priming_prompt:
      "Klassische bayerische Abitur-Debatte zu Atomkraft (Frankreich vs. Deutschland): Leite ausgewogen mit Subjonctif ein: 'Obwohl Atomkraft wenig CO₂ ausstößt, bleibt die Endlagerung ein Problem.'",
    examiner_question:
      'Comprenez-vous pourquoi la France continue de défendre l’énergie nucléaire contrairement à l’Allemagne ?',
    transformation_prompt:
      "Wandle den « même si »-Satz (Indicatif) in einen C1-Satz mit « bien que » (+ Subjonctif!) um und nenne 1 weiteres Synonym: « Même si le nucléaire est décarboné, il comporte des risques. »",
  },
  {
    id: 'fr-abi-09-02',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    target_expression: 'enrayer',
    word: 'enrayer',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'eindämmen, stoppen, aufhalten (Klimawandel, Verlust der Biodiversität)',
    french_synonyms: [
      'freiner (neutral, bremsen)',
      'endiguer (bildhaft-gehoben, eindämmen)',
      'juguler (sehr gehoben, unter Kontrolle bringen)',
    ],
    grammar_trigger: 'Subjonctif after "avant qu’il ne soit trop tard"',
    grammar_reflex_badge: '⚡ Subjonctif-Auslöser',
    grammar_rule_short: 'Verbinde C1-Verben wie enrayer mit dem festen Subjonctif-Anker « avant qu’il ne soit trop tard ».',
    chunk_template: "Il urge d'enrayer le dérèglement climatique avant qu'il ne soit trop tard.",
    reference_sentence:
      "Il est impératif d'enrayer l'effondrement de la biodiversité avant que les conséquences ne soient irréversibles.",
    example:
      "Il est impératif d'enrayer l'effondrement de la biodiversité avant que les conséquences ne soient irréversibles.",
    priming_prompt:
      "Schlussappell in deinem Umwelt-Referat: Ersetze 'arrêter' durch ein C1-Verb für 'eindämmen' und schließe mit 'bevor die Folgen unumkehrbar sind' im Subjonctif ab!",
    examiner_question:
      'L’éco-anxiété chez les jeunes est-elle un moteur d’engagement ou un facteur de paralysie ?',
    transformation_prompt:
      "Kombiniere « enrayer » mit « avant que ... ne » (+ Subjonctif!) und nenne mindestens 1 Synonym (« endiguer / freiner »).",
  },
  {
    id: 'fr-abi-09-03',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    target_expression: 'si nous n’agissons pas / si nous agissions',
    word: 'si nous agissions',
    pos: 'Wendung',
    level: 'C1',
    translation: 'wenn wir handeln würden (Si-Satz Typ II für Zukunftsszenarien)',
    french_synonyms: [
      'pour peu que nous agissions (gehoben, + Subjonctif)',
      'à condition que les États agissent (präzise, + Subjonctif)',
      'en agissant dès maintenant (Gérondif-Alternative)',
    ],
    grammar_trigger: 'Si-clause Type II (Imparfait -> Conditionnel présent)',
    grammar_reflex_badge: '⚡ Si-Satz-Reflex',
    grammar_rule_short: 'Nach « si » steht Imparfait (agissions), im Hauptsatz Conditionnel présent (pourrions accélérer la transition écologique).',
    chunk_template: 'Si nous agissions de manière coordonnée à l’échelle européenne, nous pourrions...',
    reference_sentence:
      "Si nous agissions de concert pour accélérer la transition écologique, nous pourrions limiter le réchauffement climatique tout en créant des emplois verts.",
    example:
      "Si nous agissions de concert pour accélérer la transition écologique, nous pourrions limiter le réchauffement climatique tout en créant des emplois verts.",
    priming_prompt:
      "Zukunftsvision im Abitur-Gespräch zur Transition écologique: Formuliere fehlerfrei Typ II ('Wenn wir gemeinsam handeln würden, könnten wir die Erderwärmung begrenzen').",
    examiner_question:
      'La transition écologique doit-elle passer par des incitations financières ou par des interdictions strictes ?',
    transformation_prompt:
      "Formuliere einen fehlerfreien Si-Satz Typ II mit « si nous agissions » (kein -rais nach si!) und nenne eine Alternative (z. B. Gérondif oder « à condition que »).",
  },
  {
    id: 'fr-abi-09-04',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    target_expression: 'en misant sur',
    word: 'en misant sur',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'indem man setzt auf (Energiepolitik, Innovation, ÖPNV)',
    french_synonyms: [
      'en investissant dans (sachlich-ökonomisch)',
      'en s’appuyant sur (argumentativ, sich stützen auf)',
      'en donnant la priorité à (gehoben-politisch)',
    ],
    grammar_trigger: 'Gérondif (strategy / means)',
    grammar_reflex_badge: '⚡ Gérondif-Reflex',
    grammar_rule_short: '« en misant sur + Nomen » ist der perfekte mündliche Strategie-Chunk für Umwelt- und Wirtschaftspolitik.',
    chunk_template: 'En misant sur les énergies renouvelables et la sobriété, la France pourrait...',
    reference_sentence:
      "En misant sur les transports en commun et la rénovation thermique, les villes réduisent considérablement leur empreinte carbone.",
    example:
      "En misant sur les transports en commun et la rénovation thermique, les villes réduisent considérablement leur empreinte carbone.",
    priming_prompt:
      "Referat zur Umweltpolitik: Wie sagst du flüssig mit Gérondif 'Indem sie auf den ÖPNV und Gebäudesanierung setzen, senken Städte ihren CO₂-Fußabdruck'?",
    examiner_question:
      'Les gestes individuels suffisent-ils face à l’urgence climatique ou faut-il des décisions politiques radicales ?',
    transformation_prompt:
      "Verbinde mit « en misant sur » (Gérondif) und gib ein französisches Synonym an: « L'Europe développe le ferroviaire. Elle diminue les vols courts. »",
  },
  {
    id: 'fr-abi-09-05',
    language: 'fr',
    abitur_topic: ABITUR_TOPIC_ENUM.ENVIRONNEMENT_ET_AVENIR,
    target_expression: 's’en soucier',
    word: 's’en soucier',
    pos: 'Verb-Chunk',
    level: 'C1',
    translation: 'sich darum sorgen / sich dafür interessieren (Pronomen en)',
    french_synonyms: [
      's’en préoccuper (gehoben, sehr gut für Abitur)',
      'y accorder de l’importance (mit Pronomen y!)',
      'prendre la mesure de (sehr gehoben, das Ausmaß erfassen)',
    ],
    grammar_trigger: 'Double pronoun placement (s’ + en) & Subjonctif',
    grammar_reflex_badge: '⚡ Doppelpronomen',
    grammar_rule_short: '« se soucier de » verlangt das Pronomen « en » vor dem Verb (s’en soucier), während « accorder de l’importance à » « y » nutzt!',
    chunk_template: "Il est crucial que les décideurs politiques s'en soucient davantage...",
    reference_sentence:
      "Le réchauffement climatique menace les générations futures ; il est donc essentiel que les décideurs s'en soucient bien au-delà des cycles électoraux.",
    example:
      "Le réchauffement climatique menace les générations futures ; il est donc essentiel que les décideurs s'en soucient bien au-delà des cycles électoraux.",
    priming_prompt:
      "Schlussstatement zur Umweltpolitik: Kombiniere Subjonctif + Doppelpronomen ('Es ist entscheidend, dass die Entscheidungsträger sich darum – um den Klimawandel – stärker kümmern').",
    examiner_question:
      'Les gouvernements prennent-ils suffisamment en compte l’intérêt des générations futures ?',
    transformation_prompt:
      "Ersetze « de l'avenir climatique » durch « en » nach « il est essentiel que » (+ Subjonctif!) und nenne ein gehobenes Synonym (« s'en préoccuper »).",
  },
];

export function getAbiturTopicById(topicId) {
  return ABITUR_TOPICS.find((t) => t.id === topicId) || ABITUR_TOPICS[0];
}

export function getSeedCardsForTopic(topicId) {
  if (!topicId || topicId === 'ALL') return FRENCH_ABITUR_SEED_CARDS;
  return FRENCH_ABITUR_SEED_CARDS.filter((c) => c.abitur_topic === topicId);
}

/**
 * Normalizes and validates an AI-generated (Prompt A) or external French VocabCard
 * to strictly satisfy the extended VocabCard schema from FRENCH_BRANCH_SPEC.md.
 */
export function normalizeFrenchCard(raw, fallbackTopicId = ABITUR_TOPIC_ENUM.SOCIETE_MULTICULTURELLE) {
  const target = String(raw?.target_expression || raw?.word || '').trim();
  if (!target) return null;

  const validTopicIds = new Set(Object.values(ABITUR_TOPIC_ENUM));
  const abiturTopic = validTopicIds.has(raw?.abitur_topic) ? raw.abitur_topic : fallbackTopicId;

  let synonyms = Array.isArray(raw?.french_synonyms)
    ? raw.french_synonyms.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  if (synonyms.length < 2) {
    // Enforce mandatory 2-3 French synonyms invariant
    const fallbackSyns = [
      `${target} (variante soutenue)`,
      'expression équivalente en registre soutenu',
    ];
    synonyms = [...synonyms, ...fallbackSyns].slice(0, 3);
  }

  const grammarTrigger =
    String(raw?.grammar_trigger || '').trim() || 'Subjonctif présent / C1 register';
  const chunkTemplate =
    String(raw?.chunk_template || '').trim() || `${target} + [structure grammaticale C1]...`;
  const referenceSentence =
    String(raw?.reference_sentence || raw?.example || '').trim() ||
    `${target} constitue un levier argumentatif essentiel pour le baccalauréat.`;

  const topicInfo = getAbiturTopicById(abiturTopic);
  const slug = target
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);

  return {
    id: String(raw?.id || `fr-ai-${abiturTopic.toLowerCase().slice(0, 6)}-${slug || Date.now().toString(36)}`),
    language: 'fr',
    abitur_topic: abiturTopic,
    target_expression: target,
    word: target,
    pos: String(raw?.pos || 'Wendung').trim(),
    level: 'C1',
    translation: String(raw?.translation || `C1-Ausdruck (${topicInfo.title})`).trim(),
    french_synonyms: synonyms,
    grammar_trigger: grammarTrigger,
    grammar_reflex_badge: String(raw?.grammar_reflex_badge || deriveGrammarReflexBadge(grammarTrigger)).trim(),
    grammar_rule_short:
      String(raw?.grammar_rule_short || '').trim() ||
      `Grammatik-Reflex: ${grammarTrigger} direkt über den Chunk « ${chunkTemplate} » automatisieren.`,
    chunk_template: chunkTemplate,
    reference_sentence: referenceSentence,
    example: referenceSentence,
    priming_prompt:
      String(raw?.priming_prompt || '').trim() ||
      `Du hältst ein Referat zum Thema „${topicInfo.title}“. Wie formulierst du diesen Gedanken im gehobenen C1-Register mit dem Auslöser „${grammarTrigger}“?`,
    examiner_question: String(raw?.examiner_question || topicInfo.examinerPrompt).trim(),
    transformation_prompt:
      String(raw?.transformation_prompt || '').trim() ||
      `Reformuliere deinen Abitur-Satz zum Thema „${topicInfo.title}“ mit « ${target} » (${grammarTrigger}) und nenne mind. 1–2 französische Synonyme.`,
  };
}
