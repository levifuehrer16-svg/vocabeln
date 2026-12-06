# Vocabeln V2.1 — FSRS-6 Spaced Repetition

## Architektur & Bibliothek

- **Bibliothek:** `ts-fsrs` (`^5.4.2`) — offizielle TypeScript/JavaScript-Implementierung des FSRS-Algorithmus.
- **FSRS-Version:** **FSRS-6** mit **21 Parametern (`w0–w20`)** inkl. trainierbarem Decay-Parameter `w20` (`0.1542` im Default-Vektor der Bibliothek).
- **Wrapper-Schicht:** [`fsrs-scheduler.js`](./fsrs-scheduler.js) kapselt `ts-fsrs` ohne Änderung am FSRS-Kern und lädt alle Regeln aus [`fsrs-config.json`](./fsrs-config.json).

### Erweiterungen im Wrapper (`fsrs-scheduler.js`)
1. **Worttyp-/Schwierigkeits-Boost (`word_type`):** `noun`, `verb`, `irregular`, `false_friend`, `phrase` — konfigurierbar in `fsrs-config.json` (`difficultyBoost`, `firstIntervalFactor`). `noun` bleibt unverändert.
2. **Leech-Schutz:** Ab `lapses >= 8` (konfigurierbar) wird die Karte als `leech: true` markiert, das Intervall auf max. `3` Tage begrenzt und im UI ein Hinweis angezeigt. Nach `4` aufeinanderfolgenden `Good`/`Easy`-Bewertungen wird die Markierung aufgehoben.
3. **Ziel-Retention pro Deck (`desired_retention`):** Erlaubter Bereich `0.88–0.92` (Standard `0.90`, Prüfungs-Decks wie `abitur` `0.92`, große Wortschatz-Decks wie `oxford5000` `0.88`). Werte außerhalb `[0.88, 0.92]` werden abgelehnt.

---

## Verifikation & Simulation

```bash
cd V2/V2.1
npm test        # Unit- & Erweiterungstests (node --test)
npm run simulate # 1000-Review-Simulation (Retention-Konvergenz)
```

---

## Parameter-Optimierung aus Review-Logs (späteres Training)

Jede Antwort speichert in `state.progress[wordId].reviewLog` (und `daily-loop` in `store.srsById[id].reviewLog`) ein vollständiges Review-Log im UTC-Format:

```json
{
  "timestamp": "2026-12-06T12:10:00.000Z",
  "rating": "Good",
  "rating_code": 3,
  "duration_ms": 1450,
  "state": "New",
  "due": "2026-12-06T12:20:00.000Z",
  "stability": 2.3065,
  "difficulty": 2.118104,
  "elapsed_days": 0,
  "scheduled_days": 0,
  "deck_id": "oxford5000",
  "desired_retention": 0.88,
  "word_type": "noun",
  "leech": false
}
```

### Schritt 1: Review-Logs exportieren
Exportiere `state.progress` (oder das Backup JSON über „Lernstand speichern“) und sammle pro Karte die `reviewLog`-Einträge (empfohlen: mindestens ~500–1.000 Reviews für stabile persönliche Gewichte).

### Schritt 2: FSRS-6-Gewichte (`w0–w20`) optimieren
Verwende das offizielle Optimizer-Binding `@open-spaced-repetition/binding` (Node/WASI) oder `fsrs-optimizer` (Python) mit `FSRS-6`:

```js
import { computeParameters, convertCsvToFsrsItems } from '@open-spaced-repetition/binding';

// Beispiel: aus exportierten Review-Logs (card_id, review_time, review_rating, review_state, review_duration)
const items = convertCsvToFsrsItems(csvRows, 4, 'Europe/Berlin', 'FSRS6');
const optimizedWeights = await computeParameters(items, {
  modelVersion: 'FSRS6',
  enableShortTerm: true,
});
// Ergebnis: Array mit 21 trainierten Gewichten (w0..w20 inkl. trainierbarem Decay w20)
```

### Schritt 3: Optimierte Gewichte im Scheduler aktivieren
Übergib die 21 optimierten Gewichte an `createSchedulerService(config, optimizedWeights)`:

```js
import { createSchedulerService, defaultConfig } from './fsrs-scheduler.js';

const customScheduler = createSchedulerService(defaultConfig, optimizedWeights);
```

So bleibt der FSRS-6-Kern unverändert und alle Erweiterungen (Worttyp-Boost, Leech-Schutz, Deck-Retention) arbeiten automatisch mit den personalisierten Gewichten weiter.
