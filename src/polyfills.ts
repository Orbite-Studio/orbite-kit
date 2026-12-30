// Compatibilité avec les anciens Chrome et WebView Android (Chrome 69 à 80 : appareils de test de Google Play, vieux
// téléphones), reprise de src/compat.ts d'Orbitum : Survivors.
//
// Vite ne transpile que la syntaxe (build.target, p. ex. ['es2020', 'chrome80']), jamais les méthodes : `t.at(-1)` reste
// tel quel dans le bundle et plante (« ….at is not a function ») sur un Chrome d'avant 92. Ce module définit les méthodes
// récentes qui manquent, et seulement si elles manquent : sur un navigateur récent, il ne fait rien.
//
// À importer EN PREMIER dans le point d'entrée du jeu (avant tout autre import, pour couvrir aussi les bibliothèques) :
//   import 'orbite-kit/polyfills';
// Pas de dépendance. Pas de structuredClone (une copie fidèle ne tient pas en quelques lignes : ne pas l'utiliser dans
// un jeu qui vise ces téléphones), ni de syntaxe (??=, ?., #privé : affaire de build.target).

type Objet = Record<string, unknown>;

/** Ajoute `nom` à `cible` s'il n'y est pas, non énumérable (comme les méthodes natives). Rend vrai s'il l'a ajouté. */
function definir(cible: object | undefined, nom: string, valeur: unknown): boolean {
  if (!cible || (cible as Objet)[nom] !== undefined) return false;
  try {
    Object.defineProperty(cible, nom, { value: valeur, configurable: true, writable: true, enumerable: false });
    return true;
  } catch { return false; }
}

/** Index relatif façon `at()` : négatif = depuis la fin ; undefined hors limites. */
function indexAt(longueur: number, n: unknown): number | undefined {
  let i = Math.trunc(Number(n)) || 0;
  if (i < 0) i += longueur;
  return i < 0 || i >= longueur ? undefined : i;
}

function at(this: ArrayLike<unknown>, n: unknown) {
  const o = Object(this) as ArrayLike<unknown>;
  const i = indexAt(o.length >>> 0, n);
  return i === undefined ? undefined : o[i];
}

/** L'objet global, même sans `globalThis` (Chrome 70 et avant). */
function global(): Objet {
  if (typeof globalThis !== 'undefined') return globalThis as unknown as Objet;
  if (typeof self !== 'undefined') return self as unknown as Objet;
  if (typeof window !== 'undefined') return window as unknown as Objet;
  return {};
}

/** Installe ce qui manque et rend les noms ajoutés (vide sur un navigateur récent). Appelée à l'import ; sans effet
 *  la deuxième fois. */
export function installerPolyfills(): string[] {
  const g = global();
  const faits: string[] = [];
  const ajout = (nom: string, cible: object | undefined, cle: string, valeur: unknown) => {
    if (definir(cible, cle, valeur)) faits.push(nom);
  };

  // globalThis (Chrome 71)
  ajout('globalThis', g, 'globalThis', g);

  // at() : tableaux, textes, tableaux typés (Chrome 92)
  ajout('Array.prototype.at', Array.prototype, 'at', at);
  ajout('String.prototype.at', String.prototype, 'at', function (this: unknown, n: unknown) {
    const s = String(this);
    const i = indexAt(s.length, n);
    return i === undefined ? undefined : s.charAt(i);
  });
  if (typeof Int8Array !== 'undefined') ajout('TypedArray.prototype.at', Object.getPrototypeOf(Int8Array.prototype) as object, 'at', at);

  // Object.hasOwn (Chrome 93), Object.fromEntries (Chrome 73)
  ajout('Object.hasOwn', Object, 'hasOwn', (o: object, cle: PropertyKey) => Object.prototype.hasOwnProperty.call(Object(o), cle));
  ajout('Object.fromEntries', Object, 'fromEntries', (paires: Iterable<readonly [PropertyKey, unknown]>) => {
    const r: Record<PropertyKey, unknown> = {};
    for (const [k, v] of paires) r[k] = v;
    return r;
  });

  // findLast / findLastIndex (Chrome 97)
  type Test = (v: unknown, i: number, t: unknown) => unknown;
  ajout('Array.prototype.findLast', Array.prototype, 'findLast', function (this: ArrayLike<unknown>, test: Test, ceci?: unknown) {
    const o = Object(this) as ArrayLike<unknown>;
    for (let i = (o.length >>> 0) - 1; i >= 0; i--) if (test.call(ceci, o[i], i, o)) return o[i];
    return undefined;
  });
  ajout('Array.prototype.findLastIndex', Array.prototype, 'findLastIndex', function (this: ArrayLike<unknown>, test: Test, ceci?: unknown) {
    const o = Object(this) as ArrayLike<unknown>;
    for (let i = (o.length >>> 0) - 1; i >= 0; i--) if (test.call(ceci, o[i], i, o)) return i;
    return -1;
  });

  // String.prototype.replaceAll (Chrome 85)
  ajout('String.prototype.replaceAll', String.prototype, 'replaceAll', function (this: unknown, motif: string | RegExp, rempl: unknown) {
    const s = String(this);
    if (motif instanceof RegExp) {
      if (!motif.flags.includes('g')) throw new TypeError('replaceAll : expression régulière sans le drapeau g');
      return s.replace(motif, rempl as string);
    }
    // motif texte : échappé puis remplacé partout ($&, $1… et fonctions se comportent comme en natif)
    return s.replace(new RegExp(String(motif).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), rempl as string);
  });

  // Promise.allSettled (Chrome 76)
  ajout('Promise.allSettled', Promise, 'allSettled', (l: Iterable<unknown>) => Promise.all(Array.from(l, p => Promise.resolve(p).then(
    value => ({ status: 'fulfilled', value }),
    reason => ({ status: 'rejected', reason }),
  ))));

  // AbortSignal.timeout (Chrome 103 ; le kit s'en sert dans achats) : AbortController existe depuis Chrome 66
  const A = g.AbortSignal as object | undefined;
  const C = g.AbortController as (new () => AbortController) | undefined;
  if (A && C) ajout('AbortSignal.timeout', A, 'timeout', (ms: number) => {
    const c = new C();
    setTimeout(() => {
      let raison: unknown;
      try { raison = new DOMException('signal timed out', 'TimeoutError'); } catch { raison = new Error('TimeoutError'); }
      c.abort(raison);
    }, ms);
    return c.signal;
  });

  // crypto.randomUUID (Chrome 92), sur crypto.getRandomValues
  const cr = g.crypto as { getRandomValues?: (a: Uint8Array) => Uint8Array } | undefined;
  if (cr?.getRandomValues) ajout('crypto.randomUUID', cr, 'randomUUID', () => {
    const o = cr.getRandomValues!(new Uint8Array(16));
    o[6] = (o[6]! & 0x0f) | 0x40;
    o[8] = (o[8]! & 0x3f) | 0x80;
    const h = Array.from(o, x => (x + 0x100).toString(16).slice(1)).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  });

  // replaceChildren (Chrome 86) : Element, Document, DocumentFragment (Enluminure, PixiJS)
  type Parent = { lastChild: unknown; removeChild(n: unknown): unknown; append(...n: unknown[]): void };
  function replaceChildren(this: Parent, ...noeuds: unknown[]) {
    while (this.lastChild) this.removeChild(this.lastChild);
    this.append(...noeuds);
  }
  for (const nom of ['Element', 'Document', 'DocumentFragment']) {
    const c = g[nom] as { prototype?: object } | undefined;
    if (c?.prototype) ajout(`${nom}.prototype.replaceChildren`, c.prototype, 'replaceChildren', replaceChildren);
  }

  return faits;
}

installerPolyfills();
