// Issue des pubs pour la mesure (pub_pause, pub_recompense : regie et resultat), dans la couche pub commune.
import { describe, expect, it } from 'vitest';
import { initPub } from '../../src/pub/pub';
import type { Adaptateur } from '../../src/pub/adaptateurs/type';

const faux = (recompense: (debut: () => void) => Promise<boolean>, pause: (debut: () => void) => Promise<void> = async d => d()): Adaptateur => ({
  nom: 'crazygames', frequenceGeree: true, init: async () => {}, chargementFini() {}, partieDebut() {}, partieFin() {}, pause, recompense,
});
const pub = (a: Adaptateur) => initPub({ jeu: 'test', profil: 'casual', surPause() {}, surReprise() {}, plateforme: 'crazygames', fabrique: async () => a, horloge: () => 10 * 60_000 });

describe('bilan des pubs', () => {
  it('montree, refusee, sans_pub, echec, avec la régie', async () => {
    const p1 = await pub(faux(async d => { d(); return true; }));
    await p1.recompense();
    expect(p1.bilan()).toEqual({ regie: 'crazygames', resultat: 'montree' });
    const p2 = await pub(faux(async d => { d(); return false; }));
    await p2.recompense();
    expect(p2.bilan().resultat).toBe('refusee');
    const p3 = await pub(faux(async () => false));
    await p3.recompense();
    expect(p3.bilan().resultat).toBe('sans_pub');
    const p4 = await pub(faux(async () => { throw new Error('sdk'); }));
    await p4.recompense();
    expect(p4.bilan().resultat).toBe('echec');
    const p5 = await pub(faux(async () => true, async () => {}));
    expect(await p5.pause('fin-niveau')).toBe(true);
    expect(p5.bilan()).toEqual({ regie: 'crazygames', resultat: 'sans_pub' });
    const p6 = await pub(faux(async () => true));
    await p6.pause('fin-niveau');
    expect(p6.bilan().resultat).toBe('montree');
  });
});
