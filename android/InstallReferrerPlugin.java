package __PAQUET__;

import android.os.Handler;
import android.os.Looper;

import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Play Install Referrer : copie de référence d'orbite-kit (android/InstallReferrerPlugin.java), identique à celles de
 * Palissandre et Teinte. Ne pas modifier dans le jeu : `node node_modules/orbite-kit/scripts/android.mjs` la réécrit.
 *
 * La chaîne que Google Play transmet à l'installation (« utm_source=…&utm_medium=… », avec gclid après une campagne
 * Google Ads). Côté JS : orbite-kit/natif (PluginReferrer, lireInstallReferrer), registerPlugin('InstallReferrer').
 * Aucun identifiant de l'appareil n'est lu. Répond toujours { referrer }, avec une chaîne vide si Google Play ne
 * répond pas en DELAI_MS (appli installée hors Play, service absent).
 */
@CapacitorPlugin(name = "InstallReferrer")
public class InstallReferrerPlugin extends Plugin {
    private static final long DELAI_MS = 3000;

    @PluginMethod
    public void lire(PluginCall call) {
        final boolean[] fini = {false};
        final InstallReferrerClient client = InstallReferrerClient.newBuilder(getContext()).build();
        final Handler h = new Handler(Looper.getMainLooper());
        final Runnable repondre = () -> repondre(call, client, fini, "");
        h.postDelayed(repondre, DELAI_MS);
        try {
            client.startConnection(new InstallReferrerStateListener() {
                @Override
                public void onInstallReferrerSetupFinished(int code) {
                    String ref = "";
                    if (code == InstallReferrerClient.InstallReferrerResponse.OK) {
                        try {
                            ReferrerDetails d = client.getInstallReferrer();
                            if (d != null && d.getInstallReferrer() != null) ref = d.getInstallReferrer();
                        } catch (Exception ignore) { /* service indisponible : chaîne vide */ }
                    }
                    h.removeCallbacks(repondre);
                    repondre(call, client, fini, ref);
                }

                @Override
                public void onInstallReferrerServiceDisconnected() { /* la réponse part au plus tard après DELAI_MS */ }
            });
        } catch (Exception e) {
            h.removeCallbacks(repondre);
            repondre(call, client, fini, "");
        }
    }

    private static synchronized void repondre(PluginCall call, InstallReferrerClient client, boolean[] fini, String ref) {
        if (fini[0]) return;
        fini[0] = true;
        try { client.endConnection(); } catch (Exception ignore) { /* déjà fermé */ }
        JSObject r = new JSObject();
        r.put("referrer", ref);
        call.resolve(r);
    }
}
