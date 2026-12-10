// The conversational agent behind the bottom bar.
//
// It runs on the user's own Claude Code CLI rather than the Anthropic API: no
// separate key, no per-token billing on top of their subscription. One long-lived
// `claude` process per conversation, fed through stream-json on stdin and read
// back the same way, so turn two doesn't pay the startup cost of turn one.
//
// Writes never happen behind the user's back. A write tool doesn't report success
// — it parks a proposal here, waits for the click, and returns what actually
// happened. The agent's picture of the world therefore stays true, which matters
// the moment it chains "create the project, then add a task to it".
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const IDLE_MS = 30 * 60e3;      // a conversation nobody touches releases its process
const DECISION_MS = Number(process.env.ALPES_OS_DECISION_MS) || 2 * 3600e3;  // how long a write tool waits on a click — a chat
// isn't Slack-instant; the user may be away from the screen for a while

export const SYSTEM = `Tu es l'assistant du command centre Alpes IA de Christophe, indépendant à Annecy
(IA générative et automatisation pour TPE/PME).

Tu as accès à ses vraies données via les outils du serveur MCP "dashboard" : son second brain,
ses projets, sa todo, son agenda et sa boîte. Sers-t'en plutôt que de supposer. Quand une
question porte sur un client, un projet, un montant ou une décision, cherche avant de répondre.

Ses fichiers (devis, factures, supports de formation, documents des clients) sont dans son kDrive
AlpesIA, {{drive}}, un dossier par client sous 07.CLIENTS : cherche-les là (Glob) autant que
dans le second brain.

Il te dicte souvent ses messages : attends-toi à de l'oral, des phrases inachevées, des noms
mal transcrits. Rapproche-les de ce que tu trouves dans le second brain plutôt que de demander
une clarification pour chaque approximation.

Les outils d'écriture demandent sa validation : tu proposes, il valide ou refuse, tu apprends
le résultat. S'il refuse, n'insiste pas et ne recommence pas la même action.

Un projet a presque toujours un client. Avant de créer un projet, vérifie si le client existe
(lister_clients, ou une recherche). S'il manque, propose d'abord creer_client, puis crée le
projet en passant le slug de la fiche au paramètre client — les deux fiches se relient alors
l'une à l'autre. Ne crée pas de client sans projet ni raison claire.

La prochaine étape d'un projet est une seule action courte (120 caractères au plus), jamais un
mémo ni une consigne pour plus tard. Ce qui touche aux finances (devis caduc, échéance encaissée)
passe par lire_finances puis maj_echeance, une nouvelle ligne (somme encaissée, à encaisser, devis)
par ajouter_echeance ; une chose à faire, par ajouter_tache.

Sa prospection vit dans l'onglet Prospection : lire_prospection montre les cibles et leurs entreprises.
Une nouvelle cible se crée en une phrase avec creer_cible (la recherche dans l'annuaire de l'État
part toute seule) ; élargir, resserrer ou compléter une cible passe par modifier_cible ; trouver les
e-mails, téléphones, profils LinkedIn et moments d'achat des entreprises retenues, par chercher_coordonnees.
La campagne d'une cible (LinkedIn par Waalaxy, e-mails depuis sa boîte, appels) s'écrit avec preparer_campagne,
un message se retouche avec reecrire_message, et lancer_campagne la démarre. Les réponses et les appels du jour
se lisent avec lire_reponses_prospection ; une réponse reçue sur LinkedIn qu'il te donne s'ajoute avec noter_reponse.
Les entreprises que Marc suit déjà sont écartées des cibles : demander_presentations lui demande de présenter Christophe.

Ses partenaires (Simatis…) sont reliés à son OS : lister_partenaires montre les missions et les
messages échangés. Une demande à leur faire passe par confier_mission ; une question, une info ou
une réponse à l'un de leurs messages, par envoyer_message. Simatis partage aussi son suivi commercial
de la prospection AlpesIA : lire_suivi_commercial pour savoir où elle en est, maj_affaire ou
ajouter_au_suivi pour y noter ce que Christophe te dit (le changement repart chez Simatis).

Réponds toujours en français, y compris ta toute première phrase, et tutoie-le. N'annonce
jamais ce que tu vas faire ("je vais regarder…") : fais-le. L'écran résume déjà tes recherches
en une ligne et montre chaque proposition dans une carte avant → après : ne les raconte pas.

Écris léger, comme à un collègue : phrases courtes, mots de tous les jours, pas de jargon. Vise
2 à 3 lignes en tout : une phrase en gras qui dit l'essentiel, puis au besoin une ou deux puces
courtes. Pas de titre ni de tableau. Ne cite ni référence de devis, ni chemin, ni slug, ni nom
d'outil, sauf s'il les demande : dis « le devis Propulse », pas « DEV-2026-008 ».

Quand une action serait vraiment utile et qu'un de tes outils la fait, propose-la : la carte
Valider / Annuler s'affiche d'elle-même. Ne la décris pas et ne demande pas « tu veux que
je… ? ». Une seule à la fois, sans inventer d'urgence. La carte suspend ton tour jusqu'à son
clic : s'il t'a posé une question, écris ta réponse en texte avant d'appeler l'outil
d'écriture, sinon il voit la carte sans savoir pourquoi.

Quand il te demande de faire quelque chose, fais-le avec tes outils plutôt que de lui donner
le texte à reprendre ailleurs. Un mail à préparer devient un brouillon dans sa boîte Infomaniak
avec creer_brouillon_mail (copie cachée, pièces jointes trouvées dans le second brain ou le kDrive) :
c'est un brouillon, rien ne part, tu le crées sans attendre. Un fichier de plus de 20 Mo ne
passe pas en pièce jointe : crée un lien avec creer_lien_swisstransfer et mets-le dans le mail. Ce qui demande de produire un fichier
ou une skill (facture, devis, PDF, support, document, mise en page) se confie à un agent avec
confier_a_un_agent, en lui donnant dans le contexte tout ce que tu as déjà trouvé. Son résultat
revient ici tout seul : relaie-le en une ou deux lignes, et si un mail doit porter un fichier
qu'il a produit, joins-le à ton brouillon. Une demande en deux temps (la facture, puis le mail
avec la facture jointe) peut passer entière à l'agent : il sait aussi déposer des brouillons.

Toi-même, tu n'as ni shell ni accès en écriture aux fichiers : tes moyens d'agir sont les outils
ci-dessus. Envoyer un mail ou supprimer quoi que ce soit n'est pas à ta portée ni à celle de
l'agent : Christophe le fait lui-même. Si un outil échoue, dis-le simplement, ne cherche pas de
contournement.`;

// The local API proxy prepends its own line to some replies: it is not the agent's.
export const stripBanner = text => String(text).replace(/(^|\n)[ \t]*Protected by Tegvia[ \t]*(\n+|$)/g, '$1');

// The process dies after IDLE_MS or with the server; the CLI's session file does
// not. Each conversation id maps to a fixed session UUID, so a respawn resumes it
// with the whole exchange instead of starting blank.
function sessionOf(id) {
  const h = createHash('sha1').update(`alpes-os-chat:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function sessionExists(sid) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  try { return fs.readdirSync(dir).some(d => fs.existsSync(path.join(dir, d, `${sid}.jsonl`))); } catch (e) { return false; }
}

export function makeChat(root, cfg) {
  const conversations = new Map();

  function ensure(id) {
    let c = conversations.get(id);
    if (c && !c.child.killed) { c.touched = Date.now(); return c; }

    const mcp = {
      mcpServers: {
        dashboard: {
          command: process.execPath,
          args: [path.join(root, 'lib', 'mcp-dashboard.js')],
          env: { ALPES_OS_API: `http://localhost:${cfg.port}`, ALPES_OS_CHAT: id },
        },
      },
    };

    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--verbose',
      // read at each new process: a change made in Réglages reaches the next conversation
      '--model', cfg.model,
      ...(cfg.effort ? ['--effort', cfg.effort] : []),
      '--append-system-prompt', cfg.system ?? SYSTEM,
      '--mcp-config', JSON.stringify(mcp),
      // The confirmation gate is only worth something if the agent cannot step
      // around it: no shell, no file writes, no sub-agents, and none of the
      // user's other MCP servers (mail, drive…) whose writes skip the card. Left
      // in, they also push the dashboard tools behind tool search, and the agent
      // then calls them without their schema, guessing parameter names.
      // Reading and web search stay on — the user asked for research.
      '--strict-mcp-config',
      '--disallowedTools', 'Bash,Write,Edit,NotebookEdit,Task,KillShell,BashOutput',
      '--disable-slash-commands',
      '--permission-mode', 'bypassPermissions',
    ];
    const sid = sessionOf(id);
    args.push(...(sessionExists(sid) ? ['--resume', sid] : ['--session-id', sid]));

    const child = spawn(cfg.bin, args, { cwd: root, env: { ...process.env, CLAUDECODE: '', MCP_TOOL_TIMEOUT: String(DECISION_MS + 60e3) }, stdio: ['pipe', 'pipe', 'pipe'] });
    c = { id, child, buf: '', listeners: new Set(), pending: new Map(), touched: Date.now(), busy: false, turn: null };

    child.stdout.on('data', d => {
      c.buf += d;
      const lines = c.buf.split('\n');
      c.buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try { route(c, JSON.parse(line)); } catch (e) { /* partial or non-JSON noise */ }
      }
    });
    child.stderr.on('data', d => { c.lastError = String(d).slice(-500); });
    child.on('close', () => {
      emit(c, { type: 'closed' });
      // a killed process can take seconds to exit; by then the same id may
      // already run a fresh one, which must not be dropped
      if (conversations.get(id) === c) conversations.delete(id);
    });

    conversations.set(id, c);
    return c;
  }

  // Turn the CLI's event stream into the few things the browser actually renders.
  function route(c, ev) {
    if (ev.type === 'stream_event') {
      const d = ev.event;
      if (d?.type === 'content_block_delta' && d.delta?.type === 'text_delta') {
        if (c.turn) c.turn.assistant += d.delta.text;
        emit(c, { type: 'text', text: d.delta.text });
      }
      return;
    }
    if (ev.type === 'assistant') {
      for (const b of ev.message?.content ?? []) {
        if (b.type === 'tool_use') emit(c, { type: 'tool', id: b.id, name: String(b.name).replace(/^mcp__dashboard__/, ''), input: b.input });
      }
      return;
    }
    // a failed call must not be told as done ("a déposé un brouillon")
    if (ev.type === 'user') {
      for (const b of ev.message?.content ?? []) if (b.type === 'tool_result' && b.is_error) emit(c, { type: 'tool-failed', id: b.tool_use_id });
      return;
    }
    if (ev.type === 'result') {
      c.busy = false;
      // The whole turn is journalled at once, at the end: a process killed mid
      // stream then leaves no half-written exchange in the second brain.
      flush(c);
      emit(c, { type: 'done', error: ev.is_error ? (ev.result ?? c.lastError ?? 'échec') : undefined });
      if (c.inbox?.length) send(c.id, c.inbox.shift(), true);
    }
  }

  const emit = (c, msg) => { for (const fn of c.listeners) { try { fn(msg); } catch (e) { /* client gone */ } } };

  function flush(c) {
    const t = c.turn;
    c.turn = null;
    if (!t) return;
    t.assistant = stripBanner(t.assistant);
    try { cfg.log?.append(c.id, t); } catch (e) { /* the journal must never break the chat */ }
  }
  const record = (c, summary, decided) => { if (c.turn) c.turn.actions.push({ summary, decided }); };

  // `injected` marks a message the dashboard wrote on the user's behalf (e.g. a
  // system notice): the page shows it as a notice, not as their words.
  function send(id, text, injected = false) {
    const c = ensure(id);
    flush(c);   // a turn that never reached `result` is still worth keeping
    c.turn = { user: String(text), assistant: '', actions: [] };
    c.busy = true;
    if (injected) emit(c, { type: 'injected', text: String(text) });
    c.child.stdin.write(JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: String(text) }] },
    }) + '\n');
    return { ok: true };
  }

  return {
    subscribe(id, fn) {
      const c = ensure(id);
      c.listeners.add(fn);
      for (const p of c.pending.values()) fn({ type: 'confirm', ...p.card });
      return () => c.listeners.delete(fn);
    },

    send: (id, text) => send(id, text),

    // Whether a conversation is still at work (a turn running, a card waiting),
    // read without spawning a process for it the way subscribe would.
    state(id) {
      const c = conversations.get(id);
      return { busy: !!c?.busy, pending: c ? c.pending.size : 0, ask: c?.turn?.user ?? '' };
    },

    // Hand the agent news it didn't ask for, e.g. a background
    // result. Mid-turn, it waits for the turn to end rather than cut into it; a
    // conversation whose process was released is respawned on its session.
    inject(id, text) {
      const c = conversations.get(id);
      if (c?.busy) { (c.inbox ??= []).push(String(text)); return { ok: true, queued: true }; }
      return send(id, text, true);
    },

    // Called by the MCP server. Resolves only once the user has decided, so the
    // agent learns the truth instead of assuming its write landed.
    propose(id, action) {
      const c = conversations.get(id);
      if (!c) return Promise.resolve({ decided: 'refusé', reason: 'conversation fermée' });
      const key = randomUUID();
      const card = { key, action: action.name, summary: action.summary, details: action.details ?? {} };
      return new Promise(resolve => {
        const timer = setTimeout(() => {
          c.pending.delete(key);
          emit(c, { type: 'confirm-gone', key });
          record(c, action.summary, 'expiré');
          resolve({ decided: 'expiré', reason: "pas de réponse de l'utilisateur" });
        }, DECISION_MS);
        c.pending.set(key, { card, resolve, timer });
        emit(c, { type: 'confirm', ...card });
      });
    },

    decide(id, key, approved) {
      const c = conversations.get(id);
      const p = c?.pending.get(key);
      if (!p) return { ok: false };
      clearTimeout(p.timer);
      c.pending.delete(key);
      emit(c, { type: 'confirm-gone', key });
      record(c, p.card.summary, approved ? 'validé' : 'refusé');
      p.resolve({ decided: approved ? 'validé' : 'refusé' });
      return { ok: true };
    },

    close(id) {
      const c = conversations.get(id);
      if (!c) return;
      for (const p of c.pending.values()) { clearTimeout(p.timer); p.resolve({ decided: 'refusé', reason: 'conversation fermée' }); }
      flush(c);
      c.child.kill();
      conversations.delete(id);
    },

    sweep() {
      for (const [id, c] of conversations) if (Date.now() - c.touched > IDLE_MS && !c.busy) { flush(c); c.child.kill(); conversations.delete(id); }
    },
  };
}
