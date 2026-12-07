// Santé des apps: the last run of each app's « Santé prod » workflow on main, read from
// GitHub Actions. The list of apps lives in config/sante.json (seeded from
// config/sante.example.json, read again at every call: adding an app needs no code and no
// restart). GitHub is reached with a read-only fine-grained token of its own (Actions: read
// on those repos) in credentials/github-sante.json, never the GH_TOKEN of Claude Code.
import fs from 'node:fs';

const API = 'https://api.github.com';
const TTL = 5 * 60e3;               // GitHub is asked at most every 5 minutes per app
const OK = new Set(['success']);
const LIBELLE = {
  success: 'En service', failure: 'En échec', timed_out: 'Trop long, arrêté', cancelled: 'Annulé',
  startup_failure: 'N’a pas démarré', action_required: 'Attend une validation', skipped: 'Sauté',
  neutral: 'Sans verdict', stale: 'Périmé',
};

export function readList(file, example) {
  const src = fs.existsSync(file) ? file : example;
  let data;
  try { data = JSON.parse(fs.readFileSync(src, 'utf8')); } catch (e) { return { apps: [], maxAgeHours: 26, erreur: `${src.split('/').slice(-2).join('/')} illisible : ${e.message}` }; }
  const apps = (Array.isArray(data.apps) ? data.apps : [])
    .filter(a => a && typeof a.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(a.repo) && a.workflow)
    .map(a => ({ name: String(a.name || a.repo.split('/')[1]), repo: a.repo, workflow: String(a.workflow), branch: String(a.branch || 'main') }));
  const maxAgeHours = Number(data.maxAgeHours) > 0 ? Number(data.maxAgeHours) : 26;
  return { apps, maxAgeHours };
}

export function readToken(file, env = process.env) {
  if (env.ALPES_OS_SANTE_TOKEN) return env.ALPES_OS_SANTE_TOKEN;
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    const t = raw.startsWith('{') ? JSON.parse(raw).token : raw;
    return t && !/^colle-ici/.test(t) ? t : null;
  } catch { return null; }
}

// What a run says about the app: green only on success, everything else is red
export function verdict(run, { now, maxAgeHours }) {
  if (!run) return { etat: 'inconnu', libelle: 'Aucun contrôle encore', perime: false };
  const quand = run.run_started_at || run.created_at;
  const age = now - new Date(quand).getTime();
  return {
    etat: OK.has(run.conclusion) ? 'ok' : 'echec',
    libelle: LIBELLE[run.conclusion] ?? 'En échec',
    quand,
    url: run.html_url,
    perime: age > maxAgeHours * 3600e3,
    ageHeures: Math.floor(age / 3600e3),
  };
}

function why(status, repo) {
  if (status === 401) return 'GitHub refuse l’accès : le jeton de credentials/github-sante.json est expiré ou faux';
  if (status === 403) return `GitHub refuse l’accès à ${repo} (droit Actions en lecture manquant, ou limite d’appels atteinte)`;
  if (status === 404) return `${repo} ou son contrôle introuvable, ou le jeton n’a pas accès à ce dépôt`;
  return `GitHub a répondu ${status}`;
}

export function makeSante({ configFile, exampleFile, tokenFile, fetch = globalThis.fetch, now = () => Date.now(), env = process.env }) {
  const cache = new Map();          // key -> { at, run, workflowId }
  const ids = new Map();            // repo|name -> workflow id

  async function gh(token, url) {
    const r = await fetch(`${API}${url}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'alpes-os' },
      signal: AbortSignal.timeout(10e3),
    });
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
    return r.json();
  }

  // the workflow may be given by its file (sante-prod.yml) or by the name shown on GitHub (Santé prod)
  async function workflowRef(token, app) {
    if (/\.ya?ml$/i.test(app.workflow) || /^\d+$/.test(app.workflow)) return encodeURIComponent(app.workflow);
    const key = `${app.repo}|${app.workflow}`;
    if (ids.has(key)) return ids.get(key);
    const { workflows = [] } = await gh(token, `/repos/${app.repo}/actions/workflows?per_page=100`);
    const norm = s => String(s).normalize('NFC').trim().toLowerCase();
    let id = workflows.find(w => norm(w.name) === norm(app.workflow))?.id;
    // GitHub keeps the name a workflow had when first registered (signature-app's health.yml is
    // still listed as « App Health Check »), while its runs carry the current name: look there too
    if (!id) {
      const { workflow_runs = [] } = await gh(token, `/repos/${app.repo}/actions/runs?per_page=100`);
      id = workflow_runs.find(r => norm(r.name) === norm(app.workflow))?.workflow_id;
    }
    if (!id) { const e = new Error('introuvable'); e.status = 404; throw e; }
    ids.set(key, id);
    return id;
  }

  async function lastRun(token, app, force) {
    const key = `${app.repo}|${app.workflow}|${app.branch}`;
    const hit = cache.get(key);
    if (!force && hit && now() - hit.at < TTL) return hit;
    try {
      const ref = await workflowRef(token, app);
      // the last finished run: a check still running has no verdict yet
      const q = `branch=${encodeURIComponent(app.branch)}&status=completed&per_page=1`;
      const { workflow_runs = [] } = await gh(token, `/repos/${app.repo}/actions/workflows/${ref}/runs?${q}`);
      const v = { at: now(), run: workflow_runs[0] ?? null };
      cache.set(key, v);
      return v;
    } catch (e) {
      ids.delete(`${app.repo}|${app.workflow}`);
      const erreur = e.status ? why(e.status, app.repo) : `GitHub injoignable (${e.name === 'TimeoutError' ? 'délai dépassé' : e.message})`;
      // the last known run stays on screen, with the reason it could not be refreshed
      return { at: hit?.at ?? null, run: hit?.run ?? null, erreur };
    }
  }

  return {
    async etat({ force = false } = {}) {
      const { apps, maxAgeHours, erreur } = readList(configFile, exampleFile);
      const token = readToken(tokenFile, env);
      if (!token) return { acces: false, maxAgeHours, erreur, apps: apps.map(a => ({ name: a.name, repo: a.repo, etat: 'inconnu', libelle: 'Pas encore lu' })) };
      const out = await Promise.all(apps.map(async a => {
        const r = await lastRun(token, a, force);
        return { name: a.name, repo: a.repo, verifie: r.at ? new Date(r.at).toISOString() : null, ...verdict(r.run, { now: now(), maxAgeHours }), ...(r.erreur ? { erreur: r.erreur } : {}) };
      }));
      return { acces: true, maxAgeHours, erreur, apps: out };
    },
  };
}
