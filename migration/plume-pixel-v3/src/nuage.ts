// Sauvegarde en ligne de la progression, sur le compte Orbite relié (site seulement, comme le compte Orbite).
// Une sauvegarde par enfant, partagée par tous les appareils reliés au même compte : la tablette et le téléphone
// retrouvent les mêmes étoiles. Le contenu est la partie de l'enfant (store.ts), lue par ce jeu seulement.
//
// Le suivi des révisions, l'envoi différé, les conflits et les suppressions viennent d'orbite-kit/sauvegarde.
// Ici : les emplacements (un par profil d'enfant, profils.ts), le format de la partie et sa fusion (nuage-fusion.ts).
// Chemin vers le site : en direct avec le jeton d'appareil (v3), ou par le relais du serveur pour un appareil
// relié avant le v3. Suivi gardé sur l'appareil sous la clé « plume-et-pixel:nuage ».
import { creerSauvegarde, transportRelais, type EtatSauvegarde, type Transport } from 'orbite-kit/sauvegarde';
import { compte, compteV1, lienOrbite } from './orbite';
import { fusionner, partieVide } from './nuage-fusion';
import { partieDepuis, relireEtat, surEnregistrement, type State } from './store';
import {
  ajouterProfilEnLigne, attacherEmplacement, cleDe, emplacementDe, listeProfils, nommerProfil, profilActif, profilDeEmplacement,
  supprimerProfil, surSuppression,
} from './profils';

export type EtatNuage = EtatSauvegarde;

const ls = () => globalThis.localStorage;

function lirePartie(id: string): State | null {
  try {
    const raw = ls()?.getItem(cleDe(id));
    return raw ? partieDepuis(JSON.parse(raw) as Partial<State>) : null;
  } catch {
    return null;
  }
}
function ecrirePartie(id: string, p: State) {
  ls()?.setItem(cleDe(id), JSON.stringify(p));
  nommerProfil(id, p.prenom); // le prénom affiché pour choisir qui joue
}

/** v3 si l'appareil y est relié, sinon le relais v1 (appareil relié avant le v3). */
const relais = transportRelais(compteV1);
const courant = (): Transport => (compte.lien() ? compte.sauvegardes : relais);
const transport: Transport = {
  relie: () => !!lienOrbite(),
  lister: () => courant().lister(),
  ecrire: (e, revision, donnees) => courant().ecrire(e, revision, donnees),
  supprimer: (e, revision) => courant().supprimer(e, revision),
};

/** Ce qui change sur l'appareil après une synchro : l'enfant actif (à relire) et la liste des enfants. */
export interface Changements {
  actif: boolean;
  profils: boolean;
}
let quandChange: (c: Changements) => void = () => {};
/** L'enfant actif a été écrit ou supprimé pendant la synchro en cours. */
let actifTouche = false;
const toucher = (id: string) => {
  if (id === profilActif()) actifTouche = true;
};

const sauvegarde = creerSauvegarde<State>({
  cle: 'plume-et-pixel:nuage',
  transport,
  format: 1,
  champ: 'partie',
  decoder: (d) => partieDepuis(d as Partial<State>),
  fusionner,
  emplacements: {
    connu: (e) => !!profilDeEmplacement(e),
    lire: (e) => {
      const p = profilDeEmplacement(e);
      return p ? lirePartie(p.id) : null;
    },
    ecrire: (e, partie) => {
      const p = profilDeEmplacement(e);
      if (!p) return;
      ecrirePartie(p.id, partie);
      toucher(p.id);
    },
    // Enfants de cet appareil à mettre en ligne (sauf un profil vide).
    aEnvoyer: () => listeProfils().filter((p) => {
      const partie = lirePartie(p.id);
      return partie && !partieVide(partie);
    }).map((p) => emplacementDe(p.id)),
    // Nouvel enfant pour cet appareil. Il reprend un profil d'ici pas encore en ligne : vide (appareil neuf),
    // ou au même prénom (le même enfant, qui a joué ici avant que l'appareil soit relié).
    adopter(e, partie) {
      const prenom = partie.prenom.trim().toLowerCase();
      const libres = listeProfils().filter((x) => !x.nuage).map((x) => ({ x, ici: lirePartie(x.id) }));
      const meme = prenom ? libres.find(({ ici }) => ici && !partieVide(ici) && ici.prenom.trim().toLowerCase() === prenom) : undefined;
      const vide = libres.find(({ ici }) => !ici || partieVide(ici));
      let id: string;
      let r: 'fusion' | 'repris' = 'repris';
      if (meme?.ici) {
        attacherEmplacement(meme.x.id, e);
        id = meme.x.id;
        ecrirePartie(id, fusionner(meme.ici, partie, false));
        r = 'fusion';
      } else if (vide) {
        attacherEmplacement(vide.x.id, e);
        id = vide.x.id;
        ecrirePartie(id, partie);
      } else {
        id = ajouterProfilEnLigne(e, partie.prenom);
        ecrirePartie(id, partie);
      }
      toucher(id);
      return r;
    },
    // Enfant supprimé sur un autre appareil : supprimé ici aussi, sauf s'il ne reste que lui.
    supprimer(e) {
      const p = profilDeEmplacement(e);
      if (!p || listeProfils().length <= 1) return false;
      supprimerProfil(p.id, { enLigne: false });
      toucher(p.id);
      return true;
    },
  },
  auChangement: () => {
    const actif = actifTouche;
    actifTouche = false;
    if (actif) relireEtat();
    quandChange({ actif, profils: true });
  },
});

/** Appareil relié à un compte Orbite (et donc sauvegardé en ligne) ? */
export const nuageActif = () => !!lienOrbite();
export const etatNuage = () => sauvegarde.etat();
export const surEtatNuage = (f: (e: EtatNuage) => void) => sauvegarde.surEtat(f);
/** Synchronise tout de suite (une seule à la fois ; une demande pendant une synchro en relance une après). */
export const synchroniser = () => sauvegarde.synchroniser();

let demarre = false;
/**
 * Branche la sauvegarde en ligne (site, appareil relié). `auChangement` : la partie de l'enfant actif ou la liste
 * des enfants a changé, venue d'un autre appareil (l'écran en cours peut se redessiner).
 */
export function demarrerNuage(auChangement: (c: Changements) => void) {
  quandChange = auChangement;
  if (!demarre) {
    demarre = true;
    surEnregistrement((id) => {
      if (nuageActif()) sauvegarde.noterModification(emplacementDe(id));
    });
    surSuppression((p) => {
      if (p.nuage) sauvegarde.noterSuppression(p.nuage);
    });
  }
  sauvegarde.demarrer();
}

/** Appareil délié : on oublie le suivi (la progression reste sur l'appareil ; reliée de nouveau, elle sera fusionnée). */
export const oublierNuage = () => sauvegarde.oublier();
