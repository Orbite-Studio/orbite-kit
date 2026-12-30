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
import { estTwa } from './plateforme.js';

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
  /** Non donnée (conseillé) : envoi, sauf sur un build ouvert en local (localhost, 127.0.0.1) hors application, coupé
   *  sauf si VITE_MESURE_URL est donnée. Vrai : envoi partout, même en local (pour tester le collecteur). Faux : rien ne
   *  part au collecteur (l'événement « orbite-mesure » reste émis sur window). */
  active?: boolean;
  /** Ancienne clé de refus (« oui » = mesure coupée), reprise une fois dans cleEnvoi puis effacée (Tonnelle : <jeu>.mesureCoupee). */
  ancienneCleCoupee?: string;
  /** Valeur de ancienneCleCoupee qui veut dire « mesure coupée » : texte exact, ou fonction. « oui » par défaut ;
   *  « 1 » pour une clé en 0/1 (Orbitum, Corsaven). */
  ancienneValeurCoupee?: string | ((v: string) => boolean);
  /** Vrai : partieDebut pendant une partie en cours envoie d'abord partie_abandon (raison « nouvelle_partie »).
   *  Faux par défaut (la partie en cours est oubliée sans rien envoyer, comme avant). */
  abandonAuto?: boolean;
  /** Vrai : les props données à partieDebut sont reprises dans partie_fin et partie_abandon (sous les champs du kit ;
   *  les props de l'appel priment toujours). Faux par défaut. */
  recopierDebut?: boolean;
  /** Faux : « jour » seulement dans « session » (Baragouin) ; vrai par défaut, dans chaque événement. */
  jourPartout?: boolean;
  /**
   * Joueur déjà connu du jeu sans état de mesure (il jouait avant la mesure, ou l'avait coupée) : vrai → la première
   * « session » porte nouveau: false et aucune acquisition (source « inconnue »). Lu seulement quand le kit n'a encore
   * aucun jour (Baragouin : reprendreSuivi).
   */
  connu?: () => boolean;
  /** session_fin : « cumul » (par défaut) envoie le temps visible total de la session à chaque mise en arrière-plan ;
   *  « passage » envoie la durée de ce seul passage au premier plan, avec « passage: n » (1, 2, 3…). */
  sessionFin?: 'cumul' | 'passage';
  /** État rangé sous `cle` qui n'est pas au format du kit (pas de `premier` numérique ni de tableau `jours`) : le
   *  convertir au lieu de repartir de zéro (Corsaven : ouvertures et secondes par jour). null : repartir de zéro.
   *  Sans `acquisition` rendue, le joueur compte comme d'avant la mesure (source « inconnue »). Les champs de
   *  l'ancien état restent gardés tels quels à côté. */
  convertir?: (ancien: Record<string, unknown>) => Partial<EtatMesure> | null;
  /** Retouche UNE fois un état déjà enregistré, même au format du kit (Survivors : ancien champ `acq` → `acquisition` ;
   *  Baragouin : champ `origine`). Reçoit une copie de tout l'état (champs du kit et du jeu, après `convertir`) et rend
   *  l'état complet à garder (premier numérique et jours en tableau, sinon ignoré), ou null pour ne rien changer.
   *  Faite au plus une fois par `versionMigration` : le numéro est gardé dans l'état (champ `migration`). Un joueur
   *  neuf n'a rien à reprendre : il est marqué sans appel. Une erreur compte comme faite (état laissé tel quel). */
  migrer?: (etat: EtatMesure & Record<string, unknown>) => (EtatMesure & Record<string, unknown>) | null;
  /** Numéro de la migration (1 par défaut) : l'augmenter pour en faire une nouvelle sur les états déjà migrés. */
  versionMigration?: number;
  /** Ancien refus rangé dans la clé de l'ÉTAT elle-même (Orbitum avant le 04/12/2026 : orbitum.mesure = '0', '1' sinon).
   *  Une valeur qui n'est pas un objet JSON sous `cle` est lue comme l'ancien réglage : reprise une fois dans cleEnvoi
   *  (si cleEnvoi est vide), puis effacée ; l'état repart de zéro. Vrai : « coupée » selon ancienneValeurCoupee ;
   *  texte ou fonction : sa propre règle (Orbitum : v => v === '0'). Absent : comme avant (valeur écrasée). */
  ancienRefusDansEtat?: boolean | string | ((v: string) => boolean);
}

/** Vrai si `ancien` veut dire « mesure coupée » selon `v` (texte exact ou fonction ; « oui » par défaut). */
function valeurCoupee(ancien: string, v: string | ((v: string) => boolean) | undefined): boolean {
  try { return typeof v === 'function' ? v(ancien) === true : ancien === (v ?? 'oui'); } catch { return false; }
}

function estObjetJson(brut: string): boolean {
  try { const v: unknown = JSON.parse(brut); return !!v && typeof v === 'object'; } catch { return false; }
}

const CHAMPS_KIT = ['premier', 'jours', 'parties', 'etapes', 'enCours', 'signales', 'acquisition'] as const;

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
  /** Props de partieDebut (recopierDebut). */
  private propsDebut: Props = {};
  /** Passages au premier plan déjà signalés par session_fin (sessionFin: 'passage'). */
  private passages = 0;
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
    const auFormat = !!e && typeof e.premier === 'number' && Array.isArray(e.jours);
    const converti = !auFormat && e && typeof e === 'object' ? this.convertirAncien(e) : null;
    this.etat = auFormat
      ? { premier: e!.premier, jours: e!.jours, parties: e!.parties ?? {}, etapes, signales: e!.signales ?? [], ...(e!.enCours ? { enCours: e!.enCours } : {}), ...(e!.acquisition ? { acquisition: e!.acquisition } : {}) }
      : converti
        ? {
          premier: typeof converti.premier === 'number' ? converti.premier : j,
          jours: Array.isArray(converti.jours) ? converti.jours : [],
          parties: converti.parties ?? {},
          etapes: { ...etapes, ...(converti.etapes ?? {}) },
          signales: Array.isArray(converti.signales) ? converti.signales : [],
          ...(converti.enCours ? { enCours: converti.enCours } : {}),
          ...(converti.acquisition ? { acquisition: converti.acquisition } : {}),
        }
        // première ouverture : l'acquisition est calculée ici, une seule fois
        : { premier: j, jours: [], parties: {}, signales: [], acquisition: calculerAcquisition(this.lireContexte()) };
    const migre = this.migrerUneFois(!!e && typeof e === 'object' && (auFormat || !!converti));
    if (converti || migre) this.sauver();
    this.cleAttente = `${this.cle}.attente`;
    const retenus = this.lireAttente();
    // Premier lancement de l'appli Android : les événements attendent l'Install Referrer (attendreReferrer), pour
    // partir avec la vraie source (campagne Google Ads…). Filet : envoyés quoi qu'il arrive au bout de 8 s.
    // Gardés aussi sous <cle>.attente : une appli fermée pendant l'attente les envoie à l'ouverture suivante.
    const c = this.lireContexte();
    if (!e && c.natif && !c.ios && o.attendreReferrer !== false) {
      this.attente = retenus;
      if (retenus.length) this.garderAttente();
      setTimeout(() => this.libererAttente(), 8000);
    } else if (retenus.length) {
      this.attente = retenus;
      this.libererAttente();
    }
  }

  private convertirAncien(e: Record<string, unknown>): Partial<EtatMesure> | null {
    if (!this.o.convertir) return null;
    try {
      const r = this.o.convertir(e);
      return r && typeof r === 'object' ? r : null;
    } catch { return null; }
  }

  /** migrer : appliquée si l'état gardé n'a pas encore ce numéro de migration. Rend vrai s'il faut sauver. */
  private migrerUneFois(existant: boolean): boolean {
    const migrer = this.o.migrer;
    if (!migrer) return false;
    const version = this.o.versionMigration ?? 1;
    const faite = typeof this.autres.migration === 'number' ? this.autres.migration : 0;
    if (faite >= version) return false;
    if (existant) {
      try {
        const copie = JSON.parse(JSON.stringify({ ...this.autres, ...this.etat })) as EtatMesure & Record<string, unknown>;
        const r = migrer(copie);
        if (r && typeof r === 'object' && typeof r.premier === 'number' && Array.isArray(r.jours)) {
          const reste: Record<string, unknown> = { ...r };
          for (const c of CHAMPS_KIT) delete reste[c];
          for (const champ of Object.keys(this.o.reprendre ?? {})) delete reste[champ];
          this.etat = {
            premier: r.premier, jours: r.jours,
            parties: r.parties && typeof r.parties === 'object' ? r.parties : {},
            etapes: r.etapes && typeof r.etapes === 'object' ? r.etapes : {},
            signales: Array.isArray(r.signales) ? r.signales : [],
            ...(r.enCours ? { enCours: r.enCours } : {}),
            ...(r.acquisition ? { acquisition: r.acquisition } : {}),
          };
          this.autres = reste;
        }
      } catch { /* migration illisible : état laissé tel quel, comptée comme faite */ }
    }
    this.autres.migration = version;
    return true;
  }

  /** Clé des événements retenus pendant l'attente de l'Install Referrer. */
  private readonly cleAttente: string;

  private lireAttente(): Evenement[] {
    const l = this.ls.json<unknown>(this.cleAttente, null);
    if (!Array.isArray(l)) { if (l !== null) this.ls.remove(this.cleAttente); return []; }
    return l.filter((x): x is Evenement => !!x && typeof x === 'object' && typeof (x as Evenement).nom === 'string'
      && !!(x as Evenement).props && typeof (x as Evenement).props === 'object' && typeof (x as Evenement).t === 'number').slice(-50);
  }

  private garderAttente() {
    if (this.attente) this.ls.set(this.cleAttente, JSON.stringify(this.attente.slice(-50)));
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
    this.ls.remove(this.cleAttente);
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
    const e: Evenement = { nom, props: ordonner(this.o.jourPartout === false && nom !== 'session' ? undefined : this.jour(), this.champsJeu(), props), t: this.now() };
    this.tampon.push(e);
    if (this.tampon.length > 50) this.tampon.shift();
    if (this.attente) { this.attente.push(e); this.garderAttente(); return; }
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
    let connu = false;
    if (!this.etat.jours.length && this.o.connu) try { connu = this.o.connu() === true; } catch { /* inconnu : nouveau */ }
    const nouveau = !this.etat.jours.length && !connu;
    // déjà connu du jeu : pas acquis aujourd'hui, source « inconnue » comme un joueur d'avant la mesure (Baragouin)
    if (connu) delete this.etat.acquisition;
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

  /** Le jeu passe au premier plan (true) ou en arrière-plan (false) : la session se mesure en temps visible.
   *  En arrière-plan, session_fin part avec `props` en plus (contexte du jeu : écran, mode…), qui priment. Sa durée
   *  suit l'option sessionFin : temps visible total de la session (« cumul », par défaut) ou de ce passage seul. */
  visibilite(visible: boolean, props: Props = {}) {
    if (visible && this.visibleDepuis === null) this.visibleDepuis = this.now();
    if (!visible && this.visibleDepuis !== null) {
      const passage = this.now() - this.visibleDepuis;
      this.dureeSession += passage;
      this.visibleDepuis = null;
      const duree: Props = this.o.sessionFin === 'passage'
        ? { duree_s: Math.round(passage / 1000), passage: ++this.passages }
        : { duree_s: Math.round(this.dureeSession / 1000) };
      this.emettre('session_fin', { ...duree, ...props });
    }
  }

  /** Nouvelle partie. Avec abandonAuto, une partie encore en cours est d'abord signalée par partie_abandon
   *  (raison « nouvelle_partie »). */
  partieDebut(props: Props = {}) {
    if (this.o.abandonAuto === true && this.debutPartie !== null) this.partieAbandon({ raison: 'nouvelle_partie' });
    const j = String(this.jour());
    this.etat.parties[j] = (this.etat.parties[j] ?? 0) + 1;
    // 14 jours gardés (parties_hier et partie_du_jour n'en lisent que deux)
    for (const k of Object.keys(this.etat.parties)) if (Number(k) < Number(j) - 14) delete this.etat.parties[k];
    this.debutPartie = this.now();
    this.propsDebut = this.o.recopierDebut === true ? { ...props } : {};
    this.emettre('partie_debut', { partie_du_jour: this.etat.parties[j], ...props });
    this.sauver();
  }

  /** Durée calculée (secondes écoulées depuis partieDebut) sous dureeAuto ; le jeu peut la remplacer dans props. */
  partieFin(props: Props = {}) {
    // sans partie en cours (déjà finie, ou jamais commencée) : rien n'est envoyé
    if (this.debutPartie === null && this.o.finSansDebut !== true) return;
    const duree = this.debutPartie !== null ? Math.round((this.now() - this.debutPartie) / 1000) : 0;
    this.emettre('partie_fin', this.propsFinPartie(duree, props));
    this.debutPartie = null;
    this.propsDebut = {};
  }

  /** Partie quittée sans fin (retour au menu, nouvelle partie…) : partie_abandon avec la durée (dureeAuto), partie_du_jour
   *  (sauf duJourALaFin: false) et `props` (raison…). Seulement si une partie est en cours ; elle ne l'est plus après :
   *  un partieFin qui suivrait n'envoie rien (une seule fin par partie, sauf finSansDebut). */
  partieAbandon(props: Props = {}) {
    if (this.debutPartie === null) return;
    const duree = Math.max(0, Math.round((this.now() - this.debutPartie) / 1000));
    this.emettre('partie_abandon', this.propsFinPartie(duree, props));
    this.debutPartie = null;
    this.propsDebut = {};
  }

  private propsFinPartie(duree: number, props: Props): Props {
    const duJour: Props = this.o.duJourALaFin === false ? {} : { partie_du_jour: this.etat.parties[String(this.jour())] ?? 1 };
    return { ...this.propsDebut, ...duJour, [this.o.dureeAuto ?? 'duree_s']: duree, ...props };
  }

  /**
   * Étape de progression, quelle qu'elle soit : type 'niveau', 'chapitre', 'monde', 'defi'… Envoie « <type>_<etat> »
   * (niveau_debut, niveau_fin, niveau_echec, niveau_abandon) avec { <type>: id, <type>_du_jour } ; à la fin, l'échec
   * ou l'abandon, la durée depuis le début de cette même étape (dureeAuto). `donnees` : champs du jeu, qui priment.
   *
   * `options.garder` (échec suivi de « continuer », Écluse) : l'échec part avec sa durée, mais l'étape reste en cours
   * avec son début d'origine ; la fin (ou un nouvel échec) qui suit porte alors la durée totale. Ne pas rappeler
   * 'debut' en continuant : ce serait une nouvelle étape (durée remise à zéro, <type>_du_jour compté de nouveau).
   * Sans `garder` (par défaut), toute fin, échec ou abandon clôt l'étape, comme avant.
   */
  etape(type: string, id: string | number, etat: 'debut' | 'fin' | 'echec' | 'abandon', donnees: Props = {}, options: { garder?: boolean } = {}) {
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
    if (options.garder !== true) {
      this.debuts.delete(cle);
      if (garde !== undefined) { delete this.etat.enCours![cle]; this.sauver(); }
    }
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

/** Props d'un événement : valeurs comme { jour, ...champs, ...props } (les props de l'appel priment sur les champs
 *  du jeu, qui priment sur « jour »), mais clés du kit et de l'appel d'abord, champs du jeu ensuite : le collecteur
 *  ne garde que 30 clés (pourCollecte), et un jeu riche en champs ne fait plus tomber ceux du kit. */
function ordonner(jour: number | undefined, champs: Props, props: Props): Props {
  const valeurs: Props = { ...(jour === undefined ? {} : { jour }), ...champs, ...props };
  const out: Props = {};
  for (const k of [...(jour === undefined ? [] : ['jour']), ...Object.keys(props)]) out[k] = valeurs[k]!;
  for (const k of Object.keys(champs)) if (!(k in out)) out[k] = valeurs[k]!;
  return out;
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

export interface OptionsErreurs {
  /** Erreurs envoyées par session au plus (5). */
  max?: number;
  /** Vrai : message tel quel (coupé à 100 caractères), sans nettoyerMessage, comme avant 0.6.0. À éviter : une adresse
   *  avec jeton ou un e-mail dans un message partirait au collecteur. Faux par défaut. */
  ancienFormat?: boolean;
}

/**
 * Erreurs du jeu (cinq par session au plus) : message court, fichier, ligne et version, rien sur le joueur (Tonnelle).
 * À brancher le plus tôt possible, avant les chargements. Renvoie la fonction de signalement (échec du démarrage…).
 * Le message est nettoyé (nettoyerMessage), sauf `ancienFormat`. `ligne` est omise quand elle vaut 0 ou est inconnue
 * (erreur de script tiers, promesse rejetée sans pile) : son absence veut dire « ligne inconnue ». Une promesse
 * rejetée prend fichier et ligne de la première ligne de sa pile, quand il y en a une. Troisième paramètre : `max`
 * (nombre) ou OptionsErreurs.
 */
export function brancherErreurs(m: Pick<Mesure, 'evenement'>, version: string, options: number | OptionsErreurs = 5): (message: string, fichier?: string, ligne?: number) => void {
  const o: OptionsErreurs = typeof options === 'number' ? { max: options } : options;
  const max = o.max ?? 5;
  let n = 0;
  const erreur = (message: string, fichier = '', ligne = 0) => {
    if (n++ >= max) return;
    const p: Props = { message: (o.ancienFormat === true ? String(message) : nettoyerMessage(message)).slice(0, 100), fichier: fichier.split('/').pop()?.split('?')[0]?.slice(0, 60) ?? '', version };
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
export function creerEnvoi(o: Pick<OptionsMesure, 'jeu' | 'env' | 'stockage' | 'cle' | 'cleEnvoi' | 'ancienneCleCoupee' | 'ancienneValeurCoupee' | 'ancienRefusDansEtat' | 'active' | 'plateforme'>): Envoi {
  const ls = o.stockage ?? store;
  const CLE_ENVOI = o.cleEnvoi ?? `${o.jeu}.mesureEnvoi`;
  if (o.ancienneCleCoupee) {
    const ancien = ls.get(o.ancienneCleCoupee);
    if (ancien !== null) {
      // illisible (la fonction lève) : mesure laissée active
      if (ls.get(CLE_ENVOI) === null) ls.set(CLE_ENVOI, valeurCoupee(ancien, o.ancienneValeurCoupee) ? 'non' : 'oui');
      ls.remove(o.ancienneCleCoupee);
    }
  }
  // ancien refus rangé dans la clé de l'état (après ancienneCleCoupee : un réglage plus récent l'emporte)
  const cleEtat = o.cle ?? `${o.jeu}.mesure`;
  if (o.ancienRefusDansEtat && cleEtat !== CLE_ENVOI) {
    const ancien = ls.get(cleEtat);
    if (ancien !== null && !estObjetJson(ancien)) {
      const regle = o.ancienRefusDansEtat === true ? o.ancienneValeurCoupee : o.ancienRefusDansEtat;
      if (ls.get(CLE_ENVOI) === null) ls.set(CLE_ENVOI, valeurCoupee(ancien, regle) ? 'non' : 'oui');
      ls.remove(cleEtat);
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

export { estTwa } from './plateforme.js';

/** Adresse de la page, lue et réécrite par appliquerReferrerTwa (injectable en test). */
export interface LieuPage {
  lire(): string;
  /** Remplace l'adresse sans recharger ni ajouter d'entrée à l'historique. */
  remplacer(url: string): void;
}
const lieuNavigateur: LieuPage = {
  lire: () => String(globalThis.location?.href ?? ''),
  remplacer: (url) => { const h = (globalThis as { history?: History }).history; h?.replaceState(h.state, '', url); },
};

/**
 * TWA (Écluse, Orbitum) : l'Install Referrer, lu par l'appli Android, arrive dans l'adresse de lancement sous `?ir=`
 * (chaîne « utm_source=…&utm_medium=… » encodée). Le passe à fixerAcquisitionNative, puis retire `ir` de l'adresse
 * (les autres paramètres et l'ancre restent). À appeler à l'ouverture, avant session(). Sans `ir` : rien. Ne lève
 * jamais. Renvoie la chaîne lue ('' sans `ir`).
 */
export function appliquerReferrerTwa(m: Pick<Mesure, 'fixerAcquisitionNative'>, o: { param?: string; lieu?: LieuPage } = {}): string {
  const param = o.param ?? 'ir';
  const lieu = o.lieu ?? lieuNavigateur;
  try {
    const href = lieu.lire();
    if (!href) return '';
    const u = new URL(href);
    if (!u.searchParams.has(param)) return '';
    const ref = u.searchParams.get(param) ?? '';
    try { if (ref) m.fixerAcquisitionNative(ref); } catch { /* la mesure ne doit jamais casser le jeu */ }
    u.searchParams.delete(param);
    try { lieu.remplacer(u.toString()); } catch { /* adresse laissée telle quelle */ }
    return ref;
  } catch { return ''; }
}

type CapacitorGlobal ={ isNativePlatform?: () => boolean; getPlatform?: () => string };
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
  // portail donné par le jeu (même vide, ou « h5 ») : il prime ; la détection (VITE_PLATEFORME, ?plateforme=) seulement sans
  if (portailBuild === undefined) try {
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
  (c.natif && !c.ios) || c.referrer.startsWith('android-app://') || parametres(c.url).get('source') === 'twa' ||
  // TWA rechargée : le référent android-app:// est perdu, estTwa() l'a gardé pour l'onglet
  (!c.natif && estTwa());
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
