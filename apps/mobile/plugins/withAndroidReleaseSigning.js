/**
 * Play Console rejects AABs signed with the debug keystore. Expo's generated
 * android/app/build.gradle defaults release → signingConfigs.debug; this plugin
 * wires release builds to android/keystore.properties instead and fails fast
 * when that file is missing so we never accidentally upload a debug-signed bundle.
 *
 * Copy keystore.properties.example → android/keystore.properties and fill in
 * your Play upload keystore, or build in EAS: eas build --platform android --profile production
 */
const { withAppBuildGradle } = require("@expo/config-plugins");

const KEYSTORE_LOADER = `
// Play upload keystore — android/keystore.properties (gitignored, never commit).
def keystorePropertiesFile = rootProject.file("keystore.properties")
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}
`.trim();

const RELEASE_SIGNING_CONFIG = `
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }`.trim();

const RELEASE_BUILD_TYPE_GUARD = `
            if (!keystorePropertiesFile.exists()) {
                throw new GradleException(
                    "Release builds require android/keystore.properties with your Play upload keystore. " +
                    "Copy keystore.properties.example to android/keystore.properties, or run: " +
                    "eas build --platform android --profile production"
                )
            }
            signingConfig signingConfigs.release`.trim();

function patchAppBuildGradle(contents) {
  if (contents.includes("keystorePropertiesFile = rootProject.file(\"keystore.properties\")")) {
    return contents;
  }

  let patched = contents.replace(
    /(def projectRoot = rootDir\.getAbsoluteFile\(\)\.getParentFile\(\)\.getAbsolutePath\(\)\n)/,
    `$1\n${KEYSTORE_LOADER}\n`,
  );

  patched = patched.replace(
    /signingConfigs \{\n        debug \{/,
    `signingConfigs {\n        debug {`,
  );

  if (!patched.includes("signingConfigs.release")) {
    // $1 ends at the debug block's closing brace (8 spaces) so the release
    // block lands inside signingConfigs; $2 is signingConfigs' own close.
    patched = patched.replace(
      /(signingConfigs \{\n        debug \{[\s\S]*?\n        \})(\n    \})/,
      `$1\n        ${RELEASE_SIGNING_CONFIG}$2`,
    );
  }

  patched = patched.replace(
    /release \{\n            \/\/ Caution! In production[\s\S]*?\n            signingConfig signingConfigs\.debug\n/,
    `release {\n            ${RELEASE_BUILD_TYPE_GUARD}\n`,
  );

  // Fallback if the comment block differs after an Expo upgrade.
  patched = patched.replace(
    /(buildTypes \{\n[\s\S]*?release \{\n)([\s\S]*?)signingConfig signingConfigs\.debug\n/,
    `$1$2${RELEASE_BUILD_TYPE_GUARD}\n`,
  );

  return patched;
}

module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language === "groovy") {
      cfg.modResults.contents = patchAppBuildGradle(cfg.modResults.contents);
    }
    return cfg;
  });
};
