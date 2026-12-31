// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bulle, creerTuto } from '../src/tuto';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('tuto', () => {
  it('vu, marquer, aMontrer une seule fois, oublier', () => {
    const f = fauxStorage();
    const t = creerTuto({ cle: 'j.vus', stockage: creerStockage(() => f) });
    expect(t.vu('aide')).toBe(false);
    expect(t.aMontrer('aide')).toBe(true);
    expect(t.aMontrer('aide')).toBe(false);
    t.marquer('bonus'); t.marquer('bonus');
    expect(t.vus()).toEqual(['aide', 'bonus']);
    expect(f.m.get('j.vus')).toBe('["aide","bonus"]');
    t.oublier('aide');
    expect(t.vus()).toEqual(['bonus']);
    t.oublier();
    expect(t.vus()).toEqual([]);
  });

  it('liste abîmée ignorée ; état du jeu', () => {
    const f = fauxStorage(new Map([['k', '{"x":1}']]));
    expect(creerTuto({ cle: 'k', stockage: creerStockage(() => f) }).vus()).toEqual([]);
    const profil = { vus: ['rappel', 3 as unknown as string] };
    const t = creerTuto({ cle: '', etatJeu: { lire: () => profil.vus, ecrire: (v) => { profil.vus = v; } } });
    expect(t.vu('rappel')).toBe(true);
    t.marquer('regle');
    expect(profil.vus).toEqual(['rappel', 'regle']);
  });

  it('bulle : texte, position, fermeture au toucher et au délai', () => {
    vi.useFakeTimers();
    const cible = document.createElement('button');
    document.body.appendChild(cible);
    cible.getBoundingClientRect = () => ({ left: 100, top: 500, width: 40, height: 40, right: 140, bottom: 540, x: 100, y: 500, toJSON: () => ({}) });
    const fin = vi.fn();
    bulle(cible, { titre: 'Aide', texte: '<b>x</b>', surFermeture: fin, fenetre: { innerWidth: 400, innerHeight: 800 } });
    const b = document.querySelector<HTMLElement>('.bulle-tuto')!;
    expect(b.querySelector('strong')!.textContent).toBe('Aide');
    expect(b.querySelector('span')!.textContent).toBe('<b>x</b>');
    expect(b.classList.contains('dessus')).toBe(true);
    expect(b.style.left).toBe('12px');
    expect(cible.classList.contains('cible-tuto')).toBe(true);
    document.dispatchEvent(new Event('pointerdown'));
    expect(fin).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    document.dispatchEvent(new Event('pointerdown'));
    expect(fin).toHaveBeenCalledTimes(1);
    expect(cible.classList.contains('cible-tuto')).toBe(false);
    vi.advanceTimersByTime(300);
    expect(document.querySelector('.bulle-tuto')).toBeNull();

    const fermer = bulle(cible, { texte: 'a', dureeMs: 1000, surFermeture: fin });
    bulle(cible, { texte: 'b', dureeMs: 0, fermerAuToucher: false });
    expect(document.querySelectorAll('.bulle-tuto').length).toBe(1);
    // la bulle remplacée est close pour de bon : ni surFermeture tardif, ni cible retirée à la nouvelle
    vi.advanceTimersByTime(1000);
    expect(fin).toHaveBeenCalledTimes(1);
    expect(cible.classList.contains('cible-tuto')).toBe(true);
    fermer();
    expect(fin).toHaveBeenCalledTimes(1);
  });

  it('bulle : cible défilée hors de l\'écran, la bulle reste visible', () => {
    const cible = document.createElement('div');
    document.body.appendChild(cible);
    for (const [top, bottom] of [[-260, -200], [2000, 2060]]) {
      cible.getBoundingClientRect = () => ({ top, bottom, left: 10, right: 50, width: 40, height: 60, x: 10, y: top, toJSON() {} }) as DOMRect;
      bulle(cible, { texte: 'x', dureeMs: 0, fermerAuToucher: false, fenetre: { innerWidth: 400, innerHeight: 800 } });
      const y = parseFloat((document.querySelector('.bulle-tuto') as HTMLElement).style.top);
      expect(y).toBeGreaterThanOrEqual(8);
      expect(y).toBeLessThanOrEqual(800);
    }
  });
});

describe('bulle sur un point (Tuileau)', () => {
  it('point du canvas : même placement qu\'un élément de 40 px centré dessus, sans classe cible', () => {
    const f = { innerWidth: 400, innerHeight: 800 };
    const el = document.createElement('div');
    document.body.appendChild(el);
    el.getBoundingClientRect = () => ({ left: 100, top: 500, width: 40, height: 40, right: 140, bottom: 540, x: 100, y: 500, toJSON: () => ({}) });
    const fermerA = bulle(el, { titre: 'A', texte: 'a', fenetre: f });
    const a = document.querySelector<HTMLElement>('.bulle-tuto')!;
    const pos = [a.style.left, a.style.top, a.className];
    fermerA();
    const fermerB = bulle({ x: 120, y: 520 }, { titre: 'B', texte: 'b', fenetre: f });
    const b = document.querySelector<HTMLElement>('.bulle-tuto:not(.part)')!;
    expect([b.style.left, b.style.top, b.className]).toEqual(pos);
    expect(document.querySelector('.cible-tuto')).toBeNull();
    fermerB();
  });
});
