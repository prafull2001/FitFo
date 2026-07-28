#!/usr/bin/env node
/**
 * Local iOS runner — always targets the phone app scheme. Without this, Expo
 * CLI can pick FitFoWatchApp first (same product type as FitFo) and fail when
 * pairing an iPhone simulator with a watch-only scheme.
 *
 * Starts Metro before the native build so a simulator relaunch during a long
 * compile does not hit "No script URL provided".
 */
const fs = require("fs");
const { execSync, spawn, spawnSync } = require("child_process");
const http = require("http");
const path = require("path");

const {
  preparePhoneSimulatorWithoutWatch,
  watchSimulatorRuntimeInstalled,
} = require("./ios-phone-simulator");

const MOBILE_DIR = path.join(__dirname, "..");
const DEFAULT_METRO_PORT = 8081;

function runnerEnv() {
  return {
    ...process.env,
    LANG: process.env.LANG || "en_US.UTF-8",
    LC_ALL: process.env.LC_ALL || "en_US.UTF-8",
  };
}

function ensureAppleWatchProject() {
  const scriptPath = path.join(__dirname, "setup-apple-watch.js");
  delete require.cache[require.resolve(scriptPath)];
  require(scriptPath)();
}

function parseMetroPort(args) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-p" || arg === "--port") {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    if (arg.startsWith("--port=")) {
      const parsed = Number(arg.slice("--port=".length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return DEFAULT_METRO_PORT;
}

function isMetroRunning(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/status`, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve(body.includes("packager-status:running")));
    });
    req.on("error", () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function sleep(ms) {
  execSync(`sleep ${Math.max(0, ms) / 1000}`);
}

async function waitForMetro(port, timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isMetroRunning(port)) return true;
    sleep(500);
  }
  return false;
}

function startMetroDetached(port) {
  const logDir = path.join(MOBILE_DIR, ".expo");
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, "metro-run-ios.log");
  const logFd = fs.openSync(logPath, "a");
  const child = spawn(
    "pnpm",
    ["exec", "expo", "start", "--dev-client", "--port", String(port)],
    {
      cwd: MOBILE_DIR,
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: runnerEnv(),
    },
  );
  child.unref();
}

async function ensureMetroRunning(port) {
  if (await isMetroRunning(port)) return;
  console.log(`[run-ios] Starting Metro on http://localhost:${port} …`);
  startMetroDetached(port);
  const ready = await waitForMetro(port);
  if (!ready) {
    console.error(
      `[run-ios] Metro did not become ready on port ${port}. Check for port conflicts, then retry.`,
    );
    console.error(
      `[run-ios] From repo root run \`pnpm install\`, then \`pnpm mobile:start\` in another terminal. Metro log: ${path.join(MOBILE_DIR, ".expo", "metro-run-ios.log")}`,
    );
    process.exit(1);
  }
}

async function main() {
  if (watchSimulatorRuntimeInstalled()) {
    ensureAppleWatchProject();
  } else {
    preparePhoneSimulatorWithoutWatch();
  }

  const args = process.argv.slice(2);
  const metroPort = parseMetroPort(args);
  await ensureMetroRunning(metroPort);

  const hasScheme = args.some(
    (arg, index) =>
      arg === "--scheme" ||
      arg.startsWith("--scheme=") ||
      (index > 0 && args[index - 1] === "--scheme"),
  );
  if (!hasScheme) {
    // apps/mobile/ios scheme is "FitFo" (not repo-root "Fitfo").
    args.unshift("--scheme", "FitFo");
  }

  const hasNoBundler = args.includes("--no-bundler");
  if (!hasNoBundler) {
    args.push("--no-bundler");
  }

  const result = spawnSync("pnpm", ["exec", "expo", "run:ios", ...args], {
    stdio: "inherit",
    env: runnerEnv(),
    cwd: MOBILE_DIR,
  });

  process.exit(result.status ?? 1);
}

main().catch((err) => {
  console.error("[run-ios]", err instanceof Error ? err.message : err);
  process.exit(1);
});
