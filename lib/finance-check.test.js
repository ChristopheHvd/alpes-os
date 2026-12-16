import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFix, dueToday, listInvoices, moneyLines, makeFinanceCheck } from './finance-check.js';

const ctx = () => ({
  clients: [{ slug: 'acme', titre: 'Acme' }, { slug: 'pharma', titre: 'Pharma' }],
  notes_finance: [{ note: 'acme-devis', client: 'acme', echeances: [
    { index: 0, libelle: 'Acompte', montant: 900, date: '2026-11-30', statut: 'a_encaisser', ref: '' },
    { index: 1, libelle: 'Solde', montant: 2100, date: '2026-10-01', statut: 'encaisse', ref: 'FAC-2026-002' },
  ] }],
  extraits: { 'brain/projects/pharma.md': ['1 990 € HT par mois, du 01/12/2026 au 31/05/2027, contrat signé le 26/11/2026'] },
  mails: [], factures_kdrive: [],
});
const c = o => ({ action: 'ajouter', note: '', index: -1, client: 'pharma', libelle: 'Référent IA, janvier', montant: 1990, date: '2027-01-04', statut: 'a_encaisser', ref: '', preuve: 'contrat signé le 26/11', certitude: 'forte', ...o });

test('a sure new line whose amount is in the notes is applied', () => {
  assert.equal(checkFix(c(), ctx()).kind, 'appliquer');
  assert.equal(checkFix(c({ certitude: 'faible' }), ctx()).kind, 'verifier');
  assert.equal(checkFix(c({ montant: 2500 }), ctx()).kind, 'verifier');   // amount nowhere in the facts
  assert.equal(checkFix(c({ client: 'inconnu' }), ctx()).kind, null);
  assert.equal(checkFix(c({ client: 'acme', montant: 900, date: '2026-11-15' }), ctx()).kind, null);   // already there this month
});

test('a status only moves forward on its own, an amount never changes without him', () => {
  const m = o => c({ action: 'modifier', note: 'acme-devis', index: 0, client: 'acme', libelle: 'Acompte', montant: 900, date: '2026-11-30', ...o });
  assert.equal(checkFix(m({ statut: 'encaisse', date: '2026-11-28' }), ctx()).kind, 'appliquer');
  assert.equal(checkFix(m({ montant: 950 }), ctx()).kind, 'verifier');
  assert.equal(checkFix(m({}), ctx()).kind, null);   // nothing changes
  assert.equal(checkFix(m({ index: 1, libelle: 'Solde', montant: 2100, date: '2026-10-01', ref: 'FAC-2026-002', statut: 'a_encaisser' }), ctx()).kind, 'verifier');
  assert.equal(checkFix(m({ index: 9 }), ctx()).kind, null);
});

test('once a day from the set time, failed attempts included', () => {
  const at = s => new Date(s);
  assert.equal(dueToday(at('2026-12-01T07:00'), '07:30', null), false);
  assert.equal(dueToday(at('2026-12-01T07:40'), '07:30', null), true);
  assert.equal(dueToday(at('2026-12-01T15:00'), '07:30', at('2026-12-01T07:31').toISOString()), false);
  assert.equal(dueToday(at('2026-12-02T09:10'), '07:30', at('2026-12-01T07:31').toISOString()), true);   // Mac woke up late
});

test('invoices are found by name in kDrive, money lines in notes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kdrive-'));
  fs.mkdirSync(path.join(root, '07.CLIENTS', 'Pharma'), { recursive: true });
  fs.writeFileSync(path.join(root, '07.CLIENTS', 'Pharma', 'Facture_AlpesIA_Pharma_FAC-2026-013.pdf'), '');
  fs.writeFileSync(path.join(root, '07.CLIENTS', 'Pharma', 'Contrat.pdf'), '');
  assert.deepEqual(listInvoices(root).map(f => f.chemin), ['07.CLIENTS/Pharma/Facture_AlpesIA_Pharma_FAC-2026-013.pdf']);
  assert.deepEqual(moneyLines('# Titre\nProfil sans chiffre.\nFacture FAC-2026-013 émise le 26/11.'), ['Facture FAC-2026-013 émise le 26/11.']);
});

test('a pass applies the sure lines and keeps the rest to check', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fc-')), 'fc.json');
  const written = [];
  const check = makeFinanceCheck(file, { bin: 'x', at: '07:30', auto: false, model: 'm' }, {
    context: async () => ({ ...ctx(), sources: { mails: 'ok' } }),
    appliquer: fix => { written.push(fix); return { note: 'pharma-referent-ia' }; },
    ask: async () => ({ resume: 'à jour', constats: [c(), c({ libelle: 'Référent IA, février', date: '2027-02-04' }), c({ montant: 3000, date: '2027-03-04' })] }),
  });
  const s = await check.run().done;
  assert.equal(written.length, 2);
  assert.equal(written[1].note, 'pharma-referent-ia');   // the second month joins the note the first one created
  assert.equal(s.appliques.length, 2);
  assert.equal(s.a_verifier.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).resume, 'à jour');
});

test('the end of the work is written when sure, and never alone makes a line', () => {
  const m = o => c({ action: 'modifier', note: 'acme-devis', index: 0, client: 'acme', libelle: 'Acompte', montant: 900, date: '2026-11-30', ...o });
  const r = checkFix(m({ fin: '2026-11-20' }), ctx());
  assert.equal(r.kind, 'appliquer');
  assert.deepEqual(r.fix.changes, ['fin']);
  assert.equal(checkFix(m({ fin: '2026-11-20', certitude: 'faible' }), ctx()).kind, 'verifier');
  assert.equal(checkFix(m({ fin: '20/11' }), ctx()).kind, null);   // not a date: nothing changes
});
