import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeContacts, matches, shape } from './contacts.js';

const BOOK = [
  { id: '1', name: 'Paul Diesler', emails: ['pauldiesler@gmail.com', 'paul.diesler@o-tera.com'], contacted_times: { 'paul.diesler@o-tera.com': 6, 'pauldiesler@gmail.com': 2 } },
  { id: '2', name: 'Robin Pais', emails: ['robin.pais@o-tera.com'], other: true },
  { id: '3', name: 'Hélène Durand', emails: [{ value: 'h.durand@exemple.fr' }], phones: [{ value: '06 00 00 00 00' }] },
];

function fake({ mailOk = true } = {}) {
  const hosts = [];
  globalThis.fetch = async url => {
    const host = new URL(url).host;
    hosts.push(host);
    const ok = host === 'contacts.infomaniak.com' || mailOk;
    return ok
      ? { ok: true, status: 200, text: async () => JSON.stringify({ result: 'success', data: BOOK }) }
      : { ok: false, status: 403, text: async () => JSON.stringify({ result: 'error', error: { code: 'forbidden' } }) };
  };
  return hosts;
}

test('a contact lists its most written-to address first', () => {
  const c = shape(BOOK[0]);
  assert.equal(c.nom, 'Paul Diesler');
  assert.deepEqual(c.emails.map(e => e.email), ['paul.diesler@o-tera.com', 'pauldiesler@gmail.com']);
  assert.deepEqual(shape(BOOK[2]).telephones, ['06 00 00 00 00']);
  assert.equal(shape(BOOK[1]).collecte, true);
});

test('every word of the query must match, accents and case ignored', () => {
  assert.equal(matches(shape(BOOK[2]), 'helene'), true);
  assert.equal(matches(shape(BOOK[0]), 'paul o-tera'), true);
  assert.equal(matches(shape(BOOK[0]), 'paul robin'), false);
});

test('search reads the address book once and falls back to the contacts host', async () => {
  const realFetch = globalThis.fetch;
  try {
    const hosts = fake({ mailOk: false });
    const book = makeContacts('t');
    const r = await book.search('o-tera');
    assert.equal(r.total, 2);
    assert.deepEqual(r.contacts.map(c => c.nom), ['Paul Diesler', 'Robin Pais']);
    await book.search('durand');
    assert.deepEqual(hosts, ['mail.infomaniak.com', 'contacts.infomaniak.com']);
  } finally { globalThis.fetch = realFetch; }
});

test('a token that reads no address book says which right is missing', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '{"result":"error"}' });
    await assert.rejects(makeContacts('t').search('x'), /droit « contacts »/);
    await assert.rejects(makeContacts(null).search('x'), /aucun jeton/);
  } finally { globalThis.fetch = realFetch; }
});

test('an unreachable address book is reported as a network problem, not a missing right', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('fetch failed'); };
    await assert.rejects(makeContacts('t').search('x'), err => /injoignable/.test(err.message) && !/droit/.test(err.message));
  } finally { globalThis.fetch = realFetch; }
});
