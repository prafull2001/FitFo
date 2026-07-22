#!/usr/bin/env node
/**
 * Local iOS runner — always targets the phone app scheme. Without this, Expo
 * CLI can pick FitFoWatchApp first (same product type as FitFo) and fail when
 * pairing an iPhone simulator with a watch-only scheme.
 */
const path = require("path");
const { spawnSync } = require("child_process");

function ensureAppleWatchProject() {
  const scriptPath = path.join(__dirname, "setup-apple-watch.js");
  delete require.cache[require.resolve(scriptPath)];
  require(scriptPath)();
}

ensureAppleWatchProject();

const args = process.argv.slice(2);
const hasScheme = args.some(
  (arg, index) => arg === "--scheme" || arg.startsWith("--scheme=") || (index > 0 && args[index - 1] === "--scheme"),
);

if (!hasScheme) {
  args.unshift("--scheme", "FitFo");
}

const result = spawnSync("npx", ["expo", "run:ios", ...args], {
  stdio: "inherit",
  shell: true,
  env: process.env,
});

process.exit(result.status ?? 1);
