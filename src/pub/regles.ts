// Règles publicitaires d'Orbite Studio : « la pub vit dans les temps morts, jamais en travers du jeu ».
// Module pur (aucun accès au DOM ni au temps réel) : tout est décidé à partir de l'état passé en paramètre,
// ce qui le rend entièrement testable.

/** Profil d'un jeu : fixe quelles pubs sont permises. */
export type Profil =
  /** Puzzles, jeux courts : pubs récompensées + pubs de pause rares. */
  | 'casual'
  /** Stratégie, parties longues (Frontière) : pubs récompensées seulement. */
  | 'strategie'
  /** Public adulte exigeant (Cogito) : pubs récompensées seulement, et rares. */
  | 'calme'
  /** Jeux pour enfants (Plume & Pixel) : aucune pub, jamais. */
  | 'enfants';

/** Moments où un jeu PEUT proposer une pub de pause. Il n'existe volontairement pas de moment « en partie ». */
export type Moment = 'fin-niveau' | 'game-over' | 'retour-menu';

export interface Reglage {
  /** Pubs de pause autorisées pour ce profil. */
  pausesAutorisees: boolean;
  /** Pubs récompensées autorisées pour ce profil. */
  recompensesAutorisees: boolean;
  /** Temps de jeu (ms) avant la toute première pub de pause d'une session. */
  delaiInitialMs: number;
  /** Écart minimal (ms) entre deux pubs de pause, en plus du plafond de la plateforme. */
  ecartPausesMs: number;
  /** Une pub de pause au plus tous les N niveaux terminés. */
  niveauxEntrePauses: number;
  /** Écart minimal (ms) entre deux pubs récompensées (0 = pas de limite). */
  ecartRecompensesMs: number;
}

export const REGLAGES: Record<Profil, Reglage> = {
  casual:    { pausesAutorisees: true,  recompensesAutorisees: true,  delaiInitialMs: 3 * 60_000, ecartPausesMs: 3 * 60_000, niveauxEntrePauses: 3, ecartRecompensesMs: 0 },
  strategie: { pausesAutorisees: false, recompensesAutorisees: true,  delaiInitialMs: 0,          ecartPausesMs: Infinity,   niveauxEntrePauses: Infinity, ecartRecompensesMs: 0 },
  calme:     { pausesAutorisees: false, recompensesAutorisees: true,  delaiInitialMs: 0,          ecartPausesMs: Infinity,   niveauxEntrePauses: Infinity, ecartRecompensesMs: 5 * 60_000 },
  enfants:   { pausesAutorisees: false, recompensesAutorisees: false, delaiInitialMs: 0,          ecartPausesMs: Infinity,   niveauxEntrePauses: Infinity, ecartRecompensesMs: Infinity },
};

/** État courant de la session, tenu par `pub.ts`. */
export interface EtatSession {
  /** Temps de jeu cumulé dans la session (ms), hors pubs. */
  tempsJeuMs: number;
  /** Une partie est-elle en cours (entre partieDebut et partieFin) ? */
  enPartie: boolean;
  /** Le joueur a acheté « Supprimer les pubs ». */
  sansPub: boolean;
  /** Une pub est déjà à l'écran. */
  pubEnCours: boolean;
  /** Horodatage (ms, horloge de session) de la dernière pub de pause, ou null. */
  dernierePauseMs: number | null;
  /** Horodatage de la dernière pub récompensée vue, ou null. */
  derniereRecompenseMs: number | null;
  /** Niveaux terminés depuis la dernière pub de pause. */
  niveauxDepuisPause: number;
  /** Horloge de session (ms) au moment de la décision. */
  maintenantMs: number;
}

export type Decision = { ok: true } | { ok: false; raison: string };

const non = (raison: string): Decision => ({ ok: false, raison });

/** Peut-on montrer une pub de pause à ce moment ? */
/** `frequenceGeree` : la plateforme décide seule du rythme (Poki interdit les minuteries maison) ;
 *  on garde alors les règles de moment et de profil, mais pas nos délais. */
export function peutPause(profil: Profil, moment: Moment, e: EtatSession, r: Reglage = REGLAGES[profil], frequenceGeree = false): Decision {
  if (!r.pausesAutorisees) return non(`profil ${profil} : pas de pub de pause`);
  if (e.sansPub) return non('le joueur a acheté « sans pub »');
  if (e.pubEnCours) return non('une pub est déjà affichée');
  if (e.enPartie) return non('jamais pendant une partie');
  if (frequenceGeree) return { ok: true };
  if (e.tempsJeuMs < r.delaiInitialMs) return non('le joueur découvre encore le jeu');
  if (e.dernierePauseMs !== null && e.maintenantMs - e.dernierePauseMs < r.ecartPausesMs) return non('pub de pause trop récente');
  // Après une fin de niveau, on attend plusieurs niveaux ; après un échec ou un retour au menu, l'écart de temps suffit.
  if (moment === 'fin-niveau' && e.niveauxDepuisPause < r.niveauxEntrePauses) return non('pas assez de niveaux depuis la dernière pub');
  return { ok: true };
}

/** Peut-on proposer (afficher le bouton) une pub récompensée ? Elle est toujours choisie par le joueur. */
export function peutRecompense(profil: Profil, e: EtatSession, r: Reglage = REGLAGES[profil]): Decision {
  if (!r.recompensesAutorisees) return non(`profil ${profil} : pas de pub récompensée`);
  if (e.pubEnCours) return non('une pub est déjà affichée');
  if (e.derniereRecompenseMs !== null && e.maintenantMs - e.derniereRecompenseMs < r.ecartRecompensesMs) return non('pub récompensée trop récente');
  // « sans pub » n'interdit pas les récompensées : elles restent un choix volontaire du joueur.
  return { ok: true };
}
