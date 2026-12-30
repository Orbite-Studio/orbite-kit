// Version complète achetée sur orbitestudio.com (site seulement, jamais dans l'app Android).
// Le parent relie cet appareil à son compte Orbite depuis l'Espace parent ; le serveur du jeu vérifie ensuite
// auprès d'orbitestudio.com que le compte a bien acheté « plume:complet » (server/orbite.mjs).
// Ce qui reste sur l'appareil : l'identifiant du compte Orbite, l'e-mail masqué (k***@gmail.com) et un identifiant
// d'appareil tiré au hasard. Rien sur l'enfant.
//
// Le lien lui-même (aller-retour, droits, déliaison) vient d'orbite-kit/compte ; ici, ce qu'il débloque et les textes.
import { creerCompte, type LienOrbite } from 'orbite-kit/compte';
import { store } from 'orbite-kit/stockage';
import { debloquer, edition, retirerAchatOrbite } from './edition';

export type { LienOrbite };

export const ORBITE = 'https://orbitestudio.com';
export const LIEN_BOUTIQUE = `${ORBITE}/boutique/?produit=${encodeURIComponent('plume:complet')}`;

/** Le compte Orbite de cet appareil (aussi utilisé par la sauvegarde en ligne, nuage.ts). */
export const compte = creerCompte({
  jeu: 'plume',
  cles: { lien: 'plume-et-pixel:orbite', appareil: 'plume-et-pixel:appareil', etat: 'plume-et-pixel:orbite-etat' },
  prefixeAppareil: 'pp-',
  orbite: ORBITE,
});

/** Identifiant de cet appareil auprès d'orbitestudio.com (une « partie » : 3 au plus par compte Orbite). */
export const appareil = () => compte.appareil();
export const lienOrbite = () => compte.lien();
/** Le serveur du jeu sait-il parler à orbitestudio.com (secret partagé en place) ? Sinon, on ne propose pas l'achat. */
export const orbiteDisponible = () => compte.disponible();
/** Part sur orbitestudio.com pour relier cet appareil au compte Orbite du parent (retour ici avec un code). */
export const relierCompte = () => compte.relier();

/** Vérifie que le compte Orbite relié a la version complète, et met l'édition à jour. */
export async function verifierDroits(): Promise<void> {
  const d = await compte.verifierDroits();
  if (d === 'actif') debloquer('orbite');
  // Pas (ou plus) de lien, lien refusé, droit absent : on retire ce que le compte débloquait.
  else if (d !== 'injoignable') retirerAchatOrbite(); // injoignable : on garde l'état connu
}

/**
 * Au démarrage, sur le site : termine un rattachement revenant d'orbitestudio.com (?orbite=retour&code=…&etat=…),
 * puis vérifie les droits du compte relié. Renvoie un message à montrer au parent, s'il y en a un.
 */
export async function reprendreOrbite(): Promise<string | null> {
  let message: string | null = null;
  const r = await compte.terminerRetour();
  if (r?.ok) message = `Compte Orbite relié (${r.lien.email}).`;
  else if (r?.raison === 'etat') message = 'Le lien avec le compte Orbite n’a pas abouti. Recommencez depuis l’Espace parent.';
  else if (r) message = r.erreur ?? 'Le lien avec le compte Orbite n’a pas abouti. Réessayez.';
  if (lienOrbite() || edition().source === 'orbite') await verifierDroits();
  if (message && lienOrbite()) message += edition().source === 'orbite' && edition().complet
    ? ' La version complète est débloquée.'
    : ' Aucun achat de la version complète sur ce compte pour l’instant.';
  return message;
}

/** Délie cet appareil du compte Orbite (libère une place) et revient à la version d'essai si l'achat venait de là. */
export async function delierCompte(): Promise<void> {
  const envoi = compte.delier(); // le lien est oublié tout de suite, la place libérée ensuite
  store.remove('plume-et-pixel:nuage'); // suivi de la sauvegarde en ligne (nuage.ts)
  retirerAchatOrbite();
  await envoi;
}
