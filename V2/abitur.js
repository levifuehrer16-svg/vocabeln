import { routeTTS, stopAllAudio } from './ai-router.js';
import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';

const ABITUR_STORAGE_KEY = 'oxford5000_abitur_progress_v1';

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getDefaultTargetDate() {
  // Ende November 12. Klasse → Ziel: Start der 13. Klasse (01.09. im Folgejahr)
  const now = new Date();
  const targetYear = now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear();
  return `${targetYear}-09-01`;
}

function daysUntil(isoDate) {
  const today = new Date(`${getTodayIso()}T00:00:00`);
  const target = new Date(`${isoDate || getDefaultTargetDate()}T00:00:00`);
  if (Number.isNaN(target.getTime())) return 180;
  return Math.max(1, Math.ceil((target - today) / 86400000));
}

function calcNotenpunkte(earned, max) {
  if (!max) return 0;
  const pct = (earned / max) * 100;
  if (pct >= 95) return 15;
  if (pct >= 90) return 14;
  if (pct >= 85) return 13;
  if (pct >= 80) return 12;
  if (pct >= 75) return 11;
  if (pct >= 70) return 10;
  if (pct >= 65) return 9;
  if (pct >= 60) return 8;
  if (pct >= 55) return 7;
  if (pct >= 50) return 6;
  if (pct >= 45) return 5;
  if (pct >= 40) return 4;
  if (pct >= 33) return 3;
  if (pct >= 27) return 2;
  if (pct >= 20) return 1;
  return 0;
}

function countWords(text = '') {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function formatGlossaryText(str = '', vocabLookup = null) {
  if (!vocabLookup) return escapeHtml(str);
  return str
    .split(/\s+/)
    .map((tok) => {
      const m = tok.match(/^([^A-Za-z]*)([A-Za-z'-]+)([^A-Za-z]*)$/);
      if (!m) return escapeHtml(tok);
      const [, pre, core, post] = m;
      const hit = vocabLookup.get(core.toLowerCase());
      if (!hit) return escapeHtml(tok);
      return `${escapeHtml(pre)}<button type="button" class="abi-vocab-word" data-vid="${escapeHtml(
        hit.id
      )}" title="${escapeHtml(hit.level)} · Klick für Übersetzung &amp; Audio">${escapeHtml(
        core
      )}</button>${escapeHtml(post)}`;
    })
    .join(' ');
}

function renderGlossaryPopupHtml(gloss) {
  if (!gloss) return '';
  return `
    <div class="abi-glossary-pop">
      <div class="abi-glossary-top">
        <div>
          <span class="badge-level ${escapeHtml(gloss.level)}">${escapeHtml(gloss.level)}</span>
          <strong style="margin-left:0.35rem;">${escapeHtml(gloss.word)}</strong>
          ${gloss.phonetic ? `<span class="muted" style="margin-left:0.25rem;">${escapeHtml(gloss.phonetic)}</span>` : ''}
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary btn-sm" id="abi-gloss-speak" aria-label="Anhören"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg> Anhören</button>
          <button type="button" class="btn btn-primary btn-sm" id="abi-gloss-queue">Ins Tagesdeck</button>
          <button type="button" class="link-btn" id="abi-gloss-close">✕</button>
        </div>
      </div>
      <p style="margin:0.3rem 0 0;font-weight:700;color:var(--primary);">${escapeHtml(gloss.translation)}</p>
      <div style="margin-top:0.25rem;">${renderCrossMiniBadgeHtml(gloss.word, gloss.language === 'fr' ? 'fr' : 'en', { compact: true })}</div>
      ${
        gloss.mnemonic
          ? `<p class="muted" style="margin:0.2rem 0 0;font-size:0.78rem;">Merkhilfe: ${escapeHtml(gloss.mnemonic)}</p>`
          : ''
      }
    </div>
  `;
}

function renderLineNumberedParagraphs(paragraphs = [], vocabLookup = null) {
  let lineNum = 0;
  return paragraphs
    .map((p) => {
      const words = p.split(/\s+/);
      const lines = [];
      for (let i = 0; i < words.length; i += 11) {
        lineNum++;
        const sliceHtml = formatGlossaryText(words.slice(i, i + 11).join(' '), vocabLookup);
        const showNum = lineNum === 1 || lineNum % 5 === 0 ? String(lineNum) : '';
        lines.push(
          `<div class="abi-line"><span class="abi-lnum">${showNum}</span><span class="abi-ltxt">${sliceHtml}</span></div>`
        );
      }
      return `<div class="abi-para">${lines.join('')}</div>`;
    })
    .join('');
}

function loadSavedAbitur() {
  try {
    const raw = localStorage.getItem(ABITUR_STORAGE_KEY);
    if (!raw) {
      return {
        completed: {}, // { [taskId]: { np, earned, max, summary, completedDate, updatedAt } }
        answers: {},
        graded: {},
        mediationText: {},
        mediationEvaluated: {},
        plan: {
          targetDate: getDefaultTargetDate(),
          intensity: 'intensive', // 'intensive' (Vollgas) | 'balanced' | 'relaxed'
          focusLevels: ['B2', 'C1'],
        },
      };
    }
    const parsed = JSON.parse(raw);
    return {
      completed: parsed.completed || {},
      answers: parsed.answers || {},
      graded: parsed.graded || {},
      mediationText: parsed.mediationText || {},
      mediationEvaluated: parsed.mediationEvaluated || {},
      plan: {
        targetDate: parsed.plan?.targetDate || getDefaultTargetDate(),
        intensity: parsed.plan?.intensity || 'intensive',
        focusLevels: Array.isArray(parsed.plan?.focusLevels) ? parsed.plan.focusLevels : ['B2', 'C1'],
      },
    };
  } catch {
    return {
      completed: {},
      answers: {},
      graded: {},
      mediationText: {},
      mediationEvaluated: {},
      plan: {
        targetDate: getDefaultTargetDate(),
        intensity: 'intensive',
        focusLevels: ['B2', 'C1'],
      },
    };
  }
}

export function createAbiturController({
  getSettings,
  getVocabStats,
  getVocabLookup,
  queueVocabWord,
  applyStudyPlan,
  updateRouterStatus,
  showToast,
  onMediationText,
}) {
  let tasksData = null;
  let audioAbortToken = 0;
  let preReadTimer = null;

  const saved = loadSavedAbitur();

  const st = {
    mode: 'listening', // 'listening' | 'reading' | 'mediation'
    examStrict: true,
    selectedIndex: { listening: 0, reading: 0, mediation: 0 },
    playsUsed: {},
    isPlaying: false,
    playingSegmentIdx: -1,
    preReadRemaining: 0,
    showTranscript: {},
    showModelAnswer: {},
    activeGlossaryWord: null,
    completed: saved.completed,
    answers: saved.answers,
    graded: saved.graded,
    mediationText: saved.mediationText,
    mediationEvaluated: saved.mediationEvaluated,
    plan: saved.plan,
  };

  function reloadFromStorage() {
    const fresh = loadSavedAbitur();
    st.completed = fresh.completed;
    st.answers = fresh.answers;
    st.graded = fresh.graded;
    st.mediationText = fresh.mediationText;
    st.mediationEvaluated = fresh.mediationEvaluated;
    st.plan = fresh.plan;
  }

  function persist() {
    try {
      localStorage.setItem(
        ABITUR_STORAGE_KEY,
        JSON.stringify({
          completed: st.completed,
          answers: st.answers,
          graded: st.graded,
          mediationText: st.mediationText,
          mediationEvaluated: st.mediationEvaluated,
          plan: st.plan,
        })
      );
    } catch {
      // ignore storage quota
    }
  }

  async function ensureLoaded() {
    if (tasksData) return tasksData;
    const res = await fetch(`./abitur-tasks.json?v=${Date.now()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    tasksData = await res.json();
    return tasksData;
  }

  function stopListeningPlayback() {
    audioAbortToken++;
    st.isPlaying = false;
    st.playingSegmentIdx = -1;
    stopAllAudio();
    if (preReadTimer) {
      clearInterval(preReadTimer);
      preReadTimer = null;
      st.preReadRemaining = 0;
    }
  }

  async function startListeningRun(task) {
    const used = st.playsUsed[task.id] || 0;
    const maxPlays = task.maxPlays || 2;
    if (st.examStrict && used >= maxPlays) {
      showToast('Abitur-Prüfungsmodus: Beide Durchläufe (2/2) wurden bereits abgespielt.');
      return;
    }
    stopListeningPlayback();
    const token = ++audioAbortToken;
    st.playsUsed[task.id] = used + 1;
    st.isPlaying = true;
    st.playingSegmentIdx = 0;
    render();

    const settings = getSettings();
    const runNum = st.playsUsed[task.id];
    showToast(
      `Abitur-Hörtext: Durchlauf ${runNum}/${maxPlays} gestartet (${settings.speechLang || 'en-GB'})`
    );

    for (let i = 0; i < task.audioSegments.length; i++) {
      if (token !== audioAbortToken) return;
      st.playingSegmentIdx = i;
      updateAudioProgressDom(task);
      const res = await routeTTS(task.audioSegments[i], settings);
      updateRouterStatus(res.badge, res.stage, res.trace);
      if (token !== audioAbortToken) return;
      await new Promise((r) => setTimeout(r, 450));
    }

    if (token === audioAbortToken) {
      st.isPlaying = false;
      st.playingSegmentIdx = -1;
      render();
      showToast(
        runNum < maxPlays
          ? `Durchlauf ${runNum}/${maxPlays} beendet — kurz Antworten prüfen, dann 2. Durchlauf starten.`
          : `Beide Abitur-Durchläufe (${runNum}/${maxPlays}) abgeschlossen.`
      );
    }
  }

  function updateAudioProgressDom(task) {
    const el = document.getElementById('abi-playing-status');
    if (el) {
      el.textContent = `Läuft: Abschnitt ${st.playingSegmentIdx + 1} von ${task.audioSegments.length}`;
    }
    const bar = document.getElementById('abi-audio-bar-fill');
    if (bar) {
      const pct = Math.round(((st.playingSegmentIdx + 1) / task.audioSegments.length) * 100);
      bar.style.width = `${pct}%`;
    }
  }

  function startPreReadTimer(seconds) {
    stopListeningPlayback();
    st.preReadRemaining = seconds;
    render();
    preReadTimer = setInterval(() => {
      st.preReadRemaining--;
      const el = document.getElementById('abi-preread-badge');
      if (el) el.textContent = `Einlesezeit: ${st.preReadRemaining}s`;
      if (st.preReadRemaining <= 0) {
        clearInterval(preReadTimer);
        preReadTimer = null;
        render();
        showToast('Einlesezeit beendet — starte jetzt Durchlauf 1/2!');
      }
    }, 1000);
  }

  function gradeQuestionSet(taskId, questions) {
    let earned = 0;
    let max = 0;
    const details = {};

    for (const q of questions) {
      max += q.points;
      const ans = st.answers[q.id];
      if (q.type === 'mc') {
        const isCorrect = Number(ans) === q.correctIndex;
        const pts = isCorrect ? q.points : 0;
        earned += pts;
        details[q.id] = {
          pts,
          max: q.points,
          ok: isCorrect,
          feedback: isCorrect ? '✓ Richtig!' : `✗ Richtig wäre: ${q.options[q.correctIndex]}`,
        };
      } else {
        const txt = String(ans || '').toLowerCase();
        const matched = (q.keywords || []).filter((kw) => txt.includes(kw.toLowerCase()));
        const needed = q.minKeywords || 2;
        const ratio = Math.min(1, matched.length / needed);
        const pts = Math.round(q.points * ratio);
        earned += pts;
        details[q.id] = {
          pts,
          max: q.points,
          ok: pts >= Math.ceil(q.points * 0.6),
          feedback:
            matched.length > 0
              ? `Erkannte Schlüsselbegriffe (${matched.length}/${needed}): ${matched.join(', ')}`
              : 'Keine der erwarteten Schlüsselbegriffe erkannt — vergleiche mit der Musterlösung.',
        };
      }
    }

    const np = calcNotenpunkte(earned, max);
    st.graded[taskId] = { earned, max, np, details };
    st.completed[taskId] = {
      np,
      earned,
      max,
      summary: `${earned}/${max} BE · ${np} NP`,
      completedDate: getTodayIso(),
      updatedAt: Date.now(),
    };
    persist();
    render();
    showToast(`Im Katalog gespeichert: ${earned}/${max} BE (${np} Notenpunkte)`);
  }

  function evaluateMediation(task) {
    const text = (st.mediationText[task.id] || '').trim();
    const lower = text.toLowerCase();
    const wc = countWords(text);

    // Adaptiver Grammatik-Tracker (non-blocking, darf die Bewertung nie stören).
    if (text && typeof onMediationText === 'function') {
      try {
        void onMediationText(text, task.id);
      } catch {
        /* Grammatik-Tracking ist optional und wird still verworfen. */
      }
    }
    const items = task.checklist.map((item) => {
      const hit = item.keywords.some((kw) => lower.includes(kw.toLowerCase()));
      return { label: item.label, hit };
    });
    const hits = items.filter((x) => x.hit).length;
    const wcOk = wc >= 140 && wc <= 270;

    // Abitur-Sprachcheck: Konnektoren, Absätze & typische Denglisch-/False-Friend-Fallen
    const linkersList = [
      'however',
      'moreover',
      'furthermore',
      'in addition',
      'consequently',
      'therefore',
      'nevertheless',
      'although',
      'whereas',
      'while',
      'despite',
      'on the other hand',
      'meanwhile',
      'instead',
      'above all',
      'as a result',
    ];
    const usedLinkers = linkersList.filter((l) => lower.includes(l));
    const paragraphs = text ? text.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length : 0;
    const falseFriendTraps = [
      { re: /\bhandy\b/i, tip: '„handy“ heißt praktisch — für Mobiltelefon besser „smartphone / mobile phone“.' },
      { re: /\bbecome\b.*\b(ticket|help|money|job|grade|offer)\b/i, tip: 'Achtung: „become“ = werden (nicht bekommen → „get / receive“).' },
      { re: /\beventually\b/i, tip: 'Prüfe „eventually“ (= schließlich/letztlich, nicht „eventuell“ → „possibly / perhaps“).' },
      { re: /\bactual(ly)?\b/i, tip: 'Prüfe „actually“ (= eigentlich/tatsächlich, nicht „aktuell“ → „currently“).' },
    ];
    const warnings = falseFriendTraps.filter((t) => t.re.test(text)).map((t) => t.tip);

    const earned = hits * 2 + (wcOk ? 2 : wc >= 80 ? 1 : 0) + (usedLinkers.length >= 2 ? 1 : 0);
    const max = task.checklist.length * 2 + 3;
    const np = calcNotenpunkte(earned, max);
    st.mediationEvaluated[task.id] = {
      items,
      hits,
      total: task.checklist.length,
      wc,
      wcOk,
      usedLinkers,
      paragraphs,
      warnings,
      earned,
      max,
      np,
    };
    st.completed[task.id] = {
      np,
      earned,
      max,
      summary: `${hits}/${task.checklist.length} Aspekte · ${usedLinkers.length} Konnektoren · ${np} NP`,
      completedDate: getTodayIso(),
      updatedAt: Date.now(),
    };
    persist();
    render();
    showToast(`Mediation im Katalog gespeichert: ${hits}/${task.checklist.length} Aspekte · ${np} NP`);
  }

  function renderPlanManagerHtml(data) {
    const vStats = getVocabStats ? getVocabStats() : null;
    const daysLeft = daysUntil(st.plan.targetDate);
    const remainingUpper = vStats ? vStats.remainingB2C1 : 800;
    const remainingAll = vStats ? vStats.remainingAll : 2000;
    const reviewedToday = vStats ? vStats.reviewedToday : 0;
    const dailyTargetCurrent = vStats ? vStats.dailyLimit : 10;
    const triagedToday = vStats ? vStats.triagedToday : 0;

    // Empfohlenes Tagespensum: bei "Vollgas (Reinbuttern)" echte 25-50 Vokabeln/Tag, damit in 13. Klasse Ruhe ist!
    const minFloor = st.plan.intensity === 'intensive' ? 25 : st.plan.intensity === 'balanced' ? 15 : 10;
    const mult = st.plan.intensity === 'intensive' ? 1.85 : st.plan.intensity === 'balanced' ? 1.15 : 0.75;
    const baseDailyNeeded = Math.max(
      minFloor,
      Math.ceil((remainingUpper / Math.max(20, daysLeft * 0.6)) * mult)
    );
    const recVocabPerDay = Math.min(50, Math.max(minFloor, Math.round(baseDailyNeeded / 5) * 5));
    const recTriagePerDay = st.plan.intensity === 'intensive' ? 30 : st.plan.intensity === 'balanced' ? 15 : 10;

    const allTasks = [...data.listening, ...data.reading, ...data.mediation];
    const doneTotal = allTasks.filter((t) => Boolean(st.completed[t.id])).length;
    const today = getTodayIso();
    const abiDoneToday = Object.values(st.completed).some((c) => c?.completedDate === today);

    const vocabMissionDone = reviewedToday >= dailyTargetCurrent;
    const triageMissionDone = triagedToday >= 5;
    const daysToFinishUpper = Math.max(1, Math.ceil(remainingUpper / Math.max(1, recVocabPerDay)));

    return `
      <div class="card panel abi-planner-card">
        <div class="abi-planner-top">
          <div>
            <div class="btn-row" style="margin-bottom:0.35rem;">
              <span class="badge-level C1">Abitur-Lernplan (12. → 13. Klasse)</span>
              <span class="abi-topic-pill">Noch ${daysLeft} Tage bis Ziel</span>
              <span class="abi-topic-pill">Katalog: ${doneTotal}/${allTasks.length} bearbeitet</span>
            </div>
            <h2 style="margin:0;font-size:1.18rem;">Gezielt auf das Abitur vorbereiten</h2>
            <p class="muted" style="margin:0.2rem 0 0;">
              Offen auf Abitur-Niveau (B2/C1): <strong>${remainingUpper} Vokabeln</strong> (Gesamt offen: ${remainingAll}).
              Mit <strong>${recVocabPerDay} Vokabeln/Tag</strong> erreichst du dein B2/C1-Ziel in ca. <strong>${daysToFinishUpper} Tagen</strong>.
            </p>
          </div>
          <div class="abi-planner-controls">
            <label class="abi-inline-field">
              <span>Ziel (z. B. Start 13. Kl.)</span>
              <input type="date" id="abi-plan-date" value="${escapeHtml(st.plan.targetDate)}" />
            </label>
            <label class="abi-inline-field">
              <span>Tempo</span>
              <select id="abi-plan-intensity" class="select-sm">
                <option value="intensive" ${st.plan.intensity === 'intensive' ? 'selected' : ''}>Intensiv</option>
                <option value="balanced" ${st.plan.intensity === 'balanced' ? 'selected' : ''}>Solide</option>
                <option value="relaxed" ${st.plan.intensity === 'relaxed' ? 'selected' : ''}>Entspannt</option>
              </select>
            </label>
            <button type="button" class="btn btn-primary btn-sm" id="abi-apply-plan-btn">
              ${recVocabPerDay}/Tag (B2/C1) aktivieren
            </button>
          </div>
        </div>

        <div class="abi-daily-missions">
          <div class="abi-mission-pill ${vocabMissionDone ? 'done' : ''}">
            ${vocabMissionDone ? '✓ ' : ''}<strong>Vokabel-Pensum heute:</strong> ${reviewedToday} / ${dailyTargetCurrent} geübt
          </div>
          <div class="abi-mission-pill ${triageMissionDone ? 'done' : ''}">
            ${triageMissionDone ? '✓ ' : ''}<strong>Schnell-Sortierung:</strong> ${triagedToday} / ${recTriagePerDay} heute sortiert
          </div>
          <div class="abi-mission-pill ${abiDoneToday ? 'done' : ''}">
            ${abiDoneToday ? '✓ ' : ''}<strong>Abitur-Aufgabe heute:</strong> ${
              abiDoneToday ? 'Erledigt' : '1 Aufgabe im Katalog bearbeiten'
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderCatalogHtml(list, activeIdx, modeLabel) {
    const doneInMode = list.filter((t) => Boolean(st.completed[t.id])).length;
    return `
      <div class="card panel abi-catalog-card">
        <div class="abi-catalog-head">
          <div>
            <strong style="font-size:0.94rem;">${escapeHtml(modeLabel)}-Katalog (${doneInMode} / ${
              list.length
            } bearbeitet)</strong>
            <small class="muted" style="display:block;">Wähle einen Text aus — bereits bearbeitete Aufgaben mit Feedback sind grün markiert.</small>
          </div>
        </div>
        <div class="abi-catalog-grid">
          ${list
            .map((t, i) => {
              const done = st.completed[t.id];
              const isActive = i === activeIdx;
              return `
                <button
                  type="button"
                  class="abi-cat-card ${done ? 'completed' : ''} ${isActive ? 'active' : ''}"
                  data-cat-idx="${i}"
                >
                  <div class="abi-cat-top">
                    <span class="abi-cat-status ${done ? 'done' : ''}">
                      ${done ? `✓ Bearbeitet · ${done.np} NP` : 'Offen'}
                    </span>
                    <span class="abi-cat-num">#${i + 1}</span>
                  </div>
                  <strong class="abi-cat-title">${escapeHtml(t.title)}</strong>
                  <small class="abi-cat-topic">${escapeHtml(t.topic)}</small>
                  ${
                    done
                      ? `<div class="abi-cat-feedback">Feedback: ${escapeHtml(done.summary)}</div>`
                      : `<div class="abi-cat-feedback muted">${escapeHtml(t.durationHint || t.wordTarget || t.level)}</div>`
                  }
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderQuestionsHtml(taskId, questions) {
    const grading = st.graded[taskId];
    return questions
      .map((q) => {
        const val = st.answers[q.id];
        const res = grading?.details?.[q.id];
        return `
          <div class="abi-question ${res ? (res.ok ? 'is-ok' : 'is-wrong') : ''}">
            <div class="abi-q-head">
              <strong>${escapeHtml(q.prompt)}</strong>
              <span class="abi-pts-pill">${
                q.operator ? `${escapeHtml(q.operator)} · ` : ''
              }${q.points} BE</span>
            </div>
            ${
              q.type === 'mc'
                ? `<div class="abi-mc-options">
                     ${q.options
                       .map(
                         (opt, idx) => `
                           <label class="abi-mc-opt ${
                             grading && idx === q.correctIndex
                               ? 'correct-opt'
                               : grading && Number(val) === idx && idx !== q.correctIndex
                                 ? 'wrong-opt'
                                 : ''
                           }">
                             <input type="radio" name="q-${escapeHtml(q.id)}" value="${idx}" data-qid="${escapeHtml(
                           q.id
                         )}" ${String(val) === String(idx) ? 'checked' : ''} />
                             <span>${escapeHtml(opt)}</span>
                           </label>
                         `
                       )
                       .join('')}
                   </div>`
                : `<textarea
                     class="abi-short-input"
                     rows="3"
                     data-qid="${escapeHtml(q.id)}"
                     placeholder="Deine Antwort auf Englisch (Stichpunkte oder ganze Sätze)..."
                   >${escapeHtml(val || '')}</textarea>`
            }
            ${
              res
                ? `<div class="abi-feedback">
                     <div><strong>${res.pts}/${res.max} BE</strong> — ${escapeHtml(res.feedback)}</div>
                     ${
                       q.explanation
                         ? `<p class="muted" style="margin:0.25rem 0 0;">Begründung: ${escapeHtml(q.explanation)}</p>`
                         : ''
                     }
                     ${
                       q.modelAnswer
                         ? `<p class="muted" style="margin:0.25rem 0 0;"><strong>Musterlösung:</strong> ${escapeHtml(
                             q.modelAnswer
                           )}</p>`
                         : ''
                     }
                   </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');
  }

  function wirePlannerAndCatalog(container, modeKey, data) {
    container.querySelector('#abi-plan-date')?.addEventListener('change', (e) => {
      st.plan.targetDate = e.target.value || getDefaultTargetDate();
      persist();
      render();
    });
    container.querySelector('#abi-plan-intensity')?.addEventListener('change', (e) => {
      st.plan.intensity = e.target.value;
      persist();
      render();
    });
    container.querySelector('#abi-apply-plan-btn')?.addEventListener('click', () => {
      const vStats = getVocabStats ? getVocabStats() : null;
      const daysLeft = daysUntil(st.plan.targetDate);
      const remainingUpper = vStats ? vStats.remainingB2C1 : 800;
      const minFloor = st.plan.intensity === 'intensive' ? 25 : st.plan.intensity === 'balanced' ? 15 : 10;
      const mult = st.plan.intensity === 'intensive' ? 1.85 : st.plan.intensity === 'balanced' ? 1.15 : 0.75;
      const baseDailyNeeded = Math.max(
        minFloor,
        Math.ceil((remainingUpper / Math.max(20, daysLeft * 0.6)) * mult)
      );
      const recVocabPerDay = Math.min(50, Math.max(minFloor, Math.round(baseDailyNeeded / 5) * 5));
      if (applyStudyPlan) {
        applyStudyPlan({ dailyLimit: recVocabPerDay, levels: ['B2', 'C1'] });
      }
      render();
    });

    container.querySelectorAll('[data-cat-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopListeningPlayback();
        st.selectedIndex[modeKey] = Number(btn.dataset.catIdx) || 0;
        render();
      });
    });
  }

  function renderListening(container, data) {
    const list = data.listening;
    const idx = st.selectedIndex.listening % list.length;
    const task = list[idx];
    const used = st.playsUsed[task.id] || 0;
    const maxPlays = task.maxPlays || 2;
    const locked = st.examStrict && used >= maxPlays;
    const grading = st.graded[task.id];

    container.innerHTML = `
      ${renderPlanManagerHtml(data)}
      ${renderCatalogHtml(list, idx, 'Listening Comprehension')}
      <div class="card panel abi-sheet">
        <div class="abi-sheet-top">
          <div>
            <span class="badge-level C1">${escapeHtml(task.level)}</span>
            <span class="abi-topic-pill">${escapeHtml(task.topic)}</span>
            ${
              st.completed[task.id]
                ? `<span class="abi-cat-status done" style="margin-left:0.35rem;">Bearbeitet · ${st.completed[task.id].np} NP</span>`
                : ''
            }
            <h2 class="abi-title">${escapeHtml(task.title)}</h2>
            <p class="muted">${escapeHtml(task.instructions)}</p>
          </div>
          <div class="abi-switcher">
            <label class="abi-strict-toggle" title="Im Prüfungsmodus sind exakt 2 Durchläufe wie im Abitur erlaubt">
              <input type="checkbox" id="abi-strict-chk" ${st.examStrict ? 'checked' : ''} />
              <span>Abitur-Modus (max. 2× hören)</span>
            </label>
          </div>
        </div>

        <div class="abi-audio-console">
          <div class="abi-audio-top">
            <div>
              <strong id="abi-playing-status">${
                st.isPlaying
                  ? `Läuft: Abschnitt ${st.playingSegmentIdx + 1} von ${task.audioSegments.length}`
                  : locked
                    ? 'Beide Abitur-Durchläufe abgeschlossen (2/2)'
                    : `Bereit für Durchlauf ${used + 1} von ${maxPlays} (${escapeHtml(task.durationHint)})`
              }</strong>
              <div class="abi-play-dots">
                <span class="play-dot ${used >= 1 ? 'used' : ''}">1. Durchlauf ${used >= 1 ? '✓' : ''}</span>
                <span class="play-dot ${used >= 2 ? 'used' : ''}">2. Durchlauf ${used >= 2 ? '✓' : ''}</span>
                ${
                  st.preReadRemaining > 0
                    ? `<span class="play-dot active-timer" id="abi-preread-badge">Einlesezeit: ${st.preReadRemaining}s</span>`
                    : ''
                }
              </div>
            </div>
            <div class="btn-row">
              ${
                used === 0 && !st.isPlaying && st.preReadRemaining === 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="abi-preread-btn">${task.preReadSeconds}s Einlesezeit</button>`
                  : ''
              }
              ${
                st.isPlaying
                  ? `<button type="button" class="btn btn-danger-soft btn-sm" id="abi-stop-audio-btn">Stoppen</button>`
                  : `<button type="button" class="btn btn-primary btn-sm" id="abi-play-btn" ${
                      locked ? 'disabled' : ''
                    }>${used === 0 ? '▶ 1. Durchlauf starten' : `▶ ${used + 1}. Durchlauf starten`}</button>`
              }
              <button type="button" class="btn btn-secondary btn-sm" id="abi-reset-plays-btn">↺ Neu starten</button>
            </div>
          </div>
          <div class="progress-track mt-8">
            <div class="progress-fill" id="abi-audio-bar-fill" style="width:${
              st.isPlaying
                ? Math.round(((st.playingSegmentIdx + 1) / task.audioSegments.length) * 100)
                : used > 0
                  ? 100
                  : 0
            }%"></div>
          </div>
        </div>

        <div class="abi-questions-wrap">
          ${renderQuestionsHtml(task.id, task.questions)}
        </div>

        <div class="abi-footer-bar">
          <div class="btn-row">
            <button type="button" class="btn btn-dark" id="abi-grade-btn">✓ Abgeben &amp; bewerten (0–15 NP)</button>
            <button type="button" class="btn btn-secondary btn-sm" id="abi-toggle-transcript-btn">
              ${st.showTranscript[task.id] ? 'Transkript verbergen' : 'Transkript anzeigen'}
            </button>
          </div>
          ${
            grading
              ? `<div class="abi-score-badge">Ergebnis: <strong>${grading.earned} / ${grading.max} BE</strong> · <strong>${grading.np} Notenpunkte</strong></div>`
              : ''
          }
        </div>

        ${
          st.showTranscript[task.id]
            ? `<div class="abi-transcript-box">
                 <h3>Englisches Hörtext-Transkript · Unterstrichene B2/C1-Wörter anklickbar</h3>
                 ${renderGlossaryPopupHtml(st.activeGlossaryWord)}
                 ${task.audioSegments
                   .map((s) => `<p>${formatGlossaryText(s, getVocabLookup ? getVocabLookup() : null)}</p>`)
                   .join('')}
               </div>`
            : ''
        }
      </div>
    `;

    wirePlannerAndCatalog(container, 'listening', data);
    bindGlossaryEvents(container);
    container.querySelector('#abi-strict-chk')?.addEventListener('change', (e) => {
      st.examStrict = e.target.checked;
      render();
    });
    container.querySelector('#abi-preread-btn')?.addEventListener('click', () => {
      startPreReadTimer(task.preReadSeconds || 90);
    });
    container.querySelector('#abi-play-btn')?.addEventListener('click', () => startListeningRun(task));
    container.querySelector('#abi-stop-audio-btn')?.addEventListener('click', () => {
      stopListeningPlayback();
      render();
    });
    container.querySelector('#abi-reset-plays-btn')?.addEventListener('click', () => {
      stopListeningPlayback();
      st.playsUsed[task.id] = 0;
      delete st.graded[task.id];
      delete st.completed[task.id];
      for (const q of task.questions) delete st.answers[q.id];
      persist();
      render();
      showToast('↺ Hörverstehen-Aufgabe zurückgesetzt');
    });
    container.querySelector('#abi-toggle-transcript-btn')?.addEventListener('click', () => {
      st.showTranscript[task.id] = !st.showTranscript[task.id];
      render();
    });
    container.querySelector('#abi-grade-btn')?.addEventListener('click', () => {
      gradeQuestionSet(task.id, task.questions);
    });
    bindAnswerInputs(container);
  }

  function renderReading(container, data) {
    const list = data.reading;
    const idx = st.selectedIndex.reading % list.length;
    const task = list[idx];
    const grading = st.graded[task.id];
    const vocabLookup = getVocabLookup ? getVocabLookup() : null;
    const gloss = st.activeGlossaryWord;

    container.innerHTML = `
      ${renderPlanManagerHtml(data)}
      ${renderCatalogHtml(list, idx, 'Reading Comprehension')}
      <div class="card panel abi-sheet">
        <div class="abi-sheet-top">
          <div>
            <span class="badge-level C1">${escapeHtml(task.level)}</span>
            <span class="abi-topic-pill">${escapeHtml(task.topic)}</span>
            ${
              st.completed[task.id]
                ? `<span class="abi-cat-status done" style="margin-left:0.35rem;">Bearbeitet · ${st.completed[task.id].np} NP</span>`
                : ''
            }
            <h2 class="abi-title">${escapeHtml(task.title)}</h2>
            <p class="muted">${escapeHtml(task.source)}</p>
          </div>
          <div class="abi-switcher">
            <button type="button" class="btn btn-secondary btn-sm" id="abi-read-aloud-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg> Artikel vorlesen (EN)</button>
          </div>
        </div>

        <div class="abi-split-grid">
          <article class="abi-article-box" aria-label="Abitur-Lesetext mit Zeilennummern">
            <div class="abi-article-label">Abitur-Textvorlage · Unterstrichene B2/C1-Wörter anklickbar</div>
            ${renderGlossaryPopupHtml(gloss)}
            ${renderLineNumberedParagraphs(task.paragraphs, vocabLookup)}
          </article>

          <div class="abi-tasks-col">
            ${renderQuestionsHtml(task.id, task.tasks)}
            <div class="abi-footer-bar">
              <button type="button" class="btn btn-dark" id="abi-grade-btn">✓ Aufgaben auswerten (0–15 NP)</button>
              <button type="button" class="btn btn-secondary btn-sm" id="abi-reset-read-btn">↺ Zurücksetzen</button>
            </div>
            ${
              grading
                ? `<div class="abi-score-badge mt-8">Ergebnis: <strong>${grading.earned} / ${grading.max} BE</strong> · <strong>${grading.np} Notenpunkte</strong></div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    wirePlannerAndCatalog(container, 'reading', data);
    bindGlossaryEvents(container);
    container.querySelector('#abi-read-aloud-btn')?.addEventListener('click', async () => {
      const settings = getSettings();
      showToast(`Lese Absatz 1 auf Englisch vor (${settings.speechLang || 'en-GB'})…`);
      const res = await routeTTS(task.paragraphs[0], settings);
      updateRouterStatus(res.badge, res.stage, res.trace);
    });
    container.querySelector('#abi-grade-btn')?.addEventListener('click', () => {
      gradeQuestionSet(task.id, task.tasks);
    });
    container.querySelector('#abi-reset-read-btn')?.addEventListener('click', () => {
      delete st.graded[task.id];
      delete st.completed[task.id];
      for (const q of task.tasks) delete st.answers[q.id];
      persist();
      render();
    });
    bindAnswerInputs(container);
  }

  function renderMediation(container, data) {
    const list = data.mediation;
    const idx = st.selectedIndex.mediation % list.length;
    const task = list[idx];
    const draft = st.mediationText[task.id] || '';
    const wc = countWords(draft);
    const evalRes = st.mediationEvaluated[task.id];

    container.innerHTML = `
      ${renderPlanManagerHtml(data)}
      ${renderCatalogHtml(list, idx, 'Mediation (Sprachmittlung DE → EN)')}
      <div class="card panel abi-sheet">
        <div class="abi-sheet-top">
          <div>
            <span class="badge-level B2">${escapeHtml(task.level)}</span>
            <span class="abi-topic-pill">${escapeHtml(task.topic)}</span>
            ${
              st.completed[task.id]
                ? `<span class="abi-cat-status done" style="margin-left:0.35rem;">Bearbeitet · ${st.completed[task.id].np} NP</span>`
                : ''
            }
            <h2 class="abi-title">${escapeHtml(task.title)}</h2>
            <p class="muted"><strong>Situation:</strong> ${escapeHtml(task.situation)}</p>
            <p class="abi-task-callout"><strong>Aufgabenstellung (Mediation):</strong> ${escapeHtml(task.taskPrompt)}</p>
          </div>
        </div>

        <div class="abi-split-grid">
          <article class="abi-article-box">
            <div class="abi-article-label">Deutscher Ausgangstext (sinngemäß ins Englische mitteln)</div>
            <h3 style="margin:0 0 0.65rem;font-size:1.05rem;">${escapeHtml(task.germanSourceTitle)}</h3>
            ${task.germanSource
              .split('\n\n')
              .map((p) => `<p style="margin:0 0 0.8rem;line-height:1.62;font-size:0.9rem;">${escapeHtml(p)}</p>`)
              .join('')}

            <div class="abi-phrases-box">
              <p class="box-label">Hilfreiche Redemittel (Useful Mediation Phrases)</p>
              <ul>
                ${task.usefulPhrases.map((ph) => `<li>${escapeHtml(ph)}</li>`).join('')}
              </ul>
            </div>
          </article>

          <div class="abi-tasks-col">
            <div class="abi-editor-head">
              <strong>Dein englischer Mediation-Text</strong>
              <span class="abi-wc-pill" id="abi-wc-pill">Wörter: ${wc} (Ziel: ${escapeHtml(task.wordTarget)})</span>
            </div>
            <textarea
              id="abi-mediation-input"
              class="abi-mediation-textarea"
              rows="13"
              placeholder="Write your English mediation response here (do not translate literally — focus on the addressee and key points)..."
            >${escapeHtml(draft)}</textarea>

            <div class="abi-footer-bar mt-8">
              <button type="button" class="btn btn-dark" id="abi-eval-med-btn">✓ Inhaltspunkte prüfen (0–15 NP)</button>
              <button type="button" class="btn btn-secondary btn-sm" id="abi-toggle-model-btn">
                ${st.showModelAnswer[task.id] ? 'Musterlösung verbergen' : 'Musterlösung anzeigen'}
              </button>
            </div>

            ${
              evalRes
                ? `<div class="abi-med-eval">
                     <div class="abi-score-badge">
                       Checkliste: <strong>${evalRes.hits}/${evalRes.total} Aspekte</strong> · Wörter: <strong>${evalRes.wc}</strong> · Richtwert: <strong>${evalRes.np} Notenpunkte</strong>
                     </div>
                     <div class="abi-lang-check" style="margin-top:0.55rem;padding:0.55rem 0.72rem;border-radius:12px;background:var(--surface-soft);border:1px solid var(--border);font-size:0.8rem;">
                       <strong>Abitur-Sprachcheck:</strong>
                       Konnektoren erkannt: <strong>${(evalRes.usedLinkers || []).length}</strong>${
                         (evalRes.usedLinkers || []).length
                           ? ` (${escapeHtml(evalRes.usedLinkers.join(', '))})`
                           : ' — Tipp: Nutze Linking Words wie however, moreover, whereas'
                       } · Absätze: <strong>${evalRes.paragraphs || 1}</strong>${
                         (evalRes.warnings || []).length
                           ? `<div style="margin-top:0.35rem;color:var(--amber);font-weight:700;">Hinweis: ${evalRes.warnings
                               .map((w) => escapeHtml(w))
                               .join(' · ')}</div>`
                           : ''
                       }
                     </div>
                     <ul class="abi-checklist">
                       ${evalRes.items
                         .map(
                           (it) =>
                             `<li class="${it.hit ? 'hit' : 'miss'}">${it.hit ? '✓' : '○'} ${escapeHtml(it.label)}</li>`
                         )
                         .join('')}
                     </ul>
                   </div>`
                : ''
            }

            ${
              st.showModelAnswer[task.id]
                ? `<div class="abi-transcript-box mt-8">
                     <h3>Musterlösung (Model Mediation)</h3>
                     ${task.modelAnswer
                       .split('\n\n')
                       .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
                       .join('')}
                   </div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    wirePlannerAndCatalog(container, 'mediation', data);
    container.querySelector('#abi-mediation-input')?.addEventListener('input', (e) => {
      st.mediationText[task.id] = e.target.value;
      persist();
      const pill = document.getElementById('abi-wc-pill');
      if (pill) {
        pill.textContent = `Wörter: ${countWords(e.target.value)} (Ziel: ${task.wordTarget})`;
      }
    });
    container.querySelector('#abi-eval-med-btn')?.addEventListener('click', () => evaluateMediation(task));
    container.querySelector('#abi-toggle-model-btn')?.addEventListener('click', () => {
      st.showModelAnswer[task.id] = !st.showModelAnswer[task.id];
      render();
    });
  }

  function bindGlossaryEvents(container) {
    container.querySelectorAll('.abi-vocab-word').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lookup = getVocabLookup ? getVocabLookup() : null;
        if (!lookup) return;
        for (const w of lookup.values()) {
          if (w.id === btn.dataset.vid) {
            st.activeGlossaryWord = w;
            render();
            return;
          }
        }
      });
    });
    container.querySelector('#abi-gloss-close')?.addEventListener('click', () => {
      st.activeGlossaryWord = null;
      render();
    });
    container.querySelector('#abi-gloss-speak')?.addEventListener('click', async () => {
      if (!st.activeGlossaryWord) return;
      const res = await routeTTS(st.activeGlossaryWord.word, getSettings());
      updateRouterStatus(res.badge, res.stage, res.trace);
    });
    container.querySelector('#abi-gloss-queue')?.addEventListener('click', () => {
      if (st.activeGlossaryWord && queueVocabWord) {
        queueVocabWord(st.activeGlossaryWord);
      }
    });
    hydrateCrossTranslations(container, { settings: getSettings() });
  }

  function bindAnswerInputs(container) {
    container.querySelectorAll('input[type="radio"][data-qid]').forEach((el) => {
      el.addEventListener('change', () => {
        st.answers[el.dataset.qid] = Number(el.value);
        persist();
      });
    });
    container.querySelectorAll('textarea[data-qid]').forEach((el) => {
      el.addEventListener('input', () => {
        st.answers[el.dataset.qid] = el.value;
        persist();
      });
    });
  }

  async function render() {
    const root = document.getElementById('abitur-stage');
    if (!root) return;

    document.querySelectorAll('[data-abi-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.abiMode === st.mode);
    });

    try {
      const data = await ensureLoaded();
      if (st.mode === 'listening') renderListening(root, data);
      else if (st.mode === 'reading') renderReading(root, data);
      else renderMediation(root, data);
    } catch (err) {
      root.innerHTML = `<div class="card state-card"><h2>Fehler beim Laden von abitur-tasks.json</h2><p class="muted">${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  function wireModeTabs() {
    document.querySelectorAll('[data-abi-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopListeningPlayback();
        st.mode = btn.dataset.abiMode;
        render();
      });
    });
  }

  return {
    init: wireModeTabs,
    render,
    stop: stopListeningPlayback,
    reloadFromStorage,
  };
}
