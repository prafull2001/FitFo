/**
 * Forces GENERATE_INFOPLIST_FILE = NO for the share extension and pins
 * CFBundleExecutable to fitfoShare for App Store validation.
 */

const fs = require("fs");
const path = require("path");
const { withPodfile, withXcodeProject } = require("@expo/config-plugins");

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

  let contents = fs.readFileSync(plistPath, "utf8").replace(
    /<key>CFBundleExecutable<\/key>\s*<string>[^<]*<\/string>/,
    "<key>CFBundleExecutable</key>\n    <string>fitfoShare</string>",
  );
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

function ensurePlistString(contents, key, value) {
  const replacement = `<key>${key}</key>\n    <string>${value}</string>`;
  const pattern = new RegExp(
    `<key>${key}</key>\\s*<string>[^<]*</string>`,
  );

  if (pattern.test(contents)) {
    return contents.replace(pattern, replacement);
  }

  return contents.replace(
    /\s*<key>NSExtension<\/key>/,
    `    ${replacement}\n    <key>NSExtension</key>`,
  );
}

// fmt 11's compile-time format-string checking uses `consteval`, which is
// miscompiled by recent Apple clang (Xcode 16/26) and breaks the build with
// "Call to consteval function ... is not a constant expression". fmt enables
// that path in any translation unit built as C++20, so lowering only the `fmt`
// pod to c++17 is not enough -- every other pod that includes fmt headers
// (folly, React-*, Agora) still compiles at c++20 and re-triggers it (and can
// even cause ODR mismatches). Defining FMT_USE_CONSTEVAL=0 for every pod target
// disables the broken path everywhere while keeping the same runtime behavior.
const FMT_PATCH_MARKER = "fitfo: disable fmt consteval";

function patchFmtCxxStandard(contents) {
  if (contents.includes(FMT_PATCH_MARKER)) {
    return contents;
  }

  const reactNativePostInstall = `    react_native_post_install(
      installer,
      config[:reactNativePath],
      :mac_catalyst_enabled => false,
      :ccache_enabled => ccache_enabled?(podfile_properties),
    )`;
  const fmtPatchBlock = `

    # ${FMT_PATCH_MARKER}
    installer.pods_project.targets.each do |target|
      if target.name == 'fmt'
        target.build_configurations.each do |config|
          config.build_settings['CLANG_CXX_LANGUAGE_STANDARD'] = 'c++17'
        end
      end

      target.build_configurations.each do |config|
        defs = config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] || ['$(inherited)']
        defs = [defs] unless defs.is_a?(Array)
        defs << 'FMT_USE_CONSTEVAL=0' unless defs.include?('FMT_USE_CONSTEVAL=0')
        config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] = defs
      end
    end`;

  if (!contents.includes(reactNativePostInstall)) {
    return contents;
  }

  return contents.replace(
    reactNativePostInstall,
    `${reactNativePostInstall}${fmtPatchBlock}`,
  );
}

function withIosShareExtensionManualInfoPlist(config) {
  config = withXcodeProject(config, (cfg) => {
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

  return withPodfile(config, (cfg) => {
    cfg.modResults.contents = patchFmtCxxStandard(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withIosShareExtensionManualInfoPlist;
