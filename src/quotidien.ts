// Rendez-vous quotidiens : cadeau de connexion sur 7 jours, objectifs du jour, défi du jour et série de jours joués.
// Tout est fait de petits objets JSON que le jeu range dans sa propre sauvegarde (et qui suivent donc la sauvegarde
// en ligne) et de fonctions pures qui rendent un nouvel état. Les jours sont des clés « AAAA-MM-JJ » : jour local
// (jourLocal) par défaut, comme les copies ; jourParis (evenements.ts) pour un jeu qui bascule à l'heure de Paris.
//
// Repris d'Interligne, Écluse, Enluminure, Mosaïste, Teinte, Tuileau et Palissandre (formats d'état identiques), avec
// de quoi relire l'état de Guinguelune (cadeau typé, jours numérotés), de Frontière (streak) et de Baragouin (série à
// jokers) : voir connexionDepuisCompteur, connexionDepuisNumero, serieDepuisBaragouin.

import { copieMelangee, ecartJours, graineDe, hasard, jourLocal } from './hasard.js';

const estJour = (j: unknown): j is string => typeof j === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j);
const lendemain = (a: string, b: string) => ecartJours(a, b) === 1;
const veille = (j: string) => new Date(Date.UTC(+j.slice(0, 4), +j.slice(5, 7) - 1, +j.slice(8, 10)) - 86_400_000).toISOString().slice(0, 10);

/** Jour « AAAA-MM-JJ » d'un numéro de jour (jours depuis le 1er janvier 1970, comme le jourLocal de Guinguelune). */
export const jourDeNumero = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10);

/** Numéro de jour d'un jour « AAAA-MM-JJ » (inverse de jourDeNumero). */
export const numeroDeJour = (j: string): number => ecartJours('1970-01-01', j);

// ———————————————————————————————————————————————— cadeau de connexion
/** Pièces offertes du 1er au 7e jour d'affilée (le 7e : un coffret) ; ensuite, le cycle recommence. */
export const CADEAUX = [20, 30, 40, 50, 60, 80, 150] as const;

/** État du cadeau (champ « connexion » des sauvegardes). `rang` : 0 à 6, le cadeau du jour ; `reclame` : pris aujourd'hui. */
export interface EtatConnexion { dernierJour: string | null; rang: number; reclame: boolean }

/** État d'un nouveau joueur. */
export const connexionNeuve = (): EtatConnexion => ({ dernierJour: null, rang: 0, reclame: false });

/**
 * Met l'état à jour pour aujourd'hui : un cran de plus si le joueur est venu hier et a pris son cadeau, sinon retour au
 * jour 1 ; après le dernier cadeau, le cycle recommence. `longueur` : nombre de cadeaux du cycle (7).
 */
export function connexionDuJour(e: EtatConnexion, aujourdhui: string = jourLocal(), longueur: number = CADEAUX.length): EtatConnexion {
  if (e.dernierJour === aujourdhui) return e;
  // horloge reculée (jour antérieur au dernier) : rien ne change, pas de cadeau de plus (Guinguelune)
  if (e.dernierJour !== null && aujourdhui < e.dernierJour) return e;
  const suite = e.dernierJour !== null && lendemain(e.dernierJour, aujourdhui) && e.reclame;
  return { dernierJour: aujourdhui, rang: suite ? (e.rang + 1) % Math.max(1, longueur) : 0, reclame: false };
}

/** Le cadeau ne s'affiche qu'à partir de la 2e session (la première va droit au jeu), et tant qu'il n'est pas pris. */
export const cadeauVisible = (sessions: number, e: EtatConnexion): boolean => sessions >= 2 && !e.reclame;

/** Cadeau du jour : état à jour, rang, cadeau (nombre de pièces ou objet typé du jeu) et s'il reste à prendre. */
export function cadeauDuJour<R = number>(e: EtatConnexion, cadeaux: readonly R[] = CADEAUX as unknown as readonly R[], aujourdhui: string = jourLocal()): { etat: EtatConnexion; rang: number; cadeau: R; dispo: boolean } {
  const n = Math.max(1, cadeaux.length);
  const etat = connexionDuJour(e, aujourdhui, n);
  const rang = ((etat.rang % n) + n) % n;
  return { etat, rang, cadeau: cadeaux[rang]!, dispo: !etat.reclame };
}

/** Prend le cadeau du jour : nouvel état (reclame) et cadeau à verser par le jeu ; null s'il est déjà pris. */
export function reclamerCadeau<R = number>(e: EtatConnexion, cadeaux: readonly R[] = CADEAUX as unknown as readonly R[], aujourdhui: string = jourLocal()): { etat: EtatConnexion; rang: number; cadeau: R } | null {
  const c = cadeauDuJour(e, cadeaux, aujourdhui);
  if (!c.dispo) return null;
  return { etat: { ...c.etat, rang: c.rang, reclame: true }, rang: c.rang, cadeau: c.cadeau };
}

/** Relit un état sauvegardé (ancien, abîmé ou absent) : ce qui est illisible repart de zéro. */
export function lireConnexion(x: unknown): EtatConnexion {
  const v = x as Partial<EtatConnexion> | null;
  if (!v || typeof v !== 'object') return connexionNeuve();
  return {
    dernierJour: estJour(v.dernierJour) ? v.dernierJour : null,
    rang: Number.isInteger(v.rang) && (v.rang as number) >= 0 ? (v.rang as number) : 0,
    reclame: v.reclame === true,
  };
}

/**
 * État de Frontière (`save.streak = { last, count }` : dernier jour réclamé, total de jours d'affilée) en EtatConnexion,
 * pour garder la série. Le jour 1..7 affiché vaut rang + 1. Frontière compte en jours de Paris : lui passer jourParis.
 */
export function connexionDepuisCompteur(s: { last?: string; count?: number } | null | undefined, longueur: number = CADEAUX.length): EtatConnexion {
  // déjà converti (rappelé à chaque chargement) : rendu tel quel
  if (s && typeof s === 'object' && 'dernierJour' in s) return lireConnexion(s);
  if (!s || !estJour(s.last) || !(Number(s.count) >= 1)) return connexionNeuve();
  return { dernierJour: s.last, rang: (Math.floor(Number(s.count)) - 1) % longueur, reclame: true };
}

/**
 * État de Guinguelune (`cadeau = { jour, serie }` : numéro du dernier jour réclamé, rang + 1) en EtatConnexion.
 * Ses cadeaux typés ({ quoi, n }) se passent tels quels à cadeauDuJour / reclamerCadeau.
 */
export function connexionDepuisNumero(s: { jour?: number; serie?: number } | null | undefined, longueur: number = CADEAUX.length): EtatConnexion {
  if (s && typeof s === 'object' && 'dernierJour' in s) return lireConnexion(s);
  if (!s || !Number.isInteger(s.jour) || (s.jour as number) < 0 || !(Number(s.serie) >= 1)) return connexionNeuve();
  return { dernierJour: jourDeNumero(s.jour as number), rang: (Math.floor(Number(s.serie)) - 1) % longueur, reclame: true };
}

// ———————————————————————————————————————————————— objectifs du jour
/** Un objectif : un compteur du jeu (`type`), le nombre à atteindre et ce qu'il rapporte (pièces, ou objet typé). */
export interface Objectif<T extends string = string, G = number> { type: T; cible: number; gain: G }

/** État des objectifs (champ « objectifs » des sauvegardes) : compteurs du jour et objectifs déjà payés. */
export interface EtatObjectifs<T extends string = string> { jour: string | null; progres: Partial<Record<T, number>>; reclames: T[] }

/** État vide. */
export const objectifsNeufs = <T extends string = string>(): EtatObjectifs<T> => ({ jour: null, progres: {}, reclames: [] });

/**
 * Les `nombre` objectifs du jour (3), tirés de la date : les mêmes pour tout le monde, stables dans la journée. Le
 * catalogue, déjà filtré par le jeu (objectif pas encore débloqué…), garde son ordre : même tirage que les copies.
 */
export function objectifsDuJour<O>(catalogue: readonly O[], jour: string = jourLocal(), nombre = 3, graine = 'objectifs'): O[] {
  return copieMelangee(hasard(graineDe(`${graine}:${jour}`)), catalogue).slice(0, nombre);
}

/** Repart de zéro chaque jour. */
export const objectifsAJour = <T extends string>(e: EtatObjectifs<T>, jour: string = jourLocal()): EtatObjectifs<T> =>
  (e.jour === jour ? e : { jour, progres: {}, reclames: [] });

/** Ajoute aux compteurs du jour (le jeu traduit ses faits : `{ grilles: 1, sansAide: 1 }`). */
export function compter<T extends string>(e: EtatObjectifs<T>, plus: Partial<Record<T, number>>): EtatObjectifs<T> {
  const progres: Partial<Record<T, number>> = { ...e.progres };
  for (const t of Object.keys(plus) as T[]) {
    const n = plus[t];
    if (typeof n === 'number' && Number.isFinite(n)) progres[t] = (progres[t] ?? 0) + n;
  }
  return { ...e, progres };
}

/** L'objectif est atteint. */
export const atteint = <T extends string>(e: EtatObjectifs<T>, o: Objectif<T, unknown>): boolean => (e.progres[o.type] ?? 0) >= o.cible;

/** Avancée affichée (bornée à la cible). */
export const avancee = <T extends string>(e: EtatObjectifs<T>, o: Objectif<T, unknown>): number => Math.min(o.cible, e.progres[o.type] ?? 0);

/** Paie un objectif atteint : nouvel état, ou null s'il n'est pas atteint ou déjà payé. */
export function reclamerObjectif<T extends string>(e: EtatObjectifs<T>, o: Objectif<T, unknown>): EtatObjectifs<T> | null {
  if (!atteint(e, o) || e.reclames.includes(o.type)) return null;
  return { ...e, reclames: [...e.reclames, o.type] };
}

/**
 * Missions de Guinguelune (`{ jour: n, faits, pris }`) en EtatObjectifs : jour → jourDeNumero, faits → progres,
 * pris → reclames. Ses missions sont fixes : catalogue entier, sans objectifsDuJour.
 */
export function objectifsDepuisMissions<T extends string>(m: { jour?: number; faits?: Partial<Record<T, number>>; pris?: T[] } | null | undefined): EtatObjectifs<T> {
  if (!m || !Number.isInteger(m.jour) || (m.jour as number) < 0) return objectifsNeufs<T>();
  return { jour: jourDeNumero(m.jour as number), progres: { ...(m.faits ?? {}) }, reclames: Array.isArray(m.pris) ? [...m.pris] : [] };
}

// ———————————————————————————————————————————————— défi du jour
/** Numéro du défi : 1 le jour `premier`, puis un par jour (jamais moins de 1). */
export const numeroDefi = (jour: string, premier: string): number => Math.max(1, ecartJours(premier, jour) + 1);

/** Générateur du défi d'un jour (graine « defi:AAAA-MM-JJ », comme les copies) : le même pour tout le monde. */
export const hasardDefi = (jour: string = jourLocal(), prefixe = 'defi') => hasard(graineDe(`${prefixe}:${jour}`));

/** État du défi (champ « defi » des sauvegardes) : dernier jour réussi, série, meilleur score par jour. */
export interface EtatDefi { dernier: string | null; serie: number; meilleurs: Record<string, number> }

/** État vide. */
export const defiNeuf = (): EtatDefi => ({ dernier: null, serie: 0, meilleurs: {} });

/**
 * Défi réussi ce jour-là avec `score` (temps, coups…) : meilleur score gardé (`mieux` : 'min' par défaut, 'max' pour
 * des points), et la série continue si le dernier défi réussi était la veille.
 */
export function defiReussi(e: EtatDefi, jour: string, score: number, mieux: 'min' | 'max' = 'min'): EtatDefi {
  const avant = e.meilleurs[jour];
  const garde = avant === undefined ? score : mieux === 'min' ? Math.min(score, avant) : Math.max(score, avant);
  const meilleurs = { ...e.meilleurs, [jour]: garde };
  if (e.dernier === jour) return { ...e, meilleurs };
  const serie = e.dernier && lendemain(e.dernier, jour) ? e.serie + 1 : 1;
  return { dernier: jour, serie, meilleurs };
}

/** Série affichée : elle tient tant que le dernier défi réussi date d'aujourd'hui ou d'hier. */
export const serieDefi = (e: EtatDefi, jour: string = jourLocal()): number =>
  (e.dernier && (e.dernier === jour || lendemain(e.dernier, jour)) ? e.serie : 0);

/** Série tirée d'une table des jours réussis (Écluse) : le défi d'aujourd'hui pas encore fait ne la casse pas. */
export function serieDepuisJours(faits: Record<string, unknown>, jour: string = jourLocal()): number {
  let j = faits[jour] ? jour : veille(jour);
  let n = 0;
  while (faits[j]) { n++; j = veille(j); }
  return n;
}

// ———————————————————————————————————————————————— série de jours joués
/**
 * Série de jours joués (Palissandre) ; `jokers` (Baragouin) : jours manqués que la série peut absorber, `proteges`
 * les jours ainsi sauvés. Sans champ `jokers`, un jour manqué remet la série à 1.
 */
export interface EtatSerie { dernierJour: string | null; longueur: number; record: number; jokers?: number; proteges?: string[] }

/** Série vide ; `jokers` : jokers offerts au départ (Baragouin : 1), absent pour une série sans joker. */
export const serieNeuve = (jokers?: number): EtatSerie =>
  (jokers === undefined ? { dernierJour: null, longueur: 0, record: 0 } : { dernierJour: null, longueur: 0, record: 0, jokers, proteges: [] });

const manques = (e: EtatSerie, jour: string) => (e.dernierJour ? Math.max(0, ecartJours(e.dernierJour, jour) - 1) : 0);

/**
 * Le joueur a joué ce jour-là. Un jour déjà compté, ou antérieur (horloge reculée), ne change rien. Avec jokers : les
 * jours manqués sont couverts s'il en reste assez, et un joker est gagné toutes les 7 journées (au plus `jokersMax`).
 */
export function serieJouee(e: EtatSerie, jour: string = jourLocal(), o: { jokersMax?: number } = {}): EtatSerie {
  if (e.dernierJour && e.dernierJour >= jour) return e;
  const rates = manques(e, jour);
  const jokers = e.jokers ?? 0;
  const sauve = e.longueur > 0 && rates <= jokers;
  const longueur = sauve ? e.longueur + 1 : 1;
  const r: EtatSerie = { dernierJour: jour, longueur, record: Math.max(e.record, longueur) };
  if (e.jokers === undefined) return r;
  const utilises = sauve ? rates : 0;
  const reste = jokers - utilises;
  const gagne = longueur % 7 === 0 && reste < (o.jokersMax ?? 2);
  const proteges = [...(e.proteges ?? []), ...Array.from({ length: utilises }, (_, i) => {
    const d = new Date(Date.UTC(+e.dernierJour!.slice(0, 4), +e.dernierJour!.slice(5, 7) - 1, +e.dernierJour!.slice(8, 10) + i + 1));
    return d.toISOString().slice(0, 10);
  })].slice(-60);
  return { ...r, jokers: reste + (gagne ? 1 : 0), proteges };
}

/** La série vue ce jour-là : 0 si elle est perdue (même si personne n'a rejoué), fait aujourd'hui, jokers en jeu. */
export function serieAu(e: EtatSerie, jour: string = jourLocal()): { longueur: number; faitAujourdhui: boolean; jokersEnJeu: number } {
  const rates = manques(e, jour);
  const vivante = e.longueur > 0 && rates <= (e.jokers ?? 0);
  return { longueur: vivante ? e.longueur : 0, faitAujourdhui: e.dernierJour !== null && e.dernierJour >= jour, jokersEnJeu: vivante ? rates : 0 };
}

/** Longueur affichée de la série ce jour-là. */
export const serieActuelle = (e: EtatSerie, jour: string = jourLocal()): number => serieAu(e, jour).longueur;

/** Série de Baragouin (`{ longueur, dernier, record, jokers, proteges }`) en EtatSerie (dernier → dernierJour). */
export function serieDepuisBaragouin(s: { longueur?: number; dernier?: string | null; dernierJour?: string | null; record?: number; jokers?: number; proteges?: string[] } | null | undefined): EtatSerie {
  if (!s || typeof s !== 'object') return serieNeuve(1);
  // ancien champ `dernier`, ou déjà converti (`dernierJour`) : rappelable à chaque chargement
  const dernier = s.dernier ?? s.dernierJour;
  return {
    dernierJour: estJour(dernier) ? dernier : null,
    longueur: Number.isInteger(s.longueur) ? (s.longueur as number) : 0,
    record: Number.isInteger(s.record) ? (s.record as number) : 0,
    jokers: Number.isInteger(s.jokers) ? (s.jokers as number) : 0,
    proteges: Array.isArray(s.proteges) ? s.proteges.filter(estJour) : [],
  };
}

// ———————————————————————————————————————————————— rendez-vous d'un jeu
/** Réglages d'un jeu : ses cadeaux, son catalogue d'objectifs, son jour. */
export interface OptionsQuotidien<R, O> {
  /** Cadeaux du cycle (CADEAUX par défaut : pièces) ; objets typés acceptés. */
  cadeaux?: readonly R[];
  /** Catalogue des objectifs (peut dépendre du joueur : fonction appelée à chaque tirage). */
  catalogue?: readonly O[] | (() => readonly O[]);
  /** Objectifs par jour (3). */
  nombre?: number;
  /** Horloge (ms), Date.now par défaut. */
  maintenant?: () => number;
  /** Jour de référence ; par défaut le jour local de maintenant() (jourParis pour un jeu à l'heure de Paris). */
  jour?: (ms: number) => string;
}

/** Les fonctions ci-dessus liées aux réglages et au jour du jeu. */
export function creerQuotidien<R = number, O = Objectif>(o: OptionsQuotidien<R, O> = {}) {
  const cadeaux = o.cadeaux ?? (CADEAUX as unknown as readonly R[]);
  const maintenant = o.maintenant ?? (() => Date.now());
  const jour = () => (o.jour ?? ((ms: number) => jourLocal(new Date(ms))))(maintenant());
  const catalogue = () => (typeof o.catalogue === 'function' ? o.catalogue() : o.catalogue ?? []);
  return {
    /** Jour de référence. */
    jour,
    /** Cadeau du jour. */
    cadeau: (e: EtatConnexion) => cadeauDuJour(e, cadeaux, jour()),
    /** Prend le cadeau du jour (null si déjà pris). */
    reclamerCadeau: (e: EtatConnexion) => reclamerCadeau(e, cadeaux, jour()),
    /** Objectifs du jour. */
    objectifs: () => objectifsDuJour(catalogue(), jour(), o.nombre ?? 3),
    /** État des objectifs remis au jour. */
    objectifsAJour: <T extends string>(e: EtatObjectifs<T>) => objectifsAJour(e, jour()),
    /** Défi réussi aujourd'hui. */
    defiReussi: (e: EtatDefi, score: number, mieux: 'min' | 'max' = 'min') => defiReussi(e, jour(), score, mieux),
    /** Série du défi affichée aujourd'hui. */
    serieDefi: (e: EtatDefi) => serieDefi(e, jour()),
    /** Jour joué. */
    serieJouee: (e: EtatSerie, jokersMax?: number) => serieJouee(e, jour(), jokersMax === undefined ? {} : { jokersMax }),
  };
}
