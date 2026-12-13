# Bauanleitung & Spezifikation: Adaptiver Grammatik-Tracker (v2 – Modular mit ERRANT & Live-API Tools)

## 1. Projektziel & Architektur-Übersicht
Dieses Dokument ist die technische Bauanleitung für ein modulares Grammatik-Tracking-System innerhalb der Englisch-Lern-App (Abitur-LK). Es analysiert freie Texte sowie Transkripte aus der Gemini Live-API, trennt systematisch zwischen echten Baustellen und Flüchtigkeitsfehlern und steuert darauf basierend gezielte Live-Nachhilfe-Sessions.

### Warum diese hybride 4-Schichten-Architektur?
* **LLMs** sind stark darin, Sätze minimal-invasiv zu korrigieren und korrekt angewendete Regeln (`hit`) zu erkennen, benennen Fehler aber oft inkonsistent.
* **ERRANT** (Python/spaCy) vergleicht Original- und Korrektursatz deterministisch auf Syntaxbaum-Ebene und liefert immer reproduzierbare Fehler-Tags (`miss`), kann aber keine `hits` zählen.
* **SQLite / JSON + EWMA** speichert sowohl aggregierte Scores als auch konkrete Fehlersätze (`error_history`), sodass die **Gemini Live-API** per Function Calling im Gespräch gezielt auf frühere Fehler zugreifen kann.

| Schicht | Tech-Stack | Verantwortlichkeit |
| :--- | :--- | :--- |
| **1. Korrektur & Hit-Analyse** | Gemini API (Structured Output) | Minimal-invasive Satzkorrektur + Erkennung korrekt angewendeter Regeln (`hit`). |
| **2. Fehler-Klassifikation** | Python + FastAPI + ERRANT + spaCy | Eigenständiger lokaler Microservice (`POST /analyze`). Liefert deterministische ERRANT-Tags (`miss`). |
| **3. Scoring & Datenhaltung** | TypeScript/Node + SQLite (oder JSON) | Speichert `rules.json`, `user_grammar_profile` und `error_history`; führt EWMA-Scoring aus. |
| **4. Live-Coaching & UI** | Gemini Live-API + Frontend (React/Next.js) | Fokus-Drill-Prompt, Live-Tool-Calls auf die Fehlerhistorie, Dashboard & Transkript-Rückführung. |

---

## 2. Saubere Projekt- & Ordnerstruktur
Alle Grammatik-Komponenten werden gekapselt, damit die bestehende App nicht mit Analyse-Logik vermischt wird:

```text
/project-root
├── errant-service/                  # Eigenständiger Python-Microservice
│   ├── main.py                      # FastAPI-Endpunkt POST /analyze
│   ├── requirements.txt             # fastapi, uvicorn, errant, spacy
│   └── Dockerfile                   # Optional für lokalen Start
│
├── src/
│   ├── modules/grammar/             # Gekapseltes Grammatik-Modul der Haupt-App
│   │   ├── rules.json               # Fester Regelkatalog inkl. ERRANT-Tag-Mapping
│   │   ├── types.ts                 # Gemeinsame TypeScript-Interfaces
│   │   ├── db.ts                    # Zugriff auf SQLite / JSON (Profile + Error History)
│   │   ├── geminiAnalyzer.ts        # Schritt A: Minimal-Korrektur & Hit-Erkennung
│   │   ├── errantClient.ts          # Schritt B: HTTP-Client für errant-service (+ Fallback)
│   │   ├── tagMapper.ts             # Schritt C: ERRANT-Tags -> rules.json IDs
│   │   ├── scoringEngine.ts         # Schritt D: EWMA-Algorithmus & Status-Logik
│   │   ├── pipeline.ts              # Orchestrator: processTextSubmission(text, sourceId)
│   │   └── liveTools.ts             # Tool-Definitionen & Handler für Gemini Live-API
│   │
│   └── components/grammar/          # UI-Bausteine
│       ├── GrammarDashboardCard.tsx # Top-3-Baustellen + „Jetzt üben“-Button
│       └── MistakeHistoryModal.tsx  # Einsicht in gespeicherte Fehlersätze
```

---

## 3. Datenmodell

### A. Regelkatalog mit ERRANT-Mapping (`src/modules/grammar/rules.json`)
Jede Regel hat eine eindeutige ID und definiert, welche ERRANT-Tags als `miss` auf diese Regel abgebildet werden:

```json
[
  {
    "id": "WORD_ORDER_SPO_PT",
    "name": "Satzstellung (S-P-O-Place-Time)",
    "description": "Subjekt-Prädikat-Objekt gefolgt von Ort vor Zeit.",
    "errant_tags": ["R:WO"]
  },
  {
    "id": "NO_VERB_SPLIT",
    "name": "Verb-Objekt-Zusammenhalt",
    "description": "Verb und direktes Objekt dürfen nicht durch Adverbien getrennt werden.",
    "errant_tags": ["R:WO", "R:ADV"]
  },
  {
    "id": "FRONTED_TIME_COMMA",
    "name": "Zeitangabe am Satzanfang",
    "description": "Zeit vorne erfordert ein Komma und keine Inversion von Subjekt und Verb.",
    "errant_tags": ["M:PUNCT", "R:WO"]
  },
  {
    "id": "TENSE_CONSISTENCY",
    "name": "Zeitformen-Konsistenz",
    "description": "Korrekte Wahl und Beibehaltung der Zeitform (z. B. Simple Past vs. Present Perfect).",
    "errant_tags": ["R:VERB:TENSE", "R:VERB:FORM", "M:VERB:TENSE"]
  },
  {
    "id": "CONNECTOR_USAGE",
    "name": "Konnektoren & Satzverknüpfung",
    "description": "Korrekter grammatikalischer Anschluss nach Linking Words.",
    "errant_tags": ["R:CONJ", "M:CONJ", "U:CONJ"]
  }
]
```

### B. Nutzer-Fehlerprofil (`user_grammar_profile`)
Speichert den aggregierten Zustand pro Regel (in SQLite-Tabelle `grammar_profile` oder JSON):

```json
{
  "WORD_ORDER_SPO_PT": {
    "mastery_score": 0.42,
    "total_hits": 8,
    "total_misses": 11,
    "recent_streak": -2,
    "status": "critical",
    "last_tested": "2026-12-11T13:30:00Z"
  }
}
```

### C. Konkrete Fehlerhistorie (`error_history`)
**Wichtig für Gemini Live-API:** Speichert jeden einzelnen ausgewerteten Satz, damit die Live-API im Gespräch auf echte Beispiele aus der Vergangenheit zugreifen kann:

```json
{
  "id": "eval_20261211_001",
  "source_id": "mediation_clans_01",
  "source_type": "text_submission",
  "timestamp": "2026-12-11T13:30:00Z",
  "rule_id": "FRONTED_TIME_COMMA",
  "result": "miss",
  "original_sentence": "Yesterday went I to the station.",
  "corrected_sentence": "Yesterday, I went to the station.",
  "errant_tags": ["M:PUNCT", "R:WO"],
  "note": "Komma fehlt und Subjekt/Verb wurden invertiert."
}
```

---

## 4. Die hybride Analyse-Pipeline (`pipeline.ts`)

### Schritt A: Minimal-invasive Korrektur & Hit-Erkennung (`geminiAnalyzer.ts`)
Die Gemini API erhält den Text und die `rules.json` und liefert per **Structured Output** satzweise:
1. Den minimal korrigierten Satz (`corrected_sentence`).
2. Alle Regeln aus `rules.json`, die im Satz **korrekt angewendet** wurden (`hits`).

```json
{
  "sentences": [
    {
      "original": "Yesterday went I to the station.",
      "corrected": "Yesterday, I went to the station.",
      "hits": []
    },
    {
      "original": "Clans lived in the Highlands for centuries.",
      "corrected": "Clans lived in the Highlands for centuries.",
      "hits": ["WORD_ORDER_SPO_PT"]
    }
  ]
}
```

**Kritische Regel für den System-Prompt von Schritt A:**
> *"Korrigiere ausschließlich echte Grammatik-, Wortstellungs- und Zeichensetzungsfehler so minimal-invasiv wie möglich. Nimm KEINE stilistischen Umschreibungen oder Synonym-Ersetzungen vor, da der Output automatisch mit ERRANT verglichen wird. Markiere eine Regel nur dann als `hit`, wenn die grammatikalische Struktur im Satz tatsächlich vorkommt und korrekt umgesetzt wurde."*

### Schritt B: Eigenständiger ERRANT-Microservice (`errant-service/main.py`)
Kleiner FastAPI-Service, der lokal (z. B. auf `http://localhost:8001`) läuft.

```python
from fastapi import FastAPI
from pydantic import BaseModel
import errant

app = FastAPI()
annotator = errant.load('en')

class SentencePair(BaseModel):
    original: str
    corrected: str

@app.post("/analyze")
def analyze_sentence(pair: SentencePair):
    orig = annotator.parse(pair.original)
    cor = annotator.parse(pair.corrected)
    edits = annotator.annotate(orig, cor)
    
    results = []
    for e in edits:
        results.append({
            "type": e.type,          # z.B. "R:WO", "R:VERB:TENSE", "M:PUNCT"
            "o_str": e.o_str,
            "c_str": e.c_str,
            "o_start": e.o_start,
            "o_end": e.o_end
        })
    return {"edits": results}
```

### Schritt C: Mapping & Zusammenführung (`tagMapper.ts`)
* Für jeden Satz mit `original !== corrected` ruft `errantClient.ts` den Endpunkt `POST /analyze` auf.
* `tagMapper.ts` ordnet die zurückgegebenen ERRANT-Tags den passenden `rule_id`s aus `rules.json` zu (z. B. `M:PUNCT` bei `o_start <= 2` → `FRONTED_TIME_COMMA`).
* **Graceful Fallback:** Falls der lokale ERRANT-Service beim Entwickeln oder unterwegs nicht erreichbar ist, fängt `errantClient.ts` den Verbindungsfehler sauber ab und lässt optional Gemini die `misses` direkt als Fallback klassifizieren, sodass die App niemals abstürzt.

### Schritt D: EWMA-Scoring-Engine (`scoringEngine.ts`)
Alle `hits` (aus Schritt A) und gemappten `misses` (aus Schritt B/C) werden chronologisch in die EWMA-Formel eingespeist:

* **Startwert:** `0.5`
* **Lernrate ($\alpha$):** `0.25`
  * Bei `hit`: $\text{Score}_{\text{neu}} = \text{Score}_{\text{alt}} + 0.25 \cdot (1 - \text{Score}_{\text{alt}})$
  * Bei `miss`: $\text{Score}_{\text{neu}} = \text{Score}_{\text{alt}} - 0.25 \cdot \text{Score}_{\text{alt}}$

**Status-Klassifizierung:**
* `untested`: `total_hits + total_misses < 3`
* `critical`: `mastery_score < 0.55`
* `unstable`: `0.55 <= mastery_score < 0.80`
* `mastered`: `mastery_score >= 0.80` und mindestens 5 Datenpunkte
* **Flüchtigkeitsfehler-Schutz:** Tritt ein `miss` bei Status `mastered` auf, wird er in der UI lediglich als *„Flüchtigkeitsfehler“* markiert und löst erst dann wieder einen Fokus-Drill aus, wenn der Score unter `0.80` fällt.

---

## 5. Kopplung an die Gemini Live-API (`liveTools.ts`)

### A. Dynamischer System-Prompt (Fokus-Drill)
Beim Start einer Live-Session wählt die App die Regel mit dem niedrigsten `mastery_score` (Status `critical` oder `unstable`) und injiziert sie in den System-Prompt:

> *"Du bist ein englischer Sprachcoach. Der Nutzer übt heute AUSSCHLIESSLICH die Regel `{rule.id}` ({rule.name}: {rule.description}). Ignoriere alle anderen kleinen Fehler. Gib dem Nutzer kurze deutsche Sätze oder Stichpunkte, die er laut auf Englisch formulieren muss. Wenn der Fokus-Punkt falsch ist, korrigiere nur diesen kurz und lass ihn den Satz wiederholen. Wenn der Nutzer nach früheren Fehlern oder Texten fragt, nutze deine bereitgestellten Tools."*

### B. Function Calling (Tools für Rückfragen zur Historie)
Damit Gemini Live im Gespräch Fragen wie *„Habe ich das im Clans-Text nicht auch schon falsch gemacht?“* beantworten kann, ohne alte Texte in den Prompt zu laden, werden diese drei Tools registriert:

```json
[
  {
    "name": "get_past_mistakes",
    "description": "Lädt die letzten konkreten Fehlersätze des Nutzers zu einer bestimmten Grammatikregel.",
    "parameters": {
      "type": "object",
      "properties": {
        "rule_id": { "type": "string", "description": "ID aus rules.json, z.B. FRONTED_TIME_COMMA" },
        "limit": { "type": "integer", "description": "Maximale Anzahl Beispiele (Standard: 5)" }
      },
      "required": ["rule_id"]
    }
  },
  {
    "name": "search_error_history",
    "description": "Durchsucht frühere Sätze und Text-IDs nach einem Stichwort oder Thema (z.B. 'Clans', 'yesterday').",
    "parameters": {
      "type": "object",
      "properties": {
        "keyword": { "type": "string" }
      },
      "required": ["keyword"]
    }
  },
  {
    "name": "get_rule_status",
    "description": "Gibt den aktuellen mastery_score, Status und die Trefferquote einer Grammatikregel zurück.",
    "parameters": {
      "type": "object",
      "properties": {
        "rule_id": { "type": "string" }
      },
      "required": ["rule_id"]
    }
  }
]
```

---

## 6. Saubere Integrationspunkte in die App („Kleine Ästchen“)
Damit das Modul sauber in die bestehende App einrastet, braucht es genau vier kleine Andockstellen:

1. **Text-Editor / Abgabe-Button (`onSubmitText`):**
   * Ruft asynchron `processTextSubmission(text, sourceId)` im Hintergrund auf (non-blocking, mit kleinem Lade-Indikator „Grammatik-Profil wird aktualisiert…“).
2. **Dashboard-Widget (`GrammarDashboardCard`):**
   * Liest ausschließlich `user_grammar_profile`, zeigt die Top-3-Baustellen (farblich nach `critical`/`unstable`/`mastered`) und bietet pro Regel einen Button **„Live-Drill starten“**.
3. **Live-Session-Start (`onStartLiveSession`):**
   * Holt über `getFocusRule()` die schwächste Regel, baut den System-Prompt zusammen und registriert die drei Tool-Handler aus `liveTools.ts` am Live-API-Client.
4. **Live-Session-Ende (`onEndLiveSession`):**
   * Extrahiert nur die **Nutzer-Äußerungen** aus dem Session-Transkript (nicht die Coach-Antworten) und schickt sie automatisch an `processTextSubmission(userTranscript, sessionId)`.

---

## 7. Schritt-für-Schritt-Umsetzungsplan für Antigravity

Beauftrage diese sechs Pakete nacheinander in Antigravity:

1. **Paket 1 – ERRANT-Microservice:** Erstelle `errant-service/` mit `main.py`, `requirements.txt` und prüfe `POST /analyze` lokal mit einem Beispielsatz (`Yesterday went I to the station.`).
2. **Paket 2 – Datenbasis & Types:** Erstelle `src/modules/grammar/rules.json`, `types.ts` und `db.ts` (SQLite oder JSON-Store) für `user_grammar_profile` und `error_history`.
3. **Paket 3 – Analyse-Pipeline:** Implementiere `geminiAnalyzer.ts` (Structured Output mit Minimal-Korrektur-Prompt), `errantClient.ts` (inkl. Fallback), `tagMapper.ts` und den Orchestrator `pipeline.ts`.
4. **Paket 4 – Scoring-Engine:** Implementiere `scoringEngine.ts` (EWMA-Formel, Status-Logik, Flüchtigkeitsfehler-Erkennung) und hänge sie ans Ende von `pipeline.ts`.
5. **Paket 5 – Live-API-Integration:** Implementiere `liveTools.ts` (Tool-Schemas + Datenbank-Abfragen) und verbinde `onStartLiveSession` (Fokus-Prompt) sowie `onEndLiveSession` (Transkript-Analyse).
6. **Paket 6 – UI-Andockstellen:** Baue `GrammarDashboardCard.tsx` für die Top-3-Baustellen und verbinde den Text-Editor-Submit mit `processTextSubmission`.
7. 