// Reminders: something to do at a given day and hour ("demain soir, envoyer la facture Sparks").
// They are how AlpesOS works, not knowledge, so they live in output/rappels.json and never in the
// second brain; the todo is the day's plan, a reminder is a nudge at a set time. Times are local
// wall-clock "YYYY-MM-DDTHH:MM", as the browser's datetime field gives them: the server and the
// page run on the same Mac. The file is read at each call, so a reminder written into it by hand
// (or by an agent) shows up without a restart.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const pad = n => String(n).padStart(2, '0');
export const localStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function checkWhen(q) {
  const s = String(q ?? '').trim().slice(0, 16);
  if (!WHEN.test(s) || Number.isNaN(Date.parse(s))) throw bad('date et heure du rappel requises');
  return s;
}

/**
 * @param {object} o
 * @param {string} o.file output/rappels.json
 * @param {() => Date} [o.now]
 */
export function makeRappels({ file, now = () => new Date() }) {
  const load = () => {
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(d.rappels) ? d : { rappels: [] }; } catch { return { rappels: [] }; }
  };
  const save = d => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(d, null, 1));
    fs.renameSync(file + '.tmp', file);
  };
  const find = (d, id) => {
    const r = d.rappels.find(x => x.id === id);
    if (!r) throw Object.assign(new Error('rappel introuvable'), { status: 404 });
    return r;
  };

  // open reminders, soonest first, each flagged when its time has come; the ones done in the
  // last 24 hours stay visible so a wrong tick can be undone
  function list() {
    const at = localStamp(now()), since = localStamp(new Date(now().getTime() - 864e5));
    const all = load().rappels.filter(r => r && r.id && WHEN.test(r.quand));
    const ouverts = all.filter(r => !r.fait).sort((a, b) => a.quand.localeCompare(b.quand))
      .map(r => ({ id: r.id, texte: r.texte, quand: r.quand, echu: r.quand <= at }));
    const faits = all.filter(r => r.fait && r.fait >= since).sort((a, b) => b.fait.localeCompare(a.fait))
      .map(r => ({ id: r.id, texte: r.texte, quand: r.quand, fait: r.fait }));
    return { maintenant: at, rappels: ouverts, faits };
  }

  function add({ texte, quand }) {
    const t = String(texte ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!t) throw bad('texte du rappel requis');
    const d = load();
    d.rappels.push({ id: crypto.randomUUID().slice(0, 8), texte: t, quand: checkWhen(quand), cree: localStamp(now()) });
    save(d);
    return list();
  }

  function act(id, { action, quand } = {}) {
    const d = load(), r = find(d, String(id));
    if (action === 'fait') r.fait = localStamp(now());
    else if (action === 'rouvrir') delete r.fait;
    else if (action === 'reporter') { r.quand = checkWhen(quand); delete r.fait; }
    else if (action === 'supprimer') d.rappels = d.rappels.filter(x => x !== r);
    else throw bad('action inconnue');
    save(d);
    return list();
  }

  return { list, add, act };
}
