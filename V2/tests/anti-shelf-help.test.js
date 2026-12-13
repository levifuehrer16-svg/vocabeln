import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASH_STATES,
  ASH_DAILY_NEW_CAP,
  ASH_MASTERY_THRESHOLD,
  applyFortyEightHourDecayToItem,
} from '../anti-shelf-help.js';

test('ASH_STATES enthält alle 6 Zustände der State-Machine', () => {
  assert.deepEqual(
    Object.keys(ASH_STATES).sort(),
    ['NEW', 'STUDIED', 'APPLIED', 'TAUGHT', 'MASTERED', 'EXPIRED_DECAYED'].sort()
  );
});

test('10er-Tages-Cap & Mastery-Schwelle sind korrekt definiert', () => {
  assert.equal(ASH_DAILY_NEW_CAP, 10);
  assert.equal(ASH_MASTERY_THRESHOLD, 7);
});

test('48h-Decay: STUDIED + abgelaufene Frist → EXPIRED_DECAYED', () => {
  const item = {
    state: ASH_STATES.STUDIED,
    application_deadline_at: new Date(Date.now() - 5000).toISOString(),
  };
  const result = applyFortyEightHourDecayToItem(item, Date.now());
  assert.equal(result.state, ASH_STATES.EXPIRED_DECAYED);
});

test('48h-Decay: STUDIED + zukünftige Frist bleibt STUDIED', () => {
  const item = {
    state: ASH_STATES.STUDIED,
    application_deadline_at: new Date(Date.now() + 3600_000).toISOString(),
  };
  const result = applyFortyEightHourDecayToItem(item, Date.now());
  assert.equal(result.state, ASH_STATES.STUDIED);
});

test('48h-Decay: ohne application_deadline_at kein Decay', () => {
  const item = { state: ASH_STATES.STUDIED, application_deadline_at: null };
  const result = applyFortyEightHourDecayToItem(item, Date.now());
  assert.equal(result.state, ASH_STATES.STUDIED);
});

test('48h-Decay: andere Zustände bleiben unverändert', () => {
  const now = Date.now();
  for (const state of [ASH_STATES.NEW, ASH_STATES.APPLIED, ASH_STATES.TAUGHT, ASH_STATES.MASTERED]) {
    const item = { state, application_deadline_at: new Date(now - 5000).toISOString() };
    assert.equal(applyFortyEightHourDecayToItem(item, now).state, state);
  }
});

test('48h-Decay: mutiert das Eingabeobjekt nicht', () => {
  const item = {
    state: ASH_STATES.STUDIED,
    application_deadline_at: new Date(Date.now() - 5000).toISOString(),
  };
  applyFortyEightHourDecayToItem(item, Date.now());
  assert.equal(item.state, ASH_STATES.STUDIED);
});
