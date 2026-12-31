// Événements saisonniers (live ops) : calendrier daté en jours de Paris, événements en cours et à venir, bonus,
// vérification du calendrier, dates des fêtes françaises, et calendrier distant (https://<site>/evenements.json) qui
// remplace l'embarqué dès qu'il est valide : on décale ou ajoute un événement sans republier l'application.
//
// Repris des moteurs d'Interligne, Écluse, Enluminure, Mosaïste, Teinte, Tuileau et Palissandre (même format JSON :
// { "version": n, "evenements": [{ "id", "type", "debut", "fin", … }] }). Le contenu (grilles, bassins, fresques,
// décors, récompenses) reste dans le jeu : ici, un événement n'est qu'un id et deux dates, plus ce que le jeu y met.
// L'événement de la semaine de Guinguelune (numéro de jour local) : evenementHebdo.

import { ecartJours } from './hasard.js';

export { ecartJours };

/** Ce que le kit lit d'un événement ; le jeu y ajoute ses champs (thème, décor, récompense, nombre de grilles…). */
export interface EvenementBase {
  id: string;
  /** Premier jour, jour de Paris « AAAA-MM-JJ » (inclus). */
  debut: string;
  /** Dernier jour, jour de Paris « AAAA-MM-JJ » (inclus). */
  fin: string;
  /** Type de l'événement (« serie », « bonus », « defi »…) : deux événements du même type ne se chevauchent pas. */
  type?: string;
  /** Type « bonus » : multiplicateur des pièces gagnées, facteur du prix des aides. */
  bonus?: { pieces?: number; aides?: number };
  /** Une étape de plus chaque jour (calendrier de l'Avent). */
  parJour?: boolean;
}

/** Calendrier : le fichier src/evenements/calendrier.json du jeu, et /evenements.json du site. */
export interface Calendrier<E extends EvenementBase = EvenementBase> {
  version: number;
  evenements: E[];
}

// ———————————————————————————————————————————————— jours
const J = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

/** Jour « AAAA-MM-JJ » décalé de n jours (n négatif : en arrière). */
export const ajouterJours = (s: string, n: number): string => new Date(J(s) + n * 86_400_000).toISOString().slice(0, 10);

/** Jour de Paris d'un instant (ms) : les événements basculent à minuit, heure de Paris, pour tout le monde. */
export function jourParis(ms: number): string {
  const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const v = (t: string) => p.find(x => x.type === t)!.value;
  return `${v('year')}-${v('month')}-${v('day')}`;
}

/** Fin d'un événement : minuit (Paris) à la fin de son dernier jour, en millisecondes (compte à rebours). */
export function finParisMs(fin: string): number {
  // minuit UTC du lendemain, corrigé du décalage de Paris ce jour-là (+1 h l'hiver, +2 h l'été)
  const lendemain = J(ajouterJours(fin, 1));
  const h = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(new Date(lendemain));
  return lendemain - h * 3_600_000;
}

/** Jour simulé lu dans une adresse (« ?date=AAAA-MM-JJ », essais et captures), ou null. Au jeu de le réserver au dev. */
export function dateSimulee(recherche: string): string | null {
  try {
    const d = new URLSearchParams(recherche).get('date');
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

// ———————————————————————————————————————————————— événements d'un jour
/** L'événement est en cours ce jour-là (bornes incluses). */
export const actif = (e: EvenementBase, jour: string): boolean => e.debut <= jour && jour <= e.fin;

/** Événements en cours ce jour-là, dans l'ordre du calendrier (« enCours » des copies). */
export const actifs = <E extends EvenementBase>(c: Calendrier<E>, jour: string): E[] => c.evenements.filter(e => actif(e, jour));

/** Prochain événement à venir (pour annoncer « bientôt »), ou null. */
export function prochain<E extends EvenementBase>(c: Calendrier<E>, jour: string): E | null {
  return [...c.evenements].filter(e => e.debut > jour).sort((a, b) => (a.debut < b.debut ? -1 : 1))[0] ?? null;
}

/** Jours restants, aujourd'hui compris (1 le dernier jour). */
export const joursRestants = (e: EvenementBase, jour: string): number => ecartJours(jour, e.fin) + 1;

/** Durée de l'événement en jours (bornes incluses) : le nombre d'étapes d'un événement « parJour ». */
export const dureeJours = (e: EvenementBase): number => ecartJours(e.debut, e.fin) + 1;

/** Étapes ouvertes ce jour-là sur `total` : toutes, ou une de plus chaque jour si « parJour » (Avent). */
export const ouvertes = (e: EvenementBase, jour: string, total: number): number =>
  e.parJour ? Math.max(0, Math.min(total, ecartJours(e.debut, jour) + 1)) : total;

/** Effets des bonus en cours : produit des multiplicateurs de pièces et des facteurs de prix des aides. */
export function effetsBonus(c: Calendrier, jour: string): { pieces: number; aides: number } {
  let pieces = 1, aides = 1;
  for (const e of actifs(c, jour)) if (e.type === 'bonus') { pieces *= e.bonus?.pieces ?? 1; aides *= e.bonus?.aides ?? 1; }
  return { pieces, aides };
}

/**
 * Événement de la semaine à partir d'un numéro de jour local (jours depuis le 1er janvier 1970, un jeudi) : `duree`
 * jours d'événement puis repos jusqu'à la fin de la `semaine` (Guinguelune : 6 jours sur 7, du jeudi au mardi).
 * `fin` est le premier jour de repos. Null un jour de repos.
 */
export function evenementHebdo(jour: number, o: { semaine?: number; duree?: number } = {}): { id: number; debut: number; fin: number } | null {
  const semaine = o.semaine ?? 7, duree = o.duree ?? 6;
  const id = Math.floor(jour / semaine), debut = id * semaine;
  return jour - debut >= duree ? null : { id, debut, fin: debut + duree };
}

// ———————————————————————————————————————————————— vérification du calendrier
/**
 * Paires d'événements qui se chevauchent alors qu'ils ne le devraient pas : par défaut, même type aux mêmes dates
 * (deux séries, deux bonus…). Les types différents peuvent se chevaucher (un bonus pendant une série).
 */
export function chevauchements<E extends EvenementBase>(c: Calendrier<E>, genant: (a: E, b: E) => boolean = (a, b) => a.type === b.type): [string, string][] {
  const r: [string, string][] = [];
  const ev = c.evenements;
  for (let i = 0; i < ev.length; i++) {
    for (let k = i + 1; k < ev.length; k++) {
      const a = ev[i]!, b = ev[k]!;
      if (genant(a, b) && a.debut <= b.fin && b.debut <= a.fin) r.push([a.id, b.id]);
    }
  }
  return r;
}

/** Règles propres au jeu pour verifierCalendrier. */
export interface OptionsVerification<E extends EvenementBase> {
  /** Types connus (sinon : « type inconnu ») ; absent, le type n'est pas vérifié. */
  types?: readonly string[];
  /** Problèmes d'un événement selon le jeu (décor, nombre de grilles, fresque connue…). */
  verifier?: (e: E) => string[];
  /** Chevauchement gênant (voir chevauchements) ; false : aucun contrôle. */
  genant?: ((a: E, b: E) => boolean) | false;
}

/**
 * Problèmes de structure d'un calendrier (vide si tout va bien) : lisible, identifiants uniques, dates valides, types
 * connus, règles du jeu, chevauchements. Sert aussi à valider le calendrier distant avant de l'utiliser.
 */
export function verifierCalendrier<E extends EvenementBase = EvenementBase>(c: unknown, o: OptionsVerification<E> = {}): string[] {
  const o2 = c as Calendrier<E> | null;
  if (!o2 || typeof o2 !== 'object' || !Array.isArray(o2.evenements)) return ['calendrier illisible'];
  const pb: string[] = [];
  const ids = new Set<string>();
  const date = /^\d{4}-\d{2}-\d{2}$/;
  for (const e of o2.evenements as (E | null)[]) {
    if (!e || typeof e !== 'object') { pb.push('événement illisible'); continue; }
    if (!e.id || typeof e.id !== 'string' || ids.has(e.id)) pb.push(`identifiant manquant ou en double : ${e.id}`);
    ids.add(e.id);
    if (o.types && !o.types.includes(e.type as string)) pb.push(`${e.id} : type inconnu`);
    if (!date.test(e.debut) || !date.test(e.fin) || e.fin < e.debut) pb.push(`${e.id} : dates invalides`);
    if (o.verifier) {
      try { pb.push(...o.verifier(e)); } catch { pb.push(`${e.id} : illisible`); }
    }
  }
  if (o.genant !== false) {
    const lisibles = (o2.evenements as (E | null)[]).filter((e): e is E => !!e && typeof e === 'object' && date.test(e.debut) && date.test(e.fin));
    for (const [a, b] of chevauchements({ version: o2.version, evenements: lisibles }, o.genant)) pb.push(`chevauchement gênant : ${a} et ${b}`);
  }
  return pb;
}

// ———————————————————————————————————————————————— dates des fêtes (préparer et vérifier le calendrier)
const z2 = (n: number) => String(n).padStart(2, '0');

/** Dimanche de Pâques (calendrier grégorien, algorithme de Meeus/Jones/Butcher). */
export function paques(annee: number): string {
  const a = annee % 19, b = Math.floor(annee / 100), c = annee % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
  return `${annee}-${z2(mois)}-${z2(jour)}`;
}

/** n-ième jour de semaine (0 = dimanche) d'un mois (1 à 12) ; n = -1 : le dernier. */
export function nieme(annee: number, mois: number, jourSemaine: number, n: number): string {
  const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
  const jours = Array.from({ length: dernier }, (_, i) => i + 1).filter(d => new Date(Date.UTC(annee, mois - 1, d)).getUTCDay() === jourSemaine);
  return `${annee}-${z2(mois)}-${z2((n === -1 ? jours[jours.length - 1] : jours[n - 1])!)}`;
}

/** Fête des mères en France : dernier dimanche de mai, ou premier dimanche de juin si c'est la Pentecôte. */
export function feteDesMeres(annee: number): string {
  const d = nieme(annee, 5, 0, -1);
  return d === ajouterJours(paques(annee), 49) ? nieme(annee, 6, 0, 1) : d;
}

/** Fête des pères en France : troisième dimanche de juin. */
export const feteDesPeres = (annee: number): string => nieme(annee, 6, 0, 3);

/** Fêtes mobiles françaises d'une année (lundi de Pâques, Ascension, Pentecôte, mardi gras…). */
export function fetesMobiles(annee: number): Record<'mardiGras' | 'paques' | 'lundiPaques' | 'ascension' | 'pentecote' | 'feteDesMeres' | 'feteDesPeres', string> {
  const p = paques(annee);
  return {
    mardiGras: ajouterJours(p, -47), paques: p, lundiPaques: ajouterJours(p, 1), ascension: ajouterJours(p, 39),
    pentecote: ajouterJours(p, 49), feteDesMeres: feteDesMeres(annee), feteDesPeres: feteDesPeres(annee),
  };
}

// ———————————————————————————————————————————————— calendrier vivant (embarqué, puis distant)
/** Adresse du calendrier distant : relative sur le site lui-même (ou en local), absolue ailleurs (appli, portails). */
export const urlEvenements = (site: string, hote = ''): string =>
  hote === site || hote === 'localhost' ? '/evenements.json' : `https://${site}/evenements.json`;

/** Ce qu'il faut de fetch (le vrai, ou un faux en test). */
export type FetchEvenements = (url: string, init?: { cache?: RequestCache; signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface OptionsEvenements<E extends EvenementBase> {
  /** Calendrier embarqué (src/evenements/calendrier.json) : utilisé tant que le distant n'a pas été validé. */
  integre: Calendrier<E>;
  /** Calendrier distant (voir urlEvenements) ; absent, charger() ne fait rien. */
  url?: string;
  /** fetch ; par défaut celui du navigateur. */
  fetch?: FetchEvenements;
  /**
   * Validation du distant (liste de problèmes, vide si bon). Par défaut verifierCalendrier sans règle du jeu : seule la
   * structure est vérifiée. À donner dès que le jeu lit ses propres champs (décor, grilles, types connus…), sinon un
   * evenements.json incomplet serait accepté : `(c) => verifierCalendrier(c, { types, verifier })`.
   */
  valider?: (c: unknown) => string[];
  /** Horloge (ms) ; par défaut Date.now. */
  maintenant?: () => number;
  /** Jour de référence ; par défaut jourParis(maintenant()). Pour un jour simulé : () => dateSimulee(…) ?? jourParis(…). */
  jour?: () => string;
  /** Délai du téléchargement (ms), 4000 par défaut. */
  delai?: number;
}

export interface Evenements<E extends EvenementBase> {
  /** Calendrier courant (distant validé, sinon embarqué). */
  calendrier(): Calendrier<E>;
  /** Jour de référence (Paris, sauf jour injecté). */
  jour(): string;
  /** Événements en cours (aujourd'hui par défaut). */
  actifs(jour?: string): E[];
  /** Prochain événement à venir, ou null. */
  prochain(jour?: string): E | null;
  /** Effets des bonus en cours. */
  effetsBonus(jour?: string): { pieces: number; aides: number };
  /** Télécharge et valide le distant ; vrai s'il remplace le calendrier. Ne lève jamais (hors ligne : l'embarqué reste). */
  charger(): Promise<boolean>;
  /** Appelé quand le calendrier change ; renvoie la fonction qui désabonne. */
  surChangement(f: (c: Calendrier<E>) => void): () => void;
}

/** Calendrier d'un jeu : l'embarqué d'abord, remplacé par le distant s'il est valide et d'une version au moins égale. */
export function creerEvenements<E extends EvenementBase>(o: OptionsEvenements<E>): Evenements<E> {
  let cal = o.integre;
  const abonnes = new Set<(c: Calendrier<E>) => void>();
  const maintenant = o.maintenant ?? (() => Date.now());
  const jour = o.jour ?? (() => jourParis(maintenant()));
  const valider = o.valider ?? ((c: unknown) => verifierCalendrier(c));
  return {
    calendrier: () => cal,
    jour,
    actifs: (j = jour()) => actifs(cal, j),
    prochain: (j = jour()) => prochain(cal, j),
    effetsBonus: (j = jour()) => effetsBonus(cal, j),
    async charger() {
      const f = o.fetch ?? (typeof fetch === 'function' ? (fetch as unknown as FetchEvenements) : null);
      if (!o.url || !f) return false;
      let minuterie: ReturnType<typeof setTimeout> | undefined;
      try {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (ctrl) minuterie = setTimeout(() => ctrl.abort(), o.delai ?? 4000);
        const rep = await f(o.url, ctrl ? { cache: 'no-cache', signal: ctrl.signal } : { cache: 'no-cache' });
        if (!rep.ok) return false;
        const c = (await rep.json()) as Calendrier<E>;
        if (valider(c).length > 0 || !(typeof c.version === 'number' && c.version >= o.integre.version)) return false;
        const change = JSON.stringify(c) !== JSON.stringify(cal);
        cal = c;
        if (change) for (const a of [...abonnes]) { try { a(cal); } catch { /* un abonné fautif n'arrête pas les autres */ } }
        return true;
      } catch {
        return false; // hors connexion, délai dépassé, ou JSON illisible : l'embarqué reste
      } finally {
        if (minuterie !== undefined) clearTimeout(minuterie);
      }
    },
    surChangement(f) {
      abonnes.add(f);
      return () => { abonnes.delete(f); };
    },
  };
}
