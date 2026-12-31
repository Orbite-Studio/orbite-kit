// Aide des débutants, partie commune : quelles présentations le joueur a déjà vues (une seule fois chacune), et une
// bulle pointée sur un élément. Les gestes montrés (main qui glisse, roue…) restent dans chaque jeu.
import { store, type Stockage } from './stockage.js';

export interface OptionsTuto {
  /** Clé du jeu (« teinte.vus »), JSON d'une liste d'identifiants. */
  cle: string;
  stockage?: Stockage;
  /** Lire et écrire la liste dans un état du jeu (profil.vus de Teinte) plutôt que sous `cle`. */
  etatJeu?: { lire(): readonly string[] | null | undefined; ecrire(vus: string[]): void };
}

export interface Tuto {
  vu(id: string): boolean;
  marquer(id: string): void;
  /** Vrai la première fois seulement : marque `id` comme vu et dit s'il faut le montrer maintenant. */
  aMontrer(id: string): boolean;
  /** Identifiants déjà vus. */
  vus(): string[];
  /** Oublie `id`, ou tout (« revoir les explications » des réglages). */
  oublier(id?: string): void;
}

/** État « déjà vu » des présentations, relu à chaque appel. */
export function creerTuto(o: OptionsTuto): Tuto {
  const ls = o.stockage ?? store;
  const lire = (): string[] => {
    try {
      const v = o.etatJeu ? o.etatJeu.lire() : ls.json<unknown>(o.cle, []);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch { return []; }
  };
  const ecrire = (vus: string[]) => {
    if (o.etatJeu) { try { o.etatJeu.ecrire(vus); } catch { /* */ } }
    else ls.ecrireJson(o.cle, vus);
  };
  const vu = (id: string) => lire().includes(id);
  const marquer = (id: string) => { const v = lire(); if (!v.includes(id)) ecrire([...v, id]); };
  return {
    vu,
    marquer,
    aMontrer(id) { if (vu(id)) return false; marquer(id); return true; },
    vus: lire,
    oublier(id) { ecrire(id === undefined ? [] : lire().filter((x) => x !== id)); },
  };
}

// ———————————————————————————————————————————————— bulle

export interface OptionsBulle {
  titre?: string;
  texte: string;
  /** Classe de la bulle ('bulle-tuto') ; elle reçoit aussi 'dessus' ou 'dessous', et --fleche (px) pour la pointe. */
  classe?: string;
  /** Classe ajoutée à la cible pendant l'affichage ('cible-tuto') ; null : aucune. */
  classeCible?: string | null;
  /** Largeur maximale (px, 300). */
  largeurMax?: number;
  /** Fermeture automatique (ms, 9000) ; 0 : jamais. */
  dureeMs?: number;
  /** Fermer au toucher suivant, où qu'il soit (après 400 ms). Vrai par défaut. */
  fermerAuToucher?: boolean;
  surFermeture?: () => void;
  document?: Document;
  fenetre?: { innerWidth: number; innerHeight: number };
}

/**
 * Bulle en position fixe, au-dessus de la cible s'il y a la place, sinon en dessous, sinon posée dessus. Une seule à
 * la fois (la précédente de même classe est retirée). Elle reçoit 'part' en se fermant, puis disparaît 250 ms après.
 * Rend la fonction qui la ferme.
 */
/** Ce que montre une bulle : un élément, ou un point / un rectangle de l'écran (objet dessiné dans un canvas : Tuileau). */
export type CibleBulle = HTMLElement | { x: number; y: number; largeur?: number; hauteur?: number } | DOMRectReadOnly;

const estElement = (c: CibleBulle): c is HTMLElement => typeof (c as HTMLElement).getBoundingClientRect === 'function';

/** Rectangle de la cible ; un point devient un carré de 40 px centré dessus. */
function rectangle(c: CibleBulle): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  if (estElement(c)) return c.getBoundingClientRect();
  if ('width' in c && 'left' in c) return c;
  const p = c as { x: number; y: number; largeur?: number; hauteur?: number };
  const w = p.largeur ?? 40, h = p.hauteur ?? 40;
  return { left: p.x - w / 2, top: p.y - h / 2, right: p.x + w / 2, bottom: p.y + h / 2, width: w, height: h };
}

/** `cible` : élément, ou point { x, y } (coordonnées de l'écran) / DOMRect, sans classe cible (classeCible ignorée). */
export function bulle(cible: CibleBulle, o: OptionsBulle): () => void {
  const el = estElement(cible) ? cible : null;
  const doc = o.document ?? el?.ownerDocument ?? (globalThis.document as Document | undefined);
  const fen = o.fenetre ?? (doc?.defaultView as { innerWidth: number; innerHeight: number } | null) ?? { innerWidth: 360, innerHeight: 640 };
  const classe = o.classe ?? 'bulle-tuto';
  const classeCible = o.classeCible === undefined ? 'cible-tuto' : o.classeCible;
  let ferme = false;
  let fermer = () => { /* */ };
  try {
    if (!doc?.body) return fermer;
    // la précédente est fermée pour de bon (minuteries, écoute, cible) sans appeler son surFermeture
    doc.querySelectorAll(`.${classe}`).forEach((x) => {
      const f = (x as { _fermerTuto?: (silence: boolean) => void })._fermerTuto;
      if (f) f(true); else x.remove();
    });
    const b = doc.createElement('div');
    b.className = classe;
    b.setAttribute('role', 'status');
    if (o.titre) { const s = doc.createElement('strong'); s.textContent = o.titre; b.appendChild(s); }
    const t = doc.createElement('span');
    t.textContent = o.texte;
    b.appendChild(t);
    doc.body.appendChild(b);

    const r = rectangle(cible);
    const bw = Math.min(o.largeurMax ?? 300, fen.innerWidth - 24);
    b.style.position = 'fixed';
    b.style.width = `${bw}px`;
    const cx = r.left + r.width / 2;
    const gauche = Math.max(12, Math.min(fen.innerWidth - bw - 12, cx - bw / 2));
    b.style.left = `${gauche}px`;
    b.style.setProperty('--fleche', `${Math.max(0, Math.min(bw, cx - gauche))}px`);
    const h = b.offsetHeight;
    // cible hors de l'écran (défilée) : la bulle reste visible
    const borne = (y: number) => Math.max(8, Math.min(fen.innerHeight - h - 8, y));
    if (r.top - h - 14 > 8 && r.top < fen.innerHeight) { b.style.top = `${borne(r.top - h - 14)}px`; b.classList.add('dessus'); }
    else if (r.bottom + 14 + h < fen.innerHeight - 8 && r.bottom > 0) { b.style.top = `${borne(r.bottom + 14)}px`; b.classList.add('dessous'); }
    else b.style.top = `${borne(r.top + r.height / 2 - h / 2)}px`;
    if (classeCible) el?.classList.add(classeCible);

    const minuteries: ReturnType<typeof setTimeout>[] = [];
    const clore = (silence: boolean) => {
      if (ferme) return;
      ferme = true;
      minuteries.forEach(clearTimeout);
      doc.removeEventListener('pointerdown', fermer, true);
      try {
        if (classeCible) el?.classList.remove(classeCible);
        if (silence) b.remove();
        else { b.classList.add('part'); setTimeout(() => b.remove(), 250); }
      } catch { /* */ }
      if (!silence) { try { o.surFermeture?.(); } catch { /* */ } }
    };
    fermer = () => clore(false);
    (b as unknown as { _fermerTuto?: (silence: boolean) => void })._fermerTuto = clore;
    // le toucher qui ferme sert aussi au jeu : on écoute sans l'arrêter
    if (o.fermerAuToucher !== false) minuteries.push(setTimeout(() => { if (!ferme) doc.addEventListener('pointerdown', fermer, { capture: true, once: true }); }, 400));
    const d = o.dureeMs ?? 9000;
    if (d > 0) minuteries.push(setTimeout(fermer, d));
  } catch { /* page sans DOM : rien */ }
  return () => fermer();
}
