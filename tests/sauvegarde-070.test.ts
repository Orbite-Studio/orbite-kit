// Corrections reportées de 0.7.0 : sauvegarde (attente max, appareil neuf, copie serveur) et compte Orbite
// (déliaison sur les seules réponses « appareil délié », rattachement en cours gardé face à un retour égaré).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creerSauvegarde, emplacementUnique, stockageMemoire, type Transport } from '../src/sauvegarde';
import { compteOrbite, type Lieu } from '../src/compte-v3';
import { creerCompte } from '../src/compte';
import type { Reponse } from '../src/compte';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

type Ligne = { revision: number; donnees: Record<string, unknown>; maj: string };
const ok = (corps: Record<string, unknown>): Reponse => ({ ok: true, statut: 200, corps });

/** Site en mémoire, vu par le Transport. */
function fauxTransport() {
  const lignes = new Map<string, Ligne>();
  const appels: string[] = [];
  const vue = (e: string, l: Ligne) => ({ emplacement: e, revision: l.revision, maj: l.maj, supprime: false, donnees: l.donnees });
  const t: Transport = {
    relie: () => true,
    lister: async () => { appels.push('lister'); return ok({ sauvegardes: [...lignes].map(([e, l]) => vue(e, l)) }); },
    ecrire: async (e, revision, donnees) => {
      appels.push(`ecrire:${e}`);
      const l = lignes.get(e);
      if ((l?.revision ?? 0) !== revision) return { ok: false, statut: 409, corps: { sauvegarde: l ? vue(e, l) : null } };
      const maj = new Date().toISOString();
      lignes.set(e, { revision: revision + 1, donnees, maj });
      return ok({ revision: revision + 1, maj });
    },
    supprimer: async () => ok({ revision: 0 }),
  };
  return { t, lignes, appels };
}

interface Partie { n: number }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 30, 10));
});
afterEach(() => vi.useRealTimers());

describe('sauvegarde 0.7.0', () => {
  function monter(o: { attenteMaxMs?: number } = {}) {
    const site = fauxTransport();
    let partie: Partie | null = { n: 0 };
    const adopter = vi.fn((d: Partie) => { partie = d; return 'repris' as const; });
    const fusionner = vi.fn((a: Partie, b: Partie) => ({ n: Math.max(a.n, b.n) }));
    const s = creerSauvegarde<Partie>({
      cle: 'x:nuage', transport: site.t, format: 1, stockage: stockageMemoire(), evenements: () => null,
      emplacements: emplacementUnique({ lire: () => partie, ecrire: (d) => { partie = d; }, vide: (d) => d.n === 0, adopter }),
      decoder: (d) => d as Partie, fusionner, ...o,
    });
    return { s, site, adopter, fusionner, jouer: (n: number) => { partie = { n }; s.noterModification('principal'); }, partie: () => partie };
  }

  it('enregistrements rapprochés : envoi au plus tard attenteMaxMs (30 s) après la première modification', async () => {
    const x = monter();
    await x.s.synchroniser();
    x.site.appels.length = 0;
    for (let i = 1; i <= 40; i++) { x.jouer(i); await vi.advanceTimersByTimeAsync(1000); if (i === 29) expect(x.site.appels).toEqual([]); }
    expect(x.site.appels.filter((a) => a.startsWith('ecrire')).length).toBeGreaterThanOrEqual(1);
    expect(x.site.appels.indexOf('lister')).toBeGreaterThanOrEqual(0);
  });

  it('attenteMaxMs: Infinity : l’ancien comportement (envoi 4 s après la dernière modification)', async () => {
    const x = monter({ attenteMaxMs: Infinity });
    await x.s.synchroniser();
    x.site.appels.length = 0;
    for (let i = 1; i <= 40; i++) { x.jouer(i); await vi.advanceTimersByTimeAsync(1000); }
    expect(x.site.appels).toEqual([]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(x.site.appels).toContain('ecrire:principal');
  });

  it('modification notée avant la première synchro après liaison : la partie en ligne passe quand même par adopter', async () => {
    const x = monter();
    x.site.lignes.set('principal', { revision: 3, donnees: { format: 1, partie: { n: 50 } }, maj: '2026-12-29T10:00:00.000Z' });
    x.jouer(2); // le jeu enregistre avant que la synchro de démarrage ait tourné
    await x.s.synchroniser();
    expect(x.adopter).toHaveBeenCalledWith({ n: 50 });
    expect(x.fusionner).not.toHaveBeenCalled();
    expect(x.partie()).toEqual({ n: 50 });
  });

  it('copie tenue par un serveur : stockage en mémoire, aucun écouteur d’onglet', async () => {
    const site = fauxTransport();
    const cible = { addEventListener: vi.fn() };
    const evenements = vi.fn(() => cible);
    const memoire = stockageMemoire();
    let partie: Partie = { n: 1 };
    const s = creerSauvegarde<Partie>({
      cle: 'srv:nuage', transport: site.t, format: 1, stockage: memoire, evenements, ecouterOnglet: false,
      emplacements: emplacementUnique({ lire: () => partie, ecrire: (d) => { partie = d; }, adopter: () => 'repris' }),
      decoder: (d) => d as Partie, fusionner: (a) => a,
    });
    s.demarrer();
    await vi.advanceTimersByTimeAsync(0);
    expect(evenements).not.toHaveBeenCalled();
    expect(cible.addEventListener).not.toHaveBeenCalled();
    expect(site.lignes.get('principal')?.revision).toBe(1);
    expect(memoire.json<{ emplacements: Record<string, unknown> }>('srv:nuage', { emplacements: {} }).emplacements.principal).toBeDefined();
    // par défaut, les écouteurs restent
    const s2 = creerSauvegarde<Partie>({
      cle: 'b', transport: fauxTransport().t, format: 1, stockage: stockageMemoire(), evenements: () => cible,
      emplacements: emplacementUnique<Partie>({ lire: () => null, ecrire: () => {}, adopter: () => 'repris' }), decoder: (d) => d as Partie, fusionner: (a) => a,
    });
    s2.demarrer();
    expect(cible.addEventListener.mock.calls.map((c) => c[0])).toEqual(['visibilitychange', 'online']);
  });
});

describe('compte v3 0.7.0', () => {
  const ORBITE = 'https://orbitestudio.com';
  function monter(reponse: () => Response) {
    const m = stockageMemoire();
    const appels: string[] = [];
    const lieu: Lieu & { assigne?: string } = {
      origin: 'https://x.orbitestudio.com', pathname: '/', search: '',
      assign(u) { lieu.assigne = u; }, nettoyer() { lieu.search = ''; },
    };
    const c = compteOrbite({
      jeu: 'x', nom: 'X', prefixeAppareil: 'x-', cles: { lien: 'l', appareil: 'a', retour: 'r' }, stockage: m, orbite: ORBITE, lieu: () => lieu,
      fetch: (async (u: string) => { appels.push(String(u).replace(ORBITE, '')); return reponse(); }) as unknown as typeof fetch,
    });
    return { c, m, appels, lieu };
  }
  const json = (statut: number, corps: unknown) => () => new Response(JSON.stringify(corps), { status: statut });

  it('404 de route (introuvable) ou sans JSON : le lien reste ; 404 lien_revoque / compte_inconnu et 401 : délié', async () => {
    for (const r of [json(404, { error: 'introuvable' }), () => new Response('<html>Not Found</html>', { status: 404 })]) {
      const x = monter(r);
      x.c.adopter({ compte: 'c', email: '', jeton: 'j'.repeat(24) });
      let delie = 0;
      x.c.surDelie(() => delie++);
      expect(await x.c.droits()).toEqual({ etat: 'injoignable' });
      expect(await x.c.verifier()).toBe('injoignable');
      expect((await x.c.sauvegardes.lister()).corps.revoque).toBeUndefined();
      expect(x.c.lien()).not.toBeNull();
      expect(delie).toBe(0);
    }
    for (const r of [json(404, { error: 'lien_revoque' }), json(404, { error: 'compte_inconnu' }), json(401, { error: 'jeton_invalide' })]) {
      const x = monter(r);
      x.c.adopter({ compte: 'c', email: '', jeton: 'j'.repeat(24) });
      expect(await x.c.droits()).toEqual({ etat: 'revoque' });
      expect(x.c.lien()).toBeNull();
    }
  });

  it('un retour égaré ou répété n’efface pas le rattachement en cours ; le bon retour le termine', async () => {
    const x = monter(json(200, { compte: 'c', email: 'k***', jeton: 'jeton-abcdefghijklmnopqrstuv' }));
    await x.c.relier();
    const etat = new URL(x.lieu.assigne ?? '').searchParams.get('etat');
    expect(await x.c.terminerRetour('https://x.orbitestudio.com/?orbite=retour&code=c1&etat=autre')).toEqual({ ok: false, raison: 'etat' });
    expect(await x.c.terminerRetour('https://x.orbitestudio.com/?orbite=retour')).toEqual({ ok: false, raison: 'etat' });
    expect(x.m.get('r')).not.toBeNull();
    expect(x.appels).toEqual([]);
    const r = await x.c.terminerRetour(`https://x.orbitestudio.com/?orbite=retour&code=c1&etat=${etat}`);
    expect(r?.ok).toBe(true);
    expect(x.m.get('r')).toBeNull();
    // le même retour une seconde fois : refusé, sans nouvel échange
    expect(await x.c.terminerRetour(`https://x.orbitestudio.com/?orbite=retour&code=c1&etat=${etat}`)).toEqual({ ok: false, raison: 'etat' });
    expect(x.appels).toEqual(['/api/v2/appareils/echanger']);
  });

  it('compte v1 : un retour avec un autre état garde l’état attendu', async () => {
    const sess = fauxStorage();
    sess.setItem('e', 'e1');
    const lieu: Lieu = { origin: 'https://jeu.orbitestudio.com', pathname: '/', search: '?orbite=retour&code=abcdefgh123&etat=autre', assign() {}, nettoyer() {} };
    const c = creerCompte({
      jeu: 'plume', cles: { lien: 'l', appareil: 'a', etat: 'e' }, prefixeAppareil: 'pp-', stockage: creerStockage(() => fauxStorage()),
      session: creerStockage(() => sess), fetch: (async () => new Response('{}')) as unknown as typeof fetch, lieu: () => lieu,
    });
    expect(await c.terminerRetour()).toEqual({ ok: false, raison: 'etat' });
    expect(sess.getItem('e')).toBe('e1');
  });
});
