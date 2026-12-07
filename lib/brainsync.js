// Keeps the local second-brain clone level with origin/main.
//
// AlpesOS reads the todo, the projects and the journal from the clone on this Mac,
// but the curator may have pushed from the other Mac. Until now only the Claude Code
// SessionStart hook (second-brain/brain/references/scripts/machine/sync.sh) pulled it:
// a Mac where no Claude Code session opened for days kept an old todo, and the stand-up
// composed the day on top of it, bringing back tasks done and closed elsewhere.
//
// Same rules as sync.sh: fast-forward only, only on main, never while the curator holds
// its lock or runs. Never merges, never commits. When it cannot catch up, it says how far
// behind the clone is, so the routines can warn instead of trusting stale facts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10' };

function git(root, args, timeout = 20e3) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout, env: { ...process.env, ...ENV } });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.error) return { ok: false, out: r.error.code === 'ETIMEDOUT' ? 'délai dépassé' : r.error.message };
  return { ok: r.status === 0, out };
}
const short = s => String(s).trim().split('\n').slice(-3).join(' ').slice(0, 300);

export function makeBrainSync(root, { busy = () => false, now = () => new Date() } = {}) {
  let last = null;

  function sync() {
    const at = now().toISOString();
    const done = r => (last = { at, ...r });
    if (!fs.existsSync(path.join(root, '.git'))) return done({ ok: false, retard: null, raison: 'pas un dépôt git' });
    if (fs.existsSync(path.join(root, 'brain', 'inbox', 'curator.lock')) || busy()) return done({ ok: true, retard: null, raison: 'curateur en cours, synchro reportée' });
    const branch = git(root, ['branch', '--show-current']).out;
    const f = git(root, ['fetch', '--quiet', 'origin', 'main'], 15e3);
    const behind = () => Number(git(root, ['rev-list', '--count', 'HEAD..origin/main']).out) || 0;
    if (!f.ok) return done({ ok: false, retard: behind(), raison: `GitHub injoignable : ${short(f.out)}` });
    if (branch !== 'main') return done({ ok: false, retard: behind(), raison: `le clone est sur la branche ${branch || '(détachée)'}, pas main` });
    const before = git(root, ['rev-parse', 'HEAD']).out;
    const m = git(root, ['merge', '--ff-only', '--quiet', 'origin/main']);
    const after = git(root, ['rev-parse', 'HEAD']).out;
    if (!m.ok) return done({ ok: false, retard: behind(), raison: `avance rapide impossible : ${short(m.out)}` });
    return done({ ok: true, retard: 0, maj: before !== after });
  }

  return {
    sync,
    status: () => last,
    // what the routines put in their context when the clone could not catch up
    alerte() {
      if (!last || last.ok || !last.retard) return null;
      return `Le second cerveau de ce Mac a ${last.retard} commit(s) de retard sur GitHub (${last.raison}). La todo, les projets et le journal lus ici peuvent être périmés : ne rien reporter ni proposer sans le signaler.`;
    },
  };
}
