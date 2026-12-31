// Blocs d'annonces AdMob d'un build (repris d'Enluminure et d'Écluse, src/natif/admob.ts) : les vrais blocs du jeu en
// production, ceux de test de Google en développement et dans les builds d'essai. Ne jamais afficher ni cliquer les
// vraies annonces pendant les essais : AdMob peut suspendre le compte. Les identifiants ne sont pas secrets.
//
//   import { blocsAdmob } from 'orbite-kit/pub/blocs';
//   const blocs = blocsAdmob({ recompense: 'ca-app-pub-…/…' }, import.meta.env);
//   initPub({ …, admob: blocs });
//
// L'identifiant d'APPLICATION (ca-app-pub-…~…) reste côté natif (android/app/src/main/res/values/strings.xml,
// admob_app_id) : il ne passe pas par ici.
import { ADMOB_TEST } from './adaptateurs/admob.js';

/** Vrais blocs du jeu ; un bloc absent (profil « calme » : pas d'interstitiel) reste celui de test et n'est pas montré. */
export interface VraisBlocs { interstitiel?: string; recompense?: string }

/** Blocs retenus, à passer tels quels en `admob` à initPub. `test` : mode test de Google. */
export interface BlocsAdmob { interstitiel: string; recompense: string; test: boolean }

type Env = Record<string, string | boolean | undefined>;

/** Modes de build qui ne montrent que des annonces de test (`pubtest`, `demo` par défaut). */
export const MODES_ESSAI: readonly string[] = ['pubtest', 'demo'];

/** Vrai pour un build d'essai, qui ne doit montrer que les annonces de test. */
export const buildEssai = (mode: string | undefined, modes: readonly string[] = MODES_ESSAI): boolean =>
  !!mode && modes.includes(mode);

const BLOC = /^ca-app-pub-\d{16}\/\d{10}$/;

/**
 * Blocs d'annonces pour ce build. Build d'essai : toujours les blocs de test, même si VITE_ADMOB_* sont réglées.
 * Production (`MODE` dans `modesProduction`, ['production'] par défaut ; Orbitum : ['production', 'android']) : les vrais blocs, que VITE_ADMOB_INTERSTITIEL / VITE_ADMOB_RECOMPENSE
 * remplacent si elles sont réglées ; ailleurs (développement) : les blocs de test, sauf VITE_ADMOB_*. Un identifiant
 * mal formé est remplacé par celui de test. `test` est vrai dès qu'un bloc utile (un vrai bloc donné) est de test.
 */
export function blocsAdmob(vrais: VraisBlocs, env: Env = {}, o: { modesEssai?: readonly string[]; modesProduction?: readonly string[] } = {}): BlocsAdmob {
  const mode = typeof env.MODE === 'string' ? env.MODE : undefined;
  if (buildEssai(mode, o.modesEssai)) return { interstitiel: ADMOB_TEST.interstitiel, recompense: ADMOB_TEST.recompense, test: true };
  // jamais d'après env.PROD : `vite build --mode android-test` est aussi un build de production
  const prod = !!mode && (o.modesProduction ?? ['production']).includes(mode);
  const choisir = (vrai: string | undefined, variable: unknown, test: string): string => {
    const v = typeof variable === 'string' && variable ? variable : prod ? vrai : undefined;
    return v && BLOC.test(v) ? v : test;
  };
  const interstitiel = choisir(vrais.interstitiel, env.VITE_ADMOB_INTERSTITIEL, ADMOB_TEST.interstitiel);
  const recompense = choisir(vrais.recompense, env.VITE_ADMOB_RECOMPENSE, ADMOB_TEST.recompense);
  // seuls les blocs que le jeu possède comptent : un interstitiel de test gardé en place (profil calme) n'est jamais montré
  const utiles: [string | undefined, string, string][] = [[vrais.interstitiel, interstitiel, ADMOB_TEST.interstitiel], [vrais.recompense, recompense, ADMOB_TEST.recompense]];
  const donnes = utiles.filter(([v]) => v);
  const test = donnes.length === 0 || donnes.some(([, choisi, t]) => choisi === t);
  return { interstitiel, recompense, test };
}
