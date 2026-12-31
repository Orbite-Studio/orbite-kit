// Partager un résultat, un lien d'invitation ou une image : feuille de partage du système (navigator.share, ou le
// plugin @capacitor/share dans l'application), sinon copie dans le presse-papiers. Jamais d'erreur : un résultat.
//
// Le plugin n'est chargé que dans l'application, par un Chargeur (aucun import de Capacitor ici) :
//   natif: pluginDe(() => import('@capacitor/share'), 'Share')
// La WebView Android n'a pas navigator.share : sans plugin, l'application copie le texte.
import { charge, type Chargeur } from './natif.js';
import { estNatif } from './plateforme.js';

/** 'partage' : feuille ouverte et choix fait ; 'copie' : texte copié ; 'annule' : le joueur a fermé la feuille ; 'echec' : rien n'a marché. */
export type ResultatPartage = 'partage' | 'copie' | 'annule' | 'echec';

/** Ce qu'il faut du plugin @capacitor/share (texte et lien seulement : un fichier y demande une adresse file://). */
export interface PluginPartage {
  share(o: { title?: string; text?: string; url?: string; dialogTitle?: string }): Promise<unknown>;
}

/** Ce qu'il faut de navigator (le vrai, ou un faux en test). */
export interface NavigateurPartage {
  share?: (d: ShareData) => Promise<void>;
  canShare?: (d: ShareData) => boolean;
  clipboard?: { writeText(t: string): Promise<void> };
}

export interface OptionsPartage {
  texte: string;
  titre?: string;
  url?: string;
  /** Image ou fichier à joindre : un File, ou un Blob et son nom (« frontiere.png »). */
  fichier?: File | { blob: Blob; nom: string };
  /** Plugin @capacitor/share, utilisé seulement dans l'application (estNatif) et sans fichier. */
  natif?: Chargeur<PluginPartage>;
  /** Sans feuille de partage pour le fichier, le télécharger (en plus de copier le texte). Faux par défaut. */
  telecharger?: boolean;
  /** Feuille de partage seulement sur écran tactile (sur ordinateur, celle de Windows gêne plus qu'elle n'aide). */
  tactileSeulement?: boolean;
  navigator?: NavigateurPartage;
  document?: Document;
  /** Application native ? (par défaut estNatif) */
  dansAppli?: () => boolean;
}

const estAnnulation = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError' ||
  // le plugin Capacitor rejette avec « Share canceled »
  /cancel/i.test(String((e as { message?: string } | null)?.message ?? ''));

/** Texte et lien en une ligne, sans répéter le lien s'il est déjà dans le texte. */
export function texteEtLien(texte: string, url?: string): string {
  if (!url || texte.includes(url)) return texte;
  return texte ? `${texte} ${url}` : url;
}

const enFichier = (f: OptionsPartage['fichier']): File | null => {
  if (!f) return null;
  try {
    if (typeof File !== 'undefined' && f instanceof File) return f;
    const { blob, nom } = f as { blob: Blob; nom: string };
    return new File([blob], nom, { type: blob.type });
  } catch { return null; }
};

/** Copie dans le presse-papiers ; repli execCommand('copy') (iframes de portails où l'API est refusée). */
export async function copier(texte: string, o: { navigator?: NavigateurPartage; document?: Document } = {}): Promise<boolean> {
  const nav = o.navigator ?? (globalThis.navigator as NavigateurPartage | undefined);
  try {
    if (nav?.clipboard?.writeText) { await nav.clipboard.writeText(texte); return true; }
  } catch { /* refusé : repli */ }
  const doc = o.document ?? (globalThis.document as Document | undefined);
  try {
    if (!doc?.body || typeof doc.execCommand !== 'function') return false;
    const z = doc.createElement('textarea');
    z.value = texte;
    z.setAttribute('readonly', '');
    z.style.position = 'fixed';
    z.style.opacity = '0';
    doc.body.appendChild(z);
    z.select();
    // Safari (iPhone) : select() ne sélectionne rien dans un champ en lecture seule
    try { z.focus(); z.setSelectionRange(0, texte.length); } catch { /* */ }
    const ok = doc.execCommand('copy');
    z.remove();
    return ok;
  } catch { return false; }
}

const telechargerFichier = (f: File, doc: Document | undefined): boolean => {
  try {
    if (!doc?.body || typeof URL.createObjectURL !== 'function') return false;
    const a = doc.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch { /* */ } }, 10_000);
    return true;
  } catch { return false; }
};

const tactile = () => {
  try { return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; } catch { return false; }
};

/**
 * Partage `texte` (et `url`, `fichier`) : plugin natif dans l'application, sinon navigator.share (avec le fichier si
 * canShare l'accepte), sinon copie de « texte lien ». Fermer la feuille rend 'annule' sans rien copier ; toute autre
 * erreur du partage passe à la copie. Avec `telecharger`, un fichier non partagé est aussi téléchargé ('copie').
 */
export async function partager(o: OptionsPartage): Promise<ResultatPartage> {
  const nav = o.navigator ?? (globalThis.navigator as NavigateurPartage | undefined);
  const doc = o.document ?? (globalThis.document as Document | undefined);
  const fichier = enFichier(o.fichier);
  const ligne = texteEtLien(o.texte, o.url);

  if (o.natif && !fichier && (o.dansAppli ?? estNatif)()) {
    try {
      const p = await charge(o.natif);
      await p.share({ title: o.titre, text: o.texte, url: o.url, dialogTitle: o.titre });
      return 'partage';
    } catch (e) { if (estAnnulation(e)) return 'annule'; }
  }

  if (nav?.share && (!o.tactileSeulement || tactile())) {
    try {
      if (fichier && nav.canShare?.({ files: [fichier] })) {
        // avec un fichier, certaines applications perdent `url` : le lien va dans le texte
        await nav.share({ files: [fichier], text: ligne, ...(o.titre ? { title: o.titre } : {}) });
        return 'partage';
      }
      if (!fichier || !o.telecharger) {
        await nav.share({ text: o.texte, ...(o.titre ? { title: o.titre } : {}), ...(o.url ? { url: o.url } : {}) });
        return 'partage';
      }
    } catch (e) { if (estAnnulation(e)) return 'annule'; }
  }

  const telecharge = !!(fichier && o.telecharger && telechargerFichier(fichier, doc));
  const copie = await copier(ligne, { navigator: nav, document: doc });
  return copie || telecharge ? 'copie' : 'echec';
}

// ———————————————————————————————————————————————— résultat en emoji

/**
 * Grille d'emoji, une ligne par rangée : `caseEmoji(x, y)` dit quoi mettre. `rogner` enlève cet emoji en fin de
 * ligne (cases vides d'Interligne).
 */
export function grilleEmoji(largeur: number, hauteur: number, caseEmoji: (x: number, y: number) => string, o: { rogner?: string } = {}): string {
  const lignes: string[] = [];
  for (let y = 0; y < hauteur; y++) {
    let l = '';
    for (let x = 0; x < largeur; x++) l += caseEmoji(x, y);
    if (o.rogner) while (l.endsWith(o.rogner)) l = l.slice(0, -o.rogner.length);
    lignes.push(l);
  }
  return lignes.join('\n');
}

/**
 * Texte d'un résultat : les parties, une par ligne. null, undefined et false sont omis (série absente) ; '' fait
 * une ligne vide. Les lignes vides du début et de la fin sont retirées (lien vide sur les portails).
 */
export function texteResultat(...parties: (string | null | undefined | false)[]): string {
  const l = parties.filter((p): p is string => typeof p === 'string');
  while (l.length && !l[0]!.trim()) l.shift();
  while (l.length && !l[l.length - 1]!.trim()) l.pop();
  return l.join('\n');
}
