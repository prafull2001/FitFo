#!/usr/bin/env node
/**
 * Signed Play release AAB from apps/mobile/android with NODE_ENV set and the
 * bundle copied to ~/fitfo-builds/app-release-v{versionCode}.aab.
 *
 * Optional signing env vars (or apps/mobile/keystore.properties):
 *   FITFO_UPLOAD_STORE_PASSWORD, FITFO_UPLOAD_KEY_ALIAS, FITFO_UPLOAD_KEY_PASSWORD
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const mobileRoot = path.resolve(__dirname, "..");
const androidDir = path.join(mobileRoot, "android");
const gradlew = path.join(androidDir, process.platform === "win32" ? "gradlew.bat" : "gradlew");

if (!fs.existsSync(gradlew)) {
  console.error("Missing android project. Run `npx expo prebuild` from apps/mobile first.");
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_ENV: "production",
};

const result = spawnSync(gradlew, ["bundleRelease"], {
  cwd: androidDir,
  stdio: "inherit",
  env,
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const gradlePath = path.join(androidDir, "app", "build.gradle");
const gradleText = fs.readFileSync(gradlePath, "utf8");
const match = gradleText.match(/versionCode\s+(\d+)/);
const versionCode = match ? match[1] : "unknown";
const aabSrc = path.join(
  androidDir,
  "app",
  "build",
  "outputs",
  "bundle",
  "release",
  "app-release.aab",
);

if (!fs.existsSync(aabSrc)) {
  console.error(`Expected AAB at ${aabSrc}`);
  process.exit(1);
}

const outDir = path.join(process.env.HOME || "", "fitfo-builds");
fs.mkdirSync(outDir, { recursive: true });
const aabDest = path.join(outDir, `app-release-v${versionCode}.aab`);
fs.copyFileSync(aabSrc, aabDest);
console.log(`✅ Saved to ${aabDest}`);
