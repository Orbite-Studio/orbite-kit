// Vibrations discrètes (navigator.vibrate : Android surtout, ignoré ailleurs), avec le réglage du joueur retenu.
// Chaque jeu nomme ses moments ; les motifs communs (refus, réussite, fin...) restent les mêmes d'un jeu à l'autre.
import { store, type Stockage } from './stockage.js';

export type Motif = number | number[];

/** Motifs du studio : mêmes sensations d'un jeu à l'autre. */
export const MOTIFS = {
  toucher: 6,
  poser: 9,
  aide: 14,
  reussite: [12, 40, 18],
  refus: [8, 40, 8],
  fin: [18, 60, 18, 60, 30],
  appel: [40, 80, 40, 80, 40],
} as const satisfies Record<string, Motif>;

export interface OptionsHaptique<N extends string> {
  /** Moments du jeu et leur motif : { tuile: MOTIFS.toucher, trio: MOTIFS.reussite }. */
  motifs: Record<N, Motif>;
  /** Clé du réglage (« oui » / « non ») ; sans clé, le réglage n'est pas retenu. */
  cle?: string;
  stockage?: Stockage;
  vibrer?: (m: Motif) => void;
}

export type Haptique<N extends string> = Record<N, () => void> & {
  actif(): boolean;
  regler(v: boolean): void;
  vibrer(m: Motif): void;
};

/**
 * navigator.vibrate, seulement après un premier geste du joueur : avant, Chrome refuse et écrit « Blocked call to
 * navigator.vibrate » dans la console. Sans navigator.userActivation (Safari ancien, Firefox), on tente comme avant.
 * Un moteur passé en `vibrer` (Capacitor Haptics, natif) n'est pas concerné.
 */
const vibrerParDefaut = (m: Motif) => {
  try {
    const nav = globalThis.navigator as (Navigator & { userActivation?: { hasBeenActive: boolean } }) | undefined;
    if (nav?.userActivation && !nav.userActivation.hasBeenActive) return;
    nav?.vibrate?.(m);
  } catch { /* */ }
};

/** Noms réservés à l'API : un motif ainsi nommé l'écraserait. */
const RESERVES: readonly string[] = ['actif', 'regler', 'vibrer'];

/** Lève une erreur si un motif porte le nom d'une méthode (actif, regler, vibrer). */
export function creerHaptique<N extends string>(o: OptionsHaptique<N>): Haptique<N> {
  const pris = Object.keys(o.motifs).filter((n) => RESERVES.includes(n));
  if (pris.length) {
    throw new Error(`orbite-kit/haptique : motif « ${pris.join(' », « ')} » interdit, ce nom est déjà une méthode (actif, regler, vibrer). Renommez-le.`);
  }
  const ls = o.stockage ?? store;
  let actif = o.cle ? ls.get(o.cle) !== 'non' : true;
  const brut = o.vibrer ?? vibrerParDefaut;
  const vibrer = (m: Motif) => { if (actif) brut(m); };
  const h = {
    actif: () => actif,
    regler(v: boolean) { actif = v; if (o.cle) ls.set(o.cle, v ? 'oui' : 'non'); },
    vibrer,
  } as Haptique<N>;
  for (const [nom, m] of Object.entries(o.motifs) as [N, Motif][]) (h as Record<N, () => void>)[nom] = () => vibrer(m);
  return h;
}
