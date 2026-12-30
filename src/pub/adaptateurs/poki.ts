// Poki — https://developers.poki.com/guide/sdk-html5 (vérifié le 29/11/2026)
// Règles Poki à retenir : seules leurs pubs, AUCUNE minuterie maison (Poki décide de la fréquence),
// pas d'achat intégré ni de bouton « sans pub », pas de comptes externes, liens via openExternalLink,
// un bouton « continuer » normal à côté de tout bouton récompensé (et ce dernier pas en vert).
import { chargerScript, type Adaptateur } from './type.js';

interface PokiSDK {
  init(): Promise<void>;
  gameLoadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  commercialBreak(debut?: () => void): Promise<void>;
  rewardedBreak(debut?: () => void): Promise<boolean>;
  openExternalLink(url: string): void;
}
declare global { interface Window { PokiSDK?: PokiSDK } }

export function poki(): Adaptateur {
  let sdk: PokiSDK | undefined;
  return {
    nom: 'poki',
    frequenceGeree: true,
    async init() {
      await chargerScript('https://game-cdn.poki.com/scripts/v2/poki-sdk.js');
      sdk = window.PokiSDK;
      if (!sdk) throw new Error('PokiSDK absent');
      await sdk.init(); // en cas d'échec (bloqueur), pub.ts bascule sur « aucune » et le jeu démarre quand même
    },
    chargementFini: () => sdk?.gameLoadingFinished(),
    partieDebut: () => sdk?.gameplayStart(),
    partieFin: () => sdk?.gameplayStop(),
    pause: async debut => { await sdk?.commercialBreak(debut); },
    recompense: async debut => (await sdk?.rewardedBreak(debut)) === true,
  };
}

/** Liens sortants : obligatoire sur Poki. */
export function lienExterne(url: string) {
  if (window.PokiSDK) window.PokiSDK.openExternalLink(url); else window.open(url, '_blank', 'noopener');
}
