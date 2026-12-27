# kotlinx.serialization: keep generated serializers for our models.
-keepattributes *Annotation*, InnerClasses
-keep,includedescriptorclasses class in.sitepms.app.data.**$$serializer { *; }
-keepclassmembers class in.sitepms.app.data.** { *** Companion; }
-keepclasseswithmembers class in.sitepms.app.data.** { kotlinx.serialization.KSerializer serializer(...); }
# Tink
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
# Strip debug logging from release builds.
-assumenosideeffects class android.util.Log { public static int v(...); public static int d(...); public static int i(...); }
