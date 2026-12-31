// Côté serveur d'un jeu (Node 20+) : liaison au compte Orbite gérée par le serveur du jeu (contrat v2 de
// orbitestudio.com, deploy/README-licences.md du dépôt du site), reprise des copies de Cogito, Frontière, Reelix,
// Interligne, Enluminure et Plume & Pixel. Le serveur détient le secret du jeu et fait seul les appels au site :
//   POST /api/v1/liens/echanger      code de rattachement → { compte, email }
//   POST /api/v1/connexion/echanger  code de connexion → { compte, email, parties }
//   GET  /api/v1/droits              droits de la partie (cache de 5 minutes par partie)
//   GET  /api/v1/credits, POST /api/v1/credits/confirmer   packs de pièces achetés sur le site
//   POST /api/v1/liens/delier        libère la place
//   POST /api/v1/appareils/jeton     passage v2 → v3 : jeton d'appareil pour la même partie
//   GET  /api/v2/droits              droitsV3 : droits lus avec le jeton d'appareil v3 (sans le secret)
//
// Jeton de lien (Écluse, Enluminure) : HMAC du couple compte/joueur, remis à l'appareil quand il se relie. Il prouve
// que l'appareil a fait la liaison : connaître le compte et la partie ne suffit plus pour lire ou délier. Mêmes jetons
// que les copies d'Enluminure et d'Interligne, pour le même secret.
//
// Rien ne dépend d'un framework : chaque fonction rend des données, ou { statut, corps } prêt à envoyer.

export const JOUEUR = /^[A-Za-z0-9_.:@-]{8,128}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CODE = /^[A-Za-z0-9_-]{8,200}$/;
export const joueurValide = (j: unknown): j is string => typeof j === 'string' && JOUEUR.test(j);
export const compteValide = (c: unknown): c is string => typeof c === 'string' && UUID.test(c);
export const codeValide = (c: unknown): c is string => typeof c === 'string' && CODE.test(c);
/** Jeton d'appareil v3 (mêmes règles que deviceFromRequest du site). */
export const JETON_V3 = /^[A-Za-z0-9_-]{20,100}$/;

export interface Reponse { statut: number; corps: Record<string, unknown> }
export interface Droit { produit: string; actif: boolean; expire?: string | null; source?: string }
export interface Credit { id: string; produit: string; quantite: number; cree_le?: string }
/** Droits lus : produits actifs ; `delie` si le site ne connaît plus la partie ; `panne` : dernière réponse connue. */
export type DroitsLus = { actifs: string[]; droits: Droit[]; delie?: false; panne?: boolean } | { delie: true; actifs: string[]; droits: Droit[]; panne?: false };

// Résultats des méthodes de creerLiaison (0.7.0 : typés, plus de Record<string, unknown>). Chaque `corps` est une
// union dont les variantes déclarent les champs des autres en `?: undefined` : `r.corps.compte` se lit sans
// rétrécir d'abord (comme avant), et vaut undefined dans une réponse d'erreur.
type Sans<T> = { [K in keyof T]?: undefined };
type Une<A, B> = (A & Sans<Omit<B, keyof A>>) | (B & Sans<Omit<A, keyof B>>);

/** Corps d'erreur : `erreur` (achat_indisponible, parametres, boutique, code_invalide, limite_atteinte…). */
export type ErreurLiaison = { erreur: string; message?: string; gerer?: string };
/** Réponse prête à envoyer au jeu : statut HTTP et corps JSON. */
export interface ReponseDe<C> { statut: number; corps: C }

export type CorpsLier = Une<{ compte: string; email: string | null; lien: string }, ErreurLiaison>;
export type ReponseLier = ReponseDe<CorpsLier>;

/** Une partie du compte (mode connexion), avec son jeton de lien. Dates ISO, ou null. */
export interface PartieConnexion { joueur: string; nom: string; vu_le: string | null; relie_le: string | null; lien: string }
export type CorpsConnexion = Une<{ compte: string; email: string | null; parties: PartieConnexion[] }, ErreurLiaison>;
export type ReponseConnexion = ReponseDe<CorpsConnexion>;

export type CorpsDelier = Une<{ ok: true }, ErreurLiaison>;
export type ReponseDelier = ReponseDe<CorpsDelier>;

export type CorpsJetonV3 = Une<Une<{ compte: string; email: string | null; jeton: string }, { revoque: true }>, ErreurLiaison>;
export type ReponseJetonV3 = ReponseDe<CorpsJetonV3>;

/** verifierLien : 'absent' accepté tant que lienObligatoire est faux. */
export type EtatLien = 'ok' | 'absent' | 'invalide';
export type CreditsLus = { credits: Credit[] } | { delie: true } | { panne: true };
export type CreditsConfirmes = { confirmes: number } | { panne: true };

export interface OptionsLiaison {
  /** Identifiant du jeu (« enluminure ») : sert à dériver la clé des jetons de lien. */
  jeu: string;
  /** Nom de la partie dans Mon compte (« Enluminure », « Plume & Pixel (cet appareil) »). */
  nom: string;
  /** Secret du jeu ; par défaut relu à chaque appel dans ORBITE_LICENCES_SECRET. Absent : liaison désactivée. */
  secret?: () => string | undefined;
  /**
   * Clé des jetons de lien ; par défaut ORBITE_LIEN_SECRET, sinon dérivée du secret. Attention : si cleLien() rend ''
   * ou undefined, le kit signe et vérifie avec la clé dérivée du secret, il ne désactive pas les jetons. Un jeu dont les
   * jetons déjà remis dépendent d'une clé précise (Plume & Pixel : PLUME_EDITION_CLE) vérifie lui-même qu'elle est réglée.
   */
  cleLien?: () => string | undefined;
  /**
   * Texte signé dans le jeton de lien ; par défaut `${compte}\n${joueur}`. Pour garder les jetons déjà remis par un jeu
   * (Plume & Pixel : `lien|${compte}|${joueur}`, avec cleLien: () => env.PLUME_EDITION_CLE).
   */
  messageLien?: (compte: string, joueur: string) => string;
  /** Jeton de lien exigé partout ; par défaut ORBITE_LIEN_OBLIGATOIRE=1. Sinon une partie sans jeton est acceptée. */
  lienObligatoire?: () => boolean;
  /** https://orbitestudio.com par défaut (ORBITE_URL). */
  base?: string;
  fetch?: typeof fetch;
  journal?: (msg: string) => void;
  maintenant?: () => number;
  /** Cache des droits par partie (5 minutes). */
  ttlMs?: number;
  /** Délai d'un appel au site (6 s). */
  delaiMs?: number;
}

const env = (k: string): string | undefined =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[k] || undefined;

const texte = new TextEncoder();
const base64url = (b: ArrayBuffer) => {
  let s = '';
  for (const o of new Uint8Array(b)) s += String.fromCharCode(o);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((o) => o.toString(16).padStart(2, '0')).join('');
async function hmac(cle: string, message: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', texte.encode(cle), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, texte.encode(message));
}
/** Comparaison en temps constant. */
function egaux(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Liaison au compte Orbite par le serveur du jeu. */
export function creerLiaison(o: OptionsLiaison) {
  const secret = o.secret ?? (() => env('ORBITE_LICENCES_SECRET'));
  const base = (o.base ?? env('ORBITE_URL') ?? 'https://orbitestudio.com').replace(/\/$/, '');
  const journal = o.journal ?? ((m: string) => console.error(m));
  const now = o.maintenant ?? (() => Date.now());
  const ttl = o.ttlMs ?? 5 * 60_000;
  const obligatoire = o.lienObligatoire ?? (() => env('ORBITE_LIEN_OBLIGATOIRE') === '1');
  const cache = new Map<string, { at: number; droits: Droit[] }>();
  const cleCache = (compte: string, joueur: string) => `${compte}\n${joueur}`;

  async function appel(chemin: string, init: { method?: string; corps?: unknown; jeton?: string; version?: 'v1' | 'v2' } = {}): Promise<{ statut: number; corps: Record<string, unknown> }> {
    const f = o.fetch ?? fetch;
    let r: Response;
    try {
      r = await f(`${base}/api/${init.version ?? 'v1'}${chemin}`, {
        method: init.method ?? 'GET',
        headers: { authorization: `Bearer ${init.jeton ?? secret() ?? ''}`, 'content-type': 'application/json' },
        ...(init.corps !== undefined ? { body: JSON.stringify(init.corps) } : {}),
        signal: AbortSignal.timeout(o.delaiMs ?? 6000),
      });
    } catch (e) {
      journal(`[orbite] ${chemin.split('?')[0]} injoignable : ${(e as Error).message}`);
      return { statut: 0, corps: {} };
    }
    const corps = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status === 401 && init.jeton === undefined) journal('[orbite] secret refusé par orbitestudio.com');
    return { statut: r.status, corps: corps && typeof corps === 'object' ? corps : {} };
  }
  /** Le site a répondu en erreur (secret refusé, panne, injoignable) : ce n'est pas la faute du joueur. */
  const enPanne = (s: number) => s === 0 || s === 401 || s === 403 || s >= 500;
  const indisponible = { statut: 503, corps: { erreur: 'achat_indisponible' } } as const;
  const parametres = { statut: 400, corps: { erreur: 'parametres' } } as const;
  const email = (v: unknown) => (typeof v === 'string' ? v.slice(0, 120) : null);

  async function cleLien(): Promise<string> {
    const k = o.cleLien?.() ?? env('ORBITE_LIEN_SECRET');
    if (k) return k;
    const s = secret();
    return s ? hex(await hmac(s, `${o.jeu}:jeton-de-lien:v1`)) : '';
  }
  /** Jeton de lien de la partie ; '' si la liaison n'a ni secret ni clé (désactivée). */
  async function jetonLien(compte: string, joueur: string): Promise<string> {
    const k = await cleLien();
    return k ? base64url(await hmac(k, o.messageLien ? o.messageLien(compte, joueur) : `${compte}\n${joueur}`)) : '';
  }

  /** Droits reçus du site, nettoyés. */
  const lireDroits = (corps: Record<string, unknown>): Droit[] => (Array.isArray(corps.droits) ? corps.droits : [])
    .filter((x): x is Droit => !!x && typeof (x as Droit).produit === 'string')
    .map((x) => ({ produit: x.produit, actif: x.actif === true, ...(x.expire !== undefined ? { expire: x.expire } : {}), ...(x.source ? { source: x.source } : {}) }));
  const actifsDe = (d: Droit[]) => d.filter((x) => x.actif).map((x) => x.produit);
  const ranger = (k: string, d: Droit[]) => {
    cache.set(k, { at: now(), droits: d });
    if (cache.size > 50_000) cache.delete(cache.keys().next().value!);
  };

  async function droits(compte: string, joueur: string, opt: { frais?: boolean } = {}): Promise<DroitsLus> {
    if (!compteValide(compte) || !joueurValide(joueur)) return { actifs: [], droits: [], panne: true };
    const k = cleCache(compte, joueur);
    const connu = cache.get(k);
    const actifs = (d: Droit[]) => d.filter((x) => x.actif).map((x) => x.produit);
    if (connu && !opt.frais && now() - connu.at < ttl) return { actifs: actifs(connu.droits), droits: connu.droits.map((x) => ({ ...x })) };
    const { statut, corps } = await appel(`/droits?compte=${encodeURIComponent(compte)}&joueur=${encodeURIComponent(joueur)}`);
    if (statut === 404) { cache.delete(k); return { delie: true, actifs: [], droits: [] }; }
    if (statut !== 200) {
      // panne du site : dernière réponse connue, sinon rien de débloqué (le jeu garde son propre état)
      const d = connu?.droits ?? [];
      return { actifs: actifs(d), droits: d, panne: true };
    }
    const d = lireDroits(corps);
    ranger(k, d);
    return { actifs: actifs(d), droits: d };
  }

  /**
   * Droits lus avec le jeton d'appareil v3 (GET /api/v2/droits, Authorization: Bearer <jeton>), sans le secret du jeu :
   * pour un serveur dont les appareils sont passés au v3 (Cogito). Même forme et même cache (5 minutes, par jeton) que
   * droits(). `delie` : jeton refusé (401 jeton_invalide) ou partie déliée (404 lien_revoque, compte_inconnu).
   */
  async function droitsV3(jeton: string, opt: { frais?: boolean } = {}): Promise<DroitsLus> {
    if (typeof jeton !== 'string' || !JETON_V3.test(jeton)) return { delie: true, actifs: [], droits: [] };
    const k = `v3\n${hex(await crypto.subtle.digest('SHA-256', texte.encode(jeton)))}`; // le jeton n'est pas gardé tel quel
    const connu = cache.get(k);
    if (connu && !opt.frais && now() - connu.at < ttl) return { actifs: actifsDe(connu.droits), droits: connu.droits.map((x) => ({ ...x })) };
    const { statut, corps } = await appel('/droits', { version: 'v2', jeton });
    if (statut === 401 || (statut === 404 && (corps.error === 'lien_revoque' || corps.error === 'compte_inconnu'))) {
      cache.delete(k);
      return { delie: true, actifs: [], droits: [] };
    }
    if (statut !== 200) {
      const d = connu?.droits ?? [];
      return { actifs: actifsDe(d), droits: d, panne: true };
    }
    const d = lireDroits(corps);
    ranger(k, d);
    return { actifs: actifsDe(d), droits: d };
  }

  return {
    active: () => !!secret(),
    jetonLien,
    /** 'ok', 'absent' (accepté tant que lienObligatoire est faux : parties reliées avant le jeton) ou 'invalide'. */
    async verifierLien(compte: string, joueur: string, valeur: unknown): Promise<EtatLien> {
      const v = typeof valeur === 'string' ? valeur : '';
      if (!v) return obligatoire() ? 'invalide' : 'absent';
      const attendu = await jetonLien(compte, joueur);
      return attendu && egaux(v, attendu) ? 'ok' : 'invalide';
    },

    /**
     * Code reçu au retour de /compte/lier → 200 { compte, email, lien }. 409/429 (trop de parties, trop de
     * changements) : { erreur, message, gerer } à montrer tel quel. 400 code expiré, 502 site en panne.
     */
    async lier(code: unknown, joueur: unknown, nom = o.nom): Promise<ReponseLier> {
      if (!secret()) return indisponible;
      if (!codeValide(code) || !joueurValide(joueur)) return parametres;
      const { statut, corps } = await appel('/liens/echanger', { method: 'POST', corps: { code, joueur, nom: String(nom).slice(0, 60) } });
      if ((statut === 409 || statut === 429) && corps.message)
        return { statut, corps: { erreur: String(corps.erreur ?? corps.error ?? 'limite'), message: String(corps.message), ...(corps.gerer ? { gerer: String(corps.gerer) } : {}) } };
      if (enPanne(statut)) return { statut: 502, corps: { erreur: 'boutique' } };
      if (statut !== 200 || !compteValide(corps.compte)) return { statut: 400, corps: { erreur: 'code_invalide' } };
      cache.delete(cleCache(corps.compte, joueur));
      return { statut: 200, corps: { compte: corps.compte, email: email(corps.email), lien: await jetonLien(corps.compte, joueur) } };
    },

    /** Code de connexion (reprendre sa partie) → 200 { compte, email, parties: [{ joueur, nom, vu_le, lien }] }. */
    async connexion(code: unknown): Promise<ReponseConnexion> {
      if (!secret()) return indisponible;
      if (!codeValide(code)) return parametres;
      const { statut, corps } = await appel('/connexion/echanger', { method: 'POST', corps: { code } });
      if (enPanne(statut)) return { statut: 502, corps: { erreur: 'boutique' } };
      if (statut !== 200 || !compteValide(corps.compte)) return { statut: 400, corps: { erreur: 'code_invalide' } };
      const compte = corps.compte;
      const date = (v: unknown): string | null => (typeof v === 'string' ? v : null);
      const parties: PartieConnexion[] = await Promise.all((Array.isArray(corps.parties) ? corps.parties : [])
        .filter((x: { joueur?: unknown }) => joueurValide(x?.joueur))
        .map(async (x: { joueur: string; nom?: unknown; vu_le?: unknown; relie_le?: unknown }) => ({
          joueur: x.joueur, nom: typeof x.nom === 'string' ? x.nom : '', vu_le: date(x.vu_le), relie_le: date(x.relie_le),
          lien: await jetonLien(compte, x.joueur),
        })));
      return { statut: 200, corps: { compte, email: email(corps.email), parties } };
    },

    droits,
    droitsV3,
    /** Le produit est-il actif pour cette partie ? (faux si déliée ; dernière réponse connue en cas de panne) */
    async possede(compte: string, joueur: string, produit: string): Promise<boolean> {
      return (await droits(compte, joueur)).actifs.includes(produit);
    },
    /** Oublie les droits en cache d'une partie (après un achat, « frais=1 »). */
    oublier(compte: string, joueur: string) { cache.delete(cleCache(compte, joueur)); },

    /** Crédits non confirmés (packs de pièces achetés sur le site) ; { delie } ou { panne }. */
    async credits(compte: string, joueur: string): Promise<CreditsLus> {
      if (!compteValide(compte) || !joueurValide(joueur)) return { panne: true };
      const { statut, corps } = await appel(`/credits?compte=${encodeURIComponent(compte)}&joueur=${encodeURIComponent(joueur)}`);
      if (statut === 404) return { delie: true };
      if (statut !== 200) return { panne: true };
      const credits = (Array.isArray(corps.credits) ? corps.credits : [])
        .filter((c: Credit) => c && typeof c.id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(c.id) && typeof c.produit === 'string' && Number.isInteger(c.quantite) && c.quantite > 0)
        .map((c: Credit) => ({ id: c.id, produit: c.produit, quantite: c.quantite, ...(c.cree_le ? { cree_le: c.cree_le } : {}) }));
      return { credits };
    },
    /** Crédits livrés à la partie (100 au plus, idempotent) → { confirmes } ou { panne }. */
    async confirmerCredits(compte: string, joueur: string, ids: readonly string[]): Promise<CreditsConfirmes> {
      const liste = ids.filter((i) => typeof i === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(i)).slice(0, 100);
      if (!liste.length) return { confirmes: 0 };
      const { statut, corps } = await appel('/credits/confirmer', { method: 'POST', corps: { compte, joueur, ids: liste } });
      return statut === 200 ? { confirmes: Number(corps.confirmes) || 0 } : { panne: true };
    },

    /** Délie la partie (libère la place). Au mieux : une panne du site n'empêche pas de délier dans le jeu. */
    async delier(compte: string, joueur: string): Promise<ReponseDelier> {
      if (!secret()) return indisponible;
      if (!compteValide(compte) || !joueurValide(joueur)) return parametres;
      cache.delete(cleCache(compte, joueur));
      await appel('/liens/delier', { method: 'POST', corps: { compte, joueur } });
      return { statut: 200, corps: { ok: true as const } };
    },

    /**
     * Passage au compte v3 d'une partie reliée en v2 : le site remet un jeton d'appareil pour la même place.
     * 200 { compte, email, jeton } (pour compteOrbite().adopter), 200 { revoque: true } si la partie n'est plus
     * reliée, 502 en panne (garder le lien v2 et réessayer au lancement suivant).
     */
    async jetonV3(compte: unknown, joueur: unknown, nom = o.nom): Promise<ReponseJetonV3> {
      if (!secret()) return indisponible;
      if (!compteValide(compte) || !joueurValide(joueur)) return parametres;
      const { statut, corps } = await appel('/appareils/jeton', { method: 'POST', corps: { compte, joueur, nom: String(nom).slice(0, 60) } });
      if (statut === 200 && typeof corps.jeton === 'string' && compteValide(corps.compte))
        return { statut: 200, corps: { compte: corps.compte, email: email(corps.email), jeton: corps.jeton } };
      if (statut === 404) return { statut: 200, corps: { revoque: true as const } };
      return { statut: 502, corps: { erreur: 'boutique' } };
    },
  };
}

export type Liaison = ReturnType<typeof creerLiaison>;
