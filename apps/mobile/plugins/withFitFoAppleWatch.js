/** Keeps the embedded watchOS companion target present after Expo prebuild. */
const path = require("path");
const { withXcodeProject } = require("@expo/config-plugins");

module.exports = function withFitFoAppleWatch(config) {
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
