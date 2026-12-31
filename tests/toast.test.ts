// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creerToast } from '../src/toast';

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('toast', () => {
  it('un seul élément, aria-live, durée', () => {
    vi.useFakeTimers();
    const toast = creerToast({ dureeMs: 1000 });
    expect(toast.element()).toBeNull();
    toast('Lien copié');
    toast('Hors ligne', 3000);
    const els = document.querySelectorAll('.toast');
    expect(els.length).toBe(1);
    const e = els[0]!;
    expect(e.textContent).toBe('Hors ligne');
    expect(e.getAttribute('aria-live')).toBe('polite');
    expect(e.getAttribute('role')).toBe('status');
    expect(e.classList.contains('vu')).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(e.classList.contains('vu')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(e.classList.contains('vu')).toBe(false);
  });

  it('élément existant, classes, fermeture au toucher', () => {
    const ex = document.createElement('p');
    ex.id = 'toast';
    document.body.appendChild(ex);
    const toast = creerToast({ element: () => document.getElementById('toast'), classeVisible: 'ouvert' });
    toast('a');
    expect(ex.classList.contains('ouvert')).toBe(true);
    ex.click();
    expect(ex.classList.contains('ouvert')).toBe(false);
  });

  it('parent donné, et recréé s\'il a été retiré', () => {
    const app = document.createElement('div');
    document.body.appendChild(app);
    const toast = creerToast({ parent: app, classe: 'msg' });
    toast('a');
    expect(app.querySelector('.msg')).not.toBeNull();
    app.innerHTML = '';
    toast('b');
    expect(app.querySelector('.msg')!.textContent).toBe('b');
  });
});
