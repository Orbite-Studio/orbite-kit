import { describe, expect, it, vi } from 'vitest';
import { creerBoutique, pluginNativePurchases, verificateurServeur, type AchatNatif, type InfoProduit, type PluginAchats,
  type PluginNativePurchases, type StockageAchats, type Verdict, type VerdictDetaille } from '../src/achats';

// Ajouts de la boutique : consommable sans pièces (service), abonnements Play.
const PRODUITS = {
  complet: { type: 'definitif', avantages: ['complet'] },
  gemmes: { type: 'consommable', pieces: 100 },
  carnet: { type: 'consommable' },
  club: { type: 'abonnement', avantages: ['club'], plan: 'mensuel' },
} satisfies Record<string, InfoProduit>;
type Id = keyof typeof PRODUITS;
function memoire(): StockageAchats & { d: Record<string, string> } {
  const d: Record<string, string> = {};
  return { d, getItem: k => d[k] ?? null, setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; } };
}
function plugin(achats: AchatNatif[], prochain?: Awaited<ReturnType<PluginAchats['acheter']>>, abonnementsLus: boolean | 'absent' = true) {
  const consommes: string[] = [];
  const details: Parameters<PluginAchats['details']>[0][] = [];
  const achetes: Parameters<PluginAchats['acheter']>[0][] = [];
  const p: PluginAchats = {
    details: async o => { details.push(o); return { produits: o.abonnements ? [{ produit: 'club', prix: '4,99 €', montant: 4.99, devise: 'EUR' }] : [{ produit: 'gemmes', prix: '1 €' }] }; },
    achats: async () => ({ achats, ...(abonnementsLus === 'absent' ? {} : { abonnementsLus }) }),
    acheter: async o => { achetes.push(o); return prochain ?? { etat: 'annule' }; },
    consommer: async ({ jeton }) => { consommes.push(jeton); },
    addListener: async () => ({ remove: async () => undefined }),
  };
  return { p, consommes, details, achetes };
}
const CARNET: AchatNatif = { produit: 'carnet', jeton: 'jeton-carnet-0123456789', etat: 'achete' };
const CLUB: AchatNatif = { produit: 'club', jeton: 'jeton-club-0123456789', etat: 'achete', abonnement: true };

describe('achats 0.7.1 : consommable sans pièces (service)', () => {
  it('vérifié, livré une fois à surAchat, consommé, jamais possédé ; pas de surPieces', async () => {
    const pl = plugin([], { etat: 'achete', produit: 'carnet', jeton: CARNET.jeton });
    const verifier = vi.fn(async (): Promise<Verdict> => 'ok');
    const b = creerBoutique<Id>({ prefixe: 'g', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p, verifier });
    const service = vi.fn(), pieces = vi.fn();
    b.surAchat(service); b.surPieces(pieces);
    await b.initAchats();
    expect(await b.acheter('carnet')).toBe('achete');
    expect(verifier).toHaveBeenCalledWith('carnet', CARNET.jeton);
    expect(service).toHaveBeenCalledTimes(1);
    expect(service).toHaveBeenCalledWith('carnet');
    expect(pieces).not.toHaveBeenCalled();
    expect(pl.consommes).toEqual([CARNET.jeton]);
    expect(b.possede('carnet')).toBe(false);
    expect(await b.acheter('carnet')).toBe('achete'); // rachetable (même jeton simulé : déjà livré, pas recrédité)
    expect(service).toHaveBeenCalledTimes(1);
  });

  it('acheté avant surAchat : gardé, livré à l\'arrivée de l\'écouteur ; sans écouteur, rien de consommé', async () => {
    const pl = plugin([CARNET]);
    const b = creerBoutique<Id>({ prefixe: 'g', produits: PRODUITS, test: false, stockage: memoire(), natif: pl.p });
    b.surPieces(vi.fn()); // un écouteur de pièces ne livre pas les services
    await b.initAchats();
    expect(pl.consommes).toEqual([]);
    const service = vi.fn();
    b.surAchat(service);
    await new Promise(r => setTimeout(r, 0));
    expect(service).toHaveBeenCalledWith('carnet');
    expect(pl.consommes).toEqual([CARNET.jeton]);
  });
});

describe('achats 0.7.1 : abonnements', () => {
  it('prix lus à part (details({ abonnements })), achat avec abonnement et forfait, possédé, avantages', async () => {
    const pl = plugin([], { etat: 'achete', produit: 'club', jeton: CLUB.jeton });
    const expire = Date.now() + 30 * 86400_000;
    const verifier = vi.fn(async (): Promise<VerdictDetaille> => ({ verdict: 'ok', expire }));
    const s = memoire();
    const b = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: s, natif: pl.p, verifier });
    await b.initAchats();
    expect(pl.details).toEqual([{ produits: ['complet', 'gemmes', 'carnet'], consommables: ['gemmes', 'carnet'] }, { abonnements: ['club'] }]);
    expect(b.prix('club')).toBe('4,99 €');
    expect(b.tarif('club')).toEqual({ prix: 4.99, devise: 'EUR' });
    expect(b.possede('club')).toBe(false);
    expect(await b.acheter('club')).toBe('achete');
    expect(pl.achetes.at(-1)).toEqual({ produit: 'club', consommable: false, abonnement: true, plan: 'mensuel' });
    expect(b.possede('club')).toBe(true);
    expect(b.avantage('club')).toBe(true);
    expect(JSON.parse(s.d['p.achats.expire']!)).toEqual({ club: expire });
    expect(await b.acheter('club')).toBe('deja');
  });

  it('expiration passée (hors ligne) : plus possédé ; liste de Google sans l\'abonnement : retiré si lue seulement', async () => {
    const s = memoire();
    s.d['p.achats'] = JSON.stringify(['club']);
    s.d['p.achats.expire'] = JSON.stringify({ club: Date.now() - 1000 });
    const hors = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: s, natif: plugin([]).p });
    expect(hors.possede('club')).toBe(false);
    expect(hors.avantage('club')).toBe(false);

    // abonnements illisibles : l'état connu est gardé
    const s2 = memoire(); s2.d['p.achats'] = JSON.stringify(['club', 'complet']);
    const b2 = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: s2, natif: plugin([], undefined, false).p });
    await b2.initAchats();
    expect(b2.possede('club')).toBe(true);
    expect(b2.possede('complet')).toBe(false);
    // plugin sans abonnements (abonnementsLus absent) : gardé aussi
    const s3 = memoire(); s3.d['p.achats'] = JSON.stringify(['club']);
    const b3 = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: s3, natif: plugin([], undefined, 'absent').p });
    await b3.initAchats();
    expect(b3.possede('club')).toBe(true);
    // lue sans l'abonnement : expiré ou remboursé, retiré
    const s4 = memoire(); s4.d['p.achats'] = JSON.stringify(['club']);
    const b4 = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: s4, natif: plugin([]).p });
    await b4.initAchats();
    expect(b4.possede('club')).toBe(false);
    // listée par Google : possédée au démarrage ; refusée par le serveur (expirée) : retirée
    const b5 = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: memoire(), natif: plugin([CLUB]).p });
    await b5.initAchats();
    expect(b5.possede('club')).toBe(true);
    const b6 = creerBoutique<Id>({ prefixe: 'p', produits: PRODUITS, test: false, stockage: memoire(), natif: plugin([CLUB]).p, verifier: async () => 'refuse' });
    await b6.initAchats();
    expect(b6.possede('club')).toBe(false);
  });

  it('catalogue sans abonnement : appels au plugin inchangés', async () => {
    const pl = plugin([]);
    const achats = vi.spyOn(pl.p, 'achats');
    const b = creerBoutique({ prefixe: 't', produits: { complet: { type: 'definitif' }, gemmes: { type: 'consommable', pieces: 5 } }, test: false, stockage: memoire(), natif: pl.p });
    await b.initAchats();
    expect(pl.details).toEqual([{ produits: ['complet', 'gemmes'], consommables: ['gemmes'] }]);
    expect(achats).toHaveBeenCalledWith({ consommables: ['gemmes'] });
  });

  it('verificateurServeur : rend l\'expiration jointe par le serveur', async () => {
    const f = (async () => new Response(JSON.stringify({ ok: true, expire: 123 }))) as unknown as typeof fetch;
    expect(await verificateurServeur('https://x/api', f)('club', 'j')).toEqual({ verdict: 'ok', expire: 123 });
    const g = (async () => new Response(JSON.stringify({ ok: true }))) as unknown as typeof fetch;
    expect(await verificateurServeur('https://x/api', g)('complet', 'j')).toBe('ok');
  });
});

describe('achats 0.7.1 : pluginNativePurchases et abonnements', () => {
  function np() {
    const appels: { m: string; o: unknown }[] = [];
    const x: PluginNativePurchases = {
      getProducts: async o => {
        appels.push({ m: 'getProducts', o });
        return (o.productType as unknown) === 'subs'
          ? { products: [
            { identifier: 'annuel', planIdentifier: 'club', priceString: '40 €', price: 40, currencyCode: 'EUR', offerToken: 'tok-annuel', offerId: null },
            { identifier: 'mensuel', planIdentifier: 'club', priceString: '0 €', price: 0, currencyCode: 'EUR', offerToken: 'tok-essai', offerId: 'essai' },
            { identifier: 'mensuel', planIdentifier: 'club', priceString: '4,99 €', price: 4.99, currencyCode: 'EUR', offerToken: 'tok-mensuel', offerId: null },
          ] }
          : { products: [{ identifier: 'gemmes', priceString: '1 €' }] };
      },
      getPurchases: async o => {
        appels.push({ m: 'getPurchases', o });
        return (o?.productType as unknown) === 'subs'
          ? { purchases: [{ productIdentifier: 'club', purchaseToken: 'jeton-club', purchaseState: '1' }] }
          : { purchases: [{ productIdentifier: 'complet', purchaseToken: 'jeton-complet', purchaseState: '1' }] };
      },
      purchaseProduct: async o => { appels.push({ m: 'purchaseProduct', o }); return { productIdentifier: o.productIdentifier, purchaseToken: 'jeton-neuf', purchaseState: '1' }; },
      consumePurchase: async () => undefined,
      addListener: async () => ({ remove: async () => undefined }),
    };
    return { x, appels };
  }

  it('details, achats (abonnementsLus) et acheter avec forfait et jeton d\'offre', async () => {
    const { x, appels } = np();
    const p = pluginNativePurchases(() => x, { confirmationAppareil: false });
    expect(await p.details({ abonnements: ['club'] })).toEqual({ produits: [{ produit: 'club', prix: '40 €', montant: 40, devise: 'EUR' }] });
    expect(await p.achats({ abonnements: ['club'] })).toEqual({
      achats: [{ produit: 'complet', jeton: 'jeton-complet', etat: 'achete' }, { produit: 'club', jeton: 'jeton-club', etat: 'achete', abonnement: true }],
      abonnementsLus: true,
    });
    expect(await p.achats({})).toEqual({ achats: [{ produit: 'complet', jeton: 'jeton-complet', etat: 'achete' }] });
    expect(await p.acheter({ produit: 'club', consommable: false, abonnement: true, plan: 'mensuel' })).toEqual({ etat: 'achete', produit: 'club', jeton: 'jeton-neuf' });
    expect(appels.at(-1)).toEqual({ m: 'purchaseProduct', o: {
      productIdentifier: 'club', productType: 'subs', isConsumable: false, autoAcknowledgePurchases: false, planIdentifier: 'mensuel', offerToken: 'tok-mensuel',
    } });
    await p.acheter({ produit: 'club', consommable: false, abonnement: true, plan: 'mensuel', offre: 'essai' });
    expect((appels.at(-1)!.o as { offerToken: string }).offerToken).toBe('tok-essai');
    // sans forfait : l'offre de base du premier forfait
    await p.acheter({ produit: 'club', consommable: false, abonnement: true });
    expect(appels.at(-1)!.o).toMatchObject({ planIdentifier: 'annuel', offerToken: 'tok-annuel' });
    // achat ponctuel : inchangé
    await p.acheter({ produit: 'complet', consommable: false });
    expect(appels.at(-1)!.o).toEqual({ productIdentifier: 'complet', productType: 'inapp', isConsumable: false, autoAcknowledgePurchases: false });
  });

  it('abonnements illisibles : achats ponctuels rendus, abonnementsLus faux', async () => {
    const { x } = np();
    const base = x.getPurchases.bind(x);
    x.getPurchases = async o => { if ((o?.productType as unknown) === 'subs') throw new Error('panne'); return base(o); };
    const p = pluginNativePurchases(() => x);
    expect(await p.achats({ abonnements: ['club'] })).toEqual({ achats: [{ produit: 'complet', jeton: 'jeton-complet', etat: 'achete' }], abonnementsLus: false });
  });
});

describe('achats : état connu des abonnements (Palissandre, premier lancement avec le kit)', () => {
  it('abonnementsLus() dit si la lecture a réussi ; possedesConnus garde le Club tant que la lecture échoue', async () => {
    const st = memoire();
    const hors = plugin([], undefined, false);
    const b = creerBoutique<Id>({ prefixe: 'pal', produits: PRODUITS, test: false, stockage: st, natif: hors.p, verifier: async () => 'ok',
      possedesConnus: () => ['club'] });
    expect(b.abonnementsLus()).toBeNull();
    await b.initAchats();
    expect(b.abonnementsLus()).toBe(false);
    expect(b.possede('club')).toBe(true);
    // lecture réussie sans le Club : expiré, retiré ; possedesConnus n'est plus relu
    const lu = plugin([], undefined, true);
    const c = creerBoutique<Id>({ prefixe: 'pal', produits: PRODUITS, test: false, stockage: st, natif: lu.p, verifier: async () => 'ok',
      possedesConnus: () => ['club'] });
    await c.initAchats();
    expect(c.abonnementsLus()).toBe(true);
    expect(c.possede('club')).toBe(false);
    const d = creerBoutique<Id>({ prefixe: 'pal', produits: PRODUITS, test: false, stockage: st, natif: hors.p, verifier: async () => 'ok',
      possedesConnus: () => ['club'] });
    await d.initAchats();
    expect(d.possede('club')).toBe(false);
  });
});
