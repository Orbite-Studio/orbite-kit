import type { Adaptateur } from './type.js';

/** Aucune régie (site propre sans pub, jeu enfants, bloqueur de pub, SDK en échec). */
export function aucune(): Adaptateur {
  return {
    nom: 'aucune',
    init: async () => {},
    chargementFini() {},
    partieDebut() {},
    partieFin() {},
    pause: async () => {},
    recompense: async () => false,
  };
}
