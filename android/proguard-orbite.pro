# Règles R8 des plugins natifs d'orbite-kit (AchatsPlay, InstallReferrer), à ajouter dans android/app/build.gradle :
#   proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro',
#                 '../../node_modules/orbite-kit/android/proguard-orbite.pro'
# Billing et Install Referrer fournissent leurs propres règles (consumer rules) : rien à ajouter pour eux.

# Plugins Capacitor appelés par réflexion (nom de classe, méthodes @PluginMethod)
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public <methods>;
}
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod

# Clé de licence Play lue par réflexion dans AchatsPlayPlugin (vérification facultative de la signature des achats)
-keep class **.BuildConfig {
    public static final java.lang.String CLE_LICENCE_PLAY;
}
