// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
describe('replaceChildren (Chrome 86)', () => {
  it('ajouté s’il manque : vide le nœud puis ajoute les nouveaux', async () => {
    const { installerPolyfills } = await import('../src/polyfills');
    const proto = Element.prototype as unknown as Record<string, unknown>;
    const avant = proto.replaceChildren;
    delete proto.replaceChildren;
    try {
      expect(installerPolyfills()).toContain('Element.prototype.replaceChildren');
      const d = document.createElement('div');
      d.append(document.createElement('i'), 'texte');
      (d as unknown as { replaceChildren(...n: unknown[]): void }).replaceChildren(document.createElement('b'), 'x');
      expect(d.innerHTML).toBe('<b></b>x');
      expect(Object.keys(Element.prototype)).not.toContain('replaceChildren');
    } finally { proto.replaceChildren = avant; }
  });
});
