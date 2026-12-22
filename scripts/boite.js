#!/usr/bin/env node
// Read-only access to the professional mailbox and calendars, straight through
// Infomaniak's API, for any agent (Claude, Codex, a script): no MCP server.
// Token, first found: env INFOMANIAK_TOKEN (mail) / INFOMANIAK_CALENDAR_TOKEN
// (calendar, else INFOMANIAK_TOKEN), then ~/.config/alpesia/infomaniak.json
// ({ "token", "calendarToken"? }), then AlpesOS's credentials/. Mailbox: env
// INFOMANIAK_MAILBOX, else config/config.json mail.mailbox, else christophe@alpes-ia.fr.
// Never prints a token and never sends: « brouillon » only saves a draft in the
// mailbox, for Christophe to read and send himself.
//
//   node scripts/boite.js comptes
//   node scripts/boite.js mail recents [--jours 7] [--max 60]
//   node scripts/boite.js mail cherche <texte> [--jours 365] [--max 20] [--dossiers INBOX,SENT,ARCHIVE]
//   node scripts/boite.js mail lire <fil> [--derniers 5] [--max-car 4000]
//   node scripts/boite.js mail brouillon --a <adresses> --objet <objet> [--cc <adresses>] [--texte] [--sans-signature] [--nouveau | --remplace <id>] < texte.txt
//     HTML by default: the text becomes paragraphs (links clickable) followed by the mailbox's
//     default signature. Refused when a draft already waits for this recipient: --remplace rewrites
//     it (attachments kept), --nouveau adds one on another subject. --html: stdin is already HTML. --texte: plain text, no signature.
//   node scripts/boite.js contacts cherche <nom ou adresse> [--max 20]
//     Infomaniak address book. Token: INFOMANIAK_CONTACTS_TOKEN, contactsToken in
//     ~/.config/alpesia/infomaniak.json or credentials/infomaniak.json, else the mail token.
//   node scripts/boite.js agenda [--jours 14] [--passe 0]
//
// Output: JSON on stdout. Errors: JSON { erreur } on stdout, exit code 1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeMail } from '../lib/mail.js';
import { makeContacts } from '../lib/contacts.js';
import { makeInfomaniakCalendar } from '../lib/calendar-infomaniak.js';
import { makeGoogle } from '../lib/google.js';
import { makeCalendar } from '../lib/calendar.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CRED = path.join(ROOT, 'credentials');
const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.json'), 'utf8')); } catch { return {}; } })();
const mailCfg = { folder: 'INBOX', ...(cfg.mail ?? {}) };
mailCfg.mailbox = process.env.INFOMANIAK_MAILBOX || mailCfg.mailbox || 'christophe@alpes-ia.fr';
const home = (() => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'alpesia', 'infomaniak.json'), 'utf8')); } catch { return {}; } })();
const mailToken = process.env.INFOMANIAK_TOKEN || home.token || null;
const cred = (() => { try { return JSON.parse(fs.readFileSync(path.join(CRED, 'infomaniak.json'), 'utf8')); } catch { return {}; } })();
// Same order as the mail client: a dedicated contacts token, else the mail token wherever it lives.
const contactsToken = process.env.INFOMANIAK_CONTACTS_TOKEN || home.contactsToken || cred.contactsToken || mailToken || cred.token || null;
const calToken = process.env.INFOMANIAK_CALENDAR_TOKEN || home.calendarToken || process.env.INFOMANIAK_TOKEN || home.token || null;
const source = (given, file) => given ? 'env ou ~/.config/alpesia' : fs.existsSync(path.join(CRED, file)) ? `alpes-os/credentials/${file}` : null;

const args = process.argv.slice(2);
const flag = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const num = (name, def) => { const n = Number(flag(name, def)); return Number.isFinite(n) ? n : def; };
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

const out = x => { process.stdout.write(JSON.stringify(x, null, 2) + '\n'); };
const fail = e => { out({ erreur: e?.message ?? String(e) }); process.exit(1); };

const mail = () => makeMail(CRED, { mailbox: mailCfg.mailbox, fromName: mailCfg.fromName, folder: mailCfg.folder, token: mailToken });

async function agenda({ jours, passe }) {
  const events = [], erreurs = [];
  const inf = makeInfomaniakCalendar(path.join(CRED, 'infomaniak-calendar.json'), {
    selfAddresses: [mailCfg.mailbox, ...(cfg.calendar?.selfAddresses ?? [])], token: calToken,
  });
  if (inf.actif()) {
    try { events.push(...(await inf.events({ pastDays: passe, days: jours })).map(e => ({ source: 'pro (Infomaniak)', ...e }))); }
    catch (e) { erreurs.push(e.message); }
  } else erreurs.push('agenda pro : aucun jeton (INFOMANIAK_CALENDAR_TOKEN, ~/.config/alpesia/infomaniak.json ou credentials/infomaniak-calendar.json)');
  const google = makeGoogle(CRED, cfg.port ?? 4545);
  if (google.status().hasCalendar) {
    try {
      const cal = makeCalendar(() => google.accessToken(), () => true, cfg.calendar ?? {});
      const g = await cal.upcoming({ days: jours, pastDays: passe, max: 200 });
      events.push(...g.events.map(e => ({ source: `perso (Google : ${e.calendar})`, ...e })));
    } catch (e) { erreurs.push(`agenda Google : ${e.message.slice(0, 200)}`); }
  } else erreurs.push('agenda Google : non autorisé dans AlpesOS (utiliser le connecteur Google Calendar)');
  // the pro calendar is also imported into Google as « AlpesIA »: keep one copy
  const seen = new Set();
  const uniq = events.filter(e => { const k = `${String(e.title).trim().toLowerCase()}@${String(e.start).slice(0, 16)}`; return seen.has(k) ? false : (seen.add(k), true); });
  return { fuseau: 'Europe/Paris', evenements: uniq.sort((a, b) => String(a.start).localeCompare(String(b.start))), ...(erreurs.length ? { erreurs } : {}) };
}

try {
  const [cmd, sub, ...rest] = positional;
  if (cmd === 'comptes') {
    out({
      mail_pro: { boite: mailCfg.mailbox, jeton: source(mailToken, 'infomaniak.json') },
      agenda_pro: { jeton: source(calToken, 'infomaniak-calendar.json') },
      contacts_pro: { jeton: contactsToken ? (process.env.INFOMANIAK_CONTACTS_TOKEN || home.contactsToken || cred.contactsToken ? 'jeton contacts dédié' : 'jeton du mail') : null },
      agenda_google_alpesos: { autorise: makeGoogle(CRED, cfg.port ?? 4545).status().hasCalendar, agendas: cfg.calendar?.calendars ?? ['primary'] },
      perso: 'Gmail et Google Calendar perso (havard.christophe@gmail.com) : connecteurs Google de l’agent ; l’agenda Google est aussi lu ici si AlpesOS a l’autorisation',
    });
  } else if (cmd === 'mail' && sub === 'recents') {
    out(await mail().recent({ days: num('jours', 7), max: num('max', 60) }));
  } else if (cmd === 'mail' && sub === 'cherche') {
    const folders = String(flag('dossiers', 'INBOX,SENT,ARCHIVE')).split(',').map(s => s.trim()).filter(Boolean);
    out(await mail().search(rest.join(' '), { folders, days: num('jours', 365), max: num('max', 20) }));
  } else if (cmd === 'mail' && sub === 'lire') {
    if (!rest[0]) throw new Error('mail lire <fil> : identifiant de fil manquant (champ « fil » de mail cherche)');
    out(await mail().threadText(rest[0], { last: num('derniers', 5), maxChars: num('max-car', 4000) }));
  } else if (cmd === 'mail' && sub === 'brouillon') {
    const to = flag('a'), subject = flag('objet');
    if (!to || !subject) throw new Error('mail brouillon --a <adresses> --objet <objet> < texte (le texte arrive sur l’entrée standard)');
    const body = fs.readFileSync(0, 'utf8');
    if (!body.trim()) throw new Error('texte du brouillon vide (à passer sur l’entrée standard)');
    const texte = args.includes('--texte'), html = args.includes('--html');
    const m = { to, cc: flag('cc'), subject, body: html ? '' : body, html: html ? body : undefined, texte, signature: !args.includes('--sans-signature') };
    try {
      const id = flag('remplace');
      out({ ...(id ? await mail().updateDraft(id, m) : await mail().createDraft(m, { nouveau: args.includes('--nouveau') })), envoye: false });
    } catch (e) {
      if (!e.drafts) throw e;
      out({ erreur: `${e.message} : même sujet, relancer avec --remplace <id> ; autre sujet, avec --nouveau`, brouillons: e.drafts });
      process.exitCode = 1;
    }
  } else if (cmd === 'contacts' && sub === 'cherche') {
    if (!rest.length) throw new Error('contacts cherche <nom ou adresse>');
    out(await makeContacts(contactsToken).search(rest.join(' '), { max: num('max', 20) }));
  } else if (cmd === 'agenda') {
    out(await agenda({ jours: num('jours', 14), passe: num('passe', 0) }));
  } else {
    throw new Error('usage : comptes | mail recents | mail cherche <texte> | mail lire <fil> | mail brouillon | contacts cherche | agenda (voir l’en-tête de scripts/boite.js)');
  }
} catch (e) { fail(e); }
