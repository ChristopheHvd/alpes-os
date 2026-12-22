import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { makeSendLog, bounceOf } from './mailsend.js';
import { makeMail, threadRoot, ownText, attachable } from './mail.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mailsend-'));

test('the daily cap holds across instances and resets the next day', () => {
  const file = path.join(tmp(), 'sent.json');
  let now = new Date('2026-11-11T09:00:00+01:00');
  const log = makeSendLog(file, { cap: 2, now: () => now });
  const a = log.start({ to: 'a@x.fr', subject: 's' });
  log.finish(a, 'a@x.fr', { status: 'envoye' });
  log.start({ to: 'b@x.fr', subject: 's' });
  assert.equal(log.remaining(), 0);
  assert.throws(() => makeSendLog(file, { cap: 2, now: () => now }).start({ to: 'c@x.fr' }), /plafond du jour/);
  now = new Date('2026-11-12T00:30:00+01:00');
  assert.equal(log.remaining(), 2);
});

test('an API refusal frees its slot, an uncertain failure does not', () => {
  const log = makeSendLog(path.join(tmp(), 'sent.json'), { cap: 1 });
  const at = log.start({ to: 'a@x.fr' });
  log.finish(at, 'a@x.fr', { status: 'echec' });
  assert.equal(log.remaining(), 1);
  const at2 = log.start({ to: 'a@x.fr' });
  log.finish(at2, 'a@x.fr', { status: 'incertain' });
  assert.equal(log.remaining(), 0);
});

test('one valid address per send, and never one that bounced', () => {
  const log = makeSendLog(path.join(tmp(), 'sent.json'));
  assert.throws(() => log.start({ to: 'a@x.fr, b@x.fr' }), /une seule adresse/);
  assert.throws(() => log.start({ to: 'pas une adresse' }), /une seule adresse/);
  assert.equal(log.recordBounce('Bad@X.fr', { reason: '5.1.1 user unknown' }), true);
  assert.ok(log.isBounced('bad@x.fr'));
  assert.throws(() => log.start({ to: 'bad@x.fr' }), /déjà rebondi/);
  assert.equal(log.recordBounce('nope'), false);
});

test('bounceOf reads the failed recipient of a DSN and ignores ordinary mail', () => {
  const dsn = {
    from: 'MAILER-DAEMON@smtp.infomaniak.ch', subject: 'Undelivered Mail Returned to Sender',
    headers: { 'content-type': 'multipart/report; report-type=delivery-status; boundary="x"' },
    body: 'This is the mail system.\n\n<jean@acme.fr>: host mx.acme.fr said: 550 5.1.1 unknown\n\nFinal-Recipient: rfc822; jean@acme.fr\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 <jean@acme.fr>: Recipient address rejected',
  };
  const b = bounceOf(dsn, { self: 'christophe@alpes-ia.fr' });
  assert.deepEqual(b.recipients, ['jean@acme.fr']);
  assert.match(b.reason, /550 5\.1\.1/);
  assert.equal(bounceOf({ from: 'jean@acme.fr', subject: 'Re: votre offre', body: 'Bonjour, oui volontiers' }), null);
  // a delay notice is not a failure
  assert.equal(bounceOf({ from: 'postmaster@acme.fr', subject: 'Delivery Status Notification (Delay)', body: 'Final-Recipient: rfc822; jean@acme.fr\nStatus: 4.4.7' }), null);
  assert.deepEqual(bounceOf({ from: 'mailer-daemon@x.fr', subject: 'x', headers: { 'x-failed-recipients': 'paul@b.fr' }, body: '' }).recipients, ['paul@b.fr']);
});

test('thread uids decode to their root message', () => {
  const id = zlib.deflateSync(Buffer.from('thread;591@eJzz9HPyjwAABGYBgQ--@INBOX')).toString('base64').replace(/=/g, '-').replace(/\//g, '_');
  assert.equal(threadRoot(id), '591@eJzz9HPyjwAABGYBgQ--');
  assert.equal(threadRoot('garbage'), null);
});

test('ownText drops the quoted history', () => {
  assert.equal(ownText('Merci !\r\n\r\nLe 10 nov. 2026, Jean a écrit :\r\n> avant'), 'Merci !');
});

// a fake Mail API: the mailbox, one folder, a thread, and drafts
function fakeApi({ drafts = [] } = {}) {
  const calls = [];
  const box = { uuid: 'MB', email: 'christophe@alpes-ia.fr', hosting_id: 42, mailbox: 'christophe' };
  const thread = { uid: 'T1', messages_count: 1, unseen_messages: 1, date: new Date().toISOString(), subject: 'Devis',
    messages: [{ uid: '7@F1', date: new Date().toISOString(), subject: 'Devis', preview: 'Bonjour', from: [{ email: 'jean@acme.fr', name: 'Jean' }] }] };
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url), p = u.pathname.replace('/api', ''), method = o.method ?? 'GET';
    const body = o.body && !Buffer.isBuffer(o.body) ? JSON.parse(o.body) : null;
    calls.push({ method, p, body, headers: o.headers });
    const ok = data => ({ ok: true, status: 200, text: async () => JSON.stringify({ result: 'success', data }) });
    if (p === '/mailbox') return ok([{ uuid: 'OTHER', email: 'perso@ikmail.com' }, box]);
    if (u.host === 'api.infomaniak.com' && p === '/1/mail_hostings/42/mailboxes/christophe/signatures') {
      return ok({ default_signature_id: 9, signatures: [{ id: 3, name: 'Perso', content: '<b>Moi</b>', is_default: false }, { id: 9, name: 'AlpesIA', content: '<p>Christophe Havard<br>AlpesIA</p>', is_default: true }] });
    }
    if (p === '/mail/MB/folder') return ok([{ id: 'F1', name: 'INBOX', role: 'INBOX' }, { id: 'DR', name: 'Drafts', role: 'DRAFT' }]);
    if (p === '/mail/MB/folder/DR/message') return ok({ threads: drafts.map(m => ({ uid: `T${m.uid}`, messages: [m] })) });
    if (p.startsWith('/mail/MB/folder/DR/message/')) return ok({ body: { type: 'text/html', value: '<p>Texte retouché</p>' } });
    if (p === '/mail/MB/folder/F1/message') return ok({ threads: [thread] });
    if (p === '/mail/MB/folder/F1/message/7') return ok({ uid: '7@F1', date: thread.date, from: thread.messages[0].from, headers: { from: 'Jean <jean@acme.fr>', subject: 'Devis' }, body: { type: 'text/plain', value: 'Bonjour\n> cité' } });
    if (p === '/mail/MB/draft/attachment' && method === 'POST') return ok({ uuid: `A${calls.filter(c => c.p === p).length}` });
    if (p === '/mail/MB/draft' && method === 'POST') return ok({ uuid: 'D1', uid: '1@DR' });
    if (p === '/mail/MB/draft/D1' && method === 'GET') return ok({ uuid: 'D1', attachments: [{ uuid: 'KEPT' }] });
    if (p === '/mail/MB/draft/D1' && method === 'PUT') return ok({ uuid: 'D1', uid: '2@DR' });
    if (p === '/mail/MB/draft/GONE') return { ok: false, status: 404, text: async () => JSON.stringify({ result: 'error', error: { code: 'draft__not_found', description: 'Draft not found' } }) };
    return { ok: false, status: 500, text: async () => `unexpected ${method} ${p}` };
  };
  return calls;
}
const creds = () => { const d = tmp(); fs.writeFileSync(path.join(d, 'infomaniak.json'), JSON.stringify({ token: 't' })); return d; };

test('the mail module reads the configured mailbox and keeps the Gmail shape', async () => {
  const realFetch = globalThis.fetch;
  try {
    fakeApi();
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr' });
    const g = await mail.flagged({ maxThreads: 5 });
    assert.equal(g.total, 1);
    assert.deepEqual(Object.keys(g.threads[0]).sort(), ['addr', 'bucket', 'count', 'date', 'from', 'id', 'known', 'snippet', 'subject', 'unread', 'url', 'why'].sort());
    assert.equal(g.threads[0].from, 'Jean');
    assert.equal(g.unread, 1);
    const t = await mail.threadText('T1');
    assert.deepEqual(t.map(m => m.texte), ['Bonjour']);
    assert.deepEqual(await mail.createDraft({ to: 'Jean <jean@acme.fr>', subject: 's', body: 'b' }), { id: 'D1', messageId: '1@DR', format: 'html', signature: 'AlpesIA' });
    await assert.rejects(mail.updateDraft('GONE', { to: 'a@b.fr', subject: 's', body: 'b' }), /n'existe plus/);
  } finally { globalThis.fetch = realFetch; }
});

test('send needs an explicit confirmation, sends plain text and logs it', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeApi();
    const sendLog = makeSendLog(path.join(tmp(), 'sent.json'), { cap: 1 });
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr', fromName: 'Christophe Havard', sendLog });
    await assert.rejects(mail.send({ to: 'jean@acme.fr', subject: 's', body: 'b' }), /non confirmé/);
    await assert.rejects(mail.send({ to: 'jean@acme.fr', subject: 's', body: 'b' }, { confirmed: 'yes' }), /non confirmé/);
    assert.equal(calls.filter(c => c.p.includes('draft')).length, 0);
    const r = await mail.send({ to: 'jean@acme.fr', subject: 's', body: 'b' }, { confirmed: true });
    assert.equal(r.envoye, true);
    assert.equal(r.restant, 0);
    const sent = calls.find(c => c.method === 'PUT' && c.body?.action === 'send');
    assert.equal(sent.body.mime_type, 'text/plain');
    assert.equal(sent.body.from.email, 'christophe@alpes-ia.fr');
    assert.equal(sendLog.get().sent[0].status, 'envoye');
    await assert.rejects(mail.send({ to: 'paul@acme.fr', subject: 's', body: 'b' }, { confirmed: true }), /plafond/);
  } finally { globalThis.fetch = realFetch; }
});

test('a draft carries blind copies and uploaded attachments; a rewrite without files keeps them', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeApi();
    const dir = tmp(), pdf = path.join(dir, 'Facture Sparks.pdf');
    fs.writeFileSync(pdf, '%PDF-1.4');
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr' });
    const d = await mail.createDraft({ to: 'admin@sparks.fr', bcc: 'a@x.fr, b@x.fr', subject: 's', body: 'b', files: [pdf] });
    assert.equal(d.piecesJointes, 1);
    const up = calls.find(c => c.p === '/mail/MB/draft/attachment');
    assert.equal(up.headers['x-ws-attachment-mime-type'], 'application/pdf');
    assert.equal(decodeURIComponent(up.headers['x-ws-attachment-filename']), 'Facture Sparks.pdf');
    const created = calls.find(c => c.p === '/mail/MB/draft' && c.method === 'POST');
    assert.deepEqual(created.body.bcc.map(r => r.email), ['a@x.fr', 'b@x.fr']);
    assert.deepEqual(created.body.attachments, ['A1']);
    await mail.updateDraft('D1', { to: 'admin@sparks.fr', subject: 's2', body: 'b' });
    assert.deepEqual(calls.find(c => c.p === '/mail/MB/draft/D1' && c.method === 'PUT').body.attachments, ['KEPT']);
  } finally { globalThis.fetch = realFetch; }
});

test('only files inside the allowed folders can be attached', () => {
  const root = tmp(), brain = path.join(root, 'brain'), other = path.join(root, 'other');
  fs.mkdirSync(brain); fs.mkdirSync(other);
  fs.writeFileSync(path.join(brain, 'support.pdf'), 'x');
  fs.writeFileSync(path.join(other, 'secret.json'), 'x');
  fs.writeFileSync(path.join(brain, '.env'), 'x');
  fs.symlinkSync(path.join(other, 'secret.json'), path.join(brain, 'lien.json'));
  const opts = { base: brain, roots: [brain] };
  assert.deepEqual(attachable(['support.pdf'], opts), [fs.realpathSync(path.join(brain, 'support.pdf'))]);
  assert.deepEqual(attachable(undefined, opts), []);
  assert.throws(() => attachable([path.join(other, 'secret.json')], opts), /hors des dossiers/);
  assert.throws(() => attachable(['lien.json'], opts), /hors des dossiers/);
  assert.throws(() => attachable(['../other/secret.json'], opts), /hors des dossiers/);
  assert.throws(() => attachable(['.env'], opts), /refusée/);
  assert.throws(() => attachable(['absent.pdf'], opts), /introuvable/);
});

test('a draft is HTML with the default signature unless plain text is asked', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeApi();
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr' });
    await mail.createDraft({ to: 'jean@acme.fr', subject: 's', body: 'Bonjour Jean,\n\nLe lien : https://alpes-ia.fr/evaluation/.\nÀ <bientôt>' });
    const html = calls.filter(c => c.p === '/mail/MB/draft' && c.method === 'POST').at(-1).body;
    assert.equal(html.mime_type, 'text/html');
    assert.equal(html.identity_id, '9');
    assert.match(html.body, /^<p style="margin:0 0 1em">Bonjour Jean,<\/p><p style="margin:0 0 1em">Le lien : <a href="https:\/\/alpes-ia.fr\/evaluation\/">https:\/\/alpes-ia.fr\/evaluation\/<\/a>\.<br>À &lt;bientôt&gt;<\/p>/);
    assert.match(html.body, /<div class="editorUserSignature"><p>Christophe Havard<br>AlpesIA<\/p><\/div>$/);

    const d = await mail.createDraft({ to: 'jean@acme.fr', subject: 's', body: 'brut', texte: true });
    assert.deepEqual([d.format, d.signature], ['texte', false]);
    const plain = calls.filter(c => c.p === '/mail/MB/draft' && c.method === 'POST').at(-1).body;
    assert.deepEqual([plain.mime_type, plain.body, plain.identity_id], ['text/plain', 'brut', null]);

    await mail.createDraft({ to: 'jean@acme.fr', subject: 's', body: 'b', signature: false });
    const bare = calls.filter(c => c.p === '/mail/MB/draft' && c.method === 'POST').at(-1).body;
    assert.equal(bare.mime_type, 'text/html');
    assert.doesNotMatch(bare.body, /editorUserSignature/);
  } finally { globalThis.fetch = realFetch; }
});

test('a draft still goes out when the signature cannot be read', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeApi();
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, o) => (new URL(url).host === 'api.infomaniak.com' ? { ok: false, status: 403, text: async () => '{"result":"error"}' } : inner(url, o));
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr' });
    const d = await mail.createDraft({ to: 'jean@acme.fr', subject: 's', body: 'b' });
    assert.deepEqual([d.format, d.signature], ['html', false]);
    const body = calls.filter(c => c.p === '/mail/MB/draft' && c.method === 'POST').at(-1).body;
    assert.equal(body.identity_id, null);
  } finally { globalThis.fetch = realFetch; }
});

test('no second draft to someone a draft already waits for, unless it is another subject', async () => {
  const realFetch = globalThis.fetch;
  try {
    const waiting = { uid: '5@DR', date: new Date().toISOString(), subject: 'Facture FAC-2026-016', preview: 'Bonjour', to: [{ email: 'Formation@Acme.fr' }], draft_resource: '/api/mail/MB/draft/D9' };
    const old = { ...waiting, uid: '1@DR', date: '2025-01-01T10:00:00Z' };
    const calls = fakeApi({ drafts: [old, waiting] });
    const created = () => calls.filter(c => c.p === '/mail/MB/draft' && c.method === 'POST').length;
    const mail = makeMail(creds(), { mailbox: 'christophe@alpes-ia.fr' });
    const m = { to: 'Avense <formation@acme.fr>', subject: 'Facture et évaluation', body: 'b' };
    await assert.rejects(mail.createDraft(m), e => {
      assert.equal(e.status, 409);
      assert.deepEqual(e.drafts.map(d => [d.id, d.subject, d.texte]), [['D9', 'Facture FAC-2026-016', 'Texte retouché']]);
      return true;
    });
    assert.equal(created(), 0);
    await mail.createDraft(m, { nouveau: true });
    await mail.createDraft({ ...m, to: 'paul@acme.fr' });
    assert.equal(created(), 2);
  } finally { globalThis.fetch = realFetch; }
});
