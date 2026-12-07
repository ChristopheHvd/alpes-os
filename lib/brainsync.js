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
import os from 'node:os';
import path from 'node:path';

const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10' };

// The second-brain repo is private and its remote is https: under launchd no credential
// helper answers (« could not read Username »), so every fetch failed. The fine-grained token
// Claude Code already uses on this Mac (env.GH_TOKEN of ~/.claude/settings.json, or GH_TOKEN
// in the environment) is handed to git for this call only, never written to a config.
export function githubToken({ env = process.env, home = os.homedir() } = {}) {
  if (env.GH_TOKEN) return env.GH_TOKEN;
  try { return JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env?.GH_TOKEN || null; }
  catch { return null; }
}
const HELPER = 'credential.helper=!f() { echo username=x-access-token; echo "password=$ALPES_OS_GH_TOKEN"; }; f';

function git(root, args, timeout = 20e3) {
  const token = githubToken();
  const auth = token ? ['-c', 'credential.helper=', '-c', HELPER] : [];
  const r = spawnSync('git', [...auth, '-C', root, ...args], { encoding: 'utf8', timeout, env: { ...process.env, ...ENV, ...(token ? { ALPES_OS_GH_TOKEN: token } : {}) } });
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
    // without a fetch, origin/main is as old as the clone: the lag is unknown, not zero
    if (!f.ok) return done({ ok: false, retard: null, raison: `GitHub injoignable : ${short(f.out)}` });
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
      if (!last || last.ok || last.retard === 0) return null;
      const retard = last.retard == null ? 'peut-être du retard' : `${last.retard} commit(s) de retard`;
      return `Le second cerveau de ce Mac a ${retard} sur GitHub (${last.raison}). La todo, les projets et le journal lus ici peuvent être périmés : ne rien reporter ni proposer sans le signaler.`;
    },
  };
}
