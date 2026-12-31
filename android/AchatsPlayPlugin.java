package __PAQUET__;

import android.content.Context;
import android.util.Base64;

import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Achats intégrés Google Play Billing (bibliothèque 8) : copie de référence d'orbite-kit (android/AchatsPlayPlugin.java),
 * réunion des copies d'Écluse/Tuileau (225 lignes), de Tonnelle/Mosaïste/Teinte (signature) et de Palissandre
 * (abonnements). Ne pas modifier dans le jeu : `node node_modules/orbite-kit/scripts/android.mjs` la réécrit.
 *
 * Côté JS : orbite-kit/achats (interface PluginAchats), registerPlugin('AchatsPlay').
 * Méthodes : details, achats, acheter, consommer ; événement « achatMisAJour ».
 * - Produits définitifs : confirmés (« acknowledge ») ici. Google rembourse sous 3 jours un achat non confirmé.
 * - Consommables : PAS confirmés ici. Le JS les livre au jeu puis appelle consommer(), qui vaut confirmation.
 * - Abonnements : details({ abonnements }) donne le prix récurrent de l'offre de base ; acheter({ abonnement: true,
 *   plan?, offre? }) ouvre l'offre demandée (sinon l'offre de base) ; achats() liste aussi les
 *   abonnements en cours (abonnement: true, confirmés ici) et rend abonnementsLus.
 * - Achat réglé hors d'un appel acheter() (paiement en attente réglé plus tard, achat depuis le Play Store) :
 *   événement « achatMisAJour ».
 * - Signature (facultative) : si la clé publique de licence Play est fournie (BuildConfig.CLE_LICENCE_PLAY du jeu, ou
 *   ressource chaîne « cle_licence_play »), un achat dont la signature RSA ne correspond pas est ignoré (ni confirmé,
 *   ni transmis au JS). Sans clé, tous les achats sont acceptés. Ce n'est pas une vérification serveur.
 */
@CapacitorPlugin(name = "AchatsPlay")
public class AchatsPlayPlugin extends Plugin implements PurchasesUpdatedListener {
    /** Paquet Java du jeu (remplacé par scripts/android.mjs) : là où Gradle range BuildConfig. */
    private static final String PAQUET = "__PAQUET__";

    private BillingClient client;
    /** Achat en cours (un seul à la fois), son produit et son type. */
    private PluginCall appelAchat;
    private String produitAchat;
    private boolean achatConsommable;
    /** Produits consommables connus (transmis par le JS), jamais confirmés ici. */
    private final Set<String> consommables = new HashSet<>();
    /** Clé publique de licence Play (base64), "" sans vérification ; lue une fois. */
    private String cleLicence;

    @Override
    public void load() {
        cleLicence = lireCle(getContext());
        client = BillingClient.newBuilder(getContext())
                .setListener(this)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .enableAutoServiceReconnection()
                .build();
    }

    @Override
    protected void handleOnDestroy() {
        if (client != null) client.endConnection();
    }

    /** Lance `suite` une fois connecté à Google Play, ou rejette l'appel. */
    private void connecte(PluginCall call, Runnable suite) {
        if (client.isReady()) { suite.run(); return; }
        client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(BillingResult r) {
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) suite.run();
                else call.reject("Google Play indisponible (" + r.getResponseCode() + ")");
            }
            @Override public void onBillingServiceDisconnected() { /* reconnexion automatique (Billing 8) */ }
        });
    }

    private static List<String> chaines(JSArray a) {
        List<String> l = new ArrayList<>();
        if (a == null) return l;
        try { l.addAll(a.<String>toList()); } catch (JSONException e) { /* liste vide */ }
        return l;
    }

    private void retenirConsommables(PluginCall call) {
        List<String> l = chaines(call.getArray("consommables"));
        if (!l.isEmpty()) { consommables.clear(); consommables.addAll(l); }
    }

    /** Billing 8 : la réponse est un QueryProductDetailsResult (getProductDetailsList, getUnfetchedProductList). */
    private void requeteProduits(List<String> ids, String type, PluginCall call, java.util.function.Consumer<List<ProductDetails>> suite) {
        List<QueryProductDetailsParams.Product> produits = new ArrayList<>();
        for (String id : ids) produits.add(QueryProductDetailsParams.Product.newBuilder()
                .setProductId(id).setProductType(type).build());
        QueryProductDetailsParams p = QueryProductDetailsParams.newBuilder().setProductList(produits).build();
        client.queryProductDetailsAsync(p, (r, res) -> {
            if (r.getResponseCode() != BillingClient.BillingResponseCode.OK || res == null) {
                call.reject("produits illisibles (" + r.getResponseCode() + ")");
            } else {
                List<ProductDetails> l = res.getProductDetailsList();
                suite.accept(l == null ? new ArrayList<>() : l);
            }
        });
    }

    /** { produits: [id…], consommables?: [id…] } → { produits: [{ produit, prix, devise, montant }] }
     *  (prix formaté par Google Play dans la langue du joueur ; les produits pas encore actifs sont absents).
     *  { abonnements: [id…] } → { produits: [{ produit, abonnement: true, prix, devise, montant, periode }] } : prix de la
     *  dernière phase de l'offre de base (le prix récurrent), période ISO 8601 (P1M…). */
    @PluginMethod
    public void details(PluginCall call) {
        retenirConsommables(call);
        List<String> abos = chaines(call.getArray("abonnements"));
        if (!abos.isEmpty()) { detailsAbonnements(call, abos); return; }
        List<String> ids = chaines(call.getArray("produits"));
        if (ids.isEmpty()) { call.reject("aucun produit"); return; }
        connecte(call, () -> requeteProduits(ids, BillingClient.ProductType.INAPP, call, liste -> {
            JSArray a = new JSArray();
            for (ProductDetails d : liste) {
                ProductDetails.OneTimePurchaseOfferDetails o = d.getOneTimePurchaseOfferDetails();
                JSObject p = new JSObject();
                p.put("produit", d.getProductId());
                if (o != null) {
                    p.put("prix", o.getFormattedPrice());
                    p.put("devise", o.getPriceCurrencyCode());
                    p.put("montant", o.getPriceAmountMicros() / 1_000_000.0);
                }
                a.put(p);
            }
            JSObject res = new JSObject();
            res.put("produits", a);
            call.resolve(res);
        }));
    }

    private void detailsAbonnements(PluginCall call, List<String> ids) {
        connecte(call, () -> requeteProduits(ids, BillingClient.ProductType.SUBS, call, liste -> {
            JSArray a = new JSArray();
            for (ProductDetails d : liste) {
                JSObject p = new JSObject();
                p.put("produit", d.getProductId());
                p.put("abonnement", true);
                ProductDetails.SubscriptionOfferDetails o = offre(d, null, null);
                if (o != null) {
                    List<ProductDetails.PricingPhase> phases = o.getPricingPhases().getPricingPhaseList();
                    if (!phases.isEmpty()) {
                        ProductDetails.PricingPhase ph = phases.get(phases.size() - 1);
                        p.put("prix", ph.getFormattedPrice());
                        p.put("devise", ph.getPriceCurrencyCode());
                        p.put("montant", ph.getPriceAmountMicros() / 1_000_000.0);
                        p.put("periode", ph.getBillingPeriod());
                    }
                }
                a.put(p);
            }
            JSObject res = new JSObject();
            res.put("produits", a);
            call.resolve(res);
        }));
    }

    /**
     * Offre d'un abonnement : celle du forfait `plan` (sinon de tous les forfaits) et d'identifiant `offre` (sinon
     * l'offre de base, sans identifiant). Sans plan ni offre : l'offre de base, sinon la première (comme Palissandre).
     * Plan ou offre demandés mais introuvables : null (on n'achète pas autre chose que ce que le jeu a demandé).
     */
    private static ProductDetails.SubscriptionOfferDetails offre(ProductDetails d, String plan, String offre) {
        List<ProductDetails.SubscriptionOfferDetails> offres = d.getSubscriptionOfferDetails();
        if (offres == null || offres.isEmpty()) return null;
        boolean libre = (plan == null || plan.isEmpty()) && (offre == null || offre.isEmpty());
        for (ProductDetails.SubscriptionOfferDetails o : offres) {
            if (plan != null && !plan.isEmpty() && !plan.equals(o.getBasePlanId())) continue;
            if (offre != null && !offre.isEmpty() ? offre.equals(o.getOfferId()) : o.getOfferId() == null) return o;
        }
        return libre ? offres.get(0) : null;
    }

    /** { consommables?: [id…], abonnements?: [id…] } →
     *  { achats: [{ produit, jeton, etat: 'achete' | 'en-attente', abonnement? }], abonnementsLus? }.
     *  Confirme les achats définitifs et les abonnements qui ne le sont pas encore ; les consommables non consommés
     *  sont listés aussi. Les abonnements sont toujours lus (l'ancien JS de Palissandre n'envoie pas `abonnements`) ;
     *  ceux listés sont en cours (Google retire les abonnements expirés). Un produit inconnu du catalogue est ignoré
     *  par le JS. */
    @PluginMethod
    public void achats(PluginCall call) {
        retenirConsommables(call);
        connecte(call, () -> client.queryPurchasesAsync(
                QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(),
                (r, liste) -> {
                    if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) { call.reject("achats illisibles (" + r.getResponseCode() + ")"); return; }
                    JSArray a = new JSArray();
                    for (Purchase p : liste) {
                        if (!signee(p)) continue; // faux achat : absent, donc pas possédé côté JS
                        if (!estConsommable(p)) confirmer(p);
                        a.put(decrire(p));
                    }
                    client.queryPurchasesAsync(
                            QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(),
                            (r2, abos) -> {
                                boolean lus = r2.getResponseCode() == BillingClient.BillingResponseCode.OK;
                                // abonnements illisibles (rare) : on rend quand même les achats ponctuels
                                if (lus) {
                                    for (Purchase p : abos) {
                                        if (!signee(p)) continue;
                                        confirmer(p);
                                        JSObject o = decrire(p);
                                        o.put("abonnement", true);
                                        a.put(o);
                                    }
                                }
                                JSObject res = new JSObject();
                                res.put("achats", a);
                                res.put("abonnementsLus", lus);
                                call.resolve(res);
                            });
                }));
    }

    /** { produit, consommable?, abonnement?, plan?, offre? } →
     *  { etat: 'achete' | 'en-attente' | 'annule' | 'deja' | 'erreur', produit?, jeton? } */
    @PluginMethod
    public void acheter(PluginCall call) {
        if (appelAchat != null) { call.reject("achat déjà en cours"); return; }
        String id = call.getString("produit");
        if (id == null || id.isEmpty()) { call.reject("produit manquant"); return; }
        boolean abonnement = Boolean.TRUE.equals(call.getBoolean("abonnement", false));
        boolean consommable = !abonnement && Boolean.TRUE.equals(call.getBoolean("consommable", false));
        String plan = call.getString("plan");
        String offreId = call.getString("offre");
        if (consommable) consommables.add(id);
        String type = abonnement ? BillingClient.ProductType.SUBS : BillingClient.ProductType.INAPP;
        connecte(call, () -> requeteProduits(Collections.singletonList(id), type, call, liste -> {
            if (liste.isEmpty()) { call.reject("produit introuvable"); return; }
            if (appelAchat != null) { call.reject("achat déjà en cours"); return; }
            ProductDetails d = liste.get(0);
            BillingFlowParams.ProductDetailsParams.Builder pp = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d);
            if (abonnement) {
                ProductDetails.SubscriptionOfferDetails o = offre(d, plan, offreId);
                if (o == null) { call.reject("aucune offre d'abonnement"); return; }
                pp.setOfferToken(o.getOfferToken());
            }
            BillingFlowParams f = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(pp.build()))
                    .build();
            call.setKeepAlive(true);
            appelAchat = call;
            produitAchat = id;
            achatConsommable = consommable;
            getActivity().runOnUiThread(() -> {
                BillingResult r = client.launchBillingFlow(getActivity(), f);
                if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) terminer(r.getResponseCode(), null);
            });
        }));
    }

    /** { jeton } → {} : consomme un achat consommable, une fois livré côté JS. */
    @PluginMethod
    public void consommer(PluginCall call) {
        String jeton = call.getString("jeton");
        if (jeton == null || jeton.isEmpty()) { call.reject("jeton manquant"); return; }
        connecte(call, () -> client.consumeAsync(
                ConsumeParams.newBuilder().setPurchaseToken(jeton).build(),
                (r, t) -> {
                    if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) call.resolve();
                    else call.reject("consommation impossible (" + r.getResponseCode() + ")");
                }));
    }

    @Override
    public void onPurchasesUpdated(BillingResult r, List<Purchase> achats) {
        int code = r.getResponseCode();
        List<Purchase> valides = new ArrayList<>();
        Purchase refuse = null;
        if (achats != null) for (Purchase p : achats) {
            if (signee(p)) { valides.add(p); if (!estConsommable(p)) confirmer(p); }
            else if (refuse == null) refuse = p;
        }
        // l'achat demandé par acheter() lui revient ; les autres (paiement en attente réglé au même moment) passent
        // par l'événement, comme au démarrage
        Purchase demande = null;
        if (appelAchat != null) {
            for (Purchase p : valides) if (p.getProducts().contains(produitAchat)) { demande = p; break; }
        }
        if (code == BillingClient.BillingResponseCode.OK) {
            for (Purchase p : valides) if (p != demande) notifyListeners("achatMisAJour", decrire(p));
        }
        if (appelAchat != null) {
            if (code == BillingClient.BillingResponseCode.OK && demande == null && refuse != null) terminerSignature();
            else terminer(code, demande);
        }
    }

    private void terminer(int code, Purchase p) {
        PluginCall call = appelAchat;
        appelAchat = null;
        produitAchat = null;
        if (call == null) return;
        JSObject res = new JSObject();
        if (code == BillingClient.BillingResponseCode.OK && p != null) res = decrire(p);
        else if (code == BillingClient.BillingResponseCode.OK) res.put("etat", "achete"); // sans jeton : traité par l'événement ou au prochain démarrage
        else if (code == BillingClient.BillingResponseCode.USER_CANCELED) res.put("etat", "annule");
        else if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) res.put("etat", "deja");
        else { res.put("etat", "erreur"); res.put("code", code); }
        call.setKeepAlive(false);
        call.resolve(res);
    }

    /** L'achat demandé a une signature fausse : erreur, comme les copies de Tonnelle/Mosaïste/Teinte. */
    private void terminerSignature() {
        PluginCall call = appelAchat;
        appelAchat = null;
        produitAchat = null;
        if (call == null) return;
        JSObject res = new JSObject();
        res.put("etat", "erreur");
        res.put("code", "signature");
        call.setKeepAlive(false);
        call.resolve(res);
    }

    private boolean estConsommable(Purchase p) {
        for (String id : p.getProducts()) if (consommables.contains(id)) return true;
        return appelAchat != null && achatConsommable && produitAchat != null && p.getProducts().contains(produitAchat);
    }

    private JSObject decrire(Purchase p) {
        JSObject o = new JSObject();
        List<String> produits = p.getProducts();
        o.put("produit", produits.isEmpty() ? "" : produits.get(0));
        o.put("jeton", p.getPurchaseToken());
        o.put("etat", p.getPurchaseState() == Purchase.PurchaseState.PURCHASED ? "achete" : "en-attente");
        return o;
    }

    /** Confirme un achat définitif ou un abonnement payé (sans effet s'il l'est déjà). */
    private void confirmer(Purchase p) {
        if (p.getPurchaseState() != Purchase.PurchaseState.PURCHASED || p.isAcknowledged()) return;
        client.acknowledgePurchase(
                AcknowledgePurchaseParams.newBuilder().setPurchaseToken(p.getPurchaseToken()).build(),
                r -> { /* en cas d'échec, nouvel essai au prochain démarrage (achats) */ });
    }

    // ———————————————————————————————————————————————————————————— signature (facultative)

    /**
     * Clé publique de licence Play : champ BuildConfig.CLE_LICENCE_PLAY du jeu (lu par réflexion, pour que ce fichier
     * compile aussi dans un jeu qui ne le définit pas), sinon ressource chaîne « cle_licence_play ». "" : aucune.
     */
    private static String lireCle(Context ctx) {
        String[] paquets = { PAQUET, ctx.getPackageName() };
        for (String paquet : paquets) {
            try {
                Field f = Class.forName(paquet + ".BuildConfig").getField("CLE_LICENCE_PLAY");
                Object v = f.get(null);
                if (v instanceof String && !((String) v).trim().isEmpty()) return ((String) v).trim();
            } catch (Exception ignore) { /* pas de champ : on essaie la suite */ }
        }
        try {
            int res = ctx.getResources().getIdentifier("cle_licence_play", "string", ctx.getPackageName());
            if (res != 0) { String v = ctx.getString(res); if (v != null) return v.trim(); }
        } catch (Exception ignore) { /* pas de ressource */ }
        return "";
    }

    /** Vrai si la signature RSA (SHA1withRSA) de l'achat correspond à la clé publique de licence Play, ou s'il n'y a pas
     *  de clé configurée. */
    private boolean signee(Purchase p) {
        String cle = cleLicence;
        if (cle == null || cle.isEmpty()) return true;
        String sig = p.getSignature();
        if (sig == null || sig.isEmpty()) return false;
        try {
            return signatureValide(Base64.decode(cle, Base64.DEFAULT), p.getOriginalJson(), Base64.decode(sig, Base64.DEFAULT));
        } catch (IllegalArgumentException e) {
            return false; // base64 illisible
        }
    }

    /** Vérifie une signature SHA1withRSA (format des achats Google Play). Clé : X.509 (SubjectPublicKeyInfo) décodée. */
    static boolean signatureValide(byte[] cle, String donnees, byte[] signature) {
        if (cle == null || donnees == null || signature == null || signature.length == 0) return false;
        try {
            PublicKey k = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(cle));
            Signature v = Signature.getInstance("SHA1withRSA");
            v.initVerify(k);
            v.update(donnees.getBytes(StandardCharsets.UTF_8));
            return v.verify(signature);
        } catch (Exception e) {
            return false; // clé ou signature illisible : achat refusé
        }
    }
}
