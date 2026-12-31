import { describe, expect, it, vi } from 'vitest';
import {
  actif, actifs, ajouterJours, chevauchements, creerEvenements, dateSimulee, dureeJours, effetsBonus, evenementHebdo, feteDesMeres,
  feteDesPeres, fetesMobiles, finParisMs, jourParis, joursRestants, nieme, ouvertes, paques, prochain, urlEvenements, verifierCalendrier,
  type Calendrier, type EvenementBase, type FetchEvenements,
} from '../src/evenements';

// extrait du calendrier.json d'Interligne (format publié tel quel sur le site)
interface Ev extends EvenementBase { type: 'serie' | 'bonus' | 'defi' | 'album'; theme: string; grilles?: number; decor: { lettre: string; accent: string } }
const CAL: Calendrier<Ev> = {
  version: 1,
  evenements: [
    { id: 'avent-2026', type: 'serie', debut: '2026-12-01', fin: '2026-12-24', theme: 'noel', grilles: 24, parJour: true, decor: { lettre: 'A', accent: '#8e2a24' } },
    { id: 'noel-2026', type: 'bonus', debut: '2026-12-24', fin: '2026-12-26', theme: 'noel-bonus', bonus: { pieces: 2 }, decor: { lettre: 'N', accent: '#2f5236' } },
    { id: 'nouvel-an-2027', type: 'serie', debut: '2026-12-30', fin: '2027-01-02', theme: 'nouvel-an', grilles: 7, decor: { lettre: 'N', accent: '#2c3a6e' } },
    { id: 'aides-2027', type: 'bonus', debut: '2027-01-01', fin: '2027-01-01', theme: 'aides', bonus: { aides: 0.5, pieces: 3 }, decor: { lettre: 'A', accent: '#2c3a6e' } },
  ],
};

describe('jours de Paris', () => {
  it('bascule à minuit heure de Paris, hiver comme été', () => {
    expect(jourParis(Date.UTC(2026, 11, 31, 22, 59))).toBe('2026-12-31');
    expect(jourParis(Date.UTC(2026, 11, 31, 23, 0))).toBe('2027-01-01');
    expect(jourParis(Date.UTC(2027, 6, 13, 21, 59))).toBe('2027-07-13');
    expect(jourParis(Date.UTC(2027, 6, 13, 22, 0))).toBe('2027-07-14');
  });
  it('fin d\'un événement : minuit de Paris après son dernier jour', () => {
    expect(finParisMs('2026-12-24')).toBe(Date.UTC(2026, 11, 24, 23));
    expect(finParisMs('2027-07-14')).toBe(Date.UTC(2027, 6, 14, 22));
  });
  it('ajouterJours, dateSimulee', () => {
    expect(ajouterJours('2026-12-31', 1)).toBe('2027-01-01');
    expect(ajouterJours('2027-03-01', -1)).toBe('2027-02-28');
    expect(dateSimulee('?date=2027-02-14')).toBe('2027-02-14');
    expect(dateSimulee('?date=demain')).toBeNull();
    expect(dateSimulee('')).toBeNull();
  });
});

describe('événements du jour', () => {
  it('actifs, prochain, restants, ouvertes', () => {
    expect(actifs(CAL, '2026-12-24').map(e => e.id)).toEqual(['avent-2026', 'noel-2026']);
    expect(actif(CAL.evenements[0]!, '2026-12-25')).toBe(false);
    expect(prochain(CAL, '2026-12-27')?.id).toBe('nouvel-an-2027');
    expect(prochain(CAL, '2027-01-02')).toBeNull();
    expect(joursRestants(CAL.evenements[0]!, '2026-12-24')).toBe(1);
    expect(dureeJours(CAL.evenements[0]!)).toBe(24);
    expect(ouvertes(CAL.evenements[0]!, '2026-12-05', 24)).toBe(5);
    expect(ouvertes(CAL.evenements[0]!, '2026-11-20', 24)).toBe(0);
    expect(ouvertes(CAL.evenements[2]!, '2026-12-30', 7)).toBe(7);
  });
  it('effets des bonus multipliés', () => {
    expect(effetsBonus(CAL, '2026-12-25')).toEqual({ pieces: 2, aides: 1 });
    expect(effetsBonus(CAL, '2027-01-01')).toEqual({ pieces: 3, aides: 0.5 });
    expect(effetsBonus(CAL, '2027-02-01')).toEqual({ pieces: 1, aides: 1 });
  });
  it('événement de la semaine de Guinguelune : jeudi à mardi, repos le mercredi', () => {
    expect(evenementHebdo(0)).toEqual({ id: 0, debut: 0, fin: 6 });
    expect(evenementHebdo(6)).toBeNull();
    expect(evenementHebdo(20_000)).toEqual({ id: 2857, debut: 19_999, fin: 20_005 });
  });
});

describe('vérification', () => {
  const regles = {
    types: ['serie', 'bonus', 'defi', 'album'],
    verifier: (e: Ev) => (/^#[0-9a-f]{6}$/i.test(e.decor?.accent ?? '') ? [] : [`${e.id} : décor incomplet`]),
  };
  it('accepte le calendrier publié', () => {
    expect(verifierCalendrier(CAL, regles)).toEqual([]);
    expect(verifierCalendrier(CAL)).toEqual([]);
  });
  it('relève les fautes', () => {
    expect(verifierCalendrier(null)).toEqual(['calendrier illisible']);
    expect(verifierCalendrier({ version: 1 })).toEqual(['calendrier illisible']);
    const faux = { version: 2, evenements: [
      { ...CAL.evenements[0]!, decor: { lettre: 'A', accent: 'rouge' } },
      { ...CAL.evenements[0]!, type: 'serie' },
      { id: 'x', type: 'fete', debut: '2027-01-05', fin: '2027-01-04', theme: 't', decor: { lettre: 'X', accent: '#000000' } },
      null,
    ] };
    const pb = verifierCalendrier(faux, regles);
    expect(pb).toContain('avent-2026 : décor incomplet');
    expect(pb).toContain('identifiant manquant ou en double : avent-2026');
    expect(pb).toContain('x : type inconnu');
    expect(pb).toContain('x : dates invalides');
    expect(pb).toContain('événement illisible');
    expect(pb).toContain('chevauchement gênant : avent-2026 et avent-2026');
  });
  it('chevauchements du même type seulement, ou selon le jeu', () => {
    expect(chevauchements(CAL)).toEqual([]);
    expect(chevauchements(CAL, () => true)).toEqual([['avent-2026', 'noel-2026'], ['nouvel-an-2027', 'aides-2027']]);
    expect(verifierCalendrier({ version: 1, evenements: [CAL.evenements[0], { ...CAL.evenements[0], id: 'b' }] }, { genant: false })).toEqual([]);
  });
});

describe('fêtes', () => {
  it('Pâques, nième jour, fêtes des mères et des pères', () => {
    expect(paques(2026)).toBe('2026-04-05');
    expect(paques(2027)).toBe('2027-03-28');
    expect(nieme(2027, 5, 0, -1)).toBe('2027-05-30');
    expect(nieme(2027, 6, 0, 1)).toBe('2027-06-06');
    expect(feteDesMeres(2027)).toBe('2027-05-30');
    expect(feteDesMeres(2024)).toBe('2024-05-26');
    // 2023 : Pentecôte le dernier dimanche de mai → fête des mères le premier dimanche de juin
    expect(ajouterJours(paques(2023), 49)).toBe('2023-05-28');
    expect(feteDesMeres(2023)).toBe('2023-06-04');
    expect(feteDesPeres(2027)).toBe('2027-06-20');
    expect(fetesMobiles(2027)).toMatchObject({ mardiGras: '2027-02-09', lundiPaques: '2027-03-29', ascension: '2027-05-06', pentecote: '2027-05-16' });
  });
});

describe('creerEvenements', () => {
  const reponse = (corps: unknown, ok = true): FetchEvenements => vi.fn(async () => ({ ok, json: async () => corps }));
  const midi = (j: string) => Date.parse(`${j}T11:00:00Z`);

  it('embarqué d\'abord, jour de Paris injecté par l\'horloge', () => {
    const ev = creerEvenements({ integre: CAL, maintenant: () => midi('2026-12-24') });
    expect(ev.jour()).toBe('2026-12-24');
    expect(ev.actifs().map(e => e.id)).toEqual(['avent-2026', 'noel-2026']);
    expect(ev.prochain()?.id).toBe('nouvel-an-2027');
    expect(ev.effetsBonus()).toEqual({ pieces: 2, aides: 1 });
    expect(ev.actifs('2027-01-01').map(e => e.id)).toEqual(['nouvel-an-2027', 'aides-2027']);
  });

  it('remplace par le distant valide et prévient les abonnés', async () => {
    const distant = { version: 2, evenements: [{ ...CAL.evenements[2]!, id: 'decale', debut: '2026-12-28' }] };
    const f = reponse(distant);
    const ev = creerEvenements({ integre: CAL, url: urlEvenements('interligne.orbitestudio.com'), fetch: f, jour: () => '2026-12-28' });
    const vu = vi.fn();
    const fin = ev.surChangement(vu);
    expect(await ev.charger()).toBe(true);
    expect(f).toHaveBeenCalledWith('https://interligne.orbitestudio.com/evenements.json', expect.objectContaining({ cache: 'no-cache' }));
    expect(ev.actifs().map(e => e.id)).toEqual(['decale']);
    expect(vu).toHaveBeenCalledTimes(1);
    expect(await ev.charger()).toBe(true);
    expect(vu).toHaveBeenCalledTimes(1); // même contenu : pas de nouvel appel
    fin();
  });

  it('garde l\'embarqué : invalide, version plus ancienne, erreur HTTP, hors ligne, sans url', async () => {
    const essais: FetchEvenements[] = [
      reponse({ version: 2, evenements: [{ id: 'x', debut: 'demain', fin: '2027-01-01' }] }),
      reponse({ version: 0, evenements: [] }),
      reponse({ evenements: [] }),
      reponse(CAL, false),
      vi.fn(async () => { throw new TypeError('hors ligne'); }),
      vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError('json'); } })),
    ];
    for (const f of essais) {
      const ev = creerEvenements({ integre: CAL, url: '/evenements.json', fetch: f });
      expect(await ev.charger()).toBe(false);
      expect(ev.calendrier()).toBe(CAL);
    }
    expect(await creerEvenements({ integre: CAL, fetch: reponse(CAL) }).charger()).toBe(false);
  });

  it('valideur du jeu, et adresse relative sur le site', async () => {
    const valider = (c: unknown) => verifierCalendrier<Ev>(c, { types: ['serie'] });
    const ev = creerEvenements({ integre: CAL, url: urlEvenements('a.com', 'a.com'), fetch: reponse({ version: 3, evenements: [CAL.evenements[1]] }), valider });
    expect(await ev.charger()).toBe(false);
    expect(urlEvenements('a.com', 'localhost')).toBe('/evenements.json');
  });
});
