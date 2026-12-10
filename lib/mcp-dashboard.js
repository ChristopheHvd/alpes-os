// The tools the chat agent acts through, exposed as a stdio MCP server.
//
// It touches nothing directly: every tool is a thin call to the dashboard's own
// HTTP API on localhost. So an action taken by the agent runs the exact same code
// path as the equivalent button in the interface — one source of truth, no second
// copy of the caches, and nothing to keep in sync.
//
// Read tools answer immediately. Write tools go through /api/chat/propose, which
// only returns once the user has clicked; the tool then reports what actually
// happened rather than what was intended.
import { createInterface } from 'node:readline';
import { request } from 'node:http';

const API = process.env.ALPES_OS_API ?? 'http://localhost:4545';
const CHAT = process.env.ALPES_OS_CHAT ?? '';
// set when a delegated agent runs this server: it gets the read tools and the
// draft tool, none of the writes that wait on a click in the chat
const AGENT = process.env.ALPES_OS_AGENT ?? '';
const AGENT_READS = new Set(['lire_prospection', 'lire_reponses_prospection', 'chercher_second_brain', 'lire_note', 'lister_projets', 'lire_todo', 'lister_agenda', 'lister_mails', 'lire_journal_standup', 'lister_clients',
  // read only too: an agent drafting a quote, a reminder or a partner reply needs the figures and the deals
  'lire_finances', 'lister_partenaires', 'lire_suivi_commercial']);

const call = async (method, p, body) => {
  const r = await fetch(API + p, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  if (!r.ok) throw new Error(data.error ?? `${r.status} sur ${p}`);
  return data;
};
const get = p => call('GET', p);
const post = (p, b) => call('POST', p, b);

// Ask the dashboard to show a confirmation card and wait for the verdict.
// Returns the real outcome, not a collapsed boolean — "expiré" (no answer in
// time) must never read as "refusé" (an actual click on Annuler) to the agent,
// or it draws the wrong conclusion and stops offering to retry.
// Plain node:http rather than fetch: fetch gives up on a response that takes
// more than 5 minutes, and this one waits for as long as the card stays up.
function waitPost(p, body) {
  return new Promise((resolve, reject) => {
    const req = request(API + p, { method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', d => { text += d; });
      res.on('end', () => {
        let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
        if (res.statusCode >= 400) reject(new Error(data.error ?? `${res.statusCode} sur ${p}`));
        else resolve(data);
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

// `card` is what the user decides on: a short title, one row per field that
// changes (before → after when there is a before) and the words of the done line.
// The summary is its one-line version, the one the journal keeps.
async function confirm(name, card) {
  const summary = parts(card.title, ...card.rows.map(r => `${r.label.toLowerCase()} : ${r.after}`));
  const v = await waitPost('/api/chat/propose', { id: CHAT, action: { name, summary, details: card } });
  return v.decided; // 'validé' | 'refusé' | 'expiré'
}
function declined(decided) {
  if (decided === 'validé') return null;
  return decided === 'expiré'
    ? { fait: false, raison: "délai dépassé sans réponse — la carte a disparu avant que l'utilisateur ait pu cliquer, ce n'est pas un refus. Propose de relancer la même action si c'est toujours pertinent." }
    : { fait: false, raison: "refusé par l'utilisateur" };
}

const parts = (...xs) => xs.filter(Boolean).join(' · ');
const clip = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const row = (label, after, before) => ({ label, after: clip(after) || '—', ...(before === undefined ? {} : { before: clip(before, 100) || '—' }) });
const eur = n => `${Number(n).toLocaleString('fr-FR')} €`;
const dm = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');

const STAGES = ['actif', 'incubation', 'pause', 'terminé', 'archivé'];
const STAGE_IS = { actif: 'est actif', incubation: 'est en incubation', pause: 'est en pause', terminé: 'est terminé', archivé: 'est archivé' };
const STATUT = { encaisse: 'encaissé', a_encaisser: 'à encaisser', devis: 'devis non signé' };
const CIBLE_LIB = { naf: 'Activités', departements: 'Départements', codes_postaux: 'Codes postaux', tranches: 'Salariés', pourquoi: 'Pourquoi eux', moments: 'Moments', offre: 'Offre', lien: 'Lien' };
const TRANCHE = { '01': '1 à 2', '02': '3 à 5', '03': '6 à 9', '11': '10 à 19', '12': '20 à 49', '21': '50 à 99' };
const BUCKET = { encaisse: 'Encaissé', a_encaisser: 'À encaisser', devis: 'Devis en cours' };

// "Next step" is one action shown on a project card, not a memo. A long one is
// usually instructions meant for somewhere else (the finances, the todo) that the
// agent parked there for lack of the right tool.
const NEXT_MAX = 120;
function checkNext(next) {
  const n = String(next ?? '').trim().length;
  if (n > NEXT_MAX) throw new Error(`prochaine_etape trop longue (${n} caractères, ${NEXT_MAX} au plus) : raccourcis-la en une seule action concrète. Ce qui touche aux finances passe par maj_echeance, une tâche par ajouter_tache.`);
}
function frDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const jour = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const h = d.getMinutes() ? `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}` : `${d.getHours()}h`;
  return `${jour} à ${h}`;
}

const str = { type: 'string' };
// a partner named the way Christophe says it: its short name, its node name or its id
async function partenaire(nom) {
  const { connexions = [] } = await get('/api/connexions');
  const n = String(nom ?? '').toLowerCase().trim();
  const c = connexions.find(x => x.id === nom) ?? connexions.find(x => x.court.toLowerCase() === n) ?? connexions.find(x => n && `${x.court} ${x.partenaire.nom}`.toLowerCase().includes(n));
  if (!c) throw new Error(`partenaire inconnu : ${nom} (connectés : ${connexions.map(x => x.court).join(', ') || 'aucun'})`);
  return c;
}
const TOOLS = [
  {
    name: 'chercher_second_brain',
    description: "Recherche plein texte dans le second brain (clients, projets, finance, connaissances, journal). À utiliser avant de répondre à toute question portant sur un client, un projet, un montant ou une décision passée.",
    inputSchema: { type: 'object', properties: { requete: { ...str, description: 'mots-clés, par exemple "Simatis devis" ou "modèle économique Dr Code"' } }, required: ['requete'] },
    run: async a => get(`/api/search?q=${encodeURIComponent(a.requete)}`),
  },
  {
    name: 'lire_note',
    description: "Lit une note entière du second brain à partir de son chemin, par exemple brain/projects/signature-app.md. Utiliser après chercher_second_brain quand un extrait ne suffit pas.",
    inputSchema: { type: 'object', properties: { chemin: str }, required: ['chemin'] },
    run: async a => get(`/api/note?id=${encodeURIComponent(a.chemin)}`),
  },
  {
    name: 'lister_projets',
    description: "Les projets au long cours avec leur stade, leur prochaine étape et leur date de dernière revue.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => get('/api/projects'),
  },
  {
    name: 'lire_todo',
    description: "La todo du jour et les tâches reportées des jours précédents.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => get('/api/todo'),
  },
  {
    name: 'lister_agenda',
    description: "Les événements à venir de l'agenda.",
    inputSchema: { type: 'object', properties: { jours: { type: 'number', description: 'horizon en jours, 7 par défaut' } } },
    run: async () => get('/api/calendar'),
  },
  {
    name: 'lister_mails',
    description: "Les fils de la boîte qui attendent une réponse, déjà triés : seules les vraies personnes, sans les automates ni les newsletters.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const g = await get('/api/mail');
      return { total: g.total, threads: g.threads, ecartes: g.counts };
    },
  },
  {
    name: 'lire_journal_standup',
    description: "Les derniers points du matin et bilans du soir : questions posées, réponses données, décisions prises.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => get('/api/standup/journal'),
  },
  {
    name: 'lire_prospection',
    description: "L'espace Prospection : les cibles (critères, nombre d'entreprises retenues, à trier, écartées, coordonnées trouvées, campagne). Avec cible (son slug), le détail : chaque entreprise avec son état, son dirigeant, ses moments d'achat et ses coordonnées.",
    inputSchema: { type: 'object', properties: { cible: { ...str, description: 'slug de la cible, pour le détail' } } },
    run: async a => {
      if (!a.cible) return get('/api/prospection');
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      return { ...c, entreprises: c.entreprises.map(e => ({ siren: e.siren, nom: e.nom, ville: e.ville, etat: e.etat, raison: e.raison, dirigeants: e.dirigeants, signaux: e.signaux, contact: e.contact, prospect: e.prospect })) };
    },
  },
  {
    name: 'lire_reponses_prospection',
    description: "Les réponses des prospects aux campagnes (e-mail lues dans la boîte, LinkedIn collées) : qui, quoi, comment l'assistant les a classées, ce qui est proposé, et ce qui reste à traiter. Plus les appels et relances du jour.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => ({ reponses: (await get('/api/prospection/reponses')).reponses.slice(0, 40).map(r => ({ cible: r.cible, entreprise: r.entreprise, canal: r.canal, date: r.date, texte: r.texte?.slice(0, 600), classe: r.classe, titre: r.titre, question: r.question, etat: r.etat })), appels: await get('/api/prospection/appels') }),
  },
  {
    name: 'lister_clients',
    description: "Les fiches clients et prospects du second brain : titre, description, tags. À consulter avant de créer un projet, pour savoir si le client existe déjà.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => get('/api/clients'),
  },
  {
    name: 'lire_finances',
    description: "Les notes finance du second brain et leurs échéances : libellé, montant, date, statut (encaisse, a_encaisser ou devis) et référence du devis ou de la facture. C'est ce que le tableau de bord additionne dans ses prévisions. À lire avant maj_echeance ou ajouter_echeance.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => (await get('/api/finance')).notes.map(n => ({
      note: n.slug, titre: n.title, client: n.client, projet: n.projet,
      echeances: n.echeances.map((e, position) => ({ position, ...e })),
    })),
  },

  // ---- writes: proposed, then confirmed by the user ----
  {
    name: 'creer_client',
    description: "Crée une fiche client ou prospect dans le second brain. Demande validation. À proposer quand un projet concerne un client absent de brain/clients/, ou sur demande explicite.",
    inputSchema: {
      type: 'object',
      properties: {
        nom: str,
        entreprise: { ...str, description: "société du contact, si différente du nom" },
        description: str,
        contexte: { ...str, description: "d'où vient ce client, ce qui a été dit — devient la section Profil" },
        contacts: { type: 'array', items: str, description: "personnes chez le client, une par entrée" },
        tags: { type: 'array', items: str },
      },
      required: ['nom'],
    },
    run: async a => {
      const label = a.entreprise && a.entreprise.toLowerCase() !== String(a.nom).toLowerCase() ? `${a.nom} (${a.entreprise})` : a.nom;
      const decided = await confirm('creer_client', {
        title: `Créer la fiche client « ${label} »`,
        rows: [
          a.description && row('Description', a.description),
          a.contacts?.length && row('Contacts', a.contacts.join(', ')),
        ].filter(Boolean),
        done: `fiche ${label} créée`,
      });
      const bail = declined(decided);
      if (bail) return bail;
      const c = await post('/api/clients', { nom: a.nom, entreprise: a.entreprise, description: a.description, contexte: a.contexte, contacts: a.contacts, tags: a.tags });
      return { fait: true, client: c, note: `slug de la fiche : ${c.slug} — à passer au paramètre client de creer_projet` };
    },
  },
  {
    name: 'creer_projet',
    description: "Crée une fiche projet dans le second brain. Demande validation. Utiliser après un appel ou une réunion qui lance un nouveau chantier. Un projet a presque toujours un client : vérifie avec lister_clients, propose creer_client s'il manque, puis passe son slug à `client`.",
    inputSchema: {
      type: 'object',
      properties: {
        titre: str, description: str,
        stade: { ...str, description: 'actif, incubation, pause ou terminé' },
        prochaine_etape: str,
        tags: { type: 'array', items: str },
        corps: { ...str, description: "contexte du projet, ce qui a été décidé" },
        client: { ...str, description: 'slug de la fiche client — le projet et le client se relient alors dans les deux sens' },
      },
      required: ['titre'],
    },
    run: async a => {
      checkNext(a.prochaine_etape);
      const decided = await confirm('creer_projet', {
        title: `Créer le projet « ${a.titre} »`,
        rows: [
          row('Stade', STAGES.includes(a.stade) ? a.stade : 'actif'),
          a.client && row('Client', (await get('/api/clients')).find(c => c.slug === a.client)?.title || a.client),
          a.prochaine_etape && row('Prochaine étape', a.prochaine_etape),
          a.description && row('Description', a.description),
        ].filter(Boolean),
        done: `projet ${a.titre} créé`,
      });
      const bail = declined(decided);
      if (bail) return bail;
      const p = await post('/api/projects', { title: a.titre, description: a.description, stage: a.stade, next: a.prochaine_etape, tags: a.tags, body: a.corps, client: a.client });
      return { fait: true, projet: p };
    },
  },
  {
    name: 'maj_projet',
    description: "Met à jour le stade ou la prochaine étape d'un projet existant. Demande validation. La prochaine étape est une action courte (120 caractères au plus) : les finances passent par maj_echeance, les tâches par ajouter_tache.",
    inputSchema: {
      type: 'object',
      properties: { slug: str, stade: { ...str, description: 'actif, incubation, pause, terminé ou archivé' }, prochaine_etape: { ...str, description: 'une action concrète, 120 caractères au plus' } },
      required: ['slug'],
    },
    run: async a => {
      if (a.prochaine_etape !== undefined) checkNext(a.prochaine_etape);
      if (a.stade && !STAGES.includes(a.stade)) throw new Error(`stade inconnu : ${a.stade} (actif, incubation, pause, terminé ou archivé)`);
      const p = (await get('/api/projects?all=1')).find(x => x.slug === a.slug);
      if (!p) throw new Error(`projet introuvable : ${a.slug} — vérifie le slug avec lister_projets`);
      const stage = a.stade && a.stade !== p.stage ? a.stade : '';
      const next = a.prochaine_etape !== undefined && String(a.prochaine_etape).trim() !== p.next;
      if (!stage && !next) throw new Error(`rien à changer : ${p.title} est déjà en ${p.stage} avec cette prochaine étape`);
      const decided = await confirm('maj_projet', {
        title: stage === 'terminé' ? `Clore le projet ${p.title}` : stage === 'archivé' ? `Archiver le projet ${p.title}` : stage ? `Passer ${p.title} en ${stage}` : `Mettre à jour le projet ${p.title}`,
        rows: [
          stage && row('Stade', stage, p.stage),
          next && row('Prochaine étape', a.prochaine_etape, p.next),
        ].filter(Boolean),
        done: stage ? `${p.title} ${STAGE_IS[stage]}` : 'prochaine étape à jour',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const out = await call('PATCH', `/api/projects/${encodeURIComponent(a.slug)}`, { stage: a.stade, next: a.prochaine_etape });
      return { fait: true, projet: out };
    },
  },
  {
    name: 'ajouter_tache',
    description: "Ajoute une tâche à la todo du jour. Demande validation.",
    inputSchema: {
      type: 'object',
      properties: { texte: str, contexte: { ...str, description: 'projet ou source, affiché sous la tâche' }, priorite: { ...str, description: 'h pour urgent, m pour important, vide sinon' } },
      required: ['texte'],
    },
    run: async a => {
      const decided = await confirm('ajouter_tache', {
        title: "Ajouter une tâche à la todo d'aujourd'hui",
        rows: [
          row('Tâche', a.texte),
          a.contexte && row('Contexte', a.contexte),
          (a.priorite === 'h' || a.priorite === 'm') && row('Priorité', a.priorite === 'h' ? 'urgent' : 'important'),
        ].filter(Boolean),
        done: 'tâche ajoutée à la todo',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const t = await post('/api/todo/add', { t: a.texte, s: a.contexte, p: a.priorite });
      return { fait: true, todo: t.items };
    },
  },
  {
    name: 'creer_evenement',
    description: "Crée un événement dans Google Calendar. Demande validation. La date de début doit être absolue au format ISO, par exemple 2026-09-15T14:00:00+02:00.",
    inputSchema: {
      type: 'object',
      properties: { titre: str, debut: str, fin: str, duree_minutes: { type: 'number' }, description: str, lieu: str, participants: { type: 'array', items: str } },
      required: ['titre', 'debut'],
    },
    run: async a => {
      const decided = await confirm('creer_evenement', {
        title: `Mettre « ${a.titre} » à l'agenda`,
        rows: [
          row('Quand', parts(frDate(a.debut), a.duree_minutes ? `${a.duree_minutes} min` : a.fin ? `jusqu'à ${frDate(a.fin)}` : '')),
          a.lieu && row('Lieu', a.lieu),
          a.participants?.length && row('Participants', a.participants.join(', ')),
        ].filter(Boolean),
        done: "événement ajouté à l'agenda",
      });
      const bail = declined(decided);
      if (bail) return bail;
      const e = await post('/api/calendar/event', { title: a.titre, start: a.debut, end: a.fin, durationMinutes: a.duree_minutes, description: a.description, location: a.lieu, attendees: a.participants });
      return { fait: true, evenement: e };
    },
  },
  {
    name: 'lancer_micro_app',
    description: "Lance une micro-app en tâche de fond : devis (devis ou facture PDF), formation (programme ou audit), standup (le point du jour). Demande validation car chaque lancement consomme un run.",
    inputSchema: { type: 'object', properties: { app: str, action: str, brief: str }, required: ['app', 'action', 'brief'] },
    run: async a => {
      const decided = await confirm('lancer_micro_app', {
        title: `Lancer la micro-app ${a.app}`,
        rows: [row('Action', a.action), row('Brief', clip(a.brief, 240))],
        done: 'run lancé en tâche de fond',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const r = await post('/api/runs', { app: a.app, action: a.action, brief: a.brief });
      return { fait: true, run: r.id, statut: r.status, note: 'le run tourne en tâche de fond, son résultat apparaîtra dans Fichiers produits' };
    },
  },
  {
    name: 'maj_echeance',
    description: "Change le statut d'échéances d'une note finance, ou les retire des prévisions (devis caduc ou abandonné). Demande validation. Repère-les d'abord avec lire_finances, puis désigne-les par la référence du devis ou de la facture (toutes ses échéances) ou par leurs positions.",
    inputSchema: {
      type: 'object',
      properties: {
        note: { ...str, description: 'slug de la note finance, par exemple propulse-devis' },
        ref: { ...str, description: 'référence, par exemple DEV-2026-008 : toutes les échéances qui la portent' },
        positions: { type: 'array', items: { type: 'number' }, description: 'positions données par lire_finances, quand ref ne suffit pas' },
        statut: { ...str, description: 'nouveau statut : encaisse, a_encaisser ou devis' },
        retirer: { type: 'boolean', description: 'true pour retirer ces échéances des prévisions' },
      },
      required: ['note'],
    },
    run: async a => {
      if (!a.retirer && !STATUT[a.statut]) throw new Error('indique statut (encaisse, a_encaisser ou devis) ou retirer: true');
      const find = async () => (await get('/api/finance')).notes.find(n => n.slug === a.note);
      const n = await find();
      if (!n) throw new Error(`note finance introuvable : ${a.note} — vérifie avec lire_finances`);
      const positions = (a.positions ?? []).map(Number);
      const sel = n.echeances.map((e, i) => ({ ...e, i })).filter(e => (a.ref ? e.ref === a.ref : positions.includes(e.i)));
      if (!sel.length) throw new Error(`aucune échéance ne correspond dans ${a.note} — vérifie ref ou positions avec lire_finances`);

      const after = n.echeances.flatMap((e, i) => (!sel.some(s => s.i === i) ? [e] : a.retirer ? [] : [{ ...e, statut: a.statut }]));
      const total = (list, st) => list.filter(e => e.statut === st).reduce((s, e) => s + e.montant, 0);
      const buckets = [...new Set([...sel.map(e => e.statut), ...(a.retirer ? [] : [a.statut])])];
      // named after its project ("le devis Propulse") rather than its reference
      const projet = n.projet && (await get('/api/projects?all=1')).find(p => p.slug === n.projet)?.title;
      const what = a.ref
        ? (projet ? `${/^FAC/i.test(a.ref) ? 'la facture' : 'le devis'} ${projet}` : a.ref)
        : sel.length > 1 ? `${sel.length} échéances` : `l'échéance « ${clip(sel[0].libelle, 40)} »`;
      const s = sel.length > 1 ? 's' : '';
      const decided = await confirm('maj_echeance', {
        title: a.retirer ? `Sortir ${what} des prévisions` : `Passer ${what} en « ${STATUT[a.statut]} »`,
        rows: [
          ...sel.map(e => row(eur(e.montant), parts(e.libelle, dm(e.date), !a.ref && e.ref))),
          ...buckets.map(st => row(BUCKET[st], eur(total(after, st)), eur(total(n.echeances, st)))),
        ],
        done: a.retirer ? `${sel.length} échéance${s} retirée${s}` : `${sel.length} échéance${s} en « ${STATUT[a.statut]} »`,
      });
      const bail = declined(decided);
      if (bail) return bail;

      // The card may have waited for hours: find each line again rather than
      // trust a position another edit may have shifted.
      const now = await find();
      const used = new Set();
      const idx = sel.map(e => {
        const i = now?.echeances.findIndex((x, j) => !used.has(j) && ['libelle', 'montant', 'date', 'statut', 'ref'].every(k => x[k] === e[k])) ?? -1;
        used.add(i);
        return i;
      });
      if (idx.includes(-1)) throw new Error('la note a changé depuis la proposition : relis-la avec lire_finances avant de reproposer');
      // highest position first, so a removal doesn't shift the next one
      for (const i of idx.sort((x, y) => y - x)) {
        const p = `/api/finance/${encodeURIComponent(a.note)}/echeances/${i}`;
        if (a.retirer) await call('DELETE', p);
        else await call('PATCH', p, { statut: a.statut });
      }
      return { fait: true, note: a.note, echeances: (await find())?.echeances ?? [] };
    },
  },
  {
    name: 'ajouter_echeance',
    description: "Ajoute une ligne (échéance) aux finances : une somme encaissée, à encaisser ou un devis pas encore signé. Demande validation. Lis d'abord lire_finances : ajoute-la à la note du devis ou de la prestation concernée (note), ou, si le client n'en a aucune qui convienne, donne son slug (client, voir lister_clients) et une note est créée. Une ligne par paiement attendu.",
    inputSchema: {
      type: 'object',
      properties: {
        note: { ...str, description: 'slug de la note finance où ajouter la ligne' },
        client: { ...str, description: "slug du client, quand aucune note existante ne convient" },
        libelle: { ...str, description: 'par exemple « Formation n8n — solde »' },
        montant: { type: 'number', description: 'en euros' },
        date: { ...str, description: "date d'encaissement prévue ou réelle, AAAA-MM-JJ" },
        statut: { ...str, description: 'encaisse, a_encaisser (par défaut) ou devis' },
        ref: { ...str, description: 'référence du devis ou de la facture, par exemple DEV-2026-008' },
      },
      required: ['libelle', 'montant'],
    },
    run: async a => {
      const statut = a.statut ?? 'a_encaisser';
      if (!STATUT[statut]) throw new Error('statut : encaisse, a_encaisser ou devis');
      if (!(Number(a.montant) > 0)) throw new Error('montant invalide');
      if (a.date && !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new Error('date au format AAAA-MM-JJ');
      const { notes, clients } = await get('/api/finance');
      const n = a.note ? notes.find(x => x.slug === a.note) : null;
      if (a.note && !n) throw new Error(`note finance introuvable : ${a.note} — vérifie avec lire_finances`);
      const c = !n && clients.find(x => x.slug === a.client);
      if (!n && !c) throw new Error(a.client ? `client inconnu : ${a.client} — vérifie avec lister_clients` : 'indique note (une note finance existante) ou client');

      const line = { libelle: a.libelle, montant: a.montant, date: a.date ?? '', statut, ...(a.ref ? { ref: a.ref } : {}) };
      const total = n ? n.echeances.filter(e => e.statut === statut).reduce((s, e) => s + e.montant, 0) : 0;
      const decided = await confirm('ajouter_echeance', {
        title: statut === 'devis' ? `Ajouter un devis de ${eur(a.montant)}` : `Ajouter ${eur(a.montant)} ${STATUT[statut]}`,
        rows: [
          row('Note', n ? n.title : `nouvelle note pour ${c.title}`),
          row('Ligne', parts(a.libelle, dm(a.date), a.ref)),
          ...(n ? [row(BUCKET[statut], eur(total + Number(a.montant)), eur(total))] : []),
        ],
        done: 'ligne ajoutée aux finances',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const r = n
        ? await post(`/api/finance/${encodeURIComponent(n.slug)}/echeances`, line)
        : await post('/api/finance/echeances', { ...line, client: c.slug });
      return { fait: true, note: r.slug, echeances: r.echeances };
    },
  },
  // ---- prospection ----
  {
    name: 'creer_cible',
    description: "Crée une cible de prospection à partir d'une phrase (qui, où, quelle taille, pourquoi) et lance la recherche des entreprises dans l'annuaire de l'État, avec la vérification BODACC. Demande validation. Pour élargir ou resserrer une cible existante, utilise modifier_cible.",
    inputSchema: { type: 'object', properties: { phrase: { ...str, description: 'par exemple « les hôtels et restaurants des Aravis de plus de 10 salariés »' } }, required: ['phrase'] },
    run: async a => {
      const p = await post('/api/prospection/interpreter', { phrase: a.phrase });
      const decided = await confirm('creer_cible', {
        title: `Créer la cible « ${p.titre} »`,
        rows: [row('Activités', p.naf.join(', ')), row('Lieu', parts(p.departements.join(', '), p.codes_postaux.join(', '))), row('Salariés', p.tranches.map(t => TRANCHE[t] ?? t).join(', ')), row('Pourquoi eux', p.pourquoi), row('Offre', p.offre)],
        done: 'cible créée, recherche lancée',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const c = await post('/api/prospection/cibles', { titre: p.titre, phrase: p.phrase, pourquoi: p.pourquoi, moments: p.moments, offre: p.offre, criteres: p.criteres });
      return { fait: true, cible: c.slug, note: "la recherche tourne en tâche de fond (une à deux minutes) : relis la cible avec lire_prospection pour le résultat" };
    },
  },
  {
    name: 'chercher_coordonnees',
    description: "Lance la recherche web des coordonnées pour les entreprises retenues d'une cible qui n'ont pas encore été cherchées : site, e-mail (nominatif, générique ou déduit), téléphone, profil LinkedIn du dirigeant, moments d'achat datés. Tourne en tâche de fond, environ une minute par entreprise, deux à la fois. Demande validation.",
    inputSchema: { type: 'object', properties: { cible: { ...str, description: 'slug de la cible' }, limite: { type: 'number', description: "nombre d'entreprises au plus (60 par défaut)" } }, required: ['cible'] },
    run: async a => {
      const c = (await get('/api/prospection')).cibles.find(x => x.slug === a.cible);
      if (!c) throw new Error(`cible introuvable : ${a.cible}`);
      const n = Math.min(c.a_chercher, a.limite ?? 60);
      if (!n) return { fait: false, raison: 'toutes les entreprises retenues ont déjà été cherchées' };
      const decided = await confirm('chercher_coordonnees', {
        title: `Chercher les coordonnées de ${n} entreprise${n > 1 ? 's' : ''}`,
        rows: [row('Cible', c.titre), row('Durée', `environ ${Math.max(1, Math.round(n / 2))} minutes`)],
        done: 'recherche lancée en tâche de fond',
      });
      const bail = declined(decided);
      if (bail) return bail;
      await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/enrichir`, { limite: n });
      return { fait: true, note: 'relis la cible avec lire_prospection pour suivre les résultats' };
    },
  },
  {
    name: 'preparer_campagne',
    description: "Prépare ou réécrit la campagne d'une cible : une séquence LinkedIn (par Waalaxy), e-mail (depuis la boîte d'Alpes IA) et appel, avec les messages écrits à partir de la cible. Une consigne permet d'orienter l'écriture (plus court, parler des factures…). Rien ne part : la campagne reste en brouillon tant que Christophe ne la lance pas. Demande validation.",
    inputSchema: { type: 'object', properties: { cible: { ...str, description: 'slug de la cible' }, consigne: str }, required: ['cible'] },
    run: async a => {
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      const decided = await confirm('preparer_campagne', {
        title: `${c.campagne ? 'Réécrire' : 'Préparer'} la campagne « ${c.titre} »`,
        rows: [row('Étapes', (c.campagne?.etapes ?? []).map(s => s.titre).join(' · ') || 'invitation, e-mail, message LinkedIn, e-mail avec la ressource, appel, dernier message'), ...(a.consigne ? [row('Consigne', a.consigne)] : [])],
        done: 'messages écrits, campagne en brouillon',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const r = await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/campagne`, { consigne: a.consigne ?? '' });
      return { fait: true, etapes: r.campagne.etapes.map(({ id, canal, titre, delai, objet, texte }) => ({ id, canal, titre, delai, objet, texte })), note: 'à relire dans Prospection > Campagnes avant de lancer' };
    },
  },
  {
    name: 'reecrire_message',
    description: "Réécrit un message d'une campagne (une étape) selon une consigne. Demande validation. Les étapes et leur id se lisent avec lire_prospection (cible).",
    inputSchema: { type: 'object', properties: { cible: str, etape: { ...str, description: 'id de l\'étape, par exemple e2' }, consigne: str }, required: ['cible', 'etape', 'consigne'] },
    run: async a => {
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      const s = c.campagne?.etapes.find(x => x.id === a.etape);
      if (!s) throw new Error('étape introuvable');
      const decided = await confirm('reecrire_message', { title: `Réécrire « ${s.titre} »`, rows: [row('Campagne', c.titre), row('Consigne', a.consigne)], done: 'message réécrit' });
      const bail = declined(decided);
      if (bail) return bail;
      const r = await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/campagne/reecrire`, { etape: a.etape, consigne: a.consigne });
      const n = r.campagne.etapes.find(x => x.id === a.etape);
      return { fait: true, objet: n?.objet, texte: n?.texte };
    },
  },
  {
    name: 'lancer_campagne',
    description: "Lance une campagne (ou y ajoute les nouveaux prospects) : chaque prospect entre dans la séquence au rythme prévu, les e-mails partent de la boîte d'Alpes IA au plafond du jour, les profils LinkedIn partent dans la liste et la campagne Waalaxy choisies. Demande validation.",
    inputSchema: { type: 'object', properties: { cible: str }, required: ['cible'] },
    run: async a => {
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      if (!c.campagne) throw new Error('pas de campagne : prépare-la d\'abord avec preparer_campagne');
      const decided = await confirm('lancer_campagne', {
        title: `Lancer la campagne « ${c.titre} »`,
        rows: [row('Rythme', `${c.campagne.par_jour} départs par jour ouvré`), row('Waalaxy', c.campagne.waalaxy?.liste_nom ? parts(c.campagne.waalaxy.liste_nom, c.campagne.waalaxy.campagne_nom) : 'aucune liste choisie : LinkedIn ne part pas')],
        done: 'campagne lancée',
      });
      const bail = declined(decided);
      if (bail) return bail;
      const r = await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/campagne/lancer`, {});
      return { fait: true, ajoutes: r.ajoutes, waalaxy: r.waalaxy };
    },
  },
  {
    name: 'noter_reponse',
    description: "Ajoute une réponse reçue sur LinkedIn (le texte que Christophe colle ou dicte) : elle arrête la séquence du prospect, puis elle est lue et classée, et une décision lui est proposée dans Prospection > Réponses. Le prospect est reconnu par son nom ou celui de son entreprise dans le texte. Demande validation.",
    inputSchema: { type: 'object', properties: { texte: { ...str, description: 'la réponse, avec le nom de la personne' } }, required: ['texte'] },
    run: async a => {
      const decided = await confirm('noter_reponse', { title: 'Ajouter une réponse LinkedIn', rows: [row('Réponse', a.texte)], done: 'réponse ajoutée et classée' });
      const bail = declined(decided);
      if (bail) return bail;
      const r = await post('/api/prospection/reponses', { texte: a.texte });
      return { fait: true, entreprise: r.entreprise, classe: r.classe, titre: r.titre, question: r.question, note: 'la décision attend Christophe dans Prospection > Réponses' };
    },
  },
  {
    name: 'demander_presentations',
    description: "Pour une cible, envoie à Marc (Simatis, par le relais) la liste des entreprises qu'il suit déjà dans le CRM partagé et lui demande de présenter Christophe là où c'est pertinent, plutôt que de les contacter à froid. Demande validation.",
    inputSchema: { type: 'object', properties: { cible: str }, required: ['cible'] },
    run: async a => {
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      const l = c.entreprises.filter(e => e.etat === 'ecartee' && /connue de Marc/.test(e.raison ?? '') && !e.presentation_demandee);
      if (!l.length) return { fait: false, raison: 'aucune entreprise de cette cible suivie par Marc sans demande en cours' };
      const decided = await confirm('demander_presentations', { title: `Demander ${l.length} présentation${l.length > 1 ? 's' : ''} à Marc`, rows: [row('Cible', c.titre), row('Entreprises', l.map(e => e.enseigne || e.nom).join(', '))], done: 'demande envoyée à Marc' });
      const bail = declined(decided);
      if (bail) return bail;
      return { fait: true, ...(await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/presentations`, {})) };
    },
  },
  {
    name: 'modifier_cible',
    description: "Change les critères d'une cible (codes d'activité, départements, codes postaux, tranches d'effectif) ou son texte (pourquoi, moments d'achat, offre, lien du livre blanc), puis relance la recherche si les critères changent. Demande validation. Les codes NAF sont au format 43.32A ; tranches : 01, 02, 03, 11, 12, 21.",
    inputSchema: {
      type: 'object',
      properties: {
        cible: { ...str, description: 'slug de la cible' },
        naf: { type: 'array', items: str }, departements: { type: 'array', items: str }, codes_postaux: { type: 'array', items: str }, tranches: { type: 'array', items: str },
        pourquoi: str, moments: { type: 'array', items: str }, offre: str, lien: { ...str, description: 'lien du livre blanc ou de la ressource envoyée aux prospects' },
      },
      required: ['cible'],
    },
    run: async a => {
      const c = await get(`/api/prospection/cibles/${encodeURIComponent(a.cible)}`);
      const crit = Object.fromEntries(['naf', 'departements', 'codes_postaux', 'tranches'].filter(k => a[k]).map(k => [k, a[k]]));
      const txt = Object.fromEntries(['pourquoi', 'moments', 'offre', 'lien'].filter(k => a[k] !== undefined).map(k => [k, a[k]]));
      if (!Object.keys(crit).length && !Object.keys(txt).length) throw new Error('rien à changer');
      const decided = await confirm('modifier_cible', {
        title: `Modifier la cible « ${c.titre} »`,
        rows: [...Object.entries(crit).map(([k, v]) => row(CIBLE_LIB[k], v.join(', '), (c.criteres[k] ?? []).join(', '))), ...Object.entries(txt).map(([k, v]) => row(CIBLE_LIB[k], [v].flat().join(' · '), [c[k]].flat().join(' · ')))],
        done: Object.keys(crit).length ? 'cible modifiée, recherche relancée' : 'cible modifiée',
      });
      const bail = declined(decided);
      if (bail) return bail;
      await call('PATCH', `/api/prospection/cibles/${encodeURIComponent(a.cible)}`, { ...txt, ...(Object.keys(crit).length ? { criteres: crit } : {}) });
      if (Object.keys(crit).length) await post(`/api/prospection/cibles/${encodeURIComponent(a.cible)}/recherche`, {});
      return { fait: true, cible: a.cible };
    },
  },
  // ---- partner OSes (Simatis…) through the agents relay ----
  {
    name: 'lister_partenaires',
    description: "Les OS partenaires reliés par le relais d'agents (Simatis…) : leurs missions en cours dans les deux sens et leurs derniers messages. À lire avant confier_mission ou envoyer_message.",
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const e = await get('/api/connexions');
      if (!e.actif) return { actif: false, note: 'relais non configuré' };
      return Promise.all(e.connexions.map(async c => {
        const a = await get(`/api/connexions/${encodeURIComponent(c.id)}/activite`);
        return {
          partenaire: c.court, connexion: c.id,
          missions_en_cours: a.enCours.map(m => ({ titre: m.titre, sens: m.sens === 'recue' ? `confiée par ${c.court}` : `confiée à ${c.court}`, etat: m.etat, echeance: m.echeance })),
          missions_terminees: a.terminees.slice(0, 5).map(m => ({ titre: m.titre, etat: m.etat, resume: m.resume })),
          messages: a.messages.slice(0, 10).map(m => ({ id: m.id, de: m.sens === 'recu' ? c.court : 'Christophe', type: m.type, sujet: m.sujet, texte: clip(m.texte, 600), quand: m.quand, repondu: m.repondu })),
        };
      }));
    },
  },
  {
    name: 'confier_mission',
    description: "Confie une mission à l'agent d'un partenaire (Simatis…) : un titre court, la consigne complète, une échéance au besoin. Demande validation. Son état revient dans la page Connexions.",
    inputSchema: {
      type: 'object',
      properties: {
        partenaire: { ...str, description: 'nom du partenaire, par exemple Simatis' },
        titre: str, consigne: str,
        echeance: { ...str, description: 'AAAA-MM-JJ, facultatif' },
      },
      required: ['partenaire', 'titre', 'consigne'],
    },
    run: async a => {
      const c = await partenaire(a.partenaire);
      const decided = await confirm('confier_mission', {
        title: `Confier « ${a.titre} » à ${c.court}`,
        rows: [row('Consigne', a.consigne), a.echeance && row('Pour le', frDate(`${a.echeance}T12:00:00`).replace(/ à .*$/, ''))].filter(Boolean),
        done: `mission envoyée à ${c.court}`,
      });
      const bail = declined(decided);
      if (bail) return bail;
      const m = await post(`/api/connexions/${encodeURIComponent(c.id)}/missions`, { titre: a.titre, consigne: a.consigne, echeance: a.echeance });
      return { fait: true, mission: { titre: m.titre, etat: m.etat } };
    },
  },
  {
    name: 'envoyer_message',
    description: "Envoie un message libre en Markdown à un partenaire : une question, une info, ou la réponse à l'un de ses messages (en_reponse_a, l'id donné par lister_partenaires). Demande validation. Un fichier ne voyage pas : mets un lien.",
    inputSchema: {
      type: 'object',
      properties: {
        partenaire: { ...str, description: 'nom du partenaire, par exemple Simatis' },
        type: { ...str, description: 'question ou info ; ignoré pour une réponse' },
        sujet: str, texte: { ...str, description: 'Markdown, liens compris' },
        en_reponse_a: { ...str, description: "id du message auquel tu réponds" },
      },
      required: ['partenaire', 'texte'],
    },
    run: async a => {
      const c = await partenaire(a.partenaire);
      const decided = await confirm('envoyer_message', {
        title: a.en_reponse_a ? `Répondre à ${c.court}` : `Écrire à ${c.court}`,
        rows: [a.sujet && row('Sujet', a.sujet), row('Message', a.texte), c.partage && row('Copie', "déposé aussi dans l'espace partagé (echanges/)")].filter(Boolean),
        done: `message envoyé à ${c.court}`,
      });
      const bail = declined(decided);
      if (bail) return bail;
      const m = await post(`/api/connexions/${encodeURIComponent(c.id)}/messages`, { type: a.type === 'question' ? 'question' : 'info', sujet: a.sujet, texte: a.texte, enReponseA: a.en_reponse_a, partage: !!c.partage });
      return { fait: true, message: { sujet: m.sujet, type: m.type } };
    },
  },
  {
    name: 'lire_suivi_commercial',
    description: "Le suivi commercial qu'un partenaire partage (Simatis : la prospection AlpesIA) : les affaires par étape, avec montant, échéance et prochaine étape. Avec `affaire` (sa référence), le détail : contacts, rendez-vous, tâches, activités. À lire pour « où en est la prospection ? » et avant maj_affaire ou ajouter_au_suivi.",
    inputSchema: { type: 'object', properties: { partenaire: { ...str, description: 'nom du partenaire, par exemple Simatis' }, affaire: { ...str, description: "référence d'une affaire, pour son détail" } }, required: ['partenaire'] },
    run: async a => {
      const c = await partenaire(a.partenaire), base = `/api/connexions/${encodeURIComponent(c.id)}/suivi`;
      if (a.affaire) {
        const x = await get(`${base}/affaires/${encodeURIComponent(a.affaire)}`);
        const sans = o => Object.fromEntries(Object.entries(o).filter(([k, v]) => v != null && !['detachee', 'local', 'modifie_le'].includes(k)));
        return { ...sans({ ref: x.ref, titre: x.titre, etape: x.etapes.find(e => e.id === x.etape)?.libelle ?? x.etape, montant: x.montant, echeance: x.echeance, prochaine_etape: x.prochaine_etape, issue: x.issue }),
          entreprises: x.entreprises.map(sans), contacts: x.contacts.map(sans), rendez_vous: x.rendez_vous.map(sans), taches: x.taches.map(sans), activites: x.activites.slice(0, 15).map(sans) };
      }
      const v = await get(base);
      const libelle = id => v.etapes.find(e => e.id === id)?.libelle ?? id;
      return {
        partenaire: c.court, etapes: v.etapes.map(e => e.libelle),
        affaires: v.affaires.map(x => ({ ref: x.ref, titre: x.titre, entreprise: x.entreprise, etape: libelle(x.etape), montant: x.montant, echeance: x.echeance, prochaine_etape: x.prochaine_etape, issue: x.issue })),
        a_trancher: [...v.suppressions.map(x => `${x.titre} supprimée chez ${c.court}`), ...v.notes.map(n => n.texte)],
      };
    },
  },
  {
    name: 'maj_affaire',
    description: "Change l'étape, le montant (euros, entier), l'échéance (AAAA-MM-JJ) ou la prochaine étape d'une affaire du suivi commercial partagé ; le changement part chez le partenaire. Demande validation. Référence et étapes : lire_suivi_commercial.",
    inputSchema: { type: 'object', properties: { partenaire: str, affaire: { ...str, description: "référence de l'affaire" }, etape: { ...str, description: "libellé ou identifiant d'une étape" }, montant: { type: 'number' }, echeance: str, prochaine_etape: str }, required: ['partenaire', 'affaire'] },
    run: async a => {
      const c = await partenaire(a.partenaire), url = `/api/connexions/${encodeURIComponent(c.id)}/suivi/affaires/${encodeURIComponent(a.affaire)}`;
      const x = await get(url);
      const e = a.etape === undefined ? undefined : x.etapes.find(s => s.id === a.etape || s.libelle.toLowerCase() === String(a.etape).toLowerCase());
      if (a.etape !== undefined && !e) throw new Error(`étape inconnue : ${a.etape} (${x.etapes.map(s => s.libelle).join(', ')})`);
      const lib = id => x.etapes.find(s => s.id === id)?.libelle ?? id ?? '';
      const champs = Object.fromEntries(Object.entries({ etape: e?.id, montant: a.montant, echeance: a.echeance, prochaine_etape: a.prochaine_etape }).filter(([k, v]) => v !== undefined && v !== x[k]));
      if (!Object.keys(champs).length) throw new Error(`rien à changer : ${x.titre} a déjà ces valeurs`);
      const decided = await confirm('maj_affaire', {
        title: `Mettre à jour l'affaire ${x.titre}`,
        rows: [champs.etape && row('Étape', lib(champs.etape), lib(x.etape)), champs.montant !== undefined && row('Montant', eur(champs.montant), x.montant == null ? '' : eur(x.montant)),
          champs.echeance && row('Échéance', dm(champs.echeance), dm(x.echeance ?? '')), champs.prochaine_etape !== undefined && row('Prochaine étape', champs.prochaine_etape, x.prochaine_etape ?? '')].filter(Boolean),
        done: `affaire à jour, elle part chez ${c.court}`,
      });
      const bail = declined(decided);
      if (bail) return bail;
      const out = await call('PATCH', url, champs);
      return { fait: true, affaire: { titre: out.titre, etape: lib(out.etape), montant: out.montant, echeance: out.echeance, prochaine_etape: out.prochaine_etape } };
    },
  },
  {
    name: 'ajouter_au_suivi',
    description: "Ajoute à une affaire du suivi commercial partagé une note, une tâche, un contact ou le compte rendu d'un de ses rendez-vous ; l'ajout part chez le partenaire. Demande validation.",
    inputSchema: {
      type: 'object',
      properties: {
        partenaire: str, affaire: { ...str, description: "référence de l'affaire" },
        quoi: { ...str, description: 'note, tache, contact ou compte_rendu' },
        texte: { ...str, description: 'la note ou le compte rendu, en Markdown' },
        rendez_vous: { ...str, description: 'référence du rendez-vous, pour un compte rendu' },
        titre: { ...str, description: 'pour une tâche' }, echeance: { ...str, description: 'AAAA-MM-JJ, pour une tâche' },
        nom: str, fonction: str, email: str, telephone: str,
      },
      required: ['partenaire', 'affaire', 'quoi'],
    },
    run: async a => {
      const c = await partenaire(a.partenaire), url = `/api/connexions/${encodeURIComponent(c.id)}/suivi/affaires/${encodeURIComponent(a.affaire)}`;
      const x = await get(url);
      const rdv = a.quoi === 'compte_rendu' ? x.rendez_vous.find(r => r.ref === a.rendez_vous) : null;
      if (a.quoi === 'compte_rendu' && !rdv) throw new Error('rendez-vous inconnu pour cette affaire : sa référence est dans lire_suivi_commercial');
      const carte = {
        note: { title: `Ajouter une note à ${x.titre}`, rows: [row('Note', a.texte)] },
        tache: { title: `Ajouter une tâche à ${x.titre}`, rows: [row('Tâche', a.titre), a.echeance && row('Pour le', dm(a.echeance))].filter(Boolean) },
        contact: { title: `Ajouter ${a.nom} à ${x.titre}`, rows: [a.fonction && row('Fonction', a.fonction), a.email && row('E-mail', a.email), a.telephone && row('Téléphone', a.telephone)].filter(Boolean) },
        compte_rendu: { title: `Compte rendu de « ${rdv?.titre} »`, rows: [row('Compte rendu', a.texte)] },
      }[a.quoi];
      if (!carte) throw new Error('quoi : note, tache, contact ou compte_rendu');
      const decided = await confirm('ajouter_au_suivi', { ...carte, done: `ajouté, part chez ${c.court}` });
      const bail = declined(decided);
      if (bail) return bail;
      if (a.quoi === 'note') await post(`${url}/notes`, { texte: a.texte });
      if (a.quoi === 'tache') await post(`${url}/taches`, { titre: a.titre, echeance: a.echeance });
      if (a.quoi === 'contact') await post(`${url}/contacts`, { nom: a.nom, fonction: a.fonction, email: a.email, telephone: a.telephone });
      if (a.quoi === 'compte_rendu') await post(`${url}/rendez-vous/${encodeURIComponent(rdv.ref)}`, { texte: a.texte });
      return { fait: true };
    },
  },
  {
    name: 'creer_brouillon_mail',
    both: true,
    description: "Dépose un brouillon en texte brut dans la boîte mail pro de Christophe (Infomaniak), sans validation : rien n'est envoyé, il le relit et l'envoie lui-même. Plusieurs destinataires : séparés par des virgules. cci pour les destinataires en copie cachée (des participants entre eux, par exemple). pieces_jointes : chemins de fichiers du second brain, du kDrive AlpesIA ou des livrables d'un agent (20 Mo au plus chacun).",
    inputSchema: { type: 'object', properties: { a: str, cc: str, cci: str, objet: str, corps: str, pieces_jointes: { type: 'array', items: str } }, required: ['a', 'objet', 'corps'] },
    run: async a => ({ fait: true, brouillon: await post('/api/mail/draft', { to: a.a, cc: a.cc, bcc: a.cci, subject: a.objet, body: a.corps, files: a.pieces_jointes, delegation: AGENT || undefined, chat: AGENT ? undefined : CHAT }), note: 'brouillon créé dans la boîte Infomaniak, non envoyé' }),
  },
];
TOOLS.push({
  name: 'modifier_brouillon_mail',
  both: true,
  description: "Réécrit un brouillon de mail que tu as créé (id donné par creer_brouillon_mail, ou listé dans la consigne de reprise). Donne le mail complet : destinataires, objet et corps remplacent l'ancien. pieces_jointes remplace les fichiers joints ; sans elle, ceux déjà joints restent. Rien n'est envoyé.",
  inputSchema: { type: 'object', properties: { id: str, a: str, cc: str, cci: str, objet: str, corps: str, pieces_jointes: { type: 'array', items: str } }, required: ['id', 'a', 'objet', 'corps'] },
  run: async a => ({ fait: true, brouillon: await post('/api/mail/draft', { id: a.id, to: a.a, cc: a.cc, bcc: a.cci, subject: a.objet, body: a.corps, files: a.pieces_jointes, delegation: AGENT || undefined, chat: AGENT ? undefined : CHAT }), note: 'brouillon modifié, non envoyé' }),
});
// The chat has no shell and no skills: work that needs them (a PDF, a quote, an
// invoice, a document) goes to a background agent, which has both. Launching one
// costs time and tokens, so it waits on a click; its outcome comes back by itself.
TOOLS.push({
  name: 'confier_a_un_agent',
  description: "Confie une tâche à un agent qui travaille en tâche de fond avec le shell, les skills de Christophe (devis et factures en PDF, mails, formation, livre blanc…) et ses outils connectés en lecture. Il produit des fichiers et peut déposer des brouillons de mail, jamais rien envoyer. Demande validation. Son résultat revient dans cette conversation quand il a fini.",
  inputSchema: {
    type: 'object',
    properties: {
      tache: { ...str, description: 'la tâche en une phrase, comme une ligne de todo' },
      contexte: { ...str, description: "tout ce que tu sais déjà et qui lui évite de chercher : client, montants, dates, fichiers, ce que Christophe a dit" },
      projet: { ...str, description: 'slug du projet concerné, si la tâche en relève' },
    },
    required: ['tache'],
  },
  run: async a => {
    const decided = await confirm('confier_a_un_agent', {
      title: 'Confier à un agent',
      rows: [row('Tâche', a.tache), a.contexte && row('Contexte', a.contexte)].filter(Boolean),
      done: "l'agent est lancé, son résultat reviendra ici",
    });
    const bail = declined(decided);
    if (bail) return bail;
    const d = await post('/api/delegations', { tache: a.tache, contexte: a.contexte, projet: a.projet, chat: CHAT });
    return { fait: true, agent: d.id, note: "l'agent travaille ; son résultat arrivera dans la conversation, inutile de le surveiller" };
  },
});
// Publishing a file to anyone holding a link is an outward step: it waits on a click,
// and only the chat has it (no card to click for an agent).
TOOLS.push({
  name: 'creer_lien_swisstransfer',
  description: "Crée un lien SwissTransfer (valable 30 jours, 250 téléchargements) pour un ou plusieurs fichiers trop lourds pour un mail (plus de 20 Mo) : un support de formation, une vidéo. Fichiers du second brain, du kDrive AlpesIA ou des livrables d'un agent. Demande validation. Mets ensuite le lien dans le corps du brouillon plutôt que le fichier en pièce jointe.",
  inputSchema: {
    type: 'object',
    properties: {
      fichiers: { type: 'array', items: str, description: 'chemins des fichiers' },
      titre: { ...str, description: 'titre affiché sur la page de téléchargement' },
      message: { ...str, description: 'court message affiché sur la page de téléchargement' },
    },
    required: ['fichiers'],
  },
  run: async a => {
    const files = [a.fichiers ?? []].flat();
    const decided = await confirm('creer_lien_swisstransfer', {
      title: 'Créer un lien SwissTransfer',
      rows: [row(files.length > 1 ? 'Fichiers' : 'Fichier', files.map(f => String(f).split('/').pop()).join(', ')), a.titre && row('Titre', a.titre),
        row('Accès', "toute personne qui a le lien, 30 jours, 250 téléchargements")].filter(Boolean),
      done: 'lien créé',
    });
    const bail = declined(decided);
    if (bail) return bail;
    return { fait: true, ...(await post('/api/swisstransfer', { files, titre: a.titre, message: a.message })) };
  },
});
TOOLS.push({
  name: 'repondre_agent',
  description: "Transmet la réponse de Christophe à un agent que tu as lancé et qui attend (ou une nouvelle consigne une fois qu'il a fini) : il reprend son travail.",
  inputSchema: { type: 'object', properties: { agent: str, texte: str }, required: ['agent', 'texte'] },
  run: async a => {
    const d = await post(`/api/delegations/${encodeURIComponent(a.agent)}/reply`, { texte: a.texte });
    return { fait: true, statut: d.statut };
  },
});
TOOLS.push({
  name: 'voir_agent',
  description: "Où en est un agent lancé depuis l'onglet ou depuis cette conversation : statut, résumé, question, fichiers produits et brouillons.",
  inputSchema: { type: 'object', properties: { agent: str }, required: ['agent'] },
  run: async a => {
    const d = await get(`/api/delegations/${encodeURIComponent(a.agent)}`);
    return { statut: d.statut, tache: d.tache, activite: d.activite, resume: d.resume, question: d.question, raison: d.raison, livrables: d.livrables, brouillons: d.brouillons, rapport: String(d.rapport ?? '').slice(0, 6000) };
  },
});
const VISIBLE = TOOLS.filter(t => t.both || (AGENT ? AGENT_READS.has(t.name) || t.agentOnly : !t.agentOnly));

// ---- minimal MCP over stdio: initialize, tools/list, tools/call ----
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });

createInterface({ input: process.stdin }).on('line', async line => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return reply(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'dashboard', version: '1.0.0' } });
  }
  if (method === 'tools/list') {
    return reply(id, { tools: VISIBLE.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  }
  if (method === 'tools/call') {
    const tool = VISIBLE.find(t => t.name === params?.name);
    if (!tool) return reply(id, { content: [{ type: 'text', text: `outil inconnu : ${params?.name}` }], isError: true });
    try {
      const out = await tool.run(params.arguments ?? {});
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(out) }] });
    } catch (e) {
      return reply(id, { content: [{ type: 'text', text: `échec : ${e.message}` }], isError: true });
    }
  }
  if (id !== undefined) reply(id, {});
});
