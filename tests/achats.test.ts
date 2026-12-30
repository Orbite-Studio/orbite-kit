import { describe, expect, it, vi } from 'vitest';
import { creerBoutique as creer, verificateurServeur, type AchatNatif, type InfoProduit, type OptionsBoutique, type PluginAchats, type StockageAchats as Stockage, type Verdict } from '../src/achats';

// Catalogue de Tuileau, pour reprendre ses tests tels quels.
const PRODUITS = {
  tuileau_complet: { type: 'definitif', avantages: ['complet', 'sansPub'] },
  tuileau_sans_pub: { type: 'definitif', avantages: ['sansPub'] },
  tuileau_offre_bienvenue: { type: 'definitif', pieces: 1000, avantages: ['sansPub'] },
  tuileau_pieces_s: { type: 'consommable', pieces: 400 },
  tuileau_pieces_m: { type: 'consommable', pieces: 1200 },
  tuileau_pieces_l: { type: 'consommable', pieces: 3000 },
} satisfies Record<string, InfoProduit>;
type Id = keyof typeof PRODUITS;
const creerBoutique = (o: Omit<OptionsBoutique<Id>, 'prefixe' | 'produits'>) => creer<Id>({ prefixe: 'tuileau', produits: PRODUITS, ...o });

// Achats Google Play crus seulement après vérification par le serveur du jeu (POST /api/achats/verifier).
function memoire(init: Record<string, string> = {}): Stockage & { d: Record<string, string> } {
  const d = { ...init };
  return { d, getItem: k => d[k] ?? null, setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; } };
}
function plugin(achats: AchatNatif[], prochain?: Awaited<ReturnType<PluginAchats['acheter']>>) {
  const consommes: string[] = [];
  const p: PluginAchats = {
    details: async () => ({ produits: [] }),
    achats: async () => ({ achats }),
    acheter: async () => prochain ?? { etat: 'annule' },
    consommer: async ({ jeton }) => { consommes.push(jeton); },
    addListener: async () => ({ remove: async () => undefined }),
  };
  return { p, consommes };
}
const verdict = (v: Verdict) => vi.fn(async () => v);
const COMPLET: AchatNatif = { produit: 'tuileau_complet', jeton: 'jeton-complet-0123456789', etat: 'achete' };

describe('achats Google Play vérifiés par le serveur', () => {
  it('réponse OK : possédé, puis gardé hors ligne au démarrage suivant', async () => {
    const s = memoire();
    const b = creerBoutique({ test: false, natif: plugin([COMPLET]).p, stockage: s, verifier: verdict('ok') });
    expect(b.possede('tuileau_complet')).toBe(false);
    await b.initAchats();
    expect(b.possede('tuileau_complet')).toBe(true);
    // hors ligne : le serveur est injoignable, mais l'achat a déjà été vérifié une fois
    const b2 = creerBoutique({ test: false, natif: plugin([COMPLET]).p, stockage: s, verifier: verdict('injoignable') });
    expect(b2.possede('tuileau_complet')).toBe(true);
    await b2.initAchats();
    expect(b2.possede('tuileau_complet')).toBe(true);
  });

  it('faux achat (faux service de facturation) refusé par le serveur : rien de débloqué ni livré', async () => {
    const s = memoire();
    const { p, consommes } = plugin([COMPLET, { produit: 'tuileau_pieces_l', jeton: 'faux-jeton-pieces-0123', etat: 'achete' }]);
    const b = creerBoutique({ test: false, natif: p, stockage: s, verifier: verdict('refuse') });
    const recus: number[] = [];
    b.surPieces(n => recus.push(n));
    await b.initAchats();
    expect(b.possede('tuileau_complet')).toBe(false);
    expect(recus).toEqual([]);
    expect(consommes).toEqual([]);
  });

  it('jamais vérifié et serveur injoignable : pas possédé, achat « en attente », réessayé ensuite', async () => {
    const s = memoire({ 'tuileau.achats': JSON.stringify(['tuileau_complet']) }); // ancienne clé, jamais vérifiée
    const b = creerBoutique({ test: false, natif: plugin([COMPLET], { etat: 'achete', produit: 'tuileau_complet', jeton: COMPLET.jeton }).p, stockage: s, verifier: verdict('injoignable') });
    expect(b.possede('tuileau_complet')).toBe(false);
    await b.initAchats();
    expect(b.possede('tuileau_complet')).toBe(false);
    // de retour en ligne : la relecture serveur le débloque (migration douce des anciens achats)
    const b2 = creerBoutique({ test: false, natif: plugin([COMPLET]).p, stockage: s, verifier: verdict('ok') });
    await b2.initAchats();
    expect(b2.possede('tuileau_complet')).toBe(true);
  });

  it('pièces : livrées et consommées seulement après réponse OK', async () => {
    const pieces: AchatNatif = { produit: 'tuileau_pieces_m', jeton: 'jeton-pieces-0123456789', etat: 'achete' };
    const s = memoire();
    const hors = plugin([pieces]);
    const b = creerBoutique({ test: false, natif: hors.p, stockage: s, verifier: verdict('injoignable') });
    const recus: number[] = [];
    b.surPieces(n => recus.push(n));
    await b.initAchats();
    expect(recus).toEqual([]);
    expect(hors.consommes).toEqual([]); // Google le garde : nouvel essai au prochain démarrage
    const en = plugin([pieces]);
    const b2 = creerBoutique({ test: false, natif: en.p, stockage: s, verifier: verdict('ok') });
    b2.surPieces(n => recus.push(n));
    await b2.initAchats();
    expect(recus).toEqual([1200]);
    expect(en.consommes).toEqual([pieces.jeton]);
  });

  it('serveur sans identifiants Google (non configuré) : comportement d\'avant, l\'appareil fait foi', async () => {
    const s = memoire();
    const b = creerBoutique({ test: false, natif: plugin([COMPLET]).p, stockage: s, verifier: verdict('non-configure') });
    await b.initAchats();
    expect(b.possede('tuileau_complet')).toBe(true);
    const b2 = creerBoutique({ test: false, natif: plugin([COMPLET]).p, stockage: s, verifier: verdict('injoignable') });
    expect(b2.possede('tuileau_complet')).toBe(true);
  });

  it('acheter : refus du serveur = erreur, serveur injoignable = en attente', async () => {
    const r1 = creerBoutique({ test: false, natif: plugin([], { etat: 'achete', produit: 'tuileau_complet', jeton: COMPLET.jeton }).p, stockage: memoire(), verifier: verdict('refuse') });
    expect(await r1.acheter('tuileau_complet')).toBe('erreur');
    expect(r1.possede('tuileau_complet')).toBe(false);
    const r2 = creerBoutique({ test: false, natif: plugin([], { etat: 'achete', produit: 'tuileau_complet', jeton: COMPLET.jeton }).p, stockage: memoire(), verifier: verdict('injoignable') });
    expect(await r2.acheter('tuileau_complet')).toBe('en-attente');
    const r3 = creerBoutique({ test: false, natif: plugin([], { etat: 'achete', produit: 'tuileau_complet', jeton: COMPLET.jeton }).p, stockage: memoire(), verifier: verdict('ok') });
    expect(await r3.acheter('tuileau_complet')).toBe('achete');
    expect(r3.possede('tuileau_complet')).toBe(true);
  });

  it('verificateurServeur : traduit les réponses de l\'API', async () => {
    const rep = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await verificateurServeur('u', rep(200, { ok: true }))('tuileau_complet', 'j')).toBe('ok');
    expect(await verificateurServeur('u', rep(200, { ok: false, raison: 'inconnu' }))('tuileau_complet', 'j')).toBe('refuse');
    expect(await verificateurServeur('u', rep(503, { erreur: 'verification_indisponible' }))('tuileau_complet', 'j')).toBe('non-configure');
    expect(await verificateurServeur('u', rep(503, {}))('tuileau_complet', 'j')).toBe('injoignable'); // 503 d'un intermédiaire
    expect(await verificateurServeur('u', rep(502, { ok: false }))('tuileau_complet', 'j')).toBe('injoignable');
    expect(await verificateurServeur('u', (async () => { throw new TypeError('réseau'); }) as unknown as typeof fetch)('tuileau_complet', 'j')).toBe('injoignable');
  });
});

describe('tarif et mode test (Teinte)', () => {
  it('montant et devise de Google Play pour la mesure ; {} si inconnus', async () => {
    const p: PluginAchats = {
      details: async () => ({ produits: [{ produit: 'tuileau_complet', prix: '3,99 €', montant: 3.989999, devise: 'eur' }, { produit: 'tuileau_pieces_s', prix: '0,99 €' }] }),
      achats: async () => ({ achats: [] }), acheter: async () => ({ etat: 'annule' }), consommer: async () => {},
      addListener: async () => ({ remove: async () => undefined }),
    };
    const b = creerBoutique({ test: false, natif: p, stockage: memoire() });
    await b.initAchats();
    expect(b.tarif('tuileau_complet')).toEqual({ prix: 3.99, devise: 'EUR' });
    expect(b.tarif('tuileau_pieces_s')).toEqual({});
  });
  it('estModeTest : par défaut en développement si demandé, ?boutique=non le coupe', async () => {
    const { estModeTest } = await import('../src/achats');
    expect(estModeTest({ DEV: true }, '')).toBe(false);
    expect(estModeTest({ DEV: true }, '?boutique=test')).toBe(true);
    expect(estModeTest({ DEV: true }, '', { parDefautEnDev: true })).toBe(true);
    expect(estModeTest({ DEV: true }, '?boutique=non', { parDefautEnDev: true })).toBe(false);
    expect(estModeTest({}, '', { parDefautEnDev: true })).toBe(false);
  });
});
