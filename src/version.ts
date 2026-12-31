// Version affichée dans le jeu et jointe aux mesures (« 1.4.2 »), et adresses de fichiers avec la version en
// paramètre : les fichiers de public/ ne sont pas renommés par Vite, sans quoi le navigateur garde l'ancien sprite.

/** Parties numériques d'une version : « v1.4.2-beta » → [1, 4, 2]. Ce qui n'est pas un nombre vaut 0. */
export function partiesVersion(v: string): number[] {
  const m = String(v ?? '').trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  return m.split('.').map((x) => { const n = parseInt(x, 10); return Number.isFinite(n) && n >= 0 ? n : 0; });
}

const prerelease = (v: string) => /-/.test(String(v ?? '').trim().replace(/^v/i, '').split('+')[0] ?? '');

/**
 * -1 si a < b, 0 si égales, 1 si a > b (« 1.10.0 » > « 1.9.3 » ; « 1.2 » = « 1.2.0 ») ; à numéros égaux, une
 * préversion passe avant (« 1.0.0-beta » < « 1.0.0 »).
 */
export function comparerVersions(a: string, b: string): -1 | 0 | 1 {
  const x = partiesVersion(a), y = partiesVersion(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  const pa = prerelease(a), pb = prerelease(b);
  return pa === pb ? 0 : pa ? -1 : 1;
}

/** La version installée est plus ancienne que `minimum` (mise à jour à proposer). */
export const plusAncienne = (installee: string, minimum: string) => comparerVersions(installee, minimum) < 0;

/** Ajoute ?v=<version> (ou &v=) à une adresse, sans toucher à l'ancre ; version vide : adresse inchangée. */
export function urlVersionnee(url: string, version: string, param = 'v'): string {
  if (!version) return url;
  const i = url.indexOf('#');
  const base = i < 0 ? url : url.slice(0, i);
  const ancre = i < 0 ? '' : url.slice(i);
  return `${base}${base.includes('?') ? '&' : '?'}${encodeURIComponent(param)}=${encodeURIComponent(version)}${ancre}`;
}

/** versionName et versionCode lus dans android/app/build.gradle (texte), null s'ils manquent. */
export function versionGradle(texte: string): { versionName: string; versionCode: number } | null {
  const nom = /versionName\s*[=(]?\s*["']([^"']+)["']/.exec(texte)?.[1];
  const code = /versionCode\s*[=(]?\s*(\d+)/.exec(texte)?.[1];
  return nom && code ? { versionName: nom, versionCode: Number(code) } : null;
}

/**
 * Pour le test « version.ts = build.gradle » de chaque jeu : message d'écart, ou null si tout va bien.
 *   expect(ecartVersion(VERSION, readFileSync('android/app/build.gradle', 'utf8'))).toBeNull();
 */
export function ecartVersion(versionJeu: string, buildGradle: string): string | null {
  const g = versionGradle(buildGradle);
  if (!g) return 'build.gradle : versionName ou versionCode introuvable';
  // x, x.y ou x.y.z (Palissandre : « 1.6 »)
  if (!/^\d+(\.\d+){0,2}$/.test(versionJeu)) return `version du jeu mal formée : « ${versionJeu} » (attendu x.y.z, x.y ou x)`;
  return comparerVersions(versionJeu, g.versionName) === 0 && versionJeu === g.versionName ? null
    : `version du jeu « ${versionJeu} » ≠ versionName « ${g.versionName} » de build.gradle`;
}
