// Types des plugins Vite d'orbite-kit (vite/index.mjs). Forme structurelle minimale d'un plugin Vite, sans importer
// 'vite' : le kit ne l'a pas en dépendance directe ; ces objets s'acceptent tels quels dans `plugins` d'un jeu.

/** Contexte des hooks de génération (Rollup) dont se servent les plugins. */
export interface ContexteEmission {
  emitFile(fichier: { type: 'asset'; fileName: string; source: string | Uint8Array }): string;
}

/** Ce qu'utilisent les plugins du serveur de développement de Vite. */
export interface ServeurDev {
  middlewares: {
    use(chemin: string, gestionnaire: (requete: unknown, reponse: { setHeader(nom: string, valeur: string): unknown; end(contenu?: unknown): unknown }) => void): unknown;
  };
}

/** Ce qu'utilisent les plugins de la configuration résolue de Vite. */
export interface ConfigResolue {
  mode: string;
  env?: Record<string, unknown>;
}

/** Plugin Vite (forme minimale). `api` expose les valeurs calculées. */
export interface PluginOrbite<Api = unknown> {
  name: string;
  enforce?: 'pre' | 'post';
  config?(): { define: Record<string, string> } | null;
  configResolved?(config: ConfigResolue): void;
  configureServer?(serveur: ServeurDev): void;
  transform?(code: string, id: string): string | null;
  transformIndexHtml?(html: string): string;
  generateBundle?(this: ContexteEmission): void;
  api: Api;
}

/** marque.json tel que le lit lireMarque (même format que orbite-kit/marque ; les autres champs restent permis). */
export interface Marque {
  nom: string;
  description: string;
  /** Hôte du jeu, sans https:// (« interligne.orbitestudio.com »). */
  site: string;
  /** Adresse des partages ; par défaut le site. */
  lienPartage: string;
  /** #rrggbb ; retirée si mal formée. */
  couleurTheme?: string;
  titreStore?: string;
  [champ: string]: unknown;
}

/** Commun à toutes les options : dossier du jeu (par défaut le dossier courant). */
export interface OptionsRacine {
  racine?: string;
}

export interface OptionsMarque extends OptionsRacine {
  /** Fichier de marque, relatif à la racine (par défaut marque.json). */
  fichier?: string;
  /** Contenu de marque.json fourni directement (remplace la lecture du fichier ; passé aussi par lireMarque). */
  marque?: Record<string, unknown>;
  /** Jetons ajoutés ou remplacés dans index.html (« %SITE% » → valeur) ; une valeur non textuelle est ignorée. */
  jetons?: Record<string, unknown> | ((marque: Marque) => Record<string, unknown>);
  /** SVG de l'onglet, servi et émis en favicon.svg ; sans lui, pas de favicon.svg (et icônes PNG par défaut). */
  favicon?: string | ((marque: Marque, initiale: string) => string);
  /** Champs remplacés ou ajoutés au manifeste par défaut, ou fonction qui rend le manifeste entier, ou false (aucun). */
  manifeste?: false | Record<string, unknown> | ((marque: Marque, defaut: Record<string, unknown>) => Record<string, unknown>);
  /** Nom du define de la version (par défaut __VERSION__), ou false pour ne rien définir. */
  defineVersion?: string | false;
  /** Version (par défaut celle de package.json à la racine). */
  version?: string;
}

export interface OptionsEmpreinte extends OptionsRacine {
  /** Dossier haché, relatif à la racine (par défaut public/sprites). */
  dossier?: string;
  /** « recursif » (par défaut) : chemins relatifs et contenus de tout le dossier ; « plat » : premier niveau, noms et contenus. */
  parcours?: 'recursif' | 'plat';
  /** Longueur de l'empreinte hexadécimale (par défaut 10). */
  longueur?: number;
}

export interface OptionsSprites extends OptionsEmpreinte {
  /** Empreinte imposée (sinon calculée). */
  empreinte?: string;
  /** Nom du define (par défaut __SPRITES_V__), ou false. */
  define?: string | false;
  /** Ajouter ?v= aux url() du CSS (par défaut true). */
  css?: boolean;
  /** Préfixe des url() réécrites (par défaut /sprites/). */
  prefixeUrl?: string;
  /** Build à chemins relatifs (portails) : le CSS pointe vers ../sprites/… */
  relatif?: boolean;
}

export interface OptionsEvenements extends OptionsRacine {
  /** Calendrier copié, relatif à la racine (par défaut src/evenements/calendrier.json). */
  source?: string;
  /** Nom du fichier servi et émis (par défaut evenements.json). */
  fichier?: string;
  /** Calendrier absent : rien n'est émis au lieu d'une erreur de build. */
  facultatif?: boolean;
}

export interface OptionsAchatsSimules {
  /** Modes Vite aux achats simulés (par défaut ['demo']). */
  modes?: string[];
  /** Variable d'environnement qui les active à 1 ou true (par défaut VITE_BOUTIQUE_TEST). */
  variable?: string;
  /** Marqueur émis (par défaut achats-simules.txt, nom attendu par build.gradle). */
  fichier?: string;
}

export interface OptionsOrbite extends OptionsRacine {
  /** Actif par défaut ; false pour s'en passer. */
  marque?: boolean | OptionsMarque;
  sprites?: boolean | OptionsSprites;
  evenements?: boolean | OptionsEvenements;
  achatsSimules?: boolean | OptionsAchatsSimules;
}

/** Lit marque.json : nom et site obligatoires (erreur sinon), mêmes valeurs par défaut que orbite-kit/marque. */
export function lireMarque(brut: unknown): Marque;
export function initialeDe(nom: string): string;
export function faviconInitiale(initiale: string, couleurs: { fond: string; cadre: string; lettre: string }): string;
export function marque(o?: OptionsMarque): PluginOrbite<{ marque: Marque; initiale: string }>;
export function calculerEmpreinte(o?: OptionsEmpreinte): string;
export function empreinteSprites(o?: OptionsSprites): PluginOrbite<{ empreinte: string }>;
export function evenementsJson(o?: OptionsEvenements): PluginOrbite<{ source: string }>;
export function marqueurAchatsSimules(o?: OptionsAchatsSimules): PluginOrbite<{ simules(): boolean }>;
export function pluginsOrbite(o?: OptionsOrbite): PluginOrbite[];
