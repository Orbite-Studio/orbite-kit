// Point d'entrée de la brique. Un jeu appelle uniquement ces fonctions ; les règles d'Orbite Studio
// (regles.ts) décident si une pub est montrée, l'adaptateur de la plateforme l'affiche.

import { peutPause, peutRecompense, REGLAGES, type EtatSession, type Moment, type Profil, type Reglage } from './regles.js';
import { dansCapacitor, type Adaptateur, type Plateforme } from './adaptateurs/type.js';
import { aucune } from './adaptateurs/aucune.js';

export type { Profil, Moment, Plateforme };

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
}

/** Plateforme : variable de build VITE_PLATEFORME, sinon « admob » dans une app Capacitor native, sinon « aucune ».
 *  En développement seulement, ?plateforme=… dans l'URL la remplace : en production, ?plateforme=aucune suffisait
 *  à couper les pubs (portails, site, app). */
export function detecterPlateforme(url: string = location.href, build: string | undefined = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PLATEFORME,
  dev: boolean = !!(import.meta as { env?: Record<string, string | undefined> }).env?.DEV): Plateforme {
  const valides: Plateforme[] = ['poki', 'crazygames', 'gamedistribution', 'h5', 'admob', 'aucune'];
  const q = dev ? new URL(url).searchParams.get('plateforme') as Plateforme | null : null;
  if (q && valides.includes(q)) return q;
  if (build && valides.includes(build as Plateforme)) return build as Plateforme;
  return dansCapacitor() ? 'admob' : 'aucune';
}

type Env = Record<string, string | undefined>;
async function fabriqueParDefaut(p: Plateforme, env: Env): Promise<Adaptateur> {
  // Import dynamique : seul le SDK de la plateforme réelle est inclus dans la page.
  switch (p) {
    case 'poki': return (await import('./adaptateurs/poki.js')).poki();
    case 'crazygames': return (await import('./adaptateurs/crazygames.js')).crazygames();
    case 'gamedistribution': return (await import('./adaptateurs/gamedistribution.js')).gamedistribution(env.VITE_GD_GAME_ID);
    case 'h5': return (await import('./adaptateurs/h5.js')).h5(env.VITE_ADSENSE_CLIENT, env.VITE_ADSENSE_TEST === 'on');
    case 'admob': return (await import('./adaptateurs/admob.js')).admob({ interstitiel: env.VITE_ADMOB_INTERSTITIEL, recompense: env.VITE_ADMOB_RECOMPENSE });
    default: return aucune();
  }
}

/** Les ajustements d'un jeu peuvent seulement rendre la pub plus rare, jamais plus fréquente. */
export function borner(base: Reglage, aj: Partial<Reglage> = {}): Reglage {
  return {
    pausesAutorisees: base.pausesAutorisees && (aj.pausesAutorisees ?? true),
    recompensesAutorisees: base.recompensesAutorisees && (aj.recompensesAutorisees ?? true),
    delaiInitialMs: Math.max(base.delaiInitialMs, aj.delaiInitialMs ?? 0),
    ecartPausesMs: Math.max(base.ecartPausesMs, aj.ecartPausesMs ?? 0),
    niveauxEntrePauses: Math.max(base.niveauxEntrePauses, aj.niveauxEntrePauses ?? 0),
    ecartRecompensesMs: Math.max(base.ecartRecompensesMs, aj.ecartRecompensesMs ?? 0),
  };
}

export async function initPub(o: OptionsPub): Promise<Pub> {
  const horloge = o.horloge ?? (() => performance.now());
  const log = o.journal ?? (() => {});
  const reglage = borner(REGLAGES[o.profil], o.ajustements);
  const env = (o.env ?? (import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Env;
  const plateforme = o.profil === 'enfants' ? 'aucune' : (o.plateforme ?? detecterPlateforme(globalThis.location?.href ?? 'http://localhost/', env.VITE_PLATEFORME, !!env.DEV));

  let ad: Adaptateur;
  try {
    ad = await (o.fabrique ?? ((p: Plateforme) => fabriqueParDefaut(p, env)))(plateforme);
    await ad.init();
  } catch (e) {
    log(`[pub] ${plateforme} indisponible (${(e as Error).message}) : le jeu continue sans pub`);
    ad = aucune();
  }
  const delaiMaxPause = ad.dureeMaxMs ?? o.delaiMaxPubMs ?? 45_000;
  const delaiMaxRecompense = ad.dureeMaxMs ?? o.delaiMaxRecompenseMs ?? o.delaiMaxPubMs ?? 90_000;

  let tempsJeu = 0, debutPartie: number | null = null;
  let pubEnCours = false, dernierePause: number | null = null, derniereRecompense: number | null = null, niveaux = 0;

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
  async function afficher<T>(f: (debut: () => void) => Promise<T>, siEchec: T, delaiMax: number): Promise<T> {
    pubEnCours = true;
    let enPause = false;
    const debut = () => { if (!enPause) { enPause = true; o.surPause(); } };
    try {
      return await Promise.race([f(debut), new Promise<T>(ok => setTimeout(() => ok(siEchec), delaiMax))]);
    } catch {
      return siEchec;
    } finally {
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
      if (!d.ok) { log(`[pub] pause refusée (${moment}) : ${d.raison}`); return false; }
      dernierePause = horloge();
      niveaux = 0;
      await afficher(debut => ad.pause(debut), undefined, delaiMaxPause);
      dernierePause = horloge(); // l'écart compte à partir de la fin de la pub
      return true;
    },
    recompenseDispo: () => ad.nom !== 'aucune' && peutRecompense(o.profil, etat(), reglage).ok,
    async recompense() {
      const d = peutRecompense(o.profil, etat(), reglage);
      if (!d.ok || ad.nom === 'aucune') { log(`[pub] récompensée refusée : ${!d.ok ? d.raison : 'aucune régie'}`); return false; }
      const vue = await afficher(debut => ad.recompense(debut), false, delaiMaxRecompense);
      if (vue) derniereRecompense = horloge();
      return vue;
    },
    joie: () => ad.joie?.(),
    sonAutorise: () => !(ad.sonCoupe?.() ?? false),
    confidentialiteDispo: () => ad.confidentialiteDispo?.() ?? false,
    async confidentialite() { try { await ad.confidentialite?.(); } catch { /* formulaire indisponible */ } },
  };
}
