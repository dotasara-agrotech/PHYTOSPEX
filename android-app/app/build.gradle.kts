import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

// google-services.json is NOT committed, and the plugin is applied only when it
// is actually there.
//
// Firebase says the file is safe to commit. This repo's secret scanner
// disagrees: it carries an AIza key and check-secrets.js matches that pattern
// exactly — the same rule that caught a live Gemini key baked into a committed
// BuildConfig.java on its first run. Rather than carve an exception into the
// gate, the file is treated like the signing keystore: gitignored locally,
// written from a secret in the release workflow.
//
// Applying the plugin unconditionally would then break every pull request
// build, because the plugin fails hard when the file is missing. So a checkout
// without it still compiles, and PhoneVerifier reports that verification is
// unavailable instead of the app crashing on a missing FirebaseApp.
val googleServicesJson = file("google-services.json")
if (googleServicesJson.exists()) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.warn(
        "PHYTOSPEX: no app/google-services.json — building WITHOUT Firebase. " +
            "Phone verification will be unavailable, so registration and password reset cannot complete.",
    )
}

// Machine-local configuration read from local.properties — never committed.
//
// NOTE (F23): this must not carry API keys any more. Anything put in a
// BuildConfig field ships inside the APK and is trivially extractable, so the
// Gemini key moved to the portal's environment. What is left here is the portal
// URL, which is not a secret.
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
fun secret(key: String, default: String = ""): String = localProps.getProperty(key) ?: default

android {
    namespace = "com.dotasara.phytospex"
    // Compile against API 37.1 (Compose 1.13 needs the 37.1 minor release; core
    // 1.19 needs 37); the app still TARGETS 36 below. Moving targetSdk to 37 is its own change: it turns on
    // ACCESS_LOCAL_NETWORK, which the device SoftAP link needs, and removes the
    // orientation lock on screens >= 600 dp. Play is expected to require it
    // from about Aug 2027.
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.dotasara.phytospex"
        // Android 10+. The device-AP connectivity (WifiNetworkSpecifier +
        // per-network socket binding) is only reliable on API 29+.
        minSdk = 29
        // API 36 (Android 16). Google Play requires this for new apps and updates
        // from 31 Aug 2026. The edge-to-edge enforcement that comes with it is
        // already satisfied: MainActivity calls enableEdgeToEdge() and
        // ScreenScaffold pads status/navigation bar insets explicitly.
        targetSdk = 36
        // MUST increase for every build you hand to someone. Android compares
        // versionCode, not the file: installing an equal or lower code over an
        // existing install is treated as "no update", so the old app stays put
        // and it looks as though the APK did nothing.
        //
        // Starts at 1000, not 3, because Play burns a versionCode PERMANENTLY
        // the moment it accepts a bundle — including into internal testing, and
        // including a release you then discard. There is no way to reclaim one.
        // 1 and 2 were the sideloaded WhatsApp builds; jumping to a round block
        // leaves the low numbers unspent and room to renumber if the versioning
        // scheme changes, which costs nothing now and cannot be undone later.
        //
        // versionName is what a person sees and is unrelated to this — it stays
        // on its own track.
        versionCode = 1005
        versionName = "0.2.2"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }

        // Base URL for the grower portal (from local.properties). Empty => sync,
        // real auth and AI disabled; the app uses a local-only account and its
        // on-device rule engine instead.
        buildConfigField("String", "PORTAL_BASE_URL", "\"${secret("PORTAL_BASE_URL")}\"")
        // Device SoftAP defaults (see docs/API_CONTRACT.md).
        buildConfigField("String", "DEVICE_BASE_URL", "\"http://192.168.4.1\"")
        buildConfigField("String", "DEVICE_SSID_PREFIX", "\"PHYTOSPEX-\"")
        buildConfigField("String", "DEVICE_AP_PASSPHRASE", "\"phytospex\"")
        // No GEMINI_API_KEY here by design (F23) — the model is called by the
        // portal, which holds the key, rate-limits per grower and logs the spend.
    }

    // A release build with no signing config produces app-release-unsigned.apk,
    // which cannot be installed on any device - the installer rejects it before
    // it starts. Sign with a real release key when local.properties provides
    // one; otherwise fall back to the debug key so the APK is at least
    // installable for sharing. The fallback is fine for prototypes and field
    // testing, but Play Store uploads need the real key.
    val releaseStore = secret("RELEASE_STORE_FILE")
    val hasReleaseKey = releaseStore.isNotBlank() && rootProject.file(releaseStore).exists()

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(releaseStore)
                storePassword = secret("RELEASE_STORE_PASSWORD")
                keyAlias = secret("RELEASE_KEY_ALIAS")
                keyPassword = secret("RELEASE_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // Point at a local mock device during development if desired.
            // buildConfigField("String", "DEVICE_BASE_URL", "\"http://10.0.2.2:8080\"")
        }
        release {
            signingConfig = if (hasReleaseKey) {
                signingConfigs.getByName("release")
            } else {
                logger.warn(
                    "PHYTOSPEX: no RELEASE_STORE_FILE in local.properties - " +
                    "signing the release build with the DEBUG key so it installs. " +
                    "Not suitable for Play Store."
                )
                signingConfigs.getByName("debug")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    bundle {
        // The app has an in-app language switch (Settings → language, applied by
        // util/LocaleHelper). Play's default AAB behaviour installs only the
        // device's own locale, so a farmer on an English handset who chooses
        // हिन्दी would silently keep getting English. Keeping every language in
        // the base module costs a few hundred KB and makes the switch actually work.
        language { enableSplit = false }
    }

    lint {
        // Lint runs in CI (.github/workflows/android.yml) and must fail the build,
        // not merely report. Anything genuinely not worth fixing belongs in
        // lint.xml with a reason, never in a blanket disable here.
        abortOnError = true
        warningsAsErrors = false
        checkReleaseBuilds = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

// AGP 9 compiles Kotlin itself (built-in Kotlin); this replaces kotlinOptions.
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.splashscreen)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)

    // Compose
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material3.window)
    implementation(libs.androidx.compose.material.icons)
    debugImplementation(libs.androidx.compose.ui.tooling)

    // Navigation
    implementation(libs.androidx.navigation.compose)

    // Firebase through the BoM: Phone Auth, and Cloud Messaging for ENTOVE pest
    // alerts. Messaging auto-init is OFF in the manifest, so no FCM token is
    // created until the push feature asks the user and turns it on (DPDP consent).
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.messaging)

    // Hilt
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.hilt.navigation.compose)
    implementation(libs.hilt.work)
    ksp(libs.androidx.hilt.compiler)

    // Room
    implementation(libs.room.runtime)
    implementation(libs.room.ktx)
    ksp(libs.room.compiler)

    // Networking
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    // Storage / background
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.work.runtime)

    // Camera
    implementation(libs.androidx.camera.core)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    // On-device QR scanning for device pairing (bundled model — works offline)
    implementation(libs.mlkit.barcode.scanning)

    // Media / permissions / location
    implementation(libs.coil.compose)
    implementation(libs.accompanist.permissions)
    implementation(libs.play.services.location)

    // Test
    testImplementation(libs.junit)
    testImplementation(libs.mockk)
    testImplementation(libs.turbine)
    testImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
}
