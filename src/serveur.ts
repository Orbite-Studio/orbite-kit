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
// Réglage : GOOGLE_PLAY_COMPTE_SERVICE contient la clé JSON du compte de service (facultative). Sans elle :
// 503 { erreur: 'verification_indisponible' }, et l'application garde son comportement d'avant (elle croit Google Play
// sur l'appareil). Rien n'est gardé : ni le jeton d'achat, ni d'information sur l'acheteur.
// Aucune dépendance : signature RS256 par WebCrypto (crypto.subtle), présent dans Node.

const PORTEE = 'https://www.googleapis.com/auth/androidpublisher';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export interface CompteService { client_email: string; private_key: string; token_uri?: string }

export type Raison = 'non-configure' | 'invalide' | 'google' | 'inconnu' | 'annule' | 'en-attente' | 'consomme' | `google-${number}`;
export interface ResultatVerification { ok: boolean; statut: number; raison?: Raison }

export interface OptionsVerificateur {
  /** Identifiant de l'application Android (com.orbitestudio.tuileau). */
  paquet: string;
  definitifs: readonly string[];
  consommables: readonly string[];
  /** Clé JSON du compte de service ; par défaut, relue à chaque appel dans GOOGLE_PLAY_COMPTE_SERVICE. */
  compteService?: () => string | undefined;
  fetch?: typeof fetch;
  journal?: (msg: string) => void;
  maintenant?: () => number;
}

export interface Verificateur {
  (produit: unknown, jeton: unknown, fetchFn?: typeof fetch): Promise<ResultatVerification>;
  /** Oublie le jeton d'accès Google gardé en mémoire (tests, rotation de la clé). */
  oublierJeton(): void;
  /** Un compte de service lisible est configuré. */
  configure(): boolean;
}

const env = (): Record<string, string | undefined> =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export const jetonValide = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9._\-]{20,600}$/.test(t);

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

export function creerVerificateur(o: OptionsVerificateur): Verificateur {
  const definitifs = new Set(o.definitifs), consommables = new Set(o.consommables);
  const log = o.journal ?? ((m: string) => console.error(m));
  const now = o.maintenant ?? (() => Date.now());
  let acces = { valeur: '', expire: 0 };

  const compte = (): CompteService | null => {
    const brut = ((o.compteService ?? (() => env().GOOGLE_PLAY_COMPTE_SERVICE))() ?? '').trim();
    if (!brut) return null;
    try {
      const c = JSON.parse(brut) as Partial<CompteService>;
      return c.client_email && c.private_key ? (c as CompteService) : null;
    } catch {
      log('[achats] GOOGLE_PLAY_COMPTE_SERVICE illisible (JSON attendu)');
      return null;
    }
  };

  /** Jeton OAuth du compte de service (JWT signé RS256), gardé en mémoire jusqu'à son expiration. */
  async function jetonAcces(c: CompteService, fetchFn: typeof fetch): Promise<string> {
    if (acces.valeur && now() < acces.expire - 60_000) return acces.valeur;
    const t = Math.floor(now() / 1000);
    const aud = c.token_uri ?? 'https://oauth2.googleapis.com/token';
    const debut = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: c.client_email, scope: PORTEE, aud, iat: t, exp: t + 3600 }))}`;
    const r = await fetchFn(aud, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${debut}.${await signerRS256(c.private_key, debut)}` }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`jeton Google refusé (${r.status})`);
    const j = (await r.json()) as { access_token: string; expires_in?: number };
    acces = { valeur: j.access_token, expire: now() + (j.expires_in ?? 3600) * 1000 };
    return acces.valeur;
  }

  const verifier = (async (produit: unknown, jeton: unknown, fetchFn: typeof fetch = o.fetch ?? fetch): Promise<ResultatVerification> => {
    const c = compte();
    if (!c) return { ok: false, raison: 'non-configure', statut: 503 };
    if (typeof produit !== 'string' || !(definitifs.has(produit) || consommables.has(produit)) || !jetonValide(jeton))
      return { ok: false, raison: 'invalide', statut: 400 };
    const base = `${API}/${encodeURIComponent(o.paquet)}/purchases/products/${encodeURIComponent(produit)}/tokens/${encodeURIComponent(jeton)}`;
    let auth: Record<string, string>;
    try {
      auth = { authorization: `Bearer ${await jetonAcces(c, fetchFn)}` };
    } catch (e) {
      log(`[achats] ${(e as Error).message}`);
      return { ok: false, raison: 'google', statut: 502 };
    }
    let r: Response;
    try { r = await fetchFn(base, { headers: auth, signal: AbortSignal.timeout(8000) }); } catch (e) {
      log(`[achats] Google Play injoignable : ${(e as Error).message}`);
      return { ok: false, raison: 'google', statut: 502 };
    }
    if (r.status === 404 || r.status === 410 || r.status === 400) return { ok: false, raison: 'inconnu', statut: 200 };
    if (r.status === 401) acces = { valeur: '', expire: 0 };
    if (!r.ok) return { ok: false, raison: `google-${r.status}`, statut: 502 };
    const achat = (await r.json()) as { purchaseState?: number; consumptionState?: number; acknowledgementState?: number };
    // purchaseState : 0 payé, 1 annulé (remboursé), 2 en attente (paiement en espèces, par exemple)
    if (achat.purchaseState === 1) return { ok: false, raison: 'annule', statut: 200 };
    if (achat.purchaseState === 2) return { ok: false, raison: 'en-attente', statut: 200 };
    if (achat.purchaseState !== 0) return { ok: false, raison: 'inconnu', statut: 200 };
    if (consommables.has(produit)) {
      // consumptionState 1 : déjà consommé (déjà livré) ; un jeton rejoué ne recrédite rien
      if (achat.consumptionState === 1) return { ok: false, raison: 'consomme', statut: 200 };
      return { ok: true, statut: 200 };
    }
    if (achat.acknowledgementState !== 1) {
      // la confirmation est retentée par l'application et au prochain appel : l'achat reste valable
      const a = await fetchFn(`${base}:acknowledge`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!a?.ok) log(`[achats] confirmation refusée (${a?.status ?? 'réseau'})`);
    }
    return { ok: true, statut: 200 };
  }) as Verificateur;
  verifier.oublierJeton = () => { acces = { valeur: '', expire: 0 }; };
  verifier.configure = () => !!compte();
  return verifier;
}

/**
 * Réponse HTTP de POST /api/achats/verifier, telle que l'attend orbite-kit/achats (verificateurServeur) :
 * 200 { ok, raison? }, 400, 502, ou 503 { erreur: 'verification_indisponible' }.
 */
export async function repondreVerification(verifier: Verificateur, corps: unknown): Promise<{ statut: number; corps: Record<string, unknown> }> {
  const { produit, jeton } = (corps ?? {}) as { produit?: unknown; jeton?: unknown };
  let r: ResultatVerification;
  try { r = await verifier(produit, jeton); } catch { r = { ok: false, raison: 'google', statut: 502 }; }
  if (r.raison === 'non-configure') return { statut: 503, corps: { erreur: 'verification_indisponible' } };
  return { statut: r.statut, corps: { ok: r.ok, ...(r.raison ? { raison: r.raison } : {}) } };
}

/** Origines de l'application Capacitor (WebView Android et iOS), à autoriser en CORS sur cette route. */
export const ORIGINES_APP: ReadonlySet<string> = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

/** En-têtes CORS de la route pour une origine donnée (vide si elle n'est pas autorisée). */
export function enTetesCors(origine: string | undefined, origines: ReadonlySet<string> = ORIGINES_APP): Record<string, string> {
  if (!origine || !origines.has(origine)) return {};
  return { 'Access-Control-Allow-Origin': origine, Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
}
