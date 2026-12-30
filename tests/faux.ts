// Outils de test : un faux Storage et un faux orbitestudio.com (mêmes règles que api/sauvegardes.mjs du site :
// révision, conflit 409 avec la sauvegarde actuelle, suppression avec trace).
export function fauxStorage(m = new Map<string, string>()) {
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

type Ligne = { revision: number; data: unknown; maj: string; supprime: boolean };

/** API du jeu + site en mémoire, pour les routes de sauvegarde (POST {api}/sauvegardes…). */
export function fauxServeur() {
  const lignes = new Map<string, Ligne>();
  let horloge = 0;
  let enPanne = false;
  let revoque = false;
  const appels: { url: string; corps: Record<string, unknown> }[] = [];
  const maj = () => new Date(Date.UTC(2026, 11, 30, 12, 0, ++horloge)).toISOString();
  const vue = (e: string, l: Ligne) => ({ emplacement: e, revision: l.revision, maj: l.maj, supprime: l.supprime, donnees: l.supprime ? null : l.data });
  const rep = (statut: number, c: unknown) => Promise.resolve(new Response(JSON.stringify(c), { status: statut }));
  const fetch = (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const corps = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> & { emplacement: string; revision: number; donnees: unknown };
    appels.push({ url, corps });
    if (enPanne) return Promise.reject(new TypeError('Failed to fetch'));
    if (revoque) return rep(200, { revoque: true });
    if (url.endsWith('/sauvegardes')) return rep(200, { sauvegardes: [...lignes].map(([e, l]) => vue(e, l)) });
    const l = lignes.get(corps.emplacement);
    if (url.endsWith('/ecrire')) {
      if ((l?.revision ?? 0) !== corps.revision) return rep(409, { erreur: 'conflit', sauvegarde: l ? vue(corps.emplacement, l) : null });
      lignes.set(corps.emplacement, { revision: corps.revision + 1, data: corps.donnees, maj: maj(), supprime: false });
      return rep(200, { revision: corps.revision + 1, maj: maj() });
    }
    if (url.endsWith('/supprimer')) {
      if (!l || l.supprime) return rep(200, { revision: l?.revision ?? 0 });
      if (l.revision !== corps.revision) return rep(409, { erreur: 'conflit', sauvegarde: vue(corps.emplacement, l) });
      lignes.set(corps.emplacement, { ...l, revision: l.revision + 1, data: null, supprime: true, maj: maj() });
      return rep(200, { revision: l.revision + 1 });
    }
    return rep(404, {});
  };
  return {
    lignes,
    appels,
    fetch: fetch as typeof globalThis.fetch,
    panne(v: boolean) { enPanne = v; },
    revoquer(v: boolean) { revoque = v; },
  };
}
