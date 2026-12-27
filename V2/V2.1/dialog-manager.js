/**
 * Shared accessible DialogManager for static modals and dynamic popovers.
 *
 * Implements WCAG 2.2 Level A focus management and keyboard operability:
 *  - SC 2.4.3 Focus Order (initial focus, Tab/Shift+Tab focus trap, inert background, focus restoration)
 *  - SC 2.1.1 Keyboard (Escape dismissal from any focused control, respecting IME composition)
 *  - SC 4.1.2 Name, Role, Value (works with aria-labelledby / aria-label dialog containers)
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const NATURALLY_FOCUSABLE_SELECTOR =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe';

const BACKGROUND_ROOT_SELECTORS = ['header.topbar', 'main'];

/** @type {null | {
 *   dialogEl: HTMLElement,
 *   triggerEl: HTMLElement | null,
 *   fallbackFocus: HTMLElement | string | (() => HTMLElement | null) | null,
 *   manageHiddenClass: boolean,
 *   onEscape: (() => void) | null,
 *   inertRecords: Array<{ el: HTMLElement, prevInert: boolean, prevAriaHidden: string | null }>
 * }} */
let activeDialogEntry = null;
let keydownBound = false;

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.hasAttribute('disabled') || el.hasAttribute('hidden')) return false;
  if (el.inert || el.closest('[inert], .hidden, [hidden]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
}

function isNaturallyFocusable(el) {
  return Boolean(el && typeof el.matches === 'function' && el.matches(NATURALLY_FOCUSABLE_SELECTOR));
}

function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isElementVisible);
}

function resolveElement(target, scope) {
  if (!target) return null;
  if (typeof target === 'function') return target() || null;
  if (typeof target === 'string') {
    return (scope && scope.querySelector(target)) || document.querySelector(target);
  }
  return target instanceof HTMLElement ? target : null;
}

function applyInertBackground(dialogEl) {
  const records = [];
  for (const selector of BACKGROUND_ROOT_SELECTORS) {
    const el = document.querySelector(selector);
    if (!el || el === dialogEl || el.contains(dialogEl)) continue;
    records.push({
      el,
      prevInert: Boolean(el.inert),
      prevAriaHidden: el.getAttribute('aria-hidden'),
    });
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
  }
  return records;
}

function releaseInertBackground(records) {
  if (!Array.isArray(records)) return;
  for (const rec of records) {
    if (!rec.el || !rec.el.isConnected) continue;
    rec.el.inert = rec.prevInert;
    if (!rec.prevInert) {
      rec.el.removeAttribute('inert');
    }
    if (rec.prevAriaHidden === null) {
      rec.el.removeAttribute('aria-hidden');
    } else {
      rec.el.setAttribute('aria-hidden', rec.prevAriaHidden);
    }
  }
}

function restoreFocus(triggerEl, fallbackFocus) {
  if (triggerEl && triggerEl.isConnected && isElementVisible(triggerEl)) {
    if (!isNaturallyFocusable(triggerEl) && !triggerEl.hasAttribute('tabindex')) {
      triggerEl.setAttribute('tabindex', '-1');
    }
    triggerEl.focus({ preventScroll: true });
    if (document.activeElement === triggerEl) return;
  }

  let fallback = resolveElement(fallbackFocus, document);
  if (!fallback || !fallback.isConnected || !isElementVisible(fallback)) {
    fallback =
      document.querySelector(
        'main section:not(.hidden) h1, main section:not(.hidden) h2, main .view:not(.hidden) h1, main .view:not(.hidden) h2, main h1, main h2'
      ) || document.querySelector('main');
  }

  if (fallback && fallback.isConnected) {
    if (!isNaturallyFocusable(fallback) && !fallback.hasAttribute('tabindex')) {
      fallback.setAttribute('tabindex', '-1');
    }
    fallback.focus({ preventScroll: true });
  }
}

function handleDocumentKeyDown(e) {
  if (!activeDialogEntry) return;
  const { dialogEl, onEscape } = activeDialogEntry;
  if (!dialogEl || !dialogEl.isConnected || dialogEl.classList.contains('hidden')) {
    return;
  }

  if (e.key === 'Escape') {
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof onEscape === 'function') {
      onEscape();
    } else {
      closeDialog(dialogEl);
    }
    return;
  }

  if (e.key === 'Tab') {
    const focusables = getFocusableElements(dialogEl);
    if (focusables.length === 0) {
      e.preventDefault();
      if (!dialogEl.hasAttribute('tabindex')) {
        dialogEl.setAttribute('tabindex', '-1');
      }
      dialogEl.focus({ preventScroll: true });
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;

    if (e.shiftKey) {
      if (current === first || !dialogEl.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else if (current === last || !dialogEl.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  }
}

function bindKeydown() {
  if (keydownBound) return;
  document.addEventListener('keydown', handleDocumentKeyDown, true);
  keydownBound = true;
}

function unbindKeydown() {
  if (!keydownBound) return;
  document.removeEventListener('keydown', handleDocumentKeyDown, true);
  keydownBound = false;
}

/**
 * Opens a dialog, applies inert background (unless disabled), traps Tab focus,
 * handles Escape, and moves initial focus inside the dialog.
 *
 * @param {HTMLElement | null} dialogEl
 * @param {object} [options]
 * @param {HTMLElement | string | (() => HTMLElement | null)} [options.initialFocus]
 * @param {HTMLElement | null} [options.triggerEl]
 * @param {HTMLElement | string | (() => HTMLElement | null)} [options.fallbackFocus]
 * @param {boolean} [options.inertBackground=true]
 * @param {boolean} [options.manageHiddenClass=true]
 * @param {(() => void) | null} [options.onEscape]
 */
export function openDialog(dialogEl, options = {}) {
  if (!dialogEl) return;

  const {
    initialFocus = null,
    triggerEl = null,
    fallbackFocus = null,
    inertBackground = true,
    manageHiddenClass = true,
    onEscape = null,
  } = options;

  // If another dialog was active, cleanly release its inert state first.
  if (activeDialogEntry && activeDialogEntry.dialogEl !== dialogEl) {
    releaseInertBackground(activeDialogEntry.inertRecords);
    if (activeDialogEntry.manageHiddenClass && activeDialogEntry.dialogEl?.isConnected) {
      activeDialogEntry.dialogEl.classList.add('hidden');
    }
    activeDialogEntry = null;
  }

  const savedTrigger =
    triggerEl instanceof HTMLElement
      ? triggerEl
      : activeDialogEntry?.dialogEl === dialogEl
        ? activeDialogEntry.triggerEl
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;

  if (activeDialogEntry?.dialogEl === dialogEl) {
    releaseInertBackground(activeDialogEntry.inertRecords);
  }

  if (manageHiddenClass) {
    dialogEl.classList.remove('hidden');
  }

  const inertRecords = inertBackground ? applyInertBackground(dialogEl) : [];

  activeDialogEntry = {
    dialogEl,
    triggerEl: savedTrigger,
    fallbackFocus,
    manageHiddenClass,
    onEscape,
    inertRecords,
  };

  bindKeydown();

  const preferred = resolveElement(initialFocus, dialogEl);
  if (preferred && dialogEl.contains(preferred) && isElementVisible(preferred)) {
    if (!isNaturallyFocusable(preferred) && !preferred.hasAttribute('tabindex')) {
      preferred.setAttribute('tabindex', '-1');
    }
    preferred.focus({ preventScroll: true });
    return;
  }

  const focusables = getFocusableElements(dialogEl);
  if (focusables.length > 0) {
    focusables[0].focus({ preventScroll: true });
  } else {
    if (!dialogEl.hasAttribute('tabindex')) {
      dialogEl.setAttribute('tabindex', '-1');
    }
    dialogEl.focus({ preventScroll: true });
  }
}

/**
 * Closes a dialog, releases inert background roots, removes the focus trap,
 * and restores focus to the saved trigger element (or a safe fallback).
 *
 * @param {HTMLElement | null} dialogEl
 * @param {object} [options]
 * @param {boolean} [options.restoreFocus=true]
 * @param {boolean} [options.manageHiddenClass]
 * @param {HTMLElement | string | (() => HTMLElement | null)} [options.fallbackFocus]
 */
export function closeDialog(dialogEl, options = {}) {
  if (!dialogEl) return;

  const isActive = activeDialogEntry && activeDialogEntry.dialogEl === dialogEl;
  const manageHiddenClass =
    options.manageHiddenClass !== undefined
      ? options.manageHiddenClass
      : isActive
        ? activeDialogEntry.manageHiddenClass
        : true;

  if (!isActive) {
    if (manageHiddenClass) {
      dialogEl.classList.add('hidden');
    }
    return;
  }

  const { triggerEl, fallbackFocus, inertRecords } = activeDialogEntry;
  activeDialogEntry = null;
  unbindKeydown();

  if (manageHiddenClass) {
    dialogEl.classList.add('hidden');
  }

  releaseInertBackground(inertRecords);

  if (options.restoreFocus !== false) {
    restoreFocus(triggerEl, options.fallbackFocus ?? fallbackFocus);
  }
}

export function getActiveDialog() {
  return activeDialogEntry?.dialogEl || null;
}

export function isDialogOpen(dialogEl) {
  return Boolean(dialogEl && activeDialogEntry?.dialogEl === dialogEl);
}
