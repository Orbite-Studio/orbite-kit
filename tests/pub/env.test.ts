import { describe, expect, it } from 'vitest';
import { initPub } from '../../src/pub/pub';
import { aucune } from '../../src/pub/adaptateurs/aucune';

describe('pub installée en paquet', () => {
  it('lit VITE_PLATEFORME dans env passé par le jeu (import.meta.env)', async () => {
    const vues: string[] = [];
    const pub = await initPub({ jeu: 'jeu', profil: 'casual', surPause() {}, surReprise() {}, env: { VITE_PLATEFORME: 'crazygames' },
      fabrique: async (p) => { vues.push(p); return aucune(); } });
    expect(pub.plateforme).toBe('aucune'); // nom de l'adaptateur rendu par la fabrique
    expect(vues).toEqual(['crazygames']);
  });
});

describe('pub : type et développement', () => {
  it('Adaptateur exporté ; ?plateforme= pris en compte sous vitest sans passer dev', async () => {
    const m = await import('../../src/pub/pub');
    const a: import('../../src/pub/pub').Adaptateur = aucune();
    expect(a.nom).toBe('aucune');
    expect(m.detecterPlateforme('https://jeu.example/?plateforme=poki', undefined)).toBe('poki');
  });
});
