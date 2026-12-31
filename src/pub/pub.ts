// Point d'entrée de la brique. Un jeu appelle uniquement ces fonctions ; les règles d'Orbite Studio
// (regles.ts) décident si une pub est montrée, l'adaptateur de la plateforme l'affiche.

import { peutPause, peutRecompense, REGLAGES, type EtatSession, type Moment, type Profil, type Reglage } from './regles.js';
import { dansCapacitor, type Adaptateur, type CrochetsAdaptateur, type Plateforme } from './adaptateurs/type.js';
import { aucune } from './adaptateurs/aucune.js';
import type { OptionsAdMob, SsvAdMob } from './adaptateurs/admob.js';

export type { Profil, Moment, Plateforme, Adaptateur, CrochetsAdaptateur, Reglage, OptionsAdMob, SsvAdMob };
/** Vrai dans une app Capacitor native (Android, iOS). */
export { dansCapacitor };

/** Issue de la dernière pub demandée, pour la mesure (pub_pause, pub_recompense) :
 *  montree (vue en entier), sans_pub (aucune annonce, pas prête, règles ou régie absente), refusee (le joueur a fermé
 *  la pub récompensée avant la fin), echec (erreur de la régie, ou pub bloquée jusqu'au délai max).
 *  Pub de pause coupée par le délai max : `montree` si elle avait démarré (`debut` appelé) avant, `echec` sinon.
 *  Pub récompensée coupée par le délai max : toujours `echec` (pas de récompense). */
export type ResultatPub = 'montree' | 'sans_pub' | 'refusee' | 'echec';
/** Réseau publicitaire qui a servi la pub : le nom de l'adaptateur, sauf `h5` (Google H5 Games Ads) qui est `adsense`.
 *  Le nom de l'adaptateur reste dans `pub.plateforme`. */
export type Regie = Exclude<Plateforme, 'h5'> | 'adsense';
export interface BilanPub { regie: Regie; resultat: ResultatPub }

/** Régie (réseau publicitaire) d'un adaptateur. */
export const regieDe = (p: Plateforme): Regie => (p === 'h5' ? 'adsense' : p);

export interface OptionsPub {
  /** Identifiant court du jeu (journalisation, clés de stockage). */
  jeu: string;
  profil: Profil;
  /** Le jeu doit se mettre en pause ET couper le son : appelé juste avant l'affichage d'une pub. */
  surPause: () => void;
  /** Reprise du jeu et du son après la pub (appelé même si la pub a échoué). */
  surReprise: () => void;
  /** Le joueur a acheté « Supprimer les pubs » (lu à chaque décision). */
  sansPub?: () => boolean;
  /** Force une plateforme ; sinon détection (voir detecterPlateforme). */
  plateforme?: Plateforme;
  /** Fabrique d'adaptateur (pour charger les SDK à la demande, ou injecter un faux en test). */
  fabrique?: (p: Plateforme) => Promise<Adaptateur>;
  /** Réglages ajustés pour ce jeu (sans pouvoir rendre les règles plus agressives que le profil). */
  ajustements?: Partial<Reglage>;
  /** Horloge (ms) : performance.now par défaut, injectable pour les tests. */
  horloge?: () => number;
  /** Durée max d'une pub de pause avant reprise forcée du jeu (ms, 45 s par défaut). */
  delaiMaxPubMs?: number;
  /** Initialisation de la régie au-delà de laquelle le jeu part sans pub (ms) : 15 s, aucune limite pour AdMob. */
  delaiInitMs?: number;
  /** Durée max d'une pub récompensée avant reprise forcée (ms). 90 s par défaut (delaiMaxPubMs s'applique aussi s'il
   *  est donné et pas celui-ci) : une vidéo récompensée de portail dépasse parfois 45 s, et couper avant la fin ferait perdre la récompense. */
  delaiMaxRecompenseMs?: number;
  journal?: (msg: string) => void;
  /**
   * Variables de build du jeu : passer import.meta.env. Vite ne remplace pas toujours import.meta.env dans un paquet
   * installé (dépendances pré-assemblées en développement) : sans elles, VITE_PLATEFORME et les identifiants des
   * portails seraient ignorés.
   */
  env?: Record<string, unknown>;
  /** Réglages de l'adaptateur AdMob par défaut (par exemple `ssv` pour la vérification côté serveur). Les identifiants
   *  donnés ici passent avant VITE_ADMOB_INTERSTITIEL et VITE_ADMOB_RECOMPENSE. */
  admob?: OptionsAdMob;
}

export interface Pub {
  readonly plateforme: Plateforme;
  chargementFini(): void;
  partieDebut(): void;
  partieFin(): void;
  /** Propose une pub de pause à un temps mort. À appeler quand le joueur clique pour CONTINUER (niveau suivant, rejouer…),
   *  pas à l'affichage de l'écran : Poki et GameDistribution l'exigent. Ne fait rien si les règles ne le permettent pas.
   *  Retourne true si une pub a été demandée (la plateforme peut encore décider de ne rien montrer). */
  pause(moment: Moment): Promise<boolean>;
  /** Le bouton « regarder une pub pour… » peut-il être affiché ? */
  recompenseDispo(): boolean;
  /** À appeler quand le joueur clique sur ce bouton. true = récompense méritée. */
  recompense(): Promise<boolean>;
  /** Moment de joie (niveau difficile réussi, record…). */
  joie(): void;
  /** Faux si la plateforme impose le son coupé (CrazyGames) : le jeu doit alors rester muet. */
  sonAutorise(): boolean;
  /** Le niveau en cours est terminé (sert au rythme des pubs de fin de niveau). */
  niveauTermine(): void;
  /** AdMob : le joueur peut revoir son consentement. Si vrai, le jeu affiche un bouton « Confidentialité » (réglages). */
  confidentialiteDispo(): boolean;
  /** Ouvre le formulaire de consentement de Google (au clic sur ce bouton). */
  confidentialite(): Promise<void>;
  /** Régie et issue de la dernière pub demandée (pause ou récompensée), à joindre aux événements de mesure. */
  bilan(): BilanPub;
}

/** Plateforme : variable de build VITE_PLATEFORME, sinon « admob » dans une app Capacitor native, sinon « aucune ».
 *  En développement seulement, ?plateforme=… dans l'URL la remplace : en production, ?plateforme=aucune suffisait
 *  à couper les pubs (portails, site, app). */
/** Développement : import.meta.env.DEV du jeu, ou un test lancé par vitest (le kit installé n'est pas transformé par
 *  Vite : import.meta.env y est vide). */
const enDeveloppement = (): boolean => {
  const dev = (import.meta as { env?: Record<string, unknown> }).env?.DEV;
  if (dev !== undefined) return !!dev;
  return !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST;
};

export function detecterPlateforme(url: string = location.href, build: string | undefined = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PLATEFORME,
  dev: boolean = enDeveloppement()): Plateforme {
  const valides: Plateforme[] = ['poki', 'crazygames', 'gamedistribution', 'h5', 'admob', 'aucune'];
  const q = dev ? new URL(url).searchParams.get('plateforme') as Plateforme | null : null;
  if (q && valides.includes(q)) return q;
  if (build && valides.includes(build as Plateforme)) return build as Plateforme;
  return dansCapacitor() ? 'admob' : 'aucune';
}

/** Développement seulement : ?pub=simulee ou ?plateforme=simulee remplace la régie par la régie simulée
 *  (adaptateurs/simulee.ts). Jamais en production. */
export function pubSimuleeDemandee(url: string = globalThis.location?.href ?? 'http://localhost/', dev: boolean = enDeveloppement()): boolean {
  if (!dev) return false;
  try { const q = new URL(url).searchParams; return q.get('pub') === 'simulee' || q.get('plateforme') === 'simulee'; } catch { return false; }
}

type Env = Record<string, string | undefined>;
async function fabriqueParDefaut(p: Plateforme, env: Env, admob: OptionsAdMob = {}): Promise<Adaptateur> {
  // Import dynamique : seul le SDK de la plateforme réelle est inclus dans la page.
  switch (p) {
    case 'poki': return (await import('./adaptateurs/poki.js')).poki();
    case 'crazygames': return (await import('./adaptateurs/crazygames.js')).crazygames();
    case 'gamedistribution': return (await import('./adaptateurs/gamedistribution.js')).gamedistribution(env.VITE_GD_GAME_ID);
    case 'h5': return (await import('./adaptateurs/h5.js')).h5(env.VITE_ADSENSE_CLIENT, env.VITE_ADSENSE_TEST === 'on');
    case 'admob': return (await import('./adaptateurs/admob.js')).admob({ ...admob, interstitiel: admob.interstitiel ?? env.VITE_ADMOB_INTERSTITIEL, recompense: admob.recompense ?? env.VITE_ADMOB_RECOMPENSE });
    default: return aucune();
  }
}

/** Les ajustements d'un jeu peuvent seulement rendre la pub plus rare, jamais plus fréquente. */
export function borner(base: Reglage, aj: Partial<Reglage> = {}): Reglage {
  // une valeur qui n'est pas un nombre fini (Number(undefined) = NaN) est ignorée : elle supprimerait la règle
  const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    pausesAutorisees: base.pausesAutorisees && (aj.pausesAutorisees ?? true),
    recompensesAutorisees: base.recompensesAutorisees && (aj.recompensesAutorisees ?? true),
    delaiInitialMs: Math.max(base.delaiInitialMs, n(aj.delaiInitialMs)),
    ecartPausesMs: Math.max(base.ecartPausesMs, n(aj.ecartPausesMs)),
    niveauxEntrePauses: Math.max(base.niveauxEntrePauses, n(aj.niveauxEntrePauses)),
    ecartRecompensesMs: Math.max(base.ecartRecompensesMs, n(aj.ecartRecompensesMs)),
  };
}

export async function initPub(o: OptionsPub): Promise<Pub> {
  const horloge = o.horloge ?? (() => performance.now());
  const log = o.journal ?? (() => {});
  const reglage = borner(REGLAGES[o.profil], o.ajustements);
  const env = (o.env ?? (import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Env;
  const dev = env.DEV !== undefined ? !!env.DEV : enDeveloppement();
  const url = globalThis.location?.href ?? 'http://localhost/';
  const plateforme = o.profil === 'enfants' ? 'aucune' : (o.plateforme ?? detecterPlateforme(url, env.VITE_PLATEFORME, dev));
  // jamais pour un jeu enfants ; importée à la demande (jamais chargée en production)
  const simulee = o.profil !== 'enfants' && pubSimuleeDemandee(url, dev);

  let ad: Adaptateur;
  try {
    ad = simulee ? (await import('./adaptateurs/simulee.js')).simulee()
      : await (o.fabrique ?? ((p: Plateforme) => fabriqueParDefaut(p, env, o.admob)))(plateforme);
    // une régie qui ne répond jamais ne bloque pas le démarrage du jeu (pas de délai pour AdMob : le formulaire de
    // consentement attend le joueur)
    const delaiInit = o.delaiInitMs ?? (ad.nom === 'admob' ? 0 : 15_000);
    let t: ReturnType<typeof setTimeout> | undefined;
    try {
      await (delaiInit > 0
        ? Promise.race([ad.init(), new Promise<never>((_, non) => { t = setTimeout(() => non(new Error('init trop longue')), delaiInit); })])
        : ad.init());
    } finally { clearTimeout(t); }
  } catch (e) {
    log(`[pub] ${plateforme} indisponible (${(e as Error).message}) : le jeu continue sans pub`);
    ad = aucune();
  }
  const delaiMaxPause = ad.dureeMaxMs ?? o.delaiMaxPubMs ?? 45_000;
  const delaiMaxRecompense = ad.dureeMaxMs ?? o.delaiMaxRecompenseMs ?? o.delaiMaxPubMs ?? 90_000;

  let tempsJeu = 0, debutPartie: number | null = null;
  const regie = regieDe(ad.nom);
  let bilan: BilanPub = { regie, resultat: 'sans_pub' };
  let pubEnCours = false, dernierePause: number | null = null, derniereRecompense: number | null = null, niveaux = 0;

  // Pause imposée par la régie hors de nos pubs (pub de démarrage de GameDistribution) : le jeu se tait, sans
  // compter une pub (ni bilan, ni écart entre pubs).
  let pauseExterne = false;
  const crochets: CrochetsAdaptateur = {
    pause() { if (pauseExterne || pubEnCours) return; pauseExterne = true; o.surPause(); },
    reprise() { if (!pauseExterne) return; pauseExterne = false; o.surReprise(); },
  };
  try { ad.brancher?.(crochets); } catch { /* adaptateur fautif : sans pause externe */ }

  const etat = (): EtatSession => ({
    tempsJeuMs: tempsJeu + (debutPartie !== null ? horloge() - debutPartie : 0),
    enPartie: debutPartie !== null,
    sansPub: o.sansPub?.() ?? false,
    pubEnCours,
    dernierePauseMs: dernierePause,
    derniereRecompenseMs: derniereRecompense,
    niveauxDepuisPause: niveaux,
    maintenantMs: horloge(),
  });

  /** Encadre l'affichage : le jeu se met en pause et coupe le son quand la pub DÉMARRE vraiment
   *  (exigence CrazyGames), avec un délai max et une reprise garantie si la pause a eu lieu. */
  async function afficher<T>(f: (debut: () => void) => Promise<T>, siEchec: T, delaiMax: number,
    issue: (r: T, demarree: boolean) => ResultatPub, siCoupeeDemarree: ResultatPub): Promise<T> {
    pubEnCours = true;
    let enPause = false;
    let expire = false;
    // une pub qui démarre après le délai maximum ne remet pas le jeu en pause : personne ne le relancerait
    const debut = () => { if (!enPause && !expire) { enPause = true; o.surPause(); } };
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    try {
      const r = await Promise.race([f(debut), new Promise<T>(ok => { minuteur = setTimeout(() => { expire = true; ok(siEchec); }, delaiMax); })]);
      bilan = { regie, resultat: expire ? (enPause ? siCoupeeDemarree : 'echec') : issue(r, enPause) };
      return r;
    } catch {
      bilan = { regie, resultat: 'echec' };
      return siEchec;
    } finally {
      clearTimeout(minuteur);
      expire = true;
      pubEnCours = false;
      if (enPause) o.surReprise();
    }
  }

  return {
    plateforme: ad.nom,
    chargementFini: () => ad.chargementFini(),
    partieDebut() {
      if (debutPartie !== null || pubEnCours) return; // Poki : jamais deux fois le même événement, aucun pendant une pub
      debutPartie = horloge();
      ad.partieDebut();
    },
    partieFin() {
      if (debutPartie === null || pubEnCours) return;
      tempsJeu += horloge() - debutPartie;
      debutPartie = null;
      ad.partieFin();
    },
    niveauTermine() { niveaux++; },
    async pause(moment) {
      const d = peutPause(o.profil, moment, etat(), reglage, ad.frequenceGeree);
      if (!d.ok) { log(`[pub] pause refusée (${moment}) : ${d.raison}`); bilan = { regie, resultat: 'sans_pub' }; return false; }
      dernierePause = horloge();
      niveaux = 0;
      // une pub de pause qui n'a jamais démarré : pas d'annonce (ou pas prête)
      await afficher(debut => ad.pause(debut), undefined, delaiMaxPause, (_r, demarree) => (demarree ? 'montree' : 'sans_pub'), 'montree');
      dernierePause = horloge(); // l'écart compte à partir de la fin de la pub
      return true;
    },
    recompenseDispo: () => ad.nom !== 'aucune' && peutRecompense(o.profil, etat(), reglage).ok,
    async recompense() {
      const d = peutRecompense(o.profil, etat(), reglage);
      if (!d.ok || ad.nom === 'aucune') {
        log(`[pub] récompensée refusée : ${!d.ok ? d.raison : 'aucune régie'}`);
        bilan = { regie, resultat: 'sans_pub' };
        return false;
      }
      // vue jusqu'au bout : montrée ; démarrée sans récompense : fermée avant la fin ; jamais démarrée : pas d'annonce
      const vue = await afficher(debut => ad.recompense(debut), false, delaiMaxRecompense,
        (r, demarree) => (r ? 'montree' : demarree ? 'refusee' : 'sans_pub'), 'echec');
      if (vue) derniereRecompense = horloge();
      return vue;
    },
    joie: () => ad.joie?.(),
    sonAutorise: () => !(ad.sonCoupe?.() ?? false),
    confidentialiteDispo: () => ad.confidentialiteDispo?.() ?? false,
    async confidentialite() { try { await ad.confidentialite?.(); } catch { /* formulaire indisponible */ } },
    bilan: () => bilan,
  };
}
