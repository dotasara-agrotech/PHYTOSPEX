# Keep kotlinx.serialization metadata for @Serializable models (DTOs).
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class **$$serializer { *; }
-keepclasseswithmembers class * {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.dotasara.phytospex.**$$serializer { *; }
-keepclassmembers class com.dotasara.phytospex.** {
    *** Companion;
}

# Retrofit / OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn retrofit2.**
-keepclasseswithmembers class retrofit2.** { *; }

# Room generated
-keep class * extends androidx.room.RoomDatabase { *; }
