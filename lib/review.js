// The hourly review: once an hour on working days, a light model steps back on
// Christophe's day — what he did in Claude Code, his notes, projects, todo, agenda
// and money due — ranks today's tasks with one line of why each, and suggests what
// is missing. The server gathers every fact itself; the model gets no tools.
//
// The ranking stays in output/review.json, todo.md is never rewritten for it. The
// suggestions join the shared propositions block (lib/propositions.js), and so does
// money a client committed to by mail (type 'finance'): its amount must appear in
// the mail or in the second brain excerpts given to the model, or it is dropped.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { same, moneyKey } from './propositions.js';

// a slow morning run (cold start, a busy API) passed 3 minutes; 5 leaves room
const TIMEOUT_MS = 5 * 60e3;
const WHY = 80;

export const SYSTEM = `Tu fais la revue horaire de la journée de Christophe, indépendant à Annecy (IA générative
et automatisation pour TPE/PME). Le CONTEXTE donne, en JSON : l'heure, ce qu'il a fait depuis ce
matin dans Claude Code (une entrée par session : dossier, plage horaire, extraits de ce qu'il a
écrit), ses notes récentes, ses projets avec leur prochaine étape, ceux qu'il a mis en pause,
terminés ou archivés (projets_arretes, avec sa décision), sa todo, son agenda, ses échéances
financières et les mails de vraies personnes arrivés depuis la revue précédente. Il donne aussi la
réalité des sept derniers jours, dans realite : ses rendez-vous des sept derniers jours et des
quatorze prochains (agenda Google et Infomaniak), ses mails reçus et envoyés, et les résumés de ses réunions enregistrées dans Wispr.

Sa todo n'est pas toujours à jour : il avance souvent sans revenir la cocher. Avant de classer quoi que
ce soit, vérifie chaque tâche de taches_du_jour contre realite, activite_claude_code et notes_recentes.

Rends six choses :
- verification : une entrée par tâche de taches_du_jour (son id). statut :
  faite quand un fait montre qu'elle est faite (un mail envoyé à la bonne personne sur ce sujet, une
  réunion où la chose a été décidée ou réglée, une session de travail qui l'a livrée) ;
  depassee quand elle n'a plus d'objet (« avant la réunion de demain » alors que la réunion a eu lieu,
  une date passée, une décision prise autrement) ;
  a_faire sinon, et dans le doute.
  certitude : forte seulement si le fait cité ne laisse aucun doute (bonne personne, bon sujet, date
  cohérente) ; faible sinon. preuve : le fait, daté, en une ligne de ${WHY} caractères au plus
  (« mail envoyé à Margot Brun le 16/11 : résumé de l'abonnement »). Vide pour a_faire.
  Une tâche reportée depuis plusieurs jours n'est pas faite pour autant : il faut un fait.
- summary : de deux à quatre puces courtes, 70 caractères environ chacune : sur quoi il a passé
  sa journée jusqu'ici (activite_claude_code, notes_recentes), puis ce qui reste ouvert. Un fait
  par puce, tiré du contexte. Parle de son travail, pas de l'outil. Pas de tiret en tête, pas de
  formule d'introduction, pas d'encouragement, pas de conseil.
- ranking : chaque tâche de taches_du_jour restée a_faire une seule fois, par son id, dans l'ordre où il devrait
  les prendre à partir de maintenant (l'heure, l'agenda, les échéances, ce sur quoi il travaille).
  why : pourquoi cette place, en une ligne de ${WHY} caractères au plus.
- propositions : de zéro à trois tâches qui manquent à sa todo et qui comptent pour aujourd'hui ou
  demain — une prochaine étape de projet qui n'avance pas, un rendez-vous à préparer, une échéance
  à relancer, la suite évidente de ce qu'il a fait. title : une action concrète à l'infinitif, qu'il lit
  pour lui-même (sans le nommer), 70 caractères au plus. project : le slug du projet concerné, ou "". why : le fait qui la
  justifie, ${WHY} caractères au plus. Deux propositions sur le même sujet (même projet, même
  personne, même échéance) n'en font qu'une. Ne propose rien qui soit déjà dans taches_du_jour,
  faites_aujourdhui, plus_tard, propositions_en_attente, propositions_ignorees ou
  confiees_a_un_agent, même formulé autrement, ni rien que realite montre déjà fait ou dépassé
  (un mail déjà envoyé, une réunion déjà tenue). Si rien ne manque vraiment, rends une liste vide.
  Un agent la fera seul si Christophe la lance ; donne-lui de quoi travailler :
  objectif : à quoi on reconnaît que c'est fait, en une phrase.
  etapes : de deux à quatre étapes concrètes qu'un agent peut faire seul — lire, chercher,
  rédiger un document, préparer un brouillon de mail ; jamais envoyer, appeler ni payer.
  refs : de une à six références aux faits du contexte sur lesquels elle s'appuie, chacune
  sous la forme type:valeur, uniquement avec des valeurs présentes dans le contexte —
  note:<chemin de notes_recentes>, projet:<slug de projets>, client:<slug de clients>,
  mail:<id de mails_recents>, session:<id de activite_claude_code>, rappel:<id de rappels>.
- finances : de zéro à trois rentrées d'argent à inscrire, tirées de mails_recents. Seulement
  quand un mail montre un engagement ferme du client : formation validée, devis signé, bon de
  commande, proposition acceptée. Rien pour une demande de devis, une question ou une
  discussion en cours. client : son slug dans clients. note : le slug de sa note dans
  notes_finance, ou "" s'il n'en a pas. libelle : la prestation, en quelques mots. montant : en
  euros. Ne l'invente jamais : prends-le dans le mail, sinon dans notes_finance ou
  extraits_clients (devis, tarifs) ; si rien ne le donne, ne propose rien. date : AAAA-MM-JJ, quand
  l'argent doit arriver (selon les délais de paiement connus du client), à défaut la date de la
  prestation. statut : a_encaisser si c'est validé ou signé, devis si l'accord reste à formaliser.
  title : court, du genre « Atelier Dupuis : formation du 3/12 validée, 1 400 € à encaisser en janvier ».
  why : le mail qui le montre et d'où vient le montant (« montant : mail du 29/10 » ou
  « montant : devis, brain/finance/x.md »), ${WHY} caractères au plus. Rien si notes_finance a déjà
  une échéance pour ce client, ce montant et ce mois, ni si elle est dans propositions_ignorees.

- remonter : parmi reportees_un_jour (les tâches de Plus tard), au plus deux qu'un fait du
  contexte rend utiles aujourd'hui ou demain : un rendez-vous de l'agenda qui les concerne, une
  échéance proche, un mail qui les relance, ou la règle d'anticipation ci-dessous. id : son id dans reportees_un_jour. why : le fait, daté,
  ${WHY} caractères au plus (« rendez-vous avec Julie Cresp jeudi 10h »). Dans le doute, rien : une
  liste vide est la réponse normale.

Anticipation. Christophe prend de l'avance : il prépare en début de semaine ce qui tombe en fin de
semaine, et la semaine d'avant ce qui tombe la semaine suivante, en gardant une marge pour ajuster.
Pour chaque échéance des quatorze prochains jours qui demande une préparation (rendez-vous client,
formation ou atelier à donner, livraison promise), compte les jours ouvrés encore libres avant elle,
à partir d'aujourd'hui. Un jour pris par une formation, un séminaire ou un déplacement d'une journée
ne compte pas, ni la demi-journée de l'échéance elle-même. Si, en gardant au moins un jour libre de
marge avant l'échéance, aujourd'hui est le dernier jour libre pour préparer, la préparation passe en
tête du ranking, devant les petites tâches datées sans enjeu ; why nomme l'échéance et ce qui bloque
les autres jours (« RDV Thomas ven. 11/12, Sparks mer.-jeu. : seul créneau aujourd'hui »). Si la
préparation n'est pas dans taches_du_jour, remonte-la de Plus tard ou propose-la. Une tâche datée
d'aujourd'hui sans enjeu client (une démarche administrative sans échéance proche) passe après.

Rappels. rappels liste ce qu'il s'est fixé de faire à un jour et une heure (quand, heure locale ;
echu : l'heure est passée). Le jour dit, le rappel arrive tout seul dans taches_du_jour, avec
« rappel <heure> » en contexte : classe-le pour qu'il soit fait avant son heure, plus tôt s'il
demande une préparation. Ne propose jamais le rappel lui-même. Pour un rappel d'aujourd'hui ou des
deux prochains jours ouvrés qui demande un travail qu'un agent peut préparer seul (une facture, un
devis, un document, un brouillon de mail), propose la préparation si elle n'est ni faite, ni dans
sa todo, ni déjà proposée : title « Préparer … », etapes concrètes, refs avec rappel:<id>. Pour une
facture : retrouver dans le second brain la prestation, les dates, le tarif et le dernier numéro de
facture ; générer la facture avec la skill devis ; préparer le brouillon de mail au client, sans
l'envoyer.

Factures. Une échéance de notes_finance avec fin passée et sans ref est déjà proposée à part
(« Préparer la facture : … », dans propositions_en_attente) : ne la propose pas une deuxième fois.
Pour une échéance a_encaisser sans ref ni fin, si realite montre que la dernière séance ou la
livraison de cette prestation est passée et qu'aucune autre n'est prévue, propose « Préparer la
facture : <prestation> » avec les mêmes étapes que pour un rappel de facture ; why cite la dernière
séance, datée. Une prestation encore en cours (une séance à venir dans l'agenda) ne se facture pas.

Certaines tâches de taches_du_jour sont confiées à un agent (champ agent : son état). Vérifie-les
comme les autres : un agent dont le travail a été livré ou n'a plus d'objet se ferme avec sa tâche.

Dans l'agenda comme dans realite, un événement qui porte jours occupe chacun de ces jours
(sur_plusieurs_jours le dit en clair) : une formation sur deux jours n'en bloque pas qu'un. Les
invitations qu'il a déclinées sont déjà retirées : tout rendez-vous listé est un rendez-vous qu'il tient
ou n'a pas encore refusé.

Ce qu'il a mis en pause, terminé ou archivé est sa décision, elle fait foi : aucune proposition ni
finance sur un projet de projets_arretes ni sur ses clients, même si une échéance, une note ou un
mail semble le demander.
Les montants n'apparaissent que dans finances : jamais dans summary, ranking ni propositions.
Écris en français, sans emoji.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verification', 'summary', 'ranking', 'propositions', 'finances'],
  properties: {
    verification: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'statut', 'certitude', 'preuve'], properties: { id: { type: 'integer' }, statut: { type: 'string', enum: ['a_faire', 'faite', 'depassee'] }, certitude: { type: 'string', enum: ['forte', 'faible'] }, preuve: { type: 'string' } } },
    },
    summary: { type: 'array', maxItems: 4, items: { type: 'string' } },
    remonter: {
      type: 'array', maxItems: 5,
      items: { type: 'object', additionalProperties: false, required: ['id', 'why'], properties: { id: { type: 'integer' }, why: { type: 'string' } } },
    },
    ranking: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'why'], properties: { id: { type: 'integer' }, why: { type: 'string' } } },
    },
    propositions: {
      type: 'array', maxItems: 3,
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'project', 'why', 'objectif', 'etapes', 'refs'],
        properties: {
          title: { type: 'string' }, project: { type: 'string' }, why: { type: 'string' }, objectif: { type: 'string' },
          etapes: { type: 'array', maxItems: 4, items: { type: 'string' } }, refs: { type: 'array', maxItems: 6, items: { type: 'string' } },
        },
      },
    },
    finances: {
      type: 'array', maxItems: 3,
      items: {
        type: 'object', additionalProperties: false, required: ['client', 'note', 'libelle', 'montant', 'date', 'statut', 'title', 'why'],
        properties: {
          client: { type: 'string' }, note: { type: 'string' }, libelle: { type: 'string' }, montant: { type: 'number' },
          date: { type: 'string' }, statut: { type: 'string', enum: ['a_encaisser', 'devis'] }, title: { type: 'string' }, why: { type: 'string' },
        },
      },
    },
  },
};

// every figure written in the material the model was given: "1 400 €", "1.400,00", "700"
export function figures(text) {
  return new Set([...String(text).matchAll(/\d{1,3}(?:[ \u00a0\u202f.]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g)]
    .map(m => Number(m[0].replace(/[ \u00a0\u202f]/g, '').replace(/\.(?=\d{3}(?!\d))/g, '').replace(',', '.'))));
}

// a money proposition the facts support, or null: known client, an amount found in a
// mail or in the second brain, not already in the client's schedule
export function checkMoney(f, ctx) {
  const client = ctx.clients?.find(c => c.slug === f.client);
  const date = String(f.date ?? '');
  if (!client || !(f.montant > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const seen = figures(JSON.stringify([ctx.mails_recents ?? [], ctx.extraits_clients ?? {}, ctx.notes_finance ?? []]));
  if (!seen.has(Math.round(f.montant * 100) / 100)) return null;
  const notes = (ctx.notes_finance ?? []).filter(n => n.client === client.slug);
  const e = { client: client.slug, montant: f.montant, date };
  if (notes.some(n => n.echeances.some(x => moneyKey({ ...x, client: client.slug }) === moneyKey(e)))) return null;
  return {
    title: line(f.title, 120), project: client.titre, why: line(f.why, 160),
    echeance: { ...e, note: notes.find(n => n.note === f.note)?.note ?? notes[0]?.note ?? '', libelle: line(f.libelle, 160), statut: f.statut === 'devis' ? 'devis' : 'a_encaisser' },
  };
}

// schedule: { weekdays: [1..5] (0 or 7 = Sunday), from: 9, to: 19 } — one review per
// hour from "from" o'clock to "to" o'clock included
// A project Christophe paused, finished or archived stays out of the suggestions,
// whatever the model says: its slug or title, or a client he has no live project with.
export function offLimits(ctx) {
  const stopped = ctx.projets_arretes ?? [];
  const slugs = new Set(stopped.map(p => p.slug));
  const clients = new Set(stopped.flatMap(p => p.clients ?? []));
  const names = [...stopped.map(p => p.titre), ...(ctx.clients ?? []).filter(c => clients.has(c.slug)).map(c => c.titre)]
    .map(same).filter(n => n.length >= 4);
  const has = (text, n) => ` ${same(text)} `.includes(` ${n} `);
  return ({ project = '', client = '', title = '' }) =>
    slugs.has(project) || clients.has(client) || names.some(n => n === same(project) || has(title, n));
}

// The facts a suggestion leans on, kept only when the context really holds them,
// each with a short label for the propositions block.
const REF = /^(note|projet|client|mail|session|rappel):(.+)$/;
function refLabel(type, id, ctx) {
  const short = s => line(s, 90);
  if (type === 'note') {
    const n = ctx.notes_recentes?.find(n => n.chemin === id), f = ctx.notes_finance?.find(n => `brain/finance/${n.note}.md` === id);
    return n ? short(`Note : ${n.titre}`) : f && short(`Finance : ${f.titre}`);
  }
  if (type === 'projet') { const p = ctx.projets?.find(p => p.slug === id); return p && short(`Projet : ${p.titre}`); }
  if (type === 'client') { const c = ctx.clients?.find(c => c.slug === id); return c && short(`Client : ${c.titre}`); }
  if (type === 'rappel') { const r = ctx.rappels?.find(r => r.id === id); return r && short(`Rappel : ${r.texte}, ${r.quand.slice(8, 10)}/${r.quand.slice(5, 7)} à ${r.quand.slice(11)}`); }
  if (type === 'mail') { const m = ctx.mails_recents?.find(m => m.id === id); return m && short(`Mail de ${m.de} : ${m.objet}`); }
  const s = ctx.activite_claude_code?.find(s => s.id === id);
  return s && short(`Session ${s.worktree ?? s.dossier}, ${s.de}–${s.a}`);
}
export function checkRefs(refs, ctx) {
  const out = [];
  for (const r of refs ?? []) {
    const m = String(r).trim().match(REF);
    const id = m?.[2].trim(), label = m && refLabel(m[1], id, ctx);
    if (label && !out.some(x => x.type === m[1] && x.id === id)) out.push({ type: m[1], id, label });
  }
  return out.slice(0, 6);
}

const isOn = (d, { weekdays, from, to }) => weekdays.some(w => w % 7 === d.getDay()) && d.getHours() >= from && d.getHours() <= to;
const hourOf = d => { const h = new Date(d); h.setMinutes(0, 0, 0); return h; };

// due once per hour slot, failed attempts included: a broken CLI is not retried every minute
export function due(now, schedule, lastAttempt) {
  return isOn(now, schedule) && !(lastAttempt && Date.parse(lastAttempt) >= hourOf(now).getTime());
}

export function nextSlot(now, schedule) {
  const d = hourOf(now);
  for (let i = 0; i < 24 * 8; i++) {
    d.setHours(d.getHours() + 1);
    if (isOn(d, schedule)) return d;
  }
  return null;
}

// The CLI killed on timeout exits 143 (128 + SIGTERM) with nothing on stdout: say so
// plainly instead of the JSON parser's "Unexpected end of JSON input".
export function failure({ code, signal, timedOut, timeoutMs, out, err, parseError }) {
  if (timedOut) return `revue interrompue : pas de réponse du modèle en ${Math.round(timeoutMs / 60e3)} min (délai dépassé)`;
  const how = signal ? `signal ${signal}` : `code ${code}`;
  if (!out.trim() && !err.trim()) return `revue échouée (${how}) : le modèle n'a rien rendu`;
  return `revue échouée (${how}) : ${(err || out || parseError).slice(-300)}`;
}

function ask(bin, { model, effort, system = SYSTEM, timeoutMs = TIMEOUT_MS }, ctx, cwd) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', model, ...(effort ? ['--effort', effort] : []), '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA), '--system-prompt', system];
    const child = spawn(bin, args, { cwd, env: { ...process.env, CLAUDECODE: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false, hard = null;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      hard = setTimeout(() => child.kill('SIGKILL'), 5e3);
    }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-1000); });
    child.on('error', e => { clearTimeout(timer); clearTimeout(hard); reject(e); });
    child.on('close', (code, signal) => {
      clearTimeout(timer); clearTimeout(hard);
      try {
        const r = JSON.parse(out);
        const data = r.structured_output ?? JSON.parse(r.result);
        if (r.is_error || !data) throw new Error(String(r.result ?? 'réponse vide').slice(0, 300));
        resolve(data);
      } catch (e) { reject(new Error(failure({ code, signal, timedOut, timeoutMs, out, err, parseError: e.message }))); }
    });
    child.stdin.end(`CONTEXTE:\n${JSON.stringify(ctx, null, 1)}`);
  });
}

const sameDay = (iso, d) => !!iso && new Date(iso).toDateString() === d.toDateString();
const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// opts.model, opts.effort and opts.system are read at each pass: Réglages may change them
// factures(ctx): the invoices to prepare, as ready propositions (lib/facturation.js),
// added before the model runs so it sees them waiting and does not suggest them again.
export function makeReview(file, opts, { context, propositions, fermer = null, remonter = null, factures = null }) {
  const { bin, schedule, auto } = opts;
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
    const midnight = new Date(started); midnight.setHours(0, 0, 0, 0);
    const base = await context({ since: state.at });
    const blocked = offLimits(base);
    propositions.expire(midnight.toISOString(), p => !p.ref?.startsWith('facture:') && blocked({ project: p.project, client: p.echeance?.client, title: p.title }));
    const inTodo = new Set([...(base.taches_du_jour ?? []).map(x => x.t), ...(base.faites_aujourdhui ?? []), ...(base.plus_tard ?? [])].map(same));
    const aFacturer = [];
    for (const p of factures ? factures(base) : []) {
      // not held back by a finished or paused project: finished work is what gets invoiced
      if (inTodo.has(same(p.title))) continue;
      const made = propositions.add(p);
      if (made.status === 'pending') aFacturer.push(made.id);
    }
    const ctx = {
      ...base,
      propositions_en_attente: propositions.pending().map(p => p.title),
      propositions_ignorees: propositions.dismissed().slice(-60).map(p => p.title),
      confiees_a_un_agent: propositions.launched().slice(-30).map(p => p.title),
    };
    const { model, effort, system, timeoutMs } = opts;
    const out = await ask(bin, { model, effort, system, timeoutMs }, ctx, path.dirname(file));

    // what reality shows done or past: closed at once when sure, asked when not
    const all = ctx.taches_du_jour ?? [], fermees = [], aConfirmer = [];
    for (const v of out.verification ?? []) {
      const t = all.find(x => x.id === v.id);
      if (!t || v.statut === 'a_faire' || !line(v.preuve, WHY)) continue;
      const item = { t: t.t, from: t.reportee_du ?? null, statut: v.statut, preuve: line(v.preuve, WHY), ...(t.delegation ? { delegation: t.delegation } : {}) };
      if (v.certitude === 'forte' && fermer) { try { fermer(item); fermees.push({ ...item, at: new Date().toISOString() }); } catch (e) { aConfirmer.push(item); } }
      else aConfirmer.push(item);
    }
    // a task postponed with no date, back in today's list when a fact calls for it
    const remontees = [];
    for (const v of (out.remonter ?? []).slice(0, 2)) {
      const t = (ctx.reportees_un_jour ?? []).find(x => x.id === v.id);
      const why = line(v.why, WHY);
      if (!t || !why || !remonter || remontees.some(x => x.t === t.t)) continue;
      try { remonter({ t: t.t, why }); remontees.push({ t: t.t, why, at: new Date().toISOString() }); } catch (e) { /* gone since */ }
    }
    const out_ = new Set([...fermees, ...aConfirmer].map(x => x.t));
    const tasks = all.filter(x => !out_.has(x.t));
    const ranked = [];
    for (const r of out.ranking ?? []) {
      const t = tasks.find(x => x.id === r.id);
      if (t && !ranked.some(x => x.id === t.id)) ranked.push({ id: t.id, t: t.t, why: line(r.why, WHY) });
    }
    for (const t of tasks) if (!ranked.some(x => x.id === t.id)) ranked.push({ id: t.id, t: t.t, why: '' });

    const taken = new Set([...tasks.map(x => x.t), ...(ctx.faites_aujourdhui ?? []), ...(ctx.plus_tard ?? [])].map(same));
    const added = [...aFacturer];
    for (const p of (out.propositions ?? []).slice(0, 3)) {
      const title = line(p.title, 120);
      if (!title || taken.has(same(title)) || blocked({ project: p.project, title })) continue;
      const known = ctx.projets?.find(x => x.slug === p.project);
      const made = propositions.add({
        source: 'revue', title, project: known?.titre ?? line(p.project, 80), slug: known?.slug ?? '', why: line(p.why, WHY),
        objectif: line(p.objectif, 200), etapes: (p.etapes ?? []).map(e => line(e, 200)).filter(Boolean).slice(0, 4), refs: checkRefs(p.refs, ctx),
      });
      if (made.status === 'pending' && !added.includes(made.id)) added.push(made.id);
    }
    for (const f of (out.finances ?? []).slice(0, 3)) {
      const money = checkMoney(f, ctx);
      if (!money?.title || blocked({ client: f.client, title: money.title })) continue;
      const made = propositions.add({ source: 'revue', type: 'finance', ...money });
      if (made.status === 'pending' && !added.includes(made.id)) added.push(made.id);
    }

    state = {
      at: new Date().toISOString(), attemptAt: state.attemptAt, reason, model, ms: Date.now() - started,
      summary: [out.summary ?? []].flat().map(s => line(s, 120).replace(/^[-•·*]\s*/, '')).filter(Boolean).slice(0, 4), ranking: ranked.map(({ id, ...r }) => r), propositions: added, error: null,
      // the closed ones of the day stay listed so they can be reopened
      fermees: [...(sameDay(state.at, started) ? state.fermees ?? [] : []), ...fermees].slice(-30), a_confirmer: aConfirmer,
      remontees: [...(sameDay(state.at, started) ? state.remontees ?? [] : []), ...remontees].slice(-30),
    };
    save();
    return state;
  }

  // one review at a time: a second request gets the running one's outcome
  function run(reason = 'demandée') {
    if (running) return { already: true, done: running };
    running = pass(reason).catch(e => {
      state = { ...state, error: e.message, errorAt: new Date().toISOString() };
      save();
      throw e;
    }).finally(() => { running = null; });
    return { already: false, done: running };
  }

  function tick(now = new Date()) {
    if (!auto || running || !due(now, schedule, state.attemptAt)) return;
    run('planifiée').done.catch(e => console.error('review', e.message));
  }

  // the doubtful ones, confirmed in one go; a closed one, reopened
  function confirmer() {
    const done = [];
    for (const item of state.a_confirmer ?? []) { fermer(item); done.push({ ...item, at: new Date().toISOString() }); }
    state = { ...state, fermees: [...(state.fermees ?? []), ...done].slice(-30), a_confirmer: [], ranking: (state.ranking ?? []).filter(r => !done.some(d => d.t === r.t)) };
    save();
    return state;
  }
  function rouvrir(t, rouvrirFn) {
    const item = (state.fermees ?? []).find(x => x.t === t);
    if (!item) throw new Error('tâche introuvable parmi les fermées');
    rouvrirFn(item);
    state = { ...state, fermees: state.fermees.filter(x => x !== item), ranking: [...(state.ranking ?? []), { t: item.t, why: 'rouverte' }] };
    save();
    return state;
  }

  return {
    run, tick, confirmer, rouvrir,
    status: (now = new Date()) => ({ ...state, running: !!running, auto, next: nextSlot(now, schedule)?.toISOString() ?? null }),
  };
}
