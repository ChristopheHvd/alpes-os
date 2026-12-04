// What both calendars (Google, Infomaniak) share once read: an event spread over several
// days, and an invitation Christophe declined. Kept apart so the review, the stand-up and
// the dashboard read them the same way.

const day = s => String(s ?? '').slice(0, 10);
const prevDay = d => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

// The last day an event takes, included. A whole-day event ends at the start of the day
// after (Google's end.date, or an Infomaniak end at 00:00): the day before is the last one.
// A timed event that ends at midnight did not run into that day either.
export function lastDay({ start, end, allDay }) {
  const s = day(start), e = day(end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e) || e <= s) return s;
  const time = String(end).slice(11, 19);
  const exclusive = allDay ? !time || /^00:00(:00)?$/.test(time) : /^00:00(:00)?$/.test(time);
  return exclusive ? prevDay(e) : e;
}

// every day the event takes, first to last (capped: a month-long event is not 30 lines)
export function daysOf(ev) {
  const first = day(ev.start), last = lastDay(ev);
  if (!last) return [];
  const out = [];
  for (let d = first; d <= last && out.length < 31; ) {
    out.push(d);
    const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); d = x.toISOString().slice(0, 10);
  }
  return out;
}

// The event as the models read it: a whole-day or multi-day event names its days
// outright, so a two-day training is never taken for a one-day one.
export function forModel(ev, extra = {}) {
  const jours = daysOf(ev);
  return {
    titre: ev.title, debut: ev.start,
    ...(ev.allDay ? { journee_entiere: true } : { fin: ev.end }),
    ...(jours.length > 1 ? { jours, sur_plusieurs_jours: `du ${jours[0]} au ${jours.at(-1)} inclus` } : {}),
    ...(ev.attendees?.length ? { avec: ev.attendees } : {}),
    ...(ev.location ? { lieu: ev.location } : {}),
    ...extra,
  };
}

// Did Christophe decline it? Google marks his own attendee with self: true; Infomaniak is
// matched on his addresses. A participation status reads PARTSTAT=DECLINED (iCalendar),
// "declined" (Google) or a nearby spelling.
const isDeclined = s => /^declin|^refus/i.test(String(s ?? '').trim());
export function declinedBy(attendees, selfAddresses = []) {
  const mine = new Set(selfAddresses.filter(Boolean).map(a => String(a).toLowerCase()));
  return (attendees ?? []).some(a => {
    const addr = String(a?.email ?? a?.address ?? a?.mail ?? '').replace(/^mailto:/i, '').toLowerCase();
    const self = a?.self === true || a?.is_self === true || a?.me === true || (addr && mine.has(addr));
    return self && isDeclined(a.responseStatus ?? a.partstat ?? a.status ?? a.state);
  });
}
