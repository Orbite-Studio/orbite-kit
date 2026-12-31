import { describe, expect, it } from 'vitest';
import { creerLiaison } from '../src/serveur-compte';
import { creerCodeAcces } from '../src/examen';
import { creerStockage } from '../src/stockage';

const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(k: string, m: string) {
  const c = await crypto.subtle.importKey('raw', new TextEncoder().encode(k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', c, new TextEncoder().encode(m)));
}

describe('Plume & Pixel 0.8.2', () => {
  it('messageLien : les jetons déjà remis (lien|compte|joueur) sont reconnus', async () => {
    const l = creerLiaison({ jeu: 'plume', nom: 'Plume', secret: () => 's', cleLien: () => 'cle-edition', messageLien: (c, j) => `lien|${c}|${j}`, journal: () => {} });
    const ancien = b64url(await hmac('cle-edition', 'lien|C1|J1'));
    expect(await l.verifierLien('C1', 'J1', ancien)).toBe('ok');
    expect(await l.verifierLien('C1', 'J2', ancien)).toBe('invalide');
    expect(await l.jetonLien('C1', 'J1')).toBe(ancien);
  });

  it('examen : la saisie part au site sous sa forme canonique', async () => {
    let envoye: unknown;
    const f = (async (_u: string, init: RequestInit) => { envoye = JSON.parse(String(init.body)).code; return new Response(JSON.stringify({ ok: false }), { status: 200 }); }) as unknown as typeof fetch;
    const m = new Map<string, string>();
    const code = creerCodeAcces({ jeu: 'plume', fetch: f, stockage: creerStockage(() => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) })) });
    await code.essayer(' abcd efgh jklm ');
    expect(envoye).toBe('ABCD-EFGH-JKLM');
    await code.essayer('court');
    expect(envoye).toBe('court');
  });

  it('stockage.cles : énumère par préfixe, [] sans énumération', () => {
    const m = new Map([['plume.partie.1', 'a'], ['plume.partie.2', 'b'], ['autre', 'c']]);
    const brut = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
    expect(creerStockage(() => brut).cles!('plume.partie.').sort()).toEqual(['plume.partie.1', 'plume.partie.2']);
    expect(creerStockage(() => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} })).cles!()).toEqual([]);
  });
});
