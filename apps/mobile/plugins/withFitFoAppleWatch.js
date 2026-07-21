/** Keeps the embedded watchOS companion target present after Expo prebuild. */
const path = require("path");
const { withAppDelegate, withXcodeProject } = require("@expo/config-plugins");

const WATCH_STARTUP_MARKER = "AppleWatchCoordinator.shared.start()";
const SWIFT_LAUNCH_RETURN =
  "    return super.application(application, didFinishLaunchingWithOptions: launchOptions)";

function withAppleWatchAppDelegateStartup(config) {
  return withAppDelegate(config, (cfg) => {
    const { contents, language } = cfg.modResults;
    if (
      language === "swift" &&
      contents.includes(SWIFT_LAUNCH_RETURN) &&
      !contents.includes(WATCH_STARTUP_MARKER)
    ) {
      cfg.modResults.contents = contents.replace(
        SWIFT_LAUNCH_RETURN,
        `    ${WATCH_STARTUP_MARKER}\n\n${SWIFT_LAUNCH_RETURN}`,
      );
    }
    return cfg;
  });
}

module.exports = function withFitFoAppleWatch(config) {
  config = withAppleWatchAppDelegateStartup(config);
  return withXcodeProject(config, (cfg) => {
    const scriptPath = path.join(__dirname, "..", "scripts", "setup-apple-watch.js");
    delete require.cache[require.resolve(scriptPath)];
    // Mutate Expo's in-memory project. The xcodeproj base mod writes this
    // instance to disk AFTER all plugins run — a project the script parsed and
    // wrote on its own would be clobbered by that final write, shipping an app
    // with no watch target.
    require(scriptPath)(cfg.modResults);
    return cfg;
  });
};
