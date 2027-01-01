plugins {
    id("com.android.application")
}

fun prop(key: String, fallback: String): String = (project.findProperty(key) as String?) ?: fallback

android {
    namespace = "com.martinb.gpsos.watch"
    compileSdk = 34

    defaultConfig {
        // The same id and the same key as the phone app: Google's watch link only carries messages between twins.
        applicationId = "com.martinb.gpsos"
        minSdk = 30 // Wear OS 3: Galaxy Watch4 and newer
        targetSdk = 34
        versionCode = prop("mbVersionCode", "1").toInt()
        versionName = prop("mbVersionName", "1.0")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("family") {
            storeFile = file("../../android/keys/martinb.jks")
            storePassword = "martinb2026"
            keyAlias = "martinb"
            keyPassword = "martinb2026"
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("family")
        }
        getByName("debug") { signingConfig = signingConfigs.getByName("family") }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // the stand-in phone of the tests, for the quick tests here and for the virtual watch
    sourceSets {
        for (s in listOf("test", "androidTest")) getByName(s) { java.srcDir("src/shared/java"); resources.srcDir("src/shared/resources") }
        getByName("test").java.srcDir("../../../gps-os/android/java") // the phone half of the line to an Amazfit watch
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2")
                // behind a proxy, its own downloader needs the same way out as Gradle
                for (k in listOf("https.proxyHost", "https.proxyPort")) System.getProperty(k)?.let { v -> it.systemProperty(if (k == "https.proxyHost") "robolectric.dependency.proxy.host" else "robolectric.dependency.proxy.port", v) }
            }
        }
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation(platform("org.jetbrains.kotlin:kotlin-bom:1.8.22")) // one Kotlin version for the libraries below
    implementation("androidx.activity:activity:1.9.3")
    implementation("androidx.core:core:1.13.1")
    implementation("androidx.wear:wear:1.3.0") // always-on screen
    implementation("androidx.wear:wear-ongoing:1.0.0") // the little icon on the watch face during a trip
    implementation("com.google.android.gms:play-services-wearable:18.2.0") // messages from and to the phone
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.13")
    testImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}
