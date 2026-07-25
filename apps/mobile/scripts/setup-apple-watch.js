#!/usr/bin/env node
/**
 * Idempotently embeds the FitFo watchOS companion in the existing iOS app.
 * The Watch product is a dependency of the FitFo target and is copied into
 * $(CONTENTS_FOLDER_PATH)/Watch, so one iOS archive ships both applications.
 */
const fs = require("fs");
const path = require("path");
const xcode = require("xcode");
const pbxFile = require("xcode/lib/pbxFile");

const MOBILE_DIR = path.resolve(__dirname, "..");
const TEMPLATE_DIR = path.resolve(MOBILE_DIR, "native", "apple-watch");
const WATCH_TARGET_NAME = "FitFoWatchApp";
const WATCH_DIR_NAME = "FitFoWatchApp";
const WATCH_DEPLOYMENT_TARGET = "10.0";
const HOST_MODULE_DIR = "AppleWatch";
const HOST_SOURCES = [
  "AppleWatchCoordinator.swift",
  "AppleWatchModule.swift",
  "AppleWatchModule.m",
];
const WATCH_SOURCES = [
  "FitFoWatchApp.swift",
  "WatchModels.swift",
  "WatchSnapshotOptimistic.swift",
  "WatchConnectivityManager.swift",
  "WorkoutManager.swift",
  "WorkoutView.swift",
];

function hasXcodeProject(iosDir) {
  return Boolean(
    resolveExistingPath(
      path.join(iosDir, "FitFo.xcodeproj", "project.pbxproj"),
      path.join(iosDir, "Fitfo.xcodeproj", "project.pbxproj"),
    ),
  );
}

function hasHostAppDelegate(iosDir) {
  return Boolean(
    resolveExistingPath(
      path.join(iosDir, "FitFo", "AppDelegate.swift"),
      path.join(iosDir, "Fitfo", "AppDelegate.swift"),
    ),
  );
}

/** Prefer the ios tree that matches where Expo was invoked from. */
function resolveIosDir() {
  const mobileIos = path.join(MOBILE_DIR, "ios");
  const rootIos = path.resolve(MOBILE_DIR, "..", "..", "ios");
  const cwd = process.cwd();
  const candidates =
    cwd === MOBILE_DIR || cwd.startsWith(`${MOBILE_DIR}${path.sep}`)
      ? [mobileIos, rootIos]
      : [rootIos, mobileIos];
  const withProject = candidates.filter(hasXcodeProject);
  // Watch setup patches AppDelegate; a partial ios/ (xcodeproj only) must not
  // win over a full Expo prebuild tree elsewhere in the monorepo.
  for (const candidate of withProject) {
    if (hasHostAppDelegate(candidate)) return candidate;
  }
  if (withProject.length) return withProject[0];
  return mobileIos;
}

function resolveMainTargetName(iosDir) {
  const projectPath = resolveProjectPath(iosDir);
  if (!projectPath) return "FitFo";
  const project = xcode.project(projectPath);
  project.parseSync();
  for (const [, target] of Object.entries(project.pbxNativeTargetSection())) {
    if (!target || typeof target !== "object" || !target.productType) continue;
    const productType = unquote(target.productType);
    if (productType !== "com.apple.product-type.application") continue;
    const name = unquote(target.name);
    if (/^fitfo$/i.test(name)) return name;
  }
  return "FitFo";
}

function resolveMainAppDirName(iosDir, mainTargetName) {
  return (
    resolveExistingPath(
      path.join(iosDir, mainTargetName),
      path.join(iosDir, "FitFo"),
      path.join(iosDir, "Fitfo"),
    )?.split(path.sep).pop() ?? mainTargetName
  );
}

function log(message) {
  console.log(`[setup-apple-watch] ${message}`);
}

/** First existing path wins (handles FitFo vs Fitfo casing on disk). */
function resolveExistingPath(...candidates) {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveProjectPath(iosDir = resolveIosDir()) {
  const resolved = resolveExistingPath(
    path.join(iosDir, "FitFo.xcodeproj", "project.pbxproj"),
    path.join(iosDir, "Fitfo.xcodeproj", "project.pbxproj"),
  );
  if (!resolved) {
    throw new Error(`Could not find active Expo iOS project under ${iosDir}`);
  }
  return resolved;
}

function resolveAppDelegatePath(iosDir = resolveIosDir(), mainAppDirName = "FitFo") {
  return resolveExistingPath(
    path.join(iosDir, mainAppDirName, "AppDelegate.swift"),
    path.join(iosDir, "FitFo", "AppDelegate.swift"),
    path.join(iosDir, "Fitfo", "AppDelegate.swift"),
  );
}

function unquote(value) {
  return String(value || "").replace(/(^"|"$)/g, "");
}

function copyDirRecursive(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    if (entry.isDirectory()) copyDirRecursive(sourcePath, destinationPath);
    else fs.copyFileSync(sourcePath, destinationPath);
  }
}

function syncTemplates(iosDir) {
  if (!fs.existsSync(TEMPLATE_DIR)) {
    throw new Error(`Missing Watch templates at ${TEMPLATE_DIR}`);
  }
  copyDirRecursive(TEMPLATE_DIR, iosDir);
  log(`Synced Watch templates into ${path.relative(MOBILE_DIR, iosDir)}.`);
}

function ensureAppDelegateStartup(iosDir, mainAppDirName) {
  const appDelegatePath = resolveAppDelegatePath(iosDir, mainAppDirName);
  if (!appDelegatePath) {
    throw new Error(
      "Could not find AppDelegate.swift for WatchConnectivity startup. " +
        "From apps/mobile run: npx expo prebuild --platform ios — then retry pnpm ios. " +
        "If apps/mobile/ios is an old partial folder, remove it first and prebuild again.",
    );
  }
  const marker = "AppleWatchCoordinator.shared.start()";
  const source = fs.readFileSync(appDelegatePath, "utf8");
  if (source.includes(marker)) return;
  const launchReturn =
    "    return super.application(application, didFinishLaunchingWithOptions: launchOptions)";
  if (!source.includes(launchReturn)) {
    throw new Error("Could not find AppDelegate launch return for WatchConnectivity startup.");
  }
  fs.writeFileSync(
    appDelegatePath,
    source.replace(launchReturn, `    ${marker}\n\n${launchReturn}`),
  );
  log(`Configured WatchConnectivity startup in ${path.relative(iosDir, appDelegatePath)}.`);
}

function findTargetByName(project, name) {
  for (const [uuid, target] of Object.entries(project.pbxNativeTargetSection())) {
    if (uuid.endsWith("_comment") || !target || typeof target !== "object") continue;
    if (unquote(target.name) === name) return { uuid, target };
  }
  return null;
}

function findGroupByName(project, name) {
  const groups = project.hash.project.objects.PBXGroup || {};
  for (const [uuid, group] of Object.entries(groups)) {
    if (uuid.endsWith("_comment") || !group || typeof group !== "object") continue;
    if (unquote(group.name || group.path || "") === name) return { uuid, group };
  }
  return null;
}

function findMainAppGroup(project, mainTargetName) {
  const groups = project.hash.project.objects.PBXGroup || {};
  const refs = project.hash.project.objects.PBXFileReference || {};
  for (const [uuid, group] of Object.entries(groups)) {
    if (uuid.endsWith("_comment") || !group || typeof group !== "object") continue;
    if ((group.children || []).some((child) => {
      const ref = refs[child.value];
      return ref && unquote(ref.path || ref.name || "").endsWith("AppDelegate.swift");
    })) return { uuid, group };
  }
  return (
    findGroupByName(project, mainTargetName) ||
    findGroupByName(project, "FitFo") ||
    findGroupByName(project, "Fitfo")
  );
}

function findChildGroup(project, parentUuid, name) {
  const parent = project.hash.project.objects.PBXGroup[parentUuid];
  const groups = project.hash.project.objects.PBXGroup || {};
  for (const child of parent?.children || []) {
    const group = groups[child.value];
    if (group && unquote(group.name || group.path || "") === name) {
      return { uuid: child.value, group };
    }
  }
  return null;
}

function ensureChildGroup(project, parentUuid, name, relativePath) {
  const existing = findChildGroup(project, parentUuid, name);
  if (existing) return existing;
  const uuid = project.pbxCreateGroup(name, relativePath);
  const parent = project.hash.project.objects.PBXGroup[parentUuid];
  parent.children ||= [];
  parent.children.push({ value: uuid, comment: name });
  return { uuid, group: project.hash.project.objects.PBXGroup[uuid] };
}

function fileAlreadyInGroup(project, groupUuid, fileName) {
  const group = project.hash.project.objects.PBXGroup[groupUuid];
  const refs = project.hash.project.objects.PBXFileReference || {};
  return (group?.children || []).some((child) => {
    const ref = refs[child.value];
    return ref && unquote(ref.name || ref.path || "") === fileName;
  });
}

function mainBundleIdentifier(project, mainTargetName) {
  for (const entry of Object.values(project.pbxXCBuildConfigurationSection())) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    const productName = unquote(entry.buildSettings.PRODUCT_NAME);
    if (
      productName !== mainTargetName &&
      !/^fitfo$/i.test(productName)
    ) {
      continue;
    }
    if (entry.buildSettings.PRODUCT_BUNDLE_IDENTIFIER) {
      return unquote(entry.buildSettings.PRODUCT_BUNDLE_IDENTIFIER);
    }
  }
  return "com.fitfo.mobile";
}

function developmentTeam(project, mainTargetName) {
  for (const entry of Object.values(project.pbxXCBuildConfigurationSection())) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    const productName = unquote(entry.buildSettings.PRODUCT_NAME);
    if (
      productName !== mainTargetName &&
      !/^fitfo$/i.test(productName)
    ) {
      continue;
    }
    if (entry.buildSettings.DEVELOPMENT_TEAM) return unquote(entry.buildSettings.DEVELOPMENT_TEAM);
  }
  return null;
}

function mainBuildSetting(project, key, fallback, mainTargetName) {
  for (const entry of Object.values(project.pbxXCBuildConfigurationSection())) {
    if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
    const productName = unquote(entry.buildSettings.PRODUCT_NAME);
    if (
      productName !== mainTargetName &&
      !/^fitfo$/i.test(productName)
    ) {
      continue;
    }
    const value = unquote(entry.buildSettings[key]);
    if (value && !value.includes(`$(${key})`)) return value;
  }
  return fallback;
}

function ensurePbxDependencySections(project) {
  const objects = project.hash.project.objects;
  if (!objects.PBXContainerItemProxy) {
    objects.PBXContainerItemProxy = {};
  }
  if (!objects.PBXTargetDependency) {
    objects.PBXTargetDependency = {};
  }
}

function mainTargetDependsOnWatch(project, mainTargetUuid, watchTargetUuid) {
  const nativeTargets = project.pbxNativeTargetSection();
  const mainTarget = nativeTargets[mainTargetUuid];
  if (!mainTarget?.dependencies?.length) return false;

  const dependencies = project.hash.project.objects.PBXTargetDependency || {};
  for (const entry of mainTarget.dependencies) {
    const dependency = dependencies[entry.value];
    if (dependency && unquote(dependency.target) === watchTargetUuid) return true;
  }
  return false;
}

function ensureMainTargetDependsOnWatch(project, mainTargetName, watchTargetUuid) {
  ensurePbxDependencySections(project);
  const hostTargetUuid = mainTargetUuid(project, mainTargetName);
  if (mainTargetDependsOnWatch(project, hostTargetUuid, watchTargetUuid)) return;

  project.addTargetDependency(hostTargetUuid, [watchTargetUuid]);
  log(`Linked ${mainTargetName} build to ${WATCH_TARGET_NAME}.`);
}

function addHostSources(project, mainTarget, mainTargetName, mainAppDirName) {
  const appGroup = findMainAppGroup(project, mainTargetName);
  if (!appGroup) throw new Error("Could not find the FitFo app group.");
  const group = ensureChildGroup(
    project,
    appGroup.uuid,
    HOST_MODULE_DIR,
    `${mainAppDirName}/${HOST_MODULE_DIR}`,
  );
  for (const fileName of HOST_SOURCES) {
    if (fileAlreadyInGroup(project, group.uuid, fileName)) continue;
    project.addSourceFile(fileName, { target: mainTarget.uuid }, group.uuid);
    log(`Added host bridge source ${fileName}.`);
  }
}

function addResource(project, groupUuid, targetUuid, fileName, fileType) {
  const file = new pbxFile(fileName, { lastKnownFileType: fileType, target: targetUuid });
  file.uuid = project.generateUuid();
  file.fileRef = project.generateUuid();
  file.target = targetUuid;
  project.addToPbxBuildFileSection(file);
  project.addToPbxResourcesBuildPhase(file);
  project.addToPbxFileReferenceSection(file);
  project.addToPbxGroup(file, groupUuid);
}

function applyWatchBuildSettings(project, watchTarget, bundleId, team, versions) {
  const configList = project.pbxXCConfigurationList()[watchTarget.target.buildConfigurationList];
  const configs = project.pbxXCBuildConfigurationSection();
  for (const ref of configList?.buildConfigurations || []) {
    const settings = configs[ref.value]?.buildSettings;
    if (!settings) continue;
    settings.SDKROOT = "watchos";
    settings.WATCHOS_DEPLOYMENT_TARGET = WATCH_DEPLOYMENT_TARGET;
    settings.TARGETED_DEVICE_FAMILY = '"4"';
    settings.SWIFT_VERSION = "5.0";
    settings.PRODUCT_NAME = `"${WATCH_TARGET_NAME}"`;
    settings.PRODUCT_BUNDLE_IDENTIFIER = `"${bundleId}.watchkitapp"`;
    settings.CODE_SIGN_ENTITLEMENTS = `"${WATCH_DIR_NAME}/FitFoWatchApp.entitlements"`;
    settings.FITFO_COMPANION_BUNDLE_IDENTIFIER = `"${bundleId}"`;
    delete settings.INFOPLIST_FILE;
    settings.GENERATE_INFOPLIST_FILE = "YES";
    // Marks the bundle as a watchOS app — Xcode's watch templates always set
    // this, and without it the built product may not be recognized as one.
    settings.INFOPLIST_KEY_WKApplication = "YES";
    settings.INFOPLIST_KEY_CFBundleDisplayName = '"FitFo"';
    settings.INFOPLIST_KEY_NSHealthShareUsageDescription =
      '"FitFo reads heart rate and active energy during workouts on Apple Watch."';
    settings.INFOPLIST_KEY_NSHealthUpdateUsageDescription =
      '"FitFo saves workouts and active energy recorded by Apple Watch to Apple Health."';
    settings.INFOPLIST_KEY_WKCompanionAppBundleIdentifier = `"${bundleId}"`;
    settings.ASSETCATALOG_COMPILER_APPICON_NAME = '"AppIcon"';
    settings.CODE_SIGN_STYLE = "Automatic";
    settings.SKIP_INSTALL = "YES";
    settings.MARKETING_VERSION = `"${versions.marketingVersion}"`;
    settings.CURRENT_PROJECT_VERSION = `"${versions.buildNumber}"`;
    settings.CLANG_ENABLE_MODULES = "YES";
    settings.SWIFT_EMIT_LOC_STRINGS = "YES";
    settings.ENABLE_PREVIEWS = "YES";
    if (team) settings.DEVELOPMENT_TEAM = team;
  }
}

function ensureWatchTarget(project, bundleId, team, versions, mainTargetName) {
  let watchTarget = findTargetByName(project, WATCH_TARGET_NAME);
  const rootGroup = project.getFirstProject().firstProject.mainGroup;
  const watchGroup = ensureChildGroup(project, rootGroup, WATCH_DIR_NAME, WATCH_DIR_NAME);

  if (!watchTarget) {
    // Modern SwiftUI watch apps are executable application targets built with
    // the watchOS SDK. The legacy `watch2_app` product type creates a stub
    // binary and conflicts with Swift sources on current Xcode versions.
    const created = project.addTarget(
      WATCH_TARGET_NAME,
      "application",
      WATCH_DIR_NAME,
      `${bundleId}.watchkitapp`,
    );
    watchTarget = { uuid: created.uuid, target: created.pbxNativeTarget };
    project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", watchTarget.uuid);
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", watchTarget.uuid);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", watchTarget.uuid);
    project.addBuildPhase(
      [`${WATCH_TARGET_NAME}.app`],
      "PBXCopyFilesBuildPhase",
      "Embed Watch Content",
      mainTargetUuid(project, mainTargetName),
      "watch2_app",
      '"$(CONTENTS_FOLDER_PATH)/Watch"',
    );
    log(`Created embedded watchOS target ${WATCH_TARGET_NAME}.`);
  }

  watchTarget.target.productType = '"com.apple.product-type.application"';

  for (const fileName of WATCH_SOURCES) {
    if (fileAlreadyInGroup(project, watchGroup.uuid, fileName)) continue;
    project.addSourceFile(fileName, { target: watchTarget.uuid }, watchGroup.uuid);
  }
  for (const fileName of ["Info.plist", "FitFoWatchApp.entitlements"]) {
    if (!fileAlreadyInGroup(project, watchGroup.uuid, fileName)) {
      project.addFile(fileName, watchGroup.uuid, { lastKnownFileType: "text.plist.xml" });
    }
  }
  if (!fileAlreadyInGroup(project, watchGroup.uuid, "Assets.xcassets")) {
    addResource(project, watchGroup.uuid, watchTarget.uuid, "Assets.xcassets", "folder.assetcatalog");
  }

  applyWatchBuildSettings(project, watchTarget, bundleId, team, versions);

  ensureMainTargetDependsOnWatch(project, mainTargetName, watchTarget.uuid);

  const projectObject = project.getFirstProject().firstProject;
  projectObject.attributes ||= {};
  projectObject.attributes.TargetAttributes ||= {};
  projectObject.attributes.TargetAttributes[watchTarget.uuid] ||= {
    CreatedOnToolsVersion: "26.0",
    ProvisioningStyle: "Automatic",
    SystemCapabilities: {
      '"com.apple.HealthKit"': { enabled: 1 },
    },
  };
}

function mainTargetUuid(project, mainTargetName) {
  const mainTarget = findTargetByName(project, mainTargetName);
  if (!mainTarget) {
    const alt =
      findTargetByName(project, "FitFo") ||
      findTargetByName(project, "Fitfo");
    if (!alt) throw new Error(`Could not find ${mainTargetName} target.`);
    return alt.uuid;
  }
  return mainTarget.uuid;
}

/**
 * Embeds the watch companion. When Expo's `withXcodeProject` mod invokes this,
 * it MUST pass its in-memory project (`cfg.modResults`): the base mod re-writes
 * that instance to disk after plugins run, so any pbxproj this script parsed
 * and wrote itself would be silently clobbered — producing builds with no
 * watch target after `expo prebuild --clean`.
 */
function main(existingProject, iosDirOverride) {
  const iosDir = iosDirOverride || resolveIosDir();
  if (!fs.existsSync(iosDir)) {
    throw new Error(`Missing generated iOS project at ${iosDir}. Run Expo prebuild first.`);
  }
  const projectPath = resolveProjectPath(iosDir);
  const mainTargetName = resolveMainTargetName(iosDir);
  const mainAppDirName = resolveMainAppDirName(iosDir, mainTargetName);
  syncTemplates(iosDir);
  ensureAppDelegateStartup(iosDir, mainAppDirName);

  const hostDir = resolveExistingPath(
    path.join(iosDir, mainAppDirName, HOST_MODULE_DIR),
    path.join(iosDir, "FitFo", HOST_MODULE_DIR),
    path.join(iosDir, "Fitfo", HOST_MODULE_DIR),
  );
  const watchDir = path.join(iosDir, WATCH_DIR_NAME);
  if (!hostDir || !fs.existsSync(watchDir)) {
    throw new Error(
      `Watch templates failed to sync (host=${hostDir || "missing"}, watch=${watchDir}).`,
    );
  }

  let project = existingProject;
  if (!project) {
    project = xcode.project(projectPath);
    project.parseSync();
  }
  const mainTarget = findTargetByName(project, mainTargetName);
  if (!mainTarget) {
    throw new Error(`Could not find ${mainTargetName} target.`);
  }

  const bundleId = mainBundleIdentifier(project, mainTargetName);
  const versions = {
    marketingVersion: mainBuildSetting(project, "MARKETING_VERSION", "1.0", mainTargetName),
    buildNumber: mainBuildSetting(project, "CURRENT_PROJECT_VERSION", "1", mainTargetName),
  };
  addHostSources(project, mainTarget, mainTargetName, mainAppDirName);
  ensureWatchTarget(
    project,
    bundleId,
    developmentTeam(project, mainTargetName),
    versions,
    mainTargetName,
  );
  if (!existingProject) {
    // CLI invocation owns the write; under Expo the xcodeproj base mod
    // persists the shared instance itself after all plugins finish.
    fs.writeFileSync(projectPath, project.writeSync());
  }
  log(`Done. ${WATCH_TARGET_NAME} is embedded in the existing ${mainTargetName} archive.`);
}

if (require.main === module) main();
else module.exports = main;
