# orbite-kit — les briques communes des jeux Orbite Studio

Un paquet que chaque jeu installe, au lieu de recopier ses fichiers d'un jeu à l'autre. Conception et choix de
distribution : [CONCEPTION.md](CONCEPTION.md) (validée le 30/12/2026).

| Module | Version 0.1.0 | Rôle |
|---|---|---|
| `orbite-kit/stockage` | ✅ | `localStorage` / `sessionStorage` sans exception (navigation privée, iframes, stockage plein) |
| `orbite-kit/compte` | ✅ | Lien avec le compte Orbite : identifiant d'appareil, aller-retour vers orbitestudio.com, droits, déliaison |
| `orbite-kit/compte-v3` | 0.2.0, pas encore publiée | Compte Orbite **contrat v3** : le jeu parle directement à orbitestudio.com (PKCE, jeton d'appareil), sans serveur relais |
| `orbite-kit/sauvegarde` | ✅ | Sauvegarde en ligne sur le compte Orbite : révisions, envoi différé, conflits 409, fusion, suppressions |
| `serveur`, `mesure`, `pub`, `achats` | à venir | voir CONCEPTION.md |

Aucune dépendance d'exécution. Aucun état gardé au niveau des modules : tout vit dans les objets créés par le jeu,
et le stockage, `fetch` et `location` sont relus à chaque appel. Les tests d'un jeu peuvent donc les remplacer
(`vi.stubGlobal`) et recharger leurs modules comme avant.

## Installer dans un jeu

```json
"dependencies": {
  "orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/v0.1.0/orbite-kit-0.1.0.tgz"
}
```

Puis `npm install`. Ni jeton ni `git` ne sont nécessaires, en local, en CI comme dans Docker. Les modules du jeu (web)
sont intégrés au build par Vite, donc le Dockerfile ne change pas.

## Utiliser

### stockage

```ts
import { store, session } from 'orbite-kit/stockage';
store.set('tuileau.joueur', id);          // vrai si gardé ; store.plein dit si c'est faute de place
const r = store.json('tuileau.reglages', { son: true });
```

`store` a les mêmes méthodes que le `src/stockage.ts` des jeux (`get`, `set`, `remove`, `json`), plus `ecrireJson`.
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

Contrat côté site : « Sauvegardes » dans `site/deploy/README-licences.md`. L'API du jeu relaie
`/api/orbite/sauvegardes`, `/ecrire` et `/supprimer` (pour l'instant, voir `server/orbite.mjs` de Plume & Pixel ; ce
sera le module `serveur`).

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
