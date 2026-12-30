// Sauvegarde en ligne de la progression, sur le compte Orbite relié (site seulement, comme le compte Orbite).
// Tirée de Plume & Pixel (src/nuage.ts), sans rien de propre à un jeu : le jeu décrit ses emplacements, son format
// et sa fusion ; ce module fait le suivi des révisions, l'envoi différé, les conflits et les suppressions.
//
// Contrat du site : « Sauvegardes » dans deploy/README-licences.md du dépôt orbitestudio. Le site range un document
// JSON opaque par emplacement (20 au plus par compte et par jeu, 256 Ko chacun). Ce module y met
// `{ format, [champ]: donnees }` ; seul le jeu lit `donnees`.
//
// Le chemin vers le site est un `Transport` : en direct (contrat v3, `compteOrbite().sauvegardes` dans compte-v3.ts),
// ou par le relais de l'API du jeu (contrat v1 de Plume & Pixel, `transportRelais(compte)` ci-dessous). Les deux
// renvoient les mêmes réponses : { sauvegardes } | { revoque: true } ; { revision, maj } ; 409 { sauvegarde }.
//
// Envoi quelques secondes après chaque changement (`noterModification`), et à la mise en arrière-plan. Lecture au
// démarrage, au retour sur l'app et au retour du réseau. Si deux appareils ont joué sans se voir, les deux versions
// sont fusionnées par le jeu : rien n'est perdu.
//
// Gardé sur l'appareil (clé `cle`) : pour chaque emplacement, la révision lue en dernier et un compteur de
// modifications pas encore envoyées ; les emplacements supprimés ici, à supprimer en ligne ; la dernière synchro.
import { creerStockage, store as storeParDefaut, type Stockage } from './stockage.js';
import type { Reponse } from './compte.js';

interface Suivi {
  /** Révision en ligne sur laquelle repose la version de l'appareil (0 : jamais envoyée). */
  revision: number;
  /** Modifications faites ici / déjà envoyées : différentes = à envoyer. */
  local: number;
  envoye: number;
  /** Dernière modification ici (ms), pour savoir quelle version est la plus récente en cas de fusion. */
  modifie: number;
}
interface Meta {
  emplacements: Record<string, Suivi>;
  /** Emplacements supprimés ici, à supprimer en ligne. */
  supprimes: string[];
  /** Dernière révision vue ici de chaque emplacement supprimé : la suppression est refusée (409) s'il a changé depuis. */
  revSupprimes?: Record<string, number>;
  derniere?: string;
}
/** Une sauvegarde telle que le site la renvoie. */
export interface Distante {
  emplacement: string;
  revision: number;
  maj: string | null;
  supprime: boolean;
  donnees: Record<string, unknown> | null;
}

export type EtatSauvegarde =
  | { etat: 'inactif' }
  | { etat: 'synchro' }
  | { etat: 'ok'; derniere: string }
  | { etat: 'hors-ligne'; derniere?: string }
  | { etat: 'delie' };

/** Ce que le relais v1 demande au compte Orbite (compte.ts le fournit). */
export interface CompteRelie {
  lien(): unknown;
  postRelie(chemin: string, corps?: Record<string, unknown>): Promise<Reponse>;
}

/**
 * Chemin vers les sauvegardes du site. Réponses attendues (statut HTTP et corps) :
 * - lister : 200 { sauvegardes: Distante[] }, ou { revoque: true } si l'appareil n'est plus relié ;
 * - ecrire : 200 { revision, maj }, ou 409 { sauvegarde: Distante | null } en cas de conflit ;
 * - supprimer : 200 { revision }, ou 409.
 * Une erreur levée compte comme « hors ligne ».
 */
export interface Transport {
  /** Appareil relié (sinon, rien n'est envoyé) ? */
  relie(): boolean;
  lister(): Promise<Reponse>;
  ecrire(emplacement: string, revision: number, donnees: Record<string, unknown>): Promise<Reponse>;
  supprimer(emplacement: string, revision: number): Promise<Reponse>;
}

/** Relais v1 : routes {api}/sauvegardes, /ecrire, /supprimer de l'API du jeu, en POST avec l'identité de l'appareil. */
export const transportRelais = (compte: CompteRelie): Transport => ({
  relie: () => !!compte.lien(),
  lister: () => compte.postRelie('/sauvegardes', {}),
  ecrire: (emplacement, revision, donnees) => compte.postRelie('/sauvegardes/ecrire', { emplacement, revision, donnees }),
  supprimer: (emplacement, revision) => compte.postRelie('/sauvegardes/supprimer', { emplacement, revision }),
});

/** Les emplacements du jeu (un par profil, ou un seul « principal »). */
export interface Emplacements<T> {
  /** Cet emplacement a-t-il sa place ici (profil existant) ? */
  connu(emplacement: string): boolean;
  /** La version d'ici, ou null s'il n'y en a pas. */
  lire(emplacement: string): T | null;
  /** Remplace la version d'ici (venue d'ailleurs ou fusionnée). */
  ecrire(emplacement: string, donnees: T): void;
  /** Emplacements d'ici à mettre en ligne s'ils n'y sont pas encore (le jeu écarte ceux qui sont vides). */
  aEnvoyer(): string[];
  /**
   * Emplacement en ligne inconnu ici (appareil neuf, ou relié de nouveau) : le jeu lui fait une place.
   * Renvoie `fusion` s'il y a fusionné une version d'ici (à renvoyer), `repris` s'il a pris la version en ligne telle quelle.
   */
  adopter(emplacement: string, distante: T): 'fusion' | 'repris';
  /** Emplacement supprimé sur un autre appareil : vrai si le jeu l'a supprimé ici (il peut refuser : dernier profil). */
  supprimer(emplacement: string): boolean;
  /**
   * Vrai : un emplacement en ligne que cet appareil n'a encore ni envoyé ni adopté passe par `adopter`, même si
   * `connu` répond oui. Indispensable avec un seul emplacement toujours présent (Teinte) : sinon un appareil
   * fraîchement relié n'est pas traité comme neuf. emplacementUnique le met.
   */
  adopterHorsSuivi?: boolean;
}

/**
 * Un seul emplacement (« principal ») : la partie de l'appareil. `adopter` reçoit la version en ligne quand l'appareil
 * vient d'être relié : le jeu la reprend telle quelle (« repris ») ou y fusionne la sienne (« fusion »).
 */
export function emplacementUnique<T>(o: {
  nom?: string;
  lire(): T | null;
  ecrire(donnees: T): void;
  /** Partie vide (rien joué) : pas envoyée. */
  vide?: (donnees: T) => boolean;
  adopter(distante: T): 'fusion' | 'repris';
}): Emplacements<T> {
  const nom = o.nom ?? 'principal';
  return {
    adopterHorsSuivi: true,
    connu: (e) => e === nom,
    lire: (e) => (e === nom ? o.lire() : null),
    ecrire: (e, d) => { if (e === nom) o.ecrire(d); },
    aEnvoyer: () => { const d = o.lire(); return d && !o.vide?.(d) ? [nom] : []; },
    adopter: (_e, d) => o.adopter(d),
    supprimer: () => false,
  };
}

export interface OptionsSauvegarde<T> {
  /** Clé de stockage du suivi (par exemple « plume-et-pixel:nuage »). */
  cle: string;
  /** Chemin vers le site (v3 : `compteOrbite(...).sauvegardes`). */
  transport?: Transport;
  /** Relais v1 par l'API du jeu (Plume & Pixel) : équivaut à `transport: transportRelais(compte)`. */
  compte?: CompteRelie;
  emplacements: Emplacements<T>;
  /** Version du format des données, rangée avec elles. */
  format: number;
  /** Nom du champ des données dans le document en ligne : « partie » par défaut. */
  champ?: string;
  /** Lit les données en ligne (`format` : celui qui les a écrites, pour migrer) ; null si illisibles. */
  decoder(donnees: unknown, format: number | undefined): T | null;
  /** `ici` et `distante` : deux versions du même emplacement ; `iciPlusRecent` : `ici` a été modifiée après. */
  fusionner(ici: T, distante: T, iciPlusRecent: boolean): T;
  /** Emplacements écrits ou supprimés ici par une synchro (l'écran peut se redessiner) ; aussi réglable par `demarrer`. */
  auChangement?: (emplacements: string[]) => void;
  /** Délai d'envoi après une modification (ms) : 4000 par défaut. Relancé à chaque modification. */
  delai?: number;
  /**
   * Attente maximale (ms) entre la première modification pas encore envoyée et l'envoi : des enregistrements
   * rapprochés (toutes les secondes) ne repoussent plus l'envoi sans fin. 30000 par défaut ; 0 ou Infinity : sans limite.
   */
  attenteMaxMs?: number;
  /** Où ranger le suivi : localStorage par défaut. Copie gardée par un serveur de jeu : `stockageMemoire()`. */
  stockage?: Stockage;
  /** Où écouter visibilitychange et online : globalThis par défaut (relu au démarrage). */
  evenements?: () => Pick<EventTarget, 'addEventListener'> | null;
  /**
   * Faux : aucun écouteur d'onglet (visibilitychange, online), pour une copie tenue par le serveur du jeu (Cogito) ;
   * l'envoi se fait alors après `delai`, `attenteMaxMs`, ou par synchroniser(). Vrai par défaut.
   */
  ecouterOnglet?: boolean;
  /** Horloge (ms) : Date.now par défaut. */
  maintenant?: () => number;
}

export interface Sauvegarde {
  /** Appareil relié à un compte Orbite (et donc sauvegardé en ligne) ? */
  actif(): boolean;
  etat(): EtatSauvegarde;
  surEtat(f: (e: EtatSauvegarde) => void): () => void;
  /** Synchronise tout de suite (une seule à la fois ; une demande pendant une synchro en relance une après). */
  synchroniser(): Promise<void>;
  /**
   * Branche l'envoi à la mise en arrière-plan et la relecture au retour, puis synchronise.
   * `auChangement` : emplacements écrits ou supprimés ici par une synchro (l'écran peut se redessiner).
   * Rappelé une seconde fois : change seulement `auChangement` et synchronise.
   */
  demarrer(auChangement?: (emplacements: string[]) => void): void;
  /** Le jeu vient d'enregistrer cet emplacement : il sera envoyé après `delai`. Sans effet si non relié. */
  noterModification(emplacement: string): void;
  /** Le jeu a supprimé cet emplacement ici : il le sera en ligne à la prochaine synchro. */
  noterSuppression(emplacement: string): void;
  /** Appareil délié : on oublie le suivi (les données restent ici ; reliées de nouveau, elles seront fusionnées). */
  oublier(): void;
}

/** Stockage en mémoire (rien n'est gardé au-delà du processus) : pour un serveur, ou un test. */
export function stockageMemoire(depart: Record<string, string> = {}): Stockage {
  const m = new Map<string, string>(Object.entries(depart));
  return creerStockage(() => ({
    getItem: (c) => m.get(c) ?? null,
    setItem: (c, v) => void m.set(c, String(v)),
    removeItem: (c) => void m.delete(c),
  }));
}

export function creerSauvegarde<T>(o: OptionsSauvegarde<T>): Sauvegarde {
  const CLE = o.cle;
  const CHAMP = o.champ ?? 'partie';
  const DELAI = o.delai ?? 4000;
  const ATTENTE_MAX = o.attenteMaxMs ?? 30_000;
  const ls = o.stockage ?? storeParDefaut;
  const now = o.maintenant ?? (() => Date.now());
  const emp = o.emplacements;

  function lireMeta(): Meta {
    const m = ls.json<Partial<Meta> | null>(CLE, null);
    // illisible : on repart de zéro, la fusion évite toute perte
    if (m && typeof m === 'object') return { emplacements: m.emplacements ?? {}, supprimes: m.supprimes ?? [], ...(m.revSupprimes ? { revSupprimes: m.revSupprimes } : {}), derniere: m.derniere };
    return { emplacements: {}, supprimes: [] };
  }
  const ecrireMeta = (m: Meta) => void ls.ecrireJson(CLE, m);
  const suivi = (m: Meta, e: string): Suivi => (m.emplacements[e] ??= { revision: 0, local: 0, envoye: 0, modifie: 0 });
  /** Données lisibles d'une sauvegarde en ligne, ou null (supprimée, vide, illisible). */
  const contenu = (d: Distante | null | undefined): T | null => {
    const brut = d?.donnees?.[CHAMP];
    if (!brut) return null;
    const f = d?.donnees?.format;
    return o.decoder(brut, typeof f === 'number' ? f : undefined);
  };

  const choisi = o.transport ?? (o.compte ? transportRelais(o.compte) : null);
  if (!choisi) throw new Error('creerSauvegarde : transport ou compte manquant');
  const transport: Transport = choisi;
  const actif = () => transport.relie();

  let etat: EtatSauvegarde = { etat: 'inactif' };
  const abonnes = new Set<(e: EtatSauvegarde) => void>();
  const changer = (e: EtatSauvegarde) => {
    etat = e;
    for (const f of [...abonnes]) f(e);
  };


  let quandChange: (emplacements: string[]) => void = o.auChangement ?? (() => {});
  let enCours: Promise<void> | null = null;
  /** Change à chaque oublier() : une synchro commencée avant s'arrête sans rien réécrire. */
  let generation = 0;
  let relancer = false;

  function synchroniser(): Promise<void> {
    if (!actif()) return Promise.resolve();
    if (enCours) {
      relancer = true;
      return enCours;
    }
    enCours = (async () => {
      do {
        relancer = false;
        await uneSynchro();
      } while (relancer);
    })().finally(() => {
      enCours = null;
    });
    return enCours;
  }

  async function uneSynchro() {
    const g = generation;
    const coupee = () => g !== generation;
    changer({ etat: 'synchro' });
    const touches = new Set<string>();
    const ecrire = (e: string, d: T) => {
      emp.ecrire(e, d);
      touches.add(e);
    };
    try {
      const r = await transport.lister();
      // révoqué : « délié » même si le jeu a appelé oublier() entre-temps (surDelie du compte)
      if (r.corps.revoque) return changer({ etat: 'delie' });
      if (coupee()) return;
      if (r.statut !== 200 || !Array.isArray(r.corps.sauvegardes)) return changer({ etat: 'hors-ligne', derniere: lireMeta().derniere });
      const distantes = r.corps.sauvegardes as Distante[];
      const parEmplacement = new Map(distantes.map((d) => [d.emplacement, d]));

      // 1. Emplacements supprimés ici.
      let m = lireMeta();
      for (const e of [...m.supprimes]) {
        const d = parEmplacement.get(e);
        if (d && !d.supprime) {
          // révision vue ici avant la suppression : si un autre appareil a écrit depuis, le site refuse (409)
          const s = await transport.supprimer(e, m.revSupprimes?.[e] ?? 0);
          if (s.corps.revoque) return changer({ etat: 'delie' });
          if (coupee()) return;
          if (s.statut === 409) {
            // joué ailleurs depuis : la suppression est abandonnée, la version en ligne revient ici (étape 2)
            m = lireMeta();
            m.supprimes = m.supprimes.filter((x) => x !== e);
            if (m.revSupprimes) delete m.revSupprimes[e];
            ecrireMeta(m);
            continue;
          }
          if (s.statut !== 200) continue; // réessayé à la prochaine synchro
        }
        parEmplacement.delete(e);
        m = lireMeta();
        m.supprimes = m.supprimes.filter((x) => x !== e);
        if (m.revSupprimes) delete m.revSupprimes[e];
        delete m.emplacements[e];
        ecrireMeta(m);
      }

      // 2. Ce qui est en ligne.
      const aEnvoyer = new Set<string>();
      for (const d of parEmplacement.values()) {
        m = lireMeta();
        // Emplacement inconnu du suivi (appareil relié de nouveau) : la version d'ici est fusionnée, jamais écrasée.
        const connu = d.emplacement in m.emplacements;
        const s = suivi(m, d.emplacement);
        const sale = !connu || s.local !== s.envoye;
        // Suivi créé par noterModification avant la toute première synchro (jamais lu ni envoyé) : l'appareil est
        // encore neuf pour cet emplacement, il passe par adopter.
        const jamaisSynchro = s.revision === 0 && s.envoye === 0;
        if (!emp.connu(d.emplacement) || ((!connu || jamaisSynchro) && emp.adopterHorsSuivi)) {
          if (d.supprime) {
            // emplacement effacé ailleurs, mais une partie existe ici (un seul emplacement) : elle est remise en ligne
            if (emp.connu(d.emplacement) && emp.aEnvoyer().includes(d.emplacement)) {
              const n = suivi(m, d.emplacement);
              n.revision = d.revision;
              n.local = Math.max(n.local, n.envoye + 1);
              ecrireMeta(m);
              aEnvoyer.add(d.emplacement);
            }
            continue;
          }
          const distante = contenu(d);
          if (!distante) continue;
          // Nouvel emplacement pour cet appareil : le jeu lui fait une place (et peut y fusionner une version d'ici).
          const n: Suivi = { revision: d.revision, local: 0, envoye: 0, modifie: 0 };
          if (emp.adopter(d.emplacement, distante) === 'fusion') {
            n.local = 1;
            aEnvoyer.add(d.emplacement);
          }
          touches.add(d.emplacement);
          m.emplacements[d.emplacement] = n;
          ecrireMeta(m);
          continue;
        }
        if (d.revision === s.revision && connu) {
          if (sale) aEnvoyer.add(d.emplacement);
          continue;
        }
        // Quelqu'un a écrit depuis notre dernière lecture.
        if (d.supprime) {
          if (sale) {
            s.revision = d.revision; // modifié ici depuis : on le remet en ligne
            s.local = Math.max(s.local, s.envoye + 1);
            aEnvoyer.add(d.emplacement);
            ecrireMeta(m);
          } else if (emp.supprimer(d.emplacement)) {
            delete m.emplacements[d.emplacement];
            ecrireMeta(m);
            touches.add(d.emplacement);
          }
          continue;
        }
        const distante = contenu(d);
        if (!distante) continue;
        const ici = emp.lire(d.emplacement);
        ecrire(d.emplacement, sale && ici ? o.fusionner(ici, distante, s.modifie > Date.parse(d.maj ?? '')) : distante);
        s.revision = d.revision;
        if (sale) {
          s.local = Math.max(s.local, s.envoye + 1);
          aEnvoyer.add(d.emplacement);
        }
        ecrireMeta(m);
      }

      // 3. Emplacements de cet appareil pas encore en ligne.
      for (const e of emp.aEnvoyer()) {
        if (parEmplacement.has(e)) continue;
        m = lireMeta();
        const s = suivi(m, e);
        s.revision = 0;
        s.local = Math.max(s.local, s.envoye + 1);
        ecrireMeta(m);
        aEnvoyer.add(e);
      }

      // 4. Envoi. En cas de conflit (un autre appareil a écrit entre-temps) : fusion, puis un nouvel essai.
      for (const e of aEnvoyer) for (let essai = 0; essai < 3; essai++) {
        const donnees = emp.connu(e) ? emp.lire(e) : null;
        if (!donnees) break;
        m = lireMeta();
        const local = suivi(m, e).local;
        const w = await transport.ecrire(e, suivi(m, e).revision, { format: o.format, [CHAMP]: donnees });
        if (w.corps.revoque) return changer({ etat: 'delie' });
        if (coupee()) return;
        if (w.statut === 200 && typeof w.corps.revision === 'number') {
          m = lireMeta();
          const t = suivi(m, e);
          t.revision = w.corps.revision;
          t.envoye = local; // modifié pendant l'envoi : reste à envoyer
          ecrireMeta(m);
          if (t.local !== t.envoye) relancer = true;
          break;
        }
        const actuelle = w.corps.sauvegarde as Distante | null | undefined;
        if (w.statut !== 409 || actuelle === undefined) break; // hors ligne ou refusé : prochaine synchro
        const distante = actuelle && !actuelle.supprime ? contenu(actuelle) : null;
        // version en ligne illisible ici (format d'une version plus récente du jeu) : jamais écrasée
        if (actuelle && !actuelle.supprime && !distante) break;
        m = lireMeta();
        const t = suivi(m, e);
        t.revision = actuelle?.revision ?? 0;
        if (distante) ecrire(e, o.fusionner(donnees, distante, t.modifie > Date.parse(actuelle?.maj ?? '')));
        ecrireMeta(m);
      }

      if (coupee()) return;
      m = lireMeta();
      m.derniere = new Date(now()).toISOString();
      ecrireMeta(m);
      changer({ etat: 'ok', derniere: m.derniere });
    } catch {
      if (!coupee()) changer({ etat: 'hors-ligne', derniere: lireMeta().derniere });
    } finally {
      if (touches.size) quandChange([...touches]);
    }
  }

  let minuteur: ReturnType<typeof setTimeout> | undefined;
  /** Lancé à la première modification pas encore envoyée : l'envoi n'attend pas plus que ATTENTE_MAX. */
  let minuteurMax: ReturnType<typeof setTimeout> | undefined;
  const lancer = () => {
    clearTimeout(minuteur);
    clearTimeout(minuteurMax);
    minuteur = minuteurMax = undefined;
    void synchroniser();
  };
  function programmer(delai = DELAI) {
    clearTimeout(minuteur);
    minuteur = setTimeout(lancer, delai);
    if (delai > 0 && minuteurMax === undefined && ATTENTE_MAX > 0 && Number.isFinite(ATTENTE_MAX)) minuteurMax = setTimeout(lancer, ATTENTE_MAX);
  }

  let demarre = false;

  return {
    actif,
    etat: () => etat,
    surEtat(f) {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    synchroniser,

    demarrer(auChangement) {
      if (auChangement) quandChange = auChangement;
      if (demarre) return void synchroniser();
      demarre = true;
      if (o.ecouterOnglet === false) return void synchroniser();
      const cible = o.evenements ? o.evenements() : (globalThis as unknown as Pick<EventTarget, 'addEventListener'>);
      // Mise en arrière-plan : on envoie sans attendre. Retour : on relit ce que les autres appareils ont fait.
      cible?.addEventListener?.('visibilitychange', () => actif() && programmer(0));
      cible?.addEventListener?.('online', () => actif() && programmer(0));
      void synchroniser();
    },

    noterModification(e) {
      if (!actif()) return;
      const m = lireMeta();
      const s = suivi(m, e);
      s.local++;
      s.modifie = now();
      ecrireMeta(m);
      programmer();
    },

    noterSuppression(e) {
      const m = lireMeta();
      if (!m.supprimes.includes(e)) m.supprimes.push(e);
      if (m.emplacements[e]) (m.revSupprimes ??= {})[e] ??= m.emplacements[e].revision;
      delete m.emplacements[e];
      ecrireMeta(m);
      if (actif()) programmer(0);
    },

    oublier() {
      generation++;
      ls.remove(CLE);
      changer({ etat: 'inactif' });
    },
  };
}
