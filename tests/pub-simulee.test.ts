// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { simulee } from '../src/pub/adaptateurs/simulee';
import { initPub, pubSimuleeDemandee } from '../src/pub/pub';
import { aucune } from '../src/pub/adaptateurs/aucune';

afterEach(() => { vi.useRealTimers(); history.replaceState(null, '', '/'); });

describe('régie simulée', () => {
  it('pause : voile pendant la durée, debut appelé', async () => {
    vi.useFakeTimers();
    const a = simulee({ dureeMs: 1000, texte: () => 'PUB' });
    const debut = vi.fn();
    const p = a.pause(debut);
    expect(debut).toHaveBeenCalledTimes(1);
    const voile = document.querySelector('.orbite-pub-simulee');
    expect(voile?.textContent).toBe('PUB');
    await vi.advanceTimersByTimeAsync(999);
    expect(document.querySelector('.orbite-pub-simulee')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(document.querySelector('.orbite-pub-simulee')).toBeNull();
  });

  it('récompense accordée par défaut, réglable ; texte par défaut', async () => {
    vi.useFakeTimers();
    const p = simulee().recompense(() => {});
    expect(document.querySelector('.orbite-pub-simulee')?.textContent).toBe('Publicité simulée');
    await vi.advanceTimersByTimeAsync(1500);
    expect(await p).toBe(true);
    const q = simulee({ recompense: false, dureeMs: 10 }).recompense(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(await q).toBe(false);
    expect(simulee().nom).toBe('h5');
    expect(simulee({ imite: 'admob' }).nom).toBe('admob');
  });

  it('?pub= et ?plateforme= : développement seulement', () => {
    expect(pubSimuleeDemandee('https://x.fr/?pub=simulee', true)).toBe(true);
    expect(pubSimuleeDemandee('https://x.fr/?plateforme=simulee', true)).toBe(true);
    expect(pubSimuleeDemandee('https://x.fr/?pub=simulee', false)).toBe(false);
    expect(pubSimuleeDemandee('https://x.fr/?pub=poki', true)).toBe(false);
    expect(pubSimuleeDemandee('pas une url', true)).toBe(false);
  });

  it('initPub : la régie simulée remplace la fabrique en développement, jamais en production ni pour les enfants', async () => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/?pub=simulee');
    const fabrique = vi.fn(async () => aucune());
    const base = { jeu: 'j', surPause() {}, surReprise() {}, fabrique };
    const dev = await initPub({ ...base, profil: 'casual', env: { DEV: true } as Record<string, unknown> });
    expect(fabrique).not.toHaveBeenCalled();
    expect(dev.plateforme).toBe('h5');
    expect(dev.recompenseDispo()).toBe(true);
    const r = dev.recompense();
    await vi.advanceTimersByTimeAsync(1500);
    expect(await r).toBe(true);
    expect(dev.bilan().resultat).toBe('montree');
    const prod = await initPub({ ...base, profil: 'casual', env: { DEV: false } as Record<string, unknown> });
    expect(prod.plateforme).toBe('aucune');
    expect(fabrique).toHaveBeenCalledTimes(1);
    const enfants = await initPub({ ...base, profil: 'enfants', env: { DEV: true } as Record<string, unknown> });
    expect(enfants.plateforme).toBe('aucune');
  });
});
