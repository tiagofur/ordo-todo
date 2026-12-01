# Ordo Todo Android R8/ProGuard rules (ODD 026 D7)

# Kotlinx Serialization: keep @Serializable classes, generated $$serializer,
# and Companion.serializer() entry points.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.creapolis.ordotodo.**$$serializer { *; }
-keepclassmembers class dev.creapolis.ordotodo.** {
    *** Companion;
}
-keepclasseswithmembers class dev.creapolis.ordotodo.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp optional platform integrations (Conscrypt / BouncyCastle / OpenJSSE)
-dontwarn org.bouncycastle.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

# Glance AppWidget receivers & workers
-keep class dev.creapolis.ordotodo.widget.** { *; }
-keep class dev.creapolis.ordotodo.reminders.** { *; }
-keep class dev.creapolis.ordotodo.focus.** { *; }
-keep class dev.creapolis.ordotodo.tile.** { *; }
