// The automatic routines (second brain pass, relay, LinkedIn preparation, hourly review,
// prospection) run only inside a window set in Réglages › Routines: days of the week and
// hours. Outside it the server stays up, the page opens and manual actions work; only
// what starts on its own waits. No window set means always on, as before.

export const DAYS = [1, 2, 3, 4, 5, 6, 0];   // Monday first, getDay() numbering

// { weekdays: [0..6], from: 0..23, to: 1..24 } — from inclusive, to exclusive, local time
export function clean(p) {
  if (p == null) return null;
  const weekdays = [...new Set((Array.isArray(p.weekdays) ? p.weekdays : []).map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const from = Number(p.from), to = Number(p.to);
  if (!Number.isInteger(from) || from < 0 || from > 23) throw new Error('heure de début invalide');
  if (!Number.isInteger(to) || to < 1 || to > 24) throw new Error('heure de fin invalide');
  if (to <= from) throw new Error('la fin doit suivre le début');
  return { weekdays, from, to };
}

export function actives(now, plage) {
  if (!plage) return true;
  const h = now.getHours();
  return plage.weekdays.includes(now.getDay()) && h >= plage.from && h < plage.to;
}

// the next moment the routines start again, or null when they run now or never will
export function reprise(now, plage) {
  if (!plage || actives(now, plage) || !plage.weekdays.length) return null;
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  for (let i = 0; i < 8 * 24; i++) {
    d.setHours(d.getHours() + 1);
    if (actives(d, plage)) return d;
  }
  return null;
}
