// @vitest-environment node
// Plugins Vite (vite/index.mjs) : hooks appelés à la main, sur un faux jeu dans un dossier temporaire. Les empreintes
// et le manifeste sont comparés au code que les jeux avaient dans leur vite.config.ts (repris ici tel quel).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PluginOption } from 'vite';
import {
  calculerEmpreinte, empreinteSprites, evenementsJson, faviconInitiale, initialeDe, marque, marqueurAchatsSimules,
  lireMarque, pluginsOrbite, type PluginOrbite,
} from '../vite/index.mjs';

// Modules de Node chargés sans leurs types (le kit n'a pas @types/node : tsconfig « types: [] »).
const node = (m: string): Promise<any> => import(m);
const { createHash } = await node('node:crypto');
const { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = await node('node:fs');
const { tmpdir } = await node('node:os');
const { join } = await node('node:path');
const { pathToFileURL } = await node('node:url');

let racine = '';
const MARQUE = { nom: 'Écluse', description: 'Un jeu de canaux', site: 'ecluse.orbitestudio.com', couleurTheme: '#123456', titreStore: 'Écluse : canaux' };

beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), 'orbite-vite-'));
  writeFileSync(join(racine, 'marque.json'), JSON.stringify(MARQUE));
  writeFileSync(join(racine, 'package.json'), JSON.stringify({ version: '1.4.2' }));
  mkdirSync(join(racine, 'public/sprites/decor'), { recursive: true });
  writeFileSync(join(racine, 'public/sprites/roue.png'), 'roue');
  writeFileSync(join(racine, 'public/sprites/barque.png'), 'barque');
  writeFileSync(join(racine, 'public/sprites/decor/arbre.png'), 'arbre');
  mkdirSync(join(racine, 'src/evenements'), { recursive: true });
  writeFileSync(join(racine, 'src/evenements/calendrier.json'), '{"evenements":[]}\n');
});
afterAll(() => rmSync(racine, { recursive: true, force: true }));

/** Fait tourner generateBundle et rend les fichiers émis. */
function emis(p: PluginOrbite): Record<string, string> {
  const sortie: Record<string, string> = {};
  p.generateBundle!.call({ emitFile: (f) => { sortie[f.fileName] = String(f.source); return f.fileName; } });
  return sortie;
}

/** Faux serveur de développement : chemin → réponse. */
function servi(p: PluginOrbite): Record<string, { type: string; corps: string }> {
  const routes: Record<string, { type: string; corps: string }> = {};
  p.configureServer!({ middlewares: { use: (chemin, g) => {
    let type = '';
    g({}, { setHeader: (_n, v) => { type = v; }, end: (c) => { routes[chemin] = { type, corps: String(c) }; } });
  } } });
  return routes;
}

describe('marque', () => {
  it('lit marque.json comme orbite-kit/marque', () => {
    expect(lireMarque({ nom: ' Écluse ', site: 'https://ecluse.orbitestudio.com/', couleurTheme: 'rouge', autre: 1 }))
      .toEqual({ nom: 'Écluse', description: '', site: 'ecluse.orbitestudio.com', lienPartage: 'ecluse.orbitestudio.com', autre: 1 });
    expect(lireMarque({ nom: 'A', site: 'a.fr', lienPartage: 'http://b.fr/x/' }).lienPartage).toBe('b.fr/x');
    expect(lireMarque({ nom: 'A' })).toMatchObject({ site: '', lienPartage: '' });
    expect(() => marque({ marque: { site: 'a.fr' } })).toThrow(/nom/);
  });

  it('remplace les jetons de index.html', () => {
    const p = marque({ racine });
    expect(p.transformIndexHtml!('<title>%NOM%</title>%TITRE%|%DESCRIPTION%|%COULEUR%|%INITIALE%|%AUTRE%'))
      .toBe('<title>Écluse</title>Écluse : canaux|Un jeu de canaux|#123456|E|%AUTRE%');
    expect(marque({ racine, jetons: { '%AUTRE%': 'x' } }).transformIndexHtml!('%AUTRE%')).toBe('x');
    // sans titreStore, %TITRE% reste tel quel (comme les jeux qui ne le remplaçaient pas)
    expect(marque({ marque: { nom: 'A', site: 'a.fr', couleurTheme: '#000000' }, defineVersion: false }).transformIndexHtml!('%TITRE%')).toBe('%TITRE%');
  });

  it('définit __VERSION__ depuis package.json', () => {
    expect(marque({ racine }).config!()).toEqual({ define: { __VERSION__: '"1.4.2"' } });
    expect(marque({ racine, defineVersion: false }).config!()).toBeNull();
  });

  it('manifeste et favicon identiques à ceux d’Interligne', () => {
    const favicon = faviconInitiale(initialeDe(MARQUE.nom), { fond: '#f4eee2', cadre: '#b48a35', lettre: '#9e2f25' });
    // code d'Interligne (vite.config.ts) repris tel quel
    const initiale = MARQUE.nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase();
    const attendu = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#f4eee2"/>`
      + `<rect x="6" y="6" width="52" height="52" fill="none" stroke="#b48a35" stroke-width="2"/>`
      + `<text x="32" y="47" font-family="Georgia, serif" font-size="42" font-weight="700" text-anchor="middle" fill="#9e2f25">${initiale}</text></svg>`;
    expect(favicon).toBe(attendu);
    const manifeste = JSON.stringify({
      name: MARQUE.nom, short_name: MARQUE.nom, lang: 'fr', start_url: '/', display: 'standalone', orientation: 'portrait',
      background_color: MARQUE.couleurTheme, theme_color: MARQUE.couleurTheme,
      icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' }],
    }, null, 1);
    const p = marque({ racine, favicon });
    expect(emis(p)).toEqual({ 'manifest.webmanifest': manifeste, 'favicon.svg': favicon });
    expect(servi(p)).toEqual({
      '/favicon.svg': { type: 'image/svg+xml', corps: favicon },
      '/manifest.webmanifest': { type: 'application/manifest+json', corps: manifeste },
    });
  });

  it('manifeste : champs remplacés, fonction, ou aucun', () => {
    const lu = (p: PluginOrbite) => JSON.parse(emis(p)['manifest.webmanifest']!);
    const guinguelune = lu(marque({ racine }));
    expect(guinguelune.icons).toEqual([192, 512].map((t) => ({ src: `/icone-${t}.png`, sizes: `${t}x${t}`, type: 'image/png' })));
    const tonnelle = lu(marque({ racine, manifeste: { orientation: 'any', icons: [{ src: '/sprites/icone-192.png', sizes: '192x192', type: 'image/png' }] } }));
    expect(Object.keys(tonnelle)).toEqual(['name', 'short_name', 'lang', 'start_url', 'display', 'orientation', 'background_color', 'theme_color', 'icons']);
    expect(tonnelle.orientation).toBe('any');
    expect(lu(marque({ racine, manifeste: (m) => ({ name: m.titreStore }) }))).toEqual({ name: 'Écluse : canaux' });
    const sans = marque({ racine, manifeste: false });
    expect(emis(sans)).toEqual({});
    expect(servi(sans)).toEqual({});
  });
});

/** Empreinte telle que la calculaient Interligne, Enluminure, Mosaïste, Teinte, Tonnelle, Tuileau. */
function empreinteDesJeux(dossierJeu: string): string {
  const h = createHash('sha1');
  const dossier = new URL('./public/sprites/', pathToFileURL(dossierJeu + '/'));
  for (const f of readdirSync(dossier, { recursive: true, withFileTypes: true }).filter((e: any) => e.isFile())
    .map((e: any) => `${e.parentPath ?? e.path}/${e.name}`).sort()) {
    h.update(f.replace(/.*public[\\/]sprites/, '')).update(readFileSync(f));
  }
  return h.digest('hex').slice(0, 10);
}

/** Empreinte telle que la calculait Guinguelune. */
function empreinteGuinguelune(dossierJeu: string): string {
  const h = createHash('sha1'), d = new URL('./public/sprites/', pathToFileURL(dossierJeu + '/'));
  for (const f of readdirSync(d).sort()) h.update(f).update(readFileSync(new URL(f, d)));
  return h.digest('hex').slice(0, 10);
}

describe('empreinteSprites', () => {
  it('même empreinte que les jeux', () => {
    expect(calculerEmpreinte({ racine })).toBe(empreinteDesJeux(racine));
    expect(calculerEmpreinte({ racine })).toMatch(/^[0-9a-f]{10}$/);
    expect(calculerEmpreinte({ racine, dossier: 'absent' })).toBe('0');
    // Guinguelune : premier niveau seulement (son dossier n'a pas de sous-dossier)
    const plat = mkdtempSync(join(tmpdir(), 'orbite-vite-plat-'));
    mkdirSync(join(plat, 'public/sprites'), { recursive: true });
    writeFileSync(join(plat, 'public/sprites/b.png'), 'b');
    writeFileSync(join(plat, 'public/sprites/a.png'), 'a');
    expect(calculerEmpreinte({ racine: plat, parcours: 'plat' })).toBe(empreinteGuinguelune(plat));
    rmSync(plat, { recursive: true, force: true });
  });

  it('change quand un sprite change', () => {
    const avant = calculerEmpreinte({ racine });
    writeFileSync(join(racine, 'public/sprites/decor/arbre.png'), 'arbre2');
    expect(calculerEmpreinte({ racine })).not.toBe(avant);
  });

  it('define et CSS', () => {
    const p = empreinteSprites({ racine, empreinte: 'abc' });
    expect(p.enforce).toBe('pre');
    expect(p.config!()).toEqual({ define: { __SPRITES_V__: '"abc"' } });
    expect(p.transform!(`a{background:url('/sprites/roue.png')} b{background:url(/sprites/x.png?y)} c{background:url("/img/z.png")}`, 'a.css'))
      .toBe(`a{background:url('/sprites/roue.png?v=abc')} b{background:url(/sprites/x.png?y)} c{background:url("/img/z.png")}`);
    expect(p.transform!(`url(/sprites/a.png)`, 'a.ts')).toBeNull();
    expect(empreinteSprites({ empreinte: 'abc', relatif: true }).transform!('url("/sprites/a.png")', 'b.css')).toBe('url("../sprites/a.png?v=abc")');
    expect(empreinteSprites({ empreinte: 'abc', css: false }).transform!('url(/sprites/a.png)', 'b.css')).toBeNull();
    expect(empreinteSprites({ racine }).api.empreinte).toBe(calculerEmpreinte({ racine }));
  });
});

describe('evenementsJson', () => {
  it('copie le calendrier', () => {
    const p = evenementsJson({ racine });
    expect(emis(p)).toEqual({ 'evenements.json': '{"evenements":[]}\n' });
    expect(servi(p)).toEqual({ '/evenements.json': { type: 'application/json', corps: '{"evenements":[]}\n' } });
  });
  it('calendrier absent : erreur, sauf facultatif', () => {
    expect(() => emis(evenementsJson({ racine, source: 'absent.json' }))).toThrow(/introuvable/);
    expect(emis(evenementsJson({ racine, source: 'absent.json', facultatif: true }))).toEqual({});
  });
});

describe('marqueurAchatsSimules', () => {
  const pour = (mode: string, env: Record<string, string> = {}) => {
    const p = marqueurAchatsSimules();
    p.configResolved!({ mode, env });
    return emis(p);
  };
  it('marqueur en demo ou avec VITE_BOUTIQUE_TEST', () => {
    const marqueur = { 'achats-simules.txt': 'Build aux achats simulés : ne pas publier.' };
    expect(pour('demo')).toEqual(marqueur);
    expect(pour('production', { VITE_BOUTIQUE_TEST: '1' })).toEqual(marqueur);
    expect(pour('production', { VITE_BOUTIQUE_TEST: 'true' })).toEqual(marqueur);
    expect(pour('production', { VITE_BOUTIQUE_TEST: '0' })).toEqual({});
    expect(pour('production')).toEqual({});
  });
});

describe('pluginsOrbite', () => {
  it('marque par défaut, le reste sur demande, dans l’ordre', () => {
    expect(pluginsOrbite({ racine }).map((p) => p.name)).toEqual(['marque']);
    expect(pluginsOrbite({ racine, sprites: { css: false }, evenements: true, achatsSimules: true }).map((p) => p.name))
      .toEqual(['marque', 'version-sprites', 'evenements-json', 'marqueur-achats-simules']);
    expect(pluginsOrbite({ racine, marque: false, achatsSimules: true }).map((p) => p.name)).toEqual(['marqueur-achats-simules']);
  });
  it('s’accepte dans les plugins de Vite', () => {
    const plugins: PluginOption[] = [...pluginsOrbite({ racine, sprites: true, evenements: true, achatsSimules: true })];
    expect(plugins).toHaveLength(4);
  });
});
