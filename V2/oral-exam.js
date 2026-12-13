/**
 * oral-exam.js — Mündliche Abitur-Prüfungssimulation (Baustein 3, rein additiv).
 *
 * Startet eine realistische 15-Minuten-Prüfung über die bestehende Gemini-Live-
 * Pipeline (`ux-assistant.js`) mit einem strengen Prüfungsvorsitzenden-Systemprompt
 * und bewertet das Transkript anschließend auf der bayerischen 0–15-Notenpunkt-
 * Skala (getrennt nach Inhalt und Sprache/Ausdruck).
 *
 * Persistenz ausschließlich über den NEUEN localStorage-Key `vocabeln_oral_exam_v1`.
 * Kein DOM/Netzwerk im Kernmodul; UI nur über native `document.createElement`-Hilfen
 * ohne ungeprüfte Userdaten via innerHTML.
 */

export const ORAL_EXAM_STORAGE_KEY = 'vocabeln_oral_exam_v1';
export const ORAL_EXAM_DURATION_MIN = 15;
export const ORAL_EXAM_DURATION_SEC = ORAL_EXAM_DURATION_MIN * 60;

/** Bayerische 0–15-Notenpunkt-Tabelle (identisch zu `abitur.calcNotenpunkte`). */
export function notenpunkteFromPercent(pct) {
  const p = Number(pct);
  if (!Number.isFinite(p)) return 0;
  if (p >= 95) return 15;
  if (p >= 90) return 14;
  if (p >= 85) return 13;
  if (p >= 80) return 12;
  if (p >= 75) return 11;
  if (p >= 70) return 10;
  if (p >= 65) return 9;
  if (p >= 60) return 8;
  if (p >= 55) return 7;
  if (p >= 50) return 6;
  if (p >= 45) return 5;
  if (p >= 40) return 4;
  if (p >= 33) return 3;
  if (p >= 27) return 2;
  if (p >= 20) return 1;
  return 0;
}

export function formatOralExamClock(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function buildOralExamPrompt({ language = 'en' } = {}) {
  const langLabel = language === 'fr' ? 'Französisch' : 'Englisch';
  return [
    'Role: Du bist der Prüfungsvorsitzende einer bayerischen G9-Abitur-Prüfung (mündlich).',
    `Prüfungssprache: ${langLabel}.`,
    'Ablauf der 15-Minuten-Prüfung:',
    '1. Phase (ca. 5 Minuten): Gib ein kurzes, konkretes Impulsthema (Zitat/Bild/Frage) und bitte um einen zusammenhängenden Monolog. Unterbrich nicht, außer bei völligem Schweigen.',
    '2. Phase (ca. 10 Minuten): Führe ein freies Prüfungsgespräch mit kritischen Nachfragen. Fordere Begründungen, Beispiele, Gegenargumente und eine persönliche Stellungnahme ein.',
    'Verhalte dich sachlich, höflich und fordernd. Gib KEINE Zwischennoten und KEINE Lobhudelei. Verabschiede dich am Ende knapp; die Bewertung erfolgt separat.',
    `Sprich ausschließlich ${langLabel}.`,
  ].join('\n');
}

function localGrade(transcript, durationSec) {
  const words = String(transcript || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const minutes = Math.max(0.5, (durationSec || 0) / 60);
  const wpm = words / minutes;
  const np = notenpunkteFromPercent(Math.round((wpm / 90) * 100));
  return {
    inhalt_np: np,
    sprache_np: np,
    gesamt_np: np,
    feedback: `Offline-Auswertung (${words} Wörter / ${minutes.toFixed(1)} Min ≈ ${wpm.toFixed(0)} Wörter pro Minute). Für echte Notenpunkte bitte Gemini-Key hinterlegen.`,
    verbesserungen: [],
  };
}

export function createOralExamController({ uxAssistant, routeStructuredJson, getSettings, getExamLanguage, showToast }) {
  const EXAM_SEC = ORAL_EXAM_DURATION_SEC;
  let timerId = null;
  let remainingSec = EXAM_SEC;
  let running = false;
  let lastResult = null;
  let stageEl = null;

  function storage() {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      return null;
    }
  }

  function loadResult() {
    try {
      const raw = storage()?.getItem(ORAL_EXAM_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function persistResult(result) {
    try {
      storage()?.setItem(ORAL_EXAM_STORAGE_KEY, JSON.stringify(result));
    } catch {
      /* Quota/private: ignorieren */
    }
  }

  function clearTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function resolveLanguage() {
    try {
      const lang = typeof getExamLanguage === 'function' ? getExamLanguage() : 'en';
      return String(lang || 'en').toLowerCase() === 'fr' ? 'fr' : 'en';
    } catch {
      return 'en';
    }
  }

  async function gradeTranscript(transcript, durationMs) {
    const durationSec = Math.max(1, Math.round((durationMs || 0) / 1000));
    const fb = localGrade(transcript, durationSec);
    const sysPrompt = [
      'Role: Bayerischer G9-Abitur-Prüfer für die mündliche Prüfung.',
      'Bewerte die transkribierte Prüfungsleistung streng auf der 0–15-Notenpunkt-Skala.',
      'Bewerte getrennt: (a) Inhalt — Gedankenführung, Argumente, Beispiele, Tiefe; (b) Sprache/Ausdruck — Flüssigkeit, Grammatik, Wortschatz, Register.',
      'Gesamtpunktzahl = kaufmännisch gerundeter Mittelwert.',
      'Return STRICT JSON: {"inhalt_np":0-15,"sprache_np":0-15,"gesamt_np":0-15,"feedback":"kurze ehrliche Begründung inkl. konkreter Verbesserung","verbesserungen":["1 konkreter nächster Schritt"]}',
    ].join('\n');
    const userPrompt = `Transkript des Prüflings:\n${transcript}\n\nDauer: ${durationSec} Sekunden.`;

    let grade = fb;
    try {
      const res = await routeStructuredJson(sysPrompt, userPrompt, getSettings?.() || {}, () => fb);
      const d = res?.data;
      if (d && typeof d === 'object') {
        const clamp = (v) => Math.max(0, Math.min(15, Math.round(Number(v))));
        const num = (v, def) => (Number.isFinite(Number(v)) ? clamp(v) : def);
        grade = {
          inhalt_np: num(d.inhalt_np, fb.inhalt_np),
          sprache_np: num(d.sprache_np, fb.sprache_np),
          gesamt_np: num(d.gesamt_np, fb.gesamt_np),
          feedback: typeof d.feedback === 'string' && d.feedback.trim() ? d.feedback : fb.feedback,
          verbesserungen: Array.isArray(d.verbesserungen) && d.verbesserungen.length ? d.verbesserungen : fb.verbesserungen,
        };
      }
    } catch {
      /* fb bleibt */
    }
    grade.datum = new Date().toISOString();
    grade.dauer_min = Math.round(durationSec / 60);
    lastResult = grade;
    persistResult(grade);
    showToast?.(`Mündliche Prüfung bewertet: ${grade.gesamt_np} NP (Inhalt ${grade.inhalt_np} / Sprache ${grade.sprache_np})`);
    render();
  }


  function start() {
    if (running) return;
    if (!uxAssistant?.startFocusedLiveDrill) {
      showToast?.('Live-Prüfung nicht verfügbar (Gemini Live fehlt).');
      return;
    }
    remainingSec = EXAM_SEC;
    running = true;
    const prompt = buildOralExamPrompt({ language: resolveLanguage() });
    uxAssistant.startFocusedLiveDrill({
      systemText: prompt,
      onEnd: ({ transcript, durationMs }) => {
        running = false;
        clearTimer();
        if (transcript && String(transcript).trim()) {
          gradeTranscript(transcript, durationMs);
        } else {
          showToast?.('Keine Antwort transkribiert — Prüfung ohne Bewertung beendet.');
          render();
        }
      },
    });
    timerId = setInterval(() => {
      remainingSec -= 1;
      const clockEl = stageEl?.querySelector('#oral-exam-clock');
      if (clockEl) clockEl.textContent = formatOralExamClock(remainingSec);
      if (remainingSec <= 0) {
        clearTimer();
        running = false;
        showToast?.('15 Minuten vorbei — Prüfung wird beendet und bewertet.');
        try {
          uxAssistant.stopGeminiLiveSession?.();
        } catch {
          /* ignore */
        }
      }
    }, 1000);
    showToast?.('Mündliche Prüfungssimulation gestartet — viel Erfolg!');
    render();
  }

  function stop() {
    if (!running) return;
    running = false;
    clearTimer();
    try {
      uxAssistant.stopGeminiLiveSession?.();
    } catch {
      /* ignore */
    }
    render();
  }

  function render(targetEl) {
    if (targetEl) stageEl = targetEl;
    if (!stageEl) return;
    const result = lastResult || loadResult();

    const card = document.createElement('section');
    card.className = 'card panel oral-exam-card';
    card.setAttribute('aria-label', 'Mündliche Prüfungssimulation');

    const head = document.createElement('div');
    head.className = 'panel-header';
    const headLeft = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = 'Mündliche Prüfungssimulation';
    const sub = document.createElement('p');
    sub.className = 'muted';
    sub.textContent = '15 Minuten · Gemini Live als Prüfungsvorsitz · anschließend 0–15 Notenpunkte';
    headLeft.appendChild(title);
    headLeft.appendChild(sub);
    head.appendChild(headLeft);

    const clock = document.createElement('div');
    clock.className = 'oral-exam-clock';
    clock.id = 'oral-exam-clock';
    clock.textContent = formatOralExamClock(running ? remainingSec : EXAM_SEC);
    head.appendChild(clock);
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'oral-exam-body';

    const status = document.createElement('p');
    status.className = 'muted';
    status.textContent = running
      ? 'Prüfung läuft — sprich frei. Beende sie über den Stopp-Button im Live-Chat oder hier.'
      : 'Starte eine realistische mündliche Prüfung mit kritischen Nachfragen.';
    body.appendChild(status);

    const actions = document.createElement('div');
    actions.className = 'btn-row';
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    if (!running) {
      actionBtn.className = 'btn btn-primary';
      actionBtn.textContent = 'Prüfung starten (15 Min.)';
      actionBtn.addEventListener('click', start);
    } else {
      actionBtn.className = 'btn btn-danger-soft';
      actionBtn.textContent = 'Beenden & bewerten (0–15 NP)';
      actionBtn.addEventListener('click', stop);
    }
    actions.appendChild(actionBtn);
    body.appendChild(actions);

    if (result && result.gesamt_np != null) {
      const resWrap = document.createElement('div');
      resWrap.className = 'oral-exam-result';

      const npLine = document.createElement('div');
      npLine.className = 'oral-exam-np';
      npLine.textContent = `${result.gesamt_np} Notenpunkte`;
      resWrap.appendChild(npLine);

      const parts = document.createElement('div');
      parts.className = 'muted';
      parts.textContent = `Inhalt: ${result.inhalt_np} · Sprache/Ausdruck: ${result.sprache_np} · Dauer: ${result.dauer_min ?? '–'} Min`;
      resWrap.appendChild(parts);

      if (result.feedback) {
        const fbEl = document.createElement('p');
        fbEl.className = 'oral-exam-feedback';
        fbEl.textContent = result.feedback;
        resWrap.appendChild(fbEl);
      }
      if (Array.isArray(result.verbesserungen) && result.verbesserungen.length) {
        const list = document.createElement('ul');
        list.className = 'oral-exam-improvements';
        for (const v of result.verbesserungen) {
          const li = document.createElement('li');
          li.textContent = v;
          list.appendChild(li);
        }
        resWrap.appendChild(list);
      }
      body.appendChild(resWrap);
    }

    card.appendChild(body);
    stageEl.replaceChildren(card);
  }

  return { render, start, stop };
}

