// Fonctions de l'application Android (Capacitor) communes aux jeux : demande d'avis Google Play, rappel quotidien par
// notification locale, retour du rattachement au compte Orbite par App Link. Sur le web, tout est inerte.
//
// Le kit ne dépend d'aucun plugin : le jeu passe la fonction qui charge le sien (import dynamique), par exemple
//   charger: () => import('@capacitor-community/in-app-review').then(m => m.InAppReview)
// pour que le plugin ne soit chargé que dans l'application, et que les jeux sans application n'aient rien à installer.
import { estAndroid, estNatif } from './plateforme.js';
import type { CompteOrbite, RetourV3 } from './compte-v3.js';

type Chargeur<T> = () => Promise<T>;
const memo = <T>(f: Chargeur<T>): Chargeur<T> => { let p: Promise<T> | null = null; return () => (p ??= f()); };

// ———————————————————————————————————————————————————————————— avis

export interface PluginAvis { requestReview(): Promise<void> }
export interface OptionsAvis { charger: Chargeur<PluginAvis>; disponible?: () => boolean }

/**
 * Demande d'avis de Google Play (In-App Review). Google décide seul d'afficher la fenêtre (quota) et ne dit pas si un
 * avis a été laissé : ne rien promettre en échange, ne pas demander « avez-vous aimé ? » avant, et ne l'appeler qu'à
 * un moment calme (après une réussite).
 */
export function creerAvis(o: OptionsAvis) {
  const disponible = o.disponible ?? estAndroid;
  const charger = memo(o.charger);
  return {
    disponible,
    /** Ouvre (peut-être) la fenêtre d'avis. Ne lève jamais d'erreur. */
    async demander(): Promise<void> {
      if (!disponible()) return;
      try { await (await charger()).requestReview(); } catch { /* Play Store absent, hors ligne */ }
    },
  };
}

// ———————————————————————————————————————————————————————————— rappel quotidien

/** Ce que le kit utilise de @capacitor/local-notifications. */
export interface PluginNotifications {
  checkPermissions(): Promise<{ display: string }>;
  requestPermissions(): Promise<{ display: string }>;
  createChannel(c: { id: string; name: string; importance?: number; visibility?: number }): Promise<void>;
  cancel(o: { notifications: { id: number }[] }): Promise<void>;
  schedule(o: { notifications: unknown[] }): Promise<unknown>;
}

export interface OptionsRappel {
  charger: Chargeur<PluginNotifications>;
  /** Identifiant fixe : reprogrammer remplace le précédent. */
  id: number;
  /** Canal Android 8+ (identifiant) et son nom affiché dans les réglages du téléphone. */
  canal: string;
  nomCanal: string;
  /** Petite icône blanche du dossier android (res/drawable), par exemple 'ic_stat_tuileau'. */
  icone?: string;
  disponible?: () => boolean;
}

/** Heure et minute valides (0-23, 0-59), entières. */
export function horaire(heure: number, minute: number): { hour: number; minute: number } {
  const borne = (v: number, max: number) => Math.min(max, Math.max(0, Math.floor(Number.isFinite(v) ? v : 0)));
  return { hour: borne(heure, 23), minute: borne(minute, 59) };
}

/**
 * Rappel quotidien par notification locale, programmée sur le téléphone (rien ne part d'un serveur). Alarme inexacte :
 * pas de permission d'alarme exacte à déclarer.
 */
export function creerRappel(o: OptionsRappel) {
  const disponible = o.disponible ?? estNatif;
  const charger = memo(o.charger);
  let canalCree = false;
  return {
    disponible,
    /** Demande l'autorisation (Android 13+ : fenêtre du système). Vrai si accordée. */
    async autoriser(): Promise<boolean> {
      if (!disponible()) return false;
      try {
        const n = await charger();
        let { display } = await n.checkPermissions();
        if (display === 'prompt' || display === 'prompt-with-rationale') ({ display } = await n.requestPermissions());
        return display === 'granted';
      } catch { return false; }
    },
    /** Programme le rappel tous les jours à heure:minute (heure du téléphone). Remplace le précédent. */
    async programmer(heure: number, minute: number, titre: string, texte: string): Promise<void> {
      if (!disponible()) return;
      try {
        const n = await charger();
        if (!canalCree) {
          await n.createChannel({ id: o.canal, name: o.nomCanal, importance: 3, visibility: 1 }).catch(() => undefined);
          canalCree = true;
        }
        await n.cancel({ notifications: [{ id: o.id }] }).catch(() => undefined);
        await n.schedule({
          notifications: [{
            id: o.id, title: titre, body: texte, channelId: o.canal,
            ...(o.icone ? { smallIcon: o.icone } : {}),
            schedule: { on: horaire(heure, minute), repeats: true, allowWhileIdle: false },
          }],
        });
      } catch { /* autorisation refusée ou plugin absent : pas de rappel */ }
    },
    async annuler(): Promise<void> {
      if (!disponible()) return;
      try { await (await charger()).cancel({ notifications: [{ id: o.id }] }); } catch { /* */ }
    },
  };
}

// ———————————————————————————————————————————————————————————— retour d'App Link (compte Orbite v3)

/** Ce que le kit utilise de @capacitor/app. */
export interface PluginApp {
  addListener(e: 'appUrlOpen', f: (d: { url: string }) => void): Promise<{ remove(): Promise<void> }>;
  getLaunchUrl?(): Promise<{ url?: string } | undefined>;
}

export interface OptionsRetourApp {
  charger: Chargeur<PluginApp>;
  compte: Pick<CompteOrbite, 'terminerRetour'>;
  /** Résultat du rattachement (comme compte.terminerRetour() sur le web). */
  surRetour(r: RetourV3): void;
  disponible?: () => boolean;
}

/**
 * Dans l'application, orbitestudio.com renvoie le parent vers https://<site du jeu>/?orbite=retour&code=…, qu'Android
 * ouvre dans l'application (App Link, assetlinks.json sur le site du jeu). Cette fonction écoute ces adresses, et celle
 * qui a lancé l'application, et termine le rattachement. Renvoie de quoi arrêter l'écoute.
 */
export async function ecouterRetourApp(o: OptionsRetourApp): Promise<() => void> {
  if (!(o.disponible ?? estNatif)()) return () => {};
  const vus = new Set<string>();
  const traiter = async (url: string | undefined) => {
    if (!url || vus.has(url)) return;
    vus.add(url);
    const r = await o.compte.terminerRetour(url).catch(() => null);
    if (r) o.surRetour(r);
  };
  try {
    const app = await o.charger();
    const h = await app.addListener('appUrlOpen', (d) => { void traiter(d.url); });
    await traiter((await app.getLaunchUrl?.().catch(() => undefined))?.url);
    return () => { void h.remove().catch(() => undefined); };
  } catch { return () => {}; }
}
