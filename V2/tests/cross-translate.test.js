import test from 'node:test';
import assert from 'node:assert/strict';

import {
  setCrossActiveLanguages,
  getCrossActiveLanguages,
  clearCrossTranslationMemory,
  resolveCrossTargetLang,
  initCrossTranslationIndex,
  getCrossMiniTranslationSync,
  renderCrossMiniBadgeHtml,
} from '../cross-translate.js';

test('single active language disables cross-translation badges and target resolution', () => {
  clearCrossTranslationMemory();
  setCrossActiveLanguages(['es']);
  assert.deepEqual(getCrossActiveLanguages(), ['es']);
  assert.equal(resolveCrossTargetLang('es'), null);
  assert.equal(getCrossMiniTranslationSync('casa', 'es'), null);
  assert.equal(renderCrossMiniBadgeHtml('casa', 'es'), '');
});

test('two active arbitrary languages build German-pivot translations across ES and EN', () => {
  clearCrossTranslationMemory();
  const vocab = [
    { id: 'es-1', language: 'es', word: 'libertad', translation: 'Freiheit, Unabhängigkeit' },
    { id: 'en-1', language: 'en', word: 'freedom', translation: 'Freiheit' },
  ];
  const stats = initCrossTranslationIndex(vocab, [], ['es', 'en']);
  assert.ok(stats.pairCount >= 2);
  assert.equal(resolveCrossTargetLang('es'), 'en');
  assert.equal(resolveCrossTargetLang('en'), 'es');

  assert.equal(getCrossMiniTranslationSync('libertad', 'es'), 'freedom');
  assert.equal(getCrossMiniTranslationSync('freedom', 'en'), 'libertad');

  const badgeHtml = renderCrossMiniBadgeHtml('libertad', 'es', { compact: true });
  assert.match(badgeHtml, /EN/);
  assert.match(badgeHtml, /freedom/);
  assert.match(badgeHtml, /data-cross-from="es"/);
  assert.match(badgeHtml, /data-cross-to="en"/);
});

test('custom RTL language participates cleanly in multi-language cross index', () => {
  clearCrossTranslationMemory();
  const custom = [{ code: 'he', nameDe: 'Hebräisch', shortBadge: 'HE', dir: 'rtl', bcp47: 'he-IL' }];
  const vocab = [
    { id: 'he-1', language: 'he', word: 'שלום', translation: 'Frieden' },
    { id: 'fr-1', language: 'fr', word: 'paix', translation: 'Frieden' },
  ];
  initCrossTranslationIndex(vocab, [], ['fr', 'he'], custom);
  assert.equal(resolveCrossTargetLang('fr'), 'he');
  const html = renderCrossMiniBadgeHtml('paix', 'fr');
  assert.match(html, /HE/);
  assert.match(html, /שלום/);
});
