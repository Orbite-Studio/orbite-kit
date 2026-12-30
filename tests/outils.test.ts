import { afterEach, describe, expect, it, vi } from 'vitest';
import { choisir, ecartJours, entre, graineDe, hasard, hasardDuJour, jourLocal, melanger, ponderer } from '../src/hasard';
import { creerHaptique, MOTIFS } from '../src/haptique';
import { creerQualite, decider, familleGpu, palierSuivant, resolutionPour } from '../src/qualite';
import { estAndroid, estNatif, plateforme } from '../src/plateforme';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const ls = () => { const m = new Map<string, string>(); return { m, s: creerStockage(() => fauxStorage(m)) }; };

describe('hasard', () => {
  it('mêmes suites que la copie des jeux (aucun niveau ni défi du jour ne change en migrant)', () => {
    expect(graineDe('tuileau:2026-12-30')).toBe(2765955464);
    const r = hasardDuJour('tuileau', '2026-12-30');
    expect([r(), r(), r()]).toEqual([0.7136522333603352, 0.623945435276255, 0.23117130622267723]);
    expect(melanger(hasard(42), [1, 2, 3, 4, 5, 6])).toEqual([2, 1, 5, 6, 3, 4]);
  });
  it('bornes, choix, pondération', () => {
    const r = hasard(7);
    for (let i = 0; i < 200; i++) { const n = entre(r, 3, 5); expect(n >= 3 && n <= 5).toBe(true); }
    expect(choisir(r, [])).toBeUndefined();
    expect(ponderer(r, [0, 0])).toBe(-1);
    expect(ponderer(r, [0, 1, 0])).toBe(1);
  });
  it('jours locaux et écarts (passage d’année, heure d’été)', () => {
    expect(jourLocal(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(ecartJours('2026-12-30', '2027-01-02')).toBe(3);
    expect(ecartJours('2026-03-28', '2026-03-30')).toBe(2);
  });
});

describe('haptique', () => {
  it('motifs du jeu, réglage retenu', () => {
    const { m, s } = ls();
    const vus: unknown[] = [];
    const h = creerHaptique({ motifs: { tuile: MOTIFS.toucher, trio: MOTIFS.reussite }, cle: 'jeu.vibrations', stockage: s, vibrer: (x) => vus.push(x) });
    h.tuile(); h.trio();
    expect(vus).toEqual([6, [12, 40, 18]]);
    h.regler(false); h.tuile();
    expect(vus.length).toBe(2);
    expect(m.get('jeu.vibrations')).toBe('non');
    expect(creerHaptique({ motifs: {}, cle: 'jeu.vibrations', stockage: s }).actif()).toBe(false);
  });
});

describe('qualité', () => {
  it('sonde', () => {
    expect(decider({ gpu: 'Adreno (TM) 740', textureMax: 16384, memoireGo: 8, coeurs: 8 })).toMatchObject({ niveau: 'riche', ombres: true });
    expect(decider({ gpu: 'Mali-T880', textureMax: 8192 }).niveau).toBe('legere');
    expect(decider({ gpu: 'Adreno (TM) 740', textureMax: 16384, memoireGo: 2 }).niveau).toBe('equilibree');
    expect(decider({ gpu: 'PowerVR D-Series DXT-48-1536', textureMax: 16384 }).ombres).toBe(false);
    expect(familleGpu('ANGLE (NVIDIA GeForce RTX 5090)')).toBe('nvidia');
  });
  it('images par seconde : coupe les effets sous 50 i/s, jamais pour un téléphone bridé à 30', () => {
    expect(palierSuivant('riche', Array(30).fill(25))).toBe('equilibree');
    expect(palierSuivant('riche', Array(30).fill(16))).toBeNull();
    expect(palierSuivant('equilibree', Array(30).fill(33.3))).toBeNull();
    expect(palierSuivant('equilibree', Array(30).fill(45))).toBe('legere');
    expect(resolutionPour('legere', 3)).toBe(2);
    expect(resolutionPour('riche', 3)).toBe(3);
  });
  it('réglage : choix du joueur, mesure retenue, ?qualite= en essai', () => {
    const { s } = ls();
    let recherche = '';
    const q = creerQualite({ prefixe: 'jeu', stockage: s, recherche: () => recherche });
    const sonde = decider({ gpu: 'Adreno (TM) 740', textureMax: 16384 });
    expect(q.effective(sonde)).toBe('riche');
    q.retenirLent('equilibree');
    expect(q.effective(sonde)).toBe('equilibree');
    let lent = 0;
    const m = q.mesure(() => lent++, () => 'riche');
    for (let i = 0; i < 200; i++) m.image(25);
    expect(lent).toBeGreaterThan(0);
    q.choisir('legere');
    expect(q.effective(sonde)).toBe('legere');
    recherche = '?qualite=riche';
    expect(q.effective(sonde)).toBe('riche');
    recherche = '';
    q.choisir('auto');
    expect(q.effective(sonde)).toBe('riche'); // auto oublie aussi la mesure
  });
});

describe('plateforme', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('web par défaut, Android dans Capacitor', () => {
    expect(plateforme()).toBe('web');
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    expect([estNatif(), estAndroid(), plateforme()]).toEqual([true, true, 'android']);
  });
});
