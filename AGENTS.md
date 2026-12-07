# Alpes OS — consignes pour les agents

Poste de commande local d'Alpes IA (boîte de réception, journée, projets, LinkedIn,
finances, agents, partenaires), pour Christophe seul, sur son Mac. Vue d'ensemble et
démarrage : `README.md`. Produit, ton et principes : `PRODUCT.md`.

Ce fichier est la source unique des règles pour tout agent (Claude Code, Codex, Cursor...).
`CLAUDE.md` ne fait qu'y renvoyer.

<!-- coding.md:start (dernière synchro : 2026-12-07) -->
> copie tel quel dans `AGENTS.md`, précédé du titre et de la description propres au
> projet et suivi de ses sections propres (voir « Sections propres au projet »).
> `CLAUDE.md` contient une seule ligne : `@AGENTS.md`.
>
> Le dépôt doit se suffire à lui-même : l'`AGENTS.md` généré contient les règles en
> clair, il ne renvoie pas vers le second-brain (la CI et les autres agents n'y ont pas
> accès).

Ces règles valent pour tous les dépôts de code de Christophe. Les sections propres au
projet, plus bas, les complètent ; quand elles les contredisent, elles le disent et
elles font foi.

## Branches et déploiement

- Les branches de travail partent de la branche d'intégration (`staging` si elle
  existe, sinon `main`) ; les PR la ciblent.
- Avec une branche `staging` : `main` ne reçoit du code que via une PR `staging` →
  `main`, mergée à la main par l'utilisateur — ce merge déclenche le déploiement en
  production (voir la section propre au projet pour les workflows concernés).
- Toujours vérifier `git branch --show-current` avant de travailler.
- Jamais de commit sur `main`.

## Worktrees

- Une branche = un worktree, dans `.claude/worktrees/<branche>` (dossier ignoré par
  git) : `scripts/worktree-new.sh <branche>` s'il existe, sinon
  `git worktree add -b <branche> .claude/worktrees/<branche> origin/staging` (ou
  `origin/main` sans `staging`), puis copier `.env` et lancer `npm ci` dedans.
- Jamais de `git checkout` dans le dossier principal : d'autres agents y travaillent
  en parallèle, un changement de `HEAD` entre ton checkout et ton commit envoie ton
  commit sur leur branche.
- Jamais de worktree en dossier frère (`../<app>-<feature>`).
- Après merge : `git worktree remove .claude/worktrees/<branche>`.

## Commits, push, PR, merge

- Committer après chaque changement vérifié (lint, types, tests), sans attendre
  qu'on le demande.
- `git push` et `gh pr create` seulement sur demande explicite. « Crée une branche »
  ne veut pas dire « pousse-la ».
- Après ouverture d'une PR : vérifier que la CI est verte, puis **s'arrêter** et dire
  que c'est prêt. L'utilisateur teste et merge lui-même, dans `staging` comme dans
  `main`.
- Ne jamais lancer `gh pr merge`, sauf instruction explicite pour cette PR précise.
- La version (`package.json`, ou `app.json` `version` + `versionCode`) monte d'une
  **mineure** à chaque PR vers la branche d'intégration (`staging`, ou `main` s'il n'y
  a pas de `staging`) qui change quelque chose de visible dans l'app, sans demander. Une
  PR purement technique (docs, outillage, dépendances, CI) ne monte que le correctif
  (2.25.0 → 2.25.1). Le merge `staging` → `main` garde cette version,
  sans nouvelle montée. Majeure seulement sur demande explicite ; signaler en ouvrant
  la PR si le changement casse un usage existant. Avant d'incrémenter, `git fetch` et
  repartir de la plus haute version entre la branche d'intégration et les PR ouvertes
  vers elle : une autre session a pu la prendre.
- Jamais de `--no-verify`, de `push --force` ni de `reset --hard` sans demande
  explicite.

### Projets clients vs projets internes

- **Projets clients** (tout dépôt hors la liste interne ci-dessous) : aucun agent ne
  fait de commit, merge, cherry-pick ni push sur `main`, `master` ou `staging`, et
  aucun agent ne merge de PR (`gh pr merge`) — c'est l'utilisateur qui merge, après
  avoir testé.
- **Projets internes**, autorisés à committer et merger sur `main` si besoin :
  AlpesOS (`alpes-os`), SimatisOS (`SIMATIS-OS`), Second Brain (`second-brain`), site
  AlpesIA (`alpes-ia-site`), Alpes Vocal (`brain-voice`), Chantiers (`chantiers`). Tout nouveau dépôt est traité
  comme projet client tant qu'il n'est pas ajouté à cette liste. Sur ces dépôts,
  l'agent ouvre la PR, la merge et déploie sans demander de confirmation une fois les
  tests verts. Il ne demande que pour une action irréversible hors git (envoi,
  suppression de données) ou une version majeure. Les puces « push et PR seulement sur
  demande » et « ne jamais lancer `gh pr merge` » ci-dessus valent pour les projets
  clients.
- Ces règles sont appliquées par un hook indépendant du LLM (donc valable pour Claude
  Code, Codex ou tout autre agent) : `~/.config/agent-guards/git-policy.sh <dossier>
  <commande>` (sortie 0 = autorisé, sortie 2 + raison sur stderr = refusé), branché via
  `~/.config/agent-guards/hook-adapter.sh`. Copie de référence pour réinstaller ces
  garde-fous sur une autre machine ou un autre agent : dans le second-brain,
  `brain/references/scripts/agent-guards/`.

## Vérifier son travail

Lancer la vérification du projet (commandes dans la section « Vérifier son travail »
propre au projet) ; la CI la rejoue sur chaque PR. Chaque fonctionnalité arrive avec
ses tests, dans le même commit ; après un push, suivre la CI jusqu'au vert (`gh pr
checks --watch`). Un changement d'interface se vérifie aussi dans le navigateur, pas
seulement par les tests.

## Début et fin de session

Au début, avant de toucher au code :

1. `git branch --show-current` et `git worktree list` : savoir où l'on est.
2. Lire `PROGRESS.md`, puis `git log --oneline -10` et `gh pr list`.
3. Vérifier que le point de départ est sain (la vérification du projet, ou au moins
   que l'app démarre). Un échec déjà présent se signale avant de commencer : il ne se
   mélange pas au nouveau travail.
4. Un seul lot ou une seule fonctionnalité à la fois, pris dans la demande ou dans
   `PROGRESS.md`.

À la fin :

1. La vérification du projet au vert, sinon dire ce qui échoue.
2. Mettre à jour `PROGRESS.md` dans le même commit que le travail.

### `PROGRESS.md`

À la racine du dépôt, committé, une page au plus. Toujours ces rubriques, dans cet ordre :

- `## En cours` : une ligne par lot ou fonctionnalité ouverte, avec sa branche, sa PR et
  son état (`en dev`, `à tester`, `remarques en cours`, `corrigé, PR en attente de merge`).
- `## À faire` : les prochaines étapes, dans l'ordre.
- `## Fait récemment` : les 5 dernières livraisons, avec leur PR. Les plus anciennes
  sortent : l'historique complet est dans git.
- `## Bloquants et questions ouvertes`.

Une branche ne modifie que sa propre ligne dans « En cours » : plusieurs worktrees
travaillent en parallèle, et des lignes séparées évitent les conflits de merge. Pas de
numéro de version ici : il fait foi dans `package.json`.

## Processus longs

- Serveurs de dev, mocks, watchers : lancés en tâche de fond suivie par l'outil de
  l'agent, jamais avec `&` ni sortie redirigée vers un fichier temporaire.
- En fin de travail : les arrêter, ou dire lesquels tournent encore (commande,
  dossier, port).

## Conventions

- Interface et messages d'erreur en **français** ; code et commentaires en **anglais**.
- Interface : le travail de design et tout CSS ou JS de mouvement suivent la skill `design-interface-alpesia` (jetons de durée et de courbe, `prefers-reduced-motion`).
- Changements minimaux : ce qui est demandé, rien de plus. Pas de refactoring
  spontané, pas de fichier `.md` non demandé (sauf `PROGRESS.md`, voir « Début et fin
  de session »).
- Respecter le style du fichier (indentation, nommage, patterns).
- Commenter le **pourquoi** quand il n'est pas évident, jamais le quoi.
- Si une demande est ambiguë : poser la question plutôt que deviner.

## Secrets et données

- Secrets uniquement dans `.env`, jamais commités, jamais dans l'image Docker. Toute
  nouvelle variable va aussi dans `.env.example`, sans valeur.
- Documents du client (présentations, exports, briefs) : jamais dans git. Ce qui a été
  poussé une fois reste sur GitHub même après réécriture d'historique.
- Écritures vers un système tiers : dry-run par défaut ; le mode réel exige un double
  verrou (variable serveur + interrupteur admin). Ne jamais lancer une écriture réelle
  sans demande explicite.

## Production

Sur un projet déployé avec Docker Compose :

- Jamais `docker compose down -v` : le `-v` supprime la base et les sauvegardes.
- Les commandes sur le VPS passent par les services Compose (`docker compose run --rm
  migrate …`), jamais `npx`/`node` sur l'hôte (pas de `node_modules` sur l'hôte).
<!-- coding.md:end -->

## Sections propres au projet

### Interface, texte affiché et animation (obligatoire)

Toute modification visible d'Alpes OS (interface, texte affiché, animation), même petite,
suit [`docs/regles-interface.md`](docs/regles-interface.md) : lois de design, couche AlpesIA,
18 règles de micro-animation et contrôle avant de livrer. Ce fichier est lisible par
n'importe quel agent ; un agent Claude qui a la skill `design-interface-alpesia` la charge
en plus, mais la règle ne dépend pas d'elle.

Concrètement, pour chaque changement visible :

1. Lire `PRODUCT.md` et `docs/regles-interface.md` avant d'écrire.
2. Réutiliser les jetons de mouvement et les helpers déjà présents dans
   `public/index.html` (`stagger`, `leave`, `pulse`, `swapText`, `motionOverlay`).
3. Vérifier dans le navigateur (1440 px puis 390 px), contrastes WCAG AA,
   `prefers-reduced-motion`.
4. La description de la PR contient une section **« Design vérifié »** qui dit ce qui a
   été passé en revue (règles appliquées, animations ajoutées ou retirées, vérification
   navigateur faite ou non, et pourquoi). Une PR sans changement visible le dit en une
   ligne.

### Vérifier son travail

- `npm test` (tests `node --test` sur `lib/*.test.js`).
- Changement d'interface : lancer l'app (`npm start`) et vérifier dans le navigateur.
- Sur le Mac de Christophe, l'app tourne en service launchd : après un merge,
  `npm run restart` (ou lui rappeler de redémarrer l'app).

### Version

`package.json` fait foi, selon la règle commune : mineure pour un changement visible,
correctif pour une PR technique.

### Fusion

Alpes OS est un projet interne : l'agent merge lui-même ses PR sur `main` une fois les
tests verts (voir le bloc commun). Pas de `PROGRESS.md` dans ce dépôt pour l'instant :
l'état courant se lit dans `git log` et les PR ouvertes.
