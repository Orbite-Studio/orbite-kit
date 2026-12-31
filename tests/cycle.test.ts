// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ecouterRetour, surArrierePlan, type PluginAppRetour } from '../src/cycle';

type Ecouteur = (d?: unknown) => void;
function fauxApp() {
  const ecouteurs: Record<string, Ecouteur[]> = {};
  const retires: string[] = [];
  const app = {
    minimizeApp: vi.fn(async () => {}),
    exitApp: vi.fn(async () => {}),
    addListener: vi.fn(async (e: string, f: Ecouteur) => {
      (ecouteurs[e] ??= []).push(f);
      return { remove: async () => { retires.push(e); ecouteurs[e] = (ecouteurs[e] ?? []).filter((g) => g !== f); } };
    }),
  };
  const emettre = (e: string, d?: unknown) => { for (const f of ecouteurs[e] ?? []) f(d); };
  return { app: app as unknown as PluginAppRetour & typeof app, emettre, retires, ecouteurs };
}
const attendre = () => new Promise((r) => setTimeout(r, 0));
const cacher = (h: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  document.dispatchEvent(new Event('visibilitychange'));
};
afterEach(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); });

describe('ecouterRetour', () => {
  it('ferme la dernière couche, puis la racine, puis met en arrière-plan', async () => {
    const f = fauxApp();
    const r = ecouterRetour({ charger: () => f.app, disponible: () => true });
    await attendre();
    const fermes: string[] = [];
    r.empiler(() => fermes.push('menu'));
    const retirerDialogue = r.empiler(() => fermes.push('dialogue'));
    const retirerAutre = r.empiler(() => fermes.push('autre'));
    retirerAutre();
    expect(r.profondeur).toBe(2);
    f.emettre('backButton', { canGoBack: false });
    expect(fermes).toEqual(['dialogue']);
    retirerDialogue(); // déjà retirée : sans effet
    f.emettre('backButton', { canGoBack: false });
    expect(fermes).toEqual(['dialogue', 'menu']);
    let demandes = 0;
    const retirerRacine = r.surRacine(() => { demandes++; return demandes === 1; });
    f.emettre('backButton', { canGoBack: false });
    expect(f.app.minimizeApp).not.toHaveBeenCalled();
    f.emettre('backButton', { canGoBack: false });
    expect(f.app.minimizeApp).toHaveBeenCalledTimes(1);
    retirerRacine();
    f.emettre('backButton', { canGoBack: false });
    expect(demandes).toBe(2);
    expect(f.app.minimizeApp).toHaveBeenCalledTimes(2);
    expect(f.app.exitApp).not.toHaveBeenCalled();
  });

  it('une couche ou une racine fautive ne bloque pas ; exitApp sans minimizeApp', async () => {
    const f = fauxApp();
    const app = { addListener: f.app.addListener, exitApp: f.app.exitApp } as unknown as PluginAppRetour;
    const r = ecouterRetour({ charger: async () => app, disponible: () => true });
    await attendre();
    r.empiler(() => { throw new Error('x'); });
    f.emettre('backButton', { canGoBack: false });
    expect(r.profondeur).toBe(0);
    r.surRacine(() => { throw new Error('y'); });
    f.emettre('backButton', { canGoBack: false });
    expect(f.app.exitApp).toHaveBeenCalledTimes(1);
  });

  it('arreter retire l\'écoute, même pendant le chargement', async () => {
    const f = fauxApp();
    const r = ecouterRetour({ charger: () => f.app, disponible: () => true });
    r.arreter();
    await attendre();
    expect(f.ecouteurs.backButton ?? []).toHaveLength(0);
    const r2 = ecouterRetour({ charger: () => f.app, disponible: () => true });
    await attendre();
    r2.arreter();
    await attendre();
    expect(f.retires).toEqual(['backButton']);
  });

  it('plugin absent : rien ne lève', async () => {
    const r = ecouterRetour({ charger: async () => { throw new Error('absent'); }, disponible: () => true });
    await attendre();
    expect(() => r.retour()).not.toThrow();
  });

  it('web : plugin jamais chargé ; Échap avec clavier', () => {
    const charger = vi.fn();
    const r = ecouterRetour({ charger, disponible: () => false, clavier: true });
    const fermer = vi.fn();
    r.empiler(fermer);
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(fermer).toHaveBeenCalledTimes(1);
    const racine = vi.fn(() => true);
    r.surRacine(racine);
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(racine).toHaveBeenCalledTimes(1);
    r.arreter();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(racine).toHaveBeenCalledTimes(1);
    expect(charger).not.toHaveBeenCalled();
  });

  it('historique : revient en arrière si la WebView le peut', async () => {
    const f = fauxApp();
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    ecouterRetour({ charger: () => f.app, disponible: () => true, historique: true });
    await attendre();
    f.emettre('backButton', { canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);
    expect(f.app.minimizeApp).not.toHaveBeenCalled();
    back.mockRestore();
  });
});

describe('surArrierePlan', () => {
  it('jeu lancé caché : son premier affichage n\'appelle pas revenir', () => {
    cacher(true);
    const quitter = vi.fn(), revenir = vi.fn();
    const stop = surArrierePlan({ quitter, revenir });
    cacher(false);
    expect(revenir).not.toHaveBeenCalled();
    cacher(true);
    cacher(false);
    expect(quitter).toHaveBeenCalledTimes(1);
    expect(revenir).toHaveBeenCalledTimes(1);
    stop();
  });
  it('web : visibilitychange et pagehide dédupliqués', () => {
    const quitter = vi.fn(), revenir = vi.fn();
    const stop = surArrierePlan({ quitter, revenir });
    cacher(true);
    dispatchEvent(new Event('pagehide'));
    expect(quitter).toHaveBeenCalledTimes(1);
    expect(quitter).toHaveBeenCalledWith('visibilite');
    cacher(false);
    dispatchEvent(new Event('pageshow'));
    expect(revenir).toHaveBeenCalledTimes(1);
    dispatchEvent(new Event('pagehide'));
    expect(quitter).toHaveBeenCalledTimes(2);
    expect(quitter).toHaveBeenLastCalledWith('page');
    stop();
    cacher(false); cacher(true);
    expect(quitter).toHaveBeenCalledTimes(2);
  });

  it('app : appStateChange, pause, resume avec les événements de la page, sans doublon', async () => {
    const f = fauxApp();
    const quitter = vi.fn(), revenir = vi.fn();
    const stop = surArrierePlan({ quitter, revenir, charger: () => f.app, disponible: () => true });
    await attendre();
    f.emettre('pause');
    f.emettre('appStateChange', { isActive: false });
    cacher(true);
    expect(quitter).toHaveBeenCalledTimes(1);
    expect(quitter).toHaveBeenCalledWith('app');
    f.emettre('resume');
    f.emettre('appStateChange', { isActive: true });
    cacher(false);
    expect(revenir).toHaveBeenCalledTimes(1);
    stop();
    await attendre();
    expect(f.retires.sort()).toEqual(['appStateChange', 'pause', 'resume']);
  });

  it('un quitter fautif ne casse pas l\'écoute ; plugin absent : page seulement', async () => {
    let n = 0;
    const stop = surArrierePlan({ quitter: () => { n++; throw new Error('x'); }, charger: async () => { throw new Error('absent'); }, disponible: () => true });
    await attendre();
    cacher(true); cacher(false); cacher(true);
    expect(n).toBe(2);
    stop();
  });
});

describe('ecouterRetour navigateur (TWA : Orbitum)', () => {
  // faux historique : pile d'entrées, back() émet popstate de façon synchrone
  function fausseFenetre() {
    let entrees = 1;
    const ec = new Set<() => void>();
    const fen = {
      quitte: false,
      get entrees() { return entrees; },
      history: {
        pushState: () => { entrees++; },
        back: () => { if (entrees <= 1) { fen.quitte = true; return; } entrees--; for (const f of [...ec]) f(); },
      },
      addEventListener: (_t: string, f: () => void) => { ec.add(f); },
      removeEventListener: (_t: string, f: () => void) => { ec.delete(f); },
    };
    return fen;
  }
  it('ferme la couche du dessus, garde la racine si surRacine traite, sinon quitte', () => {
    const fen = fausseFenetre();
    const r = ecouterRetour({ charger: () => null as never, disponible: () => false, navigateur: true, fenetre: fen as never });
    expect(fen.entrees).toBe(2);
    const fermer = vi.fn();
    r.empiler(fermer);
    expect(fen.entrees).toBe(3);
    fen.history.back();
    expect(fermer).toHaveBeenCalledTimes(1);
    expect(r.profondeur).toBe(0);
    let garder = true;
    r.surRacine(() => garder);
    fen.history.back();
    expect(fen.entrees).toBe(2);
    expect(fen.quitte).toBe(false);
    garder = false;
    fen.history.back();
    expect(fen.quitte).toBe(true);
    r.arreter();
  });
  it('couche fermée par le jeu : son entrée est retirée sans rien fermer', () => {
    const fen = fausseFenetre();
    const r = ecouterRetour({ charger: () => null as never, disponible: () => false, navigateur: true, fenetre: fen as never });
    const a = vi.fn(); const b = vi.fn();
    r.empiler(a);
    const retirerB = r.empiler(b);
    retirerB();
    expect(b).not.toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
    expect(fen.entrees).toBe(3);
    r.retour();
    expect(a).toHaveBeenCalledTimes(1);
    r.arreter();
  });
});
