/**
 * Android Studio's Gradle Daemon snapshots its PATH once at launch and doesn't
 * pick up nvm/shell PATH changes, so the bare "node" lookups in the generated
 * settings.gradle and app/build.gradle intermittently fail with
 * "Could not start 'node'" / "A problem occurred evaluating settings 'android'".
 * Pointing every node invocation at an absolute path sidesteps PATH resolution
 * entirely. Re-applied on every prebuild since android/ is gitignored.
 */
const { withSettingsGradle, withAppBuildGradle } = require("@expo/config-plugins");

const NODE_BINARY = "/Users/vivaanshahani/.nvm/versions/node/v20.20.2/bin/node";

const NODE_BINARY_COMMENT =
  "// Hardcoded absolute path — Android Studio's Gradle Daemon snapshots its PATH\n" +
  "// once at launch and doesn't pick up nvm/shell PATH changes, so a bare \"node\"\n" +
  "// lookup here intermittently fails with \"Could not start 'node'\". Pointing\n" +
  "// straight at the binary sidesteps PATH resolution entirely.\n";

function patchSettingsGradle(contents) {
  if (contents.includes(`def nodeBinary = "${NODE_BINARY}"`)) {
    return contents;
  }
  let patched = contents.replace(
    /commandLine\("node",/g,
    "commandLine(nodeBinary,",
  );
  patched = patched.replace(
    /^pluginManagement \{\n/,
    `pluginManagement {\n  ${NODE_BINARY_COMMENT.split("\n").join("\n  ").trimEnd()}\n  def nodeBinary = "${NODE_BINARY}"\n`,
  );
  return patched;
}

function patchAppBuildGradle(contents) {
  if (contents.includes(`def nodeBinary = "${NODE_BINARY}"`)) {
    return contents;
  }
  let patched = contents.replace(/\["node",/g, "[nodeBinary,");
  patched = patched.replace(
    /^react \{\n/m,
    `react {\n    nodeExecutableAndArgs = [nodeBinary]\n`,
  );
  patched = patched.replace(
    /(def projectRoot = rootDir\.getAbsoluteFile\(\)\.getParentFile\(\)\.getAbsolutePath\(\)\n)/,
    `$1\n${NODE_BINARY_COMMENT}def nodeBinary = "${NODE_BINARY}"\n`,
  );
  return patched;
}

module.exports = function withAndroidNodeBinaryPath(config) {
  config = withSettingsGradle(config, (cfg) => {
    if (cfg.modResults.language === "groovy") {
      cfg.modResults.contents = patchSettingsGradle(cfg.modResults.contents);
    }
    return cfg;
  });
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language === "groovy") {
      cfg.modResults.contents = patchAppBuildGradle(cfg.modResults.contents);
    }
    return cfg;
  });
  return config;
};
