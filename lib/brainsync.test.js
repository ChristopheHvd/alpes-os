import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeBrainSync, githubToken } from './brainsync.js';

const sh = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brainsync-'));
  const origin = path.join(dir, 'origin.git'), other = path.join(dir, 'other'), mac = path.join(dir, 'mac');
  sh(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(dir, 'clone', '-q', origin, other);
  for (const c of [['config', 'user.email', 't@t'], ['config', 'user.name', 't']]) sh(other, ...c);
  fs.mkdirSync(path.join(other, 'brain', 'journal'), { recursive: true });
  fs.writeFileSync(path.join(other, 'brain', 'journal', 'todo.md'), '# Todo\n');
  sh(other, 'add', '.'); sh(other, 'commit', '-qm', 'un'); sh(other, 'push', '-q', 'origin', 'main');
  sh(dir, 'clone', '-q', origin, mac);
  const push = txt => { fs.writeFileSync(path.join(other, 'brain', 'journal', 'todo.md'), txt); sh(other, 'commit', '-qam', 'x'); sh(other, 'push', '-q', 'origin', 'main'); };
  return { mac, push };
}

test('the other Mac pushed: the clone catches up', () => {
  const { mac, push } = setup();
  push('# Todo\n\n- [x] Accord-cadre signé\n');
  const s = makeBrainSync(mac).sync();
  assert.equal(s.ok, true); assert.equal(s.maj, true);
  assert.match(fs.readFileSync(path.join(mac, 'brain', 'journal', 'todo.md'), 'utf8'), /Accord-cadre/);
});

test('the curator holds its lock: nothing is pulled', () => {
  const { mac, push } = setup();
  push('# Todo\n\n- [x] B\n');
  fs.mkdirSync(path.join(mac, 'brain', 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(mac, 'brain', 'inbox', 'curator.lock'), '');
  const b = makeBrainSync(mac);
  assert.equal(b.sync().maj, undefined);
  assert.equal(b.alerte(), null);
  assert.doesNotMatch(fs.readFileSync(path.join(mac, 'brain', 'journal', 'todo.md'), 'utf8'), /B/);
});

test('a local change in the way: says how far behind, never merges', () => {
  const { mac, push } = setup();
  push('# Todo\n\n- [x] C\n');
  fs.writeFileSync(path.join(mac, 'brain', 'journal', 'todo.md'), '# Todo\n\nlocal\n');
  const b = makeBrainSync(mac);
  const s = b.sync();
  assert.equal(s.ok, false); assert.equal(s.retard, 1);
  assert.match(b.alerte(), /1 commit\(s\) de retard/);
  assert.match(fs.readFileSync(path.join(mac, 'brain', 'journal', 'todo.md'), 'utf8'), /local/);
});

test('the token comes from the environment, else from Claude Code settings', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  assert.equal(githubToken({ env: { GH_TOKEN: 'a' }, home }), 'a');
  assert.equal(githubToken({ env: {}, home }), null);
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { GH_TOKEN: 'b' } }));
  assert.equal(githubToken({ env: {}, home }), 'b');
});

test('GitHub unreachable: the lag is unknown and the routines are warned', () => {
  const { mac } = setup();
  spawnSync('git', ['remote', 'set-url', 'origin', '/nowhere'], { cwd: mac });
  const b = makeBrainSync(mac);
  assert.equal(b.sync().retard, null);
  assert.match(b.alerte(), /peut-être du retard/);
});
