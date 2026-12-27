import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml,
  renderSrLabel,
  renderIconButton,
  renderRadioFieldset,
} from '../a11y-helpers.js';

test('escapeHtml escapes special HTML characters safely', () => {
  assert.equal(escapeHtml(`<script>"a" & 'b'</script>`), '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

test('renderSrLabel emits visually hidden label with escaped id and text', () => {
  const html = renderSrLabel('dl-add-lang', 'Sprache & Auswahl <wählen>');
  assert.equal(
    html,
    '<label for="dl-add-lang" class="sr-only">Sprache &amp; Auswahl &lt;wählen&gt;</label>'
  );
});

test('renderIconButton emits accessible button with aria-label, title, attrs, and aria-hidden icon', () => {
  const html = renderIconButton({
    id: 'df-mute-btn',
    className: 'df-top-pill',
    icon: '🔊',
    label: 'Ton stummschalten',
    attrs: { 'data-folder': 'root & "1"', 'data-active': true, 'data-skip': false },
  });
  assert.equal(
    html,
    '<button type="button" id="df-mute-btn" class="df-top-pill" data-folder="root &amp; &quot;1&quot;" data-active aria-label="Ton stummschalten" title="Ton stummschalten"><span aria-hidden="true">🔊</span></button>'
  );
});

test('renderIconButton supports custom title distinct from aria-label and string attrs', () => {
  const html = renderIconButton({
    className: 'icon-btn ft-act-delete',
    icon: '🗑️',
    label: 'Ordner löschen',
    title: 'Ordner löschen (Inhalte wandern eine Ebene hoch)',
    attrs: 'data-folder="f1"',
  });
  assert.equal(
    html,
    '<button type="button" class="icon-btn ft-act-delete" data-folder="f1" aria-label="Ordner löschen" title="Ordner löschen (Inhalte wandern eine Ebene hoch)"><span aria-hidden="true">🗑️</span></button>'
  );
});

test('renderRadioFieldset wraps legend and options in semantic fieldset', () => {
  const html = renderRadioFieldset(
    '<div class="abi-q-head"><strong>Frage 1</strong></div>',
    '<div class="abi-mc-options"><label><input type="radio" name="q-1" value="0" />A</label></div>',
    'abi-mc-fieldset'
  );
  assert.equal(
    html,
    '<fieldset class="a11y-fieldset abi-mc-fieldset"><legend class="a11y-legend"><div class="abi-q-head"><strong>Frage 1</strong></div></legend><div class="abi-mc-options"><label><input type="radio" name="q-1" value="0" />A</label></div></fieldset>'
  );
});
