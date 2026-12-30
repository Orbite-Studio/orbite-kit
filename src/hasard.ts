// Hasard déterministe : même graine, même suite (générateurs de niveaux, défi du jour, tests).
// Repris des 6 jeux qui partageaient la même copie (Tuileau, Interligne, Enluminure, Mosaïste, Teinte, Tonnelle).
// Jamais pour ce qui doit rester imprévisible (dés d'une partie en ligne, jetons) : là, crypto.getRandomValues.

export type Hasard = () => number;

/** Graine 32 bits tirée d'un texte (FNV-1a). */
export function graineDe(texte: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texte.length; i++) {
    h ^= texte.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Graine 32 bits « à la Java » (String.hashCode : h = h * 31 + code, sur 32 bits signés), unité UTF-16 par unité
 * (charCodeAt, comme Java : un émoji compte pour deux). Pour hasardDuJour(jeu, jour, { graine: graineJava }) quand le
 * jeu tirait déjà ses suites ainsi. L'ancien calcul de Cogito lisait les caractères un par un : graineCogito.
 */
export function graineJava(texte: string): number {
  let h = 0;
  for (let i = 0; i < texte.length; i++) h = (h * 31 + texte.charCodeAt(i)) | 0;
  return h;
}

/**
 * Graine de Cogito avant le kit, à l'identique : h × 31 + code sur 32 bits, mais **caractère par caractère** (for…of :
 * un caractère hors BMP, un émoji, compte une seule fois, par sa première unité UTF-16), rendue non signée.
 * Diffère de graineJava (vrai String.hashCode de Java, unité UTF-16 par unité) seulement hors BMP ; même suite
 * avec hasard() pour tout texte sans émoji ni caractère rare (hasard() lit la graine en non signé).
 */
export function graineCogito(texte: string): number {
  let h = 0;
  for (const c of texte) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return h >>> 0;
}

/**
 * Brassage final de murmur3 (fmix32) : deux entrées voisines donnent des sorties très différentes. Entier non signé.
 * Exact partout (Math.imul), donc identique au serveur Node et au navigateur.
 */
export function brasser32(h: number): number {
  let x = h | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * graineDe (FNV-1a) puis brasser32 : la graine du défi du jour de Frontière (shared/seed.mjs, dailySeed), partagée
 * avec son serveur : graineBrassee(`frontiere:${date}`) === dailySeed(date).
 */
export const graineBrassee = (texte: string): number => brasser32(graineDe(texte));

/**
 * Générateur de Lehmer « standard minimal » (Park-Miller : s = s × 16807 mod 2³¹ − 1), nombres dans [0, 1). Celui des
 * cartes de Frontière (obstacles de grid.ts), à l'identique : l'état de départ est pris tel quel (comme le jeu, sans
 * réduction ; 0 ou un multiple de 2³¹ − 1 donne toujours 0).
 */
export function hasardLehmer(etat: number): Hasard {
  let s = etat;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Sortie de mulberry32 pour un état déjà avancé : entier 32 bits non signé. */
function melange(a: number): number {
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Générateur mulberry32 : nombres dans [0, 1). */
export function hasard(graine: number): Hasard {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    return melange(a) / 4294967296;
  };
}

/** Générateur dont l'état se sauvegarde (partie reprise, serveur) : creerRng(rng.etat) reprend la suite au même point. */
export interface Rng {
  /** Entier 32 bits non signé. */
  suivant(): number;
  /** Nombre dans [0, 1) : la même suite que hasard(graine)(). */
  reel(): number;
  /** suivant() % n (0 si n < 1). */
  entier(n: number): number;
  /** État courant, à sauvegarder. */
  readonly etat: number;
}

/** Générateur mulberry32 à état lisible (repris de src/serveur/rng.ts de Corsaven et Guinguelune). */
export function creerRng(etat: number): Rng {
  let a = etat >>> 0;
  const suivant = (): number => { a = (a + 0x6d2b79f5) >>> 0; return melange(a); };
  return {
    suivant,
    reel: () => suivant() / 4294967296,
    entier: (n) => { const x = suivant(); return n >= 1 ? x % Math.floor(n) : 0; },
    get etat() { return a; },
  };
}

/** Entier dans [0, n) ; 0 si n <= 0 (un nombre est tiré quand même : la suite ne change pas). */
export const entier = (r: Hasard, n: number): number => { const x = r(); return n > 0 ? Math.floor(x * n) : 0; };

/** Entier dans [min, max] (bornes comprises, échangées si min > max). */
export const entre = (r: Hasard, min: number, max: number): number =>
  (min > max ? max + entier(r, min - max + 1) : min + entier(r, max - min + 1));

/** Un élément au hasard (undefined si la liste est vide). */
export const choisir = <T>(r: Hasard, t: readonly T[]): T | undefined => t[entier(r, t.length)];

/**
 * Mélange de Fisher-Yates **en place** : la liste donnée est modifiée, et rendue (comme Array.prototype.sort). Pour
 * garder l'original, copieMelangee. Les deux tirent la même suite de nombres.
 */
export function melanger<T>(r: Hasard, t: T[]): T[] {
  for (let i = t.length - 1; i > 0; i--) {
    const j = entier(r, i + 1);
    [t[i], t[j]] = [t[j]!, t[i]!];
  }
  return t;
}

/** Copie mélangée : l'original n'est pas touché ; même résultat que melanger sur une copie. */
export function copieMelangee<T>(r: Hasard, t: readonly T[]): T[] { return melanger(r, [...t]); }

/** Poids utilisable : négatif, NaN ou infini comptent pour 0. */
const poidsSur = (p: number): number => (Number.isFinite(p) && p > 0 ? p : 0);

/** Tirage pondéré : l'indice choisi selon les poids (positifs ; négatif, NaN ou infini = 0), -1 si tous sont nuls. */
export function ponderer(r: Hasard, poids: readonly number[]): number {
  const total = poids.reduce((s, p) => s + poidsSur(p), 0);
  if (!(total > 0)) return -1;
  let x = r() * total;
  for (let i = 0; i < poids.length; i++) {
    x -= poidsSur(poids[i]!);
    if (x < 0) return i;
  }
  return poids.length - 1;
}

/** Jour local « AAAA-MM-JJ » (heure du téléphone) : la clé du défi du jour. */
export function jourLocal(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Nombre de jours entre deux jours locaux « AAAA-MM-JJ » (b - a), pour les séries de jours. */
export function ecartJours(a: string, b: string): number {
  const t = (j: string) => { const [y, m, d] = j.split('-').map(Number); return Date.UTC(y!, (m ?? 1) - 1, d ?? 1); };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/**
 * Générateur du défi du jour : le même pour tous les joueurs d'un jeu, ce jour-là. Graine FNV-1a (graineDe) par défaut ;
 * `graine` pour garder celle du jeu (graineJava pour Cogito).
 */
export const hasardDuJour = (jeu: string, jour: string = jourLocal(), o: { graine?: (texte: string) => number } = {}): Hasard =>
  hasard((o.graine ?? graineDe)(`${jeu}:${jour}`));
