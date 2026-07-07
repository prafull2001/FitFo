/**
 * FitFo only records microphone audio (voice workouts) — we don't play audio
 * through a foreground media session or use Agora screen sharing on Android.
 * expo-audio and react-native-agora still merge playback/projection permissions
 * by default; strip them so Play Console only asks for microphone declaration.
 *
 * These entries come from LIBRARY manifests, so filtering the app manifest is
 * not enough — each one needs a `tools:node="remove"` marker, which tells the
 * manifest merger to drop the library's declaration at build time.
 */
const { withAndroidManifest } = require("@expo/config-plugins");

const PERMISSIONS_TO_REMOVE = [
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
];

const SERVICES_TO_REMOVE = [
  "expo.modules.audio.service.AudioControlsService",
  "io.agora.rtc2.extensions.MediaProjectionMgr$LocalScreenSharingService",
];

const ACTIVITIES_TO_REMOVE = [
  "io.agora.rtc2.extensions.MediaProjectionMgr$LocalScreenCaptureAssistantActivity",
];

const MICROPHONE_PERMISSION = "android.permission.FOREGROUND_SERVICE_MICROPHONE";

function entryName(entry) {
  return entry?.$?.["android:name"] ?? entry?.$?.name ?? null;
}

function withRemoveMarkers(entries, names) {
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  const kept = list.filter((entry) => !names.includes(entryName(entry)));
  for (const name of names) {
    kept.push({ $: { "android:name": name, "tools:node": "remove" } });
  }
  return kept;
}

function ensureUsesPermission(manifest, name) {
  const entries = manifest["uses-permission"];
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  if (list.some((entry) => entryName(entry) === name)) {
    manifest["uses-permission"] = list;
    return;
  }
  manifest["uses-permission"] = [...list, { $: { "android:name": name } }];
}

module.exports = function withAndroidForegroundServiceTrim(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$ = {
      ...manifest.$,
      "xmlns:tools": "http://schemas.android.com/tools",
    };

    manifest["uses-permission"] = withRemoveMarkers(
      manifest["uses-permission"],
      PERMISSIONS_TO_REMOVE,
    );
    ensureUsesPermission(manifest, MICROPHONE_PERMISSION);

    const application = manifest.application?.[0];
    if (application) {
      application.service = withRemoveMarkers(
        application.service,
        SERVICES_TO_REMOVE,
      );
      application.activity = withRemoveMarkers(
        application.activity,
        ACTIVITIES_TO_REMOVE,
      );
    }

    return cfg;
  });
};
