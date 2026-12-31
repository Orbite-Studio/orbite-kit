// fetch avec un délai maximal (AbortController), repris des copies des jeux (calendrier distant, code d'accès,
// sauvegardes…) : un réseau mobile qui ne répond pas ne bloque jamais le jeu. Le délai couvre aussi la lecture du
// corps (json()), pas seulement les en-têtes.

export interface OptionsDelai {
  /** Délai maximal (ms) ; 8000 par défaut. */
  delaiMs?: number;
  /** fetch à utiliser ; par défaut globalThis.fetch, relu à chaque appel. */
  fetch?: typeof fetch;
}

/** Réponse lue : statut HTTP et corps JSON (null s'il est illisible). */
export interface ReponseJson<T = unknown> { ok: boolean; statut: number; corps: T | null }

/**
 * fetch qui abandonne après `delaiMs`, lecture du corps comprise (rejette alors, comme une coupure réseau). Le signal du
 * jeu est respecté aussi. Sans AbortController (vieux navigateurs), aucun délai.
 */
export async function fetchAvecDelai(url: string | URL, init: RequestInit = {}, o: OptionsDelai = {}): Promise<Response> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const externe = init.signal;
  const relayer = () => ctrl?.abort();
  if (externe) { if (externe.aborted) ctrl?.abort(); else externe.addEventListener?.('abort', relayer, { once: true }); }
  const t = setTimeout(() => ctrl?.abort(), o.delaiMs ?? 8000);
  try {
    // la minuterie n'est pas effacée au succès : elle borne aussi la lecture du corps (json(), text()), liée au même
    // signal ; un abandon après la lecture complète ne fait rien
    return await (o.fetch ?? globalThis.fetch)(url, { ...init, ...(ctrl ? { signal: ctrl.signal } : {}) });
  } catch (e) {
    clearTimeout(t);
    externe?.removeEventListener?.('abort', relayer);
    throw e;
  }
}

/**
 * Appel JSON borné : jamais d'exception. null : pas de réponse (réseau, délai). Sinon statut et corps (null si le
 * corps n'est pas du JSON), lecture du corps comprise dans le délai.
 */
export async function jsonAvecDelai<T = unknown>(url: string | URL, init: RequestInit = {}, o: OptionsDelai = {}): Promise<ReponseJson<T> | null> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const t = setTimeout(() => ctrl?.abort(), o.delaiMs ?? 8000);
  try {
    const r = await (o.fetch ?? globalThis.fetch)(url, { ...init, ...(ctrl ? { signal: ctrl.signal } : {}) });
    let corps: T | null = null;
    try { corps = (await r.json()) as T; } catch { corps = null; }
    return { ok: r.ok, statut: r.status, corps };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
