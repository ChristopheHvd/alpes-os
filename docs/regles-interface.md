# Règles d'interface et de mouvement

Règles applicables à toute modification visible d'Alpes OS (interface, texte affiché,
animation), quel que soit l'agent (Claude Code, Codex, Cursor...) ou la personne qui code.
`AGENTS.md` rend leur passage obligatoire.

Ce fichier reprend en clair la skill Claude `design-interface-alpesia` (source :
`skills/design-interface-alpesia/SKILL.md` dans le dépôt second-brain, synchro du
2026-12-07), sans ses parties propres à Claude (commandes `/impeccable`, scripts du plugin).
Un agent Claude qui a la skill la charge en plus ; un autre agent applique ce fichier seul.
Quand la skill change, ce fichier se resynchronise dans la même PR que le changement qui
en a besoin.

Ordre de priorité : `PRODUCT.md` (le produit, son thème Papier, son accent
orange `#c4501d`, son logo) > « Couche AlpesIA » > « Lois de design » > « Micro-animations »
pour les valeurs de mouvement.

## Lois de design

> Extrait de la skill `impeccable` 3.0.5 de Paul Bakaus (Apache 2.0), gardé en anglais.

### Color

- Use OKLCH. Reduce chroma as lightness approaches 0 or 100 — high chroma at extremes looks garish.
- Never use `#000` or `#fff`. Tint every neutral toward the brand hue (chroma 0.005–0.01 is enough).
- Pick a **color strategy** before picking colors. Four steps on the commitment axis:
  - **Restrained** — tinted neutrals + one accent ≤10%. Product default; brand minimalism.
  - **Committed** — one saturated color carries 30–60% of the surface. Brand default for identity-driven pages.
  - **Full palette** — 3–4 named roles, each used deliberately. Brand campaigns; product data viz.
  - **Drenched** — the surface IS the color. Brand heroes, campaign pages.
- The "one accent ≤10%" rule is Restrained only. Committed / Full palette / Drenched exceed it on purpose. Don't collapse every design to Restrained by reflex.

### Theme

Dark vs. light is never a default. **Alpes OS: the theme is fixed by `PRODUCT.md` and `public/index.html` (« Papier »).** Not dark "because tools look cool dark." Not light "to be safe."

Before choosing, write one sentence of physical scene: who uses this, where, under what ambient light, in what mood. If the sentence doesn't force the answer, it's not concrete enough — add detail until it does.

"Observability dashboard" does not force an answer. "SRE glancing at incident severity on a 27-inch monitor at 2am in a dim room" does. Run the sentence, not the category.

### Typography

- Cap body line length at 65–75ch.
- Hierarchy through scale + weight contrast (≥1.25 ratio between steps). Avoid flat scales.

### Layout

- Vary spacing for rhythm. Same padding everywhere is monotony.
- Cards are the lazy answer. Use them only when they're truly the best affordance. Nested cards are always wrong.
- Don't wrap everything in a container. Most things don't need one.

### Motion

- Don't animate CSS layout properties.
- Ease out with exponential curves (ease-out-quart / quint / expo). No bounce, no elastic.
- **AlpesIA: apply the « Micro-animations » section below before writing any motion.** Its 18 rules and tokens are the house defaults (elastic only at drag limits, its rule 17).

### Absolute bans

Match-and-refuse. If you're about to write any of these, rewrite the element with different structure.

- **Side-stripe borders.** `border-left` or `border-right` greater than 1px as a colored accent on cards, list items, callouts, or alerts. Never intentional. Rewrite with full borders, background tints, leading numbers/icons, or nothing.
- **Gradient text.** `background-clip: text` combined with a gradient background. Decorative, never meaningful. Use a single solid color. Emphasis via weight or size.
- **Glassmorphism as default.** Blurs and glass cards used decoratively. Rare and purposeful, or nothing.
- **The hero-metric template.** Big number, small label, supporting stats, gradient accent. SaaS cliché.
- **Identical card grids.** Same-sized cards with icon + heading + text, repeated endlessly.
- **Modal as first thought.** Modals are usually laziness. Exhaust inline / progressive alternatives first.

### Copy

- Every word earns its place. No restated headings, no intros that repeat the title.
- **No em dashes.** Use commas, colons, semicolons, periods, or parentheses. Also not `--`.

### The AI slop test

If someone could look at this interface and say "AI made that" without doubt, it's failed. Cross-register failures are the absolute bans above. Register-specific failures live in each reference.

**Category-reflex check.** Run at two altitudes — the second one catches what the first one misses.

- **First-order:** if someone could guess the theme + palette from the category alone — "observability → dark blue", "healthcare → white + teal", "finance → navy + gold", "crypto → neon on black" — it's the first training-data reflex. Rework the scene sentence and color strategy until the answer isn't obvious from the domain.
- **Second-order:** if someone could guess the aesthetic family from category-plus-anti-references — "AI workflow tool that's not SaaS-cream → editorial-typographic", "fintech that's not navy-and-gold → terminal-native dark mode" — it's the trap one tier deeper. The first reflex was avoided; the second wasn't. Rework until both answers are not obvious. The brand register's reflex-reject aesthetic lanes list catches the currently-saturated families.


## Couche AlpesIA (prime sur les lois de design)

### Avant de dessiner

- `PRODUCT.md` fait foi : utilisateurs, ton, anti-références, principes, thème
  « Papier » (le seul en place dans `public/index.html`), accent orange `#c4501d`, logo de l'en-tête
  (montagnes noires, pic orange).
- Les jetons de mouvement (`--ease-out`, `--t-in`...) et les helpers `stagger`, `leave`,
  `pulse`, `swapText`, `motionOverlay` existent déjà dans `public/index.html` : les
  réutiliser plutôt que d'en créer d'autres.
- Marque AlpesIA (hors Alpes OS : site, page, PDF) : la marque s'écrit **AlpesIA**, orange
  réservé aux boutons d'action, aucun dégradé, aucune police à chasse fixe.

### Texte

- Interface en français, avec les mots du métier, jamais ceux de la technique (API,
  webhook, pipeline, agent IA, score de confiance).
- Chaque mot affiché aide à agir ou à décider, sinon il disparaît : pas de consigne
  évidente, pas d'outil qui parle de lui-même, pas de compteur en titre, pas de formule
  d'accueil.
- Mêmes boutons, mêmes libellés pour chaque décision, toujours à la même place.
- Pas de tiret cadratin, pas de « pas X, mais Y », pas de deux-points de révélation.

### Mouvement

- Dès qu'on écrit du CSS ou du JS d'interface : section « Micro-animations » ci-dessous
  (jetons, 18 règles, recettes vanilla, contrôle avant livraison).

### Vérifier

- Ouvrir le résultat dans un navigateur, dans chaque thème en place, à 1440 px puis 390 px,
  avant de le montrer, et vérifier les contrastes WCAG AA.
- Passer la liste « Contrôle avant de livrer » en fin de fichier.

## Micro-animations

Une animation sert à dire d'où vient un élément, où il va et si l'action a marché. Si elle ne
dit rien de tout ça, on ne la met pas. Les valeurs ci-dessous sont des valeurs par défaut :
on s'en écarte seulement avec une raison.

Source : reel de @matteocourquin (« Personne ne sait ça », novembre 2026), règles traduites en
CSS et JS vanilla. Compatible avec `impeccable` (pas de rebond sur les transitions,
pas d'animation de propriétés de mise en page).

### Jetons à poser une fois par projet

```css
:root {
  --ease-out: cubic-bezier(.22, 1, .36, 1);      /* entrées */
  --ease-in: cubic-bezier(.55, 0, 1, .45);       /* sorties */
  --ease-in-out: cubic-bezier(.65, 0, .35, 1);   /* ce qui se déplace sur l'écran */
  --t-press: 100ms;
  --t-menu: 180ms;       /* menus, popovers : 150-250 ms */
  --t-in: 220ms;         /* panneaux, toasts */
  --t-in-lg: 300ms;      /* modales, grandes révélations */
  --t-out: 176ms;        /* = 0,8 x --t-in */
  --t-out-lg: 240ms;     /* = 0,8 x --t-in-lg */
  --stagger: 30ms;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
    transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
```

Avec Framer Motion (React), mêmes valeurs : `ease: [.22, 1, .36, 1]`, `duration: .22`, et
`layoutId` pour la règle 18.

### Les 18 règles

#### Entrer et sortir

1. **Ease-out pour les entrées.** Tout ce qui apparaît décélère : `var(--ease-out)`. Jamais
   `ease` ni `linear` (sauf spinner).
2. **Menus déroulants et popovers en 150-250 ms.** `var(--t-menu)` = 180 ms. Au-delà,
   l'outil paraît lent ; en dessous de 100 ms, l'œil ne voit pas d'où vient le menu.
3. **Listes en cascade, 30 ms d'écart.** Chaque ligne entre avec `animation-delay:
   calc(var(--i) * var(--stagger))`. Plafonner à 10 lignes (300 ms au total), les suivantes
   arrivent avec la dixième. Seulement au premier affichage : jamais quand une liste se
   rafraîchit toute seule ou après une action.
9. **Popovers depuis 0,95.** Entrée : `opacity 0 → 1` et `scale(.95) → scale(1)`. Jamais
   depuis 0 : un élément qui grandit de rien fait gadget.
10. **Entrer depuis le déclencheur.** `transform-origin` posé sur le bouton qui ouvre (menu
    sous un bouton : `top left` ou `top right` ; panneau latéral : il glisse depuis son bord).
    Pour un élément posé ailleurs, calculer l'origine depuis `getBoundingClientRect()` du
    déclencheur.
11. **Sortir vers le déclencheur.** Même `transform-origin` à la fermeture, le mouvement
    inverse : l'utilisateur voit où l'élément est rangé.
13. **Sorties 20 % plus courtes que les entrées.** `--t-out` = 0,8 × `--t-in`, courbe
    `var(--ease-in)`. On attend ce qui arrive, pas ce qui part.
15. **Du poids aux révélations.** Plus l'élément est grand, plus il met de temps et moins il
    bouge : toast 220 ms et 8 px, modale 300 ms, `scale(.97)` et 12 px, page entière 300 ms en
    fondu seul. Un grand bloc qui glisse de 40 px donne le mal de mer.

#### Répondre à l'action

4. **Boutons à 0,97 à l'appui.** `.btn:active { transform: scale(.97); }` avec
   `transition: transform var(--t-press) var(--ease-out)`. Sur tout ce qui se clique : boutons,
   onglets, cartes cliquables, interrupteurs.
7. **Pulsation de réussite.** Quand une action réussit (enregistré, envoyé, copié), un battement
   unique : `scale(1) → 1.04 → 1` en 300 ms, ou un anneau `box-shadow` qui s'élargit et
   s'efface. Une seule fois, jamais en boucle (la boucle est réservée à « en cours »).
16. **Changer d'icône par fondu et flou.** Icône qui part : `opacity 1 → 0`,
    `filter: blur(0 → 4px)`, `scale(1 → .8)` ; celle qui arrive fait l'inverse, en même temps,
    150-200 ms. Pour copier → coché, lecture → pause, menu → croix.

#### Bouger

5. **Étirer de 12 % ce qui bouge vite.** Pendant un déplacement rapide (pastille
   d'interrupteur, indicateur d'onglet qui saute loin), étirer l'élément dans l'axe du
   mouvement jusqu'à `scaleX(1.12)` à mi-course, puis revenir à 1. Au-delà de 12 %, ça devient
   cartoon. Jamais sur du texte.
6. **Mouvements en courbe.** Un élément qui traverse l'écran en diagonale suit un arc :
   animer `translateX` et `translateY` avec deux courbes différentes (x en `--ease-in-out`,
   y en `--ease-out`), ou `offset-path`. Une ligne droite en diagonale fait robot.
8. **Ease-in-out pour ce qui se déplace.** Un élément déjà visible qui change de place
   (indicateur d'onglet, carte réordonnée, glissière) accélère puis freine :
   `var(--ease-in-out)`, 200-300 ms.
12. **Pas de ressort pour les transitions.** Ouvertures, fermetures, changements de page :
    aucune courbe qui dépasse (`cubic-bezier` avec une valeur > 1 en y, `spring`, `bounce`).
    Le ressort est réservé à la manipulation directe (règle 17).
17. **Élastique aux limites.** Quand on tire un élément (glisser-déposer, panneau, carrousel)
    au-delà de sa limite, il suit avec résistance (déplacement × 0,3, plafonné à 40 px) puis
    revient en 300 ms `var(--ease-out)` au relâchement. C'est le seul endroit où un retour
    élastique est permis.

#### Changer d'état

14. **Ancien et nouvel état mêlés.** Remplacer un contenu par un autre (onglet, page,
    compteur, texte de bouton) en fondu enchaîné : l'ancien sort pendant que le nouveau entre,
    sur la même durée. Jamais un blanc entre les deux. En vanilla :
    `document.startViewTransition(() => update())` quand il existe, sinon mise à jour directe.
18. **Même élément, pas un remplaçant.** Quand un objet change de forme ou de place (carte
    qui s'ouvre en détail, indicateur d'onglet, ligne qui passe d'une colonne à l'autre), c'est
    le même objet qui se transforme : technique FLIP (mesurer avant, mesurer après, animer
    l'écart en `transform`) ou `view-transition-name` partagé. Avec Framer Motion : même
    `layoutId`.

### Recettes vanilla

```js
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// 3 - cascade, une seule fois par conteneur
function stagger(list) {
  if (reduce || list.dataset.staggered) return;
  list.dataset.staggered = '1';
  [...list.children].forEach((el, i) => el.animate(
    [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 220, delay: Math.min(i, 9) * 30, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
}

// 13 - sortie avant retrait du DOM
function leave(el, kf = [{ opacity: 1 }, { opacity: 0, transform: 'translateY(4px) scale(.98)' }]) {
  if (reduce) return el.remove();
  el.animate(kf, { duration: 176, easing: 'cubic-bezier(.55,0,1,.45)', fill: 'forwards' })
    .finished.then(() => el.remove());
}

// 7 - pulsation de réussite
const pulse = el => reduce || el.animate(
  [{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }],
  { duration: 300, easing: 'cubic-bezier(.65,0,.35,1)' });

// 18 - FLIP : même élément, nouvelle place
function flip(el, mutate) {
  const a = el.getBoundingClientRect(); mutate(); const b = el.getBoundingClientRect();
  if (reduce) return;
  el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})` },
              { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.65,0,.35,1)' });
}
```

### Contrôle avant de livrer

- Chaque animation répond à « d'où ça vient, où ça va, est-ce que ça a marché ». Sinon, on la
  retire.
- Rien n'anime `width`, `height`, `top`, `left` ou `margin` : seulement `transform`,
  `opacity`, `filter`, `clip-path`.
- Rien ne se rejoue quand l'interface se rafraîchit toute seule (polling, re-rendu).
- `prefers-reduced-motion` coupe le mouvement ; les spinners et barres de progression
  restent lisibles.
- Aucune animation de retour d'action au-dessus de 300 ms.
- Vérifier dans le navigateur, pas seulement dans le code.
