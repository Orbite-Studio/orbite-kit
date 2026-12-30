// Ajouts reportés de 0.7.0, intégrés avant 0.6.0 : tous en option, sauf les vraies corrections (ordre des clés,
// événements retenus au premier lancement Android, portail vide).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appliquerReferrerTwa, brancherErreurs, creerEnvoi, Mesure, pourCollecte, type Contexte, type Evenement, type OptionsMesure, type Props } from '../src/mesure';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

const CTX: Contexte = { url: 'https://jeu.orbitestudio.com/', referrer: '', portail: '', natif: false, ios: false, langue: 'fr', tactile: true };
const T0 = Date.UTC(2026, 11, 1, 12);

function banc(o: Partial<OptionsMesure> = {}, ctx: Partial<Contexte> = {}, brut = fauxStorage()) {
  let t = T0;
  const recus: Evenement[] = [];
  const stockage = creerStockage(() => brut);
  const m = new Mesure({ jeu: 'essai', now: () => t, envoyer: e => recus.push(e), contexte: () => ({ ...CTX, ...ctx }), stockage, ...o });
  return { m, recus, brut, stockage, avancer: (ms: number) => { t += ms; }, dernier: () => recus.at(-1)! };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('1. appliquerReferrerTwa', () => {
  it('lit ?ir=, fixe la source, retire ir en gardant le reste et l’ancre', () => {
    const { m } = banc({}, { referrer: 'android-app://com.orbite.ecluse' });
    expect(m.acquisition()?.source).toBe('play');
    let ecrite = '';
    const ref = encodeURIComponent('utm_source=google&utm_medium=cpc&utm_campaign=noel&gclid=SECRET');
    const r = appliquerReferrerTwa(m, { lieu: { lire: () => `https://ecluse.orbitestudio.com/?source=twa&ir=${ref}&x=1#jeu`, remplacer: u => { ecrite = u; } } });
    expect(r).toContain('utm_source=google');
    expect(m.acquisition()).toMatchObject({ source: 'google_ads', support: 'cpc', campagne: 'noel', google_ads: true });
    expect(ecrite).toBe('https://ecluse.orbitestudio.com/?source=twa&x=1#jeu');
  });
  it('sans ir, adresse illisible ou lieu qui lève : rien, sans erreur', () => {
    const { m } = banc({}, { referrer: 'android-app://x' });
    const remplacer = vi.fn();
    expect(appliquerReferrerTwa(m, { lieu: { lire: () => 'https://a.b/?x=1', remplacer } })).toBe('');
    expect(remplacer).not.toHaveBeenCalled();
    expect(appliquerReferrerTwa(m, { lieu: { lire: () => 'pas une adresse', remplacer } })).toBe('');
    expect(appliquerReferrerTwa(m, { lieu: { lire: () => { throw new Error('x'); }, remplacer } })).toBe('');
    expect(appliquerReferrerTwa(m, { param: 'r', lieu: { lire: () => 'https://a.b/?r=utm_source%3Dfb', remplacer: () => { throw new Error('y'); } } })).toBe('utm_source=fb');
    expect(m.acquisition()?.source).toBe('fb');
    expect(appliquerReferrerTwa({ fixerAcquisitionNative: () => { throw new Error('z'); } }, { lieu: { lire: () => 'https://a.b/?ir=a', remplacer } })).toBe('a');
  });
});

describe('2. ancienneValeurCoupee', () => {
  const essai = (valeur: string, o: Partial<OptionsMesure>) => {
    const brut = fauxStorage(new Map([['orbitum.mesureOff', valeur]]));
    const e = creerEnvoi({ jeu: 'orbitum', stockage: creerStockage(() => brut), ancienneCleCoupee: 'orbitum.mesureOff', ...o });
    expect(brut.m.has('orbitum.mesureOff')).toBe(false);
    return e.actif();
  };
  it('« oui » par défaut, valeur exacte ou fonction en option', () => {
    expect(essai('oui', {})).toBe(false);
    expect(essai('1', {})).toBe(true);
    expect(essai('1', { ancienneValeurCoupee: '1' })).toBe(false);
    expect(essai('0', { ancienneValeurCoupee: '1' })).toBe(true);
    expect(essai('true', { ancienneValeurCoupee: v => v === 'true' || v === '1' })).toBe(false);
    expect(essai('x', { ancienneValeurCoupee: () => { throw new Error('x'); } })).toBe(true);
  });
});

describe('3. étape continuée après un échec (garder)', () => {
  it('la fin porte la durée totale depuis le début d’origine', () => {
    const { m, avancer, dernier } = banc();
    m.etape('niveau', 4, 'debut');
    avancer(30_000);
    m.etape('niveau', 4, 'echec', {}, { garder: true });
    expect(dernier()).toMatchObject({ nom: 'niveau_echec', props: { duree_s: 30 } });
    avancer(20_000);
    m.etape('niveau', 4, 'fin');
    expect(dernier()).toMatchObject({ nom: 'niveau_fin', props: { duree_s: 50 } });
    expect(dernier().props.reprise).toBeUndefined();
  });
  it('sans garder : comportement d’avant, la fin après un échec n’a pas de durée', () => {
    const { m, avancer, dernier } = banc();
    m.etape('niveau', 4, 'debut');
    avancer(30_000);
    m.etape('niveau', 4, 'echec');
    m.etape('niveau', 4, 'fin');
    expect(dernier().props.duree_s).toBeUndefined();
  });
  it('gardée aussi après un rechargement', () => {
    const brut = fauxStorage();
    const a = banc({}, {}, brut);
    a.m.etape('defi', 'd1', 'debut');
    a.avancer(10_000);
    a.m.etape('defi', 'd1', 'echec', {}, { garder: true });
    const b = banc({}, {}, brut);
    b.avancer(40_000);
    b.m.etape('defi', 'd1', 'fin');
    expect(b.dernier().props).toMatchObject({ duree_s: 40, reprise: true });
  });
});

describe('4. partieAbandon et abandonAuto', () => {
  it('partie_abandon avec raison, durée et partie_du_jour, seulement en cours ; puis plus de partie_fin', () => {
    const { m, recus, avancer, dernier } = banc();
    m.partieAbandon({ raison: 'menu' });
    expect(recus).toHaveLength(0);
    m.partieDebut();
    avancer(12_000);
    m.partieAbandon({ raison: 'menu' });
    expect(dernier()).toMatchObject({ nom: 'partie_abandon', props: { raison: 'menu', duree_s: 12, partie_du_jour: 1 } });
    m.partieFin();
    m.partieAbandon();
    expect(recus.map(e => e.nom)).toEqual(['partie_debut', 'partie_abandon']);
  });
  it('dureeAuto et duJourALaFin: false s’appliquent', () => {
    const { m, avancer, dernier } = banc({ dureeAuto: 'duree_mur_s', duJourALaFin: false });
    m.partieDebut();
    avancer(5_000);
    m.partieAbandon();
    expect(dernier().props).toEqual({ jour: 0, duree_mur_s: 5 });
  });
  it('abandonAuto : nouvelle partie pendant une partie en cours → partie_abandon « nouvelle_partie » d’abord', () => {
    const sans = banc();
    sans.m.partieDebut();
    sans.m.partieDebut();
    expect(sans.recus.map(e => e.nom)).toEqual(['partie_debut', 'partie_debut']);
    const { m, recus, avancer } = banc({ abandonAuto: true });
    m.partieDebut();
    avancer(3_000);
    m.partieDebut();
    m.partieFin();
    m.partieFin();
    expect(recus.map(e => e.nom)).toEqual(['partie_debut', 'partie_abandon', 'partie_debut', 'partie_fin']);
    expect(recus[1]!.props).toMatchObject({ raison: 'nouvelle_partie', duree_s: 3, partie_du_jour: 1 });
  });
});

describe('5. recopierDebut', () => {
  it('props du début reprises dans partie_fin et partie_abandon, les props de l’appel priment', () => {
    const { m, dernier } = banc({ recopierDebut: true });
    m.partieDebut({ mode: 'zen', niveau: 3 });
    m.partieFin({ niveau: 4, resultat: 'victoire' });
    expect(dernier().props).toMatchObject({ mode: 'zen', niveau: 4, resultat: 'victoire' });
    m.partieDebut({ mode: 'defi' });
    m.partieAbandon();
    expect(dernier().props).toMatchObject({ mode: 'defi' });
    m.partieDebut();
    m.partieFin();
    expect(dernier().props.mode).toBeUndefined();
  });
  it('par défaut, rien n’est recopié', () => {
    const { m, dernier } = banc();
    m.partieDebut({ mode: 'zen' });
    m.partieFin();
    expect(dernier().props.mode).toBeUndefined();
  });
});

describe('6. brancherErreurs', () => {
  it('ancienFormat : message non nettoyé ; par défaut nettoyé ; ligne 0 omise', () => {
    const vus: Props[] = [];
    const cible = { evenement: (_n: string, p?: Props) => { vus.push(p!); } };
    vi.stubGlobal('addEventListener', undefined);
    const nouveau = brancherErreurs(cible, '1.0');
    const ancien = brancherErreurs(cible, '1.0', { ancienFormat: true, max: 1 });
    nouveau('échec https://a.b/x?jeton=abc pour a@b.fr', 'https://a.b/js/main.js?v=2', 0);
    ancien('échec https://a.b/x?jeton=abc', 'main.js', 12);
    ancien('trop');
    expect(vus).toEqual([
      { message: 'échec https://a.b/x pour <email>', fichier: 'main.js', version: '1.0' },
      { message: 'échec https://a.b/x?jeton=abc', fichier: 'main.js', version: '1.0', ligne: 12 },
    ]);
  });
});

describe('7. session_fin', () => {
  it('cumul par défaut ; props de visibilite(false, props) ajoutées', () => {
    const { m, recus, avancer } = banc();
    m.session();
    avancer(10_000); m.visibilite(false, { ecran: 'menu' });
    m.visibilite(true); avancer(5_000); m.visibilite(false);
    const fins = recus.filter(e => e.nom === 'session_fin').map(e => e.props);
    expect(fins).toEqual([{ jour: 0, duree_s: 10, ecran: 'menu' }, { jour: 0, duree_s: 15 }]);
  });
  it('« passage » : durée de ce passage seul, numéroté à partir de 1', () => {
    const { m, recus, avancer } = banc({ sessionFin: 'passage' });
    m.session();
    avancer(10_000); m.visibilite(false);
    m.visibilite(true); avancer(5_000); m.visibilite(false);
    m.visibilite(false);
    const fins = recus.filter(e => e.nom === 'session_fin').map(e => e.props);
    expect(fins).toEqual([{ jour: 0, duree_s: 10, passage: 1 }, { jour: 0, duree_s: 5, passage: 2 }]);
  });
});

describe('8. limite de 30 clés : kit et appel d’abord, champs du jeu ensuite', () => {
  it('un jeu riche en champs ne fait plus tomber ceux du kit ; les mêmes valeurs priment', () => {
    const champs: Props = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`c${i}`, i]));
    const { m, avancer, dernier } = banc({ champs: () => ({ ...champs, niveau: 'du_jeu', jour: 99 }) });
    m.partieDebut();
    avancer(7_000);
    m.partieFin({ niveau: 'appel' });
    const e = pourCollecte(dernier());
    expect(e.props).toMatchObject({ duree_s: 7, partie_du_jour: 1, niveau: 'appel', jour: 99 });
    expect(Object.keys(e.props)).toHaveLength(30);
    expect(Object.keys(dernier().props).slice(0, 4)).toEqual(['jour', 'partie_du_jour', 'duree_s', 'niveau']);
  });
});

describe('9. premier lancement Android : événements retenus gardés', () => {
  it('appli fermée pendant l’attente : envoyés à l’ouverture suivante, puis la clé est effacée', () => {
    vi.useFakeTimers();
    const brut = fauxStorage();
    const a = banc({}, { natif: true }, brut);
    a.m.session();
    a.m.partieDebut();
    expect(a.recus).toHaveLength(0);
    expect(JSON.parse(brut.m.get('essai.mesure.attente')!)).toHaveLength(2);
    // appli tuée : nouvelle instance, état déjà connu
    const b = banc({}, { natif: true }, brut);
    expect(b.recus.map(e => e.nom)).toEqual(['session', 'partie_debut']);
    expect(b.recus[0]!.props.source).toBe('play');
    expect(brut.m.has('essai.mesure.attente')).toBe(false);
    b.m.evenement('x');
    expect(b.recus).toHaveLength(3);
  });
  it('attente libérée normalement : clé effacée', async () => {
    const brut = fauxStorage();
    const a = banc({}, { natif: true }, brut);
    a.m.session();
    await a.m.attendreReferrer(async () => 'utm_source=fb');
    expect(a.recus[0]!.props.source).toBe('fb');
    expect(brut.m.has('essai.mesure.attente')).toBe(false);
  });
});

describe('10. convertir un ancien état', () => {
  it('état hors format converti, champs d’origine gardés', () => {
    const ancien = { ouvertures: { '20423': 2, '20424': 1 }, secondes: { '20423': 300 }, tuto: true };
    const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify(ancien)]]));
    const { m, recus, stockage } = banc({
      convertir: (v) => {
        const jours = Object.keys(v.ouvertures as Record<string, number>).map(Number);
        const premier = Math.min(...jours);
        return { premier, jours: jours.map(d => d - premier) };
      },
    }, {}, brut);
    m.session();
    expect(recus[0]!.props).toMatchObject({ nouveau: false, source: 'inconnue' });
    const e = stockage.json<Record<string, unknown>>('essai.mesure', {});
    expect(e).toMatchObject({ premier: 20423, tuto: true, ouvertures: ancien.ouvertures, secondes: ancien.secondes });
  });
  it('sans convertir, null ou erreur : repart de zéro comme avant', () => {
    for (const convertir of [undefined, () => null, () => { throw new Error('x'); }]) {
      const brut = fauxStorage(new Map([['essai.mesure', JSON.stringify({ vieux: 1 })]]));
      const { m, recus } = banc(convertir ? { convertir } : {}, {}, brut);
      m.session();
      expect(recus[0]!.props).toMatchObject({ nouveau: true, source: 'direct' });
    }
  });
});

describe('11. portail vide respecté', () => {
  it('portail: "" : pas de détection par ?plateforme=', () => {
    vi.stubGlobal('location', { href: 'https://jeu.orbitestudio.com/?plateforme=crazygames', search: '?plateforme=crazygames', hostname: 'jeu.orbitestudio.com' });
    const recus: Evenement[] = [];
    const mk = (portail?: string) => new Mesure({ jeu: 'essai', env: { DEV: true }, envoyer: e => recus.push(e), stockage: creerStockage(() => fauxStorage()), ...(portail !== undefined ? { portail } : {}) });
    mk('').session();
    mk().session();
    expect(recus.filter(e => e.nom === 'session').map(e => e.props.portail)).toEqual(['site', 'crazygames']);
  });
});
