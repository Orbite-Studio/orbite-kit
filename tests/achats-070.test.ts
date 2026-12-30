import { describe, expect, it, vi } from 'vitest';
import { creerBoutique, pluginNativePurchases, verificateurServeur, type AchatNatif, type InfoProduit, type PluginAchats,
  type PluginNativePurchases, type StockageAchats, type TransactionNP, type Verdict } from '../src/achats';

// Ajouts 0.7.0 de la boutique : crédit par le serveur (Corsaven), adaptateur @capgo/native-purchases.
const PRODUITS = {
  complet: { type: 'definitif', avantages: ['complet'] },
  bienvenue: { type: 'definitif', pieces: 500 },
  gemmes: { type: 'consommable', pieces: 100 },
} satisfies Record<string, InfoProduit>;
type Id = keyof typeof PRODUITS;
function memoire(): StockageAchats & { d: Record<string, string> } {
  const d: Record<string, string> = {};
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
const GEMMES: AchatNatif = { produit: 'gemmes', jeton: 'jeton-gemmes-0123456789', etat: 'achete' };

describe('achats 0.7.0 : crédit par le serveur (creditServeur)', () => {
  it('achat direct OK : « achete », sans pièces livrées ni consommation sur l\'appareil', async () => {
    const pl = plugin([], { etat: 'achete', produit: 'gemmes', jeton: GEMMES.jeton });
    const verifier = vi.fn(async (): Promise<Verdict> => 'ok');
    const s = memoire();
    const b = creerBoutique<Id>({ prefixe: 'c', produits: PRODUITS, test: false, stockage: s, natif: pl.p, verifier, creditServeur: true });
    const pieces = vi.fn();
    b.surPieces(pieces);
    await b.initAchats();
    expect(await b.acheter('gemmes')).toBe('achete');
    expect(verifier).toHaveBeenCalledWith('gemmes', GEMMES.jeton);
    expect(pieces).not.toHaveBeenCalled();
    expect(pl.consommes).toEqual([]);
    expect(s.d['c.achats.livres']).toBeUndefined();
  });

  it('serveur injoignable : « en-attente », même avec provisoireSiInjoignable ; renvoyé au démarrage suivant', async () => {
    const pl = plugin([GEMMES], { etat: 'achete', produit: 'gemmes', jeton: GEMMES.jeton });
    let v: Verdict = 'injoignable';
    const verifier = vi.fn(async () => v);
    const pieces = vi.fn();
    const b = creerBoutique<Id>({ prefixe: 'c', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p, verifier, creditServeur: true, provisoireSiInjoignable: true });
    b.surPieces(pieces);
    await b.initAchats();
    expect(await b.acheter('gemmes')).toBe('en-attente');
    // relance : l'achat non consommé est renvoyé au serveur (restaurer → achats → traiter)
    v = 'ok';
    const b2 = creerBoutique<Id>({ prefixe: 'c', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p, verifier, creditServeur: true });
    await b2.initAchats();
    expect(verifier).toHaveBeenLastCalledWith('gemmes', GEMMES.jeton);
    expect(pieces).not.toHaveBeenCalled();
    expect(pl.consommes).toEqual([]);
  });

  it('définitif : possédé après OK, ses pièces ne sont pas livrées ; sans verifier, un consommable reste en attente', async () => {
    const pl = plugin([{ produit: 'bienvenue', jeton: 'jeton-bienvenue-0123456789', etat: 'achete' }]);
    const pieces = vi.fn();
    const b = creerBoutique<Id>({ prefixe: 'c', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p, verifier: async () => 'ok', creditServeur: true });
    b.surPieces(pieces);
    await b.initAchats();
    expect(b.possede('bienvenue')).toBe(true);
    expect(pieces).not.toHaveBeenCalled();
    const sans = creerBoutique<Id>({ prefixe: 'd', produits: PRODUITS, test: false, stockage: memoire(), natif: plugin([], { etat: 'achete', produit: 'gemmes', jeton: GEMMES.jeton }).p, creditServeur: true });
    expect(await sans.acheter('gemmes')).toBe('en-attente');
  });

  it('sans creditServeur : comportement d\'avant (pièces livrées puis consommées)', async () => {
    const pl = plugin([GEMMES]);
    const pieces = vi.fn();
    const b = creerBoutique<Id>({ prefixe: 'c', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p, verifier: async () => 'ok' });
    b.surPieces(pieces);
    await b.initAchats();
    expect(pieces).toHaveBeenCalledWith(100, 'gemmes');
    expect(pl.consommes).toEqual([GEMMES.jeton]);
  });

  it('verificateurServeur : champs et en-têtes ajoutés (joueur, session)', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ ok: true })));
    const v = verificateurServeur('https://jeu/api/achats/verifier', f as unknown as typeof fetch, { corps: () => ({ joueur: 'j1' }), entetes: async () => ({ Authorization: 'Bearer s' }) });
    expect(await v('gemmes', 'x')).toBe('ok');
    const init = f.mock.calls[0]![1]!;
    expect(JSON.parse(String(init.body))).toEqual({ joueur: 'j1', produit: 'gemmes', jeton: 'x' });
    expect(init.headers).toMatchObject({ Authorization: 'Bearer s', 'Content-Type': 'application/json' });
  });
});

describe('achats 0.7.0 : pluginNativePurchases', () => {
  function faux(achat: TransactionNP | Error) {
    const appels: { m: string; o: unknown }[] = [];
    let ecouteur: ((t: TransactionNP) => void) | null = null;
    const np: PluginNativePurchases = {
      getProducts: async (o) => { appels.push({ m: 'getProducts', o }); return { products: [{ identifier: 'gemmes', priceString: '0,99 €', price: 0.99, currencyCode: 'EUR' }] }; },
      getPurchases: async (o) => { appels.push({ m: 'getPurchases', o }); return { purchases: [
        { productIdentifier: 'gemmes', purchaseToken: GEMMES.jeton, purchaseState: '1' },
        { productIdentifier: 'complet', purchaseToken: 'jeton-attente-0123456789', purchaseState: '0' },
        { productIdentifier: 'complet' },
      ] }; },
      purchaseProduct: async (o) => { appels.push({ m: 'purchaseProduct', o }); if (achat instanceof Error) throw achat; return achat; },
      consumePurchase: async (o) => { appels.push({ m: 'consumePurchase', o }); },
      addListener: async (_e, f) => { ecouteur = f; return { remove: async () => undefined }; },
    };
    return { np, appels, emettre: (t: TransactionNP) => ecouteur?.(t) };
  }

  it('correspondance des méthodes, appAccountToken, sans confirmation automatique des consommables', async () => {
    const x = faux({ productIdentifier: 'gemmes', purchaseToken: GEMMES.jeton, purchaseState: '1' });
    const p = pluginNativePurchases(async () => x.np, { compteApp: () => 'a'.repeat(64), confirmationAppareil: false });
    expect(await p.details({ produits: ['gemmes'] })).toEqual({ produits: [{ produit: 'gemmes', prix: '0,99 €', montant: 0.99, devise: 'EUR' }] });
    expect(await p.achats({})).toEqual({ achats: [GEMMES, { produit: 'complet', jeton: 'jeton-attente-0123456789', etat: 'en-attente' }] });
    expect(await p.acheter({ produit: 'gemmes', consommable: true })).toEqual({ etat: 'achete', produit: 'gemmes', jeton: GEMMES.jeton });
    expect(x.appels.find(a => a.m === 'purchaseProduct')!.o).toEqual({ productIdentifier: 'gemmes', productType: 'inapp', isConsumable: false, autoAcknowledgePurchases: false, appAccountToken: 'a'.repeat(64) });
    await p.consommer({ jeton: GEMMES.jeton });
    expect(x.appels.at(-1)).toEqual({ m: 'consumePurchase', o: { purchaseToken: GEMMES.jeton } });
    const recus: AchatNatif[] = [];
    await p.addListener('achatMisAJour', a => recus.push(a));
    x.emettre({ productIdentifier: 'gemmes', purchaseToken: GEMMES.jeton, purchaseState: '1' });
    expect(recus).toEqual([GEMMES]);
  });

  it('définitif confirmé sur l\'appareil par défaut ; erreurs du plugin traduites ; plugin absent', async () => {
    const x = faux({ productIdentifier: 'complet', purchaseToken: 'jeton-complet-0123456789', purchaseState: '1' });
    await pluginNativePurchases(() => x.np).acheter({ produit: 'complet', consommable: false });
    expect(x.appels.at(-1)!.o).toEqual({ productIdentifier: 'complet', productType: 'inapp', isConsumable: false, autoAcknowledgePurchases: true });
    const err = (code: string) => Object.assign(new Error('x'), { code });
    expect((await pluginNativePurchases(() => faux(err('USER_CANCELED')).np).acheter({ produit: 'complet', consommable: false })).etat).toBe('annule');
    expect((await pluginNativePurchases(() => faux(err('PURCHASE_PENDING')).np).acheter({ produit: 'complet', consommable: false })).etat).toBe('en-attente');
    expect((await pluginNativePurchases(() => faux(err('ITEM_ALREADY_OWNED')).np).acheter({ produit: 'complet', consommable: false })).etat).toBe('deja');
    expect((await pluginNativePurchases(() => faux({ productIdentifier: 'complet', purchaseToken: 'j-0123456789012345678', purchaseState: '0' }).np).acheter({ produit: 'complet', consommable: false })).etat).toBe('en-attente');
    await expect(pluginNativePurchases(() => null).achats({})).rejects.toThrow();
  });

  it('dans la boutique : un consommable non consommé est repris au lancement, livré puis consommé', async () => {
    const x = faux({ productIdentifier: 'gemmes', purchaseToken: GEMMES.jeton, purchaseState: '1' });
    const b = creerBoutique<Id>({ prefixe: 'n', produits: PRODUITS, test: false, stockage: memoire(), natif: pluginNativePurchases(() => x.np), verifier: async () => 'ok' });
    const pieces = vi.fn();
    b.surPieces(pieces);
    await b.initAchats();
    expect(pieces).toHaveBeenCalledWith(100, 'gemmes');
    expect(x.appels.some(a => a.m === 'consumePurchase')).toBe(true);
    expect(b.prix('gemmes')).toBe('0,99 €');
    expect(b.tarif('gemmes')).toEqual({ prix: 0.99, devise: 'EUR' });
  });
});
