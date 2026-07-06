/**
 * FitFo only records microphone audio (voice workouts) — we don't play audio
 * through a foreground media session or use Agora screen sharing on Android.
 * expo-audio and react-native-agora still merge playback/projection permissions
 * by default; strip them so Play Console only asks for microphone declaration.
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

function permissionName(entry) {
  return entry?.$?.["android:name"] ?? entry?.$?.name ?? null;
}

function componentName(entry) {
  return entry?.$?.["android:name"] ?? null;
}

function removeUsesPermissions(manifest, names) {
  const remove = new Set(names);
  const entries = manifest["uses-permission"];
  if (!Array.isArray(entries)) {
    return;
  }
  manifest["uses-permission"] = entries.filter(
    (entry) => !remove.has(permissionName(entry)),
  );
}

function ensureUsesPermission(manifest, name) {
  const entries = manifest["uses-permission"];
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  if (list.some((entry) => permissionName(entry) === name)) {
    manifest["uses-permission"] = list;
    return;
  }
  manifest["uses-permission"] = [...list, { $: { "android:name": name } }];
}

function removeApplicationComponents(application, key, names) {
  const remove = new Set(names);
  const entries = application[key];
  if (!Array.isArray(entries)) {
    return;
  }
  application[key] = entries.filter(
    (entry) => !remove.has(componentName(entry)),
  );
}

module.exports = function withAndroidForegroundServiceTrim(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    removeUsesPermissions(manifest, PERMISSIONS_TO_REMOVE);
    ensureUsesPermission(manifest, MICROPHONE_PERMISSION);

    const application = manifest.application?.[0];
    if (application) {
      removeApplicationComponents(application, "service", SERVICES_TO_REMOVE);
      removeApplicationComponents(application, "activity", ACTIVITIES_TO_REMOVE);
    }

    return cfg;
  });
};
