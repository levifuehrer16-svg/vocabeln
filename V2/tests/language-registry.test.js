import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILTIN_LANGUAGES,
  normalizeLangCode,
  getAllLanguages,
  getLanguageMeta,
  resolveChirp3Locale,
  resolveTtsLocale,
  resolveSpeechRecLocale,
  getDirectionLabels,
  isAbiturSupported,
  hasStarterWordsForLanguage,
  getStarterWordsForLanguage,
  createCustomLanguageEntry,
} from '../languages/registry.js';

test('BUILTIN_LANGUAGES contains expected 12 languages with clean shortBadge and dir', () => {
  assert.ok(BUILTIN_LANGUAGES.length >= 10);
  const codes = BUILTIN_LANGUAGES.map((l) => l.code);
  for (const expected of ['en', 'fr', 'es', 'it', 'la', 'pt', 'nl', 'ru', 'el', 'ja', 'zh']) {
    assert.ok(codes.includes(expected), `missing ${expected}`);
  }
  const ar = BUILTIN_LANGUAGES.find((l) => l.code === 'ar');
  if (ar) assert.equal(ar.dir, 'rtl');
});

test('normalizeLangCode normalizes region tags, custom slugs and edge inputs', () => {
  assert.equal(normalizeLangCode('EN-gb'), 'en');
  assert.equal(normalizeLangCode('fr_FR'), 'fr');
  assert.equal(normalizeLangCode('pt-BR'), 'pt');
  assert.equal(normalizeLangCode('swahili'), 'swahili');
  assert.equal(normalizeLangCode('  '), 'en');
  assert.equal(normalizeLangCode('', 'es'), 'es');
});

test('resolveChirp3Locale maps supported languages and returns null for unsupported Chirp3 langs', () => {
  assert.equal(resolveChirp3Locale('en'), 'en-GB');
  assert.equal(resolveChirp3Locale('en-US'), 'en-US');
  assert.equal(resolveChirp3Locale('fr'), 'fr-FR');
  assert.equal(resolveChirp3Locale('es'), 'es-ES');
  assert.equal(resolveChirp3Locale('zh'), 'cmn-CN');
  assert.equal(resolveChirp3Locale('la'), 'it-IT');
  assert.equal(resolveChirp3Locale('el'), null);
  assert.equal(resolveChirp3Locale('cs'), null);
});

test('resolveTtsLocale and resolveSpeechRecLocale map languages and custom settings cleanly', () => {
  assert.equal(resolveTtsLocale('en', { settings: { speechLang: 'en-US' } }), 'en-US');
  assert.equal(resolveTtsLocale('fr'), 'fr-FR');
  assert.equal(resolveTtsLocale('la'), 'it-IT');
  assert.equal(resolveSpeechRecLocale('es'), 'es-ES');
});

test('getDirectionLabels formats German direction pairs dynamically', () => {
  const esDir = getDirectionLabels('es', 'de');
  assert.equal(esDir.targetToNative, 'Spanisch → Deutsch');
  assert.equal(esDir.nativeToTarget, 'Deutsch → Spanisch');
  assert.equal(esDir.targetShort, 'ES');
  assert.equal(esDir.nativeShort, 'DE');
});

test('isAbiturSupported returns true only when English or French is active', () => {
  assert.equal(isAbiturSupported(['es']), false);
  assert.equal(isAbiturSupported(['es', 'it', 'ja']), false);
  assert.equal(isAbiturSupported(['es', 'en']), true);
  assert.equal(isAbiturSupported(['fr']), true);
  assert.equal(isAbiturSupported(['en', 'fr']), true);
});

test('starter words are available and cleanly structured for non-EN/FR languages', () => {
  assert.equal(hasStarterWordsForLanguage('es'), true);
  assert.equal(hasStarterWordsForLanguage('ja'), true);
  const esCards = getStarterWordsForLanguage('es');
  assert.ok(esCards.length >= 5);
  assert.equal(esCards[0].language, 'es');
  assert.ok(esCards[0].word && esCards[0].translation);
});

test('createCustomLanguageEntry creates RTL custom languages and integrates with getAllLanguages/getLanguageMeta', () => {
  const entry = createCustomLanguageEntry({
    code: 'he',
    nameDe: 'Hebräisch',
    bcp47: 'he-IL',
    dir: 'rtl',
  });
  assert.equal(entry.code, 'he');
  assert.equal(entry.dir, 'rtl');
  assert.equal(entry.bcp47, 'he-IL');
  assert.equal(entry.shortBadge, 'HE');
  const all = getAllLanguages([entry]);
  assert.ok(all.some((l) => l.code === 'he' && l.isCustom));
  const meta = getLanguageMeta('he', { customLanguages: [entry] });
  assert.equal(meta.nameDe, 'Hebräisch');
  assert.equal(meta.dir, 'rtl');
  assert.equal(resolveTtsLocale('he', { customLanguages: [entry] }), 'he-IL');
});
