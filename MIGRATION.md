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

## 0.5.0 → 0.6.0

Compatible : rien à changer pour un jeu déjà sur 0.5.0, mêmes noms, mêmes clés, mêmes événements. Les nouveautés sont
en option ; voici ce que chaque jeu peut retirer de son code.

1. Mettre à jour la dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.6.0/orbite-kit-0.6.0.tgz"`.
2. **Plugins natifs** : remplacer les enveloppes faites à la main (`.then(m => ({ requestReview: () => m.InAppReview.requestReview() }))`)
   par `charger: pluginDe(() => import('@capacitor-community/in-app-review'), 'InAppReview')`, ou passer le plugin
   directement (`charger: () => registerPlugin('X')`). Un plugin Capacitor rendu dans une promesse bloquait l'attente :
   le kit lève maintenant une erreur claire au bout de 10 s au lieu d'attendre sans fin.
3. **`src/natif/avis.ts`** (`noteOpportune`, `compterSessionNote`, `proposerNote`) → `creerAvis(…)` puis
   `avis.compterSession()` au démarrage et `avis.proposer(version, mesurer, props)` après une réussite. Même clé
   `orbite.note`, même événement `note_demandee`. Règles réglables : `regles: { sessionsMin, joursMin, ecartJours }`.
4. **`src/natif/mise-a-jour.ts`** → `creerMiseAJour({ charger, textes, version, mesurer, calme }).verifier()`. Même clé
   `orbite.maj.refus`, mêmes événements `maj_proposee` et `maj_acceptee`.
5. **`src/natif/referrer.ts`** → `mesure.attendreReferrer(() => lireInstallReferrer({ charger: () => registerPlugin('InstallReferrer') }))`.
6. **Mesure** : retirer les filtres faits dans `envoyer` :
   - `parties_hier` retiré à la main → `partiesHier: false` ;
   - `<type>: id` retiré à la main → `champEtape: false` ;
   - `<type>_du_jour` et `partie_du_jour` retirés des fins → `duJourALaFin: false` ;
   - coupure en build local → automatique, ou `active: false` ;
   - TWA (Écluse, Orbitum, ancienne Frontière) : envoyée en `android` d'elle-même, ou `plateforme: 'android'`.
   Les champs inconnus de l'état (Frontière : `tuto`) sont gardés.
   Avec `reprendre`, l'ancien champ est de nouveau écrit, donc un retour en arrière du jeu garde ses compteurs. Une
   étape finie après un rechargement envoie sa durée, avec `reprise: true`.
7. **Sauvegarde à un seul emplacement** (Teinte, Cartolette) : `emplacements: emplacementUnique({ lire, ecrire, vide, adopter })`
   au lieu d'un `connu` fait à la main. Ou bien `adopterHorsSuivi: true` sur ses `Emplacements`.
8. **Achats** : pour retrouver le déblocage immédiat quand le serveur du jeu est injoignable (Interligne), ajouter
   `provisoireSiInjoignable: true` à `creerBoutique`.
   Un jeu qui ajoute `verifier` pour la première fois (Cartolette) : `confiancePossedes: true` garde l'achat d'un joueur
   hors ligne au premier lancement, au lieu de pré-remplir `<prefixe>.achats.verifies` à la main.
9. **Serveur, liaison au compte** (Cogito, Frontière, Reelix, Interligne, Enluminure…) : `server/orbite.mjs` ou
   `licences.mjs` → `creerLiaison({ jeu, nom })` de `orbite-kit/serveur/compte`. Les routes du jeu restent les siennes :
   elles appellent `lier`, `connexion`, `droits`, `credits`, `confirmerCredits`, `delier` et `jetonV3` (passage v2 → v3).
   Les jetons de lien sont identiques pour le même secret. Les formes de réponse (`complet`, `actif`…) restent celles du
   jeu.
10. **Compte v3** : `import type { Lieu } from 'orbite-kit/compte-v3'` (plus besoin de `orbite-kit/compte`).
11. **Pub** : `import type { Adaptateur } from 'orbite-kit/pub'` au lieu de
    `Awaited<ReturnType<NonNullable<OptionsPub['fabrique']>>>`. Sous vitest, plus besoin de passer `dev` à
    `detecterPlateforme`.
12. **Compte v3, un seul compte de jeu sur plusieurs appareils** (Écluse, Tuileau, Cogito) : `appareil: () => idDePartie`
    dans `compteOrbite`. orbitestudio.com reconnaît une partie déjà reliée sous cet identifiant : un deuxième appareil
    ne prend pas de place de plus (vérifié dans `attachPlayer` du site).
13. **Mesure, parties :** `partieFin` sans `partieDebut` (ou deux fois de suite) n'envoie plus rien. Garder l'ancien
    comportement : `finSansDebut: true`. Les compteurs de parties ne gardent plus que 14 jours.
14. **Qualité :** `autoGardeMesure: true` pour que revenir à « auto » garde la qualité retenue par la mesure.
15. **CSP :** un jeu qui appelle orbitestudio.com en v3 (compte, sauvegarde, droits) doit avoir `https://orbitestudio.com`
    dans le `connect-src` de sa Content-Security-Policy (en-têtes nginx, `<meta http-equiv>`), sinon tout échoue
    « hors ligne ».
16. **Docker :** un serveur qui importe `orbite-kit/serveur` ou `orbite-kit/serveur/compte` doit installer ou copier
    `node_modules/orbite-kit` dans son image (par exemple `COPY package*.json ./` puis `RUN npm ci --omit=dev`, avec
    orbite-kit dans `dependencies` et non `devDependencies`).
17. **Hasard** : `melanger` mélange toujours la liste elle-même (suites inchangées). `copieMelangee` laisse l'original.

**Corrigé par l'audit (rien à faire dans les jeux, sinon une vérification) :**
- **achats :** un 400 `{ ok: false }` du serveur du jeu (jeton mal formé, produit inconnu) compte comme un refus, plus
  comme une panne. Un achat fait pendant la restauration du démarrage n'est plus retiré.
- **sauvegarde :**
  - une suppression faite ici est refusée si un autre appareil a joué l'emplacement depuis : la partie revient ici ;
  - une version en ligne illisible ici (format plus récent) n'est plus écrasée lors d'un conflit ;
  - un seul emplacement effacé ailleurs : la partie d'un appareil fraîchement relié est remise en ligne ;
  - `oublier()` pendant une synchro l'arrête sans rien réécrire.
- **pub :**
  - une pub qui démarre après son délai maximum ne laisse plus le jeu en pause ;
  - une valeur non numérique dans `ajustements` est ignorée ;
  - une régie qui ne finit pas son initialisation laisse le jeu partir sans pub au bout de 15 s (`delaiInitMs` ;
    pas de limite pour AdMob, dont le formulaire de consentement attend le joueur).
- **qualite :** un appareil sous 10 images/s baisse enfin la qualité.
- **natif :** `ecouterRetourApp` ne montre plus d'erreur pour une adresse de lancement rejouée (rechargement, applis
  récentes). Un `surRetour` qui lève une erreur ne bloque plus l'arrêt de l'écoute.
- **compte-v3 :** avec `retour` donné sans `?orbite=retour` (App Link `https://jeu/retour`), le retour est reconnu
  (chemin, paramètres de `retour`, et `etat`). En v1, un `retour` sans paramètre ne prend plus chaque ouverture de la
  page pour un retour.
- **serveur/compte :** sans secret, `verifierLien` répond `invalide` au lieu de lever une erreur. Le cache des droits
  ne confond plus deux parties. Les crédits à quantité non entière ou négative sont écartés.
- **mesure :** le message envoyé par `brancherErreurs` est nettoyé : adresses sans paramètres, e-mails et longues
  suites de chiffres masqués (`nettoyerMessage`).
