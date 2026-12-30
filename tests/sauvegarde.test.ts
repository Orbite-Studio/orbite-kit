// Sauvegarde en ligne : plusieurs appareils reliés au même compte, un faux orbitestudio.com en mémoire.
// Le jeu d'essai range des parties { nom, niveaux, pieces } : un emplacement par joueur, fusion « le plus de progrès ».
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creerSauvegarde, type Emplacements, type EtatSauvegarde } from '../src/sauvegarde';
import { creerStockage } from '../src/stockage';
import { fauxServeur, fauxStorage } from './faux';

interface Partie { nom: string; niveaux: Record<string, number>; pieces: number }
const vide = (p: Partie) => !Object.keys(p.niveaux).length;
const fusionner = (a: Partie, b: Partie, recentA: boolean): Partie => {
  const niveaux: Record<string, number> = { ...a.niveaux };
  for (const [k, v] of Object.entries(b.niveaux)) niveaux[k] = Math.max(niveaux[k] ?? 0, v);
  return { nom: (recentA ? a : b).nom, niveaux, pieces: Math.max(a.pieces, b.pieces) };
};

let serveur: ReturnType<typeof fauxServeur>;
const LIEN = JSON.stringify({ compte: '0f8fad5b-d9cb-469f-a165-70867728950e', email: 'k***@gmail.com', lien: 'jeton' });

/** Un appareil : son stockage (parties sous « essai:p:<emplacement> »), relié ou non. */
function appareil(relie = true) {
  const m = new Map<string, string>();
  if (relie) m.set('essai:orbite', LIEN);
  return m;
}

/** Ouvre le jeu sur cet appareil (objets neufs, comme un lancement) et fait la première synchro. */
async function ouvrir(m: Map<string, string>, o: { refuserSuppression?: boolean } = {}) {
  const ls = creerStockage(() => fauxStorage(m));
  const cle = (e: string) => `essai:p:${e}`;
  const liste = () => [...m.keys()].filter((k) => k.startsWith('essai:p:')).map((k) => k.slice(8));
  const lire = (e: string) => ls.json<Partie | null>(cle(e), null);
  const emplacements: Emplacements<Partie> = {
    connu: (e) => m.has(cle(e)),
    lire,
    ecrire: (e, p) => void ls.ecrireJson(cle(e), p),
    aEnvoyer: () => liste().filter((e) => { const p = lire(e); return p && !vide(p); }),
    adopter(e, d) {
      // Même joueur déjà ici, pas encore en ligne : fusion ; sinon, nouvel emplacement.
      const meme = liste().find((x) => !serveur.lignes.has(x) && lire(x)?.nom === d.nom);
      if (meme) {
        const ici = lire(meme) as Partie;
        ls.remove(cle(meme));
        ls.ecrireJson(cle(e), fusionner(ici, d, false));
        return 'fusion';
      }
      ls.ecrireJson(cle(e), d);
      return 'repris';
    },
    supprimer(e) {
      if (o.refuserSuppression) return false;
      ls.remove(cle(e));
      return true;
    },
  };
  const decoder = vi.fn((d: unknown) => d as Partie);
  const compte = {
    lien: () => ls.json('essai:orbite', null),
    postRelie: async (chemin: string, corps: Record<string, unknown> = {}) => {
      if (!m.has('essai:orbite')) throw new Error('non relié');
      const r = await serveur.fetch(`/api/orbite${chemin}`, { method: 'POST', body: JSON.stringify({ compte: 'c', joueur: 'j', lien: 'jeton', ...corps }) });
      return { ok: r.ok, statut: r.status, corps: (await r.json()) as Record<string, unknown> };
    },
  };
  const s = creerSauvegarde<Partie>({ cle: 'essai:nuage', compte, emplacements, format: 2, decoder, fusionner, evenements: () => null, stockage: ls });
  const changements: string[][] = [];
  const etats: EtatSauvegarde[] = [];
  s.surEtat((e) => etats.push(e));
  s.demarrer((c) => changements.push(c));
  await s.synchroniser();
  /** Le joueur joue : la partie change, le jeu enregistre et prévient. */
  const jouer = (e: string, nom: string, niveau: string, etoiles: number, pieces = 0) => {
    const p = lire(e) ?? { nom, niveaux: {}, pieces: 0 };
    p.niveaux[niveau] = Math.max(p.niveaux[niveau] ?? 0, etoiles);
    p.pieces += pieces;
    emplacements.ecrire(e, p);
    s.noterModification(e);
  };
  return { s, lire, liste, jouer, changements, etats, decoder, ls, emplacements };
}

beforeEach(() => {
  serveur = fauxServeur();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 30, 10));
});
afterEach(() => vi.useRealTimers());

describe('sauvegarde en ligne', () => {
  it('un appareil envoie ; un appareil neuf retrouve la partie ; rien n’est renvoyé sans changement', async () => {
    const a = appareil();
    let t = await ouvrir(a);
    t.jouer('principal', 'Léa', 'n1', 3, 10);
    await t.s.synchroniser();
    expect(serveur.lignes.get('principal')?.data).toEqual({ format: 2, partie: { nom: 'Léa', niveaux: { n1: 3 }, pieces: 10 } });

    const b = await ouvrir(appareil());
    expect(b.lire('principal')).toEqual({ nom: 'Léa', niveaux: { n1: 3 }, pieces: 10 });
    expect(b.changements).toEqual([['principal']]);
    expect(b.decoder).toHaveBeenCalledWith({ nom: 'Léa', niveaux: { n1: 3 }, pieces: 10 }, 2);

    const ecritures = serveur.appels.filter((x) => x.url.endsWith('/ecrire')).length;
    t = await ouvrir(a);
    expect(serveur.appels.filter((x) => x.url.endsWith('/ecrire')).length).toBe(ecritures);
    expect(serveur.lignes.get('principal')?.revision).toBe(1);
    expect(t.etats.at(-1)).toEqual({ etat: 'ok', derniere: '2026-12-30T10:00:00.000Z' });
  });

  it('envoi différé : quelques secondes après une modification', async () => {
    const t = await ouvrir(appareil());
    t.jouer('principal', 'Léa', 'n1', 1);
    t.jouer('principal', 'Léa', 'n2', 1);
    expect(serveur.lignes.size).toBe(0);
    await vi.advanceTimersByTimeAsync(3999);
    expect(serveur.lignes.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await t.s.synchroniser();
    expect(serveur.lignes.get('principal')?.revision).toBe(1); // un seul envoi pour les deux
  });

  it('joué sur deux appareils sans se voir : les deux progrès sont gardés', async () => {
    const a = appareil();
    const b = appareil();
    let t = await ouvrir(a);
    t.jouer('principal', 'Léa', 'n1', 2);
    await t.s.synchroniser();
    let p = await ouvrir(b);

    serveur.panne(true); // hors ligne chacun de son côté
    t = await ouvrir(a);
    t.jouer('principal', 'Léa', 'n2', 3, 5);
    p = await ouvrir(b);
    p.jouer('principal', 'Léa', 'n3', 1, 8);
    expect(p.etats.at(-1)?.etat).toBe('hors-ligne');
    serveur.panne(false);

    await p.s.synchroniser(); // b envoie le premier
    t = await ouvrir(a); // a reçoit, fusionne et renvoie
    expect(t.lire('principal')).toEqual({ nom: 'Léa', niveaux: { n1: 2, n2: 3, n3: 1 }, pieces: 8 });
    await t.s.synchroniser();
    p = await ouvrir(b);
    expect(p.lire('principal')?.niveaux).toEqual({ n1: 2, n2: 3, n3: 1 });
  });

  it('conflit à l’écriture (409) : fusion avec la version actuelle, puis nouvel essai', async () => {
    const a = appareil();
    const t = await ouvrir(a);
    t.jouer('principal', 'Léa', 'n1', 2);
    await t.s.synchroniser();
    // Un autre appareil écrit juste après notre lecture.
    t.jouer('principal', 'Léa', 'n2', 1);
    const fetch = serveur.fetch;
    let fait = false;
    serveur.fetch = (async (u: string, init?: RequestInit) => {
      if (!fait && String(u).endsWith('/ecrire')) {
        fait = true;
        await fetch('/api/orbite/sauvegardes/ecrire', { body: JSON.stringify({ emplacement: 'principal', revision: 1, donnees: { format: 2, partie: { nom: 'Léa', niveaux: { n9: 3 }, pieces: 0 } } }) });
      }
      return fetch(u, init);
    }) as typeof fetch;
    await t.s.synchroniser();
    expect(serveur.lignes.get('principal')?.revision).toBe(3);
    expect((serveur.lignes.get('principal')?.data as { partie: Partie }).partie.niveaux).toEqual({ n1: 2, n2: 1, n9: 3 });
    expect(t.changements.flat()).toContain('principal');
  });

  it('modifié pendant l’envoi : renvoyé juste après', async () => {
    const t = await ouvrir(appareil());
    t.jouer('principal', 'Léa', 'n1', 1);
    const fetch = serveur.fetch;
    let une = false;
    serveur.fetch = (async (u: string, init?: RequestInit) => {
      if (!une && String(u).endsWith('/ecrire')) { une = true; t.jouer('principal', 'Léa', 'n2', 2); }
      return fetch(u, init);
    }) as typeof fetch;
    await t.s.synchroniser();
    expect(serveur.lignes.get('principal')?.revision).toBe(2);
    expect((serveur.lignes.get('principal')?.data as { partie: Partie }).partie.niveaux).toEqual({ n1: 1, n2: 2 });
  });

  it('même joueur sur deux appareils avant de les relier : adopté et fusionné, puis renvoyé', async () => {
    const t = await ouvrir(appareil());
    t.jouer('e-tablette', 'Tom', 'n1', 3);
    await t.s.synchroniser();
    const m = appareil(false);
    let p = await ouvrir(m);
    p.jouer('e-telephone', 'Tom', 'n2', 2);
    m.set('essai:orbite', LIEN);
    p = await ouvrir(m);
    expect(p.liste()).toEqual(['e-tablette']);
    expect(p.lire('e-tablette')?.niveaux).toEqual({ n1: 3, n2: 2 });
    expect((serveur.lignes.get('e-tablette')?.data as { partie: Partie }).partie.niveaux).toEqual({ n1: 3, n2: 2 });
  });

  it('un emplacement vide n’est pas envoyé', async () => {
    const m = appareil();
    m.set('essai:p:principal', JSON.stringify({ nom: '', niveaux: {}, pieces: 0 }));
    await ouvrir(m);
    expect(serveur.lignes.size).toBe(0);
  });

  it('supprimé sur un appareil : supprimé en ligne puis sur l’autre (sauf si le jeu refuse)', async () => {
    const a = appareil();
    const b = appareil();
    const t = await ouvrir(a);
    t.jouer('e-lea', 'Léa', 'n1', 1);
    t.jouer('e-tom', 'Tom', 'n1', 1);
    await t.s.synchroniser();
    const c = appareil();
    await ouvrir(c);
    let p = await ouvrir(b);
    expect(p.liste().sort()).toEqual(['e-lea', 'e-tom']);

    p.ls.remove('essai:p:e-tom');
    p.s.noterSuppression('e-tom');
    await p.s.synchroniser();
    expect(serveur.lignes.get('e-tom')?.supprime).toBe(true);

    const t2 = await ouvrir(a);
    expect(t2.liste()).toEqual(['e-lea']);
    expect(t2.changements).toEqual([['e-tom']]);
    const refus = await ouvrir(c, { refuserSuppression: true });
    expect(refus.liste().sort()).toEqual(['e-lea', 'e-tom']);
    p = await ouvrir(b);
    expect(p.liste()).toEqual(['e-lea']);
  });

  it('supprimé ailleurs mais modifié ici depuis : remis en ligne', async () => {
    const a = appareil();
    const b = appareil();
    const t = await ouvrir(a);
    t.jouer('e-tom', 'Tom', 'n1', 1);
    await t.s.synchroniser();
    let p = await ouvrir(b);
    p.ls.remove('essai:p:e-tom');
    p.s.noterSuppression('e-tom');
    await p.s.synchroniser();
    serveur.panne(true);
    const t2 = await ouvrir(a);
    t2.jouer('e-tom', 'Tom', 'n2', 2);
    serveur.panne(false);
    await t2.s.synchroniser();
    expect(serveur.lignes.get('e-tom')?.supprime).toBe(false);
    p = await ouvrir(b);
    expect(p.lire('e-tom')?.niveaux).toEqual({ n1: 1, n2: 2 });
  });

  it('non relié : rien n’est envoyé, état inactif', async () => {
    const t = await ouvrir(appareil(false));
    t.jouer('principal', 'Léa', 'n1', 1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(serveur.appels).toHaveLength(0);
    expect(t.s.etat()).toEqual({ etat: 'inactif' });
  });

  it('appareil délié ailleurs : état « délié » ; oublier efface le suivi', async () => {
    const m = appareil();
    const t = await ouvrir(m);
    t.jouer('principal', 'Léa', 'n1', 1);
    await t.s.synchroniser();
    serveur.revoquer(true);
    await t.s.synchroniser();
    expect(t.s.etat()).toEqual({ etat: 'delie' });
    t.s.oublier();
    expect(m.has('essai:nuage')).toBe(false);
    expect(m.has('essai:p:principal')).toBe(true); // la partie reste sur l'appareil
    expect(t.s.etat()).toEqual({ etat: 'inactif' });
  });

  it('hors ligne : garde la date de la dernière synchro réussie', async () => {
    const t = await ouvrir(appareil());
    t.jouer('principal', 'Léa', 'n1', 1);
    await t.s.synchroniser();
    vi.setSystemTime(Date.UTC(2026, 11, 30, 11));
    serveur.panne(true);
    await t.s.synchroniser();
    expect(t.s.etat()).toEqual({ etat: 'hors-ligne', derniere: '2026-12-30T10:00:00.000Z' });
  });

  it('une seule synchro à la fois ; une demande pendant une synchro en relance une après', async () => {
    const t = await ouvrir(appareil());
    const avant = serveur.appels.length;
    const a = t.s.synchroniser();
    const b = t.s.synchroniser();
    const c = t.s.synchroniser();
    expect(b).toBe(a);
    expect(c).toBe(a);
    await a;
    expect(serveur.appels.slice(avant).filter((x) => x.url.endsWith('/sauvegardes'))).toHaveLength(2);
  });

  it('données en ligne illisibles (decoder → null) : ignorées, jamais écrites ici', async () => {
    serveur.lignes.set('principal', { revision: 1, data: { format: 9, partie: 'futur' }, maj: '2026-12-30T09:00:00.000Z', supprime: false });
    const m = appareil();
    const ls = creerStockage(() => fauxStorage(m));
    const s = creerSauvegarde<Partie>({
      cle: 'essai:nuage', format: 2, fusionner, evenements: () => null, stockage: ls,
      decoder: (_d, f) => (f === 2 ? (_d as Partie) : null),
      compte: { lien: () => true, postRelie: async (ch, corps) => { const r = await serveur.fetch(`/api/orbite${ch}`, { body: JSON.stringify(corps ?? {}) }); return { ok: r.ok, statut: r.status, corps: await r.json() }; } },
      emplacements: { connu: () => false, lire: () => null, ecrire: () => { throw new Error('écrit'); }, aEnvoyer: () => [], adopter: () => { throw new Error('adopté'); }, supprimer: () => false },
    });
    await s.synchroniser();
    expect(s.etat().etat).toBe('ok');
  });
});
