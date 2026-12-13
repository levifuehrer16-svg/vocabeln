import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABITUR_TOPICS,
  ABITUR_TOPIC_ENUM,
  FRENCH_ABITUR_SEED_CARDS,
  deriveGrammarReflexBadge,
  getAbiturTopicById,
} from '../french-abitur-data.js';

test('9 bayerische G9 Französisch-Abitur-Themen sind vollständig definiert', () => {
  assert.equal(ABITUR_TOPICS.length, 9);
  assert.equal(Object.keys(ABITUR_TOPIC_ENUM).length, 9);
  for (const t of ABITUR_TOPICS) {
    assert.ok(t.id, 'Thema braucht id');
    assert.ok(t.germanLabel, `Thema ${t.id} braucht germanLabel`);
    assert.equal(getAbiturTopicById(t.id)?.id, t.id, `getAbiturTopicById(${t.id}) muss zurückliefern`);
  }
});

test('Jede Seed-Karte trägt Pflicht-Synonyme, Grammatik-Trigger, Reflex-Badge & Chunk', () => {
  assert.ok(FRENCH_ABITUR_SEED_CARDS.length >= 9, 'mind. 9 Seed-Karten erwartet');
  for (const card of FRENCH_ABITUR_SEED_CARDS) {
    assert.ok(Array.isArray(card.french_synonyms) && card.french_synonyms.length >= 2,
      `Karte ${card.id} braucht >= 2 französische Synonyme`);
    assert.ok(typeof card.grammar_trigger === 'string' && card.grammar_trigger.trim().length > 0,
      `Karte ${card.id} braucht grammar_trigger`);
    assert.ok(typeof card.grammar_reflex_badge === 'string' && card.grammar_reflex_badge.includes('⚡'),
      `Karte ${card.id} braucht grammar_reflex_badge`);
    assert.ok(typeof card.chunk_template === 'string' && card.chunk_template.trim().length > 0,
      `Karte ${card.id} braucht chunk_template`);
    assert.ok(card.abitur_topic, `Karte ${card.id} braucht abitur_topic`);
    assert.equal(getAbiturTopicById(card.abitur_topic)?.id, card.abitur_topic,
      `Karte ${card.id} verweist auf gültiges abitur_topic`);
  }
});

test('deriveGrammarReflexBadge liefert für bekannte Trigger ein Badge', () => {
  assert.ok(deriveGrammarReflexBadge('Subjonctif present after concession').includes('Subjonctif'));
  assert.ok(deriveGrammarReflexBadge('Gérondif (en + participe présent)').includes('Gérondif'));
  assert.ok(deriveGrammarReflexBadge('Accord du participe passé').includes('Accord'));
  // Unbekannter Trigger darf nicht crashen und liefert ein generisches Badge.
  assert.ok(deriveGrammarReflexBadge('Irgendwas').includes('⚡'));
});
