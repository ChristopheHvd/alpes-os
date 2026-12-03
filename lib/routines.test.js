import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, actives, reprise } from './routines.js';

const at = s => new Date(s);   // local time, like the server
const semaine = { weekdays: [1, 2, 3, 4, 5], from: 7, to: 20 };

test('no window set: the routines always run', () => {
  assert.equal(actives(at('2026-12-05T03:00'), null), true);
  assert.equal(reprise(at('2026-12-05T03:00'), null), null);
});

test('weekdays from 7 h to 20 h: off on Saturday, before 7 h and from 20 h', () => {
  assert.equal(actives(at('2026-12-03T06:59'), semaine), false);   // Thursday
  assert.equal(actives(at('2026-12-03T07:00'), semaine), true);
  assert.equal(actives(at('2026-12-03T19:59'), semaine), true);
  assert.equal(actives(at('2026-12-03T20:00'), semaine), false);
  assert.equal(actives(at('2026-12-05T10:00'), semaine), false);   // Saturday
});

test('they start again on Monday morning after a weekend', () => {
  assert.equal(reprise(at('2026-12-05T10:30'), semaine).getTime(), at('2026-12-07T07:00').getTime());
  assert.equal(reprise(at('2026-12-03T10:00'), semaine), null);
  assert.equal(reprise(at('2026-12-03T10:00'), { weekdays: [], from: 0, to: 24 }), null);
});

test('a window is checked before it is kept', () => {
  assert.deepEqual(clean({ weekdays: [5, 1, 1, '2'], from: 7, to: 20 }), { weekdays: [1, 2, 5], from: 7, to: 20 });
  assert.equal(clean(null), null);
  assert.throws(() => clean({ weekdays: [1], from: 20, to: 7 }));
  assert.throws(() => clean({ weekdays: [1], from: 0, to: 25 }));
});
