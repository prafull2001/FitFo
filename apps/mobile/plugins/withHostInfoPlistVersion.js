/**
 * Keep the host app Info.plist version fields wired to Xcode build settings.
 * Expo prebuild sometimes writes literal semver strings into FitFo/Info.plist,
 * which then override MARKETING_VERSION and leave the installed app stuck on an
 * old version until someone notices.
 */
const fs = require("fs");
const path = require("path");
const { withInfoPlist, withXcodeProject } = require("@expo/config-plugins");

function ensurePlistString(contents, key, value) {
  const replacement = `\t<key>${key}</key>\n\t<string>${value}</string>`;
  const pattern = new RegExp(`<key>${key}</key>\\s*<string>[^<]*</string>`);
  if (pattern.test(contents)) {
    return contents.replace(pattern, replacement);
  }
  return contents;
}

function patchHostInfoPlist(projectRoot) {
  const plistPath = path.join(projectRoot, "ios", "Fitfo", "Info.plist");
  if (!fs.existsSync(plistPath)) {
    return;
  }
  let contents = fs.readFileSync(plistPath, "utf8");
  contents = ensurePlistString(
    contents,
    "CFBundleShortVersionString",
    "$(MARKETING_VERSION)",
  );
  contents = ensurePlistString(
    contents,
    "CFBundleVersion",
    "$(CURRENT_PROJECT_VERSION)",
  );
  fs.writeFileSync(plistPath, contents);
}

function withHostInfoPlistVersion(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.CFBundleShortVersionString = "$(MARKETING_VERSION)";
    cfg.modResults.CFBundleVersion = "$(CURRENT_PROJECT_VERSION)";
    return cfg;
  });

  config = withXcodeProject(config, (cfg) => {
    const version = String(cfg.version || cfg.expo?.version || "1.0.0").trim();
    const buildNumber = String(
      cfg.ios?.buildNumber || cfg.expo?.ios?.buildNumber || "1",
    ).trim();

    const configurations = cfg.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configurations)) {
      if (!entry || typeof entry !== "object" || !entry.buildSettings) {
        continue;
      }
      const bs = entry.buildSettings;
      const productName =
        typeof bs.PRODUCT_NAME === "string"
          ? bs.PRODUCT_NAME.replace(/"/g, "")
          : "";
      if (productName !== "FitFo") {
        continue;
      }
      bs.MARKETING_VERSION = version;
      bs.CURRENT_PROJECT_VERSION = buildNumber;
    }

    patchHostInfoPlist(cfg.modRequest.projectRoot);
    return cfg;
  });

  return config;
}

module.exports = withHostInfoPlistVersion;
