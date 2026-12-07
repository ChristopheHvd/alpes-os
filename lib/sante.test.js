import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSante, readList, verdict } from './sante.js';

const H = 3600e3, NOW = Date.parse('2026-12-07T15:00:00Z');
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sante-'));
const run = (conclusion, iso) => ({ conclusion, run_started_at: iso, created_at: iso, html_url: 'https://github.com/o/r/actions/runs/1' });

function setup({ list, token = 'github_pat_x', responses }) {
  const d = dir();
  fs.writeFileSync(path.join(d, 'sante.json'), JSON.stringify(list));
  if (token) fs.writeFileSync(path.join(d, 'github-sante.json'), JSON.stringify({ token }));
  const calls = [];
  const fetch = async (url, opt) => {
    calls.push({ url, auth: opt.headers.Authorization });
    const [status, body] = responses(url);
    return { ok: status < 300, status, json: async () => body };
  };
  const s = makeSante({ configFile: path.join(d, 'sante.json'), exampleFile: path.join(d, 'none.json'), tokenFile: path.join(d, 'github-sante.json'), fetch, now: () => NOW, env: {} });
  return { s, calls };
}

test('green on success, red on anything else, stale past 26 h', () => {
  assert.equal(verdict(run('success', '2026-12-07T06:43:00Z'), { now: NOW, maxAgeHours: 26 }).etat, 'ok');
  const ko = verdict(run('failure', '2026-12-07T06:43:00Z'), { now: NOW, maxAgeHours: 26 });
  assert.equal(ko.etat, 'echec'); assert.equal(ko.libelle, 'En échec'); assert.equal(ko.perime, false);
  assert.equal(verdict(run('cancelled', '2026-12-07T06:43:00Z'), { now: NOW, maxAgeHours: 26 }).etat, 'echec');
  const old = verdict(run('success', new Date(NOW - 27 * H).toISOString()), { now: NOW, maxAgeHours: 26 });
  assert.equal(old.perime, true); assert.equal(old.ageHeures, 27);
  assert.equal(verdict(null, { now: NOW, maxAgeHours: 26 }).etat, 'inconnu');
});

test('the list drops malformed entries and defaults the branch to main', () => {
  const d = dir(), f = path.join(d, 'sante.json');
  fs.writeFileSync(f, JSON.stringify({ apps: [{ name: 'Signature', repo: 'ChristopheHvd/signature-app', workflow: 'Santé prod' }, { repo: 'pas un repo', workflow: 'x' }, { repo: 'a/b' }] }));
  const { apps, maxAgeHours } = readList(f, f);
  assert.deepEqual(apps, [{ name: 'Signature', repo: 'ChristopheHvd/signature-app', workflow: 'Santé prod', branch: 'main' }]);
  assert.equal(maxAgeHours, 26);
});

test('a workflow named as on GitHub is resolved once, then its last finished run on main is read', async () => {
  const { s, calls } = setup({
    list: { apps: [{ name: 'Signature', repo: 'ChristopheHvd/signature-app', workflow: 'Santé prod' }] },
    responses: url => url.endsWith('/actions/workflows?per_page=100')
      ? [200, { workflows: [{ id: 42, name: 'CI' }, { id: 77, name: 'Santé prod' }] }]
      : [200, { workflow_runs: [run('success', '2026-12-07T06:43:00Z')] }],
  });
  const e = await s.etat();
  assert.equal(e.acces, true);
  assert.equal(e.apps[0].etat, 'ok');
  assert.equal(e.apps[0].url, 'https://github.com/o/r/actions/runs/1');
  assert.match(calls[1].url, /\/repos\/ChristopheHvd\/signature-app\/actions\/workflows\/77\/runs\?branch=main&status=completed&per_page=1$/);
  assert.equal(calls[1].auth, 'Bearer github_pat_x');
  await s.etat();
  assert.equal(calls.length, 2, 'cached for 5 minutes');
  await s.etat({ force: true });
  assert.equal(calls.length, 3, 'forced refresh asks again, workflow id kept');
});

test('a workflow file is used as is', async () => {
  const { s, calls } = setup({
    list: { apps: [{ repo: 'o/r', workflow: 'sante-prod.yml' }] },
    responses: () => [200, { workflow_runs: [] }],
  });
  const e = await s.etat();
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /workflows\/sante-prod\.yml\/runs/);
  assert.equal(e.apps[0].etat, 'inconnu');
});

test('no token: nothing is asked of GitHub', async () => {
  const { s, calls } = setup({ list: { apps: [{ repo: 'o/r', workflow: 'x.yml' }] }, token: null, responses: () => [200, {}] });
  const e = await s.etat();
  assert.equal(e.acces, false);
  assert.equal(calls.length, 0);
});

test('a refused token says why and keeps the last known run', async () => {
  let status = 200;
  const { s } = setup({
    list: { apps: [{ repo: 'o/r', workflow: 'x.yml' }] },
    responses: () => [status, { workflow_runs: [run('success', '2026-12-07T06:43:00Z')] }],
  });
  await s.etat();
  status = 401;
  const e = await s.etat({ force: true });
  assert.equal(e.apps[0].etat, 'ok');
  assert.match(e.apps[0].erreur, /expiré ou faux/);
});

test('a workflow renamed in its file is found by the name its runs carry', async () => {
  const { s, calls } = setup({
    list: { apps: [{ repo: 'o/r', workflow: 'Santé prod' }] },
    responses: url => url.endsWith('/actions/workflows?per_page=100') ? [200, { workflows: [{ id: 9, name: 'App Health Check' }] }]
      : url.endsWith('/actions/runs?per_page=100') ? [200, { workflow_runs: [{ name: 'CI', workflow_id: 1 }, { name: 'Santé prod', workflow_id: 9 }] }]
      : [200, { workflow_runs: [run('success', '2026-12-07T06:43:00Z')] }],
  });
  const e = await s.etat();
  assert.equal(e.apps[0].etat, 'ok');
  assert.match(calls[2].url, /workflows\/9\/runs/);
});
