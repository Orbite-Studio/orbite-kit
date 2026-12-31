// Petit message passager (« Lien copié », « Hors ligne ») : un seul élément, réutilisé, lu par les lecteurs d'écran
// (role="status", aria-live="polite"). Aucun style imposé : le jeu dessine `.toast` et sa classe visible `.vu`.
//
//   .toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); opacity: 0; pointer-events: none; }
//   .toast.vu { opacity: 1; pointer-events: auto; }

export interface OptionsToast {
  document?: Document;
  /** Classe de l'élément créé ('toast'). */
  classe?: string;
  /** Classe ajoutée pendant l'affichage ('vu'). */
  classeVisible?: string;
  /** Durée par défaut (ms, 2200). */
  dureeMs?: number;
  /** Élément déjà dans la page (#toast) à réutiliser ; sinon un <div> est créé au premier message. */
  element?: HTMLElement | (() => HTMLElement | null);
  /** Où créer l'élément (body par défaut ; #app pour rester dans le cadre du jeu). */
  parent?: HTMLElement | (() => HTMLElement | null);
  /** Fermer d'un toucher. Vrai par défaut. */
  fermerAuToucher?: boolean;
  /**
   * Vrai : un texte est posé en HTML (innerHTML), pour des vignettes `<img>` (Guinguelune). Jamais avec un texte du
   * joueur ou venu du réseau. Faux par défaut (textContent). On peut aussi passer un nœud à toast().
   */
  html?: boolean;
}

export interface Toast {
  /** Montre `contenu` (texte, ou nœud du DOM : image + texte) pendant `ms` (remplace le message en cours). */
  (contenu: string | Node, ms?: number): void;
  fermer(): void;
  /** L'élément (null avant le premier message, ou sans document). */
  element(): HTMLElement | null;
}

const resoudre = (x: HTMLElement | (() => HTMLElement | null) | undefined): HTMLElement | null => {
  try { return typeof x === 'function' ? x() : x ?? null; } catch { return null; }
};

/** Crée la fonction toast du jeu. */
export function creerToast(o: OptionsToast = {}): Toast {
  const visible = o.classeVisible ?? 'vu';
  const duree = o.dureeMs ?? 2200;
  let el: HTMLElement | null = null;
  let minuterie: ReturnType<typeof setTimeout> | undefined;

  const fermer = () => {
    clearTimeout(minuterie);
    try { el?.classList.remove(visible); } catch { /* */ }
  };
  const obtenir = (): HTMLElement | null => {
    if (el?.isConnected) return el;
    const doc = o.document ?? (globalThis.document as Document | undefined);
    try {
      const donne = resoudre(o.element);
      const e = donne ?? doc?.createElement('div') ?? null;
      if (!e) return null;
      if (!donne) {
        e.className = o.classe ?? 'toast';
        (resoudre(o.parent) ?? doc?.body)?.appendChild(e);
      }
      e.setAttribute('role', 'status');
      e.setAttribute('aria-live', 'polite');
      if (o.fermerAuToucher !== false && e !== el) e.addEventListener('click', fermer);
      el = e;
      return e;
    } catch { return null; }
  };

  const toast = ((contenu: string | Node, ms?: number) => {
    const e = obtenir();
    if (!e) return;
    if (typeof contenu !== 'string') e.replaceChildren(contenu);
    else if (o.html) e.innerHTML = contenu;
    else e.textContent = contenu;
    e.classList.add(visible);
    clearTimeout(minuterie);
    minuterie = setTimeout(fermer, ms ?? duree);
  }) as Toast;
  toast.fermer = fermer;
  toast.element = () => el;
  return toast;
}
