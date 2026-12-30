// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { creerMiseAJour, creerRappels, decisionMaj, lireInstallReferrer, sansThen, type InfoMaj, type PluginMaj, type PluginNotifications } from '../src/natif';
import { choisir, creerRng, entier, entre, graineDe, graineJava, hasard, hasardDuJour, melanger, ponderer } from '../src/hasard';
import { creerQualite, decider, palierSuivant } from '../src/qualite';
import { creerHaptique, MOTIFS } from '../src/haptique';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const ls = () => { const m = new Map<string, string>(); return { m, s: creerStockage(() => fauxStorage(m)) }; };
const TEXTES = { dispo: 'Mise à jour', installer: 'Mettre à jour', plusTard: 'Plus tard', prete: 'Prête', redemarrer: 'Redémarrer' };
const attendre = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));

describe('natif : mises à jour', () => {
  const plugin = (info: InfoMaj) => {
    let ecoute: ((s: { installStatus: number }) => void) | null = null;
    const appels: string[] = [];
    const p: PluginMaj = {
      getAppUpdateInfo: async () => info,
      performImmediateUpdate: async () => ({ code: 0 }),
      startFlexibleUpdate: async () => { appels.push('flexible'); return { code: 0 }; },
      completeFlexibleUpdate: async () => { appels.push('redemarrer'); },
      addListener: async (_e, f) => { appels.push('ecoute'); ecoute = f; return {}; },
    };
    return { p, appels, emettre: (installStatus: number) => ecoute?.({ installStatus }) };
  };

  it('DOWNLOADED deux fois : une seule invitation « Redémarrer »', async () => {
    const { p, appels, emettre } = plugin({ updateAvailability: 2, flexibleUpdateAllowed: true, availableVersionCode: '8' });
    const demandes: string[] = [];
    let repondre: (v: boolean) => void = () => {};
    const demander = vi.fn((texte: string) => {
      demandes.push(texte);
      return texte === 'Prête' ? new Promise<boolean>((ok) => { repondre = ok; }) : Promise.resolve(true);
    });
    const maj = creerMiseAJour({ charger: async () => p, textes: TEXTES, version: '1', disponible: () => true, stockage: ls().s, demander });
    expect(await maj.verifier()).toBe('flexible');
    emettre(11); emettre(11);
    await attendre();
    expect(demandes).toEqual(['Mise à jour', 'Prête']);
    repondre(true);
    await attendre();
    expect(appels.filter((a) => a === 'redemarrer')).toHaveLength(1);
  });

  it('bandeau remplacé : le premier se résout à faux, un seul dans la page', async () => {
    const info: InfoMaj = { updateAvailability: 3, installStatus: 11 };
    const a = plugin(info), b = plugin(info);
    const premier = creerMiseAJour({ charger: async () => a.p, textes: TEXTES, version: '1', disponible: () => true, stockage: ls().s }).verifier();
    await attendre();
    expect(document.querySelectorAll('.orbite-maj')).toHaveLength(1);
    void creerMiseAJour({ charger: async () => b.p, textes: TEXTES, version: '1', disponible: () => true, stockage: ls().s }).verifier();
    await attendre();
    expect(await premier).toBe('redemarrer'); // résolu (faux) : plus de promesse en suspens
    expect(a.appels).not.toContain('redemarrer');
    expect(document.querySelectorAll('.orbite-maj')).toHaveLength(1);
    (document.querySelector('.orbite-maj button.oui') as HTMLButtonElement).click();
    await attendre();
    expect(b.appels).toContain('redemarrer');
    expect(document.querySelector('.orbite-maj')).toBeNull();
  });

  it('téléchargement déjà en cours : pas de bandeau « disponible », écoute jusqu’à DOWNLOADED', async () => {
    const T = Date.UTC(2026, 11, 30);
    const dispo: InfoMaj = { updateAvailability: 2, flexibleUpdateAllowed: true, availableVersionCode: '8' };
    expect(decisionMaj({ ...dispo, installStatus: 1 }, null, T)).toBe('telechargement');
    expect(decisionMaj({ ...dispo, installStatus: 2 }, null, T)).toBe('telechargement');
    expect(decisionMaj({ ...dispo, installStatus: 0 }, null, T)).toBe('flexible');
    expect(decisionMaj(dispo, null, T)).toBe('flexible');
    expect(decisionMaj({ ...dispo, installStatus: 2, updatePriority: 5, immediateUpdateAllowed: true }, null, T)).toBe('immediate');
    const { p, appels, emettre } = plugin({ ...dispo, installStatus: 2 });
    const demandes: string[] = [];
    const maj = creerMiseAJour({ charger: async () => p, textes: TEXTES, version: '1', disponible: () => true, stockage: ls().s,
      demander: async (t) => { demandes.push(t); return true; } });
    expect(await maj.verifier()).toBe('telechargement');
    expect(demandes).toEqual([]);
    expect(appels).toEqual(['ecoute']);
    emettre(11);
    await attendre();
    expect(demandes).toEqual(['Prête']);
    expect(appels).toContain('redemarrer');
  });
});

describe('natif : outils', () => {
  it('Install Referrer : le délai couvre aussi un chargement bloqué', async () => {
    const debut = Date.now();
    expect(await lireInstallReferrer({ charger: () => new Promise(() => {}), disponible: () => true, delaiMs: 30 })).toBe('');
    expect(Date.now() - debut).toBeLessThan(1000);
    expect(await lireInstallReferrer({ charger: async () => ({ lire: async () => ({ referrer: 'utm_source=x' }) }), disponible: () => true, delaiMs: 30 })).toBe('utm_source=x');
  });

  it('sansThen : objet gelé sans erreur, then neutralisé ailleurs', async () => {
    const gele = Object.freeze({ f() { return 1; }, n: 2 });
    const p = sansThen(gele);
    expect(p.f).toBe(gele.f);
    expect(p.f()).toBe(1);
    expect(p.n).toBe(2);
    const libre = sansThen({ then: () => 0 });
    expect((libre as { then?: unknown }).then).toBeUndefined();
    expect(await Promise.resolve(libre)).toBe(libre);
  });

  it('rappels ponctuels : liste précédente annulée, moments passés sautés, données rendues', async () => {
    const T = Date.UTC(2026, 11, 30, 8);
    const annules: number[][] = [], programmes: unknown[][] = [];
    let canaux = 0;
    const n: PluginNotifications = {
      checkPermissions: async () => ({ display: 'granted' }),
      requestPermissions: async () => ({ display: 'granted' }),
      createChannel: async () => { canaux++; },
      cancel: async (o) => { annules.push(o.notifications.map((x) => x.id)); },
      schedule: async (o) => { programmes.push(o.notifications); },
    };
    const r = creerRappels({ charger: async () => n, canal: 'escales', nomCanal: 'Escales', icone: 'ic_stat_jeu', disponible: () => true, maintenant: () => T });
    expect(await r.autoriser()).toBe(true);
    await r.programmer([
      { quand: T - 1000, titre: 'passé', texte: '' },
      { quand: new Date(T + 3_600_000), titre: 'Escale', texte: 'Arrivée', donnees: { port: 'Ajaccio' } },
      { quand: T + 7_200_000, titre: 'Deux', texte: 'b' },
      { quand: T + 9_000_000, titre: 'Trois', texte: 'c' },
      { quand: T + 9_500_000, titre: 'Quatre', texte: 'd' },
    ]);
    expect(annules).toEqual([[7100, 7101, 7102]]);
    expect(programmes[0]).toHaveLength(3);
    expect(programmes[0]![0]).toEqual({ id: 7100, title: 'Escale', body: 'Arrivée', channelId: 'escales', smallIcon: 'ic_stat_jeu', isExactNotification: false,
      extra: { port: 'Ajaccio' }, schedule: { at: new Date(T + 3_600_000), allowWhileIdle: false } });
    expect((programmes[0] as { id: number; title: string }[]).map((x) => [x.id, x.title])).toEqual([[7100, 'Escale'], [7101, 'Deux'], [7102, 'Trois']]);
    await r.programmer([]);
    expect(programmes).toHaveLength(1);
    await r.annuler();
    expect(annules).toHaveLength(3);
    expect(canaux).toBe(1);
    const web = creerRappels({ charger: async () => n, canal: 'c', nomCanal: 'c', disponible: () => false, base: 10, max: 2 });
    await web.programmer([{ quand: T + 1, titre: 'x', texte: 'y' }]);
    expect(await web.autoriser()).toBe(false);
    expect(programmes).toHaveLength(1);
  });
});

describe('hasard', () => {
  it('suites inchangées pour les entrées valides (relevées sur 0.6.0)', () => {
    const r = hasard(12345);
    const out: unknown[] = [];
    for (let i = 0; i < 5; i++) out.push(entier(r, 10));
    for (let i = 0; i < 5; i++) out.push(entre(r, 3, 9));
    out.push(choisir(r, ['a', 'b', 'c']));
    out.push(melanger(r, [1, 2, 3, 4, 5, 6]));
    for (let i = 0; i < 5; i++) out.push(ponderer(r, [1, 0, 3, 2]));
    out.push(entier(r, 0), r());
    const j = hasardDuJour('cogito', '2026-12-30');
    out.push(j(), j());
    expect(out).toEqual([9, 3, 4, 8, 5, 5, 3, 8, 9, 8, 'b', [3, 1, 2, 4, 5, 6], 2, 2, 3, 3, 2, 0, 0.7873199039604515, 0.3209152230992913, 0.4272541974205524]);
  });

  it('graine à la Java pour le défi du jour', () => {
    expect(graineJava('')).toBe(0);
    expect(graineJava('abc')).toBe(96354);
    expect(graineJava('cogito:2026-12-30')).toBe(Array.from('cogito:2026-12-30').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0));
    const a = hasardDuJour('cogito', '2026-12-30', { graine: graineJava }), b = hasard(graineJava('cogito:2026-12-30'));
    expect([a(), a()]).toEqual([b(), b()]);
    expect(hasardDuJour('cogito', '2026-12-30')()).toBe(hasard(graineDe('cogito:2026-12-30'))());
  });

  it('creerRng : même suite que hasard, état sauvegardé et repris', () => {
    const r = creerRng(42), h = hasard(42);
    for (let i = 0; i < 50; i++) expect(r.reel()).toBe(h());
    const etat = r.etat;
    const suite = [r.suivant(), r.suivant(), r.entier(6)];
    const repris = creerRng(etat);
    expect([repris.suivant(), repris.suivant(), repris.entier(6)]).toEqual(suite);
    expect(Number.isInteger(r.suivant()) && r.suivant() >= 0).toBe(true);
    expect(creerRng(1).entier(0)).toBe(0);
    expect(creerRng(-1).etat).toBe(4294967295);
  });

  it('entrées invalides : poids NaN ou négatifs à 0, n <= 0, bornes inversées', () => {
    const r = hasard(7);
    for (let i = 0; i < 20; i++) expect(ponderer(r, [NaN, -3, 2, 0])).toBe(2);
    expect(ponderer(r, [NaN, -1])).toBe(-1);
    expect(entier(r, -5)).toBe(0);
    expect(entier(r, NaN)).toBe(0);
    const a = hasard(3), b = hasard(3);
    for (let i = 0; i < 20; i++) expect(entre(a, 9, 3)).toBe(entre(b, 3, 9));
  });
});

describe('qualité', () => {
  it('GPU faibles du jeu', () => {
    const adreno5 = { gpu: 'Adreno (TM) 530', textureMax: 16384, memoireGo: 8, coeurs: 8 };
    expect(decider(adreno5).niveau).toBe('riche');
    expect(decider(adreno5, { gpuFaibles: [/Adreno \(TM\) 5[0-9]{2}\b/] })).toMatchObject({ niveau: 'legere', raisons: ['gpu'] });
    expect(decider({ gpu: 'Intel(R) HD Graphics 4000', textureMax: 8192 }, { gpuFaibles: ['intel(r) hd graphics'] }).niveau).toBe('legere');
    const g = /Adreno/g;
    expect([decider(adreno5, { gpuFaibles: [g] }).niveau, decider(adreno5, { gpuFaibles: [g] }).niveau]).toEqual(['legere', 'legere']);
    expect(decider(adreno5, { gpuFaibles: [''] }).niveau).toBe('riche');
  });

  it('bridé à 30 i/s : ni riche → équilibrée, ni équilibrée → légère', () => {
    expect(palierSuivant('riche', Array(30).fill(33.3))).toBeNull();
    expect(palierSuivant('riche', Array(30).fill(25))).toBe('equilibree');
    expect(palierSuivant('equilibree', Array(30).fill(33.3))).toBeNull();
    expect(palierSuivant('riche', Array(10).fill(25))).toBeNull();
    expect(palierSuivant('riche', Array(10).fill(25), 10)).toBe('equilibree');
  });

  it('mesure : fenêtre, début ignoré, fps, réinitialisation ; plafond lisible', () => {
    const { s } = ls();
    const q = creerQualite({ prefixe: 'jeu', stockage: s, recherche: () => '' });
    expect(q.plafond()).toBeNull();
    q.retenirLent('equilibree');
    expect(q.plafond()).toBe('equilibree');
    const surLent = vi.fn();
    const m = q.mesure(surLent, () => 'riche', { fenetreMs: 1000, ignorerDebutMs: 500 });
    expect(m.fps()).toBeNull();
    for (let i = 0; i < 20; i++) m.image(25); // 500 ms ignorées
    expect(m.fps()).toBeNull();
    for (let i = 0; i < 40; i++) m.image(25);
    expect(m.fps()).toBe(40);
    expect(surLent).not.toHaveBeenCalled();
    for (let i = 0; i < 40; i++) m.image(25);
    expect(surLent).toHaveBeenCalledTimes(1);
    m.reinitialiser();
    expect(m.fps()).toBeNull();
    for (let i = 0; i < 30; i++) m.image(25);
    expect(m.fps()).toBeNull(); // le début est de nouveau ignoré
    // défauts inchangés : fenêtres de 2 s
    const d = q.mesure(() => {}, () => 'riche');
    for (let i = 0; i < 79; i++) d.image(25);
    expect(d.fps()).toBeNull();
    d.image(25);
    expect(d.fps()).toBe(40);
  });
});

describe('haptique', () => {
  it('un motif nommé comme une méthode est refusé', () => {
    expect(() => creerHaptique({ motifs: { vibrer: MOTIFS.toucher }, stockage: ls().s })).toThrow(/vibrer/);
    expect(() => creerHaptique({ motifs: { actif: 6, regler: 9 }, stockage: ls().s })).toThrow(/actif.*regler/);
    expect(() => creerHaptique({ motifs: { tuile: 6 }, stockage: ls().s })).not.toThrow();
  });
});
