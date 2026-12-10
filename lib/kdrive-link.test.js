import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeKdriveLink } from './kdrive-link.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kdlink-'));
const creds = (file = 'kdrive.json') => { const d = tmp(); fs.writeFileSync(path.join(d, file), JSON.stringify({ token: 't' })); return d; };

// a fake kDrive: private space 5 > ALPES IA (151) > Sparks (820) > the deck (2659), paged
function fakeApi({ scope = true, existing = false } = {}) {
  const calls = [];
  const tree = { 5: [{ id: 151, name: 'ALPES IA' }], 151: [{ id: 820, name: 'Sparks' }], 820: [{ id: 824, name: 'autre.pdf' }, { id: 2659, name: 'Formation IA Sparks · décembre 2026.pdf' }] };
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url), method = o.method ?? 'GET';
    calls.push({ method, p: u.pathname, q: u.search, body: o.body ? JSON.parse(o.body) : null });
    const reply = (status, payload) => ({ ok: status < 300, status, text: async () => JSON.stringify(payload) });
    if (!scope) return reply(403, { result: 'error', error: { code: 'all_scopes' } });
    const list = u.pathname.match(/^\/3\/drive\/9\/files\/(\d+)\/files$/);
    if (list) {
      const all = tree[list[1]] ?? [];
      // two pages for the Sparks folder, so the cursor is followed
      if (list[1] === '820' && !u.searchParams.get('cursor')) return reply(200, { result: 'success', data: all.slice(0, 1), has_more: true, cursor: 'c2' });
      return reply(200, { result: 'success', data: list[1] === '820' ? all.slice(1) : all, has_more: false, cursor: null });
    }
    if (u.pathname === '/2/drive/9/files/2659/link') {
      if (method === 'POST' && existing) return reply(400, { result: 'error', error: { code: 'link_already_exists' } });
      if (method === 'POST') return reply(200, { result: 'success', data: { url: 'https://kdrive.infomaniak.com/app/share/9/abc' } });
      if (method === 'PUT') return reply(200, { result: 'success', data: true });
      return reply(200, { result: 'success', data: { url: 'https://kdrive.infomaniak.com/app/share/9/old' } });
    }
    return reply(500, { result: 'error', error: { description: `unexpected ${method} ${u.pathname}` } });
  };
  return calls;
}

function syncedDeck() {
  const root = tmp(), dir = path.join(root, 'ALPES IA', 'Sparks');
  fs.mkdirSync(dir, { recursive: true });
  // the name as macOS writes it, decomposed
  const file = path.join(dir, 'Formation IA Sparks · décembre 2026.pdf'.normalize('NFD'));
  fs.writeFileSync(file, '%PDF');
  return { root, file };
}

test('the synced path leads to the file id, which gets a public link for 30 days', async () => {
  const real = globalThis.fetch;
  try {
    const calls = fakeApi();
    const { root, file } = syncedDeck();
    const now = Date.parse('2026-12-10T12:00:00Z');
    const r = await makeKdriveLink(creds(), { driveId: 9, syncRoot: root, now: () => now }).share(file);
    assert.equal(r.lien, 'https://kdrive.infomaniak.com/app/share/9/abc');
    assert.equal(r.expire, '2027-01-09');
    assert.ok(calls.some(c => c.q === '?cursor=c2'));
    const post = calls.find(c => c.method === 'POST');
    assert.deepEqual(post.body, { right: 'public', can_download: true, can_edit: false, can_request_access: false, valid_until: now / 1000 + 30 * 86400 });
  } finally { globalThis.fetch = real; }
});

test('a file already shared keeps its link with the new deadline', async () => {
  const real = globalThis.fetch;
  try {
    const calls = fakeApi({ existing: true });
    const { root, file } = syncedDeck();
    const r = await makeKdriveLink(creds(), { driveId: 9, syncRoot: root }).share(file);
    assert.equal(r.lien, 'https://kdrive.infomaniak.com/app/share/9/old');
    assert.ok(calls.some(c => c.method === 'PUT' && c.body.valid_until));
  } finally { globalThis.fetch = real; }
});

test('a token without the drive scope says how to get one; a file outside the sync is refused', async () => {
  const real = globalThis.fetch;
  try {
    fakeApi({ scope: false });
    const { root, file } = syncedDeck();
    await assert.rejects(makeKdriveLink(creds('infomaniak.json'), { driveId: 9, syncRoot: root }).share(file), /scope drive/);
    const outside = path.join(tmp(), 'x.pdf'); fs.writeFileSync(outside, 'x');
    await assert.rejects(makeKdriveLink(creds(), { driveId: 9, syncRoot: root }).share(outside), /hors du kDrive/);
  } finally { globalThis.fetch = real; }
});
