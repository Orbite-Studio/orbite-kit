// Google H5 Games Ads (Ad Placement API) — https://developers.google.com/ad-placement (vérifié le 29/11/2026)
// À utiliser UNIQUEMENT sur notre propre site (orbitestudio). Demande un compte AdSense approuvé + l'accès H5 Games Ads.
// Pas dans l'app Android : Google réserve les apps à AdMob, et une TWA ne peut pas utiliser le pont AdMob/WebView.
// Identifiant éditeur : VITE_ADSENSE_CLIENT (ca-pub-…). Mode test : VITE_ADSENSE_TEST=on.
import { chargerScript, type Adaptateur } from './type.js';

type Placement = { breakStatus: string };
interface AdBreak {
  type: 'start' | 'pause' | 'next' | 'browse' | 'reward' | 'preroll';
  name: string;
  beforeAd?: () => void;
  afterAd?: () => void;
  beforeReward?: (montrer: () => void) => void;
  adDismissed?: () => void;
  adViewed?: () => void;
  adBreakDone?: (p: Placement) => void;
}
declare global { interface Window { adsbygoogle?: unknown[] } }

export function h5(client: string | undefined = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ADSENSE_CLIENT, test = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ADSENSE_TEST === 'on'): Adaptateur {
  const pousser = (o: object) => (window.adsbygoogle = window.adsbygoogle || []).push(o);
  let n = 0;
  return {
    nom: 'h5',
    async init() {
      if (!client) throw new Error('VITE_ADSENSE_CLIENT manquant');
      await chargerScript(`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`,
        { crossorigin: 'anonymous', 'data-ad-client': client, ...(test ? { 'data-adbreak-test': 'on' } : {}) });
      pousser({ preloadAdBreaks: 'on', sound: 'on' });
    },
    chargementFini() {},
    partieDebut() {},
    partieFin() {},
    pause: debut => new Promise<void>(ok => pousser({ type: 'next', name: `pause-${++n}`, beforeAd: debut, adBreakDone: () => ok() } satisfies AdBreak)),
    recompense: debut => new Promise<boolean>(ok => {
      let vue = false;
      pousser({
        type: 'reward', name: `recompense-${++n}`,
        // Le joueur a déjà cliqué sur notre bouton : on lance la pub directement.
        beforeReward: montrer => montrer(),
        beforeAd: debut,
        adViewed: () => { vue = true; },
        adDismissed: () => { vue = false; },
        adBreakDone: () => ok(vue),
      } satisfies AdBreak);
    }),
  };
}
