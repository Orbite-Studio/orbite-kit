// Application installable (PWA) : service worker (jeu hors ligne, mises à jour) et invite d'installation.
// - Android / Chrome / Edge : le navigateur propose l'installation (beforeinstallprompt), gardée pour notre bouton.
// - iPhone / iPad (Safari) : pas d'invite ; aideIos() dit qu'il faut expliquer « Partager → Sur l'écran d'accueil ».
// - Déjà installée, application Capacitor ou TWA : rien à proposer.
// Aucun état au niveau du module : creerInstallation() est à appeler tôt (dès main.ts), car le navigateur n'envoie
// beforeinstallprompt qu'une fois, peu après le chargement.
import { dansAppli as dansAppliParDefaut, estNatif } from './plateforme.js';

// ———————————————————————————————————————————————— service worker

/** Ce qu'il faut de la fenêtre (window, ou un faux en test). */
export interface FenetrePwa {
  addEventListener(type: string, f: (e: Event) => void, o?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, f: (e: Event) => void, o?: boolean | EventListenerOptions): void;
  matchMedia?: (q: string) => { matches: boolean };
  location?: { hostname: string; reload(): void };
}

export interface OptionsServiceWorker {
  /** Adresse du service worker ('/sw.js'). */
  url?: string;
  /**
   * Attendre l'événement load avant d'enregistrer (vrai par défaut : ne pas gêner le chargement). Faux : tout de suite
   * (Frontière : la copie hors ligne des premières missions démarre dès les premières secondes).
   */
  attendreChargement?: boolean;
  portee?: string;
  /**
   * Faux en dev (le jeu passe import.meta.env.PROD, et son domaine s'il veut éviter les portails). Par défaut : vrai
   * hors de localhost, 127.0.0.1, [::1] et *.localhost.
   */
  actif?: boolean;
  /** Vérifier une nouvelle version au retour sur le jeu (visibilitychange). Vrai par défaut. */
  verifierAuRetour?: boolean;
  /** Vérifier aussi à intervalle régulier (ms) ; 0 ou absent : jamais. */
  intervalleMs?: number;
  /**
   * Nouvelle version active (le service worker a pris la main d'une page qui en avait déjà un). Le jeu choisit le
   * moment de recharger (jamais en pleine partie). Sans rappel : rechargement immédiat.
   */
  surMiseAJour?: () => void;
  navigator?: { serviceWorker?: ServiceWorkerContainer };
  document?: { readyState: string; visibilityState?: string; addEventListener(t: string, f: () => void): void };
  fenetre?: FenetrePwa;
  /** Application Capacitor ? (par défaut estNatif) : les fichiers y sont déjà sur l'appareil, pas de service worker. */
  natif?: () => boolean;
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$|\.localhost$/i;

/**
 * Enregistre le service worker (updateViaCache 'none' : chaque déploiement est vu tout de suite), après le
 * chargement de la page. Rend l'enregistrement, ou null (dev, application native, navigateur sans service worker,
 * refus).
 */
export async function enregistrerServiceWorker(o: OptionsServiceWorker = {}): Promise<ServiceWorkerRegistration | null> {
  try {
    const nav = o.navigator ?? (globalThis.navigator as { serviceWorker?: ServiceWorkerContainer } | undefined);
    const fen = o.fenetre ?? (globalThis as unknown as { window?: FenetrePwa }).window;
    const doc = o.document ?? (globalThis.document as OptionsServiceWorker['document']);
    const sw = nav?.serviceWorker;
    const actif = o.actif ?? !LOCAL.test(fen?.location?.hostname ?? '');
    if (!sw || !actif || (o.natif ?? estNatif)()) return null;

    let vu = false;
    const avaitControleur = !!sw.controller;
    sw.addEventListener('controllerchange', () => {
      if (!avaitControleur || vu) return;
      vu = true;
      try { if (o.surMiseAJour) o.surMiseAJour(); else fen?.location?.reload(); } catch { /* */ }
    });

    if (o.attendreChargement !== false && doc && doc.readyState !== 'complete' && fen) {
      await new Promise<void>((ok) => fen.addEventListener('load', () => ok(), { once: true }));
    }
    const reg = await sw.register(o.url ?? '/sw.js', { updateViaCache: 'none', ...(o.portee ? { scope: o.portee } : {}) });
    const verifier = () => { try { void reg.update().catch(() => undefined); } catch { /* */ } };
    if (o.verifierAuRetour !== false && doc) {
      doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') verifier(); });
    }
    if (o.intervalleMs && o.intervalleMs > 0) setInterval(verifier, o.intervalleMs);
    return reg;
  } catch {
    return null;
  }
}

// ———————————————————————————————————————————————— installation

/** Événement beforeinstallprompt (Chrome, Edge, Android). */
export interface InviteInstallation extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type ResultatInstallation = 'acceptee' | 'refusee' | 'indisponible';

export interface OptionsInstallation {
  fenetre?: FenetrePwa;
  navigator?: { userAgent?: string; platform?: string; maxTouchPoints?: number; standalone?: boolean;
    getInstalledRelatedApps?: () => Promise<unknown[]> };
  /** Dans une application (Capacitor ou TWA) ? Par défaut dansAppli de plateforme.ts. */
  dansAppli?: () => boolean;
}

export interface Installation {
  /** Lancée depuis l'écran d'accueil (standalone, fullscreen), ou dans l'application Capacitor / TWA. */
  installee(): boolean;
  /** Le navigateur peut installer d'un geste (bouton « Installer »). */
  peutInstaller(): boolean;
  /** iPhone / iPad pas encore installé : expliquer « Partager → Sur l'écran d'accueil ». */
  aideIos(): boolean;
  /** Ouvre l'invite du navigateur. 'indisponible' : pas d'invite (déjà utilisée, installée, ou navigateur sans). */
  installer(): Promise<ResultatInstallation>;
  /** Appli Android déjà installée sur ce téléphone (Chrome, related_applications du manifeste). */
  appliInstallee(): Promise<boolean>;
  /** Prévient quand peutInstaller() change (invite reçue, utilisée, application installée). Rend le désabonnement. */
  surChangement(f: () => void): () => void;
  /** Cesse d'écouter la fenêtre. */
  arreter(): void;
}

/** iPhone, iPod, iPad (iPadOS se présente comme un Mac, mais tactile). */
export const estIos = (n: OptionsInstallation['navigator'] = globalThis.navigator): boolean => {
  try {
    const ua = n?.userAgent ?? '';
    return /iphone|ipad|ipod/i.test(ua) || ((n?.platform === 'MacIntel' || /macintosh/i.test(ua)) && (n?.maxTouchPoints ?? 0) > 1);
  } catch { return false; }
};

/** Capte beforeinstallprompt et appinstalled ; à créer tôt. */
export function creerInstallation(o: OptionsInstallation = {}): Installation {
  const fen = o.fenetre ?? (globalThis as unknown as { window?: FenetrePwa }).window;
  const nav: OptionsInstallation['navigator'] = o.navigator ?? (globalThis.navigator as OptionsInstallation['navigator']);
  const appli = o.dansAppli ?? dansAppliParDefaut;
  let invite: InviteInstallation | null = null;
  const abonnes = new Set<() => void>();
  const prevenir = () => abonnes.forEach((f) => { try { f(); } catch { /* */ } });

  const surInvite = (e: Event) => { e.preventDefault(); invite = e as InviteInstallation; prevenir(); };
  const surInstallee = () => { invite = null; prevenir(); };
  try {
    fen?.addEventListener('beforeinstallprompt', surInvite);
    fen?.addEventListener('appinstalled', surInstallee);
  } catch { /* */ }

  const installee = () => {
    try {
      if (appli()) return true;
      // appelé sur la fenêtre (window.matchMedia détaché lève « Illegal invocation »)
      const mm = (q: string) => !!fen?.matchMedia?.(q).matches;
      return mm('(display-mode: standalone)') || mm('(display-mode: fullscreen)') || nav?.standalone === true;
    } catch { return false; }
  };

  return {
    installee,
    peutInstaller: () => !!invite && !installee(),
    aideIos: () => !installee() && estIos(nav),
    async installer() {
      const p = invite;
      if (!p || installee()) return 'indisponible';
      invite = null;
      try {
        await p.prompt();
        const choix = await p.userChoice;
        return choix?.outcome === 'accepted' ? 'acceptee' : 'refusee';
      } catch {
        return 'refusee';
      } finally {
        prevenir();
      }
    },
    async appliInstallee() {
      try { return !!(await nav?.getInstalledRelatedApps?.())?.length; } catch { return false; }
    },
    surChangement(f) { abonnes.add(f); return () => { abonnes.delete(f); }; },
    arreter() {
      try {
        fen?.removeEventListener('beforeinstallprompt', surInvite);
        fen?.removeEventListener('appinstalled', surInstallee);
      } catch { /* */ }
      abonnes.clear();
    },
  };
}
