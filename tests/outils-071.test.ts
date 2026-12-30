// 0.7.0 : qualité à paliers configurables et remontée, graines partagées avec un serveur, graine de Cogito, vibrations
// seulement après un geste du joueur.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brasser32, creerRng, graineBrassee, graineCogito, graineDe, graineJava, hasard, hasardLehmer } from '../src/hasard';
import { creerQualite, PALIERS, type Qualite, type Sonde } from '../src/qualite';
import { creerHaptique } from '../src/haptique';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const ls = () => { const m = new Map<string, string>(); return { m, s: creerStockage(() => fauxStorage(m)) }; };
const sonde = (niveau: Qualite): Sonde => ({ niveau, gpu: 'x', raisons: [], ombres: true });
/** Une fenêtre de 2 s à `ms` par image. */
const fenetre = (m: { image(dt: number): void }, ms: number) => { for (let t = 0; t < 2000; t += ms) m.image(ms); };

describe('qualite : paliers configurables', () => {
  it('par défaut : trois paliers, mêmes clés, même descente', () => {
    const { m, s } = ls();
    const q = creerQualite({ prefixe: 'jeu', stockage: s });
    expect(q.paliers).toEqual(PALIERS);
    const actuel: Qualite = q.effective(sonde('riche'));
    expect(actuel).toBe('riche');
    let lent = 0;
    const mes = q.mesure(() => { lent++; q.retenirLent(q.inferieur(actuel)!); }, () => actuel);
    fenetre(mes, 50); fenetre(mes, 50);
    expect(lent).toBe(1);
    expect(m.get('jeu.qualiteMesuree')).toBe('equilibree');
    expect(q.effective(sonde('riche'))).toBe('equilibree');
    // sans `remontee`, une longue période fluide ne remonte rien
    for (let i = 0; i < 30; i++) fenetre(mes, 16);
    expect(m.get('jeu.qualiteMesuree')).toBe('equilibree');
  });

  it('cinq paliers : plafond de la sonde, choix et ?qualite= limités aux paliers du jeu', () => {
    const { s } = ls();
    const P = ['performance', 'moyen', 'eleve', 'ultra', 'extreme'] as const;
    const q = creerQualite({ prefixe: 'f', stockage: s, paliers: P, recherche: () => '?qualite=legere' });
    expect(q.effective(sonde('riche'))).toBe('extreme');
    expect(q.effective(sonde('equilibree'))).toBe('eleve');
    expect(q.effective(sonde('legere'))).toBe('performance');
    q.choisir('moyen');
    expect(q.choisie()).toBe('moyen');
    expect(q.superieur('ultra')).toBe('extreme');
    expect(q.superieur('extreme')).toBeNull();
    expect(q.inferieur('performance')).toBeNull();
    const q2 = creerQualite({ prefixe: 'f', stockage: s, paliers: P, recherche: () => '?qualite=ultra' });
    expect(q2.effective(sonde('legere'))).toBe('ultra');
    expect(() => creerQualite({ prefixe: 'f', paliers: ['a', 'a'] })).toThrow(/doublon/);
  });

  it('cinq paliers : les intermédiaires descendent sous ~40 i/s, le plus léger jamais', () => {
    const { s } = ls();
    const q = creerQualite({ prefixe: 'f', stockage: s, paliers: ['a', 'b', 'c', 'd', 'e'] });
    let palier: 'a' | 'b' | 'c' | 'd' | 'e' = 'c', lent = 0;
    const mes = q.mesure(() => { lent++; }, () => palier);
    fenetre(mes, 22); fenetre(mes, 22); // 45 i/s : assez pour un intermédiaire
    expect(lent).toBe(0);
    fenetre(mes, 50); fenetre(mes, 50);
    expect(lent).toBe(1);
    palier = 'a';
    fenetre(mes, 50); fenetre(mes, 50);
    expect(lent).toBe(1);
  });
});

describe('qualite : remontée', () => {
  const monter = (mes: { image(dt: number): void }, fenetres: number) => { for (let i = 0; i < fenetres; i++) fenetre(mes, 16); };

  it('remonte d’un palier après dureeMs fluides, jamais au-dessus de la sonde', () => {
    const { m, s } = ls();
    const q = creerQualite({ prefixe: 'f', stockage: s, paliers: ['a', 'b', 'c', 'd', 'e'], remontee: { fpsMin: 55, dureeMs: 6000 } });
    m.set('f.qualiteMesuree', 'b');
    let actuel = q.effective(sonde('equilibree')); // plafond appareil : 'c'
    expect(actuel).toBe('b');
    const montees: string[] = [];
    const mes = q.mesure(() => {}, () => actuel, { surRemontee: (p) => { montees.push(p); actuel = q.effective(sonde('equilibree')); } });
    monter(mes, 2);
    expect(montees).toEqual([]);
    monter(mes, 1);
    expect(montees).toEqual(['c']);
    expect(actuel).toBe('c');
    monter(mes, 10);
    expect(montees).toEqual(['c']);
  });

  it('pas de va-et-vient : un palier quitté par la mesure n’est plus retenté (baissesMax)', () => {
    const { s } = ls();
    const q = creerQualite({ prefixe: 'f', stockage: s, remontee: { fpsMin: 55, dureeMs: 4000 } });
    let actuel: Qualite = q.effective(sonde('riche'));
    const montees: Qualite[] = [];
    const mes = q.mesure(() => { q.retenirLent(q.inferieur(actuel)!); actuel = q.effective(sonde('riche')); },
      () => actuel, { surRemontee: (p) => { montees.push(p); actuel = p; } });
    fenetre(mes, 50); fenetre(mes, 50);
    expect(actuel).toBe('equilibree');
    for (let i = 0; i < 10; i++) fenetre(mes, 16);
    expect(montees).toEqual([]);
    // avec baissesMax: 2 (Frontière), une seconde chance
    const { s: s2 } = ls();
    const q2 = creerQualite({ prefixe: 'f', stockage: s2, remontee: { fpsMin: 55, dureeMs: 4000, baissesMax: 2 } });
    let a2: Qualite = q2.effective(sonde('riche'));
    const m2: Qualite[] = [];
    const mes2 = q2.mesure(() => { a2 = q2.inferieur(a2)!; q2.retenirLent(a2); }, () => a2, { surRemontee: (p) => { m2.push(p); a2 = p; } });
    fenetre(mes2, 50); fenetre(mes2, 50);
    fenetre(mes2, 16); fenetre(mes2, 16);
    expect(m2).toEqual(['riche']);
    fenetre(mes2, 50); fenetre(mes2, 50);
    for (let i = 0; i < 10; i++) fenetre(mes2, 16);
    expect(m2).toEqual(['riche']);
    expect(a2).toBe('equilibree');
  });

  it('choix du joueur : aucune remontée', () => {
    const { m, s } = ls();
    const q = creerQualite({ prefixe: 'f', stockage: s, remontee: { fpsMin: 55, dureeMs: 2000 } });
    q.choisir('legere');
    const mes = q.mesure(() => {}, () => 'legere', { surRemontee: () => { throw new Error('remontée'); } });
    for (let i = 0; i < 5; i++) fenetre(mes, 16);
    expect(m.get('f.qualiteMesuree')).toBeUndefined();
  });
});

describe('hasard : graines partagées avec un serveur', () => {
  it('graineBrassee = dailySeed de Frontière (shared/seed.mjs)', () => {
    // valeurs relevées avec shared/seed.mjs de Frontière (Node) le 30/12/2026
    expect(graineBrassee('frontiere:2026-12-30')).toBe(357047154);
    expect(graineBrassee('frontiere:2027-01-01')).toBe(1118815087);
    expect(brasser32(0)).toBe(0);
  });

  it('hasardLehmer = le générateur des obstacles de Frontière (grid.ts)', () => {
    const seed = 99;
    let s = seed * 7919 + 17;
    const ref = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const r = hasardLehmer(seed * 7919 + 17);
    for (let i = 0; i < 1000; i++) expect(r()).toBe(ref());
  });

  it('seedOf de Frontière = graineDe % 100000 ; mulberry32 du monde = hasard', () => {
    const seedOf = (id: string) => { let h = 2166136261; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return (h >>> 0) % 100000; };
    for (const id of ['', 'abc', 'joueur-42', 'é😀']) expect(graineDe(id) % 100000).toBe(seedOf(id));
    const r = hasard(123456), g = creerRng(123456);
    for (let i = 0; i < 50; i++) expect(g.reel()).toBe(r());
  });
});

describe('hasard : graine de Cogito', () => {
  // ancien calcul de Cogito (src/core/util.ts avant e0d4c7a), recopié tel quel
  const ancien = (t: string) => { let a = 0; for (const ch of t) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0; return a >>> 0; };

  it('graineCogito = l’ancien calcul, aussi avec un émoji', () => {
    for (const t of ['', 'defi:2026-12-30', 'é', 'défi 😀 du jour', '𝔸𝔹', '\uD800']) expect(graineCogito(t)).toBe(ancien(t));
  });

  it('graineJava = String.hashCode de Java (unités UTF-16) : diffère hors BMP seulement', () => {
    expect(graineJava('hello')).toBe(99162322); // "hello".hashCode() en Java
    expect(graineJava('😀')).toBe(1772899); // "\uD83D\uDE00".hashCode() en Java
    expect(graineJava('défi:2026')).toBe(graineCogito('défi:2026') | 0);
    expect(graineJava('a😀') | 0).not.toBe(graineCogito('a😀') | 0);
  });
});

describe('haptique : userActivation', () => {
  const nav = globalThis.navigator;
  afterEach(() => { Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true }); });
  const poser = (n: object) => Object.defineProperty(globalThis, 'navigator', { value: n, configurable: true });

  it('avant le premier geste : rien (pas d’avertissement de Chrome) ; après : vibre', () => {
    const vibrate = vi.fn(() => true);
    const ua = { hasBeenActive: false };
    poser({ vibrate, userActivation: ua });
    const h = creerHaptique({ motifs: { tap: 5 } });
    h.tap();
    expect(vibrate).not.toHaveBeenCalled();
    ua.hasBeenActive = true;
    h.tap();
    expect(vibrate).toHaveBeenCalledWith(5);
  });

  it('sans userActivation : vibre comme avant ; moteur natif passé en `vibrer` : jamais vérifié', () => {
    const vibrate = vi.fn(() => true);
    poser({ vibrate });
    creerHaptique({ motifs: { tap: 5 } }).tap();
    expect(vibrate).toHaveBeenCalledTimes(1);
    poser({ vibrate, userActivation: { hasBeenActive: false } });
    const natif = vi.fn();
    creerHaptique({ motifs: { tap: 7 }, vibrer: natif }).tap();
    expect(natif).toHaveBeenCalledWith(7);
  });
});
