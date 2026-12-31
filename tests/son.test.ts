// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creerSon } from '../src/son';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

class FauxGain {
  gain = { value: 1 };
  liens: unknown[] = [];
  connect(x: unknown) { this.liens.push(x); return x; }
}

class FauxContexte {
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  destination = { nom: 'destination' };
  joues = 0;
  createGain() { return new FauxGain(); }
  createBuffer() { return {}; }
  createBufferSource() { return { buffer: null, connect: () => undefined, start: () => { this.joues++; } }; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}

let caché = false;
Object.defineProperty(document, 'hidden', { configurable: true, get: () => caché });
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (caché ? 'hidden' : 'visible') });
const visibilite = (h: boolean) => { caché = h; document.dispatchEvent(new Event('visibilitychange')); };

const creer = (o: Parameters<typeof creerSon>[0] = {}) => {
  const m = new Map<string, string>();
  const ctxs: FauxContexte[] = [];
  const son = creerSon({
    stockage: creerStockage(() => fauxStorage(m)),
    cles: { sons: 'j.sons', musique: 'j.musique', volumes: 'j.volumes' },
    contexte: () => { const c = new FauxContexte(); ctxs.push(c); return c as unknown as AudioContext; },
    ...o,
  });
  return { son, m, ctxs };
};

afterEach(() => { caché = false; });

describe('son', () => {
  it('rien avant le premier besoin ; graphe bus → général → destination, contexte relancé', () => {
    const vu: unknown[] = [];
    const { son, ctxs } = creer({ surCreation: (n) => vu.push(n) });
    expect(ctxs).toHaveLength(0);
    const s = son.sortieSons() as unknown as FauxGain;
    expect(ctxs).toHaveLength(1);
    expect(ctxs[0].state).toBe('running');
    const general = s.liens[0] as FauxGain;
    expect(general.liens[0]).toBe(ctxs[0].destination);
    expect((son.sortieMusique() as unknown as FauxGain).liens[0]).toBe(general);
    expect(son.contexte()).toBe(ctxs[0]);
    expect(ctxs).toHaveLength(1);
    expect(vu).toHaveLength(1);
    son.arreter();
    expect(ctxs[0].state).toBe('closed');
  });

  it('sons et musique coupés séparément, retenus, gains à zéro', () => {
    const { son, m } = creer();
    const s = son.sortieSons() as unknown as FauxGain;
    const mu = son.sortieMusique() as unknown as FauxGain;
    son.activerSons(false);
    expect(son.sonsActifs()).toBe(false);
    expect(son.sortieSons()).toBeNull();
    expect(s.gain.value).toBe(0);
    expect(son.sortieMusique()).not.toBeNull();
    son.activerMusique(false);
    expect(mu.gain.value).toBe(0);
    expect(m.get('j.sons')).toBe('non');
    expect(m.get('j.musique')).toBe('non');
    const deux = creerSon({ stockage: creerStockage(() => fauxStorage(m)), cles: { sons: 'j.sons', musique: 'j.musique' }, contexte: () => new FauxContexte() as unknown as AudioContext });
    expect(deux.sonsActifs()).toBe(false);
    expect(deux.musiqueActive()).toBe(false);
    son.activerSons(true);
    expect(s.gain.value).toBe(1);
  });

  it('volumes bornés, retenus et appliqués', () => {
    const { son, m } = creer({ volumes: { sons: 0.5 } });
    const s = son.sortieSons() as unknown as FauxGain;
    expect(s.gain.value).toBe(0.5);
    son.regler({ sons: 2, musique: 0.3, general: Number.NaN });
    expect(son.volumes()).toEqual({ general: 1, sons: 1, musique: 0.3 });
    expect(JSON.parse(m.get('j.volumes')!)).toEqual({ general: 1, sons: 1, musique: 0.3 });
    expect(creerSon({ stockage: creerStockage(() => fauxStorage(m)), cles: { volumes: 'j.volumes' }, document: null }).volumes().musique).toBe(0.3);
  });

  it('coupé pour plusieurs raisons : contexte suspendu, rien à jouer, retour quand plus aucune ne tient', () => {
    const { son, ctxs } = creer();
    son.contexte();
    const etats: boolean[] = [];
    son.surChangement((e) => etats.push(e.coupe));
    son.couper('pub', true);
    son.couper('pause', true);
    expect(ctxs[0].state).toBe('suspended');
    expect(son.sortieSons()).toBeNull();
    expect(son.contexte()).toBeNull();
    son.couper('pub', false);
    expect(son.coupe()).toBe(true);
    son.couper('pause', false);
    expect(ctxs[0].state).toBe('running');
    expect(son.sortieSons()).not.toBeNull();
    expect(etats).toEqual([true, false]);
  });

  it('déblocage au premier geste : une fois, son vide joué, abonnés prévenus', () => {
    const { son, ctxs } = creer();
    const f = vi.fn();
    son.surChangement(f);
    document.dispatchEvent(new Event('pointerdown'));
    expect(ctxs).toHaveLength(1);
    expect(ctxs[0].joues).toBe(1);
    expect(son.etat().debloque).toBe(true);
    document.dispatchEvent(new Event('keydown'));
    expect(ctxs[0].joues).toBe(1);
    expect(f).toHaveBeenCalledTimes(1);
    son.arreter();
  });

  it('arrière-plan : silence par défaut, rien si false, seulement en appli si « appli »', () => {
    const a = creer();
    a.son.contexte();
    visibilite(true);
    expect(a.ctxs[0].state).toBe('suspended');
    visibilite(false);
    expect(a.ctxs[0].state).toBe('running');
    a.son.arreter();

    const b = creer({ couperEnArrierePlan: false });
    b.son.contexte();
    visibilite(true);
    expect(b.son.coupe()).toBe(false);
    visibilite(false);
    b.son.arreter();

    let appli = false;
    const c = creer({ couperEnArrierePlan: 'appli', dansAppli: () => appli });
    c.son.contexte();
    visibilite(true);
    expect(c.son.coupe()).toBe(false);
    visibilite(false);
    appli = true;
    visibilite(true);
    expect(c.son.coupe()).toBe(true);
    visibilite(false);
    expect(c.son.coupe()).toBe(false);
    c.son.arreter();
  });

  it('sans Web Audio : tout renvoie null, rien ne lève', () => {
    const son = creerSon({ contexte: () => { throw new Error('non'); }, document: null });
    expect(son.contexte()).toBeNull();
    expect(son.sortieSons()).toBeNull();
    expect(() => { son.debloquer(); son.activerSons(false); son.couper('pub', true); son.arreter(); }).not.toThrow();
  });

  it('geste refusé par le navigateur (contexte resté suspendu) : écoute gardée, débloqué au geste suivant', async () => {
    let accepte = false;
    class Retif extends FauxContexte { resume() { if (accepte) this.state = 'running'; return Promise.resolve(); } }
    const son = creerSon({ contexte: () => new Retif() as unknown as AudioContext });
    document.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve(); await Promise.resolve();
    expect(son.etat().debloque).toBe(false);
    accepte = true;
    document.dispatchEvent(new Event('pointerup'));
    await Promise.resolve(); await Promise.resolve();
    expect(son.etat().debloque).toBe(true);
    son.arreter();
  });

  it('couper puis relancer avant la fin du suspend : le contexte tourne à la fin', async () => {
    let finir: () => void = () => {};
    class Lent extends FauxContexte { suspend() { return new Promise<void>((ok) => { finir = () => { this.state = 'suspended'; ok(); }; }); } }
    const c = new Lent();
    const son = creerSon({ contexte: () => c as unknown as AudioContext });
    son.contexte();
    expect(c.state).toBe('running');
    son.couper('pub', true);
    son.couper('pub', false);
    finir();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(c.state).toBe('running');
    son.arreter();
  });
});

describe('son : bus nommés et etatJeu (Corsaven)', () => {
  it('troisième bus activable, volume retenu, réglages lus et écrits par le jeu', () => {
    const ecrits: unknown[] = [];
    const son = creerSon({
      contexte: () => new FauxContexte() as unknown as AudioContext,
      bus: ['ambiance'],
      etatJeu: { lire: () => ({ sons: true, musique: false, volumes: { sons: 0.5, ambiance: 0.25 } }), ecrire: (r) => ecrits.push(r) },
    });
    expect(son.musiqueActive()).toBe(false);
    expect(son.volumes()).toMatchObject({ sons: 0.5, ambiance: 0.25, musique: 1 });
    const a = son.sortieBus('ambiance') as unknown as FauxGain;
    expect(a.gain.value).toBe(0.25);
    expect(son.sortieBus('inconnu')).toBeNull();
    son.activerBus('ambiance', false);
    expect(son.sortieBus('ambiance')).toBeNull();
    expect(a.gain.value).toBe(0);
    son.regler({ ambiance: 0.8 });
    expect(ecrits.at(-1)).toMatchObject({ bus: { ambiance: false }, volumes: { ambiance: 0.8 } });
    expect(son.etat().bus).toEqual({ ambiance: false });
    son.arreter();
  });
});
