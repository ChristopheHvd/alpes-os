import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aFacturer, propositionFacture } from './facturation.js';
import { makePropositions } from './propositions.js';

const e = o => ({ libelle: 'Formation 2 jours', montant: 2000, date: '2026-12-31', statut: 'a_encaisser', ref: '', fin: '2026-12-15', compte: false, ...o });
const notes = lines => [{ id: 'brain/finance/bileo.md', slug: 'bileo', title: 'Formation BILEO', client: 'bileo', echeances: lines }];

test('finished work with no invoice ref is to invoice, nothing else', () => {
  const today = '2026-12-16';
  assert.equal(aFacturer(notes([e()]), today).length, 1);
  assert.equal(aFacturer(notes([e({ fin: '2026-12-16' })]), today).length, 1);   // ends today
  assert.equal(aFacturer(notes([e({ fin: '2026-12-17' })]), today).length, 0);   // a session still to come
  assert.equal(aFacturer(notes([e({ ref: 'FAC-2026-015' })]), today).length, 0); // invoiced
  assert.equal(aFacturer(notes([e({ statut: 'encaisse' })]), today).length, 0);
  assert.equal(aFacturer(notes([e({ statut: 'devis' })]), today).length, 0);
  assert.equal(aFacturer(notes([e({ fin: '' })]), today).length, 0);            // end unknown: left to the review
  assert.equal(aFacturer(notes([e({ fin: '2026-09-01' })]), today).length, 0);  // too old: the finance check's business
  // a deposit invoiced, the balance still to invoice: only the balance
  const both = aFacturer(notes([e({ libelle: 'Acompte', ref: 'FAC-2026-010', fin: '2026-11-01' }), e({ libelle: 'Solde' })]), today);
  assert.deepEqual(both.map(f => [f.libelle, f.index]), [['Solde', 1]]);
});

test('the invoice proposition is made once, and a dismissed one stays dismissed', () => {
  const [f] = aFacturer(notes([e()]), '2026-12-16');
  const p = propositionFacture(f, 'BILEO (Paul Diesler)');
  assert.equal(p.title, 'Préparer la facture : Formation 2 jours');
  assert.match(p.why, /terminée le 15\/12/);
  assert.ok(p.etapes.some(s => /sans l'envoyer/.test(s)));
  const props = makePropositions(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fact-')), 'p.json'));
  const a = props.add(p);
  assert.equal(props.add(p).id, a.id);
  props.decide(a.id, 'dismiss');
  assert.equal(props.add(p).status, 'dismissed');
});
