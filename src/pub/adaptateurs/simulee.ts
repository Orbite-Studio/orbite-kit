// Régie simulée, pour essayer les écrans de pub sans réseau ni SDK (développement seulement : ?pub=simulee ou
// ?plateforme=simulee, voir pub.ts). Un voile « Publicité simulée » couvre la page pendant 1,5 s ; la récompense est
// accordée (réglable pour essayer le refus).
import type { Adaptateur, Plateforme } from './type.js';

export interface OptionsSimulee {
  /** Durée du voile (ms), 1500 par défaut. */
  dureeMs?: number;
  /** Texte du voile (traduit par le jeu), « Publicité simulée » par défaut. */
  texte?: string | (() => string);
  /** La pub récompensée est-elle vue jusqu'au bout ? Vrai par défaut ; faux pour essayer « fermée avant la fin ». */
  recompense?: boolean | (() => boolean);
  /** Nom rendu (pub.plateforme) : `h5` par défaut, comme les copies des jeux (régie « adsense » dans le bilan). */
  imite?: Exclude<Plateforme, 'aucune'>;
}

/** Adaptateur simulé : pause et récompensée affichent un voile, sans réseau. */
export function simulee(o: OptionsSimulee = {}): Adaptateur {
  const duree = o.dureeMs ?? 1500;
  const texte = () => {
    try { return (typeof o.texte === 'function' ? o.texte() : o.texte) ?? 'Publicité simulée'; } catch { return 'Publicité simulée'; }
  };
  const montrer = async (debut: () => void) => {
    debut();
    const doc = (globalThis as { document?: Document }).document;
    const voile = doc?.createElement('div');
    if (voile && doc?.body) {
      voile.className = 'orbite-pub-simulee';
      voile.setAttribute('role', 'dialog');
      voile.setAttribute('aria-live', 'polite');
      voile.textContent = texte();
      voile.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:#111;color:#fff;font:700 22px system-ui,sans-serif';
      doc.body.appendChild(voile);
    }
    try { await new Promise((ok) => setTimeout(ok, duree)); } finally { voile?.remove(); }
  };
  return {
    nom: o.imite ?? 'h5',
    init: async () => {},
    chargementFini() {},
    partieDebut() {},
    partieFin() {},
    pause: montrer,
    async recompense(debut) {
      await montrer(debut);
      try { return typeof o.recompense === 'function' ? o.recompense() : o.recompense ?? true; } catch { return false; }
    },
  };
}
