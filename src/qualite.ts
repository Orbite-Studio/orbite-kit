// Qualité graphique automatique, en trois niveaux (repris de Tuileau, Interligne, Enluminure, Palissandre...) :
//   - riche : textures HD, effets (filtres, ombres douces), toute la résolution de l'écran ;
//   - équilibrée : textures HD, sans les effets coûteux, résolution jusqu'à 2,5× ;
//   - légère : textures SD, moins de particules, résolution 2× (en dessous, l'image paraît floue sur téléphone).
// 1. Au lancement, une sonde : carte graphique, taille de texture maximale, mémoire, cœurs.
// 2. En jeu, on mesure les images par seconde pendant les animations et on s'en souvient : sous ~50 i/s en riche, on
//    coupe les effets ; sous ~40 i/s en équilibrée, on passe en légère ; jamais pour un téléphone bridé à 30 i/s
//    (économie d'énergie), où alléger n'y changerait rien (ni de riche à équilibrée, ni d'équilibrée à légère). Si le joueur choisit sa qualité, la mesure ne touche à rien.
import { store, type Stockage } from './stockage.js';

export type Qualite = 'riche' | 'equilibree' | 'legere';

export interface Sonde {
  niveau: Qualite;
  gpu: string;
  raisons: string[];
  /** Faux sur les GPU où les cartes d'ombres (three.js) font perdre le contexte WebGL. */
  ombres: boolean;
}
export interface EntreeSonde { gpu: string; textureMax: number; memoireGo?: number; coeurs?: number }

export const GPU_FAIBLE = /(SwiftShader|llvmpipe|softpipe|Software|Mali-4|Mali-T[0-9]|Adreno \(TM\) [1-4][0-9]{2}\b|PowerVR SGX|PowerVR Rogue G|GMA)/i;
/**
 * GPU PowerVR (Imagination), celui du Pixel 10 et de ses successeurs : dessiner en lisant une carte d'ombres fait
 * planter le processus GPU de Chrome/WebView, le contexte WebGL est perdu (relevé sur Palissandre le 7/12/2026).
 */
export const GPU_SANS_OMBRES = /PowerVR|Imagination/i;

export interface OptionsSonde {
  /**
   * GPU faibles propres au jeu, ajoutés à GPU_FAIBLE (même effet : qualité légère). Un texte est cherché dans le nom
   * du GPU sans tenir compte de la casse. Exemples : /Adreno \(TM\) 5[0-9]{2}\b/ (Adreno 5xx), /Intel\(R\) HD Graphics/
   * (anciens Intel HD Graphics).
   */
  gpuFaibles?: readonly (string | RegExp)[];
}

/** Le GPU est-il dans la liste du studio ou dans celle du jeu ? */
export function gpuFaible(gpu: string, gpuFaibles: readonly (string | RegExp)[] = []): boolean {
  if (GPU_FAIBLE.test(gpu)) return true;
  const g = gpu.toLowerCase();
  // search ignore lastIndex et le drapeau g : même résultat à chaque appel
  return gpuFaibles.some((m) => (typeof m === 'string' ? m !== '' && g.includes(m.toLowerCase()) : gpu.search(m) !== -1));
}

/** Décision pure. */
export function decider(e: EntreeSonde, o: OptionsSonde = {}): Sonde {
  const raisons: string[] = [];
  let niveau: Qualite = 'riche';
  if (e.textureMax < 4096) { raisons.push('texture-max'); niveau = 'legere'; }
  if (gpuFaible(e.gpu, o.gpuFaibles)) { raisons.push('gpu'); niveau = 'legere'; }
  if (e.memoireGo !== undefined && e.memoireGo < 4) { raisons.push('memoire'); if (niveau === 'riche') niveau = 'equilibree'; }
  if (e.coeurs !== undefined && e.coeurs < 4) { raisons.push('processeur'); if (niveau === 'riche') niveau = 'equilibree'; }
  const ombres = !GPU_SANS_OMBRES.test(e.gpu);
  if (!ombres) raisons.push('ombres');
  return { niveau, gpu: e.gpu, raisons, ombres };
}

/** Sonde de l'appareil (WebGL, mémoire, cœurs). */
export function sonder(o: OptionsSonde = {}): Sonde {
  let gpu = 'inconnu', textureMax = 0;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      textureMax = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* pas de WebGL */ }
  const nav = (typeof navigator === 'undefined' ? {} : navigator) as Navigator & { deviceMemory?: number };
  return decider({ gpu, textureMax, memoireGo: nav.deviceMemory, coeurs: nav.hardwareConcurrency }, o);
}

/** Famille du GPU, pour la mesure d'audience (jamais le nom complet de la puce). */
export function familleGpu(gpu: string): string {
  for (const [re, f] of [[/SwiftShader|llvmpipe|softpipe|Software/i, 'logiciel'], [/PowerVR|Imagination/i, 'powervr'], [/Mali/i, 'mali'],
    [/Adreno/i, 'adreno'], [/Apple/i, 'apple'], [/Intel/i, 'intel'], [/NVIDIA|GeForce|RTX/i, 'nvidia'], [/AMD|Radeon/i, 'amd'],
    [/Xclipse/i, 'xclipse']] as const) if (re.test(gpu)) return f;
  return gpu === 'inconnu' ? 'inconnu' : 'autre';
}

const RANG: Record<Qualite, number> = { legere: 0, equilibree: 1, riche: 2 };
const estQualite = (v: unknown): v is Qualite => v === 'riche' || v === 'equilibree' || v === 'legere';

export const inferieure = (q: Qualite): Qualite | null => (q === 'riche' ? 'equilibree' : q === 'equilibree' ? 'legere' : null);

/** Pixels réels par pixel CSS. Riche : toute la résolution de l'écran ; jamais sous 2× (image floue). */
export const resolutionPour = (q: Qualite, dpr: number = (globalThis as { devicePixelRatio?: number }).devicePixelRatio || 1): number =>
  Math.min(dpr, q === 'riche' ? 4 : q === 'equilibree' ? 2.5 : 2);

/** Durée médiane d'une image (ms) ; NaN sans image. */
const mediane = (imagesMs: readonly number[]): number => {
  const s = [...imagesMs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : NaN;
};

/**
 * Décision pure : palier vers lequel descendre après une fenêtre d'images (durées en ms), ou null. Un téléphone bridé
 * à 30 i/s (économie d'énergie) ne descend d'aucun palier : alléger n'y changerait rien.
 */
export function palierSuivant(q: Qualite, imagesMs: number[], imagesMin = 20): Qualite | null {
  if (imagesMs.length < imagesMin || q === 'legere') return null;
  const s = [...imagesMs].sort((a, b) => a - b), at = (k: number) => s[Math.min(s.length - 1, Math.floor(s.length * k))]!;
  const med = at(0.5);
  const bride30 = Math.abs(at(0.2) - 1000 / 30) < 4 && Math.abs(at(0.8) - 1000 / 30) < 4;
  if (q === 'riche') return med > 20 && !bride30 ? 'equilibree' : null;
  return med > 25 && !bride30 ? 'legere' : null;
}

export interface OptionsQualite {
  /** Préfixe des clés : « tuileau » → tuileau.qualiteMesuree, tuileau.qualiteChoisie. */
  prefixe: string;
  /** Vrai : revenir à « auto » garde la qualité retenue par la mesure (appareil trop lent). Faux par défaut : tout est remesuré. */
  autoGardeMesure?: boolean;
  stockage?: Stockage;
  /** Recherche de l'URL, pour ?qualite=… en essai. */
  recherche?: () => string;
  /** GPU faibles propres au jeu, pour sonder() (voir OptionsSonde). */
  gpuFaibles?: readonly (string | RegExp)[];
}

export interface OptionsMesure {
  /** Durée d'une fenêtre de mesure (2000 ms). */
  fenetreMs?: number;
  /** Temps d'images ignoré au début, et après reinitialiser() (0 ms) : chargement, première animation. */
  ignorerDebutMs?: number;
  /** Sous ce nombre d'images dans une fenêtre, l'appareil est jugé trop lent (20). */
  imagesMin?: number;
}

export interface MesureImages {
  /** Durée de la dernière image (ms), à appeler à chaque image d'animation. */
  image(dtMs: number): void;
  /** Repart de zéro (changement de scène, retour au premier plan) : fenêtre, fenêtres lentes, début ignoré. */
  reinitialiser(): void;
  /** Images par seconde médianes de la dernière fenêtre complète, null avant la première. */
  fps(): number | null;
}

export interface ReglageQualite {
  /** Choix du joueur : 'auto' (défaut) ou un niveau imposé. */
  choisie(): Qualite | 'auto';
  /** Revenir en auto oublie aussi ce que la mesure avait constaté. */
  choisir(q: Qualite | 'auto'): void;
  /** Le choix du joueur, sinon la sonde plafonnée par la mesure (ou ?qualite=… en essai). */
  effective(s: Sonde): Qualite;
  /** La mesure a constaté que ce niveau suffit. */
  retenirLent(q: Qualite): void;
  /** Qualité retenue par la mesure (clé <prefixe>.qualiteMesuree), null si aucune. */
  plafond(): Qualite | null;
  /** Sonde de l'appareil, avec les gpuFaibles du jeu. */
  sonder(): Sonde;
  /** Mesure des images par seconde ; `surLent` après deux fenêtres d'environ 2 s trop lentes. */
  mesure(surLent: () => void, qualite: () => Qualite, o?: OptionsMesure): MesureImages;
}

export function creerQualite(o: OptionsQualite): ReglageQualite {
  const ls = o.stockage ?? store;
  const CLE = `${o.prefixe}.qualiteMesuree`, CHOIX = `${o.prefixe}.qualiteChoisie`;
  const recherche = o.recherche ?? (() => (typeof location === 'undefined' ? '' : location.search));
  const choisie = (): Qualite | 'auto' => { const v = ls.get(CHOIX); return estQualite(v) ? v : 'auto'; };
  return {
    choisie,
    // « auto » repart de zéro (Tuileau), ou garde la qualité retenue par la mesure avec autoGardeMesure (Foodiedrawl)
    choisir(q) { if (q === 'auto') { ls.remove(CHOIX); if (!o.autoGardeMesure) ls.remove(CLE); } else ls.set(CHOIX, q); },
    effective(s) {
      try { const q = new URLSearchParams(recherche()).get('qualite'); if (estQualite(q)) return q; } catch { /* */ }
      const c = choisie();
      if (c !== 'auto') return c;
      const max = ls.get(CLE);
      return estQualite(max) && RANG[max] < RANG[s.niveau] ? max : s.niveau;
    },
    retenirLent: (q) => { ls.set(CLE, q); },
    plafond() { const v = ls.get(CLE); return estQualite(v) ? v : null; },
    sonder: () => sonder({ gpuFaibles: o.gpuFaibles }),
    mesure(surLent, qualite, om = {}) {
      const fenetre = om.fenetreMs ?? 2000, ignorer = om.ignorerDebutMs ?? 0, imagesMin = om.imagesMin ?? 20;
      let t = 0, images: number[] = [], lentes = 0, ignore = 0, dernier: number | null = null;
      return {
        image(dtMs) {
          if (dtMs > 250 || choisie() !== 'auto') return;
          if (ignore < ignorer) { ignore += dtMs; return; }
          t += dtMs; images.push(dtMs);
          if (t < fenetre) return;
          // moins de 20 images en 2 s (moins de 10 images/s) : trop lent, palierSuivant ne sait pas conclure
          const q = qualite();
          const med = mediane(images);
          dernier = med > 0 ? 1000 / med : null;
          const lent = images.length < imagesMin ? q !== 'legere' : !!palierSuivant(q, images, imagesMin);
          t = 0; images = [];
          lentes = lent ? lentes + 1 : 0;
          if (lentes >= 2) { lentes = 0; surLent(); }
        },
        reinitialiser() { t = 0; images = []; lentes = 0; ignore = 0; dernier = null; },
        fps: () => dernier,
      };
    },
  };
}
