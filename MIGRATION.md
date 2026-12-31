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

## Sauvegarde en ligne dans l'appli Android

Pour **toutes** les applis, gratuites ou payantes, que leurs achats passent par Google Play ou non : le compte Orbite
y sert à retrouver sa progression (changement de téléphone, appli réinstallée). La sauvegarde ne dépend jamais d'un
achat (le site ne vérifie que la liaison). Ce qui change dans une appli, c'est seulement qu'aucun lien ne mène à la
boutique du site ni à « Mon compte » : Google Play interdit, dans l'appli, tout lien ou texte qui pousse à payer
ailleurs. Kit 0.7.3 ou plus, contrat v3 (`orbite-kit/compte-v3`).

**1. Le compte.**

```ts
import { compteOrbite } from 'orbite-kit/compte-v3';
import { ecouterRetourApp, ouvrirNavigateur, pluginDe } from 'orbite-kit/natif';

const navigateur = pluginDe(() => import('@capacitor/browser'), 'Browser');
export const compte = compteOrbite({
  jeu: 'ecluse', nom: 'Écluse (cet appareil)', prefixeAppareil: 'ec-',
  cles: { lien: 'ecluse.orbite', appareil: 'ecluse.appareil', retour: 'ecluse.orbite-retour' },
  retourAppli: 'https://ecluse.orbitestudio.com/?orbite=retour', // App Link (dans l'app, l'origine est https://localhost)
  ouvrirAppli: ouvrirNavigateur(navigateur),                  // orbitestudio.com dans un onglet au-dessus du jeu
});
```

Deux réglages distincts :
- **Pas de boutique dans l'appli** (`appli`) : automatique dans une appli (`natif()`, ou TWA reconnue par `estTwa`).
  `relier()` ajoute alors `appli=1` à /compte/lier/ (modes `lien` et `connexion`) : la page n'affiche ni boutique,
  ni « Mon compte », ni les autres jeux, ni les CGV, et parle de sauvegarde (FR, EN, ES, DE). Dans le jeu, quand
  `compte.boutiqueCachee()` est vrai : aucun lien vers la boutique du site ni vers « Mon compte », aucun texte
  « achetez sur le site ». `appli: true | false | () => boolean` force.
- **Lecture des droits du site** (`usage`) : par défaut (`complet`), `droits()` et `credits()` sont lus, aussi dans
  l'appli. Google Play admet qu'une appli donne accès à un contenu acheté ailleurs (« consumption-only », Payments
  policy), tant qu'elle n'y mène ni par un lien ni par un texte incitatif : un joueur qui a acheté sur le site garde
  donc son achat dans l'appli. `usage: 'sauvegarde'` seulement pour un jeu qui ne vend rien sur le site (aucun appel
  aux droits ni aux crédits) ; ce n'est pas le réglage des applis.

Relier, Délier et les sauvegardes (`creerSauvegarde({ transport: compte.sauvegardes, … })`) sont les mêmes partout.

**2. Le retour par App Link (Capacitor).** `npm i @capacitor/app @capacitor/browser`, puis `npx cap sync`.

```ts
void ecouterRetourApp({
  charger: pluginDe(() => import('@capacitor/app'), 'App'),
  compte, navigateur,
  surRetour: (r) => afficherResultatLiaison(r), // comme compte.terminerRetour() sur le web
});
```

Manifeste (`android/app/src/main/AndroidManifest.xml`), activité principale en `android:launchMode="singleTask"` :

```xml
<intent-filter android:autoVerify="true">
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="https" android:host="ecluse.orbitestudio.com" android:path="/" />
</intent-filter>
```

`https://<hôte du jeu>/.well-known/assetlinks.json` est déjà en place sur les hôtes des jeux (empreinte de la clé de
signature Play) : vérifier que le paquet de l'appli y figure (`adb shell pm get-app-links <paquet>` doit dire
`verified` après installation depuis Play ou un AAB signé). Le site n'accepte en retour que l'hôte du jeu, en https,
sur « / ».

**3. Cas TWA** (l'appli affiche le site du jeu) : rien de natif à faire. L'origine est déjà celle du jeu, le retour
par défaut (`<origine>/?orbite=retour`) revient dans la TWA, et `appli=1` est ajouté dès que la TWA est reconnue
(référent `android-app://`, `?source=twa` dans l'URL de lancement, ou Digital Goods API). Le plus sûr : lancer la TWA
sur `/?source=twa` (ou mettre `appli: true` dans le build de l'appli).

**4. À retirer dans le jeu.** Les tests `estNatif()` / `dansAppli()` qui coupent le compte : par exemple
`compteDisponible = () => !estNatif()`, le bouton « Sauvegarde en ligne » caché dans l'appli, `creerSauvegarde` non
créée hors web. Les remplacer par `compte.boutiqueCachee()` autour des seuls liens vers la boutique du site et « Mon compte » (le
kit ne cache rien lui-même : c'est l'interface du jeu). Le compte et la sauvegarde restent proposés dans l'appli.

**5. Play Console, Sécurité des données.** Déclarer, en plus de l'existant :
- *Informations personnelles → Adresse e-mail* : collectée (compte Orbite, sur orbitestudio.com), finalité
  « Gestion du compte » et « Fonctionnalité de l'appli », facultative (le joueur choisit de relier), non partagée ;
- *Activité dans les applis → Autres actions* (ou « Contenu généré par l'utilisateur » selon le formulaire) :
  **progression de jeu**, collectée, finalité « Fonctionnalité de l'appli », facultative, non partagée ;
- données chiffrées en transit : oui ; suppression possible : oui (Délier, et suppression du compte sur
  orbitestudio.com).

**6. Nouvelle version Android** (skill `publier-version-android`), puis une phrase sur la fiche Play, par exemple :
« Sauvegarde en ligne gratuite avec un compte Orbite : retrouvez votre progression sur un nouveau téléphone. »

## 0.8.2 → version suivante (en préparation, pas encore publiée)

- **Documentation seulement** : README à jour (tous les modules, version 0.8.2 à installer, options des 0.8.1 et
  0.8.2) ; `cleLien` de serveur/compte précise qu'une clé vide fait signer avec la clé dérivée du secret.

## 0.8.1 → 0.8.2

Compatible : rien à changer dans un jeu. Dépendance :
`"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.8.2/orbite-kit-0.8.2.tgz"`.

- **langue, régression de la 0.8.1 corrigée** (Teinte) : en 0.8.1, une clé dont le texte de référence est une fonction à
  objet typé (`(p: { n: number }) => …`) exigeait exactement ce type dans chaque traduction ; des langues typées
  `Record<Cle, string | ((p: any) => string)>` ne compilaient plus (TS2322). Elles compilent de nouveau, comme en 0.8.0.
  Seules les fonctions à arguments positionnels (`(n: number, total: number) => …`) gardent leurs arguments exacts.
  Taper chaque langue `Traduction<typeof fr>` reste conseillé.
- **serveur/compte** : `creerLiaison({ messageLien: (compte, joueur) => … })` choisit le texte signé dans le jeton de
  lien, pour garder les jetons déjà remis (Plume & Pixel : `lien|${compte}|${joueur}` avec `cleLien`).
- **examen** : `essayer()` envoie au site la forme canonique du code (« ABCD-EFGH-JKLM ») quand la saisie en a une.
- **stockage** : `cles(prefixe)` énumère les clés gardées (Plume & Pixel : parties d'avant l'achat). Facultative
  dans l'interface Stockage, toujours présente sur creerStockage().

## 0.8.0 → 0.8.1

Compatible : rien à changer dans un jeu qui ne prend pas les nouvelles options. Dépendance :
`"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.8.1/orbite-kit-0.8.1.tgz"`.
Seul changement de comportement : un jour antérieur au dernier ne donne plus de cadeau (horloge reculée).


- **quotidien, horloge reculée** : un jour antérieur au dernier jour de connexion ne donne plus de cadeau et ne
  remet pas la série à zéro (état rendu tel quel), comme Guinguelune. Avant, Interligne, Écluse et les autres copies
  rendaient un cadeau de plus.
- **toast** : `toast(nœud)` pose un nœud du DOM (vignette + texte) ; option `html: true` pour un texte en HTML
  (jamais avec un texte du joueur ou du réseau).
- **son, bus nommés et réglages du jeu** (Corsaven) : `bus: ['ambiance']` ajoute un bus activable avec son volume
  (`sortieBus`, `activerBus`, `regler({ ambiance })`) ; `etatJeu: { lire, ecrire }` garde les clés actuelles du jeu
  (un volume par clé en texte, ancienne clé « non » lue comme volume 0 dans `lire`).
- **reseau** : `fetchAvecDelai` borne maintenant aussi la lecture du corps (`json()`, `blob()`, `arrayBuffer()`),
  comme sa doc le disait (Corsaven, Baragouin).
- **langue** : `texte(cle)` rend le texte avec son type exact (fonction à arguments positionnels typés, liste :
  Baragouin, `i18n.texte('etapeSur')(n, total)`), et une traduction doit garder les mêmes arguments ;
  `choisir(l, { retenir: false })` change de langue sans retenir le choix (Cogito : dictionnaire introuvable hors ligne,
  repli sur la référence).
- **examen** : une empreinte renvoyée en majuscules est gardée en minuscules (Cogito).
- **pwa** : `enregistrerServiceWorker({ attendreChargement: false })` enregistre sans attendre load (Frontière).
- **pub/blocs** : `blocsAdmob(vrais, env, { modesProduction: ['production', 'android'] })` pour un jeu qui construit
  son appli avec `vite build --mode android` (Orbitum, Survivors). Jamais déduit de `PROD` : un `--mode android-test`
  garde les blocs de test.
- **cycle, retour en TWA** (Orbitum) : `ecouterRetour({ charger, navigateur: true })` gère le retour par
  l'historique du navigateur hors Capacitor : une entrée par couche empilée (pushState), popstate ferme la plus récente,
  une entrée gardée à la racine laisse surRacine traiter le retour (« Quitter ? ») ; sinon la TWA se ferme. Échap
  (`clavier`) suit le même chemin. Ne pas l'activer dans un jeu qui gère déjà son propre historique (routes, #).
- **version** : `ecartVersion` accepte aussi les versions x.y et x (Palissandre : « 1.6 ») ; les deux doivent rester
  identiques à la lettre (« 1.6 » ≠ « 1.6.0 »).
- **tuto** : `bulle({ x, y }, o)` montre un point de l'écran (objet dessiné dans un canvas : Tuileau), comme un
  élément de 40 px centré dessus (`largeur`, `hauteur` pour changer) ; un DOMRect marche aussi. Pas de classe cible.

## 0.7.3 → 0.8.0

Dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.8.0/orbite-kit-0.8.0.tgz"`.

Compatible : douze briques nouvelles (voir le README, « Briques des jeux »), rien d'existant ne change, sauf la régie
simulée de pub en développement (`?pub=simulee`). Pour chaque jeu, remplacer sa copie locale par la brique :

- `src/code-acces.ts` → `orbite-kit/examen` (`creerCodeAcces({ jeu, secours: [empreinte embarquée] })`). Le site
  décide dès qu'il répond (un 4xx refuse même un code embarqué) ; l'empreinte embarquée ne sert que hors ligne.
  `essayer` rend aussi `'trop'` (429, trop d'essais) : afficher « réessayez dans une minute ».
- Bouton retour : `ecouterRetour({ charger: pluginDe(() => import('@capacitor/app'), 'App') })`, `empiler(fermer)` à
  l'ouverture de chaque menu ou fenêtre. Sans fenêtre ouverte, l'appli passe en arrière-plan (minimizeApp).
  Cartolette, Mosaïste, Naguère : retirer le `OnBackPressedCallback` Java (`window.<jeu>Retour`), sinon les deux
  traitent le retour. Écluse, Enluminure, Guinguelune, Foodiedrawl, Mosaïste : installer `@capacitor/app`.
- Handlers `visibilitychange` → `surArrierePlan({ quitter, revenir, charger })` : sauvegarde, pause, son, mesure.
  Sur Android, une pub plein écran ou la fenêtre d'achat Google Play est une autre activité : `quitter` puis
  `revenir` arrivent pendant la pub ou l'achat. Dans `revenir`, ne pas relancer la partie tant que la pub ou l'achat
  tient la pause (couper le son, oui ; reprendre le jeu, non).
- `src/pub-simulee.ts` et la `fabrique` de `?pub=simulee` → à retirer (dans le kit).
- `src/i18n/` → `orbite-kit/langue` (dictionnaires gardés tels quels ; Cogito : `ajouter` après chargement).
- `src/audio.ts` / `sfx.ts` → `orbite-kit/son` pour le contexte, les gains et le déblocage ; les sons restent au jeu.
  Cogito : `cogito.muted='1'` à convertir en « non » une fois.
- `src/core/evenements.ts` + `src/evenements/index.ts` → `orbite-kit/evenements` ; calendrier.json et evenements.json
  lus tels quels. Tuileau, Teinte, Mosaïste : `enCours` → `actifs`, `bonusDuJour` → `effetsBonus`, niveaux ouverts
  par jour → `ouvertes`.
  **Donner `valider`** (les règles de l'ancien verifierCalendrier du jeu : décor, grilles, types) : sans lui, seule la
  structure du calendrier distant est vérifiée.
- `src/core/quotidien.ts` → `orbite-kit/quotidien`, mêmes formes d'état (les joueurs gardent leur série).
  Frontière : `connexionDepuisCompteur(save.streak)` ; Guinguelune : `connexionDepuisNumero`, `objectifsDepuisMissions` ;
  Baragouin : `serieDepuisBaragouin`. Un jour antérieur au dernier (horloge reculée) ne change plus rien.
- Partage (`navigator.share` + presse-papiers) → `partager` ; textes de résultat → `grilleEmoji`, `texteResultat`.
- Service worker et `beforeinstallprompt` → `enregistrerServiceWorker({ actif: import.meta.env.PROD })`,
  `creerInstallation()` (à créer tôt, dans main.ts).
- `reglages.ts`, `toast`, `ui/tuto.ts` (partie « vu une fois »), `rendu/version.ts` → `reglages`, `toast`, `tuto`,
  `version` (`etatJeu` garde les clés actuelles des réglages et des tutos).

- **Construction** : les étapes de `vite.config.ts` (index.html, manifeste, favicon, sprites, evenements.json,
  achats-simulés) → `pluginsOrbite(…)` de `orbite-kit/vite`, réglages de chaque jeu dans `vite/README.md`
  (Tuileau, Tonnelle : `css: false` ; Guinguelune : `parcours: 'plat'`).
- **Android** : `AchatsPlayPlugin.java` et `InstallReferrerPlugin.java` du jeu → copie de référence du kit
  (`node node_modules/orbite-kit/scripts/android.mjs`), puis inclure `android/proguard-orbite.pro`. Changements à
  connaître (détail dans `android/README.md`) : abonnements toujours lus dans `achats()` ; `plan` / `offre` d'un
  abonnement respectés, et l'achat est refusé s'ils n'existent pas ; vérification de signature (facultative, clé
  `CLE_LICENCE_PLAY` ou ressource `cle_licence_play`) aussi sur les abonnements ; les autres achats d'une même mise à
  jour passent par `achatMisAJour`. **Copie de référence non compilée ici** : la première adoption se fait sur un jeu
  avec son build Android complet et un achat de test.
- **AdMob** : `src/natif/admob.ts` → `blocsAdmob({ interstitiel?, recompense? }, import.meta.env)` de
  `orbite-kit/pub/blocs` (identifiant d'application toujours dans strings.xml).
- `src/marque.ts` → `lireMarque` de `orbite-kit/marque` (`nom` obligatoire, `site` facultatif) ; `ui/perf.ts` →
  `orbite-kit/perf` ; fetch avec AbortController → `orbite-kit/reseau` ; test de version → `ecartVersion(VERSION,
  build.gradle)`.

## 0.7.2 → 0.7.3

Compatible, rien d'obligatoire. Dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.7.3/orbite-kit-0.7.3.tgz"`.

- **Compte v3, `boutiqueCachee()`** : vrai dans une appli (ou `appli: true`, ou usage `sauvegarde`) ; le jeu y cache
  les seuls liens vers la boutique du site et « Mon compte ». La lecture des droits reste (usage `complet`), la
  sauvegarde est toujours là. `usage: 'sauvegarde'` n'est plus présenté comme le réglage des applis gratuites : il
  sert à un jeu qui ne vend rien sur le site. Guide renommé « Sauvegarde en ligne dans l'appli Android », pour toutes
  les applis, payantes ou non.
- **Qualité (Frontière)** : `choixManuels: ['performance']` (choix du joueur hors paliers, rendu tel quel, mesure
  arrêtée ; `creerQualite<P, 'performance'>`) ; `mesure(…, { calcul: 'moyenne' })` (images ÷ temps au lieu de la
  médiane, pour baisse, remontée et fps()) ; `remontee: { …, strict: true }` (strictement au-dessus de fpsMin) ;
  `mesure(…, { longueImage: 'remettreAZero' })` (image de plus de 250 ms : tout repart de zéro, au lieu de la sauter).
  Onglet caché : la première image au retour dépasse 250 ms, ou appeler reinitialiser() sur visibilitychange.
  Tout est en option : sans elles, rien ne change.

## 0.7.1 → 0.7.2

Compatible, rien d'obligatoire. Dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.7.2/orbite-kit-0.7.2.tgz"`.

- **Qualité, seuil de descente du jeu** (Frontière) : `baisse: { fpsMax: 48, dureeMs: 3000 }` dans `creerQualite`
  (avec `mesure(…, { fenetreMs: 1000 })` pour une durée fine) au lieu de la règle du kit.
- **Qualité, réglage gardé par le jeu** (Frontière : `frontiere.settings.v1`, `autoLevel`) :
  `etatJeu: { lire: () => ({ choisie, mesuree }), ecrire: ({ choisie, mesuree }) => … }`. Les clés
  `<prefixe>.qualiteChoisie` / `qualiteMesuree` ne sont alors plus utilisées : les joueurs gardent leur réglage.
- **Mesure, `connu` :** un joueur déjà connu n'a plus d'acquisition prise sur cette ouverture (source « inconnue »,
  comme un joueur d'avant la mesure). Baragouin peut retirer son état vide écrit à la main.
- **Compte v3, `appli=1` et usage « sauvegarde »** : `appli=1` ajouté à /compte/lier/ dans une appli (natif ou TWA)
  ou en usage sauvegarde ; option `appli` pour forcer. `compteOrbite({ usage: 'sauvegarde' })` : jeu qui ne vend rien
  sur le site (ni droits ni crédits demandés). Voir « Sauvegarde en ligne dans l'appli Android » (0.7.3 : présentation
  corrigée, `boutiqueCachee()`).

## 0.7.0 → 0.7.1

Compatible, rien d'obligatoire. Dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.7.1/orbite-kit-0.7.1.tgz"`.
Ajouts (détail dans la section suivante, mentions « 0.7.1 ») : polyfill `replaceChildren` (Enluminure, Interligne,
Tuileau) ; `abonnementsLus()` et `possedesConnus` (Palissandre) ; `jourPartout`, `connu` et TWA reconnue par la Digital
Goods API (Baragouin). Mode connexion de compte-v3 : routes du site en production.

## 0.6.0 → 0.7.0

Dépendance : `"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.7.0/orbite-kit-0.7.0.tgz"`.
Rien n'est obligatoire : sans les nouvelles options, un jeu en 0.6.0 se comporte pareil, aux corrections près.

Corrections, rien à changer dans les jeux :
- **Rappels :** `creerRappel` et `creerRappels` programment des alarmes inexactes (`isExactNotification: false`). Avec
  @capacitor/local-notifications 8.3+, l'écran « Alarmes et rappels » ne s'ouvre plus sur Android 12+ (Guinguelune peut
  retirer son contournement).
- **Mesure :** une TWA rechargée reste comptée comme l'appli Android (Cogito). `estTwa` et `dansAppli` (natif ou TWA)
  sont aussi dans `orbite-kit/plateforme`.
- **Mesure, `active` :** ne pas la donner en général (build local coupé). `active: true` envoie partout, même en local ;
  la doc le dit maintenant (Naguère).
- **Sauvegarde :** un jeton révoqué laisse l'état `delie`, même si le jeu appelle `oublier()` dans `surDelie` (Orbitum,
  Teinte).
- **Achats :** un `consommable` sans `pieces` (service, Guinguelune) est maintenant consommé une fois livré à
  `boutique.surAchat(id => …)` (sans écouteur, il attend, comme avant). Retirer le contournement `pieces: 1`.
- **Serveur :** un refus de Google sur `rembourses` lève `ErreurGoogle` avec `statut` et le message de Google ; `debut`
  garde 1 h de marge sur les 30 jours.

Nouveau, au choix des jeux :
- **Compte v3, mode connexion** (Écluse, Tuileau) : `relier({ mode: 'connexion' })` avec
  `choisirPartie: (parties) => joueur | null` ; au retour, l'appareil reprend une partie existante du compte, sans
  prendre de place (`appareil()` la rend). Routes du site `appareils/connexion` et `appareils/reprendre` en
  production depuis le 30/12/2026 (contrat en tête de `compte-v3.ts`).
- **Compte v3, retour dans l'appli Android** (Guinguelune) : `retourAppli: 'https://<jeu>.orbitestudio.com/'` (adresse
  App Link, utilisée dans l'appli) et `ouvrirAppli: (url) => ouvrirNavigateur(charger)(url)` ;
  `ecouterRetourApp({ …, navigateur })` ferme l'onglet au retour. Filtre d'intention du manifeste : voir le JSDoc.
- **Liens d'invitation** (Palissandre) : `ecouterLiens({ charger, hotes, surLien })` (lancement et appUrlOpen, retours
  Orbite ignorés) et `lienInvitation(base, chemin, params)`.
- **Rappel avec données :** `creerRappel(…).programmer(h, m, titre, texte, donnees)`.
- **serveur/compte :** `droitsV3(jetonAppareil)` (droits lus avec le jeton v3, Cogito) ; toutes les réponses sont typées
  (`ReponseLier`, `ReponseConnexion`, `CreditsLus`…).
- **Abonnements Play** (Palissandre « Club ») : produit `{ type: 'abonnement', avantages, plan?, offre? }` ; côté serveur
  `creerVerificateur({ …, abonnements: ['club'] })` (subscriptionsv2, `expire` renvoyé, raison `expire`). Le client
  demande une copie d'AchatsPlay qui gère les abonnements (celle de Palissandre) ou `pluginNativePurchases`. Frontière
  (TWA, Digital Goods API) n'a que la partie serveur.
  Depuis la 0.7.1 : `boutique.abonnementsLus()` (`true` / `false` illisible / `null` pas encore lue) et
  `possedesConnus: () => [...]` (état d'avant le kit, lu une fois, cru jusqu'à une lecture réussie : Palissandre peut
  passer `palissandre.club` et retirer `club-play.ts`).
- **Depuis la 0.7.1, aussi :**
  - mesure : `jourPartout: false` (« jour » seulement dans `session`, Baragouin) ; `connu: () => bool` (joueur d'avant la
    mesure ou qui l'avait coupée : la première `session` porte `nouveau: false`, sans écrire d'état à la main).
  - plateforme : `estTwa()` reconnaît aussi une TWA à la Digital Goods API (`getDigitalGoodsService`).
  - polyfills : `replaceChildren` (Element, Document, DocumentFragment). Pour tester un polyfill côté jeu : retirer la
    méthode du prototype puis rappeler `installerPolyfills()`, qui la remet (elle n'ajoute que ce qui manque).
- **Mesure :** `migrer: (etat) => etat` avec `versionMigration` (une fois, même sur un état au format du kit :
  Survivors) ; `ancienRefusDansEtat: v => v === '0'` (Orbitum : ancien refus rangé sous la clé d'état).
- **Polyfills pour les anciens Chrome** (Survivors) : `import 'orbite-kit/polyfills'` en première ligne de `main.ts`
  (globalThis, at, Object.hasOwn/fromEntries, findLast, replaceAll, Promise.allSettled, AbortSignal.timeout,
  crypto.randomUUID, et depuis la 0.7.1 replaceChildren sur Element/Document/DocumentFragment, Chrome 86 :
  Enluminure, PixiJS). La syntaxe `??=` du kit demande `build.target` ≥ `chrome85` ou `es2020` dans Vite.
- **Qualité :** `paliers: ['tres-legere', 'legere', 'equilibree', 'riche', 'ultra']` et
  `remontee: { fpsMin: 55, dureeMs: 20000, baissesMax: 2 }` (Frontière) ; `inferieur`, `superieur`, `surRemontee`.
- **Hasard :** `graineBrassee` et `hasardLehmer` (mêmes suites que Frontière, client et serveur) ; `graineCogito` (même
  calcul que l'ancienne fonction de Cogito, y compris hors BMP ; `graineJava` reste le vrai `String.hashCode`).
- **Haptique :** sans geste du joueur (`navigator.userActivation`), la vibration web est sautée sans avertissement.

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

18. **Changements de comportement à vérifier** (corrections, actives sans rien changer) :
    - **mesure :** l'ordre des champs change dans chaque événement (ceux du kit et de l'appel d'abord, puis `champs`) : les
      champs du kit ne sont plus perdus au-delà de 30. Un `portail` donné par le jeu (même `''` ou `'h5'`) prime :
      `?plateforme=` ne le remplace plus (ne pas passer `portail` pour garder la détection). Les événements gardés pendant
      l'attente de l'Install Referrer sont conservés (`<cle>.attente`) et envoyés au lancement suivant si l'appli a été tuée.
    - **pub :** `bilan().regie` vaut `'adsense'` (et non `'h5'`) sur le web ; le nom de l'adaptateur reste dans
      `pub.plateforme`. Une pub de pause coupée par le délai maximum compte `montree` si elle avait démarré, sinon `echec`.
    - **qualité :** un téléphone bridé à 30 images/s ne descend plus de `riche` à `equilibree`.
    - **mise à jour :** nouvelle décision `'telechargement'` (téléchargement flexible déjà en cours) ; un `switch` exhaustif
      sur `DecisionMaj` doit l'ajouter. Un seul « Redémarrer » à la fois.
    - **compte-v3 / compte :** un 404 de route (`introuvable`, ou sans JSON) ne délie plus l'appareil ; seuls 401 et 404
      `lien_revoque` / `compte_inconnu` le font. Le rattachement en cours n'est oublié que par un retour au bon `etat`.
    - **serveur :** une clé Play qui ne commence pas par `{` est lue comme un chemin de fichier. La clé est lue au premier
      usage et relue (au plus toutes les 30 s) tant qu'elle manque.
    - **haptique :** un motif nommé `actif`, `regler` ou `vibrer` lève une erreur à la création.
19. **Nouveau, au choix des jeux :**
    - **mesure :** `appliquerReferrerTwa(m)` (paramètre `?ir=` de la TWA, avant `session()`) ; `ancienneValeurCoupee: '1'`
      (ancienne clé 0/1) ; `etape(type, id, 'echec', donnees, { garder: true })` puis `'fin'` pour une étape continuée
      (Écluse) ; `partieAbandon(props)` et `abandonAuto: true` ; `recopierDebut: true` (champs de `partie_debut` dans
      `partie_fin`) ; `sessionFin: 'passage'` et `visibilite(false, props)` ; `convertir: (ancien) => etat` pour reprendre
      un ancien état de mesure (Corsaven) ; `brancherErreurs(m, version, { max, ancienFormat })`.
    - **natif :** `creerRappels({ charger, canal, nomCanal, base: 7100, max: 3 }).programmer([{ quand, titre, texte }])`
      (plusieurs rappels ponctuels, Corsaven).
    - **hasard :** `graineJava(texte)` et `hasardDuJour(jeu, jour, { graine: graineJava })` (Cogito, mêmes défis) ;
      `creerRng(etat)` à état sauvegardable (`.etat`), même suite que `hasard(etat)`. `ponderer` compte un poids NaN ou
      négatif comme 0.
    - **qualité :** `gpuFaibles: ['Adreno (TM) 5', /Intel.*HD Graphics/]` ; `mesure(surLent, q, { fenetreMs, ignorerDebutMs,
      imagesMin })` avec `fps()` et `reinitialiser()` ; `plafond()` (qualité retenue par la mesure).
    - **achats :** `creditServeur: true` (le serveur du jeu crédite et consomme ; il doit accepter deux fois le même jeton
      sans créditer deux fois) ; `pluginNativePurchases(charger, { compteApp })` pour @capgo/native-purchases (Corsaven) ;
      `verificateurServeur(url, fetch, { corps, entetes })`.
    - **serveur :** `verifier.lire`, `verifier.consommer`, `verifier.rembourses({ debut })` (achats annulés et remboursés),
      `verifier.jetonAcces()`, `confirmationBloquante: true` (Cogito : Google rembourse un achat non confirmé sous 3 jours),
      `verifier(produit, jeton, fetch, { compte: await jetonCompteApp(jeu, joueur) })` (achat d'un autre compte refusé :
      `autre-compte`), `lireFichier`. Au démarrage du serveur : `await verifier.annoncer()` écrit « achats réels :
      vérifiés » ou « achats réels : fermés (raison) ».
    - **pub :** `admob: { ssv: () => ({ userId, customData }) }` (vérification serveur des récompenses, Corsaven) ;
      `recompenseSurRetour: true` (récompense aussi lue au retour de `showRewardVideoAd`, conseillé avec le plugin 8.5+) ;
      GameDistribution : la pub de lancement de GD met maintenant le jeu en pause (`surPause` / `surReprise`). Exports :
      `dansCapacitor`, `regieDe`, types `CrochetsAdaptateur`, `Reglage`, `OptionsAdMob`, `SsvAdMob`, `Regie`.
    - **sauvegarde :** `attenteMaxMs` (30 s par défaut : un envoi au plus tard 30 s après la première modification) ;
      `ecouterOnglet: false` et `stockageMemoire()` pour une copie tenue par le serveur du jeu (Cogito).
20. **Clé Play en production** (serveur du jeu) :
    - `GOOGLE_PLAY_COMPTE_SERVICE` peut être le JSON ou le chemin d'un fichier monté. Un fichier monté doit être lisible
      par l'utilisateur du conteneur : avec un secret en 0440 root:root et un processus en uid 1000, mettre
      `securityContext: { fsGroup: 1000 }` sur le pod (sinon `EACCES`, Corsaven).
    - Après l'ajout de la clé dans Scaleway : attendre la synchro de l'ExternalSecret (jusqu'à 1 h, ou la forcer avec
      l'annotation `force-sync`), puis redémarrer le pod si la clé est une variable d'environnement. Un fichier monté est
      relu sans redémarrage.
    - Appeler `verifier.annoncer()` au démarrage : la ligne « achats réels : fermés (cle-absente) » dans les journaux dit
      tout de suite pourquoi les achats sont fermés.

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
