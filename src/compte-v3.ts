// Compte Orbite, contrat v3 : le jeu parle lui-même à orbitestudio.com, sans serveur relais ni secret.
//
// 1. Le jeu tire un vérificateur au hasard (PKCE S256) et ouvre
//    {orbite}/compte/lier/?jeu=<id>&etat=<nonce>&retour=<URL du jeu>&defi=<base64url(sha256(vérificateur))>.
// 2. Le parent se connecte et confirme ; orbitestudio.com revient sur `retour` avec ?code=…&etat=….
// 3. Le jeu échange le code : POST {orbite}/api/v2/appareils/echanger { jeu, code, verificateur, joueur, nom }
//    → { compte, email (masqué), jeton }. Le site ne garde du jeton que son empreinte ; il est révocable depuis
//    « Mon compte ».
// 4. Ensuite, avec Authorization: Bearer <jeton> : droits, déliaison et sauvegardes (même sémantique que le v1 :
//    emplacement, revision, 409 conflit avec la sauvegarde actuelle, trace de suppression).
//
// Les routes sont réunies dans ROUTES_V3 (remplaçables par `routes`). Le vérificateur et l'état attendus sont
// gardés en localStorage (et non en sessionStorage) pendant 30 minutes au plus : sur Android, le retour par App
// Link peut rouvrir l'app dans une nouvelle page.
// Aucun état au niveau du module : tout vit dans l'objet rendu par compteOrbite (relu à chaque appel).
//
// Mode « connexion » (0.7.0, option) : un second appareil reprend une partie déjà reliée au compte, au lieu de prendre
// une place de plus (Écluse, Tuileau : un identifiant par appareil). Contrat du site (en production depuis le
// 30/12/2026, site 1f9bdd7 ; décrit aussi dans deploy/README-licences.md, « Mode connexion ») :
//
//   1. {orbite}/compte/lier/?jeu=<id>&mode=connexion&etat=<nonce>&retour=<URL du jeu>&defi=<S256 du vérificateur>
//      → retour sur `retour` avec ?code=…&etat=… (code de connexion, usage unique, 5 minutes).
//   2. POST {orbite}/api/v2/appareils/connexion { jeu, code, verificateur }
//      → 200 { compte, email (masqué), parties: [{ joueur, nom, relie_le, vu_le }], choix }
//        `parties` : celles du jeu reliées à ce compte, la plus récemment jouée d'abord ; `choix` : ticket à usage
//        unique (5 minutes) lié au compte, au jeu et à cette liste. Erreurs : 400 code_invalide | verificateur_invalide,
//        404 jeu_inconnu, 429 trop_de_requetes. Rien n'est relié, aucune place n'est prise.
//   3. POST {orbite}/api/v2/appareils/reprendre { jeu, choix, joueur, nom }
//      → 200 { compte, email, jeton } : nouveau jeton d'appareil pour cette partie existante, sans nouvelle place ni
//        remplacement, et SANS révoquer les jetons des autres appareils de la même partie. Erreurs : 400 choix_invalide
//        (ticket inconnu, expiré, déjà servi, autre jeu), 404 lien_revoque (joueur absent de la liste du ticket).
// Les routes sont dans ROUTES_V3 (`connexion`, `reprendre`), remplaçables par `routes`.
import { store as storeParDefaut, type Stockage } from './stockage.js';
import { estNatif, estTwa } from './plateforme.js';
import type { Lieu, Reponse } from './compte.js';
export type { Lieu, Reponse };
import type { Transport } from './sauvegarde.js';

// Contrat v3 : « Contrat v3 » dans deploy/README-licences.md du dépôt orbitestudio.
export const ROUTES_V3 = {
  lier: '/compte/lier/',
  echanger: '/api/v2/appareils/echanger',
  appareil: '/api/v2/appareil',
  credits: '/api/v2/credits',
  confirmerCredits: '/api/v2/credits/confirmer',
  droits: '/api/v2/droits',
  delier: '/api/v2/delier',
  sauvegardes: '/api/v2/sauvegardes',
  supprimer: '/api/v2/sauvegardes/supprimer',
  /** Mode connexion (contrat attendu, voir en tête) : code de connexion → parties du compte et ticket de choix. */
  connexion: '/api/v2/appareils/connexion',
  /** Mode connexion : ticket de choix + partie choisie → jeton d'appareil de cette partie. */
  reprendre: '/api/v2/appareils/reprendre',
};
export type RoutesV3 = typeof ROUTES_V3;

export interface LienV3 {
  compte: string;
  email: string;
  /** Jeton d'appareil remis par orbitestudio.com (Authorization: Bearer). */
  jeton: string;
}

/** Une partie du jeu déjà reliée au compte (mode connexion). `maj` : dernière visite (ISO), sinon date de liaison. */
export interface PartieV3 { joueur: string; nom?: string; maj?: string }

/** Choix de la partie à reprendre ; null : le joueur renonce. */
export type ChoisirPartie = (parties: PartieV3[]) => string | null | undefined | Promise<string | null | undefined>;

/**
 * Ce que le jeu lit du compte. La sauvegarde en ligne ne dépend jamais d'un achat : elle est là dans les deux cas,
 * dans le navigateur comme dans une appli, gratuite ou payante.
 * `complet` (par défaut) : sauvegardes, plus droits() et credits() achetés sur orbitestudio.com.
 * `sauvegarde` : pour un jeu qui ne vend rien sur le site ; droits() et credits() n'appellent pas le site (aucun
 * produit, aucun crédit). Ce n'est pas le réglage des applis : dans une appli, c'est `appli` (voir boutiqueCachee).
 */
export type UsageCompte = 'complet' | 'sauvegarde';

/** `lien` (par défaut) : relie cet appareil (une place) ; `connexion` : reprend une partie déjà reliée au compte. */
export type ModeLiaison = 'lien' | 'connexion';

export interface OptionsCompteOrbite {
  /** Identifiant du jeu auprès d'orbitestudio.com, par exemple « plume ». */
  jeu: string;
  /** Nom de cet appareil dans « Mon compte », par exemple « Plume & Pixel (cet appareil) ». */
  nom: string;
  /** Clés de stockage du jeu : le lien, l'identifiant d'appareil, et le rattachement en cours. */
  cles: { lien: string; appareil: string; retour: string };
  /** Début de l'identifiant d'appareil tiré au hasard (« pp- » pour Plume & Pixel). */
  prefixeAppareil: string;
  /**
   * Identifiant de partie donné par le jeu (compte de jeu, partie retrouvée sur un autre appareil), au lieu de celui
   * tiré pour cet appareil. orbitestudio.com reconnaît une partie déjà reliée : elle ne prend pas de place de plus.
   * 8 à 128 caractères [A-Za-z0-9_.:@-] ; sinon (null, vide, invalide), l'identifiant de l'appareil.
   */
  appareil?: () => string | null | undefined;
  /** https://orbitestudio.com par défaut. */
  orbite?: string;
  /** Adresse complète de retour ; par défaut `<origine du jeu>/?orbite=retour`. Android : l'App Link du jeu. */
  retour?: string;
  /**
   * Adresse de retour dans l'app Capacitor (quand `natif()` est vrai), par exemple
   * `https://guinguelune.orbitestudio.com/?orbite=retour` : dans l'app, l'origine est https://localhost, que le site
   * refuse. Le site n'accepte que l'hôte du jeu, en https, sur le chemin du jeu (« / »). Sans elle : `retour`, comme
   * avant. L'app reçoit cette adresse par App Link ; manifeste Android (activité principale, launchMode="singleTask",
   * qui ferme aussi l'onglet de navigateur ouvert par l'app au retour) :
   *
   *   <intent-filter android:autoVerify="true">
   *     <action android:name="android.intent.action.VIEW" />
   *     <category android:name="android.intent.category.DEFAULT" />
   *     <category android:name="android.intent.category.BROWSABLE" />
   *     <data android:scheme="https" android:host="guinguelune.orbitestudio.com" android:path="/" />
   *   </intent-filter>
   *
   * plus https://<hôte du jeu>/.well-known/assetlinks.json (empreinte de la clé de signature Play), puis
   * ecouterRetourApp (orbite-kit/natif) pour terminer l'échange. android:path="/" : Android ne filtre pas sur la
   * requête (?orbite=retour) ; toute adresse « / » de l'hôte ouvre donc l'app.
   */
  retourAppli?: string;
  /** Dans l'app Capacitor ? (estNatif par défaut) : choisit `retourAppli` et `ouvrirAppli`. */
  natif?: () => boolean;
  /** `complet` par défaut ; `sauvegarde` : le jeu ne vend rien sur le site, droits et crédits non lus (UsageCompte). */
  usage?: UsageCompte;
  /**
   * Ajoute `appli=1` à l'adresse de /compte/lier/ (les deux modes) : la page n'affiche ni boutique, ni « Mon compte »,
   * ni les autres jeux, ni les CGV, et parle de sauvegarde (règle Google Play). Vaut aussi boutiqueCachee() : le jeu
   * n'affiche alors aucun lien vers la boutique ni vers « Mon compte ». Par défaut : vrai dans une appli (`natif()` ou
   * TWA reconnue, estTwa) et en usage `sauvegarde` ; true ou false force. Sans effet sur droits() et les sauvegardes.
   */
  appli?: boolean | (() => boolean);
  /**
   * Dans l'app (natif) : ouvre orbitestudio.com autrement qu'en quittant la WebView, par exemple dans un onglet de
   * navigateur (ouvrirNavigateur d'orbite-kit/natif, plugin @capacitor/browser). Sans elle : lieu().assign.
   */
  ouvrirAppli?: (url: string) => void | Promise<void>;
  /** Mode connexion : choix de la partie à reprendre au retour (obligatoire pour relier({ mode: 'connexion' })). */
  choisirPartie?: ChoisirPartie;
  routes?: Partial<RoutesV3>;
  stockage?: Stockage;
  /** fetch à utiliser ; par défaut globalThis.fetch, relu à chaque appel. */
  fetch?: typeof fetch;
  lieu?: () => Lieu;
  /** Octets au hasard (crypto.getRandomValues par défaut). */
  hasard?: (n: number) => Uint8Array;
  /** SHA-256 (crypto.subtle par défaut). */
  sha256?: (texte: string) => Promise<Uint8Array>;
  /** Horloge (ms) : Date.now par défaut. */
  maintenant?: () => number;
}

/**
 * Retour d'orbitestudio.com. `raison` : `etat` (inattendu, falsifié ou trop vieux) ou `serveur`.
 * `code` : l'erreur du site (`code_invalide`, `limite_atteinte`, `trop_de_changements`, `jeu_inconnu`…) ;
 * `message` et `gerer` : texte à montrer et lien vers « Mon compte », quand le site en donne (409, 429).
 */
/**
 * Mode connexion : `partie` est l'identifiant de la partie reprise (rangé comme identifiant d'appareil). `annule` : le
 * joueur n'a choisi aucune partie ; `aucune_partie` : le compte n'a encore aucune partie de ce jeu (proposer relier()).
 */
export type RetourV3 =
  | { ok: true; lien: LienV3; partie?: string }
  | { ok: false; raison: 'etat' | 'serveur' | 'annule' | 'aucune_partie'; code?: string; message?: string; gerer?: string };

/** État du jeton d'appareil (verifier). */
export type EtatAppareilV3 = 'ok' | 'aucun' | 'revoque' | 'injoignable';

/** Un pack acheté sur la boutique, pas encore livré à la partie. */
export interface CreditV3 { id: string; produit: string; quantite: number }

/**
 * Droits du compte relié : `ok` avec les produits actifs (par exemple « plume:complet ») ; `aucun` sans compte relié ;
 * `revoque` si l'appareil a été délié ou son jeton révoqué (lien oublié ici) ; `injoignable` en panne réseau.
 */
export type DroitsV3 = { etat: 'ok'; produits: string[] } | { etat: 'aucun' | 'revoque' | 'injoignable' };

export interface CompteOrbite {
  /** `sauvegarde` : droits et crédits du site non lus (voir UsageCompte). */
  readonly usage: UsageCompte;
  /**
   * Vrai dans une appli (ou option `appli`, ou usage `sauvegarde`) : le jeu n'affiche aucun lien vers la boutique du
   * site ni vers « Mon compte », ni texte qui pousse à acheter hors de l'appli. Relier, délier, les sauvegardes et la
   * lecture des droits restent (Google Play admet l'accès à un contenu acheté ailleurs, sans lien ni incitation).
   */
  boutiqueCachee(): boolean;
  appareil(): string;
  lien(): LienV3 | null;
  /**
   * Part sur orbitestudio.com pour relier cet appareil (retour ici avec un code). `mode: 'connexion'` : reprendre une
   * partie déjà reliée au compte (option `choisirPartie` exigée ; contrat du site attendu, voir en tête).
   */
  relier(opts?: { mode?: ModeLiaison }): Promise<void>;
  /**
   * Termine le rattachement au retour d'orbitestudio.com. Sans argument : l'adresse de la page (web). Dans une app
   * Capacitor : l'adresse reçue par l'App Link (événement appUrlOpen, voir orbite-kit/natif).
   */
  terminerRetour(url?: string): Promise<RetourV3 | null>;
  /** Produits actifs du compte. Usage `sauvegarde` : aucun, sans appel au site. */
  droits(): Promise<DroitsV3>;
  /** Le jeton est-il encore valable (GET /api/v2/appareil) ? Révoqué : lien oublié ici. */
  verifier(): Promise<EtatAppareilV3>;
  /** Packs achetés pas encore confirmés ; null si non relié, révoqué ou injoignable. Usage `sauvegarde` : [] sans appel. */
  credits(): Promise<CreditV3[] | null>;
  /** Le jeu a livré ces crédits (une fois chacun) : la boutique les note. Vrai si le site l'a confirmé. */
  confirmerCredits(ids: string[]): Promise<boolean>;
  /**
   * Range un lien obtenu autrement que par relier() : passage d'un appareil relié en v1 au v3, par le serveur du jeu
   * (qui a le secret). Faux si le lien est incomplet.
   */
  adopter(lien: LienV3): boolean;
  /** Oublie le lien ici (aussitôt), puis prévient orbitestudio.com. */
  delier(): Promise<void>;
  /** Appelé aussitôt que le lien est oublié (délié ici ou révoqué). */
  surDelie(f: () => void): () => void;
  /** Pour creerSauvegarde({ transport: compte.sauvegardes, … }). */
  sauvegardes: Transport;
}

const DUREE_RETOUR = 30 * 60_000;
/** Identifiant de partie accepté (mêmes règles que le site et `appareil`). */
const JOUEUR_V3 = /^[A-Za-z0-9_.:@-]{8,128}$/;

export const base64url = (octets: Uint8Array) => {
  let b = '';
  for (const x of octets) b += String.fromCharCode(x);
  return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const hasardParDefaut = (n: number) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
};
const sha256ParDefaut = async (t: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const lieuParDefaut = (): Lieu => ({
  origin: location.origin,
  pathname: location.pathname,
  search: location.search,
  assign: (url) => location.assign(url),
  nettoyer: (pathname) => history.replaceState(null, '', pathname),
});

export function compteOrbite(o: OptionsCompteOrbite): CompteOrbite {
  const ORBITE = (o.orbite ?? 'https://orbitestudio.com').replace(/\/+$/, '');
  const R: RoutesV3 = { ...ROUTES_V3, ...o.routes };
  const ls = o.stockage ?? storeParDefaut;
  const fetchFn: typeof fetch = (...a) => (o.fetch ?? globalThis.fetch)(...a);
  const lieu = o.lieu ?? lieuParDefaut;
  const octets = o.hasard ?? hasardParDefaut;
  const sha256 = o.sha256 ?? sha256ParDefaut;
  const now = o.maintenant ?? (() => Date.now());
  const natif = () => { try { return (o.natif ?? estNatif)(); } catch { return false; } };
  const usage: UsageCompte = o.usage === 'sauvegarde' ? 'sauvegarde' : 'complet';
  const sauvegardeSeule = usage === 'sauvegarde';
  const pageAppli = (dansAppli: boolean) => {
    try {
      if (typeof o.appli === 'function') return !!o.appli();
      if (typeof o.appli === 'boolean') return o.appli;
      return sauvegardeSeule || dansAppli || estTwa();
    } catch { return sauvegardeSeule || dansAppli; }
  };

  const delies = new Set<() => void>();
  const oublier = () => {
    ls.remove(o.cles.lien);
    for (const f of [...delies]) {
      try {
        f();
      } catch {
        /* écouteur fautif */
      }
    }
  };

  const lien = (): LienV3 | null => {
    const l = ls.json<LienV3 | null>(o.cles.lien, null);
    return l && typeof l === 'object' && typeof l.compte === 'string' && typeof l.jeton === 'string' ? l : null;
  };

  function appareil(): string {
    try {
      const donne = o.appareil?.();
      if (typeof donne === 'string' && /^[A-Za-z0-9_.:@-]{8,128}$/.test(donne)) return donne;
    } catch { /* identifiant du jeu illisible : celui de l'appareil */ }
    let id = ls.get(o.cles.appareil);
    if (!id) {
      id = `${o.prefixeAppareil}${[...octets(12)].map((x) => x.toString(36).padStart(2, '0')).join('').slice(0, 24)}`;
      ls.set(o.cles.appareil, id);
    }
    return id;
  }

  async function appel(route: string, init: { method?: string; corps?: unknown; jeton?: string } = {}): Promise<Reponse> {
    const r = await fetchFn(`${ORBITE}${route}`, {
      method: init.method ?? (init.corps === undefined ? 'GET' : 'POST'),
      cache: 'no-store',
      headers: {
        ...(init.corps === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.jeton ? { authorization: `Bearer ${init.jeton}` } : {}),
      },
      ...(init.corps === undefined ? {} : { body: JSON.stringify(init.corps) }),
    });
    return { ok: r.ok, statut: r.status, corps: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }

  /**
   * Appel avec le jeton d'appareil. Lien oublié (`null`) seulement quand le site dit que l'appareil n'est plus relié
   * (deviceFromRequest du site) : 401 (jeton_invalide : jeton inconnu ou révoqué), ou 404 `lien_revoque` / `compte_inconnu`
   * (partie déliée, compte supprimé). Un 404 de route (`introuvable`, ancien site) ou sans corps JSON (proxy) ne délie pas.
   */
  async function appelRelie(route: string, init: { method?: string; corps?: unknown } = {}): Promise<Reponse | null> {
    const l = lien();
    if (!l) throw new Error('non relié');
    const r = await appel(route, { ...init, jeton: l.jeton });
    if (r.statut === 401 || (r.statut === 404 && (r.corps.error === 'lien_revoque' || r.corps.error === 'compte_inconnu'))) {
      oublier();
      return null;
    }
    return r;
  }
  const revoque: Reponse = { ok: true, statut: 200, corps: { revoque: true } };

  /**
   * L'adresse est-elle le retour d'orbitestudio.com ? Par défaut ?orbite=retour. Avec `retour` donné (App Link
   * https://jeu/retour) : son chemin et ses paramètres, avec code ou etat.
   */
  function correspond(adresse: string | undefined, chemin: string, p: URLSearchParams): boolean {
    if (!adresse) return p.get('orbite') === 'retour';
    let r: URL;
    try { r = new URL(adresse); } catch { return p.get('orbite') === 'retour'; }
    if (r.pathname.replace(/\/+$/, '') !== chemin.replace(/\/+$/, '')) return false;
    for (const [k, v] of r.searchParams) if (p.get(k) !== v) return false;
    return p.has('etat');
  }
  const estRetour = (chemin: string, p: URLSearchParams): boolean =>
    correspond(o.retour, chemin, p) || (!!o.retourAppli && correspond(o.retourAppli, chemin, p));

  /** Erreur du site, telle que RetourV3 la rend. */
  const erreurServeur = (c: Record<string, unknown>): RetourV3 => ({
    ok: false,
    raison: 'serveur',
    ...(typeof c.error === 'string' ? { code: c.error } : {}),
    ...(typeof c.message === 'string' ? { message: c.message } : {}),
    ...(typeof c.gerer === 'string' ? { gerer: c.gerer } : {}),
  });

  /** Mode connexion : parties du compte, choix du joueur, puis jeton d'appareil de la partie choisie. */
  async function reprendre(code: string, verificateur: string): Promise<RetourV3> {
    const r = await appel(R.connexion, { corps: { jeu: o.jeu, code, verificateur } }).catch(() => null);
    const c = r?.corps ?? {};
    if (!r?.ok || typeof c.compte !== 'string' || typeof c.choix !== 'string' || !Array.isArray(c.parties)) return erreurServeur(c);
    const parties: PartieV3[] = (c.parties as Record<string, unknown>[])
      .filter((x) => x && typeof x.joueur === 'string' && JOUEUR_V3.test(x.joueur))
      .map((x) => {
        const maj = typeof x.vu_le === 'string' ? x.vu_le : typeof x.relie_le === 'string' ? x.relie_le : undefined;
        return { joueur: x.joueur as string, ...(typeof x.nom === 'string' && x.nom ? { nom: x.nom } : {}), ...(maj ? { maj } : {}) };
      });
    if (!parties.length) return { ok: false, raison: 'aucune_partie' };
    let joueur: string | null | undefined;
    try { joueur = await o.choisirPartie?.(parties.map((x) => ({ ...x }))); } catch { joueur = null; }
    if (!joueur || !parties.some((x) => x.joueur === joueur)) return { ok: false, raison: 'annule' };
    const r2 = await appel(R.reprendre, { corps: { jeu: o.jeu, choix: c.choix, joueur, nom: o.nom } }).catch(() => null);
    const c2 = r2?.corps ?? {};
    if (!r2?.ok || typeof c2.compte !== 'string' || typeof c2.jeton !== 'string') return erreurServeur(c2);
    const nouveau: LienV3 = { compte: c2.compte, email: String(c2.email ?? c.email ?? ''), jeton: c2.jeton };
    ls.set(o.cles.appareil, joueur); // appareil() rend désormais la partie reprise (sauf identifiant donné par le jeu)
    ls.ecrireJson(o.cles.lien, nouveau);
    return { ok: true, lien: nouveau, partie: joueur };
  }

  return {
    usage,
    boutiqueCachee: () => pageAppli(natif()),
    appareil,
    lien,

    async relier(opts = {}) {
      const connexion = opts.mode === 'connexion';
      if (connexion && !o.choisirPartie) throw new Error('orbite-kit/compte-v3 : mode connexion sans choisirPartie');
      const etat = base64url(octets(16));
      const verificateur = base64url(octets(32));
      const defi = base64url(await sha256(verificateur));
      ls.ecrireJson(o.cles.retour, { etat, verificateur, t: now(), ...(connexion ? { mode: 'connexion' } : {}) });
      const l = lieu();
      const dansAppli = natif();
      const retour = (dansAppli && o.retourAppli) || o.retour || `${l.origin}/?orbite=retour`;
      const q = new URLSearchParams({ jeu: o.jeu, ...(connexion ? { mode: 'connexion' } : {}), etat, retour, defi, ...(pageAppli(dansAppli) ? { appli: '1' } : {}) });
      const url = `${ORBITE}${R.lier}?${q}`;
      if (dansAppli && o.ouvrirAppli) await o.ouvrirAppli(url);
      else l.assign(url);
    },

    async terminerRetour(url?: string) {
      let p: URLSearchParams;
      if (url !== undefined) {
        let u: URL;
        try { u = new URL(url); } catch { return null; }
        p = u.searchParams;
        if (!estRetour(u.pathname, p)) return null;
      } else {
        const l = lieu();
        p = new URLSearchParams(l.search);
        if (!estRetour(l.pathname, p)) return null;
        l.nettoyer(l.pathname);
      }
      const attendu = ls.json<{ etat?: string; verificateur?: string; t?: number; mode?: string } | null>(o.cles.retour, null);
      const code = p.get('code') ?? '';
      const etat = p.get('etat') ?? '';
      const perime = !(now() - (attendu?.t ?? 0) < DUREE_RETOUR);
      // Le rattachement en cours n'est consommé que par le retour qui porte son état (ou s'il a expiré) : un second
      // ?orbite=retour, ou un retour égaré, ne l'efface pas.
      if ((attendu && etat && etat === attendu.etat) || perime) ls.remove(o.cles.retour);
      if (!code || !etat || !attendu?.verificateur || etat !== attendu.etat || perime)
        return { ok: false, raison: 'etat' };
      if (attendu.mode === 'connexion') return reprendre(code, attendu.verificateur);
      const r = await appel(R.echanger, { corps: { jeu: o.jeu, code, verificateur: attendu.verificateur, joueur: appareil(), nom: o.nom } }).catch(() => null);
      const c = r?.corps ?? {};
      if (r?.ok && typeof c.compte === 'string' && typeof c.jeton === 'string') {
        const nouveau: LienV3 = { compte: c.compte, email: String(c.email ?? ''), jeton: c.jeton };
        ls.ecrireJson(o.cles.lien, nouveau);
        return { ok: true, lien: nouveau };
      }
      return erreurServeur(c);
    },

    async droits() {
      if (!lien()) return { etat: 'aucun' };
      if (sauvegardeSeule) return { etat: 'ok', produits: [] };
      try {
        const r = await appelRelie(R.droits);
        if (!r) return { etat: 'revoque' };
        if (!r.ok || !Array.isArray(r.corps.droits)) return { etat: 'injoignable' };
        const produits = (r.corps.droits as { produit?: unknown; actif?: unknown }[])
          .filter((d) => d && d.actif && typeof d.produit === 'string')
          .map((d) => d.produit as string);
        return { etat: 'ok', produits };
      } catch {
        return { etat: 'injoignable' };
      }
    },

    adopter(l) {
      if (!l || typeof l.compte !== 'string' || typeof l.jeton !== 'string' || !l.jeton) return false;
      return ls.ecrireJson(o.cles.lien, { compte: l.compte, email: String(l.email ?? ''), jeton: l.jeton });
    },

    async verifier() {
      if (!lien()) return 'aucun';
      try {
        const r = await appelRelie(R.appareil);
        if (!r) return 'revoque';
        return r.ok ? 'ok' : 'injoignable';
      } catch {
        return 'injoignable';
      }
    },

    async credits() {
      if (!lien()) return null;
      if (sauvegardeSeule) return [];
      try {
        const r = await appelRelie(R.credits);
        if (!r?.ok || !Array.isArray(r.corps.credits)) return null;
        return (r.corps.credits as Partial<CreditV3>[])
          .filter((c) => c && typeof c.id === 'string' && typeof c.produit === 'string' && Number.isFinite(c.quantite))
          .map((c) => ({ id: c.id as string, produit: c.produit as string, quantite: Number(c.quantite) }));
      } catch {
        return null;
      }
    },

    async confirmerCredits(ids) {
      if (!lien() || !ids.length || sauvegardeSeule) return false;
      try {
        const r = await appelRelie(R.confirmerCredits, { corps: { ids: ids.slice(0, 100) } });
        return !!r?.ok;
      } catch {
        return false;
      }
    },

    async delier() {
      const l = lien();
      oublier();
      if (l) await appel(R.delier, { corps: {}, jeton: l.jeton }).catch(() => null);
    },

    surDelie(f) {
      delies.add(f);
      return () => void delies.delete(f);
    },

    sauvegardes: {
      relie: () => !!lien(),
      lister: async () => (await appelRelie(R.sauvegardes)) ?? revoque,
      ecrire: async (emplacement, revision, donnees) => (await appelRelie(R.sauvegardes, { method: 'PUT', corps: { emplacement, revision, donnees } })) ?? revoque,
      supprimer: async (emplacement, revision) => (await appelRelie(R.supprimer, { corps: { emplacement, revision } })) ?? revoque,
    },
  };
}
