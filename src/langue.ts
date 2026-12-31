// Langue du jeu et traductions : détection (?lang=, choix retenu, langues de l'appareil), t('clé', { n }) et formats
// Intl. Le dictionnaire de référence (le français, d'habitude) fixe les clés : une traduction « complète » à qui il
// manque une clé ne compile pas. Une clé absente d'une langue retombe sur les langues de secours, puis la référence,
// puis la clé elle-même (jamais de trou à l'écran).
//
//   const i18n = creerLangue({ langues: ['fr', 'en'], reference: 'fr', textes: fr, traductions: { en }, cle: 'jeu.langue' });
//   i18n.t('vague', { n: 4 });   // « Vague 4 »
import { store, type Stockage } from './stockage.js';

/** Valeurs passées à t() : « {nom} » est remplacé par String(vars.nom). */
export type Vars = Record<string, unknown>;

/** Texte selon le nombre `vars.n` (règles Intl.PluralRules de la langue) ; `zero` prime pour n = 0. */
export interface Pluriel {
  zero?: string;
  one: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

// méthode : paramètre bivariant, un texte-fonction peut typer ses propres variables ((p: { n: number }) => …)
type FonctionTexte = { texte(p: Vars): string }['texte'];

/** Un texte : chaîne avec « {nom} », fonction (pluriels, tournures) ou formes plurielles. */
export type Texte = string | FonctionTexte | Pluriel;

/**
 * Texte à arguments positionnels typés (Baragouin : `etapeSur: (n: number, total: number) => …`) ou liste de textes
 * (`voixAide: string[]`) : lus par texte(cle), qui garde leur type exact ; t() ne les appelle pas avec des arguments.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TexteTypé = ((...args: any[]) => string) | readonly string[];

/** Dictionnaire « clé → texte ». */
export type Dico = Record<string, Texte | TexteTypé>;

/**
 * Traduction complète d'un dictionnaire de référence : mêmes clés, toutes obligatoires. Un texte à arguments
 * positionnels ou une liste garde le type de la référence (mêmes arguments, liste) ; les autres sont des Texte.
 */
export type Traduction<D> = {
  [K in keyof D]: D[K] extends string | Pluriel
    ? Texte
    : D[K] extends readonly string[]
      ? readonly string[]
      : // texte à variables (aucun argument, ou un seul objet : (p: { n: number }) => …) : n'importe quel Texte, comme en
        // 0.8.0 ; arguments positionnels ((n: number, total: number) => …) : mêmes arguments que la référence
        D[K] extends (...a: infer A) => string
        ? A extends [] | [object] | [object?] | [unknown?] ? Texte : D[K]
        : Texte;
};

/** Sources lues pour choisir la langue au démarrage, dans l'ordre donné. */
export type SourceLangue = 'url' | 'choix' | 'navigateur';

export interface OptionsLangue<L extends string, R extends L, D extends Dico> {
  /** Langues du jeu (codes BCP 47 : 'fr', 'en', 'pt-BR'…). */
  langues: readonly L[];
  /** Langue de référence : son dictionnaire (`textes`) fixe les clés et sert de dernier secours. */
  reference: R;
  /** Dictionnaire de la langue de référence. */
  textes: D;
  /** Traductions complètes (une clé manquante ne compile pas). */
  traductions?: { [K in Exclude<L, R>]?: Traduction<D> };
  /** Traductions partielles : ce qui manque retombe sur `secours` puis la référence. */
  partielles?: { [K in Exclude<L, R>]?: Partial<Traduction<D>> };
  /** Langues essayées avant la référence quand une clé manque (ex. ['en'] : langue ajoutée → anglais → français). */
  secours?: readonly L[];
  /** Langue quand rien ne correspond (par défaut : la référence). */
  parDefaut?: L;
  /** Clé du choix du joueur ; sans clé, le choix n'est pas retenu. */
  cle?: string;
  stockage?: Stockage;
  /** Langues de l'appareil (par défaut navigator.languages, sinon navigator.language). */
  navigateur?: readonly string[];
  /** Partie « ?… » de l'adresse (par défaut location.search). */
  recherche?: string;
  /** Paramètre d'adresse qui impose la langue ; false : ignoré. Par défaut 'lang'. */
  parametreUrl?: string | false;
  /** La langue imposée par l'adresse devient le choix retenu (Écluse, Frontière). */
  retenirUrl?: boolean;
  /** Ordre des sources ; par défaut url, choix, navigateur. */
  ordre?: readonly SourceLangue[];
  /** Locale Intl de chaque langue ('fr' → 'fr-FR') ; par défaut le code de la langue. */
  locales?: { [K in L]?: string };
  /** Page dont l'attribut lang suit la langue ; null : aucune. Par défaut document. */
  document?: Document | null;
  /** Valeur mise dans l'attribut lang : la langue (défaut), sa locale, ou rien (false). */
  attributLang?: 'langue' | 'locale' | false;
}

export interface Langue<L extends string, D extends Dico> {
  readonly langues: readonly L[];
  /** Langue en cours. */
  langue(): L;
  /** Vrai si `x` est une langue du jeu. */
  estLangue(x: unknown): x is L;
  /**
   * Change de langue (retenue si `cle`, sauf `{ retenir: false }`) et prévient les abonnés ; faux si la langue n'existe
   * pas. `retenir: false` : repli passager (Cogito : dictionnaire impossible à charger hors ligne → la référence, sans
   * oublier le choix du joueur).
   */
  choisir(l: L, o?: { retenir?: boolean }): boolean;
  /**
   * Le texte tel quel, avec son type exact (fonction à arguments positionnels, liste…), dans la langue en cours sinon
   * les secours puis la référence : i18n.texte('etapeSur')(n, total).
   */
  texte<K extends keyof D & string>(cle: K): D[K];
  /** Texte traduit : « {nom} » remplacé par vars.nom ; vars.n choisit la forme plurielle. */
  t(cle: keyof D & string, vars?: Vars): string;
  /** Vrai si la clé a un texte dans la langue en cours (sans secours). */
  traduit(cle: keyof D & string): boolean;
  /** Ajoute des textes à une langue (dictionnaire chargé plus tard) ; prévient les abonnés si c'est la langue en cours. */
  ajouter(l: L, textes: Partial<Traduction<D>>): void;
  /** Locale Intl de la langue en cours ('fr-FR'). */
  locale(): string;
  /** Nombre formaté selon la langue (1 234,5 / 1,234.5). */
  nombre(n: number, o?: Intl.NumberFormatOptions): string;
  /** Date formatée selon la langue. */
  date(d: Date, o?: Intl.DateTimeFormatOptions): string;
  /** Appelé à chaque changement de langue ; renvoie de quoi se désabonner. */
  surChangement(f: (l: L) => void): () => void;
}

/** Nom de chaque langue dans sa propre langue (sélecteurs des Réglages). */
export const NOMS_LANGUES: Readonly<Record<string, string>> = {
  fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch', it: 'Italiano', pt: 'Português', 'pt-BR': 'Português (Brasil)',
  nl: 'Nederlands', pl: 'Polski', tr: 'Türkçe', el: 'Ελληνικά', ru: 'Русский', uk: 'Українська', ar: 'العربية',
  ja: '日本語', ko: '한국어', zh: '简体中文', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', id: 'Bahasa Indonesia', vi: 'Tiếng Việt',
};

const primaire = (tag: string) => tag.toLowerCase().split(/[-_]/)[0];

/**
 * Langue du jeu qui correspond à `tag` : même code d'abord ('pt-BR'), sinon chinois traditionnel ou simplifié selon
 * l'écriture ou le pays (zh-TW, zh-HK, zh-MO, -Hant → zh-Hant ; zh-CN, zh-SG, -Hans → zh-Hans), sinon même langue
 * principale ('de-AT' → 'de').
 */
export function correspondance<L extends string>(langues: readonly L[], tag: string | null | undefined): L | null {
  if (!tag || typeof tag !== 'string') return null;
  const bas = tag.toLowerCase().replace(/_/g, '-');
  const exacte = langues.find((l) => l.toLowerCase() === bas);
  if (exacte) return exacte;
  if (primaire(bas) === 'zh') {
    const parties = bas.split('-');
    const ecriture = parties.includes('hant') || ['tw', 'hk', 'mo'].some((x) => parties.includes(x)) ? 'zh-hant'
      : parties.includes('hans') || ['cn', 'sg'].some((x) => parties.includes(x)) ? 'zh-hans' : null;
    const z = ecriture && langues.find((l) => l.toLowerCase() === ecriture);
    if (z) return z;
  }
  const p = primaire(bas);
  return langues.find((l) => primaire(l) === p) ?? null;
}

function languesAppareil(): readonly string[] {
  try {
    const nav = globalThis.navigator;
    if (!nav) return [];
    return nav.languages?.length ? nav.languages : nav.language ? [nav.language] : [];
  } catch {
    return [];
  }
}

function rechercheAdresse(): string {
  try { return String(globalThis.location?.search ?? ''); } catch { return ''; }
}

const remplir = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/** Langue du jeu, choisie au démarrage ; `choisir` la change sans recharger (les abonnés redessinent). */
export function creerLangue<const L extends string, const R extends L, D extends Dico>(o: OptionsLangue<L, R, D>): Langue<L, D> {
  const langues = o.langues;
  const ls = o.stockage ?? store;
  const estLangue = (x: unknown): x is L => typeof x === 'string' && (langues as readonly string[]).includes(x);
  const dicos = new Map<L, Partial<Record<string, Texte | TexteTypé>>>();
  dicos.set(o.reference, o.textes);
  for (const src of [o.traductions, o.partielles] as (Partial<Record<L, Partial<Record<string, Texte | TexteTypé>>>> | undefined)[]) {
    for (const [l, d] of Object.entries(src ?? {}) as [L, Partial<Record<string, Texte | TexteTypé>> | undefined][]) {
      if (d && estLangue(l)) dicos.set(l, { ...dicos.get(l), ...d });
    }
  }

  function detecter(): L {
    for (const s of o.ordre ?? ['url', 'choix', 'navigateur']) {
      if (s === 'url' && o.parametreUrl !== false) {
        let q: string | null = null;
        try { q = new URLSearchParams(o.recherche ?? rechercheAdresse()).get(o.parametreUrl ?? 'lang'); } catch { /* */ }
        const l = correspondance(langues, q);
        if (l) { if (o.retenirUrl && o.cle) ls.set(o.cle, l); return l; }
      } else if (s === 'choix' && o.cle) {
        const l = ls.get(o.cle);
        if (estLangue(l)) return l;
      } else if (s === 'navigateur') {
        for (const tag of o.navigateur ?? languesAppareil()) {
          const l = correspondance(langues, tag);
          if (l) return l;
        }
      }
    }
    return o.parDefaut !== undefined && estLangue(o.parDefaut) ? o.parDefaut : o.reference;
  }

  let actuelle = detecter();
  const abonnes = new Set<(l: L) => void>();
  const locale = () => o.locales?.[actuelle] ?? actuelle;
  const page = o.document === undefined ? (globalThis as { document?: Document }).document : o.document;

  const marquer = () => {
    if (o.attributLang === false) return;
    try { if (page?.documentElement) page.documentElement.lang = o.attributLang === 'locale' ? locale() : actuelle; } catch { /* */ }
  };
  const prevenir = () => { for (const f of [...abonnes]) { try { f(actuelle); } catch { /* un abonné ne casse pas les autres */ } } };
  marquer();

  const chaine = (): L[] => [...new Set<L>([actuelle, ...(o.secours ?? []), o.reference])];

  function pluriel(p: Pluriel, vars?: Vars): string {
    const brut = vars?.n;
    const n = typeof brut === 'number' ? brut : Number.isFinite(Number(brut)) && brut !== '' && brut !== undefined && brut !== null ? Number(brut) : 0;
    if (n === 0 && p.zero !== undefined) return p.zero;
    let forme: Intl.LDMLPluralRule = n === 1 ? 'one' : 'other';
    try { forme = new Intl.PluralRules(locale()).select(n); } catch { /* */ }
    return (forme === 'zero' ? undefined : p[forme]) ?? p.other;
  }

  return {
    langues,
    langue: () => actuelle,
    estLangue,
    choisir(l, opt) {
      if (!estLangue(l)) return false;
      if (o.cle && opt?.retenir !== false) ls.set(o.cle, l);
      if (l === actuelle) return true;
      actuelle = l;
      marquer();
      prevenir();
      return true;
    },
    t(cle, vars) {
      let e: Texte | TexteTypé | undefined;
      for (const l of chaine()) { e = dicos.get(l)?.[cle]; if (e !== undefined) break; }
      if (Array.isArray(e)) return remplir(e.join(' '), vars);
      if (e === undefined) return remplir(cle, vars);
      try {
        if (typeof e === 'function') return (e as (p: Vars) => string)(vars ?? {});
        if (typeof e === 'object' && e) return remplir(pluriel(e as Pluriel, vars), vars);
        return remplir(String(e), vars);
      } catch {
        return cle;
      }
    },
    texte(cle) {
      for (const l of chaine()) { const e = dicos.get(l)?.[cle]; if (e !== undefined) return e as never; }
      return (o.textes as Record<string, unknown>)[cle] as never;
    },
    traduit: (cle) => dicos.get(actuelle)?.[cle] !== undefined,
    ajouter(l, textes) {
      if (!estLangue(l) || !textes) return;
      dicos.set(l, { ...dicos.get(l), ...(textes as Partial<Record<string, Texte | TexteTypé>>) });
      if (l === actuelle) prevenir();
    },
    locale,
    nombre(n, opt) {
      try { return new Intl.NumberFormat(locale(), opt).format(n); } catch { return String(n); }
    },
    date(d, opt) {
      try { return d.toLocaleDateString(locale(), opt); } catch { return d.toISOString().slice(0, 10); }
    },
    surChangement(f) { abonnes.add(f); return () => { abonnes.delete(f); }; },
  };
}
