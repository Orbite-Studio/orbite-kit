import { afterEach, describe, expect, it, vi } from 'vitest';
import { creerStockage, store } from '../src/stockage';
import { fauxStorage } from './faux';

afterEach(() => vi.unstubAllGlobals());

describe('stockage', () => {
  it('lit, écrit, efface, lit du JSON', () => {
    const f = fauxStorage();
    const s = creerStockage(() => f);
    expect(s.set('a', '1')).toBe(true);
    expect(s.get('a')).toBe('1');
    expect(s.json('a', 0)).toBe(1);
    expect(s.ecrireJson('b', { x: 2 })).toBe(true);
    expect(s.json('b', null)).toEqual({ x: 2 });
    s.remove('a');
    expect(s.get('a')).toBeNull();
    expect(s.json('a', 'secours')).toBe('secours');
  });

  it('JSON illisible : la valeur de secours', () => {
    const f = fauxStorage(new Map([['k', '{pas du json']]));
    expect(creerStockage(() => f).json('k', 42)).toBe(42);
  });

  it('stockage absent ou qui lève (navigation privée, iframe) : le jeu continue sans rien garder', () => {
    const absent = creerStockage(() => null);
    expect(absent.set('a', '1')).toBe(false);
    expect(absent.get('a')).toBeNull();
    const leve = creerStockage(() => { throw new DOMException('refusé', 'SecurityError'); });
    expect(leve.set('a', '1')).toBe(false);
    expect(leve.get('a')).toBeNull();
    expect(() => leve.remove('a')).not.toThrow();
    expect(leve.plein).toBe(false);
  });

  it('stockage plein : set renvoie faux et plein passe à vrai, puis revient à faux', () => {
    const f = fauxStorage();
    let plein = true;
    const s = creerStockage(() => ({ ...f, setItem: (k: string, v: string) => { if (plein) throw new DOMException('plein', 'QuotaExceededError'); f.setItem(k, v); } }));
    expect(s.set('a', '1')).toBe(false);
    expect(s.plein).toBe(true);
    plein = false;
    expect(s.set('a', '1')).toBe(true);
    expect(s.plein).toBe(false);
  });

  it('valeur impossible à mettre en JSON : refusée sans lever', () => {
    const s = creerStockage(() => fauxStorage());
    const boucle: Record<string, unknown> = {};
    boucle.moi = boucle;
    expect(s.ecrireJson('k', boucle)).toBe(false);
  });

  it('store relit localStorage à chaque appel (un test peut le remplacer)', () => {
    expect(store.get('x')).toBeNull(); // pas de localStorage sous Node
    vi.stubGlobal('localStorage', fauxStorage(new Map([['x', 'un']])));
    expect(store.get('x')).toBe('un');
    vi.stubGlobal('localStorage', fauxStorage(new Map([['x', 'deux']])));
    expect(store.get('x')).toBe('deux');
  });
});
