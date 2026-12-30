// @vitest-environment jsdom
// Remontées de Baragouin (TWA) sur la 0.7.0.
import { describe, expect, it } from 'vitest';
import { Mesure, type Contexte, type Evenement } from '../src/mesure';
import { estTwa } from '../src/plateforme';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const CTX: Contexte = { url: 'https://baragouin.orbitestudio.com/', referrer: '', langue: 'fr', tactile: true, natif: false, ios: false } as Contexte;
const ouvrir = (recus: Evenement[], o: Record<string, unknown> = {}) =>
  new Mesure({ jeu: 'b', now: () => Date.UTC(2026, 11, 30, 10), envoyer: (e: Evenement) => recus.push(e), contexte: () => CTX,
    stockage: creerStockage(() => fauxStorage(new Map())), ...o } as never);

describe('mesure (Baragouin)', () => {
  it('jourPartout: false : « jour » seulement dans session', () => {
    const r: Evenement[] = [];
    const m = ouvrir(r, { jourPartout: false });
    m.session(); m.partieDebut();
    expect(r.find((e) => e.nom === 'session')!.props).toHaveProperty('jour');
    expect(r.find((e) => e.nom === 'partie_debut')!.props).not.toHaveProperty('jour');
    const d: Evenement[] = [];
    const n = ouvrir(d);
    n.session(); n.partieDebut();
    expect(d.find((e) => e.nom === 'partie_debut')!.props).toHaveProperty('jour');
  });
  it('connu : joueur d’avant la mesure, pas compté nouveau', () => {
    const r: Evenement[] = [];
    ouvrir(r, { connu: () => true }).session();
    expect(r[0]!.props.nouveau).toBe(false);
    expect(r[0]!.props.source).toBe('inconnue');
    const s: Evenement[] = [];
    ouvrir(s).session();
    expect(s[0]!.props.nouveau).toBe(true);
  });
});

describe('plateforme : TWA reconnue par la Digital Goods API', () => {
  it('getDigitalGoodsService présent → TWA', () => {
    sessionStorage.clear();
    expect(estTwa()).toBe(false);
    (globalThis as Record<string, unknown>).getDigitalGoodsService = () => null;
    try { expect(estTwa()).toBe(true); } finally { delete (globalThis as Record<string, unknown>).getDigitalGoodsService; sessionStorage.clear(); }
  });
});
