# Vocabeln — Lebender Repo-Masterplan, Architektur & Upgrade-Board

> **Kanonischer Stand:** Branch `feat/v2.2-liquid-glass-french` · Basis-Commit `be99816` · Erstellt am `2026-12-12`
> **Zweck:** Einzige, lebende Wahrheitsquelle für Architektur, laufende Upgrades, unabhängige Zweitprüfungen und gescheiterte Versuche — verpflichtend für jeden Agenten und jede Session.

---

## 1. Pflicht-Regeln für jeden neuen Agenten (UNBEDINGT ZUERST LESEN)

1. **Vor der ersten Code-Zeile lesen:**
   - Lies zuerst diese Datei (`REPO_MASTERPLAN.md`) vollständig — insbesondere **Abschnitt 4 (Fehlgeschlagene Versuche & Blocker)** — sowie `AGENTS.md`, `.agents/rules/invariants.md` und `.agents/contracts/runtime-contracts.json`.
   - Wiederhole niemals einen bereits dokumentierten gescheiterten Ansatz ohne neue technische Ursache/Lösung.
2. **Kein stilles Abhaken — verbindliche Status-Ampel & 2-stufiges Prüfverfahren:**
   - **`⬜ Offen`:** Noch nicht begonnen.
   - **`🟡 Umgesetzt` (wartet auf Zweitprüfung):** Sobald ein Agent ein Upgrade oder Teilpaket abgeschlossen hat, trägt er hier **sofort** ein:
     - Status `🟡 Umgesetzt`,
     - **exakt welche Dateien angelegt oder geändert wurden** (mit konkreten Pfaden),
     - das **genaue Datum (`YYYY-MM-DD`)** sowie Modell/Tool der Umsetzung,
     - das Ergebnis von `node --check` und `cd V2 && npm test` (plus ggf. APK-/Browser-Check).
   - **`✅ Verifiziert` (doppelt geprüft):** Ein Upgrade darf **erst dann** auf `✅ Verifiziert` gesetzt werden, wenn es ein **zweites Mal unabhängig geprüft** wurde (z. B. durch einen frischen Agenten / Gemini CLI gegen `.agents/rules/invariants.md`, reale Existenz- & Funktionsprüfung der genannten Dateien + grüne Tests). Auch diese Zweitprüfung muss mit **Datum (`YYYY-MM-DD`), Prüf-Ergebnis und geprüften Dateien** in der Tabelle und im Logbuch dokumentiert werden.
   - **`❌ Gescheitert / Blockiert` (Fehlschlag-Pflicht!):** Sobald etwas ausprobiert wird und **nicht funktioniert** (Tests rot, Laufzeitfehler, Invarianten-Konflikt, Android-/WebView-Problem, Sackgasse), **muss** es sofort und ungeschönt als `❌ Gescheitert / Blockiert` markiert und in **Abschnitt 4** protokolliert werden — **niemals stillschweigend ignorieren oder verbergen!** Pflichtangaben:
     - was genau versucht wurde,
     - welche Dateien betroffen waren,
     - der exakte Fehler / die Ursache,
     - das genaue Datum (`YYYY-MM-DD`) und ob der Versuch sauber zurückgerollt wurde.
3. **Wahrheitspflicht:**
   - Niemals blind aus alten Notizen, Chats oder Specs abschreiben — jeden Dateipfad, jedes Modul und jeden Status immer gegen den realen Zustand im Repository prüfen.
   - Vor jedem Status-Update zuerst `git fetch origin` prüfen, damit Remote-Commits anderer Sessions nicht übersehen werden.

---

## 2. Vollständige Architektur-Landkarte (Echter Repo-Stand)

### A. Modul-Verzeichnis (`V2/` & Repo-Struktur)

| Datei / Ordner | Aufgabe | Wichtige Exports / Storage-Keys | Greift zu auf / Wird genutzt von |
| --- | --- | --- | --- |
| `V2/index.html` | Single-Page-Shell (5 Bottom-Tabs, 9 Views, Settings- & Onboarding-Modals) | 202 vertraglich geschützte DOM-IDs (`runtime-contracts.json`) | Lädt `V2/design-system.css` & `V2/app.js` |
| `V2/design-system.css` | Quiet-Scholar Editorial Design System (`@layer`, WCAG AA, `0` `!important`) | `@layer legacy, tokens, base, components, overrides` | Importiert `V2/style.css` in `layer(legacy)` |
| `V2/style.css` | Legacy-Basis-Stylesheet (~125 KB) | Legacy-Klassen & Layout-Basis | Eingebunden via `V2/design-system.css` |
| `V2/app.js` | Zentraler App-Orchestrator (~7.880 Zeilen): State, Tabs, Settings, Deck-Flow, Onboarding, Android-Bridge | `oxford5000_ai_router_app_v1`, `window.__openAppTab`, `window.__onAndroidBackupPicked`, `window.__onAndroidTtsDone` | Importiert fast alle Feature-Controller unter `V2/` |
| `V2/fsrs-scheduler.js` | FSRS-6 Spaced-Repetition-Scheduler (21 Gewichte, Leech-Logik, Wortart-Faktoren) | `RATING_MAP`, `STATE_TO_NAME`, `defaultConfig`, Scheduler-API | Nutzt `V2/vendor/ts-fsrs.js`; genutzt von `app.js`, `daily-loop.js` |
| `V2/fsrs-optimizer.js` | Lokale FSRS-6-Gewichtsoptimierung ab ≥ 500 Reviews | `FSRS_OPTIMIZER_STORAGE_KEY` (`vocabeln_fsrs_optimizer_v1`), `collectReviewHistory`, `optimizeFsrs6WeightsAsync` | Nutzt `V2/vendor/ts-fsrs.js`; genutzt von `app.js` |
| `V2/fsrs-config.json` | Standard-Konfiguration für FSRS-6 (`desired_retention`, Gewichte) | Statische JSON-Config | Geladen von `fsrs-scheduler.js` / `app.js` |
| `V2/sweet-spot.js` | Tagespaket-Priorisierung, Kognaten-Upgrade & Falsche-Freunde-Filter | `SWEET_SPOT_LEVELS`, `isFalseFriend`, `isGermanCognateUpgrade`, `isCardDueToday` | Genutzt von `app.js`, `vocab-calendar.js`, `exam-plan.js` |
| `V2/daily-loop.js` | Tages-Closed-Loop (Fällige + Neuwörter, Widget-Sync, Session-Steuerung) | `DAILY_LOOP_STORAGE_KEY` (`oxford5000_daily_loop_v1`), `createDailyLoopController` | Nutzt `fsrs-scheduler.js`, `cross-translate.js`, `synonym-branches.js`, `languages/registry.js`, `french-abitur-data.js` |
| `V2/vocab-calendar.js` | Kalender-Ansicht für neue Tagesvokabeln & FSRS-Sorgenkinder | `VOCAB_CALENDAR_STORAGE_KEY` (`vocabeln_calendar_log_v1`), `buildTwentyCardDailySet`, `buildNewOnlyCalendarMap` | Nutzt `cross-translate.js`, `sweet-spot.js`; genutzt von `app.js`, `book-reader.js` |
| `V2/folder-tree.js` | Hierarchischer Themen-Ordnerbaum (Suche, Breadcrumbs, CRUD) | `getRootFolderId`, `getChildFolders`, `getBreadcrumbTrail` | Nutzt `cross-translate.js`; genutzt von `app.js` |
| `V2/synonym-branches.js` | Wortast-Synonyme & KI-Verwendungsnuancen („Wann was?“) | `vocabeln_synonym_ai_v1`, `getSynonymBranch`, `explainSynonymNuancesWithAi` | Nutzt `gemini-client.js`, `languages/registry.js`; genutzt von `app.js`, `daily-loop.js` |
| `V2/grammar-tracker.js` & `V2/grammar-rules.json` | Adaptiver Grammatik-Tracker (EWMA-Scoring, fester Regelkatalog, Fehler-Historie) | `PROFILE_KEY` (`vocabeln_grammar_profile_v1`), `HISTORY_KEY` (`vocabeln_grammar_history_v1`), `ALPHA`, `START_SCORE` | Genutzt von `app.js`, `grammar-dashboard.js`, `learner-profile.js`, `exam-plan.js` |
| `V2/grammar-dashboard.js` | UI-Dashboard für Grammatik-Baustellen & EWMA-Fortschritt | `createGrammarDashboard` | Nutzt `grammar-tracker.js`; eingebunden in `app.js` |
| `V2/learner-profile.js` | Selbst-anpassendes Lerner-Profil (Zieldatum, Niveau, Baustellen, KI-Kontext-Builder) | `LEARNER_PROFILE_KEY` (`vocabeln_learner_profile_v1`), `loadLearnerProfile`, `saveLearnerProfile`, `computeGrammarHealth`, `extractActiveBaustellen` | Genutzt von `app.js`, `exam-plan.js`, `ux-assistant.js` |
| `V2/exam-plan.js` & `V2/exam-autopilot-ui.js` | Flexibler Prüfungs-/Abitur-Autopilot (Rückwärts-Countdown, Readiness-Ampel, Tages-Etappe) | `EXAM_PLAN_KEY` (`vocabeln_exam_plan_v1`), `EXAM_TYPES`, `READINESS_GREEN_THRESHOLD`, `createExamAutopilotUi` | Nutzt `learner-profile.js`, `grammar-tracker.js`, `sweet-spot.js`; eingebunden in `app.js` |
| `V2/languages/registry.js` | Zentrale Sprach-Registry (12 Built-in-Sprachen + Custom-Sprachen, RTL, TTS/STT-Locales) | `BUILTIN_LANGUAGES`, `normalizeLangCode`, `resolveChirp3Locale`, `resolveTtsLocale`, `isAbiturSupported`, `createCustomLanguageEntry` | Genutzt von `app.js`, `audio-engine.js`, `ai-router.js`, `gemini-client.js`, `cross-translate.js`, `daily-loop.js`, `book-reader.js`, `vocab-podcast.js`, `synonym-branches.js`, `packs/pack-loader.js`, `server.mjs` |
| `V2/packs/catalog.json` & `V2/packs/pack-loader.js` | Deklarativer Sprachpaket-Katalog & Lazy-Loader (`en-oxford`, `fr-abitur` + Starter-Decks) | `DEFAULT_PACK_CATALOG`, `loadPackCatalog`, `loadActivePacks`, `buildSyntheticLanguageFolder` | Nutzt `languages/registry.js`; genutzt von `app.js` |
| `V2/cross-translate.js` | Mehrsprachige Quervernetzung & Cache zwischen aktiven Zielsprachen | `CROSS_TRANS_STORAGE_KEY` (`vocabeln_cross_trans_cache_v1`), `setCrossActiveLanguages`, `resolveCrossTargetLang` | Nutzt `gemini-client.js`, `languages/registry.js`; genutzt von `app.js`, `abitur.js`, `book-reader.js`, `daily-loop.js`, `dopamine-feed.js`, `folder-tree.js`, `vocab-calendar.js`, `vocab-podcast.js` |
| `V2/entitlement-service.js` | Abo-/Freischaltungs-Seam (`all_unlocked` / `free_preview`, Paywall-Policies, 6 Icon-Varianten) | `ENTITLEMENTS`, `ENTITLEMENT_DEV_MODE_KEY` (`vocabeln_entitlement_dev_mode_v1`), `APP_ICON_VARIANTS`, `FEATURE_POLICIES`, `createEntitlementService` | Genutzt von `app.js` (koppelt später an `AndroidBillingBridge`) |
| `V2/gemini-client.js` | Gemini-API-Routing (AI Studio vs. Vertex Express), Modell-Listen & Live-Config | `GEMINI_ENDPOINT_CACHE_KEY` (`vocabeln_gemini_endpoint_v1`), `GEMINI_TEXT_MODELS`, `GEMINI_TTS_MODELS`, `GEMINI_LIVE_MODELS` | Nutzt `languages/registry.js`; genutzt von `ai-router.js`, `audio-engine.js`, `book-reader.js`, `cross-translate.js`, `synonym-branches.js`, `ux-assistant.js` |
| `V2/audio-engine.js` | TTS-Pipeline (Chirp 3 HD, Gemini, Cloud, Fallback) & IndexedDB-Audio-Cache | `AUDIO_ENGINE_VOICES`, `vocabeln_tts_voice_v1`, IndexedDB `vocabeln_audio_cache_v1` (Store `audio_blobs`) | Nutzt `gemini-client.js`, `languages/registry.js`; genutzt von `ai-router.js`, `book-reader.js`, `dopamine-feed.js`, `ux-assistant.js`, `vocab-podcast.js` |
| `V2/ai-router.js` | 5-Provider-AI-Router (Gemini, Google Cloud TTS, OpenAI, Anthropic, ElevenLabs) + 429/402/503-Fallback | `FallbackableError`, `isFallbackableStatus`, `buildVisualPrompt`, `stopAllAudio` | Nutzt `gemini-client.js`, `audio-engine.js`, `languages/registry.js`; genutzt von `app.js`, `abitur.js`, `anti-shelf-help.js` |
| `V2/ux-assistant.js` | 3-Tap-UX-Chat, Streaming-KI, Gemini Live Audio (PCM16), Lerner-Profil-Kontext & Update-Migration | `APP_VERSION`, `vocabeln_ai_custom_context_v1`, `vocabeln_pending_update_migration_v1`, `buildGeminiLiveSetupMessage` | Nutzt `gemini-client.js`, `audio-engine.js`, `learner-profile.js`; genutzt von `app.js` |
| `V2/anti-shelf-help.js` | Produktives Üben, Satzbau-Spiegel & Grammatik-Drills (~3.622 Zeilen) | `ASH_STORAGE_KEY` (`oxford5000_anti_shelf_help_v1`), `createAntiShelfHelpController` | Nutzt `ai-router.js`, `french-abitur-data.js`, `french-grammar.js` *(noch direkt gekoppelt -> siehe `UPG-B1`)* |
| `V2/french-grammar.js` | Französische Offline-Grammatik-Prüfungen (Subjonctif, Si-Sätze, Accord) | `normalizeFrenchLoose`, `analyzeFrenchMicroGrammar`, `evaluateFrenchMirrorLocally` | Direkt genutzt von `anti-shelf-help.js` |
| `V2/french-abitur-data.js` | Geschützte Französisch-Abitur-Seed-Daten & Themen (`do_not_edit_paths`) | `ABITUR_TOPICS`, `FRENCH_ABITUR_SEED_CARDS` | Genutzt von `anti-shelf-help.js`, `daily-loop.js`, `vocab-podcast.js` |
| `V2/abitur.js` & `V2/abitur-tasks.json` | Abitur-Prüfungs-Tab (EN/FR Aufgaben, Fortschritt; JSON geschützt) | `oxford5000_abitur_progress_v1`, `createAbiturController` | Nutzt `ai-router.js`, `cross-translate.js`; genutzt von `app.js` |
| `V2/book-reader.js` | Interaktiver Buch-/PDF-/Foto-Reader mit Wort-zu-FSRS-Pipeline & Seiten-Cache | `vocabeln_book_reader_v1`, `vocabeln_book_lesson_v1`, IndexedDB `vocabeln_reader_media_v1` (Store `pages`) | Nutzt `audio-engine.js`, `vocab-calendar.js`, `cross-translate.js`, `gemini-client.js`, `languages/registry.js` |
| `V2/vocab-podcast.js` | Mehrsprachiger Vokabel-Podcast-Generator & Audio-Player | `createVocabPodcastController` | Nutzt `french-abitur-data.js`, `audio-engine.js`, `cross-translate.js`, `languages/registry.js` |
| `V2/dopamine-feed.js`, `V2/feed-recommender.js`, `V2/feed-schema-data.js` | Adaptiver Kurztext-/Feed-Lernmodus mit Telemetrie & Flow-Buckets | `oxford5000_dopamine_feed_v1`, `createDopamineFeedController`, `getNextFeedBatch` | Nutzt `cross-translate.js`, `audio-engine.js`; genutzt von `app.js` |
| `V2/backup-sync.js`, `V2/firebase-config.js`, `V2/quick-share.js` | Cloud-/JSON-Backup, Firestore-Sync & lokales Geräte-Quick-Share | `oxford5000_last_backup_meta_v1`, `oxford5000_firebase_web_config_v1`, `vocabeln_paired_devices_v1`, `vocabeln_qs_device_id_v1` | Genutzt von `app.js`; Quick-Share & Backup koppeln an `AndroidBackup` |
| `V2/sw.js` & `V2/manifest.webmanifest` | PWA Service Worker & Web-Manifest | `APP_SHELL` (inkl. `synonym-branches.js`, `grammar-tracker.js`, `learner-profile.js`, `exam-plan.js`, `variant-1..6`) | Cached alle App-Shell-Assets für Offline-PWA |
| `V2/server.mjs` | Lokaler Node-HTTP-Dev-Server (Port `5173`) & `/api/tts`-Proxy | MIME-Map (inkl. `.png`, `.jpg`, `.jpeg`), `resolveTtsLocale` | Nutzt `languages/registry.js`; genutzt für lokale Entwicklung & Browser-QA |
| `V2/android/src/com/vocabeln/app/MainActivity.java` | Native Android-WebView-Hülle, Loopback-Server (`127.0.0.1`), 6-Alias-Icon-Switcher, PDF-Renderer & JS-Bridges | `AndroidTTS`, `AndroidBackup`, `AndroidWidget`, `AndroidScreen`, `AndroidBilling` | Lädt `assets/www/index.html`; ruft `window.__openAppTab`, `__onAndroidTtsDone`, `__onAndroidBackupPicked` |
| `V2/android/src/com/vocabeln/app/VocabelnWidgetProvider.java` & `StreakWidgetProvider.java` | Samsung One UI / Android Home-Screen-Widgets (Großes Vokabel-Widget & kleines Streak-Widget) | `vocabeln_widget_prefs`, `KEY_ICON_VARIANT`, `KEY_ICON_CHANGE_PENDING`, Deep-Links `?tab=…` | Synchronisiert durch `MainActivity.java` / `AndroidWidget` |
| `V2/android/AndroidManifest.xml` & `V2/android/build-apk.sh` | Android-Manifest (`versionCode=15`, 6 `<activity-alias>`-Launcher) & APK-Build-Skript | Ziel-APK: `V2/V2.4/vocabeln-v2.4.0.apk` | Kompiliert `V2/` + `V2/android/res/` mit `aapt2`, `d8`, `zipalign`, `apksigner` |
| `V2/tests/*.test.js` | Node-Unit-Test-Suite (`cd V2 && npm test`, aktuell **75/75 grün**) | 11 Test-Dateien + `simulate-1000.js` | Prüft FSRS, Optimizer, Sweet-Spot, Gemini, Language-Registry, Cross-Translate, Entitlements, Grammar-Tracker, Learner-Profile, Exam-Plan |
| `docs/specs/` | Konzept- & Ziel-Spezifikationen (`Abitur-Autopilot`, `Grammatik-Teacher`, `Lerner-Profil`, `Grammatik-Tracker`) | 4 Markdown-Specs | Basis für `SPEC-01` bis `SPEC-03` |
| `archive/v1/` & `archive/apks/` | Archivierte V1-Altlasten & frühere `V2.2`/`V2.3`-APK-Builds | Nur Archiv (nicht aktiv geladen) | Entlastet Repo-Root & `V2/` |

### B. Zusammenspiel & Datenfluss

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Android-Hülle (optional, nur in APK)                                    │
│  MainActivity.java (127.0.0.1 Loopback-Server + WebView)                │
│   ├─ Bridges: AndroidTTS · AndroidBackup · AndroidWidget · AndroidScreen│
│   │           AndroidBilling                                            │
│   ├─ Launcher-Icons: 6 <activity-alias> in AndroidManifest.xml          │
│   └─ Widgets: VocabelnWidgetProvider + StreakWidgetProvider (?tab=...)  │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTP 127.0.0.1 / JS-Bridge
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Web / PWA App-Shell (V2/index.html + V2/design-system.css + V2/sw.js)   │
│  V2/app.js (Zentraler Orchestrator & State)                             │
│   ├─ Sprachen & Packs: languages/registry.js -> packs/pack-loader.js    │
│   │                    -> data/vocab.json / data/french-vocab.json      │
│   ├─ Lern-Kern: fsrs-scheduler.js + fsrs-optimizer.js + sweet-spot.js   │
│   │             -> daily-loop.js · vocab-calendar.js · folder-tree.js   │
│   ├─ Adaptive Intelligenz: grammar-tracker.js (+ grammar-dashboard.js)  │
│   │                        learner-profile.js · exam-plan.js (+ UI)     │
│   ├─ Lern-Modi: anti-shelf-help.js (+ french-grammar.js) · abitur.js    │
│   │             book-reader.js · vocab-podcast.js · dopamine-feed.js    │
│   ├─ KI & Audio: ai-router.js (5 Provider) <-> gemini-client.js         │
│   │              <-> audio-engine.js (IndexedDB vocabeln_audio_cache_v1)│
│   │              <-> ux-assistant.js (Chat + Gemini Live Audio)         │
│   └─ Querschnitt: cross-translate.js · synonym-branches.js              │
│                   entitlement-service.js · backup-sync.js · quick-share │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Unantastbare Invarianten (Kurz-Check — Details in `.agents/rules/invariants.md` & `.agents/contracts/runtime-contracts.json`)
- **Kein Framework / kein Build-Step in `V2/`:** Reines Vanilla JS (ES Modules) + natives CSS (`0` `!important` in `V2/design-system.css`).
- **202 vertraglich geschützte DOM-IDs** (`dom_ids_in_both_html_and_js`) niemals umbenennen oder entfernen.
- **13 `localStorage`-Keys** + **2 IndexedDB-Datenbanken** (`vocabeln_audio_cache_v1`, `vocabeln_reader_media_v1`) rückwärtskompatibel erhalten.
- **Globale `window.*`-Bindings & Android-Bridges** (`__openAppTab`, `__onAndroidTtsDone`, `__onAndroidBackupPicked`, `AndroidTTS`, `AndroidBackup`, `AndroidWidget`, `AndroidScreen`, `AndroidBilling`) unverändert kompatibel halten.
- **`do_not_edit_paths` niemals anfassen:** `V2/V2.1/**`, `V2/vocabeln-v2.apk`, `V2/data/vocab.json`, `V2/vocab.json`, `V2/data/folders.json`, `V2/data/french-vocab.json`, `V2/abitur-tasks.json`, `V2/french-abitur-data.js`, `V2/android/res/mipmap-xhdpi/**`, `V2/android/res/mipmap-xxxhdpi/**`.

---

## 3. Lebendes Upgrade-Board

*Erlaubte Status-Werte: `⬜ Offen` · `🟡 Umgesetzt` · `✅ Verifiziert` · `❌ Gescheitert / Blockiert`*

| ID | Upgrade / Baustein | Status | Konkrete Aufgaben / Akzeptanzkriterien | Umgesetzt in (Dateien) & Datum | Zweitprüfung (Status, Nachweis & Datum) |
| --- | --- | :---: | --- | --- | --- |
| **UPG-01** | App-Icon-Wechsel (6 Icons, Launcher-Fix, `versionCode=15`) | 🟡 Umgesetzt | 3 neue 2-Layer-Adaptive-Icons (Hell-Glas, Obsidian, Tiefblau) + 3 randlose Klassik-Icons; `KEY_ICON_CHANGE_PENDING`, Picker-Guard, `applyAppIconNow`, `versionCode=15`, signierte APK. | `V2/android/AndroidManifest.xml`, `V2/android/src/com/vocabeln/app/MainActivity.java`, `V2/android/build-apk.sh`, `V2/android/res/drawable/ic_launcher_v{4,5,6}_*.xml`, `V2/android/res/drawable-nodpi/icon_variant_{1,2,3}.png`, `V2/android/res/mipmap-anydpi-v26/ic_launcher_{light,dark,blue}*.xml`, `V2/android/res/mipmap-xxhdpi/*.png`, `V2/assets/icon-variants/variant-{4,5,6}.png`, `V2/entitlement-service.js`, `V2/index.html`, `V2/app.js`, `V2/sw.js`, `V2/V2.4/vocabeln-v2.4.0.apk` · `2026-12-10` (Commit `f7a571d`) | ⏳ Code/APK/Contracts am `2026-12-13` geprüft (`npm test` 75/75, 0 Verstöße); wartet auf echten Samsung-One-UI-Gerätetest (`REL-01`) |
| **UPG-02** | Deep-Link `?tab=widget-settings` & `sw.js` Offline-Cache | ✅ Verifiziert | `?tab=widget-settings` öffnet Settings direkt auf Seite „Widgets & Backup“; `sw.js` cached alle neuen Module & alle 6 Icon-Varianten (`v17`). | `V2/app.js` (Z. 5596, 7703), `V2/sw.js` · `2026-12-10` (Fix `v17` am `2026-12-13`) | ✅ Geprüft am `2026-12-13`: `sw.js` Cache-Bump auf `v17` nachgezogen, `APP_SHELL` vollständig, `node --check` + `npm test` 75/75 grün |
| **UPG-03** | Phase 1: Sprach-Registry & Audio/TTS-Entkopplung | ✅ Verifiziert | Zentrale `V2/languages/registry.js` (12 Sprachen + Custom, RTL, `reading`); dynamische Chirp-3/Cloud/Android-TTS-Locales; binäre `fr/en`-Checks in Kernmodulen entfernt. | `V2/languages/registry.js`, `V2/audio-engine.js`, `V2/gemini-client.js`, `V2/ai-router.js`, `V2/daily-loop.js`, `V2/book-reader.js`, `V2/vocab-podcast.js`, `V2/synonym-branches.js`, `V2/android/src/com/vocabeln/app/MainActivity.java`, `V2/tests/language-registry.test.js` · `2026-12-10` (Commit `0fc1ab6`) | ✅ Geprüft am `2026-12-13`: Exports/Imports valide, `language-registry.test.js` & `npm test` 75/75 grün (2 kleine Reststellen in `UPG-A4`) |
| **UPG-04** | Phase 2: Sprachpakete, Onboarding, Cross-Translate & Entitlement-Seam | ✅ Verifiziert | `V2/packs/catalog.json` + `pack-loader.js`, Onboarding-Sprachauswahl, dynamisches `cross-translate.js` für `activeLanguages`, `entitlement-service.js`. | `V2/packs/catalog.json`, `V2/packs/pack-loader.js`, `V2/cross-translate.js`, `V2/entitlement-service.js`, `V2/app.js`, `V2/index.html`, `V2/tests/cross-translate.test.js`, `V2/tests/entitlement-service.test.js` · `2026-12-10` (Commit `0fc1ab6`) | ✅ Geprüft am `2026-12-13`: ES-Imports, Contract-IDs (202/202) & Tests (`cross-translate`, `entitlement-service`) 75/75 grün |
| **UPG-05** | Repo-Archivierung (V1 & alte APKs) + Roadmap-Specs sichern | ✅ Verifiziert | V1-Root-Dateien nach `archive/v1/`, `V2.2`/`V2.3`-APKs nach `archive/apks/`; 4 Konzept-Dateien nach `docs/specs/`; `do_not_edit_paths` unberührt. | `archive/v1/**`, `archive/apks/**`, `docs/specs/*.md` · `2026-12-11` (Commit `7f10518`) | ✅ Geprüft am `2026-12-13`: `0` Verletzungen von `do_not_edit_paths`, alle Archiv- & Spec-Pfade vorhanden |
| **UPG-A1** | Firebase-Hosting-Ignore bereinigen | ⬜ Offen | `android/**`, `tests/**`, `V2.1/**`, `V2.4/**`, `*.apk`, `package.json`, `package-lock.json` in `V2/firebase.json` unter `hosting.ignore` eintragen. | — | — |
| **UPG-A2** | Android Cleartext auf `127.0.0.1` / `localhost` einschränken | ⬜ Offen | `V2/android/res/xml/network_security_config.xml` anlegen und globales `usesCleartextTraffic="true"` in `V2/android/AndroidManifest.xml` ablösen. | — | — |
| **UPG-A3** | Klartext-Signing-Passwort aus `build-apk.sh` entfernen | ⬜ Offen | `KEY_PASS` in `V2/android/build-apk.sh` über Env-Variable (`${VOCABELN_KEY_PASS:-…}`) beziehen statt hartcodiertem Klartext. | — | — |
| **UPG-A4** | Letzte 2 Sprach-Reststellen bereinigen | ⬜ Offen | `V2/ai-router.js` Z. 313 (`dictionaryapi.dev/entries/en`) nur für `en` nutzen (sonst Wiktionary/KI-Fallback); `V2/abitur.js` Z. 99 `gloss.language === 'fr' ? 'fr' : 'en'` durch `normalizeLangCode(...)` ersetzen. | — | — |
| **UPG-B1** | Phase 3: `GrammarPlugin`-Schnittstelle (`anti-shelf-help.js`) | ⬜ Offen | `V2/languages/grammar-registry.js` anlegen, `V2/french-grammar.js` als `fr`-Plugin registrieren, generisches KI-/Unicode-Fallback-Plugin ergänzen, feste `fr-FR`-Pfade in `V2/anti-shelf-help.js` entkoppeln. | — | — |
| **UPG-B2** | Phase 3: Dynamischer Praxis-/Prüfungs-Tab (`abitur.js`) | ⬜ Offen | Bei Sprachen ohne `abitur`-Capability im Pack automatisch KI-generierte Schreib-/Übersetzungs-/Mini-Dialog-Praxis aus eigenen FSRS-Vokabeln anbieten; DOM-IDs (`#view-abitur`) bewahren. | — | — |
| **UPG-C1** | Phase 4: CSV / TSV / Quizlet / Anki-Importer | ⬜ Offen | `V2/importers/deck-importer.js` mit CSV/TSV/Quizlet-Parser + Duplikat-Erkennung & UI-Anbindung in `#view-manager` (Stufe 2 optional: `.apkg`). | — | — |
| **UPG-C2** | Phase 4: KI-Starter-Deck-Generator | ⬜ Offen | `V2/packs/ai-starter-generator.js` erzeugt 30–60 strukturierte Starter-Karten (inkl. `reading`, `ipa`, Beispielsatz, Ordner) für beliebige Zielsprache & Niveau. | — | — |
| **UPG-C3** | Phase 4: Weitere kuratierte Sprach-Packs (`V2/packs/`) | ⬜ Offen | Zusätzliche JSON-Packs (z. B. Spanisch/Italienisch A1–B1) anlegen und in `V2/packs/catalog.json` registrieren. | — | — |
| **UPG-D1** | Phase 4b: IndexedDB-Cache-Migration | ⬜ Offen | Große Caches & geladene Pakete in neue IndexedDB `vocabeln_packs_cache_v1` auslagern; die 13 `localStorage`-Contract-Keys rückwärtskompatibel bewahren. | — | — |
| **UPG-D2** | Phase 4b: Schrittweise Modularisierung (`app.js` / `style.css`) | ⬜ Offen | Neue Features strikt als eigene ES-Module; `V2/app.js` schrittweise in kleine Controller teilen; Alt-Regeln aus `V2/style.css` bereinigen. | — | — |
| **SPEC-01** | Lebendes Lerner-Profil (`docs/specs/Selbst-anpassendes-Lerner-Profil.md`) | ✅ Verifiziert | `V2/learner-profile.js` + `vocabeln_learner_profile_v1` (Zieldatum, Niveau, Lernrhythmus, Baustellen) + Integration in `ux-assistant.js` & `app.js`. | `V2/learner-profile.js`, `V2/ux-assistant.js`, `V2/app.js`, `V2/sw.js`, `V2/tests/learner-profile.test.js` · `2026-12-12` (Commit `9752628`, Fixes `2026-12-13`) | ✅ Geprüft am `2026-12-13`: Live-Drill-Transkript-Flush, Missing-Key-Cleanup & Post-Tracking-`refresh()`/`renderAll()` gefixt; `node --check` + `npm test` 75/75 grün |
| **SPEC-02** | Flexibler Klausur- & Abitur-Autopilot (`docs/specs/Abitur-Autopilot-5-Bausteine.md`) | ✅ Verifiziert | `V2/exam-plan.js` + `V2/exam-autopilot-ui.js` (Rückwärts-Countdown, Readiness-Ampel, 1-Klick-Etappe in `Heute`, Achse A). | `V2/exam-plan.js`, `V2/exam-autopilot-ui.js`, `V2/abitur.js`, `V2/app.js`, `V2/design-system.css`, `V2/index.html`, `V2/sw.js`, `V2/tests/exam-plan.test.js` · `2026-12-12` (Commit `be99816`, SW-Bump `2026-12-13`) | ✅ Geprüft am `2026-12-13`: Sicheres DOM-Rendering (kein unsicheres `innerHTML`), `0` `!important` in `design-system.css`, `sw.js` auf `v17`, `npm test` 75/75 grün (APK-Rebuild folgt in `REL-01`) |
| **SPEC-03** | Adaptiver Grammatik-Tracker (`docs/specs/Spezifikation-Adaptiver-Grammatik-Tracker.md`) | ✅ Verifiziert | Browser-First-Version in `V2/grammar-tracker.js` + `V2/grammar-rules.json` + `V2/grammar-dashboard.js` (Hit/Miss + EWMA ohne Pflicht-Python-Server). | `V2/grammar-tracker.js`, `V2/grammar-dashboard.js`, `V2/grammar-rules.json`, `V2/app.js`, `V2/design-system.css`, `V2/sw.js`, `V2/tests/grammar-tracker.test.js` · `2026-12-11` (Commit `665cf7b`, Fixes `2026-12-13`) | ✅ Geprüft am `2026-12-13`: `grammar-rules.json` valide (5 Regeln), `routeStructuredJson`-Anbindung + Post-Mediation/Drill-`renderAll()` gefixt, `sw.js` `v17`, `npm test` 75/75 grün |
| **REL-01** | Samsung-One-UI-Gerätetest, neuer APK-Build (inkl. `SPEC-01..03`) & Merge PR #3 → `main` | ⬜ Offen | APK nach `UPG-A1..A4` neu bauen (`versionCode=16`, enthält dann auch `SPEC-01..03`), auf echtem Android-Gerät testen (6 Icons, Widgets, Autopilot, Grammatik-Tracker, Sprachwechsel), PR #3 mergen & Firebase-Live-Deploy prüfen. | — | — |

---

### Exakte Schritt-für-Schritt-Checklisten für offene Upgrades

#### Checkliste Schritt A (`UPG-A1` bis `UPG-A4` — Sicherheit, Deploy & Sprach-Reste)
- **Dateien ändern:**
  - `V2/firebase.json` (`hosting.ignore` um `android/**`, `tests/**`, `V2.1/**`, `V2.4/**`, `*.apk`, `package.json`, `package-lock.json` erweitern).
  - Neu: `V2/android/res/xml/network_security_config.xml` (Cleartext nur für `127.0.0.1` & `localhost`).
  - `V2/android/AndroidManifest.xml` (`usesCleartextTraffic="true"` → `networkSecurityConfig="@xml/network_security_config"`, `versionCode` bei nächstem APK-Build auf `16`).
  - `V2/android/build-apk.sh` (`KEY_PASS="${VOCABELN_KEY_PASS:-vocabeln2026}"`, bei APK-Build `--version-code 16`).
  - `V2/ai-router.js` (Z. 313: `dictionaryapi.dev` auf `lang === 'en'` begrenzen, sonst Wiktionary/KI-Fallback).
  - `V2/abitur.js` (Z. 99: `normalizeLangCode(gloss.language || 'en')`).
- **Contracts:** Alle 202 DOM-IDs, `do_not_edit_paths` und `0` `!important` in `V2/design-system.css` einhalten.
- **Prüf-Befehle:**
  ```bash
  for f in V2/*.js V2/server.mjs V2/languages/*.js V2/packs/*.js; do node --check "$f"; done
  cd V2 && npm test
  bash V2/android/build-apk.sh V2/V2.4/vocabeln-v2.4.0.apk
  /opt/android-sdk/build-tools/35.0.0/apksigner verify --verbose --print-certs V2/V2.4/vocabeln-v2.4.0.apk
  ```

#### Checkliste Schritt B (`UPG-B1` & `UPG-B2` — Phase 3: `GrammarPlugin` & Praxis-Tab)
- **Dateien anlegen / ändern:**
  - Neu: `V2/languages/grammar-registry.js` (`registerGrammarPlugin`, `getGrammarPlugin`, generischer Unicode-/KI-Fallback).
  - Ändern: `V2/french-grammar.js` (Plugin-Wrapper für `fr` exportieren, bestehende Exports unverändert lassen).
  - Ändern: `V2/anti-shelf-help.js` (minimal-invasiver Diff: TTS-Aufrufe in Z. 135–166 über `resolveTtsLocale`, Grammatik-Auswertung über `getGrammarPlugin`).
  - Ändern: `V2/abitur.js` (Capabilities-Prüfung aus `V2/packs/catalog.json`; KI-Praxismodus für Nicht-EN/FR-Sprachen; `#view-abitur` unverändert).
  - Neu: `V2/tests/grammar-registry.test.js`.
- **Contracts:** `V2/anti-shelf-help.js` niemals blind umschreiben; `oxford5000_anti_shelf_help_v1` & `oxford5000_abitur_progress_v1` rückwärtskompatibel halten; `V2/abitur-tasks.json` und `V2/french-abitur-data.js` niemals bearbeiten.
- **Prüf-Befehle:** `node --check` auf alle geänderten/neuen JS-Dateien + `cd V2 && npm test` + Browser-Check (`390×844` & `1280×800`, Light/Dark).

#### Checkliste Schritt C (`UPG-C1` bis `UPG-C3` — Phase 4: Importer, KI-Starter-Deck & Packs)
- **Dateien anlegen / ändern:**
  - Neu: `V2/importers/deck-importer.js` (CSV/TSV/Quizlet-Parser + Duplikat-Filter; optional `.apkg`).
  - Neu: `V2/packs/ai-starter-generator.js` (JSON-Prompt via `V2/ai-router.js` mit `reading`, `ipa`, `example`, Ordnern).
  - Ändern: `V2/index.html`, `V2/app.js`, `V2/sw.js` (UI-Trigger im Manager/Onboarding + neue Module in `APP_SHELL` aufnehmen).
  - Neu: `V2/tests/deck-importer.test.js`.
- **Contracts:** Keine bestehenden DOM-IDs entfernen; `V2/data/vocab.json` & `V2/data/french-vocab.json` unangetastet lassen.
- **Prüf-Befehle:** `node --check` + `cd V2 && npm test` + Browser-Import-Smoke-Test.

#### Checkliste Schritt D (`UPG-D1` & `UPG-D2` — IndexedDB-Caches & Modularisierung)
- **Dateien anlegen / ändern:**
  - Neu: `V2/storage/pack-cache-db.js` (IndexedDB `vocabeln_packs_cache_v1` mit automatischer Migration großer Caches).
  - Ändern: `V2/packs/pack-loader.js`, `V2/cross-translate.js`, `V2/app.js` (schrittweise Auslagerung großer Blobs; bestehende 13 `localStorage`-Keys bleiben als schlanke Metadaten erhalten).
- **Contracts:** Bestehende IndexedDBs (`vocabeln_audio_cache_v1`, `vocabeln_reader_media_v1`) und `vocabeln_pending_update_migration_v1` niemals brechen.
- **Prüf-Befehle:** `node --check` + `cd V2 && npm test` + Browser-Reload-Migrationstest.

---

## 4. Fehlgeschlagene Versuche & Blocker (`❌ Gescheitert-Log`)

| Datum (`YYYY-MM-DD`) | Upgrade-ID / Bereich | Was wurde versucht | Beteiligte Dateien | Exakter Fehler / Ursache | Zustand (Zurückgerollt / Blockiert / Gelöst am) |
| --- | --- | --- | --- | --- | --- |
| `2026-12-10` | `UPG-01` / App-Icon-Wechsel (erster Stand vor `f7a571d`) | 3 Launcher-Aliase mit gemeinsamem `ic_launcher_fg_artwork.png` + `16%`-Inset + `DONT_KILL_APP` bei jedem `setComponentEnabledSetting` | `V2/android/res/drawable-nodpi/ic_launcher_fg_artwork.png`, `V2/android/res/drawable/ic_launcher_v{1,2,3}_fg_inset.xml`, `V2/android/src/com/vocabeln/app/MainActivity.java` | 1) `ic_launcher_fg_artwork.png` hatte `0` transparente Pixel (verdeckte Hintergründe zu 100 %); 2) klassische JPGs hatten weißen Rand + Doppel-Squircle; 3) `DONT_KILL_APP` verzögerte `ACTION_PACKAGE_CHANGED` auf Samsung One UI und `onStop()` feuerte bei File-Pickern. | Gelöst am `2026-12-10` (Commit `f7a571d`: randlose PNGs, 3 neue 2-Layer-Adaptive-Icons, Picker-Guard, API-33-Batch & `applyAppIconNow`) |
| `2026-12-10` | Browser-QA in Remote-Sandbox | Dynamisches Nachladen uncacheter `<img>`-Quellen über `http://localhost:5173/assets/icon-variants/*` im Browser-Subagenten | `V2/server.mjs`, `V2/assets/icon-variants/*` | Browser-Sandbox-SSRF-Policy blockierte IPv6-Loopback `::1` mit `403 Forbidden` (*„private/loopback IP ::1 requires explicit literal host permission“*). Direktabruf über `127.0.0.1:5173` lieferte `200 OK`. | Bekannte Sandbox-Grenze (kein App-Bug); `.jpg`/`.jpeg`-MIME-Types in `V2/server.mjs` ergänzt (`f7a571d`) |
| `2026-12-11` | `SPEC-03` / Python-ERRANT-Architektur | Bewertung der 4-Schichten-Architektur mit Python + FastAPI + ERRANT + spaCy aus `docs/specs/Grammatik-Teacher-Bauplan.md` | `docs/specs/Grammatik-Teacher-Bauplan.md` | Eigenständiger Python/spaCy-Microservice ist in der Offline-Android-APK (WebView) und auf statischem Firebase Hosting nicht direkt ausführbar. | Blockiert für Offline-APK/PWA → Zielarchitektur für `SPEC-03` auf Browser-First (`V2/grammar-tracker.js` + `V2/grammar-rules.json`) umgestellt (`665cf7b`) |

---

## 5. Änderungs- & Zweitprüfungs-Log

| Datum (`YYYY-MM-DD`) | Upgrade-ID | Aktion (`Umsetzung` / `Zweitprüfung` / `Fehlschlag`) | Beteiligte Dateien | Test-/Prüf-Nachweis | Ergebnis |
| --- | --- | --- | --- | --- | --- |
| `2026-12-10` | `UPG-02`, `UPG-03`, `UPG-04` | Umsetzung (Commit `0fc1ab6`) | `V2/languages/registry.js`, `V2/packs/catalog.json`, `V2/packs/pack-loader.js`, `V2/entitlement-service.js`, `V2/cross-translate.js`, `V2/audio-engine.js`, `V2/app.js`, `V2/index.html`, `V2/tests/*` | `node --check`, `cd V2 && npm test` (42/42 grün), Contract-Audit (202 DOM-IDs, 0 `!important`) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-10` | `UPG-01`, `UPG-02` | Umsetzung (Commit `f7a571d`) | `V2/android/AndroidManifest.xml`, `V2/android/src/com/vocabeln/app/MainActivity.java`, `V2/android/build-apk.sh`, `V2/android/res/**`, `V2/assets/icon-variants/variant-{4,5,6}.png`, `V2/entitlement-service.js`, `V2/index.html`, `V2/app.js`, `V2/sw.js`, `V2/server.mjs`, `V2/V2.4/vocabeln-v2.4.0.apk` | `node --check`, `cd V2 && npm test` (42/42 grün), `apksigner verify` (v2+v3), `aapt2 dump badging` (`versionCode=15`), Browser-QA (`390×844` & `1280×800`, Light/Dark, `0px` Overflow) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung + Gerätetest) |
| `2026-12-11` | `UPG-05` | Umsetzung (Commit `7f10518`) | `archive/v1/**`, `archive/apks/V2.2/**`, `archive/apks/V2.3/**`, `docs/specs/*.md` | `cd V2 && npm test` (42/42 grün), Protected-Path-Check (`0` Verstöße), Secret-Scan (`0` Treffer), Push nach `origin/feat/v2.2-liquid-glass-french` | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-11` | `SPEC-03` | Umsetzung (Commit `665cf7b`) | `V2/grammar-tracker.js`, `V2/grammar-dashboard.js`, `V2/grammar-rules.json`, `V2/app.js`, `V2/design-system.css`, `V2/sw.js`, `V2/tests/grammar-tracker.test.js` | `cd V2 && npm test` (inkl. `grammar-tracker.test.js` grün) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-12` | `SPEC-01` | Umsetzung (Commit `9752628`) | `V2/learner-profile.js`, `V2/ux-assistant.js`, `V2/app.js`, `V2/sw.js`, `V2/tests/learner-profile.test.js` | `cd V2 && npm test` (inkl. `learner-profile.test.js` grün) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-12` | `SPEC-02` | Umsetzung (Commit `be99816`) | `V2/exam-plan.js`, `V2/exam-autopilot-ui.js`, `V2/abitur.js`, `V2/app.js`, `V2/design-system.css`, `V2/index.html`, `V2/sw.js`, `V2/tests/exam-plan.test.js` | `cd V2 && npm test` (75/75 grün) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-12` | Governance / Masterplan | Umsetzung (Commit `eb832a3`) | `REPO_MASTERPLAN.md`, `AGENTS.md`, `.agents/rules/invariants.md` | Dateipfad-Existenzprüfung aller referenzierten Repo-Pfade; `cd V2 && npm test` (75/75 grün); `0` Änderungen an App-Code unter `V2/` | ✅ Verifiziert |
| `2026-12-13` | Baustein 3/4 + P2 Tests | Umsetzung (Commit `d34e9b8`) | `.clinerules`, `AGENTS.md`, `GEMINI.md`, `REPO_MASTERPLAN.md`, `V2/anti-shelf-help.js`, `V2/app.js`, `V2/design-system.css`, `V2/index.html`, `V2/oral-exam.js`, `V2/tests/anti-shelf-help.test.js`, `V2/tests/french-abitur-data.test.js`, `V2/ux-assistant.js`, `V2/word-upgrade.js` | JS-Syntax-Check bestanden; `node --test V2/tests/*.test.js` (85/85 bestanden) | 🟡 Umgesetzt (wartet auf unabhängige Zweitprüfung) |
| `2026-12-13` | `UPG-02..05`, `SPEC-01..03` | Zweitprüfung & Bugfixing | `V2/sw.js`, `V2/ux-assistant.js`, `V2/app.js`, `REPO_MASTERPLAN.md` | `node --check` (alle JS-Dateien OK), `cd V2 && npm test` (**85/85 grün**), Contract-Audit (202/202 DOM-IDs, `0` `!important`, `0` Protected-Path-Verstöße); gefixt: SW-Cache-Bump `v16`→`v17` (inkl. `oral-exam.js` & `word-upgrade.js`), Trailing-Transcript-Flush & Missing-Key-Cleanup im Live-Drill, Post-Tracking-UI-Refresh (`learnerProfileController.refresh()` + `renderAll()`) | ✅ Verifiziert |
