// Socle Web Audio des jeux : un AudioContext créé au besoin, un gain général et deux bus (sons, musique) réglés
// séparément et retenus, le déblocage au premier geste du joueur, et le silence quand le jeu passe en arrière-plan
// ou qu'une pub est à l'écran. Chaque jeu garde ses propres sons : il les synthétise dans sortieSons() / sortieMusique().
//
//   const son = creerSon({ cles: { sons: 'jeu.sons', musique: 'jeu.musique' } });
//   const s = son.sortieSons(); if (s) { const c = s.context; … g.connect(s); }
//   son.surChangement((e) => (e.musique && e.debloque && !e.coupe ? lancerMusique() : arreterMusique()));
import { estNatif } from './plateforme.js';
import { store, type Stockage } from './stockage.js';

/** Volumes (0 à 1) du gain général, des deux bus et des bus nommés du jeu (option `bus` : « ambiance »…). */
export interface Volumes {
  general: number;
  sons: number;
  musique: number;
  [bus: string]: number;
}

/** Réglages retenus, lus et écrits par le jeu lui-même (option `etatJeu`). */
export interface ReglagesSon {
  sons: boolean;
  musique: boolean;
  /** Bus nommés actifs. */
  bus: Record<string, boolean>;
  volumes: Volumes;
}

/** État transmis aux abonnés. */
export interface EtatSon {
  sons: boolean;
  musique: boolean;
  /** Coupé de force (arrière-plan, pub…) : contexte suspendu. */
  coupe: boolean;
  /** Un geste du joueur a débloqué l'audio. */
  debloque: boolean;
  volumes: Volumes;
  /** Bus nommés actifs (option `bus`). */
  bus: Record<string, boolean>;
}

/** Ce que le jeu peut brancher sur le graphe à sa création (réverbération, filtre, compresseur…). */
export interface NoeudsSon {
  contexte: AudioContext;
  general: GainNode;
  sons: GainNode;
  musique: GainNode;
  /** Bus nommés du jeu (option `bus`), branchés sur le gain général. */
  bus: Record<string, GainNode>;
}

export interface OptionsSon {
  stockage?: Stockage;
  /** Clés des réglages : sons, musique et bus nommés (« oui » / « non »), volumes (JSON). Sans clé, rien n'est retenu. */
  cles?: { sons?: string; musique?: string; volumes?: string; bus?: Record<string, string> };
  /** Fabrique du contexte (par défaut new AudioContext, ou webkitAudioContext). */
  contexte?: () => AudioContext;
  /** Page écoutée (visibilitychange, gestes) ; null : aucune écoute. Par défaut document. */
  document?: Document | null;
  /** Silence quand la page est cachée : toujours (true, défaut), seulement en appli native ('appli'), jamais (false). */
  couperEnArrierePlan?: boolean | 'appli';
  /** Dit si le jeu tourne en appli (pour 'appli') ; par défaut estNatif() (Capacitor). */
  dansAppli?: () => boolean;
  /**
   * Gestes qui débloquent l'audio. Par défaut pointerdown, pointerup, touchend, click et keydown : sur écran tactile,
   * seuls pointerup, touchend et click comptent comme geste du joueur pour le navigateur. Écoutés jusqu'à ce que le
   * contexte tourne vraiment. [] : le jeu appelle debloquer().
   */
  gestes?: readonly string[];
  /** Volumes de départ, avant ceux retenus (par défaut 1, 1, 1). */
  volumes?: Partial<Volumes>;
  /** Appelé une fois le graphe créé : bus → général → destination. Le jeu peut y ajouter ses effets. */
  surCreation?: (n: NoeudsSon) => void;
  /** iPhone (iOS 17+) : jouer même avec le bouton silencieux (navigator.audioSession = 'playback'). */
  ignorerSilencieux?: boolean;
  /**
   * Bus de plus que sons et musique (Corsaven : ['ambiance']), chacun activable, avec son volume retenu (clé
   * cles.bus[nom] en « oui » / « non », volume dans cles.volumes). Pas « general », « sons » ni « musique ».
   */
  bus?: readonly string[];
  /**
   * Réglages gardés par le jeu lui-même au lieu des clés du kit (Corsaven : un volume par clé en texte « 0.50 »,
   * ancienne clé « non ») : `lire` au départ (champs absents : valeurs par défaut), `ecrire` après chaque changement.
   */
  etatJeu?: {
    lire(): { sons?: boolean; musique?: boolean; bus?: Record<string, boolean>; volumes?: Partial<Volumes> } | null | undefined;
    ecrire(r: ReglagesSon): void;
  };
}

export interface Son {
  /** Contexte (créé au premier appel, relancé s'il était suspendu) ; null si l'audio manque ou est coupé. */
  contexte(): AudioContext | null;
  /** Bus des sons ; null si les sons sont désactivés, coupés ou indisponibles (rien à jouer). */
  sortieSons(): GainNode | null;
  /** Bus de la musique ; null si la musique est désactivée, coupée ou indisponible. */
  sortieMusique(): GainNode | null;
  /** Bus nommé (option `bus`) ; null s'il est inconnu, désactivé, coupé ou indisponible. */
  sortieBus(nom: string): GainNode | null;
  busActif(nom: string): boolean;
  activerBus(nom: string, v: boolean): void;
  sonsActifs(): boolean;
  musiqueActive(): boolean;
  activerSons(v: boolean): void;
  activerMusique(v: boolean): void;
  /** Volumes en cours. */
  volumes(): Volumes;
  /** Change un ou plusieurs volumes, bus nommés compris (bornés entre 0 et 1, retenus si cles.volumes ou etatJeu). */
  regler(v: Partial<Volumes>): void;
  /** Coupe (ou rétablit) tout pour une raison donnée ('pub', 'pause'…) ; le son revient quand plus aucune ne tient. */
  couper(raison: string, oui: boolean): void;
  /** Vrai si au moins une raison coupe le son. */
  coupe(): boolean;
  /** Débloque l'audio (à appeler pendant un geste du joueur si `gestes` est vide). */
  debloquer(): void;
  etat(): EtatSon;
  /** Appelé à chaque changement d'état ; renvoie de quoi se désabonner. */
  surChangement(f: (e: EtatSon) => void): () => void;
  /** Retire les écouteurs et ferme le contexte. */
  arreter(): void;
}

const ARRIERE_PLAN = 'arriere-plan';
const borne = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);

function fabriqueParDefaut(): AudioContext {
  const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const C = g.AudioContext ?? g.webkitAudioContext;
  if (!C) throw new Error('Web Audio indisponible');
  return new C();
}

/** Socle audio d'un jeu : rien n'est créé avant le premier son ou le premier geste. */
export function creerSon(o: OptionsSon = {}): Son {
  const ls = o.stockage ?? store;
  const cles = o.cles ?? {};
  const nomsBus = [...new Set(o.bus ?? [])].filter((b) => b && !['general', 'sons', 'musique'].includes(b));
  const page = o.document === undefined ? (globalThis as { document?: Document }).document ?? null : o.document;
  let jeu: ReturnType<NonNullable<OptionsSon['etatJeu']>['lire']> = null;
  if (o.etatJeu) { try { jeu = o.etatJeu.lire(); } catch { jeu = null; } }
  const lu: Partial<Volumes> | null = o.etatJeu ? (jeu?.volumes ?? null) : cles.volumes ? ls.json<Partial<Volumes> | null>(cles.volumes, null) : null;
  const vol: Volumes = {
    general: borne(lu?.general, borne(o.volumes?.general, 1)),
    sons: borne(lu?.sons, borne(o.volumes?.sons, 1)),
    musique: borne(lu?.musique, borne(o.volumes?.musique, 1)),
  };
  for (const b of nomsBus) vol[b] = borne(lu?.[b], borne(o.volumes?.[b], 1));
  const actifLu = (cle: string | undefined, j: boolean | undefined) =>
    o.etatJeu ? j !== false : cle ? ls.get(cle) !== 'non' : true;
  let sons = actifLu(cles.sons, jeu?.sons);
  let musique = actifLu(cles.musique, jeu?.musique);
  const busActifs: Record<string, boolean> = {};
  for (const b of nomsBus) busActifs[b] = actifLu(cles.bus?.[b], jeu?.bus?.[b]);
  const retenir = () => {
    if (!o.etatJeu) return;
    try { o.etatJeu.ecrire({ sons, musique, bus: { ...busActifs }, volumes: { ...vol } }); } catch { /* */ }
  };
  let debloque = false;
  let ferme = false;
  let echec = false;
  const raisons = new Set<string>();
  const abonnes = new Set<(e: EtatSon) => void>();
  let n: NoeudsSon | null = null;

  const etat = (): EtatSon => ({ sons, musique, coupe: raisons.size > 0, debloque, volumes: { ...vol }, bus: { ...busActifs } });
  const prevenir = () => { const e = etat(); for (const f of [...abonnes]) { try { f(e); } catch { /* */ } } };

  const appliquer = () => {
    if (!n) return;
    try {
      n.general.gain.value = vol.general;
      n.sons.gain.value = sons ? vol.sons : 0;
      n.musique.gain.value = musique ? vol.musique : 0;
      for (const b of nomsBus) { const g = n.bus[b]; if (g) g.gain.value = busActifs[b] ? vol[b]! : 0; }
    } catch { /* */ }
  };

  function creer(): NoeudsSon | null {
    if (n || echec || ferme) return n;
    try {
      const c = (o.contexte ?? fabriqueParDefaut)();
      const general = c.createGain();
      const bs = c.createGain();
      const bm = c.createGain();
      bs.connect(general);
      bm.connect(general);
      const bus: Record<string, GainNode> = {};
      for (const b of nomsBus) { const g = c.createGain(); g.connect(general); bus[b] = g; }
      general.connect(c.destination);
      n = { contexte: c, general, sons: bs, musique: bm, bus };
      appliquer();
      if (raisons.size) suspendre(c);
      try { o.surCreation?.(n); } catch { /* */ }
    } catch {
      echec = true;
      n = null;
    }
    return n;
  }

  const relancer = (c: AudioContext) => {
    try { if (c.state === 'suspended' || (c.state as string) === 'interrupted') void c.resume()?.catch?.(() => undefined); } catch { /* */ }
  };
  // suspend() est asynchrone : si la dernière raison de couper tombe entre-temps, on relance aussitôt après
  function suspendre(c: AudioContext) {
    try {
      void Promise.resolve(c.suspend?.()).then(() => { if (!raisons.size) relancer(c); }, () => undefined);
    } catch { /* */ }
  }

  function contexte(): AudioContext | null {
    if (raisons.size) return null;
    const x = creer();
    if (!x) return null;
    relancer(x.contexte);
    return x.contexte;
  }

  function couper(raison: string, oui: boolean) {
    const avant = raisons.size > 0;
    if (oui) raisons.add(raison); else raisons.delete(raison);
    const apres = raisons.size > 0;
    if (avant === apres) return;
    const c = n?.contexte;
    try {
      if (c && apres) suspendre(c);
      // relancé même si l'état dit encore « running » : un suspend() en cours finirait sinon par tout couper
      if (c && !apres) void c.resume?.()?.catch?.(() => undefined);
    } catch { /* */ }
    prevenir();
  }

  // ——— déblocage au premier geste
  const gestes = o.gestes ?? ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
  const surGeste = () => debloquer();
  function retirerGestes() {
    for (const g of gestes) { try { page?.removeEventListener(g, surGeste, true); } catch { /* */ } }
  }
  const finir = (c: AudioContext) => {
    if (debloque || c.state !== 'running') return;
    debloque = true;
    retirerGestes();
    // coupé pendant le geste (pub, arrière-plan) : l'audio est ouvert, on le remet en pause
    if (raisons.size) suspendre(c);
    prevenir();
  };
  function debloquer() {
    if (debloque) return;
    const x = creer();
    if (!x) return;
    const c = x.contexte;
    // Safari (iPhone) : relancer et jouer un son vide pendant le geste ouvre l'audio, même si le jeu est coupé
    try {
      const src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, 22050);
      src.connect(c.destination);
      src.start(0);
    } catch { /* */ }
    try {
      const p = c.state === 'running' ? undefined : c.resume?.();
      finir(c);
      if (p) void Promise.resolve(p).then(() => finir(c), () => undefined);
    } catch { /* */ }
  }
  for (const g of gestes) { try { page?.addEventListener(g, surGeste, { capture: true, passive: true }); } catch { /* */ } }

  // ——— arrière-plan
  const surVisibilite = () => {
    const mode = o.couperEnArrierePlan ?? true;
    if (mode === false) return;
    if (mode === 'appli') {
      let appli = false;
      try { appli = (o.dansAppli ?? estNatif)(); } catch { /* */ }
      if (!appli) return;
    }
    let cache = false;
    try { cache = !!page?.hidden || page?.visibilityState === 'hidden'; } catch { /* */ }
    couper(ARRIERE_PLAN, cache);
  };
  try { page?.addEventListener('visibilitychange', surVisibilite); } catch { /* */ }

  if (o.ignorerSilencieux) {
    try {
      const s = (globalThis.navigator as (Navigator & { audioSession?: { type: string } }) | undefined)?.audioSession;
      if (s) s.type = 'playback';
    } catch { /* */ }
  }

  return {
    contexte,
    sortieSons: () => (sons && contexte() ? n!.sons : null),
    sortieMusique: () => (musique && contexte() ? n!.musique : null),
    sortieBus: (nom) => (nomsBus.includes(nom) && busActifs[nom] && contexte() ? n!.bus[nom] ?? null : null),
    busActif: (nom) => !!busActifs[nom],
    activerBus(nom, v) {
      if (!nomsBus.includes(nom)) return;
      const c = cles.bus?.[nom];
      if (c && !o.etatJeu) ls.set(c, v ? 'oui' : 'non');
      if (v === busActifs[nom]) return;
      busActifs[nom] = v; retenir(); appliquer(); prevenir();
    },
    sonsActifs: () => sons,
    musiqueActive: () => musique,
    activerSons(v) {
      if (cles.sons && !o.etatJeu) ls.set(cles.sons, v ? 'oui' : 'non');
      if (v === sons) return;
      sons = v; retenir(); appliquer(); prevenir();
    },
    activerMusique(v) {
      if (cles.musique && !o.etatJeu) ls.set(cles.musique, v ? 'oui' : 'non');
      if (v === musique) return;
      musique = v; retenir(); appliquer(); prevenir();
    },
    volumes: () => ({ ...vol }),
    regler(v) {
      vol.general = borne(v.general, vol.general);
      vol.sons = borne(v.sons, vol.sons);
      vol.musique = borne(v.musique, vol.musique);
      for (const b of nomsBus) vol[b] = borne(v[b], vol[b]!);
      if (o.etatJeu) retenir();
      else if (cles.volumes) ls.ecrireJson(cles.volumes, vol);
      appliquer(); prevenir();
    },
    couper,
    coupe: () => raisons.size > 0,
    debloquer,
    etat,
    surChangement(f) { abonnes.add(f); return () => { abonnes.delete(f); }; },
    arreter() {
      ferme = true;
      retirerGestes();
      try { page?.removeEventListener('visibilitychange', surVisibilite); } catch { /* */ }
      abonnes.clear();
      const c = n?.contexte;
      n = null;
      try { void c?.close?.()?.catch?.(() => undefined); } catch { /* */ }
    },
  };
}
