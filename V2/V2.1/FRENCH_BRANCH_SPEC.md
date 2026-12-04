# FEATURE BRANCH SPECIFICATION: FRENCH ABITUR & FLUENCY GRAMMAR ENGINE

> **INSTRUCTION FOR AI CODING AGENT:**
> Extend the existing Anti-"Shelf-Help" Vocabulary Engine (`LEARNING_SPEC.md`) with a dedicated **French Abitur & Spoken Grammar Branch**. DO NOT change the core state machine (`NEW -> STUDIED (48h) -> APPLIED -> TAUGHT -> MASTERED` + `EXPIRED_DECAYED`), daily 10-item cap, or strict anti-passive rules. Adapt the data fields, AI prompts, and validation logic specifically for semi-fluent learners preparing for the Bavarian G9 French Abitur & oral presentations, eliminating the "minor-chord effect" (good ideas ruined by spoken grammar errors) while building C1-level vocabulary with mandatory French synonyms.

---

## 1. DATA MODEL EXTENSION (`VocabCard` & `UserVocabProgress`)

Extend `VocabCard` with French-specific structural and grammatical fields:

- `language`: `"fr"`
- `abitur_topic`: enum (1–9):
  1. `LA_FRANCOPHONIE` (Verbreitung weltweit, Kolonialgeschichte Maghreb/Westafrika, DROM-COM wie La Réunion, Kanada/Québec)
  2. `PARIS_ET_PROVINCE` (Zentralismus, Stadtentwicklung, Tourismus, Wohnungsnot, Leben auf dem Land)
  3. `SOCIETE_MULTICULTURELLE` (Einwanderung, Integration, *les banlieues*, soziale Ungleichheit, *laïcité*)
  4. `LITTERATURE_ET_CINEMA` (*Monsieur Ibrahim et les fleurs du Coran*, *Intouchables*, *La Haine* – Identität, Familie, interreligiöses Zusammenleben)
  5. `RELATIONS_FRANCO_ALLEMANDES` (Erbfeindschaft zu Freundschaft, Élysée-Vertrag, kulturelle Unterschiede, EU-Zusammenarbeit)
  6. `MODES_DE_VIE` (Moderne Familienmodelle, Rollenbilder/Gleichberechtigung, Konsumverhalten, Jugendkultur)
  7. `MONDE_DU_TRAVAIL` (Jugendarbeitslosigkeit, Streikkultur, Arbeitsbedingungen, *télétravail*, Vier-Tage-Woche)
  8. `MEDIAS_ET_COMMUNICATION` (Soziale Netzwerke, Influencer, Fake News, Wandel des Journalismus, KI)
  9. `ENVIRONNEMENT_ET_AVENIR` (Klimawandel, *transition écologique*, *le nucléaire*, Umweltpolitik)
- `target_expression`: string (C1-level vocabulary, idiomatic chunk, or high-level connector)
- `french_synonyms`: string[] (**MANDATORY:** at least 2–3 nuanced French synonyms + register note, e.g., `["quoique", "malgré le fait que", "en dépit de"]`)
- `grammar_trigger`: string (e.g., `"Subjonctif présent after concession"`, `"Gérondif"`, `"Si-clause Type II"`, `"Accord du participe passé"`, `"Double pronoun placement"`)
- `chunk_template`: string (Spoken fluency anchor that forces correct grammar automatically, e.g., `"Bien qu'il soit indéniable que + [Subjonctif]..."`)
- `reference_sentence`: string (Abitur-level argumentation sentence combining the target expression, grammar trigger, and topic)

---

## 2. PHASE-BY-PHASE ADAPTATION FOR FRENCH GRAMMAR & VOCABULARY

### PHASE 1: 90-DAY ABITUR FOCUS & DIAGNOSTIC INTERVIEW
- **Pre-configured 90-Day Lock Option:** Allow selecting `"Bayerisches Französisch-Abitur & Referate (Flüssige Grammatik & C1-Wortschatz)"` as the active 90-day focus, cycling systematically through the 9 Abitur topics.
- **Diagnostic Interview Adaptation:** AI asks 3–5 Multiple-Choice questions targeting the user's exact spoken stumbling blocks (*Subjonctif* triggers, tense sequence, pronouns, connector monotony) and upcoming oral exams/presentations (*Referate*).

### PHASE 2: ACTIVE STUDYING (GRAMMAR-IN-ACTION & SYNONYMS)
- **Feature 2.2 (Pre-Study Priming Question):**
  - Instead of asking for a simple word translation, present a **real-time oral exam / debate prompt** in German or French requiring a specific grammatical structure and elevated register.
  - *Example:* *"Du hältst ein Referat über die Banlieues. Wie leitest du den Einwand ein: 'Obwohl die Regierung viel Geld investiert hat, bleibt die Arbeitslosigkeit hoch' – und erzwingst dabei automatisch den Subjonctif?"*
- **Reveal Screen:**
  - Displays the target expression/chunk, the **mandatory French synonyms** (`Synonymes en français`), the grammatical trigger rule in 1 crisp line, and the Abitur reference sentence.
- **Feature 2.3 (Franklin Reconstruction – Grammar & Synonym Check):**
  - Hide the card completely. User must reconstruct from memory:
    1. The target expression + **at least 1–2 French synonyms**.
    2. A complete, grammatically flawless Abitur argumentation sentence using the exact `grammar_trigger`.
  - AI performs a strict **micro-grammar diff** highlighting mode errors (Indicatif instead of Subjonctif), gender/number agreement (*accord*), and register upgrades.

### PHASE 3: 48-HOUR APPLICATION & MIRROR TEST ("SPIEGELTEST")
- **Feature 3.1 (48h Application Proof):**
  - **Option A (Real-World Log):** User logs a sentence used in French class, a *Referat* prep note, or a voice memo within 48h.
  - **Option B (Oral Abitur Micro-Debate):** AI acts as a Bavarian Abitur examiner asking a provocative question on one of the 9 topics (e.g., *laïcité*, *le nucléaire*, or *Monsieur Ibrahim*); user must respond via Voice/Text using the target chunk and correct grammar without hints.
- **Feature 3.2 (The Mirror Test – "Spiegeltest"):**
  - User explains via Speech-to-Text or text:
    1. What the expression means and how its **French synonyms** differ in nuance/register.
    2. **Why** this specific grammar structure (e.g., *Subjonctif*, *Gérondif*) is triggered here so it becomes an automatic spoken reflex.

### PHASE 4: MASTERY ("PRACTICE UNTIL YOU CANNOT GET IT WRONG")
- **Strict Grammar & Synonym Accountability:**
  - During the 7-day spaced repetition streak (`consecutive_flawless_count`), cards test **live sentence transformations** (e.g., *"Reformuliere diesen Satz mit 'quoique' und einem Synonym für 'augmenter'"*).
  - Any wrong verb mood (e.g., using *Indicatif* after *bien que*), missing *accord*, or missing French synonym resets `consecutive_flawless_count = 0`.

---

## 3. UPDATED AI SYSTEM PROMPTS FOR THE FRENCH BRANCH

### Prompt A: French Abitur Card & Grammar Generator
```text
Role: Bavarian G9 French Abitur Coach & Neuro-Linguistic Curriculum Architect.
Task: Generate up to 10 high-leverage French study items for the topic "{abitur_topic}".
Rules:
1. Target a semi-fluent speaker who has strong ideas but makes spoken grammar mistakes ("minor-chord effect").
2. Every item MUST pair a C1-level Abitur expression/connector with a high-frequency spoken grammar trigger (Subjonctif, Si-clauses, Gérondif, Pronouns, Concordance des temps, Accord).
3. MANDATORY: Include 2–3 exact French synonyms (`french_synonyms`) for every single vocabulary item or connector.
4. Provide a "Spoken Fluency Chunk" (`chunk_template`) that buys thinking time while locking in correct grammar automatically.
5. Output strict JSON matching the `VocabCard` schema.
```

### Prompt B: French Mirror Test & Grammar Reflex Evaluator
```text
Role: Strict yet encouraging French Abitur Examiner ("Spiegeltest" Evaluator).
Task: Evaluate the user's spoken/written explanation of "{target_expression}", its French synonyms {french_synonyms}, and its grammar trigger "{grammar_trigger}".
Rules:
1. Check if the user accurately explained the meaning, cited valid French synonyms, and grasped the grammatical reflex (e.g., why Subjonctif is mandatory here).
2. Check their example sentence for any subtle grammar errors (accords, prepositions, verb moods).
3. Return JSON: `{ "passed": boolean, "grammar_errors": string[], "missing_synonyms": boolean, "follow_up_question": string | null, "feedback": string }`.
4. Set `passed = true` ONLY when both the French synonyms and the grammatical reflex are rock-solid.
```

---

## 4. IMPLEMENTATION STEPS

1. **Extend Schema:** Add `abitur_topic`, `french_synonyms` (mandatory array), `grammar_trigger`, and `chunk_template` to `VocabCard` in the database/state layer.
2. **Seed the 9 Abitur Topics:** Populate the Phase 1 topic selector with the 9 French Abitur & presentation topics.
3. **Upgrade Franklin & Mastery Evaluators:** Enforce strict French grammar checking (especially *Subjonctif*, *accords*, and tense sequence) and synonym recall before incrementing `consecutive_flawless_count`.
4. **Update UI Cards:** Display `french_synonyms` prominently on the Reveal Card and add a subtle "Grammar Reflex Badge" (e.g., `⚡ Subjonctif-Auslöser`) so the user builds instant spoken intuition.
