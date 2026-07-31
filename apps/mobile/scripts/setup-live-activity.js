#!/usr/bin/env node
/**
 * Idempotent Xcode setup for the Fitfo Live Activity / Widget extension.
 *
 * What this does:
 *  1. Copies tracked templates from `native/live-activity/` into `ios/`, then adds
 *     the host module sources under `ios/FitFo/LiveWorkoutActivity/` to the main
 *     `FitFo` target so the RN bridge compiles.
 *  2. Registers a new `FitFoLiveActivity` Widget Extension target with the matching
 *     bundle id (`<main bundle>.fitfoliveactivity`) using the same team / signing
 *     style as the host app, deployment target 16.2. The xcode helper also creates
 *     the Embed App Extensions copy phase + target dependency on the main app.
 *  3. Re-running the script is safe — every step short-circuits if the relevant
 *     references already exist.
 *
 * Run it after pulling these changes:
 *   pnpm --dir apps/mobile run setup:live-activity
 *
 * Then `pod install` from `apps/mobile/ios/` and rebuild a dev client.
 */
const fs = require("fs");
const path = require("path");
const xcode = require("xcode");
const pbxFile = require("xcode/lib/pbxFile");

const IOS_DIR = path.resolve(__dirname, "..", "ios");
const NATIVE_TEMPLATE_DIR = path.resolve(__dirname, "..", "native", "live-activity");
const MAIN_TARGET_NAME = "FitFo";
const WIDGET_TARGET_NAME = "FitFoLiveActivity";
const WIDGET_DIR_NAME = "FitFoLiveActivity";
const WIDGET_GROUP_PATH = "FitFoLiveActivity";

function resolveProjectPath() {
  for (const projectName of ["FitFo.xcodeproj", "Fitfo.xcodeproj"]) {
    const candidate = path.join(IOS_DIR, projectName, "project.pbxproj");
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(IOS_DIR, "FitFo.xcodeproj", "project.pbxproj");
}

const PROJECT_PATH = resolveProjectPath();

const HOST_MODULE_DIR = "LiveWorkoutActivity"; // ios/FitFo/LiveWorkoutActivity
const HOST_MODULE_SOURCES = [
  "FitFoWorkoutAttributesShared.swift",
  "LiveWorkoutActivityModule.swift",
  "LiveWorkoutActivityModule.m",
];

const APP_FONTS_DIR = path.resolve(__dirname, "..", "assets", "fonts");
const WIDGET_FONTS_SUBDIR = "Fonts";
const WIDGET_FONTS = [
  "Satoshi-Regular.ttf",
  "Satoshi-Medium.ttf",
  "Satoshi-Bold.ttf",
  "Satoshi-Black.ttf",
];

const WIDGET_SOURCES = [
  "FitFoWorkoutAttributes.swift",
  "FitFoSatoshiFont.swift",
  "FitFoLiveActivity.swift",
];
const WIDGET_INFO_PLIST = "Info.plist";
const WIDGET_RESOURCES = [
  { name: "Assets.xcassets", fileType: "folder.assetcatalog" },
];

const DEPLOYMENT_TARGET = "16.2";
// Lowercase suffix — matches fitfoShare. PascalCase IDs often fail App ID
// registration ("not available") under Automatic signing.
const WIDGET_BUNDLE_SUFFIX = "fitfoliveactivity";
const WIDGET_FONT_HELPER_SOURCE = `import CoreText
import SwiftUI

#if canImport(WidgetKit)

@available(iOS 16.2, *)
private enum FitFoSatoshiFont {
  static let regular = "Satoshi-Regular"
  static let medium = "Satoshi-Medium"
  static let bold = "Satoshi-Bold"
  static let black = "Satoshi-Black"

  private static let fileNames = [
    "Satoshi-Regular",
    "Satoshi-Medium",
    "Satoshi-Bold",
    "Satoshi-Black",
  ]

  private static let registerFontsOnce: Void = {
    for fileName in fileNames {
      guard let url = Bundle.main.url(forResource: fileName, withExtension: "ttf") else {
        continue
      }

      var error: Unmanaged<CFError>?
      CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error)
      error?.release()
    }
  }()

  static func registerFonts() {
    _ = registerFontsOnce
  }
}

@available(iOS 16.2, *)
extension Font {
  static func satoshiRegular(_ size: CGFloat) -> Font {
    FitFoSatoshiFont.registerFonts()
    return .custom(FitFoSatoshiFont.regular, size: size)
  }

  static func satoshiMedium(_ size: CGFloat) -> Font {
    FitFoSatoshiFont.registerFonts()
    return .custom(FitFoSatoshiFont.medium, size: size)
  }

  static func satoshiBold(_ size: CGFloat) -> Font {
    FitFoSatoshiFont.registerFonts()
    return .custom(FitFoSatoshiFont.bold, size: size)
  }

  static func satoshiBlack(_ size: CGFloat) -> Font {
    FitFoSatoshiFont.registerFonts()
    return .custom(FitFoSatoshiFont.black, size: size)
  }
}

#endif
`;

function log(msg) {
  console.log(`[setup-live-activity] ${msg}`);
}

function unquote(value) {
  return String(value || "").replace(/(^"|"$)/g, "");
}

function getMainBundleIdentifier(project) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const entry of Object.values(configurations)) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    if (unquote(entry.buildSettings.PRODUCT_NAME) !== MAIN_TARGET_NAME) continue;
    if (entry.buildSettings.PRODUCT_BUNDLE_IDENTIFIER) {
      return unquote(entry.buildSettings.PRODUCT_BUNDLE_IDENTIFIER);
    }
  }
  return "com.fitfo.mobile";
}

function getDevelopmentTeam(project) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const entry of Object.values(configurations)) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    if (unquote(entry.buildSettings.PRODUCT_NAME) !== MAIN_TARGET_NAME) continue;
    if (entry.buildSettings.DEVELOPMENT_TEAM) {
      return unquote(entry.buildSettings.DEVELOPMENT_TEAM);
    }
  }
  return null;
}

function getMainTargetVersions(project, fallback) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const entry of Object.values(configurations)) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    if (unquote(entry.buildSettings.PRODUCT_NAME) !== MAIN_TARGET_NAME) continue;

    const marketingVersion = unquote(entry.buildSettings.MARKETING_VERSION);
    const buildNumber = unquote(entry.buildSettings.CURRENT_PROJECT_VERSION);
    if (marketingVersion && buildNumber) {
      return { marketingVersion, buildNumber };
    }
  }
  return fallback;
}

function detectHostAppDir() {
  for (const dir of ["FitFo", "Fitfo"]) {
    if (fs.existsSync(path.join(IOS_DIR, dir, "AppDelegate.swift"))) {
      return dir;
    }
  }
  throw new Error("Could not locate host app folder (FitFo/Fitfo) in ios/.");
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function syncNativeTemplates() {
  if (!fs.existsSync(NATIVE_TEMPLATE_DIR)) {
    throw new Error(`Missing native templates at ${NATIVE_TEMPLATE_DIR}`);
  }
  copyDirRecursive(NATIVE_TEMPLATE_DIR, IOS_DIR);
  log(`Synced native Live Activity templates into ${IOS_DIR}.`);
}

function readHostInfoPlistString(hostAppDir, key, fallback) {
  const infoPlistPath = path.join(IOS_DIR, hostAppDir, "Info.plist");
  if (!fs.existsSync(infoPlistPath)) {
    return fallback;
  }
  const xml = fs.readFileSync(infoPlistPath, "utf8");
  const match = xml.match(
    new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`, "m"),
  );
  const value = match?.[1]?.trim();
  // Expo/Xcode often leave these as build-setting placeholders — don't bake
  // a circular `MARKETING_VERSION = $(MARKETING_VERSION)` into the widget.
  if (!value || value.startsWith("$(")) {
    return fallback;
  }
  return value;
}

function findTargetByName(project, name) {
  const targets = project.pbxNativeTargetSection();
  for (const [key, entry] of Object.entries(targets)) {
    if (key.endsWith("_comment") || typeof entry !== "object" || !entry) continue;
    if (unquote(entry.name) === name) {
      return { uuid: key, target: entry };
    }
  }
  return null;
}

function findGroupByName(project, name) {
  const groups = project.hash.project.objects.PBXGroup || {};
  for (const [key, entry] of Object.entries(groups)) {
    if (key.endsWith("_comment") || !entry || typeof entry !== "object") continue;
    const entryName = unquote(entry.name || entry.path || "");
    if (entryName === name) {
      return { uuid: key, group: entry };
    }
  }
  return null;
}

function findMainAppGroup(project) {
  const groups = project.hash.project.objects.PBXGroup || {};
  const fileRefs = project.hash.project.objects.PBXFileReference || {};
  for (const [key, entry] of Object.entries(groups)) {
    if (key.endsWith("_comment") || !entry || typeof entry !== "object") continue;
    for (const child of entry.children || []) {
      const ref = fileRefs[child.value];
      if (!ref) continue;
      const refPath = unquote(ref.path || ref.name || "");
      if (refPath.endsWith("AppDelegate.swift")) {
        return { uuid: key, group: entry };
      }
    }
  }
  for (const name of ["FitFo", "Fitfo"]) {
    const hit = findGroupByName(project, name);
    if (hit) return hit;
  }
  return null;
}

function findChildGroup(project, parentUuid, name) {
  const parent = project.hash.project.objects.PBXGroup[parentUuid];
  if (!parent || !Array.isArray(parent.children)) return null;
  const groups = project.hash.project.objects.PBXGroup || {};
  for (const child of parent.children) {
    const entry = groups[child.value];
    if (!entry) continue;
    if (unquote(entry.name || entry.path || "") === name) {
      return { uuid: child.value, group: entry };
    }
  }
  return null;
}

function fileAlreadyInGroup(project, groupUuid, fileName) {
  const group = project.hash.project.objects.PBXGroup[groupUuid];
  if (!group || !Array.isArray(group.children)) return false;
  const fileRefs = project.hash.project.objects.PBXFileReference || {};
  return group.children.some((child) => {
    const ref = fileRefs[child.value];
    if (!ref) return false;
    return unquote(ref.name || ref.path) === fileName;
  });
}

function ensureChildGroup(project, parentUuid, name, relativePath) {
  const existing = findChildGroup(project, parentUuid, name);
  if (existing) return existing;

  const uuid = project.pbxCreateGroup(name, relativePath);
  const parent = project.hash.project.objects.PBXGroup[parentUuid];
  parent.children = parent.children || [];
  if (!parent.children.find((c) => c.value === uuid)) {
    parent.children.push({ value: uuid, comment: name });
  }
  log(`Created group ${relativePath}`);
  return { uuid, group: project.hash.project.objects.PBXGroup[uuid] };
}

function addHostModuleSources(project, hostAppDir) {
  const fitfoGroup = findMainAppGroup(project);
  if (!fitfoGroup) {
    throw new Error("Could not locate the main FitFo app group in the Xcode project.");
  }

  const mainTarget = findTargetByName(project, MAIN_TARGET_NAME);
  if (!mainTarget) {
    throw new Error(`Could not locate the main \`${MAIN_TARGET_NAME}\` target.`);
  }

  const subGroup = ensureChildGroup(
    project,
    fitfoGroup.uuid,
    HOST_MODULE_DIR,
    `${hostAppDir}/${HOST_MODULE_DIR}`,
  );

  for (const fileName of HOST_MODULE_SOURCES) {
    if (fileAlreadyInGroup(project, subGroup.uuid, fileName)) {
      log(`Skip ${fileName} (already in project).`);
      continue;
    }
    project.addSourceFile(
      fileName,
      { target: mainTarget.uuid },
      subGroup.uuid,
    );
    log(`Added ${hostAppDir}/${HOST_MODULE_DIR}/${fileName} to ${MAIN_TARGET_NAME}.`);
  }
}

function ensureWidgetGroup(project) {
  const mainGroupUuid = project.getFirstProject().firstProject.mainGroup;
  return ensureChildGroup(project, mainGroupUuid, WIDGET_GROUP_PATH, WIDGET_GROUP_PATH);
}

function applyWidgetBuildSettings(project, target, mainBundleId, devTeam, versions) {
  const lookup = project.pbxXCConfigurationList();
  const configList = lookup[target.buildConfigurationList];
  const configIds = (configList && configList.buildConfigurations) || [];
  const allConfigs = project.pbxXCBuildConfigurationSection();
  for (const ref of configIds) {
    const cfg = allConfigs[ref.value];
    if (!cfg || !cfg.buildSettings) continue;
    cfg.buildSettings.INFOPLIST_FILE = `"${WIDGET_DIR_NAME}/Info.plist"`;
    cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = DEPLOYMENT_TARGET;
    cfg.buildSettings.SWIFT_VERSION = "5.0";
    cfg.buildSettings.TARGETED_DEVICE_FAMILY = '"1,2"';
    cfg.buildSettings.PRODUCT_NAME = `"${WIDGET_TARGET_NAME}"`;
    cfg.buildSettings.PRODUCT_BUNDLE_IDENTIFIER = `"${mainBundleId}.${WIDGET_BUNDLE_SUFFIX}"`;
    cfg.buildSettings.GENERATE_INFOPLIST_FILE = "NO";
    cfg.buildSettings.CODE_SIGN_STYLE = "Automatic";
    cfg.buildSettings.SKIP_INSTALL = "YES";
    cfg.buildSettings.MARKETING_VERSION = versions.marketingVersion;
    cfg.buildSettings.CURRENT_PROJECT_VERSION = versions.buildNumber;
    cfg.buildSettings.CLANG_ENABLE_MODULES = "YES";
    cfg.buildSettings.SWIFT_EMIT_LOC_STRINGS = "YES";
    if (devTeam) {
      cfg.buildSettings.DEVELOPMENT_TEAM = devTeam;
    }
  }
}

/**
 * Adds a resource (e.g. `Assets.xcassets`) to the widget extension.
 *
 * We avoid `project.addResourceFile` because xcode@3 calls
 * `correctForResourcesPath`, which assumes the project has a `Resources`
 * PBXGroup at the root and throws otherwise. Reactor-style projects generated
 * by Expo don't have that group, so we wire up the file by hand instead.
 */
function addWidgetResource(project, widgetGroup, targetUuid, resource) {
  const file = new pbxFile(resource.name, {
    lastKnownFileType: resource.fileType,
    target: targetUuid,
  });
  file.uuid = project.generateUuid();
  file.fileRef = project.generateUuid();
  file.target = targetUuid;

  project.addToPbxBuildFileSection(file);
  project.addToPbxResourcesBuildPhase(file);
  project.addToPbxFileReferenceSection(file);
  project.addToPbxGroup(file, widgetGroup.uuid);
}

function ensureWidgetResources(project, widgetGroup, targetUuid) {
  for (const resource of WIDGET_RESOURCES) {
    if (fileAlreadyInGroup(project, widgetGroup.uuid, resource.name)) {
      log(`Skip ${resource.name} (already in widget group).`);
      continue;
    }
    addWidgetResource(project, widgetGroup, targetUuid, resource);
    log(`Added ${WIDGET_DIR_NAME}/${resource.name} to ${WIDGET_TARGET_NAME}.`);
  }
}

function copyWidgetFonts() {
  const destDir = path.join(IOS_DIR, WIDGET_DIR_NAME, WIDGET_FONTS_SUBDIR);
  fs.mkdirSync(destDir, { recursive: true });
  for (const fileName of WIDGET_FONTS) {
    const src = path.join(APP_FONTS_DIR, fileName);
    const dest = path.join(destDir, fileName);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing font file at ${src}`);
    }
    fs.copyFileSync(src, dest);
    log(`Synced ${fileName} to ${WIDGET_DIR_NAME}/${WIDGET_FONTS_SUBDIR}/`);
  }
}

function ensureWidgetFontHelperFile() {
  const dest = path.join(IOS_DIR, WIDGET_DIR_NAME, "FitFoSatoshiFont.swift");
  if (fs.existsSync(dest)) {
    log("Skip FitFoSatoshiFont.swift (already exists).");
    return;
  }

  fs.writeFileSync(dest, WIDGET_FONT_HELPER_SOURCE);
  log(`Created ${WIDGET_DIR_NAME}/FitFoSatoshiFont.swift.`);
}

function ensureWidgetSources(project, widgetGroup, targetUuid) {
  ensureWidgetFontHelperFile();

  for (const fileName of WIDGET_SOURCES) {
    if (fileAlreadyInGroup(project, widgetGroup.uuid, fileName)) {
      log(`Skip ${fileName} (already in widget group).`);
      continue;
    }
    project.addSourceFile(fileName, { target: targetUuid }, widgetGroup.uuid);
    log(`Added ${WIDGET_DIR_NAME}/${fileName} to ${WIDGET_TARGET_NAME}.`);
  }
}

function ensureWidgetFontResources(project, widgetGroup, targetUuid) {
  const fontsGroup = ensureChildGroup(
    project,
    widgetGroup.uuid,
    WIDGET_FONTS_SUBDIR,
    WIDGET_FONTS_SUBDIR,
  );

  for (const fileName of WIDGET_FONTS) {
    if (fileAlreadyInGroup(project, fontsGroup.uuid, fileName)) {
      log(`Skip ${fileName} (already in widget Fonts group).`);
      continue;
    }
    addWidgetResource(project, fontsGroup, targetUuid, {
      name: fileName,
      fileType: "file",
    });
    log(`Added ${WIDGET_DIR_NAME}/${WIDGET_FONTS_SUBDIR}/${fileName} to ${WIDGET_TARGET_NAME}.`);
  }
}

function ensureWidgetTarget(project, mainBundleId, devTeam, versions) {
  const existing = findTargetByName(project, WIDGET_TARGET_NAME);
  if (existing) {
    log(`Widget target already registered (${existing.uuid}).`);
    applyWidgetBuildSettings(project, existing.target, mainBundleId, devTeam, versions);
    const widgetGroup = ensureWidgetGroup(project);
    copyWidgetFonts();
    ensureWidgetSources(project, widgetGroup, existing.uuid);
    ensureWidgetResources(project, widgetGroup, existing.uuid);
    ensureWidgetFontResources(project, widgetGroup, existing.uuid);
    return existing;
  }

  const widgetGroup = ensureWidgetGroup(project);

  const targetResult = project.addTarget(
    WIDGET_TARGET_NAME,
    "app_extension",
    WIDGET_TARGET_NAME,
    `${mainBundleId}.${WIDGET_BUNDLE_SUFFIX}`,
  );
  const widgetTarget = { uuid: targetResult.uuid, target: targetResult.pbxNativeTarget };

  // Build phases — addBuildPhase mutates the project in place.
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", widgetTarget.uuid);
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", widgetTarget.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", widgetTarget.uuid);

  copyWidgetFonts();
  ensureWidgetSources(project, widgetGroup, widgetTarget.uuid);

  if (!fileAlreadyInGroup(project, widgetGroup.uuid, WIDGET_INFO_PLIST)) {
    project.addFile(WIDGET_INFO_PLIST, widgetGroup.uuid, {
      lastKnownFileType: "text.plist.xml",
    });
  }

  ensureWidgetResources(project, widgetGroup, widgetTarget.uuid);
  ensureWidgetFontResources(project, widgetGroup, widgetTarget.uuid);

  applyWidgetBuildSettings(project, widgetTarget.target, mainBundleId, devTeam, versions);

  log(`Registered widget target ${WIDGET_TARGET_NAME} (${widgetTarget.uuid}).`);
  return widgetTarget;
}

function main() {
  if (!fs.existsSync(PROJECT_PATH)) {
    console.error(`Could not find pbxproj at ${PROJECT_PATH}.`);
    process.exit(1);
  }

  syncNativeTemplates();
  const hostAppDir = detectHostAppDir();
  log(`Host app folder: ${hostAppDir}`);

  const project = xcode.project(PROJECT_PATH);
  project.parseSync();

  const mainBundleId = getMainBundleIdentifier(project);
  const devTeam = getDevelopmentTeam(project);
  const plistVersions = {
    marketingVersion: readHostInfoPlistString(hostAppDir, "CFBundleShortVersionString", "1.0"),
    buildNumber: readHostInfoPlistString(hostAppDir, "CFBundleVersion", "1"),
  };
  const versions = getMainTargetVersions(project, plistVersions);
  log(`Main bundle id: ${mainBundleId}`);
  log(`Host app version: ${versions.marketingVersion} (${versions.buildNumber})`);
  if (devTeam) log(`Development team: ${devTeam}`);

  addHostModuleSources(project, hostAppDir);
  ensureWidgetTarget(project, mainBundleId, devTeam, versions);

  fs.writeFileSync(PROJECT_PATH, project.writeSync());
  log("Updated project.pbxproj. Run `cd apps/mobile/ios && pod install` next.");
}

if (require.main === module) {
  main();
} else {
  module.exports = main;
}
