#!/usr/bin/env node
/**
 * Always run Expo Android from apps/mobile — not apps/mobile/android.
 * `npx expo run:android` from the android/ folder fails because there is no
 * package.json there.
 */
const path = require("path");
const { spawnSync } = require("child_process");

const mobileRoot = path.resolve(__dirname, "..");
const args = process.argv.slice(2);

const sdkRoot =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.HOME || "", "Library/Android/sdk");

const ensure = spawnSync("node", [path.join(__dirname, "ensure-android-emulator.js")], {
  stdio: "inherit",
  env: {
    ...process.env,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    PATH: `${path.join(sdkRoot, "emulator")}:${path.join(sdkRoot, "platform-tools")}:${process.env.PATH || ""}`,
  },
});
if (ensure.status !== 0) {
  process.exit(ensure.status ?? 1);
}

const result = spawnSync("npx", ["expo", "run:android", ...args], {
  cwd: mobileRoot,
  stdio: "inherit",
  shell: true,
  env: {
    ...process.env,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    PATH: `${path.join(sdkRoot, "emulator")}:${path.join(sdkRoot, "platform-tools")}:${process.env.PATH || ""}`,
    NODE_ENV: process.env.NODE_ENV || "development",
  },
});

process.exit(result.status ?? 1);
