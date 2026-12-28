plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 签名：设了 LAICAI_KEYSTORE（密钥库文件路径）等环境变量就用它签 release；没设就用调试签名。
// 以后要覆盖安装（不用先卸载、不丢 app 里的数据），每次都得用同一个密钥库签。
val ks: String? = System.getenv("LAICAI_KEYSTORE")

android {
    namespace = "top.caozhijun.laicai"
    compileSdk = 35

    defaultConfig {
        applicationId = "top.caozhijun.laicai"
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    signingConfigs {
        if (ks != null) {
            create("release") {
                storeFile = file(ks)
                storePassword = System.getenv("LAICAI_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("LAICAI_KEY_ALIAS") ?: "laicai"
                keyPassword = System.getenv("LAICAI_KEY_PASSWORD") ?: System.getenv("LAICAI_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (ks != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    // addWebMessageListener：只把 LaiCaiAndroid 放进来财自己的页面（按来源限定），沙箱 iframe 里的第三方脚本拿不到
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")   // 单元测试在电脑上跑，android.jar 里的 org.json 只是空壳
}
