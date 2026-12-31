import { describe, expect, it } from 'vitest';
import { graineDe, hasard, melanger } from '../src/hasard';
import {
  CADEAUX, atteint, avancee, cadeauDuJour, cadeauVisible, compter, connexionDepuisCompteur, connexionDepuisNumero, connexionDuJour,
  connexionNeuve, creerQuotidien, defiNeuf, defiReussi, jourDeNumero, lireConnexion, numeroDeJour, numeroDefi, objectifsAJour,
  objectifsDepuisMissions, objectifsDuJour, objectifsNeufs, reclamerCadeau, reclamerObjectif, serieActuelle, serieAu, serieDefi,
  serieDepuisBaragouin, serieDepuisJours, serieJouee, serieNeuve, type EtatConnexion, type Objectif,
} from '../src/quotidien';

/** Prend le cadeau chaque jour de `jours` ; rend les cadeaux reçus et l'état final. */
function suite<R>(jours: string[], cadeaux?: readonly R[], e: EtatConnexion = connexionNeuve()) {
  const recus: R[] = [];
  for (const j of jours) {
    const r = reclamerCadeau(e, cadeaux, j)!;
    recus.push(r.cadeau);
    e = r.etat;
  }
  return { recus, e };
}
const jours = (debut: string, n: number) => Array.from({ length: n }, (_, i) => jourDeNumero(numeroDeJour(debut) + i));

describe('cadeau de connexion', () => {
  it('7 jours d\'affilée puis le cycle recommence', () => {
    expect(suite(jours('2026-12-28', 9)).recus).toEqual([20, 30, 40, 50, 60, 80, 150, 20, 30]);
  });
  it('un jour manqué, ou le cadeau d\'hier pas pris : retour au jour 1', () => {
    const { e } = suite(['2027-01-01', '2027-01-02']);
    expect(reclamerCadeau(e, CADEAUX, '2027-01-04')!.cadeau).toBe(20);
    const vu = connexionDuJour(e, '2027-01-03'); // venu sans prendre
    expect(vu.rang).toBe(2);
    expect(connexionDuJour(vu, '2027-01-04').rang).toBe(0);
  });
  it('une seule fois par jour, visible dès la 2e session', () => {
    const r = reclamerCadeau(connexionNeuve(), CADEAUX, '2027-01-01')!;
    expect(reclamerCadeau(r.etat, CADEAUX, '2027-01-01')).toBeNull();
    expect(cadeauDuJour(r.etat, CADEAUX, '2027-01-01').dispo).toBe(false);
    expect(cadeauVisible(1, connexionNeuve())).toBe(false);
    expect(cadeauVisible(2, connexionNeuve())).toBe(true);
    expect(cadeauVisible(2, r.etat)).toBe(false);
  });
  it('cadeaux typés (Guinguelune) et cycle d\'une autre longueur', () => {
    const typés = [{ quoi: 'energie', n: 20 }, { quoi: 'pieces', n: 25 }, { quoi: 'coffre', n: 1 }] as const;
    expect(suite(jours('2027-01-01', 4), typés).recus.map(c => c.quoi)).toEqual(['energie', 'pieces', 'coffre', 'energie']);
  });
  it('état des sauvegardes existantes relu tel quel', () => {
    // Interligne, Écluse, Teinte… : { dernierJour, rang, reclame }
    const ancien = lireConnexion({ dernierJour: '2027-01-03', rang: 3, reclame: true });
    expect(reclamerCadeau(ancien, CADEAUX, '2027-01-04')!.cadeau).toBe(60);
    expect(lireConnexion('abîmé')).toEqual(connexionNeuve());
    expect(lireConnexion({ dernierJour: 12, rang: -1 })).toEqual(connexionNeuve());
  });
  it('Frontière : { last, count } garde le jour du calendrier', () => {
    const e = connexionDepuisCompteur({ last: '2027-01-03', count: 9 });
    expect(e).toEqual({ dernierJour: '2027-01-03', rang: 1, reclame: true });
    // Frontière : jour ((9 + 1 − 1) % 7) + 1 = 3 demain
    expect(reclamerCadeau(e, CADEAUX, '2027-01-04')!.rang + 1).toBe(3);
    expect(connexionDepuisCompteur(undefined)).toEqual(connexionNeuve());
  });
  it('Guinguelune : { jour, serie } en numéros de jour', () => {
    const n = numeroDeJour('2027-01-03');
    expect(jourDeNumero(n)).toBe('2027-01-03');
    const e = connexionDepuisNumero({ jour: n, serie: 7 });
    expect(reclamerCadeau(e, CADEAUX, '2027-01-04')!.rang).toBe(0); // serie % 7, comme rangCadeau
    expect(reclamerCadeau(connexionDepuisNumero({ jour: n, serie: 2 }), CADEAUX, '2027-01-04')!.rang).toBe(2);
    expect(connexionDepuisNumero({ jour: -1, serie: 0 })).toEqual(connexionNeuve());
  });
});

describe('objectifs du jour', () => {
  type T = 'grilles' | 'bonus' | 'mots' | 'longs' | 'sansAide' | 'defi';
  const CATALOGUE: Objectif<T>[] = [
    { type: 'grilles', cible: 3, gain: 25 }, { type: 'bonus', cible: 10, gain: 30 }, { type: 'mots', cible: 25, gain: 25 },
    { type: 'longs', cible: 3, gain: 30 }, { type: 'sansAide', cible: 2, gain: 30 }, { type: 'defi', cible: 1, gain: 25 },
  ];
  it('même tirage que les copies des jeux (graine « objectifs:jour », mélange en place)', () => {
    for (const j of ['2026-12-31', '2027-01-01', '2027-06-15']) {
      const copie = melanger(hasard(graineDe(`objectifs:${j}`)), CATALOGUE.filter(o => o.type !== 'longs')).slice(0, 3);
      expect(objectifsDuJour(CATALOGUE.filter(o => o.type !== 'longs'), j)).toEqual(copie);
    }
    expect(objectifsDuJour(CATALOGUE, '2027-01-01')).toEqual(objectifsDuJour(CATALOGUE, '2027-01-01'));
    expect(objectifsDuJour(CATALOGUE, '2027-01-01', 2)).toHaveLength(2);
  });
  it('compter, atteint, payer une fois, repartir chaque jour', () => {
    let e = objectifsAJour(objectifsNeufs<T>(), '2027-01-01');
    e = compter(e, { grilles: 1, sansAide: 1 });
    e = compter(e, { grilles: 2, mots: Number.NaN });
    const o = CATALOGUE[0]!;
    expect(e.progres).toEqual({ grilles: 3, sansAide: 1 });
    expect(atteint(e, o)).toBe(true);
    expect(avancee(compter(e, { grilles: 5 }), o)).toBe(3);
    expect(reclamerObjectif(e, CATALOGUE[4]!)).toBeNull();
    const paye = reclamerObjectif(e, o)!;
    expect(paye.reclames).toEqual(['grilles']);
    expect(reclamerObjectif(paye, o)).toBeNull();
    expect(objectifsAJour(paye, '2027-01-01')).toBe(paye);
    expect(objectifsAJour(paye, '2027-01-02')).toEqual({ jour: '2027-01-02', progres: {}, reclames: [] });
  });
  it('missions de Guinguelune', () => {
    const n = numeroDeJour('2027-01-01');
    expect(objectifsDepuisMissions<'fusion' | 'servir' | 'energie'>({ jour: n, faits: { fusion: 12, servir: 5, energie: 0 }, pris: ['servir'] }))
      .toEqual({ jour: '2027-01-01', progres: { fusion: 12, servir: 5, energie: 0 }, reclames: ['servir'] });
    expect(objectifsDepuisMissions({ jour: -1 })).toEqual(objectifsNeufs());
  });
});

describe('défi du jour', () => {
  it('numéro, série, meilleur score', () => {
    expect(numeroDefi('2026-11-30', '2026-11-30')).toBe(1);
    expect(numeroDefi('2027-01-01', '2026-11-30')).toBe(33);
    expect(numeroDefi('2026-01-01', '2026-11-30')).toBe(1);
    let e = defiReussi(defiNeuf(), '2027-01-01', 90);
    e = defiReussi(e, '2027-01-01', 70);
    e = defiReussi(e, '2027-01-01', 80);
    expect(e).toEqual({ dernier: '2027-01-01', serie: 1, meilleurs: { '2027-01-01': 70 } });
    e = defiReussi(e, '2027-01-02', 50);
    expect(e.serie).toBe(2);
    expect(serieDefi(e, '2027-01-03')).toBe(2);
    expect(serieDefi(e, '2027-01-04')).toBe(0);
    expect(defiReussi(e, '2027-01-05', 10).serie).toBe(1);
    expect(defiReussi(defiReussi(defiNeuf(), 'x', 3, 'max'), 'x', 5, 'max').meilleurs.x).toBe(5);
  });
  it('série tirée des jours réussis (Écluse)', () => {
    const faits = { '2026-12-30': 1, '2026-12-31': 1, '2027-01-01': 1, '2026-12-28': 1 };
    expect(serieDepuisJours(faits, '2027-01-01')).toBe(3);
    expect(serieDepuisJours(faits, '2027-01-02')).toBe(3);
    expect(serieDepuisJours(faits, '2027-01-03')).toBe(0);
  });
});

describe('série de jours joués', () => {
  it('sans joker (Palissandre)', () => {
    let e = serieNeuve();
    for (const j of ['2027-01-01', '2027-01-02', '2027-01-02', '2027-01-03']) e = serieJouee(e, j);
    expect(e).toEqual({ dernierJour: '2027-01-03', longueur: 3, record: 3 });
    expect(serieActuelle(e, '2027-01-04')).toBe(3);
    expect(serieActuelle(e, '2027-01-05')).toBe(0);
    e = serieJouee(e, '2027-01-06');
    expect(e).toEqual({ dernierJour: '2027-01-06', longueur: 1, record: 3 });
    expect(serieJouee(e, '2027-01-01')).toBe(e); // horloge reculée
  });
  it('avec jokers (Baragouin)', () => {
    let e = serieNeuve(1);
    e = serieJouee(e, '2027-01-01');
    e = serieJouee(e, '2027-01-03'); // un jour manqué, sauvé par le joker
    expect(e).toMatchObject({ longueur: 2, jokers: 0, proteges: ['2027-01-02'] });
    expect(serieAu(e, '2027-01-05')).toEqual({ longueur: 0, faitAujourdhui: false, jokersEnJeu: 0 });
    for (const j of ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']) e = serieJouee(e, j);
    expect(e).toMatchObject({ longueur: 7, jokers: 1, record: 7 }); // un joker gagné à 7 jours
    const b = serieDepuisBaragouin({ longueur: 4, dernier: '2027-01-08', record: 9, jokers: 2, proteges: ['2027-01-02'] });
    expect(b).toEqual({ dernierJour: '2027-01-08', longueur: 4, record: 9, jokers: 2, proteges: ['2027-01-02'] });
    expect(serieAu(b, '2027-01-11')).toEqual({ longueur: 4, faitAujourdhui: false, jokersEnJeu: 2 });
    expect(serieDepuisBaragouin(null)).toEqual(serieNeuve(1));
  });
});

describe('creerQuotidien', () => {
  it('lie cadeaux, catalogue et jour du jeu', () => {
    let ms = Date.parse('2027-01-01T12:00:00Z');
    const q = creerQuotidien({ cadeaux: ['a', 'b'], catalogue: () => [{ type: 'x', cible: 1, gain: 5 }], maintenant: () => ms, jour: m => new Date(m).toISOString().slice(0, 10) });
    expect(q.jour()).toBe('2027-01-01');
    const r = q.reclamerCadeau(connexionNeuve())!;
    expect(r.cadeau).toBe('a');
    ms += 86_400_000;
    expect(q.cadeau(r.etat).cadeau).toBe('b');
    expect(q.objectifs()).toEqual([{ type: 'x', cible: 1, gain: 5 }]);
    expect(q.defiReussi(defiNeuf(), 12).dernier).toBe('2027-01-02');
    expect(q.serieJouee(serieNeuve()).longueur).toBe(1);
  });
  it('par défaut : pièces CADEAUX et jour local', () => {
    const q = creerQuotidien();
    expect(q.cadeau(connexionNeuve()).cadeau).toBe(20);
    expect(q.jour()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

import { connexionDepuisCompteur as cc, connexionDepuisNumero as cn, serieDepuisBaragouin as sb } from '../src/quotidien';
describe('convertisseurs rappelés', () => {
  it('un état déjà converti est rendu tel quel', () => {
    const a = cc({ last: '2026-12-30', count: 9 });
    expect(cc(a as never)).toEqual(a);
    const b = cn({ jour: 20000, serie: 3 });
    expect(cn(b as never)).toEqual(b);
    const c = sb({ longueur: 4, dernier: '2026-12-30', record: 6, jokers: 1, proteges: [] });
    expect(sb(c as never)).toEqual(c);
  });
});

import { cadeauDuJour as cdj, connexionDepuisNumero as cdn, jourDeNumero as jdn } from '../src/quotidien';
describe('horloge reculée (Guinguelune)', () => {
  it('jour antérieur au dernier : état inchangé, pas de cadeau', () => {
    const e = cdn({ jour: 20000, serie: 3 });
    const c = cdj(e, [1, 2, 3, 4, 5, 6, 7], jdn(19998));
    expect(c.dispo).toBe(false);
    expect(c.etat).toEqual(e);
    expect(c.rang).toBe(2);
  });
});
