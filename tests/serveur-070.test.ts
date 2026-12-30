import { beforeAll, describe, expect, it } from 'vitest';
import { creerVerificateur, jetonCompteApp, repondreVerification, type OptionsVerificateur } from '../src/serveur';

// Ajouts 0.7.0 du vérificateur : lecture brute, consommation, remboursements, jeton partagé, confirmation bloquante,
// compte obfusqué, clé en fichier relue à la demande, état au démarrage.
const ALGO = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
let CLE = '';
beforeAll(async () => {
  const p = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', p.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  CLE = JSON.stringify({ client_email: 'verif@exemple.iam.gserviceaccount.com', private_key: pem });
});
const JETON = 'jeton-achat-0123456789abcdef';

type Rep = (url: string, init?: RequestInit) => Response | Promise<Response>;
function google(rep: Rep, oauth: Rep = () => new Response(JSON.stringify({ access_token: 'acces', expires_in: 3600 }))) {
  const appels: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    appels.push(`${init?.method ?? 'GET'} ${url}`);
    return String(url).startsWith('https://oauth2.googleapis.com/token') ? oauth(url, init) : rep(url, init);
  }) as unknown as typeof fetch;
  return { f, appels, oauth: () => appels.filter(a => a.includes('oauth2')).length };
}
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
const creer = (o: Partial<OptionsVerificateur> = {}) => creerVerificateur({
  paquet: 'com.orbitestudio.corsaven', definitifs: ['complet'], consommables: ['gemmes'], compteService: () => CLE, journal: () => {}, ...o,
});

describe('serveur 0.7.0 : API Google Play', () => {
  it('lire : achat brut sans confirmation ; consommer : POST :consume', async () => {
    const g = google(u => (u.endsWith(':consume') ? new Response('') : json({ purchaseState: 0, consumptionState: 0, acknowledgementState: 0, orderId: 'GPA.1', purchaseTimeMillis: '1700000000000' })));
    const v = creer({ fetch: g.f });
    const l = await v.lire('passe_saison_3', JETON);
    expect(l).toEqual({ statut: 200, achat: { purchaseState: 0, consumptionState: 0, acknowledgementState: 0, orderId: 'GPA.1', purchaseTimeMillis: '1700000000000' } });
    expect(g.appels.some(a => a.includes(':acknowledge'))).toBe(false);
    expect(await v.consommer('gemmes', JETON)).toEqual({ ok: true, statut: 200 });
    expect(g.appels.at(-1)).toMatch(/^POST .*\/purchases\/products\/gemmes\/tokens\/jeton-achat-0123456789abcdef:consume$/);
    expect(await v.lire('gemmes', 'court')).toEqual({ statut: 400, raison: 'invalide' });
    expect(await creer({ fetch: google(() => json({}, 404)).f }).lire('gemmes', JETON)).toEqual({ statut: 200, raison: 'inconnu' });
    expect(await creer({ fetch: google(() => json({}, 500)).f }).consommer('gemmes', JETON)).toEqual({ ok: false, statut: 502, raison: 'google-500' });
    expect(await creer({ compteService: () => undefined }).lire('gemmes', JETON)).toEqual({ statut: 503, raison: 'non-configure' });
  });

  it('rembourses : suit nextPageToken, 30 jours au plus, champs convertis', async () => {
    const maintenant = 100 * 24 * 3600_000;
    const urls: URL[] = [];
    const g = google(u => {
      const url = new URL(u); urls.push(url);
      return url.searchParams.get('token')
        ? json({ voidedPurchases: [{ purchaseToken: 'b', orderId: 'GPA.2', voidedTimeMillis: '20', voidedReason: 5 }] })
        : json({ voidedPurchases: [{ purchaseToken: 'a', orderId: 'GPA.1', voidedTimeMillis: '10', purchaseTimeMillis: '5', voidedSource: 2 }, { orderId: 'sans-jeton' }], tokenPagination: { nextPageToken: 'p2' } });
    });
    const v = creer({ fetch: g.f, maintenant: () => maintenant });
    expect(await v.rembourses({ debut: 0 })).toEqual([
      { jeton: 'a', orderId: 'GPA.1', voidedTimeMillis: 10, achete: 5, voidedSource: 2 },
      { jeton: 'b', orderId: 'GPA.2', voidedTimeMillis: 20, voidedReason: 5 },
    ]);
    expect(urls[0]!.pathname).toBe('/androidpublisher/v3/applications/com.orbitestudio.corsaven/purchases/voidedpurchases');
    expect(Number(urls[0]!.searchParams.get('startTime'))).toBeGreaterThanOrEqual(maintenant - 30 * 24 * 3600_000);
    expect(urls[0]!.searchParams.get('type')).toBe('0');
    expect(urls[1]!.searchParams.get('token')).toBe('p2');
    await expect(creer({ fetch: google(() => json({}, 403)).f }).rembourses()).rejects.toThrow(/403/);
    expect(await creer({ compteService: () => '' }).rembourses()).toEqual([]);
  });

  it('jetonAcces : réutilisé, et une seule demande pour des appels simultanés', async () => {
    let lacher!: () => void;
    const attente = new Promise<void>(r => { lacher = r; });
    const g = google(() => json({ purchaseState: 0, consumptionState: 0 }), async () => { await attente; return json({ access_token: 'partage', expires_in: 3600 }); });
    const v = creer({ fetch: g.f });
    const ps = [v.jetonAcces(), v.jetonAcces(), v('gemmes', JETON), v.lire('gemmes', JETON)];
    await new Promise(r => setTimeout(r, 20));
    lacher();
    const [a, b, c] = await Promise.all(ps);
    expect([a, b]).toEqual(['partage', 'partage']);
    expect(c).toEqual({ ok: true, statut: 200 });
    expect(g.oauth()).toBe(1);
    expect(await v.jetonAcces()).toBe('partage');
    expect(g.oauth()).toBe(1);
    expect(await creer({ fetch: google(() => json({}), () => json({}, 500)).f }).jetonAcces()).toBeNull();
  });

  it('confirmationBloquante : une confirmation ratée refuse pour l\'instant (502) ; par défaut, l\'achat reste valable', async () => {
    const rep: Rep = u => (u.endsWith(':acknowledge') ? json({}, 500) : json({ purchaseState: 0, acknowledgementState: 0 }));
    expect(await creer({ fetch: google(rep).f })('complet', JETON)).toEqual({ ok: true, statut: 200 });
    expect(await creer({ fetch: google(rep).f, confirmationBloquante: true })('complet', JETON)).toEqual({ ok: false, statut: 502, raison: 'google' });
    const ok: Rep = u => (u.endsWith(':acknowledge') ? new Response('') : json({ purchaseState: 0, acknowledgementState: 0 }));
    expect(await creer({ fetch: google(ok).f, confirmationBloquante: true })('complet', JETON)).toEqual({ ok: true, statut: 200 });
  });

  it('compte obfusqué : autre joueur refusé, absent accepté ; jetonCompteApp = sha256 hex de « jeu:joueur »', async () => {
    const moi = await jetonCompteApp('corsaven', 'j1');
    expect(moi).toMatch(/^[0-9a-f]{64}$/);
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('corsaven:j1'));
    expect(moi).toBe([...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''));
    const avec = (compte?: string) => creer({ fetch: google(() => json({ purchaseState: 0, consumptionState: 0, ...(compte ? { obfuscatedExternalAccountId: compte } : {}) })).f });
    expect(await avec(moi)('gemmes', JETON, undefined, { compte: moi })).toEqual({ ok: true, statut: 200 });
    expect(await avec(await jetonCompteApp('corsaven', 'j2'))('gemmes', JETON, undefined, { compte: moi })).toEqual({ ok: false, statut: 200, raison: 'autre-compte' });
    expect(await avec()('gemmes', JETON, undefined, { compte: moi })).toEqual({ ok: true, statut: 200 });
    expect(await avec('autre')('gemmes', JETON)).toEqual({ ok: true, statut: 200 }); // sans compte attendu : comme avant
    expect(await repondreVerification(avec('autre'), { produit: 'gemmes', jeton: JETON }, { compte: moi })).toEqual({ statut: 200, corps: { ok: false, raison: 'autre-compte' } });
  });

  it('réponse 200 illisible de Google : 502, sans lever', async () => {
    const v = creer({ fetch: google(() => new Response('<html>', { status: 200 })).f });
    expect(await v('complet', JETON)).toEqual({ ok: false, statut: 502, raison: 'google' });
    expect(await v.lire('complet', JETON)).toEqual({ statut: 502, raison: 'google' });
    const sansJeton = creer({ fetch: google(() => json({ purchaseState: 0 }), () => new Response('pas du json')).f });
    expect(await sansJeton('complet', JETON)).toEqual({ ok: false, statut: 502, raison: 'google' });
  });
});

describe('serveur 0.7.0 : clé du compte de service', () => {
  it('chemin de fichier : lu au premier usage, gardé ; illisible : message clair, relu au plus toutes les 30 s', async () => {
    let t = 0, lectures = 0, contenu: string | Error = Object.assign(new Error('refusé'), { code: 'EACCES' });
    const journal: string[] = [];
    const v = creer({
      compteService: () => '/secrets/play.json', maintenant: () => t, journal: m => journal.push(m),
      fetch: google(() => json({ purchaseState: 0, consumptionState: 0 })).f,
      lireFichier: async (c) => { lectures++; expect(c).toBe('/secrets/play.json'); if (contenu instanceof Error) throw contenu; return contenu; },
    });
    expect(lectures).toBe(0); // rien lu à la création
    expect(await v('gemmes', JETON)).toMatchObject({ statut: 503, raison: 'non-configure' });
    expect(journal).toEqual(["[achats] clé Play illisible (/secrets/play.json : EACCES, le fichier doit être lisible par l'utilisateur du conteneur)"]);
    contenu = CLE;
    t = 10_000;
    expect((await v('gemmes', JETON)).statut).toBe(503); // moins de 30 s : pas relu
    expect(lectures).toBe(1);
    t = 31_000;
    expect(await v('gemmes', JETON)).toEqual({ ok: true, statut: 200 });
    expect(lectures).toBe(2);
    await v('gemmes', JETON);
    expect(lectures).toBe(2); // clé valable : gardée
  });

  it('invalid_grant : la clé est oubliée et relue ; JSON direct toujours accepté', async () => {
    let lectures = 0, refus = true;
    const g = google(() => json({ purchaseState: 0, consumptionState: 0 }),
      () => (refus ? json({ error: 'invalid_grant' }, 400) : json({ access_token: 'a', expires_in: 3600 })));
    const v = creer({ compteService: () => '/k.json', fetch: g.f, lireFichier: async () => { lectures++; return CLE; } });
    expect(await v('gemmes', JETON)).toMatchObject({ statut: 502, raison: 'google' });
    refus = false;
    expect(await v('gemmes', JETON)).toEqual({ ok: true, statut: 200 });
    expect(lectures).toBe(2);
    expect(creer().configure()).toBe(true);
    expect(creer({ compteService: () => '{pas du json' }).configure()).toBe(false);
  });

  it('etat() et annoncer() : une ligne au démarrage', async () => {
    const lignes: string[] = [];
    const ok = creer({ fetch: google(() => json({})).f });
    expect(await ok.annoncer(m => lignes.push(m))).toEqual({ ouverts: true });
    expect(await creer({ compteService: () => undefined }).annoncer(m => lignes.push(m))).toEqual({ ouverts: false, raison: 'cle-absente' });
    const enoent = Object.assign(new Error('absent'), { code: 'ENOENT' });
    expect(await creer({ compteService: () => '/x.json', lireFichier: async () => { throw enoent; } }).etat()).toEqual({ ouverts: false, raison: 'cle-illisible' });
    expect(await creer({ compteService: () => '{"client_email":"a"}' }).etat()).toEqual({ ouverts: false, raison: 'cle-invalide' });
    expect(await creer({ compteService: () => JSON.stringify({ client_email: 'a', private_key: 'pas une clé' }) }).etat()).toEqual({ ouverts: false, raison: 'cle-invalide' });
    const journal: string[] = [];
    expect(await creer({ compteService: () => 'C:/nexiste/pas/play.json', journal: m => journal.push(m) }).etat()).toEqual({ ouverts: false, raison: 'cle-illisible' });
    expect(journal[0]).toMatch(/clé Play illisible \(C:\/nexiste\/pas\/play\.json : ENOENT/); // vrai node:fs/promises
    await creer({ fetch: google(() => json({}), () => json({ error: 'invalid_grant' }, 400)).f }).annoncer(m => lignes.push(m));
    expect(lignes).toEqual(['achats réels : vérifiés', 'achats réels : fermés (cle-absente)', 'achats réels : fermés (jeton-refuse)']);
  });
});
