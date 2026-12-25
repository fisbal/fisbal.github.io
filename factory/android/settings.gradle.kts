pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // VirusFix's VPN library, from Google's copy of Maven Central: the original often refuses GitHub's machines (429).
        maven("https://maven-central.storage-download.googleapis.com/maven2/") { content { includeGroup("com.wireguard.android") } }
        mavenCentral()
    }
}
rootProject.name = "MartinBApp"
include(":app")
