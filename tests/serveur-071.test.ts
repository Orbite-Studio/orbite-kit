import { beforeAll, describe, expect, it } from 'vitest';
import { creerVerificateur, ErreurGoogle, repondreVerification, type OptionsVerificateur } from '../src/serveur';

// Ajouts du vérificateur : abonnements (subscriptionsv2), erreurs de Google détaillées pour les remboursements.
const ALGO = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
let CLE = '';
beforeAll(async () => {
  const p = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', p.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  CLE = JSON.stringify({ client_email: 'verif@exemple.iam.gserviceaccount.com', private_key: pem });
});
const JETON = 'jeton-abonnement-0123456789abcdef';
const MAINTENANT = Date.parse('2026-12-30T12:00:00Z');
const PLUS_TARD = '2027-01-30T12:00:00Z';

type Rep = (url: string, init?: RequestInit) => Response | Promise<Response>;
function google(rep: Rep) {
  const appels: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    appels.push(`${init?.method ?? 'GET'} ${url}`);
    return String(url).startsWith('https://oauth2.googleapis.com/token') ? new Response(JSON.stringify({ access_token: 'acces', expires_in: 3600 })) : rep(url, init);
  }) as unknown as typeof fetch;
  return { f, appels };
}
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
const creer = (o: Partial<OptionsVerificateur> = {}) => creerVerificateur({
  paquet: 'com.orbitestudio.palissandre', definitifs: ['complet'], consommables: [], abonnements: ['palissandre_club'],
  compteService: () => CLE, journal: () => {}, maintenant: () => MAINTENANT, ...o,
});
const abo = (x: Record<string, unknown>) => ({
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  lineItems: [{ productId: 'palissandre_club', expiryTime: PLUS_TARD }], ...x,
});

describe('serveur 0.7.1 : abonnements', () => {
  it('actif : subscriptionsv2, expire en ms, confirmé s\'il ne l\'est pas, expire dans la réponse HTTP', async () => {
    const g = google(u => (u.endsWith(':acknowledge') ? new Response('{}') : json(abo({ acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' }))));
    const v = creer({ fetch: g.f });
    expect(await v('palissandre_club', JETON)).toEqual({ ok: true, statut: 200, expire: Date.parse(PLUS_TARD) });
    expect(g.appels).toContain(`GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.orbitestudio.palissandre/purchases/subscriptionsv2/tokens/${JETON}`);
    expect(g.appels).toContain(`POST https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.orbitestudio.palissandre/purchases/subscriptions/palissandre_club/tokens/${JETON}:acknowledge`);
    expect(await repondreVerification(v, { produit: 'palissandre_club', jeton: JETON })).toEqual({ statut: 200, corps: { ok: true, expire: Date.parse(PLUS_TARD) } });
  });

  it('états : grâce et résilié non expiré valables ; expiré, suspendu, résilié passé, en attente, autre produit refusés', async () => {
    const essai = async (x: Record<string, unknown>, compte?: string) => {
      const g = google(() => json(abo(x)));
      return creer({ fetch: g.f })('palissandre_club', JETON, undefined, compte ? { compte } : {});
    };
    expect((await essai({ subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' })).ok).toBe(true);
    expect((await essai({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' })).ok).toBe(true);
    expect(await essai({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED', lineItems: [{ productId: 'palissandre_club', expiryTime: '2026-12-01T00:00:00Z' }] }))
      .toEqual({ ok: false, statut: 200, raison: 'expire', expire: Date.parse('2026-12-01T00:00:00Z') });
    expect((await essai({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' })).raison).toBe('expire');
    expect((await essai({ subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' })).raison).toBe('expire');
    expect((await essai({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' })).raison).toBe('en-attente');
    expect((await essai({ lineItems: [{ productId: 'autre', expiryTime: PLUS_TARD }] })).raison).toBe('inconnu');
    expect((await essai({ externalAccountIdentifiers: { obfuscatedExternalAccountId: 'x' } }, 'y'))).toEqual({ ok: false, statut: 200, raison: 'autre-compte' });
    const g = google(() => json(abo({ externalAccountIdentifiers: { obfuscatedExternalAccountId: 'x' } })));
    expect((await creer({ fetch: g.f })('palissandre_club', JETON, undefined, { compte: 'x' })).ok).toBe(true);
  });

  it('confirmation refusée : valable par défaut, 502 avec confirmationBloquante ; sans option abonnements : invalide', async () => {
    const rep: Rep = u => (u.endsWith(':acknowledge') ? json({}, 500) : json(abo({ acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' })));
    expect((await creer({ fetch: google(rep).f })('palissandre_club', JETON)).ok).toBe(true);
    expect(await creer({ fetch: google(rep).f, confirmationBloquante: true })('palissandre_club', JETON)).toEqual({ ok: false, statut: 502, raison: 'google' });
    expect(await creer({ fetch: google(rep).f, abonnements: undefined })('palissandre_club', JETON)).toEqual({ ok: false, statut: 400, raison: 'invalide' });
  });

  it('lire : abonnement brut, sans confirmation', async () => {
    const brut = abo({ acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' });
    const g = google(() => json(brut));
    expect(await creer({ fetch: g.f }).lire('palissandre_club', JETON)).toEqual({ statut: 200, abonnement: brut });
    expect(g.appels.some(a => a.includes(':acknowledge'))).toBe(false);
  });
});

describe('serveur 0.7.1 : remboursements', () => {
  it('refus de Google : ErreurGoogle avec statut et message ; début une heure à l\'intérieur des 30 jours', async () => {
    const urls: URL[] = [];
    const g = google(u => { urls.push(new URL(u)); return json({ error: { code: 400, message: 'startTime is too far in the past', status: 'INVALID_ARGUMENT' } }, 400); });
    const e = await creer({ fetch: g.f }).rembourses({ debut: 0 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErreurGoogle);
    expect((e as ErreurGoogle).statut).toBe(400);
    expect((e as ErreurGoogle).google).toBe('startTime is too far in the past');
    expect((e as Error).message).toBe('remboursements refusés par Google (400) : startTime is too far in the past');
    expect(Number(urls[0]!.searchParams.get('startTime'))).toBe(MAINTENANT - 30 * 24 * 3600_000 + 3600_000);
    const t = await creer({ fetch: google(() => new Response('boom', { status: 503 })).f }).rembourses().catch((x: unknown) => x);
    expect((t as ErreurGoogle).statut).toBe(503);
    expect((t as Error).message).toMatch(/\(503\) : boom/);
  });
});
