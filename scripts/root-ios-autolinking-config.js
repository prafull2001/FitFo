#!/usr/bin/env node
/**
 * Autolinking config for the repo-root `ios/` Xcode project.
 * Uses the mobile app's dependency graph but keeps native paths rooted in this monorepo.
 */
const { execSync } = require("child_process");
const path = require("path");

const repoRoot = path.join(__dirname, "..");
const mobileRoot = path.join(repoRoot, "apps/mobile");

const raw = execSync(
  [
    "node",
    "--no-warnings",
    "--eval",
    "require('expo/bin/autolinking')",
    "expo-modules-autolinking",
    "react-native-config",
    "--json",
    "--platform",
    "ios",
    "--project-root",
    mobileRoot,
  ]
    .map((part) => JSON.stringify(part))
    .join(" "),
  { encoding: "utf8", cwd: repoRoot },
);

const config = JSON.parse(raw);
config.root = repoRoot;
config.project = config.project || {};
config.project.ios = {
  ...(config.project.ios || {}),
  sourceDir: path.join(repoRoot, "ios"),
};
process.stdout.write(JSON.stringify(config));
