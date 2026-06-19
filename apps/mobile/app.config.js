const universalLinkHost =
  process.env.APP_UNIVERSAL_LINK_HOST ?? "www.fitfo.app";

const STORE_DISPLAY_NAME = "FitFo";
const BETA_DISPLAY_NAME = "FitFo: Train with Creators";

// EAS preview/development builds (TestFlight internal beta) keep the longer
// label; production App Store builds use the short home-screen name.
const buildProfile = process.env.EAS_BUILD_PROFILE ?? "";
const isBetaBuild =
  buildProfile === "preview" || buildProfile === "development";
const displayName =
  process.env.APP_DISPLAY_NAME?.trim() ||
  (isBetaBuild ? BETA_DISPLAY_NAME : STORE_DISPLAY_NAME);

export default {
  expo: {
    name: displayName,
    slug: "fitfo-mobile",
    version: "2.0.1",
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
      buildNumber: "44",
      icon: "./assets/icon.png",
      usesAppleSignIn: true,
      associatedDomains: [`applinks:${universalLinkHost}`],
      infoPlist: {
        CFBundleDisplayName: displayName,
        CFBundleName: STORE_DISPLAY_NAME,
        ITSAppUsesNonExemptEncryption: false,
        LSApplicationQueriesSchemes: ["instagram", "instagram-stories", "tiktok", "snssdk1180"],
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/icon.png",
        backgroundColor: "#000000",
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
      package: "com.fitfo.mobile",
      versionCode: 44,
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
        "expo-build-properties",
        {
          ios: {
            buildReactNativeFromSource: true,
          },
        },
      ],
      "expo-video",
      [
        "expo-audio",
        {
          microphonePermission:
            "Fitfo uses the microphone so you can speak a workout and have it created for you.",
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission:
            "Fitfo lets you choose a profile photo from your library.",
          cameraPermission: "Fitfo uses the camera to take your profile photo.",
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
          iosShareExtensionName: "fit fo Share",
          iosShareExtensionBundleIdentifier: "com.fitfo.mobile.fitfoShare",
          androidIntentFilters: ["text/*"],
          scheme: "fitfo",
        },
      ],
      "./plugins/withIosShareExtensionManualInfoPlist.js",
      [
        "react-native-share",
        {
          ios: ["instagram", "instagram-stories"],
          android: ["com.instagram.android"],
        },
      ],
      "./plugins/withInstagramStoriesShare.js",
      "./plugins/withFitFoLiveActivity.js",
    ],
    extra: {
      universalLinkHost: universalLinkHost,
      facebookAppId: process.env.EXPO_PUBLIC_FACEBOOK_APP_ID ?? "",
      minimumSupportedVersion:
        process.env.EXPO_PUBLIC_MINIMUM_SUPPORTED_VERSION ?? "2.0.0",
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
