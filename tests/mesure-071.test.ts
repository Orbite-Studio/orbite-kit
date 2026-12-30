// 0.7.0 : migrer (retouche unique d'un état déjà au format du kit) et ancien refus rangé dans la clé de l'état.
import { describe, expect, it, vi } from 'vitest';
import { creerEnvoi, estAppAndroid, Mesure, type Contexte, type Evenement, type OptionsMesure } from '../src/mesure';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const CTX: Contexte = { url: 'https://jeu.orbitestudio.com/', referrer: '', portail: '', natif: false, ios: false, langue: 'fr', tactile: true };
const T0 = Date.UTC(2026, 11, 1, 12);

function banc(o: Partial<OptionsMesure> = {}, brut = fauxStorage()) {
  const recus: Evenement[] = [];
  const stockage = creerStockage(() => brut);
  const m = new Mesure({ jeu: 'essai', now: () => T0, envoyer: e => recus.push(e), contexte: () => CTX, stockage, ...o });
  return { m, recus, brut, stockage, etat: () => stockage.json<Record<string, unknown>>('essai.mesure', {}) };
}

// état de Survivors avant la reprise : au format du kit, mais l'acquisition sous `acq`
const SURVIVORS = { premier: 20400, jours: [0, 1, 5], parties: { '5': 2 }, signales: [1], acq: { source: 'fb', support: 'cpc', campagne: 'noel' }, tuto: true };
const versKit = (e: Record<string, unknown>) => {
  if (e.acquisition || !e.acq) return null;
  const { acq, ...reste } = e;
  const a = acq as Record<string, string>;
  return { ...reste, acquisition: { source: a.source!, support: a.support ?? '', campagne: a.campagne ?? '', contenu: '', google_ads: false, referent: '' } } as never;
};

describe('migrer : une seule fois, même au format du kit', () => {
  it('reprend acq en acquisition, garde les autres champs, marque migration: 1', () => {
    const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify(SURVIVORS)]]));
    const migrer = vi.fn(versKit);
    const { m, recus, etat } = banc({ migrer }, brut);
    expect(migrer).toHaveBeenCalledTimes(1);
    expect(etat()).toMatchObject({ premier: 20400, jours: [0, 1, 5], tuto: true, migration: 1, acquisition: { source: 'fb', campagne: 'noel' } });
    expect(etat()).not.toHaveProperty('acq');
    m.session();
    expect(recus[0]!.props).toMatchObject({ nouveau: false, source: 'fb', campagne: 'noel' });
    // ouvertures suivantes : plus jamais appelée
    banc({ migrer }, brut);
    banc({ migrer }, brut);
    expect(migrer).toHaveBeenCalledTimes(1);
  });
  it('versionMigration plus grande : refaite une fois ; null, erreur ou état invalide : laissé tel quel mais compté', () => {
    const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify({ ...SURVIVORS, migration: 1 })]]));
    const deux = vi.fn(() => null);
    banc({ migrer: deux, versionMigration: 2 }, brut);
    banc({ migrer: deux, versionMigration: 2 }, brut);
    expect(deux).toHaveBeenCalledTimes(1);
    expect(banc({}, brut).etat()).toMatchObject({ acq: SURVIVORS.acq, migration: 2 });
    for (const migrer of [() => { throw new Error('x'); }, () => ({ jours: 'non' }) as never]) {
      const b = fauxStorage(new Map([['essai.mesure', JSON.stringify(SURVIVORS)]]));
      const { etat } = banc({ migrer }, b);
      expect(etat()).toMatchObject({ premier: 20400, acq: SURVIVORS.acq, migration: 1 });
    }
  });
  it('la copie donnée à migrer ne touche pas l’état si elle lève', () => {
    const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify(SURVIVORS)]]));
    const { etat } = banc({ migrer: e => { e.jours.push(99); throw new Error('x'); } }, brut);
    expect(etat().jours).toEqual([0, 1, 5]);
  });
  it('joueur neuf : marqué sans appel ; sans migrer : rien de changé (pas de champ migration)', () => {
    const migrer = vi.fn(versKit);
    const brut = fauxStorage();
    banc({ migrer }, brut);
    expect(migrer).not.toHaveBeenCalled();
    expect(banc({}, brut).etat()).toMatchObject({ migration: 1 });
    const sans = fauxStorage(new Map([['essai.mesure', JSON.stringify(SURVIVORS)]]));
    banc({}, sans).m.session();
    expect(JSON.parse(sans.m.get('essai.mesure')!)).not.toHaveProperty('migration');
  });
  it('après convertir : migrer passe aussi sur l’état converti', () => {
    const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify({ ouvertures: [20400] })]]));
    const { etat } = banc({
      convertir: () => ({ premier: 20400, jours: [0] }),
      migrer: e => ({ ...e, ajoute: true }),
    }, brut);
    expect(etat()).toMatchObject({ premier: 20400, ajoute: true, migration: 1 });
  });
});

describe('ancienRefusDansEtat : refus rangé dans la clé de l’état (Orbitum : orbitum.mesure = "0")', () => {
  const ouvrir = (valeur: string, o: Partial<OptionsMesure>, avant: [string, string][] = []) => {
    const brut = fauxStorage(new Map([['orbitum.mesure', valeur], ...avant]));
    const stockage = creerStockage(() => brut);
    const recus: Evenement[] = [];
    const m = new Mesure({ jeu: 'orbitum', now: () => T0, envoyer: e => recus.push(e), contexte: () => CTX, stockage, ...o });
    m.session();
    return { m, brut, recus };
  };
  it('"0" = coupée, "1" = active ; l’état repart de zéro au format du kit', () => {
    const a = ouvrir('0', { ancienRefusDansEtat: v => v === '0' });
    expect(a.m.envoi.actif()).toBe(false);
    expect(a.brut.m.get('orbitum.mesureEnvoi')).toBe('non');
    expect(JSON.parse(a.brut.m.get('orbitum.mesure')!)).toMatchObject({ premier: expect.any(Number), jours: [0] });
    const b = ouvrir('1', { ancienRefusDansEtat: v => v === '0' });
    expect(b.m.envoi.actif()).toBe(true);
    expect(b.brut.m.get('orbitum.mesureEnvoi')).toBe('oui');
  });
  it('vrai : règle de ancienneValeurCoupee ; un réglage plus récent (ancienneCleCoupee ou cleEnvoi) l’emporte', () => {
    expect(ouvrir('0', { ancienRefusDansEtat: true, ancienneValeurCoupee: '0' }).m.envoi.actif()).toBe(false);
    expect(ouvrir('oui', { ancienRefusDansEtat: true }).m.envoi.actif()).toBe(false);
    const r = ouvrir('0', { ancienRefusDansEtat: true, ancienneCleCoupee: 'orbitum.mesure.envoi', ancienneValeurCoupee: v => v === '0' }, [['orbitum.mesure.envoi', '1']]);
    expect(r.m.envoi.actif()).toBe(true);
    expect(r.brut.m.has('orbitum.mesure.envoi')).toBe(false);
    expect(ouvrir('0', { ancienRefusDansEtat: v => v === '0' }, [['orbitum.mesureEnvoi', 'oui']]).m.envoi.actif()).toBe(true);
  });
  it('un état JSON n’est pas touché ; sans l’option : comme en 0.6.0 (valeur écrasée, mesure active)', () => {
    const etat = JSON.stringify({ premier: 20400, jours: [0], parties: {}, signales: [] });
    const brut = fauxStorage(new Map([['orbitum.mesure', etat]]));
    const e = creerEnvoi({ jeu: 'orbitum', stockage: creerStockage(() => brut), ancienRefusDansEtat: () => true });
    expect(e.actif()).toBe(true);
    expect(brut.m.get('orbitum.mesure')).toBe(etat);
    const sans = ouvrir('0', {});
    expect(sans.m.envoi.actif()).toBe(true);
    expect(sans.brut.m.has('orbitum.mesureEnvoi')).toBe(false);
  });
});

describe('estAppAndroid inchangé', () => {
  it('TWA (android-app://, ?source=twa) ou natif Android', () => {
    expect(estAppAndroid({ ...CTX, referrer: 'android-app://com.orbite.x' })).toBe(true);
    expect(estAppAndroid({ ...CTX, url: 'https://jeu.orbitestudio.com/?source=twa' })).toBe(true);
    expect(estAppAndroid({ ...CTX, natif: true })).toBe(true);
    expect(estAppAndroid({ ...CTX, natif: true, ios: true })).toBe(false);
    expect(estAppAndroid(CTX)).toBe(false);
  });
});
