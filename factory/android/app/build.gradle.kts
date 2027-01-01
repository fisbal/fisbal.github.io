plugins {
    id("com.android.application")
}

// Every value comes from -P properties passed by the factory workflow, so one template builds every app.
fun prop(key: String, fallback: String): String = (project.findProperty(key) as String?) ?: fallback

android {
    namespace = "com.martinb.shell"
    compileSdk = 34

    defaultConfig {
        applicationId = prop("mbAppId", "com.martinb.app")
        minSdk = 24
        targetSdk = 34
        versionCode = prop("mbVersionCode", "1").toInt()
        versionName = prop("mbVersionName", "1.0")
        manifestPlaceholders["mbOrientation"] = prop("mbOrientation", "unspecified")
        manifestPlaceholders["mbExtraPerm1"] = prop("mbExtraPerm1", "com.martinb.shell.permission.UNUSED1")
        manifestPlaceholders["mbExtraPerm2"] = prop("mbExtraPerm2", "com.martinb.shell.permission.UNUSED2")
        manifestPlaceholders["mbLocPerm1"] = prop("mbLocPerm1", "com.martinb.shell.permission.UNUSED3")
        manifestPlaceholders["mbLocPerm2"] = prop("mbLocPerm2", "com.martinb.shell.permission.UNUSED4")
        manifestPlaceholders["mbNotifyPerm"] = prop("mbNotifyPerm", "com.martinb.shell.permission.UNUSED5")
        manifestPlaceholders["mbNetPerm"] = prop("mbNetPerm", "com.martinb.shell.permission.UNUSED6")
        manifestPlaceholders["mbFgPerm1"] = prop("mbFgPerm1", "com.martinb.shell.permission.UNUSED7")
        manifestPlaceholders["mbFgPerm2"] = prop("mbFgPerm2", "com.martinb.shell.permission.UNUSED8")
        manifestPlaceholders["mbBootPerm"] = prop("mbBootPerm", "com.martinb.shell.permission.UNUSED9")
        manifestPlaceholders["mbUsagePerm"] = prop("mbUsagePerm", "com.martinb.shell.permission.UNUSED10")
        manifestPlaceholders["mbMicPerm1"] = prop("mbMicPerm1", "com.martinb.shell.permission.UNUSED11")
        manifestPlaceholders["mbMicPerm2"] = prop("mbMicPerm2", "com.martinb.shell.permission.UNUSED12")
        manifestPlaceholders["mbCamPerm"] = prop("mbCamPerm", "com.martinb.shell.permission.UNUSED13")
        manifestPlaceholders["mbAvEnabled"] = prop("mbAvEnabled", "false")
        manifestPlaceholders["mbTfJob"] = prop("mbTfJob", "false")
        manifestPlaceholders["mbFgType"] = prop("mbFgType", "specialUse")
        manifestPlaceholders["mbFgEnabled"] = prop("mbFgEnabled", "false")
    }

    // Family key kept with the template so every new APK installs over the previous one and keeps the app's data.
    signingConfigs {
        create("family") {
            storeFile = file(prop("mbStoreFile", "../keys/martinb.jks"))
            storePassword = prop("mbStorePass", "martinb2026")
            keyAlias = prop("mbKeyAlias", "martinb")
            keyPassword = prop("mbStorePass", "martinb2026")
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("family")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // JavaMail's two jars both carry these licence files: keep one copy each, the build refuses duplicates.
    packaging {
        resources {
            pickFirsts += setOf("META-INF/LICENSE.md", "META-INF/NOTICE.md", "META-INF/LICENSE.txt", "META-INF/NOTICE.txt")
        }
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
    // FileProvider: hands the camera app a place for the photo of an <input capture> (MainActivity.cameraIntent).
    implementation("androidx.core:core:1.13.1")
    // In 1 Mail's IMAP/SMTP engine (MailEngine.java): JavaMail for Android (Oracle/Eclipse, EPL/GPL+CPE).
    // Only used by apps whose mb-config.json has mail:true; the classes just sit unused in the others.
    implementation("com.sun.mail:android-mail:1.6.7")
    implementation("com.sun.mail:android-activation:1.6.7")
    // VirusFix only (apps.json android.vpn): the official WireGuard tunnel library, about 3 MB per processor type.
    if (prop("mbVpn", "false") == "true") implementation("com.wireguard.android:tunnel:1.0.20260102")
    // Kelali OS only (apps.json android.wear): Google's link to a Wear OS watch.
    if (prop("mbWear", "false") == "true") implementation("com.google.android.gms:play-services-wearable:18.2.0")
}
