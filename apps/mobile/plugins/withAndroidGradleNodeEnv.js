/**
 * Expo config plugins (expo-splash-screen, etc.) require NODE_ENV when Gradle
 * invokes Node during release bundling. Without it, bundleRelease fails with
 * PLUGIN_NOT_FOUND even though dependencies are installed.
 */
const { withAppBuildGradle } = require("@expo/config-plugins");

const NODE_ENV_HOOK = `
// Expo native bundling needs NODE_ENV so config plugins resolve (release vs debug).
gradle.taskGraph.whenReady { graph ->
    graph.allTasks.each { task ->
        def name = task.name
        def release = name.toLowerCase().contains("release")
        def needsEnv = name == "createExpoConfig" || name.contains("createBundle")
        if (!needsEnv) {
            return
        }
        if (task.metaClass.respondsTo(task, "environment", String, Object)) {
            task.environment("NODE_ENV", release ? "production" : "development")
        }
    }
}
`.trim();

function patchAppBuildGradle(contents) {
  if (contents.includes('task.environment("NODE_ENV"')) {
    return contents;
  }
  return contents.replace(
    /(def nodeBinary = "[^"]+"\n)/,
    `$1\n${NODE_ENV_HOOK}\n`,
  );
}

module.exports = function withAndroidGradleNodeEnv(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language === "groovy") {
      cfg.modResults.contents = patchAppBuildGradle(cfg.modResults.contents);
    }
    return cfg;
  });
};
