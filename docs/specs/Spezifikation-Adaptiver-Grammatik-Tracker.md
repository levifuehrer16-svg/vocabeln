# Spezifikation: Adaptiver Grammatik-Tracker (FSRS-inspiriert)

## 1. Projektziel
Entwicklung eines Moduls für die eigene Englisch-Lern-App (Abitur-LK), das freie Texte und Transkripte aus der Gemini Live-API analysiert. Statt bei jedem Text unspezifisches Feedback zu geben, misst das System die **Stabilität einzelner Grammatikregeln über die Zeit**. Es unterscheidet zwischen echten Baustellen und bloßen Flüchtigkeitsfehlern und steuert darauf basierend gezielte Micro-Drills und Live-Nachhilfe-Sessions.

---

## 2. Architektur-Entscheidung: Fester Regelkatalog statt „freier Analyse“
Ein komplett freies LLM-Feedback („Sag mir, was falsch ist“) lässt sich nicht sauber auswerten, da das Modell Fehler jedes Mal anders benennt. 

**Die Lösung ist ein hybrider Ansatz:**
1. **Fester Regelkatalog:** Wir definieren eine feste Liste atomarer Grammatik-Regeln mit eindeutigen IDs.
2. **Strukturierte Auswertung (Hit & Miss):** Das LLM prüft einen Text **ausschließlich** gegen diese IDs und zählt nicht nur Fehler (`miss`), sondern auch Stellen, an denen eine Regel korrekt angewendet wurde (`hit`).
3. **Deterministisches Scoring:** Ein kleiner Algorithmus (kein schweres ML nötig) berechnet aus den historischen `hits` und `misses` die aktuelle Priorität jeder Regel.

---

## 3. Datenmodell

### A. Regelkatalog (`rules.json`)
Start mit den wichtigsten Satzbau- und Abitur-Baustellen (jederzeit erweiterbar):

```json
[
  {
    "id": "WORD_ORDER_SPO_PT",
    "name": "Satzstellung (S-P-O-Place-Time)",
    "description": "Subjekt-Prädikat-Objekt gefolgt von Ort vor Zeit."
  },
  {
    "id": "NO_VERB_SPLIT",
    "name": "Verb-Objekt-Zusammenhalt",
    "description": "Verb und direktes Objekt dürfen nicht durch Adverbien getrennt werden."
  },
  {
    "id": "FRONTED_TIME_COMMA",
    "name": "Zeitangabe am Satzanfang",
    "description": "Zeit vorne erfordert ein Komma und keine Inversion von Subjekt und Verb."
  },
  {
    "id": "TENSE_CONSISTENCY",
    "name": "Zeitformen-Konsistenz",
    "description": "Korrekte Wahl und Beibehaltung der Zeitform (z. B. Simple Past vs. Present Perfect)."
  },
  {
    "id": "CONNECTOR_USAGE",
    "name": "Konnektoren & Satzverknüpfung",
    "description": "Korrekter grammatikalischer Anschluss nach Linking Words."
  }
]
```

### B. Nutzer-Fehlerprofil (`user_grammar_profile.json`)
Speichert den aktuellen Zustand pro Regel:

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

---

## 4. Pipeline: Vom Text zum Fehlerprotokoll

### Schritt 1: LLM-Analyse (Structured Output)
Wenn ein neuer Text (oder ein Live-API-Transkript) eingereicht wird, analysiert das LLM den Text satzweise und gibt **ausschließlich** folgendes JSON-Format zurück:

```json
{
  "text_id": "mediation_clans_01",
  "evaluations": [
    {
      "sentence": "Yesterday went I to the station.",
      "rule_id": "FRONTED_TIME_COMMA",
      "result": "miss",
      "correction": "Yesterday, I went to the station.",
      "note": "Komma fehlt und Subjekt/Verb wurden invertiert."
    },
    {
      "sentence": "Clans lived in the Highlands for centuries.",
      "rule_id": "WORD_ORDER_SPO_PT",
      "result": "hit",
      "correction": null,
      "note": "Ort vor Zeit korrekt angewendet."
    }
  ]
}
```

**Wichtig für den System-Prompt des Analyzers:**
* Nur Sätze bewerten, in denen eine Regel aus dem Katalog tatsächlich relevant ist.
* Explizit sowohl `hit` als auch `miss` protokollieren – sonst weiß das System nicht, was bereits funktioniert.

---

## 5. Der Scoring-Algorithmus (Mini-FSRS für Grammatik)

Um Flüchtigkeitsfehler von echten Problemen zu trennen, wird der `mastery_score` (zwischen `0.0` und `1.0`) nach jedem `hit` oder `miss` über einen **exponentiell gewichteten gleitenden Durchschnitt (EWMA)** aktualisiert. Neuere Texte zählen dadurch stärker als alte.

* **Startwert:** `0.5`
* **Lernrate ($\alpha$):** `0.25` (bei `hit` steigt der Score Richtung `1.0`, bei `miss` fällt er Richtung `0.0`)
  * Bei `hit`: $\text{Score}_{\text{neu}} = \text{Score}_{\text{alt}} + 0.25 \cdot (1 - \text{Score}_{\text{alt}})$
  * Bei `miss`: $\text{Score}_{\text{neu}} = \text{Score}_{\text{alt}} - 0.25 \cdot \text{Score}_{\text{alt}}$

### Status-Klassifizierung
* **`untested`:** Weniger als 3 Datenpunkte (`total_hits + total_misses < 3`).
* **`critical` (Echte Baustelle):** `mastery_score < 0.55`.
* **`unstable` (Noch unsicher):** `mastery_score` zwischen `0.55` und `0.80`.
* **`mastered` (Sitzt stabil):** `mastery_score >= 0.80` und mindestens 5 Datenpunkte.
* **Flüchtigkeitsfehler-Erkennung:** Wenn ein `miss` bei einer Regel mit Status `mastered` auftritt, wird er im Feedback nur kurz als *„Flüchtigkeitsfehler“* markiert und löst noch keinen neuen Drill aus – erst bei wiederholten Fehlern fällt der Status zurück auf `unstable`.

---

## 6. Kopplung an die Gemini Live-API (Fokus-Drill)

Das Profil steuert die Live-Nachhilfestunde vollautomatisch, damit der Kopf nicht überlastet wird:

1. Die App wählt die **eine** Regel mit dem niedrigsten `mastery_score` (Status `critical` oder `unstable`).
2. Diese Regel wird dynamisch in den System-Prompt der Live-API injiziert:
   > *"Du bist ein englischer Sprachcoach. Der Nutzer übt heute AUSSCHLIESSLICH die Regel `WORD_ORDER_SPO_PT` (Subjekt-Prädikat-Objekt-Ort-Zeit). Ignoriere alle anderen kleinen Fehler. Gib dem Nutzer kurze deutsche Sätze oder Stichpunkte, die er laut auf Englisch formulieren muss. Wenn die Wortstellung falsch ist, korrigiere nur diesen Punkt kurz und lass ihn den Satz sofort wiederholen."*
3. Nach der Session wird das Transkript durch die Analyse-Pipeline (Abschnitt 4) geschickt, um den `mastery_score` direkt zu aktualisieren.

---

## 7. Umsetzungsplan für Antigravity (Schritt-für-Schritt)

Du kannst diese vier Arbeitspakete nacheinander in Antigravity beauftragen:

1. **Paket 1 – Datenbasis:** Erstelle `rules.json` und eine Speicherlogik (LocalStorage / SQLite / JSON) für das `user_grammar_profile`.
2. **Paket 2 – Text-Analyzer:** Baue eine Funktion `analyzeText(text, rules)`, die ein LLM mit Structured Output aufruft und das `evaluations`-JSON zurückgibt.
3. **Paket 3 – Scoring-Engine:** Implementiere die EWMA-Formel und die Status-Logik (`critical`, `unstable`, `mastered`), die das Profil nach jeder Analyse aktualisiert.
4. **Paket 4 – Dashboard & Live-Prompt:** Zeige im UI die Top-3-Baustellen an und generiere auf Knopfdruck den fokussierten System-Prompt für die Live-API-Session.