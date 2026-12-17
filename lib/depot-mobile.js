// Professional tasks sent from the phone (Alpes Reminder). AlpesOS listens on loopback only,
// so the phone cannot reach it: it deposits into a Cloudflare Worker (workers/depot-mobile),
// and this module goes and fetches what is waiting. Several Macs may run AlpesOS: the Worker
// leases each task to the one that took it, so a task is filed on one Mac only. A task with a time becomes an AlpesOS
// reminder (it joins the todo on its day), one without goes straight into today's todo.
// credentials/depot-mobile.json ({ url, token }) holds the read token; absent → inactive.
import fs from 'node:fs';
import path from 'node:path';

const KEEP = 300;

/**
 * @param {object} o
 * @param {string} o.credentials credentials/depot-mobile.json
 * @param {string} o.state output/depot-mobile.json: ids already filed, so a lost
 *   acknowledgement never files a task twice
 * @param {(t: {id: string, texte: string, quand: string|null, projet: string, priorite: string}) => void} o.classer
 * @param {typeof fetch} [o.fetch]
 */
export function makeDepotMobile({ credentials, state, classer, fetch: f = fetch }) {
  const ident = () => {
    try { const c = JSON.parse(fs.readFileSync(credentials, 'utf8')); return c.url && c.token ? { url: String(c.url).replace(/\/+$/, ''), token: c.token } : null; }
    catch { return null; }
  };
  const loadDone = () => { try { const d = JSON.parse(fs.readFileSync(state, 'utf8')); return Array.isArray(d.classees) ? d.classees : []; } catch { return []; } };
  const saveDone = ids => {
    fs.mkdirSync(path.dirname(state), { recursive: true });
    fs.writeFileSync(state + '.tmp', JSON.stringify({ classees: ids.slice(-KEEP) }));
    fs.renameSync(state + '.tmp', state);
  };

  let last = { actif: false };

  async function passe() {
    const c = ident();
    if (!c) return (last = { actif: false });
    const auth = { authorization: `Bearer ${c.token}` };
    const r = await f(`${c.url}/taches/prendre`, { method: 'POST', headers: auth });
    if (!r.ok) throw new Error(`dépôt mobile : HTTP ${r.status}`);
    const { taches = [] } = await r.json();
    const done = loadDone(), seen = new Set(done), relevees = [];
    let classees = 0;
    for (const t of taches) {
      if (!seen.has(t.id)) {
        try { classer(t); } catch (e) { console.error('depot-mobile', t.id, e.message); continue; }
        done.push(t.id); seen.add(t.id); classees++;
      }
      relevees.push(t.id);
    }
    if (classees) saveDone(done);
    if (relevees.length) {
      const a = await f(`${c.url}/taches/relevees`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ ids: relevees }) });
      if (!a.ok) throw new Error(`dépôt mobile : accusé HTTP ${a.status}`);
    }
    return (last = { actif: true, classees, a: new Date().toISOString() });
  }

  return { passe, etat: () => last };
}
