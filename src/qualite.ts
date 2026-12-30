// Qualité graphique automatique, en trois niveaux (repris de Tuileau, Interligne, Enluminure, Palissandre...) :
//   - riche : textures HD, effets (filtres, ombres douces), toute la résolution de l'écran ;
//   - équilibrée : textures HD, sans les effets coûteux, résolution jusqu'à 2,5× ;
//   - légère : textures SD, moins de particules, résolution 2× (en dessous, l'image paraît floue sur téléphone).
// 1. Au lancement, une sonde : carte graphique, taille de texture maximale, mémoire, cœurs.
// 2. En jeu, on mesure les images par seconde pendant les animations et on s'en souvient : sous ~50 i/s en riche, on
//    coupe les effets ; sous ~40 i/s en équilibrée, on passe en légère ; jamais pour un téléphone bridé à 30 i/s
//    (économie d'énergie), où alléger n'y changerait rien (ni de riche à équilibrée, ni d'équilibrée à légère). Si le joueur choisit sa qualité, la mesure ne touche à rien.
// 3. En option (0.7.0) : d'autres paliers que les trois du studio (`paliers`, Frontière), et la remontée d'un palier quand
//    l'appareil reste fluide (`remontee`), sans dépasser la sonde ni revenir vers un palier quitté (pas de va-et-vient).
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

/** Paliers par défaut, du plus léger au plus riche. */
export const PALIERS: readonly Qualite[] = ['legere', 'equilibree', 'riche'];

export interface OptionsQualite<P extends string = Qualite, M extends string = never> {
  /** Préfixe des clés : « tuileau » → tuileau.qualiteMesuree, tuileau.qualiteChoisie. */
  prefixe: string;
  /** Vrai : revenir à « auto » garde la qualité retenue par la mesure (appareil trop lent). Faux par défaut : tout est remesuré. */
  autoGardeMesure?: boolean;
  stockage?: Stockage;
  /** Recherche de l'URL, pour ?qualite=… en essai. */
  recherche?: () => string;
  /** GPU faibles propres au jeu, pour sonder() (voir OptionsSonde). */
  gpuFaibles?: readonly (string | RegExp)[];
  /**
   * Paliers du jeu, du plus léger au plus riche (au moins deux, sans doublon). Défaut : PALIERS (legere, equilibree,
   * riche). Le plus riche descend sous ~50 i/s, les autres sous ~40 i/s (sauf bridé à 30 i/s), le plus léger jamais.
   */
  paliers?: readonly P[];
  /**
   * Plafond de l'appareil selon la sonde (sonder/decider ne connaissent que trois niveaux). Défaut : legere → le
   * premier palier, equilibree → celui du milieu (arrondi vers le bas), riche → le dernier.
   */
  depuisSonde?: (niveau: Qualite) => P;
  /**
   * Remontée d'un palier quand la médiane reste à au moins `fpsMin` i/s pendant `dureeMs` (fenêtres de mesure
   * entières), en auto seulement : jamais au-dessus du plafond de l'appareil (la sonde), ni vers un palier que la mesure
   * a quitté `baissesMax` fois (1 par défaut) depuis le chargement de la page (pas de va-et-vient). Sans cette option, la
   * mesure ne fait que descendre (comme en 0.6.0).
   */
  remontee?: {
    fpsMin: number; dureeMs: number; baissesMax?: number;
    /** Vrai : strictement au-dessus de `fpsMin` (Frontière : plus de 58 i/s) ; faux par défaut (au moins fpsMin). */
    strict?: boolean;
  };
  /**
   * Seuil de descente propre au jeu (Frontière : sous 48 i/s pendant 3 s) au lieu de la règle du kit (environ 50 i/s
   * pour le plus riche, 40 pour les paliers du milieu, sur deux fenêtres). Les fenêtres lentes s'additionnent jusqu'à
   * `dureeMs` ; une fenêtre rapide remet à zéro. Avec `fenetreMs: 1000` dans mesure(), la durée est plus fine.
   */
  baisse?: { fpsMax: number; dureeMs: number };
  /**
   * Réglage gardé par le jeu lui-même (Frontière : frontiere.settings.v1, champ autoLevel) au lieu des clés du kit
   * <prefixe>.qualiteChoisie / qualiteMesuree : les joueurs actuels gardent leur réglage. `lire` rend le choix du joueur
   * (un palier, 'auto' ou null) et le palier retenu par la mesure (ou null) ; `ecrire` reçoit les deux après chaque
   * changement.
   */
  etatJeu?: {
    lire(): { choisie?: string | null; mesuree?: string | null };
    ecrire(e: { choisie: P | M | 'auto'; mesuree: P | null }): void;
  };
  /**
   * Choix du joueur permis en plus des paliers, que l'auto n'atteint jamais (Frontière : 'performance', rendu sans
   * WebGL). choisie() et effective() les rendent tels quels, et la mesure s'arrête (comme pour tout choix manuel).
   * Acceptés aussi par ?qualite=… Sans doublon avec les paliers.
   */
  choixManuels?: readonly M[];
}

export interface OptionsMesure<P extends string = Qualite> {
  /** Durée d'une fenêtre de mesure (2000 ms). */
  fenetreMs?: number;
  /** Temps d'images ignoré au début, et après reinitialiser() (0 ms) : chargement, première animation. */
  ignorerDebutMs?: number;
  /** Sous ce nombre d'images dans une fenêtre, l'appareil est jugé trop lent (20). */
  imagesMin?: number;
  /**
   * Images par seconde d'une fenêtre : `mediane` (défaut) des durées d'image, ou `moyenne` (images ÷ temps, Frontière :
   * des saccades régulières font descendre). Sert à `baisse`, `remontee` et fps() ; la règle par défaut du kit (sans
   * `baisse`) reste sur la médiane.
   */
  calcul?: 'mediane' | 'moyenne';
  /**
   * Image de plus de 250 ms (onglet caché, pause, chargement) : `ignorer` (défaut) la saute ; `remettreAZero` repart
   * de zéro comme reinitialiser() (fenêtre, fenêtres lentes, remontée), sans refaire le début ignoré (Frontière).
   */
  longueImage?: 'ignorer' | 'remettreAZero';
  /**
   * Avec l'option `remontee` : appelé après une remontée, avec le nouveau palier, déjà retenu (plafond()). Le jeu
   * applique effective(sonde) ou ce palier.
   */
  surRemontee?: (q: P) => void;
}

export interface MesureImages {
  /** Durée de la dernière image (ms), à appeler à chaque image d'animation. */
  image(dtMs: number): void;
  /** Repart de zéro (changement de scène, retour au premier plan) : fenêtre, fenêtres lentes, début ignoré. */
  reinitialiser(): void;
  /** Images par seconde médianes de la dernière fenêtre complète, null avant la première. */
  fps(): number | null;
}

export interface ReglageQualite<P extends string = Qualite, M extends string = never> {
  /** Paliers du jeu, du plus léger au plus riche. */
  readonly paliers: readonly P[];
  /** Choix manuels en plus des paliers (option choixManuels). */
  readonly choixManuels: readonly M[];
  /** Choix du joueur : 'auto' (défaut), un niveau imposé ou un choix manuel. */
  choisie(): P | M | 'auto';
  /** Revenir en auto oublie aussi ce que la mesure avait constaté. */
  choisir(q: P | M | 'auto'): void;
  /** Le choix du joueur, sinon la sonde plafonnée par la mesure (ou ?qualite=… en essai). */
  effective(s: Sonde): P | M;
  /** La mesure a constaté que ce niveau suffit. */
  retenirLent(q: P): void;
  /** Qualité retenue par la mesure (clé <prefixe>.qualiteMesuree), null si aucune. */
  plafond(): P | null;
  /** Palier juste en dessous (null pour le plus léger). */
  inferieur(q: P): P | null;
  /** Palier juste au-dessus (null pour le plus riche). */
  superieur(q: P): P | null;
  /** Sonde de l'appareil, avec les gpuFaibles du jeu. */
  sonder(): Sonde;
  /** Mesure des images par seconde ; `surLent` après deux fenêtres d'environ 2 s trop lentes. */
  mesure(surLent: () => void, qualite: () => P, o?: OptionsMesure<P>): MesureImages;
}

export function creerQualite<P extends string = Qualite, M extends string = never>(o: OptionsQualite<P, M>): ReglageQualite<P, M> {
  const ls = o.stockage ?? store;
  const CLE = `${o.prefixe}.qualiteMesuree`, CHOIX = `${o.prefixe}.qualiteChoisie`;
  const paliers = (o.paliers ?? PALIERS) as readonly P[];
  if (paliers.length < 2 || new Set(paliers).size !== paliers.length) {
    throw new Error('orbite-kit/qualite : `paliers` demande au moins deux paliers, sans doublon.');
  }
  const manuels = (o.choixManuels ?? []) as readonly M[];
  if (new Set<string>([...paliers, ...manuels]).size !== paliers.length + manuels.length) {
    throw new Error('orbite-kit/qualite : `choixManuels` sans doublon, ni avec les paliers.');
  }
  const estManuel = (v: unknown): v is M => typeof v === 'string' && manuels.includes(v as M);
  const rang = (q: P): number => paliers.indexOf(q);
  const est = (v: unknown): v is P => typeof v === 'string' && paliers.includes(v as P);
  const dernier = paliers.length - 1;
  const depuisSonde = o.depuisSonde
    ?? ((n: Qualite): P => paliers[n === 'riche' ? dernier : n === 'legere' ? 0 : Math.floor(dernier / 2)]!);
  // rôle d'un palier pour palierSuivant : le plus riche se juge comme « riche », le plus léger ne descend pas
  const role = (q: P): Qualite => (rang(q) >= dernier ? 'riche' : rang(q) <= 0 ? 'legere' : 'equilibree');
  const inferieur = (q: P): P | null => (rang(q) > 0 ? paliers[rang(q) - 1]! : null);
  const superieur = (q: P): P | null => (rang(q) >= 0 && rang(q) < dernier ? paliers[rang(q) + 1]! : null);
  const recherche = o.recherche ?? (() => (typeof location === 'undefined' ? '' : location.search));
  // lecture et écriture : clés du kit, ou état du jeu (etatJeu)
  const lireJeu = () => { try { return o.etatJeu!.lire() ?? {}; } catch { return {}; } };
  const brut = (k: 'choisie' | 'mesuree'): string | null =>
    o.etatJeu ? (lireJeu()[k] ?? null) : ls.get(k === 'choisie' ? CHOIX : CLE);
  const choisie = (): P | M | 'auto' => { const v = brut('choisie'); return est(v) || estManuel(v) ? v : 'auto'; };
  const plafond = (): P | null => { const v = brut('mesuree'); return est(v) ? v : null; };
  const poser = (k: 'choisie' | 'mesuree', v: P | M | null): void => {
    if (o.etatJeu) {
      const e = { choisie: choisie(), mesuree: plafond() };
      if (k === 'choisie') e.choisie = v ?? 'auto'; else e.mesuree = v as P | null;
      try { o.etatJeu.ecrire(e); } catch { /* état du jeu illisible : rien */ }
      return;
    }
    const cle = k === 'choisie' ? CHOIX : CLE;
    if (v === null) ls.remove(cle); else ls.set(cle, v);
  };
  const sonde = () => sonder({ gpuFaibles: o.gpuFaibles });
  let derniereSonde: Sonde | null = null;
  // baisses de la mesure depuis chaque palier, depuis le chargement de la page
  const baisses = new Map<P, number>();
  return {
    paliers,
    choixManuels: manuels,
    choisie,
    // « auto » repart de zéro (Tuileau), ou garde la qualité retenue par la mesure avec autoGardeMesure (Foodiedrawl)
    choisir(q) { if (q === 'auto') { poser('choisie', null); if (!o.autoGardeMesure) poser('mesuree', null); } else poser('choisie', q); },
    effective(s) {
      derniereSonde = s;
      try { const q = new URLSearchParams(recherche()).get('qualite'); if (est(q) || estManuel(q)) return q; } catch { /* */ }
      const c = choisie();
      if (c !== 'auto') return c;
      const max = plafond(), appareil = depuisSonde(s.niveau);
      return max !== null && rang(max) < rang(appareil) ? max : appareil;
    },
    retenirLent: (q) => { poser('mesuree', q); },
    plafond,
    inferieur,
    superieur,
    sonder: sonde,
    mesure(surLent, qualite, om = {}) {
      const fenetre = om.fenetreMs ?? 2000, ignorer = om.ignorerDebutMs ?? 0, imagesMin = om.imagesMin ?? 20;
      const rem = o.remontee, baissesMax = Math.max(1, rem?.baissesMax ?? 1);
      const bs = o.baisse, moyenne = om.calcul === 'moyenne', remise = om.longueImage === 'remettreAZero';
      let lentMs = 0;
      let t = 0, images: number[] = [], lentes = 0, ignore = 0, fpsFenetre: number | null = null, rapide = 0;
      const remonter = (q: P): void => {
        const cible = superieur(q);
        if (cible === null || (baisses.get(cible) ?? 0) >= baissesMax) return;
        derniereSonde ??= sonde();
        if (rang(cible) > rang(depuisSonde(derniereSonde.niveau))) return;
        poser('mesuree', cible);
        om.surRemontee?.(cible);
      };
      const zero = () => { t = 0; images = []; lentes = 0; lentMs = 0; rapide = 0; };
      return {
        image(dtMs) {
          if (choisie() !== 'auto') return;
          if (dtMs > 250) { if (remise) zero(); return; }
          if (ignore < ignorer) { ignore += dtMs; return; }
          t += dtMs; images.push(dtMs);
          if (t < fenetre) return;
          // moins de 20 images en 2 s (moins de 10 images/s) : trop lent, palierSuivant ne sait pas conclure
          const q = qualite();
          const med = mediane(images);
          fpsFenetre = moyenne ? (t > 0 && images.length ? (images.length * 1000) / t : null) : med > 0 ? 1000 / med : null;
          const lent = bs
            ? rang(q) > 0 && (images.length < imagesMin || fpsFenetre === null || fpsFenetre < bs.fpsMax)
            : images.length < imagesMin ? rang(q) > 0 : !!palierSuivant(role(q), images, imagesMin);
          const duree = t;
          t = 0; images = [];
          lentes = lent ? lentes + 1 : 0;
          lentMs = lent ? lentMs + duree : 0;
          if (bs ? lentMs >= bs.dureeMs : lentes >= 2) {
            lentes = 0; lentMs = 0; rapide = 0;
            baisses.set(q, (baisses.get(q) ?? 0) + 1);
            surLent();
            return;
          }
          if (!rem) return;
          const assez = fpsFenetre !== null && (rem.strict ? fpsFenetre > rem.fpsMin : fpsFenetre >= rem.fpsMin);
          rapide = !lent && assez ? rapide + duree : 0;
          if (rapide >= rem.dureeMs) { rapide = 0; lentes = 0; remonter(q); }
        },
        reinitialiser() { zero(); ignore = 0; fpsFenetre = null; },
        fps: () => fpsFenetre,
      };
    },
  };
}
