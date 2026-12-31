import { describe, expect, it } from 'vitest';
import { correspondance, creerLangue, NOMS_LANGUES } from '../src/langue';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const fr = {
  jouer: 'Jouer',
  vague: 'Vague {n}',
  coups: (p: { n: number }) => `${p.n} coup${p.n > 1 ? 's' : ''}`,
  etoiles: { zero: 'Aucune étoile', one: '{n} étoile', other: '{n} étoiles' },
  seul: 'Seulement en français',
};
const en = {
  jouer: 'Play',
  vague: 'Wave {n}',
  coups: (p: { n: number }) => `${p.n} move${p.n === 1 ? '' : 's'}`,
  etoiles: { one: '{n} star', other: '{n} stars' },
  seul: 'Only in English',
};

const base = (extra: Partial<Parameters<typeof creerLangue>[0]> = {}) => {
  const m = new Map<string, string>();
  const stockage = creerStockage(() => fauxStorage(m));
  const l = creerLangue({
    langues: ['fr', 'en', 'de'], reference: 'fr', textes: fr, traductions: { en }, partielles: { de: { jouer: 'Spielen' } },
    cle: 'jeu.langue', stockage, navigateur: [], recherche: '', document: null, locales: { fr: 'fr-FR', en: 'en-US' },
    ...(extra as object),
  });
  return { l, m };
};

describe('langue', () => {
  it('correspondance : code exact, puis langue principale', () => {
    expect(correspondance(['fr', 'pt-BR'], 'pt-PT')).toBe('pt-BR');
    expect(correspondance(['fr', 'pt', 'pt-BR'], 'pt-br')).toBe('pt-BR');
    expect(correspondance(['fr', 'de'], 'de-AT')).toBe('de');
    expect(correspondance(['fr'], 'en-US')).toBeNull();
    expect(correspondance(['fr'], null)).toBeNull();
    expect(NOMS_LANGUES.de).toBe('Deutsch');
  });

  it('détecte : url, puis choix retenu, puis appareil, puis défaut', () => {
    expect(base().l.langue()).toBe('fr');
    expect(base({ parDefaut: 'en' }).l.langue()).toBe('en');
    expect(base({ navigateur: ['it-IT', 'en-GB'] }).l.langue()).toBe('en');
    const m = new Map([['jeu.langue', 'de']]);
    const stockage = creerStockage(() => fauxStorage(m));
    const opts = { langues: ['fr', 'en', 'de'] as const, reference: 'fr' as const, textes: fr, cle: 'jeu.langue', stockage, document: null };
    expect(creerLangue({ ...opts, navigateur: ['en'] }).langue()).toBe('de');
    expect(creerLangue({ ...opts, navigateur: ['en'], recherche: '?lang=en' }).langue()).toBe('en');
    expect(creerLangue({ ...opts, recherche: '?lang=en', ordre: ['choix', 'url'] }).langue()).toBe('de');
    expect(creerLangue({ ...opts, recherche: '?lang=en', parametreUrl: false }).langue()).toBe('de');
    expect(creerLangue({ ...opts, recherche: '?lang=zz', navigateur: [] }).langue()).toBe('de');
    // l'adresse devient le choix retenu
    creerLangue({ ...opts, recherche: '?lang=en', retenirUrl: true });
    expect(m.get('jeu.langue')).toBe('en');
  });

  it('t : variables, fonctions, pluriels, secours vers la référence, clé inconnue', () => {
    const { l } = base();
    expect(l.t('jouer')).toBe('Jouer');
    expect(l.t('vague', { n: 4 })).toBe('Vague 4');
    expect(l.t('vague')).toBe('Vague {n}');
    expect(l.t('coups', { n: 2 })).toBe('2 coups');
    expect(l.t('etoiles', { n: 0 })).toBe('Aucune étoile');
    expect(l.t('etoiles', { n: 1 })).toBe('1 étoile');
    expect(l.t('etoiles', { n: 2 })).toBe('2 étoiles');
    l.choisir('en');
    expect(l.t('etoiles', { n: 0 })).toBe('0 stars');
    expect(l.t('coups', { n: 1 })).toBe('1 move');
    l.choisir('de');
    expect(l.t('jouer')).toBe('Spielen');
    expect(l.t('vague', { n: 2 })).toBe('Vague 2');
    expect(l.traduit('jouer')).toBe(true);
    expect(l.traduit('vague')).toBe(false);
    expect((l.t as (c: string) => string)('inconnue')).toBe('inconnue');
  });

  it('secours : langue ajoutée → anglais → référence', () => {
    const l = creerLangue({
      langues: ['fr', 'en', 'ja'], reference: 'fr', textes: fr, traductions: { en }, partielles: { ja: { jouer: 'プレイ' } },
      secours: ['en'], navigateur: ['ja-JP'], recherche: '', document: null,
    });
    expect(l.langue()).toBe('ja');
    expect(l.t('jouer')).toBe('プレイ');
    expect(l.t('seul')).toBe('Only in English');
  });

  it('choisir : retenu, abonnés prévenus, langue inconnue refusée ; ajouter un dictionnaire chargé plus tard', () => {
    const { l, m } = base();
    const vus: string[] = [];
    const fin = l.surChangement((x) => vus.push(x));
    expect(l.choisir('en')).toBe(true);
    expect(m.get('jeu.langue')).toBe('en');
    expect(l.choisir('en')).toBe(true);
    expect((l.choisir as (x: string) => boolean)('zz')).toBe(false);
    l.ajouter('de', { seul: 'Nur auf Deutsch' });
    l.choisir('de');
    expect(l.t('seul')).toBe('Nur auf Deutsch');
    l.ajouter('de', { jouer: 'Los' });
    expect(vus).toEqual(['en', 'de', 'de']);
    fin();
    l.choisir('fr');
    expect(vus).toHaveLength(3);
    expect(l.estLangue('en')).toBe(true);
    expect(l.estLangue('it')).toBe(false);
  });

  it('locale, nombres et dates', () => {
    const { l } = base();
    expect(l.locale()).toBe('fr-FR');
    expect(l.nombre(1234.5).replace(/\s/g, ' ')).toBe('1 234,5');
    l.choisir('en');
    expect(l.nombre(1234.5)).toBe('1,234.5');
    expect(l.date(new Date(Date.UTC(2026, 11, 31, 12)), { month: 'long', timeZone: 'UTC' })).toBe('December');
    l.choisir('de');
    expect(l.locale()).toBe('de');
  });

  it('attribut lang de la page (langue ou locale)', () => {
    const page = { documentElement: { lang: '' } } as unknown as Document;
    const l = creerLangue({ langues: ['fr', 'en'], reference: 'fr', textes: fr, traductions: { en }, navigateur: [], recherche: '', document: page, attributLang: 'locale', locales: { en: 'en-US' } });
    expect(page.documentElement.lang).toBe('fr');
    l.choisir('en');
    expect(page.documentElement.lang).toBe('en-US');
  });

  it('typage : une traduction complète à qui il manque une clé ne compile pas', () => {
    const l = creerLangue({
      langues: ['fr', 'en'], reference: 'fr', textes: { a: 'A', b: 'B' },
      // @ts-expect-error clé « b » manquante
      traductions: { en: { a: 'A' } },
      navigateur: [], recherche: '', document: null,
    });
    // @ts-expect-error clé inconnue
    l.t('c');
    expect(l.t('b')).toBe('B');
  });

  it('dictionnaire sans clés fixées (texte français servant de clé, Orbitum)', () => {
    const l = creerLangue({ langues: ['fr', 'en'], reference: 'fr', textes: {} as Record<string, string>, partielles: { en: { Jouer: 'Play' } }, navigateur: ['en'], recherche: '', document: null });
    expect(l.t('Jouer')).toBe('Play');
    expect(l.t('Vague {n}', { n: 3 })).toBe('Vague 3');
  });
});

import { correspondance as corr073 } from '../src/langue';
import { comparerVersions as cmp073 } from '../src/version';
describe('relecture 0.8.0', () => {
  it('chinois traditionnel selon le pays ou l\'écriture, soulignés multiples', () => {
    const l = ['fr', 'zh-Hans', 'zh-Hant'] as const;
    expect(corr073(l, 'zh-TW')).toBe('zh-Hant');
    expect(corr073(l, 'zh_Hant_HK')).toBe('zh-Hant');
    expect(corr073(l, 'zh-CN')).toBe('zh-Hans');
    expect(corr073(l, 'zh')).toBe('zh-Hans');
    expect(corr073(['fr', 'zh'] as const, 'zh-TW')).toBe('zh');
  });
  it('préversion avant la version', () => {
    expect(cmp073('1.0.0-beta', '1.0.0')).toBe(-1);
    expect(cmp073('1.0.0', '1.0.0-rc1')).toBe(1);
    expect(cmp073('1.0.1-beta', '1.0.0')).toBe(1);
  });
});

import { creerLangue as cl082 } from '../src/langue';
describe('langue 0.8.1 : textes typés (Baragouin), repli sans retenir (Cogito)', () => {
  const fr = { titre: 'Jeu', etapeSur: (n: number, total: number) => `Étape ${n} sur ${total}`, voixAide: ['un', 'deux'] as readonly string[] };
  it('texte() garde le type exact ; traduction obligée de suivre les arguments', () => {
    const en = { titre: 'Game', etapeSur: (n: number, total: number) => `Step ${n} of ${total}`, voixAide: ['one', 'two'] as readonly string[] };
    const i = cl082({ langues: ['fr', 'en'], reference: 'fr', textes: fr, traductions: { en }, navigateur: ['en'], document: null });
    expect(i.texte('etapeSur')(2, 5)).toBe('Step 2 of 5');
    expect(i.texte('voixAide')).toEqual(['one', 'two']);
    // @ts-expect-error mauvais type d'argument
    i.texte('etapeSur')('2', 5);
    // @ts-expect-error traduction sans le bon nombre d'arguments
    cl082({ langues: ['fr', 'en'], reference: 'fr', textes: fr, traductions: { en: { ...en, etapeSur: (n: number, t: string) => `${n}${t}` } }, document: null });
  });
  it('choisir(l, { retenir: false }) ne retient pas', () => {
    const m = new Map<string, string>([['j.langue', 'en']]);
    const i = cl082({ langues: ['fr', 'en'], reference: 'fr', textes: fr, partielles: { en: {} }, cle: 'j.langue', stockage: creerStockage(() => fauxStorage(m)), navigateur: [], document: null });
    expect(i.langue()).toBe('en');
    i.choisir('fr', { retenir: false });
    expect(i.langue()).toBe('fr');
    expect(m.get('j.langue')).toBe('en');
  });
});

describe('langue 0.8.2 : traductions typées comme en 0.8.0 (Teinte)', () => {
  it('fonction à objet typé côté référence : une traduction Record<Cle, string | ((p: any) => string)> compile', () => {
    const fr = { jouer: (p: { n: number }) => `Jouer ${p.n}`, titre: 'Teinte', etape: (n: number, t: number) => `${n}/${t}` };
    type Cle = keyof typeof fr;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const en: Record<Exclude<Cle, 'etape'>, string | ((p: any) => string)> & { etape: (n: number, t: number) => string } = {
      jouer: (p: { n: number }) => `Play ${p.n}`, titre: 'Teinte', etape: (n, t) => `${n} of ${t}`,
    };
    const i = cl082({ langues: ['fr', 'en'], reference: 'fr', textes: fr, traductions: { en }, navigateur: ['en'], document: null });
    expect(i.t('jouer', { n: 3 })).toBe('Play 3');
    expect(i.texte('etape')(1, 2)).toBe('1 of 2');
    // un seul argument positionnel (Baragouin) : la traduction garde le même type
    const fr2 = { vies: (n: number) => `${n} vies` };
    // @ts-expect-error argument texte au lieu d'un nombre
    cl082({ langues: ['fr', 'en'], reference: 'fr', textes: fr2, traductions: { en: { vies: (n: string) => n } }, document: null });
  });
});
