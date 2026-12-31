// Fonctions de l'application Android (Capacitor) communes aux jeux : demande d'avis Google Play, rappel quotidien par
// notification locale, retour du rattachement au compte Orbite par App Link, liens du jeu (invitations). Sur le web,
// tout est inerte.
//
// Le kit ne dépend d'aucun plugin : le jeu passe la fonction qui charge le sien (import dynamique), par exemple
//   charger: pluginDe(() => import('@capacitor-community/in-app-review'), 'InAppReview')
// pour que le plugin ne soit chargé que dans l'application, et que les jeux sans application n'aient rien à installer.
//
// Piège : un plugin Capacitor est un proxy qui répond à toutes les propriétés, `then` compris. Une promesse qui se
// résout avec lui (`import(…).then(m => m.InAppReview)`, `async () => registerPlugin(…)`) ne se résout jamais.
// pluginDe et sansThen le neutralisent ; une fonction qui rend le plugin directement (sans promesse) marche aussi.
import { estAndroid, estNatif } from './plateforme.js';
import { store, type Stockage } from './stockage.js';
import type { CompteOrbite, RetourV3 } from './compte-v3.js';

/** Fonction qui charge un plugin : une promesse (import dynamique), ou le plugin lui-même. */
export type Chargeur<T> = () => Promise<T> | T;

/**
 * Le même objet, sans `then` : une promesse peut se résoudre avec lui (plugin Capacitor, proxy « thenable »). Une
 * propriété figée (non configurable et non modifiable, objet gelé) est rendue telle quelle, `then` compris : un Proxy
 * qui rendrait autre chose lèverait une erreur (invariant des Proxy).
 */
export function sansThen<T extends object>(p: T): T {
  return new Proxy(p, {
    get(t, k) {
      const d = Reflect.getOwnPropertyDescriptor(t, k);
      if (d && !d.configurable && ('value' in d ? !d.writable : d.get === undefined)) return Reflect.get(t, k);
      if (k === 'then') return undefined;
      const v = Reflect.get(t, k) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

/** Chargeur d'un plugin exporté par un module : pluginDe(() => import('@capawesome/capacitor-app-update'), 'AppUpdate'). */
export function pluginDe<M, K extends keyof M>(importer: () => Promise<M>, nom: K): () => Promise<M[K]> {
  return () => importer().then((m) => { const v = m[nom]; return (v && typeof v === 'object' ? sansThen(v as object) : v) as M[K]; });
}

/** Délai au-delà duquel un chargement est déclaré bloqué (plugin rendu dans une promesse sans sansThen). */
const BLOQUE_MS = 10_000;

/** Charge un plugin, qu'il soit rendu directement ou par une promesse ; erreur claire s'il ne vient jamais. */
/**
 * Charge un plugin : rendu directement, il est emballé (sansThen) ; dans une promesse, attendu au plus `delaiMs`
 * (10 s), puis erreur claire (proxy Capacitor rendu dans une promesse sans pluginDe).
 */
export async function charge<T>(f: Chargeur<T>, delaiMs = BLOQUE_MS): Promise<T> {
  const r = f();
  if (!(r instanceof Promise)) return (r && typeof r === 'object' ? sansThen(r as object) : r) as T;
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([r, new Promise<never>((_, non) => {
      t = setTimeout(() => non(new Error('orbite-kit/natif : le plugin ne se charge pas. Un plugin Capacitor rendu dans une promesse la bloque : utilisez pluginDe(…) ou sansThen(…).')), delaiMs);
    })]);
  } finally { clearTimeout(t); }
}
const memo = <T>(f: Chargeur<T>): (() => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= charge(f).catch((e: unknown) => { p = null; if (typeof console !== 'undefined') console.warn(e); throw e; }));
};

// ———————————————————————————————————————————————————————————— avis

export interface PluginAvis { requestReview(): Promise<void> }
export interface OptionsAvis {
  charger: Chargeur<PluginAvis>;
  disponible?: () => boolean;
  /** Clé de l'état des demandes ('orbite.note', commune aux jeux qui l'avaient déjà). */
  cle?: string;
  regles?: ReglesNote;
  stockage?: Stockage;
  maintenant?: () => number;
}

/**
 * Demande d'avis de Google Play (In-App Review). Google décide seul d'afficher la fenêtre (quota) et ne dit pas si un
 * avis a été laissé : ne rien promettre en échange, ne pas demander « avez-vous aimé ? » avant, et ne l'appeler qu'à
 * un moment calme (après une réussite).
 */
export function creerAvis(o: OptionsAvis) {
  const disponible = o.disponible ?? estAndroid;
  const charger = memo(o.charger);
  const ls = o.stockage ?? store;
  const cle = o.cle ?? 'orbite.note';
  const now = o.maintenant ?? (() => Date.now());
  let sessionComptee = false;
  const lire = (): EtatNote => {
    const e = ls.json<Partial<EtatNote> | null>(cle, null);
    if (e && typeof e.premier === 'number')
      return { premier: e.premier, sessions: Number(e.sessions) || 0, version: e.version ?? null, derniere: Number(e.derniere) || 0 };
    return { premier: now(), sessions: 0, version: null, derniere: 0 };
  };
  const demander = async (): Promise<void> => {
    if (!disponible()) return;
    try { await (await charger()).requestReview(); } catch { /* Play Store absent, hors ligne */ }
  };
  return {
    disponible,
    /** Ouvre (peut-être) la fenêtre d'avis, sans règle. Ne lève jamais d'erreur. */
    demander,
    /** État des demandes (premier lancement, sessions, dernière version et date de demande). */
    etat: lire,
    /** À appeler une fois au démarrage : compte la session, retient le premier lancement. */
    compterSession(): void {
      if (sessionComptee) return;
      sessionComptee = true;
      const e = lire();
      ls.ecrireJson(cle, { ...e, sessions: e.sessions + 1 });
    },
    /** Les règles permettent-elles de demander l'avis maintenant pour cette version ? */
    opportune: (version: string): boolean => noteOpportune(lire(), version, now(), o.regles),
    /**
     * Après une réussite (écran de fin affiché, jamais pendant une partie) : demande l'avis si les règles le
     * permettent, et envoie « note_demandee ». Vrai si la demande est partie. Règlement Google Play : aucune
     * récompense contre une note, aucune question préalable qui trierait les joueurs.
     *
     * La version et la date sont retenues dès l'appel, avant même le chargement du plugin : Google ne dit ni si la
     * fenêtre s'est affichée ni si un avis a été laissé, et un plugin absent ou hors ligne ne doit pas faire
     * redemander à chaque réussite. Une demande ratée compte donc comme faite pour cette version.
     */
    proposer(version: string, mesurer?: Mesurer, props: Record<string, string | number | boolean> = {}, delaiMs = 1500): boolean {
      if (!disponible()) return false;
      const e = lire();
      if (!noteOpportune(e, version, now(), o.regles)) return false;
      ls.ecrireJson(cle, { ...e, version, derniere: now() });
      try { mesurer?.('note_demandee', { ...props, version, sessions: e.sessions }); } catch { /* */ }
      setTimeout(() => void demander(), delaiMs);
      return true;
    },
  };
}

// ———————————————————————————————————————————————————————————— rappel quotidien

/** Ce que le kit utilise de @capacitor/local-notifications. */
export interface PluginNotifications {
  checkPermissions(): Promise<{ display: string }>;
  requestPermissions(): Promise<{ display: string }>;
  createChannel(c: { id: string; name: string; importance?: number; visibility?: number }): Promise<void>;
  cancel(o: { notifications: { id: number }[] }): Promise<void>;
  schedule(o: { notifications: unknown[] }): Promise<unknown>;
}

export interface OptionsRappel {
  charger: Chargeur<PluginNotifications>;
  /** Identifiant fixe : reprogrammer remplace le précédent. */
  id: number;
  /** Canal Android 8+ (identifiant) et son nom affiché dans les réglages du téléphone. */
  canal: string;
  nomCanal: string;
  /** Petite icône blanche du dossier android (res/drawable), par exemple 'ic_stat_tuileau'. */
  icone?: string;
  disponible?: () => boolean;
}

/** Heure et minute valides (0-23, 0-59), entières. */
export function horaire(heure: number, minute: number): { hour: number; minute: number } {
  const borne = (v: number, max: number) => Math.min(max, Math.max(0, Math.floor(Number.isFinite(v) ? v : 0)));
  return { hour: borne(heure, 23), minute: borne(minute, 59) };
}

/** Autorisation des notifications (Android 13+ : fenêtre du système). Vrai si accordée ; jamais d'erreur. */
async function autoriserNotifications(disponible: () => boolean, charger: () => Promise<PluginNotifications>): Promise<boolean> {
  if (!disponible()) return false;
  try {
    const n = await charger();
    let { display } = await n.checkPermissions();
    if (display === 'prompt' || display === 'prompt-with-rationale') ({ display } = await n.requestPermissions());
    return display === 'granted';
  } catch { return false; }
}

/** Crée le canal Android une fois (erreur ignorée). */
function canalUneFois(o: { canal: string; nomCanal: string }): (n: PluginNotifications) => Promise<void> {
  let cree = false;
  return async (n) => {
    if (cree) return;
    await n.createChannel({ id: o.canal, name: o.nomCanal, importance: 3, visibility: 1 }).catch(() => undefined);
    cree = true;
  };
}

/**
 * Rappel quotidien par notification locale, programmée sur le téléphone (rien ne part d'un serveur). Alarme inexacte :
 * pas de permission d'alarme exacte à déclarer.
 */
export function creerRappel(o: OptionsRappel) {
  const disponible = o.disponible ?? estNatif;
  const charger = memo(o.charger);
  const canal = canalUneFois(o);
  return {
    disponible,
    /** Demande l'autorisation (Android 13+ : fenêtre du système). Vrai si accordée. */
    autoriser: (): Promise<boolean> => autoriserNotifications(disponible, charger),
    /**
     * Programme le rappel tous les jours à heure:minute (heure du téléphone). Remplace le précédent. `donnees` :
     * rendues au jeu quand le joueur touche la notification (`extra` de localNotificationActionPerformed).
     */
    async programmer(heure: number, minute: number, titre: string, texte: string, donnees?: Record<string, unknown>): Promise<void> {
      if (!disponible()) return;
      try {
        const n = await charger();
        await canal(n);
        await n.cancel({ notifications: [{ id: o.id }] }).catch(() => undefined);
        await n.schedule({
          notifications: [{
            id: o.id, title: titre, body: texte, channelId: o.canal,
            ...(o.icone ? { smallIcon: o.icone } : {}),
            // alarme inexacte : sinon le plugin 8.3+ ouvre « Alarmes et rappels » sur Android 12+ (ignoré avant 8.3)
            isExactNotification: false,
            ...(donnees ? { extra: donnees } : {}),
            schedule: { on: horaire(heure, minute), repeats: true, allowWhileIdle: false },
          }],
        });
      } catch { /* autorisation refusée ou plugin absent : pas de rappel */ }
    },
    async annuler(): Promise<void> {
      if (!disponible()) return;
      try { await (await charger()).cancel({ notifications: [{ id: o.id }] }); } catch { /* */ }
    },
  };
}

export interface OptionsRappels extends Omit<OptionsRappel, 'id'> {
  /** Identifiant du premier rappel (7100) ; les suivants : base + 1, base + 2… */
  base?: number;
  /** Nombre de rappels au plus (3) : au-delà, la liste est coupée. */
  max?: number;
  maintenant?: () => number;
}

/** Un rappel ponctuel : quand (Date ou ms), textes, et données rendues au jeu quand le joueur touche la notification. */
export interface RappelPonctuel { quand: Date | number; titre: string; texte: string; donnees?: Record<string, unknown> }

/**
 * Plusieurs rappels ponctuels (par exemple jusqu'à 3 par jour), chacun une seule fois, à l'heure donnée. Programmer
 * une liste annule la précédente (identifiants base à base + max - 1). Les moments passés sont sautés.
 */
export function creerRappels(o: OptionsRappels) {
  const disponible = o.disponible ?? estNatif;
  const charger = memo(o.charger);
  const canal = canalUneFois(o);
  const base = o.base ?? 7100, max = Math.max(0, Math.floor(o.max ?? 3));
  const now = o.maintenant ?? (() => Date.now());
  const tous = () => Array.from({ length: max }, (_, i) => ({ id: base + i }));
  return {
    disponible,
    /** Demande l'autorisation (Android 13+ : fenêtre du système). Vrai si accordée. */
    autoriser: (): Promise<boolean> => autoriserNotifications(disponible, charger),
    /** Remplace les rappels programmés par cette liste. Ne lève jamais d'erreur. */
    async programmer(liste: readonly RappelPonctuel[]): Promise<void> {
      if (!disponible()) return;
      try {
        const n = await charger();
        await canal(n);
        await n.cancel({ notifications: tous() }).catch(() => undefined);
        const t = now();
        const notifications = liste
          .map((r) => ({ r, at: r.quand instanceof Date ? r.quand.getTime() : Number(r.quand) }))
          .filter((x) => Number.isFinite(x.at) && x.at > t)
          .slice(0, max)
          .map(({ r, at }, i) => ({
            id: base + i, title: r.titre, body: r.texte, channelId: o.canal,
            ...(o.icone ? { smallIcon: o.icone } : {}),
            // alarme inexacte : sinon le plugin 8.3+ ouvre « Alarmes et rappels » sur Android 12+ (ignoré avant 8.3)
            isExactNotification: false,
            ...(r.donnees ? { extra: r.donnees } : {}),
            schedule: { at: new Date(at), allowWhileIdle: false },
          }));
        if (notifications.length) await n.schedule({ notifications });
      } catch { /* autorisation refusée ou plugin absent : pas de rappel */ }
    },
    async annuler(): Promise<void> {
      if (!disponible()) return;
      try { await (await charger()).cancel({ notifications: tous() }); } catch { /* */ }
    },
  };
}

// ———————————————————————————————————————————————————————————— retour d'App Link (compte Orbite v3)

/** Ce que le kit utilise de @capacitor/app. */
export interface PluginApp {
  addListener(e: 'appUrlOpen', f: (d: { url: string }) => void): Promise<{ remove(): Promise<void> }>;
  getLaunchUrl?(): Promise<{ url?: string } | undefined>;
}

/** Ce que le kit utilise de @capacitor/browser (onglet de navigateur dans l'app : Custom Tab sur Android). */
export interface PluginNavigateur {
  open(o: { url: string }): Promise<void>;
  close?(): Promise<void>;
}

/**
 * Pour compteOrbite({ ouvrirAppli: ouvrirNavigateur(pluginDe(() => import('@capacitor/browser'), 'Browser')) }) :
 * orbitestudio.com s'ouvre dans un onglet de navigateur au-dessus du jeu, au lieu de quitter l'app. Le retour par App
 * Link revient dans l'activité du jeu (launchMode="singleTask"), ce qui retire l'onglet ; ecouterRetourApp({
 * navigateur }) le ferme aussi explicitement. Plugin absent : location.assign (le navigateur du téléphone).
 */
export function ouvrirNavigateur(charger: Chargeur<PluginNavigateur>): (url: string) => Promise<void> {
  const plugin = memo(charger);
  return async (url) => {
    try { await (await plugin()).open({ url }); } catch { globalThis.location?.assign(url); }
  };
}

export interface OptionsRetourApp {
  charger: Chargeur<PluginApp>;
  compte: Pick<CompteOrbite, 'terminerRetour'>;
  /** Résultat du rattachement (comme compte.terminerRetour() sur le web). */
  surRetour(r: RetourV3): void;
  disponible?: () => boolean;
  /**
   * Le plugin @capacitor/browser, si relier() a ouvert orbitestudio.com dans un onglet (ouvrirNavigateur) : l'onglet
   * est fermé dès qu'un retour est traité (close, sans effet s'il est déjà fermé).
   */
  navigateur?: Chargeur<PluginNavigateur>;
}

/**
 * Dans l'application, orbitestudio.com renvoie le parent vers https://<site du jeu>/?orbite=retour&code=…, qu'Android
 * ouvre dans l'application (App Link, assetlinks.json sur le site du jeu). Cette fonction écoute ces adresses, et celle
 * qui a lancé l'application, et termine le rattachement. Renvoie de quoi arrêter l'écoute.
 */
export async function ecouterRetourApp(o: OptionsRetourApp): Promise<() => void> {
  if (!(o.disponible ?? estNatif)()) return () => {};
  const vus = new Set<string>();
  // adresses déjà traitées, gardées pour la session : getLaunchUrl rend encore l'App Link de lancement après un
  // rechargement de la WebView ou une reprise depuis les applis récentes
  const CLE_VUS = 'orbite.retoursVus';
  const ss = (): Storage | undefined => { try { return (globalThis as { sessionStorage?: Storage }).sessionStorage; } catch { return undefined; } };
  const dejaVu = (url: string) => { try { return (JSON.parse(ss()?.getItem(CLE_VUS) ?? '[]') as string[]).includes(url); } catch { return false; } };
  const noterVu = (url: string) => {
    try { const l = (JSON.parse(ss()?.getItem(CLE_VUS) ?? '[]') as string[]).concat(url).slice(-10); ss()?.setItem(CLE_VUS, JSON.stringify(l)); } catch { /* */ }
  };
  const traiter = async (url: string | undefined, lancement: boolean) => {
    if (!url || vus.has(url) || dejaVu(url)) return;
    vus.add(url);
    const r = await o.compte.terminerRetour(url).catch(() => null);
    if (r) noterVu(url);
    if (r && o.navigateur) {
      try { await (await charge(o.navigateur)).close?.(); } catch { /* onglet déjà fermé, plugin absent */ }
    }
    // adresse de lancement rejouée alors qu'aucune liaison n'était en cours : rien à dire au joueur
    if (!r || (lancement && !r.ok && r.raison === 'etat')) return;
    try { o.surRetour(r); } catch { /* l'affichage du jeu a échoué : l'écoute continue */ }
  };
  let h: { remove(): Promise<void> } | null = null;
  const arreter = () => { void h?.remove().catch(() => undefined); };
  try {
    const app = await charge(o.charger);
    h = await app.addListener('appUrlOpen', (d) => { void traiter(d.url, false); });
    await traiter((await app.getLaunchUrl?.().catch(() => undefined))?.url, true);
  } catch { /* plugin absent : rien */ }
  return arreter;
}

// ———————————————————————————————————————————————————————————— liens du jeu (App Links : invitations…)

export interface OptionsLiens {
  /** pluginDe(() => import('@capacitor/app'), 'App') */
  charger: Chargeur<PluginApp>;
  /** Appelé pour chaque lien du jeu reçu (lancement de l'app, ou app déjà ouverte). */
  surLien(url: URL): void;
  disponible?: () => boolean;
  /** Hôtes acceptés (par exemple ['palissandre.orbitestudio.com']) ; par défaut tous. */
  hotes?: readonly string[];
  /**
   * Adresses à ignorer en plus des retours d'orbitestudio.com (?orbite=retour, ou ?code=…&etat=…, laissés à
   * ecouterRetourApp).
   */
  ignorer?: (url: URL) => boolean;
}

/** Retour du compte Orbite (traité par ecouterRetourApp) : pas un lien d'invitation. */
const estRetourOrbite = (u: URL) => u.searchParams.get('orbite') === 'retour' || (u.searchParams.has('code') && u.searchParams.has('etat'));
/** Un même lien reçu deux fois de suite (adresse de lancement puis appUrlOpen) n'est traité qu'une fois. */
const DOUBLON_MS = 3000;

/**
 * Liens du jeu ouverts dans l'application Android (App Links : https://<jeu>.orbitestudio.com/partie/…) : l'adresse
 * qui a lancé l'app, puis celles reçues quand elle tourne déjà. L'adresse de lancement n'est rendue qu'une fois par
 * session (getLaunchUrl la rend encore après un rechargement de la WebView) ; un lien reçu deux fois en moins de 3 s
 * aussi. Les retours d'orbitestudio.com sont ignorés (ecouterRetourApp les traite). Sur le web : rien (l'adresse est
 * celle de la page). Renvoie de quoi arrêter l'écoute. Ne lève jamais d'erreur.
 *
 * Manifeste Android, dans l'activité principale (launchMode="singleTask"), un filtre par chemin, par exemple :
 *   <intent-filter android:autoVerify="true">
 *     <action android:name="android.intent.action.VIEW" />
 *     <category android:name="android.intent.category.DEFAULT" />
 *     <category android:name="android.intent.category.BROWSABLE" />
 *     <data android:scheme="https" android:host="palissandre.orbitestudio.com" android:pathPrefix="/partie/" />
 *   </intent-filter>
 * et public/.well-known/assetlinks.json (empreinte de la clé de signature) sur l'hôte.
 */
export async function ecouterLiens(o: OptionsLiens): Promise<() => void> {
  if (!(o.disponible ?? estNatif)()) return () => {};
  const CLE_VUS = 'orbite.liensVus';
  const ss = (): Storage | undefined => { try { return (globalThis as { sessionStorage?: Storage }).sessionStorage; } catch { return undefined; } };
  const lancementVu = (url: string) => { try { return (JSON.parse(ss()?.getItem(CLE_VUS) ?? '[]') as string[]).includes(url); } catch { return false; } };
  const noterLancement = (url: string) => {
    try { const l = (JSON.parse(ss()?.getItem(CLE_VUS) ?? '[]') as string[]).concat(url).slice(-10); ss()?.setItem(CLE_VUS, JSON.stringify(l)); } catch { /* */ }
  };
  const recents = new Map<string, number>();
  const traiter = (url: string | undefined, lancement: boolean) => {
    if (!url) return;
    let u: URL;
    try { u = new URL(url); } catch { return; }
    if (o.hotes && !o.hotes.includes(u.hostname)) return;
    if (estRetourOrbite(u)) return;
    try { if (o.ignorer?.(u)) return; } catch { return; }
    const t = Date.now();
    if (t - (recents.get(url) ?? -Infinity) < DOUBLON_MS) return;
    if (lancement) {
      if (lancementVu(url)) return;
      noterLancement(url);
    }
    recents.set(url, t);
    try { o.surLien(u); } catch { /* l'affichage du jeu a échoué : l'écoute continue */ }
  };
  let h: { remove(): Promise<void> } | null = null;
  try {
    const app = await charge(o.charger);
    h = await app.addListener('appUrlOpen', (d) => traiter(d.url, false));
    traiter((await app.getLaunchUrl?.().catch(() => undefined))?.url, true);
  } catch { /* plugin absent : les liens ouvrent le navigateur */ }
  return () => { void h?.remove().catch(() => undefined); };
}

/**
 * Lien à partager (invitation…) : base (https://palissandre.orbitestudio.com), chemin (/partie/ab12cd), paramètres
 * (ceux qui valent null ou undefined sont omis). Il ouvre le jeu dans le navigateur, ou l'app si elle est installée
 * (App Link, voir ecouterLiens).
 */
export function lienInvitation(base: string, chemin = '/', params: Record<string, string | number | boolean | null | undefined> = {}): string {
  const u = new URL(`${base.replace(/\/+$/, '')}/${chemin.replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) u.searchParams.set(k, String(v));
  return u.toString();
}

// ———————————————————————————————————————————————————————————— Install Referrer

/** Plugin natif InstallReferrer du jeu (InstallReferrerPlugin.java) : registerPlugin('InstallReferrer'). */
export interface PluginReferrer { lire(): Promise<{ referrer?: string }> }

/**
 * Play Install Referrer : d'où vient l'installation (« utm_source=…&utm_medium=…&utm_campaign=… », gclid après une
 * campagne Google Ads). Renvoie '' sur le web, si le service manque, ou après `delaiMs`. Ne lève jamais d'erreur.
 * À donner à mesure.attendreReferrer(() => lireInstallReferrer({ charger })).
 */
export async function lireInstallReferrer(o: { charger: Chargeur<PluginReferrer>; delaiMs?: number; disponible?: () => boolean }): Promise<string> {
  try {
    if (!(o.disponible ?? estAndroid)()) return '';
    const delai = o.delaiMs ?? 3500;
    // le délai couvre le chargement du plugin et la lecture
    const lecture = (async () => (await (await charge(o.charger, delai)).lire()).referrer ?? '')().catch(() => '');
    let t: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([lecture, new Promise<string>((ok) => { t = setTimeout(() => ok(''), delai); })]);
    } finally { clearTimeout(t); }
  } catch { return ''; }
}

// ———————————————————————————————————————————————————————————— bon moment pour l'avis

export type Mesurer = (nom: string, props: Record<string, string | number | boolean>) => void;

/** premier : premier lancement (ms) ; version : dernière version où l'avis a été demandé ; derniere : date (ms). */
export interface EtatNote { premier: number; sessions: number; version: string | null; derniere: number }

export interface ReglesNote {
  /** Sessions au moins depuis l'installation (3), ou… */
  sessionsMin?: number;
  /** …jours au moins depuis l'installation (3). */
  joursMin?: number;
  /** Jours entre deux demandes (30 : le quota de Google tourne autour d'une fois par mois). */
  ecartJours?: number;
}

const JOUR_MS = 86_400_000;

/**
 * Règle pure : l'avis peut-il être demandé maintenant pour cette version ? Une seule fois par version, `ecartJours`
 * entre deux demandes, et après `sessionsMin` sessions ou `joursMin` jours depuis l'installation.
 */
export function noteOpportune(e: EtatNote, version: string, maintenant = Date.now(), r: ReglesNote = {}): boolean {
  if (e.version === version) return false;
  if (e.derniere && maintenant - e.derniere < (r.ecartJours ?? 30) * JOUR_MS) return false;
  return e.sessions >= (r.sessionsMin ?? 3) || maintenant - e.premier >= (r.joursMin ?? 3) * JOUR_MS;
}

// ———————————————————————————————————————————————————————————— mises à jour dans l'application

/** Ce que le kit utilise de @capawesome/capacitor-app-update. */
export interface PluginMaj {
  getAppUpdateInfo(): Promise<InfoMaj>;
  performImmediateUpdate(): Promise<{ code: number }>;
  startFlexibleUpdate(): Promise<{ code: number }>;
  completeFlexibleUpdate(): Promise<void>;
  addListener(e: 'onFlexibleUpdateStateChange', f: (s: { installStatus: number }) => void): Promise<unknown>;
}

export interface InfoMaj {
  updateAvailability: number;
  installStatus?: number;
  flexibleUpdateAllowed?: boolean;
  immediateUpdateAllowed?: boolean;
  updatePriority?: number;
  availableVersionCode?: string;
}
export interface RefusMaj { code: string; quand: number }
/** telechargement : une mise à jour flexible se télécharge déjà (session précédente) ; « Redémarrer » viendra à la fin. */
export type DecisionMaj = 'rien' | 'flexible' | 'immediate' | 'redemarrer' | 'telechargement';

export interface TextesMaj {
  /** « Une mise à jour est disponible. » */ dispo: string;
  /** « Mettre à jour » */ installer: string;
  /** « Plus tard » */ plusTard: string;
  /** « La mise à jour est prête. » */ prete: string;
  /** « Redémarrer » */ redemarrer: string;
}

/** Priorité Google Play (inAppUpdatePriority, réglée par l'API Play Developer) à partir de laquelle on bloque. */
export const PRIORITE_CRITIQUE = 5;
// valeurs des énumérations du plugin (AppUpdateAvailability, FlexibleUpdateInstallStatus, AppUpdateResultCode)
const DISPONIBLE = 2, EN_COURS = 3, EN_ATTENTE = 1, TELECHARGEMENT = 2, TELECHARGEE = 11, ACCEPTE = 0;

/** Règle pure : que faire au lancement, selon Google Play ? « Plus tard » n'est pas redemandé avant `repitJours`. */
export function decisionMaj(i: InfoMaj, refus: RefusMaj | null, maintenant = Date.now(), repitJours = 3): DecisionMaj {
  if (i.installStatus === TELECHARGEE) return 'redemarrer';
  const critique = (i.updatePriority ?? 0) >= PRIORITE_CRITIQUE && i.immediateUpdateAllowed === true;
  if (i.updateAvailability === EN_COURS) return critique ? 'immediate' : 'rien';
  if (i.updateAvailability !== DISPONIBLE) return 'rien';
  if (critique) return 'immediate';
  if (i.installStatus === EN_ATTENTE || i.installStatus === TELECHARGEMENT) return 'telechargement';
  if (!i.flexibleUpdateAllowed) return 'rien';
  if (refus && refus.code === String(i.availableVersionCode ?? '') && maintenant - refus.quand < repitJours * JOUR_MS) return 'rien';
  return 'flexible';
}

const STYLE_MAJ = `
.orbite-maj{position:fixed;left:0;right:0;margin:0 auto;width:fit-content;top:calc(10px + env(safe-area-inset-top,0px));
z-index:2147483000;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;
max-width:min(66vw,600px);padding:10px 12px;border-radius:14px;background:rgba(20,22,28,.94);color:#fff;
font-family:inherit;font-size:14px;line-height:1.3;font-weight:500;box-shadow:0 6px 24px rgba(0,0,0,.35);animation:orbite-maj .3s ease-out}
.orbite-maj span{flex:1 1 180px}
.orbite-maj div{display:flex;gap:8px;margin-left:auto}
.orbite-maj button{white-space:nowrap;font:inherit;font-weight:600;border:0;border-radius:10px;padding:8px 10px;cursor:pointer;
background:rgba(255,255,255,.14);color:#fff}
.orbite-maj button.oui{background:#fff;color:#14161c}
@keyframes orbite-maj{from{opacity:0;transform:translateY(-12px)}to{opacity:1;transform:none}}`;

type Calme = () => boolean;
const estCalme = (calme: Calme): boolean => { try { return calme(); } catch { return true; } };
/** Attend un écran calme (accueil, menus) : jamais de bandeau ni d'écran de Google pendant une partie. */
const attendreCalme = (calme: Calme): Promise<void> => new Promise((ok) => {
  if (estCalme(calme)) { ok(); return; }
  const t = setInterval(() => { if (estCalme(calme)) { clearInterval(t); ok(); } }, 1000);
});

/** Fermeture du bandeau affiché : un nouveau bandeau le ferme (réponse « non »), sans promesse en suspens. */
let fermerBandeau: ((v: boolean) => void) | null = null;

/**
 * Bandeau non bloquant en haut de l'écran ; vrai si le joueur touche le bouton principal. Caché pendant une partie.
 * Un bandeau remplacé par un autre se résout à faux.
 */
function bandeau(texte: string, oui: string, non: string, calme: Calme): Promise<boolean> {
  fermerBandeau?.(false);
  return new Promise((resoudre) => {
    if (!document.getElementById('orbite-maj-style')) {
      const s = document.createElement('style');
      s.id = 'orbite-maj-style';
      s.textContent = STYLE_MAJ;
      document.head.appendChild(s);
    }
    document.querySelector('.orbite-maj')?.remove();
    const b = document.createElement('div');
    b.className = 'orbite-maj';
    b.setAttribute('role', 'status');
    const span = document.createElement('span');
    span.textContent = texte;
    const bNon = document.createElement('button');
    bNon.textContent = non;
    const bOui = document.createElement('button');
    bOui.className = 'oui';
    bOui.textContent = oui;
    const choix = document.createElement('div');
    choix.append(bNon, bOui);
    b.append(span, choix);
    const suivre = setInterval(() => { b.style.display = estCalme(calme) ? '' : 'none'; }, 500);
    let ferme = false;
    const fermer = (v: boolean) => {
      if (ferme) return;
      ferme = true;
      if (fermerBandeau === fermer) fermerBandeau = null;
      clearInterval(suivre); b.remove(); resoudre(v);
    };
    fermerBandeau = fermer;
    bOui.addEventListener('click', (e) => { e.stopPropagation(); fermer(true); });
    bNon.addEventListener('click', (e) => { e.stopPropagation(); fermer(false); });
    document.body.appendChild(b);
  });
}

export interface OptionsMaj {
  /** pluginDe(() => import('@capawesome/capacitor-app-update'), 'AppUpdate') */
  charger: Chargeur<PluginMaj>;
  textes: TextesMaj;
  /** versionName du jeu, envoyé avec les événements maj_proposee et maj_acceptee. */
  version: string;
  mesurer?: Mesurer;
  /** Vrai hors partie (accueil, menus) : le bandeau attend ce moment et se cache pendant une partie. */
  calme?: Calme;
  /** Clé du dernier « Plus tard » ('orbite.maj.refus'). */
  cle?: string;
  repitJours?: number;
  stockage?: Stockage;
  disponible?: () => boolean;
  /** Bandeau (remplaçable en test). */
  demander?: (texte: string, oui: string, non: string, calme: Calme) => Promise<boolean>;
}

/**
 * Mises à jour dans l'application (Google Play In-App Updates). Mode flexible par défaut : bandeau discret hors
 * partie, téléchargement en arrière-plan, puis « Redémarrer ». Mode immédiat (écran de Google, bloquant) seulement pour
 * une mise à jour publiée avec la priorité 5. Sur le web et les portails : inerte, le plugin n'est pas chargé.
 */
export function creerMiseAJour(o: OptionsMaj) {
  const disponible = o.disponible ?? estAndroid;
  const ls = o.stockage ?? store;
  const cle = o.cle ?? 'orbite.maj.refus';
  const demander = o.demander ?? bandeau;
  let lance = false;
  /** Une seule invitation « Redémarrer » à la fois (l'état DOWNLOADED peut arriver plusieurs fois). */
  let invite = false;
  return {
    disponible,
    /** À appeler une fois, quelques secondes après le démarrage. Ne lève jamais d'erreur. */
    async verifier(): Promise<DecisionMaj> {
      if (lance || !disponible()) return 'rien';
      lance = true;
      const calme: Calme = o.calme ?? (() => true);
      const mesurer: Mesurer = (nom, props) => { try { o.mesurer?.(nom, { ...props, version: o.version }); } catch { /* */ } };
      try {
        const maj = await charge(o.charger);
        const redemarrer = async () => {
          if (invite) return;
          invite = true;
          try {
            await attendreCalme(calme);
            if (await demander(o.textes.prete, o.textes.redemarrer, o.textes.plusTard, calme)) await maj.completeFlexibleUpdate();
          } finally { invite = false; }
        };
        const ecouter = () => maj.addListener('onFlexibleUpdateStateChange', (s) => {
          if (s.installStatus === TELECHARGEE) void redemarrer().catch(() => undefined);
        });
        const info = await maj.getAppUpdateInfo();
        const code = String(info.availableVersionCode ?? '');
        const d = decisionMaj(info, ls.json<RefusMaj | null>(cle, null), Date.now(), o.repitJours ?? 3);
        if (d === 'rien') return d;
        if (d === 'redemarrer') { await redemarrer(); return d; }
        if (d === 'telechargement') { await ecouter(); return d; }
        await attendreCalme(calme);
        if (d === 'immediate') {
          mesurer('maj_proposee', { mode: 'immediat', code, priorite: info.updatePriority ?? 0 });
          const r = await maj.performImmediateUpdate();
          if (r.code === ACCEPTE) mesurer('maj_acceptee', { mode: 'immediat', code });
          return d;
        }
        mesurer('maj_proposee', { mode: 'flexible', code, priorite: info.updatePriority ?? 0 });
        if (!(await demander(o.textes.dispo, o.textes.installer, o.textes.plusTard, calme))) { ls.ecrireJson(cle, { code, quand: Date.now() }); return d; }
        await ecouter();
        const r = await maj.startFlexibleUpdate(); // fenêtre de confirmation de Google, puis téléchargement
        if (r.code === ACCEPTE) mesurer('maj_acceptee', { mode: 'flexible', code });
        else ls.ecrireJson(cle, { code, quand: Date.now() });
        return d;
      } catch { return 'rien'; /* Play Store absent, appli installée hors Play, hors ligne */ }
    },
  };
}
