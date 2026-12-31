// @vitest-environment jsdom
// Point 4 de l'audit : blocs AdMob, fiche d'identité, fetch borné, version, compteur de performances.
import { describe, expect, it, vi } from 'vitest';
import { ADMOB_TEST } from '../src/pub/adaptateurs/admob';
import { blocsAdmob } from '../src/pub/blocs';
import { adresse, initiale, lireMarque } from '../src/marque';
import { fetchAvecDelai, jsonAvecDelai } from '../src/reseau';
import { ecartVersion, versionGradle } from '../src/version';
import { creerCompteurPerf, perfDemandee } from '../src/perf';

const VRAI = 'ca-app-pub-6049300204329137/9774664530';

describe('blocsAdmob', () => {
  it('production : vrais blocs ; développement : test ; essai : toujours test', () => {
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'production' })).toEqual({ interstitiel: ADMOB_TEST.interstitiel, recompense: VRAI, test: false });
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'development' })).toMatchObject({ recompense: ADMOB_TEST.recompense, test: true });
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'pubtest', VITE_ADMOB_RECOMPENSE: VRAI })).toMatchObject({ recompense: ADMOB_TEST.recompense, test: true });
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'development', VITE_ADMOB_RECOMPENSE: VRAI }).test).toBe(false);
    expect(blocsAdmob({ recompense: 'faux' }, { MODE: 'production' })).toMatchObject({ recompense: ADMOB_TEST.recompense, test: true });
    const android = { modesProduction: ['production', 'android'] };
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'android', PROD: true }, android)).toMatchObject({ recompense: VRAI, test: false });
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'android-test', PROD: true }, android)).toMatchObject({ recompense: ADMOB_TEST.recompense, test: true });
    expect(blocsAdmob({ recompense: VRAI }, { MODE: 'android', PROD: true })).toMatchObject({ test: true });
  });
});

describe('marque', () => {
  it('lit marque.json, nom et site obligatoires, champs du jeu gardés', () => {
    const m = lireMarque({ nom: ' Écluse ', site: 'https://ecluse.orbitestudio.com/', couleurTheme: 'bleu', profilPub: 'casual', lettre: 'E' });
    expect(m).toMatchObject({ nom: 'Écluse', site: 'ecluse.orbitestudio.com', lienPartage: 'ecluse.orbitestudio.com', profilPub: 'casual', lettre: 'E' });
    expect(m.couleurTheme).toBeUndefined();
    expect(() => lireMarque({ site: 'x.fr' })).toThrow();
    expect(lireMarque({ nom: 'Naguère' })).toMatchObject({ site: '', lienPartage: '' });
    expect(adresse('')).toBe('');
    expect(initiale('Écluse')).toBe('E');
    expect(adresse('ecluse.orbitestudio.com')).toBe('https://ecluse.orbitestudio.com');
  });
});

describe('reseau', () => {
  it('délai dépassé : rejet (fetch) ou null (json), corps compris', async () => {
    vi.useFakeTimers();
    const lent: typeof fetch = (_u, init) => new Promise((_ok, non) => init?.signal?.addEventListener('abort', () => non(new DOMException('a', 'AbortError'))));
    const p = fetchAvecDelai('https://x', {}, { delaiMs: 100, fetch: lent });
    const q = jsonAvecDelai('https://x', {}, { delaiMs: 100, fetch: lent });
    vi.advanceTimersByTime(150);
    await expect(p).rejects.toThrow();
    expect(await q).toBeNull();
    vi.useRealTimers();
    const bon: typeof fetch = async () => new Response('{"a":1}', { status: 201 });
    expect(await jsonAvecDelai('https://x', {}, { fetch: bon })).toEqual({ ok: true, statut: 201, corps: { a: 1 } });
    const pasJson: typeof fetch = async () => new Response('<html>', { status: 502 });
    expect(await jsonAvecDelai('https://x', {}, { fetch: pasJson })).toEqual({ ok: false, statut: 502, corps: null });
  });
});

describe('version et build.gradle', () => {
  const gradle = 'android {\n  defaultConfig {\n    versionCode 1042\n    versionName "1.4.2"\n  }\n}';
  it('lit build.gradle (Groovy et Kotlin) et compare', () => {
    expect(versionGradle(gradle)).toEqual({ versionName: '1.4.2', versionCode: 1042 });
    expect(versionGradle('versionCode = 7\nversionName = "2.0.0"')).toEqual({ versionName: '2.0.0', versionCode: 7 });
    expect(ecartVersion('1.4.2', gradle)).toBeNull();
    expect(ecartVersion('1.4.3', gradle)).toMatch(/≠/);
    expect(ecartVersion('1.4', gradle)).toMatch(/≠/);
    expect(ecartVersion('1.4.2', 'rien')).toMatch(/introuvable/);
  });
});

describe('compteur de performances', () => {
  it('affiche i/s et l\'extra, classe lent, retiré', () => {
    let t = 0;
    const c = creerCompteurPerf({ maintenant: () => t, extra: () => 'Riches' });
    c.afficher(true);
    for (let i = 0; i < 40; i++) { t += 25; c.image(); }
    const el = document.querySelector('.perf')!;
    expect(el.textContent).toMatch(/^40 i\/s · 25\.0 ms · max 25 · Riches$/);
    expect(el.classList.contains('lent')).toBe(true);
    c.afficher(false);
    expect(document.querySelector('.perf')).toBeNull();
    expect(perfDemandee('?fps=1')).toBe(true);
    expect(perfDemandee('?fps=0')).toBe(false);
  });
});

describe('fetchAvecDelai borne la lecture du corps', () => {
  it('corps qui traîne : abandon au délai', async () => {
    vi.useFakeTimers();
    const lentCorps: typeof fetch = async (_u, init) => ({
      ok: true, status: 200,
      json: () => new Promise((_ok, non) => init?.signal?.addEventListener('abort', () => non(new DOMException('a', 'AbortError')))),
    }) as unknown as Response;
    const r = await fetchAvecDelai('https://x', {}, { delaiMs: 100, fetch: lentCorps });
    const corps = r.json();
    vi.advanceTimersByTime(150);
    await expect(corps).rejects.toThrow();
    vi.useRealTimers();
  });
});

describe('ecartVersion x.y (Palissandre)', () => {
  it('1.6 = 1.6, 1.6 ≠ 1.6.0, 1.6.a refusée', () => {
    const g = (v: string) => `versionCode 12\n        versionName "${v}"`;
    expect(ecartVersion('1.6', g('1.6'))).toBeNull();
    expect(ecartVersion('2', g('2'))).toBeNull();
    expect(ecartVersion('1.6', g('1.6.0'))).toMatch(/≠/);
    expect(ecartVersion('1.6.a', g('1.6.a'))).toMatch(/mal formée/);
  });
});
