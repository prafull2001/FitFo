#!/usr/bin/env node
/**
 * Sync MARKETING_VERSION / build numbers from app.config.js into the native
 * projects under apps/mobile/ios and apps/mobile/android.
 *
 * The repo also has a legacy ios/ at the monorepo root; keep both in sync when
 * present so Xcode archives from either path show the right version.
 */
const fs = require("fs");
const path = require("path");

const mobileRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(mobileRoot, "../..");

function readExpoConfig() {
  // eslint-disable-next-line import/no-dynamic-require, global-require
  const config = require(path.join(mobileRoot, "app.config.js"));
  const expo = config.default?.expo ?? config.expo ?? config;
  const version = String(expo.version || "1.0.0").trim();
  const buildNumber = String(expo.ios?.buildNumber || "1").trim();
  const versionCode = Number.parseInt(String(expo.android?.versionCode || "1"), 10);
  if (!Number.isFinite(versionCode)) {
    throw new Error("Invalid android.versionCode in app.config.js");
  }
  return { version, buildNumber, versionCode };
}

function patchPbxproj(filePath, version, buildNumber) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  let contents = fs.readFileSync(filePath, "utf8");
  const next = contents
    .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(
      /CURRENT_PROJECT_VERSION = [^;]+;/g,
      `CURRENT_PROJECT_VERSION = ${buildNumber};`,
    );
  if (next === contents) {
    return false;
  }
  fs.writeFileSync(filePath, next);
  return true;
}

function patchAndroidGradle(filePath, version, versionCode) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  let contents = fs.readFileSync(filePath, "utf8");
  const next = contents
    .replace(/versionCode\s+\d+/g, `versionCode ${versionCode}`)
    .replace(/versionName\s+"[^"]*"/g, `versionName "${version}"`);
  if (next === contents) {
    return false;
  }
  fs.writeFileSync(filePath, next);
  return true;
}

function patchInfoPlist(filePath) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  let contents = fs.readFileSync(filePath, "utf8");
  const next = contents
    .replace(
      /<key>CFBundleShortVersionString<\/key>\s*<string>[^<]*<\/string>/g,
      "<key>CFBundleShortVersionString</key>\n\t<string>$(MARKETING_VERSION)</string>",
    )
    .replace(
      /<key>CFBundleVersion<\/key>\s*<string>[^<]*<\/string>/g,
      "<key>CFBundleVersion</key>\n\t<string>$(CURRENT_PROJECT_VERSION)</string>",
    );
  if (next === contents) {
    return false;
  }
  fs.writeFileSync(filePath, next);
  return true;
}

function main() {
  const { version, buildNumber, versionCode } = readExpoConfig();
  const targets = [
    path.join(mobileRoot, "ios/Fitfo.xcodeproj/project.pbxproj"),
    path.join(repoRoot, "ios/Fitfo.xcodeproj/project.pbxproj"),
  ];
  const gradleTargets = [
    path.join(mobileRoot, "android/app/build.gradle"),
    path.join(repoRoot, "android/app/build.gradle"),
  ];
  const plistTargets = [
    path.join(mobileRoot, "ios/Fitfo/Info.plist"),
    path.join(repoRoot, "ios/Fitfo/Info.plist"),
  ];

  let changed = 0;
  for (const pbx of targets) {
    if (patchPbxproj(pbx, version, buildNumber)) {
      console.log(`Updated ${path.relative(mobileRoot, pbx)}`);
      changed += 1;
    }
  }
  for (const gradle of gradleTargets) {
    if (patchAndroidGradle(gradle, version, versionCode)) {
      console.log(`Updated ${path.relative(mobileRoot, gradle)}`);
      changed += 1;
    }
  }
  for (const plist of plistTargets) {
    if (patchInfoPlist(plist)) {
      console.log(`Updated ${path.relative(mobileRoot, plist)}`);
      changed += 1;
    }
  }

  console.log(
    `Native version sync: ${version} (iOS build ${buildNumber}, Android ${versionCode})` +
      (changed ? "" : " — already up to date"),
  );
}

main();
