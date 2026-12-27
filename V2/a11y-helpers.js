/**
 * Shared accessibility (WCAG 2.2 Level A) HTML template helpers.
 * Used across V2 and V2.1 dynamic UI modules to keep escaping,
 * visually hidden labels, icon-only buttons, and radio fieldsets consistent.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Emits a visually hidden <label for="..."> element (WCAG H44 / SC 4.1.2).
 * @param {string} id - Target form control id
 * @param {string} text - Accessible German label text
 * @returns {string}
 */
export function renderSrLabel(id, text) {
  return `<label for="${escapeHtml(id)}" class="sr-only">${escapeHtml(text)}</label>`;
}

/**
 * Emits an accessible icon-only <button type="button"> (WCAG ARIA14 / SC 4.1.2)
 * with aria-label, title, and <span aria-hidden="true"> around the decorative glyph.
 * @param {{ id?: string, className?: string, icon: string, label: string, title?: string, attrs?: Record<string, string | number | boolean | null | undefined> | string }} options
 * @returns {string}
 */
export function renderIconButton({ id = '', className = '', icon = '', label = '', title, attrs = '' } = {}) {
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
  const titleText = title !== undefined ? title : label;
  let extraAttrs = '';

  if (typeof attrs === 'string' && attrs.trim()) {
    extraAttrs = ` ${attrs.trim()}`;
  } else if (attrs && typeof attrs === 'object') {
    const parts = [];
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false) continue;
      if (val === true) {
        parts.push(escapeHtml(key));
      } else {
        parts.push(`${escapeHtml(key)}="${escapeHtml(val)}"`);
      }
    }
    if (parts.length) {
      extraAttrs = ` ${parts.join(' ')}`;
    }
  }

  return `<button type="button"${idAttr}${classAttr}${extraAttrs} aria-label="${escapeHtml(label)}" title="${escapeHtml(titleText)}"><span aria-hidden="true">${escapeHtml(icon)}</span></button>`;
}

/**
 * Wraps a radio group in semantic <fieldset> and <legend> elements (WCAG H71 / SC 1.3.1).
 * @param {string} legendHtml - Pre-escaped HTML content for the <legend>
 * @param {string} optionsHtml - Pre-escaped HTML content for the radio options container
 * @param {string} [className=''] - Optional extra class name(s) on the <fieldset>
 * @returns {string}
 */
export function renderRadioFieldset(legendHtml, optionsHtml, className = '') {
  const cls = className ? `a11y-fieldset ${escapeHtml(className)}` : 'a11y-fieldset';
  return `<fieldset class="${cls}"><legend class="a11y-legend">${legendHtml}</legend>${optionsHtml}</fieldset>`;
}
