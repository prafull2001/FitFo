/**
 * The Expo template defaults Gradle to -Xmx2048m / 512m metaspace, which this
 * app outgrew: release bundles die at :app:packageReleaseBundle with a
 * "Metaspace" OutOfMemoryError. Persist bigger limits through prebuild.
 */
const { withGradleProperties } = require("@expo/config-plugins");

const JVM_ARGS = "-Xmx4096m -XX:MaxMetaspaceSize=1024m";

module.exports = function withAndroidGradleJvmArgs(config) {
  return withGradleProperties(config, (cfg) => {
    const existing = cfg.modResults.find(
      (item) => item.type === "property" && item.key === "org.gradle.jvmargs",
    );
    if (existing) {
      existing.value = JVM_ARGS;
    } else {
      cfg.modResults.push({
        type: "property",
        key: "org.gradle.jvmargs",
        value: JVM_ARGS,
      });
    }
    return cfg;
  });
};
