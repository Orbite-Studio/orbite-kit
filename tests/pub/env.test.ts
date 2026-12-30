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
