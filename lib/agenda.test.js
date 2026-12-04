import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastDay, daysOf, forModel, declinedBy } from './agenda.js';
import { makeInfomaniakCalendar } from './calendar-infomaniak.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a whole-day event ends the day before its exclusive end', () => {
  // Google: Formation Sparks, start.date 09/12, end.date 11/12
  assert.equal(lastDay({ start: '2026-12-09', end: '2026-12-11', allDay: true }), '2026-12-10');
  assert.equal(lastDay({ start: '2026-12-09', end: '2026-12-10', allDay: true }), '2026-12-09');
  // Infomaniak, either spelling of the end
  assert.equal(lastDay({ start: '2026-12-09 00:00:00', end: '2026-12-11 00:00:00', allDay: true }), '2026-12-10');
  assert.equal(lastDay({ start: '2026-12-09 00:00:00', end: '2026-12-10 23:59:59', allDay: true }), '2026-12-10');
  // timed over two days, and one ending at midnight
  assert.equal(lastDay({ start: '2026-12-09T09:00:00+01:00', end: '2026-12-10T17:00:00+01:00' }), '2026-12-10');
  assert.equal(lastDay({ start: '2026-12-10T18:30:00+01:00', end: '2026-12-11T00:00:00+01:00' }), '2026-12-10');
  assert.equal(lastDay({ start: '2026-12-07T14:30:00+01:00', end: '2026-12-07T18:00:00+01:00' }), '2026-12-07');
});

test('the model is told every day a multi-day event takes', () => {
  const m = forModel({ title: 'Formation Sparks', start: '2026-12-09', end: '2026-12-11', allDay: true });
  assert.deepEqual(m.jours, ['2026-12-09', '2026-12-10']);
  assert.equal(m.sur_plusieurs_jours, 'du 2026-12-09 au 2026-12-10 inclus');
  assert.equal(m.journee_entiere, true);
  assert.equal(m.fin, undefined);   // the exclusive end would read as a third day
  const one = forModel({ title: 'Point', start: '2026-12-07T09:00:00+01:00', end: '2026-12-07T09:30:00+01:00' });
  assert.equal(one.jours, undefined);
  assert.equal(one.fin, '2026-12-07T09:30:00+01:00');
  assert.equal(daysOf({ start: '2026-01-01', end: '2026-06-01', allDay: true }).length, 31);
});

test('an invitation he declined is spotted on Google and on Infomaniak', () => {
  // Google: the podcast of 07/12, his attendee marked self
  assert.equal(declinedBy([{ email: 'franck@x.eu', organizer: true, responseStatus: 'accepted' }, { email: 'moi@gmail.com', responseStatus: 'declined', self: true }]), true);
  assert.equal(declinedBy([{ email: 'moi@gmail.com', responseStatus: 'accepted', self: true }, { email: 'b@x', responseStatus: 'declined' }]), false);
  // Infomaniak: matched on his address, iCalendar PARTSTAT
  assert.equal(declinedBy([{ address: 'Moi@AlpesIA.fr', status: 'DECLINED' }], ['moi@alpesia.fr']), true);
  assert.equal(declinedBy([{ address: 'mailto:moi@alpesia.fr', partstat: 'DECLINED' }], ['moi@alpesia.fr']), true);
  assert.equal(declinedBy([{ address: 'autre@x.fr', status: 'DECLINED' }], ['moi@alpesia.fr']), false);
  assert.equal(declinedBy(undefined, ['moi@alpesia.fr']), false);
});

test('the Infomaniak reader drops a declined invitation and names the last day', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cal-')), 'c.json');
  fs.writeFileSync(file, JSON.stringify({ token: 't' }));
  const reply = data => ({ ok: true, status: 200, json: async () => ({ result: 'success', data }) });
  const fetchImpl = async url => url.includes('/event?') ? reply([
    { title: 'Formation Sparks', start: '2026-12-09 00:00:00', end: '2026-12-11 00:00:00', fullday: true },
    { title: 'Podcast', start: '2026-12-07 14:30:00', end: '2026-12-07 18:00:00', attendees: [{ address: 'moi@alpesia.fr', status: 'DECLINED' }] },
    { title: 'Annulé', start: '2026-12-08 10:00:00', end: '2026-12-08 11:00:00', status: 'CANCELLED' },
  ]) : reply({ calendars: [{ id: 1, name: 'Pro' }] });
  const cal = makeInfomaniakCalendar(file, { fetchImpl, selfAddresses: () => ['moi@alpesia.fr'] });
  const evs = await cal.events();
  assert.deepEqual(evs.map(e => e.title), ['Formation Sparks']);
  assert.equal(evs[0].lastDay, '2026-12-10');
});
