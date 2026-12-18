import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeDepotMobile } from './depot-mobile.js';
import worker, { checkTache } from '../workers/depot-mobile/src/index.js';

// --- the Worker, against a real in-memory SQLite behind a D1-shaped wrapper ---
function fakeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(new URL('../workers/depot-mobile/schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => db.prepare(sql).run(...args),
    all: async () => ({ results: db.prepare(sql).all(...args).map(r => ({ ...r })) }),
  });
  return { db, rows: { get size() { return db.prepare('SELECT count(*) AS n FROM taches').get().n; } }, prepare: sql => stmt(sql), batch: async l => { for (const x of l) await x.run(); } };
}
const env = () => ({ DB: fakeDb(), DEPOT_TOKEN: 'depot-secret', RELEVE_TOKEN: 'releve-secret', RELEVE_TOKEN_MINI: 'mini-secret' });
const call = (e, method, p, token, body) => worker.fetch(new Request(`https://x.dev${p}`, {
  method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
}), e);

test('the phone token deposits but cannot read', async () => {
  const e = env();
  assert.equal((await call(e, 'POST', '/taches', 'depot-secret', { id: 'abc123', texte: 'Relancer Simatis', quand: '2026-12-18T09:00' })).status, 201);
  assert.equal((await call(e, 'POST', '/taches/prendre', 'depot-secret')).status, 401);
  assert.equal((await call(e, 'POST', '/taches', 'releve-secret', { id: 'abc124', texte: 'x' })).status, 401);
  assert.equal((await call(e, 'POST', '/taches', 'faux', { id: 'abc125', texte: 'x' })).status, 401);
  assert.equal(e.DB.rows.size, 1);
});

test('a resend with the same id is stored once, and a read-and-clear empties the box', async () => {
  const e = env();
  for (let i = 0; i < 2; i++) await call(e, 'POST', '/taches', 'depot-secret', { id: 'abc123', texte: 'Devis Bileo' });
  const { taches } = await (await call(e, 'POST', '/taches/prendre', 'releve-secret')).json();
  assert.deepEqual(taches.map(t => [t.texte, t.quand]), [['Devis Bileo', null]]);
  await call(e, 'POST', '/taches/relevees', 'releve-secret', { ids: ['abc123'] });
  await call(e, 'POST', '/taches/relevees', 'mini-secret', { ids: ['abc123'] });
  assert.equal(e.DB.rows.size, 0);
});

test('every Mac gets every task, and it is deleted once all have filed it', async () => {
  const e = env();
  await call(e, 'POST', '/taches', 'depot-secret', { id: 'abc123', texte: 'Devis Bileo', quand: '2026-12-18T09:00' });
  const take = async t => (await (await call(e, 'POST', '/taches/prendre', t)).json()).taches.map(x => x.id);
  assert.deepEqual(await take('releve-secret'), ['abc123']);
  assert.deepEqual(await take('mini-secret'), ['abc123']);
  await call(e, 'POST', '/taches/relevees', 'releve-secret', { ids: ['abc123'] });
  assert.deepEqual(await take('releve-secret'), [], 'a Mac does not get back what it filed');
  assert.deepEqual(await take('mini-secret'), ['abc123'], 'the other Mac still gets it');
  assert.equal(e.DB.rows.size, 1);
  await call(e, 'POST', '/taches/relevees', 'mini-secret', { ids: ['abc123', 'abc123'] });
  assert.equal(e.DB.rows.size, 0);
});

test('a task no Mac picks up is dropped after two weeks', async () => {
  const e = env();
  await call(e, 'POST', '/taches', 'depot-secret', { id: 'old123', texte: 'Ancienne' });
  e.DB.db.prepare("UPDATE taches SET recue = '2020-01-01T00:00:00.000Z'").run();
  await call(e, 'POST', '/taches', 'depot-secret', { id: 'new123', texte: 'Récente' });
  await call(e, 'POST', '/taches/relevees', 'releve-secret', { ids: ['new123'] });
  assert.deepEqual(e.DB.db.prepare('SELECT id FROM taches').all().map(r => r.id), ['new123']);
});

test('bad tasks are refused', () => {
  assert.match(checkTache({ id: 'abc123', texte: '  ' }).error, /texte/);
  assert.match(checkTache({ id: 'x', texte: 'a' }).error, /identifiant/);
  assert.match(checkTache({ id: 'abc123', texte: 'a', quand: 'demain' }).error, /date/);
  assert.deepEqual(checkTache({ id: 'abc123', texte: ' a  b ', priorite: 'zz', projet: ' Simatis ' }).tache,
    { id: 'abc123', texte: 'a b', quand: null, projet: 'Simatis', priorite: '' });
});

// --- AlpesOS side ---
function setup(taches) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depot-'));
  const credentials = path.join(dir, 'depot.json');
  fs.writeFileSync(credentials, JSON.stringify({ url: 'https://box.dev/', token: 'releve-secret' }));
  const calls = [], classees = [];
  let ackOk = true;
  const f = async (url, o = {}) => {
    calls.push([o.method ?? 'GET', url, o.headers?.authorization]);
    if (url.endsWith('/relevees')) return { ok: ackOk, status: ackOk ? 200 : 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ taches }) };
  };
  const d = makeDepotMobile({ credentials, state: path.join(dir, 'out', 'state.json'), classer: t => classees.push(t.texte), fetch: f });
  return { d, calls, classees, credentials, failAck: () => { ackOk = false; }, okAck: () => { ackOk = true; } };
}

test('inactive without credentials', async () => {
  const { d, calls, credentials } = setup([]);
  fs.rmSync(credentials);
  assert.deepEqual(await d.passe(), { actif: false });
  assert.equal(calls.length, 0);
});

test('waiting tasks are filed then acknowledged with the read token', async () => {
  const { d, calls, classees } = setup([{ id: 'a1b2c3', texte: 'Devis Bileo' }, { id: 'd4e5f6', texte: 'Relancer Simatis', quand: '2026-12-18T09:00' }]);
  const r = await d.passe();
  assert.equal(r.classees, 2);
  assert.deepEqual(classees, ['Devis Bileo', 'Relancer Simatis']);
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [['POST', 'https://box.dev/taches/prendre'], ['POST', 'https://box.dev/taches/relevees']]);
  assert.ok(calls.every(c => c[2] === 'Bearer releve-secret'));
});

test('a lost acknowledgement never files a task twice', async () => {
  const s = setup([{ id: 'a1b2c3', texte: 'Devis Bileo' }]);
  s.failAck();
  await assert.rejects(s.d.passe(), /accusé/);
  s.okAck();
  await s.d.passe();
  assert.deepEqual(s.classees, ['Devis Bileo']);
});
