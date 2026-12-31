// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { copier, grilleEmoji, partager, texteEtLien, texteResultat } from '../src/partage';

const abandon = () => Object.assign(new Error('x'), { name: 'AbortError' });

describe('partage', () => {
  it('navigator.share avec titre, texte et lien', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await partager({ texte: 'Défi 3', titre: 'Teinte', url: 'https://t.fr', navigator: { share } })).toBe('partage');
    expect(share).toHaveBeenCalledWith({ text: 'Défi 3', title: 'Teinte', url: 'https://t.fr' });
  });

  it('feuille fermée : annule, sans copier', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const r = await partager({ texte: 'a', navigator: { share: () => Promise.reject(abandon()), clipboard: { writeText } } });
    expect(r).toBe('annule');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('autre erreur ou pas de share : copie texte et lien', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const r = await partager({ texte: 'a', url: 'https://x', navigator: { share: () => Promise.reject(new Error('NotAllowed')), clipboard: { writeText } } });
    expect(r).toBe('copie');
    expect(writeText).toHaveBeenCalledWith('a https://x');
    expect(await partager({ texte: 'b', navigator: { clipboard: { writeText } } })).toBe('copie');
  });

  it('echec quand rien ne marche', async () => {
    const doc = document.implementation.createHTMLDocument('');
    (doc as unknown as { execCommand: () => boolean }).execCommand = () => false;
    expect(await partager({ texte: 'a', navigator: { clipboard: { writeText: () => Promise.reject(new Error()) } }, document: doc })).toBe('echec');
  });

  it('fichier : canShare accepté, lien dans le texte', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const r = await partager({ texte: 'Score', url: 'https://f', fichier: { blob: new Blob(['x'], { type: 'image/png' }), nom: 'f.png' }, navigator: { share, canShare: () => true } });
    expect(r).toBe('partage');
    const d = share.mock.calls[0]![0] as ShareData;
    expect(d.files![0]!.name).toBe('f.png');
    expect(d.text).toBe('Score https://f');
  });

  it('fichier refusé : texte seul, ou téléchargement + copie', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const f = new File(['x'], 'o.png', { type: 'image/png' });
    expect(await partager({ texte: 't', fichier: f, navigator: { share, canShare: () => false } })).toBe('partage');
    expect(share).toHaveBeenCalledWith({ text: 't' });
    share.mockClear();
    const writeText = vi.fn().mockResolvedValue(undefined);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    expect(await partager({ texte: 't', fichier: f, telecharger: true, navigator: { share, canShare: () => false, clipboard: { writeText } } })).toBe('copie');
    expect(share).not.toHaveBeenCalled();
    expect(clic).toHaveBeenCalled();
    clic.mockRestore();
  });

  it('plugin natif dans l\'application, pas ailleurs', async () => {
    const plugin = { share: vi.fn().mockResolvedValue({}) };
    expect(await partager({ texte: 'a', url: 'u', natif: () => plugin, dansAppli: () => true, navigator: {} })).toBe('partage');
    expect(plugin.share).toHaveBeenCalledWith(expect.objectContaining({ text: 'a', url: 'u' }));
    plugin.share.mockRejectedValueOnce(new Error('Share canceled'));
    expect(await partager({ texte: 'a', natif: () => plugin, dansAppli: () => true, navigator: {} })).toBe('annule');
    plugin.share.mockClear();
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await partager({ texte: 'a', natif: () => plugin, dansAppli: () => false, navigator: { clipboard: { writeText } } })).toBe('copie');
    expect(plugin.share).not.toHaveBeenCalled();
  });

  it('plugin Capacitor rendu directement (proxy avec then) : jamais attendu, partage fait', async () => {
    const share = vi.fn().mockResolvedValue({});
    const proxy = { then() { /* le proxy Capacitor : ne se résout jamais */ }, share };
    expect(await partager({ texte: 'a', natif: () => proxy, dansAppli: () => true, navigator: {} })).toBe('partage');
    expect(share).toHaveBeenCalled();
  });

  it('plugin qui ne se charge pas : repli', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await partager({ texte: 'a', natif: () => Promise.reject(new Error('absent')), dansAppli: () => true, navigator: { clipboard: { writeText } } })).toBe('copie');
  });

  it('tactileSeulement : pas de feuille sur ordinateur', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await partager({ texte: 'a', tactileSeulement: true, navigator: { share, clipboard: { writeText } } })).toBe('copie');
    expect(share).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('copier : repli execCommand', async () => {
    const doc = document.implementation.createHTMLDocument('');
    const exec = vi.fn(() => true);
    (doc as unknown as { execCommand: () => boolean }).execCommand = exec;
    expect(await copier('z', { navigator: {}, document: doc })).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(doc.querySelector('textarea')).toBeNull();
  });

  it('texteEtLien, grilleEmoji, texteResultat', () => {
    expect(texteEtLien('a', 'u')).toBe('a u');
    expect(texteEtLien('voir u', 'u')).toBe('voir u');
    expect(texteEtLien('', 'u')).toBe('u');
    const g = grilleEmoji(3, 2, (x, y) => (x <= y ? '🟩' : '⬜'), { rogner: '⬜' });
    expect(g).toBe('🟩\n🟩🟩');
    expect(texteResultat('Titre', 'ligne', false, '', g, '', '')).toBe(`Titre\nligne\n\n${g}`);
    expect(texteResultat(null, '', 'a', undefined)).toBe('a');
  });
});
