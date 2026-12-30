// @vitest-environment jsdom
// Bugs trouvés par l'audit du kit avant la 0.6.0 : chaque test reproduit le cas qui échouait.
import { describe, expect, it, vi } from 'vitest';
import { creerSauvegarde, emplacementUnique, type Distante, type Transport } from '../src/sauvegarde';
import { compteOrbite } from '../src/compte-v3';
import { creerStockage } from '../src/stockage';
import { initPub } from '../src/pub/pub';
import type { Adaptateur } from '../src/pub/pub';
import { creerQualite } from '../src/qualite';
import { ecouterRetourApp } from '../src/natif';
import { creerBoutique, verificateurServeur, type AchatNatif, type PluginAchats } from '../src/achats';
import { creerLiaison } from '../src/serveur-compte';
import { nettoyerMessage } from '../src/mesure';

type P = { n: number };
const fs = (m = new Map<string, string>()) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });

/** Faux site : révisions, 409 si la révision ne correspond pas, suppressions. */
function serveur() {
  const lignes = new Map<string, { revision: number; data: unknown; supprime: boolean; maj: string }>();
  const vue = (e: string, l: { revision: number; data: unknown; supprime: boolean; maj: string }): Distante =>
    ({ emplacement: e, revision: l.revision, maj: l.maj, supprime: l.supprime, donnees: l.supprime ? null : l.data } as Distante);
  const t = {
    lignes,
    relie: () => true,
    lister: async () => ({ ok: true, statut: 200, corps: { sauvegardes: [...lignes].map(([e, l]) => vue(e, l)) } }),
    ecrire: async (e: string, rev: number, d: unknown) => {
      const l = lignes.get(e);
      if ((l?.revision ?? 0) !== rev) return { ok: false, statut: 409, corps: { sauvegarde: l ? vue(e, l) : null } };
      lignes.set(e, { revision: rev + 1, data: d, supprime: false, maj: new Date().toISOString() });
      return { ok: true, statut: 200, corps: { revision: rev + 1 } };
    },
    supprimer: async (e: string, rev: number) => {
      const l = lignes.get(e);
      if (!l || l.supprime) return { ok: true, statut: 200, corps: { revision: l?.revision ?? 0 } };
      if (l.revision !== rev) return { ok: false, statut: 409, corps: { sauvegarde: vue(e, l) } };
      lignes.set(e, { ...l, revision: l.revision + 1, data: null, supprime: true });
      return { ok: true, statut: 200, corps: { revision: l.revision + 1 } };
    },
  };
  return t as typeof t & Transport;
}

describe('sauvegarde', () => {
  it('une suppression ici n’efface pas ce qu’un autre appareil a joué depuis (409, la partie revient)', async () => {
    const t = serveur();
    const m = new Map<string, string>();
    const profils: Record<string, P> = { lea: { n: 1 } };
    const s = creerSauvegarde<P>({
      cle: 'k', transport: t, format: 1, stockage: creerStockage(() => fs(m)), decoder: (d) => d as P, fusionner: (a, b) => ({ n: Math.max(a.n, b.n) }),
      emplacements: { connu: (e) => e in profils, lire: (e) => profils[e] ?? null, ecrire: (e, d) => { profils[e] = d; }, aEnvoyer: () => Object.keys(profils),
        adopter: (e, d) => { profils[e] = d; return 'repris'; }, supprimer: (e) => { delete profils[e]; return true; } },
    });
    await s.synchroniser();
    await t.ecrire('lea', 1, { format: 1, partie: { n: 99 } });
    delete profils.lea;
    s.noterSuppression('lea');
    await s.synchroniser();
    expect(t.lignes.get('lea')!.supprime).toBe(false);
    expect(profils.lea).toEqual({ n: 99 });
    // sans changement ailleurs, la suppression passe
    delete profils.lea;
    s.noterSuppression('lea');
    await s.synchroniser();
    expect(t.lignes.get('lea')!.supprime).toBe(true);
  });
  it('409 avec une version en ligne illisible ici (format plus récent) : jamais écrasée', async () => {
    const t = serveur();
    const ici: P = { n: 1 };
    t.lignes.set('principal', { revision: 5, data: { format: 2, partie: { v2: true } }, supprime: false, maj: '' });
    const m = new Map([['k', JSON.stringify({ emplacements: { principal: { revision: 4, local: 2, envoye: 1, modifie: 0 } }, supprimes: [] })]]);
    const s = creerSauvegarde<P>({
      cle: 'k', transport: { ...t, lister: async () => ({ ok: true, statut: 200, corps: { sauvegardes: [] } }) }, format: 1, stockage: creerStockage(() => fs(m)),
      decoder: (d, f) => (f === 1 ? (d as P) : null), fusionner: (a, b) => ({ n: Math.max(a.n, b.n) }),
      emplacements: emplacementUnique({ lire: () => ici, ecrire: () => {}, adopter: () => 'fusion' }),
    });
    await s.synchroniser();
    expect((t.lignes.get('principal')!.data as { format: number }).format).toBe(2);
  });
  it('un seul emplacement effacé ailleurs : la partie d’un appareil fraîchement relié est envoyée', async () => {
    const t = serveur();
    t.lignes.set('principal', { revision: 3, data: null, supprime: true, maj: '' });
    const ici: P = { n: 42 };
    const s = creerSauvegarde<P>({
      cle: 'k', transport: t, format: 1, stockage: creerStockage(((m) => () => fs(m))(new Map<string, string>())), decoder: (d) => d as P, fusionner: (a) => a,
      emplacements: emplacementUnique({ lire: () => ici, ecrire: () => {}, adopter: () => 'fusion' }),
    });
    await s.synchroniser();
    expect(t.lignes.get('principal')).toMatchObject({ supprime: false, data: { partie: { n: 42 } } });
  });
  it('délié pendant une synchro : rien n’est réécrit, l’état reste inactif', async () => {
    const t = serveur();
    t.lignes.set('principal', { revision: 2, data: { format: 1, partie: { n: 5 } }, supprime: false, maj: '' });
    const m = new Map<string, string>();
    let s: ReturnType<typeof creerSauvegarde<P>>;
    const lent: Transport = { ...t, lister: async () => { s.oublier(); return t.lister(); } };
    s = creerSauvegarde<P>({
      cle: 'k', transport: lent, format: 1, stockage: creerStockage(() => fs(m)), decoder: (d) => d as P, fusionner: (a) => a,
      emplacements: emplacementUnique({ lire: () => ({ n: 1 }), ecrire: () => {}, adopter: () => 'repris' }),
    });
    await s.synchroniser();
    expect(m.has('k')).toBe(false);
    expect(s.etat().etat).toBe('inactif');
  });
});

describe('compte v3 : adresse de retour personnalisée', () => {
  it('App Link https://jeu/retour sans ?orbite=retour : reconnue', async () => {
    const m = new Map<string, string>();
    let parti = '';
    const c = compteOrbite({
      jeu: 'x', nom: 'X', prefixeAppareil: 'x-', cles: { lien: 'l', appareil: 'a', retour: 'r' }, retour: 'https://x.orbitestudio.com/retour',
      stockage: creerStockage(() => fs(m)),
      lieu: () => ({ origin: 'https://localhost', pathname: '/', search: '', assign: (u: string) => { parti = u; }, nettoyer: () => {} }),
      fetch: (async () => new Response(JSON.stringify({ compte: 'c', email: 'e', jeton: 'j' }), { status: 200 })) as unknown as typeof fetch,
    } as never);
    await c.relier();
    const etat = new URL(parti).searchParams.get('etat')!;
    expect(await c.terminerRetour('https://x.orbitestudio.com/autre?code=abc&etat=e')).toBeNull();
    expect(await c.terminerRetour(`https://x.orbitestudio.com/retour?code=abc&etat=${etat}`)).not.toBeNull();
  });
});

const fauxAd = (o: Partial<Adaptateur>): Adaptateur =>
  ({ nom: 'h5', init: async () => {}, chargementFini() {}, partieDebut() {}, partieFin() {}, pause: async () => {}, recompense: async () => false, ...o }) as Adaptateur;
describe('pub', () => {
  it('pub qui démarre après le délai maximum : le jeu n’est pas laissé en pause', async () => {
    vi.useFakeTimers();
    try {
      let enPause = 0, t = 0;
      const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'h5', surPause: () => enPause++, surReprise: () => enPause--, horloge: () => t,
        fabrique: async () => fauxAd({ pause: (debut: () => void) => new Promise<void>((ok) => setTimeout(() => { debut(); setTimeout(ok, 10_000); }, 50_000)) }) } as never);
      pub.partieDebut(); t = 4 * 60_000; pub.partieFin();
      const p = pub.pause('game-over');
      await vi.advanceTimersByTimeAsync(46_000);
      await p;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(enPause).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('un ajustement NaN ne supprime pas les règles', async () => {
    const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'h5', surPause() {}, surReprise() {}, horloge: () => 0,
      ajustements: { delaiInitialMs: NaN, ecartPausesMs: NaN }, fabrique: async () => fauxAd({}) } as never);
    expect(await pub.pause('game-over')).toBe(false);
  });
  it('une régie qui ne finit jamais son init ne bloque pas le jeu (sans pub au bout de delaiInitMs)', async () => {
    const pub = await initPub({ jeu: 't', profil: 'casual', plateforme: 'h5', surPause() {}, surReprise() {}, delaiInitMs: 50,
      fabrique: async () => fauxAd({ init: () => new Promise(() => {}) }) } as never);
    expect(pub.plateforme).toBe('aucune');
  });
});

describe('qualité', () => {
  it('un appareil à 8 images/s baisse la qualité', () => {
    const q = creerQualite({ prefixe: 't', stockage: creerStockage(() => fs()), recherche: () => '' });
    const surLent = vi.fn();
    const m = q.mesure(surLent, () => 'riche');
    for (let i = 0; i < 200; i++) m.image(125);
    expect(surLent).toHaveBeenCalled();
  });
});

describe('App Link', () => {
  it('adresse de lancement rejouée (rechargement) : pas d’erreur affichée ; affichage fautif sans fuite', async () => {
    const surRetour = vi.fn();
    let premier = true;
    const compte = { terminerRetour: async () => { const r = premier ? { ok: true } : { ok: false, raison: 'etat' }; premier = false; return r as never; } };
    const remove = vi.fn(async () => {});
    const app = { addListener: async () => ({ remove }), getLaunchUrl: async () => ({ url: 'https://x/?orbite=retour&code=1&etat=e' }) };
    await ecouterRetourApp({ charger: () => app as never, disponible: () => true, compte: compte as never, surRetour });
    await ecouterRetourApp({ charger: () => app as never, disponible: () => true, compte: compte as never, surRetour });
    expect(surRetour.mock.calls.map((c) => c[0])).toEqual([{ ok: true }]);
    sessionStorage.clear();
    const stop = await ecouterRetourApp({ charger: () => app as never, disponible: () => true, compte: { terminerRetour: async () => ({ ok: true }) } as never,
      surRetour: () => { throw new Error('ui'); } });
    stop();
    expect(remove).toHaveBeenCalled();
  });
});

describe('achats', () => {
  const PRODUITS = { complet: { type: 'definitif' as const } };
  const mem = () => { const d: Record<string, string> = {}; return { d, getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => { d[k] = v; }, removeItem: (k: string) => { delete d[k]; } }; };
  const plugin = (): PluginAchats => ({ details: async () => ({ produits: [] }), achats: async () => ({ achats: [] }), acheter: async () => ({ etat: 'annule' }),
    consommer: async () => {}, addListener: async () => ({ remove: async () => undefined }) });
  it('400 { ok: false } du serveur du jeu (jeton mal formé) : un refus, pas une panne', async () => {
    const f = (async () => new Response(JSON.stringify({ ok: false, raison: 'invalide' }), { status: 400 })) as unknown as typeof fetch;
    expect(await verificateurServeur('https://jeu/api/achats/verifier', f)('complet', 'faux')).toBe('refuse');
    const h = (async () => new Response('{}', { status: 502 })) as unknown as typeof fetch;
    expect(await verificateurServeur('https://jeu/api/achats/verifier', h)('complet', 'x')).toBe('injoignable');
  });
  it('achat fait pendant la restauration du démarrage : gardé', async () => {
    let lacher!: () => void;
    const p = plugin();
    let n = 0;
    p.achats = async () => { n++; if (n === 1) await new Promise<void>((r) => { lacher = r; }); return { achats: [] as AchatNatif[] }; };
    p.acheter = async () => ({ etat: 'achete', produit: 'complet', jeton: 'jeton-complet-0123456789' });
    const b = creerBoutique({ prefixe: 'r', produits: PRODUITS, test: false, stockage: mem(), natif: p, verifier: async () => 'ok' });
    const init = b.initAchats();
    await new Promise((r) => setTimeout(r, 0));
    expect(await b.acheter('complet')).toBe('achete');
    lacher(); await init;
    expect(b.possede('complet')).toBe(true);
  });
});

describe('serveur/compte', () => {
  it('sans secret : verifierLien répond invalide au lieu de planter', async () => {
    const l = creerLiaison({ jeu: 'x', nom: 'X', secret: () => undefined, journal: () => {} });
    expect(await l.verifierLien('0f8fad5b-d9cb-469f-a165-70867728950e', 'joueur-12345', 'abc')).toBe('invalide');
    expect(await l.jetonLien('0f8fad5b-d9cb-469f-a165-70867728950e', 'joueur-12345')).toBe('');
  });
  it('cache des droits : deux parties ne se confondent pas', async () => {
    let appels = 0;
    const f = (async () => { appels++; return new Response(JSON.stringify({ droits: [{ produit: 'p', actif: true }] }), { status: 200 }); }) as unknown as typeof fetch;
    const l = creerLiaison({ jeu: 'x', nom: 'X', secret: () => 's', fetch: f, journal: () => {} });
    await l.droits('0f8fad5b-d9cb-469f-a165-70867728950e', 'a:joueur-1');
    expect(await l.droits('0f8fad5b-d9cb-469f-a165-70867728950e:a', 'joueur-1')).toMatchObject({ actifs: [], panne: true });
    expect(appels).toBe(1);
  });
});

describe('mesure : messages d’erreur', () => {
  it('ni jeton dans une adresse, ni e-mail, ni longue suite de chiffres', () => {
    expect(nettoyerMessage('Failed to fetch https://api.x.com/v1/a?token=SECRET pour kevin@example.com, id 123456789'))
      .toBe('Failed to fetch https://api.x.com/v1/a pour <email>, id <n>');
  });
});
