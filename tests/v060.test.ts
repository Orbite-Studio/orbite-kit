// Corrections et ajouts 0.6.0, remontés par les migrations (Teinte, Naguère, Interligne, Enluminure, Reelix, Mosaïste).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creerAvis, creerRappel, pluginDe, sansThen } from '../src/natif';
import { copieMelangee, hasard, melanger } from '../src/hasard';
import { creerEnvoi, Mesure, type Contexte, type Evenement } from '../src/mesure';
import { creerStockage } from '../src/stockage';
import { creerSauvegarde, emplacementUnique } from '../src/sauvegarde';
import { creerBoutique, type AchatNatif, type PluginAchats } from '../src/achats';
import { creerLiaison } from '../src/serveur-compte';
import { fauxServeur, fauxStorage } from './faux';

/** Comme un plugin Capacitor (registerPlugin) : un proxy qui répond à tout, `then` compris, sans jamais rappeler. */
function proxyCapacitor(methodes: Record<string, (...a: unknown[]) => unknown>) {
  return new Proxy({}, { get: (_t, k) => (k in methodes ? methodes[k as string] : () => new Promise(() => {})) }) as Record<string, (...a: unknown[]) => Promise<unknown>>;
}

describe('natif : plugin Capacitor « thenable »', () => {
  it('pluginDe et une fonction qui rend le plugin directement se chargent', async () => {
    const requestReview = vi.fn(async () => {});
    const plug = proxyCapacitor({ requestReview });
    await creerAvis({ charger: pluginDe(async () => ({ InAppReview: plug as never }), 'InAppReview'), disponible: () => true }).demander();
    await creerAvis({ charger: () => plug as never, disponible: () => true }).demander();
    await creerAvis({ charger: async () => sansThen(plug) as never, disponible: () => true }).demander();
    expect(requestReview).toHaveBeenCalledTimes(3);
  });
  it('plugin rendu dans une promesse : erreur claire au bout de 10 s, plus d’attente infinie', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const plug = proxyCapacitor({});
      const r = creerRappel({ charger: async () => plug as never, id: 1, canal: 'c', nomCanal: 'C', disponible: () => true });
      const p = r.autoriser();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await p).toBe(false);
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/pluginDe/);
    } finally { vi.useRealTimers(); warn.mockRestore(); }
  });
});

describe('hasard : melanger en place, copieMelangee', () => {
  it('même suite ; la copie laisse l’original', () => {
    const t = [1, 2, 3, 4, 5, 6];
    const c = copieMelangee(hasard(7), t);
    expect(t).toEqual([1, 2, 3, 4, 5, 6]);
    const u = [...t];
    expect(melanger(hasard(7), u)).toBe(u);
    expect(u).toEqual(c);
  });
});

const CTX: Contexte = { url: 'https://jeu.orbitestudio.com/', referrer: '', portail: '', natif: false, ios: false, langue: 'fr', tactile: true };
describe('mesure', () => {
  const ouvrir = (m: Map<string, string>, t: () => number, recus: Evenement[], o: Partial<ConstructorParameters<typeof Mesure>[0]> = {}) =>
    new Mesure({ jeu: 'essai', now: t, envoyer: (e) => recus.push(e), contexte: () => CTX, stockage: creerStockage(() => fauxStorage(m)), ...o });

  it('étape reprise après un rechargement : durée depuis le début, avec reprise', () => {
    const m = new Map<string, string>();
    let t = Date.UTC(2026, 11, 30, 10);
    const recus: Evenement[] = [];
    ouvrir(m, () => t, recus).etape('lecon', 4, 'debut');
    t += 90_000;
    const apres = ouvrir(m, () => t, recus);
    apres.etape('lecon', 4, 'fin');
    expect(recus.at(-1)).toMatchObject({ nom: 'lecon_fin', props: { lecon: 4, duree_s: 90, reprise: true } });
    apres.etape('lecon', 4, 'fin');
    expect(recus.at(-1)!.props).not.toHaveProperty('duree_s');
    apres.etape('lecon', 5, 'debut'); t += 5000; apres.etape('lecon', 5, 'fin');
    expect(recus.at(-1)!.props).toMatchObject({ duree_s: 5 });
    expect(recus.at(-1)!.props).not.toHaveProperty('reprise');
  });
  it('partiesHier et champEtape désactivables', () => {
    const recus: Evenement[] = [];
    const m = ouvrir(new Map(), () => Date.UTC(2026, 11, 30, 10), recus, { partiesHier: false, champEtape: false });
    m.session();
    m.etape('grille', 'g1', 'debut', { grille_id: 'g1' });
    expect(recus[0]!.props).not.toHaveProperty('parties_hier');
    expect(recus[1]!.props).not.toHaveProperty('grille');
    expect(recus[1]!.props).toMatchObject({ grille_du_jour: 1, grille_id: 'g1' });
  });
  it('reprendre : l’ancien champ est aussi écrit (retour à une ancienne version)', () => {
    const map = new Map<string, string>([['essai.mesure', JSON.stringify({ premier: 0, jours: [0], parties: {}, signales: [], grilles: { '5': 2 } })]]);
    const t = Date.UTC(2026, 11, 30, 10);
    const m = ouvrir(map, () => t, [], { reprendre: { grilles: 'grille' } });
    m.etape('grille', 1, 'debut');
    const e = JSON.parse(map.get('essai.mesure')!);
    expect(e.grilles).toEqual(e.etapes.grille);
    expect(e.grilles['5']).toBe(2);
  });
  it('champs inconnus de l’état gardés ; duJourALaFin: false', () => {
    const map = new Map<string, string>([['essai.mesure', JSON.stringify({ premier: 0, jours: [0], parties: {}, signales: [], tuto: { vu: true } })]]);
    const recus: Evenement[] = [];
    const m = ouvrir(map, () => Date.UTC(2026, 11, 30, 10), recus, { duJourALaFin: false });
    m.partieDebut(); m.partieFin();
    m.etape('niveau', 1, 'debut'); m.etape('niveau', 1, 'abandon');
    expect(JSON.parse(map.get('essai.mesure')!).tuto).toEqual({ vu: true });
    expect(recus[0]!.props).toHaveProperty('partie_du_jour');
    expect(recus[1]!.props).not.toHaveProperty('partie_du_jour');
    expect(recus[2]!.props).toHaveProperty('niveau_du_jour');
    expect(recus[3]!.props).not.toHaveProperty('niveau_du_jour');
  });
  it('partieFin sans partie en cours : rien ; parties gardées 14 jours', () => {
    const map = new Map<string, string>();
    let t = Date.UTC(2026, 11, 1, 10);
    const recus: Evenement[] = [];
    const m = ouvrir(map, () => t, recus);
    m.partieFin();
    m.partieDebut(); m.partieFin(); m.partieFin();
    expect(recus.map((e) => e.nom)).toEqual(['partie_debut', 'partie_fin']);
    for (let i = 0; i < 30; i++) { t += 86_400_000; m.partieDebut(); }
    expect(Object.keys(JSON.parse(map.get('essai.mesure')!).parties).length).toBeLessThanOrEqual(15);
    const avant: Evenement[] = [];
    ouvrir(new Map(), () => t, avant, { finSansDebut: true }).partieFin();
    expect(avant.map((e) => e.nom)).toEqual(['partie_fin']);
  });
  describe('envoi', () => {
    afterEach(() => vi.unstubAllGlobals());
    const brancher = (hote: string) => {
      vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
      vi.stubGlobal('window', { dispatchEvent: () => true });
      vi.stubGlobal('location', { hostname: hote, href: `https://${hote}/`, search: '' });
      vi.stubGlobal('CustomEvent', class { constructor(public type: string, public init: unknown) {} });
      const envois: string[] = [];
      vi.stubGlobal('navigator', { sendBeacon: (u: string) => { envois.push(u); return true; } });
      return envois;
    };
    const e = { nom: 'session', props: {}, t: 1 };
    it('TWA reconnue (référent android-app://, retenue pour la session) ; option plateforme', () => {
      const corps: string[] = [];
      brancher('jeu.orbitestudio.com');
      const ss = new Map<string, string>();
      vi.stubGlobal('sessionStorage', { getItem: (k: string) => ss.get(k) ?? null, setItem: (k: string, v: string) => void ss.set(k, v) });
      vi.stubGlobal('document', { referrer: 'android-app://com.orbitestudio.ecluse/' });
      vi.stubGlobal('navigator', { sendBeacon: (_u: string, d: string) => { corps.push(d); return true; } });
      creerEnvoi({ jeu: 'x', env: { PROD: true } }).envoyer(e);
      vi.stubGlobal('document', { referrer: '' });
      creerEnvoi({ jeu: 'x', env: { PROD: true } }).envoyer(e);
      ss.clear();
      creerEnvoi({ jeu: 'x', env: { PROD: true } }).envoyer(e);
      creerEnvoi({ jeu: 'x', env: { PROD: true }, plateforme: 'android' }).envoyer(e);
      expect(corps.map((c) => JSON.parse(c).plateforme)).toEqual(['android', 'android', 'web', 'android']);
    });
    it('active: false coupe ; build ouvert en local coupé, sauf active: true ou VITE_MESURE_URL', () => {
      let envois = brancher('jeu.orbitestudio.com');
      creerEnvoi({ jeu: 'x', env: { PROD: true }, active: false }).envoyer(e);
      creerEnvoi({ jeu: 'x', env: { PROD: true } }).envoyer(e);
      expect(envois.length).toBe(1);
      envois = brancher('localhost');
      creerEnvoi({ jeu: 'x', env: { PROD: true } }).envoyer(e);
      expect(envois.length).toBe(0);
      creerEnvoi({ jeu: 'x', env: { PROD: true }, active: true }).envoyer(e);
      creerEnvoi({ jeu: 'x', env: { PROD: true, VITE_MESURE_URL: 'http://localhost:9/m' } }).envoyer(e);
      expect(envois.length).toBe(2);
    });
  });
});

describe('sauvegarde : un seul emplacement', () => {
  it('appareil fraîchement relié : la partie en ligne passe par adopter, même si « principal » existe ici', async () => {
    const serveur = fauxServeur();
    serveur.lignes.set('principal', { revision: 3, data: { format: 1, partie: { n: 9 } }, deleted: false, updated_at: '2026-12-29T10:00:00.000Z' } as never);
    const m = new Map<string, string>([['t:partie', JSON.stringify({ n: 1 })]]);
    const ls = creerStockage(() => fauxStorage(m));
    const adopter = vi.fn((d: { n: number }) => { ls.ecrireJson('t:partie', d); return 'repris' as const; });
    const emplacements = emplacementUnique<{ n: number }>({ lire: () => ls.json('t:partie', null), ecrire: (d) => void ls.ecrireJson('t:partie', d), adopter });
    const compte = {
      lien: () => ({ compte: 'c', email: '', lien: 'l' }),
      postRelie: async (chemin: string, corps: Record<string, unknown> = {}) => {
        const r = await serveur.fetch(`/api/orbite${chemin}`, { method: 'POST', body: JSON.stringify({ compte: 'c', joueur: 'j', lien: 'jeton', ...corps }) });
        return { ok: r.ok, statut: r.status, corps: (await r.json()) as Record<string, unknown> };
      },
    };
    const s = creerSauvegarde({ cle: 't:nuage', compte: compte as never, emplacements, format: 1, decoder: (d) => d as { n: number }, fusionner: (a) => a, evenements: () => null, stockage: ls });
    await s.synchroniser();
    expect(adopter).toHaveBeenCalledWith({ n: 9 });
    expect(ls.json('t:partie', null)).toEqual({ n: 9 });
    await s.synchroniser();
    expect(adopter).toHaveBeenCalledTimes(1);
  });
});

describe('achats : repli provisoire si le serveur du jeu est injoignable', () => {
  const PRODUITS = { complet: { type: 'definitif' as const }, pieces: { type: 'consommable' as const, pieces: 100 } };
  const memoire = () => { const d: Record<string, string> = {}; return { d, getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => { d[k] = v; }, removeItem: (k: string) => { delete d[k]; } }; };
  const plugin = (achats: AchatNatif[], prochain: Awaited<ReturnType<PluginAchats['acheter']>>): PluginAchats => ({
    details: async () => ({ produits: [] }), achats: async () => ({ achats }), acheter: async () => prochain,
    consommer: async () => {}, addListener: async () => ({ remove: async () => undefined }),
  });
  const ACHAT: AchatNatif = { produit: 'complet', jeton: 'jeton-complet-0123456789', etat: 'achete' };
  it('débloqué tout de suite, gardé au lancement suivant, retiré si le serveur refuse ensuite', async () => {
    const s = memoire();
    const b = creerBoutique({ prefixe: 'e', produits: PRODUITS, test: false, stockage: s, natif: plugin([], { etat: 'achete', produit: 'complet', jeton: ACHAT.jeton }),
      verifier: async () => 'injoignable', provisoireSiInjoignable: true });
    await b.initAchats();
    expect(await b.acheter('complet')).toBe('achete');
    expect(b.possede('complet')).toBe(true);
    const b2 = creerBoutique({ prefixe: 'e', produits: PRODUITS, test: false, stockage: s, natif: plugin([ACHAT], { etat: 'annule' }), verifier: async () => 'injoignable', provisoireSiInjoignable: true });
    expect(b2.possede('complet')).toBe(true);
    await b2.initAchats();
    expect(b2.possede('complet')).toBe(true);
    const b3 = creerBoutique({ prefixe: 'e', produits: PRODUITS, test: false, stockage: s, natif: plugin([ACHAT], { etat: 'annule' }), verifier: async () => 'refuse', provisoireSiInjoignable: true });
    await b3.initAchats();
    expect(b3.possede('complet')).toBe(false);
  });
  it('sans l’option : en attente, comme en 0.5.0 ; pièces livrées avec l’option', async () => {
    const b = creerBoutique({ prefixe: 'e', produits: PRODUITS, test: false, stockage: memoire(), natif: plugin([], { etat: 'achete', produit: 'complet', jeton: ACHAT.jeton }), verifier: async () => 'injoignable' });
    expect(await b.acheter('complet')).toBe('en-attente');
    const p = creerBoutique({ prefixe: 'e', produits: PRODUITS, test: false, stockage: memoire(), natif: plugin([], { etat: 'achete', produit: 'pieces', jeton: 'jeton-pieces-0123456789' }), verifier: async () => 'injoignable', provisoireSiInjoignable: true });
    const recues: number[] = [];
    p.surPieces((n) => recues.push(n));
    expect(await p.acheter('pieces')).toBe('achete');
    expect(recues).toEqual([100]);
  });
});

describe('achats : confiancePossedes (Cartolette)', () => {
  const PRODUITS = { complet: { type: 'definitif' as const } };
  const ACHAT: AchatNatif = { produit: 'complet', jeton: 'jeton-complet-0123456789', etat: 'achete' };
  const memoire = (d: Record<string, string>) => ({ d, getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => { d[k] = v; }, removeItem: (k: string) => { delete d[k]; } });
  const natif = (achats: AchatNatif[]): PluginAchats => ({ details: async () => ({ produits: [] }), achats: async () => ({ achats }), acheter: async () => ({ etat: 'annule' }), consommer: async () => {}, addListener: async () => ({ remove: async () => undefined }) });
  const ouvrir = (s: ReturnType<typeof memoire>, v: 'ok' | 'refuse' | 'injoignable', confiance = true) =>
    creerBoutique({ prefixe: 'c', produits: PRODUITS, test: false, stockage: s, natif: natif([ACHAT]), verifier: async () => v, ...(confiance ? { confiancePossedes: true } : {}) });
  it('possédé avant la vérification : gardé hors ligne, vérifié ensuite, retiré si refusé', async () => {
    expect(ouvrir(memoire({ 'c.achats': '["complet"]' }), 'injoignable', false).possede('complet')).toBe(false);
    const s = memoire({ 'c.achats': '["complet"]' });
    const b = ouvrir(s, 'injoignable');
    expect(b.possede('complet')).toBe(true);
    await b.initAchats();
    expect(b.possede('complet')).toBe(true);
    const ok = ouvrir(s, 'ok');
    await ok.initAchats();
    expect(JSON.parse(s.d['c.achats.verifies']!)).toEqual(['complet']);
    const s2 = memoire({ 'c.achats': '["complet"]' });
    ouvrir(s2, 'injoignable');
    const non = ouvrir(s2, 'refuse');
    await non.initAchats();
    expect(non.possede('complet')).toBe(false);
    expect(ouvrir(s2, 'injoignable').possede('complet')).toBe(false);
  });
});

describe('compte v3 : identifiant de partie donné par le jeu', () => {
  it('appareil() rend celui du jeu s’il est valide, sinon celui de l’appareil', async () => {
    const { compteOrbite } = await import('../src/compte-v3');
    const m = new Map<string, string>();
    let id: string | null = 'cogito:joueur-42';
    const c = compteOrbite({ jeu: 'cogito', nom: 'Cogito', prefixeAppareil: 'cg-', cles: { lien: 'l', appareil: 'a', retour: 'r' }, appareil: () => id,
      stockage: creerStockage(() => fauxStorage(m)) } as never);
    expect(c.appareil()).toBe('cogito:joueur-42');
    id = 'x';
    expect(c.appareil()).toMatch(/^cg-/);
  });
});

describe('serveur/compte : liaison gérée par le serveur du jeu', () => {
  const COMPTE = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const JOUEUR = 'l-0123456789abcdef01234567';
  const site = (routes: Record<string, (corps: Record<string, unknown>, url: string) => [number, unknown]>) => {
    const appels: { url: string; corps: Record<string, unknown>; auth: string }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const corps = init.body ? JSON.parse(String(init.body)) : {};
      appels.push({ url, corps, auth: String((init.headers as Record<string, string>).authorization) });
      const chemin = new URL(url).pathname.replace('/api/v1', '');
      const [s, b] = routes[chemin]?.(corps, url) ?? [404, {}];
      return new Response(JSON.stringify(b), { status: s });
    }) as unknown as typeof fetch;
    return { f, appels };
  };
  const liaison = (f: typeof fetch) => creerLiaison({ jeu: 'enluminure', nom: 'Enluminure', secret: () => 'secret-essai', fetch: f, journal: () => {} });

  it('jeton de lien identique aux copies d’Enluminure et d’Interligne ; vérifié en temps constant', async () => {
    const l = liaison(site({}).f);
    expect(await l.jetonLien(COMPTE, JOUEUR)).toBe('Y37uWH8IHQbU7H49dVGX7q7cWo_apoE_G8HJd_33dhA');
    expect(await l.verifierLien(COMPTE, JOUEUR, 'Y37uWH8IHQbU7H49dVGX7q7cWo_apoE_G8HJd_33dhA')).toBe('ok');
    expect(await l.verifierLien(COMPTE, JOUEUR, 'faux')).toBe('invalide');
    expect(await l.verifierLien(COMPTE, JOUEUR, '')).toBe('absent');
  });
  it('lier, droits en cache par partie, délier, crédits, passage v3', async () => {
    let droits = 0;
    const { f, appels } = site({
      '/liens/echanger': (c) => (c.code === 'code-valable' ? [200, { compte: COMPTE, email: 'k***@gmail.com' }] : [400, { error: 'code_invalide' }]),
      '/droits': () => { droits++; return [200, { droits: [{ produit: 'enluminure:complet', actif: true, expire: null }] }]; },
      '/liens/delier': () => [200, { ok: true }],
      '/credits': () => [200, { credits: [{ id: 'credit-0001', produit: 'x:pieces', quantite: 300 }] }],
      '/credits/confirmer': (c) => [200, { ok: true, confirmes: (c.ids as string[]).length }],
      '/appareils/jeton': () => [200, { compte: COMPTE, email: 'k***', jeton: 'jeton-v3' }],
    });
    const l = liaison(f);
    const r = await l.lier('code-valable', JOUEUR);
    expect(r).toMatchObject({ statut: 200, corps: { compte: COMPTE, lien: await l.jetonLien(COMPTE, JOUEUR) } });
    expect(appels[0]).toMatchObject({ auth: 'Bearer secret-essai', corps: { code: 'code-valable', joueur: JOUEUR, nom: 'Enluminure' } });
    expect((await l.lier('code-perime', JOUEUR)).corps).toEqual({ erreur: 'code_invalide' });
    expect(await l.possede(COMPTE, JOUEUR, 'enluminure:complet')).toBe(true);
    await l.droits(COMPTE, JOUEUR);
    expect(droits).toBe(1);
    await l.droits(COMPTE, JOUEUR, { frais: true });
    expect(droits).toBe(2);
    expect(await l.credits(COMPTE, JOUEUR)).toEqual({ credits: [{ id: 'credit-0001', produit: 'x:pieces', quantite: 300 }] });
    expect(await l.confirmerCredits(COMPTE, JOUEUR, ['credit-0001'])).toEqual({ confirmes: 1 });
    expect(await l.jetonV3(COMPTE, JOUEUR)).toEqual({ statut: 200, corps: { compte: COMPTE, email: 'k***', jeton: 'jeton-v3' } });
    expect(await l.delier(COMPTE, JOUEUR)).toEqual({ statut: 200, corps: { ok: true } });
  });
  it('limite, partie déliée, panne et site injoignable', async () => {
    let panne = false;
    const { f } = site({
      '/liens/echanger': () => [409, { error: 'limite_atteinte', message: '3 parties déjà reliées.', gerer: 'https://orbitestudio.com/compte/' }],
      '/droits': (_c, url) => (url.includes('autre-joueur') ? [404, { error: 'lien_revoque' }] : panne ? [500, {}] : [200, { droits: [{ produit: 'p', actif: true }] }]),
      '/appareils/jeton': () => [404, { error: 'lien_revoque' }],
    });
    const l = liaison(f);
    expect(await l.lier('code-valable', JOUEUR)).toEqual({ statut: 409, corps: { erreur: 'limite_atteinte', message: '3 parties déjà reliées.', gerer: 'https://orbitestudio.com/compte/' } });
    expect((await l.droits(COMPTE, JOUEUR)).actifs).toEqual(['p']);
    panne = true;
    expect(await l.droits(COMPTE, JOUEUR, { frais: true })).toMatchObject({ actifs: ['p'], panne: true });
    expect(await l.droits(COMPTE, 'autre-joueur-123')).toEqual({ delie: true, actifs: [], droits: [] });
    expect(await l.jetonV3(COMPTE, 'autre-joueur-123')).toEqual({ statut: 200, corps: { revoque: true } });
    const hs = liaison((async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch);
    expect((await hs.lier('code-valable', JOUEUR)).statut).toBe(502);
    expect((await creerLiaison({ jeu: 'x', nom: 'X', secret: () => undefined }).lier('code-valable', JOUEUR)).statut).toBe(503);
  });
});
