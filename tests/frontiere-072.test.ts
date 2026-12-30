// Remontées de Frontière sur la 0.7.0 : seuil de descente du jeu, réglage gardé dans l'état du jeu.
import { describe, expect, it, vi } from 'vitest';
import { creerQualite } from '../src/qualite';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const PALIERS = ['performance', 'bas', 'moyen', 'haut', 'ultra'] as const;
type P = (typeof PALIERS)[number];

describe('qualité (Frontière)', () => {
  it('baisse: { fpsMax: 48, dureeMs: 3000 } : 45 i/s pendant 3 s descend, 52 i/s non', () => {
    const q = creerQualite<P>({ prefixe: 'f', paliers: PALIERS, stockage: creerStockage(() => fauxStorage(new Map())), recherche: () => '',
      baisse: { fpsMax: 48, dureeMs: 3000 } });
    const lent = vi.fn();
    const m = q.mesure(lent, () => 'haut', { fenetreMs: 1000 });
    for (let i = 0; i < 52 * 4; i++) m.image(1000 / 52);
    expect(lent).not.toHaveBeenCalled();
    let ecoule = 0;
    while (!lent.mock.calls.length && ecoule < 10_000) { m.image(1000 / 45); ecoule += 1000 / 45; }
    expect(lent).toHaveBeenCalledTimes(1);
    expect(ecoule).toBeGreaterThanOrEqual(3000);
    expect(ecoule).toBeLessThan(4500);
  });
  it('etatJeu : réglage lu et écrit dans frontiere.settings.v1, clés du kit inutilisées', () => {
    const map = new Map<string, string>([['frontiere.settings.v1', JSON.stringify({ son: 1, autoLevel: 'moyen', preset: 'auto' })]]);
    const ls = creerStockage(() => fauxStorage(map));
    const reglages = () => JSON.parse(map.get('frontiere.settings.v1')!) as Record<string, unknown>;
    const q = creerQualite<P>({ prefixe: 'frontiere', paliers: PALIERS, stockage: ls, recherche: () => '',
      etatJeu: {
        lire: () => { const r = reglages(); return { choisie: r.preset as string, mesuree: r.autoLevel as string }; },
        ecrire: (e) => map.set('frontiere.settings.v1', JSON.stringify({ ...reglages(), preset: e.choisie, autoLevel: e.mesuree })),
      } });
    expect(q.plafond()).toBe('moyen');
    expect(q.choisie()).toBe('auto');
    q.retenirLent('bas');
    q.choisir('performance');
    expect(reglages()).toMatchObject({ son: 1, autoLevel: 'bas', preset: 'performance' });
    expect(q.choisie()).toBe('performance');
    expect([...map.keys()]).toEqual(['frontiere.settings.v1']);
  });
});
