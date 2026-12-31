# orbite-kit — les briques communes des jeux Orbite Studio

Un paquet que chaque jeu installe, au lieu de recopier ses fichiers d'un jeu à l'autre. Conception et choix de
distribution : [CONCEPTION.md](CONCEPTION.md) (validée le 30/12/2026). Passage d'une version à l'autre, jeu par jeu :
[MIGRATION.md](MIGRATION.md).

**Version actuelle : 0.8.2.** Toutes les versions depuis la 0.8.0 sont compatibles entre elles : un jeu en 0.8.0 ou
0.8.1 passe directement à la 0.8.2 (la 0.8.1 seule cassait la compilation de certaines traductions typées).

| Module | Depuis | Rôle |
|---|---|---|
| `orbite-kit/stockage` | 0.1.0 | `localStorage` / `sessionStorage` sans exception (navigation privée, iframes, stockage plein) |
| `orbite-kit/compte` | 0.1.0 | Compte Orbite, contrat v1 (serveur relais du jeu) ; reste pour les appareils de Plume pas encore passés en v3 |
| `orbite-kit/compte-v3` | 0.2.0 | Compte Orbite **contrat v3** : le jeu parle directement à orbitestudio.com (PKCE, jeton d'appareil) |
| `orbite-kit/sauvegarde` | 0.1.0 | Sauvegarde en ligne sur le compte Orbite : révisions, envoi différé, conflits 409, fusion, suppressions |
| `orbite-kit/plateforme` | 0.3.0 | Application Capacitor (Android, iOS) ou navigateur, sans dépendre de `@capacitor/core` |
| `orbite-kit/hasard` | 0.3.0 | Hasard déterministe (mêmes suites que les jeux), mélange, tirage pondéré, jour local, défi du jour |
| `orbite-kit/haptique` | 0.3.0 | Vibrations : motifs communs, moments nommés par le jeu, réglage retenu |
| `orbite-kit/qualite` | 0.3.0 | Qualité graphique automatique : sonde, mesure des images/s, choix du joueur, ombres coupées sur PowerVR |
| `orbite-kit/natif` | 0.3.0 | App Android : demande d'avis Google Play, rappel quotidien (notification locale), retour d'App Link du compte v3 |
| `orbite-kit/achats` | 0.3.0 | Achats Google Play : catalogue du jeu, vérification serveur, hors ligne, consommables livrés une fois, mode test |
| `orbite-kit/mesure` | 0.3.0 | Mesure d'audience : sessions, retours J1–J30, acquisition (utm, Google Ads, Install Referrer), refus du joueur |
| `orbite-kit/pub` | 0.3.0 | La brique pub (ex-`orbite-pub` 0.1.2) : Poki, CrazyGames, GameDistribution, H5, AdMob, règles du studio ; sous-modules `pub/regles`, `pub/adaptateurs/admob`, `pub/adaptateurs/simulee` (0.8.0, développement seulement) |
| `orbite-kit/serveur` | 0.4.0 | **Côté serveur (Node 20+)** : vérification et confirmation des achats Google Play, réponse de `/api/achats/verifier`, CORS de l'application |
| `orbite-kit/serveur/compte` | 0.6.0 | **Côté serveur** : liaison au compte Orbite gérée par le serveur du jeu (contrat v2) : code, droits, crédits, délier, jeton de lien, passage v3 |
| `orbite-kit/polyfills` | 0.7.0 | Méthodes récentes (`at`, `findLast`, `replaceAll`…) pour les vieux Chrome et WebView Android ; à importer en premier |
| `orbite-kit/examen` | 0.8.0 | Code d'accès pour l'examen Google Play |
| `orbite-kit/cycle` | 0.8.0 | Bouton retour (Capacitor, et TWA par l'historique depuis 0.8.1), passage en arrière-plan |
| `orbite-kit/langue` | 0.8.0 | Langue, traductions typées, pluriels, nombres et dates |
| `orbite-kit/son` | 0.8.0 | Socle Web Audio : bus, volumes retenus, déblocage, silence en arrière-plan |
| `orbite-kit/evenements` | 0.8.0 | Événements saisonniers, calendrier intégré ou distant |
| `orbite-kit/quotidien` | 0.8.0 | Cadeau du jour, objectifs du jour, défi du jour, série |
| `orbite-kit/partage` | 0.8.0 | Partage du téléphone, sinon copie ; grilles d'émojis |
| `orbite-kit/pwa` | 0.8.0 | Service worker et bouton « Installer » |
| `orbite-kit/reglages` | 0.8.0 | Réglages du joueur typés et validés |
| `orbite-kit/toast` | 0.8.0 | Petit message passager |
| `orbite-kit/tuto` | 0.8.0 | Bulles d'aide montrées une fois |
| `orbite-kit/version` | 0.8.0 | Comparaison de versions, test « version.ts = build.gradle » |
| `orbite-kit/marque` | 0.8.0 | Fiche d'identité du jeu (marque.json) |
| `orbite-kit/reseau` | 0.8.0 | fetch avec délai maximal |
| `orbite-kit/perf` | 0.8.0 | Compteur d'images/s à l'écran |
| `orbite-kit/pub/blocs` | 0.8.0 | Blocs AdMob du build (vrais ou de test) |
| `orbite-kit/vite` | 0.8.0 | **Construction** : plugins Vite (marque, sprites, événements, achats simulés) |
| `android/`, `scripts/android.mjs` | 0.8.0 | **Android** : plugins Java de référence (AchatsPlay, InstallReferrer), règles R8 |

Aucune dépendance d'exécution. Aucun état gardé au niveau des modules : tout vit dans les objets créés par le jeu,
et le stockage, `fetch` et `location` sont relus à chaque appel. Les tests d'un jeu peuvent donc les remplacer
(`vi.stubGlobal`) et recharger leurs modules comme avant.

## Installer dans un jeu

```json
"dependencies": {
  "orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.8.2/orbite-kit-0.8.2.tgz"
}
```

Puis `npm install`. Ni jeton ni `git` ne sont nécessaires, en local, en CI comme dans Docker. Les modules du jeu (web)
sont intégrés au build par Vite, donc le Dockerfile ne change pas.

## Utiliser

Chaque module a d'autres options que celles montrées ici. Chaque fichier de `src/` commence par sa documentation
détaillée, et MIGRATION.md liste, version par version, ce qui a été ajouté et ce qui change pour un jeu.

### stockage

```ts
import { store, session } from 'orbite-kit/stockage';
store.set('tuileau.joueur', id);          // vrai si gardé ; store.plein dit si c'est faute de place
const r = store.json('tuileau.reglages', { son: true });
```

`store` a les mêmes méthodes que le `src/stockage.ts` des jeux (`get`, `set`, `remove`, `json`), plus `ecrireJson`
et `cles(prefixe)` (0.8.2 : clés gardées qui commencent par `prefixe`, [] si le stockage ne sait pas les énumérer).
Pour adopter le kit, il suffit de remplacer `from './stockage'` par `from 'orbite-kit/stockage'`.

### compte

```ts
import { creerCompte } from 'orbite-kit/compte';
export const compte = creerCompte({
  jeu: 'plume',                                   // ?jeu= de orbitestudio.com/compte/lier
  cles: { lien: 'plume-et-pixel:orbite', appareil: 'plume-et-pixel:appareil', etat: 'plume-et-pixel:orbite-etat' },
  prefixeAppareil: 'pp-',
});
compte.relier();                                  // bouton « Relier mon compte Orbite »
const retour = await compte.terminerRetour();     // au démarrage : { ok, lien } | { ok: false, raison, erreur? } | null
const d = await compte.verifierDroits();          // 'aucun' | 'actif' | 'inactif' | 'revoque' | 'refuse' | 'injoignable'
await compte.delier();
```

Le jeu décide de ce que débloque `actif` et des textes à montrer. Le module parle à l'API du jeu par le protocole
décrit en tête de `src/compte.ts`, celui de Plume & Pixel : tout en POST, avec le jeton de lien dans le corps.

### compte-v3 (contrat v3, sans serveur relais)

```ts
import { compteOrbite } from 'orbite-kit/compte-v3';
export const compte = compteOrbite({
  jeu: 'plume', nom: 'Plume & Pixel (cet appareil)', prefixeAppareil: 'pp-',
  cles: { lien: 'plume-et-pixel:orbite-v3', appareil: 'plume-et-pixel:appareil', retour: 'plume-et-pixel:orbite-retour' },
  // Android : retour: 'https://plume.orbitestudio.com/?orbite=retour' (App Link)
});
await compte.relier();                         // PKCE S256 : défi dans l'adresse, vérificateur gardé 30 min
const r = await compte.terminerRetour();       // échange le code auprès d'orbitestudio.com → jeton d'appareil
const d = await compte.droits();               // { etat: 'ok', produits: ['plume:complet'] } | aucun | revoque | injoignable
await compte.verifier();                       // jeton encore valable ? (GET /api/v2/appareil)
const credits = await compte.credits();        // packs de pièces pas encore livrés → livrer, puis :
await compte.confirmerCredits(credits.map((c) => c.id));
const s = creerSauvegarde({ transport: compte.sauvegardes, … });
compte.surDelie(() => s.oublier());            // révoqué ou délié : la sauvegarde passe à « inactif »
```

Retour raté : `{ ok: false, raison: 'serveur', code }`, où `code` vaut `code_invalide`, `limite_atteinte`,
`trop_de_changements`, etc. Le site ajoute `message` et `gerer` (lien vers « Mon compte ») pour les limites.
Contrat : « Contrat v3 » dans `deploy/README-licences.md` du dépôt orbitestudio.

Les routes sont dans `ROUTES_V3`, qu'on peut remplacer avec `routes`. Un jeton refusé (401) ou un appareil délié
(404) fait oublier le lien ici.

### sauvegarde

```ts
import { creerSauvegarde } from 'orbite-kit/sauvegarde';
const sauvegarde = creerSauvegarde<Partie>({
  cle: 'monjeu:nuage', compte, format: 1,
  decoder: (d, format) => partieDepuis(d),        // null si illisible ; `format` permet de migrer
  fusionner: (ici, distante, iciPlusRecent) => …, // ne jamais perdre de progrès
  emplacements: { connu, lire, ecrire, aEnvoyer, adopter, supprimer },  // un seul « principal », ou un par profil
});
// v3 : transport: compte.sauvegardes (compte-v3) ; v1 (relais de l'API du jeu) : compte (compte.ts)
sauvegarde.demarrer((emplacements) => redessiner());
// après chaque enregistrement de la partie :
sauvegarde.noterModification('principal');
compte.surDelie(() => sauvegarde.oublier());      // conseillé pour un nouveau jeu
```

Contrat côté site : « Sauvegardes » dans `site/deploy/README-licences.md`. En v3, le jeu parle directement au site
(`transport: compte.sauvegardes`). En v1, l'API du jeu relaie `/api/orbite/sauvegardes`, `/ecrire` et `/supprimer` :
ce relais reste dans le jeu (`server/` de Plume & Pixel), le kit n'en a pas, car il ne sert plus qu'aux appareils pas
encore passés en v3.

**Un seul emplacement** (la partie de l'appareil, Teinte) : `emplacementUnique({ lire, ecrire, vide, adopter })`. Un
appareil fraîchement relié passe alors par `adopter` (reprendre la partie en ligne ou y fusionner la sienne), même si
sa partie locale existe déjà. Avec des `Emplacements` écrits à la main, mettre `adopterHorsSuivi: true` pour le même
effet.

### plateforme, hasard, haptique, qualite

```ts
import { estAndroid } from 'orbite-kit/plateforme';
import { hasardDuJour, melanger, jourLocal } from 'orbite-kit/hasard';       // mêmes suites que src/core/rng.ts
import { creerHaptique, MOTIFS } from 'orbite-kit/haptique';
import { creerQualite, sonder, resolutionPour } from 'orbite-kit/qualite';

export const haptique = creerHaptique({ motifs: { tuile: MOTIFS.toucher, trio: MOTIFS.reussite, fin: MOTIFS.fin }, cle: 'tuileau.vibrations' });
const qualite = creerQualite({ prefixe: 'tuileau' });                        // mêmes clés qu'avant : rien n'est perdu
const niveau = qualite.effective(sonder());
const fps = qualite.mesure(() => { qualite.retenirLent(niveau === 'riche' ? 'equilibree' : 'legere'); }, () => niveau);
app.ticker.add((t) => fps.image(t.deltaMS));
```

`melanger(r, liste)` mélange **la liste elle-même** (et la rend), comme `sort`. Pour garder l'original :
`copieMelangee(r, liste)`, qui tire exactement la même suite.

### natif (application Android)

Le kit ne dépend d'aucun plugin : le jeu passe la fonction qui charge le sien, pour qu'il ne soit chargé que dans
l'application.

```ts
import { creerAvis, creerRappel, ecouterRetourApp } from 'orbite-kit/natif';

export const avis = creerAvis({ charger: pluginDe(() => import('@capacitor-community/in-app-review'), 'InAppReview') });
export const rappel = creerRappel({ charger: pluginDe(() => import('@capacitor/local-notifications'), 'LocalNotifications'),
  id: 4301, canal: 'defi-du-jour', nomCanal: 'Défi du jour', icone: 'ic_stat_tuileau' });

// Compte Orbite v3 dans l'application : retour vers https://<site>/ (App Link, assetlinks.json sur le site du jeu)
void ecouterRetourApp({ compte, charger: pluginDe(() => import('@capacitor/app'), 'App'), surRetour: (r) => afficher(r) });
```

`compte.terminerRetour(url)` accepte aussi directement l'adresse reçue par l'App Link.

**Avis au bon moment** : `avis.compterSession()` au démarrage, puis `avis.proposer(version, mesurer)` après une
réussite. Une fois par version, 30 jours entre deux demandes, après 3 sessions ou 3 jours (`regles`, `cle` :
`orbite.note` par défaut). Envoie `note_demandee`. Règle pure : `noteOpportune(etat, version)`.

**Mises à jour dans l'application** (Google Play In-App Updates) :

```ts
export const maj = creerMiseAJour({ charger: pluginDe(() => import('@capawesome/capacitor-app-update'), 'AppUpdate'),
  textes: { dispo: t('maj.dispo'), installer: t('maj.installer'), plusTard: t('maj.plus_tard'), prete: t('maj.prete'), redemarrer: t('maj.redemarrer') },
  version: VERSION, mesurer: (n, p) => mesure.evenement(n, p), calme: () => !enPartie() });
setTimeout(() => void maj.verifier(), 4000);
```

Bandeau discret hors partie ; écran bloquant de Google seulement pour une mise à jour publiée en priorité 5.

**Install Referrer** (plugin natif `InstallReferrer` du jeu) :

```ts
void mesure.attendreReferrer(() => lireInstallReferrer({ charger: () => registerPlugin<PluginReferrer>('InstallReferrer') }));
```

### achats

```ts
import { creerBoutique, estModeTest, verificateurServeur, type PluginAchats } from 'orbite-kit/achats';
import { registerPlugin } from '@capacitor/core';

const PRODUITS = {
  tuileau_complet: { type: 'definitif', avantages: ['complet', 'sansPub'] },
  tuileau_pieces_s: { type: 'consommable', pieces: 400 },
} as const;
const test = estModeTest(import.meta.env, location.search);
const android = !test && estAndroid();
export const boutique = creerBoutique({
  prefixe: 'tuileau', produits: PRODUITS, test, stockage: localStorage,
  natif: android ? registerPlugin<PluginAchats>('AchatsPlay') : null,
  verifier: android ? verificateurServeur('https://tuileau.orbitestudio.com/api/achats/verifier') : null,
  prixTest: { tuileau_complet: '4,99 € (test)' },
});
boutique.avantage('sansPub');
```

Mêmes clés de stockage qu'avant (`<prefixe>.achats`, `.livres`, `.verifies`) : les achats déjà faits restent.
`boutique.tarif(id)` : montant et devise de Google Play pour l'événement `achat` (le plugin les donne dans
`details` : `montant`, `devise`). `estModeTest(env, search, { parDefautEnDev: true })` : boutique simulée par
défaut en développement (`?boutique=non` la coupe).

**Serveur du jeu injoignable lors d'un achat** : par défaut « en-attente », accordé au lancement suivant une fois
vérifié. `provisoireSiInjoignable: true` débloque tout de suite comme les anciennes copies : un définitif est provisoire
(gardé, vérifié aux lancements suivants, retiré si le serveur le refuse) ; des pièces sont livrées sans vérification.

**Premier jeu à passer à la vérification** : `confiancePossedes: true` garde les définitifs déjà possédés sur
l'appareil jusqu'à leur première vérification (retirés seulement si le serveur les refuse), au lieu de les cacher tant
qu'ils ne sont pas revérifiés. Remplace un pré-remplissage de `<prefixe>.achats.verifies`.

### mesure

```ts
import { Mesure } from 'orbite-kit/mesure';
export const mesure = new Mesure({ jeu: 'tuileau', env: import.meta.env });   // état gardé sous tuileau.mesure
mesure.session();
mesure.partieDebut({ niveau: 12 });
mesure.envoi.regler(false);                                                // Réglages → « Mesure d'audience anonyme »
```

Un jeu qui avait d'autres clés les donne : `cle`, `cleEnvoi`. Autres options :

- **étapes de progression, quel que soit leur nom** : `mesure.etape(type, id, etat, donnees?)`, `etat` valant
  `debut`, `fin`, `echec` ou `abandon`. Envoie `<type>_<etat>` (`niveau_debut`, `chapitre_fin`, `defi_echec`…) avec
  `{ <type>: id, <type>_du_jour }`, et la durée depuis le début de la même étape. `etapesDuJour(type)` ;
  `hier: { niveau: 'niveaux_hier' }` ajoute à `session` le compte de la veille ; `reprendre: { niveaux: 'niveau' }`
  reprend l'état d'avant d'un jeu (Teinte) ;
- **champs du jeu** : `champs: () => ({ version })` les ajoute à chaque événement ; les props d'un appel priment
  toujours sur ceux du kit ;
- `dureeAuto: 'duree_mur_s'` : nom du champ de durée calculé par le kit (`duree_s` par défaut), pour un jeu qui
  envoie lui-même son `duree_s` (Tonnelle) ;
- `ancienneCleCoupee: 'tonnelle.mesureCoupee'` : reprend une fois l'ancien refus (« oui » = coupée), puis l'efface ;
- `attendreReferrer: false` : au premier lancement Android, ne pas retenir les événements pour l'Install Referrer ;
- `portail` : portail du build s'il ne vient pas de `VITE_PLATEFORME` (`__PORTAIL__`) ;
- `brancherErreurs(mesure, version)` : événements `erreur` (cinq par session), à brancher avant les chargements.

Options 0.6.0, toutes facultatives :
- `partiesHier: false` : pas de `parties_hier` dans `session` ; `champEtape: false` : pas de `<type>: id` dans les
  événements d'étape (le jeu envoie l'identifiant lui-même, sous son nom) ;
- `duJourALaFin: false` : pas de `<type>_du_jour` dans les fins, échecs et abandons d'étape, ni de `partie_du_jour`
  dans `partie_fin` (ils restent dans les débuts) ;
- `plateforme: 'android'` pour forcer la plateforme envoyée ; une TWA est reconnue d'elle-même (référent
  `android-app://` ou `?source=twa`, retenu pour la session) ;
- les champs de l'état que le kit ne connaît pas (Frontière : `tuto`) sont gardés ;
- `partieFin` sans partie en cours (jamais commencée, ou déjà finie) n'envoie rien ; `finSansDebut: true` pour
  l'ancien comportement. Les compteurs de parties ne gardent que 14 jours ;
- `active` : ne pas la donner en général. Un build ouvert en local (localhost, 127.0.0.1, hors application) n'envoie
  rien, sauf `VITE_MESURE_URL` ; `active: true` envoie partout, même en local ; `active: false` n'envoie jamais ;
- une étape commencée avant un rechargement garde sa durée à la fin, avec `reprise: true` (jeu fermé compris) ;
- avec `reprendre`, l'ancien champ (`grilles`, `niveaux`) est aussi écrit : un retour à l'ancienne version du jeu
  retrouve ses compteurs du jour.

### pub

La brique `orbite-pub` (0.1.2) vit désormais ici : ne plus la recopier dans `src/pub/`. Seule différence : passer
`env: import.meta.env` (Vite ne remplace pas toujours `import.meta.env` dans un paquet installé).
`pub.bilan()` donne la régie et l'issue de la dernière pub (`montree`, `sans_pub`, `refusee`, `echec`), à joindre
aux événements `pub_pause` et `pub_recompense`.

```ts
import { initPub } from 'orbite-kit/pub';
const pub = await initPub({ jeu: 'tuileau', profil: 'casual', surPause, surReprise, sansPub: () => boutique.avantage('sansPub'), env: import.meta.env });
```

En développement, `?pub=simulee` (ou `?plateforme=simulee`) remplace la régie par un voile « Publicité simulée »
de 1,5 s qui donne toujours la récompense : plus besoin de `pub-simulee.ts` dans le jeu. Jamais en production, ni
pour un jeu enfants.

### Briques des jeux (0.8.0)

Ce que chaque jeu refaisait de son côté. Chaque module est une fabrique sans état global ; tout est injectable.

| Module | Pour | Entrée |
|---|---|---|
| `examen` | code d'accès pour l'examen Google Play (POST /api/v1/examen/verifier, seule l'empreinte est gardée, revérifiée au lancement) | `creerCodeAcces({ jeu, secours })` → `essayer`, `verifier`, `actif` |
| `cycle` | bouton retour Android (pile des fenêtres ouvertes, sinon appli en arrière-plan) et passage en arrière-plan (web et Capacitor, sans doublon). TWA et web : `navigateur: true` passe par l'historique (0.8.1) | `ecouterRetour({ charger, navigateur })`, `surArrierePlan({ quitter, revenir })` |
| `langue` | langue du téléphone, choix retenu, `?lang=`, textes typés (clé manquante = erreur de compilation), pluriels, nombres et dates ; textes à arguments positionnels et listes par `texte(cle)`, repli passager `choisir(l, { retenir: false })` (0.8.1) | `creerLangue({ langues, reference, textes, traductions })` → `t`, `texte`, `choisir` |
| `son` | base Web Audio : contexte paresseux, bus sons et musique (et bus nommés, `bus: ['ambiance']`, 0.8.1), déblocage au premier geste, choix retenus (ou gardés par le jeu : `etatJeu`), silence en arrière-plan | `creerSon({ couperEnArrierePlan })` → `sortieSons()`, `sortieMusique()`, `sortieBus(nom)` |
| `evenements` | événements saisonniers : heure de Paris, fêtes (Pâques, fête des mères…), calendrier intégré remplacé par evenements.json du site s'il est valide | `creerEvenements({ integre, url })` → `actifs`, `prochain`, `charger` |
| `quotidien` | cadeau sur 7 jours, objectifs du jour, défi du jour, série de jours joués ; état simple rangé dans la sauvegarde du jeu | `connexionDuJour`, `objectifsDuJour`, `defiReussi`, `serieJouee` |
| `partage` | partage du téléphone (texte, lien, image), sinon copie ; grilles d'émojis | `partager({ texte, url, fichier })` → `partage`/`copie`/`annule`/`echec` |
| `pwa` | service worker (hors appli et hors dev, après load sauf `attendreChargement: false`) et bouton « Installer » | `enregistrerServiceWorker({ actif: import.meta.env.PROD })`, `creerInstallation()` |
| `reglages` | réglages du joueur typés, valeurs par défaut, validation | `creerReglages({ cle, defauts })` |
| `toast` | petit message temporaire (une seule bulle, aria-live), classes `.toast` / `.vu` ; texte, nœud du DOM ou HTML (`html: true`) | `creerToast()` → `toast(texte \| nœud)` |
| `tuto` | bulles d'aide montrées une seule fois, bulle placée près d'un élément, d'un point `{ x, y }` ou d'un DOMRect (objet dessiné dans un canvas) | `creerTuto({ cle })` → `aMontrer(id)`, `bulle(cible, …)` |
| `version` | comparer des versions, adresse versionnée (cache des sprites), test « version.ts = build.gradle » (x.y.z, x.y ou x) | `comparerVersions`, `urlVersionnee`, `ecartVersion` |
| `marque` | fiche d'identité du jeu (marque.json : nom, description, site, lien de partage, couleur, profil de pub) | `lireMarque(brut)`, `initiale(nom)` |
| `reseau` | fetch avec délai maximal (lecture du corps comprise), appel JSON qui ne lève jamais | `fetchAvecDelai`, `jsonAvecDelai` |
| `perf` | compteur de performances à l'écran (`?fps=1`) | `creerCompteurPerf({ extra })` → `image()`, `afficher()` |
| `pub/blocs` | blocs AdMob du build : vrais en production (`modesProduction`, ['production'] par défaut), de test en développement et en essai (`pubtest`, `demo`) | `blocsAdmob({ recompense }, import.meta.env)` → option `admob` d'initPub |

Chaque fichier commence par sa documentation détaillée, avec les correspondances des copies des jeux.

### Construction (`orbite-kit/vite`) et Android (`android/`)

- `vite.config.ts` : `plugins: pluginsOrbite({ marque: {…}, sprites: true, evenements: true, achatsSimules: true })`
  remplace le remplissage d'index.html (%NOM%, %DESCRIPTION%…), le manifeste, le favicon, l'empreinte des sprites
  (`__SPRITES_V__`), evenements.json et le marqueur `achats-simules.txt`. Sortie identique à celle des jeux : voir
  `vite/README.md`, jeu par jeu.
- Plugins Java de référence (`AchatsPlay` pour Google Play Billing 8, `InstallReferrer`) :
  `node node_modules/orbite-kit/scripts/android.mjs` les copie dans le paquet Java du jeu (`--verifier` : compare
  seulement). Enregistrement dans MainActivity, dépendances Gradle, règles R8 (`android/proguard-orbite.pro`) et
  différences avec chaque ancienne copie : `android/README.md`.

### serveur (dans `server/` du jeu)

La clé du compte de service (`GOOGLE_PLAY_COMPTE_SERVICE`) peut être le JSON ou le chemin d'un fichier monté ; elle est
lue au premier achat et relue tant qu'elle manque. Au démarrage, `await verifier.annoncer()` écrit « achats réels :
vérifiés » ou « achats réels : fermés (raison) ». Aussi : `verifier.lire`, `consommer`, `rembourses`, `jetonAcces`,
`confirmationBloquante`, contrôle du compte (`jetonCompteApp`) : voir MIGRATION.md, 0.5.0 → 0.6.0, points 19 et 20.

```js
import { creerVerificateur, repondreVerification, enTetesCors } from 'orbite-kit/serveur';

const verifier = creerVerificateur({                   // GOOGLE_PLAY_COMPTE_SERVICE : clé JSON du compte de service
  paquet: 'com.orbitestudio.tuileau',
  definitifs: ['tuileau_complet', 'tuileau_sans_pub'],
  consommables: ['tuileau_pieces_s', 'tuileau_pieces_m'],
});

if (p === '/api/achats/verifier') {
  const cors = enTetesCors(req.headers.origin);       // WebView Capacitor seulement
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (limited(`achat:${ip}`, 20)) return send(res, 429, { erreur: 'trop_de_requetes' });
  const r = await repondreVerification(verifier, await readJson(req));
  res.writeHead(r.statut, { ...cors, 'content-type': 'application/json' });
  return res.end(JSON.stringify(r.corps));
}
```

Sans dépendance : le JWT du compte de service est signé par WebCrypto. Rien n'est gardé, ni jeton ni acheteur.

### serveur/compte (liaison gérée par le serveur du jeu)

Pour les jeux dont le serveur détient le secret du site (Cogito, Frontière, Reelix, Interligne, Enluminure, Écluse,
Tuileau, Mosaïste, Plume) :

```js
import { creerLiaison } from 'orbite-kit/serveur/compte';
const orbite = creerLiaison({ jeu: 'enluminure', nom: 'Enluminure' });   // ORBITE_LICENCES_SECRET, ORBITE_LIEN_SECRET…

// POST /api/orbite/lier {code, joueur} → { compte, email, lien } (409/429 : message du site à montrer tel quel)
const r = await orbite.lier(code, joueur); send(res, r.statut, r.corps);
// GET /api/orbite/droits : jeton de lien dans X-Orbite-Lien
if (await orbite.verifierLien(compte, joueur, req.headers['x-orbite-lien']) === 'invalide') return send(res, 403, { erreur: 'lien_invalide' });
const d = await orbite.droits(compte, joueur, { frais });               // { actifs, droits } | { delie } | { …, panne }
send(res, 200, d.delie ? { delie: true } : { complet: d.actifs.includes('enluminure:complet'), ...(d.panne ? { panne: true } : {}) });
// aussi : connexion(code), credits(), confirmerCredits(ids), delier(), jetonV3() (passage v2 → v3), oublier()
```

Mêmes jetons de lien que les copies d'Enluminure et d'Interligne pour le même secret : les appareils déjà reliés
restent valables. Un jeu qui signait autrement garde ses jetons avec `cleLien` et `messageLien` (0.8.2 ; Plume &
Pixel : `messageLien: (c, j) => 'lien|' + c + '|' + j`). Attention : un `cleLien()` vide ne désactive pas les jetons, le
kit signe alors avec une clé dérivée du secret. Aucune dépendance (HMAC par WebCrypto).

## Développer

```bash
npm test            # Vitest
npm run typecheck
npm run build       # dist/ (JavaScript + types)
npm run publier     # tests, build, .tgz, étiquette vX.Y.Z et release GitHub (dépôt propre, gh connecté)
```

Pour essayer une version dans un jeu avant de la publier : `npm pack` ici, puis `npm install <chemin du .tgz>` dans
une copie du jeu (pas dans le dépôt du jeu, qui garderait un chemin local dans son `package.json`).

Migration d'un jeu : [MIGRATION.md](MIGRATION.md).
