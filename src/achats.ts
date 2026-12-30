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
// - creditServeur : le serveur du jeu crédite et consomme lui-même (Corsaven) ; l'application ne fait que transmettre.
// - pluginNativePurchases : adaptateur du plugin @capgo/native-purchases, à la place d'AchatsPlay.
// - Consommable sans pièces (service : carnet doré de Guinguelune…) : vérifié, livré une fois par achat à surAchat,
//   puis consommé ; jamais « possédé ».
// - Abonnements Play (type 'abonnement', Club de Palissandre) : possédés tant qu'ils sont en cours (liste de Google au
//   démarrage, date d'expiration donnée par le serveur), avantages comme un définitif. AchatsPlay doit savoir lire et
//   acheter les abonnements (version de Palissandre : details({ abonnements }), achats() → abonnement/abonnementsLus,
//   acheter({ abonnement: true })) ; pluginNativePurchases les gère.

export interface InfoProduit {
  /**
   * 'definitif' : acheté une fois, possédé. 'consommable' : acheté autant de fois que voulu ; avec `pieces`, livré à
   * surPieces, sans `pieces` (un service), livré à surAchat. 'abonnement' : abonnement Google Play, possédé tant qu'il
   * est en cours.
   */
  type: 'definitif' | 'consommable' | 'abonnement';
  /** Pièces (ou autre monnaie) livrées par l'achat. */
  pieces?: number;
  /** Avantages donnés par un produit définitif ou un abonnement possédé : 'sansPub', 'complet'... (voir boutique.avantage). */
  avantages?: readonly string[];
  /**
   * Abonnement : identifiant du forfait de base (base plan) dans la Play Console. Sans lui, l'offre de base du premier
   * forfait. Exigé par @capgo/native-purchases (trouvé seul s'il manque) ; AchatsPlay prend toujours l'offre de base.
   */
  plan?: string;
  /** Abonnement : identifiant d'une offre (essai, promotion) du forfait ; sans lui, l'offre de base. */
  offre?: string;
}

/** Prix d'un produit pour la mesure : montant en unités de la devise (3.99) et code ISO de la devise (EUR) ; {} si inconnu. */
export type Tarif = { prix: number; devise: string } | Record<string, never>;

export type ResultatAchat = 'achete' | 'en-attente' | 'annule' | 'deja' | 'erreur';

/** Achat tel que le décrit le plugin natif (abonnement : vrai pour un abonnement en cours). */
export interface AchatNatif { produit: string; jeton: string; etat: 'achete' | 'en-attente'; abonnement?: boolean }
/** API du plugin natif AchatsPlay. */
export interface PluginAchats {
  /**
   * prix : texte localisé ; montant (priceAmountMicros / 1e6) et devise (code ISO), facultatifs, pour la mesure.
   * Avec `abonnements` (non vide), seuls les abonnements sont décrits (prix récurrent de l'offre de base).
   */
  details(o: { produits?: string[]; consommables?: string[]; abonnements?: string[] }): Promise<{ produits: { produit: string; prix?: string; montant?: number; devise?: string }[] }>;
  /** abonnementsLus : vrai si la liste des abonnements a pu être lue (faux : on garde l'état connu des abonnements). */
  achats(o: { consommables?: string[]; abonnements?: string[] }): Promise<{ achats: AchatNatif[]; abonnementsLus?: boolean }>;
  acheter(o: { produit: string; consommable: boolean; abonnement?: boolean; plan?: string; offre?: string }): Promise<{ etat: ResultatAchat; produit?: string; jeton?: string }>;
  consommer(o: { jeton: string }): Promise<void>;
  addListener(e: 'achatMisAJour', f: (a: AchatNatif) => void): Promise<{ remove(): Promise<void> }>;
}

/** Verdict du serveur du jeu sur un achat. */
export type Verdict = 'ok' | 'refuse' | 'non-configure' | 'injoignable';
/** Verdict avec la date d'expiration d'un abonnement (ms depuis 1970), rendue par le serveur (repondreVerification). */
export interface VerdictDetaille { verdict: Verdict; expire?: number }
/** Un vérificateur rend un Verdict, ou un VerdictDetaille pour un abonnement dont le serveur donne l'expiration. */
export type Verificateur<P extends string = string> = (produit: P, jeton: string) => Promise<Verdict | VerdictDetaille>;

/** Ce que verificateurServeur ajoute à chaque requête (serveur qui crédite le joueur : qui il est, sa session). */
export interface OptionsVerificateurServeur {
  /** Champs ajoutés au corps JSON (produit et jeton restent ceux de l'achat). */
  corps?: () => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** En-têtes ajoutés (jeton de session du joueur…). */
  entetes?: () => Record<string, string> | Promise<Record<string, string>>;
}

/** Vérificateur qui interroge l'API du jeu (dans l'application, autre origine que le site : URL complète). */
export function verificateurServeur(url: string, fetchFn: typeof fetch = (...a) => fetch(...a), o: OptionsVerificateurServeur = {}): Verificateur {
  return async (produit, jeton) => {
    try {
      const extra = o.corps ? await o.corps() : {};
      const entetes = o.entetes ? await o.entetes() : {};
      const r = await fetchFn(url, {
        method: 'POST', cache: 'no-store', headers: { ...entetes, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...extra, produit, jeton }), signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({})) as { ok?: boolean; erreur?: string; expire?: unknown };
      if (r.status === 503 && j.erreur === 'verification_indisponible') return 'non-configure';
      // abonnement : le serveur joint sa date d'expiration
      if (r.ok && j.ok === true) return typeof j.expire === 'number' && Number.isFinite(j.expire) ? { verdict: 'ok', expire: j.expire } : 'ok';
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
  /**
   * Produits durables (définitifs, abonnements) que le jeu sait déjà possédés par son propre état d'avant le kit
   * (Palissandre : palissandre.club). Lu une seule fois, au premier lancement avec cette option : ils sont crus
   * jusqu'à leur première vérification, et un abonnement n'est retiré que par une lecture réussie des abonnements.
   */
  possedesConnus?: () => readonly string[];
  /**
   * Le serveur du jeu détient l'état du jeu et crédite lui-même les achats (Corsaven) : l'application ne livre jamais
   * de pièces (aucun appel à surPieces, rien dans `<prefixe>.achats.livres`, pour un consommable comme pour un
   * définitif qui en donne) et ne consomme jamais (le serveur consomme après avoir crédité). Elle envoie seulement
   * chaque achat payé à `verifier` (achat direct, événement, restauration au démarrage) : réponse « ok » → 'achete'
   * (le jeu relit alors son état sur le serveur, par exemple dans surAchats). Serveur injoignable ou non configuré, ou
   * pas de `verifier` : un consommable reste 'en-attente' (Google le garde, renvoyé au prochain démarrage tant que le
   * serveur ne l'a pas consommé ; le serveur doit donc accepter un jeton déjà crédité sans recréditer) ;
   * provisoireSiInjoignable ne livre rien. Les définitifs restent suivis sur l'appareil comme d'habitude (possede).
   * Sans effet en mode test (achats simulés livrés sur l'appareil). Faux par défaut.
   */
  creditServeur?: boolean;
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
  /**
   * La dernière lecture des abonnements chez Google Play a-t-elle réussi ? null : pas encore tentée (avant initAchats,
   * ou catalogue sans abonnement) ; false : illisible (hors ligne), possede() garde alors l'état connu, qui peut
   * manquer au premier lancement (voir possedesConnus).
   */
  abonnementsLus(): boolean | null;
  /** Prix localisé fourni par Google Play, ou null. */
  prix(id: P): string | null;
  /** Montant et devise donnés par Google Play, pour la mesure (événement « achat ») ; {} si inconnus. */
  tarif(id: P): Tarif;
  acheter(id: P): Promise<ResultatAchat>;
  /** Changement d'état (possede, prix). Renvoie la fonction de désabonnement. */
  surAchats(f: () => void): () => void;
  /** Pièces achetées : appelé une fois par achat. */
  surPieces(f: (n: number, id: P) => void): () => void;
  /**
   * Consommable sans pièces (service) acheté : appelé une fois par achat, avant la consommation chez Google. Achats
   * faits avant qu'un écouteur soit branché : livrés à son arrivée (comme surPieces). Sans écouteur, rien n'est
   * consommé (comportement d'avant).
   */
  surAchat(f: (id: P) => void): () => void;
  /** Un produit définitif ou un abonnement possédé donne cet avantage. */
  avantage(a: string): boolean;
}

const MAX_LIVRES = 100;

/** Crée la boutique du jeu. */
export function creerBoutique<P extends string>(o: OptionsBoutique<P>): Boutique<P> {
  const { test, natif, stockage, produits: PRODUITS } = o;
  type ProduitId = P;
  const IDS = Object.keys(PRODUITS) as ProduitId[];
  const CONSOMMABLES = IDS.filter(id => PRODUITS[id].type === 'consommable');
  const ABONNEMENTS = IDS.filter(id => PRODUITS[id].type === 'abonnement');
  /** Produits ponctuels (définitifs et consommables) : ceux décrits par details({ produits }). */
  const PONCTUELS = IDS.filter(id => PRODUITS[id].type !== 'abonnement');
  /** Possédé tant qu'il n'est pas remboursé (définitif) ou tant qu'il est en cours (abonnement). */
  const durable = (id: ProduitId) => PRODUITS[id].type !== 'consommable';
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
  /** Date d'expiration (ms) des abonnements, quand le serveur la donne. */
  const K_EXPIRE = `${K}.expire`;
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
  // possedesConnus, une seule fois : l'état du jeu d'avant le kit rejoint les possessions, à titre provisoire
  const K_CONNUS = `${K}.connus`;
  if (o.possedesConnus) {
    let fait = true;
    try { fait = stockage?.getItem(K_CONNUS) === '1'; } catch { /* */ }
    if (!fait) {
      let connus: string[] = [];
      try { connus = [...(o.possedesConnus() ?? [])].filter((id): id is ProduitId => estProduit(id) && PRODUITS[id as ProduitId].type !== 'consommable'); } catch { /* */ }
      if (connus.length) {
        ecrire(K, [...new Set([...lire(K), ...connus])]);
        if (verifier) { for (const id of connus) provisoires.add(id as ProduitId); ecrire(K_PROVISOIRES, [...provisoires]); }
      }
      try { stockage?.setItem(K_CONNUS, '1'); } catch { /* */ }
    }
  }
  let sansVerification = false;
  try { sansVerification = stockage?.getItem(K_SANS_VERIF) === '1'; } catch { /* */ }
  /** Un produit gardé en stockage n'est cru que s'il a été vérifié (ou si le serveur ne vérifie pas). */
  const cru = (id: ProduitId) => !verifier || sansVerification || verifies.has(id) || provisoires.has(id);
  // sur le web (hors mode test), les clés d'achats Google Play ne valent rien : seule la boutique du site compte
  const possedes = new Set<ProduitId>(dispo ? lire(K).filter(estProduit).filter(durable).filter(cru) : []);
  const expirations = new Map<ProduitId, number>();
  try {
    const x = JSON.parse(stockage?.getItem(K_EXPIRE) ?? '{}') as Record<string, unknown>;
    if (x && typeof x === 'object') for (const [id, t] of Object.entries(x)) if (estProduit(id) && typeof t === 'number') expirations.set(id, t);
  } catch { /* */ }
  const sauverExpirations = () => { try { stockage?.setItem(K_EXPIRE, JSON.stringify(Object.fromEntries(expirations))); } catch { /* */ } };
  /** Abonnement dont la date d'expiration connue est passée (hors ligne : pas encore relu chez Google). */
  const expire = (id: ProduitId) => { const t = expirations.get(id); return t !== undefined && Date.now() >= t; };
  const actif = (id: ProduitId) => durable(id) && possedes.has(id) && !expire(id);
  /** Jetons d'achat dont les pièces ont déjà été livrées au jeu (évite tout double crédit). */
  const livres = lire(K_LIVRES);
  const prixConnus = new Map<ProduitId, string>();
  const tarifs = new Map<ProduitId, { prix: number; devise: string }>();
  const ecouteurs = new Set<() => void>();
  const ecouteursPieces = new Set<(n: number, id: ProduitId) => void>();
  const ecouteursAchat = new Set<(id: ProduitId) => void>();
  /** Pièces (ou services) achetées avant qu'un écouteur surPieces (ou surAchat) soit branché : livrées à son arrivée. */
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

  /** Achats crédités par le serveur du jeu (creditServeur) : rien n'est livré ni consommé ici. */
  const parServeur = !test && !!o.creditServeur;

  /** Livre les pièces d'un achat, une seule fois par jeton, puis consomme l'achat s'il est consommable. */
  async function livrer(id: ProduitId, jeton: string) {
    if (parServeur) return;
    const info = PRODUITS[id];
    if (info.type === 'abonnement') return;
    if (livres.includes(jeton)) { if (info.type === 'consommable') await consommer(jeton); return; }
    // consommable sans pièces : un service, livré à surAchat
    const service = info.type === 'consommable' && !info.pieces;
    if (!info.pieces && !service) return;
    if (!(service ? ecouteursAchat : ecouteursPieces).size) { if (!enAttente.some(a => a.jeton === jeton)) enAttente.push({ id, jeton }); return; }
    livres.push(jeton);
    if (livres.length > MAX_LIVRES) livres.splice(0, livres.length - MAX_LIVRES);
    ecrire(K_LIVRES, livres); // d'abord noter la livraison, ensuite créditer : jamais deux fois
    if (service) { for (const f of [...ecouteursAchat]) { try { f(id); } catch { /* écouteur fautif */ } } }
    else for (const f of [...ecouteursPieces]) { try { f(info.pieces!, id); } catch { /* écouteur fautif */ } }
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
    if (!parServeur && info.type === 'consommable' && livres.includes(a.jeton)) { await consommer(a.jeton); return 'achete'; }
    // crédit par le serveur, sans serveur pour le recevoir : rien à accorder
    if (parServeur && !verifier && info.type === 'consommable') return 'attente';
    const brut = verifier ? await verifier(id, a.jeton).catch(() => 'injoignable' as const) : 'ok';
    const v: Verdict = typeof brut === 'string' ? brut : brut?.verdict ?? 'injoignable';
    if (info.type === 'abonnement' && v === 'ok') {
      const t = typeof brut === 'object' && typeof brut.expire === 'number' && Number.isFinite(brut.expire) ? brut.expire : undefined;
      if (t !== undefined) { if (expirations.get(id) !== t) { expirations.set(id, t); sauverExpirations(); } }
      else if (expirations.delete(id)) sauverExpirations();
    }
    if (v === 'refuse') {
      let change = false;
      if (expirations.delete(id)) sauverExpirations();
      if (possedes.delete(id)) { sauverPossedes(); change = true; }
      if (verifies.delete(id)) sauverVerifies();
      if (provisoires.delete(id)) sauverProvisoires();
      if (change) signaler();
      return 'refuse';
    }
    if (parServeur && info.type === 'consommable') {
      // le serveur a crédité (ok) ; sinon il n'a rien reçu, l'achat reste chez Google pour le prochain démarrage
      if (v !== 'ok') return 'attente';
      signaler();
      return 'achete';
    }
    if (v === 'injoignable') {
      // hors ligne : un définitif déjà vérifié une fois reste possédé ; rien d'autre n'est accordé
      if (durable(id) && (verifies.has(id) || sansVerification || provisoires.has(id)) && !possedes.has(id)) { possedes.add(id); sauverPossedes(); signaler(); }
      if (direct && o.provisoireSiInjoignable) {
        // repli demandé par le jeu : débloqué tout de suite, vérifié plus tard (définitif) ou livré tel quel (pièces)
        if (durable(id)) {
          if (!verifies.has(id) && !provisoires.has(id)) { provisoires.add(id); sauverProvisoires(); }
          if (!possedes.has(id)) { possedes.add(id); sauverPossedes(); }
          if (restaurations > 0) accordesPendant.add(id);
        } else await livrer(id, a.jeton);
        signaler();
        return 'achete';
      }
      return durable(id) && possedes.has(id) ? 'achete' : 'attente';
    }
    if (verifier) noterSansVerification(v === 'non-configure');
    if (v === 'ok' && durable(id) && !verifies.has(id)) { verifies.add(id); sauverVerifies(); }
    if (provisoires.delete(id)) sauverProvisoires();
    if (durable(id) && !possedes.has(id)) { possedes.add(id); sauverPossedes(); }
    if (restaurations > 0) accordesPendant.add(id);
    await livrer(id, a.jeton);
    signaler();
    return 'achete';
  }

  /** Dernière lecture des abonnements : null tant qu'aucune n'a été tentée. */
  let dernierLu: boolean | null = null;

  async function restaurer() {
    if (!natif) return;
    let liste: AchatNatif[];
    let abonnementsLus = false;
    if (ABONNEMENTS.length) dernierLu = false;
    restaurations++;
    try {
      try {
        const r = await natif.achats(ABONNEMENTS.length ? { consommables: CONSOMMABLES, abonnements: ABONNEMENTS } : { consommables: CONSOMMABLES });
        liste = r.achats;
        abonnementsLus = r.abonnementsLus === true;
        if (ABONNEMENTS.length) dernierLu = abonnementsLus;
      } catch { return; /* Google Play injoignable : on garde l'état connu */ }
      if (!Array.isArray(liste)) return;
      await restaurerListe(liste, abonnementsLus);
    } finally { if (--restaurations === 0) accordesPendant.clear(); }
  }

  async function restaurerListe(liste: AchatNatif[], abonnementsLus: boolean) {
    const payes = new Set(liste.filter(a => a.etat === 'achete').map(a => a.produit));
    // remboursé ou annulé : le produit définitif disparaît de la liste de Google ; un abonnement expiré aussi, mais
    // seulement si le plugin a pu lire les abonnements (sinon on garde l'état connu)
    const retire = (id: ProduitId) => !payes.has(id) && !accordesPendant.has(id) && (PRODUITS[id].type !== 'abonnement' || abonnementsLus);
    let change = false;
    for (const id of [...possedes]) if (retire(id)) { possedes.delete(id); change = true; if (expirations.delete(id)) sauverExpirations(); }
    if (change) sauverPossedes();
    for (const id of [...verifies]) if (retire(id)) { verifies.delete(id); sauverVerifies(); }
    for (const id of [...provisoires]) if (retire(id)) { provisoires.delete(id); sauverProvisoires(); }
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
    const noterPrix = (produits: { produit: string; prix?: string; montant?: number; devise?: string }[]) => {
      for (const p of produits ?? []) {
        if (!p || !estProduit(p.produit)) continue;
        if (p.prix) prixConnus.set(p.produit, p.prix);
        if (typeof p.montant === 'number' && Number.isFinite(p.montant) && p.montant > 0 && typeof p.devise === 'string' && p.devise)
          tarifs.set(p.produit, { prix: Math.round(p.montant * 100) / 100, devise: p.devise.toUpperCase().slice(0, 3) });
      }
    };
    if (PONCTUELS.length) {
      try { noterPrix((await natif.details({ produits: PONCTUELS, consommables: CONSOMMABLES })).produits); } catch { /* produits pas encore actifs dans la Play Console, ou hors ligne */ }
    }
    if (ABONNEMENTS.length) {
      try { noterPrix((await natif.details({ abonnements: ABONNEMENTS })).produits); } catch { /* abonnements pas encore actifs, ou plugin sans abonnements */ }
    }
    try { await natif.addListener('achatMisAJour', a => { void traiter(a); }); } catch { /* */ }
    await restaurer();
  }

  /** Livre les achats en attente d'un écouteur (pièces ou services) qui vient d'arriver. */
  function relivrer(choisir: (id: ProduitId) => boolean) {
    const prets = enAttente.filter(a => choisir(a.id));
    for (const a of prets) enAttente.splice(enAttente.indexOf(a), 1);
    for (const a of prets) void livrer(a.id, a.jeton).then(signaler);
  }

  return {
    boutiqueDisponible: () => dispo,
    modeTest: () => test,
    initAchats() {
      if (!dispo) return Promise.resolve();
      init ??= initialiser();
      return init;
    },
    possede: id => !!PRODUITS[id] && actif(id),
    abonnementsLus: () => dernierLu,
    prix: id => prixConnus.get(id) ?? null,
    tarif: id => tarifs.get(id) ?? {},
    async acheter(id) {
      const info = PRODUITS[id];
      if (!info || !dispo) return 'erreur';
      if (durable(id) && actif(id)) return 'deja';
      if (test) {
        await new Promise(r => setTimeout(r, o.delaiTestMs ?? 400));
        await traiter({ produit: id, jeton: `test-${Date.now()}-${Math.random().toString(36).slice(2)}`, etat: 'achete' });
        return 'achete';
      }
      let r: Awaited<ReturnType<PluginAchats['acheter']>>;
      const demande: Parameters<PluginAchats['acheter']>[0] = info.type === 'abonnement'
        ? { produit: id, consommable: false, abonnement: true, ...(info.plan ? { plan: info.plan } : {}), ...(info.offre ? { offre: info.offre } : {}) }
        : { produit: id, consommable: info.type === 'consommable' };
      try { r = await natif!.acheter(demande); } catch { return 'erreur'; }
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
      relivrer(id => !!PRODUITS[id].pieces);
      return () => { ecouteursPieces.delete(f); };
    },
    surAchat(f) {
      ecouteursAchat.add(f);
      relivrer(id => !PRODUITS[id].pieces);
      return () => { ecouteursAchat.delete(f); };
    },
    avantage(a: string) { return IDS.some(id => !!PRODUITS[id].avantages?.includes(a) && actif(id)); },
  };
}


// ---------------------------------------------------------------------------------------------------------------
// Adaptateur du plugin @capgo/native-purchases (Corsaven) vers PluginAchats, sans dépendance : seules les méthodes
// utilisées sont décrites ici (API de dist/esm/definitions.d.ts du plugin).

/** Transaction du plugin @capgo/native-purchases (champs utilisés). */
export interface TransactionNP {
  productIdentifier: string;
  purchaseToken?: string;
  /** Android : « 1 » payé, « 0 » en attente. */
  purchaseState?: string;
  [champ: string]: unknown;
}
/**
 * Produit du plugin @capgo/native-purchases (champs utilisés). Abonnement Android : une entrée par offre,
 * `identifier` = forfait de base (base plan), `planIdentifier` = identifiant de l'abonnement, `offerId` null pour
 * l'offre de base, `offerToken` à passer à purchaseProduct.
 */
export interface ProduitNP {
  identifier: string; priceString?: string; price?: number; currencyCode?: string;
  planIdentifier?: string; offerToken?: string; offerId?: string | null;
}
/** Partie de NativePurchasesPlugin utilisée par l'adaptateur. */
export interface PluginNativePurchases {
  getProducts(o: { productIdentifiers: string[]; productType?: never }): Promise<{ products: ProduitNP[] }>;
  getPurchases(o?: { productType?: never }): Promise<{ purchases: TransactionNP[] }>;
  purchaseProduct(o: {
    productIdentifier: string; productType?: never; appAccountToken?: string; isConsumable?: boolean; autoAcknowledgePurchases?: boolean;
    planIdentifier?: string; offerToken?: string;
  }): Promise<TransactionNP>;
  consumePurchase(o: { purchaseToken: string }): Promise<void>;
  addListener(e: 'transactionUpdated', f: (t: TransactionNP) => void): Promise<{ remove(): Promise<void> }>;
}

export interface OptionsNativePurchases {
  /**
   * Compte obfusqué du joueur passé à Google (appAccountToken → obfuscatedExternalAccountId, 64 caractères au plus) :
   * par exemple jetonCompteApp(jeu, joueur) de orbite-kit/serveur, calculé à l'avance. null : aucun.
   */
  compteApp?: () => string | null | Promise<string | null>;
  /**
   * Vrai par défaut : un définitif est confirmé (acknowledge) par le plugin sur l'appareil, comme AchatsPlay. Faux :
   * autoAcknowledgePurchases: false, la confirmation est laissée au serveur (creerVerificateur la fait) ; le jeu doit
   * alors appeler configure({ autoFinishTransactions: false }) dans `charger`. Un consommable n'est jamais confirmé ni
   * consommé par le plugin : la boutique (ou le serveur, creditServeur) le consomme après l'avoir livré.
   */
  confirmationAppareil?: boolean;
}

const etatNP = (t: TransactionNP): 'achete' | 'en-attente' => (!t.purchaseState || t.purchaseState === '1' ? 'achete' : 'en-attente');
const INAPP = 'inapp' as never;
const SUBS = 'subs' as never;

/**
 * PluginAchats fait du plugin @capgo/native-purchases. `charger` rend le plugin (import dynamique, configure,
 * isBillingSupported) ou null s'il manque : chaque appel échoue alors, et la boutique garde son état connu.
 *
 *   natif: android ? pluginNativePurchases(charger, { compteApp: () => compte, confirmationAppareil: false }) : null
 */
export function pluginNativePurchases(
  charger: () => PluginNativePurchases | null | Promise<PluginNativePurchases | null>, o: OptionsNativePurchases = {},
): PluginAchats {
  let p: Promise<PluginNativePurchases | null> | null = null;
  const plugin = async (): Promise<PluginNativePurchases> => {
    p ??= Promise.resolve().then(charger).catch(() => null);
    const x = await p;
    if (!x) { p = null; throw new Error('native-purchases indisponible'); }
    return x;
  };
  const versAchat = (t: TransactionNP): AchatNatif | null =>
    t && typeof t.productIdentifier === 'string' && typeof t.purchaseToken === 'string' && t.purchaseToken
      ? { produit: t.productIdentifier, jeton: t.purchaseToken, etat: etatNP(t) } : null;
  const decrire = (x: ProduitNP, produit: string) => ({
    produit,
    ...(x.priceString ? { prix: x.priceString } : {}),
    ...(typeof x.price === 'number' ? { montant: x.price } : {}),
    ...(x.currencyCode ? { devise: x.currencyCode } : {}),
  });
  /** Offre d'abonnement choisie : celle du forfait `plan` (sinon de tous), offre `offre` (sinon l'offre de base). */
  const offreAbonnement = (liste: ProduitNP[], produit: string, plan?: string, offre?: string): ProduitNP | undefined => {
    const du = liste.filter(x => x && (x.planIdentifier ?? produit) === produit && (!plan || x.identifier === plan));
    return offre ? du.find(x => x.offerId === offre) : du.find(x => !x.offerId) ?? du[0];
  };
  return {
    async details({ produits, abonnements }) {
      const x = await plugin();
      if (abonnements?.length) {
        const { products } = await x.getProducts({ productIdentifiers: abonnements, productType: SUBS });
        const liste = (products ?? []).filter(p => p && typeof p.identifier === 'string');
        // une entrée par offre : on décrit l'offre de base de chaque abonnement (prix récurrent)
        return { produits: abonnements.map(id => { const p = offreAbonnement(liste, id); return p ? decrire(p, id) : null; }).filter(p => !!p) };
      }
      const { products } = await x.getProducts({ productIdentifiers: produits ?? [], productType: INAPP });
      return { produits: (products ?? []).filter(p => p && typeof p.identifier === 'string').map(p => decrire(p, p.identifier)) };
    },
    async achats({ abonnements } = {}) {
      const x = await plugin();
      const { purchases } = await x.getPurchases({ productType: INAPP });
      const achats = (purchases ?? []).map(versAchat).filter((a): a is AchatNatif => !!a);
      if (!abonnements?.length) return { achats };
      try {
        const { purchases: abos } = await x.getPurchases({ productType: SUBS });
        for (const t of abos ?? []) { const a = versAchat(t); if (a) achats.push({ ...a, abonnement: true }); }
        return { achats, abonnementsLus: true };
      } catch { return { achats, abonnementsLus: false }; }
    },
    async acheter({ produit, consommable, abonnement, plan, offre }) {
      const x = await plugin();
      const compte = o.compteApp ? await o.compteApp() : null;
      try {
        let abo: { planIdentifier?: string; offerToken?: string } | null = null;
        if (abonnement) {
          // Android exige le forfait de base (ou le jeton de l'offre), lu dans la même requête que l'achat
          const { products } = await x.getProducts({ productIdentifiers: [produit], productType: SUBS });
          const p = offreAbonnement(products ?? [], produit, plan, offre);
          if (!p && !plan) return { etat: 'erreur' };
          abo = { planIdentifier: p?.identifier ?? plan, ...(p?.offerToken ? { offerToken: p.offerToken } : {}) };
        }
        const t = await x.purchaseProduct({
          productIdentifier: produit, productType: abo ? SUBS : INAPP, isConsumable: false,
          autoAcknowledgePurchases: !consommable && o.confirmationAppareil !== false,
          ...(abo ?? {}),
          ...(compte ? { appAccountToken: compte } : {}),
        });
        const a = versAchat(t);
        if (!a) return { etat: 'en-attente', produit };
        return { etat: a.etat, produit: a.produit, jeton: a.jeton };
      } catch (e) {
        const m = `${(e as { code?: string }).code ?? ''} ${(e as Error)?.message ?? ''}`.toUpperCase();
        if (/USER_CANCELED|CANCEL/.test(m)) return { etat: 'annule' };
        if (/PURCHASE_PENDING|PENDING/.test(m)) return { etat: 'en-attente' };
        if (/ITEM_ALREADY_OWNED|ALREADY_OWNED/.test(m)) return { etat: 'deja' };
        return { etat: 'erreur' };
      }
    },
    async consommer({ jeton }) { await (await plugin()).consumePurchase({ purchaseToken: jeton }); },
    async addListener(_e, f) {
      return (await plugin()).addListener('transactionUpdated', t => { const a = versAchat(t); if (a) f(a); });
    },
  };
}
