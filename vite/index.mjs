// Plugins Vite communs aux jeux Orbite Studio (étape de construction, côté Node) : marque (index.html, manifeste,
// icône, __VERSION__), empreinte des sprites (__SPRITES_V__ et ?v= dans le CSS), evenements.json tiré du calendrier,
// marqueur des builds aux achats simulés lu par Gradle. Modules intégrés de Node seulement : ce fichier ne dépend
// pas de Vite, il en suit seulement la forme des plugins. Le pendant navigateur de l'empreinte est urlVersionnee
// (orbite-kit/version). Voir vite/README.md.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Dossier du jeu : l'option `racine`, sinon le dossier courant (celui de vite.config.ts quand on lance npm run). */
const racineDe = (o) => resolve(o?.racine ?? process.cwd());

const lireJson = (chemin) => JSON.parse(readFileSync(chemin, 'utf8'));

const hote = (s) => s.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');

/**
 * Lit marque.json comme lireMarque (orbite-kit/marque) : `nom` obligatoire (sinon erreur de build), `site` vide permis,
 * `site` et `lienPartage` sans https:// ni / final, `lienPartage` = site par défaut, `description` vide par défaut,
 * `couleurTheme` retirée si ce n'est pas #rrggbb ; les autres champs sont gardés tels quels (`profilPub` n'est pas
 * vérifié ici : il ne sert pas au build).
 */
export function lireMarque(brut) {
  const b = brut && typeof brut === 'object' ? brut : {};
  const nom = typeof b.nom === 'string' ? b.nom.trim() : '';
  const site = typeof b.site === 'string' ? hote(b.site) : '';
  if (!nom) throw new Error('orbite-kit/vite : marque.json demande « nom ».');
  const m = {
    ...b,
    nom,
    description: typeof b.description === 'string' ? b.description : '',
    site,
    lienPartage: typeof b.lienPartage === 'string' && b.lienPartage.trim() ? hote(b.lienPartage) : site,
  };
  if (!(typeof b.couleurTheme === 'string' && /^#[0-9a-f]{6}$/i.test(b.couleurTheme))) delete m.couleurTheme;
  return m;
}

/** Initiale du nom, sans accent, en majuscule (« Écluse » → « E »). */
export function initialeDe(nom) {
  return String(nom ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase();
}

/**
 * Icône de l'onglet « initiale dans un cadre » (Interligne, Enluminure) : carré arrondi `fond`, cadre `cadre`,
 * initiale `lettre` en Georgia grasse.
 */
export function faviconInitiale(initiale, { fond, cadre, lettre }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${fond}"/>`
    + `<rect x="6" y="6" width="52" height="52" fill="none" stroke="${cadre}" stroke-width="2"/>`
    + `<text x="32" y="47" font-family="Georgia, serif" font-size="42" font-weight="700" text-anchor="middle" fill="${lettre}">${initiale}</text></svg>`;
}

/** Sert `contenu` (chaîne, Buffer ou fonction qui le rend) à `chemin` dans le serveur de développement. */
function servir(serveur, chemin, type, contenu) {
  serveur.middlewares.use(chemin, (_q, r) => {
    r.setHeader('Content-Type', type);
    r.end(typeof contenu === 'function' ? contenu() : contenu);
  });
}

/** Manifeste par défaut, champ pour champ celui de la majorité des jeux (ordre des clés compris). */
function manifesteParDefaut(m, avecFavicon) {
  return {
    name: m.nom, short_name: m.nom, lang: 'fr', start_url: '/', display: 'standalone', orientation: 'portrait',
    background_color: m.couleurTheme, theme_color: m.couleurTheme,
    icons: avecFavicon
      ? [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' }]
      : [192, 512].map((t) => ({ src: `/icone-${t}.png`, sizes: `${t}x${t}`, type: 'image/png' })),
  };
}

/**
 * Marque du jeu (une seule source, marque.json) : remplace %NOM%, %DESCRIPTION%, %COULEUR%, %INITIALE%, %TITRE% (et
 * les jetons ajoutés) dans index.html, génère et sert manifest.webmanifest et, si demandé, favicon.svg, et définit
 * __VERSION__ (version de package.json).
 */
export function marque(o = {}) {
  const racine = racineDe(o);
  const m = lireMarque(o.marque ?? lireJson(resolve(racine, o.fichier ?? 'marque.json')));
  const initiale = initialeDe(m.nom);
  const jetons = {
    '%NOM%': m.nom, '%TITRE%': m.titreStore, '%DESCRIPTION%': m.description,
    '%COULEUR%': m.couleurTheme, '%INITIALE%': initiale,
    ...(typeof o.jetons === 'function' ? o.jetons(m) : o.jetons),
  };
  const favicon = typeof o.favicon === 'function' ? o.favicon(m, initiale) : o.favicon;
  const manifeste = () => {
    if (o.manifeste === false) return null;
    const defaut = manifesteParDefaut(m, !!favicon);
    const objet = typeof o.manifeste === 'function' ? o.manifeste(m, defaut) : { ...defaut, ...o.manifeste };
    return JSON.stringify(objet, null, 1);
  };
  const nomVersion = o.defineVersion === undefined ? '__VERSION__' : o.defineVersion;
  return {
    name: 'marque',
    config() {
      if (!nomVersion) return null;
      const version = o.version ?? lireJson(resolve(racine, 'package.json')).version;
      return { define: { [nomVersion]: JSON.stringify(version) } };
    },
    transformIndexHtml(html) {
      let h = html;
      for (const [jeton, valeur] of Object.entries(jetons)) if (typeof valeur === 'string') h = h.replaceAll(jeton, valeur);
      return h;
    },
    configureServer(s) {
      if (favicon) servir(s, '/favicon.svg', 'image/svg+xml', favicon);
      if (o.manifeste !== false) servir(s, '/manifest.webmanifest', 'application/manifest+json', manifeste);
    },
    generateBundle() {
      const texte = manifeste();
      if (texte !== null) this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: texte });
      if (favicon) this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: favicon });
    },
    api: { marque: m, initiale },
  };
}

/**
 * Empreinte (sha1, 10 caractères hexadécimaux) du contenu du dossier des sprites, identique à celle que calculaient
 * les jeux : « recursif » hache chemin relatif puis contenu de chaque fichier, trié par chemin complet ; « plat »
 * (Guinguelune) hache nom puis contenu des seuls fichiers du premier niveau. Dossier absent : « 0 ».
 */
export function calculerEmpreinte(o = {}) {
  const dossier = resolve(racineDe(o), o.dossier ?? 'public/sprites');
  if (!existsSync(dossier)) return '0';
  const h = createHash('sha1');
  if (o.parcours === 'plat') {
    for (const f of readdirSync(dossier, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort()) {
      h.update(f).update(readFileSync(resolve(dossier, f)));
    }
  } else {
    // même forme d'appel que les jeux (adresse file:// finie par /) : mêmes chemins, donc même empreinte, Windows compris
    const fichiers = readdirSync(pathToFileURL(dossier + sep), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile()).map((e) => `${e.parentPath ?? e.path}/${e.name}`).sort();
    for (const f of fichiers) h.update(f.startsWith(dossier) ? f.slice(dossier.length) : f).update(readFileSync(f));
  }
  return h.digest('hex').slice(0, o.longueur ?? 10);
}

const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * Empreinte des sprites : la définit (__SPRITES_V__ par défaut) pour le code, qui l'ajoute en ?v= (urlVersionnee), et
 * l'ajoute aux url('/sprites/…') du CSS (`css: false` pour s'en passer ; `relatif` en build portail à chemins
 * relatifs : ../sprites/…, le CSS étant rangé dans assets/).
 */
export function empreinteSprites(o = {}) {
  const v = o.empreinte ?? calculerEmpreinte(o);
  const prefixe = o.prefixeUrl ?? '/sprites/';
  const motif = new RegExp(`url\\((['"]?)${echapper(prefixe)}([^'")?]+)\\1\\)`, 'g');
  const nouveau = o.relatif ? `../${prefixe.replace(/^\//, '')}` : prefixe;
  const nomDefine = o.define === undefined ? '__SPRITES_V__' : o.define;
  return {
    name: 'version-sprites',
    enforce: 'pre',
    config() {
      return nomDefine ? { define: { [nomDefine]: JSON.stringify(v) } } : null;
    },
    transform(code, id) {
      if (o.css === false || !id.endsWith('.css')) return null;
      return code.replace(motif, (_m, q, p) => `url(${q}${nouveau}${p}?v=${v}${q})`);
    },
    api: { empreinte: v },
  };
}

/**
 * evenements.json du site, copie de src/evenements/calendrier.json (le jeu le lit à distance) : servi en
 * développement, émis dans le build. Calendrier absent : erreur de build, sauf `facultatif`.
 */
export function evenementsJson(o = {}) {
  const source = resolve(racineDe(o), o.source ?? 'src/evenements/calendrier.json');
  const fichier = o.fichier ?? 'evenements.json';
  return {
    name: 'evenements-json',
    configureServer(s) {
      servir(s, `/${fichier}`, 'application/json', () => readFileSync(source));
    },
    generateBundle() {
      if (!existsSync(source)) {
        if (o.facultatif) return;
        throw new Error(`evenements-json : calendrier introuvable (${source})`);
      }
      this.emitFile({ type: 'asset', fileName: fichier, source: readFileSync(source, 'utf8') });
    },
    api: { source },
  };
}

/**
 * Build aux achats simulés (mode « demo », ou VITE_BOUTIQUE_TEST à 1 ou true) : dépose achats-simules.txt dans le
 * build, que android/app/build.gradle refuse dans une version release.
 */
export function marqueurAchatsSimules(o = {}) {
  const modes = o.modes ?? ['demo'];
  const variable = o.variable ?? 'VITE_BOUTIQUE_TEST';
  let simules = false;
  return {
    name: 'marqueur-achats-simules',
    configResolved(c) {
      const v = c.env?.[variable];
      simules = modes.includes(c.mode) || v === '1' || v === 'true';
    },
    generateBundle() {
      if (simules) {
        this.emitFile({ type: 'asset', fileName: o.fichier ?? 'achats-simules.txt', source: 'Build aux achats simulés : ne pas publier.' });
      }
    },
    api: { simules: () => simules },
  };
}

/** Options d'un plugin de pluginsOrbite : absent ou false, pas de plugin ; true, options par défaut. */
const options = (valeur, racine) => (valeur === true ? { racine } : { racine, ...valeur });

/**
 * Plugins Orbite en un appel, dans l'ordre des jeux : marque (actif sauf `marque: false`), puis empreinte des
 * sprites, evenements.json et marqueur des achats simulés quand ils sont demandés (true ou options).
 */
export function pluginsOrbite(o = {}) {
  const r = o.racine;
  const liste = [];
  if (o.marque !== false) liste.push(marque(options(o.marque ?? true, r)));
  if (o.sprites) liste.push(empreinteSprites(options(o.sprites, r)));
  if (o.evenements) liste.push(evenementsJson(options(o.evenements, r)));
  if (o.achatsSimules) liste.push(marqueurAchatsSimules(options(o.achatsSimules, r)));
  return liste;
}
