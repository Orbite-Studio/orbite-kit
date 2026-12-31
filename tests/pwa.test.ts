import { describe, expect, it, vi } from 'vitest';
import { creerInstallation, enregistrerServiceWorker, estIos, type FenetrePwa } from '../src/pwa';

const fauxEvenements = () => {
  const ec = new Map<string, Set<(e: Event) => void>>();
  return {
    addEventListener: (t: string, f: (e: Event) => void) => { if (!ec.has(t)) ec.set(t, new Set()); ec.get(t)!.add(f); },
    removeEventListener: (t: string, f: (e: Event) => void) => { ec.get(t)?.delete(f); },
    emettre: (t: string, e: Event = new Event(t)) => ec.get(t)?.forEach((f) => f(e)),
    nombre: (t: string) => ec.get(t)?.size ?? 0,
  };
};

const fausseFenetre = (o: { hote?: string; standalone?: boolean } = {}) => {
  const ev = fauxEvenements();
  const reload = vi.fn();
  const f = { ...ev, reload, location: { hostname: o.hote ?? 'jeu.orbitestudio.com', reload },
    matchMedia: (q: string) => ({ matches: !!o.standalone && q.includes('standalone') }) };
  return f as typeof f & FenetrePwa;
};

const fauxSw = (controle = true) => {
  const ev = fauxEvenements();
  const reg = { update: vi.fn().mockResolvedValue(undefined) };
  const sw = { ...ev, controller: controle ? {} : null, register: vi.fn().mockResolvedValue(reg) };
  return { sw, reg };
};

const fauxDoc = (etat = 'complete') => {
  const ev = fauxEvenements();
  return { ...ev, readyState: etat, visibilityState: 'visible' };
};

describe('service worker', () => {
  it('enregistre après le chargement, vérifie au retour', async () => {
    const fen = fausseFenetre(); const { sw, reg } = fauxSw(); const doc = fauxDoc('loading');
    const p = enregistrerServiceWorker({ fenetre: fen, navigator: { serviceWorker: sw as unknown as ServiceWorkerContainer }, document: doc, natif: () => false });
    await Promise.resolve();
    expect(sw.register).not.toHaveBeenCalled();
    fen.emettre('load');
    expect(await p).toBe(reg);
    expect(sw.register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
    doc.emettre('visibilitychange');
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('attendreChargement: false : enregistre tout de suite (Frontière)', async () => {
    const fen = fausseFenetre(); const { sw, reg } = fauxSw(); const doc = fauxDoc('loading');
    expect(await enregistrerServiceWorker({ fenetre: fen, navigator: { serviceWorker: sw as unknown as ServiceWorkerContainer }, document: doc, natif: () => false, attendreChargement: false })).toBe(reg);
    expect(sw.register).toHaveBeenCalled();
  });

  it('mise à jour : rappel du jeu une fois, sinon rechargement ; rien à la première installation', async () => {
    const fen = fausseFenetre(); const doc = fauxDoc();
    const a = fauxSw(true); const surMiseAJour = vi.fn();
    await enregistrerServiceWorker({ fenetre: fen, navigator: { serviceWorker: a.sw as unknown as ServiceWorkerContainer }, document: doc, natif: () => false, surMiseAJour });
    a.sw.emettre('controllerchange'); a.sw.emettre('controllerchange');
    expect(surMiseAJour).toHaveBeenCalledTimes(1);
    const b = fauxSw(true);
    await enregistrerServiceWorker({ fenetre: fen, navigator: { serviceWorker: b.sw as unknown as ServiceWorkerContainer }, document: doc, natif: () => false });
    b.sw.emettre('controllerchange');
    expect(fen.reload).toHaveBeenCalledTimes(1);
    const c = fauxSw(false);
    await enregistrerServiceWorker({ fenetre: fen, navigator: { serviceWorker: c.sw as unknown as ServiceWorkerContainer }, document: doc, natif: () => false, surMiseAJour });
    c.sw.emettre('controllerchange');
    expect(surMiseAJour).toHaveBeenCalledTimes(1);
  });

  it('rien en dev, dans l\'application, sans service worker, ou si l\'enregistrement échoue', async () => {
    const doc = fauxDoc();
    const { sw } = fauxSw();
    const nav = { serviceWorker: sw as unknown as ServiceWorkerContainer };
    expect(await enregistrerServiceWorker({ fenetre: fausseFenetre({ hote: 'localhost' }), navigator: nav, document: doc, natif: () => false })).toBeNull();
    expect(await enregistrerServiceWorker({ fenetre: fausseFenetre(), navigator: nav, document: doc, natif: () => false, actif: false })).toBeNull();
    expect(await enregistrerServiceWorker({ fenetre: fausseFenetre(), navigator: nav, document: doc, natif: () => true })).toBeNull();
    expect(sw.register).not.toHaveBeenCalled();
    expect(await enregistrerServiceWorker({ fenetre: fausseFenetre(), navigator: {}, document: doc })).toBeNull();
    sw.register.mockRejectedValueOnce(new Error('refus'));
    expect(await enregistrerServiceWorker({ fenetre: fausseFenetre(), navigator: nav, document: doc, natif: () => false })).toBeNull();
  });
});

const invite = (outcome: 'accepted' | 'dismissed') => Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
  prompt: vi.fn().mockResolvedValue(undefined), userChoice: Promise.resolve({ outcome }),
});

describe('installation', () => {
  it('capte l\'invite, installe une fois, prévient', async () => {
    const fen = fausseFenetre();
    const i = creerInstallation({ fenetre: fen, navigator: { userAgent: 'Android' }, dansAppli: () => false });
    const f = vi.fn();
    i.surChangement(f);
    expect(i.peutInstaller()).toBe(false);
    expect(await i.installer()).toBe('indisponible');
    const e = invite('accepted');
    fen.emettre('beforeinstallprompt', e);
    expect(e.defaultPrevented).toBe(true);
    expect(i.peutInstaller()).toBe(true);
    expect(await i.installer()).toBe('acceptee');
    expect(e.prompt).toHaveBeenCalled();
    expect(i.peutInstaller()).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
    fen.emettre('beforeinstallprompt', invite('dismissed'));
    expect(await i.installer()).toBe('refusee');
    fen.emettre('beforeinstallprompt', invite('accepted'));
    fen.emettre('appinstalled');
    expect(i.peutInstaller()).toBe(false);
  });

  it('rien à proposer installée, dans l\'application ; aide iOS', () => {
    const fen = fausseFenetre({ standalone: true });
    const i = creerInstallation({ fenetre: fen, navigator: { userAgent: 'iPhone' }, dansAppli: () => false });
    fen.emettre('beforeinstallprompt', invite('accepted'));
    expect(i.installee()).toBe(true);
    expect(i.peutInstaller()).toBe(false);
    expect(i.aideIos()).toBe(false);
    const twa = creerInstallation({ fenetre: fausseFenetre(), navigator: { userAgent: 'iPhone' }, dansAppli: () => true });
    expect(twa.installee()).toBe(true);
    const web = creerInstallation({ fenetre: fausseFenetre(), navigator: { userAgent: 'iPhone' }, dansAppli: () => false });
    expect(web.aideIos()).toBe(true);
    expect(estIos({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(estIos({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
  });

  it('appli installée, arrêt', async () => {
    const fen = fausseFenetre();
    const i = creerInstallation({ fenetre: fen, navigator: { getInstalledRelatedApps: () => Promise.resolve([{}]) }, dansAppli: () => false });
    expect(await i.appliInstallee()).toBe(true);
    expect(await creerInstallation({ fenetre: fen, navigator: {}, dansAppli: () => false }).appliInstallee()).toBe(false);
    const avant = fen.nombre('beforeinstallprompt');
    i.arreter();
    expect(fen.nombre('beforeinstallprompt')).toBe(avant - 1);
  });
});
