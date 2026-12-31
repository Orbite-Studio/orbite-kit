# Plugins natifs Android d'orbite-kit (Capacitor 8)

Copies de référence des deux plugins Java locaux des jeux :

| Fichier | Plugin JS | Côté kit |
|---|---|---|
| `AchatsPlayPlugin.java` | `registerPlugin('AchatsPlay')` | `orbite-kit/achats` (`PluginAchats`, `creerBoutique`) |
| `InstallReferrerPlugin.java` | `registerPlugin('InstallReferrer')` | `orbite-kit/natif` (`PluginReferrer`, `lireInstallReferrer`) |
| `proguard-orbite.pro` | — | règles R8 à inclure |

Les fichiers commencent par `package __PAQUET__;` : le script les écrit dans le paquet du jeu. Ne pas les modifier
dans le jeu (le script les réécrit) ; un correctif se fait ici, puis on recopie dans chaque jeu.

## 1. Copier dans le jeu

Depuis le dossier du jeu :

```sh
node node_modules/orbite-kit/scripts/android.mjs --verifier            # dit ce qui diffère, n'écrit rien (sortie 1 si différent)
node node_modules/orbite-kit/scripts/android.mjs                       # met à jour les plugins que le jeu a déjà
node node_modules/orbite-kit/scripts/android.mjs --plugins achats,referrer   # en ajoute un
```

- Paquet : `--paquet com.orbitestudio.x`, sinon `namespace` d'`android/app/build.gradle`, sinon `package=` du
  manifeste, sinon `appId` de `capacitor.config.ts`, sinon `com.orbitestudio.<--jeu>`.
- Le script n'écrit que dans `android/app/src/main/java/<paquet>/` (dossier qui doit exister, celui de
  `MainActivity.java`) et affiche chaque fichier écrit ou remplacé. `git diff` montre l'ancienne copie.
- Sans `--plugins`, seuls les plugins déjà présents sont mis à jour : ajouter `referrer` sans la dépendance Gradle
  ne compilerait pas.
- Une autre copie du même fichier ailleurs sous `java/` est signalée : la supprimer à la main (ancienne copie dans un
  autre paquet, sinon deux classes enregistrées sous le même nom de plugin).

## 2. Enregistrer dans MainActivity

Plugins locaux (pas dans un paquet npm) : à enregistrer **avant** `super.onCreate`.

```java
@Override
public void onCreate(Bundle savedInstanceState) {
    registerPlugin(AchatsPlayPlugin.class);
    registerPlugin(InstallReferrerPlugin.class); // si le jeu lit le referrer
    super.onCreate(savedInstanceState);
}
```

## 3. Dépendances Gradle (`android/app/build.gradle`)

```gradle
dependencies {
    implementation "com.android.billingclient:billing:8.0.0"          // AchatsPlayPlugin
    implementation "com.android.installreferrer:installreferrer:2.2"  // InstallReferrerPlugin
}
```

Billing 8 : `enablePendingPurchases(PendingPurchasesParams…enableOneTimeProducts())` est obligatoire,
`enableAutoServiceReconnection()` existe, et `queryProductDetailsAsync` rend un `QueryProductDetailsResult`
(`getProductDetailsList()`), pas une liste. Le plugin est écrit pour Billing 8 : il ne compile pas avec Billing 6/7.

Vérification de signature (facultative) : comme Tonnelle, Mosaïste et Teinte, avec la clé publique de licence Play
(Play Console › Monétiser › Configuration de la monétisation › Licences, une ligne `MIIBIjANBgkq…`) :

```gradle
def CLE_LICENCE_PLAY = ''   // vide : aucun achat n'est vérifié
android {
    buildFeatures { buildConfig = true }
    defaultConfig {
        buildConfigField "String", "CLE_LICENCE_PLAY", "\"${CLE_LICENCE_PLAY.trim()}\""
    }
}
```

ou une ressource `<string name="cle_licence_play">MIIB…</string>` (`res/values/`). Sans l'un ni l'autre, le plugin
compile et accepte tous les achats (le champ est lu par réflexion, il n'est plus exigé à la compilation). Ce contrôle
n'est pas une vérification serveur (`verificateurServeur` côté JS reste la vraie défense). Attention : une clé
présente mais mal collée fait refuser **tous** les achats (comportement repris des copies).

## 4. ProGuard / R8

Dans `buildTypes.release` :

```gradle
proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro',
              '../../node_modules/orbite-kit/android/proguard-orbite.pro'
```

Il garde les classes `@CapacitorPlugin` (appelées par réflexion) et le champ `BuildConfig.CLE_LICENCE_PLAY` (lu par
réflexion : sans cette règle, R8 l'enlève et la signature n'est plus vérifiée, sans erreur). Les règles du jeu
(`-keep class com.orbitestudio.<jeu>.** { *; }`) peuvent rester, elles couvrent déjà tout cela.

## 5. Retirer l'ancienne copie

Le script remplace `AchatsPlayPlugin.java` / `InstallReferrerPlugin.java` en place, dans le même paquet : rien à
supprimer en général. Si le jeu avait sa copie dans un autre paquet (signalé par le script), la supprimer, et garder
une seule ligne `registerPlugin(...)` par plugin.

## 6. Ce qui change par rapport à chaque copie

Variantes d'avant (même code dans chaque groupe, au nom du jeu et aux commentaires près) :
**A** 225 lignes (Interligne, Cartolette, Écluse, Enluminure, Guinguelune, Tuileau),
**B** 270 lignes avec signature (Mosaïste, Teinte, Tonnelle), **C** 286 lignes avec abonnements (Palissandre).
`InstallReferrerPlugin.java` : identique à celles de Palissandre et Teinte (paquet et commentaire seulement).

| Comportement | A | B | C | Kit |
|---|---|---|---|---|
| details / achats / acheter / consommer, événement `achatMisAJour` | oui | oui | oui | oui |
| Abonnements : `details({ abonnements })` (prix récurrent, `periode`) | non | non | oui | oui |
| `achats()` lit les abonnements (`abonnement: true`, `abonnementsLus`) | non | non | toujours | toujours (comme C : l'ancien JS de Palissandre n'envoie pas `abonnements`) ; une requête de plus pour A et B, sans effet côté JS |
| `acheter({ abonnement: true })` | non | non | offre de base | `plan` / `offre` du JS respectés, sinon offre de base ; plan ou offre introuvable : rejet (rien acheté d'autre) |
| Signature RSA des achats | non | `BuildConfig.CLE_LICENCE_PLAY` exigé à la compilation | non | facultative : BuildConfig (réflexion) ou ressource `cle_licence_play` ; s'applique aussi aux abonnements |
| Achat à la signature fausse | — | ignoré ; `acheter` → `erreur` (`code: "signature"`) | — | idem |
| Plusieurs achats dans une même mise à jour pendant `acheter` | le 1er répond, les autres attendent le démarrage suivant | idem | idem | l'achat du produit demandé répond ; les autres partent par `achatMisAJour` |
| Mise à jour OK sans achat pendant `acheter` | `{}` sans `etat` (JS : `undefined`) | idem | idem | `etat: 'achete'` sans jeton (JS : « en-attente », repris par l'événement ou au démarrage) |
| Consommable deviné pendant un achat | tout achat de la mise à jour | idem | idem | seulement le produit demandé (ou listé dans `consommables`) |
| Second `acheter` pendant la lecture des produits | possible (le 1er appel perdu) | idem | idem | rejeté (« achat déjà en cours ») |
| `produit` / `jeton` vides | acceptés | idem | idem | rejetés comme absents |
| Billing 8 : achats en attente, reconnexion auto, acknowledge, consume | oui | oui | oui | oui |

Pour les jeux des groupes A et B sans abonnement, rien ne change côté JS (les abonnements listés, aucun en
pratique, sont ignorés : produit hors catalogue). Palissandre (son propre src/natif/achats.ts) : même contrat
qu'avant, plus `plan` / `offre` s'il les envoie un jour.
