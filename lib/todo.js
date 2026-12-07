import { bundle } from './sbqueue.js';

const today = () => new Date().toISOString().slice(0, 10);
// x = done, ~ = in progress (open, shown in « En cours »), > = moved to a later day or
// to "Plus tard", - = dropped. The stand-up writes [~] when Christophe says a task is
// started: a line the parser skipped vanished from every column and the next save lost it.
const ITEM_RE = /^- \[( |x|~|>|-)\] (.*)$/;
const LATER = 'Plus tard';
export const MAX_ACTIVE = 5;
const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const rank = { h: 0, m: 1, '': 2 };

function parse(md) {
  const days = {}, later = [];
  let cur = null;
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) {
      const h = line.match(/^## (\d{4}-\d{2}-\d{2})/);
      cur = h ? (days[h[1]] = []) : line.slice(3).trim() === LATER ? later : null;
      continue;
    }
    const m = line.match(ITEM_RE);
    if (m && cur) {
      let text = m[2].trim(), p = '';
      if (text.endsWith('!!')) { p = 'h'; text = text.slice(0, -2).trim(); } else if (text.endsWith('!')) { p = 'm'; text = text.slice(0, -1).trim(); }
      const [t, ctx = ''] = text.split(' — ');
      cur.push({ t: t.trim(), s: ctx.trim(), p, done: m[1] === 'x', st: '>-'.includes(m[1]) ? m[1] : '', wip: m[1] === '~' });
    }
  }
  return { days, later };
}

const line = i => `- [${i.st || (i.done ? 'x' : i.wip ? '~' : ' ')}] ${i.t}${i.s ? ' — ' + i.s : ''}${i.p === 'h' ? ' !!' : i.p === 'm' ? ' !' : ''}`;

function serialize({ days, later }) {
  const dates = Object.keys(days).sort().reverse();
  const head = later.length ? `## ${LATER}\n\n` + later.map(line).join('\n') + '\n\n' : '';
  return '# Todo\n\n' + head + dates.map(d => `## ${d}\n\n` + days[d].map(line).join('\n') + '\n').join('\n');
}

const load = file => bundle.exists(file) ? parse(bundle.read(file)) : { days: {}, later: [] };
const save = (file, doc, why) => bundle.replace(file, serialize(doc), { why, subject: 'Todo du jour' });

const clean = i => ({ t: String(i.t).trim(), s: String(i.s ?? '').trim(), p: ['h', 'm'].includes(i.p) ? i.p : '', done: !!i.done, st: '', wip: !i.done && !!i.wip });

// keeps at most MAX_ACTIVE open tasks today, the overflow goes on top of "Plus tard"
function cap(doc) {
  const d = today(), items = doc.days[d] ?? [];
  let open = 0;
  const keep = [], over = [];
  for (const i of items) (i.done || ++open <= MAX_ACTIVE ? keep : over).push(i);
  doc.days[d] = keep;
  const seen = new Set(over.map(i => norm(i.t)));
  doc.later = [...over, ...doc.later.filter(i => !seen.has(norm(i.t)))];
  return over.length;
}

export function readTodo(file) {
  const { days, later } = load(file);
  const d = today();
  const items = days[d] ?? [];
  const seen = new Set([...items, ...later].map(i => norm(i.t)));
  const carried = [];
  for (const k of Object.keys(days).filter(k => k < d).sort().reverse()) {
    for (const i of days[k]) {
      // a task ticked on a later day closes its older open copies
      if (i.done) { seen.add(norm(i.t)); continue; }
      if (i.st || seen.has(norm(i.t))) continue;
      seen.add(norm(i.t));
      carried.push({ ...i, from: k });
    }
  }
  return { date: d, items, carried, later: openLater({ days, later }), max: MAX_ACTIVE };
}

// "Plus tard" holds open tasks only. A task ticked ([x]) or dropped ([-]) in any day, or
// ticked inside "Plus tard" itself, has left it: the stand-up used to keep such tasks
// there, and the home page kept offering work already done.
function closedKeys(days) {
  const k = new Set();
  for (const day of Object.values(days)) for (const i of day) if (i.done || i.st === '-') k.add(norm(i.t));
  return k;
}
const openLater = ({ days, later }) => {
  const closed = closedKeys(days);
  return later.filter(i => !i.done && !i.st && !closed.has(norm(i.t)));
};

export function writeTodo(file, items, later) {
  const doc = load(file);
  const seen = new Set();
  const uniq = i => { const k = norm(i.t); return !k || seen.has(k) ? false : (seen.add(k), true); };
  // a client that doesn't know [~] must not reopen a started task as plain [ ]
  const wip = new Set((doc.days[today()] ?? []).filter(i => i.wip).map(i => norm(i.t)));
  doc.days[today()] = items.map(i => clean('wip' in i ? i : { ...i, wip: wip.has(norm(i.t)) })).filter(uniq);
  doc.later = (later ?? doc.later).map(i => ({ ...clean(i), done: false, wip: false })).filter(uniq);
  const bumped = cap(doc);
  save(file, doc, 'todo modifiée depuis le dashboard (cases, ajouts, suppressions ou ordre)');
  return { ...readTodo(file), bumped };
}

export function addItem(file, { t, s = '', p: prio = '' }) {
  const text = String(t ?? '').trim();
  if (!text) throw new Error('texte de tâche requis');
  const cur = readTodo(file);
  if ([...cur.items, ...cur.later].some(i => norm(i.t) === norm(text))) return cur;
  return writeTodo(file, [...cur.items, { t: text, s, p: prio, done: false }]);
}

export function completeCarried(file, from, text, mark = 'x') {
  const doc = load(file);
  const hit = doc.days[from]?.find(i => norm(i.t) === norm(text));
  if (!hit) return readTodo(file);
  hit.done = mark === 'x';
  hit.st = '>-'.includes(mark) ? mark : '';
  save(file, doc, `tâche du ${from} « ${hit.t} » passée à [${mark}]`);
  return readTodo(file);
}

// Runs after every stand-up: absorbs what is still open in past days (exact
// duplicates collapse into one), fills today up to MAX_ACTIVE by priority and
// parks the rest in "Plus tard". Past days keep their entries, marked as moved.
export function tidyTodo(file) {
  const doc = load(file);
  const d = today();
  const items = doc.days[d] ??= [];
  // closed in "Plus tard": written in today's list with its mark, so the history keeps it
  const inToday = new Set(items.map(i => norm(i.t)));
  for (const i of doc.later) if ((i.done || i.st) && !inToday.has(norm(i.t))) { items.push({ ...clean(i), done: i.done, st: i.done ? '' : i.st }); inToday.add(norm(i.t)); }
  doc.later = openLater(doc);
  const seen = new Set([...items, ...doc.later].map(i => norm(i.t)));
  const pool = [];
  for (const k of Object.keys(doc.days).filter(k => k < d).sort().reverse()) {
    for (const i of doc.days[k]) {
      if (i.done || i.st) continue;
      i.st = '>';
      if (seen.has(norm(i.t))) continue;
      seen.add(norm(i.t));
      pool.push(clean(i));
    }
  }
  pool.sort((a, b) => rank[a.p] - rank[b.p]);
  let room = MAX_ACTIVE - items.filter(i => !i.done).length;
  for (const i of pool) (room-- > 0 ? items : doc.later).push(i);
  const bumped = cap(doc);
  save(file, doc, 'rangement automatique après le point : reports repris, doublons exacts fusionnés, 5 tâches ouvertes au plus');
  return { ...readTodo(file), bumped };
}

// ---------- board helpers: À faire / En cours / Fait on the home page ----------
export const taskKey = t => norm(t);
const dayShift = (iso, n) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ticked in the last `span` days (today included), newest day first, once each
export function recentDone(file, span = 7, now = today()) {
  const { days } = load(file);
  const since = dayShift(now, -(span - 1)), seen = new Set(), out = [];
  for (const d of Object.keys(days).filter(d => d >= since && d <= now).sort().reverse()) {
    for (const i of days[d]) {
      if (!i.done || seen.has(norm(i.t))) continue;
      seen.add(norm(i.t));
      out.push({ t: i.t, s: i.s, p: i.p, date: d });
    }
  }
  return out;
}

// out of today's list (or of the day it was carried from) and on top of "Plus tard"
export function snoozeTask(file, text) {
  const doc = load(file), d = today(), k = norm(text);
  let hit = null;
  const items = doc.days[d] ?? [];
  const at = items.findIndex(i => !i.done && norm(i.t) === k);
  if (at !== -1) [hit] = items.splice(at, 1);
  for (const day of Object.keys(doc.days).filter(x => x < d)) {
    for (const i of doc.days[day]) if (!i.done && !i.st && norm(i.t) === k) { i.st = '>'; hit ??= i; }
  }
  hit ??= doc.later.find(i => norm(i.t) === k);
  if (!hit) throw new Error('tâche introuvable');
  doc.later = [{ ...clean(hit), done: false, wip: false }, ...doc.later.filter(i => norm(i.t) !== k)];
  save(file, doc, `tâche « ${hit.t} » reportée depuis l'accueil`);
  return readTodo(file);
}

// back from "Plus tard" to the top of today's list
export function wakeTasks(file, texts) {
  const keys = new Set(texts.map(norm));
  if (!keys.size) return readTodo(file);
  const doc = load(file), d = today();
  const woken = doc.later.filter(i => keys.has(norm(i.t)));
  if (!woken.length) return readTodo(file);
  doc.later = doc.later.filter(i => !keys.has(norm(i.t)));
  const items = (doc.days[d] ??= []).filter(i => !keys.has(norm(i.t)));
  doc.days[d] = [...woken.map(i => ({ ...clean(i), done: false })), ...items];
  cap(doc);
  save(file, doc, `tâche${woken.length > 1 ? 's' : ''} revenue${woken.length > 1 ? 's' : ''} de « Plus tard » : ${woken.map(i => i.t).join(' ; ')}`);
  return readTodo(file);
}

// ticked (or reopened) wherever it sits: today, the day it was carried from, "Plus tard"
export function setDone(file, text, done = true) {
  const doc = load(file), d = today(), k = norm(text);
  const items = doc.days[d] ??= [];
  let hit = items.find(i => norm(i.t) === k);
  if (!hit) {
    for (const day of Object.keys(doc.days).filter(x => x < d).sort().reverse()) {
      const i = doc.days[day].find(i => norm(i.t) === k && (done ? !i.done && !i.st : i.done));
      if (i) { hit = i; break; }
    }
  }
  if (!hit) {
    const l = doc.later.find(i => norm(i.t) === k);
    if (!l) throw new Error('tâche introuvable');
    doc.later = doc.later.filter(i => i !== l);
    items.push(hit = { ...clean(l) });
  }
  hit.done = done; hit.st = ''; hit.wip = false;
  save(file, doc, `tâche « ${hit.t} » ${done ? 'cochée' : 'rouverte'} depuis l'accueil`);
  return readTodo(file);
}

// « En cours » written in the todo itself ([~]), or taken off when the task goes back to
// À faire: the board's own flag alone would leave the [~] and keep it in En cours
export function setWip(file, text, on) {
  const doc = load(file), d = today(), k = norm(text);
  const hits = [...(doc.days[d] ?? []), ...Object.keys(doc.days).filter(x => x < d).flatMap(x => doc.days[x])]
    .filter(i => norm(i.t) === k && !i.done && !i.st && i.wip !== on);
  if (!hits.length) return readTodo(file);
  for (const i of hits) i.wip = on;
  save(file, doc, `tâche « ${hits[0].t} » ${on ? 'passée en cours' : 'remise dans À faire'} depuis l'accueil`);
  return readTodo(file);
}
