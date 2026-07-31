const universalLinkHost =
  process.env.APP_UNIVERSAL_LINK_HOST ?? "www.fitfo.app";

const STORE_DISPLAY_NAME = "FitFo";

const displayName =
  process.env.APP_DISPLAY_NAME?.trim() || STORE_DISPLAY_NAME;

export default {
  expo: {
    name: displayName,
    slug: "fitfo-mobile",
    version: "3.0.17",
    orientation: "portrait",
    icon: "./assets/icon.png",
    scheme: "fitfo",
    userInterfaceStyle: "dark",
    newArchEnabled: true,
    splash: {
      image: "./assets/vector-no-bg.png",
      resizeMode: "contain",
      backgroundColor: "#000000",
    },
    ios: {
      supportsTablet: true,
      bundleIdentifier: "com.fitfo.mobile",
      buildNumber: "106",
      icon: "./assets/icon.png",
      usesAppleSignIn: true,
      associatedDomains: [`applinks:${universalLinkHost}`],
      infoPlist: {
        CFBundleDisplayName: displayName,
        CFBundleName: STORE_DISPLAY_NAME,
        CFBundleShortVersionString: "3.0.17",
        ITSAppUsesNonExemptEncryption: false,
        // Belt-and-suspenders for Google Sign-In / browser OAuth redirect.
        // The google-signin config plugin also appends this; keeping it here
        // prevents other Info.plist plugins from wiping the scheme.
        CFBundleURLTypes: [
          {
            CFBundleURLSchemes: [
              "fitfo",
              "com.fitfo.mobile",
              "com.googleusercontent.apps.142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u",
            ],
          },
        ],
        NSCameraUsageDescription:
          "Fitfo uses the camera for food barcode scanning, profile photos, and coach livestreaming.",
        NSMicrophoneUsageDescription:
          "Fitfo uses the microphone for voice workouts and coach livestreaming.",
        NSCalendarsFullAccessUsageDescription:
          "Fitfo adds your scheduled workouts to your calendar so they show up alongside your other plans.",
        NSCalendarsUsageDescription:
          "Fitfo adds your scheduled workouts to your calendar so they show up alongside your other plans.",
        NSRemindersFullAccessUsageDescription:
          "Fitfo needs calendar access on your device to add scheduled workouts to your calendar.",
        NSRemindersUsageDescription:
          "Fitfo needs calendar access on your device to add scheduled workouts to your calendar.",
        NSLocationWhenInUseUsageDescription:
          "Fitfo uses your location to track distance, pace, and route during outdoor runs, walks, and rides.",
        NSLocationAlwaysAndWhenInUseUsageDescription:
          "Fitfo uses your location to track distance, pace, and route during outdoor runs, walks, and rides.",
        LSApplicationQueriesSchemes: [
          "instagram",
          "instagram-stories",
          "tiktok",
          "snssdk1180",
          "App-Prefs",
          "prefs",
          "calshow",
          "app-settings",
        ],
        // Keep live audio + Picture-in-Picture going when the app backgrounds.
        // "location" keeps GPS cardio tracking alive when the screen locks.
        UIBackgroundModes: ["audio", "location"],
      },
    },
    android: {
      blockedPermissions: [
        "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
        "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
      ],
      permissions: [
        "CAMERA",
        "RECORD_AUDIO",
        "MODIFY_AUDIO_SETTINGS",
        "ACCESS_NETWORK_STATE",
        "ACCESS_WIFI_STATE",
        "BLUETOOTH",
        "BLUETOOTH_CONNECT",
        "READ_PHONE_STATE",
        // GPS cardio tracking (runs/walks/rides). The foreground service pair
        // keeps tracking alive with the screen off, without needing the
        // Play-restricted ACCESS_BACKGROUND_LOCATION.
        "ACCESS_COARSE_LOCATION",
        "ACCESS_FINE_LOCATION",
        "FOREGROUND_SERVICE",
        "FOREGROUND_SERVICE_LOCATION",
      ],
      adaptiveIcon: {
        foregroundImage: "./assets/icon.png",
        backgroundColor: "#000000",
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
      package: "com.fitfo.mobile",
      versionCode: 126,
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [
            {
              scheme: "https",
              host: universalLinkHost,
              pathPrefix: "/app",
            },
          ],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    web: {
      favicon: "./assets/favicon.png",
    },
    plugins: [
      [
        // Embed fonts natively (android/app/src/main/assets/fonts + iOS
        // UIAppFonts) so text renders in Satoshi from the first frame — the
        // runtime useFonts() load in App.tsx stays as a fallback, but Android
        // silently swaps to Roboto when it has to wait on or fails that load.
        "expo-font",
        {
          fonts: [
            "./assets/fonts/Satoshi-Regular.ttf",
            "./assets/fonts/Satoshi-Medium.ttf",
            "./assets/fonts/Satoshi-Bold.ttf",
            "./assets/fonts/Satoshi-Black.ttf",
            "./assets/fonts/ClashDisplay-Medium.ttf",
            "./assets/fonts/ClashDisplay-Semibold.ttf",
            "./assets/fonts/ClashDisplay-Bold.ttf",
          ],
        },
      ],
      "expo-splash-screen",
      "./plugins/withHostInfoPlistVersion.js",
      "./plugins/withIosShareExtensionManualInfoPlist.js",
      "@react-native-community/datetimepicker",
      // Opens the WHOOP OAuth consent flow in an in-app browser session and
      // resolves on the fitfo:// redirect (see lib/whoopService.ts).
      "expo-web-browser",
      [
        "expo-build-properties",
        {
          ios: {
            deploymentTarget: "16.4",
            buildReactNativeFromSource: true,
            extraPods: [
              { name: "AppCheckCore", version: "11.2.0", modularHeaders: true },
              { name: "GoogleUtilities/Environment", modularHeaders: true },
              { name: "GoogleUtilities/UserDefaults", modularHeaders: true },
              { name: "RecaptchaInterop", modularHeaders: true },
            ],
          },
        },
      ],
      [
        "expo-video",
        {
          supportsBackgroundPlayback: true,
          supportsPictureInPicture: true,
        },
      ],
      [
        "expo-audio",
        {
          microphonePermission:
            "Fitfo uses the microphone for voice workouts and coach livestreaming.",
        },
      ],
      [
        "expo-calendar",
        {
          calendarPermission:
            "Fitfo adds your scheduled workouts to your calendar so they show up alongside your other plans.",
          remindersPermission:
            "Fitfo needs calendar access on your device to add scheduled workouts to your calendar.",
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission:
            "Fitfo lets you choose a profile photo from your library.",
          cameraPermission:
            "Fitfo uses the camera for food barcode scanning, profile photos, and coach livestreaming.",
        },
      ],
      [
        "expo-camera",
        {
          cameraPermission:
            "Fitfo uses the camera to scan food barcodes and pull nutrition from our database.",
          microphonePermission: false,
          recordAudioAndroid: false,
        },
      ],
      [
        // Live GPS tracking for outdoor cardio (runs, walks, rides, hikes).
        // The foreground service keeps Android tracking with the screen off;
        // iOS keeps tracking via the "location" background mode below.
        "expo-location",
        {
          locationWhenInUsePermission:
            "Fitfo uses your location to track distance, pace, and route during outdoor runs, walks, and rides.",
          locationAlwaysAndWhenInUsePermission:
            "Fitfo uses your location to track distance, pace, and route during outdoor runs, walks, and rides.",
          isAndroidForegroundServiceEnabled: true,
        },
      ],
      [
        "expo-share-intent",
        {
          iosActivationRules: {
            NSExtensionActivationSupportsWebURLWithMaxCount: 1,
            NSExtensionActivationSupportsWebPageWithMaxCount: 1,
            NSExtensionActivationSupportsText: true,
            NSExtensionActivationDictionaryVersion: 2,
          },
          iosShareExtensionName: "fitfoShare",
          iosShareExtensionBundleIdentifier: "com.fitfo.mobile.fitfoShare",
          androidIntentFilters: ["text/*"],
          scheme: "fitfo",
        },
      ],
      [
        "react-native-share",
        {
          ios: ["instagram", "instagram-stories"],
          android: ["com.instagram.android"],
        },
      ],
      [
        "@kingstinct/react-native-healthkit",
        {
          NSHealthShareUsageDescription:
            "Fitfo reads your steps, weight, sleep, active energy, distance, heart rate, and workouts from Apple Health to autofill daily check-ins and show your activity alongside training.",
          NSHealthUpdateUsageDescription:
            "Fitfo saves your completed workouts to Apple Health so they appear in your workout history and count toward your activity.",
          // Background delivery needs its own capability review; not needed for MVP.
          background: false,
        },
      ],
      "./plugins/withInstagramStoriesShare.js",
      "./plugins/withFitFoLiveActivity.js",
      "./plugins/withFitFoAppleWatch.js",
      "./plugins/withIosFullScreen.js",
      "./plugins/withGoogleSignInPodfile.js",
      "./plugins/withAndroidNodeBinaryPath.js",
      "./plugins/withAndroidGradleJvmArgs.js",
      "./plugins/withAndroidGradleNodeEnv.js",
      "./plugins/withAndroidReleaseSigning.js",
      "./plugins/withAndroidExcludeAgoraScreenSharing.js",
      "./plugins/withAndroidForegroundServiceTrim.js",
      // Google URL scheme last so earlier Info.plist plugins can't wipe it
      // (known issue with live-activity / share-extension ordering).
      [
        "@react-native-google-signin/google-signin",
        {
          iosUrlScheme:
            "com.googleusercontent.apps.142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u",
        },
      ],
    ],
    extra: {
      apiUrl: process.env.EXPO_PUBLIC_API_URL?.trim() || "https://api.fitfo.app",
      universalLinkHost: universalLinkHost,
      facebookAppId: process.env.EXPO_PUBLIC_FACEBOOK_APP_ID ?? "",
      minimumSupportedVersion:
        process.env.EXPO_PUBLIC_MINIMUM_SUPPORTED_VERSION ?? "3.0.8",
      posthogProjectToken: process.env.POSTHOG_PROJECT_TOKEN,
      posthogHost: process.env.POSTHOG_HOST,
      revenueCatAppleApiKey:
        process.env.EXPO_PUBLIC_REVENUECAT_APPLE_API_KEY ||
        process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ||
        process.env.EXPO_PUBLIC_RC_API_KEY,
      revenueCatGoogleApiKey: process.env.EXPO_PUBLIC_REVENUECAT_GOOGLE_API_KEY,
      disableAppleSearchAdsAttribution:
        process.env.EXPO_PUBLIC_DISABLE_APPLE_SEARCH_ADS_ATTRIBUTION === "1",
      eas: {
        projectId:
          process.env.EXPO_PUBLIC_EAS_PROJECT_ID ??
          "01d16ca1-bad8-482e-94de-1d8613823dc1",
      },
    },
  },
};
