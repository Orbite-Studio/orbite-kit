import { beforeAll, describe, expect, it } from 'vitest';
import { creerVerificateur, enTetesCors, repondreVerification } from '../src/serveur';

// Tests de Tuileau (server/achats.mjs), contre une API Google simulée ; plus la signature du JWT, vérifiée.
const ALGO = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
let CLE = '';
let publique: CryptoKey;
beforeAll(async () => {
  const p = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
  publique = p.publicKey;
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', p.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  CLE = JSON.stringify({ client_email: 'verif@exemple.iam.gserviceaccount.com', private_key: pem });
});
const JETON = 'jeton-achat-0123456789abcdef';
let cle: string | undefined;
const verifier = creerVerificateur({ paquet: 'com.orbitestudio.tuileau', definitifs: ['tuileau_complet'], consommables: ['tuileau_pieces_s'],
  compteService: () => cle, journal: () => {} });

function google(achat: Record<string, unknown> | number) {
  const appels: string[] = [];
  const corps: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    appels.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.startsWith('https://oauth2.googleapis.com/token')) { corps.push(String(init?.body)); return new Response(JSON.stringify({ access_token: 'acces', expires_in: 3600 })); }
    if (url.endsWith(':acknowledge')) return new Response('{}');
    if (typeof achat === 'number') return new Response('{}', { status: achat });
    return new Response(JSON.stringify(achat));
  }) as unknown as typeof fetch;
  return { f, appels, corps };
}
const avec = async <T>(f: () => Promise<T>) => { cle = CLE; verifier.oublierJeton(); try { return await f(); } finally { cle = undefined; } };

describe('vérification des achats Google Play (serveur)', () => {
  it('sans compte de service : non configuré (503), aucun appel à Google', async () => {
    const g = google({ purchaseState: 0 });
    expect(await verifier('tuileau_complet', JETON, g.f)).toMatchObject({ ok: false, statut: 503, raison: 'non-configure' });
    expect(g.appels).toEqual([]);
    expect(verifier.configure()).toBe(false);
  });

  it('achat payé : OK, confirmé s\'il ne l\'était pas ; JWT signé RS256 valable ; jeton d\'accès réutilisé', () => avec(async () => {
    const g = google({ purchaseState: 0, acknowledgementState: 0 });
    expect(await verifier('tuileau_complet', JETON, g.f)).toEqual({ ok: true, statut: 200 });
    expect(g.appels.some((a) => a.startsWith('GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.orbitestudio.tuileau/purchases/products/tuileau_complet/tokens/'))).toBe(true);
    expect(g.appels.some((a) => a.endsWith(':acknowledge'))).toBe(true);
    const jwt = new URLSearchParams(g.corps[0]).get('assertion')!.split('.');
    const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    expect(JSON.parse(new TextDecoder().decode(dec(jwt[1]!)))).toMatchObject({ iss: 'verif@exemple.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/androidpublisher' });
    expect(await crypto.subtle.verify(ALGO, publique, dec(jwt[2]!), new TextEncoder().encode(`${jwt[0]}.${jwt[1]}`))).toBe(true);
    await verifier('tuileau_complet', JETON, g.f);
    expect(g.appels.filter((a) => a.includes('oauth2')).length).toBe(1);
  }));

  it('faux jeton, annulé, en attente : refusés', () => avec(async () => {
    expect(await verifier('tuileau_complet', JETON, google(404).f)).toMatchObject({ ok: false, raison: 'inconnu' });
    expect(await verifier('tuileau_complet', JETON, google({ purchaseState: 1 }).f)).toMatchObject({ ok: false, raison: 'annule' });
    expect(await verifier('tuileau_complet', JETON, google({ purchaseState: 2 }).f)).toMatchObject({ ok: false, raison: 'en-attente' });
  }));

  it('consommable : jamais confirmé ici, refusé s\'il est déjà consommé (jeton rejoué)', () => avec(async () => {
    const g = google({ purchaseState: 0, consumptionState: 0, acknowledgementState: 0 });
    expect(await verifier('tuileau_pieces_s', JETON, g.f)).toEqual({ ok: true, statut: 200 });
    expect(g.appels.some((a) => a.endsWith(':acknowledge'))).toBe(false);
    expect(await verifier('tuileau_pieces_s', JETON, google({ purchaseState: 0, consumptionState: 1 }).f)).toMatchObject({ ok: false, raison: 'consomme' });
  }));

  it('produit inconnu ou jeton mal formé : 400 ; Google en panne ou injoignable : 502', () => avec(async () => {
    expect((await verifier('autre_jeu_complet', JETON, google({ purchaseState: 0 }).f)).statut).toBe(400);
    expect((await verifier('tuileau_complet', 'court', google({ purchaseState: 0 }).f)).statut).toBe(400);
    expect((await verifier('tuileau_complet', JETON, google(500).f)).statut).toBe(502);
    const panne = (async (u: string) => { if (String(u).includes('oauth2')) return new Response('{"access_token":"a"}'); throw new Error('réseau'); }) as unknown as typeof fetch;
    expect(await verifier('tuileau_complet', JETON, panne)).toMatchObject({ ok: false, raison: 'google', statut: 502 });
  }));

  it('réponse HTTP attendue par orbite-kit/achats, et CORS de l\'application seulement', async () => {
    expect(await repondreVerification(verifier, { produit: 'tuileau_complet', jeton: JETON })).toEqual({ statut: 503, corps: { erreur: 'verification_indisponible' } });
    await avec(async () => {
      const v = creerVerificateur({ paquet: 'p', definitifs: ['x'], consommables: [], compteService: () => CLE, fetch: google(404).f, journal: () => {} });
      expect(await repondreVerification(v, { produit: 'x', jeton: JETON })).toEqual({ statut: 200, corps: { ok: false, raison: 'inconnu' } });
      expect(await repondreVerification(v, null)).toEqual({ statut: 400, corps: { ok: false, raison: 'invalide' } });
    });
    expect(enTetesCors('https://localhost')['Access-Control-Allow-Origin']).toBe('https://localhost');
    expect(enTetesCors('https://pirate.example')).toEqual({});
  });
});
