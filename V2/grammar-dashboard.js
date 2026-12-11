/**
 * Grammatik-Dashboard-Widget (Top-3 Baustellen).
 *
 * Rein additiv: rendert in ein Stage-Element, baut DOM nativ auf (keine
 * ungeprüften Userdaten via innerHTML), nutzt ausschließlich Design-Tokens
 * aus `design-system.css`.
 */

const STATUS_LABEL = {
  critical: 'Kritisch',
  unstable: 'Unsicher',
  mastered: 'Sitzt',
  untested: 'Ungetestet',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function renderRow(rule, state, onStartDrill) {
  const row = el('div', 'gd-row');

  const top = el('div', 'gd-row-top');
  top.appendChild(el('span', 'gd-rule-name', rule?.name || rule?.id));
  const badge = el('span', `gd-badge gd-badge--${state.status}`, STATUS_LABEL[state.status] || state.status);
  top.appendChild(badge);
  row.appendChild(top);

  const pct = Math.round((state.mastery_score ?? 0) * 100);
  const barWrap = el('div', 'gd-bar');
  const fill = el('div', 'gd-bar-fill');
  fill.style.width = `${pct}%`;
  fill.setAttribute('role', 'progressbar');
  fill.setAttribute('aria-valuenow', String(pct));
  fill.setAttribute('aria-valuemin', '0');
  fill.setAttribute('aria-valuemax', '100');
  fill.setAttribute('aria-label', `${rule?.name || rule?.id}: ${pct} %`);
  barWrap.appendChild(fill);
  row.appendChild(barWrap);

  const meta = el('div', 'gd-meta');
  meta.appendChild(el('span', null, `${pct} %`));
  meta.appendChild(el('span', null, `${state.total_hits || 0} ✓ / ${state.total_misses || 0} ✗`));
  row.appendChild(meta);

  if (state.slip_count > 0) {
    row.appendChild(el('span', 'gd-slip', 'Flüchtigkeitsfehler'));
  }

  if (state.status !== 'mastered') {
    const btn = el('button', 'gd-drill-btn', 'Live-Drill starten');
    btn.type = 'button';
    btn.addEventListener('click', () => onStartDrill?.(rule));
    row.appendChild(btn);
  }

  return row;
}

/**
 * @param {object} deps
 * @param {() => object} deps.getProfile
 * @param {() => object[]} deps.getRules
 * @param {(n: number) => {rule:object, state:object}[]} deps.getTopPainPoints
 * @param {(rule: object) => void} [deps.onStartDrill]
 */
export function createGrammarDashboard({ getProfile, getRules, getTopPainPoints, onStartDrill }) {
  function render(stageEl) {
    if (!stageEl) return;

    const rules = (typeof getRules === 'function' ? getRules() : []) || [];
    const top = (typeof getTopPainPoints === 'function' ? getTopPainPoints(3) : []) || [];

    const card = el('section', 'gd-card');
    card.setAttribute('aria-label', 'Grammatik-Baustellen');

    const head = el('div', 'gd-head');
    head.appendChild(el('h3', 'gd-title', 'Grammatik-Baustellen'));
    card.appendChild(head);

    const body = el('div', 'gd-body');

    if (!rules.length) {
      body.appendChild(el('p', 'gd-empty', 'Kein Regelkatalog geladen.'));
    } else if (!top.length || top.every((t) => t.state.status === 'untested')) {
      body.appendChild(
        el('p', 'gd-empty', 'Noch keine Analyse — schreib eine Mediation, um dein Grammatik-Profil zu starten.')
      );
    } else {
      for (const { rule, state } of top) {
        body.appendChild(renderRow(rule, state, onStartDrill));
      }
    }

    card.appendChild(body);
    stageEl.replaceChildren(card);
  }

  return { render };
}
