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

## Suite : passage au contrat v3 (sans relais) — prêt, en attente du site

Tout est dans `migration/plume-pixel-v3/`. Il a été vérifié sur une copie du jeu avec le kit 0.2.0 : `tsc` passe,
208 tests du jeu passent, plus 5 nouveaux tests v3 (`tests/orbite-v3.test.ts`).

- `src/orbite.ts` et `src/nuage.ts`, mêmes exports qu'aujourd'hui :
  - **Nouveau lien :** en v3, directement avec orbitestudio.com (PKCE, jeton d'appareil). Les droits se lisent dans
    `produits.includes('plume:complet')`, et les sauvegardes passent en `Bearer`, sans relais.
  - **Appareil relié en v1 :** au démarrage, `passerEnV3()` demande au serveur du jeu un jeton v3 pour la même
    partie. Le parent n'a rien à faire. Si la partie a été déliée, le lien est oublié et l'achat retiré. Si le site ne
    répond pas, le lien v1 reste en place et continue de passer par le relais.
- `serveur.patch` (`git apply`) : route `POST /api/orbite/v3 { compte, joueur, lien }` dans `server/index.mjs` et
  `jetonV3()` dans `server/orbite.mjs`. Elle exige un jeton de lien HMAC valable, sans « ancien mode » : connaître
  le compte et l'appareil ne suffit pas. Elle appelle `POST /api/v1/appareils/jeton` du site avec le secret du jeu.
- **À faire sur le site :** `POST /api/v1/appareils/jeton` (Bearer du secret du jeu, `{compte, joueur, nom}` →
  `{compte, email, jeton}`, `404` si la partie est déliée), demandée à la session du site.
- **Ordre :**
  1. le site v3 en ligne, avec cette route ;
  2. publier le kit 0.2.0 ;
  3. dans Plume, `npm install` de l'adresse 0.2.0, puis copier les fichiers et appliquer `serveur.patch` ;
  4. tester en préprod un appareil v1 existant et un nouveau lien ;
  5. quelques semaines plus tard, une fois les appareils passés, retirer le relais v1.

## Pour les jeux suivants

- **`stockage` :** remplacer l'import de `./stockage` par `orbite-kit/stockage`, puis supprimer `src/stockage.ts`.
  Mêmes méthodes, rien d'autre à changer.
- **`compte` dans les autres jeux :** directement en v3 (`compte-v3`), sans passer par le relais v1. Les crédits
  (packs de pièces d'Écluse et de Tuileau) restent à porter en v3.
- **`sauvegarde` dans un jeu à une seule partie :** un emplacement `principal`. `adopter` écrit la partie en ligne et
  renvoie `repris`. `supprimer` renvoie `false`.
- **`hasard` :** `src/core/rng.ts` → `orbite-kit/hasard`. Mêmes noms (`graineDe`, `hasard`, `entier`, `melanger`) et
  mêmes suites : niveaux générés et défis du jour inchangés. Foodiedrawl (`makeRng`) et Guinguelune (état dans la
  sauvegarde) gardent leur version.
- **`qualite` :** `creerQualite({ prefixe: '<jeu>' })` reprend les clés `<jeu>.qualiteMesuree` et `<jeu>.qualiteChoisie`.
  Corsaven garde la sienne (plancher et signature propres).
- **`haptique` :** les moments du jeu deviennent `motifs` ; `setHaptique(v)` → `haptique.regler(v)`.
- **`natif`, `achats` :** catalogue `PRODUITS` du jeu passé à `creerBoutique` ; `avantage('sansPub')` remplace la
  fonction du jeu. Le plugin natif `AchatsPlay` et `server/achats.mjs` restent dans le jeu.
- **`mesure` :** les événements propres au jeu passent par `mesure.evenement(nom, props)`.
- **`pub` :** supprimer `src/pub/`, importer `orbite-kit/pub`, ajouter `env: import.meta.env`.
- **`serveur` :** `server/achats.mjs` → `orbite-kit/serveur`. Tuileau et Enluminure : `creerVerificateur` a les mêmes
  options et rend les mêmes réponses (leurs tests serveur passent tels quels sur le kit) ; `_oublierJeton()` devient
  `verifier.oublierJeton()`. Écluse, Interligne et Plume ont l'ancienne version (`verifierEtConfirmer`) : deux réponses
  changent, à vérifier avec leur client avant de migrer. Un jeton inconnu de Google répond 200 `{ ok: false }` (au lieu
  de 404), et une confirmation refusée par Google laisse l'achat valable (au lieu de 502) : Google la retente, et
  l'application aussi.
- **0.5.0 (compatible 0.4.0) : plus aucune copie locale à garder.** Ajouts demandés par les migrations de Teinte et
  Tonnelle : `pub.bilan()`, `boutique.tarif()` et `estModeTest(…, { parDefautEnDev })`, mesure générique
  (`etape(type, id, etat)` pour niveaux, chapitres, défis… ; `champs`, `dureeAuto`, `hier`, `reprendre`), `ancienneCleCoupee`, `attendreReferrer: false`, `portail`, `brancherErreurs`. Ce fichier est
  maintenant dans le paquet : `node_modules/orbite-kit/MIGRATION.md`.
  Teinte : `new Mesure({ jeu: 'teinte', reprendre: { niveaux: 'niveau' }, hier: { niveau: 'niveaux_hier' }, … })`, puis
  `etape('niveau', numero, 'debut')` et `etape('niveau', numero, 'fin', { duree_s })` : mêmes événements qu'avant.
  Tonnelle : `dureeAuto: 'duree_mur_s'`, `ancienneCleCoupee: 'tonnelle.mesureCoupee'`, `attendreReferrer: false`.
- **0.6.0 (compatible 0.5.0)**, demandes de la migration de Mosaïste. `src/natif/referrer.ts` → `lireInstallReferrer` ;
  `src/natif/avis.ts` (`noteOpportune`, `compterSessionNote`, `proposerNote`) → `creerAvis(…).compterSession()` et
  `.proposer()`, même clé `orbite.note` ; `src/natif/mise-a-jour.ts` → `creerMiseAJour(…).verifier()`, même clé
  `orbite.maj.refus` et mêmes événements. Type `Adaptateur` exporté par `orbite-kit/pub`. Sous vitest,
  `detecterPlateforme` voit le développement sans qu'on lui passe `dev`.

