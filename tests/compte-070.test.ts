// 0.7.0 : mode connexion du compte v3, droits v3 côté serveur, retour dans l'app Android, liens du jeu, rappel avec données.
import { describe, expect, it, vi } from 'vitest';
import type { Lieu } from '../src/compte';
import { base64url, compteOrbite, type OptionsCompteOrbite, type PartieV3, type RetourV3 } from '../src/compte-v3';
import { creerRappel, ecouterLiens, ecouterRetourApp, lienInvitation, ouvrirNavigateur, type PluginNotifications } from '../src/natif';
import { creerLiaison } from '../src/serveur-compte';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const COMPTE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const s256 = async (t: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))));
const rep = (statut: number, c: unknown) => new Response(JSON.stringify(c), { status: statut });

function banc(opts: Partial<OptionsCompteOrbite> = {}) {
  const m = new Map<string, string>();
  const ls = creerStockage(() => fauxStorage(m));
  const lieu: Lieu & { vers: string[] } = { origin: 'https://localhost', pathname: '/', search: '', vers: [], assign(u) { this.vers.push(u); }, nettoyer: vi.fn() };
  const appels: { url: string; corps: Record<string, unknown> }[] = [];
  const defis = new Map<string, string>();
  const fetch = vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(u));
    const corps = init.body ? JSON.parse(String(init.body)) : {};
    appels.push({ url: url.pathname, corps });
    if (url.pathname === '/api/v2/appareils/connexion') {
      if (defis.get(corps.code) !== (await s256(corps.verificateur))) return rep(400, { error: 'code_invalide' });
      return rep(200, { compte: COMPTE, email: 'k***@x.fr', choix: 'ticket-1', parties: [
        { joueur: 'ec-partie-tablette', nom: 'Écluse (tablette)', relie_le: '2026-12-01T00:00:00Z', vu_le: '2026-12-29T10:00:00Z' },
        { joueur: 'ec-partie-ancienne', nom: null, relie_le: '2026-11-01T00:00:00Z', vu_le: null },
        { joueur: 'x', nom: 'invalide' },
      ] });
    }
    if (url.pathname === '/api/v2/appareils/reprendre') {
      if (corps.choix !== 'ticket-1') return rep(400, { error: 'choix_invalide' });
      return rep(200, { compte: COMPTE, email: 'k***@x.fr', jeton: `jeton-${corps.joueur}` });
    }
    if (url.pathname === '/api/v2/appareils/echanger') return rep(200, { compte: COMPTE, email: 'k***@x.fr', jeton: 'jeton-lien' });
    return rep(404, { error: 'introuvable' });
  });
  const compte = compteOrbite({
    jeu: 'ecluse', nom: 'Écluse', cles: { lien: 'e.lien', appareil: 'e.appareil', retour: 'e.retour' }, prefixeAppareil: 'ec-',
    stockage: ls, fetch: fetch as unknown as typeof globalThis.fetch, lieu: () => lieu, natif: () => false, ...opts,
  });
  /** Simule le site : lit l'adresse de /compte/lier, tire un code pour ce défi, rend l'adresse de retour. */
  const retourDe = (adresse: string, code = 'code-0123456789') => {
    const q = new URL(adresse).searchParams;
    defis.set(code, q.get('defi')!);
    const r = new URL(q.get('retour')!);
    r.searchParams.set('code', code);
    r.searchParams.set('etat', q.get('etat')!);
    return r;
  };
  return { m, ls, lieu, appels, fetch, compte, retourDe };
}

describe('compte v3 : mode connexion (second appareil)', () => {
  it('reprend la partie choisie : jeton de cette partie, appareil() la rend, aucune place prise', async () => {
    const vues: PartieV3[][] = [];
    const b = banc({ choisirPartie: async (p) => { vues.push(p); return p[1]!.joueur; } });
    const avant = b.compte.appareil();
    await b.compte.relier({ mode: 'connexion' });
    const adresse = b.lieu.vers[0]!;
    expect(new URL(adresse).searchParams.get('mode')).toBe('connexion');
    const r = b.retourDe(adresse);
    b.lieu.search = r.search;
    const fin = await b.compte.terminerRetour();
    expect(fin).toEqual({ ok: true, lien: { compte: COMPTE, email: 'k***@x.fr', jeton: 'jeton-ec-partie-ancienne' }, partie: 'ec-partie-ancienne' });
    expect(vues[0]).toEqual([
      { joueur: 'ec-partie-tablette', nom: 'Écluse (tablette)', maj: '2026-12-29T10:00:00Z' },
      { joueur: 'ec-partie-ancienne', maj: '2026-11-01T00:00:00Z' },
    ]);
    expect(b.compte.appareil()).toBe('ec-partie-ancienne');
    expect(b.compte.appareil()).not.toBe(avant);
    expect(b.appels.map((a) => a.url)).toEqual(['/api/v2/appareils/connexion', '/api/v2/appareils/reprendre']);
    expect(b.appels[1]!.corps).toEqual({ jeu: 'ecluse', choix: 'ticket-1', joueur: 'ec-partie-ancienne', nom: 'Écluse' });
    expect(b.appels.some((a) => a.url === '/api/v2/appareils/echanger')).toBe(false);
  });

  it('joueur qui renonce, compte sans partie, choisirPartie manquant', async () => {
    const b = banc({ choisirPartie: () => null });
    await b.compte.relier({ mode: 'connexion' });
    b.lieu.search = b.retourDe(b.lieu.vers[0]!).search;
    expect(await b.compte.terminerRetour()).toEqual({ ok: false, raison: 'annule' });
    expect(b.compte.lien()).toBeNull();
    expect(b.appels).toHaveLength(1);

    const sans = banc();
    await expect(sans.compte.relier({ mode: 'connexion' })).rejects.toThrow(/choisirPartie/);
    expect(sans.lieu.vers).toEqual([]);
  });

  it('par défaut, relier() garde le mode lien de la 0.6.0 (pas de mode dans l’adresse, même résultat)', async () => {
    const b = banc({ choisirPartie: () => 'ec-partie-tablette' });
    await b.compte.relier();
    expect(new URL(b.lieu.vers[0]!).searchParams.has('mode')).toBe(false);
    b.lieu.search = b.retourDe(b.lieu.vers[0]!).search;
    expect(await b.compte.terminerRetour()).toEqual({ ok: true, lien: { compte: COMPTE, email: 'k***@x.fr', jeton: 'jeton-lien' } });
  });
});

describe('compte v3 : retour dans l’app Android', () => {
  it('retourAppli et ouvrirAppli servent seulement dans l’app ; l’App Link termine et ferme l’onglet', async () => {
    const ouvert: string[] = [];
    const web = banc({ retourAppli: 'https://ecluse.orbitestudio.com/?orbite=retour', ouvrirAppli: (u) => void ouvert.push(u) });
    await web.compte.relier();
    expect(new URL(web.lieu.vers[0]!).searchParams.get('retour')).toBe('https://localhost/?orbite=retour');
    expect(ouvert).toEqual([]);

    const open = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    const app = banc({
      natif: () => true, retourAppli: 'https://ecluse.orbitestudio.com/?orbite=retour',
      ouvrirAppli: ouvrirNavigateur(() => ({ open, close })),
    });
    await app.compte.relier();
    expect(app.lieu.vers).toEqual([]);
    const adresse = (open.mock.calls[0] as unknown as [{ url: string }])[0].url;
    expect(new URL(adresse).searchParams.get('retour')).toBe('https://ecluse.orbitestudio.com/?orbite=retour');
    let ecouteur: ((d: { url: string }) => void) | undefined;
    const retours: RetourV3[] = [];
    await ecouterRetourApp({
      disponible: () => true, compte: app.compte, surRetour: (r) => retours.push(r), navigateur: () => ({ open, close }),
      charger: () => ({ addListener: async (_e, f) => { ecouteur = f; return { remove: async () => {} }; } }),
    });
    ecouteur!({ url: app.retourDe(adresse).toString() });
    await vi.waitFor(() => expect(retours).toEqual([{ ok: true, lien: { compte: COMPTE, email: 'k***@x.fr', jeton: 'jeton-lien' } }]));
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('serveur : droitsV3 et réponses typées', () => {
  it('lit /api/v2/droits avec le jeton d’appareil, cache par jeton, délié sur 401', async () => {
    const appels: { url: string; auth: string | null }[] = [];
    let statut = 200;
    const fetch = vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
      appels.push({ url: String(u), auth: new Headers(init.headers).get('authorization') });
      return statut === 200 ? rep(200, { compte: COMPTE, droits: [{ produit: 'cogito:complet', actif: true, expire: null, source: 'stripe' }, { produit: 'cogito:pass', actif: false }] }) : rep(statut, { error: 'jeton_invalide' });
    });
    const l = creerLiaison({ jeu: 'cogito', nom: 'Cogito', secret: () => 'secret-du-jeu', fetch: fetch as unknown as typeof globalThis.fetch, journal: () => {} });
    const jeton = 'jeton-appareil-0123456789';
    const d = await l.droitsV3(jeton);
    expect(d).toEqual({ actifs: ['cogito:complet'], droits: [{ produit: 'cogito:complet', actif: true, expire: null, source: 'stripe' }, { produit: 'cogito:pass', actif: false }] });
    expect(appels[0]).toEqual({ url: 'https://orbitestudio.com/api/v2/droits', auth: `Bearer ${jeton}` });
    await l.droitsV3(jeton);
    expect(fetch).toHaveBeenCalledTimes(1);
    statut = 503;
    expect(await l.droitsV3(jeton, { frais: true })).toMatchObject({ actifs: ['cogito:complet'], panne: true });
    statut = 401;
    expect(await l.droitsV3(jeton, { frais: true })).toEqual({ delie: true, actifs: [], droits: [] });
    expect(await l.droitsV3('court')).toEqual({ delie: true, actifs: [], droits: [] });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('connexion : parties typées (dates en texte ou null), champs lisibles sans rétrécir', async () => {
    const fetch = vi.fn(async () => rep(200, { compte: COMPTE, email: 'k***@x.fr', parties: [{ joueur: 'partie-0001', nom: 'Tablette', vu_le: '2026-12-29T10:00:00Z', relie_le: 42 }] }));
    const l = creerLiaison({ jeu: 'cartolette', nom: 'Cartolette', secret: () => 's', cleLien: () => 'cle', fetch: fetch as unknown as typeof globalThis.fetch });
    const r = await l.connexion('code-0123456789');
    const parties = r.corps.parties ?? [];
    expect(parties[0]).toMatchObject({ joueur: 'partie-0001', nom: 'Tablette', vu_le: '2026-12-29T10:00:00Z', relie_le: null });
    expect(typeof parties[0]!.lien).toBe('string');
    const erreur = await l.connexion('?');
    expect(erreur.corps.erreur).toBe('parametres');
    expect(erreur.corps.parties).toBeUndefined();
  });
});

describe('natif : liens du jeu et rappel avec données', () => {
  it('ecouterLiens : lancement une fois par session, doublon ignoré, retours Orbite et autres hôtes ignorés', async () => {
    const ss = fauxStorage();
    vi.stubGlobal('sessionStorage', ss);
    try {
      let ecouteur: ((d: { url: string }) => void) | undefined;
      const recus: string[] = [];
      const lancer = () => ecouterLiens({
        disponible: () => true, hotes: ['palissandre.orbitestudio.com'], surLien: (u) => recus.push(u.pathname),
        charger: () => ({
          addListener: async (_e, f) => { ecouteur = f; return { remove: async () => {} }; },
          getLaunchUrl: async () => ({ url: 'https://palissandre.orbitestudio.com/partie/abc123' }),
        }),
      });
      await lancer();
      ecouteur!({ url: 'https://palissandre.orbitestudio.com/partie/abc123' }); // même lien juste après : doublon
      ecouteur!({ url: 'https://palissandre.orbitestudio.com/?orbite=retour&code=c&etat=e' });
      ecouteur!({ url: 'https://autre.example/partie/zzz999' });
      ecouteur!({ url: 'https://palissandre.orbitestudio.com/partie/def456' });
      expect(recus).toEqual(['/partie/abc123', '/partie/def456']);
      await lancer(); // WebView rechargée : l'adresse de lancement n'est pas rendue deux fois
      expect(recus).toEqual(['/partie/abc123', '/partie/def456']);
      const web: string[] = [];
      await ecouterLiens({ disponible: () => false, surLien: (u) => web.push(u.href), charger: () => { throw new Error('pas chargé'); } });
      expect(web).toEqual([]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('lienInvitation : base, chemin et paramètres', () => {
    expect(lienInvitation('https://palissandre.orbitestudio.com/', '/partie/abc123')).toBe('https://palissandre.orbitestudio.com/partie/abc123');
    expect(lienInvitation('https://jeu.orbitestudio.com', 'defi', { graine: 42, de: 'Léa', vide: null })).toBe('https://jeu.orbitestudio.com/defi?graine=42&de=L%C3%A9a');
  });

  it('rappel quotidien : données passées en extra, alarme inexacte ; sans données, comme avant', async () => {
    const programmes: unknown[] = [];
    const n: PluginNotifications = {
      checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }),
      createChannel: async () => {}, cancel: async () => {}, schedule: async (o) => { programmes.push(o.notifications[0]); },
    };
    const r = creerRappel({ charger: () => n, id: 7, canal: 'rappel', nomCanal: 'Rappel', disponible: () => true });
    await r.programmer(18, 30, 'Titre', 'Texte', { ecran: 'defi', jour: 12 });
    expect(programmes[0]).toMatchObject({ id: 7, extra: { ecran: 'defi', jour: 12 }, isExactNotification: false });
    await r.programmer(18, 30, 'Titre', 'Texte');
    expect(programmes[1]).not.toHaveProperty('extra');
  });
});
