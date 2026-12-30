// Compte pour la sauvegarde seule (usage: 'sauvegarde') et page sans boutique (appli=1) dans les applis.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Lieu } from '../src/compte';
import { base64url, compteOrbite, type OptionsCompteOrbite } from '../src/compte-v3';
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

describe('compte v3 : appli=1 et usage sauvegarde', () => {
  afterEach(() => { delete (globalThis as { Capacitor?: unknown }).Capacitor; delete (globalThis as { getDigitalGoodsService?: unknown }).getDigitalGoodsService; try { (globalThis as { sessionStorage?: Storage }).sessionStorage?.removeItem('orbite.twa'); } catch { /* */ } });
  const appli = async (x: ReturnType<typeof monter>, mode?: 'connexion') => {
    await x.compte.relier(mode ? { mode } : undefined);
    return new URL(x.lieu.assigne ?? '').searchParams.get('appli');
  };
  const choisirPartie = () => null;

  it('navigateur, usage complet : pas de appli=1 (comme avant)', async () => {
    const x = monter();
    expect(x.compte.usage).toBe('complet');
    expect(await appli(x)).toBeNull();
  });

  it('dans l\'appli Capacitor (estNatif) ou en TWA : appli=1, aussi en mode connexion', async () => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(await appli(monter())).toBe('1');
    expect(await appli(monter(undefined, { choisirPartie }), 'connexion')).toBe('1');
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
    expect(await appli(monter(undefined, { natif: () => true }))).toBe('1');
    (globalThis as { getDigitalGoodsService?: unknown }).getDigitalGoodsService = () => null;
    expect(await appli(monter())).toBe('1');
  });

  it('boutiqueCachee : dans l\'appli, droits du site toujours lus (usage complet), web non', async () => {
    const web = monter();
    expect(web.compte.boutiqueCachee()).toBe(false);
    const x = monter(undefined, { natif: () => true });
    expect(x.compte.boutiqueCachee()).toBe(true);
    expect(monter(undefined, { natif: () => true, appli: false }).compte.boutiqueCachee()).toBe(false);
    expect(monter(undefined, { usage: 'sauvegarde' }).compte.boutiqueCachee()).toBe(true);
    await x.compte.relier();
    const u = new URL(x.lieu.assigne ?? '');
    const code = site.confirmer(u.searchParams.get('defi') ?? '');
    expect((await x.compte.terminerRetour(`https://plume.orbitestudio.com/?orbite=retour&code=${code}&etat=${u.searchParams.get('etat')}`))?.ok).toBe(true);
    site.donner([{ produit: 'plume:complet', actif: true }]);
    expect(await x.compte.droits()).toEqual({ etat: 'ok', produits: ['plume:complet'] });
    expect((await x.compte.sauvegardes.ecrire('partie', 0, { n: 1 })).ok).toBe(true);
  });

  it('option appli : true ou false force', async () => {
    expect(await appli(monter(undefined, { appli: true }))).toBe('1');
    expect(await appli(monter(undefined, { appli: () => true }))).toBe('1');
    expect(await appli(monter(undefined, { natif: () => true, appli: false }))).toBeNull();
    expect(await appli(monter(undefined, { usage: 'sauvegarde', appli: false }))).toBeNull();
  });

  it('usage sauvegarde : appli=1 même sur le web, ni droits ni crédits demandés au site, sauvegardes intactes', async () => {
    const x = monter(undefined, { usage: 'sauvegarde' });
    expect(x.compte.usage).toBe('sauvegarde');
    expect(await x.compte.droits()).toEqual({ etat: 'aucun' });
    expect(await x.compte.credits()).toBeNull();
    expect(await appli(x)).toBe('1');
    const u = new URL(x.lieu.assigne ?? '');
    const code = site.confirmer(u.searchParams.get('defi') ?? '');
    x.lieu.search = `?orbite=retour&code=${code}&etat=${u.searchParams.get('etat')}`;
    expect((await x.compte.terminerRetour())?.ok).toBe(true);
    site.donner([{ produit: 'plume:complet', actif: true }]);
    const avant = site.appels.length;
    expect(await x.compte.droits()).toEqual({ etat: 'ok', produits: [] });
    expect(await x.compte.credits()).toEqual([]);
    expect(await x.compte.confirmerCredits(['cr-12345678'])).toBe(false);
    expect(site.appels.length).toBe(avant);
    expect(await x.compte.verifier()).toBe('ok');
    const r = await x.compte.sauvegardes.ecrire('partie', 0, { niveau: 3 });
    expect(r.ok).toBe(true);
    expect(site.appels.some((a) => /droits|credits/.test(a.url))).toBe(false);
  });
});
