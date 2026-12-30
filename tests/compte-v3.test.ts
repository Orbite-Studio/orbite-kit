// Contrat v3 : le jeu parle à un faux orbitestudio.com (PKCE S256, jeton d'appareil, sauvegardes en Bearer).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Lieu } from '../src/compte';
import { base64url, compteOrbite, type OptionsCompteOrbite } from '../src/compte-v3';
import { creerSauvegarde, type Emplacements } from '../src/sauvegarde';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const COMPTE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ORBITE = 'https://orbitestudio.com';
const s256 = async (t: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))));

/** Faux orbitestudio.com v3. */
function fauxSite() {
  const codes = new Map<string, string>(); // code → défi
  const jetons = new Map<string, string>(); // jeton → joueur
  const lignes = new Map<string, { revision: number; data: unknown; maj: string; supprime: boolean }>();
  const appels: { methode: string; url: string; auth: string | null; corps: unknown }[] = [];
  let n = 0;
  let droits: { produit: string; actif: boolean }[] = [];
  const credits = [{ id: 'cr-12345678', produit: 'tuileau:pieces-s', quantite: 400, cree_le: '2026-12-30T09:00:00Z' }];
  const confirmes = new Set<string>();
  let enPanne = false;
  const rep = (statut: number, c: unknown) => new Response(JSON.stringify(c), { status: statut });
  const vue = (e: string) => { const l = lignes.get(e)!; return { emplacement: e, revision: l.revision, maj: l.maj, supprime: l.supprime, donnees: l.supprime ? null : l.data }; };
  const fetch = async (u: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(u));
    const h = new Headers(init.headers);
    const corps = init.body ? JSON.parse(String(init.body)) : undefined;
    appels.push({ methode: init.method ?? 'GET', url: url.pathname, auth: h.get('authorization'), corps });
    if (enPanne) throw new TypeError('Failed to fetch');
    if (url.pathname === '/api/v2/appareils/echanger') {
      const defi = codes.get(corps.code);
      if (!defi || (await s256(corps.verificateur)) !== defi) return rep(400, { error: 'code_invalide' });
      if (jetons.size >= 3) return rep(409, { error: 'limite_atteinte', message: 'Trois appareils sont déjà reliés.', gerer: `${ORBITE}/compte/` });
      codes.delete(corps.code);
      const jeton = `jeton-${++n}`;
      jetons.set(jeton, corps.joueur);
      return rep(200, { compte: COMPTE, email: 'k***@gmail.com', jeton });
    }
    const jeton = h.get('authorization')?.replace(/^Bearer /, '') ?? '';
    if (!jetons.has(jeton)) return rep(401, { error: 'jeton_invalide' });
    if (url.pathname === '/api/v2/droits') return rep(200, { compte: COMPTE, droits });
    if (url.pathname === '/api/v2/appareil') return rep(200, { jeu: 'plume', compte: COMPTE, joueur: jetons.get(jeton) });
    if (url.pathname === '/api/v2/credits') return rep(200, { credits: credits.filter((c) => !confirmes.has(c.id)) });
    if (url.pathname === '/api/v2/credits/confirmer') { for (const id of corps.ids) confirmes.add(id); return rep(200, { ok: true, confirmes: corps.ids.length }); }
    if (url.pathname === '/api/v2/delier') { jetons.delete(jeton); return rep(200, { ok: true }); }
    if (url.pathname === '/api/v2/sauvegardes' && (init.method ?? 'GET') === 'GET') return rep(200, { sauvegardes: [...lignes.keys()].map(vue) });
    const l = lignes.get(corps.emplacement);
    if (url.pathname === '/api/v2/sauvegardes' && init.method === 'PUT') {
      if ((l?.revision ?? 0) !== corps.revision) return rep(409, { error: 'conflit', sauvegarde: l ? vue(corps.emplacement) : null });
      lignes.set(corps.emplacement, { revision: corps.revision + 1, data: corps.donnees, maj: new Date(Date.UTC(2026, 11, 30, 12, 0, ++n)).toISOString(), supprime: false });
      return rep(200, { emplacement: corps.emplacement, revision: corps.revision + 1, maj: lignes.get(corps.emplacement)!.maj });
    }
    if (url.pathname === '/api/v2/sauvegardes/supprimer') {
      if (!l || l.supprime) return rep(200, { revision: l?.revision ?? 0 });
      if (l.revision !== corps.revision) return rep(409, { error: 'conflit', sauvegarde: vue(corps.emplacement) });
      lignes.set(corps.emplacement, { ...l, revision: l.revision + 1, supprime: true, data: null });
      return rep(200, { revision: l.revision + 1 });
    }
    return rep(404, { error: 'introuvable' });
  };
  return {
    fetch: fetch as typeof globalThis.fetch, appels, lignes, jetons,
    /** Le parent confirme sur orbitestudio.com : un code pour ce défi. */
    confirmer(defi: string) { const code = `code-${++n}-abcdefgh`; codes.set(code, defi); return code; },
    donner(d: typeof droits) { droits = d; },
    panne(v: boolean) { enPanne = v; },
  };
}

let site: ReturnType<typeof fauxSite>;
beforeEach(() => { site = fauxSite(); });

function monter(m = new Map<string, string>(), o: Partial<OptionsCompteOrbite> = {}) {
  const lieu: Lieu & { assigne?: string } = {
    origin: 'https://plume.orbitestudio.com', pathname: '/', search: '',
    assign(u) { lieu.assigne = u; }, nettoyer() { lieu.search = ''; },
  };
  let t = Date.UTC(2026, 11, 30, 10);
  const stockage = creerStockage(() => fauxStorage(m));
  const compte = compteOrbite({
    jeu: 'plume', nom: 'Plume & Pixel (cet appareil)', prefixeAppareil: 'pp-',
    cles: { lien: 'pp:orbite', appareil: 'pp:appareil', retour: 'pp:orbite-retour' },
    stockage, fetch: site.fetch, lieu: () => lieu, maintenant: () => t, ...o,
  });
  return { compte, lieu, m, stockage, avancer: (ms: number) => { t += ms; } };
}

/** Aller-retour complet : relier, le parent confirme, retour avec le code. */
async function relier(x: ReturnType<typeof monter>) {
  await x.compte.relier();
  const u = new URL(x.lieu.assigne ?? '');
  const code = site.confirmer(u.searchParams.get('defi') ?? '');
  x.lieu.search = `?orbite=retour&code=${code}&etat=${u.searchParams.get('etat')}`;
  return x.compte.terminerRetour();
}

describe('compte Orbite v3', () => {
  it('relier : adresse avec jeu, état, retour et défi S256 du vérificateur gardé', async () => {
    const x = monter();
    await x.compte.relier();
    const u = new URL(x.lieu.assigne ?? '');
    expect(u.origin + u.pathname).toBe(`${ORBITE}/compte/lier/`);
    expect(u.searchParams.get('jeu')).toBe('plume');
    expect(u.searchParams.get('retour')).toBe('https://plume.orbitestudio.com/?orbite=retour');
    const garde = JSON.parse(x.m.get('pp:orbite-retour') ?? '{}') as { etat: string; verificateur: string };
    expect(u.searchParams.get('etat')).toBe(garde.etat);
    expect(garde.verificateur.length).toBeGreaterThanOrEqual(43);
    expect(u.searchParams.get('defi')).toBe(await s256(garde.verificateur));
  });

  it('retour : code échangé directement auprès du site (vérificateur, joueur, nom), jeton gardé', async () => {
    const x = monter();
    const r = await relier(x);
    expect(r).toEqual({ ok: true, lien: { compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-2' } });
    const ech = site.appels.find((a) => a.url === '/api/v2/appareils/echanger');
    expect(ech?.corps).toMatchObject({ jeu: 'plume', joueur: x.compte.appareil(), nom: 'Plume & Pixel (cet appareil)' });
    expect(ech?.auth).toBeNull();
    expect(x.m.has('pp:orbite-retour')).toBe(false);
    expect(x.lieu.search).toBe('');
  });

  it('retour avec un autre état, sans rattachement en cours, ou trop vieux : refusé sans appel', async () => {
    let x = monter();
    await x.compte.relier();
    x.lieu.search = '?orbite=retour&code=c-12345678&etat=autre';
    expect(await x.compte.terminerRetour()).toEqual({ ok: false, raison: 'etat' });
    x = monter();
    x.lieu.search = '?orbite=retour&code=c-12345678&etat=e';
    expect(await x.compte.terminerRetour()).toEqual({ ok: false, raison: 'etat' });
    x = monter();
    await x.compte.relier();
    const etat = new URL(x.lieu.assigne ?? '').searchParams.get('etat');
    x.avancer(31 * 60_000);
    x.lieu.search = `?orbite=retour&code=c-12345678&etat=${etat}`;
    expect(await x.compte.terminerRetour()).toEqual({ ok: false, raison: 'etat' });
    expect(site.appels).toHaveLength(0);
  });

  it('vérificateur qui ne correspond pas au défi : refusé par le site, avec son message', async () => {
    const x = monter();
    await x.compte.relier();
    const u = new URL(x.lieu.assigne ?? '');
    const code = site.confirmer(await s256('un autre vérificateur'));
    x.lieu.search = `?orbite=retour&code=${code}&etat=${u.searchParams.get('etat')}`;
    expect(await x.compte.terminerRetour()).toEqual({ ok: false, raison: 'serveur', code: 'code_invalide' });
    expect(x.compte.lien()).toBeNull();
  });

  it('trop d’appareils reliés : code, message et lien « gérer » du site', async () => {
    for (let i = 0; i < 3; i++) expect((await relier(monter()))?.ok).toBe(true);
    expect(await relier(monter())).toEqual({ ok: false, raison: 'serveur', code: 'limite_atteinte', message: 'Trois appareils sont déjà reliés.', gerer: `${ORBITE}/compte/` });
  });

  it('vérifier le jeton ; crédits reçus puis confirmés une fois', async () => {
    const x = monter();
    expect(await x.compte.verifier()).toBe('aucun');
    expect(await x.compte.credits()).toBeNull();
    await relier(x);
    expect(await x.compte.verifier()).toBe('ok');
    expect(await x.compte.credits()).toEqual([{ id: 'cr-12345678', produit: 'tuileau:pieces-s', quantite: 400 }]);
    expect(await x.compte.confirmerCredits(['cr-12345678'])).toBe(true);
    expect(site.appels.at(-1)?.corps).toEqual({ ids: ['cr-12345678'] });
    expect(await x.compte.credits()).toEqual([]);
    site.jetons.clear();
    expect(await x.compte.verifier()).toBe('revoque');
    expect(x.compte.lien()).toBeNull();
  });

  it('droits : produits actifs avec le jeton ; aucun ; jeton révoqué → lien oublié ; panne → injoignable', async () => {
    const x = monter();
    expect(await x.compte.droits()).toEqual({ etat: 'aucun' });
    await relier(x);
    site.donner([{ produit: 'plume:complet', actif: true }, { produit: 'plume:ancien', actif: false }]);
    expect(await x.compte.droits()).toEqual({ etat: 'ok', produits: ['plume:complet'] });
    expect(site.appels.at(-1)?.auth).toBe('Bearer jeton-2');
    site.panne(true);
    expect(await x.compte.droits()).toEqual({ etat: 'injoignable' });
    expect(x.compte.lien()).not.toBeNull();
    site.panne(false);
    site.jetons.clear(); // révoqué depuis « Mon compte »
    let delie = 0;
    x.compte.surDelie(() => delie++);
    expect(await x.compte.droits()).toEqual({ etat: 'revoque' });
    expect(x.compte.lien()).toBeNull();
    expect(delie).toBe(1);
  });

  it('adopter : un jeton remis par le serveur du jeu (passage du v1) sert aussitôt', async () => {
    const x = monter();
    expect(x.compte.adopter({ compte: COMPTE, email: 'k***@gmail.com', jeton: '' })).toBe(false);
    site.jetons.set('jeton-serveur', x.compte.appareil());
    expect(x.compte.adopter({ compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-serveur' })).toBe(true);
    expect(x.compte.lien()).toEqual({ compte: COMPTE, email: 'k***@gmail.com', jeton: 'jeton-serveur' });
    expect(await x.compte.verifier()).toBe('ok');
  });

  it('délier : lien oublié tout de suite, jeton invalidé sur le site', async () => {
    const x = monter();
    await relier(x);
    await x.compte.delier();
    expect(x.compte.lien()).toBeNull();
    expect(site.jetons.size).toBe(0);
  });

  it('sauvegarde en ligne en direct : deux appareils, conflit fusionné, révocation → « délié »', async () => {
    type P = { n: Record<string, number> };
    const appareil = async () => {
      const x = monter();
      await relier(x);
      const parties = new Map<string, P>();
      const emplacements: Emplacements<P> = {
        connu: (e) => parties.has(e), lire: (e) => parties.get(e) ?? null, ecrire: (e, p) => void parties.set(e, p),
        aEnvoyer: () => [...parties.keys()], adopter: (e, p) => { parties.set(e, p); return 'repris'; }, supprimer: () => false,
      };
      const s = creerSauvegarde<P>({
        cle: 'pp:nuage', transport: x.compte.sauvegardes, emplacements, format: 1, stockage: x.stockage, evenements: () => null,
        decoder: (d) => d as P, fusionner: (a, b) => ({ n: { ...b.n, ...a.n } }),
      });
      return { x, s, parties };
    };
    const a = await appareil();
    const b = await appareil();
    a.parties.set('principal', { n: { sons: 3 } });
    await a.s.synchroniser();
    expect(site.lignes.get('principal')?.data).toEqual({ format: 1, partie: { n: { sons: 3 } } });
    await b.s.synchroniser();
    expect(b.parties.get('principal')).toEqual({ n: { sons: 3 } });

    a.parties.set('principal', { n: { sons: 3, tables: 2 } });
    a.s.noterModification('principal');
    b.parties.set('principal', { n: { sons: 3, heure: 1 } });
    b.s.noterModification('principal');
    await a.s.synchroniser();
    await b.s.synchroniser(); // b lit la version de a, fusionne, renvoie
    expect((site.lignes.get('principal')?.data as { partie: P }).partie.n).toEqual({ sons: 3, tables: 2, heure: 1 });
    expect(site.appels.filter((c) => c.methode === 'PUT').every((c) => c.auth?.startsWith('Bearer '))).toBe(true);

    site.jetons.clear();
    await a.s.synchroniser();
    expect(a.s.etat()).toEqual({ etat: 'delie' });
    expect(a.x.compte.lien()).toBeNull();
  });

  it('adresse conforme aux règles du site : retour sur « / », état et défi au bon format', async () => {
    const x = monter();
    await x.compte.relier();
    const u = new URL(x.lieu.assigne ?? '');
    expect(new URL(u.searchParams.get('retour') ?? '').pathname).toBe('/');
    expect(u.searchParams.get('etat')).toMatch(/^[\w-]{8,128}$/);
    expect(u.searchParams.get('defi')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const v = (JSON.parse(x.m.get('pp:orbite-retour') ?? '{}') as { verificateur: string }).verificateur;
    expect(v).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
  });

  it('retour personnalisé (App Link Android) et routes remplaçables', async () => {
    const x = monter(new Map(), { retour: 'https://plume.orbitestudio.com/app/retour', routes: { lier: '/compte/relier/' } });
    await x.compte.relier();
    const u = new URL(x.lieu.assigne ?? '');
    expect(u.pathname).toBe('/compte/relier/');
    expect(u.searchParams.get('retour')).toBe('https://plume.orbitestudio.com/app/retour');
  });
});
