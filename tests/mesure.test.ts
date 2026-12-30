import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Props, calculerAcquisition, CLE_TEST, estSessionTest, marquerTest, jourLocal, Mesure, pourCollecte, RETOURS, type Contexte, type Evenement } from '../src/mesure';

// Tests de Palissandre, repris tels quels (constructeur à options dans le kit).
const nouvelle = (now: () => number, envoyer: (e: Evenement) => void, contexte?: () => Contexte) =>
  new Mesure({ jeu: 'palissandre', now, envoyer, ...(contexte ? { contexte } : {}) });

const JOUR = 86_400_000;

describe('mesure de la rétention', () => {
  it('session, retour J1 une seule fois, parties du jour, durée de partie', () => {
    let t = Date.UTC(2026, 11, 1, 12);
    const recus: Evenement[] = [];
    const m = nouvelle(() => t, e => recus.push(e));
    m.session();
    expect(recus[0]).toMatchObject({ nom: 'session', props: { nouveau: true, jour: 0 } });
    m.partieDebut({ niveau: 'club' });
    t += 300_000;
    m.partieFin({ resultat: 'victoire' });
    expect(recus.at(-1)).toMatchObject({ nom: 'partie_fin', props: { duree_s: 300, partie_du_jour: 1, resultat: 'victoire' } });
    // lendemain : retour J1 (une seule fois, même avec deux sessions)
    t += JOUR;
    m.session();
    m.session();
    expect(recus.filter(e => e.nom === 'retour').map(e => e.props.j)).toEqual([1]);
    expect(recus.filter(e => e.nom === 'session').at(-1)!.props.parties_hier).toBe(1);
  });
});

describe('pourCollecte : ce que le collecteur accepte', () => {
  it('clés en snake_case, textes coupés à 100 caractères, valeurs non simples écartées', () => {
    const e = pourCollecte({ nom: 'partieFin', props: { grandsIndices: true, 'mode-jeu': 'x'.repeat(150), n: 3, inf: Infinity, obj: { a: 1 } as unknown as string }, t: 5 });
    expect(e.nom).toBe('partie_fin');
    expect(e.props).toEqual({ grands_indices: true, mode_jeu: 'x'.repeat(100), n: 3 });
    expect(e.t).toBe(5);
    for (const k of [e.nom, ...Object.keys(e.props)]) expect(k).toMatch(/^[a-z0-9_]{1,40}$/);
  });
});

// ———————————————————————————————— acquisition, joueurs actifs par jour, rétention longue

const CTX: Contexte = { url: 'https://jeu.orbitestudio.com/', referrer: '', portail: '', natif: false, ios: false, langue: 'fr', tactile: true };
const ctx = (c: Partial<Contexte>): Contexte => ({ ...CTX, ...c });

describe('acquisition', () => {
  it('prend utm_source (en minuscules), utm_medium, utm_campaign et utm_content', () => {
    const a = calculerAcquisition(ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=Facebook&utm_medium=cpc&utm_campaign=lancement_fr&utm_content=video1', referrer: 'https://l.facebook.com/' }));
    expect(a).toEqual({ source: 'facebook', support: 'cpc', campagne: 'lancement_fr', contenu: 'video1', google_ads: false, referent: 'l.facebook.com' });
  });

  it('gclid, gbraid ou wbraid : source google_ads, sans jamais garder la valeur', () => {
    for (const k of ['gclid', 'gbraid', 'wbraid']) {
      const a = calculerAcquisition(ctx({ url: `https://jeu.orbitestudio.com/?${k}=SECRET123` }));
      expect(a.source).toBe('google_ads');
      expect(a.google_ads).toBe(true);
      expect(JSON.stringify(a)).not.toContain('SECRET123');
    }
    // utm_source d'abord, google_ads gardé à côté
    expect(calculerAcquisition(ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=google&gclid=x' }))).toMatchObject({ source: 'google_ads', google_ads: true });
    expect(calculerAcquisition(ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=youtube&gclid=x' }))).toMatchObject({ source: 'youtube', google_ads: true });
  });

  it('portail, puis app Android (Capacitor ou TWA), puis referrer externe, puis direct', () => {
    expect(calculerAcquisition(ctx({ portail: 'crazygames', referrer: 'https://www.crazygames.com/game/x' }))).toMatchObject({ source: 'crazygames', referent: 'crazygames.com' });
    expect(calculerAcquisition(ctx({ natif: true })).source).toBe('play');
    expect(calculerAcquisition(ctx({ referrer: 'android-app://com.orbitestudio.jeu/' }))).toMatchObject({ source: 'play', referent: '' });
    expect(calculerAcquisition(ctx({ url: 'https://jeu.orbitestudio.com/?source=twa' })).source).toBe('play');
    expect(calculerAcquisition(ctx({ referrer: 'https://www.reddit.com/r/jeux/' }))).toMatchObject({ source: 'reddit.com', referent: 'reddit.com' });
    // le site du jeu et orbitestudio.com ne sont pas des sources
    expect(calculerAcquisition(ctx({ referrer: 'https://jeu.orbitestudio.com/regles' })).source).toBe('direct');
    expect(calculerAcquisition(ctx({ referrer: 'https://www.orbitestudio.com/' })).source).toBe('direct');
    expect(calculerAcquisition(ctx({}))).toEqual({ source: 'direct', support: '', campagne: '', contenu: '', google_ads: false, referent: '' });
  });

  it('jointe à chaque session et à chaque retour, sans les valeurs vides', () => {
    let now = Date.UTC(2026, 11, 4, 12);
    const evts: Evenement[] = [];
    const m = nouvelle(() => now, e => evts.push(e), () => ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=tiktok&utm_campaign=noel&gclid=abc' }));
    m.session();
    now += JOUR;
    m.session();
    const s = evts.filter(e => e.nom === 'session');
    for (const e of [...s, evts.find(e => e.nom === 'retour')!]) {
      expect(e.props).toMatchObject({ source: 'tiktok', campagne: 'noel', google_ads: true });
      expect(e.props).not.toHaveProperty('support');
    }
    expect(s[0].props).toMatchObject({ langue: 'fr', tactile: true, portail: 'site' });
    for (const e of evts) expect(Object.keys(pourCollecte(e).props).length).toBeLessThanOrEqual(30);
  });

  it('calculée une seule fois : gardée dans l’état de mesure, même si l’URL change ensuite', () => {
    const fichier = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => fichier.get(k) ?? null, setItem: (k: string, v: string) => void fichier.set(k, v), removeItem: (k: string) => void fichier.delete(k) });
    try {
      const evts: Evenement[] = [];
      nouvelle(() => 0, e => evts.push(e), () => ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=newsletter' })).session();
      nouvelle(() => 0, e => evts.push(e), () => ctx({ referrer: 'https://www.bing.com/' })).session();
      expect(evts.filter(e => e.nom === 'session').map(e => e.props.source)).toEqual(['newsletter', 'newsletter']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('un joueur d’avant cette mesure (état sans acquisition) : source « inconnue », rien recalculé', () => {
    const fichier = new Map<string, string>([['palissandre.mesure', JSON.stringify({ premier: jourLocal(0) - 3, jours: [0, 1], signales: [1] })]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => fichier.get(k) ?? null, setItem: (k: string, v: string) => void fichier.set(k, v), removeItem: (k: string) => void fichier.delete(k) });
    try {
      const evts: Evenement[] = [];
      const m = nouvelle(() => 0, e => evts.push(e), () => ctx({ url: 'https://jeu.orbitestudio.com/?utm_source=tiktok' }));
      m.session();
      const s = evts.find(e => e.nom === 'session')!;
      expect(s.props).toMatchObject({ source: 'inconnue', nouveau: false });
      expect(s.props).not.toHaveProperty('campagne');
      expect(evts.find(e => e.nom === 'retour')!.props).toMatchObject({ j: 3, source: 'inconnue' });
      expect(JSON.parse(fichier.get('palissandre.mesure')!).acquisition).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it('Install Referrer de l’app native : ne change la source que si elle vaut encore « play »', () => {
    const m = nouvelle(() => 0, () => {}, () => ctx({ natif: true }));
    expect(m.acquisition()!.source).toBe('play');
    expect(m.fixerAcquisitionNative('utm_source=google-play&utm_medium=organic')).toBe(false);   // installation naturelle
    expect(m.fixerAcquisitionNative('')).toBe(false);
    expect(m.fixerAcquisitionNative('utm_medium=organic')).toBe(false);                            // ni utm_source ni gclid
    expect(m.acquisition()!.source).toBe('play');
    expect(m.fixerAcquisitionNative('?utm_source=Newsletter&utm_medium=email&utm_campaign=noel&utm_content=a')).toBe(true);
    expect(m.acquisition()).toMatchObject({ source: 'newsletter', support: 'email', campagne: 'noel', contenu: 'a', google_ads: false });
    expect(m.fixerAcquisitionNative('utm_source=autre')).toBe(false);                              // déjà précisée
    const web = nouvelle(() => 0, () => {}, () => ctx({}));
    expect(web.fixerAcquisitionNative('utm_source=x')).toBe(false);
    expect(web.acquisition()!.source).toBe('direct');
  });
});

describe('joueurs actifs par jour et rétention longue', () => {
  it('premiere_du_jour : vraie à la première session du jour seulement', () => {
    let now = Date.UTC(2026, 11, 4, 9);
    const evts: Evenement[] = [];
    const m = nouvelle(() => now, e => evts.push(e), () => CTX);
    m.session(); m.session();
    now += JOUR;
    m.session();
    expect(evts.filter(e => e.nom === 'session').map(e => e.props.premiere_du_jour)).toEqual([true, false, true]);
  });

  it('retour à J1, J3, J7, J14 et J30, au jour exact et une seule fois (J30 juste même avec 60 jours gardés)', () => {
    let now = Date.UTC(2026, 11, 4, 12);
    const evts: Evenement[] = [];
    const m = nouvelle(() => now, e => evts.push(e), () => CTX);
    for (let j = 0; j <= 31; j++) { m.session(); m.session(); now += JOUR; }
    expect(evts.filter(e => e.nom === 'retour').map(e => e.props.j)).toEqual(RETOURS);
    expect(RETOURS).toEqual([1, 3, 7, 14, 30]);
    // joueur qui revient seulement à J30 (pas entre-temps) : J30 signalé, rien d'autre
    const evts2: Evenement[] = [];
    let t2 = Date.UTC(2026, 11, 4, 12);
    const m2 = nouvelle(() => t2, e => evts2.push(e), () => CTX);
    m2.session();
    t2 += 30 * JOUR;
    m2.session();
    expect(evts2.filter(e => e.nom === 'retour').map(e => e.props.j)).toEqual([30]);
  });

  it('J30 juste avec 60 jours gardés au plus', () => {
    let now = Date.UTC(2026, 0, 1, 12);
    const evts: Evenement[] = [];
    const m = nouvelle(() => now, e => evts.push(e), () => CTX);
    for (let j = 0; j < 90; j++) { m.session(); now += JOUR; }
    expect(evts.filter(e => e.nom === 'retour').map(e => e.props.j)).toEqual([1, 3, 7, 14, 30]);
    expect(evts.filter(e => e.nom === 'session').at(-1)!.props.jours_actifs).toBe(60);
  });
});

describe('sessions de test', () => {
  const stockage = () => {
    const fichier = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => fichier.get(k) ?? null, setItem: (k: string, v: string) => void fichier.set(k, v), removeItem: (k: string) => void fichier.delete(k) });
    return fichier;
  };
  const evt: Evenement = { nom: 'session', props: { jour: 0, source: 'direct' }, t: 1 };

  it('navigateur piloté : test: true dans les props envoyées', () => {
    stockage();
    const test = estSessionTest(() => ({ webdriver: true, url: 'https://jeu.example/' }));
    expect(test).toBe(true);
    expect(marquerTest(pourCollecte(evt), test).props).toEqual({ jour: 0, source: 'direct', test: true });
    vi.unstubAllGlobals();
  });

  it('?test=1 marque l\'appareil, ?test=0 efface le marqueur', () => {
    const fichier = stockage();
    expect(estSessionTest(() => ({ webdriver: false, url: 'https://jeu.example/?utm_source=x&test=1' }))).toBe(true);
    expect(fichier.get(CLE_TEST)).toBe('1');
    expect(estSessionTest(() => ({ webdriver: false, url: 'https://jeu.example/' }))).toBe(true);
    expect(estSessionTest(() => ({ webdriver: false, url: 'https://jeu.example/?test=0' }))).toBe(false);
    expect(fichier.has(CLE_TEST)).toBe(false);
    vi.unstubAllGlobals();
  });

  it('cas normal ou sans navigateur : pas de clé test', () => {
    stockage();
    const test = estSessionTest(() => ({ webdriver: false, url: 'https://jeu.example/' }));
    expect(test).toBe(false);
    expect(marquerTest(pourCollecte(evt), test).props).not.toHaveProperty('test');
    vi.unstubAllGlobals();
    expect(estSessionTest()).toBe(false);
    expect(estSessionTest(() => { throw new Error('hors navigateur'); })).toBe(false);
  });

  it('reste dans la limite de 30 clés du collecteur', () => {
    const props = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
    const e = marquerTest(pourCollecte({ nom: 'x', props, t: 1 }), true);
    expect(Object.keys(e.props)).toHaveLength(30);
    expect(e.props.test).toBe(true);
  });
});

describe('Install Referrer : règle commune de la source', () => {
  it('clic Google Ads compté « google_ads » comme sur le web, jamais la valeur du gclid', () => {
    for (const ref of ['gclid=SECRET&utm_source=google&utm_medium=cpc&utm_campaign=lancement', 'gbraid=SECRET&utm_campaign=lancement',
      'utm_source=google-play&wbraid=SECRET&utm_campaign=lancement']) {
      const m = nouvelle(() => 0, () => {}, () => ctx({ natif: true }));
      expect(m.fixerAcquisitionNative(ref)).toBe(true);
      expect(m.acquisition()).toMatchObject({ source: 'google_ads', campagne: 'lancement', google_ads: true });
      expect(JSON.stringify(m.acquisition())).not.toContain('SECRET');
    }
    const autre = nouvelle(() => 0, () => {}, () => ctx({ natif: true }));
    autre.fixerAcquisitionNative('utm_source=YouTube&utm_medium=video&gclid=SECRET');
    expect(autre.acquisition()).toMatchObject({ source: 'youtube', support: 'video', google_ads: true });
  });
});

describe('Install Referrer (appli Android, premier lancement)', () => {
  let fichier = new Map<string, string>();
  beforeEach(() => {
    fichier = new Map();
    vi.stubGlobal('localStorage', { getItem: (k: string) => fichier.get(k) ?? null, setItem: (k: string, v: string) => void fichier.set(k, v), removeItem: (k: string) => void fichier.delete(k) });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const android = () => ctx({ natif: true, url: 'https://localhost/' });

  it('les événements attendent le referrer, puis partent avec la source de la campagne', async () => {
    const recus: Evenement[] = [];
    const m = nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), android);
    m.session({ version: 'x' });
    m.evenement('partie_debut', {});
    expect(recus).toEqual([]);
    expect(m.tampon.map(e => e.nom)).toEqual(['session', 'partie_debut']);   // le tampon de debug ne change pas
    await m.attendreReferrer(async () => 'utm_source=google&utm_medium=cpc&utm_campaign=noel&gclid=abc');
    expect(recus.map(e => e.nom)).toEqual(['session', 'partie_debut']);
    expect(recus[0].props).toMatchObject({ source: 'google_ads', support: 'cpc', campagne: 'noel', google_ads: true, version: 'x', portail: 'play' });
    expect(JSON.stringify(recus) + JSON.stringify([...fichier])).not.toContain('abc');
    m.evenement('apres', {});
    expect(recus).toHaveLength(3);
  });

  it('installation naturelle ou referrer illisible : source « play », événements envoyés', async () => {
    const recus: Evenement[] = [];
    const m = nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), android);
    m.session();
    await m.attendreReferrer(async () => { throw new Error('service absent'); });
    expect(recus[0].props.source).toBe('play');
    fichier.clear();
    const recus2: Evenement[] = [];
    const n = nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus2.push(e), android);
    n.session();
    await n.attendreReferrer(async () => 'utm_source=google-play&utm_medium=organic');
    expect(recus2[0].props).toMatchObject({ source: 'play' });
    expect(recus2[0].props).not.toHaveProperty('support');
  });

  it('filet : sans réponse, les événements partent au bout de 8 s', () => {
    vi.useFakeTimers();
    const recus: Evenement[] = [];
    nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), android).session();
    vi.advanceTimersByTime(7999);
    expect(recus).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(recus.map(e => [e.nom, e.props.source])).toEqual([['session', 'play']]);
  });

  it('web, iOS ou joueur déjà connu : rien n’est retenu', async () => {
    const recus: Evenement[] = [];
    nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), () => ctx({})).session();
    expect(recus).toHaveLength(1);
    const deja = nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), android);
    deja.session();
    expect(recus).toHaveLength(2);
    await deja.attendreReferrer(async () => 'utm_source=google&gclid=abc');
    expect(deja.acquisition()!.source).toBe('direct');
    fichier.clear();
    nouvelle(() => Date.UTC(2026, 11, 4, 12), e => recus.push(e), () => ctx({ natif: true, ios: true })).session();
    expect(recus).toHaveLength(3);
  });
});

describe('envoi au collecteur (kit)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('jeu et plateforme envoyés, rien si le joueur a coupé la mesure, rien hors build', async () => {
    const { creerEnvoi, COLLECTE } = await import('../src/mesure');
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    vi.stubGlobal('window', { dispatchEvent: () => true });
    vi.stubGlobal('CustomEvent', class { constructor(public type: string, public init: unknown) {} });
    const envois: [string, string][] = [];
    vi.stubGlobal('navigator', { sendBeacon: (u: string, d: string) => { envois.push([u, d]); return true; } });
    const e = { nom: 'session', props: { jour: 0 }, t: 1 };
    creerEnvoi({ jeu: 'tuileau', env: {} }).envoyer(e);
    expect(envois).toEqual([]);
    const envoi = creerEnvoi({ jeu: 'tuileau', env: { PROD: true } });
    envoi.envoyer(e);
    expect(envois[0]![0]).toBe(COLLECTE);
    expect(JSON.parse(envois[0]![1])).toMatchObject({ jeu: 'tuileau', plateforme: 'web', nom: 'session' });
    envoi.regler(false);
    envoi.envoyer(e);
    expect(envois.length).toBe(1);
    expect(m.get('tuileau.mesureEnvoi')).toBe('non');
    expect(creerEnvoi({ jeu: 'tuileau', env: { PROD: true } }).actif()).toBe(false);
  });
});

describe('ajouts 0.5.0 (Teinte, Tonnelle)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const local = () => {
    const f = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => f.get(k) ?? null, setItem: (k: string, v: string) => void f.set(k, v), removeItem: (k: string) => void f.delete(k) });
    return f;
  };
  const CTXK: Contexte = { url: 'https://jeu.orbitestudio.com/', referrer: '', portail: '', natif: false, ios: false, langue: 'fr', tactile: true };

  it('étapes génériques : niveau (Teinte, état et tableaux de bord repris), chapitre, échec, abandon', () => {
    const f = local();
    let t = Date.UTC(2026, 11, 1, 12);
    const j = jourLocal(t);
    // état de Teinte avant le kit : 4 niveaux commencés hier
    f.set('teinte.mesure', JSON.stringify({ premier: j - 5, jours: [4], niveaux: { '4': 4 }, signales: [] }));
    const recus: Evenement[] = [];
    const m = new Mesure({ jeu: 'teinte', now: () => t, envoyer: (e) => recus.push(e), contexte: () => CTXK,
      reprendre: { niveaux: 'niveau' }, hier: { niveau: 'niveaux_hier' } });
    m.session();
    expect(recus.at(-1)!.props).toMatchObject({ niveaux_hier: 4 });
    m.etape('niveau', 12, 'debut');
    t += 90_000;
    m.etape('niveau', 12, 'fin', { etoiles: 3 });
    expect(recus.slice(-2).map((e) => e.nom)).toEqual(['niveau_debut', 'niveau_fin']);
    expect(recus.at(-1)!.props).toMatchObject({ niveau: 12, niveau_du_jour: 1, duree_s: 90, etoiles: 3 });
    m.etape('chapitre', 'foret', 'debut');
    m.etape('chapitre', 'foret', 'abandon');
    m.etape('niveau', 13, 'debut');
    t += 5_000;
    m.etape('niveau', 13, 'echec', { duree_s: 4 });          // le jeu donne sa durée : elle prime
    expect(recus.slice(-3).map((e) => [e.nom, e.props.duree_s])).toEqual([['chapitre_abandon', 0], ['niveau_debut', undefined], ['niveau_echec', 4]]);
    expect([m.etapesDuJour('niveau'), m.etapesDuJour('chapitre'), m.etapesDuJour('monde')]).toEqual([2, 1, 0]);
    expect(JSON.parse(f.get('teinte.mesure')!).etapes.niveau).toMatchObject({ '4': 4, '5': 2 });
  });

  it('champs du jeu sur chaque événement, et nom du champ de durée (Tonnelle : duree_mur_s)', () => {
    local();
    let t = 0;
    const recus: Evenement[] = [];
    const m = new Mesure({ jeu: 'tonnelle', now: () => t, envoyer: (e) => recus.push(e), contexte: () => CTXK,
      dureeAuto: 'duree_mur_s', champs: () => ({ version: '2.1.0' }) });
    m.partieDebut(); t += 120_000; m.partieFin({ duree_s: 100 });
    expect(recus.at(-1)!.props).toMatchObject({ duree_s: 100, duree_mur_s: 120, version: '2.1.0' });
    m.evenement('tuto', { etape: 2, version: 'autre' });
    expect(recus.at(-1)!.props).toMatchObject({ etape: 2, version: 'autre' });   // les props de l'appel priment
  });

  it('ancienne clé de refus reprise une fois (tonnelle.mesureCoupee → tonnelle.mesureEnvoi)', () => {
    const f = local();
    f.set('tonnelle.mesureCoupee', 'oui');
    const m = new Mesure({ jeu: 'tonnelle', ancienneCleCoupee: 'tonnelle.mesureCoupee', envoyer: () => {}, contexte: () => CTXK });
    expect(m.envoi.actif()).toBe(false);
    expect(f.get('tonnelle.mesureEnvoi')).toBe('non');
    expect(f.has('tonnelle.mesureCoupee')).toBe(false);
  });

  it('attendreReferrer: false : rien n’attend au premier lancement Android', () => {
    local();
    const recus: Evenement[] = [];
    new Mesure({ jeu: 'tonnelle', attendreReferrer: false, envoyer: (e) => recus.push(e), contexte: () => ({ ...CTXK, natif: true }) }).session();
    expect(recus.map((e) => e.nom)).toEqual(['session']);
  });

  it('portail du build et erreurs signalées (cinq au plus)', async () => {
    const { brancherErreurs, portailDeBuild } = await import('../src/mesure');
    expect([portailDeBuild('CrazyGames'), portailDeBuild('h5'), portailDeBuild(undefined)]).toEqual(['crazygames', '', '']);
    const vus: Props[] = [];
    const signaler = brancherErreurs({ evenement: (_n, p) => { vus.push(p!); } }, '1.2.0');
    for (let i = 0; i < 7; i++) signaler(`boum ${i}`, 'https://jeu/assets/index-abc.js?v=2', 10);
    expect(vus.length).toBe(5);
    expect(vus[0]).toEqual({ message: 'boum 0', fichier: 'index-abc.js', version: '1.2.0', ligne: 10 });
  });
});
