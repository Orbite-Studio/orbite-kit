// orbite-kit/polyfills : n'ajoute que ce qui manque (navigateur récent : rien), et les versions ajoutées se comportent
// comme les natives.
import { afterEach, describe, expect, it } from 'vitest';
import { installerPolyfills } from '../src/polyfills';

type Objet = Record<string, unknown>;
const CIBLES: [Objet, string][] = [
  [Array.prototype as unknown as Objet, 'at'], [String.prototype as unknown as Objet, 'at'],
  [Object.getPrototypeOf(Int8Array.prototype) as Objet, 'at'],
  [Object as unknown as Objet, 'hasOwn'], [Object as unknown as Objet, 'fromEntries'],
  [Array.prototype as unknown as Objet, 'findLast'], [Array.prototype as unknown as Objet, 'findLastIndex'],
  [String.prototype as unknown as Objet, 'replaceAll'], [Promise as unknown as Objet, 'allSettled'],
  [AbortSignal as unknown as Objet, 'timeout'],
  // Node la range sur Crypto.prototype ; le polyfill l'ajoute à l'objet crypto lui-même
  [Object.getPrototypeOf(globalThis.crypto) as Objet, 'randomUUID'], [globalThis.crypto as unknown as Objet, 'randomUUID'],
];
const natifs = CIBLES.map(([c, k]) => Object.getOwnPropertyDescriptor(c, k));

/** Retire les natives, comme sur un Chrome 80. */
function commeChrome80() { for (const [c, k] of CIBLES) delete c[k]; }
afterEach(() => {
  CIBLES.forEach(([c, k], i) => { delete c[k]; if (natifs[i]) Object.defineProperty(c, k, natifs[i]!); });
});

describe('polyfills', () => {
  it('navigateur récent : rien d’ajouté', () => {
    expect(installerPolyfills()).toEqual([]);
  });
  it('ancien Chrome : tout ajouté une fois, non énumérable', () => {
    commeChrome80();
    const faits = installerPolyfills();
    expect(faits).toEqual(expect.arrayContaining(['Array.prototype.at', 'String.prototype.at', 'TypedArray.prototype.at', 'Object.hasOwn',
      'Object.fromEntries', 'Array.prototype.findLast', 'Array.prototype.findLastIndex', 'String.prototype.replaceAll',
      'Promise.allSettled', 'AbortSignal.timeout', 'crypto.randomUUID']));
    expect(faits).not.toContain('globalThis');
    expect(installerPolyfills()).toEqual([]);
    expect(Object.keys(Array.prototype)).toEqual([]);
    for (const x in []) throw new Error(`énumérable : ${x}`);
  });
  it('mêmes résultats que les natives', async () => {
    commeChrome80();
    installerPolyfills();
    const t = [1, 2, 3];
    expect([t.at(-1), t.at(0), t.at(5), t.at(-4)]).toEqual([3, 1, undefined, undefined]);
    expect(['abc'.at(-1), 'abc'.at(9)]).toEqual(['c', undefined]);
    expect(new Float32Array([1, 2]).at(-1)).toBe(2);
    expect([Object.hasOwn({ a: 1 }, 'a'), Object.hasOwn({}, 'toString')]).toEqual([true, false]);
    expect(Object.fromEntries([['a', 1], ['b', 2]])).toEqual({ a: 1, b: 2 });
    expect(Object.fromEntries(new Map([['x', 0]]))).toEqual({ x: 0 });
    // findLast : lib ES2023, absente de tsconfig (ES2022)
    const tl = t as unknown as { findLast(f: (x: number) => boolean): number | undefined; findLastIndex(f: (x: number) => boolean): number };
    expect([tl.findLast(x => x < 3), tl.findLastIndex(x => x > 5)]).toEqual([2, -1]);
    expect('a.b.c'.replaceAll('.', '$&$&')).toBe('a..b..c');
    expect('aXbX'.replaceAll(/x/gi, '-')).toBe('a-b-');
    expect(() => 'a'.replaceAll(/a/ as never, '')).toThrow(TypeError);
    expect(await Promise.allSettled([1, Promise.reject(new Error('n'))])).toMatchObject([
      { status: 'fulfilled', value: 1 }, { status: 'rejected', reason: { message: 'n' } }]);
    expect(crypto.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const s = AbortSignal.timeout(5);
    expect(s.aborted).toBe(false);
    await new Promise(r => setTimeout(r, 20));
    expect(s.aborted).toBe(true);
    expect((s.reason as Error).name).toBe('TimeoutError');
  });
});
