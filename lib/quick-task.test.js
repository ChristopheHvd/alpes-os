import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickTask } from '../public/quick-task.js';

test('a new project before the colon is kept, French or English spacing', () => {
  assert.deepEqual(parseQuickTask('Formation : Compléter les supports BILEO et ELG Consulting'),
    { t: 'Compléter les supports BILEO et ELG Consulting', s: 'Formation', p: '' });
  assert.deepEqual(parseQuickTask('Formation: relire le module 3 !!'), { t: 'relire le module 3', s: 'Formation', p: 'h' });
});

test('a known project keeps its spelling on the board', () => {
  assert.equal(parseQuickTask('signature app : corriger l\'export !', ['Signature App']).s, 'Signature App');
});

test('the dash form still works', () => {
  assert.deepEqual(parseQuickTask('Comptabilité — payer l\'URSSAF'), { t: 'payer l\'URSSAF', s: 'Comptabilité', p: '' });
});

test('times, long sentences and plain text stay without project', () => {
  assert.equal(parseQuickTask('Appel à 10:30 avec Paul').s, '');
  assert.equal(parseQuickTask('RDV 14 : préparer la salle').s, '');
  assert.equal(parseQuickTask('Relancer le client qui avait demandé un devis : envoyer la v2').s, '');
  assert.deepEqual(parseQuickTask('Acheter du café !'), { t: 'Acheter du café', s: '', p: 'm' });
});
