// The daily finance check: once a day, a model compares the schedules in
// brain/finance with what reality shows — the invoices filed in kDrive, the
// contracts and invoices the client and project notes record, the mails about
// invoices and payments — and says what is missing or out of date.
//
// The server gathers the facts and gives the model read-only tools (Read, Glob, Grep)
// on the second brain and kDrive, so it can open an invoice PDF to read its amount.
// What it finds is checked here before anything is written:
//   - applied at once: a certain finding the facts back (a new line whose amount is
//     written in the material, a status that moves forward, a date, a reference);
//   - kept to check by hand: everything else (an amount changed, a cashed line
//     reopened, a figure the server could not find), listed on the Finances tab.
// Writes go through lib/finance.js, so the curator still gets them as events.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { moneyKey } from './propositions.js';
import { figures } from './review.js';

const TIMEOUT_MS = 8 * 60e3;
const MAX_APPLIED = 12;
const STATUTS = ['encaisse', 'a_encaisser', 'devis'];
const RANK = { devis: 0, a_encaisser: 1, encaisse: 2 };

export const SYSTEM = `Tu vérifies chaque matin les finances d'Alpes IA, la micro-entreprise de Christophe
(formation et accompagnement IA, TVA non applicable, montants HT). Le tableau de bord additionne les
échéances des notes brain/finance du second brain : encaisse (argent reçu), a_encaisser (signé ou
facturé, attendu), devis (pas encore signé). Ces échéances doivent refléter la réalité.

Le CONTEXTE donne, en JSON : la date du jour, les notes finance avec leurs échéances (chacune avec
son index), les clients, l'agenda des 45 derniers et 60 prochains jours, des extraits des fiches clients, projets et finance qui parlent d'argent
(contrats, factures, mensualités, paiements), la liste des factures PDF rangées dans kDrive, les
mails des 35 derniers jours qui parlent de facture, paiement, virement, contrat ou devis, et les
sources illisibles s'il y en a. Tu peux lire les fichiers avec Read, Glob et Grep (second brain dans
le dossier courant, kDrive dans le dossier ajouté) : ouvre une facture PDF pour lire son montant et sa
date d'échéance quand le nom du fichier ne suffit pas. Ne lis rien d'autre que ce qu'il faut.

Cherche ce qui manque ou n'est plus à jour :
- un contrat signé ou une facture émise sans échéance correspondante (un abonnement mensuel signé donne
  une échéance par mois prévu au contrat, chacune à sa date de paiement attendue) ;
- une échéance a_encaisser que la réalité montre payée (mail de confirmation de paiement ou de
  virement, note qui dit réglé) : statut encaisse, date du paiement ;
- un devis que la réalité montre signé ou accepté : statut a_encaisser ;
- une date d'échéance fausse ou absente quand une facture ou un mail donne la bonne ;
- une référence de facture (FAC-AAAA-NNN) absente d'une échéance qui y correspond ;
- une échéance a_encaisser sans ref et sans fin : sa date de fin de prestation (dernière séance de
  formation, livraison, signature pour un acompte), quand l'agenda, une convention, une note ou un
  mail la donne. Une prestation dont une séance reste à venir dans l'agenda n'a pas encore de fin.
La date d'une échéance à encaisser est la date de la facture plus le délai de paiement du client
(sa fiche le donne, par exemple 45 jours), jamais la date de la prestation par défaut.

Rends :
- constats : de zéro à douze. action : ajouter (nouvelle échéance) ou modifier (échéance existante,
  par note et index). note : le slug de la note finance concernée, ou "" pour ajouter chez un client qui
  n'en a pas. index : l'index de l'échéance pour modifier, -1 pour ajouter. client : le slug du client.
  libelle, montant (en euros), date (AAAA-MM-JJ, quand l'argent arrive ou est arrivé), statut, ref
  (numéro de facture ou de devis, "" si aucun), fin (AAAA-MM-JJ, fin de la prestation, "" si inconnue) : la ligne telle qu'elle doit être après correction.
  preuve : le fait daté qui le montre et d'où vient le montant, 160 caractères au plus (« contrat
  signé le 26/11, 1 990 € par mois du 01/12 au 31/05 : brain/projects/x.md »).
  certitude : forte seulement si un document ou un mail le dit sans ambiguïté ; faible sinon.
- resume : une phrase, l'état des finances après vérification, sans formule d'introduction.

N'invente jamais un montant : il doit venir d'un document, d'une note ou d'un mail. Rien qui soit déjà
juste dans les notes. Pas de constat sur Third Bridge. Écris en français, sans emoji.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['constats', 'resume'],
  properties: {
    resume: { type: 'string' },
    constats: {
      type: 'array', maxItems: 12,
      items: {
        type: 'object', additionalProperties: false,
        required: ['action', 'note', 'index', 'client', 'libelle', 'montant', 'date', 'statut', 'ref', 'fin', 'preuve', 'certitude'],
        properties: {
          action: { type: 'string', enum: ['ajouter', 'modifier'] }, note: { type: 'string' }, index: { type: 'integer' },
          client: { type: 'string' }, libelle: { type: 'string' }, montant: { type: 'number' }, date: { type: 'string' },
          statut: { type: 'string', enum: STATUTS }, ref: { type: 'string' }, fin: { type: 'string' }, preuve: { type: 'string' },
          certitude: { type: 'string', enum: ['forte', 'faible'] },
        },
      },
    },
  },
};

const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const cents = n => Math.round(Number(n) * 100) / 100;

// The lines of a note that talk about money: what a contract, an invoice or a payment says.
export const moneyLines = txt => String(txt).split('\n')
  .filter(l => /\d\s?€|€\s?\d|FAC-\d|DEV-\d|factur|contrat|sign[ée]|mensualit|encaiss|r[éè]gl[ée]|virement|paiement|d[ée]lai/i.test(l))
  .map(l => l.trim().slice(0, 300)).filter(Boolean).slice(0, 15);

// Invoice PDFs filed in kDrive, by name: Facture_… or FAC-AAAA-NNN.
export function listInvoices(root, { maxDepth = 5, max = 120 } = {}) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || out.length >= max) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (/\.pdf$/i.test(e.name) && /factur|FAC-?\d/i.test(e.name)) {
        let mtime = '';
        try { mtime = fs.statSync(abs).mtime.toISOString().slice(0, 10); } catch { /* gone meanwhile */ }
        out.push({ chemin: path.relative(root, abs).split(path.sep).join('/'), modifie: mtime });
      }
      if (out.length >= max) return;
    }
  };
  walk(root, 0);
  return out.sort((a, b) => b.modifie.localeCompare(a.modifie));
}

// A finding the facts support, sorted into what is applied and what is to check.
// Returns { kind: 'appliquer' | 'verifier' | null, fix, raison }.
export function checkFix(c, ctx) {
  const notes = ctx.notes_finance ?? [];
  const fix = {
    action: c.action === 'modifier' ? 'modifier' : 'ajouter', note: line(c.note, 80), index: Number.isInteger(c.index) ? c.index : -1,
    client: line(c.client, 80), libelle: line(c.libelle, 160), montant: cents(c.montant), date: ISO.test(c.date ?? '') ? c.date : '',
    statut: STATUTS.includes(c.statut) ? c.statut : 'a_encaisser', ref: line(c.ref, 40).replace(/[^\w.-]/g, ''), fin: ISO.test(c.fin ?? '') ? c.fin : '',
    preuve: line(c.preuve, 160), certitude: c.certitude === 'forte' ? 'forte' : 'faible',
  };
  if (!fix.preuve || !(fix.montant > 0) || !fix.libelle) return { kind: null, fix, raison: 'constat incomplet' };
  const sure = fix.certitude === 'forte';

  if (fix.action === 'modifier') {
    const n = notes.find(x => x.note === fix.note), cur = n?.echeances.find(e => e.index === fix.index);
    if (!cur) return { kind: null, fix, raison: 'échéance introuvable' };
    fix.client = n.client || fix.client;
    const changes = [];
    if (fix.statut !== cur.statut) changes.push('statut');
    if (fix.date && fix.date !== cur.date) changes.push('date');
    if (fix.montant !== cur.montant) changes.push('montant');
    if (fix.ref && fix.ref !== cur.ref) changes.push('ref');
    if (fix.fin && fix.fin !== cur.fin) changes.push('fin');
    if (fix.libelle !== cur.libelle) changes.push('libelle');
    if (!changes.length) return { kind: null, fix, raison: 'déjà à jour' };
    fix.avant = { libelle: cur.libelle, montant: cur.montant, date: cur.date, statut: cur.statut, ref: cur.ref, fin: cur.fin ?? '' };
    fix.changes = changes;
    // a status only moves forward on its own; an amount is never changed without him
    if (changes.includes('montant')) return { kind: 'verifier', fix, raison: 'montant différent' };
    if (RANK[fix.statut] < RANK[cur.statut]) return { kind: 'verifier', fix, raison: 'statut qui recule' };
    if (cur.statut === 'encaisse' && changes.includes('date')) return { kind: 'verifier', fix, raison: "date d'un encaissement" };
    if (fix.statut === 'encaisse' && !fix.date) return { kind: 'verifier', fix, raison: 'encaissement sans date' };
    return { kind: sure ? 'appliquer' : 'verifier', fix, raison: sure ? '' : 'certitude faible' };
  }

  if (!(ctx.clients ?? []).some(x => x.slug === fix.client)) return { kind: null, fix, raison: 'client inconnu' };
  if (!fix.date) return { kind: 'verifier', fix, raison: 'sans date' };
  const mine = notes.filter(n => n.client === fix.client);
  if (mine.some(n => n.echeances.some(e => moneyKey({ ...e, client: fix.client }) === moneyKey(fix)))) return { kind: null, fix, raison: 'déjà dans les finances' };
  fix.note = mine.find(n => n.note === fix.note)?.note ?? mine[0]?.note ?? '';
  const seen = figures(JSON.stringify([ctx.extraits ?? {}, ctx.mails ?? [], ctx.factures_kdrive ?? []]));
  if (!seen.has(fix.montant)) return { kind: 'verifier', fix, raison: 'montant lu seulement dans un PDF' };
  return { kind: sure ? 'appliquer' : 'verifier', fix, raison: sure ? '' : 'certitude faible' };
}

// due once a day, from `at` (HH:MM, local time) on, failed attempts included
export function dueToday(now, at, lastAttempt) {
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (hhmm < at) return false;
  return !(lastAttempt && new Date(lastAttempt).toDateString() === now.toDateString());
}

function ask(bin, { model, effort, system = SYSTEM, cwd, addDirs = [] }, ctx) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', model, ...(effort ? ['--effort', effort] : []), '--tools', 'Read,Glob,Grep', '--allowedTools', 'Read,Glob,Grep',
      ...addDirs.flatMap(d => ['--add-dir', d]), '--strict-mcp-config', '--no-session-persistence',
      '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA), '--system-prompt', system];
    const child = spawn(bin, args, { cwd, env: { ...process.env, CLAUDECODE: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-1000); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(out);
        const data = r.structured_output ?? JSON.parse(r.result);
        if (r.is_error || !data) throw new Error(String(r.result ?? 'réponse vide').slice(0, 300));
        resolve(data);
      } catch (e) { reject(new Error(`vérification échouée (code ${code}) : ${(err || out || e.message).slice(-300)}`)); }
    });
    child.stdin.end(`CONTEXTE:\n${JSON.stringify(ctx, null, 1)}`);
  });
}

// opts: { bin, at, auto, cwd, addDirs, model, effort, system } (model, effort and system read at each pass)
// deps: { context(), appliquer(fix), proposer(fix) } — proposer turns a doubtful new line
// into a one-click proposition; it may be null.
export function makeFinanceCheck(file, opts, { context, appliquer, proposer = null, ask: askFn = ask }) {
  let state = {};
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* never ran */ }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 1));
    fs.renameSync(file + '.tmp', file);
  };
  let running = null;

  async function pass(reason) {
    const started = new Date();
    state.attemptAt = started.toISOString();
    save();
    const ctx = await context();
    const { model, effort, system } = opts;
    const out = await askFn(opts.bin, { model, effort, system, cwd: opts.cwd, addDirs: opts.addDirs ?? [] }, ctx);
    const appliques = [], aVerifier = [];
    for (const c of (out.constats ?? []).slice(0, 12)) {
      const { kind, fix, raison } = checkFix(c, ctx);
      if (kind === 'appliquer' && appliques.length < MAX_APPLIED) {
        try {
          const done = appliquer(fix);
          // what one line just added changes the next check (two months the same day)
          if (done?.note && fix.action === 'ajouter') {
            const n = ctx.notes_finance.find(x => x.note === done.note) ?? (ctx.notes_finance.push({ note: done.note, client: fix.client, echeances: [] }), ctx.notes_finance.at(-1));
            n.echeances.push({ index: n.echeances.length, libelle: fix.libelle, montant: fix.montant, date: fix.date, statut: fix.statut, ref: fix.ref, fin: fix.fin });
          }
          appliques.push({ ...fix, note: done?.note ?? fix.note });
        } catch (e) { aVerifier.push({ ...fix, raison: `écriture refusée : ${line(e.message, 120)}` }); }
      } else if (kind) {
        let proposition = null;
        if (proposer && fix.action === 'ajouter' && fix.statut !== 'encaisse' && fix.date) { try { proposition = proposer(fix)?.id ?? null; } catch { /* stays listed */ } }
        aVerifier.push({ ...fix, raison: raison || 'à confirmer', ...(proposition ? { proposition } : {}) });
      }
    }
    state = {
      at: new Date().toISOString(), attemptAt: state.attemptAt, reason, model, ms: Date.now() - started, error: null,
      resume: line(out.resume, 240), appliques, a_verifier: aVerifier, sources: ctx.sources ?? {},
    };
    save();
    return state;
  }

  function run(reason = 'demandée') {
    if (running) return { already: true, done: running };
    running = pass(reason).catch(e => {
      state = { ...state, error: line(e.message, 400), errorAt: new Date().toISOString() };
      save();
      throw e;
    }).finally(() => { running = null; });
    return { already: false, done: running };
  }

  function tick(now = new Date()) {
    if (!opts.auto || running || !dueToday(now, opts.at, state.attemptAt)) return;
    run('planifiée').done.catch(e => console.error('finance-check', e.message));
  }

  return { run, tick, status: () => ({ ...state, running: !!running, auto: !!opts.auto, heure: opts.at }) };
}
