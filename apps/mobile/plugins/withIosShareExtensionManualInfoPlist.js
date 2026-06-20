/**
 * Forces GENERATE_INFOPLIST_FILE = NO for the share extension and pins
 * CFBundleExecutable to fitfoShare for App Store validation.
 */

const fs = require("fs");
const path = require("path");
const { withXcodeProject } = require("@expo/config-plugins");

function getShareIntentOptions(config) {
  const plugins = config.plugins ?? [];
  for (const entry of plugins) {
    if (Array.isArray(entry) && entry[0] === "expo-share-intent" && entry[1]) {
      return entry[1];
    }
  }
  return {};
}

function isShareExtensionPlist(plistPath) {
  const p = String(plistPath || "").replace(/"/g, "");
  return (
    p.includes("ShareExtension-Info.plist") ||
    p.includes("fitfoShare/ShareExtension-Info.plist")
  );
}

function patchShareExtensionPlist(projectRoot) {
  const plistPath = path.join(
    projectRoot,
    "ios",
    "fitfoShare",
    "ShareExtension-Info.plist",
  );
  if (!fs.existsSync(plistPath)) {
    return;
  }

  const contents = fs.readFileSync(plistPath, "utf8").replace(
    /<key>CFBundleExecutable<\/key>\s*<string>[^<]*<\/string>/,
    "<key>CFBundleExecutable</key>\n    <string>fitfoShare</string>",
  );
  fs.writeFileSync(plistPath, contents);
}

function withIosShareExtensionManualInfoPlist(config) {
  return withXcodeProject(config, (cfg) => {
    const opts = getShareIntentOptions(cfg);
    const parentBundleId =
      (cfg.ios?.bundleIdentifier && String(cfg.ios.bundleIdentifier).trim()) ||
      "com.fitfo.mobile";

    let shareBundleId =
      opts.iosShareExtensionBundleIdentifier &&
      String(opts.iosShareExtensionBundleIdentifier).trim();
    if (!shareBundleId) {
      shareBundleId = `${parentBundleId}.fitfoShare`;
    }

    const configurations = cfg.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configurations)) {
      if (!entry || typeof entry !== "object" || !entry.buildSettings) {
        continue;
      }
      const bs = entry.buildSettings;
      const plistFile =
        typeof bs.INFOPLIST_FILE === "string"
          ? bs.INFOPLIST_FILE.replace(/"/g, "")
          : "";
      const productName =
        typeof bs.PRODUCT_NAME === "string"
          ? bs.PRODUCT_NAME.replace(/"/g, "")
          : "";

      const isShareExtension =
        isShareExtensionPlist(plistFile) ||
        productName === "fitfoShare" ||
        productName === "FitFoMobileShare";

      if (!isShareExtension) {
        continue;
      }

      bs.GENERATE_INFOPLIST_FILE = "NO";
      bs.PRODUCT_BUNDLE_IDENTIFIER = shareBundleId;
      bs.PRODUCT_NAME = "fitfoShare";
      bs.EXECUTABLE_NAME = "fitfoShare";
    }

    patchShareExtensionPlist(cfg.modRequest.projectRoot);
    return cfg;
  });
}

module.exports = withIosShareExtensionManualInfoPlist;
