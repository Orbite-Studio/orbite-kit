import { describe, expect, it, vi } from 'vitest';
import { creerAvis, creerMiseAJour, decisionMaj, lireInstallReferrer, noteOpportune, type EtatNote, type InfoMaj, type PluginMaj } from '../src/natif';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

// Règles reprises de Mosaïste (tests/store-play.test.ts), plus les objets du kit.
const J = 86_400_000;
const T = Date.UTC(2026, 11, 30, 12);
const etat = (e: Partial<EtatNote>): EtatNote => ({ premier: T, sessions: 0, version: null, derniere: 0, ...e });
const ls = () => { const m = new Map<string, string>(); return { m, s: creerStockage(() => fauxStorage(m)) }; };

describe('demande d’avis au bon moment', () => {
  it('attend 3 sessions ou 3 jours depuis l’installation', () => {
    expect(noteOpportune(etat({ sessions: 1 }), '1.0', T)).toBe(false);
    expect(noteOpportune(etat({ sessions: 2 }), '1.0', T + J)).toBe(false);
    expect(noteOpportune(etat({ sessions: 3 }), '1.0', T)).toBe(true);
    expect(noteOpportune(etat({ sessions: 2 }), '1.0', T + 3 * J)).toBe(true);
    expect(noteOpportune(etat({ sessions: 3 }), '1.0', T, { sessionsMin: 5, joursMin: 7 })).toBe(false);
  });
  it('une seule fois par version, et 30 jours entre deux demandes', () => {
    expect(noteOpportune(etat({ sessions: 9, version: '1.0', derniere: T }), '1.0', T + 90 * J)).toBe(false);
    expect(noteOpportune(etat({ sessions: 9, version: '1.0', derniere: T }), '1.1', T + 10 * J)).toBe(false);
    expect(noteOpportune(etat({ sessions: 9, version: '1.0', derniere: T }), '1.1', T + 31 * J)).toBe(true);
  });
  it('compterSession une fois, proposer retient la version, mesure note_demandee, clé configurable', async () => {
    vi.useFakeTimers();
    try {
      const { m, s } = ls();
      const requestReview = vi.fn(async () => {});
      const t = T;
      const nouvel = () => creerAvis({ charger: async () => ({ requestReview }), disponible: () => true, stockage: s, cle: 'jeu.note', maintenant: () => t });
      for (let i = 0; i < 3; i++) { const a = nouvel(); a.compterSession(); a.compterSession(); }
      const a = nouvel();
      expect(a.etat().sessions).toBe(3);
      const mesures: unknown[] = [];
      expect(a.proposer('1.0', (n, p) => mesures.push([n, p]), { niveau: 4 })).toBe(true);
      expect(a.proposer('1.0')).toBe(false);
      await vi.advanceTimersByTimeAsync(1500);
      expect(requestReview).toHaveBeenCalledTimes(1);
      expect(mesures).toEqual([['note_demandee', { niveau: 4, version: '1.0', sessions: 3 }]]);
      expect(JSON.parse(m.get('jeu.note')!)).toMatchObject({ version: '1.0', derniere: T });
    } finally { vi.useRealTimers(); }
  });
  it('inerte hors de l’app Android', () => {
    const charger = vi.fn();
    const a = creerAvis({ charger, disponible: () => false, stockage: ls().s });
    expect(a.proposer('1.0')).toBe(false);
    expect(charger).not.toHaveBeenCalled();
  });
});

describe('mises à jour dans l’application', () => {
  const dispo: InfoMaj = { updateAvailability: 2, flexibleUpdateAllowed: true, immediateUpdateAllowed: true, availableVersionCode: '8' };
  it('mode flexible par défaut, immédiat seulement pour la priorité 5', () => {
    expect(decisionMaj(dispo, null, T)).toBe('flexible');
    expect(decisionMaj({ ...dispo, updatePriority: 4 }, null, T)).toBe('flexible');
    expect(decisionMaj({ ...dispo, updatePriority: 5 }, null, T)).toBe('immediate');
    expect(decisionMaj({ ...dispo, updatePriority: 5, immediateUpdateAllowed: false }, null, T)).toBe('flexible');
  });
  it('rien sans mise à jour ; redémarrage si elle est déjà téléchargée', () => {
    expect(decisionMaj({ updateAvailability: 1 }, null, T)).toBe('rien');
    expect(decisionMaj({ updateAvailability: 3, installStatus: 11 }, null, T)).toBe('redemarrer');
    expect(decisionMaj({ ...dispo, flexibleUpdateAllowed: false }, null, T)).toBe('rien');
  });
  it('« Plus tard » : pas de nouvelle proposition pendant 3 jours pour la même version', () => {
    expect(decisionMaj(dispo, { code: '8', quand: T }, T + J)).toBe('rien');
    expect(decisionMaj(dispo, { code: '8', quand: T }, T + 4 * J)).toBe('flexible');
    expect(decisionMaj(dispo, { code: '7', quand: T }, T + J)).toBe('flexible');
  });
  const plugin = (info: InfoMaj, code = 0) => {
    const appels: string[] = [];
    const p: PluginMaj = {
      getAppUpdateInfo: async () => info,
      performImmediateUpdate: async () => { appels.push('immediat'); return { code }; },
      startFlexibleUpdate: async () => { appels.push('flexible'); return { code }; },
      completeFlexibleUpdate: async () => { appels.push('redemarrer'); },
      addListener: async () => ({}),
    };
    return { p, appels };
  };
  const TEXTES = { dispo: 'Mise à jour', installer: 'Mettre à jour', plusTard: 'Plus tard', prete: 'Prête', redemarrer: 'Redémarrer' };
  it('flexible accepté : téléchargement et mesure ; « Plus tard » retenu ; une seule vérification', async () => {
    const { m, s } = ls();
    const { p, appels } = plugin(dispo);
    const mesures: string[] = [];
    const maj = creerMiseAJour({ charger: async () => p, textes: TEXTES, version: '1.2', disponible: () => true, stockage: s,
      mesurer: (n) => mesures.push(n), demander: async () => true });
    expect(await maj.verifier()).toBe('flexible');
    expect(await maj.verifier()).toBe('rien');
    expect(appels).toEqual(['flexible']);
    expect(mesures).toEqual(['maj_proposee', 'maj_acceptee']);
    const refus = creerMiseAJour({ charger: async () => p, textes: TEXTES, version: '1.2', disponible: () => true, stockage: s, demander: async () => false });
    await refus.verifier();
    expect(JSON.parse(m.get('orbite.maj.refus')!)).toMatchObject({ code: '8' });
  });
  it('inerte sur le web : le plugin n’est pas chargé', async () => {
    const charger = vi.fn();
    expect(await creerMiseAJour({ charger, textes: TEXTES, version: '1', disponible: () => false }).verifier()).toBe('rien');
    expect(charger).not.toHaveBeenCalled();
  });
});

describe('Install Referrer', () => {
  it('chaîne du plugin, vide sur le web ou trop lent', async () => {
    expect(await lireInstallReferrer({ charger: async () => ({ lire: async () => ({ referrer: 'utm_source=x' }) }), disponible: () => true })).toBe('utm_source=x');
    expect(await lireInstallReferrer({ charger: async () => { throw new Error('x'); }, disponible: () => false })).toBe('');
    expect(await lireInstallReferrer({ charger: async () => ({ lire: () => new Promise(() => {}) }), disponible: () => true, delaiMs: 20 })).toBe('');
  });
});
