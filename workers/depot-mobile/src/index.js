// Drop box for professional tasks sent from the phone. Two tokens with two powers: the one
// in the phone app can only add a task (a leaked phone token lets someone add tasks, never
// read them); the one on the Mac reads the waiting tasks and deletes those it has filed.
//
//   POST   /taches          DEPOT_TOKEN   { id, texte, quand?, projet?, priorite? } → 201
//   GET    /taches          RELEVE_TOKEN  → { taches: [...] }, oldest first
//   POST   /taches/relevees RELEVE_TOKEN  { ids: [...] } → rows deleted

const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const ID = /^[A-Za-z0-9_-]{6,64}$/;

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

    if (pathname === '/taches' && req.method === 'GET') {
      if (!(await same(token, env.RELEVE_TOKEN))) return json({ error: 'non autorisé' }, 401);
      const { results } = await env.DB.prepare('SELECT id, texte, quand, projet, priorite, recue FROM taches ORDER BY recue LIMIT 100').all();
      return json({ taches: results ?? [] });
    }

    if (pathname === '/taches/relevees' && req.method === 'POST') {
      if (!(await same(token, env.RELEVE_TOKEN))) return json({ error: 'non autorisé' }, 401);
      let body;
      try { body = await req.json(); } catch { return json({ error: 'JSON invalide' }, 400); }
      const ids = (Array.isArray(body?.ids) ? body.ids : []).map(String).filter(x => ID.test(x)).slice(0, 100);
      if (ids.length) await env.DB.batch(ids.map(id => env.DB.prepare('DELETE FROM taches WHERE id = ?').bind(id)));
      return json({ ok: true, supprimees: ids.length });
    }

    return json({ error: 'introuvable' }, 404);
  },
};
