import { describe, expect, it, vi } from 'vitest';
import { creerAvis, creerRappel, ecouterRetourApp, horaire, type PluginNotifications } from '../src/natif';
import { compteOrbite } from '../src/compte-v3';
import { creerStockage } from '../src/stockage';
import { fauxStorage } from './faux';

describe('natif', () => {
  it('avis : plugin chargé une fois, inerte sur le web, jamais d’erreur', async () => {
    const requestReview = vi.fn(async () => { throw new Error('pas de Play Store'); });
    const charger = vi.fn(async () => ({ requestReview }));
    const web = creerAvis({ charger, disponible: () => false });
    await web.demander();
    expect(charger).not.toHaveBeenCalled();
    const app = creerAvis({ charger, disponible: () => true });
    await app.demander(); await app.demander();
    expect(charger).toHaveBeenCalledTimes(1);
    expect(requestReview).toHaveBeenCalledTimes(2);
  });

  it('rappel quotidien : canal créé une fois, ancien rappel remplacé, heure bornée', async () => {
    const appels: string[] = [];
    let programme: unknown;
    const n: PluginNotifications = {
      checkPermissions: async () => ({ display: 'prompt' }),
      requestPermissions: async () => ({ display: 'granted' }),
      createChannel: async () => { appels.push('canal'); },
      cancel: async () => { appels.push('annule'); },
      schedule: async (o) => { appels.push('programme'); programme = o.notifications[0]; },
    };
    const r = creerRappel({ charger: async () => n, id: 4301, canal: 'defi', nomCanal: 'Défi du jour', icone: 'ic_stat_jeu', disponible: () => true });
    expect(await r.autoriser()).toBe(true);
    await r.programmer(19, 30, 'Défi', 'Le défi du jour est prêt');
    await r.programmer(25, -3, 'Défi', 'x');
    expect(appels).toEqual(['canal', 'annule', 'programme', 'annule', 'programme']);
    expect(programme).toMatchObject({ id: 4301, channelId: 'defi', smallIcon: 'ic_stat_jeu', schedule: { on: { hour: 23, minute: 0 }, repeats: true } });
    expect(horaire(NaN, 61)).toEqual({ hour: 0, minute: 59 });
  });

  it('retour App Link : termine le rattachement v3 avec l’adresse reçue, une seule fois', async () => {
    const m = new Map<string, string>();
    let ecouteur: ((d: { url: string }) => void) | null = null;
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ compte: 'c1', email: 'k***@x.fr', jeton: 'j' })));
    const lieu = { origin: 'capacitor://localhost', pathname: '/', search: '', assigne: '', assign(u: string) { lieu.assigne = u; }, nettoyer: vi.fn() };
    const compte = compteOrbite({ jeu: 'jeu', nom: 'App', prefixeAppareil: 'j-', cles: { lien: 'l', appareil: 'a', retour: 'r' },
      retour: 'https://jeu.orbitestudio.com/', stockage: creerStockage(() => fauxStorage(m)), fetch: fetchFn, lieu: () => lieu });
    await compte.relier();
    const etat = new URL(lieu.assigne).searchParams.get('etat');
    const retours: unknown[] = [];
    const arreter = await ecouterRetourApp({
      disponible: () => true, compte, surRetour: (r) => retours.push(r),
      charger: async () => ({ addListener: async (_e, f) => { ecouteur = f; return { remove: async () => {} }; }, getLaunchUrl: async () => ({ url: undefined }) }),
    });
    const url = `https://jeu.orbitestudio.com/?orbite=retour&code=code-0123456789&etat=${etat}`;
    ecouteur!({ url: 'https://jeu.orbitestudio.com/niveau/3' });
    ecouteur!({ url }); ecouteur!({ url });
    await vi.waitFor(() => expect(retours).toEqual([{ ok: true, lien: { compte: 'c1', email: 'k***@x.fr', jeton: 'j' } }]));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(lieu.nettoyer).not.toHaveBeenCalled(); // l'adresse de la WebView n'est pas touchée
    expect(compte.lien()?.jeton).toBe('j');
    arreter();
  });
});
