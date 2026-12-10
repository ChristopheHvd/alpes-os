import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSwissTransfer } from './swisstransfer.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'swiss-'));
const creds = (file = 'swisstransfer.json') => { const d = tmp(); fs.writeFileSync(path.join(d, file), JSON.stringify({ token: 't' })); return d; };

// a fake API: one transfer, presigned URLs on a storage host, etags per chunk
function fakeApi({ scope = true } = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url), method = o.method ?? 'GET';
    const body = typeof o.body === 'string' ? JSON.parse(o.body) : o.body;
    calls.push({ method, host: u.host, p: u.pathname, body, auth: o.headers?.Authorization });
    const ok = data => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ result: 'success', data }) });
    if (!scope) return { ok: false, status: 403, headers: new Headers(), text: async () => JSON.stringify({ result: 'error', error: { code: 'all_scopes' } }) };
    if (u.host === 'storage.test') return { ok: true, status: 200, headers: new Headers({ etag: `"e${u.searchParams.get('i')}"` }), text: async () => '' };
    const p = u.pathname.replace('/api/1', '');
    if (p === '/transfers' && method === 'POST') return ok({ id: 'T1', files: body.files.map((f, i) => ({ id: `F${i + 1}`, path: f.path, size: f.size })) });
    const chunk = p.match(/\/chunks\/(\d+)$/);
    if (method === 'POST' && /^\/transfers\/T1\/files\/F\d/.test(p)) return ok({ url: `https://storage.test/put?i=${chunk?.[1] ?? 0}` });
    if (method === 'PATCH' && /^\/transfers\/T1\/files\/F\d$/.test(p)) return ok(true);
    if (method === 'PATCH' && p === '/transfers/T1') return ok(body.status === 'completed' ? { link: { id: 'L1' } } : true);
    return { ok: false, status: 500, headers: new Headers(), text: async () => `unexpected ${method} ${p}` };
  };
  return calls;
}

test('a link transfer: no recipient, each file to its presigned URL, then closed into a link', async () => {
  const real = globalThis.fetch;
  try {
    const calls = fakeApi();
    const d = tmp(), small = path.join(d, 'Support Sparks.pdf'), big = path.join(d, 'video.mp4');
    fs.writeFileSync(small, 'x'.repeat(10));
    fs.writeFileSync(big, 'y'.repeat(25));
    const st = makeSwissTransfer(creds(), { chunk: 10, chunkOver: 12 });
    const r = await st.share({ files: [small, big], title: 'Formation' });
    assert.equal(r.lien, 'https://swisstransfer.infomaniak.com/dl/L1');
    assert.deepEqual(r.fichiers, ['Support Sparks.pdf', 'video.mp4']);
    const created = calls.find(c => c.p === '/api/1/transfers');
    assert.deepEqual(created.body.recipients, []);
    assert.equal(created.body.expires_in_days, 30);
    assert.deepEqual(created.body.files.map(f => [f.path, f.size, f.mime_type]), [['Support Sparks.pdf', 10, 'application/pdf'], ['video.mp4', 25, 'video/mp4']]);
    // the small file goes in one PUT, the big one in three chunks whose etags close it
    assert.equal(calls.filter(c => c.host === 'storage.test').length, 4);
    assert.deepEqual(calls.find(c => c.method === 'PATCH' && c.p.endsWith('/files/F2')).body.etags.map(e => e.chunk_index), [1, 2, 3]);
    assert.ok(calls.filter(c => c.host !== 'storage.test').every(c => c.auth === 'Bearer t'));
    assert.ok(calls.filter(c => c.host === 'storage.test').every(c => !c.auth));
  } finally { globalThis.fetch = real; }
});

test('a token without the swisstransfer scope says how to get one', async () => {
  const real = globalThis.fetch;
  try {
    fakeApi({ scope: false });
    const f = path.join(tmp(), 'a.pdf'); fs.writeFileSync(f, 'x');
    await assert.rejects(makeSwissTransfer(creds('infomaniak.json')).share({ files: [f] }), /droit « swisstransfer »/);
    await assert.rejects(makeSwissTransfer(tmp()).share({ files: [f] }), /swisstransfer\.json/);
  } finally { globalThis.fetch = real; }
});
