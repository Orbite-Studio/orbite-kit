import { describe, it, expect, vi } from 'vitest';
import { initPub, borner, detecterPlateforme } from '../../src/pub/pub';
import { peutPause, peutRecompense, REGLAGES, type EtatSession } from '../../src/pub/regles';
import type { Adaptateur } from '../../src/pub/adaptateurs/type';

const MIN = 60_000;
const base: EtatSession = { tempsJeuMs: 10 * MIN, enPartie: false, sansPub: false, pubEnCours: false, dernierePauseMs: null, derniereRecompenseMs: null, niveauxDepuisPause: 5, maintenantMs: 20 * MIN };

describe('règles', () => {
  it('autorise une pause casual à un temps mort', () => {
    expect(peutPause('casual', 'game-over', base).ok).toBe(true);
  });
  it('jamais pendant une partie', () => {
    expect(peutPause('casual', 'game-over', { ...base, enPartie: true })).toEqual({ ok: false, raison: 'jamais pendant une partie' });
  });
  it('rien pendant les 3 premières minutes de jeu', () => {
    expect(peutPause('casual', 'game-over', { ...base, tempsJeuMs: 2 * MIN }).ok).toBe(false);
  });
  it('3 minutes au moins entre deux pauses', () => {
    expect(peutPause('casual', 'game-over', { ...base, dernierePauseMs: 18 * MIN }).ok).toBe(false);
    expect(peutPause('casual', 'game-over', { ...base, dernierePauseMs: 17 * MIN }).ok).toBe(true);
  });
  it('fin de niveau : une pub tous les 3 niveaux au plus', () => {
    expect(peutPause('casual', 'fin-niveau', { ...base, niveauxDepuisPause: 2 }).ok).toBe(false);
    expect(peutPause('casual', 'fin-niveau', { ...base, niveauxDepuisPause: 3 }).ok).toBe(true);
  });
  it('« sans pub » coupe les pauses mais laisse les récompensées', () => {
    expect(peutPause('casual', 'game-over', { ...base, sansPub: true }).ok).toBe(false);
    expect(peutRecompense('casual', { ...base, sansPub: true }).ok).toBe(true);
  });
  it('stratégie et calme : récompensées seulement', () => {
    for (const p of ['strategie', 'calme'] as const) {
      expect(peutPause(p, 'game-over', base).ok).toBe(false);
      expect(peutRecompense(p, base).ok).toBe(true);
    }
  });
  it('calme : 5 minutes entre deux récompensées', () => {
    expect(peutRecompense('calme', { ...base, derniereRecompenseMs: 16 * MIN }).ok).toBe(false);
  });
  it('enfants : aucune pub', () => {
    expect(peutPause('enfants', 'game-over', base).ok).toBe(false);
    expect(peutRecompense('enfants', base).ok).toBe(false);
  });
  it('un jeu ne peut pas rendre les règles plus agressives', () => {
    const r = borner(REGLAGES.casual, { delaiInitialMs: 0, ecartPausesMs: 10_000, niveauxEntrePauses: 1 });
    expect(r).toEqual(REGLAGES.casual);
    expect(borner(REGLAGES.strategie, { pausesAutorisees: true }).pausesAutorisees).toBe(false);
    expect(borner(REGLAGES.casual, { niveauxEntrePauses: 5 }).niveauxEntrePauses).toBe(5);
  });
});

function faux(over: Partial<Adaptateur> = {}): Adaptateur & { appels: string[] } {
  const appels: string[] = [];
  return {
    appels, nom: 'poki',
    init: async () => { appels.push('init'); },
    chargementFini: () => appels.push('chargement'),
    partieDebut: () => appels.push('debut'),
    partieFin: () => appels.push('fin'),
    pause: async (debut: () => void) => { debut(); appels.push('pause'); },
    recompense: async (debut: () => void) => { debut(); appels.push('recompense'); return true; },
    ...over,
  } as Adaptateur & { appels: string[] };
}

async function monter(over: Partial<Adaptateur> = {}, profil: 'casual' | 'enfants' = 'casual') {
  let t = 0;
  const ad = faux(over);
  const evts: string[] = [];
  const pub = await initPub({ jeu: 'test', profil, plateforme: 'poki', fabrique: async () => ad, horloge: () => t, surPause: () => evts.push('pause-jeu'), surReprise: () => evts.push('reprise-jeu') });
  return { pub, ad, evts, avance: (ms: number) => { t += ms; } };
}

describe('initPub', () => {
  it('ne compte que le temps réellement joué avant la première pause', async () => {
    const { pub, avance, ad } = await monter();
    avance(10 * MIN); // menu, sans jouer
    expect(await pub.pause('game-over')).toBe(false);
    pub.partieDebut(); avance(4 * MIN); pub.partieFin();
    expect(await pub.pause('game-over')).toBe(true);
    expect(ad.appels).toContain('pause');
  });
  it('met le jeu en pause et le reprend autour de la pub', async () => {
    const { pub, avance, evts } = await monter();
    pub.partieDebut(); avance(4 * MIN); pub.partieFin();
    await pub.pause('game-over');
    expect(evts).toEqual(['pause-jeu', 'reprise-jeu']);
  });
  it('reprend le jeu même si la pub échoue', async () => {
    const { pub, evts } = await monter({ recompense: async (debut) => { debut(); throw new Error('coupure'); } });
    expect(await pub.recompense()).toBe(false);
    expect(evts).toEqual(['pause-jeu', 'reprise-jeu']);
  });
  it('reprise forcée si la pub ne rend jamais la main', async () => {
    vi.useFakeTimers();
    let t = 0; const evts: string[] = [];
    const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'poki', delaiMaxPubMs: 1000, horloge: () => t,
      fabrique: async () => faux({ recompense: (debut) => { debut(); return new Promise(() => {}); } }), surPause: () => evts.push('p'), surReprise: () => evts.push('r') });
    const p = pub.recompense();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBe(false);
    expect(evts).toEqual(['p', 'r']);
    vi.useRealTimers();
  });
  it('récompensée de portail : pas coupée à 45 s (90 s par défaut), pause toujours coupée à 45 s', async () => {
    vi.useFakeTimers();
    let t = 0;
    let finRec: (v: boolean) => void = () => {};
    const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'poki', horloge: () => t, surPause() {}, surReprise() {},
      fabrique: async () => faux({ recompense: (debut) => { debut(); return new Promise<boolean>(ok => { finRec = ok; }); },
        pause: (debut) => { debut(); return new Promise<void>(() => {}); } }) });
    const r = pub.recompense();
    await vi.advanceTimersByTimeAsync(60_000);
    finRec(true); // vidéo de 60 s regardée jusqu'au bout
    expect(await r).toBe(true);
    const r2 = pub.recompense();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(await r2).toBe(false); // jamais finie : reprise forcée à 90 s
    t = 30 * MIN; pub.partieDebut(); t += 4 * MIN; pub.partieFin();
    let finie = false;
    void pub.pause('game-over').then(() => { finie = true; });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(finie).toBe(true);
    vi.useRealTimers();
  });
  it('SDK en échec : le jeu continue sans pub', async () => {
    const { pub } = await monter({ init: async () => { throw new Error('adblock'); } });
    expect(pub.plateforme).toBe('aucune');
    expect(pub.recompenseDispo()).toBe(false);
    expect(await pub.recompense()).toBe(false);
  });
  it('profil enfants : aucun SDK n\'est chargé, quelle que soit la plateforme', async () => {
    const fabrique = vi.fn(async () => faux());
    const pub = await initPub({ jeu: 'plume', profil: 'enfants', plateforme: 'poki', fabrique, surPause() {}, surReprise() {} });
    expect(fabrique).toHaveBeenCalledWith('aucune');
    expect(pub.recompenseDispo()).toBe(false);
  });
});

describe('exigences des plateformes', () => {
  it('pas de pause du jeu ni de reprise si la pub ne démarre jamais (refus, délai de la plateforme)', async () => {
    const { pub, avance, evts } = await monter({ pause: async () => {} });
    pub.partieDebut(); avance(4 * MIN); pub.partieFin();
    expect(await pub.pause('game-over')).toBe(true);
    expect(evts).toEqual([]);
  });
  it('Poki gère la fréquence : nos minuteries sont coupées, les règles de moment restent', async () => {
    const { pub } = await monter({ frequenceGeree: true });
    expect(await pub.pause('fin-niveau')).toBe(true); // aucun délai initial, aucun compte de niveaux
    pub.partieDebut();
    expect(await pub.pause('game-over')).toBe(false); // toujours jamais en partie
  });
  it('aucun événement de partie pendant une pub', async () => {
    let fin!: () => void;
    const ad = faux({ frequenceGeree: true, pause: (debut) => { debut(); return new Promise<void>(ok => { fin = ok; }); } });
    const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'poki', fabrique: async () => ad, surPause() {}, surReprise() {} });
    const p = pub.pause('game-over');
    pub.partieDebut();
    fin(); await p;
    expect(ad.appels).not.toContain('debut');
  });
  it('son imposé coupé par la plateforme', async () => {
    const { pub } = await monter({ sonCoupe: () => true });
    expect(pub.sonAutorise()).toBe(false);
  });
});

describe('detecterPlateforme', () => {
  it('en développement : URL puis variable de build, sinon aucune', () => {
    expect(detecterPlateforme('https://x.fr/?plateforme=crazygames', 'poki', true)).toBe('crazygames');
    expect(detecterPlateforme('https://x.fr/', 'poki', true)).toBe('poki');
    expect(detecterPlateforme('https://x.fr/?plateforme=pirate', undefined, true)).toBe('aucune');
  });
  it('en production : ?plateforme= ignoré (ne coupe plus les pubs)', () => {
    expect(detecterPlateforme('https://x.fr/?plateforme=aucune', 'crazygames', false)).toBe('crazygames');
    expect(detecterPlateforme('https://x.fr/?plateforme=poki', undefined, false)).toBe('aucune');
  });
});
