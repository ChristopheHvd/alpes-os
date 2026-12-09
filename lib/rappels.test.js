import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRappels, localStamp } from './rappels.js';

const setup = (at = '2026-12-09T21:00') => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rappels-')), 'rappels.json');
  let t = new Date(at);
  return { file, r: makeRappels({ file, now: () => t }), go: x => { t = new Date(x); } };
};

test('local stamp is wall-clock minutes', () => {
  assert.equal(localStamp(new Date(2026, 11, 10, 18, 5)), '2026-12-10T18:05');
});

test('a reminder waits for its time, then is due', () => {
  const { r, go } = setup();
  r.add({ texte: '  Envoyer la facture   Sparks ', quand: '2026-12-10T18:00' });
  r.add({ texte: 'Relancer Simatis', quand: '2026-12-10T09:00' });
  let l = r.list();
  assert.deepEqual(l.rappels.map(x => x.texte), ['Relancer Simatis', 'Envoyer la facture Sparks']);
  assert.equal(l.rappels.some(x => x.echu), false);
  go('2026-12-10T18:00');
  l = r.list();
  assert.deepEqual(l.rappels.map(x => x.echu), [true, true]);
});

test('done, undone, snoozed and deleted', () => {
  const { r, go } = setup('2026-12-10T18:30');
  const id = r.add({ texte: 'Facture Sparks', quand: '2026-12-10T18:00' }).rappels[0].id;
  let l = r.act(id, { action: 'fait' });
  assert.equal(l.rappels.length, 0);
  assert.equal(l.faits[0].texte, 'Facture Sparks');
  l = r.act(id, { action: 'rouvrir' });
  assert.equal(l.rappels[0].echu, true);
  l = r.act(id, { action: 'reporter', quand: '2026-12-11T09:00' });
  assert.equal(l.rappels[0].echu, false);
  r.act(id, { action: 'fait' });
  go('2026-12-12T09:00');
  assert.equal(r.list().faits.length, 0, 'done more than a day ago: out of sight');
  l = r.act(id, { action: 'supprimer' });
  assert.equal(l.rappels.length + l.faits.length, 0);
});

test('bad input is refused, a hand-written file is read', () => {
  const { r, file } = setup();
  assert.throws(() => r.add({ texte: '', quand: '2026-12-10T18:00' }), /texte/);
  assert.throws(() => r.add({ texte: 'x', quand: 'demain soir' }), /date/);
  assert.throws(() => r.act('nope', { action: 'fait' }), /introuvable/);
  fs.writeFileSync(file, JSON.stringify({ rappels: [{ id: 'a1', texte: 'Écrit à la main', quand: '2026-12-09T20:00' }] }));
  assert.equal(r.list().rappels[0].echu, true);
});

test('a reminder joins the todo on its day, once, and closes when ticked there', () => {
  const { r, go } = setup('2026-12-09T21:00');
  r.add({ texte: 'Envoyer la facture Sparks', quand: '2026-12-10T18:00' });
  const added = [];
  const add = x => added.push(x.texte);
  assert.deepEqual(r.synchroTodo({ add }), { ajoutes: 0, fermes: 0 }, 'not before its day');
  go('2026-12-10T07:30');
  assert.deepEqual(r.synchroTodo({ add }), { ajoutes: 1, fermes: 0 });
  assert.deepEqual(r.synchroTodo({ add }), { ajoutes: 0, fermes: 0 }, 'once, even if he deletes the task');
  assert.deepEqual(added, ['Envoyer la facture Sparks']);
  const key = s => s.toLowerCase();
  assert.deepEqual(r.synchroTodo({ add, doneKeys: new Set(['envoyer la facture sparks']), key }), { ajoutes: 0, fermes: 1 });
  assert.equal(r.list().rappels.length, 0);
});
