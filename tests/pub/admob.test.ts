// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { admob, ADMOB_TEST, EVT, type PluginAdMob } from '../../src/pub/adaptateurs/admob';
import { initPub, detecterPlateforme } from '../../src/pub/pub';

type Rappel = (info?: unknown) => void;

/** Faux plugin AdMob : simule le SDK natif, événements compris. */
function fauxPlugin(o: { consentement?: 'REQUIRED' | 'NOT_REQUIRED'; refus?: boolean; echecChargement?: boolean; recompenseVue?: boolean; confidentialite?: boolean } = {}) {
  const ecouteurs = new Map<string, Set<Rappel>>();
  const appels: string[] = [];
  const emettre = (e: string) => [...(ecouteurs.get(e) ?? [])].forEach(f => f());
  const plugin: PluginAdMob = {
    initialize: async opts => { appels.push(`initialize:${opts?.initializeForTesting}`); },
    requestConsentInfo: async () => { appels.push('consentInfo'); return { status: o.consentement ?? 'NOT_REQUIRED', isConsentFormAvailable: true, canRequestAds: o.consentement !== 'REQUIRED' }; },
    showConsentForm: async () => { appels.push('consentForm'); return { status: 'OBTAINED', canRequestAds: !o.refus, privacyOptionsRequirementStatus: o.confidentialite ? 'REQUIRED' : 'NOT_REQUIRED' }; },
    showPrivacyOptionsForm: async () => { appels.push('privacy'); },
    prepareInterstitial: async a => { appels.push(`prepInter:${a.adId}`); if (o.echecChargement) throw new Error('no fill'); },
    showInterstitial: async () => { appels.push('showInter'); emettre(EVT.interShow); setTimeout(() => emettre(EVT.interFinie), 5); },
    prepareRewardVideoAd: async a => { appels.push(`prepRec:${a.adId}`); if (o.echecChargement) throw new Error('no fill'); },
    showRewardVideoAd: async () => {
      appels.push('showRec'); emettre(EVT.recShow);
      if (o.recompenseVue ?? true) emettre(EVT.recGagnee);
      setTimeout(() => emettre(EVT.recFinie), 5);
      return { type: 'coins', amount: 1 };
    },
    addListener: (e, f) => {
      if (!ecouteurs.has(e)) ecouteurs.set(e, new Set());
      ecouteurs.get(e)!.add(f);
      return { remove: () => { ecouteurs.get(e)!.delete(f); } };
    },
  };
  return { plugin, appels, nbEcouteurs: () => [...ecouteurs.values()].reduce((n, s) => n + s.size, 0) };
}

afterEach(() => { delete (window as { Capacitor?: unknown }).Capacitor; });

describe('adaptateur AdMob', () => {
  it('consentement UMP avant toute pub, puis initialisation en mode test', async () => {
    const f = fauxPlugin({ consentement: 'REQUIRED' });
    const ad = admob({ plugin: f.plugin });
    await ad.init();
    expect(f.appels.slice(0, 3)).toEqual(['consentInfo', 'consentForm', 'initialize:true']);
    expect(f.appels).toContain(`prepInter:${ADMOB_TEST.interstitiel}`);
    expect(f.appels).toContain(`prepRec:${ADMOB_TEST.recompense}`);
  });

  it('pas de formulaire hors Europe', async () => {
    const f = fauxPlugin();
    await admob({ plugin: f.plugin }).init();
    expect(f.appels).not.toContain('consentForm');
  });

  it('si Google refuse les pubs après consentement, init échoue (le jeu passe sans pub)', async () => {
    const f = fauxPlugin({ consentement: 'REQUIRED', refus: true });
    await expect(admob({ plugin: f.plugin }).init()).rejects.toThrow(/consentement/);
    expect(f.appels).not.toContain('initialize:true');
  });
  it('canRequestAds absent : repli sur le statut (UNKNOWN ou REQUIRED refusés, OBTAINED et NOT_REQUIRED acceptés)', async () => {
    for (const [status, ok] of [['UNKNOWN', false], ['REQUIRED', false], ['OBTAINED', true], ['NOT_REQUIRED', true]] as const) {
      const f = fauxPlugin();
      f.plugin.requestConsentInfo = async () => ({ status, isConsentFormAvailable: false });
      const init = admob({ plugin: f.plugin }).init();
      if (ok) await expect(init).resolves.toBeUndefined();
      else await expect(init).rejects.toThrow(/consentement/);
    }
  });

  it('vrais identifiants : plus de mode test', async () => {
    const f = fauxPlugin();
    await admob({ plugin: f.plugin, interstitiel: 'ca-app-pub-1/2', recompense: 'ca-app-pub-1/3' }).init();
    expect(f.appels).toContain('initialize:false');
  });

  it('interstitielle : debut au démarrage réel, résolue à la fermeture, rechargée ensuite, écouteurs retirés', async () => {
    const f = fauxPlugin();
    const ad = admob({ plugin: f.plugin });
    await ad.init();
    const debut = vi.fn();
    await ad.pause(debut);
    expect(debut).toHaveBeenCalledOnce();
    expect(f.appels.filter(a => a.startsWith('prepInter')).length).toBe(2);
    expect(f.nbEcouteurs()).toBe(0);
  });

  it('récompensée : vraie seulement sur l\'événement de récompense', async () => {
    const vue = fauxPlugin();
    const a1 = admob({ plugin: vue.plugin }); await a1.init();
    expect(await a1.recompense(() => {})).toBe(true);
    const fermee = fauxPlugin({ recompenseVue: false });
    const a2 = admob({ plugin: fermee.plugin }); await a2.init();
    expect(await a2.recompense(() => {})).toBe(false);
  });

  it('aucune pub chargée (pas de réseau, mode avion) : rien ne s\'affiche, pas de récompense', async () => {
    const f = fauxPlugin({ echecChargement: true });
    const ad = admob({ plugin: f.plugin, delaiChargementMs: 20 });
    await ad.init();
    const debut = vi.fn();
    expect(await ad.recompense(debut)).toBe(false);
    await ad.pause(debut);
    expect(debut).not.toHaveBeenCalled();
    expect(f.appels).not.toContain('showRec');
  });

  it('options de confidentialité proposées quand Google les exige', async () => {
    const f = fauxPlugin({ consentement: 'REQUIRED', confidentialite: true });
    const ad = admob({ plugin: f.plugin });
    await ad.init();
    expect(ad.confidentialiteDispo()).toBe(true);
    await ad.confidentialite();
    expect(f.appels).toContain('privacy');
  });

  it('hors app Capacitor : init échoue', async () => {
    await expect(admob().init()).rejects.toThrow(/Capacitor/);
  });

  it('détection : « admob » dans une app Capacitor native, sauf plateforme forcée', () => {
    expect(detecterPlateforme('https://localhost/', undefined)).toBe('aucune');
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(detecterPlateforme('https://localhost/', undefined)).toBe('admob');
    expect(detecterPlateforme('https://localhost/?plateforme=aucune', undefined, true)).toBe('aucune');
    expect(detecterPlateforme('https://localhost/?plateforme=aucune', undefined, false)).toBe('admob');
  });

  it('avec la brique : profil casual (pas de pause les 3 premières minutes), son coupé et repris', async () => {
    const f = fauxPlugin();
    let t = 0;
    const pauses: string[] = [];
    const pub = await initPub({
      jeu: 'test', profil: 'casual', plateforme: 'admob', horloge: () => t,
      surPause: () => pauses.push('pause'), surReprise: () => pauses.push('reprise'),
      fabrique: async () => admob({ plugin: f.plugin }),
    });
    expect(pub.plateforme).toBe('admob');
    pub.partieDebut(); t = 60_000; pub.partieFin();
    expect(await pub.pause('game-over')).toBe(false);
    pub.partieDebut(); t = 4 * 60_000; pub.partieFin();
    expect(await pub.pause('game-over')).toBe(true);
    expect(pauses).toEqual(['pause', 'reprise']);
    expect(await pub.recompense()).toBe(true);
    expect(pauses).toEqual(['pause', 'reprise', 'pause', 'reprise']);
  });

  it('pub récompensée longue (54 s, fermée à la main) : la récompense est quand même donnée', async () => {
    vi.useFakeTimers();
    try {
      const f = fauxPlugin();
      // simulation : la pub démarre, la récompense tombe à 10 s, le joueur ferme à 54 s
      const ecouteurs = new Map<string, () => void>();
      const ajouter = f.plugin.addListener.bind(f.plugin);
      f.plugin.addListener = (e, g) => { ecouteurs.set(e, g as () => void); return ajouter(e, g); };
      f.plugin.showRewardVideoAd = async () => {
        ecouteurs.get(EVT.recShow)?.();
        setTimeout(() => ecouteurs.get(EVT.recGagnee)?.(), 10_000);
        setTimeout(() => ecouteurs.get(EVT.recFinie)?.(), 54_000);
        return {};
      };
      const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'admob', surPause() {}, surReprise() {}, fabrique: async () => admob({ plugin: f.plugin }) });
      const vue = pub.recompense();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await vue).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
