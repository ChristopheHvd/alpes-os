import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickWeekDay, groupCards, makeBoard } from './board.js';

test('Semaine pro skips a training day and picks the lightest day of next week', () => {
  // Thursday 3 December 2026: next week runs from Monday 7 to Friday 11
  const events = [
    { start: '2026-12-07T09:00:00+01:00', end: '2026-12-07T12:00:00+01:00' },
    { start: '2026-12-08T09:00:00+01:00', end: '2026-12-08T10:00:00+01:00' },
    { start: '2026-12-09', end: '2026-12-11', allDay: true },   // training, Wednesday and Thursday
    { start: '2026-12-11T09:00:00+01:00', end: '2026-12-11T17:00:00+01:00' },
  ];
  assert.equal(pickWeekDay('2026-12-03', events), '2026-12-08');
  // tasks already postponed to a day weigh on it, so they spread over the week
  assert.equal(pickWeekDay('2026-12-03', events, { '2026-12-08': 3 }), '2026-12-07');
});

test('Semaine pro from a Monday goes to the Monday after', () => {
  assert.equal(pickWeekDay('2026-12-07', []), '2026-12-14');
});

test('cards group tasks by project, the most urgent project first', () => {
  const cards = groupCards([
    { t: 'TVA', s: 'Comptabilité', p: '' },
    { t: 'Point Julie', s: 'Signature App', p: 'm' },
    { t: 'Alerte', s: 'Signature App', p: 'h' },
    { t: 'Idée', s: '', p: '' },
  ]);
  assert.deepEqual(cards.map(c => c.proj), ['Signature App', 'Comptabilité', 'Sans projet']);
  assert.deepEqual(cards[0].tasks.map(t => t.t), ['Alerte', 'Point Julie']);
});

test('Fait keeps the order it is given', () => {
  const cards = groupCards([{ t: 'a', s: 'B', p: '' }, { t: 'b', s: 'A', p: 'h' }, { t: 'c', s: 'B', p: 'h' }], () => 0, { keepOrder: true });
  assert.deepEqual(cards.map(c => c.proj), ['B', 'A']);
  assert.deepEqual(cards[0].tasks.map(t => t.t), ['a', 'c']);
});

test('board state: a colour per project for good, postponed tasks come due on their day', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'board-')), 'board.json');
  const b = makeBoard(file);
  assert.equal(b.color('Signature App'), 0);
  assert.equal(b.color('BILEO'), 1);
  assert.equal(b.color('Signature App'), 0);
  b.snooze('Opter pour la TVA', '2026-12-08');
  b.snooze('Idée vidéo', null);
  assert.deepEqual(b.due('2026-12-07'), []);
  assert.deepEqual(b.due('2026-12-08'), ['Opter pour la TVA']);
  assert.deepEqual(b.someday().map(s => s.t), ['Idée vidéo']);
  assert.deepEqual(b.taken(), { '2026-12-08': 1 });
  const again = makeBoard(file);
  assert.equal(again.color('BILEO'), 1);
  assert.equal(again.snoozed('opter pour la tva').until, '2026-12-08');
});

test('the day a task was ticked is kept, then forgotten once reopened or old', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'board-')), 'board.json');
  const b = makeBoard(file);
  b.markDone('Envoyer le devis', '2026-12-03');
  assert.equal(makeBoard(file).doneDay('envoyer  le devis'), '2026-12-03');
  b.prune(new Set(), new Set(), '2026-12-10');
  assert.equal(b.doneDay('Envoyer le devis'), null);
  b.markDone('Relire', '2026-12-03');
  b.prune(new Set(['relire']), new Set(), '2026-11-27');
  assert.equal(b.doneDay('Relire'), null);
});
