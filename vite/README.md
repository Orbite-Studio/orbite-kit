# orbite-kit/vite : plugins de construction communs

Code Node exécuté par Vite au build (pas dans le navigateur) : `vite/index.mjs`, types dans `vite/index.d.ts`.
Modules intégrés de Node seulement, sans dépendre de Vite.

| Plugin | Rôle | Nom Vite |
|---|---|---|
| `marque(o)` | lit marque.json (`lireMarque`), remplace `%NOM%` `%TITRE%` `%DESCRIPTION%` `%COULEUR%` `%INITIALE%` dans index.html, émet et sert `manifest.webmanifest` et, si `favicon`, `favicon.svg`, définit `__VERSION__` (package.json) | `marque` |
| `empreinteSprites(o)` | sha1 (10 car.) de `public/sprites` → define `__SPRITES_V__`, et `?v=` sur les `url('/sprites/…')` du CSS | `version-sprites` (pre) |
| `evenementsJson(o)` | copie `src/evenements/calendrier.json` en `evenements.json` (build et serveur de dev) | `evenements-json` |
| `marqueurAchatsSimules(o)` | mode `demo` ou `VITE_BOUTIQUE_TEST` à `1`/`true` → `achats-simules.txt` (refusé par build.gradle en release) | `marqueur-achats-simules` |
| `pluginsOrbite(o)` | les quatre dans cet ordre : `marque` toujours (sauf `marque: false`), les autres si `true` ou options | |

Aides : `lireMarque(brut)`, `initialeDe(nom)`, `faviconInitiale(initiale, { fond, cadre, lettre })` (icône
« initiale dans un cadre »), `calculerEmpreinte(o)`. Chaque plugin expose ses valeurs dans `api` (`empreinte`,
`marque`, `initiale`…).

## Utilisation

```ts
import { defineConfig } from 'vite';
import { faviconInitiale, pluginsOrbite } from 'orbite-kit/vite';

export default defineConfig({
  plugins: [
    ...pluginsOrbite({
      marque: { favicon: (_m, i) => faviconInitiale(i, { fond: '#f4eee2', cadre: '#b48a35', lettre: '#9e2f25' }) },
      sprites: true,
      evenements: true,
      achatsSimules: true,
    }),
  ],
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
```

La racine du jeu est le dossier courant (`npm run build` le lance depuis le jeu) ; sinon `racine:
fileURLToPath(new URL('.', import.meta.url))`.

## Options

- Toutes : `racine`.
- `marque` : `fichier` (marque.json), `marque` (contenu fourni), `jetons` (ajouts/remplacements, objet ou fonction),
  `favicon` (SVG ou `(marque, initiale) => SVG`), `manifeste` (objet fusionné dans le manifeste par défaut, fonction
  `(marque, defaut) => manifeste` entier, ou `false`), `defineVersion` (`'__VERSION__'` ou `false`), `version`.
  Manifeste par défaut : `name`/`short_name` = nom, `lang: 'fr'`, `start_url: '/'`, `standalone`, `portrait`,
  couleurs = `couleurTheme`, icône `/favicon.svg` si favicon, sinon `/icone-192.png` et `/icone-512.png`. Sérialisé
  `JSON.stringify(…, null, 1)` comme avant. Un jeton dont la valeur manque (`%TITRE%` sans `titreStore`) reste tel quel.
- `empreinteSprites` : `dossier` (`public/sprites`), `parcours` (`'recursif'` par défaut, `'plat'` = Guinguelune),
  `longueur` (10), `empreinte` (imposée), `define` (`'__SPRITES_V__'` ou `false`), `css` (true), `prefixeUrl`
  (`/sprites/`), `relatif` (portails : `../sprites/…`). Dossier absent : empreinte `0` (comme Tonnelle).
- `evenementsJson` : `source`, `fichier`, `facultatif` (calendrier absent : rien au lieu d'une erreur).
- `marqueurAchatsSimules` : `modes` (`['demo']`), `variable` (`VITE_BOUTIQUE_TEST`), `fichier`.

**marque.json doit avoir `nom`** (même règle que `orbite-kit/marque`), sinon le build s'arrête ; `site` peut manquer (vide).
`couleurTheme` mal formée (pas `#rrggbb`) est retirée : le manifeste n'a alors plus de couleurs.

## Jeu par jeu

À supprimer partout où c'est repris : `empreinteSprites()`/`empreinte()`, `versionSprites()`, `marquePlugin()`,
`marqueurAchatsSimules()`, la lecture de `marque.json`, `initiale`, et les entrées `__VERSION__` / `__SPRITES_V__`
de `define` (les autres define restent). Les empreintes ont été vérifiées identiques sur les sprites réels
d'Interligne, Enluminure, Mosaïste, Teinte, Tuileau, Tonnelle et Guinguelune.

- **Interligne** : `pluginsOrbite({ marque: { favicon: (_m, i) => faviconInitiale(i, { fond: '#f4eee2', cadre: '#b48a35', lettre: '#9e2f25' }) }, sprites: true, evenements: true, achatsSimules: true })`. Aucune différence.
- **Enluminure** : idem, couleurs `#f3ead8`, `#b8892e`, `#a8322a`, sans `achatsSimules`. Aucune différence.
- **Teinte** : `marque: { favicon: (m) => <son SVG de fiole, avec m.couleurTheme>, manifeste: (m, d) => ({ ...d, name: m.titreStore }) }`, `sprites: { relatif: !!portail }`, `evenements: { facultatif: true }`. Garder `infoBuild` (build-info.json, AdMob). Aucune différence.
- **Mosaïste** : comme Teinte sans favicon, `manifeste: (m, d) => ({ ...d, name: m.titreStore, icons: [192, 512].map(n => ({ src: \`./icone-${n}.png\`, sizes: \`${n}x${n}\`, type: 'image/png', purpose: 'any' })) })`. Garder `infoBuild`. Aucune différence.
- **Tuileau** : `marque: { manifeste: { icons: [{ src: '/sprites/icone-192.png', sizes: '192x192', type: 'image/png' }] } }, sprites: { css: false }, evenements: true`. Aucune différence (avec `css: true`, les url('/sprites/…') de son CSS gagneraient `?v=`).
- **Tonnelle** : comme Tuileau avec `orientation: 'any'` dans `manifeste`, sans `evenements`. Garder `infoBuild`. Aucune différence.
- **Guinguelune** : `marque: {}`, `sprites: { parcours: 'plat', css: false }`. Garder son `build-info.json` (configResolved + generateBundle dans un petit plugin à elle). Différence : `%INITIALE%` et `%TITRE%` sont maintenant remplacés s'ils figurent dans index.html (ce n'est pas le cas).
- **Écluse** : `pluginsOrbite({ marque: false, achatsSimules: true })` ou `[marqueurAchatsSimules()]`. Aucune différence.
- **Palissandre** : `marque: { favicon: '<svg…dé…>', manifeste: (m) => ({ id: '/', name: m.titreStore, … }) }` (son manifeste entier, ordre des clés conservé). Garder `writeBundle` (sw.js) dans un plugin à part, et `modeBuildPlugin`, `texturesPocPlugin`. Pas d'empreinte. Aucune différence.
- **Cartolette** : `marque: { manifeste: (m) => ({ name: m.titreStore, short_name: m.nom, lang: 'fr', start_url: './', display: 'standalone', orientation: 'any', background_color: m.couleurTheme, theme_color: m.couleurTheme, icons: [{ src: './sprites/icone.webp', sizes: '512x512', type: 'image/webp' }] }) }`. Garder `androidPlugin`. Aucune autre différence.
- **Naguère** : `marque: { manifeste: (m) => ({ name: m.nom, short_name: m.nom, description: m.description, lang: 'fr', start_url: '.', display: 'standalone', background_color: '#ffffff', theme_color: m.couleurTheme, icons: [{ src: 'images/icone.webp', sizes: '1024x1024', type: 'image/webp' }] }) }`. Garder ses empreintes par image (`__EMPREINTES__`), `horsLigne`, `infoAndroid`. Différence : son manifeste était aussi servi tel quel en dev ; inchangé.

Non repris (propres à chaque jeu) : `build-info.json` / `mode-build.json` (garde AdMob et boutique de test de
Guinguelune, Mosaïste, Teinte, Tonnelle, Palissandre, Cartolette, Naguère), service workers, builds Android
partiels, portails.
