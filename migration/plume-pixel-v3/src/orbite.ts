// Version complète achetée sur orbitestudio.com (site seulement, jamais dans l'app Android).
// Le parent relie cet appareil à son compte Orbite depuis l'Espace parent ; le jeu demande ensuite lui-même à
// orbitestudio.com si le compte a acheté « plume:complet » (contrat v3, orbite-kit/compte-v3 : PKCE et jeton
// d'appareil, sans passer par le serveur du jeu).
// Ce qui reste sur l'appareil : l'identifiant du compte Orbite, l'e-mail masqué (k***@gmail.com), le jeton d'appareil
// et un identifiant d'appareil tiré au hasard. Rien sur l'enfant.
//
// Transition : un appareil relié avant le v3 garde son lien v1 (clé « plume-et-pixel:orbite ») et passe par le
// relais du serveur (server/orbite.mjs) tant qu'il n'est pas relié à nouveau. Tout nouveau lien est en v3.
import { creerCompte } from 'orbite-kit/compte';
import { compteOrbite } from 'orbite-kit/compte-v3';
import { store } from 'orbite-kit/stockage';
import { debloquer, edition, retirerAchatOrbite } from './edition';

export const ORBITE = 'https://orbitestudio.com';
export const PRODUIT_ORBITE = 'plume:complet';
export const LIEN_BOUTIQUE = `${ORBITE}/boutique/?produit=${encodeURIComponent(PRODUIT_ORBITE)}`;

const CLE_V1 = 'plume-et-pixel:orbite';
const CLE_NUAGE = 'plume-et-pixel:nuage'; // suivi de la sauvegarde en ligne (nuage.ts)

/** Lien v3 (contrat actuel). */
export const compte = compteOrbite({
  jeu: 'plume',
  nom: 'Plume & Pixel (cet appareil)',
  cles: { lien: 'plume-et-pixel:orbite-v3', appareil: 'plume-et-pixel:appareil', retour: 'plume-et-pixel:orbite-retour' },
  prefixeAppareil: 'pp-',
  orbite: ORBITE,
});
/** Lien v1 d'un appareil relié avant le v3 (relais du serveur du jeu). Même identifiant d'appareil. */
export const compteV1 = creerCompte({
  jeu: 'plume',
  cles: { lien: CLE_V1, appareil: 'plume-et-pixel:appareil', etat: 'plume-et-pixel:orbite-etat' },
  prefixeAppareil: 'pp-',
  orbite: ORBITE,
});

export interface LienOrbite {
  compte: string;
  email: string;
}

/** Identifiant de cet appareil auprès d'orbitestudio.com (une « partie » : 3 au plus par compte Orbite). */
export const appareil = () => compte.appareil();
/** Compte relié (v3, ou v1 pas encore relié à nouveau), ou null. */
export function lienOrbite(): LienOrbite | null {
  const l = compte.lien() ?? compteV1.lien();
  return l ? { compte: l.compte, email: l.email } : null;
}
/** Le serveur du jeu sait-il parler à orbitestudio.com ? Sinon, on ne propose ni achat ni lien. */
export const orbiteDisponible = () => compteV1.disponible();
/** Part sur orbitestudio.com pour relier cet appareil au compte Orbite du parent (retour ici avec un code). */
export const relierCompte = () => void compte.relier().catch(() => undefined);

/**
 * Appareil relié avant le v3 : le serveur du jeu (qui a le secret) obtient d'orbitestudio.com un jeton d'appareil
 * pour la même partie. Rien à faire pour le parent. Sans réponse, on garde le lien v1 et on réessaiera.
 */
export async function passerEnV3(): Promise<void> {
  const ancien = compteV1.lien();
  if (compte.lien() || !ancien?.lien) return;
  try {
    const r = await compteV1.postRelie('/v3');
    const c = r.corps as { compte?: unknown; email?: unknown; jeton?: unknown; revoque?: unknown };
    if (r.ok && typeof c.jeton === 'string' && typeof c.compte === 'string') {
      if (compte.adopter({ compte: c.compte, email: String(c.email ?? ancien.email), jeton: c.jeton })) store.remove(CLE_V1);
    } else if (r.ok && c.revoque) {
      store.remove(CLE_V1); // la partie n'est plus reliée : verifierDroits retirera ce qu'elle débloquait
    }
  } catch {
    /* hors ligne : prochain démarrage */
  }
}

/** Vérifie que le compte Orbite relié a la version complète, et met l'édition à jour. */
export async function verifierDroits(): Promise<void> {
  if (compte.lien()) {
    const d = await compte.droits();
    if (d.etat === 'ok' && d.produits.includes(PRODUIT_ORBITE)) debloquer('orbite');
    // Lien révoqué (Mon compte) ou droit absent : on retire ce que le compte débloquait.
    else if (d.etat !== 'injoignable') retirerAchatOrbite(); // injoignable : on garde l'état connu
    return;
  }
  const d = await compteV1.verifierDroits();
  if (d === 'actif') debloquer('orbite');
  else if (d !== 'injoignable') retirerAchatOrbite();
}

/**
 * Au démarrage, sur le site : termine un rattachement revenant d'orbitestudio.com (?orbite=retour&code=…&etat=…),
 * puis vérifie les droits du compte relié. Renvoie un message à montrer au parent, s'il y en a un.
 */
export async function reprendreOrbite(): Promise<string | null> {
  let message: string | null = null;
  const r = await compte.terminerRetour();
  if (r?.ok) {
    // Relié en v3 : l'ancien lien v1 ne sert plus (oublié ici seulement : le site garde la même partie).
    store.remove(CLE_V1);
    message = `Compte Orbite relié (${r.lien.email}).`;
  } else if (r?.raison === 'etat') message = 'Le lien avec le compte Orbite n’a pas abouti. Recommencez depuis l’Espace parent.';
  else if (r) message = r.message ?? 'Le lien avec le compte Orbite n’a pas abouti. Réessayez.';
  await passerEnV3();
  if (lienOrbite() || edition().source === 'orbite') await verifierDroits();
  if (message && lienOrbite()) message += edition().source === 'orbite' && edition().complet
    ? ' La version complète est débloquée.'
    : ' Aucun achat de la version complète sur ce compte pour l’instant.';
  return message;
}

/** Délie cet appareil du compte Orbite (libère une place) et revient à la version d'essai si l'achat venait de là. */
export async function delierCompte(): Promise<void> {
  const envois = [compte.delier(), compteV1.delier()]; // liens oubliés tout de suite, places libérées ensuite
  store.remove(CLE_NUAGE);
  retirerAchatOrbite();
  await Promise.all(envois);
}
