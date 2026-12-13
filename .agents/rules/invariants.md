---
trigger: always_on
---

# Unveränderliche Laufzeit-Invarianten (`V2/`)

> **Pflichtlektüre vor jeder Aufgabe:** Lies vor jedem Code-Edit zuerst [`REPO_MASTERPLAN.md`](../../REPO_MASTERPLAN.md) (Upgrade-Board, Zweitprüfungs-Regeln & Fehlschlag-Log) und halte dort Status, Dateien, Tests und eventuelle Fehlschläge fest.

1. **Contract-Quelle:** Maßgeblich ist `.agents/contracts/runtime-contracts.json`. Vor größeren Umbauten gegen diesen Contract prüfen.
2. **Kein blindes Umschreiben:** `V2/app.js`, `V2/anti-shelf-help.js`, `V2/book-reader.js` und `V2/style.css` nur über gezielte Diffs oder überlagernde CSS-Layers (`V2/design-system.css`) anpassen.
3. **DOM-IDs & Event-Hooks bewahren:** Alle 202 HTML/JS-verknüpften DOM-IDs (insbesondere Header-, Modal-, Settings-, API-Key- und Tab-View-IDs wie `#theme-toggle`, `#quick-save-progress-btn`, `#live-dictation-btn`, `#ux-ai-chat-btn`, `#streak-count`, `#mastery-counter`, `#timer-display`, `#test-api-connection-btn`, `#loop-pill`, `#total-pill`, `#unseen-pill`, `#app-version-badge`) müssen weiterhin im DOM existieren und funktionsfähig bleiben.
4. **Storage & IndexedDB:** Die 13 `localStorage`-Keys (`oxford5000_*`, `vocabeln_*`) und die beiden IndexedDB-Datenbanken (`vocabeln_audio_cache_v1` / Store `audio_blobs`, `vocabeln_reader_media_v1` / Store `pages`) bleiben rückwärtskompatibel erhalten. Updates über `vocabeln_pending_update_migration_v1` sichern den Stand verlustfrei.
5. **Android-WebView- & Widget-Bridges:** Alle Interfaces und Methoden in `V2/android/src/com/vocabeln/app/MainActivity.java` und `VocabelnWidgetProvider.java` (`AndroidTTS`, `AndroidBackup`, `AndroidWidget`, `AndroidScreen`, `window.__openAppTab`, `window.__onAndroidTtsDone`, `window.__onAndroidBackupPicked`) bleiben voll kompatibel.
6. **5-Provider-AI-Router:** Alle fünf Anbieter (`Gemini`, `Google Cloud TTS`, `OpenAI`, `Anthropic`, `ElevenLabs`), der Live-Verbindungstest (`#test-api-connection-btn`) sowie die automatische `HTTP 429/402/503`-Fallback-Kaskade bleiben vollständig erhalten.
7. **Technologie-Budget & Statische Daten:** Keine Frontend-Frameworks (kein React/Vue/Tailwind-Build); reines Vanilla JS (ES Modules) + natives CSS. Statische Daten-JSONs und `V2/V2.1/**` niemals modifizieren.
