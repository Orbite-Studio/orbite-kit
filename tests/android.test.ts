// Plugins natifs Android de référence (android/*.java) et scripts/android.mjs. Pas de compilation Java ici : on vérifie
// le contrat JS ↔ Java par lecture du texte, et les parties pures du script.
import { describe, expect, it } from 'vitest';
import type { PluginAchats } from '../src/achats';
import type { PluginReferrer } from '../src/natif';

// Pas de types Node dans ce projet (types: []) : modules chargés par des chemins non littéraux, typés à la main.
type Fs = { readFileSync(p: URL, e: 'utf8'): string };
type Script = {
  lireArguments(argv: string[]): { jeu: string | null; paquet: string | null; plugins: string[] | null; verifier: boolean; racine: string | null };
  paquetDeGradle(t: string | null): string | null;
  paquetDeManifeste(t: string | null): string | null;
  paquetDeCapacitor(t: string | null): string | null;
  adapter(source: string, paquet: string): string;
  normaliser(t: string): string;
  dossierJava(paquet: string): string;
  etatCopie(actuel: string | null, attendu: string): 'creer' | 'identique' | 'remplacer';
  PLUGINS: Record<string, { fichier: string; classe: string }>;
};
const charger = (m: string): Promise<unknown> => import(/* @vite-ignore */ m);
const fs = (await charger('node:' + 'fs')) as Fs;
const script = (await charger(new URL('../scripts/android.mjs', import.meta.url).href)) as Script;
const lire = (f: string) => fs.readFileSync(new URL(`../android/${f}`, import.meta.url), 'utf8');

const achats = lire('AchatsPlayPlugin.java');
const referrer = lire('InstallReferrerPlugin.java');

/** Noms des méthodes `@PluginMethod public void <nom>(PluginCall …)` d'un fichier Java. */
const methodes = (java: string) => [...java.matchAll(/@PluginMethod(?:\([^)]*\))?\s+public\s+void\s+(\w+)\s*\(\s*PluginCall\b/g)].map(m => m[1]);

// Méthodes appelées par le JS : la liste est vérifiée par le typage (une méthode ajoutée à l'interface sans être ici
// casse `npx tsc`), puis cherchée dans le Java.
const METHODES_ACHATS = { details: 1, achats: 1, acheter: 1, consommer: 1 } satisfies Record<Exclude<keyof PluginAchats, 'addListener'>, 1>;
const METHODES_REFERRER = { lire: 1 } satisfies Record<keyof PluginReferrer, 1>;

describe('AchatsPlayPlugin.java ↔ PluginAchats', () => {
  it('paquet à remplacer, nom de plugin attendu par registerPlugin("AchatsPlay")', () => {
    expect(achats.split(/\r?\n/)[0]).toBe('package __PAQUET__;');
    expect(achats).toMatch(/@CapacitorPlugin\(name = "AchatsPlay"\)\s+public class AchatsPlayPlugin extends Plugin/);
  });

  it('chaque méthode du JS existe en @PluginMethod public void', () => {
    const java = methodes(achats);
    for (const m of Object.keys(METHODES_ACHATS)) expect(java, m).toContain(m);
  });

  it('événement, champs lus et rendus', () => {
    expect(achats).toContain('notifyListeners("achatMisAJour", decrire(p))');
    // paramètres lus (noms de PluginAchats)
    for (const p of ['produits', 'consommables', 'abonnements']) expect(achats).toContain(`call.getArray("${p}")`);
    for (const p of ['produit', 'jeton', 'plan', 'offre']) expect(achats).toContain(`call.getString("${p}")`);
    for (const p of ['consommable', 'abonnement']) expect(achats).toContain(`call.getBoolean("${p}", false)`);
    // champs rendus
    for (const c of ['produits', 'prix', 'montant', 'devise', 'achats', 'abonnementsLus', 'abonnement', 'produit', 'jeton', 'etat'])
      expect(achats).toContain(`.put("${c}"`);
    // états d'un achat (ResultatAchat et AchatNatif.etat)
    for (const e of ['achete', 'en-attente', 'annule', 'deja', 'erreur']) expect(achats).toContain(`"${e}"`);
  });

  it('Billing 8 : achats en attente, reconnexion, confirmation, consommation, signature facultative', () => {
    expect(achats).toContain('enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())');
    expect(achats).toContain('.enableAutoServiceReconnection()');
    expect(achats).toContain('acknowledgePurchase(');
    expect(achats).toContain('consumeAsync(');
    expect(achats).toContain('res.getProductDetailsList()');
    expect(achats).toContain('"CLE_LICENCE_PLAY"');
    expect(achats).not.toMatch(/BuildConfig\.CLE_LICENCE_PLAY\s*;/); // pas de référence compilée : lu par réflexion
  });
});

describe('InstallReferrerPlugin.java ↔ PluginReferrer', () => {
  it('paquet, nom, méthode lire, champ referrer', () => {
    expect(referrer.split(/\r?\n/)[0]).toBe('package __PAQUET__;');
    expect(referrer).toContain('@CapacitorPlugin(name = "InstallReferrer")');
    for (const m of Object.keys(METHODES_REFERRER)) expect(methodes(referrer)).toContain(m);
    expect(referrer).toContain('r.put("referrer", ref)');
  });
});

describe('scripts/android.mjs (parties pures)', () => {
  it('arguments', () => {
    expect(script.lireArguments([])).toEqual({ jeu: null, paquet: null, plugins: null, verifier: false, racine: null });
    expect(script.lireArguments(['--jeu', 'tonnelle', '--plugins', 'achats', '--verifier']))
      .toMatchObject({ jeu: 'tonnelle', plugins: ['achats'], verifier: true });
    expect(() => script.lireArguments(['--plugins', 'pub'])).toThrow(/inconnus/);
    expect(() => script.lireArguments(['--paquet', 'pas un paquet'])).toThrow(/invalide/);
    expect(() => script.lireArguments(['--paquet'])).toThrow(/manquante/);
    expect(() => script.lireArguments(['--force'])).toThrow(/inconnue/);
  });

  it('paquet trouvé dans build.gradle, AndroidManifest, capacitor.config', () => {
    expect(script.paquetDeGradle('android {\n    namespace = "com.orbitestudio.teinte"\n')).toBe('com.orbitestudio.teinte');
    expect(script.paquetDeGradle("android {\n  namespace 'com.orbitestudio.x'\n")).toBe('com.orbitestudio.x');
    expect(script.paquetDeGradle(null)).toBeNull();
    expect(script.paquetDeManifeste('<manifest xmlns:android="…"\n    package="com.orbitestudio.cogito">')).toBe('com.orbitestudio.cogito');
    expect(script.paquetDeCapacitor("  appId: 'com.orbitestudio.ecluse', // TWA")).toBe('com.orbitestudio.ecluse');
    expect(script.paquetDeCapacitor('{ "appId": "com.orbitestudio.y" }')).toBe('com.orbitestudio.y');
  });

  it('adapter, dossier, comparaison sans tenir compte des fins de ligne', () => {
    const java = script.adapter(achats, 'com.orbitestudio.tonnelle');
    expect(java.startsWith('package com.orbitestudio.tonnelle;\n')).toBe(true);
    expect(java).not.toContain('__PAQUET__');
    expect(java).not.toContain('\r');
    expect(() => script.adapter(achats, 'x')).toThrow();
    expect(script.dossierJava('com.orbitestudio.tonnelle')).toBe('android/app/src/main/java/com/orbitestudio/tonnelle');
    expect(script.etatCopie(null, java)).toBe('creer');
    expect(script.etatCopie(java.replace(/\n/g, '\r\n'), java)).toBe('identique');
    expect(script.etatCopie(java.replace('enableAutoServiceReconnection', 'x'), java)).toBe('remplacer');
    expect(Object.keys(script.PLUGINS).sort()).toEqual(['achats', 'referrer']);
  });
});
