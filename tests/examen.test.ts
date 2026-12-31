// Code d'accès pour l'examen Google Play, face à un faux orbitestudio.com (mêmes règles que api/examen.mjs du site).
import { describe, expect, it } from 'vitest';
import { creerCodeAcces, normaliserCode, type OptionsCodeAcces } from '../src/examen';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const CODE = 'ABCD-EF23-GH45';
const sha = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Faux site : un code actif par jeu, révocable ; panne ou statut forcé à la demande. */
function fauxSite() {
  const actifs = new Map<string, string>([['interligne', CODE]]);
  const appels: { methode: string; url: URL; corps: unknown }[] = [];
  let panne: 'reseau' | number | null = null;
  const rep = (status: number, c: unknown) => new Response(JSON.stringify(c), { status });
  const normaliser = (s: unknown) => normaliserCode(String(s ?? ''));
  const fetch = async (u: string, init: RequestInit = {}) => {
    const url = new URL(u);
    const corps = init.body ? JSON.parse(String(init.body)) : undefined;
    appels.push({ methode: init.method ?? 'GET', url, corps });
    if (panne === 'reseau') throw new TypeError('Failed to fetch');
    if (typeof panne === 'number') return rep(panne, { error: 'x' });
    if (url.pathname === '/api/v1/examen/verifier') {
      const c = normaliser(corps.code);
      const bon = actifs.get(corps.jeu);
      return rep(200, c && bon === c ? { ok: true, empreinte: await sha(c) } : { ok: false });
    }
    if (url.pathname === '/api/v1/examen/etat') {
      const bon = actifs.get(url.searchParams.get('jeu') ?? '');
      return rep(200, { actif: !!bon && (await sha(bon)) === url.searchParams.get('empreinte') });
    }
    return rep(404, { error: 'introuvable' });
  };
  return {
    fetch, appels, actifs,
    panne: (p: 'reseau' | number | null) => { panne = p; },
  };
}

function monter(o: Partial<OptionsCodeAcces> = {}) {
  const site = fauxSite();
  const brut = fauxStorage();
  const code = creerCodeAcces({ jeu: 'interligne', fetch: site.fetch, stockage: creerStockage(() => brut), ...o });
  return { site, brut, code };
}

describe('code d\'accès pour l\'examen', () => {
  it('code valide : empreinte gardée, accès ouvert, prévient le jeu', async () => {
    const { site, brut, code } = monter();
    const vus: boolean[] = [];
    code.surChangement((a) => vus.push(a));
    expect(code.actif()).toBe(false);
    expect(await code.essayer(CODE)).toBe('ok');
    expect(code.actif()).toBe(true);
    expect(vus).toEqual([true]);
    expect(brut.m.get('interligne.code')).toBe(await sha(CODE));
    const a = site.appels[0]!;
    expect(a.methode).toBe('POST');
    expect(a.url.href).toBe('https://orbitestudio.com/api/v1/examen/verifier');
    expect(a.corps).toEqual({ jeu: 'interligne', code: CODE });
  });

  it('code faux, vide, 4xx : refusé ; 429 : trop, rien de gardé, pas de secours', async () => {
    const { site, brut, code } = monter({ secours: [await sha(CODE)] });
    expect(await code.essayer('ZZZZ-ZZZZ-ZZZZ')).toBe('refuse');
    expect(await code.essayer('   ')).toBe('refuse');
    site.panne(429);
    expect(await code.essayer(CODE)).toBe('trop'); // le site a répondu : il décide, même si le code est embarqué
    site.panne(422);
    expect(await code.essayer(CODE)).toBe('refuse');
    expect(code.actif()).toBe(false);
    expect(brut.m.size).toBe(0);
  });

  it('hors ligne ou 5xx : empreinte embarquée (format canonique ou ancien calcul)', async () => {
    const { site, code } = monter({ secours: [await sha(CODE)] });
    site.panne('reseau');
    expect(await code.essayer('nope')).toBe('injoignable');
    expect(await code.essayer('abcd ef23 gh45')).toBe('ok');
    expect(code.actif()).toBe(true);

    const ancien = monter({ secours: [await sha('ABCDEFGH')] }); // ancien code, haché après trim + majuscules
    ancien.site.panne(503);
    expect(await ancien.code.essayer(' abcdefgh ')).toBe('ok');

    const sansSecours = monter();
    sansSecours.site.panne('reseau');
    expect(await sansSecours.code.essayer(CODE)).toBe('injoignable');
    expect(sansSecours.code.actif()).toBe(false);
  });

  it('saisie tolérante : espaces, tirets, minuscules', async () => {
    const { code } = monter();
    expect(normaliserCode('  abcd ef23-gh45 ')).toBe(CODE);
    expect(normaliserCode('abc')).toBeNull();
    expect(await code.essayer('  abcd ef23 gh45 ')).toBe('ok');
  });

  it('au démarrage : code révoqué → accès retiré ; hors ligne → accès gardé', async () => {
    const { site, brut, code } = monter();
    await code.essayer(CODE);
    site.panne('reseau');
    expect(await code.verifier()).toBe(true);
    site.panne(500);
    expect(await code.verifier()).toBe(true);
    site.panne(null);
    expect(await code.verifier()).toBe(true);
    const etat = site.appels.at(-1)!;
    expect(etat.url.pathname).toBe('/api/v1/examen/etat');
    expect(etat.url.searchParams.get('jeu')).toBe('interligne');
    expect(etat.url.searchParams.get('empreinte')).toBe(await sha(CODE));

    const vus: boolean[] = [];
    code.surChangement((a) => vus.push(a));
    site.actifs.delete('interligne');
    expect(await code.verifier()).toBe(false);
    expect(code.actif()).toBe(false);
    expect(brut.m.has('interligne.code')).toBe(false);
    expect(vus).toEqual([false]);
  });

  it('rien en clair : seule l\'empreinte est gardée ; une valeur d\'une autre forme n\'ouvre rien', async () => {
    const { brut, code } = monter({ cle: 'jeu.examen' });
    await code.essayer('abcd-ef23-gh45');
    const tout = [...brut.m.entries()].flat().join(' ').toUpperCase();
    expect(tout).not.toContain('ABCD');
    expect(tout).not.toContain('EF23');
    expect([...brut.m.keys()]).toEqual(['jeu.examen']);
    brut.m.set('jeu.examen', '1');
    expect(code.actif()).toBe(false);
  });

  it('oublier, désabonnement, options de base et de routes', async () => {
    const { site, code } = monter({ base: 'https://essai.test/', routes: { verifier: '/v/ok', etat: '/v/etat' } });
    const vus: boolean[] = [];
    const stop = code.surChangement((a) => vus.push(a));
    expect(await code.essayer(CODE)).toBe('refuse'); // 404 du faux site : réponse, donc refus
    expect(site.appels[0]!.url.href).toBe('https://essai.test/v/ok');
    const bon = monter();
    const vus2: boolean[] = [];
    const stop2 = bon.code.surChangement((a) => vus2.push(a));
    await bon.code.essayer(CODE);
    bon.code.oublier();
    stop2();
    await bon.code.essayer(CODE);
    expect(vus2).toEqual([true, false]);
    stop();
    expect(vus).toEqual([]);
  });

  it('sans site (enLigne: false) : empreintes embarquées seules, retirées → plus d\'accès', async () => {
    const h = await sha(CODE);
    const { site, brut, code } = monter({ enLigne: false, secours: [h] });
    expect(await code.essayer('zzzz')).toBe('refuse');
    expect(await code.essayer(CODE)).toBe('ok');
    expect(await code.verifier()).toBe(true);
    expect(site.appels).toHaveLength(0);
    const apres = creerCodeAcces({ jeu: 'interligne', enLigne: false, secours: [], stockage: creerStockage(() => brut) });
    expect(apres.actif()).toBe(false);
  });

  it('stockage absent ou fetch qui lève : jamais d\'erreur', async () => {
    const code = creerCodeAcces({
      jeu: 'interligne',
      stockage: creerStockage(() => { throw new Error('bloqué'); }),
      fetch: () => Promise.reject(new Error('x')),
    });
    expect(await code.essayer(CODE)).toBe('injoignable');
    expect(await code.verifier()).toBe(false);
    expect(code.actif()).toBe(false);
    expect(() => code.oublier()).not.toThrow();
  });
});

describe('empreinte en majuscules (Cogito)', () => {
  it('gardée en minuscules', async () => {
    const fetchMaj: typeof fetch = async () => new Response(JSON.stringify({ ok: true, empreinte: 'AB'.repeat(32) }), { status: 200 });
    const { code, brut } = monter({ fetch: fetchMaj as never });
    expect(await code.essayer('ABCD-EFGH-JKLM')).toBe('ok');
    expect([...brut.m.values()].join()).toContain('ab'.repeat(32));
  });
});
