// Compteur de performances à l'écran (Réglages › « Afficher les performances », ou ?fps=1), repris d'Écluse,
// Interligne et Teinte : images par seconde, durée moyenne et pire durée d'une image sur la dernière demi-seconde, plus
// ce que le jeu ajoute (qualité, appels de rendu…). Sert à mesurer le jeu sur de vrais téléphones ; rien n'est envoyé.
// Élément `.perf` (classe `lent` sous `seuilLent` i/s) : le style est au jeu, par exemple
//   .perf { position: fixed; top: 4px; left: 4px; font: 11px monospace; background: #0009; color: #fff; padding: 2px 4px;
//           pointer-events: none; z-index: 9999 } .perf.lent { color: #f66 }

export interface OptionsPerf {
  document?: Document;
  /** Texte ajouté après les mesures (« Riches ×2 · 40 appels »). */
  extra?: () => string;
  /** Rafraîchissement de l'affichage (ms) : 500. */
  periodeMs?: number;
  /** Sous ce nombre d'images par seconde : classe `lent` (50). */
  seuilLent?: number;
  classe?: string;
  /** Horloge (ms) : performance.now par défaut. */
  maintenant?: () => number;
}

export interface CompteurPerf {
  /** À appeler à chaque image (sans argument : durée prise à l'horloge). */
  image(dtMs?: number): void;
  afficher(oui: boolean): void;
  readonly actif: boolean;
}

/** ?fps=1 dans l'adresse (affichage demandé en essai). */
export const perfDemandee = (recherche: string = String(globalThis.location?.search ?? '')): boolean => {
  try { return new URLSearchParams(recherche).get('fps') === '1'; } catch { return false; }
};

export function creerCompteurPerf(o: OptionsPerf = {}): CompteurPerf {
  const doc = o.document ?? (globalThis as { document?: Document }).document;
  const now = o.maintenant ?? (() => (globalThis.performance?.now?.() ?? Date.now()));
  const periode = o.periodeMs ?? 500, seuil = o.seuilLent ?? 50;
  let el: HTMLElement | null = null;
  let temps: number[] = [];
  let dernier = now(), affiche = 0;
  return {
    get actif() { return !!el; },
    afficher(oui) {
      try {
        if (oui && !el && doc?.body) {
          el = doc.createElement('div');
          el.className = o.classe ?? 'perf';
          el.setAttribute('aria-hidden', 'true');
          doc.body.appendChild(el);
          temps = []; dernier = now(); affiche = 0;
        } else if (!oui && el) { el.remove(); el = null; }
      } catch { /* */ }
    },
    image(dtMs) {
      if (!el) return;
      const t = now();
      temps.push(dtMs ?? t - dernier);
      dernier = t;
      if (t - affiche < periode || temps.length < 5) return;
      affiche = t;
      const moy = temps.reduce((a, b) => a + b, 0) / temps.length;
      const pire = Math.max(...temps);
      temps = [];
      const ips = moy > 0 ? Math.round(1000 / moy) : 0;
      let plus = '';
      try { plus = o.extra?.() ?? ''; } catch { /* */ }
      el.classList.toggle('lent', ips < seuil);
      el.textContent = `${ips} i/s · ${moy.toFixed(1)} ms · max ${pire.toFixed(0)}${plus ? ` · ${plus}` : ''}`;
    },
  };
}
