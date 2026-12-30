import { describe, expect, it, vi } from 'vitest';
import { creerCompte, type Lieu, type OptionsCompte } from '../src/compte';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const COMPTE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CLES = { lien: 'jeu:orbite', appareil: 'jeu:appareil', etat: 'jeu:orbite-etat' };

type Rep = { statut?: number; corps?: unknown } | Error;
function monter(reponses: Record<string, Rep> = {}, o: Partial<OptionsCompte> & { search?: string } = {}) {
  const local = fauxStorage();
  const sess = fauxStorage();
  const appels: { url: string; corps: unknown }[] = [];
  const fetch = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    appels.push({ url, corps: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r = reponses[url];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r?.corps ?? {}), { status: r?.statut ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  const lieu: Lieu & { assigne?: string; nettoye?: string } = {
    origin: 'https://jeu.orbitestudio.com', pathname: '/', search: o.search ?? '',
    assign(u) { lieu.assigne = u; }, nettoyer(p) { lieu.nettoye = p; },
  };
  let n = 0;
  const compte = creerCompte({
    jeu: 'plume', cles: CLES, prefixeAppareil: 'pp-',
    stockage: creerStockage(() => local), session: creerStockage(() => sess), fetch, lieu: () => lieu,
    hasard: (k) => Uint8Array.from({ length: k }, () => n++ % 36),
    ...o,
  });
  return { compte, local, sess, appels, lieu, fetch };
}
const relie = (local: ReturnType<typeof fauxStorage>, lien?: string) =>
  local.setItem(CLES.lien, JSON.stringify({ compte: COMPTE, email: 'k***@gmail.com', ...(lien ? { lien } : {}) }));

describe('compte Orbite', () => {
  it("identifiant d'appareil : tiré une fois (préfixe + 24 caractères), puis gardé", () => {
    const { compte, local } = monter();
    const id = compte.appareil();
    expect(id).toMatch(/^pp-[0-9a-z]{24}$/);
    expect(compte.appareil()).toBe(id);
    expect(local.getItem(CLES.appareil)).toBe(id);
  });

  it('relier : part sur orbitestudio.com avec un état gardé en sessionStorage', () => {
    const { compte, sess, lieu } = monter();
    compte.relier();
    const etat = sess.getItem(CLES.etat) ?? '';
    expect(etat).toHaveLength(32);
    expect(lieu.assigne).toBe(`https://orbitestudio.com/compte/lier/?jeu=plume&etat=${etat}&retour=${encodeURIComponent('https://jeu.orbitestudio.com/?orbite=retour')}`);
  });

  it("retour d'orbitestudio.com : code échangé, lien gardé, adresse nettoyée", async () => {
    const { compte, sess, local, appels, lieu } = monter(
      { '/api/orbite/relier': { corps: { compte: COMPTE, email: 'k***@gmail.com', lien: 'jeton' } } },
      { search: '?orbite=retour&code=abcdefgh123&etat=e1' },
    );
    sess.setItem(CLES.etat, 'e1');
    const r = await compte.terminerRetour();
    expect(r).toEqual({ ok: true, lien: { compte: COMPTE, email: 'k***@gmail.com', lien: 'jeton' } });
    expect(lieu.nettoye).toBe('/');
    expect(sess.getItem(CLES.etat)).toBeNull();
    expect(appels[0]).toEqual({ url: '/api/orbite/relier', corps: { code: 'abcdefgh123', joueur: compte.appareil() } });
    expect(JSON.parse(local.getItem(CLES.lien) ?? '')).toEqual({ compte: COMPTE, email: 'k***@gmail.com', lien: 'jeton' });
  });

  it("retour sans l'état attendu : refusé sans appeler l'API", async () => {
    const { compte, sess, appels } = monter({}, { search: '?orbite=retour&code=abcdefgh123&etat=autre' });
    sess.setItem(CLES.etat, 'e1');
    expect(await compte.terminerRetour()).toEqual({ ok: false, raison: 'etat' });
    expect(appels).toHaveLength(0);
    expect(compte.lien()).toBeNull();
  });

  it("retour refusé par l'API : son message et le lien « gérer » (trop d'appareils)", async () => {
    const { compte, sess } = monter(
      { '/api/orbite/relier': { statut: 409, corps: { erreur: 'Trois appareils déjà reliés.', gerer: 'https://orbitestudio.com/compte/' } } },
      { search: '?orbite=retour&code=abcdefgh123&etat=e1' },
    );
    sess.setItem(CLES.etat, 'e1');
    expect(await compte.terminerRetour()).toEqual({ ok: false, raison: 'serveur', erreur: 'Trois appareils déjà reliés.', gerer: 'https://orbitestudio.com/compte/' });
  });

  it('pas de retour dans l’adresse : rien à faire', async () => {
    const { compte, lieu } = monter({}, { search: '?autre=1' });
    expect(await compte.terminerRetour()).toBeNull();
    expect(lieu.nettoye).toBeUndefined();
  });

  it('droits : aucun, actif, inactif', async () => {
    let m = monter();
    expect(await m.compte.verifierDroits()).toBe('aucun');
    m = monter({ '/api/orbite/droits': { corps: { actif: true } } });
    relie(m.local, 'jeton');
    expect(await m.compte.verifierDroits()).toBe('actif');
    expect(m.appels[0]?.corps).toEqual({ compte: COMPTE, joueur: m.compte.appareil(), lien: 'jeton' });
    m = monter({ '/api/orbite/droits': { corps: { actif: false } } });
    relie(m.local, 'jeton');
    expect(await m.compte.verifierDroits()).toBe('inactif');
  });

  it('droits : appareil d’avant les jetons de lien → il reçoit le sien', async () => {
    const m = monter({ '/api/orbite/droits': { corps: { actif: true, lien: 'neuf' } } });
    relie(m.local);
    expect(await m.compte.verifierDroits()).toBe('actif');
    expect(m.compte.lien()?.lien).toBe('neuf');
  });

  it('droits : révoqué ou refusé → lien oublié et écouteurs prévenus ; injoignable → lien gardé', async () => {
    for (const [rep, attendu] of [[{ corps: { revoque: true } }, 'revoque'], [{ statut: 403, corps: {} }, 'refuse'], [{ statut: 400, corps: {} }, 'refuse']] as const) {
      const m = monter({ '/api/orbite/droits': rep });
      relie(m.local, 'jeton');
      const delie = vi.fn();
      m.compte.surDelie(delie);
      expect(await m.compte.verifierDroits()).toBe(attendu);
      expect(m.compte.lien()).toBeNull();
      expect(delie).toHaveBeenCalledOnce();
    }
    for (const rep of [{ statut: 502, corps: {} }, new TypeError('Failed to fetch')]) {
      const m = monter({ '/api/orbite/droits': rep });
      relie(m.local, 'jeton');
      expect(await m.compte.verifierDroits()).toBe('injoignable');
      expect(m.compte.lien()?.compte).toBe(COMPTE);
    }
  });

  it('délier : lien oublié tout de suite, place libérée ensuite, même hors ligne', async () => {
    const m = monter({ '/api/orbite/delier': new TypeError('Failed to fetch') });
    relie(m.local, 'jeton');
    const delie = vi.fn(() => expect(m.compte.lien()).toBeNull());
    m.compte.surDelie(delie);
    await m.compte.delier();
    expect(delie).toHaveBeenCalledOnce();
    expect(m.appels[0]).toEqual({ url: '/api/orbite/delier', corps: { compte: COMPTE, joueur: m.compte.appareil(), lien: 'jeton' } });
  });

  it('postRelie : ajoute l’identité ; lève si non relié', async () => {
    const m = monter({ '/api/orbite/sauvegardes': { corps: { sauvegardes: [] } } });
    await expect(m.compte.postRelie('/sauvegardes')).rejects.toThrow('non relié');
    relie(m.local, 'jeton');
    const r = await m.compte.postRelie('/sauvegardes', { x: 1 });
    expect(r).toEqual({ ok: true, statut: 200, corps: { sauvegardes: [] } });
    expect(m.appels[0]?.corps).toEqual({ compte: COMPTE, joueur: m.compte.appareil(), lien: 'jeton', x: 1 });
  });

  it('disponible : demandé une seule fois ; faux si l’API ne répond pas', async () => {
    const m = monter({ '/api/sante': { corps: { orbite: true } } });
    expect(await m.compte.disponible()).toBe(true);
    expect(await m.compte.disponible()).toBe(true);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    expect(await monter({ '/api/sante': new TypeError('x') }).compte.disponible()).toBe(false);
  });

  it('lien illisible dans le stockage : non relié', () => {
    const m = monter();
    m.local.setItem(CLES.lien, '{"pas":"un lien"}');
    expect(m.compte.lien()).toBeNull();
  });
});
