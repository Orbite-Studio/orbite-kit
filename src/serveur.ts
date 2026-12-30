// Côté serveur d'un jeu (Node 20+) : vérification des achats Google Play de l'application Android, reprise de
// Tuileau et d'Enluminure (elles-mêmes sur le modèle d'Écluse). Sans elle, l'application ne croyait que l'appareil :
// un faux service de facturation (Lucky Patcher…) débloquait la version complète et les pièces.
//
// L'application envoie (produit, jeton d'achat) à POST /api/achats/verifier (voir orbite-kit/achats,
// verificateurServeur). On interroge l'API Google Play Developer (purchases.products.get) au nom d'un compte de
// service, et on confirme (« acknowledge ») un achat définitif qui ne l'est pas encore : Google rembourse sous 3 jours
// un achat non confirmé. Un consommable n'est jamais confirmé ici (l'application le consomme après l'avoir livré) ;
// déjà consommé, il est refusé (jeton rejoué).
//
// Réglage : GOOGLE_PLAY_COMPTE_SERVICE contient la clé JSON du compte de service, ou le chemin du fichier qui la
// contient (facultative ; lue au premier usage, relue toutes les 30 s tant qu'elle manque). Sans elle :
// 503 { erreur: 'verification_indisponible' }, et l'application garde son comportement d'avant (elle croit Google Play
// sur l'appareil). Rien n'est gardé : ni le jeton d'achat, ni d'information sur l'acheteur.
// Au démarrage du serveur : await verifier.annoncer() écrit « achats réels : vérifiés » ou « … fermés (<raison>) ».
// Serveur qui crédite lui-même les achats (Corsaven) : verifier.lire, verifier.consommer, verifier.rembourses.
// Abonnements (option `abonnements`) : lus par purchases.subscriptionsv2, valables tant qu'ils sont en cours (actif,
// délai de grâce, ou résilié mais pas encore expiré) ; la réponse donne leur expiration (`expire`, ms).
// Aucune dépendance : signature RS256 par WebCrypto (crypto.subtle), présent dans Node.

const PORTEE = 'https://www.googleapis.com/auth/androidpublisher';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
/** Google ne rend les achats remboursés que sur 30 jours. */
const TRENTE_JOURS = 30 * 24 * 3600_000;
/** Marge prise à l'intérieur des 30 jours : une heure (avec une minute, Google répondait parfois 400). */
const MARGE_REMBOURSES = 3600_000;
/** Délai minimal entre deux relectures d'une clé absente ou invalide. */
const RELECTURE_MS = 30_000;

export interface CompteService { client_email: string; private_key: string; token_uri?: string }

export type Raison = 'non-configure' | 'invalide' | 'google' | 'inconnu' | 'annule' | 'en-attente' | 'consomme' | 'autre-compte'
  | 'expire' | `google-${number}`;
/** expire : abonnement seulement, date d'expiration de la période en cours (ms depuis 1970). */
export interface ResultatVerification { ok: boolean; statut: number; raison?: Raison; expire?: number }

/** Erreur de Google (remboursements) : statut HTTP et message de Google (error.message du corps JSON). */
export class ErreurGoogle extends Error {
  constructor(message: string, readonly statut: number, readonly google?: string) { super(message); this.name = 'ErreurGoogle'; }
}

/** Pourquoi les achats réels sont fermés (voir verifier.etat()). */
export type RaisonFermeture = 'cle-absente' | 'cle-illisible' | 'cle-invalide' | 'jeton-refuse';
export interface EtatVerificateur { ouverts: boolean; raison?: RaisonFermeture }

/** Achat tel que le rend Google (purchases.products.get), sans transformation : champs facultatifs, typés large. */
export interface AchatGoogle {
  /** 0 payé, 1 annulé (remboursé), 2 en attente. */
  purchaseState?: number;
  /** 0 pas encore consommé, 1 consommé. */
  consumptionState?: number;
  /** 0 pas encore confirmé, 1 confirmé. */
  acknowledgementState?: number;
  orderId?: string;
  /** Compte obfusqué passé à l'achat (appAccountToken, voir jetonCompteApp). */
  obfuscatedExternalAccountId?: string;
  obfuscatedExternalProfileId?: string;
  /** Millisecondes depuis 1970, en texte (int64 de Google). */
  purchaseTimeMillis?: string;
  [champ: string]: unknown;
}
/** Abonnement tel que le rend Google (purchases.subscriptionsv2.get), sans transformation. */
export interface AbonnementGoogle {
  /** SUBSCRIPTION_STATE_ACTIVE, _IN_GRACE_PERIOD, _CANCELED (résilié, valable jusqu'à l'expiration), _ON_HOLD, _PAUSED,
   *  _EXPIRED, _PENDING, _PENDING_PURCHASE_CANCELED. */
  subscriptionState?: string;
  /** ACKNOWLEDGEMENT_STATE_PENDING ou ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED. */
  acknowledgementState?: string;
  /** Une ligne par abonnement acheté : productId, expiryTime (RFC 3339)… */
  lineItems?: { productId?: string; expiryTime?: string; [champ: string]: unknown }[];
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string; obfuscatedExternalProfileId?: string; [champ: string]: unknown };
  latestOrderId?: string;
  startTime?: string;
  [champ: string]: unknown;
}
/**
 * Lecture brute d'un achat : achat présent seulement si Google l'a rendu (statut 200, sans raison). Pour un produit de
 * l'option `abonnements` : abonnement (subscriptionsv2) à la place d'achat.
 */
export interface LectureAchat { statut: number; raison?: Raison; achat?: AchatGoogle; abonnement?: AbonnementGoogle }

/** Achat remboursé ou annulé (purchases.voidedpurchases). */
export interface Remboursement {
  /** Jeton d'achat (purchaseToken). */
  jeton: string;
  orderId: string;
  voidedTimeMillis: number;
  /** Date de l'achat (ms), si Google la donne. */
  achete?: number;
  /** 0 autre, 1 remords, 2 non reçu, 3 défectueux, 4 achat accidentel, 5 fraude, 6 ami ou famille, 7 rétrofacturation… */
  voidedReason?: number;
  /** 0 utilisateur, 1 développeur, 2 Google. */
  voidedSource?: number;
  voidedQuantity?: number;
}

export interface OptionsRembourses {
  /** Début (ms) ; par défaut et au plus tôt, il y a 30 jours (limite de Google). */
  debut?: number;
  /** Fin (ms), facultative. */
  fin?: number;
  /** 0 (par défaut) : produits seulement ; 1 : produits et abonnements. */
  type?: 0 | 1;
  /** Pages de 1000 suivies au plus (5 par défaut). */
  pages?: number;
  fetch?: typeof fetch;
}

export interface OptionsVerification {
  /**
   * Compte obfusqué attendu (jetonCompteApp(jeu, joueur)) : un achat passé avec un autre appAccountToken est refusé
   * (raison 'autre-compte'). Un achat sans compte obfusqué (anciennes versions du jeu) est accepté.
   */
  compte?: string;
}

export interface OptionsVerificateur {
  /** Identifiant de l'application Android (com.orbitestudio.tuileau). */
  paquet: string;
  definitifs: readonly string[];
  consommables: readonly string[];
  /** Abonnements Google Play (identifiants des abonnements, pas des forfaits de base). Aucun par défaut. */
  abonnements?: readonly string[];
  /**
   * Clé du compte de service : son JSON, ou le chemin d'un fichier qui le contient (valeur qui ne commence pas par
   * « { »). Par défaut, GOOGLE_PLAY_COMPTE_SERVICE. Relue au premier usage, puis gardée ; absente ou invalide, relue au
   * plus toutes les 30 s.
   */
  compteService?: () => string | undefined;
  /** Lecture du fichier de la clé (par défaut : readFile de node:fs/promises, chargé à la demande). */
  lireFichier?: (chemin: string) => Promise<string>;
  /**
   * Vrai : un définitif dont la confirmation (acknowledge) échoue est refusé pour l'instant (502, raison 'google'),
   * pour que l'application réessaie : Google rembourse sous 3 jours un achat non confirmé. Faux par défaut
   * (comportement d'avant) : l'achat reste valable, la confirmation est retentée au prochain appel.
   */
  confirmationBloquante?: boolean;
  fetch?: typeof fetch;
  journal?: (msg: string) => void;
  maintenant?: () => number;
}

export interface Verificateur {
  (produit: unknown, jeton: unknown, fetchFn?: typeof fetch, options?: OptionsVerification): Promise<ResultatVerification>;
  /**
   * Lecture brute de l'achat chez Google, sans le confirmer ni le consommer (produit hors catalogue accepté ; un
   * produit de `abonnements` est lu par subscriptionsv2 et rendu dans `abonnement`).
   */
  lire(produit: unknown, jeton: unknown, fetchFn?: typeof fetch): Promise<LectureAchat>;
  /** Consomme l'achat chez Google (le serveur crédite le joueur, puis consomme). */
  consommer(produit: unknown, jeton: unknown, fetchFn?: typeof fetch): Promise<ResultatVerification>;
  /**
   * Achats remboursés ou annulés depuis `debut` (au plus tôt 30 jours moins une heure). Liste vide sans clé ; lève une
   * erreur si Google refuse (ErreurGoogle : statut et message de Google) ou est injoignable (à retenter plus tard).
   */
  rembourses(o?: OptionsRembourses): Promise<Remboursement[]>;
  /** Jeton d'accès Google (gardé en mémoire, une seule demande à la fois), ou null sans clé ou si Google refuse. */
  jetonAcces(fetchFn?: typeof fetch): Promise<string | null>;
  /** Charge la clé et demande un jeton d'accès : les achats réels sont-ils ouverts ? */
  etat(fetchFn?: typeof fetch): Promise<EtatVerificateur>;
  /** Écrit une ligne au démarrage : « achats réels : vérifiés » ou « achats réels : fermés (<raison>) ». */
  annoncer(journal?: (msg: string) => void, fetchFn?: typeof fetch): Promise<EtatVerificateur>;
  /** Oublie le jeton d'accès Google et la clé gardés en mémoire (tests, rotation de la clé). */
  oublierJeton(): void;
  /**
   * Une clé est configurée : JSON lisible, ou chemin de fichier pas encore lu (ou lu avec succès). Synchrone, donc
   * approximatif pour un fichier : voir etat().
   */
  configure(): boolean;
}

const env = (): Record<string, string | undefined> =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export const jetonValide = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9._\-]{20,600}$/.test(t);
/** Identifiant de produit Google Play (minuscules, chiffres, « _ » et « . »). */
const produitValide = (p: unknown): p is string => typeof p === 'string' && /^[A-Za-z0-9][A-Za-z0-9._]{0,148}$/.test(p);

const b64url = (o: Uint8Array | string) => {
  const octets = typeof o === 'string' ? new TextEncoder().encode(o) : o;
  let s = '';
  for (const x of octets) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function signerRS256(pem: string, donnees: string): Promise<string> {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const cle = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cle, new TextEncoder().encode(donnees))));
}

/**
 * Compte obfusqué d'un joueur pour Google (appAccountToken / obfuscatedExternalAccountId) : SHA-256 hexadécimal de
 * « <jeu>:<joueur> », 64 caractères. Même calcul que Corsaven (compteObfusque) ; à passer à l'achat côté application
 * (pluginNativePurchases, option compteApp) et à verifier(…, { compte }) côté serveur.
 */
export async function jetonCompteApp(jeu: string, joueur: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${jeu}:${joueur}`));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lecture par défaut du fichier de la clé : node:fs/promises, importé à la demande (le kit reste sans types Node). */
async function lireFichierNode(chemin: string): Promise<string> {
  const module = 'node:fs/promises';
  const fs = (await import(/* @vite-ignore */ module)) as { readFile(p: string, enc: string): Promise<string> };
  return fs.readFile(chemin, 'utf8');
}

class ErreurJeton extends Error { constructor(m: string, readonly raison: RaisonFermeture) { super(m); } }

export function creerVerificateur(o: OptionsVerificateur): Verificateur {
  const definitifs = new Set(o.definitifs), consommables = new Set(o.consommables), abonnements = new Set(o.abonnements ?? []);
  const log = o.journal ?? ((m: string) => console.error(m));
  const now = o.maintenant ?? (() => Date.now());
  const source = o.compteService ?? (() => env().GOOGLE_PLAY_COMPTE_SERVICE);
  const lireFichier = o.lireFichier ?? lireFichierNode;
  let acces = { valeur: '', expire: 0 };
  let enCours: Promise<string> | null = null;
  let generation = 0;
  /** Clé chargée, pour la valeur brute (JSON ou chemin) qui l'a donnée. */
  let cache: { brut: string; compte: CompteService } | null = null;
  /** Dernier échec de chargement, pour ne pas relire plus d'une fois toutes les 30 s. */
  let echec: { brut: string; quand: number; raison: RaisonFermeture } | null = null;

  type Cle = { ok: true; compte: CompteService } | { ok: false; raison: RaisonFermeture };
  const lireJson = (texte: string): CompteService | null => {
    try {
      const c = JSON.parse(texte) as Partial<CompteService> | null;
      return c && typeof c.client_email === 'string' && typeof c.private_key === 'string' && c.client_email && c.private_key ? (c as CompteService) : null;
    } catch { return null; }
  };

  async function chargerCle(forcer = false): Promise<Cle> {
    const brut = (source() ?? '').trim();
    if (!brut) return { ok: false, raison: 'cle-absente' };
    if (cache?.brut === brut) return { ok: true, compte: cache.compte };
    if (!forcer && echec?.brut === brut && now() - echec.quand < RELECTURE_MS) return { ok: false, raison: echec.raison };
    const rater = (raison: RaisonFermeture, msg: string): Cle => { echec = { brut, quand: now(), raison }; log(msg); return { ok: false, raison }; };
    let texte = brut;
    const fichier = !brut.startsWith('{');
    if (fichier) {
      try { texte = await lireFichier(brut); } catch (e) {
        const code = (e as { code?: string }).code ?? (e as Error).message ?? String(e);
        const conseil = code === 'EACCES' ? ", le fichier doit être lisible par l'utilisateur du conteneur"
          : code === 'ENOENT' ? ', fichier absent (secret pas monté ?)' : '';
        return rater('cle-illisible', `[achats] clé Play illisible (${brut} : ${code}${conseil})`);
      }
    }
    const c = lireJson(texte.trim());
    if (!c) return rater('cle-invalide', fichier ? `[achats] clé Play invalide (${brut} : JSON du compte de service attendu)` : '[achats] GOOGLE_PLAY_COMPTE_SERVICE illisible (JSON attendu)');
    cache = { brut, compte: c };
    echec = null;
    return { ok: true, compte: c };
  }

  /** Jeton OAuth du compte de service (JWT signé RS256), gardé jusqu'à son expiration ; une demande à la fois. */
  function obtenirAcces(c: CompteService, fetchFn: typeof fetch): Promise<string> {
    if (acces.valeur && now() < acces.expire - 60_000) return Promise.resolve(acces.valeur);
    if (enCours) return enCours;
    const gen = generation;
    const p = (async () => {
      const t = Math.floor(now() / 1000);
      const aud = c.token_uri ?? 'https://oauth2.googleapis.com/token';
      const debut = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: c.client_email, scope: PORTEE, aud, iat: t, exp: t + 3600 }))}`;
      let signature: string;
      try { signature = await signerRS256(c.private_key, debut); } catch (e) {
        throw new ErreurJeton(`clé privée du compte de service inutilisable : ${(e as Error).message}`, 'cle-invalide');
      }
      let r: Response;
      try {
        r = await fetchFn(aud, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${debut}.${signature}` }),
          signal: AbortSignal.timeout(8000),
        });
      } catch (e) { throw new ErreurJeton(`jeton Google injoignable : ${(e as Error).message}`, 'jeton-refuse'); }
      if (!r.ok) {
        const corps = await r.text().catch(() => '');
        // clé révoquée ou remplacée : on la relira au prochain appel
        if (r.status === 401 || /invalid_grant/.test(corps)) { if (gen === generation) cache = null; }
        throw new ErreurJeton(`jeton Google refusé (${r.status})`, 'jeton-refuse');
      }
      let j: { access_token?: unknown; expires_in?: unknown };
      try { j = (await r.json()) as typeof j; } catch { throw new ErreurJeton('jeton Google illisible', 'jeton-refuse'); }
      if (typeof j?.access_token !== 'string' || !j.access_token) throw new ErreurJeton('jeton Google illisible', 'jeton-refuse');
      const duree = typeof j.expires_in === 'number' && j.expires_in > 0 ? j.expires_in : 3600;
      if (gen === generation) acces = { valeur: j.access_token, expire: now() + duree * 1000 };
      return j.access_token;
    })();
    enCours = p;
    const liberer = () => { if (enCours === p) enCours = null; };
    p.then(liberer, liberer);
    return p;
  }

  const urlAchat = (produit: string, jeton: string) =>
    `${API}/${encodeURIComponent(o.paquet)}/purchases/products/${encodeURIComponent(produit)}/tokens/${encodeURIComponent(jeton)}`;

  async function entetes(c: CompteService, fetchFn: typeof fetch): Promise<Record<string, string> | null> {
    try { return { authorization: `Bearer ${await obtenirAcces(c, fetchFn)}` }; } catch (e) {
      log(`[achats] ${(e as Error).message}`);
      return null;
    }
  }

  const urlAbonnement = (jeton: string) =>
    `${API}/${encodeURIComponent(o.paquet)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(jeton)}`;

  async function lireAchat(c: CompteService, produit: string, jeton: string, fetchFn: typeof fetch): Promise<LectureAchat & { auth?: Record<string, string> }> {
    const auth = await entetes(c, fetchFn);
    if (!auth) return { raison: 'google', statut: 502 };
    const abonnement = abonnements.has(produit);
    let r: Response;
    try { r = await fetchFn(abonnement ? urlAbonnement(jeton) : urlAchat(produit, jeton), { headers: auth, signal: AbortSignal.timeout(8000) }); } catch (e) {
      log(`[achats] Google Play injoignable : ${(e as Error).message}`);
      return { raison: 'google', statut: 502 };
    }
    if (r.status === 404 || r.status === 410 || r.status === 400) return { raison: 'inconnu', statut: 200 };
    if (r.status === 401) acces = { valeur: '', expire: 0 };
    if (!r.ok) return { raison: `google-${r.status}`, statut: 502 };
    let achat: unknown;
    try { achat = await r.json(); } catch { achat = null; }
    if (!achat || typeof achat !== 'object' || Array.isArray(achat)) {
      log('[achats] réponse de Google Play illisible');
      return { raison: 'google', statut: 502 };
    }
    return abonnement ? { statut: 200, abonnement: achat as AbonnementGoogle, auth } : { statut: 200, achat: achat as AchatGoogle, auth };
  }

  /** Vérifie un abonnement lu par subscriptionsv2 : en cours (expire donnée), confirmé s'il ne l'est pas encore. */
  async function verifierAbonnement(produit: string, jeton: string, abo: AbonnementGoogle, auth: Record<string, string>, f: typeof fetch, opts: OptionsVerification): Promise<ResultatVerification> {
    const lignes = (Array.isArray(abo.lineItems) ? abo.lineItems : []).filter((l) => l && l.productId === produit);
    if (!lignes.length) return { ok: false, raison: 'inconnu', statut: 200 };
    const etat = abo.subscriptionState;
    if (etat === 'SUBSCRIPTION_STATE_PENDING') return { ok: false, raison: 'en-attente', statut: 200 };
    if (etat === 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED') return { ok: false, raison: 'annule', statut: 200 };
    const dates = lignes.map((l) => Date.parse(String(l.expiryTime ?? ''))).filter((t) => Number.isFinite(t));
    const expire = dates.length ? Math.max(...dates) : undefined;
    // actif ou délai de grâce : valable ; résilié : valable jusqu'à l'expiration ; suspendu, en pause, expiré : non
    const enCours = etat === 'SUBSCRIPTION_STATE_ACTIVE' || etat === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
      || (etat === 'SUBSCRIPTION_STATE_CANCELED' && expire !== undefined && expire > now());
    if (!enCours) return { ok: false, raison: 'expire', statut: 200, ...(expire !== undefined ? { expire } : {}) };
    const compte = abo.externalAccountIdentifiers?.obfuscatedExternalAccountId;
    if (opts.compte && typeof compte === 'string' && compte && compte !== opts.compte) return { ok: false, raison: 'autre-compte', statut: 200 };
    if (abo.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
      const url = `${API}/${encodeURIComponent(o.paquet)}/purchases/subscriptions/${encodeURIComponent(produit)}/tokens/${encodeURIComponent(jeton)}:acknowledge`;
      const a = await f(url, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!a?.ok) {
        log(`[achats] confirmation de l'abonnement refusée (${a?.status ?? 'réseau'})`);
        if (o.confirmationBloquante) return { ok: false, raison: 'google', statut: 502 };
      }
    }
    return { ok: true, statut: 200, ...(expire !== undefined ? { expire } : {}) };
  }

  const verifier = (async (produit: unknown, jeton: unknown, fetchFn?: typeof fetch, opts: OptionsVerification = {}): Promise<ResultatVerification> => {
    const f = fetchFn ?? o.fetch ?? fetch;
    const k = await chargerCle();
    if (!k.ok) return { ok: false, raison: 'non-configure', statut: 503 };
    if (typeof produit !== 'string' || !(definitifs.has(produit) || consommables.has(produit) || abonnements.has(produit)) || !jetonValide(jeton))
      return { ok: false, raison: 'invalide', statut: 400 };
    const l = await lireAchat(k.compte, produit, jeton, f);
    if (l.abonnement && l.auth) return verifierAbonnement(produit, jeton, l.abonnement, l.auth, f, opts);
    if (!l.achat || !l.auth) return { ok: false, statut: l.statut, ...(l.raison ? { raison: l.raison } : {}) };
    const achat = l.achat;
    // purchaseState : 0 payé, 1 annulé (remboursé), 2 en attente (paiement en espèces, par exemple)
    if (achat.purchaseState === 1) return { ok: false, raison: 'annule', statut: 200 };
    if (achat.purchaseState === 2) return { ok: false, raison: 'en-attente', statut: 200 };
    if (achat.purchaseState !== 0) return { ok: false, raison: 'inconnu', statut: 200 };
    // payé avec le compte obfusqué d'un autre joueur : un jeton d'achat ne se partage pas
    if (opts.compte && typeof achat.obfuscatedExternalAccountId === 'string' && achat.obfuscatedExternalAccountId && achat.obfuscatedExternalAccountId !== opts.compte)
      return { ok: false, raison: 'autre-compte', statut: 200 };
    if (consommables.has(produit)) {
      // consumptionState 1 : déjà consommé (déjà livré) ; un jeton rejoué ne recrédite rien
      if (achat.consumptionState === 1) return { ok: false, raison: 'consomme', statut: 200 };
      return { ok: true, statut: 200 };
    }
    if (achat.acknowledgementState !== 1) {
      // par défaut, la confirmation est retentée par l'application et au prochain appel : l'achat reste valable
      const a = await f(`${urlAchat(produit, jeton)}:acknowledge`, { method: 'POST', headers: { ...l.auth, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!a?.ok) {
        log(`[achats] confirmation refusée (${a?.status ?? 'réseau'})`);
        if (o.confirmationBloquante) return { ok: false, raison: 'google', statut: 502 };
      }
    }
    return { ok: true, statut: 200 };
  }) as Verificateur;

  verifier.lire = async (produit, jeton, fetchFn) => {
    const k = await chargerCle();
    if (!k.ok) return { raison: 'non-configure', statut: 503 };
    if (!produitValide(produit) || !jetonValide(jeton)) return { raison: 'invalide', statut: 400 };
    const { auth: _auth, ...l } = await lireAchat(k.compte, produit, jeton, fetchFn ?? o.fetch ?? fetch);
    void _auth;
    return l;
  };

  verifier.consommer = async (produit, jeton, fetchFn) => {
    const f = fetchFn ?? o.fetch ?? fetch;
    const k = await chargerCle();
    if (!k.ok) return { ok: false, raison: 'non-configure', statut: 503 };
    if (!produitValide(produit) || !jetonValide(jeton)) return { ok: false, raison: 'invalide', statut: 400 };
    const auth = await entetes(k.compte, f);
    if (!auth) return { ok: false, raison: 'google', statut: 502 };
    let r: Response;
    try { r = await f(`${urlAchat(produit, jeton)}:consume`, { method: 'POST', headers: auth, signal: AbortSignal.timeout(8000) }); } catch (e) {
      log(`[achats] Google Play injoignable : ${(e as Error).message}`);
      return { ok: false, raison: 'google', statut: 502 };
    }
    if (r.ok) return { ok: true, statut: 200 };
    if (r.status === 404 || r.status === 410 || r.status === 400) return { ok: false, raison: 'inconnu', statut: 200 };
    if (r.status === 401) acces = { valeur: '', expire: 0 };
    return { ok: false, raison: `google-${r.status}`, statut: 502 };
  };

  verifier.rembourses = async (r = {}) => {
    const f = r.fetch ?? o.fetch ?? fetch;
    const k = await chargerCle();
    if (!k.ok) return [];
    const auth = await entetes(k.compte, f);
    if (!auth) throw new Error('remboursements : jeton Google refusé');
    const plusTot = now() - TRENTE_JOURS + MARGE_REMBOURSES;
    const debut = Math.max(plusTot, Math.floor(r.debut ?? plusTot));
    const pages = Math.max(1, Math.min(50, Math.floor(r.pages ?? 5)));
    const liste: Remboursement[] = [];
    let page: string | undefined;
    for (let i = 0; i < pages; i++) {
      const q = new URLSearchParams({ startTime: String(debut), type: String(r.type ?? 0), maxResults: '1000' });
      if (r.fin !== undefined) q.set('endTime', String(Math.floor(r.fin)));
      if (page) q.set('token', page);
      const rep = await f(`${API}/${encodeURIComponent(o.paquet)}/purchases/voidedpurchases?${q}`, { headers: auth, signal: AbortSignal.timeout(10_000) });
      if (rep.status === 401) acces = { valeur: '', expire: 0 };
      if (!rep.ok) {
        // le message de Google dit pourquoi (startTime trop ancien, droits du compte de service…)
        const corps = await rep.text().catch(() => '');
        let message: string | undefined;
        try { const m = (JSON.parse(corps) as { error?: { message?: unknown } })?.error?.message; if (typeof m === 'string' && m) message = m; } catch { /* corps non JSON */ }
        message ??= corps.trim().slice(0, 300) || undefined;
        throw new ErreurGoogle(`remboursements refusés par Google (${rep.status})${message ? ` : ${message}` : ''}`, rep.status, message);
      }
      let x: { voidedPurchases?: unknown; tokenPagination?: { nextPageToken?: unknown } };
      try { x = (await rep.json()) as typeof x; } catch { throw new Error('remboursements : réponse de Google illisible'); }
      for (const v of Array.isArray(x?.voidedPurchases) ? (x.voidedPurchases as Record<string, unknown>[]) : []) {
        if (!v || typeof v.purchaseToken !== 'string') continue;
        const nombre = (n: unknown) => (n === undefined || n === null || n === '' || !Number.isFinite(Number(n)) ? undefined : Number(n));
        const achete = nombre(v.purchaseTimeMillis), raison = nombre(v.voidedReason), origine = nombre(v.voidedSource), quantite = nombre(v.voidedQuantity);
        liste.push({
          jeton: v.purchaseToken, orderId: typeof v.orderId === 'string' ? v.orderId : '', voidedTimeMillis: nombre(v.voidedTimeMillis) ?? 0,
          ...(achete !== undefined ? { achete } : {}), ...(raison !== undefined ? { voidedReason: raison } : {}),
          ...(origine !== undefined ? { voidedSource: origine } : {}), ...(quantite !== undefined ? { voidedQuantity: quantite } : {}),
        });
      }
      const suivante = x?.tokenPagination?.nextPageToken;
      page = typeof suivante === 'string' && suivante ? suivante : undefined;
      if (!page) break;
    }
    if (page) log(`[achats] remboursements : plus de ${pages} pages, la suite au prochain passage`);
    return liste;
  };

  verifier.jetonAcces = async (fetchFn) => {
    const k = await chargerCle();
    if (!k.ok) return null;
    try { return await obtenirAcces(k.compte, fetchFn ?? o.fetch ?? fetch); } catch (e) {
      log(`[achats] ${(e as Error).message}`);
      return null;
    }
  };

  verifier.etat = async (fetchFn) => {
    const k = await chargerCle(true);
    if (!k.ok) return { ouverts: false, raison: k.raison };
    try { await obtenirAcces(k.compte, fetchFn ?? o.fetch ?? fetch); } catch (e) {
      log(`[achats] ${(e as Error).message}`);
      return { ouverts: false, raison: e instanceof ErreurJeton ? e.raison : 'jeton-refuse' };
    }
    return { ouverts: true };
  };

  verifier.annoncer = async (journal, fetchFn) => {
    const e = await verifier.etat(fetchFn);
    (journal ?? ((m: string) => console.log(m)))(e.ouverts ? 'achats réels : vérifiés' : `achats réels : fermés (${e.raison})`);
    return e;
  };

  verifier.oublierJeton = () => { acces = { valeur: '', expire: 0 }; cache = null; echec = null; enCours = null; generation++; };
  verifier.configure = () => {
    const brut = (source() ?? '').trim();
    if (!brut) return false;
    if (cache?.brut === brut) return true;
    if (brut.startsWith('{')) return !!lireJson(brut);
    return !(echec?.brut === brut);
  };
  return verifier;
}

/**
 * Réponse HTTP de POST /api/achats/verifier, telle que l'attend orbite-kit/achats (verificateurServeur) :
 * 200 { ok, raison?, expire? } (expire : abonnement), 400, 502, ou 503 { erreur: 'verification_indisponible' }. options.compte : compte obfusqué
 * attendu du joueur (jetonCompteApp), voir OptionsVerification.
 */
export async function repondreVerification(verifier: Verificateur, corps: unknown, options?: OptionsVerification): Promise<{ statut: number; corps: Record<string, unknown> }> {
  const { produit, jeton } = (corps ?? {}) as { produit?: unknown; jeton?: unknown };
  let r: ResultatVerification;
  try { r = await (options ? verifier(produit, jeton, undefined, options) : verifier(produit, jeton)); } catch { r = { ok: false, raison: 'google', statut: 502 }; }
  if (r.raison === 'non-configure') return { statut: 503, corps: { erreur: 'verification_indisponible' } };
  return { statut: r.statut, corps: { ok: r.ok, ...(r.raison ? { raison: r.raison } : {}), ...(r.expire !== undefined ? { expire: r.expire } : {}) } };
}

/** Origines de l'application Capacitor (WebView Android et iOS), à autoriser en CORS sur cette route. */
export const ORIGINES_APP: ReadonlySet<string> = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

/** En-têtes CORS de la route pour une origine donnée (vide si elle n'est pas autorisée). */
export function enTetesCors(origine: string | undefined, origines: ReadonlySet<string> = ORIGINES_APP): Record<string, string> {
  if (!origine || !origines.has(origine)) return {};
  return { 'Access-Control-Allow-Origin': origine, Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
}
