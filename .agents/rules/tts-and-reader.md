---
trigger: model_decision
description: "Anwenden bei Änderungen an ai-router.js, audio-engine.js, gemini-client.js, vocab-podcast.js, book-reader.js, anti-shelf-help.js, TTS-Fallbacks, PDF/LaTeX-Reader oder IndexedDB-Audio-Caching."
---

# TTS-, Audio-Cache-, Reader- & Podcast-Regeln (`V2/`)

## 1. TTS-Modell-Modernisierung & Chirp 3 HD Plaintext-Regel
- Auslaufende Preview-IDs (`gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts`, `gemini-3.1-flash-tts-preview`) niemals als primäre Standardmodelle verwenden.
- **Primäre Gemini-TTS-Modelle:** `gemini-3.8-flash-tts` → `gemini-3.8-flash-lite-tts` (mit `decodeGeminiAudioBlob()` gegen `RIFF`-Doppel-Wrapping).
- **Google Cloud TTS Chirp 3 HD (Fenrir & weitere):** Unterstütze `de-DE-Chirp3-HD-Fenrir`, `fr-FR-Chirp3-HD-Fenrir`, `en-US-Chirp3-HD-Fenrir`, `en-GB-Chirp3-HD-Fenrir` (und analog `Kore`, `Puck`, `Aoede`, `Charon`, `Sadaltager`).
  - **KRITISCH:** An Chirp 3 HD immer **reinen Plaintext (`input: { text }`, kein `<speak>`/SSML)** senden, da SSML bei Chirp 3 HD zu API-Ablehnungen führen kann! Vor dem Versand alle SSML-Tags strikt strippen.
- **Kaskaden-Reihenfolge (`audio-engine.js`):**
  1. Lokaler IndexedDB-Cache (`vocabeln_audio_cache_v1` / `audio_blobs`, fest gekoppelt an `lessonId` + `blockId` [PDF-Seite / LaTeX-Block] + `voice` + `lang` + Text-Hash)
  2. Google Cloud TTS Chirp 3 HD / Gemini 3.8 Flash TTS
  3. Google Cloud TTS `Neural2` → `WaveNet` → `Standard` (bei `HTTP 429/402/503`)
  4. ElevenLabs (`eleven_multilingual_v2`) / OpenAI (`gpt-4o-mini-tts` → `tts-1`), sofern Keys gesetzt
  5. Kostenlose Native `AndroidTTS` / Browser-`Natural`-Stimmen
- Längere ungespeicherte Passagen satzweise vorladen/streamen und mit exponentiellem Backoff absichern.

## 2. Buch-Reader (`book-reader.js`)
- JSON-Import/Export muss bestehende Lektionen (auch alte bildbasierte) verlustfrei mit PDF-Seiten oder LaTeX-Quellen verknüpfen können, ohne Lernstände zu überschreiben.
- Pro Seite maximal **3 bis 5** hochrelevante, noch nicht beherrschte Wörter automatisch dezent gepunktet unterstreichen (manuell ergänzte Long-Press-Wörter bleiben immer sichtbar).
- **Long-Press (`~400ms`, Touch & Maus):** Ohne Text-Selection-Konflikt (`contextmenu` & OS-Callout auf `.br-word` unterdrücken) unterstreichen, kontextbezogene Übersetzung + Beispielsatz generieren, kompaktes Flashcard-Popover öffnen und speichern; Klick außerhalb schließt das Popover.

## 3. Podcast (`vocab-podcast.js`)
- Je Abschnitt klare Stichpunkte + exakt **3 kompakte Quizfragen** direkt darunter.
- Aktuelle Sprechzeile rahmenlos im ruhigen Spotify-Lyrics-Stil hervorheben (`font-weight: 600/700`, sanfter Kontrastfokus).
- Bei manuellem Scrollen sofort Auto-Scroll pausieren und schwebenden Button **`Zur Sprechstelle`** einblenden.
