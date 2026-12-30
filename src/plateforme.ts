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
