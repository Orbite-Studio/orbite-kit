# orbite-kit : conception (validée le 30/12/2026)

Un seul paquet que chaque jeu installe pour avoir le stockage, le compte Orbite, la sauvegarde en ligne, la pub, les
achats et la mesure, au lieu de les recopier. À valider avant d'écrire le code.

## Ce qui existe aujourd'hui

| Brique | Où | État |
|---|---|---|
| Stockage sûr (`store.get/set/json`) | `src/stockage.ts` de 11 jeux | 2 variantes (Corsaven sait dire « plein ») ; Plume n'en a pas et appelle `localStorage` en direct |
| Pub | `outils/orbite-pub`, recopiée dans `src/pub/` par `scripts/copier.mjs` | 0.1.2, testée ; les copies vieillissent jeu par jeu |
| Mesure | `src/mesure.ts` de 16 jeux | 16 fichiers tous différents ; même cœur (session, retour, source, tampon, `sendBeacon`), événements propres à chaque jeu |
| Compte Orbite | `src/orbite.ts` + `server/` | 2 protocoles : Plume (POST, jeton de lien dans le corps, `/relier`) et Écluse/Tuileau (GET, en-tête `X-Orbite-Lien`, `/lier`, mode « connexion », crédits) |
| Sauvegarde en ligne | Plume seulement (`nuage.ts`, `nuage-fusion.ts`) | Neuve ; liée aux profils et à `store.ts` de Plume |

## Modules

Un paquet, une entrée par module (`orbite-kit/stockage`, `orbite-kit/compte`…). Un jeu n'importe que ce qu'il utilise :
un jeu pour enfants n'embarque jamais le code pub.

| Module | Rôle | Ce que le jeu fournit |
|---|---|---|
| `stockage` | `localStorage` / `sessionStorage` sans exception (navigation privée, iframes, plein) | rien ; les clés restent celles du jeu |
| `compte` | Lien avec le compte Orbite : identifiant d'appareil, aller-retour vers orbitestudio.com, droits, déliaison | `jeu`, ses clés de stockage, le préfixe d'appareil ; ses textes et ce qu'il débloque restent chez lui |
| `sauvegarde` | Version générique de `nuage.ts` : suivi des révisions, envoi différé, conflit 409, fusion, suppression, état pour l'écran | ses emplacements (lire, écrire, lister, adopter un emplacement venu d'ailleurs), une version de format, `decoder` (migration) et `fusionner` |
| `serveur` | Côté API du jeu (`.mjs`) : appels v2 à orbitestudio.com, jeton de lien, routes `/api/orbite/*` et `/api/orbite/sauvegardes*` | secret, produit(s), clé HMAC, nom affiché |
| `mesure` | Cœur commun : `session`, `retour`, `session_fin`, source/campagne, `test`, tampon, `sendBeacon`, coupure par le joueur ou les parents | `jeu`, plateforme ; ses propres événements via `mesure.evenement(nom, props)` |
| `pub` | `orbite-pub` tel quel, déplacé ici (fin de `copier.mjs`) | comme aujourd'hui (`initPub`) |
| `achats` | Achats Google Play (Capacitor) et liens/crédits de la boutique Orbite | ses produits |

Règles :
- **Rien ne change pour le joueur.** Les clés de stockage, les routes et les formats restent ceux du jeu. Un jeu qui
  adopte le kit garde ses données.
- **Le protocole de Plume devient le standard** du kit (POST, jeton de lien dans le corps). Écluse et Tuileau
  passeront dessus plus tard, client et serveur ensemble, avec une transition comme celle de Plume.
- Pas de dépendance d'exécution ; TypeScript strict (`noUnusedLocals`…), sans DOM obligatoire dans les tests.

Ordre : `stockage`, `compte`, `sauvegarde` maintenant (tirés de Plume, sans changer son comportement), puis `serveur`,
`mesure`, `pub`, `achats`.

## Distribution

**Recommandé :** un dépôt public `Orbite-Studio/orbite-kit`. Chaque version est une étiquette `vX.Y.Z` avec, en pièce
jointe de la release GitHub, le paquet construit (`orbite-kit-X.Y.Z.tgz`, JavaScript + types). Le jeu le déclare par son
adresse :

```json
"orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.1.0/orbite-kit-0.1.0.tgz"
```

- **Sans registre ni jeton :** `npm ci` le télécharge comme n'importe quel paquet, et `package-lock.json` garde son
  empreinte. Les builds Docker et la CI marchent tels quels. `node:22-alpine` n'a pas `git`, et ce n'est pas un
  problème ici.
- **Version figée par jeu :** monter de version, c'est changer l'adresse puis lancer `npm install`. Un jeu ne bouge
  que quand on le décide.
- **Publier :** `npm run publier` dans le kit (tests, construction, `npm pack`, `gh release create`).
- **Côté serveur :** l'image finale des jeux ne copie que `server/` et `dist/`. Les jeux qui utilisent
  `orbite-kit/serveur` ajoutent une ligne au Dockerfile :
  `COPY --from=build /app/node_modules/orbite-kit ./node_modules/orbite-kit`.
- **Dépôt public :** le code ne contient aucun secret (les secrets restent chez l’hébergeur des jeux). Il montre seulement comment
  nos jeux parlent à orbitestudio.com, et le site vérifie déjà tout côté serveur.

| | Script de copie (aujourd'hui) | Dépendance GitHub `github:…#v0.1.0` | GitHub Packages | **Release `.tgz` (recommandé)** |
|---|---|---|---|---|
| Jeton en CI / Docker | non | non | **oui** (`NODE_AUTH_TOKEN`, même pour lire) | non |
| `git` dans l'image | non | **oui** (absent d'alpine) | non | non |
| Version connue par jeu | fichier `LISEZMOI.md` | `package-lock` | `package-lock` | `package-lock` |
| Correctif dans N jeux | recopier N fois, rien n'empêche de modifier la copie | changer l'étiquette | `npm update` | changer l'adresse |
| Construction du kit | aucune (sources copiées) | `dist/` à commiter | à la publication | à la publication |
| Coût | nul | faible | `.npmrc` + jeton dans chaque dépôt et secret CI | un script de publication |

## Migration d'un jeu (le premier : Plume & Pixel)

Une note par module (`MIGRATION.md`) donnera les étapes et ce qu'on vérifie : même clés, mêmes routes, tests du jeu
inchangés et verts.
