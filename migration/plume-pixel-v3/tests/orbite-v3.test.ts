// Contrat v3 dans Plume : nouveau lien direct avec orbitestudio.com, sauvegarde en Bearer, passage automatique
// des appareils reliés en v1 (route /api/orbite/v3 du serveur), et cette route elle-même.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const COMPTE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const JOUEUR = 'pp-abcdefghijkl';
const vraiFetch = globalThis.fetch;

type Appel = { url: string; methode: string; auth: string | null; corps: unknown };
let appels: Appel[];
let m: Map<string, string>;
let lieu: { origin: string; pathname: string; search: string; assign: ReturnType<typeof vi.fn> };
let defis: Map<string, string>;
let produits: string[];
let reponseV3: unknown;

const s256 = async (t: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

beforeEach(() => {
  vi.resetModules();
  appels = [];
  m = new Map();
  defis = new Map();
  produits = [];
  reponseV3 = { compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-v3-du-serveur' };
  const stock = (x: Map<string, string>) => ({ getItem: (k: string) => x.get(k) ?? null, setItem: (k: string, v: string) => void x.set(k, v), removeItem: (k: string) => void x.delete(k) });
  vi.stubGlobal('localStorage', stock(m));
  vi.stubGlobal('sessionStorage', stock(new Map()));
  lieu = { origin: 'https://plume.orbitestudio.com', pathname: '/', search: '', assign: vi.fn() };
  vi.stubGlobal('location', lieu);
  vi.stubGlobal('history', { replaceState: () => { lieu.search = ''; } });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('fetch', async (u: string, init: RequestInit = {}) => {
    const url = String(u);
    const corps = init.body ? JSON.parse(String(init.body)) : undefined;
    appels.push({ url, methode: init.method ?? 'GET', auth: new Headers(init.headers).get('authorization'), corps });
    const rep = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status });
    if (url === '/api/sante') return rep({ orbite: true });
    if (url === '/api/orbite/v3') return rep(reponseV3);
    if (url === '/api/orbite/droits') return rep({ actif: true });
    if (url === 'https://orbitestudio.com/api/v2/appareils/echanger') {
      if ((await s256(corps.verificateur)) !== defis.get(corps.code)) return rep({ error: 'code_invalide' }, 400);
      return rep({ compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-v3-direct' });
    }
    if (url === 'https://orbitestudio.com/api/v2/droits') return rep({ compte: COMPTE, droits: produits.map((produit) => ({ produit, actif: true })) });
    if (url === 'https://orbitestudio.com/api/v2/sauvegardes' && (init.method ?? 'GET') === 'GET') return rep({ sauvegardes: [] });
    if (url === 'https://orbitestudio.com/api/v2/sauvegardes' && init.method === 'PUT') return rep({ emplacement: corps.emplacement, revision: 1, maj: '2026-12-30T12:00:00.000Z' });
    return rep({ error: 'introuvable' }, 404);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Plume en v3, côté jeu', () => {
  it('nouveau lien : directement avec orbitestudio.com, version complète débloquée, sauvegarde en Bearer', async () => {
    produits = ['plume:complet'];
    const o = await import('../src/orbite');
    const e = await import('../src/edition');
    o.relierCompte();
    await vi.waitFor(() => expect(lieu.assign).toHaveBeenCalled());
    const u = new URL(lieu.assign.mock.calls[0]?.[0] as string);
    expect(u.searchParams.get('retour')).toBe('https://plume.orbitestudio.com/?orbite=retour');
    defis.set('code-du-parent-123', u.searchParams.get('defi') ?? '');
    lieu.search = `?orbite=retour&code=code-du-parent-123&etat=${u.searchParams.get('etat')}`;
    const message = await o.reprendreOrbite();
    expect(message).toBe('Compte Orbite relié (k***@gmail.com). La version complète est débloquée.');
    expect(e.estComplet()).toBe(true);
    expect(appels.some((a) => a.url.startsWith('/api/orbite/'))).toBe(false); // aucun relais

    const store = await import('../src/store');
    const nuage = await import('../src/nuage');
    nuage.demarrerNuage(() => {});
    store.state.choisi = true;
    store.state.modules.sons.rounds = 5;
    store.save();
    await nuage.synchroniser();
    const put = appels.find((a) => a.methode === 'PUT');
    expect(put?.url).toBe('https://orbitestudio.com/api/v2/sauvegardes');
    expect(put?.auth).toBe('Bearer jeton-v3-direct');
    expect(nuage.etatNuage().etat).toBe('ok');
  });

  it('appareil relié en v1 : passe en v3 au démarrage, sans rien demander au parent', async () => {
    produits = ['plume:complet'];
    m.set('plume-et-pixel:orbite', JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com', lien: 'hmac-v1' }));
    m.set('plume-et-pixel:appareil', JOUEUR);
    const o = await import('../src/orbite');
    const e = await import('../src/edition');
    expect(await o.reprendreOrbite()).toBeNull();
    expect(appels[0]).toMatchObject({ url: '/api/orbite/v3', corps: { compte: COMPTE, joueur: JOUEUR, lien: 'hmac-v1' } });
    expect(m.has('plume-et-pixel:orbite')).toBe(false);
    expect(JSON.parse(m.get('plume-et-pixel:orbite-v3') ?? '{}')).toEqual({ compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-v3-du-serveur' });
    expect(appels.at(-1)).toMatchObject({ url: 'https://orbitestudio.com/api/v2/droits', auth: 'Bearer jeton-v3-du-serveur' });
    expect(e.estComplet()).toBe(true);
    expect(o.lienOrbite()).toEqual({ compte: COMPTE, email: 'k***@gmail.com' });
  });

  it('appareil relié en v1 mais délié depuis : lien oublié, version complète retirée', async () => {
    reponseV3 = { revoque: true };
    m.set('plume-et-pixel:orbite', JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com', lien: 'hmac-v1' }));
    m.set('plume-et-pixel:edition', JSON.stringify({ complet: true, source: 'orbite' }));
    const o = await import('../src/orbite');
    const e = await import('../src/edition');
    await o.reprendreOrbite();
    expect(o.lienOrbite()).toBeNull();
    expect(e.estComplet()).toBe(false);
  });

  it('serveur injoignable pendant le passage : le lien v1 reste et sert encore (relais)', async () => {
    reponseV3 = { erreur: 'orbitestudio.com injoignable' };
    m.set('plume-et-pixel:orbite', JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com', lien: 'hmac-v1' }));
    const o = await import('../src/orbite');
    const fetchAvant = globalThis.fetch;
    vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => (String(u) === '/api/orbite/v3' ? new Response('{}', { status: 502 }) : fetchAvant(u, init)));
    await o.reprendreOrbite();
    expect(m.has('plume-et-pixel:orbite')).toBe(true);
    expect(m.has('plume-et-pixel:orbite-v3')).toBe(false);
    expect(appels.some((a) => a.url === '/api/orbite/droits')).toBe(true);
  });
});

describe('Plume en v3, route serveur /api/orbite/v3', () => {
  const post = async (url: string, corps: unknown) => {
    const r = await vraiFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
    return { statut: r.status, corps: (await r.json()) as Record<string, unknown> };
  };
  it('donne un jeton v3 avec un jeton de lien valable ; refuse sans lui, même en transition', async () => {
    vi.unstubAllGlobals();
    process.env.ORBITE_LICENCES_SECRET = 'dev-plume';
    process.env.PLUME_EDITION_CLE = 'cle-de-test-assez-longue-pour-hmac-0123456789';
    const vers: { url: string; corps: unknown; auth: string | null }[] = [];
    let partieReliee = true;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (!u.startsWith('https://orbitestudio.com')) return vraiFetch(url, init);
      vers.push({ url: u, corps: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get('authorization') });
      if (u.endsWith('/liens/echanger')) return new Response(JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com' }));
      if (u.endsWith('/appareils/jeton')) return partieReliee ? new Response(JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-v3' })) : new Response('{"error":"lien_revoque"}', { status: 404 });
      return new Response('{}');
    });
    const { creerServeur } = await import('../server/index.mjs');
    const s = creerServeur().listen(0);
    await new Promise((r) => s.once('listening', r));
    const base = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    try {
      const { lien } = (await post(`${base}/api/orbite/relier`, { code: 'code-assez-long', joueur: JOUEUR })).corps as { lien: string };
      expect(await post(`${base}/api/orbite/v3`, { compte: COMPTE, joueur: JOUEUR, lien })).toEqual({ statut: 200, corps: { compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-v3' } });
      expect(vers.at(-1)).toEqual({ url: 'https://orbitestudio.com/api/v1/appareils/jeton', auth: 'Bearer dev-plume', corps: { compte: COMPTE, joueur: JOUEUR, nom: 'Plume & Pixel (cet appareil)' } });
      const n = vers.length;
      expect((await post(`${base}/api/orbite/v3`, { compte: COMPTE, joueur: JOUEUR, lien: 'faux' })).statut).toBe(403);
      expect((await post(`${base}/api/orbite/v3`, { compte: COMPTE, joueur: JOUEUR })).statut).toBe(403); // pas d'« ancien mode »
      expect(vers.length).toBe(n);
      partieReliee = false;
      expect((await post(`${base}/api/orbite/v3`, { compte: COMPTE, joueur: JOUEUR, lien })).corps).toEqual({ revoque: true });
    } finally {
      s.close();
      delete process.env.ORBITE_LICENCES_SECRET;
      delete process.env.PLUME_EDITION_CLE;
    }
  });
});
