// Achats intégrés de l'application Android (Google Play Billing), repris de Tuileau (lui-même sur le modèle d'Écluse).
// Dans l'application, la boutique du site n'est jamais proposée ni liée : seuls ces achats Google Play le sont (règle
// Google pour les biens numériques).
//
// - Le plugin natif AchatsPlay du jeu (AchatsPlayPlugin.java, Play Billing 8) confirme les produits définitifs ; les
//   consommables (pièces...) sont consommés par ce module APRÈS avoir été livrés au jeu (surPieces), une fois par achat.
// - Mode test : achats simulés, aucun appel à Google, rangés à part (<prefixe>.achats.test).
// - Vérification serveur : chaque achat payé est vérifié par l'API du jeu (POST /api/achats/verifier, qui interroge
//   Google Play). Un produit n'est « possédé », et des pièces livrées, qu'après une réponse OK. Hors ligne, un produit
//   définitif reste possédé s'il a déjà été vérifié une fois. Serveur sans identifiants Google (503
//   verification_indisponible) : l'achat vu par Google Play sur l'appareil suffit.

export interface InfoProduit {
  type: 'definitif' | 'consommable';
  /** Pièces (ou autre monnaie) livrées par l'achat. */
  pieces?: number;
  /** Avantages donnés par un produit définitif possédé : 'sansPub', 'complet'... (voir boutique.avantage). */
  avantages?: readonly string[];
}

/** Prix d'un produit pour la mesure : montant en unités de la devise (3.99) et code ISO de la devise (EUR) ; {} si inconnu. */
export type Tarif = { prix: number; devise: string } | Record<string, never>;

export type ResultatAchat = 'achete' | 'en-attente' | 'annule' | 'deja' | 'erreur';

/** Achat tel que le décrit le plugin natif. */
export interface AchatNatif { produit: string; jeton: string; etat: 'achete' | 'en-attente' }
/** API du plugin natif AchatsPlay. */
export interface PluginAchats {
  /** prix : texte localisé ; montant (priceAmountMicros / 1e6) et devise (code ISO), facultatifs, pour la mesure. */
  details(o: { produits: string[]; consommables?: string[] }): Promise<{ produits: { produit: string; prix?: string; montant?: number; devise?: string }[] }>;
  achats(o: { consommables?: string[] }): Promise<{ achats: AchatNatif[] }>;
  acheter(o: { produit: string; consommable: boolean }): Promise<{ etat: ResultatAchat; produit?: string; jeton?: string }>;
  consommer(o: { jeton: string }): Promise<void>;
  addListener(e: 'achatMisAJour', f: (a: AchatNatif) => void): Promise<{ remove(): Promise<void> }>;
}

/** Verdict du serveur du jeu sur un achat. */
export type Verdict = 'ok' | 'refuse' | 'non-configure' | 'injoignable';
export type Verificateur<P extends string = string> = (produit: P, jeton: string) => Promise<Verdict>;

/** Vérificateur qui interroge l'API du jeu (dans l'application, autre origine que le site : URL complète). */
export function verificateurServeur(url: string, fetchFn: typeof fetch = (...a) => fetch(...a)): Verificateur {
  return async (produit, jeton) => {
    try {
      const r = await fetchFn(url, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ produit, jeton }), signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({})) as { ok?: boolean; erreur?: string };
      if (r.status === 503 && j.erreur === 'verification_indisponible') return 'non-configure';
      if (r.ok && j.ok === true) return 'ok';
      if (r.ok && j.ok === false) return 'refuse'; // inconnu de Google, annulé, en attente, déjà consommé
      // 400 { ok: false, raison: 'invalide' } : jeton mal formé ou produit inconnu du serveur (faux service de
      // facturation) : un refus, pas une panne
      if (j.ok === false && r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) return 'refuse';
      return 'injoignable'; // 429, 5xx, réponse d'un intermédiaire : on réessaiera
    } catch { return 'injoignable'; }
  };
}

/** Stockage minimal (localStorage, ou un faux en test). */
export interface StockageAchats { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

/**
 * Mode test : VITE_BOUTIQUE_TEST=1 au build, build « demo », ou en développement ?boutique=test. Avec
 * { parDefautEnDev: true } (Teinte), la boutique est simulée par défaut en développement, et ?boutique=non la coupe.
 */
export function estModeTest(env: Record<string, unknown>, recherche: string, o: { parDefautEnDev?: boolean } = {}): boolean {
  if (env.VITE_BOUTIQUE_TEST === '1' || env.VITE_BOUTIQUE_TEST === 'true' || env.MODE === 'demo') return true;
  if (!env.DEV) return false;
  try {
    const b = new URLSearchParams(recherche).get('boutique');
    return o.parDefautEnDev ? b !== 'non' : b === 'test';
  } catch { return !!o.parDefautEnDev; }
}

export interface OptionsBoutique<P extends string> {
  /** Préfixe des clés de stockage : « tuileau » → tuileau.achats, tuileau.achats.livres... */
  prefixe: string;
  /** Catalogue : identifiants Play Console et ce qu'ils donnent. */
  produits: Record<P, InfoProduit>;
  /** Achats simulés, sans Google. */
  test: boolean;
  /** Plugin natif (registerPlugin('AchatsPlay') dans l'application Android), ou null (web). */
  natif: PluginAchats | null;
  stockage: StockageAchats | null;
  /** Vérification serveur des achats ; absente : l'appareil fait foi. */
  verifier?: Verificateur<P> | null;
  /**
   * Achat direct alors que le serveur du jeu est injoignable : vrai pour débloquer tout de suite, comme les anciennes
   * copies. Un définitif est accordé à titre provisoire (gardé d'un lancement à l'autre) et vérifié aux lancements
   * suivants : retiré si le serveur le refuse. Un consommable est livré (et consommé) sans vérification.
   * Faux par défaut : « en-attente », accordé au lancement suivant une fois vérifié.
   */
  provisoireSiInjoignable?: boolean;
  /**
   * Première version du jeu avec `verifier` : les définitifs déjà possédés sur l'appareil restent crus jusqu'à leur
   * première vérification (retirés seulement si le serveur les refuse). Sans elle, un joueur hors ligne au premier
   * lancement après la mise à jour perdait son achat jusqu'au lancement suivant. Pris en compte une seule fois.
   */
  confiancePossedes?: boolean;
  /** Prix affichés en mode test. */
  prixTest?: Partial<Record<P, string>>;
  /** Délai simulé d'un achat en mode test (ms). */
  delaiTestMs?: number;
}

export interface Boutique<P extends string> {
  boutiqueDisponible(): boolean;
  modeTest(): boolean;
  /** Charge les prix, restaure les achats définitifs, livre les consommables en attente. */
  initAchats(): Promise<void>;
  possede(id: P): boolean;
  /** Prix localisé fourni par Google Play, ou null. */
  prix(id: P): string | null;
  /** Montant et devise donnés par Google Play, pour la mesure (événement « achat ») ; {} si inconnus. */
  tarif(id: P): Tarif;
  acheter(id: P): Promise<ResultatAchat>;
  /** Changement d'état (possede, prix). Renvoie la fonction de désabonnement. */
  surAchats(f: () => void): () => void;
  /** Pièces achetées : appelé une fois par achat. */
  surPieces(f: (n: number, id: P) => void): () => void;
  /** Un produit définitif possédé donne cet avantage. */
  avantage(a: string): boolean;
}

const MAX_LIVRES = 100;

/** Crée la boutique du jeu. */
export function creerBoutique<P extends string>(o: OptionsBoutique<P>): Boutique<P> {
  const { test, natif, stockage, produits: PRODUITS } = o;
  type ProduitId = P;
  const IDS = Object.keys(PRODUITS) as ProduitId[];
  const CONSOMMABLES = IDS.filter(id => PRODUITS[id].type === 'consommable');
  const estProduit = (id: string): id is ProduitId => Object.prototype.hasOwnProperty.call(PRODUITS, id);
  const verifier = test ? null : o.verifier ?? null;
  const K = test ? `${o.prefixe}.achats.test` : `${o.prefixe}.achats`;
  const K_LIVRES = `${K}.livres`;
  /** Produits définitifs déjà vérifiés par le serveur : gardés hors ligne. */
  const K_VERIFIES = `${K}.verifies`;
  /** Le serveur a répondu qu'il ne vérifie pas (pas d'identifiants Google) : comportement d'avant. */
  const K_SANS_VERIF = `${K}.sans-verification`;
  /** Définitifs accordés à titre provisoire (serveur injoignable lors de l'achat), en attente de vérification. */
  const K_PROVISOIRES = `${K}.provisoires`;
  const dispo = test || !!natif;

  const lire = (k: string): string[] => {
    try { const v = JSON.parse(stockage?.getItem(k) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; }
  };
  const ecrire = (k: string, v: string[]) => { try { stockage?.setItem(k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } };

  const verifies = new Set<ProduitId>(lire(K_VERIFIES).filter(estProduit));
  const provisoires = new Set<ProduitId>(lire(K_PROVISOIRES).filter(estProduit));
  // confiancePossedes, une seule fois : ce qui était possédé avant la vérification devient provisoire
  const K_CONFIANCE = `${K}.confiance`;
  if (o.confiancePossedes && verifier) {
    let fait = true;
    try { fait = stockage?.getItem(K_CONFIANCE) === '1'; } catch { /* */ }
    if (!fait) {
      for (const id of lire(K).filter(estProduit)) if (PRODUITS[id].type === 'definitif' && !verifies.has(id)) provisoires.add(id);
      ecrire(K_PROVISOIRES, [...provisoires]);
      try { stockage?.setItem(K_CONFIANCE, '1'); } catch { /* */ }
    }
  }
  let sansVerification = false;
  try { sansVerification = stockage?.getItem(K_SANS_VERIF) === '1'; } catch { /* */ }
  /** Un produit gardé en stockage n'est cru que s'il a été vérifié (ou si le serveur ne vérifie pas). */
  const cru = (id: ProduitId) => !verifier || sansVerification || verifies.has(id) || provisoires.has(id);
  // sur le web (hors mode test), les clés d'achats Google Play ne valent rien : seule la boutique du site compte
  const possedes = new Set<ProduitId>(dispo ? lire(K).filter(estProduit).filter(id => PRODUITS[id].type === 'definitif').filter(cru) : []);
  /** Jetons d'achat dont les pièces ont déjà été livrées au jeu (évite tout double crédit). */
  const livres = lire(K_LIVRES);
  const prixConnus = new Map<ProduitId, string>();
  const tarifs = new Map<ProduitId, { prix: number; devise: string }>();
  const ecouteurs = new Set<() => void>();
  const ecouteursPieces = new Set<(n: number, id: ProduitId) => void>();
  /** Pièces achetées avant qu'un écouteur surPieces soit branché : livrées à son arrivée. */
  const enAttente: { id: ProduitId; jeton: string }[] = [];
  let init: Promise<void> | null = null;

  const signaler = () => { for (const f of [...ecouteurs]) { try { f(); } catch { /* écouteur fautif */ } } };
  const sauverPossedes = () => ecrire(K, [...possedes]);
  const sauverVerifies = () => ecrire(K_VERIFIES, [...verifies]);
  const sauverProvisoires = () => ecrire(K_PROVISOIRES, [...provisoires]);
  function noterSansVerification(v: boolean) {
    if (v === sansVerification) return;
    sansVerification = v;
    try { if (v) stockage?.setItem(K_SANS_VERIF, '1'); else stockage?.removeItem(K_SANS_VERIF); } catch { /* */ }
  }

  async function consommer(jeton: string) {
    if (!natif) return;
    try { await natif.consommer({ jeton }); } catch { /* nouvel essai au prochain démarrage (déjà livré : pas de double crédit) */ }
  }

  /** Livre les pièces d'un achat, une seule fois par jeton, puis consomme l'achat s'il est consommable. */
  async function livrer(id: ProduitId, jeton: string) {
    const info = PRODUITS[id];
    if (livres.includes(jeton)) { if (info.type === 'consommable') await consommer(jeton); return; }
    if (!info.pieces) return;
    if (!ecouteursPieces.size) { if (!enAttente.some(a => a.jeton === jeton)) enAttente.push({ id, jeton }); return; }
    livres.push(jeton);
    if (livres.length > MAX_LIVRES) livres.splice(0, livres.length - MAX_LIVRES);
    ecrire(K_LIVRES, livres); // d'abord noter la livraison, ensuite créditer : jamais deux fois
    for (const f of [...ecouteursPieces]) { try { f(info.pieces, id); } catch { /* écouteur fautif */ } }
    if (info.type === 'consommable') await consommer(jeton);
  }

  /**
   * Traite un achat payé (achat direct, restauration au démarrage, achat en attente réglé plus tard) : vérifié par le
   * serveur, puis possédé ou livré. « attente » : serveur injoignable, nouvel essai au prochain démarrage (un
   * consommable n'est ni livré ni consommé, Google le garde).
   */
  /** Produits accordés pendant une restauration en cours : la liste de Google, lue avant, ne les a pas encore. */
  const accordesPendant = new Set<ProduitId>();
  let restaurations = 0;
  async function traiter(a: AchatNatif, direct = false): Promise<'achete' | 'refuse' | 'attente' | 'ignore'> {
    if (!estProduit(a.produit) || a.etat !== 'achete') return 'ignore';
    const id = a.produit;
    const info = PRODUITS[id];
    // pièces déjà livrées (consommation ratée) : on termine la consommation, sans rien recréditer ni revérifier
    if (info.type === 'consommable' && livres.includes(a.jeton)) { await consommer(a.jeton); return 'achete'; }
    const v: Verdict = verifier ? await verifier(id, a.jeton).catch(() => 'injoignable' as const) : 'ok';
    if (v === 'refuse') {
      let change = false;
      if (possedes.delete(id)) { sauverPossedes(); change = true; }
      if (verifies.delete(id)) sauverVerifies();
      if (provisoires.delete(id)) sauverProvisoires();
      if (change) signaler();
      return 'refuse';
    }
    if (v === 'injoignable') {
      // hors ligne : un définitif déjà vérifié une fois reste possédé ; rien d'autre n'est accordé
      if (info.type === 'definitif' && (verifies.has(id) || sansVerification || provisoires.has(id)) && !possedes.has(id)) { possedes.add(id); sauverPossedes(); signaler(); }
      if (direct && o.provisoireSiInjoignable) {
        // repli demandé par le jeu : débloqué tout de suite, vérifié plus tard (définitif) ou livré tel quel (pièces)
        if (info.type === 'definitif') {
          if (!verifies.has(id) && !provisoires.has(id)) { provisoires.add(id); sauverProvisoires(); }
          if (!possedes.has(id)) { possedes.add(id); sauverPossedes(); }
          if (restaurations > 0) accordesPendant.add(id);
        } else await livrer(id, a.jeton);
        signaler();
        return 'achete';
      }
      return info.type === 'definitif' && possedes.has(id) ? 'achete' : 'attente';
    }
    if (verifier) noterSansVerification(v === 'non-configure');
    if (v === 'ok' && info.type === 'definitif' && !verifies.has(id)) { verifies.add(id); sauverVerifies(); }
    if (provisoires.delete(id)) sauverProvisoires();
    if (info.type === 'definitif' && !possedes.has(id)) { possedes.add(id); sauverPossedes(); }
    if (restaurations > 0) accordesPendant.add(id);
    await livrer(id, a.jeton);
    signaler();
    return 'achete';
  }

  async function restaurer() {
    if (!natif) return;
    let liste: AchatNatif[];
    restaurations++;
    try {
      try { liste = (await natif.achats({ consommables: CONSOMMABLES })).achats; } catch { return; /* Google Play injoignable : on garde l'état connu */ }
      if (!Array.isArray(liste)) return;
      await restaurerListe(liste);
    } finally { if (--restaurations === 0) accordesPendant.clear(); }
  }

  async function restaurerListe(liste: AchatNatif[]) {
    const payes = new Set(liste.filter(a => a.etat === 'achete').map(a => a.produit));
    // remboursé ou annulé : le produit définitif disparaît de la liste de Google
    let change = false;
    for (const id of [...possedes]) if (!payes.has(id) && !accordesPendant.has(id)) { possedes.delete(id); change = true; }
    if (change) sauverPossedes();
    for (const id of [...verifies]) if (!payes.has(id) && !accordesPendant.has(id)) { verifies.delete(id); sauverVerifies(); }
    for (const id of [...provisoires]) if (!payes.has(id) && !accordesPendant.has(id)) { provisoires.delete(id); sauverProvisoires(); }
    for (const a of liste) await traiter(a);
    signaler();
  }

  async function initialiser() {
    if (test) {
      for (const id of IDS) prixConnus.set(id, o.prixTest?.[id] ?? 'test');
      signaler();
      return;
    }
    if (!natif) return;
    try {
      const { produits } = await natif.details({ produits: IDS, consommables: CONSOMMABLES });
      for (const p of produits) {
        if (!estProduit(p.produit)) continue;
        if (p.prix) prixConnus.set(p.produit, p.prix);
        if (typeof p.montant === 'number' && Number.isFinite(p.montant) && p.montant > 0 && typeof p.devise === 'string' && p.devise)
          tarifs.set(p.produit, { prix: Math.round(p.montant * 100) / 100, devise: p.devise.toUpperCase().slice(0, 3) });
      }
    } catch { /* produits pas encore actifs dans la Play Console, ou hors ligne */ }
    try { await natif.addListener('achatMisAJour', a => { void traiter(a); }); } catch { /* */ }
    await restaurer();
  }

  return {
    boutiqueDisponible: () => dispo,
    modeTest: () => test,
    initAchats() {
      if (!dispo) return Promise.resolve();
      init ??= initialiser();
      return init;
    },
    possede: id => PRODUITS[id]?.type === 'definitif' && possedes.has(id),
    prix: id => prixConnus.get(id) ?? null,
    tarif: id => tarifs.get(id) ?? {},
    async acheter(id) {
      const info = PRODUITS[id];
      if (!info || !dispo) return 'erreur';
      if (info.type === 'definitif' && possedes.has(id)) return 'deja';
      if (test) {
        await new Promise(r => setTimeout(r, o.delaiTestMs ?? 400));
        await traiter({ produit: id, jeton: `test-${Date.now()}-${Math.random().toString(36).slice(2)}`, etat: 'achete' });
        return 'achete';
      }
      let r: Awaited<ReturnType<PluginAchats['acheter']>>;
      try { r = await natif!.acheter({ produit: id, consommable: info.type === 'consommable' }); } catch { return 'erreur'; }
      if (r.etat === 'achete' && r.jeton) {
        const t = await traiter({ produit: r.produit || id, jeton: r.jeton, etat: 'achete' }, true);
        return t === 'achete' ? 'achete' : t === 'refuse' ? 'erreur' : 'en-attente';
      }
      if (r.etat === 'achete') return 'en-attente'; // sans jeton : traité par l'événement ou au prochain démarrage
      if (r.etat === 'deja') {
        // définitif acheté ailleurs (autre appareil), ou consommable pas encore consommé : on resynchronise
        await restaurer();
        return 'deja';
      }
      return r.etat;
    },
    surAchats(f) { ecouteurs.add(f); return () => { ecouteurs.delete(f); }; },
    surPieces(f) {
      ecouteursPieces.add(f);
      for (const a of enAttente.splice(0)) void livrer(a.id, a.jeton).then(signaler);
      return () => { ecouteursPieces.delete(f); };
    },
    avantage(a: string) { return IDS.some(id => PRODUITS[id].type === 'definitif' && !!PRODUITS[id].avantages?.includes(a) && possedes.has(id)); },
  };
}
