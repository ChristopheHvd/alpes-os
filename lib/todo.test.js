import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTodo, tidyTodo } from './todo.js';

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

test('"Plus tard" keeps open tasks only: closed there or in a day, a task leaves it', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-')), 'todo.md');
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(file, `# Todo

## Plus tard

- [x] Revoir la présentation du séminaire Kairos — Partenariat Marc Tabouret !!
- [ ] Envoyer l'accord-cadre à Marc — Partenariat Marc Tabouret !
- [-] Relire les demandes RC Pro — Administratif
- [ ] Rédiger le livre blanc n° 2

## 2000-01-04

- [x] Envoyer l'accord-cadre à Marc — Partenariat Marc Tabouret !
`);
  assert.deepEqual(readTodo(file).later.map(i => i.t), ['Rédiger le livre blanc n° 2']);
  const t = tidyTodo(file);
  assert.deepEqual(t.later.map(i => i.t), ['Rédiger le livre blanc n° 2']);
  assert.ok(t.items.some(i => i.t.startsWith('Revoir la présentation') && i.done));
  const md = fs.readFileSync(file, 'utf8');
  assert.match(md, new RegExp(`## ${today}[\\s\\S]*- \\[-\\] Relire les demandes RC Pro`));
  assert.doesNotMatch(md.split(`## ${today}`)[0], /Kairos|accord-cadre|RC Pro/);
});

test('a task the stand-up marks [~] stays open, in progress, and survives every save', async () => {
  const { writeTodo, setDone, setWip } = await import('./todo.js');
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-')), 'todo.md');
  fs.writeFileSync(file, `# Todo

## ${today}

- [~] Ébaucher l'architecture GitHub — Stratège Pharma !!
- [ ] Ajouter le logo Sparks — Formation Sparks !

## 2000-01-02

- [~] Préparer le point de décision — Signature App
`);
  let t = readTodo(file);
  assert.deepEqual(t.items.map(i => [i.t, i.wip, i.done]), [["Ébaucher l'architecture GitHub", true, false], ['Ajouter le logo Sparks', false, false]]);
  assert.equal(t.items[0].p, 'h');
  assert.deepEqual(t.carried.map(i => [i.t, i.wip]), [['Préparer le point de décision', true]]);

  // the dashboard sends items without the flag: the [~] must not be lost
  t = writeTodo(file, t.items.map(({ wip, ...i }) => i));
  assert.match(fs.readFileSync(file, 'utf8'), /- \[~\] Ébaucher l'architecture GitHub — Stratège Pharma !!/);

  // the stand-up's tidy carries a started task over, still in progress
  t = tidyTodo(file);
  assert.ok(t.items.some(i => i.t === 'Préparer le point de décision' && i.wip));
  assert.match(fs.readFileSync(file, 'utf8'), /- \[>\] Préparer le point de décision/);

  t = setWip(file, "Ébaucher l'architecture GitHub", false);
  assert.equal(t.items.find(i => i.t.startsWith('Ébaucher')).wip, false);
  t = setWip(file, "Ébaucher l'architecture GitHub", true);
  t = setDone(file, "Ébaucher l'architecture GitHub");
  assert.match(fs.readFileSync(file, 'utf8'), /- \[x\] Ébaucher/);
});
