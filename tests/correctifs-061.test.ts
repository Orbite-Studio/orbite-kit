// @vitest-environment jsdom
// Bugs remontés après la 0.6.0 (bilan de Progression system).
import { describe, expect, it } from 'vitest';
import { creerRappel, creerRappels, type PluginNotifications } from '../src/natif';
import { estTwa, dansAppli } from '../src/plateforme';
import { estAppAndroid } from '../src/mesure';
import { creerSauvegarde, emplacementUnique, type Transport } from '../src/sauvegarde';
import { creerStockage } from '../src/stockage';

const fs = (m = new Map<string, string>()) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });

function notif() {
  const prog: Record<string, unknown>[] = [];
  const n: PluginNotifications = {
    checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }),
    createChannel: async () => {}, cancel: async () => {},
    schedule: async (o) => { prog.push(...(o.notifications as Record<string, unknown>[])); return {}; },
  };
  return { n, prog };
}

describe('rappels : alarme inexacte (pas d’écran « Alarmes et rappels »)', () => {
  it('creerRappel et creerRappels demandent isExactNotification: false', async () => {
    const a = notif();
    await creerRappel({ charger: () => a.n, id: 1, canal: 'c', nomCanal: 'C', disponible: () => true }).programmer(18, 0, 't', 'x');
    const b = notif();
    await creerRappels({ charger: () => b.n, canal: 'c', nomCanal: 'C', disponible: () => true }).programmer([{ quand: Date.now() + 3_600_000, titre: 't', texte: 'x' }]);
    expect(a.prog[0]).toMatchObject({ isExactNotification: false });
    expect(b.prog[0]).toMatchObject({ isExactNotification: false });
  });
});

describe('TWA après rechargement', () => {
  it('le contexte de mesure reste « appli Android » ; estTwa et dansAppli exportés par plateforme', () => {
    sessionStorage.setItem('orbite.twa', '1');
    expect(estTwa()).toBe(true);
    expect(dansAppli()).toBe(true);
    expect(estAppAndroid({ url: 'https://jeu.orbitestudio.com/', referrer: '', natif: false, ios: false })).toBe(true);
    sessionStorage.clear();
    expect(estAppAndroid({ url: 'https://jeu.orbitestudio.com/', referrer: '', natif: false, ios: false })).toBe(false);
  });
});

describe('sauvegarde : jeton révoqué', () => {
  it('« délié », même si le jeu appelle oublier() pendant l’appel (surDelie du compte)', async () => {
    let s: ReturnType<typeof creerSauvegarde<{ n: number }>>;
    const t: Transport = {
      relie: () => true,
      lister: async () => { s.oublier(); return { ok: true, statut: 200, corps: { revoque: true } }; },
      ecrire: async () => ({ ok: true, statut: 200, corps: {} }), supprimer: async () => ({ ok: true, statut: 200, corps: {} }),
    };
    s = creerSauvegarde<{ n: number }>({ cle: 'k', transport: t, format: 1, stockage: creerStockage(() => fs()), decoder: (d) => d as { n: number },
      fusionner: (a) => a, emplacements: emplacementUnique({ lire: () => ({ n: 1 }), ecrire: () => {}, adopter: () => 'repris' }) });
    await s.synchroniser();
    expect(s.etat().etat).toBe('delie');
  });
});
