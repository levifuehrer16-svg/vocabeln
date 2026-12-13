# REPO_MASTERPLAN

> Pflicht-Lektüre für alle Agenten — siehe `.clinerules`, `GEMINI.md`, `AGENTS.md`.

## Kopiervorlage (exakt dieses Tabellenformat verwenden)
| Datum | Status | Geänderte Dateien | Test-Ergebnis / Nachweis | Ursache (nur bei ❌) |
|--------|--------|-------------------|--------------------------|----------------------|
| YYYY-MM-DD | 🟡 Umgesetzt | `datei` | … | — |

## Status-Legende
- 🟡 Umgesetzt — umgesetzt, noch nicht zweitgeprüft
- ✅ Verifiziert — erst nach unabhängiger Zweitprüfung (Datum + Nachweis)
- ❌ Gescheitert / Blockiert — in der Fehlschlag-Tabelle protokollieren

## Verlauf
| Datum | Status | Geänderte Dateien | Test-Ergebnis / Nachweis | Ursache (nur bei ❌) |
|--------|--------|-------------------|--------------------------|----------------------|
| 2026-12-13 | 🟡 Umgesetzt | `.clinerules`, `GEMINI.md`, `AGENTS.md`, `REPO_MASTERPLAN.md` | Pflicht-Block identisch in 3 Dateien + 3-Zeilen-Vorlage vorhanden (verifiziert via read_files) | — |
| 2026-12-13 | 🟡 Umgesetzt | `V2/oral-exam.js`, `V2/ux-assistant.js`, `V2/index.html`, `V2/app.js`, `V2/design-system.css` | Baustein 3 (mündl. Prüfungssimulation): `node --check` OK für oral-exam.js/ux-assistant.js/app.js | — |
| 2026-12-13 | 🟡 Umgesetzt | `V2/word-upgrade.js`, `V2/index.html`, `V2/app.js`, `V2/design-system.css` | Baustein 4 (Wort-Aufwertung B1→C1): `node --check` OK; `analyzeTextForUpgrades` liefert korrekte C1-Upgrades | — |
| 2026-12-13 | 🟡 Umgesetzt | `V2/tests/anti-shelf-help.test.js`, `V2/tests/french-abitur-data.test.js`, `V2/anti-shelf-help.js` | P2 Tests: 10 neue Tests + Gesamt-Suite 85/85 grün; Contract-Audit: keine `do_not_edit_paths` berührt | — |

## Offene Punkte (Backlog)
> Quelle: Abgleich `docs/specs/*` + `V2/*_SPEC.md` gegen den Code (Stand 2026-12-13). Nur belegte Restlücken.
> Status wird bei Bearbeitung über die Tabelle `Verlauf` (gleiches 5-Spalten-Format) geführt.

### P1 — Produktnutzen (`docs/specs/Abitur-Autopilot-5-Bausteine.md`)
- [x] Baustein 3 — Mündliche Prüfungssimulation: 15-Min-Timer, Gemini Live als Prüfungsvorsitz (5 Min Monolog + 10 Min Gespräch), KI-Bewertung 0–15 NP. Basis: `ux-assistant.startFocusedLiveDrill`, `abitur.calcNotenpunkte`.
- [x] Baustein 4 — Aktive Wort-Aufwertung: B1→C1-Upgrades im Text-/Sprech-Kontext vorschlagen und bestätigte Upgrades ins FSRS-Deck pushen. Basis: `register_upgrades` (`anti-shelf-help.js`), `sweet-spot.isCognateUpgrade`.

### P2 — Qualität / Absicherung
- [x] Unit-Tests für `anti-shelf-help.js`: 48h-Decay, State-Übergänge, 10er-Cap (7 Tests).
- [x] Unit-Test für `french-abitur-data.js`: 9 Themen, Pflicht-Synonyme, Reflex-Badges (3 Tests).
- [ ] Browser-Audit (Playwright: 390×844 + 1280×800, Light/Dark, 0 Overflow/Fehler) — noch offen.
      Contract-Audit ✅ erledigt: keine `do_not_edit_paths` berührt, nur additive IDs/Keys.

### P3 — Entscheidung nötig
- [ ] ERRANT-Microservice (`docs/specs/Grammatik-Teacher-Bauplan.md`): Empfehlung = **bewusst auslassen**
      (client-only PWA; LLM-Grammatik-Tracker `grammar-tracker.js` bereits umgesetzt & getestet).
      → finale Entscheidung des Nutzers ausstehend, dann als „nicht geplant" schließen.

## Fehlgeschlagene Versuche & Blocker
| Datum | Status | Geänderte Dateien | Test-Ergebnis / Nachweis | Ursache |
|--------|--------|-------------------|--------------------------|---------|
| — | ❌ Gescheitert / Blockiert | — | — | — |
