// Code d'accès pour l'examen de l'application par Google Play (les examinateurs ne peuvent pas payer) et, au besoin,
// pour un testeur. Un code actif par jeu, géré dans le backoffice d'orbitestudio.com (onglet « Codes d'examen ») :
// générer, remplacer, révoquer, sans republier le jeu. Ce qu'ouvre le code (édition complète, sans pub…) est décidé
// par le jeu : le kit dit seulement si l'accès est actif.
//
// API publique du site (sans secret ni cookie, CORS ouvert ; contrat : deploy/README-licences.md du dépôt du site) :
//   POST /api/v1/examen/verifier  {jeu, code}              → {ok: true, empreinte} | {ok: false}  (429 : trop d'essais)
//   GET  /api/v1/examen/etat?jeu=…&empreinte=…             → {actif: true|false}
// L'appareil garde l'empreinte SHA-256 du code validé, jamais le code. Au démarrage, en ligne, verifier() revérifie
// l'état : seule une réponse « actif: false » referme l'accès ; hors ligne ou en cas d'erreur, l'accès reste.
//
// Secours : quand le site ne répond pas (réseau, délai, 5xx, réponse illisible), la saisie est comparée aux empreintes
// embarquées (`secours`). Une réponse du site fait toujours foi : un code refusé là-bas (4xx compris) l'est ici aussi.
import { store, type Stockage } from './stockage.js';

/** Résultat d'une saisie : accès ouvert, code refusé par le site, ou site injoignable sans secours qui corresponde. */
export type ResultatCode = 'ok' | 'refuse' | 'trop' | 'injoignable';

/** fetch minimal (celui du navigateur, ou un faux en test). */
export type FetchExamen = (url: string, init?: RequestInit) => Promise<Response>;

export interface OptionsCodeAcces {
  /** Identifiant du jeu côté site ('interligne', 'ecluse', 'plume'…). */
  jeu: string;
  /** Adresse du site ('https://orbitestudio.com'). */
  base?: string;
  /** Chemins de l'API ('/api/v1/examen/verifier' et '/api/v1/examen/etat'). */
  routes?: { verifier?: string; etat?: string };
  /** Clé de l'empreinte gardée (`<jeu>.code`, celle des jeux qui l'avaient déjà). */
  cle?: string;
  /** Empreintes SHA-256 (hexadécimal) acceptées quand le site ne répond pas. */
  secours?: Iterable<string>;
  /**
   * Faux : aucun appel au site, seules les empreintes embarquées valent (anciens jeux sans backoffice), et une
   * empreinte gardée qui n'y figure plus n'ouvre plus rien.
   */
  enLigne?: boolean;
  stockage?: Stockage;
  fetch?: FetchExamen;
  /** SHA-256 hexadécimal d'un texte (crypto.subtle par défaut). */
  sha256?: (texte: string) => Promise<string>;
  /** Délai au-delà duquel le site est déclaré injoignable (8000 ms). */
  delaiMs?: number;
}

const HEX = /^[0-9a-f]{64}$/;

/** Saisie → format canonique du site XXXX-XXXX-XXXX (espaces, tirets et minuscules tolérés), ou null. */
export function normaliserCode(saisie: string): string | null {
  const brut = String(saisie ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return brut.length === 12 ? `${brut.slice(0, 4)}-${brut.slice(4, 8)}-${brut.slice(8)}` : null;
}

/** SHA-256 hexadécimal par crypto.subtle. */
async function sha256Subtil(texte: string): Promise<string> {
  const h = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Code d'accès pour l'examen Google Play. actif() dit si l'appareil garde l'empreinte d'un code validé ; essayer()
 * vérifie une saisie ; verifier() est à appeler au démarrage. Ne lève jamais d'erreur.
 */
export function creerCodeAcces(o: OptionsCodeAcces) {
  const ls = o.stockage ?? store;
  const cle = o.cle ?? `${o.jeu}.code`;
  const base = (o.base ?? 'https://orbitestudio.com').replace(/\/+$/, '');
  const rVerifier = o.routes?.verifier ?? '/api/v1/examen/verifier';
  const rEtat = o.routes?.etat ?? '/api/v1/examen/etat';
  const secours = new Set([...(o.secours ?? [])].map((h) => String(h).toLowerCase()).filter((h) => HEX.test(h)));
  const enLigne = o.enLigne ?? true;
  const delai = o.delaiMs ?? 8000;
  const hacher = o.sha256 ?? ((t: string) => (globalThis.crypto?.subtle ? sha256Subtil(t) : Promise.reject(new Error('crypto.subtle absent'))));
  const ecouteurs = new Set<(actif: boolean) => void>();

  const lire = (): string | null => {
    const v = ls.get(cle);
    if (!v || !HEX.test(v)) return null;
    return enLigne || secours.has(v) ? v : null;
  };
  const actif = () => lire() !== null;
  const prevenir = (avant: boolean) => {
    const maintenant = actif();
    if (maintenant === avant) return;
    for (const f of [...ecouteurs]) { try { f(maintenant); } catch { /* l'affichage du jeu a échoué */ } }
  };
  const garder = (hex: string) => { const avant = actif(); ls.set(cle, hex); prevenir(avant); };
  const effacer = () => { const avant = actif(); ls.remove(cle); prevenir(avant); };

  /** Appel au site avec délai, sans cookie. null : pas de réponse exploitable (réseau, délai, 5xx, JSON illisible). */
  const appeler = async (url: string, init: RequestInit): Promise<{ status: number; corps: Record<string, unknown> | null } | null> => {
    const f = o.fetch ?? (typeof fetch === 'function' ? (u: string, i?: RequestInit) => fetch(u, i) : null);
    if (!f) return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const minuterie = ctl ? setTimeout(() => ctl.abort(), delai) : null;
    try {
      const r = await f(url, { ...init, ...(ctl ? { signal: ctl.signal } : {}), credentials: 'omit', cache: 'no-store' });
      if (r.status >= 500) return null;
      let corps: unknown = null;
      try { corps = await r.json(); } catch { /* corps illisible */ }
      return { status: r.status, corps: corps && typeof corps === 'object' ? (corps as Record<string, unknown>) : null };
    } catch { return null; } finally { if (minuterie) clearTimeout(minuterie); }
  };

  /** Empreinte embarquée qui correspond à la saisie (format canonique, ou trim + majuscules des anciennes versions). */
  const parSecours = async (saisie: string): Promise<string | null> => {
    if (!secours.size) return null;
    const formes = new Set([normaliserCode(saisie), saisie.trim().toUpperCase()].filter((x): x is string => !!x));
    for (const forme of formes) {
      try { const h = (await hacher(forme)).toLowerCase(); if (secours.has(h)) return h; } catch { return null; }
    }
    return null;
  };

  return {
    /** Vrai si l'appareil garde l'empreinte d'un code validé (une valeur d'une autre forme, « 1 »…, n'ouvre rien). */
    actif,
    /**
     * Vérifie une saisie. 'ok' : empreinte gardée, accès ouvert. 'refuse' : le site a dit non (code faux, révoqué,
     * d'un autre jeu). 'trop' : trop d'essais (429), réessayer dans une minute. 'injoignable' : pas de réponse du site et aucune empreinte embarquée ne correspond.
     */
    async essayer(code: string): Promise<ResultatCode> {
      const saisie = String(code ?? '').trim();
      if (!saisie) return 'refuse';
      if (!enLigne) {
        const h = await parSecours(saisie);
        if (!h) return 'refuse';
        garder(h);
        return 'ok';
      }
      const rep = await appeler(`${base}${rVerifier}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // forme canonique (« abcd efgh » → « ABCD-EFGH ») quand la saisie en a une ; sinon telle quelle (Plume & Pixel)
        body: JSON.stringify({ jeu: o.jeu, code: normaliserCode(saisie) ?? saisie }),
      });
      const repondu = rep && (rep.status >= 300 || typeof rep.corps?.ok === 'boolean');
      if (rep && repondu) {
        // le site a répondu : il décide (4xx compris, 429 : trop d'essais)
        const e = rep.corps?.empreinte;
        if (rep.status >= 200 && rep.status < 300 && rep.corps?.ok === true && typeof e === 'string' && HEX.test(e.toLowerCase())) {
          garder(e.toLowerCase());
          return 'ok';
        }
        return rep.status === 429 ? 'trop' : 'refuse';
      }
      const h = await parSecours(saisie);
      if (!h) return 'injoignable';
      garder(h);
      return 'ok';
    },
    /**
     * Au démarrage : le code gardé est-il toujours actif ? Seule une réponse « actif: false » du site referme l'accès
     * (hors ligne, erreur, réponse inattendue : rien ne change). Renvoie actif() après la vérification.
     */
    async verifier(): Promise<boolean> {
      const hex = lire();
      if (!hex) return false;
      if (!enLigne) return true;
      const q = new URLSearchParams({ jeu: o.jeu, empreinte: hex });
      const rep = await appeler(`${base}${rEtat}?${q}`, { method: 'GET' });
      if (rep && rep.status === 200 && rep.corps?.actif === false && ls.get(cle) === hex) effacer();
      return actif();
    },
    /** Retire l'accès de cet appareil (l'empreinte gardée est effacée). */
    oublier(): void { effacer(); },
    /** Appelée quand l'accès s'ouvre ou se referme ; renvoie de quoi arrêter l'écoute. */
    surChangement(f: (actif: boolean) => void): () => void {
      ecouteurs.add(f);
      return () => { ecouteurs.delete(f); };
    },
  };
}

/** Code d'accès créé par creerCodeAcces. */
export type CodeAcces = ReturnType<typeof creerCodeAcces>;
