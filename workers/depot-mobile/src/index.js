// Drop box for professional tasks sent from the phone. Two tokens with two powers: the one
// in the phone app can only add a task (a leaked phone token lets someone add tasks, never
// read them); the ones on the Macs read the waiting tasks and acknowledge those they have filed.
// Each Mac running AlpesOS has its own read token (secret RELEVE_TOKEN, RELEVE_TOKEN_MINI…,
// any secret whose name starts with RELEVE_TOKEN), and every Mac gets every task: a reminder
// lives in each Mac's own AlpesOS, so a task taken by one Mac only never showed on the other.
// A task is deleted once every Mac has acknowledged it, or after KEEP_DAYS (a Mac switched off
// for weeks must not keep tasks here forever).
//
//   POST   /taches          DEPOT_TOKEN    { id, texte, quand?, projet?, priorite? } → 201
//   POST   /taches/prendre  RELEVE_TOKEN*  → { taches: [...] } not yet acknowledged by this Mac
//   POST   /taches/relevees RELEVE_TOKEN*  { ids: [...] } → acknowledged by this Mac

const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const KEEP_DAYS = 14;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8' },
});

// constant-time comparison, so response timing says nothing about the token
async function same(a, b) {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(s))));
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// the Macs that pick up: the names of the read-token secrets
const releveurs = env => Object.keys(env).filter(n => n.startsWith('RELEVE_TOKEN') && typeof env[n] === 'string').sort();

// name of the read token this request carries, or null
async function releveur(token, env) {
  for (const name of releveurs(env)) if (await same(token, env[name])) return name;
  return null;
}

const bearer = req => (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');

export function checkTache(b) {
  const id = String(b?.id ?? '');
  if (!ID.test(id)) return { error: 'identifiant de tâche invalide' };
  const texte = String(b?.texte ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!texte) return { error: 'texte de la tâche requis' };
  const quand = b?.quand == null || b.quand === '' ? null : String(b.quand);
  if (quand !== null && (!WHEN.test(quand) || Number.isNaN(Date.parse(quand)))) return { error: 'date et heure invalides' };
  const projet = String(b?.projet ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const priorite = ['h', 'm'].includes(b?.priorite) ? b.priorite : '';
  return { tache: { id, texte, quand, projet, priorite } };
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    const token = bearer(req);

    if (pathname === '/taches' && req.method === 'POST') {
      if (!(await same(token, env.DEPOT_TOKEN))) return json({ error: 'non autorisé' }, 401);
      let body;
      try { body = await req.json(); } catch { return json({ error: 'JSON invalide' }, 400); }
      const { tache: t, error } = checkTache(body);
      if (error) return json({ error }, 400);
      await env.DB.prepare('INSERT OR IGNORE INTO taches (id, texte, quand, projet, priorite, recue) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(t.id, t.texte, t.quand, t.projet, t.priorite, new Date().toISOString()).run();
      return json({ ok: true, id: t.id }, 201);
    }

    // GET /taches: the first AlpesOS version (5.28.0) still asks this way until it updates
    if ((pathname === '/taches/prendre' && req.method === 'POST') || (pathname === '/taches' && req.method === 'GET')) {
      const mac = await releveur(token, env);
      if (!mac) return json({ error: 'non autorisé' }, 401);
      // acks holds ',NAME,NAME,' for the Macs that already filed the task
      const { results } = await env.DB.prepare(
        `SELECT id, texte, quand, projet, priorite, recue FROM taches
         WHERE instr(acks, ',' || ?1 || ',') = 0 ORDER BY recue LIMIT 100`,
      ).bind(mac).all();
      return json({ taches: results ?? [] });
    }

    if (pathname === '/taches/relevees' && req.method === 'POST') {
      const mac = await releveur(token, env);
      if (!mac) return json({ error: 'non autorisé' }, 401);
      let body;
      try { body = await req.json(); } catch { return json({ error: 'JSON invalide' }, 400); }
      const ids = (Array.isArray(body?.ids) ? body.ids : []).map(String).filter(x => ID.test(x)).slice(0, 100);
      const all = releveurs(env);
      const everyMac = all.map((_, i) => `instr(acks, ',' || ?${i + 2} || ',') > 0`).join(' AND ');
      const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
      await env.DB.batch([
        ...ids.map(id => env.DB.prepare(`UPDATE taches SET acks = acks || ?1 || ',' WHERE id = ?2 AND instr(acks, ',' || ?1 || ',') = 0`).bind(mac, id)),
        env.DB.prepare(`DELETE FROM taches WHERE (${everyMac}) OR recue < ?1`).bind(cutoff, ...all),
      ]);
      return json({ ok: true, relevees: ids.length });
    }

    return json({ error: 'introuvable' }, 404);
  },
};
