// GameDistribution — https://github.com/GameDistribution/GD-HTML5/wiki (vérifié le 29/11/2026)
// Règles à retenir : pub seulement après une action du joueur (clic/toucher), jamais en partie,
// son coupé pendant la pub ; le SDK plafonne lui-même la fréquence ; récompensées à activer dans leur panneau.
// L'identifiant du jeu vient de la variable de build VITE_GD_GAME_ID.
import { type Adaptateur } from './type.js';

interface GDSDK { showAd(type?: 'rewarded'): Promise<void>; preloadAd(type: 'rewarded'): Promise<void> }
declare global { interface Window { GD_OPTIONS?: unknown; gdsdk?: GDSDK } }

export function gamedistribution(gameId: string | undefined = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GD_GAME_ID): Adaptateur {
  let surDebut: (() => void) | null = null;
  let recompenseVue = false;
  const sdk = () => (typeof window.gdsdk !== 'undefined' && typeof window.gdsdk.showAd === 'function' ? window.gdsdk : undefined);
  const prechargerRecompense = () => sdk()?.preloadAd('rewarded').catch(() => {});
  return {
    nom: 'gamedistribution',
    init() {
      if (!gameId) return Promise.reject(new Error('VITE_GD_GAME_ID manquant'));
      return new Promise<void>((ok, ko) => {
        window.GD_OPTIONS = {
          gameId,
          onEvent(e: { name: string }) {
            if (e.name === 'SDK_READY') prechargerRecompense();
            if (e.name === 'SDK_GAME_PAUSE') { surDebut?.(); surDebut = null; }
            if (e.name === 'SDK_REWARDED_WATCH_COMPLETE') recompenseVue = true;
          },
        };
        const s = document.createElement('script');
        s.id = 'gamedistribution-jssdk';
        s.src = 'https://html5.api.gamedistribution.com/main.min.js';
        s.onload = () => ok();
        s.onerror = () => ko(new Error('SDK GameDistribution non chargé'));
        document.head.appendChild(s);
      });
    },
    chargementFini() {},
    partieDebut() {},
    partieFin() {},
    async pause(debut) {
      surDebut = debut;
      try { await sdk()?.showAd(); } catch { /* pas de pub : on continue */ } finally { surDebut = null; }
    },
    async recompense(debut) {
      surDebut = debut; recompenseVue = false;
      try { await sdk()?.showAd('rewarded'); } catch { recompenseVue = false; } finally { surDebut = null; }
      prechargerRecompense();
      return recompenseVue;
    },
  };
}
