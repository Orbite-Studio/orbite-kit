// Stockage local sûr : en navigation privée, dans certains iframes de portails ou si le stockage est plein,
// localStorage peut être absent ou lever une exception. Le jeu continue alors sans rien garder.
//
// Les clés restent celles du jeu (« tuileau.joueur », « plume-et-pixel:orbite »…) : rien n'est préfixé ici.
// Le stockage est relu à chaque appel (jamais gardé au chargement du module) : un test peut le remplacer.

/** Ce qu'il faut d'un `Storage` (localStorage, sessionStorage, ou un faux en test). */
export interface StockageBrut {
  getItem(cle: string): string | null;
  setItem(cle: string, valeur: string): void;
  removeItem(cle: string): void;
  /** Énumération (localStorage) : facultative. */
  readonly length?: number;
  key?(i: number): string | null;
}

export interface Stockage {
  get(cle: string): string | null;
  /** Vrai si la valeur est gardée. Faux si le stockage manque ou refuse ; `plein` dit alors si c'est faute de place. */
  set(cle: string, valeur: string): boolean;
  remove(cle: string): void;
  /** Lit du JSON ; renvoie `secours` si la clé manque ou est illisible. */
  json<T>(cle: string, secours: T): T;
  /** Écrit du JSON (comme `set`). */
  ecrireJson(cle: string, valeur: unknown): boolean;
  /** La dernière écriture a échoué faute de place. */
  plein: boolean;
  /**
   * Clés gardées qui commencent par `prefixe` (toutes sans) ; [] si le stockage ne sait pas les énumérer. Facultative
   * (un Stockage fait par un jeu reste valable) : toujours présente sur creerStockage().
   */
  cles?(prefixe?: string): string[];
}

/** QuotaExceededError (code 22 ; 1014 et NS_ERROR_DOM_QUOTA_REACHED sous Firefox). */
export const estPlein = (e: unknown) => {
  const n = e as { name?: string; code?: number } | null;
  return n?.name === 'QuotaExceededError' || n?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || n?.code === 22 || n?.code === 1014;
};

/** Stockage sûr au-dessus de `source` (appelée à chaque accès ; elle peut lever ou ne rien renvoyer). */
export function creerStockage(source: () => StockageBrut | null | undefined): Stockage {
  const brut = (): StockageBrut | null => {
    try {
      return source() ?? null;
    } catch {
      return null;
    }
  };
  const s: Stockage = {
    plein: false,
    cles(prefixe = '') {
      try {
        const b = brut();
        if (!b || typeof b.key !== 'function' || typeof b.length !== 'number') return [];
        const r: string[] = [];
        for (let i = 0; i < b.length; i++) { const k = b.key(i); if (k !== null && k.startsWith(prefixe)) r.push(k); }
        return r;
      } catch {
        return [];
      }
    },
    get(cle) {
      try {
        return brut()?.getItem(cle) ?? null;
      } catch {
        return null;
      }
    },
    set(cle, valeur) {
      try {
        const b = brut();
        if (!b) return false;
        b.setItem(cle, valeur);
        s.plein = false;
        return true;
      } catch (e) {
        s.plein = estPlein(e);
        return false;
      }
    },
    remove(cle) {
      try {
        brut()?.removeItem(cle);
      } catch {
        /* stockage indisponible */
      }
    },
    json<T>(cle: string, secours: T): T {
      try {
        const v = s.get(cle);
        return v === null ? secours : (JSON.parse(v) as T);
      } catch {
        return secours;
      }
    },
    ecrireJson(cle, valeur) {
      let texte: string;
      try {
        texte = JSON.stringify(valeur);
      } catch {
        return false;
      }
      return s.set(cle, texte);
    },
  };
  return s;
}

/** localStorage de la page (relu à chaque appel). */
export const store: Stockage = creerStockage(() => (typeof localStorage === 'undefined' ? null : localStorage));
/** sessionStorage de la page (relu à chaque appel). */
export const session: Stockage = creerStockage(() => (typeof sessionStorage === 'undefined' ? null : sessionStorage));
