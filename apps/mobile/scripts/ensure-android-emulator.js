#!/usr/bin/env node
/**
 * Ensure an Android emulator is running before `expo run:android`.
 * Uses the first available AVD (Pixel_Fold_API_35 on this machine).
 */
const { spawnSync, spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const sdkRoot =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.HOME || "", "Library/Android/sdk");

const emulatorBin = path.join(sdkRoot, "emulator/emulator");
const adbBin = path.join(sdkRoot, "platform-tools/adb");

function run(cmd, args) {
  return spawnSync(cmd, args, { encoding: "utf8" });
}

function hasBootedDevice() {
  const result = run(adbBin, ["devices"]);
  return (result.stdout || "")
    .split("\n")
    .slice(1)
    .some((line) => line.trim().endsWith("\tdevice"));
}

function listAvds() {
  if (!fs.existsSync(emulatorBin)) {
    return [];
  }
  const result = run(emulatorBin, ["-list-avds"]);
  return (result.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function waitForDevice(maxSeconds = 120) {
  for (let i = 0; i < maxSeconds; i++) {
    if (hasBootedDevice()) {
      return true;
    }
    spawnSync("sleep", ["1"]);
  }
  return false;
}

if (!fs.existsSync(sdkRoot)) {
  console.error(
    "Android SDK not found. Install Android Studio and create an AVD (Device Manager).",
  );
  process.exit(1);
}

if (hasBootedDevice()) {
  process.exit(0);
}

const avds = listAvds();
if (avds.length === 0) {
  console.error(
    "No Android emulator (AVD) found. Open Android Studio → Device Manager → Create Virtual Device.",
  );
  process.exit(1);
}

const avd = process.env.FITFO_ANDROID_AVD || avds[0];
console.log(`Starting Android emulator: ${avd}`);

const child = spawn(emulatorBin, ["-avd", avd, "-no-snapshot-load"], {
  detached: true,
  stdio: "ignore",
});
child.unref();

if (!waitForDevice(180)) {
  console.error("Emulator started but did not become ready in time.");
  process.exit(1);
}

console.log("Android emulator is ready.");
