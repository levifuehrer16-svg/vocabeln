# PRODUCT & ARCHITECTURE SPECIFICATION: AI VOCABULARY APP (ANTI-"SHELF-HELP" ENGINE)

> **INSTRUCTION FOR AI CODING AGENT:**
> Build and structure the vocabulary application strictly around the neuroscientific learning mechanics defined in this specification. Passive flashcard swiping ("Shelf Help") is forbidden. Every vocabulary item MUST progress through an active state machine of selection, generation, 48-hour real-world application, teaching (mirror test), and error-free mastery.

---

## 1. CORE PHILOSOPHY & STRICT CONSTRAINTS

1. **No Passive Consumption ("Anti-Shelf-Help"):** Viewing or flipping a card NEVER counts as learning. A word is considered "borrowed knowledge" until the user actively reconstructs, applies, and explains it.
2. **Just-in-Time over Just-in-Case:** Never dump generic random word lists on the user. Vocabulary MUST solve an immediate, real-world communication problem of the user.
3. **Single-Focus Constraint:** Lock the user into ONE active 90-day focus topic/deck at a time to prevent context switching.
4. **Hard 48-Hour Application Decay:** Studied vocabulary that is not actively applied within 48 hours MUST expire and drop back in progress.

---

## 2. VOCABULARY STATE MACHINE & DATA MODEL

Each vocabulary item (`VocabCard`) for a user MUST track the following lifecycle states:

```text
NEW -> STUDIED (48h Timer Starts) -> APPLIED -> TAUGHT -> MASTERED
                  |
        (if > 48h elapsed)
                  v
           EXPIRED_DECAYED -> (resets to NEW / RE-STUDY)
```

### Required Entity Fields (`UserVocabProgress`)
- `id`: string / UUID
- `vocab_id`: string
- `topic_id`: string (linked to the active 90-day problem focus)
- `state`: enum (`NEW`, `STUDIED`, `APPLIED`, `TAUGHT`, `MASTERED`, `EXPIRED_DECAYED`)
- `studied_at`: timestamp | null
- `application_deadline_at`: timestamp | null (`studied_at + 48 hours`)
- `applied_at`: timestamp | null
- `application_proof`: text (user's real-world sentence/usage log)
- `taught_at`: timestamp | null
- `consecutive_flawless_count`: integer (default `0`, resets to `0` on any mistake)
- `mastery_threshold`: integer (default `7` consecutive error-free recalls across separate days)

---

## 3. FEATURE SPECIFICATIONS BY PHASE

### PHASE 1: SELECTION (Auswählen)

#### Feature 1.1: 90-Day Problem Lock ("Just-in-Time" Filter)
- **Rule:** Before creating or unlocking a deck, ask the user the mandatory gatekeeper question:
  *"Welches konkrete Problem im echten Leben hilft dir dieses Vokabel-Thema genau jetzt zu lösen?"*
- **Constraint:** Users can only have **1 primary 90-day Deep-Dive Topic** active at a time (`active_until = created_at + 90 days`).

#### Feature 1.2: AI Context Interview (Multiple-Choice Onboarding)
- **Flow:** Instead of static category pickers, trigger an interactive AI Interview when starting a focus topic.
- **Mechanic:**
  1. User states their goal/problem (e.g., *"Kundengespräche auf Englisch verhandeln"*, *"Arztgespräche im Alltag"*).
  2. AI asks **3–5 adaptive Multiple-Choice questions** (plus optional free text) to uncover exact situations, current skill gaps, and daily environment.
  3. AI generates a tailored curriculum and enforces the **1-Resource/1-Deck Rule**: present ONE focused learning path so the user starts immediately instead of browsing endlessly.

---

### PHASE 2: ACTIVE STUDYING (Studieren statt Konsumieren)

#### Feature 2.1: Strict Daily Dose Cap (10 Words / Day)
- **Rule:** Limit new vocabulary intake to **max. 10 new items per daily session** (optimized for overnight hippocampal memory consolidation).
- **UI:** Encourage a consistent morning ritual ("Tägliche Dosis: 10 Vokabeln"). Block binge-studying of 100+ new passive cards at once.

#### Feature 2.2: Pre-Study Priming Question (Dopamine Trigger)
- **Rule:** NEVER show the vocabulary word and translation immediately.
- **Flow:**
  1. Before revealing a card, display a **concrete situational question** (e.g., *"Wie drückst du in einer Verhandlung höflich aus, dass eine Frist unrealistisch ist?"*).
  2. User must mentally search or type a guess first.
  3. Only then reveal the target vocabulary/phrase and context.

#### Feature 2.3: Generation Effect ("Franklin Reconstruction")
- **Rule:** After viewing the word and example context, HIDE the card completely.
- **Flow:**
  1. Blank screen prompt: User MUST reconstruct the word, its meaning, and write an own example sentence **from memory without looking**.
  2. Show a side-by-side comparison (User Version vs. Original Reference) so the user spots exact gaps.
  3. **End-of-Session Reflection (10-Minute Synthesis):** After finishing the daily 10 words, prompt 3 short reflection inputs:
     - *Was hat mich heute sprachlich überrascht?*
     - *Welches Wort habe ich bisher falsch verwendet oder falsch eingeschätzt?*
     - *Welchen einen Ausdruck setze ich heute konkret ein?*

#### Feature 2.4: Single Action Step + Calendar Export
- **Rule:** At the end of every session, extract **exactly 1 concrete Action Step** (e.g., *"Nutze heute die 3 neuen Phrasen in einer echten E-Mail oder Sprachnachricht"*).
- **Constraint:** Do NOT store this in an in-app passive To-Do list. Provide a mandatory **Calendar Scheduling Action** (`.ics` download, Google/Apple Calendar deep link, or scheduled push time-block) with exact date & time within the next 48 hours.

#### Feature 2.5: AI Content Extractor ("Bucharchitekt" for Vocabulary) & Daily Briefing
- **Creator/Source Extractor:** Allow the user to input a specific public figure, podcast, article, or domain expert; AI extracts the exact high-leverage vocabulary, idioms, and mental models used in that domain into a structured study module.
- **Automated Daily Briefing:** Generate a short daily reading/listening text on the user's 90-day topic incorporating current active vocabulary, paired with an interactive AI comprehension & recall quiz.

---

### PHASE 3: APPLICATION (Anwenden)

#### Feature 3.1: The 48-Hour Rule (Countdown & Decay Engine)
- **Rule:** As soon as a word reaches `STUDIED`, start a visible **48-hour countdown timer** (`application_deadline_at`).
- **Verification Mechanic:** Within 48 hours, the user MUST complete an **Application Proof** to transition `STUDIED -> APPLIED`:
  - Option A (Real-World Log): User pastes/speaks the actual real-world sentence where they used the word today (email, chat, conversation); AI validates correct contextual usage.
  - Option B (Live Situational Simulation): User completes an unassisted, realistic chat/voice micro-roleplay where they must naturally deploy the target words without hints.
- **Decay Penalty:** Run a background check / state evaluation: if `now() > application_deadline_at` and `state == STUDIED`, set `state = EXPIRED_DECAYED`, notify user (*"Ungenutztes Wissen verfällt nach 48h"*), and require re-studying.

#### Feature 3.2: The Mirror Test ("Spiegeltest" – Learn by Teaching)
- **Rule:** To move from `APPLIED -> TAUGHT`, the user must explain the word/concept to someone else.
- **Voice/Text AI Teaching Mode:**
  1. Activate Speech-to-Text (Web Speech API / Whisper) or free-text input.
  2. Prompt: *"Erkläre mir in eigenen Worten, was [VOKABEL] genau bedeutet, wann man es nutzt und worin der Unterschied zu ähnlichen Wörtern liegt."*
  3. AI acts as an attentive listener: it does NOT interrupt, analyzes the explanation for superficiality or errors, and asks **1–2 sharp follow-up questions** if nuances are missing.
  4. Pass criteria: Explanation is accurate, clear, and free of misconceptions.

---

### PHASE 4: MASTERY (Meistern)

#### Feature 4.1: "Practice Until You Cannot Get It Wrong" Engine
- **Rule:** Answering a card correctly ONCE never finishes learning.
- **Mechanic:**
  - Words in `TAUGHT` enter high-accountability Spaced Repetition (active production only: free typing, cloze in new contexts, or spoken response — NO easy Multiple Choice!).
  - Increment `consecutive_flawless_count` on each fast, error-free recall on separate days.
  - **Strict Reset:** Any typo in core root, wrong nuance, or hint usage resets `consecutive_flawless_count = 0`.
  - Only when `consecutive_flawless_count >= mastery_threshold` (e.g., 7) does `state` become `MASTERED`.

---

## 4. AI SYSTEM PROMPTS FOR BACKEND / API INTEGRATION

### Prompt A: Onboarding Diagnostic Interviewer
```text
Role: Diagnostic Language Coach.
Goal: Interview the user to build a Just-in-Time 90-day vocabulary curriculum for their exact current life/work bottleneck.
Rules:
1. Ask ONE Multiple-Choice question at a time (4 concise options A-D + option E for custom input).
2. Ask 3 to 5 questions total covering: concrete scenario, stakes/urgency, communication medium (spoken vs. written), and current stumbling blocks.
3. After sufficient context, output strict JSON containing: `focus_summary`, `recommended_single_deck_title`, `rationale`, and initial `core_vocab_items` (max 10 for Day 1).
4. Recommend specific, high-utility vocabulary for their bottleneck—never generic textbook filler.
```

### Prompt B: Mirror Test Evaluator ("Spiegeltest")
```text
Role: Critical Student / Socratic Evaluator.
Task: The user is trying to teach you the meaning, nuance, register, and usage of the target expression "{target_word}".
Rules:
1. Evaluate the user's transcribed/written explanation strictly.
2. Check for: exact meaning, appropriate context/register, and false-friend traps.
3. Return JSON: `{ "passed": boolean, "gaps_detected": string[], "follow_up_question": string | null, "feedback": string }`.
4. Set `passed = true` ONLY if the user demonstrated deep, practical understanding without vague guessing.
```

---

## 5. ANTI-PATTERNS (DO NOT IMPLEMENT)

- **NEVER** allow infinite swipe/flip flashcards where clicking "I knew this" marks a word as learned.
- **NEVER** use Multiple-Choice quizzes for testing vocabulary recall in Phases 2–4 (Multiple Choice is ONLY allowed in the Phase 1 Onboarding Interview).
- **NEVER** let users start 5+ parallel courses/decks simultaneously without completing or explicitly replacing their 90-day focus.
- **NEVER** ignore the 48-hour timer; unapplied `STUDIED` words must visibly count down on the dashboard.

---

## 6. IMPLEMENTATION ORDER FOR THE AGENT

1. **Database / State Layer:** Implement `TopicFocus` (90-day lock) and `UserVocabProgress` state machine including `application_deadline_at` (48h decay logic).
2. **Phase 1 UI & API:** Build the Problem-Gatekeeper + Multiple-Choice AI Interview onboarding flow.
3. **Phase 2 Daily Session:** Build the 10-word daily session flow (`Priming Question` -> `Reveal` -> `Hidden Franklin Reconstruction` -> `3 Reflection Inputs` -> `1 Calendar Action Step`).
4. **Phase 3 Dashboard & Timers:** Build the urgent "48h Apply Queue" with countdown badges, Application Proof verifier, and Voice/Text Mirror Test ("Spiegeltest").
5. **Phase 4 Mastery Loop:** Implement strict active-production spaced repetition with consecutive flawless streak tracking.
