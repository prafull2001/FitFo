/** Keeps the embedded watchOS companion target present after Expo prebuild. */
const path = require("path");
const { withXcodeProject } = require("@expo/config-plugins");

module.exports = function withFitFoAppleWatch(config) {
  return withXcodeProject(config, (cfg) => {
    const scriptPath = path.join(__dirname, "..", "scripts", "setup-apple-watch.js");
    delete require.cache[require.resolve(scriptPath)];
    require(scriptPath)();
    return cfg;
  });
};
