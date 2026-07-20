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

const result = spawnSync("npx", ["expo", "run:android", ...args], {
  cwd: mobileRoot,
  stdio: "inherit",
  shell: true,
  env: {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || "development",
  },
});

process.exit(result.status ?? 1);
