// Cycle de vie de l'application : bouton retour d'Android (pile des fenêtres ouvertes, puis racine) et passage en
// arrière-plan (web : visibilitychange, pagehide ; Capacitor : appStateChange, pause, resume), dédupliqué.
//
// Le kit ne dépend d'aucun plugin : le jeu passe le chargeur de @capacitor/app, par exemple
//   charger: pluginDe(() => import('@capacitor/app'), 'App')
// Plugin absent ou page web : le bouton retour garde son comportement par défaut, seuls les événements du navigateur
// sont écoutés.
import { estNatif } from './plateforme.js';
import { charge, type Chargeur } from './natif.js';

/** Abonnement rendu par addListener (PluginListenerHandle de Capacitor). */
export interface EcouteApp { remove(): Promise<void> }

/** Ce que le kit utilise de @capacitor/app pour le cycle de vie. */
export interface PluginAppRetour {
  addListener(e: 'backButton', f: (d: { canGoBack: boolean }) => void): Promise<EcouteApp>;
  addListener(e: 'appStateChange', f: (s: { isActive: boolean }) => void): Promise<EcouteApp>;
  addListener(e: 'pause', f: () => void): Promise<EcouteApp>;
  addListener(e: 'resume', f: () => void): Promise<EcouteApp>;
  /** Android : met l'app en arrière-plan (comme le bouton d'accueil). */
  minimizeApp?(): Promise<void>;
  /** Ferme l'activité : à éviter (Google Play préfère l'arrière-plan). */
  exitApp?(): Promise<void>;
}

/** Charge le plugin (charge de natif) : rendu directement il est emballé, dans une promesse attendu 10 s au plus. */
async function charger<T>(f: Chargeur<T>): Promise<{ p: T }> {
  return { p: await charge(f) };
}

/** Ajoute une écoute ; si l'arrêt est venu pendant l'installation, elle est retirée aussitôt. */
function retirable(arrete: () => boolean, ecoutes: EcouteApp[]) {
  return (h: EcouteApp) => {
    if (arrete()) void Promise.resolve(h.remove()).catch(() => undefined);
    else ecoutes.push(h);
  };
}

// ———————————————————————————————————————————————————————————— bouton retour

export interface OptionsRetour {
  /** pluginDe(() => import('@capacitor/app'), 'App') */
  charger: Chargeur<PluginAppRetour>;
  /** Application native (par défaut : estNatif). */
  disponible?: () => boolean;
  /** Sur le web, la touche Échap fait comme le bouton retour (fenêtres empilées, puis surRacine). */
  clavier?: boolean;
  /** Si la WebView a un historique (canGoBack), le retour à la racine revient en arrière dans l'historique. */
  historique?: boolean;
  /**
   * Hors appli Capacitor (web, TWA : Orbitum) : le retour passe par l'historique du navigateur. Chaque couche empilée
   * ajoute une entrée (pushState), le retour d'Android ou du navigateur (popstate) ferme la plus récente ; à la racine,
   * une entrée gardée permet à surRacine de traiter le retour (sinon le jeu est quitté). Faux par défaut.
   */
  navigateur?: boolean;
  /** Fenêtre (tests) ; par défaut globalThis. */
  fenetre?: Pick<Window, 'addEventListener' | 'removeEventListener'> & { history: Pick<History, 'pushState' | 'back'> };
}

export interface Retour {
  /** Déclare une couche ouverte (menu, fenêtre) : le retour appelle `fermer` de la plus récente. Rend son retrait. */
  empiler(fermer: () => void): () => void;
  /** Retour sans couche ouverte : rendre true si le jeu l'a traité (« Quitter ? », retour au menu…) ; sinon l'app
   *  passe en arrière-plan (minimizeApp, à défaut exitApp). Remplace le précédent ; rend de quoi le retirer. */
  surRacine(f: () => boolean | void): () => void;
  /** Nombre de couches ouvertes. */
  readonly profondeur: number;
  /** Simule un appui (tests, bouton « retour » à l'écran). */
  retour(): void;
  /** Arrête l'écoute : le bouton retour reprend son comportement par défaut. */
  arreter(): void;
}

/**
 * Bouton retour d'Android. Dès qu'une écoute existe, Capacitor ne ferme plus l'app : le kit ferme la dernière couche
 * empilée, sinon demande à surRacine, sinon met l'app en arrière-plan. Sur le web : rien (ou Échap avec `clavier`) ;
 * avec `navigateur`, l'historique du navigateur (TWA comprises).
 */
export function ecouterRetour(o: OptionsRetour): Retour {
  const pile: { fermer: () => void }[] = [];
  let racine: (() => boolean | void) | null = null;
  let arrete = false;
  let plugin: PluginAppRetour | null = null;
  const ecoutes: EcouteApp[] = [];
  const natif = (o.disponible ?? estNatif)();

  const auFond = () => {
    if (!plugin) return;
    try {
      const p = plugin.minimizeApp ? plugin.minimizeApp() : plugin.exitApp?.();
      void Promise.resolve(p).catch(() => undefined);
    } catch { /* plugin sans ces méthodes : rien */ }
  };

  const appui = (peutRevenir: boolean) => {
    if (arrete) return;
    const haut = pile.pop();
    if (haut) { try { haut.fermer(); } catch { /* la couche est retirée quand même */ } return; }
    let traite = false;
    try { traite = racine?.() === true; } catch { traite = false; }
    if (traite) return;
    if (o.historique && peutRevenir && typeof history !== 'undefined') { history.back(); return; }
    if (natif) auFond();
  };

  let clavier: ((e: KeyboardEvent) => void) | null = null;
  // ——— mode navigateur (web, TWA) : une entrée d'historique par couche, plus une gardée à la racine
  const fen = o.fenetre ?? (globalThis as unknown as OptionsRetour['fenetre']);
  const nav = !natif && !!o.navigateur && !!fen?.history;
  let ignorer = 0;
  const pousser = () => { try { fen!.history.pushState({ orbiteRetour: true }, ''); } catch { /* */ } };
  const surPop = () => {
    if (arrete) return;
    if (ignorer > 0) { ignorer--; return; }
    const haut = pile.pop();
    if (haut) { try { haut.fermer(); } catch { /* */ } return; }
    let traite = false;
    try { traite = racine?.() === true; } catch { traite = false; }
    if (traite) { pousser(); return; }
    // personne ne garde le joueur : on quitte vraiment (la TWA se ferme, le navigateur revient en arrière)
    try { fen!.history.back(); } catch { /* */ }
  };
  if (nav) {
    pousser();
    try { fen!.addEventListener('popstate', surPop); } catch { /* */ }
  }
  if (natif) {
    void (async () => {
      try {
        const { p } = await charger(o.charger);
        if (arrete) return;
        plugin = p;
        retirable(() => arrete, ecoutes)(await p.addListener('backButton', (d) => appui(!!d?.canGoBack)));
      } catch { /* plugin absent : comportement par défaut d'Android */ }
    })();
  }
  if (!natif && o.clavier && typeof addEventListener === 'function') {
    clavier = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (nav) { try { fen!.history.back(); } catch { /* */ } } else appui(false);
    };
    addEventListener('keydown', clavier);
  }

  return {
    empiler(fermer) {
      const couche = { fermer };
      pile.push(couche);
      if (nav) pousser();
      return () => {
        const i = pile.indexOf(couche);
        if (i < 0) return;
        pile.splice(i, 1);
        // couche fermée par le jeu lui-même : on retire son entrée d'historique sans rien fermer d'autre
        if (nav && !arrete) { ignorer++; try { fen!.history.back(); } catch { ignorer--; } }
      };
    },
    surRacine(f) {
      racine = f;
      return () => { if (racine === f) racine = null; };
    },
    get profondeur() { return pile.length; },
    retour: () => { if (nav) { try { fen!.history.back(); } catch { /* */ } } else appui(false); },
    arreter() {
      if (arrete) return;
      arrete = true;
      pile.length = 0;
      racine = null;
      if (clavier) removeEventListener('keydown', clavier);
      if (nav) { try { fen!.removeEventListener('popstate', surPop); } catch { /* */ } }
      for (const h of ecoutes.splice(0)) void Promise.resolve(h.remove()).catch(() => undefined);
    },
  };
}

// ———————————————————————————————————————————————————————————— arrière-plan

/** Ce qui a signalé le changement : la page (visibilitychange, pagehide, pageshow) ou l'app (Capacitor). */
export type CauseCycle = 'visibilite' | 'page' | 'app';

export interface OptionsArrierePlan {
  /** Le jeu passe en arrière-plan : sauvegarder, mettre en pause, couper le son, prévenir la mesure. Jamais deux fois de suite. */
  quitter: (cause: CauseCycle) => void;
  /** Le jeu revient au premier plan (après un quitter seulement). */
  revenir?: (cause: CauseCycle) => void;
  /** pluginDe(() => import('@capacitor/app'), 'App') : appStateChange, pause, resume (plus fiables dans la WebView). */
  charger?: Chargeur<PluginAppRetour>;
  /** Application native (par défaut : estNatif) ; sinon le plugin n'est pas chargé. */
  disponible?: () => boolean;
}

/**
 * Un seul couple quitter/revenir pour le web et l'application, dédupliqué : visibilitychange, pagehide et
 * appStateChange arrivent souvent ensemble, le jeu n'en voit qu'un. Rend de quoi arrêter l'écoute.
 */
export function surArrierePlan(o: OptionsArrierePlan): () => void {
  const doc = (globalThis as { document?: Document }).document;
  let actif = !doc?.hidden;
  // revenir n'est appelé qu'après un quitter (jeu lancé caché : son premier affichage n'est pas un retour)
  let quitte = false;
  let arrete = false;
  const ecoutes: EcouteApp[] = [];

  const changer = (visible: boolean, cause: CauseCycle) => {
    if (arrete || visible === actif) return;
    actif = visible;
    if (visible && !quitte) return;
    quitte = !visible;
    try { (visible ? o.revenir : o.quitter)?.(cause); } catch { /* erreur du jeu : l'écoute continue */ }
  };

  const vis = () => changer(!doc?.hidden, 'visibilite');
  const cache = () => changer(false, 'page');
  const montre = () => { if (!doc?.hidden) changer(true, 'page'); };
  doc?.addEventListener('visibilitychange', vis);
  const fen = typeof addEventListener === 'function';
  if (fen) { addEventListener('pagehide', cache); addEventListener('pageshow', montre); }

  if (o.charger && (o.disponible ?? estNatif)()) {
    const ch = o.charger;
    void (async () => {
      try {
        const { p } = await charger(ch);
        if (arrete) return;
        const garder = retirable(() => arrete, ecoutes);
        garder(await p.addListener('appStateChange', (s) => changer(!!s?.isActive, 'app')));
        garder(await p.addListener('pause', () => changer(false, 'app')));
        garder(await p.addListener('resume', () => changer(true, 'app')));
      } catch { /* plugin absent : événements de la page seulement */ }
    })();
  }

  return () => {
    if (arrete) return;
    arrete = true;
    doc?.removeEventListener('visibilitychange', vis);
    if (fen) { removeEventListener('pagehide', cache); removeEventListener('pageshow', montre); }
    for (const h of ecoutes.splice(0)) void Promise.resolve(h.remove()).catch(() => undefined);
  };
}
