// Keeping AlpesOS up to date without a terminal.
//
// mettreAJour() runs before the server, at every start of the launchd service
// (scripts/service/start.sh): fast-forward to origin/main, npm ci when the
// dependencies changed, and a syntax check of server.js. Any failure puts the previous
// version back and the server starts anyway; the outcome goes to output/maj.json.
//
// makeMaj() lives in the server: it looks every hour for a newer version on GitHub
// (fetch only, the working tree is not touched) and restarts the service on request,
// which runs mettreAJour() again.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const GIT_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10',
};

function run(cmd, args, { cwd, timeout = 60e3 } = {}) {
  const r = spawnSync(cmd, args, { cwd, timeout, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.error) return { ok: false, out: r.error.code === 'ETIMEDOUT' ? `${cmd} : délai dépassé` : r.error.message };
  return { ok: r.status === 0, out };
}
const git = (root, args, timeout) => run('git', args, { cwd: root, timeout });
const tail = s => String(s).trim().split('\n').slice(-6).join('\n').slice(-800);

// npm sits next to the node that runs us; launchd's PATH may not know it otherwise
export function npmBin() {
  const near = path.join(path.dirname(process.execPath), 'npm');
  return fs.existsSync(near) ? near : 'npm';
}

// npm install rewrites package-lock.json on the Mac (another npm version, another
// platform): that local change alone used to block every update. It carries nothing
// of the user's, so it is put back before updating; npm ci then installs without
// touching it.
const LOCK = 'package-lock.json';
export function modifsLocales(root) {
  const r = git(root, ['status', '--porcelain', '--untracked-files=no']);
  if (!r.ok) return null;
  return r.out.split('\n').filter(Boolean).map(l => l.slice(2).trim());
}

// What npm installs at a given commit: the dependency lists and the lock file, without
// the version numbers of AlpesOS itself. A version bump alone used to count as a
// dependency change, ran npm install inside launchd, and a failure there put the
// previous version back: « Redémarrer » then seemed to do nothing.
function paquets(root, ref) {
  const lire = f => { const r = git(root, ['show', `${ref}:${f}`]); if (!r.ok) return null; try { return JSON.parse(r.out); } catch { return r.out; } };
  const p = lire('package.json'), l = lire('package-lock.json');
  const deps = o => (o && typeof o === 'object' ? [o.dependencies, o.devDependencies, o.optionalDependencies, o.peerDependencies] : o);
  if (l && typeof l === 'object') { delete l.version; if (l.packages?.['']) delete l.packages[''].version; }
  return JSON.stringify([deps(p), l]);
}

export function mettreAJour({ root, npm = [npmBin(), 'ci', '--no-audit', '--no-fund'], now = new Date() }) {
  const st = { at: now.toISOString(), ok: true, change: false };
  const fin = extra => {
    Object.assign(st, extra);
    try {
      fs.mkdirSync(path.join(root, 'output'), { recursive: true });
      fs.writeFileSync(path.join(root, 'output', 'maj.json'), JSON.stringify(st, null, 1));
    } catch { /* the server starts anyway */ }
    return st;
  };

  const head = () => git(root, ['rev-parse', '--short', 'HEAD']).out;
  st.from = head();
  const branche = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (branche !== 'main') return fin({ message: `branche ${branche} : pas de mise à jour automatique` });
  let modifs = modifsLocales(root);
  if (modifs?.length === 1 && modifs[0] === LOCK) { git(root, ['checkout', '--', LOCK]); modifs = modifsLocales(root); }
  if (!modifs || modifs.length) {
    return fin({ ok: false, etape: 'modifications locales', fichiers: modifs ?? [],
      message: `modifications locales non commitées (${(modifs ?? []).join(', ') || 'git status illisible'}) : pas de mise à jour automatique` });
  }

  const f = git(root, ['fetch', '--quiet', 'origin', 'main'], 30e3);
  if (!f.ok) return fin({ ok: false, etape: 'git fetch', message: tail(f.out) || 'GitHub injoignable' });
  const retard = Number(git(root, ['rev-list', '--count', 'HEAD..origin/main']).out) || 0;
  if (!retard) return fin({ message: 'déjà à jour' });

  const avant = git(root, ['rev-parse', 'HEAD']).out;
  const m = git(root, ['merge', '--ff-only', '--quiet', 'origin/main']);
  if (!m.ok) return fin({ ok: false, etape: 'git merge', message: tail(m.out) || 'main a divergé de origin/main' });

  const depsChangees = paquets(root, avant) !== paquets(root, 'HEAD');
  // back to the version that ran, with its dependencies
  const retour = (etape, out) => {
    git(root, ['reset', '--keep', avant]);
    if (depsChangees) run(npm[0], npm.slice(1), { cwd: root, timeout: 5 * 60e3 });
    git(root, ['checkout', '--', LOCK]);
    return fin({ ok: false, etape, message: tail(out), revenuA: head() });
  };
  if (depsChangees) {
    const n = run(npm[0], npm.slice(1), { cwd: root, timeout: 5 * 60e3 });
    if (!n.ok) return retour('npm ci', n.out);
  }
  const c = run(process.execPath, ['--check', 'server.js'], { cwd: root });
  if (!c.ok) return retour('node --check server.js', c.out);
  return fin({ change: true, to: head(), commits: retard, message: `${retard} commit(s) appliqué(s)` });
}

export function makeMaj({ root, service = process.env.ALPES_OS_SERVICE === '1', every = 60 * 60e3 }) {
  const etat = { verifieLe: null, retard: null, erreur: null };
  let enCours = false;
  const version = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { return null; } };
  const dernier = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'output', 'maj.json'), 'utf8')); } catch { return null; } };

  // async, so a slow network never holds the server
  const gitAsync = args => new Promise(resolve => {
    const c = spawn('git', args, { cwd: root, env: { ...process.env, ...GIT_ENV } });
    let out = '';
    const t = setTimeout(() => c.kill(), 30e3);
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { out += d; });
    c.on('error', e => { clearTimeout(t); resolve({ ok: false, out: e.message }); });
    c.on('close', code => { clearTimeout(t); resolve({ ok: code === 0, out: out.trim() }); });
  });

  async function verifier() {
    if (enCours) return;
    enCours = true;
    try {
      const f = await gitAsync(['fetch', '--quiet', 'origin', 'main']);
      if (!f.ok) { etat.erreur = tail(f.out) || 'GitHub injoignable'; return; }
      const r = await gitAsync(['rev-list', '--count', 'HEAD..origin/main']);
      etat.retard = Number(r.out) || 0;
      etat.erreur = null;
    } finally { etat.verifieLe = new Date().toISOString(); enCours = false; }
  }
  setTimeout(verifier, 60e3).unref();
  setInterval(verifier, every).unref();

  return {
    verifier,
    status: () => ({
      service, version: version(),
      commit: git(root, ['rev-parse', '--short', 'HEAD']).out || null,
      branche: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out || null,
      // what would stop the next update; the lock file alone does not
      modifs: (modifsLocales(root) ?? []).filter(f => f !== LOCK),
      ...etat, enCours, dernier: dernier(),
    }),
    // launchd starts the service again at once (KeepAlive), through the update
    redemarrer() {
      if (!service) throw new Error('AlpesOS ne tourne pas comme service : lance npm run service:install une fois');
      setTimeout(() => process.exit(0), 500);
    },
  };
}
