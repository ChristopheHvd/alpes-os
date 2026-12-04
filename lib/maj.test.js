import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mettreAJour } from './maj.js';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const ok = ['true'], ko = ['sh', '-c', 'echo "npm ERR! réseau" >&2; exit 1'];

// a GitHub stand-in, the Mac's clone, and a second clone that pushes new versions
function depots() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maj-'));
  const origin = path.join(d, 'origin.git'), mac = path.join(d, 'mac'), dev = path.join(d, 'dev');
  execFileSync('git', ['init', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, dev]);
  for (const r of [dev]) { sh(r, 'config', 'user.email', 't@t'); sh(r, 'config', 'user.name', 't'); }
  fs.writeFileSync(path.join(dev, 'server.js'), 'console.log(1);\n');
  fs.writeFileSync(path.join(dev, 'package.json'), '{"v":1}\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'v1'); sh(dev, 'push', '-q', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, mac]);
  const pousser = (fichier, texte) => {
    fs.writeFileSync(path.join(dev, fichier), texte);
    sh(dev, 'add', fichier); sh(dev, 'commit', '-qm', fichier); sh(dev, 'push', '-q', 'origin', 'main');
  };
  return { mac, pousser, lire: f => fs.readFileSync(path.join(mac, f), 'utf8') };
}

test('a new version on GitHub is pulled at start-up', () => {
  const { mac, pousser, lire } = depots();
  pousser('server.js', 'console.log(2);\n');
  const st = mettreAJour({ root: mac, npm: ko });   // npm untouched: no dependency changed
  assert.equal(st.ok, true);
  assert.equal(st.change, true);
  assert.equal(lire('server.js'), 'console.log(2);\n');
  assert.deepEqual(JSON.parse(lire('output/maj.json')).change, true);
});

test('nothing new: nothing changes', () => {
  const { mac } = depots();
  const st = mettreAJour({ root: mac, npm: ko });
  assert.equal(st.ok, true);
  assert.equal(st.change, false);
});

test('npm install fails: the previous version comes back and the server still starts', () => {
  const { mac, pousser, lire } = depots();
  pousser('package.json', '{"v":1,"dependencies":{"x":"1"}}\n');
  const st = mettreAJour({ root: mac, npm: ko });
  assert.equal(st.ok, false);
  assert.equal(st.etape, 'npm ci');
  assert.match(st.message, /réseau/);
  assert.equal(lire('package.json'), '{"v":1}\n');
});

test('a version bump alone does not run npm install', () => {
  const { mac, pousser, lire } = depots();
  pousser('package.json', '{"version":"2.0.0","v":1}\n');
  const st = mettreAJour({ root: mac, npm: ko });   // npm would fail if it ran
  assert.equal(st.ok, true);
  assert.equal(st.change, true);
  assert.equal(lire('package.json'), '{"version":"2.0.0","v":1}\n');
});

test('a server.js that does not parse is not kept', () => {
  const { mac, pousser, lire } = depots();
  pousser('server.js', 'console.log(;\n');
  const st = mettreAJour({ root: mac, npm: ok });
  assert.equal(st.ok, false);
  assert.equal(st.etape, 'node --check server.js');
  assert.equal(lire('server.js'), 'console.log(1);\n');
});

test('local changes or another branch: no automatic update', () => {
  const { mac, pousser, lire } = depots();
  pousser('server.js', 'console.log(2);\n');
  fs.writeFileSync(path.join(mac, 'server.js'), 'console.log("local");\n');
  assert.match(mettreAJour({ root: mac, npm: ok }).message, /modifications locales/);
  assert.equal(lire('server.js'), 'console.log("local");\n');
  sh(mac, 'checkout', '-q', '--', 'server.js');
  sh(mac, 'checkout', '-qb', 'essai');
  assert.match(mettreAJour({ root: mac, npm: ok }).message, /branche essai/);
});

test('a package-lock.json rewritten by npm install on the Mac does not block the update', () => {
  const { mac, pousser, lire } = depots();
  pousser('package-lock.json', '{"lockfileVersion":3}\n');
  sh(mac, 'pull', '-q', '--ff-only');
  pousser('server.js', 'console.log(2);\n');
  fs.writeFileSync(path.join(mac, 'package-lock.json'), '{"lockfileVersion":3,"local":true}\n');
  const st = mettreAJour({ root: mac, npm: ko });
  assert.equal(st.ok, true);
  assert.equal(lire('server.js'), 'console.log(2);\n');
  assert.equal(lire('package-lock.json'), '{"lockfileVersion":3}\n');
});

test('GitHub out of reach: the server starts on the current version', () => {
  const { mac } = depots();
  sh(mac, 'remote', 'set-url', 'origin', path.join(os.tmpdir(), 'nulle-part.git'));
  const st = mettreAJour({ root: mac, npm: ok });
  assert.equal(st.ok, false);
  assert.equal(st.etape, 'git fetch');
});
