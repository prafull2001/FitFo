/**
 * Expo config plugin that keeps the Fitfo Live Activity / Widget extension wired
 * into the iOS project whenever `expo prebuild` regenerates the native folder.
 *
 * It defers the heavy Xcode work to `scripts/setup-live-activity.js` so the
 * exact same code paths run during prebuild and from `pnpm run setup:live-activity`.
 * It also makes sure the host Info.plist advertises Live Activity support.
 *
 * Important: the setup script writes `project.pbxproj` on disk. Expo's
 * `withXcodeProject` later serializes `cfg.modResults` back to that same file,
 * so we must reload the on-disk project into `modResults` after the script runs.
 * Otherwise prebuild silently wipes the Live Activity target/bridge — which is
 * exactly how workout Live Activities disappeared after a native regen.
 */
const fs = require("fs");
const path = require("path");
const xcode = require("xcode");
const { withInfoPlist, withXcodeProject } = require("@expo/config-plugins");

function resolvePbxprojPath() {
  const iosDir = path.join(__dirname, "..", "ios");
  for (const projectName of ["FitFo.xcodeproj", "Fitfo.xcodeproj"]) {
    const candidate = path.join(iosDir, projectName, "project.pbxproj");
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(iosDir, "FitFo.xcodeproj", "project.pbxproj");
}

function withLiveActivityInfoPlist(config) {
  return withInfoPlist(config, (cfg) => {
    cfg.modResults.NSSupportsLiveActivities = true;
    cfg.modResults.NSSupportsLiveActivitiesFrequentUpdates = true;
    return cfg;
  });
}

function withLiveActivityXcodeTarget(config) {
  return withXcodeProject(config, (cfg) => {
    const scriptPath = path.join(__dirname, "..", "scripts", "setup-live-activity.js");
    delete require.cache[require.resolve(scriptPath)];
    require(scriptPath)();

    // Pick up the pbxproj the setup script just wrote so Expo doesn't overwrite it.
    const projectPath = resolvePbxprojPath();
    const fresh = xcode.project(projectPath);
    fresh.parseSync();
    cfg.modResults = fresh;
    return cfg;
  });
}

module.exports = function withFitFoLiveActivity(config) {
  config = withLiveActivityInfoPlist(config);
  config = withLiveActivityXcodeTarget(config);
  return config;
};
