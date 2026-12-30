// Remontées de Frontière sur la 0.7.2 : choix manuels hors paliers, moyenne, remontée stricte, longue image.
import { describe, expect, it, vi } from 'vitest';
import { creerQualite, type Sonde } from '../src/qualite';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const PALIERS = ['moyen', 'eleve', 'ultra'] as const;
type P = (typeof PALIERS)[number];
const SONDE: Sonde = { niveau: 'riche', gpu: 'x', raisons: [], ombres: true };
const ls = () => { const m = new Map<string, string>(); return creerStockage(() => fauxStorage(m)); };

describe('qualité 0.7.3 (Frontière)', () => {
  it('choixManuels : performance rendu tel quel, la mesure s\'arrête', () => {
    const q = creerQualite<P, 'performance'>({ prefixe: 'f', paliers: PALIERS, choixManuels: ['performance'], stockage: ls(), recherche: () => '' });
    q.choisir('performance');
    expect(q.choisie()).toBe('performance');
    expect(q.effective(SONDE)).toBe('performance');
    const lent = vi.fn();
    const m = q.mesure(lent, () => 'ultra');
    for (let i = 0; i < 400; i++) m.image(100);
    expect(lent).not.toHaveBeenCalled();
    expect(m.fps()).toBeNull();
    q.choisir('auto');
    expect(q.effective(SONDE)).toBe('ultra');
    const essai = creerQualite<P, 'performance'>({ prefixe: 'f', paliers: PALIERS, choixManuels: ['performance'], stockage: ls(), recherche: () => '?qualite=performance' });
    expect(essai.effective(SONDE)).toBe('performance');
    expect(() => creerQualite<P, 'ultra'>({ prefixe: 'f', paliers: PALIERS, choixManuels: ['ultra'] })).toThrow();
  });

  it('calcul moyenne : des saccades régulières font descendre, pas avec la médiane', () => {
    // 9 images à 16 ms puis une à 200 ms : médiane ~62 i/s, moyenne ~29 i/s
    const rythme = (m: { image(d: number): void }, ms: number) => { for (let e = 0; e < ms;) for (const d of [16, 16, 16, 16, 16, 16, 16, 16, 16, 200]) { m.image(d); e += d; } };
    for (const [calcul, attendu] of [['mediane', 0], ['moyenne', 1]] as const) {
      const q = creerQualite<P>({ prefixe: 'f', paliers: PALIERS, stockage: ls(), recherche: () => '', baisse: { fpsMax: 48, dureeMs: 3000 } });
      const lent = vi.fn();
      rythme(q.mesure(lent, () => 'ultra', { fenetreMs: 1000, calcul }), 4500);
      expect(lent).toHaveBeenCalledTimes(attendu);
    }
  });

  it('remontee.strict : 58 i/s ne remonte pas, au-dessus oui', () => {
    for (const [fps, attendu] of [[58, 0], [60, 1]] as const) {
      const q = creerQualite<P>({ prefixe: 'f', paliers: PALIERS, stockage: ls(), recherche: () => '', remontee: { fpsMin: 58, dureeMs: 3000, strict: true } });
      q.retenirLent('eleve');
      const haut = vi.fn();
      const m = q.mesure(() => {}, () => 'eleve', { fenetreMs: 1000, calcul: 'moyenne', surRemontee: haut });
      q.effective(SONDE);
      for (let i = 0; i < fps * 5; i++) m.image(1000 / fps);
      expect(haut).toHaveBeenCalledTimes(attendu);
    }
  });

  it('longueImage remettreAZero : une image de plus de 250 ms efface les fenêtres lentes', () => {
    for (const [longueImage, attendu] of [['ignorer', 1], ['remettreAZero', 0]] as const) {
      const q = creerQualite<P>({ prefixe: 'f', paliers: PALIERS, stockage: ls(), recherche: () => '', baisse: { fpsMax: 48, dureeMs: 3000 } });
      const lent = vi.fn();
      const m = q.mesure(lent, () => 'ultra', { fenetreMs: 1000, longueImage });
      for (let i = 0; i < 40 * 2.5; i++) m.image(25);
      m.image(400);
      for (let i = 0; i < 40 * 1.5; i++) m.image(25);
      expect(lent).toHaveBeenCalledTimes(attendu);
    }
  });
});
