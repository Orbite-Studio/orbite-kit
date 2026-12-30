// Où tourne le jeu : application Capacitor (Android, iOS) ou navigateur. Lu sur l'objet global que Capacitor injecte
// dans l'application : aucun import de @capacitor/core, le kit reste utilisable par un jeu qui n'en a pas.

type CapaciteurGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string };
const capacitor = (): CapaciteurGlobal | undefined =>
  (globalThis as { Capacitor?: CapaciteurGlobal }).Capacitor;

/** Application native (Capacitor), et non une page web ni une TWA. */
export function estNatif(): boolean {
  try { return !!capacitor()?.isNativePlatform?.(); } catch { return false; }
}

/** 'android', 'ios' ou 'web'. */
export function plateforme(): 'android' | 'ios' | 'web' {
  if (!estNatif()) return 'web';
  try {
    const p = capacitor()?.getPlatform?.();
    return p === 'android' || p === 'ios' ? p : 'web';
  } catch { return 'web'; }
}

export const estAndroid = (): boolean => plateforme() === 'android';

/** Appli Android en TWA (Trusted Web Activity) : référent android-app:// ou ?source=twa, retenu pour la session. */
export function estTwa(): boolean {
  try {
    const ss = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (ss?.getItem('orbite.twa') === '1') return true;
    const ref = String((globalThis as { document?: { referrer?: string } }).document?.referrer ?? '');
    const twa = ref.startsWith('android-app://') || new URLSearchParams(String(globalThis.location?.search ?? '')).get('source') === 'twa' ||
      // la Digital Goods API n'existe que dans une TWA (Baragouin)
      'getDigitalGoodsService' in globalThis;
    if (twa) ss?.setItem('orbite.twa', '1');
    return twa;
  } catch { return false; }
}

/** Dans une application (Capacitor natif, ou TWA Android) plutôt que dans un navigateur. */
export const dansAppli = (): boolean => estNatif() || estTwa();
