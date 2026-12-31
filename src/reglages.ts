// Réglages du joueur (sons, musique, vibrations, thème, volume…) : valeurs typées avec leur défaut, gardées ensemble
// sous une clé du jeu (« tuileau.reglages »). Une valeur inconnue ou invalide (ancienne version, stockage abîmé) est
// ignorée : le défaut la remplace. Le jeu applique lui-même les réglages (audio, classes CSS) dans surChangement.
import { store, type Stockage } from './stockage.js';

/** Dit si une valeur lue convient. */
export type Validateur = (v: unknown) => boolean;

/** Une des valeurs données : parmi('dark', 'light'). */
export const parmi = (...valeurs: readonly unknown[]): Validateur => (v) => valeurs.includes(v);
/** Nombre fini entre min et max compris : entre(0, 1). */
export const entre = (min: number, max: number): Validateur => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Validation par défaut : même type que le défaut (objet simple pour un objet, tableau pour un tableau). */
const memeType = (defaut: unknown): Validateur => (v) => {
  if (Array.isArray(defaut)) return Array.isArray(v);
  if (defaut === null) return v === null;
  if (typeof defaut === 'number') return typeof v === 'number' && Number.isFinite(v);
  if (typeof defaut === 'object') return typeof v === 'object' && v !== null && !Array.isArray(v);
  return typeof v === typeof defaut;
};

export interface OptionsReglages<R extends Record<string, unknown>> {
  /** Clé du jeu (« cogito.settings.v1 »), JSON d'un objet. */
  cle: string;
  /** Tous les réglages et leur valeur par défaut (calculée par le jeu : animations réduites du système…). */
  defauts: R;
  /** Validation propre à un réglage ; sinon, même type que le défaut. */
  valider?: { [K in keyof R]?: Validateur };
  stockage?: Stockage;
  /**
   * Lire et écrire dans un état du jeu plutôt que sous `cle` (clés déjà en place, une clé par réglage…). `lire` rend
   * l'objet brut (validé ici), `ecrire` reçoit tous les réglages.
   */
  etatJeu?: { lire(): unknown; ecrire(r: R): void };
}

export interface Reglages<R extends Record<string, unknown>> {
  /** Tous les réglages (copie). */
  lire(): R;
  /** Un réglage. */
  valeur<K extends keyof R>(k: K): R[K];
  /** Change un réglage, ou plusieurs ({ sons: false }). Une valeur invalide est ignorée. Rend vrai si quelque chose a changé. */
  ecrire<K extends keyof R>(k: K, v: R[K]): boolean;
  ecrire(partiel: Partial<R>): boolean;
  /** Prévient après chaque changement (réglages et clés changées). Rend le désabonnement. */
  surChangement(f: (r: R, cles: (keyof R)[]) => void): () => void;
  /** Remet un réglage, ou tous, à leur défaut. */
  reinitialiser(k?: keyof R): void;
  /** Relit le stockage (autre onglet, restauration d'une sauvegarde). */
  recharger(): R;
}

/** Réglages gardés en mémoire après la première lecture ; si le stockage refuse, ils valent pour la session. */
export function creerReglages<R extends Record<string, unknown>>(o: OptionsReglages<R>): Reglages<R> {
  const ls = o.stockage ?? store;
  const cles = Object.keys(o.defauts) as (keyof R)[];
  const valide = (k: keyof R, v: unknown) => {
    try { return (o.valider?.[k] ?? memeType(o.defauts[k]))(v); } catch { return false; }
  };
  const copie = (v: unknown): unknown => {
    try { return v !== null && typeof v === 'object' ? structuredClone(v) : v; } catch { return v; }
  };
  const neufs = (): R => Object.fromEntries(cles.map((k) => [k, copie(o.defauts[k])])) as R;

  const lireBrut = (): unknown => {
    if (!o.etatJeu) return ls.json<unknown>(o.cle, {});
    try { return o.etatJeu.lire(); } catch { return {}; }
  };
  const charger = (): R => {
    const r = neufs();
    const b = lireBrut();
    if (b && typeof b === 'object' && !Array.isArray(b)) {
      for (const k of cles) {
        const v = (b as Record<keyof R, unknown>)[k];
        if (v !== undefined && valide(k, v)) r[k] = v as R[keyof R];
      }
    }
    return r;
  };
  let courant: R | null = null;
  const etat = () => (courant ??= charger());
  const abonnes = new Set<(r: R, c: (keyof R)[]) => void>();

  const sauver = (changees: (keyof R)[]) => {
    if (!changees.length) return;
    const r = etat();
    if (o.etatJeu) { try { o.etatJeu.ecrire({ ...r }); } catch { /* */ } }
    else {
      // les clés d'une autre version du jeu (plus récente, après un retour en arrière) sont gardées telles quelles
      const b = ls.json<unknown>(o.cle, {});
      const autres = b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
      ls.ecrireJson(o.cle, { ...autres, ...r });
    }
    for (const f of abonnes) { try { f({ ...r }, changees); } catch { /* */ } }
  };
  const poser = (partiel: Partial<R>): boolean => {
    const r = etat();
    const changees: (keyof R)[] = [];
    for (const k of cles) {
      if (!(k in partiel)) continue;
      const v = partiel[k];
      if (!valide(k, v)) continue;
      if (JSON.stringify(r[k]) === JSON.stringify(v)) continue;
      r[k] = copie(v) as R[keyof R];
      changees.push(k);
    }
    sauver(changees);
    return changees.length > 0;
  };

  return {
    lire: () => ({ ...etat() }),
    valeur: (k) => etat()[k],
    ecrire(k: keyof R | Partial<R>, v?: unknown) {
      if (typeof k === 'object' && k !== null) return poser(k);
      return poser({ [k]: v } as Partial<R>);
    },
    surChangement(f) { abonnes.add(f); return () => { abonnes.delete(f); }; },
    reinitialiser(k) {
      const d = neufs();
      poser(k === undefined ? d : ({ [k]: d[k] } as Partial<R>));
    },
    recharger() { courant = charger(); return { ...courant }; },
  } as Reglages<R>;
}
