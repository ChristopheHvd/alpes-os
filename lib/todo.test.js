import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTodo } from './todo.js';

test('a task ticked on a later day is not carried again from an older day', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-')), 'todo.md');
  fs.writeFileSync(file, `# Todo

## Plus tard


## 2000-01-03

- [x] Envoyer le résumé à Margot — Signature App
- [ ] Livrer la version corrigée — Signature App

## 2000-01-02

- [ ] Envoyer le résumé à Margot — Signature App
- [ ] Tester sous Safari — Signature App
`);
  const t = readTodo(file);
  assert.deepEqual(t.carried.map(i => i.t).sort(), ['Livrer la version corrigée', 'Tester sous Safari']);
});

test('board moves: postpone, bring back, tick a carried task, list what is done this week', async () => {
  const { snoozeTask, wakeTasks, setDone, recentDone } = await import('./todo.js');
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-')), 'todo.md');
  fs.writeFileSync(file, `# Todo

## Plus tard

- [ ] Rédiger le livre blanc n° 3

## ${today}

- [ ] Opter pour la TVA — Comptabilité
- [ ] Corriger l'alerte — Signature App !!

## 2000-01-02

- [ ] Tester sous Safari — Signature App
`);
  let t = snoozeTask(file, 'Opter pour la TVA');
  assert.deepEqual(t.items.map(i => i.t), ["Corriger l'alerte"]);
  assert.equal(t.later[0].t, 'Opter pour la TVA');
  assert.equal(t.later[0].s, 'Comptabilité');

  t = wakeTasks(file, ['Opter pour la TVA']);
  assert.equal(t.items[0].t, 'Opter pour la TVA');
  assert.ok(!t.later.some(i => i.t === 'Opter pour la TVA'));

  t = setDone(file, 'Tester sous Safari');
  assert.ok(!t.carried.some(i => i.t === 'Tester sous Safari'));
  t = setDone(file, 'Rédiger le livre blanc n° 3');
  assert.ok(t.items.some(i => i.t === 'Rédiger le livre blanc n° 3' && i.done));
  assert.deepEqual(recentDone(file, 7, today).map(i => i.t), ['Rédiger le livre blanc n° 3']);

  t = setDone(file, 'Tester sous Safari', false);
  assert.ok(t.carried.some(i => i.t === 'Tester sous Safari'));
});
