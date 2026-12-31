#!/usr/bin/env node
// Copie les plugins natifs Android de référence d'orbite-kit (android/*.java) dans le jeu, paquet remplacé.
//
//   node node_modules/orbite-kit/scripts/android.mjs [--jeu <id>] [--paquet com.orbitestudio.x]
//        [--plugins achats,referrer] [--verifier] [--racine <dossier du jeu>]
//
// - Plugins : --plugins, sinon ceux dont le jeu a déjà une copie dans son paquet.
// - Dossier du jeu : --racine, sinon le dossier courant (celui de package.json du jeu).
// - Paquet : --paquet, sinon namespace d'android/app/build.gradle(.kts), sinon package= d'AndroidManifest.xml, sinon
//   appId de capacitor.config.(ts|json|js), sinon com.orbitestudio.<jeu> (--jeu).
// - Écrit seulement dans android/app/src/main/java/<paquet>/ (dossier qui doit exister : celui de MainActivity).
// - --verifier : n'écrit rien, dit si les copies du jeu diffèrent de celles du kit (code de sortie 1 si oui).
// Aucune dépendance. Les fonctions exportées sont pures (testées dans tests/android.test.ts).

import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PLUGINS = {
  achats: { fichier: 'AchatsPlayPlugin.java', classe: 'AchatsPlayPlugin' },
  referrer: { fichier: 'InstallReferrerPlugin.java', classe: 'InstallReferrerPlugin' },
};

const PAQUET_VALIDE = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)+$/;

/** Arguments de la ligne de commande → options. Lève une erreur sur une option inconnue. */
export function lireArguments(argv) {
  const o = { jeu: null, paquet: null, plugins: null, verifier: false, racine: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const valeur = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} : valeur manquante`);
      return v;
    };
    if (a === '--verifier') o.verifier = true;
    else if (a === '--jeu') o.jeu = valeur();
    else if (a === '--paquet') o.paquet = valeur();
    else if (a === '--racine') o.racine = valeur();
    else if (a === '--plugins') {
      o.plugins = valeur().split(',').map(s => s.trim()).filter(Boolean);
      const inconnus = o.plugins.filter(p => !Object.prototype.hasOwnProperty.call(PLUGINS, p));
      if (inconnus.length) throw new Error(`plugins inconnus : ${inconnus.join(', ')} (connus : ${Object.keys(PLUGINS).join(', ')})`);
      if (!o.plugins.length) throw new Error('--plugins : liste vide');
    } else throw new Error(`option inconnue : ${a}`);
  }
  if (o.paquet && !PAQUET_VALIDE.test(o.paquet)) throw new Error(`paquet invalide : ${o.paquet}`);
  if (o.jeu && !/^[a-z][a-z0-9_]*$/.test(o.jeu)) throw new Error(`--jeu invalide : ${o.jeu} (minuscules, chiffres, _)`);
  return o;
}

/** namespace d'un build.gradle (Groovy ou Kotlin), ou null. */
export function paquetDeGradle(texte) {
  const m = /^\s*namespace\s*=?\s*["']([^"']+)["']/m.exec(texte ?? '');
  return m && PAQUET_VALIDE.test(m[1]) ? m[1] : null;
}

/** package= d'un AndroidManifest.xml, ou null. */
export function paquetDeManifeste(texte) {
  const m = /<manifest\b[^>]*\bpackage\s*=\s*["']([^"']+)["']/.exec(texte ?? '');
  return m && PAQUET_VALIDE.test(m[1]) ? m[1] : null;
}

/** appId d'un capacitor.config (ts, js ou json), ou null. */
export function paquetDeCapacitor(texte) {
  const m = /["']?appId["']?\s*:\s*["']([^"']+)["']/.exec(texte ?? '');
  return m && PAQUET_VALIDE.test(m[1]) ? m[1] : null;
}

/** Source du kit → source du jeu : `__PAQUET__` remplacé, fins de ligne LF. */
export function adapter(source, paquet) {
  if (!PAQUET_VALIDE.test(paquet)) throw new Error(`paquet invalide : ${paquet}`);
  return normaliser(source).split('__PAQUET__').join(paquet);
}

/** Pour comparer : fins de ligne LF, sans espaces en fin de ligne ni lignes vides finales. */
export function normaliser(texte) {
  return texte.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n*$/, '\n');
}

/** Dossier Java d'un paquet, relatif à la racine du jeu. */
export function dossierJava(paquet) {
  return ['android', 'app', 'src', 'main', 'java', ...paquet.split('.')].join('/');
}

/** Ce qu'il faut faire d'un fichier : 'creer' (absent), 'identique', 'remplacer' (copie différente). */
export function etatCopie(actuel, attendu) {
  if (actuel === null || actuel === undefined) return 'creer';
  return normaliser(actuel) === normaliser(attendu) ? 'identique' : 'remplacer';
}

// ———————————————————————————————————————————————————————————— exécution

const lireSi = f => (existsSync(f) ? readFileSync(f, 'utf8') : null);

function trouverPaquet(racine, o) {
  if (o.paquet) return { paquet: o.paquet, source: '--paquet' };
  for (const f of ['build.gradle', 'build.gradle.kts']) {
    const p = paquetDeGradle(lireSi(join(racine, 'android', 'app', f)));
    if (p) return { paquet: p, source: `android/app/${f} (namespace)` };
  }
  const pm = paquetDeManifeste(lireSi(join(racine, 'android', 'app', 'src', 'main', 'AndroidManifest.xml')));
  if (pm) return { paquet: pm, source: 'AndroidManifest.xml (package)' };
  for (const f of ['capacitor.config.ts', 'capacitor.config.json', 'capacitor.config.js', 'capacitor.config.mjs']) {
    const p = paquetDeCapacitor(lireSi(join(racine, f)));
    if (p) return { paquet: p, source: `${f} (appId)` };
  }
  if (o.jeu) return { paquet: `com.orbitestudio.${o.jeu}`, source: '--jeu' };
  return null;
}

/** Autres copies du même fichier ailleurs sous java/ (ancienne copie à supprimer à la main). */
function autresCopies(racineJava, fichier, dossierCible) {
  const trouves = [];
  const parcourir = d => {
    let entrees = [];
    try { entrees = readdirSync(d); } catch { return; }
    for (const e of entrees) {
      const c = join(d, e);
      let s;
      try { s = statSync(c); } catch { continue; }
      if (s.isDirectory()) parcourir(c);
      else if (e === fichier && resolve(d) !== resolve(dossierCible)) trouves.push(c);
    }
  };
  parcourir(racineJava);
  return trouves;
}

export function executer(argv, { kit = resolve(dirname(fileURLToPath(import.meta.url)), '..'), cwd = process.cwd(), log = console.log } = {}) {
  const o = lireArguments(argv);
  const racine = resolve(cwd, o.racine ?? '.');
  const trouve = trouverPaquet(racine, o);
  if (!trouve) throw new Error('paquet introuvable : donner --paquet com.orbitestudio.<jeu> ou --jeu <id>');
  const { paquet, source } = trouve;
  const relDossier = dossierJava(paquet);
  const dossier = join(racine, ...relDossier.split('/'));
  if (!existsSync(dossier) || !statSync(dossier).isDirectory())
    throw new Error(`${relDossier} n'existe pas (paquet ${paquet}, d'après ${source}) : rien n'est écrit`);
  log(`paquet ${paquet} (d'après ${source}) → ${relDossier}/`);
  // sans --plugins : ceux que le jeu a déjà (un plugin ajouté sans sa dépendance Gradle ne compilerait pas)
  const plugins = o.plugins ?? Object.keys(PLUGINS).filter(n => existsSync(join(dossier, PLUGINS[n].fichier)));
  if (!plugins.length) throw new Error(`aucun plugin du kit dans ${relDossier}/ : choisir avec --plugins ${Object.keys(PLUGINS).join(',')}`);
  let differences = 0;
  for (const nom of plugins) {
    const { fichier } = PLUGINS[nom];
    const attendu = adapter(readFileSync(join(kit, 'android', fichier), 'utf8'), paquet);
    const cible = join(dossier, fichier);
    const etat = etatCopie(lireSi(cible), attendu);
    const rel = relative(racine, cible).split('\\').join('/');
    for (const autre of autresCopies(join(racine, 'android', 'app', 'src', 'main', 'java'), fichier, dossier))
      log(`  attention : autre copie ${relative(racine, autre).split('\\').join('/')} (à supprimer à la main)`);
    if (etat === 'identique') { log(`  ${rel} : à jour`); continue; }
    differences++;
    if (o.verifier) { log(`  ${rel} : ${etat === 'creer' ? 'absent' : 'différent de la copie du kit'}`); continue; }
    writeFileSync(cible, attendu, 'utf8');
    log(`  ${rel} : ${etat === 'creer' ? 'écrit (nouveau)' : 'remplacé (l\'ancienne copie différait ; git diff pour la voir)'}`);
  }
  if (o.verifier) log(differences ? `${differences} copie(s) à mettre à jour : relancer sans --verifier` : 'copies conformes au kit');
  return { paquet, differences, code: o.verifier && differences ? 1 : 0 };
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (direct) {
  try {
    process.exitCode = executer(process.argv.slice(2)).code;
  } catch (e) {
    console.error(`android.mjs : ${e instanceof Error ? e.message : e}`);
    process.exitCode = 2;
  }
}
