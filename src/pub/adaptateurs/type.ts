// Contrat commun à toutes les plateformes. Chaque adaptateur traduit ces appels vers le SDK du portail.

export type Plateforme = 'poki' | 'crazygames' | 'gamedistribution' | 'h5' | 'admob' | 'aucune';

export interface Adaptateur {
  readonly nom: Plateforme;
  /** Charge et initialise le SDK. Ne doit jamais rejeter : en cas d'échec, l'adaptateur passe en mode « sans pub ». */
  init(): Promise<void>;
  /** Le chargement du jeu est terminé (Poki et CrazyGames le demandent). */
  chargementFini(): void;
  /** Le joueur joue / ne joue plus (pour les statistiques et le placement des pubs côté portail). */
  partieDebut(): void;
  partieFin(): void;
  /** Pub de pause. `debut` est appelé au moment où la pub DÉMARRE vraiment (pas à la demande) : c'est là que le jeu coupe le son.
   *  Se résout quand la pub est finie, refusée par la plateforme ou en échec. */
  pause(debut: () => void): Promise<void>;
  /** Pub récompensée, même principe. Se résout à true seulement si le joueur l'a regardée jusqu'au bout. */
  recompense(debut: () => void): Promise<boolean>;
  /** La plateforme gère seule la fréquence des pubs et interdit les minuteries maison (Poki). */
  readonly frequenceGeree?: boolean;
  /** Durée max d'une pub avant reprise forcée (ms), si la plateforme en a besoin d'une autre que celle du jeu.
   *  AdMob : la pub native couvre l'app et le joueur la ferme quand il veut ; couper à 45 ou 90 s ferait perdre la récompense. */
  readonly dureeMaxMs?: number;
  /** La plateforme impose le son coupé (réglage CrazyGames). */
  sonCoupe?(): boolean;
  /** Moment de joie (CrazyGames « happytime ») : facultatif. */
  joie?(): void;
  /** Le joueur peut revoir ses choix de consentement (AdMob/UMP) : le jeu doit alors proposer un bouton. */
  confidentialiteDispo?(): boolean;
  /** Ouvre le formulaire de confidentialité de la régie. */
  confidentialite?(): Promise<void>;
  /** Appelé par pub.ts une fois l'init finie : crochets pour une pause imposée par la régie hors de nos pubs. */
  brancher?(crochets: CrochetsAdaptateur): void;
}

/**
 * Pause imposée par la régie en dehors des pubs demandées par le jeu (pub de démarrage de GameDistribution) : le jeu
 * se met en pause et coupe le son (surPause), puis reprend (surReprise). Ce n'est pas compté comme une de nos pubs.
 */
export interface CrochetsAdaptateur {
  pause(): void;
  reprise(): void;
}

/** Charge un script externe une seule fois. */
export function chargerScript(src: string, attributs: Record<string, string> = {}): Promise<void> {
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    for (const [k, v] of Object.entries(attributs)) s.setAttribute(k, v);
    s.onload = () => ok();
    s.onerror = () => ko(new Error(`script ${src} non chargé`));
    document.head.appendChild(s);
  });
}

type Capacitor = { isNativePlatform?(): boolean; registerPlugin?<T>(nom: string): T };
declare global { interface Window { Capacitor?: Capacitor } }

/** Vrai dans une app Capacitor native (Android, iOS). */
export const dansCapacitor = () => typeof window !== 'undefined' && !!window.Capacitor?.isNativePlatform?.();
