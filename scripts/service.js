// AlpesOS as a macOS service: launchd starts it at login, starts it again after any exit
// (a crash, or the « Mettre à jour et redémarrer » button), and it updates itself at
// each start (scripts/service/start.sh).
//
//   npm run service:install     once, from a terminal where `claude` works
//   npm run service:uninstall   back to `npm start` by hand
//   npm run service:status
//   npm run restart             after a change made by hand
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'fr.alpesia.alpes-os';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const DOMAIN = `gui/${process.getuid?.()}`;
const LOG = path.join(ROOT, 'output', 'service.log');

const launchctl = (...args) => spawnSync('launchctl', args, { encoding: 'utf8' });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const port = () => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.json'), 'utf8')).port ?? 4545; } catch { return 4545; } };
const loaded = () => launchctl('print', `${DOMAIN}/${LABEL}`).status === 0;
const which = bin => spawnSync('/bin/sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).stdout.trim();
const fail = msg => { console.error(msg); process.exit(1); };

async function repond() {
  try { await fetch(`http://localhost:${port()}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

function plist() {
  // launchd doesn't read the shell profile: PATH is the one of this terminal, so node,
  // npm, git and claude are found as they are here
  const env = { PATH: process.env.PATH, HOME: os.homedir(), ALPES_OS_SERVICE: '1', ALPES_OS_NODE: process.execPath, LANG: process.env.LANG || 'fr_FR.UTF-8' };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>${esc(path.join(ROOT, 'scripts', 'service', 'start.sh'))}</string></array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${k}</key><string>${esc(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${esc(LOG)}</string>
  <key>StandardErrorPath</key><string>${esc(LOG)}</string>
</dict>
</plist>
`;
}

const commands = {
  async install() {
    if (process.platform !== 'darwin') fail('launchd : macOS seulement');
    if (!fs.existsSync(path.join(ROOT, 'config', 'config.json'))) fail('config/config.json manquant : voir le README, Installation');
    if (!loaded() && await repond()) fail(`Un AlpesOS tourne déjà sur le port ${port()} (npm start dans un terminal, ou pm2) : arrête-le (Ctrl-C, ou pm2 delete alpes-os), puis relance cette commande.`);
    if (!which('claude')) console.warn('Attention : `claude` est introuvable dans ce PATH. Les micro apps et les agents échoueront. Lance cette commande depuis un terminal où `claude` marche.');
    fs.mkdirSync(path.dirname(PLIST), { recursive: true });
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    if (loaded()) launchctl('bootout', `${DOMAIN}/${LABEL}`);
    fs.writeFileSync(PLIST, plist());
    const r = launchctl('bootstrap', DOMAIN, PLIST);
    if (r.status !== 0) fail(`launchctl bootstrap : ${r.stderr || r.stdout}`);
    for (let i = 0; i < 40 && !(await repond()); i++) await new Promise(res => setTimeout(res, 500));
    console.log(await repond()
      ? `AlpesOS tourne en service : http://localhost:${port()}\nIl démarre seul à chaque ouverture de session. Journal : ${LOG}`
      : `Service installé, mais rien ne répond encore sur le port ${port()}. Regarde ${LOG}`);
  },
  uninstall() {
    if (loaded()) launchctl('bootout', `${DOMAIN}/${LABEL}`);
    fs.rmSync(PLIST, { force: true });
    console.log('Service retiré. AlpesOS ne démarre plus seul : npm start pour le lancer à la main.');
  },
  restart() {
    if (!loaded()) fail('Le service n’est pas installé : npm run service:install');
    const r = launchctl('kickstart', '-k', `${DOMAIN}/${LABEL}`);
    if (r.status !== 0) fail(`launchctl kickstart : ${r.stderr || r.stdout}`);
    console.log('AlpesOS redémarre (mise à jour comprise).');
  },
  async status() {
    console.log(`service : ${loaded() ? 'installé' : 'absent'}${fs.existsSync(PLIST) ? ` (${PLIST})` : ''}`);
    console.log(`http://localhost:${port()} : ${await repond() ? 'répond' : 'ne répond pas'}`);
    try { const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'maj.json'), 'utf8')); console.log(`dernière mise à jour (${m.at}) : ${m.ok ? '' : `échec à ${m.etape}, `}${m.message ?? ''}`); } catch { /* none yet */ }
    console.log(`journal : ${LOG}`);
  },
};

const cmd = commands[process.argv[2]];
if (!cmd) fail(`usage : node scripts/service.js ${Object.keys(commands).join('|')}`);
await cmd();
