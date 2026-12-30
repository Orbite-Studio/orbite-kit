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

/** Générateur mulberry32 : nombres dans [0, 1). */
export function hasard(graine: number): Hasard {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Entier dans [0, n). */
export const entier = (r: Hasard, n: number): number => Math.floor(r() * n);

/** Entier dans [min, max] (bornes comprises). */
export const entre = (r: Hasard, min: number, max: number): number => min + entier(r, max - min + 1);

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

/** Tirage pondéré : l'indice choisi selon les poids (positifs), -1 si tous sont nuls. */
export function ponderer(r: Hasard, poids: readonly number[]): number {
  const total = poids.reduce((s, p) => s + Math.max(0, p), 0);
  if (!(total > 0)) return -1;
  let x = r() * total;
  for (let i = 0; i < poids.length; i++) {
    x -= Math.max(0, poids[i]!);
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

/** Générateur du défi du jour : le même pour tous les joueurs d'un jeu, ce jour-là. */
export const hasardDuJour = (jeu: string, jour: string = jourLocal()): Hasard => hasard(graineDe(`${jeu}:${jour}`));
