import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val pmsUrl = (findProperty("pmsUrl") as String? ?: "").trimEnd('/')
val pmsPins = (findProperty("pmsPins") as String? ?: "").trim()
// The emulator reaches this Mac's localhost at 10.0.2.2; the scratch test server runs on 3100.
val pmsDebugUrl = (findProperty("pmsDebugUrl") as String? ?: "http://10.0.2.2:3100").trimEnd('/')

// Release signing comes from keystore.properties (never committed). Without it, release builds are unsigned.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "in.sitepms.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "in.sitepms.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "PMS_PINS", "\"$pmsPins\"")
    }

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("String", "PMS_URL", "\"$pmsDebugUrl\"")
        }
        release {
            require(pmsUrl.startsWith("https://")) { "pmsUrl must start with https:// for a release build (got '$pmsUrl')." }
            buildConfigField("String", "PMS_URL", "\"$pmsUrl\"")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { jvmToolchain(17) }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.06.01")
    implementation(composeBom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material:material-icons-extended")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.1")
    implementation("androidx.appcompat:appcompat:1.7.1") // per-app language (English / Hindi) on older Android

    implementation("androidx.work:work-runtime-ktx:2.10.1") // sends queued photos when the signal is back
    implementation("androidx.exifinterface:exifinterface:1.4.1") // photo orientation
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    // Encrypts the sign-in token and saved data with a key held in the Android Keystore.
    implementation("com.google.crypto.tink:tink-android:1.17.0")
}
