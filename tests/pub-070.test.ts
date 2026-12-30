// @vitest-environment jsdom
// Corrections reportées de 0.7.0 : bilan des pubs coupées, régie, SSV et récompense AdMob, pause de démarrage
// GameDistribution, exports.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initPub, dansCapacitor, regieDe, type Adaptateur, type CrochetsAdaptateur, type OptionsAdMob, type SsvAdMob } from '../src/pub/pub';
import { admob, EVT, type PluginAdMob } from '../src/pub/adaptateurs/admob';
import { gamedistribution } from '../src/pub/adaptateurs/gamedistribution';

const faux = (nom: Adaptateur['nom'], pause: (debut: () => void) => Promise<void>, recompense: (debut: () => void) => Promise<boolean> = async () => false): Adaptateur => ({
  nom, frequenceGeree: true, init: async () => {}, chargementFini() {}, partieDebut() {}, partieFin() {}, pause, recompense,
});
const jamais = new Promise<never>(() => {});
const monter = (a: Adaptateur, o: { surPause?: () => void; surReprise?: () => void } = {}) => initPub({
  jeu: 't', profil: 'casual', surPause: o.surPause ?? (() => {}), surReprise: o.surReprise ?? (() => {}),
  plateforme: a.nom, fabrique: async () => a, horloge: () => 10 * 60_000, delaiMaxPubMs: 20, delaiMaxRecompenseMs: 20,
});

describe('bilan 0.7.0', () => {
  it('pub de pause coupée au délai max : montree si elle avait démarré, echec sinon ; récompensée coupée : echec', async () => {
    const p1 = await monter(faux('crazygames', async (d) => { d(); await jamais; }));
    await p1.pause('fin-niveau');
    expect(p1.bilan()).toEqual({ regie: 'crazygames', resultat: 'montree' });
    const p2 = await monter(faux('crazygames', () => jamais));
    await p2.pause('fin-niveau');
    expect(p2.bilan().resultat).toBe('echec');
    const p3 = await monter(faux('crazygames', async () => {}, async (d) => { d(); return jamais; }));
    expect(await p3.recompense()).toBe(false);
    expect(p3.bilan().resultat).toBe('echec');
  });

  it('régie : le réseau (adsense pour h5), la plateforme reste dans pub.plateforme', async () => {
    const p = await monter(faux('h5', async (d) => d()));
    await p.pause('fin-niveau');
    expect(p.bilan()).toEqual({ regie: 'adsense', resultat: 'montree' });
    expect(p.plateforme).toBe('h5');
    for (const n of ['poki', 'crazygames', 'gamedistribution', 'admob', 'aucune'] as const) expect(regieDe(n)).toBe(n);
  });
});

/** Faux plugin AdMob qui note les options de chargement. */
function fauxPlugin(o: { evenementRecompense?: boolean; retour?: unknown } = {}) {
  const ecouteurs = new Map<string, Set<(i?: unknown) => void>>();
  const emettre = (e: string) => [...(ecouteurs.get(e) ?? [])].forEach((f) => f());
  const prep: { adId: string; ssv?: SsvAdMob }[] = [];
  const plugin: PluginAdMob = {
    initialize: async () => {},
    requestConsentInfo: async () => ({ status: 'NOT_REQUIRED', canRequestAds: true }),
    showConsentForm: async () => ({ status: 'OBTAINED', canRequestAds: true }),
    prepareInterstitial: async () => {},
    showInterstitial: async () => {},
    prepareRewardVideoAd: async (a) => { prep.push(a); },
    showRewardVideoAd: async () => {
      emettre(EVT.recShow);
      if (o.evenementRecompense) emettre(EVT.recGagnee);
      setTimeout(() => emettre(EVT.recFinie), 5);
      return o.retour;
    },
    addListener: (e, f) => {
      if (!ecouteurs.has(e)) ecouteurs.set(e, new Set());
      ecouteurs.get(e)!.add(f);
      return { remove: () => void ecouteurs.get(e)!.delete(f) };
    },
  };
  return { plugin, prep };
}

describe('AdMob 0.7.0', () => {
  it('SSV : passée au chargement, pub rechargée si elle a changé avant l’affichage', async () => {
    const f = fauxPlugin({ evenementRecompense: true });
    let ssv: SsvAdMob | null = { userId: 'u1', customData: 'a' };
    const options: OptionsAdMob = { plugin: f.plugin, ssv: () => ssv };
    const ad = admob(options);
    await ad.init();
    expect(f.prep.at(-1)?.ssv).toEqual({ userId: 'u1', customData: 'a' });
    expect(await ad.recompense(() => {})).toBe(true);
    const n = f.prep.length; // rechargée après l'affichage, avec la même SSV
    expect(f.prep.at(-1)?.ssv).toEqual({ userId: 'u1', customData: 'a' });
    ssv = { userId: 'u1', customData: 'b' };
    expect(await ad.recompense(() => {})).toBe(true);
    expect(f.prep[n]?.ssv).toEqual({ userId: 'u1', customData: 'b' });
    ssv = null;
    await ad.recompense(() => {});
    expect(f.prep.at(-1)?.ssv).toBeUndefined();
  });

  it('sans ssv : rien de changé au chargement', async () => {
    const f = fauxPlugin();
    await admob({ plugin: f.plugin }).init();
    expect(f.prep[0]).not.toHaveProperty('ssv');
  });

  it('recompenseSurRetour : la récompense renvoyée par showRewardVideoAd compte, même sans l’événement', async () => {
    const avec = fauxPlugin({ retour: { type: 'coins', amount: 1 } });
    const a1 = admob({ plugin: avec.plugin, recompenseSurRetour: true });
    await a1.init();
    expect(await a1.recompense(() => {})).toBe(true);
    const sans = fauxPlugin({ retour: { type: 'coins', amount: 1 } });
    const a2 = admob({ plugin: sans.plugin });
    await a2.init();
    expect(await a2.recompense(() => {})).toBe(false);
    const vide = fauxPlugin({ retour: undefined });
    const a3 = admob({ plugin: vide.plugin, recompenseSurRetour: true });
    await a3.init();
    expect(await a3.recompense(() => {})).toBe(false);
  });

  it('OptionsPub.admob : transmis à l’adaptateur AdMob par défaut', async () => {
    const f = fauxPlugin();
    const p = await initPub({ jeu: 't', profil: 'casual', surPause() {}, surReprise() {}, plateforme: 'admob', env: {}, admob: { plugin: f.plugin, ssv: () => ({ userId: 'u9' }) } });
    expect(p.plateforme).toBe('admob');
    expect(f.prep.at(-1)?.ssv).toEqual({ userId: 'u9' });
  });
});

describe('GameDistribution 0.7.0', () => {
  type Gd = { onEvent(e: { name: string }): void };
  const evt = (name: string) => (window.GD_OPTIONS as Gd).onEvent({ name });
  afterEach(() => { document.getElementById('gamedistribution-jssdk')?.remove(); delete window.gdsdk; delete window.GD_OPTIONS; });

  async function monterGd() {
    const surPause = vi.fn(), surReprise = vi.fn();
    const p = initPub({ jeu: 't', profil: 'casual', surPause, surReprise, plateforme: 'gamedistribution', fabrique: async () => gamedistribution('123') });
    await vi.waitFor(() => expect(document.getElementById('gamedistribution-jssdk')).not.toBeNull());
    return { p, surPause, surReprise, charger: () => (document.getElementById('gamedistribution-jssdk') as HTMLScriptElement).onload?.(new Event('load')) };
  }

  it('pub de démarrage de GD (hors de nos pubs) : le jeu se met en pause et reprend, sans compter de pub', async () => {
    const x = await monterGd();
    x.charger();
    const pub = await x.p;
    evt('SDK_GAME_PAUSE');
    expect(x.surPause).toHaveBeenCalledTimes(1);
    evt('SDK_GAME_START');
    expect(x.surReprise).toHaveBeenCalledTimes(1);
    expect(pub.bilan()).toEqual({ regie: 'gamedistribution', resultat: 'sans_pub' });
  });

  it('pause reçue pendant l’init : transmise une fois branchée ; nos pubs ne passent pas par les crochets', async () => {
    const x = await monterGd();
    evt('SDK_GAME_PAUSE');
    x.charger();
    const pub = await x.p;
    expect(x.surPause).toHaveBeenCalledTimes(1);
    evt('SDK_GAME_START');
    expect(x.surReprise).toHaveBeenCalledTimes(1);
    window.gdsdk = {
      showAd: async () => { evt('SDK_GAME_PAUSE'); evt('SDK_REWARDED_WATCH_COMPLETE'); evt('SDK_GAME_START'); },
      preloadAd: async () => {},
    };
    expect(await pub.recompense()).toBe(true);
    expect(x.surPause).toHaveBeenCalledTimes(2);
    expect(x.surReprise).toHaveBeenCalledTimes(2);
    expect(pub.bilan().resultat).toBe('montree');
  });
});

describe('exports', () => {
  it('dansCapacitor et le type des crochets', () => {
    expect(dansCapacitor()).toBe(false);
    const c: CrochetsAdaptateur = { pause() {}, reprise() {} };
    expect(typeof c.pause).toBe('function');
  });
});
