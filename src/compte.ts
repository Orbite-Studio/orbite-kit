// Lien avec le compte Orbite (orbitestudio.com), côté jeu, sur le site seulement.
//
// Le joueur (ou le parent) relie cet appareil à son compte Orbite : aller-retour vers orbitestudio.com/compte/lier,
// retour avec un code, que l'API du jeu échange contre le compte. L'API du jeu vérifie ensuite les droits (achats faits
// sur la boutique Orbite) et sert de relais pour la sauvegarde en ligne. Le navigateur ne voit jamais le secret.
//
// Ce qui reste sur l'appareil : l'identifiant du compte Orbite, l'e-mail masqué (k***@gmail.com), le jeton de lien
// signé par l'API du jeu, et un identifiant d'appareil tiré au hasard (la « partie » : 3 au plus par compte).
//
// Protocole de l'API du jeu (celui de Plume & Pixel, standard du kit) — tout en POST, identifiants dans le corps :
//   POST {api}/relier   { code, joueur }                → { compte, email, lien? } | { erreur, gerer? }
//   POST {api}/droits   { compte, joueur, lien }        → { actif } | { revoque: true } (+ lien : jeton remis)
//   POST {api}/delier   { compte, joueur, lien }        → { ok }
//   GET  {sante}                                         → { orbite: boolean }
//
// Ce module ne décide pas de ce que débloque un droit, ni des textes montrés : le jeu le fait selon ce qui est renvoyé.
// Aucun état n'est gardé au niveau du module : tout vit dans l'objet rendu par creerCompte (relu à chaque appel).
import { session as sessionParDefaut, store as storeParDefaut, type Stockage } from './stockage.js';

export interface LienOrbite {
  compte: string;
  email: string;
  /** Jeton de lien signé par l'API du jeu (remis par /relier, exigé par /droits, /delier et les sauvegardes). */
  lien?: string;
}

/** Où est le jeu (location) : remplaçable en test. */
export interface Lieu {
  origin: string;
  pathname: string;
  search: string;
  assign(url: string): void;
  /** Retire le code de l'adresse après le retour (history.replaceState). */
  nettoyer(pathname: string): void;
}

export interface OptionsCompte {
  /** Identifiant du jeu auprès d'orbitestudio.com (`/compte/lier/?jeu=…`), par exemple « plume ». */
  jeu: string;
  /** Clés de stockage du jeu (gardées telles quelles : les appareils déjà reliés le restent). */
  cles: { lien: string; appareil: string; etat: string };
  /** Début de l'identifiant d'appareil tiré au hasard (« pp- » pour Plume & Pixel). */
  prefixeAppareil: string;
  /** https://orbitestudio.com par défaut. */
  orbite?: string;
  /** Routes de l'API du jeu : « /api/orbite » par défaut. */
  api?: string;
  /** Route de santé de l'API du jeu (dit si orbitestudio.com est joignable) : « /api/sante » par défaut. */
  sante?: string;
  /** Adresse de retour, ajoutée à l'origine du jeu : « /?orbite=retour » par défaut. */
  retour?: string;
  stockage?: Stockage;
  session?: Stockage;
  /** fetch à utiliser ; par défaut globalThis.fetch, relu à chaque appel. */
  fetch?: typeof fetch;
  lieu?: () => Lieu;
  /** Octets au hasard (crypto.getRandomValues par défaut). */
  hasard?: (n: number) => Uint8Array;
}

/** Réponse de l'API du jeu. */
export interface Reponse {
  ok: boolean;
  statut: number;
  corps: Record<string, unknown>;
}

/**
 * Résultat d'une vérification des droits :
 * - `aucun` : pas de compte relié ;
 * - `actif` / `inactif` : le compte a (ou n'a pas) le droit du jeu ;
 * - `revoque` : l'appareil a été délié ailleurs (lien oublié ici) ;
 * - `refuse` : jeton de lien faux ou paramètres invalides (lien oublié ici) ;
 * - `injoignable` : réseau, API ou orbitestudio.com en panne (on garde l'état connu).
 */
export type Droits = 'aucun' | 'actif' | 'inactif' | 'revoque' | 'refuse' | 'injoignable';

/** Fin d'un aller-retour vers orbitestudio.com. `raison` : `etat` (retour inattendu ou falsifié) ou `serveur`. */
export type Retour = { ok: true; lien: LienOrbite } | { ok: false; raison: 'etat' | 'serveur'; erreur?: string; gerer?: string };

export interface Compte {
  /** Identifiant de cet appareil auprès d'orbitestudio.com, tiré une fois puis gardé. */
  appareil(): string;
  /** Compte relié, ou null. */
  lien(): LienOrbite | null;
  /** L'API du jeu sait-elle parler à orbitestudio.com (secret partagé en place) ? Demandé une fois. */
  disponible(): Promise<boolean>;
  /** Part sur orbitestudio.com pour relier cet appareil (retour ici avec un code). */
  relier(): void;
  /** Au démarrage : termine un rattachement revenant d'orbitestudio.com ; null s'il n'y en a pas. */
  terminerRetour(): Promise<Retour | null>;
  /** Vérifie les droits du compte relié (et range le jeton de lien remis pendant la transition). */
  verifierDroits(): Promise<Droits>;
  /** Oublie le lien ici (aussitôt), puis libère la place auprès d'orbitestudio.com. */
  delier(): Promise<void>;
  /** Appelé aussitôt que le lien est oublié (délié ici, révoqué ou refusé). */
  surDelie(f: () => void): () => void;
  /** POST JSON vers l'API du jeu (`chemin` après `api`). */
  post(chemin: string, corps: unknown): Promise<Reponse>;
  /** POST JSON avec l'identité de l'appareil relié (compte, joueur, lien). Lève une erreur si non relié. */
  postRelie(chemin: string, corps?: Record<string, unknown>): Promise<Reponse>;
}

const hasardParDefaut = (n: number) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
};

const lieuParDefaut = (): Lieu => ({
  origin: location.origin,
  pathname: location.pathname,
  search: location.search,
  assign: (url) => location.assign(url),
  nettoyer: (pathname) => history.replaceState(null, '', pathname),
});

export function creerCompte(o: OptionsCompte): Compte {
  const ORBITE = (o.orbite ?? 'https://orbitestudio.com').replace(/\/+$/, '');
  const API = o.api ?? '/api/orbite';
  const SANTE = o.sante ?? '/api/sante';
  const RETOUR = o.retour ?? '/?orbite=retour';
  const ls = o.stockage ?? storeParDefaut;
  const ss = o.session ?? sessionParDefaut;
  const fetchFn: typeof fetch = (...a) => (o.fetch ?? globalThis.fetch)(...a);
  const lieu = o.lieu ?? lieuParDefaut;
  const octets = o.hasard ?? hasardParDefaut;
  /** n octets au hasard, en base 36 (2 caractères par octet). */
  const hasard = (n: number) => [...octets(n)].map((x) => x.toString(36).padStart(2, '0')).join('').slice(0, n * 2);

  const delies = new Set<() => void>();
  const oublier = () => {
    ls.remove(o.cles.lien);
    for (const f of [...delies]) {
      try {
        f();
      } catch {
        /* écouteur fautif */
      }
    }
  };

  const lien = (): LienOrbite | null => {
    const l = ls.json<LienOrbite | null>(o.cles.lien, null);
    return l && typeof l === 'object' && typeof l.compte === 'string' ? l : null;
  };

  function appareil(): string {
    let id = ls.get(o.cles.appareil);
    if (!id) {
      id = `${o.prefixeAppareil}${hasard(12)}`;
      ls.set(o.cles.appareil, id);
    }
    return id;
  }

  async function post(chemin: string, corps: unknown): Promise<Reponse> {
    const r = await fetchFn(`${API}${chemin}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
    return { ok: r.ok, statut: r.status, corps: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function postRelie(chemin: string, corps: Record<string, unknown> = {}): Promise<Reponse> {
    const l = lien();
    if (!l) throw new Error('non relié');
    // POST : identifiants et jeton de lien hors de l'adresse (journaux).
    return post(chemin, { compte: l.compte, joueur: appareil(), lien: l.lien, ...corps });
  }

  let disponible: Promise<boolean> | null = null;

  return {
    appareil,
    lien,
    post,
    postRelie,

    disponible() {
      disponible ??= fetchFn(SANTE)
        .then((r) => r.json() as Promise<{ orbite?: boolean }>)
        .then((j) => !!j.orbite)
        .catch(() => false);
      return disponible;
    },

    relier() {
      const etat = hasard(16);
      ss.set(o.cles.etat, etat); // sans sessionStorage, le retour sera refusé
      const l = lieu();
      const retour = `${l.origin}${RETOUR}`;
      l.assign(`${ORBITE}/compte/lier/?jeu=${encodeURIComponent(o.jeu)}&etat=${encodeURIComponent(etat)}&retour=${encodeURIComponent(retour)}`);
    },

    async terminerRetour() {
      const l = lieu();
      const p = new URLSearchParams(l.search);
      const attenduRetour = new URLSearchParams(RETOUR.split('?')[1] ?? '');
      for (const [k, v] of attenduRetour) if (p.get(k) !== v) return null;
      // RETOUR sans paramètre : seule une adresse qui porte etat est un retour (pas chaque ouverture de la page)
      const cheminRetour = RETOUR.split('?')[0] ?? '/';
      if (![...attenduRetour].length && (!p.has('etat') || l.pathname.replace(/\/+$/, '') !== cheminRetour.replace(/\/+$/, ''))) return null;
      l.nettoyer(l.pathname);
      const code = p.get('code') ?? '';
      const etat = p.get('etat') ?? '';
      const attendu = ss.get(o.cles.etat);
      // consommé seulement par le retour qui porte cet état : un retour égaré ou répété ne l'efface pas
      if (etat && etat === attendu) ss.remove(o.cles.etat);
      if (!code || !etat || etat !== attendu) return { ok: false, raison: 'etat' };
      const r = await post('/relier', { code, joueur: appareil() }).catch(() => null);
      if (r?.ok && typeof r.corps.compte === 'string') {
        const nouveau: LienOrbite = { compte: r.corps.compte, email: String(r.corps.email ?? ''), ...(typeof r.corps.lien === 'string' ? { lien: r.corps.lien } : {}) };
        ls.ecrireJson(o.cles.lien, nouveau);
        return { ok: true, lien: nouveau };
      }
      return {
        ok: false,
        raison: 'serveur',
        ...(r?.corps.erreur !== undefined ? { erreur: String(r.corps.erreur) } : {}),
        ...(typeof r?.corps.gerer === 'string' ? { gerer: r.corps.gerer } : {}),
      };
    },

    async verifierDroits() {
      const l = lien();
      if (!l) return 'aucun';
      try {
        const r = await post('/droits', { compte: l.compte, joueur: appareil(), lien: l.lien });
        // Lien refusé (jeton faux, paramètres invalides) : on oublie ce lien.
        if (r.statut === 400 || r.statut === 403) {
          oublier();
          return 'refuse';
        }
        if (!r.ok) return 'injoignable'; // orbitestudio.com injoignable : on garde l'état connu
        const j = r.corps as { actif?: boolean; revoque?: boolean; lien?: unknown };
        // Appareil relié avant les jetons de lien : l'API lui en remet un (transition).
        if (typeof j.lien === 'string' && !j.revoque) ls.ecrireJson(o.cles.lien, { ...l, lien: j.lien });
        if (j.revoque) {
          oublier();
          return 'revoque';
        }
        return j.actif ? 'actif' : 'inactif';
      } catch {
        return 'injoignable'; // hors ligne
      }
    },

    async delier() {
      const l = lien();
      oublier();
      if (l) await post('/delier', { compte: l.compte, joueur: appareil(), lien: l.lien }).catch(() => null);
    },

    surDelie(f) {
      delies.add(f);
      return () => void delies.delete(f);
    },
  };
}
