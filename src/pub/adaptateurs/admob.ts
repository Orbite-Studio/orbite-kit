// AdMob dans une app Android Capacitor, via le plugin @capacitor-community/admob (v8).
// Doc du plugin : https://github.com/capacitor-community/admob
//
// La brique n'importe PAS le paquet npm : elle récupère le plugin natif auprès du runtime Capacitor
// (window.Capacitor.registerPlugin('AdMob')). Ainsi, les jeux web qui recopient la brique se construisent
// sans ce paquet. Le jeu packagé avec Capacitor, lui, doit l'installer : il contient le code natif.
//
// Règles Google à retenir :
// - Consentement : le formulaire UMP de Google s'affiche avant toute pub. Il est obligatoire pour l'EEE,
//   le Royaume-Uni et la Suisse. Le joueur doit pouvoir changer d'avis : voir confidentialite().
// - Pubs interstitielles uniquement aux pauses naturelles, jamais à l'ouverture de l'app ni pendant une partie.
//   Les règles du profil (regles.ts) s'en chargent.
// - Une récompense est donnée seulement sur l'événement « reward » de Google (ou, avec recompenseSurRetour, sur la
//   récompense renvoyée par showRewardVideoAd), jamais sur une erreur.
// - Tant que le compte AdMob n'existe pas : identifiants de TEST de Google (ci-dessous). Ne jamais cliquer sur
//   ses propres vraies pubs.
//
// Variables de build lues par défaut :
//   VITE_ADMOB_INTERSTITIEL  ca-app-pub-…/…  (pub de pause)
//   VITE_ADMOB_RECOMPENSE    ca-app-pub-…/…  (pub récompensée)
// Sans elles, ce sont les identifiants de test de Google. L'identifiant de l'APPLICATION (ca-app-pub-…~…)
// se règle côté natif, dans AndroidManifest.xml (com.google.android.gms.ads.APPLICATION_ID).
import { dansCapacitor, type Adaptateur } from './type.js';

/** Identifiants de test officiels de Google (Android) : https://developers.google.com/admob/android/test-ads */
export const ADMOB_TEST = {
  application: 'ca-app-pub-3940256099942544~3347511713',
  interstitiel: 'ca-app-pub-3940256099942544/1033173712',
  recompense: 'ca-app-pub-3940256099942544/5224354917',
} as const;

type Ecouteur = { remove(): Promise<void> | void };
type InfoConsentement = { status: 'REQUIRED' | 'NOT_REQUIRED' | 'OBTAINED' | 'UNKNOWN'; isConsentFormAvailable?: boolean; canRequestAds?: boolean; privacyOptionsRequirementStatus?: 'REQUIRED' | 'NOT_REQUIRED' | 'UNKNOWN' };

/** Sous-ensemble de l'API du plugin dont la brique se sert. */
export interface PluginAdMob {
  initialize(o?: { initializeForTesting?: boolean; testingDevices?: string[] }): Promise<void>;
  requestConsentInfo(o?: { debugGeography?: number; testDeviceIdentifiers?: string[] }): Promise<InfoConsentement>;
  showConsentForm(): Promise<InfoConsentement>;
  showPrivacyOptionsForm?(): Promise<void>;
  prepareInterstitial(o: { adId: string; isTesting?: boolean }): Promise<unknown>;
  showInterstitial(): Promise<void>;
  prepareRewardVideoAd(o: { adId: string; isTesting?: boolean; ssv?: SsvAdMob }): Promise<unknown>;
  showRewardVideoAd(): Promise<unknown>;
  addListener(evenement: string, f: (info?: unknown) => void): Promise<Ecouteur> | Ecouteur;
}

/** Vérification côté serveur (SSV) : Google rappelle le serveur du jeu avec ces valeurs (user_id, custom_data). */
export interface SsvAdMob { userId: string; customData?: string }

/** Noms des événements du plugin (InterstitialAdPluginEvents et RewardAdPluginEvents). */
export const EVT = {
  interShow: 'interstitialAdShowed',
  interFinie: 'interstitialAdDismissed',
  interEchec: 'interstitialAdFailedToShow',
  recShow: 'onRewardedVideoAdShowed',
  recFinie: 'onRewardedVideoAdDismissed',
  recEchec: 'onRewardedVideoAdFailedToShow',
  recGagnee: 'onRewardedVideoAdReward',
} as const;

export interface OptionsAdMob {
  interstitiel?: string;
  recompense?: string;
  /** Mode test de Google : forcé quand les identifiants sont ceux de test. */
  test?: boolean;
  /** Plugin injecté (tests) ; sinon pris dans le runtime Capacitor. */
  plugin?: PluginAdMob;
  /** Délai de chargement d'une pub avant d'abandonner (ms). */
  delaiChargementMs?: number;
  /**
   * SSV : valeurs à donner à la prochaine pub récompensée. Lues à son chargement, puis relues avant de l'afficher : si
   * elles ont changé (`${userId}|${customData}`), la pub est rechargée avec les nouvelles. Null : pas de SSV.
   */
  ssv?: () => SsvAdMob | null;
  /**
   * Compte aussi comme gagnée la récompense renvoyée par showRewardVideoAd() ({ type, amount }), en plus de l'événement
   * onRewardedVideoAdReward (au cas où l'événement arriverait après la fermeture, ou pas du tout). Le plugin v8 ne
   * résout cet appel qu'à la récompense (il le rejette à une fermeture avant la fin). Faux par défaut.
   */
  recompenseSurRetour?: boolean;
}

/** `{ type, amount }` renvoyé par showRewardVideoAd quand la récompense est gagnée. */
const estRecompense = (v: unknown): boolean => {
  const r = v as { type?: unknown; amount?: unknown } | null | undefined;
  return !!r && typeof r === 'object' && ((typeof r.amount === 'number' && r.amount > 0) || (typeof r.type === 'string' && r.type !== ''));
};

export function admob(o: OptionsAdMob = {}): Adaptateur & { confidentialiteDispo(): boolean; confidentialite(): Promise<void> } {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const inter = o.interstitiel ?? env.VITE_ADMOB_INTERSTITIEL ?? ADMOB_TEST.interstitiel;
  const rec = o.recompense ?? env.VITE_ADMOB_RECOMPENSE ?? ADMOB_TEST.recompense;
  const test = o.test ?? (inter === ADMOB_TEST.interstitiel || rec === ADMOB_TEST.recompense);
  const delai = o.delaiChargementMs ?? 8000;

  let p: PluginAdMob | undefined;
  let optionsConfidentialite = false;
  // Pub préchargée : une promesse par format, refaite après chaque affichage.
  let interPrete: Promise<boolean> | null = null;
  let recPrete: Promise<boolean> | null = null;
  /** SSV de la pub récompensée chargée. */
  let recSsv = '';
  const cleSsv = (x: SsvAdMob | null | undefined) => (x ? `${x.userId}|${x.customData ?? ''}` : '');
  const lireSsv = (): SsvAdMob | null => { try { return o.ssv?.() ?? null; } catch { return null; } };

  const charger = (f: () => Promise<unknown>) => {
    const essai = f().then(() => true, () => false);
    return Promise.race([essai, new Promise<boolean>(ok => setTimeout(() => ok(false), delai))]);
  };
  const precharger = () => {
    if (!p) return;
    interPrete ??= charger(() => p!.prepareInterstitial({ adId: inter, isTesting: test }));
    if (!recPrete) {
      const ssv = lireSsv();
      recSsv = cleSsv(ssv);
      recPrete = charger(() => p!.prepareRewardVideoAd({ adId: rec, isTesting: test, ...(ssv ? { ssv } : {}) }));
    }
  };

  /** Affiche une pub et attend sa fermeture. `debut` au vrai démarrage ; résout avec « récompense gagnée ». */
  async function montrer(format: 'inter' | 'rec', debut: () => void): Promise<boolean> {
    if (!p) return false;
    // pub récompensée chargée avec d'autres valeurs SSV (ou sans) : rechargée avec les bonnes
    if (format === 'rec' && o.ssv && cleSsv(lireSsv()) !== recSsv) { recPrete = null; precharger(); }
    const prete = format === 'inter' ? interPrete : recPrete;
    if (format === 'inter') interPrete = null; else recPrete = null;
    if (!(await (prete ?? Promise.resolve(false)))) { precharger(); return false; }
    const [show, finie, echec] = format === 'inter' ? [EVT.interShow, EVT.interFinie, EVT.interEchec] : [EVT.recShow, EVT.recFinie, EVT.recEchec];
    const ecouteurs: Ecouteur[] = [];
    let gagnee = false;
    try {
      await new Promise<void>(fin => {
        const ecouter = async (e: string, f: () => void) => { ecouteurs.push(await p!.addListener(e, f)); };
        void Promise.all([
          ecouter(show, debut),
          ecouter(finie, fin),
          ecouter(echec, fin),
          ...(format === 'rec' ? [ecouter(EVT.recGagnee, () => { gagnee = true; })] : []),
        ]).then(() => (format === 'inter' ? p!.showInterstitial() : p!.showRewardVideoAd()))
          .then((v) => { if (format === 'rec' && o.recompenseSurRetour && estRecompense(v)) gagnee = true; })
          .catch(() => fin());
      });
    } finally {
      for (const e of ecouteurs) void e.remove();
      precharger();
    }
    return format === 'rec' && gagnee;
  }

  return {
    nom: 'admob',
    // la pub couvre l'app (activité native) et se ferme à la main : pas de reprise forcée à 45 ou 90 s
    dureeMaxMs: 5 * 60_000,
    async init() {
      p = o.plugin ?? (dansCapacitor() ? window.Capacitor!.registerPlugin!<PluginAdMob>('AdMob') : undefined);
      if (!p) throw new Error('hors de l\'app Capacitor');
      // Consentement d'abord (UMP) : aucune requête de pub avant.
      let info = await p.requestConsentInfo();
      if (info.status === 'REQUIRED' && info.isConsentFormAvailable) info = await p.showConsentForm();
      optionsConfidentialite = info.privacyOptionsRequirementStatus === 'REQUIRED';
      // Seul un « oui » explicite autorise les pubs. Si le plugin ne renvoie pas canRequestAds, repli sur le statut
      // (consentement obtenu ou non requis) ; tout autre cas (undefined, REQUIRED, UNKNOWN) : pas de pub.
      const autorise = info.canRequestAds ?? (info.status === 'OBTAINED' || info.status === 'NOT_REQUIRED');
      if (autorise !== true) throw new Error('consentement : pubs non autorisées');
      await p.initialize({ initializeForTesting: test });
      precharger();
    },
    chargementFini() {},
    partieDebut() {},
    partieFin() {},
    pause: async debut => { await montrer('inter', debut); },
    recompense: debut => montrer('rec', debut),
    /** Le joueur peut-il revoir ses choix de consentement ? (obligatoire de proposer un bouton si oui) */
    confidentialiteDispo: () => optionsConfidentialite && !!p?.showPrivacyOptionsForm,
    confidentialite: async () => { await p?.showPrivacyOptionsForm?.(); },
  };
}
