// Fiche d'identité du jeu (marque.json à la racine du dépôt, repris d'Interligne, Enluminure, Teinte, Tuileau…) : nom
// affiché, description, site, lien de partage, couleur du thème, profil de pub. Changer « nom » suffit à renommer le
// jeu partout : page, manifeste (étape de construction orbite-kit/vite), textes, partage. Les clés de stockage ne
// suivent pas le nom affiché.
//
//   import brut from '../marque.json';
//   import { lireMarque } from 'orbite-kit/marque';
//   export const MARQUE = lireMarque(brut);
import { REGLAGES, type Profil } from './pub/regles.js';

export interface Marque {
  nom: string;
  /** Phrase qui suit le nom (« relie les lettres de la roue… »). */
  description: string;
  /** Hôte du jeu, sans https:// (« interligne.orbitestudio.com ») ; vide si le jeu n'en a pas (Guinguelune, Cartolette, Naguère). */
  site: string;
  /** Adresse donnée dans les partages ; par défaut le site. */
  lienPartage: string;
  /** Couleur du thème (manifeste, barre du navigateur), #rrggbb. */
  couleurTheme?: string;
  profilPub?: Profil;
  /** Champs propres au jeu, gardés tels quels. */
  [champ: string]: unknown;
}

const hote = (s: string) => s.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');

/**
 * Lit marque.json : `nom` obligatoire (sinon erreur au chargement : un jeu sans nom ne doit pas partir), `site` vide permis,
 * `lienPartage` = site par défaut, couleur et profil ignorés s'ils sont mal formés.
 */
export function lireMarque(brut: unknown): Marque {
  const b = (brut && typeof brut === 'object' ? brut : {}) as Record<string, unknown>;
  const nom = typeof b.nom === 'string' ? b.nom.trim() : '';
  const site = typeof b.site === 'string' ? hote(b.site) : '';
  if (!nom) throw new Error('orbite-kit/marque : marque.json demande « nom ».');
  const m: Marque = {
    ...b,
    nom,
    description: typeof b.description === 'string' ? b.description : '',
    site,
    lienPartage: typeof b.lienPartage === 'string' && b.lienPartage.trim() ? hote(b.lienPartage) : site,
  };
  if (typeof b.couleurTheme === 'string' && /^#[0-9a-f]{6}$/i.test(b.couleurTheme)) m.couleurTheme = b.couleurTheme; else delete m.couleurTheme;
  if (typeof b.profilPub === 'string' && Object.prototype.hasOwnProperty.call(REGLAGES, b.profilPub)) m.profilPub = b.profilPub as Profil; else delete m.profilPub;
  return m;
}

/** Première lettre du nom, sans accent (lettrine, icône) : « Écluse » → « E ». */
export const initiale = (nom: string): string =>
  nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().charAt(0).toUpperCase();

/** Adresse complète du site ou du lien de partage (https://…). */
export const adresse = (hoteOuLien: string): string => (hote(hoteOuLien) ? `https://${hote(hoteOuLien)}` : '');
