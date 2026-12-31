import { describe, expect, it, vi } from 'vitest';
import { creerReglages, entre, parmi } from '../src/reglages';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const defauts = { sons: true, volume: 0.8, theme: 'dark' as 'dark' | 'light', volumes: { sfx: 0.5 } };
const faire = (m = new Map<string, string>()) => {
  const f = fauxStorage(m);
  return { m, r: creerReglages({ cle: 'j.reglages', defauts, valider: { volume: entre(0, 1), theme: parmi('dark', 'light') }, stockage: creerStockage(() => f) }) };
};

describe('reglages', () => {
  it('défauts, lecture, valeurs invalides ou inconnues ignorées', () => {
    const { r } = faire(new Map([['j.reglages', JSON.stringify({ sons: 'oui', volume: 3, theme: 'light', vieux: 1 })]]));
    expect(r.lire()).toEqual({ sons: true, volume: 0.8, theme: 'light', volumes: { sfx: 0.5 } });
    expect(r.valeur('theme')).toBe('light');
  });

  it('stockage illisible : défauts', () => {
    const { r } = faire(new Map([['j.reglages', '{abîmé']]));
    expect(r.lire()).toEqual(defauts);
  });

  it('écrit, prévient, refuse l\'invalide', () => {
    const { m, r } = faire();
    const f = vi.fn();
    const fin = r.surChangement(f);
    expect(r.ecrire('sons', false)).toBe(true);
    expect(JSON.parse(m.get('j.reglages')!)).toMatchObject({ sons: false });
    expect(f).toHaveBeenCalledWith(expect.objectContaining({ sons: false }), ['sons']);
    expect(r.ecrire('volume', 7)).toBe(false);
    expect(r.ecrire({ sons: false, volume: 0.2 })).toBe(true);
    expect(f).toHaveBeenLastCalledWith(expect.anything(), ['volume']);
    expect(r.ecrire('sons', false)).toBe(false);
    fin();
    r.ecrire('sons', true);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('réinitialise, n\'expose pas l\'état interne', () => {
    const { r } = faire();
    r.ecrire({ sons: false, theme: 'light' });
    r.lire().volumes.sfx = 9;
    r.reinitialiser('sons');
    expect(r.lire()).toMatchObject({ sons: true, theme: 'light' });
    r.reinitialiser();
    expect(r.lire()).toEqual(defauts);
    expect(defauts.volumes.sfx).toBe(0.5);
  });

  it('stockage refusé : vaut pour la session', () => {
    const r = creerReglages({ cle: 'k', defauts, stockage: creerStockage(() => null) });
    r.ecrire('sons', false);
    expect(r.valeur('sons')).toBe(false);
  });

  it('état du jeu (clés déjà en place)', () => {
    const etat: Record<string, string> = { 'c.sons': '0' };
    const r = creerReglages({
      cle: '', defauts: { sons: true, musique: true },
      etatJeu: {
        lire: () => ({ sons: etat['c.sons'] !== '0', musique: etat['c.musique'] !== '0' }),
        ecrire: (v) => { etat['c.sons'] = v.sons ? '1' : '0'; etat['c.musique'] = v.musique ? '1' : '0'; },
      },
    });
    expect(r.lire()).toEqual({ sons: false, musique: true });
    r.ecrire('musique', false);
    expect(etat['c.musique']).toBe('0');
    etat['c.sons'] = '1';
    expect(r.recharger().sons).toBe(true);
  });
});
