plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Copies the panel (server.js, eggs.js, mc.js, telegram.js, public/) next to the app sources,
// so the phone runs exactly the same panel as the Termux install.
val repoRoot = rootProject.projectDir.parentFile
val panelAssets = layout.buildDirectory.dir("generated/panelAssets")
val copyPanel by tasks.registering(Copy::class) {
    from(repoRoot) {
        include("server.js", "eggs.js", "mc.js", "telegram.js", "package.json")
        into("panel")
    }
    from(repoRoot.resolve("public")) {
        into("panel/public")
    }
    into(panelAssets)
}
tasks.named("preBuild") { dependsOn(copyPanel) }

android {
    namespace = "com.localservers.panel"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.localservers.panel"
        minSdk = 28
        targetSdk = 34
        versionCode = 4
        versionName = "2.1.0"
        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    sourceSets {
        getByName("main") {
            assets.srcDir(panelAssets)
        }
    }

    // The node runtime is a native executable: it must be extracted from the APK to the
    // app's native library folder, which is the one place Android still allows exec().
    packaging {
        jniLibs.useLegacyPackaging = true
        resources.excludes += setOf("META-INF/*.kotlin_module")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}
