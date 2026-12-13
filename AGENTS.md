# Pflicht-Lektüre für alle Agenten

1. **Vor jeder Änderung:** Lies zuerst `REPO_MASTERPLAN.md` (inkl. Sektion „Fehlgeschlagene Versuche & Blocker“).
2. **Nach jeder Umsetzung:** Trage in `REPO_MASTERPLAN.md` den Status `🟡 Umgesetzt`, die exakten geänderten Dateien, das heutige Datum (`YYYY-MM-DD`) und das Test-Ergebnis ein.
3. **Wenn etwas nicht funktioniert:** Sofort als `❌ Gescheitert / Blockiert` markieren; Ursache, Dateien und Datum in der Fehlschlag-Tabelle protokollieren.
4. **Erst nach unabhängiger Zweitprüfung** (Datum + Nachweis) auf `✅ Verifiziert` setzen.

# Vocabeln — Antigravity Workspace Directive

> **PFLICHTLEKTÜRE VOR JEDER AUFGABE:** Lies zuerst [`REPO_MASTERPLAN.md`](REPO_MASTERPLAN.md) (inkl. Architektur-Landkarte, Upgrade-Board, Zweitprüfungs-Pflicht und Sektion *Fehlgeschlagene Versuche & Blocker*), bevor du eine einzige Zeile Code änderst, und dokumentiere jedes Ergebnis/jeden Fehlschlag sofort dort.

## Layer 1 — Directive (Produktidentität & Scope)
- **Produktidentität:** `Vocabeln` ist eine ruhige, hochwertige Editorial-Lernapp („Quiet Scholar“, inspiriert von Things 3, Apple Books und iA Writer) für Englisch, Französisch und interaktives Buchlesen.
- **Anti-AI-Slop-Grundsatz:** Keine generischen KI-Template-Klischees (kein vierzackiges Sparkle-Logo, keine Lila-/Indigo-Verläufe, keine Regenbogen-Level-Chips, keine Glow-Schatten, keine Emoji-UI-Icons, kein Entwickler-/Prompt-Jargon im sichtbaren UI).
- **Kanonischer Arbeitsordner:** `V2/` (`v2.3.4` → `v2.4.0`).
- **Geschützte / Unberührbare Pfade (`do_not_edit_paths`):**
  - `V2/V2.1/**` (eingefrorenes Archiv — niemals anfassen)
  - `V2/vocabeln-v2.apk` (Alt-APK unverändert lassen; neue APKs nach `V2/V2.4/vocabeln-v2.4.0.apk`)
  - `V2/data/vocab.json`, `V2/vocab.json`, `V2/data/folders.json`, `V2/data/french-vocab.json`
  - `V2/abitur-tasks.json`, `V2/french-abitur-data.js`
  - `V2/android/res/mipmap-xhdpi/**`, `V2/android/res/mipmap-xxxhdpi/**`

## Layer 2 — Orchestration (Arbeitsregeln & Verträge)
1. **Vor jedem Code-Edit:** Lese `.agents/contracts/runtime-contracts.json` und stelle sicher, dass kein dort verzeichneter Vertrag verletzt wird.
2. **Minimal-invasive Diffs:** `V2/app.js` (~200 KB), `V2/anti-shelf-help.js` (~161 KB) und `V2/style.css` (~124 KB) niemals blind komplett neu schreiben — immer gezielte, schmale Edits oder additive Module (`V2/design-system.css`) nutzen.
3. **Unveränderliche Verträge:** Keine bestehenden DOM-IDs (`dom_ids_in_both_html_and_js`), `localStorage`-Schlüssel (13 Keys), IndexedDB-Schemas (`vocabeln_audio_cache_v1`, `vocabeln_reader_media_v1`), globale `window.*`-Bindings (`__onAndroidBackupPicked`, `__onAndroidTtsDone`, `__openAppTab`) oder Android-JavaScript-Bridges (`AndroidTTS`, `AndroidBackup`, `AndroidWidget`, `AndroidScreen`) umbenennen oder entfernen.
4. **Sicherheit:** Niemals echte API-Keys (`AQ.…`, `AIza…`, `sk-…`, `sk_…`) in Code oder Git einchecken.

## Layer 3 — Execution (Start, Syntax-Check & Browser-Verifikation)
- **Lokaler Server (Port 5173):** `node V2/server.mjs`
- **JS Syntax-Check:** `for f in V2/*.js V2/server.mjs; do node --check "$f"; done`
- **Browser-Verifikation (Playwright/Chromium):**
  - Prüfe alle 5 Haupt-Tabs (`Heute`, `Lernen`, `Reader`, `Podcast`, `Abitur`), alle Sub-Segmente und das Einstellungs-Sheet auf **`390×844` (Mobile)** und **`1280×800` (Desktop)** jeweils im **Light & Dark Mode**.
  - Akzeptanzkriterien: `0` Konsolenfehler/Rejections, `0px` horizontaler Overflow bei `390px`, `>= 4.5:1` WCAG-AA-Kontrast, keine 4-stelligen Bottom-Bar-Badges, keine abgeschnittenen Tab-Labels, keine Roh-ISO-Daten (`YYYY-MM-DD`) oder Entwickler-Strings im UI.
- **Android APK Build (erst nach bestandenem Browser- & Contract-Audit):** `bash V2/android/build-apk.sh V2/V2.4/vocabeln-v2.4.0.apk` + `apksigner verify --verbose --print-certs`.
