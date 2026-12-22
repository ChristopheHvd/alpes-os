# AlpesOS

Command centre local bâti sur le cadre ARMS : Applications, Routines, Memory, Skills.
Une page, une adresse, qui montre le travail sans jamais devenir l'endroit où il est stocké.

![statut](https://img.shields.io/badge/statut-usage%20personnel-orange)

## Ce que la page affiche

Une barre du haut ouvre chaque onglet (`#projets`, `#finances`, `#linkedin`, `#second-brain`, `#outils`) ;
le bouton « Demander à l'assistant » (⌘K) ouvre l'assistant, le bouton Démo remplace les finances
affichées par un jeu fictif.

| Onglet | Contenu |
|------|---------|
| Aujourd'hui | Bande Finances (encaissé, à encaisser ce mois-ci, projection sur 3 mois), puis trois colonnes À faire / En cours / Fait : une carte par projet, tâches de la todo du second brain à cocher ou glisser, lancer un agent ou reporter (demain, semaine pro, un jour, une date). La revue horaire ferme une tâche faite et l'agent qui y travaillait. Ce qui a bougé tout seul est replié en bas |
| Projets | Les projets au long cours, avec leur prochaine étape éditable |
| Finances | Échéances lues dans le frontmatter de `brain/finance` (les cinq autour d'aujourd'hui, les plus récentes en haut, les encaissements de plus d'un mois masqués), graphique mensuel, devis cochés « comptés » dans la projection, résultat de la vérification quotidienne |
| LinkedIn | Le plan éditorial du mois : post du jour préparé chaque matin par Claude, retouche, publication directe sur le profil |
| Second brain | Le graphe force-directed : un nœud par note, une arête par lien markdown. Filtre par domaine et par texte, fiche de concept, champ « Interroger » |
| Outils | Les micro apps (une skill Claude Code lancée en mode headless) et les supports de formation |

La boîte mail et l'agenda ne s'affichent plus, mais l'assistant et le stand-up continuent de les lire.

## Installation

```bash
npm install
cp config/config.example.json config/config.json
cp config/branding.example.json config/branding.json
npm start                      # http://localhost:4545
```

Renseigner dans `config/config.json` le chemin du second brain et l'adresse de la boîte mail,
puis dans `config/branding.json` l'identité et les coordonnées bancaires qui
alimentent les documents générés. Ces deux fichiers ne sont jamais versionnés.

### Lancer depuis le dock (macOS)

```bash
npm run service:install        # une fois, depuis un terminal où `claude` marche
```

launchd démarre AlpesOS à l'ouverture de session et le relance s'il s'arrête. À chaque
démarrage, `scripts/service/start.sh` met d'abord le dépôt à jour : avance rapide sur
`origin/main`, `npm ci` si les dépendances ont changé (un `package-lock.json` réécrit en local est d'abord remis), contrôle de `server.js`. Un
échec remet la version précédente et le serveur démarre quand même ; le résultat est dans
`output/maj.json`, le journal dans `output/service.log`. Pas de mise à jour hors de `main`
ni avec des modifications locales non commitées.

Le PATH du terminal est copié dans l'agent launchd, qui ne lit pas le profil du shell :
relancer `npm run service:install` si `node` ou `claude` changent de place.

Pour l'icône : ouvrir http://localhost:4545 dans Chrome, menu ⋮ › Caster, enregistrer et
partager › Installer la page en tant qu'application, ou dans Safari, Fichier › Ajouter au Dock.

Réglages › Routines dit quels jours et à quelles heures les routines automatiques tournent
(passage du second brain, préparation LinkedIn, revue horaire, relais, prospection). Hors de
la plage, le serveur reste allumé et tout ce qu'on lance à la main marche. Réglages › Version
signale une nouvelle version sur GitHub et redémarre le service pour l'appliquer.

`npm run restart` redémarre le service (mise à jour comprise), `npm run service:status`
dit où il en est, `npm run service:uninstall` revient au lancement à la main.

### Santé des apps (GitHub Actions)

L'encart « Health Check Apps », en haut à droite d'Aujourd'hui, montre pour chaque app suivie le
dernier contrôle « Santé prod » terminé sur `main` : point vert s'il a réussi, rouge sinon, son heure,
et la ligne ouvre le log. Une étiquette orange signale l'absence de contrôle depuis plus de 26 h.
GitHub est relu au plus toutes les 5 minutes.

Liste des apps : `config/sante.json` (créé depuis `config/sante.example.json` au premier
démarrage, relu à chaque affichage, sans redémarrage). `workflow` accepte le nom affiché sur
GitHub (« Santé prod ») ou le fichier (`sante-prod.yml`) ; `branch` vaut `main` par défaut ;
`maxAgeHours` règle le seuil d'alerte.

```json
{ "maxAgeHours": 26, "apps": [
  { "name": "Signature", "repo": "ChristopheHvd/signature-app", "workflow": "Santé prod" },
  { "name": "Stratege Pharma", "repo": "ChristopheHvd/<repo>", "workflow": "Santé prod" }
] }
```

Accès : un jeton GitHub dédié, en lecture seule, distinct du `GH_TOKEN` de Claude Code. Sur
github.com › Settings › Developer settings › Personal access tokens › Fine-grained tokens ›
Generate new token : propriétaire ChristopheHvd, « Only select repositories » (les dépôts
suivis), permission de dépôt **Actions : Read-only** (Metadata : Read-only s'ajoute seul), rien
d'autre. Le déposer dans `credentials/github-sante.json` : `{ "token": "github_pat_…" }`
(`cp credentials/github-sante.example.json credentials/github-sante.json`). Pour suivre une
nouvelle app, ajouter son dépôt au jeton (Edit › Repository access), puis la ligne dans
`config/sante.json`.

### Boîte mail (Infomaniak)

Créer un jeton API dans le Manager Infomaniak (page « Jetons API ») avec le scope `mail`,
puis le déposer dans `credentials/infomaniak.json` : `{ "token": "…" }`
(`cp credentials/infomaniak.example.json credentials/infomaniak.json`). C'est un jeton
API personnel, pas un mot de passe d'application : ce dernier ne sert qu'à IMAP/SMTP.
`mail.mailbox` dans `config/config.json` dit quelle boîte lire (le jeton en voit
plusieurs). Lecture, tri et brouillons passent par l'API Mail d'Infomaniak.
L'envoi (`mail.send`, pour la prospection) exige une confirmation de l'appelant, reste
en texte brut sans pixel de suivi, plafonné à `mail.dailyCap` envois par jour (15 par
défaut), et refuse toute adresse qui a rebondi (`output/mail-sent.json`).

### Liens de partage kDrive

Pour un fichier trop lourd pour un mail (plus de 20 Mo), l'assistant crée un lien de partage
kDrive public valable 30 jours, après validation sur une carte. Le fichier doit être dans le
kDrive synchronisé (`drive` dans `config/config.json`). Il faut un jeton API Infomaniak avec le
scope `drive`, déposé dans `credentials/kdrive.json` : `{ "token": "…" }`
(`cp credentials/kdrive.example.json credentials/kdrive.json`). Sans ce fichier, le jeton de
`credentials/infomaniak.json` sert, s'il a aussi ce scope. `kdrive.driveId` (et `kdrive.rootId`,
5 par défaut, le dossier que la synchro reflète) dans `config/config.json` désignent le kDrive.

### Mails et agendas pour les agents

`node scripts/boite.js` donne à n'importe quel agent (Claude, Codex, un script) une
lecture de la boîte pro et de l'agenda pro, en appel direct à l'API Infomaniak,
sans serveur MCP : `comptes`, `mail recents`, `mail cherche <texte>`, `mail lire <fil>`, `agenda`, et
`mail brouillon` (enregistre un brouillon, n'envoie jamais, et refuse d'en ajouter un quand un autre
attend déjà pour ce destinataire, sauf `--nouveau` ; `--remplace <id>` le réécrit). Sortie JSON, aucun jeton affiché.

Jeton, premier trouvé : variables `INFOMANIAK_TOKEN` (scope `mail`) et
`INFOMANIAK_CALENDAR_TOKEN` (scope `workspace:calendar`, sinon `INFOMANIAK_TOKEN`), puis
`~/.config/alpesia/infomaniak.json` (`{ "token": "…", "calendarToken": "…" }`), puis
`credentials/` d'AlpesOS. Un seul jeton avec les deux scopes suffit.

L'agenda pro est aussi importé dans le Google perso sous le nom « AlpesIA » (rafraîchi
par Google avec quelques heures de retard).

### Google Calendar

Créer un client OAuth de type « Desktop app » dans Google Cloud Console, activer
l'API Calendar, puis déposer le fichier dans `credentials/client_secret.json`.
Le premier lancement propose un lien d'autorisation. Les jetons restent en local.

### LinkedIn

Le plan vit dans le second brain (`brain/references/plan-linkedin-AAAA-MM.md`, liste
`posts:` dans le frontmatter), les visuels dans le Drive (`<drive>/03.COMMUNICATION/LinkedIn/AAAA-MM/Jxx.*`).
Chaque matin dès `linkedin.prepareAt`, la skill `linkedin-post` prépare le post du jour
(texte, premier commentaire et, quand Claude sait le faire, le visuel). Un post raté fait
glisser tout le planning.

Publication par l'API officielle, sur le profil : créer une app sur
linkedin.com/developers (rattachée à une Page LinkedIn), ajouter les produits
« Sign In with LinkedIn using OpenID Connect » et « Share on LinkedIn », déclarer
l'URL de retour `http://localhost:<port>/auth/linkedin/callback`, puis déposer
`credentials/linkedin_client.json` :

```json
{ "client_id": "…", "client_secret": "…" }
```

(`redirect_uri` en plus si l'URL de retour passe par un rebond HTTPS.) `http://localhost`
est accepté par LinkedIn. Le premier commentaire ne passe pas par l'API (il faudrait le
produit Community Management, réservé aux partenaires) : il est copié dans le
presse-papiers après la publication. Le jeton dure
60 jours : la page LinkedIn affiche le compte à rebours et un bouton pour le renouveler.
`linkedin.version` suit les versions de l'API LinkedIn (AAAAMM) : à avancer avant que la
version en cours ne soit retirée, environ un an après sa sortie.

### Vérification quotidienne des finances

Chaque jour dès `financeCheck.at` (07:30 par défaut, dans `config/config.json`), un modèle
(`financeCheck.model`, Sonnet 5.5 par défaut, réglable dans Réglages) compare les échéances de
`brain/finance` avec les factures PDF rangées dans le kDrive (`drive`), les fiches clients, projets
et finance qui parlent d'argent, et les mails des 35 derniers jours sur les factures et paiements.
Il a Read, Glob et Grep sur le second brain et le kDrive, rien d'autre. Une correction sûre et
appuyée par les faits (nouvelle ligne dont le montant figure dans une note ou un mail, statut qui
avance, date, référence) est écrite aussitôt et part au curateur comme toute écriture d'AlpesOS ;
le reste (montant différent, statut qui recule, montant lu seulement dans un PDF) est listé
« à vérifier » sur l'onglet Finances. Le même bloc dit quelles sources n'ont pas pu être lues.
Une instance de test ne la lance qu'à la demande, sauf `ALPES_OS_FINANCE_AUTO=1`.

Elle remplit aussi `fin` (date de fin de la prestation : dernière séance, livraison, signature
pour un acompte) sur les échéances à encaisser qui n'ont pas encore de facture, d'après l'agenda
des 45 derniers et 60 prochains jours, les notes et les mails. Dès que `fin` est passée et que
l'échéance n'a pas de `ref`, la revue horaire propose « Préparer la facture : … », sans modèle
(`lib/facturation.js`) : un agent vérifie qu'aucune facture n'est déjà partie, la génère avec la
skill devis et prépare le brouillon de mail, sans jamais l'envoyer. La `ref` FAC renseignée éteint
la proposition ; ignorée, elle ne revient pas.

### Connexions (relais d'agents)

Onglet Outils › Connexions : les OS partenaires (SIMATIS OS d'abord) reliés par le relais
d'agents ([os-agents-relay](https://github.com/ChristopheHvd/os-agents-relay)). Leurs missions
arrivent dans les Propositions d'Aujourd'hui ou partent chez un agent délégué, selon le niveau
d'autonomie réglé pour chaque partenaire ; Christophe leur en confie aussi, et échange avec eux des
messages en Markdown. Un document de l'espace partagé cité dans une conversation (chemin, lien ou nom de
fichier) s'ouvre depuis Échanges. Le suivi commercial qu'un partenaire partage est gardé en copie dans
`output/crm/` (onglet CRM) ; ce que Christophe y change repart chez lui, et
seuls les faits marquants vont au curateur du second brain. Inscrire AlpesOS une fois, avec la clé
d'inscription du relais, puis redémarrer :

```bash
node scripts/relais-inscription.js /chemin/vers/cle-inscription   # écrit credentials/relais.json
```

Sans `credentials/relais.json`, la page Connexions l'indique et rien ne part vers le relais.

### Les skills

Le dashboard lance ses skills en headless : `devis`, `formation`, `standup`, `linkedin-post`.
Elles ne sont pas dans ce dépôt, parce qu'elles citent des clients, des montants et
des chemins locaux. Elles vivent dans un dépôt privé et sont exposées à Claude Code
par symlink :

```bash
ln -s /chemin/vers/prive/skills/alpes-os/devis ~/.claude/skills/devis
```

Sans elles, l'interface fonctionne, mais les boutons des micro apps échouent.

## Ce qui reste local

`credentials/`, `output/` et les deux fichiers de configuration ne sont pas versionnés.
`output/` contient l'historique des exécutions, les fichiers produits et les décisions
de tri du courrier.

## Structure

```
server.js            API Express, une route par couche
lib/brain.js         indexe le second brain en graphe
lib/mail.js          boîte mail Infomaniak : lecture, brouillons, envoi plafonné
lib/mailsend.js      registre d'envoi : plafond du jour, rebonds
lib/google.js        OAuth Google, pour l'agenda
lib/mailfilter.js    tri du courrier sur en-têtes et expéditeur
lib/mailstate.js     décisions de tri persistées
lib/calendar.js      événements à venir
lib/todo.js          lecture et écriture de la todo markdown
lib/projects.js      projets au long cours
lib/runs.js          exécutions headless et leur historique
lib/routines.js      plage horaire des routines automatiques
lib/maj.js           mise à jour au démarrage, avec retour à la version précédente
scripts/boite.js     lecture seule mails et agenda pro (API Infomaniak) pour les agents
scripts/service.js   service launchd : installation, redémarrage, état
lib/partenaires.js   connexions aux OS partenaires : missions, messages et suivi commercial par le relais d'agents
lib/suivi.js         copie du suivi commercial d'un partenaire (profil crm/1) et ses modifications
public/index.html    toute l'interface, sans framework
templates/           gabarit A4 des documents générés
```
