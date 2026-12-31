// Version affichée dans le jeu et jointe aux mesures (« 1.4.2 »), et adresses de fichiers avec la version en
// paramètre : les fichiers de public/ ne sont pas renommés par Vite, sans quoi le navigateur garde l'ancien sprite.

/** Parties numériques d'une version : « v1.4.2-beta » → [1, 4, 2]. Ce qui n'est pas un nombre vaut 0. */
export function partiesVersion(v: string): number[] {
  const m = String(v ?? '').trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  return m.split('.').map((x) => { const n = parseInt(x, 10); return Number.isFinite(n) && n >= 0 ? n : 0; });
}

/** -1 si a < b, 0 si égales, 1 si a > b (« 1.10.0 » > « 1.9.3 » ; « 1.2 » = « 1.2.0 »). */
export function comparerVersions(a: string, b: string): -1 | 0 | 1 {
  const x = partiesVersion(a), y = partiesVersion(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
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
