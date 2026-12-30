// CrazyGames SDK v3 — https://docs.crazygames.com/sdk/ (vérifié le 29/11/2026)
// Règles à retenir : seules leurs pubs ; midgame uniquement aux pauses naturelles (leur SDK plafonne à 1 / 3 min) ;
// couper le son quand la pub DÉMARRE ; jamais de récompense sur adError ; respecter settings.muteAudio ;
// pas de promo croisée d'autres jeux, pas de lien App Store/Play Store en jeu.
// Pendant le « Basic Launch » les pubs sont désactivées (adsDisabled) : le jeu doit tourner sans.
import { chargerScript, type Adaptateur } from './type.js';

type Rappels = { adStarted?: () => void; adFinished?: () => void; adError?: (e: { code: string; message: string }) => void };
interface CGSDK {
  init(): Promise<void>;
  environment: 'local' | 'crazygames' | 'disabled';
  ad: { requestAd(type: 'midgame' | 'rewarded', r: Rappels): void; hasAdblock(): Promise<boolean> };
  game: { gameplayStart(): void; gameplayStop(): void; loadingStart(): void; loadingStop(): void; happytime(): void; settings?: { muteAudio?: boolean } };
}
declare global { interface Window { CrazyGames?: { SDK: CGSDK } } }

export function crazygames(): Adaptateur {
  let sdk: CGSDK | undefined;
  const actif = () => sdk && sdk.environment !== 'disabled';
  const demander = (type: 'midgame' | 'rewarded', debut: () => void) =>
    new Promise<boolean>(ok => {
      if (!actif()) return ok(false);
      sdk!.ad.requestAd(type, { adStarted: debut, adFinished: () => ok(true), adError: () => ok(false) });
    });
  return {
    nom: 'crazygames',
    async init() {
      await chargerScript('https://sdk.crazygames.com/crazygames-sdk-v3.js');
      sdk = window.CrazyGames?.SDK;
      if (!sdk) throw new Error('SDK CrazyGames absent');
      await sdk.init();
      if (sdk.environment === 'disabled') throw new Error('hors de CrazyGames (environment=disabled)');
      sdk.game.loadingStart();
    },
    chargementFini: () => { if (actif()) sdk!.game.loadingStop(); },
    partieDebut: () => { if (actif()) sdk!.game.gameplayStart(); },
    partieFin: () => { if (actif()) sdk!.game.gameplayStop(); },
    pause: async debut => { await demander('midgame', debut); },
    recompense: debut => demander('rewarded', debut),
    joie: () => { if (actif()) sdk!.game.happytime(); },
    sonCoupe: () => !!sdk?.game.settings?.muteAudio,
  };
}
