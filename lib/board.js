// The home page board: À faire / En cours / Fait, one card per project in each column.
//
// The tasks themselves stay in the second brain's todo (brain/journal/todo.md). What
// only the board needs lives here, in output/board.json: which open tasks Christophe
// put in "En cours" by hand, when a postponed task comes back, the day a task was
// ticked, each project's colour,
// and the log of what moved on its own ("Mis à jour tout seul").
import fs from 'node:fs';
import path from 'node:path';

const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const MAX_LOG = 60;
export const NO_PROJECT = 'Sans projet';

export const dayShift = (iso, n) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekday = iso => new Date(`${iso}T12:00:00Z`).getUTCDay();

// "Semaine pro": the lightest working day of next week. A day with an all-day event
// (a training, a trip) is skipped, then the fewest busy hours win, and each task
// already postponed to a day weighs like an hour so they spread over the week.
export function pickWeekDay(today, events = [], taken = {}) {
  const toMonday = ((8 - weekday(today)) % 7) || 7;
  const days = [0, 1, 2, 3, 4].map(i => dayShift(today, toMonday + i));
  const load = Object.fromEntries(days.map(d => [d, { allDay: false, hours: 0 }]));
  for (const e of events) {
    const start = String(e.start ?? ''), end = String(e.end ?? start);
    if (e.allDay) {
      // all-day events end the day after their last day
      for (const d of days) if (d >= start.slice(0, 10) && d < (end.slice(0, 10) > start.slice(0, 10) ? end.slice(0, 10) : dayShift(start.slice(0, 10), 1))) load[d].allDay = true;
      continue;
    }
    const d = start.slice(0, 10);
    if (!load[d]) continue;
    const h = (Date.parse(end) - Date.parse(start)) / 36e5;
    load[d].hours += Number.isFinite(h) && h > 0 ? Math.min(h, 10) : 1;
  }
  const free = days.filter(d => !load[d].allDay);
  const pool = free.length ? free : days;
  const score = d => load[d].hours + (taken[d] ?? 0);
  return pool.reduce((best, d) => (score(d) < score(best) ? d : best), pool[0]);
}

export function makeBoard(file) {
  let state = { doing: {}, snooze: {}, done: {}, colors: {}, log: [] };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first run */ }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 1));
    fs.renameSync(file + '.tmp', file);
  };

  // a colour index per project, kept for good so a project never changes colour
  const color = proj => {
    if (!(proj in state.colors)) { state.colors[proj] = Object.keys(state.colors).length; save(); }
    return state.colors[proj];
  };

  function log(entry) {
    state.log = [{ at: new Date().toISOString(), ...entry }, ...state.log].slice(0, MAX_LOG);
    save();
  }

  return {
    color,
    log,
    journal: () => state.log,
    isDoing: t => !!state.doing[norm(t)],
    setDoing(t, on) {
      if (on) state.doing[norm(t)] = { t, since: new Date().toISOString() };
      else delete state.doing[norm(t)];
      save();
    },
    // until: 'YYYY-MM-DD', or null for "un jour" (the review brings it back)
    snooze(t, until) {
      state.snooze[norm(t)] = { t, until, at: new Date().toISOString() };
      delete state.doing[norm(t)];
      save();
    },
    snoozed: t => state.snooze[norm(t)] ?? null,
    // the day a task was ticked: the todo keeps it in the day it was planned for
    markDone(t, day) {
      if (day) state.done[norm(t)] = { t, day }; else delete state.done[norm(t)];
      save();
    },
    doneDay: t => state.done[norm(t)]?.day ?? null,
    unsnooze(t) { delete state.snooze[norm(t)]; save(); },
    // postponed to a date that has come: their texts
    due: today => Object.values(state.snooze).filter(s => s.until && s.until <= today).map(s => s.t),
    // postponed without a date: what the review may bring back
    someday: () => Object.values(state.snooze).filter(s => !s.until),
    // how many tasks already wait for each day
    taken: () => Object.values(state.snooze).reduce((m, s) => (s.until ? { ...m, [s.until]: (m[s.until] ?? 0) + 1 } : m), {}),
    // forget what no longer matches an open task
    prune(openKeys, laterKeys, since) {
      let changed = false;
      for (const [k, v] of Object.entries(state.done)) if (openKeys.has(k) || (since && v.day < since)) { delete state.done[k]; changed = true; }
      for (const k of Object.keys(state.doing)) if (!openKeys.has(k)) { delete state.doing[k]; changed = true; }
      for (const k of Object.keys(state.snooze)) if (!laterKeys.has(k)) { delete state.snooze[k]; changed = true; }
      if (changed) save();
    },
  };
}

const PRIO = { h: 0, m: 1, '': 2 };
// One column's cards: tasks grouped by project, the project holding the most urgent
// task first, then in the order they came; inside a card, most urgent first.
// keepOrder (the Fait column): cards and tasks stay in the order given, newest first.
export function groupCards(tasks, colorOf = () => 0, { keepOrder = false } = {}) {
  const cards = [];
  tasks.forEach((t, i) => {
    const proj = t.s || NO_PROJECT;
    let c = cards.find(c => c.proj === proj);
    if (!c) cards.push(c = { proj, color: colorOf(proj), first: i, best: 9, tasks: [] });
    c.best = Math.min(c.best, PRIO[t.p ?? ''] ?? 2);
    c.tasks.push(t);
  });
  if (!keepOrder) for (const c of cards) c.tasks.sort((a, b) => (PRIO[a.p ?? ''] ?? 2) - (PRIO[b.p ?? ''] ?? 2));
  return cards.sort((a, b) => (keepOrder ? 0 : a.best - b.best) || a.first - b.first).map(({ first, best, ...c }) => c);
}
