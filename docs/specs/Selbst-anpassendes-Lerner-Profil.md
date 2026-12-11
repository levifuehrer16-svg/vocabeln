# Das „Lebende Lerner-Profil“ (`learner_profile.json`)

Während das **Logbuch** nur rückblickend protokolliert (*„Am 11.12. 20 Vokabeln gelernt“*), ist das **Lerner-Profil** das **aktive Gedächtnis deiner App**. Es wird nach jeder Übung automatisch aktualisiert und vor jedem KI-Gespräch (Gemini Live / Text-Analyse) unsichtbar mitgegeben – damit sich die App wie ein echter Privatlehrer anfühlt, der dich monatelang kennt.

---

## 1. Was in dieser Datei steht (und sich laufend selbst anpasst)

```json
{
  "profil_meta": {
    "ziel": "Englisch Abitur-LK",
    "pruefungsdatum": "2027-04-28",
    "aktuelles_niveau_geschaetzt": "B2+",
    "wunsch_notenpunkte": 13,
    "aktueller_stand_notenpunkte": 10.5
  },
  "lern_rhythmus": {
    "beste_tageszeit": "19:00 - 21:00",
    "durchschnittliche_session_min": 14,
    "abbruch_schwelle_min": 22,
    "reaktion_auf_druck": "braucht kurze Etappen und ehrliches, direktes Feedback ohne Lobhudelei"
  },
  "sprache_und_stil": {
    "lieblings_themen": ["Technologie & KI", "Psychologie", "Gesellschaftskritik"],
    "typische_fuellwoerter": ["like", "basically", "very important"],
    "ziel_upgrades": ["crucial", "nevertheless", "it is widely argued that"],
    "aktive_grammatik_baustellen": ["FRONTED_TIME_COMMA", "IF_CLAUSE_TYPE_3"]
  },
  "ki_verhalten_regeln": [
    "Nicht babbeln oder lange loben – direkt auf den Punkt kommen.",
    "Beispiele und Diskussionsfragen bevorzugt aus Technologie & Psychologie wählen.",
    "Wenn der Nutzer müde wirkt (kurze Sätze, späte Uhrzeit), automatisch auf 5-Minuten-Sprint umschalten."
  ]
}
```

---

## 2. Wie sich die Datei von selbst anpasst (ohne dass du etwas pflegen musst)

1. **Nach jeder Vokabel- & Grammatik-Runde:**
   * Deine echten Scores (FSRS + EWMA aus dem Grammatik-Tracker) überschreiben automatisch `aktueller_stand_notenpunkte` und `aktive_grammatik_baustellen`.
   * Sobald du eine Regel 5-mal sicher beherrschst, fliegt sie raus – und die nächste Schwachstelle rückt nach.
2. **Nach jedem Gemini-Live-Gespräch:**
   * Die KI prüft am Ende kurz im Hintergrund: *„Welche Themen haben ihn heute richtig zum Reden gebracht? Welche Wörter nutzt er zu oft? War er heute ungeduldig oder im Flow?“* – und passt `lieblings_themen`, `typische_fuellwoerter` und `abbruch_schwelle_min` selbstständig an.
3. **Beim nächsten Start der App:**
   * Die App liest zuerst diese Datei und stellt sich sofort darauf ein: **passende Themen, deine ideale Etappenlänge (z. B. 14 Minuten statt 30) und genau dein Tonfall**.