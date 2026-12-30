// Mesure d'audience et de rétention des jeux du studio (reprise de Palissandre, la plus complète, sur le modèle d'Interligne) :
//   - « session » à chaque ouverture (nouveau joueur ou non, jours actifs, parties de la veille) ;
//   - « retour » à J1, J3, J7, J14 et J30, envoyé une seule fois par joueur ;
//   - acquisition (source, support, campagne, google_ads) jointe à « session » et à « retour » ; « session » porte
//     aussi premiere_du_jour (joueurs actifs par jour), langue, tactile et portail ;
//   - « session_fin » : temps passé jeu visible (envoyé quand l'onglet passe en arrière-plan) ;
//   - « partie_debut » / « partie_fin » (niveau, mode, résultat, ampleur, durée, taux d'erreur), « abandon » ;
//   - et les gestes qui comptent : « conseil », « analyse », « videau », « tuto », « achat », « pub_recompense »…
// Le jour 0 est celui de la première ouverture du jeu sur l'appareil (jour local).
// Envoi : aucun service tiers. Chaque événement est émis en CustomEvent « orbite-mesure » sur window, gardé dans un
// petit tampon, et envoyé par sendBeacon au collecteur du studio (COLLECTE) dans les builds (site et app Android), ou à
// VITE_MESURE_URL si elle est donnée ; jamais si le joueur a coupé la mesure dans les Réglages. Avant l'envoi, noms et
// clés sont mis en [a-z0-9_] (pourCollecte) : sinon le collecteur écarte l'événement.
import { detecterPlateforme } from './pub/pub.js';
import { store, type Stockage } from './stockage.js';

type Env = Record<string, unknown>;
const META = (): Env | undefined => (import.meta as { env?: Env }).env;
const JOUR = 86_400_000;
/** Jours de retour signalés (« retour.j »), une seule fois chacun. */
export const RETOURS = [1, 3, 7, 14, 30];

export interface EtatMesure {
  premier: number;
  /** Jours (relatifs à `premier`) où le jeu a été ouvert, 60 au plus. */
  jours: number[];
  /** Parties commencées par jour relatif. */
  parties: Record<string, number>;
  signales: number[];
  /** Étapes de progression commencées par type et par jour relatif : { niveau: { '3': 5 } }. */
  etapes?: Record<string, Record<string, number>>;
  /** Étapes commencées et pas encore finies (« type:id » → instant), pour la durée après un rechargement. */
  enCours?: Record<string, number>;
  /** D'où vient le joueur (absent pour un joueur d'avant cette mesure). */
  acquisition?: Acquisition;
}

export type Props = Record<string, string | number | boolean>;
export interface Evenement { nom: string; props: Props; t: number }

export const jourLocal = (ms: number) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / JOUR);

export interface OptionsMesure {
  /** Identifiant du jeu envoyé au collecteur, et préfixe des clés (<jeu>.mesure, <jeu>.mesureEnvoi). */
  jeu: string;
  /** Variables de build du jeu : passer import.meta.env (VITE_MESURE_URL, PROD, DEV, VITE_PLATEFORME). */
  env?: Env;
  stockage?: Stockage;
  /** Clé de l'état de mesure, si le jeu en avait une autre que <jeu>.mesure. */
  cle?: string;
  /** Clé du refus de la mesure, si le jeu en avait une autre que <jeu>.mesureEnvoi. */
  cleEnvoi?: string;
  now?: () => number;
  /** Envoi (par défaut : creerEnvoi(options).envoyer). */
  envoyer?: (e: Evenement) => void;
  contexte?: () => Contexte;
  /** Champs du jeu ajoutés à chaque événement (version, mode…), sous ceux du kit et au-dessus des props de l'appel. */
  champs?: () => Props;
  /** Nom du champ de durée calculé par le kit (partie_fin et fins d'étapes) : 'duree_s' par défaut. */
  dureeAuto?: string;
  /** Champs de « session » pour les étapes de la veille, par type : { niveau: 'niveaux_hier' }. */
  hier?: Record<string, string>;
  /** État d'avant à reprendre une fois dans les étapes : champ de l'ancien état → type ({ niveaux: 'niveau' }). */
  reprendre?: Record<string, string>;
  /** Portail du build, s'il n'est pas donné par VITE_PLATEFORME (Teinte : __PORTAIL__ de vite.config.ts). */
  portail?: string;
  /** Appli Android, premier lancement : attendre l'Install Referrer (8 s au plus). Faux si le jeu ne le lit pas. */
  attendreReferrer?: boolean;
  /** session : champ parties_hier (vrai par défaut). Faux pour garder les événements d'un jeu qui ne l'envoyait pas. */
  partiesHier?: boolean;
  /** etape : champ « <type>: id » (vrai par défaut). Faux si le jeu envoie l'identifiant lui-même, sous un autre nom. */
  champEtape?: boolean;
  /** partieFin sans partieDebut (ou deux fois) : rien n'est envoyé. Vrai pour l'envoyer quand même (avant 0.6.0). */
  finSansDebut?: boolean;
  /** Faux : pas de « <type>_du_jour » dans les fins, échecs et abandons d'étape, ni de partie_du_jour dans partie_fin
   *  (ils restent dans les débuts). Vrai par défaut. */
  duJourALaFin?: boolean;
  /** Plateforme envoyée au collecteur, si le kit ne la reconnaît pas. Par défaut : « android » dans l'appli Capacitor
   *  ou une TWA (référent android-app://, ou ?source=twa, retenu pour la session), « ios », sinon « web ». */
  plateforme?: 'web' | 'android' | 'ios';
  /** Faux : rien ne part au collecteur (l'événement « orbite-mesure » reste émis sur window). Vrai par défaut, sauf
   *  sur un build ouvert en local (localhost, 127.0.0.1) hors application : coupé, sauf si VITE_MESURE_URL est donnée. */
  active?: boolean;
  /** Ancienne clé de refus (« oui » = mesure coupée), reprise une fois dans cleEnvoi puis effacée (Tonnelle : <jeu>.mesureCoupee). */
  ancienneCleCoupee?: string;
}

export class Mesure {
  private etat: EtatMesure;
  private readonly now: () => number;
  private readonly envoyer: (e: Evenement) => void;
  private readonly contexte: () => Contexte;
  private readonly ls: Stockage;
  private readonly cle: string;
  private readonly o: OptionsMesure;
  /** Débuts d'étapes en cours (type:id → instant), pour la durée. */
  private readonly debuts = new Map<string, number>();
  /** Champs de l'état que le kit ne connaît pas (Frontière : tuto) : gardés tels quels. */
  private autres: Record<string, unknown> = {};
  /** Envoi au collecteur, et le réglage du joueur (Réglages → « Mesure d'audience anonyme »). */
  readonly envoi: Envoi;
  private debutPartie: number | null = null;
  private visibleDepuis: number | null = null;
  private dureeSession = 0;
  readonly tampon: Evenement[] = [];

  constructor(o: OptionsMesure) {
    this.ls = o.stockage ?? store;
    this.cle = o.cle ?? `${o.jeu}.mesure`;
    this.now = o.now ?? (() => Date.now());
    this.o = o;
    this.envoi = creerEnvoi(o);
    this.envoyer = o.envoyer ?? this.envoi.envoyer;
    this.contexte = o.contexte ?? (() => contexteNavigateur(o.env ?? META() ?? {}, o.portail));
    const j = jourLocal(this.now());
    const e = this.ls.json<(EtatMesure & Record<string, unknown>) | null>(this.cle, null);
    const etapes: Record<string, Record<string, number>> = { ...(e?.etapes ?? {}) };
    for (const [champ, type] of Object.entries(o.reprendre ?? {})) {
      const ancien = e?.[champ];
      if (!etapes[type] && ancien && typeof ancien === 'object') etapes[type] = ancien as Record<string, number>;
    }
    if (e && typeof e === 'object') {
      const { premier: _p, jours: _j, parties: _pa, etapes: _e, enCours: _c, signales: _s, acquisition: _a, ...reste } = e;
      for (const champ of Object.keys(o.reprendre ?? {})) delete reste[champ];
      this.autres = reste;
    }
    this.etat = e && typeof e.premier === 'number' && Array.isArray(e.jours)
      ? { premier: e.premier, jours: e.jours, parties: e.parties ?? {}, etapes, signales: e.signales ?? [], ...(e.enCours ? { enCours: e.enCours } : {}), ...(e.acquisition ? { acquisition: e.acquisition } : {}) }
      // première ouverture : l'acquisition est calculée ici, une seule fois
      : { premier: j, jours: [], parties: {}, signales: [], acquisition: calculerAcquisition(this.lireContexte()) };
    // Premier lancement de l'appli Android : les événements attendent l'Install Referrer (attendreReferrer), pour
    // partir avec la vraie source (campagne Google Ads…). Filet : envoyés quoi qu'il arrive au bout de 8 s.
    const c = this.lireContexte();
    if (!e && c.natif && !c.ios && o.attendreReferrer !== false) {
      this.attente = [];
      setTimeout(() => this.libererAttente(), 8000);
    }
  }

  /** Événements retenus pendant la lecture de l'Install Referrer (null : envoi direct). */
  private attente: Evenement[] | null = null;

  /** Appli Android, premier lancement : lit l'Install Referrer (`lire`, qui ne doit pas dépasser quelques secondes),
   *  précise la source, puis envoie les événements retenus. Sans effet ailleurs (web, joueur déjà connu). */
  async attendreReferrer(lire: () => Promise<string>) {
    if (!this.attente) return;
    let ref = '';
    try { ref = await lire(); } catch { /* referrer illisible : la source reste « play » */ }
    this.fixerAcquisitionNative(ref);
    this.libererAttente();
  }

  private libererAttente() {
    const retenus = this.attente;
    if (!retenus) return;
    this.attente = null;
    const acq = propsAcquisition(this.etat.acquisition);
    for (const e of retenus) {
      if (e.nom === 'session' || e.nom === 'retour') {
        const { source: _s, support: _m, campagne: _c, google_ads: _g, ...reste } = e.props;
        e.props = { ...reste, ...acq };
      }
      try { this.envoyer(e); } catch { /* la mesure ne doit jamais casser le jeu */ }
    }
  }

  private lireContexte(): Contexte {
    try { return this.contexte(); } catch { return { url: '', referrer: '', portail: '', natif: false, ios: false, langue: '', tactile: false }; }
  }

  acquisition(): Acquisition | undefined { return this.etat.acquisition; }

  /** App Android (Capacitor) : chaîne du Play Install Referrer (« utm_source=…&utm_medium=… »), lue par le plugin natif
   *  InstallReferrer (src/natif/referrer.ts) au premier lancement. Ne change l'acquisition que si la source vaut encore
   *  « play ». Installation naturelle (« utm_source=google-play » sans gclid) : la source reste « play ». Clic Google Ads
   *  (gclid, gbraid ou wbraid ; utm_source absent, « google » ou « google-play ») : « google_ads », comme sur le web.
   *  Jamais la valeur du gclid. Retourne vrai si elle a changé. */
  fixerAcquisitionNative(ref: string): boolean {
    const a = this.etat.acquisition;
    if (!a || a.source !== 'play' || !ref) return false;
    const q = new URLSearchParams(ref.replace(/^\?/, ''));
    const google_ads = CLES_GOOGLE_ADS.some(k => q.has(k));
    let source = texte(q.get('utm_source'), 40).toLowerCase();
    if (!google_ads && source === 'google-play') return false;
    if (google_ads && (!source || source === 'google' || source === 'google-play')) source = 'google_ads';
    if (!source) return false;
    this.etat.acquisition = {
      ...a, source, support: texte(q.get('utm_medium')), campagne: texte(q.get('utm_campaign')),
      contenu: texte(q.get('utm_content')), google_ads,
    };
    this.sauver();
    return true;
  }

  jour() { return jourLocal(this.now()) - this.etat.premier; }

  private emettre(nom: string, props: Props = {}) {
    const e: Evenement = { nom, props: { jour: this.jour(), ...this.champsJeu(), ...props }, t: this.now() };
    this.tampon.push(e);
    if (this.tampon.length > 50) this.tampon.shift();
    if (this.attente) { this.attente.push(e); return; }
    try { this.envoyer(e); } catch { /* la mesure ne doit jamais casser le jeu */ }
  }

  private sauver() {
    // reprendre : l'ancien champ est aussi écrit, pour qu'un retour à l'ancienne version du jeu garde ses compteurs
    const ancien = Object.fromEntries(Object.entries(this.o.reprendre ?? {}).map(([champ, type]) => [champ, this.etat.etapes?.[type] ?? {}]));
    this.ls.set(this.cle, JSON.stringify({ ...this.autres, ...ancien, ...this.etat }));
  }

  private champsJeu(): Props {
    try { return this.o.champs?.() ?? {}; } catch { return {}; }
  }

  /** À l'ouverture du jeu. */
  session(props: Props = {}) {
    const j = this.jour();
    const nouveau = !this.etat.jours.length;
    const premiere_du_jour = !this.etat.jours.includes(j);
    if (premiere_du_jour) {
      this.etat.jours.push(j);
      if (this.etat.jours.length > 60) this.etat.jours.shift();
    }
    const c = this.lireContexte();
    const acq = propsAcquisition(this.etat.acquisition);
    this.emettre('session', {
      nouveau, premiere_du_jour, jours_actifs: this.etat.jours.length,
      ...(this.o.partiesHier !== false ? { parties_hier: this.etat.parties[String(j - 1)] ?? 0 } : {}),
      ...Object.fromEntries(Object.entries(this.o.hier ?? {}).map(([type, champ]) => [champ, this.etat.etapes?.[type]?.[String(j - 1)] ?? 0])),
      ...acq, ...(c.langue ? { langue: c.langue } : {}), tactile: c.tactile, portail: portailDe(c), ...props,
    });
    // jour exact (relatif à la première ouverture), indépendant de `jours` : J30 reste juste même avec 60 jours gardés
    for (const r of RETOURS) {
      if (j === r && !this.etat.signales.includes(r)) {
        this.etat.signales.push(r);
        this.emettre('retour', { j: r, ...acq });
      }
    }
    this.sauver();
    this.visibleDepuis = this.now();
  }

  /** Le jeu passe au premier plan (true) ou en arrière-plan (false) : la session se mesure en temps visible. */
  visibilite(visible: boolean) {
    if (visible && this.visibleDepuis === null) this.visibleDepuis = this.now();
    if (!visible && this.visibleDepuis !== null) {
      this.dureeSession += this.now() - this.visibleDepuis;
      this.visibleDepuis = null;
      this.emettre('session_fin', { duree_s: Math.round(this.dureeSession / 1000) });
    }
  }

  partieDebut(props: Props = {}) {
    const j = String(this.jour());
    this.etat.parties[j] = (this.etat.parties[j] ?? 0) + 1;
    // 14 jours gardés (parties_hier et partie_du_jour n'en lisent que deux)
    for (const k of Object.keys(this.etat.parties)) if (Number(k) < Number(j) - 14) delete this.etat.parties[k];
    this.debutPartie = this.now();
    this.emettre('partie_debut', { partie_du_jour: this.etat.parties[j], ...props });
    this.sauver();
  }

  /** Durée calculée (secondes écoulées depuis partieDebut) sous dureeAuto ; le jeu peut la remplacer dans props. */
  partieFin(props: Props = {}) {
    // sans partie en cours (déjà finie, ou jamais commencée) : rien n'est envoyé
    if (this.debutPartie === null && this.o.finSansDebut !== true) return;
    const duree = this.debutPartie !== null ? Math.round((this.now() - this.debutPartie) / 1000) : 0;
    const duJour: Props = this.o.duJourALaFin === false ? {} : { partie_du_jour: this.etat.parties[String(this.jour())] ?? 1 };
    this.emettre('partie_fin', { ...duJour, [this.o.dureeAuto ?? 'duree_s']: duree, ...props });
    this.debutPartie = null;
  }

  /**
   * Étape de progression, quelle qu'elle soit : type 'niveau', 'chapitre', 'monde', 'defi'… Envoie « <type>_<etat> »
   * (niveau_debut, niveau_fin, niveau_echec, niveau_abandon) avec { <type>: id, <type>_du_jour } ; à la fin, l'échec
   * ou l'abandon, la durée depuis le début de cette même étape (dureeAuto). `donnees` : champs du jeu, qui priment.
   */
  etape(type: string, id: string | number, etat: 'debut' | 'fin' | 'echec' | 'abandon', donnees: Props = {}) {
    const j = String(this.jour());
    const cle = `${type}:${id}`;
    const parJour = ((this.etat.etapes ??= {})[type] ??= {});
    if (etat === 'debut') {
      parJour[j] = (parJour[j] ?? 0) + 1;
      // 60 jours gardés au plus, comme `jours`
      const vieux = Object.keys(parJour).map(Number).sort((a, b) => a - b);
      for (const k of vieux.slice(0, Math.max(0, vieux.length - 60))) delete parJour[String(k)];
      this.debuts.set(cle, this.now());
      // gardé aussi dans l'état (20 au plus) : une étape reprise après un rechargement a encore sa durée
      const enCours = { ...(this.etat.enCours ?? {}), [cle]: this.now() };
      const cles = Object.keys(enCours).sort((a, b) => enCours[a]! - enCours[b]!);
      for (const k of cles.slice(0, Math.max(0, cles.length - 20))) delete enCours[k];
      this.etat.enCours = enCours;
      this.emettre(`${type}_debut`, { ...this.idEtape(type, id), [`${type}_du_jour`]: parJour[j], ...donnees });
      this.sauver();
      return;
    }
    const ici = this.debuts.get(cle);
    const garde = this.etat.enCours?.[cle];
    this.debuts.delete(cle);
    if (garde !== undefined) { delete this.etat.enCours![cle]; this.sauver(); }
    const debut = ici ?? garde;
    // commencée dans une session précédente : durée depuis ce début (jeu fermé compris), signalée par reprise
    const duree = debut !== undefined
      ? { [this.o.dureeAuto ?? 'duree_s']: Math.max(0, Math.round((this.now() - debut) / 1000)), ...(ici === undefined ? { reprise: true } : {}) }
      : {};
    const duJour: Props = this.o.duJourALaFin === false ? {} : { [`${type}_du_jour`]: parJour[j] ?? 1 };
    this.emettre(`${type}_${etat}`, { ...this.idEtape(type, id), ...duJour, ...duree, ...donnees });
  }

  private idEtape(type: string, id: string | number): Props { return this.o.champEtape === false ? {} : { [type]: id }; }

  /** Étapes d'un type commencées un jour relatif (aujourd'hui par défaut). */
  etapesDuJour(type: string, j = this.jour()) { return this.etat.etapes?.[type]?.[String(j)] ?? 0; }

  evenement(nom: string, props: Props = {}) { this.emettre(nom, props); }

  revenu(j: number) { return this.etat.jours.includes(j); }
  partiesDuJour(j = this.jour()) { return this.etat.parties[String(j)] ?? 0; }
}

/** Collecteur du studio (dépôt Orbite-Studio/mesure) : aucune IP lue ni gardée, événements effacés après 13 mois. */
export const COLLECTE = 'https://mesure.orbitestudio.com/v1/evenements';

/** Message d'erreur sans donnée du joueur : adresses (jetons en paramètre), e-mails et longues suites de chiffres. */
export function nettoyerMessage(m: string): string {
  return String(m)
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>)]+/gi, (u) => { try { const x = new URL(u); return `${x.origin}${x.pathname}`; } catch { return '<url>'; } })
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\d{6,}/g, '<n>');
}

/**
 * Erreurs du jeu (cinq par session au plus) : message court, fichier, ligne et version, rien sur le joueur (Tonnelle).
 * À brancher le plus tôt possible, avant les chargements. Renvoie la fonction de signalement (échec du démarrage…).
 */
export function brancherErreurs(m: Pick<Mesure, 'evenement'>, version: string, max = 5): (message: string, fichier?: string, ligne?: number) => void {
  let n = 0;
  const erreur = (message: string, fichier = '', ligne = 0) => {
    if (n++ >= max) return;
    const p: Props = { message: nettoyerMessage(message).slice(0, 100), fichier: fichier.split('/').pop()?.split('?')[0]?.slice(0, 60) ?? '', version };
    if (ligne > 0) p.ligne = ligne;
    m.evenement('erreur', p);
  };
  if (typeof addEventListener === 'undefined') return erreur;
  addEventListener('error', (e) => erreur(String((e as ErrorEvent).message || 'erreur'), (e as ErrorEvent).filename, (e as ErrorEvent).lineno));
  addEventListener('unhandledrejection', (e) => {
    const raison = (e as PromiseRejectionEvent).reason as Error | undefined;
    // promesse rejetée : fichier et ligne d'après la première ligne de la pile, quand il y en a une
    const pile = /([^/\s()]+\.[cm]?js)(?:\?[^:\s()]*)?:(\d+):\d+/.exec(String(raison?.stack ?? ''));
    erreur(String(raison?.message ?? (e as PromiseRejectionEvent).reason ?? 'promesse rejetée'), pile?.[1] ?? '', pile ? Number(pile[2]) : 0);
  });
  return erreur;
}

/** Le collecteur écarte tout événement dont le nom ou une clé sort de [a-z0-9_] (40 car.) ou dont une valeur n'est pas
 *  simple : clés mises en snake_case, textes coupés à 100 caractères, valeurs composées ou non finies écartées. */
const cleCollecte = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
export function pourCollecte(e: Evenement): Evenement {
  const props: Props = {};
  for (const [k, v] of Object.entries(e.props as Record<string, unknown>).slice(0, 30)) {
    if (typeof v === 'string') props[cleCollecte(k)] = v.slice(0, 100);
    else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) props[cleCollecte(k)] = v;
  }
  return { nom: cleCollecte(e.nom), props, t: e.t };
}

/** Session de test (captures, vidéos, robots, appareils du studio) : ses événements partent avec « test: true », que les
 *  tableaux Grafana masquent par défaut. Vrai si le navigateur est piloté (navigator.webdriver), si l'adresse porte
 *  ?test=1 (l'appareil reste alors marqué par localStorage « orbite-test », que ?test=0 efface) ou si l'appareil est
 *  déjà marqué. Sans navigateur (tests unitaires) : faux. */
export const CLE_TEST = 'orbite-test';
export function estSessionTest(page: () => { webdriver: boolean; url: string } = pageNavigateur, ls: Stockage = store): boolean {
  try {
    const { webdriver, url } = page();
    const t = parametres(url).get('test');
    if (t === '1') ls.set(CLE_TEST, '1');
    else if (t === '0') ls.remove(CLE_TEST);
    return webdriver === true || t === '1' || ls.get(CLE_TEST) === '1';
  } catch { return false; }
}
function pageNavigateur() {
  if (typeof window === 'undefined') return { webdriver: false, url: '' };
  return {
    webdriver: typeof navigator !== 'undefined' && navigator.webdriver === true,
    url: typeof location !== 'undefined' ? String(location.href ?? '') : '',
  };
}
/** Ajoute « test: true » aux props d'un événement déjà mis au format du collecteur (30 clés au plus, comme lui). */
export function marquerTest(e: Evenement, test: boolean): Evenement {
  if (!test) return e;
  const props: Props = Object.fromEntries(Object.entries(e.props ?? {}).filter(([k]) => k !== 'test').slice(0, 29));
  return { ...e, props: { ...props, test: true } };
}
export interface Envoi {
  envoyer(e: Evenement): void;
  /** Le joueur n'a pas coupé la mesure. */
  actif(): boolean;
  /** Réglage « Mesure d'audience anonyme » : appliqué tout de suite et mémorisé sur l'appareil. */
  regler(v: boolean): void;
}

/**
 * Envoi au collecteur : CustomEvent « orbite-mesure » sur window, puis sendBeacon vers COLLECTE dans les builds (site et
 * app Android), ou vers VITE_MESURE_URL si elle est donnée ; jamais si le joueur a coupé la mesure.
 */
export function creerEnvoi(o: Pick<OptionsMesure, 'jeu' | 'env' | 'stockage' | 'cleEnvoi' | 'ancienneCleCoupee' | 'active' | 'plateforme'>): Envoi {
  const ls = o.stockage ?? store;
  const CLE_ENVOI = o.cleEnvoi ?? `${o.jeu}.mesureEnvoi`;
  if (o.ancienneCleCoupee) {
    const ancien = ls.get(o.ancienneCleCoupee);
    if (ancien !== null) {
      if (ls.get(CLE_ENVOI) === null) ls.set(CLE_ENVOI, ancien === 'oui' ? 'non' : 'oui');
      ls.remove(o.ancienneCleCoupee);
    }
  }
  let actif = ls.get(CLE_ENVOI) !== 'non';
  estTwa(); // dès la création : le référent android-app:// n'est lu qu'au premier chargement de la page
  /** Évaluée une seule fois, au premier envoi (dès l'ouverture du jeu). */
  let sessionTest: boolean | undefined;
  return {
    actif: () => actif,
    regler(v) { actif = v; ls.set(CLE_ENVOI, v ? 'oui' : 'non'); },
    envoyer(e) {
      if (typeof window === 'undefined') return;
      window.dispatchEvent(new CustomEvent('orbite-mesure', { detail: e }));
      const env = o.env ?? META() ?? {};
      const donnee = env.VITE_MESURE_URL as string | undefined;
      const url = donnee ?? (env.PROD && o.active !== false && (o.active === true || !buildLocal()) ? COLLECTE : undefined);
      if (o.active !== false && actif && url && typeof navigator !== 'undefined' && navigator.sendBeacon) {
        sessionTest ??= estSessionTest(pageNavigateur, ls);
        // aucun identifiant de joueur ni d'appareil : seulement le jeu, la plateforme et l'événement
        navigator.sendBeacon(url, JSON.stringify({ jeu: o.jeu, plateforme: o.plateforme ?? plateformeEnvoi(), ...marquerTest(pourCollecte(e), sessionTest) }));
      }
      if (env.DEV) console.debug('[mesure]', e.nom, e.props);
    },
  };
}

/** Build ouvert en local (vite preview, serveur de test), hors application (dont l'origine est aussi localhost). */
function buildLocal(): boolean {
  if (capacitor()?.isNativePlatform?.() === true) return false;
  try { return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/.test(String(globalThis.location?.hostname ?? '')); } catch { return false; }
}

/** Appli Android en TWA (Trusted Web Activity) : référent android-app:// ou ?source=twa, retenu pour la session. */
export function estTwa(): boolean {
  try {
    const ss = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (ss?.getItem('orbite.twa') === '1') return true;
    const ref = String((globalThis as { document?: { referrer?: string } }).document?.referrer ?? '');
    const twa = ref.startsWith('android-app://') || new URLSearchParams(String(globalThis.location?.search ?? '')).get('source') === 'twa';
    if (twa) ss?.setItem('orbite.twa', '1');
    return twa;
  } catch { return false; }
}

type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string };
const capacitor = () => (typeof window !== 'undefined' ? (window as { Capacitor?: CapacitorGlobal }).Capacitor : undefined);

/** Plateforme envoyée : « android » dans l'app native, « ios » si Capacitor le dit, sinon « web » (portails compris). */
function plateformeEnvoi(): 'web' | 'android' | 'ios' {
  const cap = capacitor();
  if (cap?.isNativePlatform?.() !== true) return estTwa() ? 'android' : 'web';
  return cap.getPlatform?.() === 'ios' ? 'ios' : 'android';
}

/** Portails de jeux reconnus par la détection de la couche pub (VITE_PLATEFORME). */
const PORTAILS = ['crazygames', 'gamedistribution', 'poki', 'playgama'];

/** Portail d'après le build ; h5 (AdSense H5 sur notre site), admob et aucune ne sont pas des portails. */
export function portailDeBuild(p: string | undefined): string {
  return p && !['h5', 'admob', 'aucune'].includes(p) ? p.toLowerCase().slice(0, 40) : '';
}

function contexteNavigateur(env: Env, portailBuild?: string): Contexte {
  const cap = capacitor();
  const natif = cap?.isNativePlatform?.() === true;
  let portail = portailDeBuild(portailBuild);
  if (!portail) try {
    const p: string = detecterPlateforme(String(location.href), env.VITE_PLATEFORME as string | undefined, !!env.DEV);
    if (PORTAILS.includes(p)) portail = p;
  } catch { /* hors navigateur */ }
  return {
    url: typeof location !== 'undefined' ? String(location.href ?? '') : '',
    referrer: typeof document !== 'undefined' ? String(document.referrer ?? '') : '',
    portail,
    natif,
    ios: natif && cap?.getPlatform?.() === 'ios',
    langue: typeof navigator !== 'undefined' ? (navigator.language ?? '').slice(0, 2).toLowerCase() : '',
    tactile: typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0,
  };
}

// ———————————————————————————————————————— acquisition et contexte de session
// D'où vient le joueur, calculé une seule fois à la toute première ouverture (état de mesure absent) et gardé dans
// l'état de mesure : utm_source, sinon google_ads (gclid / gbraid / wbraid, dont on ne garde que la présence), sinon le
// portail, sinon « play » (app Android : Capacitor natif, ou TWA ouverte par android-app:// ou ?source=twa), sinon le
// domaine du site d'origine (referrer externe), sinon « direct ». Aucun identifiant : seulement des noms de sources.

export interface Acquisition {
  source: string;
  support: string;
  campagne: string;
  contenu: string;
  /** Lien d'une campagne Google Ads (présence d'un gclid, gbraid ou wbraid ; jamais sa valeur). */
  google_ads: boolean;
  /** Domaine du site d'origine (referrer externe), même s'il y a des utm. */
  referent: string;
}

/** Ce que la mesure lit de la page (injectable en test). */
export interface Contexte {
  url: string;
  referrer: string;
  /** Portail de jeux (crazygames, gamedistribution, poki, playgama…), vide sinon. */
  portail: string;
  /** Application native (Capacitor). */
  natif: boolean;
  ios: boolean;
  langue: string;
  tactile: boolean;
}

const CLES_GOOGLE_ADS = ['gclid', 'gbraid', 'wbraid'];
const texte = (v: string | null | undefined, n = 100) => (v ?? '').trim().slice(0, n);
const domaineDe = (u: string) => {
  try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
};
const parametres = (url: string) => {
  try { return new URL(url).searchParams; } catch { return new URLSearchParams(); }
};

/** Application Android : Capacitor natif, ou TWA (ouverte par android-app://… ou avec ?source=twa). */
export const estAppAndroid = (c: Pick<Contexte, 'url' | 'referrer' | 'natif' | 'ios'>) =>
  (c.natif && !c.ios) || c.referrer.startsWith('android-app://') || parametres(c.url).get('source') === 'twa';
/** Magasin de l'application : « play » (Android), « app_store » (iOS), vide sur le web. */
const magasin = (c: Contexte) => (c.natif && c.ios ? 'app_store' : estAppAndroid(c) ? 'play' : '');

/** Domaine du referrer s'il est externe (ni le domaine du jeu, ni orbitestudio.com, ni une app Android), sinon ''. */
export function referentExterne(referrer: string, url: string): string {
  if (!referrer || !/^https?:/i.test(referrer)) return '';
  const d = domaineDe(referrer), jeu = domaineDe(url);
  if (!d || d === jeu || d === 'orbitestudio.com' || d.endsWith('.orbitestudio.com')) return '';
  return d;
}

export function calculerAcquisition(c: Contexte): Acquisition {
  const q = parametres(c.url);
  const google_ads = CLES_GOOGLE_ADS.some(k => q.has(k));
  const referent = referentExterne(c.referrer, c.url);
  const utm = texte(q.get('utm_source'), 40).toLowerCase();
  // clic Google Ads tagué utm_source=google : source « google_ads », comme dans l'appli Android (Install Referrer)
  const source = (google_ads && /^google$/i.test(utm) ? '' : utm) || (google_ads ? 'google_ads' : '') || c.portail || magasin(c) || referent || 'direct';
  return {
    source: source.toLowerCase().slice(0, 40),
    support: texte(q.get('utm_medium')),
    campagne: texte(q.get('utm_campaign')),
    contenu: texte(q.get('utm_content')),
    google_ads,
    referent,
  };
}

/** Props jointes à « session » et à « retour » : source, support, campagne (et google_ads s'il est vrai), sans les
 *  valeurs vides. Un joueur d'avant la mesure de l'acquisition : source « inconnue ». */
export function propsAcquisition(a: Acquisition | undefined): Props {
  if (!a) return { source: 'inconnue' };
  const p: Props = { source: a.source || 'inconnue' };
  if (a.support) p.support = a.support;
  if (a.campagne) p.campagne = a.campagne;
  if (a.google_ads) p.google_ads = true;
  return p;
}

/** Portail envoyé avec « session » : le portail de jeux, sinon « play » (app Android), sinon « site ». */
export const portailDe = (c: Contexte) => c.portail || magasin(c) || 'site';
