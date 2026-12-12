/**
 * exam-autopilot-ui.js — Kompakte Prüfungs-Autopilot-Karte (rein additiv).
 *
 * Rendert in ein Stage-Element (z. B. oben im Tab „Tagesrunde“). Baut DOM
 * ausschließlich nativ via `document.createElement` auf — keine ungeprüften
 * Userdaten via innerHTML. Nutzt ausschließlich Design-Tokens aus
 * `design-system.css` (Klassen `xap-*`).
 */

import { EXAM_TYPE_LABELS, EXAM_TYPES } from './exam-plan.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function daysLabel(daysLeft) {
  if (daysLeft == null) return 'ohne Termin';
  if (daysLeft === 0) return 'heute';
  if (daysLeft === 1) return 'in 1 Tag';
  return `in ${daysLeft} Tagen`;
}

function trafficClass(light) {
  return light === 'green' ? 'xap--green' : light === 'yellow' ? 'xap--yellow' : 'xap--red';
}

function buildField(labelText, control) {
  const wrap = el('label', 'xap-field');
  wrap.appendChild(el('span', 'xap-field-label', labelText));
  wrap.appendChild(control);
  return wrap;
}

/**
 * @param {object} deps
 * @param {object} deps.controller — exam-plan Controller (getSnapshot/savePlan/getPlan).
 * @param {() => object[]} deps.getFolders — liefert `[{ id, name, ... }]`.
 * @param {(snapshot: object) => void} [deps.onStartEtappe]
 * @param {(snapshot: object) => void} [deps.onEmergencySprint]
 * @param {(msg: string) => void} [deps.showToast]
 */
export function createExamAutopilotUi({ controller, getFolders, onStartEtappe, onEmergencySprint, showToast }) {
  let editorOpen = false;

  function renderReadiness(card, readiness) {
    const wrap = el('div', 'xap-readiness');
    const meta = el('div', 'xap-readiness-meta');
    meta.appendChild(el('span', 'xap-readiness-label', 'Readiness'));
    meta.appendChild(
      el('span', `xap-readiness-value ${trafficClass(readiness.trafficLight)}`, `${readiness.score} %`)
    );
    wrap.appendChild(meta);

    const bar = el('div', 'xap-bar');
    const fill = el('div', `xap-bar-fill ${trafficClass(readiness.trafficLight)}`);
    fill.style.width = `${Math.max(0, Math.min(100, readiness.score))}%`;
    fill.setAttribute('role', 'progressbar');
    fill.setAttribute('aria-valuenow', String(readiness.score));
    fill.setAttribute('aria-valuemin', '0');
    fill.setAttribute('aria-valuemax', '100');
    fill.setAttribute('aria-label', `Prüfungs-Readiness ${readiness.score} %`);
    bar.appendChild(fill);
    wrap.appendChild(bar);

    const sub = el('div', 'xap-readiness-sub');
    sub.appendChild(
      el('span', null, `${readiness.openCards} offen · ${readiness.mastered}/${readiness.total} gemeistert`)
    );
    if (readiness.activeBaustellen.length) {
      sub.appendChild(el('span', null, `· ${readiness.activeBaustellen.length} Grammatik-Baustelle(n)`));
    }
    wrap.appendChild(sub);

    card.appendChild(wrap);
  }

  function renderSteps(card, etappe) {
    const list = el('ol', 'xap-steps');
    const focusName = etappe.focusRule?.rule?.name || null;
    for (const step of etappe.steps || []) {
      const li = el('li', 'xap-step');
      const main = el('span', 'xap-step-main');
      main.appendChild(el('span', 'xap-step-label', step.label));
      if (step.grammarRuleId && focusName) {
        main.appendChild(el('span', 'xap-step-focus', `Fokus: ${focusName}`));
      }
      li.appendChild(main);
      li.appendChild(el('span', 'xap-step-min', `${step.minutes} Min.`));
      list.appendChild(li);
    }
    card.appendChild(list);
  }

  function renderWeekly(card, weeklyReview) {
    const line = el('div', 'xap-weekly');
    const text =
      `Woche: ${weeklyReview.masteredWords} Wörter gemeistert · ` +
      `${weeklyReview.improvedRules} Regeln verbessert · ` +
      `Streak ${weeklyReview.streakCount} Tag(e)`;
    line.appendChild(el('span', null, text));
    card.appendChild(line);
  }

  function renderEditor(card, snapshot) {
    const plan = snapshot.plan;
    const editor = el('div', 'xap-editor');
    editor.setAttribute('role', 'dialog');
    editor.setAttribute('aria-label', 'Prüfung bearbeiten');

    const head = el('div', 'xap-editor-head');
    head.appendChild(el('strong', null, 'Prüfungsziel bearbeiten'));
    editor.appendChild(head);

    // Typ
    const typeSelect = el('select', 'xap-input');
    for (const type of EXAM_TYPES) {
      const opt = el('option', null, EXAM_TYPE_LABELS[type] || type);
      opt.value = type;
      if (type === plan.examType) opt.selected = true;
      typeSelect.appendChild(opt);
    }
    editor.appendChild(buildField('Typ', typeSelect));

    // Titel
    const titleInput = el('input', 'xap-input');
    titleInput.type = 'text';
    titleInput.value = plan.examTitle || '';
    titleInput.placeholder = 'z. B. Englisch Klausur Q1';
    editor.appendChild(buildField('Titel', titleInput));

    // Datum
    const dateInput = el('input', 'xap-input');
    dateInput.type = 'date';
    dateInput.value = plan.examDate || '';
    editor.appendChild(buildField('Zieldatum', dateInput));

    // Notenpunkte
    const pointsInput = el('input', 'xap-input');
    pointsInput.type = 'number';
    pointsInput.min = '0';
    pointsInput.max = '15';
    pointsInput.step = '1';
    pointsInput.value = plan.targetPoints == null ? '' : String(plan.targetPoints);
    pointsInput.placeholder = 'optional (0–15)';
    editor.appendChild(buildField('Ziel-Notenpunkte', pointsInput));

    // Sprache
    const langInput = el('input', 'xap-input');
    langInput.type = 'text';
    langInput.value = plan.language || 'en';
    langInput.placeholder = 'en / fr';
    editor.appendChild(buildField('Sprache', langInput));

    // Ordner-Auswahl
    const folders = (typeof getFolders === 'function' ? getFolders() : []) || [];
    const folderBox = el('div', 'xap-folder-list');
    const selected = new Set(plan.targetFolderIds || []);
    const checkboxes = [];
    for (const folder of folders.slice(0, 120)) {
      const label = el('label', 'xap-folder-item');
      const cb = el('input', null);
      cb.type = 'checkbox';
      cb.value = folder.id;
      cb.checked = selected.has(folder.id);
      checkboxes.push(cb);
      label.appendChild(cb);
      label.appendChild(el('span', null, folder.name || folder.id));
      folderBox.appendChild(label);
    }
    if (folders.length === 0) {
      folderBox.appendChild(el('span', 'xap-muted', 'Keine Ordner vorhanden.'));
    }
    const folderField = el('div', 'xap-field');
    folderField.appendChild(el('span', 'xap-field-label', 'Ordner-Fokus (optional)'));
    folderField.appendChild(folderBox);
    editor.appendChild(folderField);

    // Buttons
    const actions = el('div', 'xap-editor-actions');
    const cancelBtn = el('button', 'xap-btn-secondary', 'Abbrechen');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      editorOpen = false;
      render(card.__stage);
    });
    const saveBtn = el('button', 'xap-btn-primary', 'Speichern');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      const patch = {
        examType: typeSelect.value,
        examTitle: titleInput.value.trim(),
        examDate: dateInput.value || '',
        targetPoints: pointsInput.value === '' ? null : Number(pointsInput.value),
        language: langInput.value.trim() || 'en',
        targetFolderIds: checkboxes.filter((c) => c.checked).map((c) => c.value),
      };
      controller.savePlan(patch);
      editorOpen = false;
      showToast?.('Prüfungsziel gespeichert');
      render(card.__stage);
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(saveBtn);
    editor.appendChild(actions);

    card.appendChild(editor);
  }

  function render(stageEl) {
    if (!stageEl) return;
    const snapshot = controller.getSnapshot();
    const plan = snapshot.plan;
    const readiness = snapshot.readiness;
    const etappe = snapshot.etappe;

    const card = el('section', 'xap-card');
    card.setAttribute('aria-label', 'Prüfungs-Autopilot');
    card.__stage = stageEl;

    // Kopf
    const head = el('div', 'xap-head');
    const titleWrap = el('div', 'xap-title-wrap');
    titleWrap.appendChild(el('h3', 'xap-title', plan.examTitle || 'Prüfung'));
    titleWrap.appendChild(
      el('p', 'xap-subtitle', `${EXAM_TYPE_LABELS[plan.examType] || plan.examType} · ${daysLabel(readiness.daysLeft)}`)
    );
    head.appendChild(titleWrap);

    const editBtn = el('button', 'xap-edit-btn', 'Bearbeiten');
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => {
      editorOpen = !editorOpen;
      render(stageEl);
    });
    head.appendChild(editBtn);
    card.appendChild(head);

    renderReadiness(card, readiness);

    // Aktionen
    const actions = el('div', 'xap-actions');
    const startBtn = el('button', 'xap-start-btn', 'Heutige Etappe starten');
    startBtn.type = 'button';
    startBtn.addEventListener('click', () => onStartEtappe?.(snapshot));
    const emergencyBtn = el('button', 'xap-emergency-btn', '3-Min.-Notfallmodus');
    emergencyBtn.type = 'button';
    emergencyBtn.addEventListener('click', () => onEmergencySprint?.(snapshot));
    actions.appendChild(startBtn);
    actions.appendChild(emergencyBtn);
    card.appendChild(actions);

    // Etappen-Übersicht
    renderSteps(card, etappe);

    // Wochenrückblick
    renderWeekly(card, snapshot.weeklyReview);

    // Editor (optional)
    if (editorOpen) renderEditor(card, snapshot);

    stageEl.replaceChildren(card);
  }

  return { render };
}


