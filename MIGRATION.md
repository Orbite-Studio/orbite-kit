# Migration de Plume & Pixel vers orbite-kit 0.1.0 (compte + sauvegarde)

Premier jeu à adopter le kit. Les fichiers prêts à poser sont dans `migration/plume-pixel/src/`. Ils gardent les
mêmes exports qu'aujourd'hui, donc le reste du jeu (`main.ts`, `screens/parents.ts`, `profils.ts`, `store.ts`) ne
change pas.

## Déjà vérifié (30/12/2026, sur une copie du jeu)

- Le paquet a été installé depuis son `.tgz`, comme le fera le jeu.
- `src/orbite.ts` et `src/nuage.ts` ont été remplacés par les versions du kit.
- `tsc --noEmit` passe.
- **Tests du jeu : 207 réussis, inchangés**, dont `nuage.test.ts` (5 scénarios à deux appareils), `orbite-lien.test.ts`
  et `edition-signee.test.ts`. Les 2 échecs sont les mêmes qu'avant le remplacement et viennent de la copie : le
  dossier `android/` manquait, et `securite.test.ts` a perdu une connexion locale.
- `vite build` passe ; le kit est intégré au JavaScript du jeu.

## Étapes

1. **Publier le kit** (une fois) : créer le dépôt public `Orbite-Studio/orbite-kit`, y pousser `outils/orbite-kit`,
   puis lancer `npm run publier`.
2. Dans le dépôt du jeu :
   ```bash
   npm install https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.1.0/orbite-kit-0.1.0.tgz
   ```
3. Copier `migration/plume-pixel/src/orbite.ts` et `nuage.ts` par-dessus `src/orbite.ts` et `src/nuage.ts`. Garder
   `src/nuage-fusion.ts` : la fusion reste propre au jeu.
4. `npm test`, `npm run build`, puis un essai à la main sur le site de préproduction : relier, jouer sur deux
   appareils, délier.
5. Rien à changer dans le Dockerfile : le kit est intégré au build web par Vite. Le serveur (`server/orbite.mjs`,
   routes `/api/orbite/*`) ne change pas.

## Ce qui ne change pas

- **Clés de stockage :** `plume-et-pixel:orbite`, `plume-et-pixel:appareil`, `plume-et-pixel:orbite-etat`
  (sessionStorage) et `plume-et-pixel:nuage`. Les appareils déjà reliés le restent, et leur suivi de sauvegarde est
  repris.
- **Routes de l'API du jeu et corps des requêtes :** `/api/orbite/relier`, `/droits`, `/delier` et
  `/api/orbite/sauvegardes[/ecrire|/supprimer]`, avec `compte`, `joueur` et `lien` dans le corps. Les documents en
  ligne restent `{ format: 1, partie }`.
- **Adresse de rattachement :** `https://orbitestudio.com/compte/lier/?jeu=plume&etat=…&retour=…/?orbite=retour`.
- **Messages au parent et règles de déblocage** (`debloquer('orbite')`, `retirerAchatOrbite()`) : ils restent dans
  `src/orbite.ts`.
- **Règles de synchro :** délai de 4 s, envoi à la mise en arrière-plan et au retour du réseau, fusion d'un même
  prénom, refus de supprimer le dernier profil, 3 essais en cas de conflit, `Changements { actif, profils }`.

## Différences (voulues, sans effet en usage normal)

- **Stockage refusé ou plein pendant un rattachement :** une écriture refusée du lien ou de l'identifiant d'appareil
  ne lève plus d'exception. Avant, `reprendreOrbite()` pouvait échouer après un `/relier` réussi ; maintenant,
  l'appareil reste simplement non relié.
- **Lien illisible :** un lien rangé sans `compte` (texte altéré) compte comme « non relié », au lieu d'être renvoyé
  tel quel.
- **Délier :** l'appel `/delier` part juste avant l'effacement du suivi et le retrait de l'achat, au lieu de juste
  après. L'état final est le même.

## Suite : passage au contrat v3 (sans relais)

Le compte Orbite passe à un contrat v3 : le jeu parle directement à orbitestudio.com, sans serveur relais. Le module
`orbite-kit/compte-v3` (0.2.0) suit le contrat final (commit 1e849ca du site). Il a été vérifié de bout en bout
contre l'API du site à ce commit, avec une base en mémoire : PKCE, droits, crédits, sauvegardes à deux appareils
avec conflit, suppression, déliaison, jeton refusé. Pour Plume :
- `src/orbite.ts` passe de `creerCompte` à `compteOrbite` ; `verifierDroits` lit `produits.includes('plume:complet')` ;
- `src/nuage.ts` passe de `compte` à `transport: compte.sauvegardes` ; le reste ne change pas ;
- les messages de `reprendreOrbite` lisent `message` quand le site en donne un (limite d'appareils), sinon le texte
  habituel ;
- **Appareils déjà reliés en v1 :** le relais actuel reste en place. Il faut encore trancher comment ils obtiennent
  leur jeton v3 : par un échange côté serveur avec le secret du jeu, ou en reliant l'appareil de nouveau.

## Pour les jeux suivants

- **`stockage` :** remplacer l'import de `./stockage` par `orbite-kit/stockage`, puis supprimer `src/stockage.ts`.
  Mêmes méthodes, rien d'autre à changer.
- **`compte` dans les autres jeux :** directement en v3 (`compte-v3`), sans passer par le relais v1. Les crédits
  (packs de pièces d'Écluse et de Tuileau) restent à porter en v3.
- **`sauvegarde` dans un jeu à une seule partie :** un emplacement `principal`. `adopter` écrit la partie en ligne et
  renvoie `repris`. `supprimer` renvoie `false`.
