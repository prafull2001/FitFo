#!/usr/bin/env node
/**
 * Local iOS runner — always targets the phone app scheme. Without this, Expo
 * CLI can pick FitFoWatchApp first (same product type as FitFo) and fail when
 * pairing an iPhone simulator with a watch-only scheme.
 *
 * Starts Metro before the native build so a simulator relaunch during a long
 * compile does not hit "No script URL provided".
 */
const { execSync, spawn, spawnSync } = require("child_process");
const http = require("http");
const path = require("path");

const MOBILE_DIR = path.join(__dirname, "..");
const DEFAULT_METRO_PORT = 8081;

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
  const child = spawn(
    "npx",
    ["expo", "start", "--dev-client", "--port", String(port)],
    {
      cwd: MOBILE_DIR,
      detached: true,
      stdio: "ignore",
      shell: true,
      env: process.env,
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
    process.exit(1);
  }
}

async function main() {
  ensureAppleWatchProject();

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
    args.unshift("--scheme", "FitFo");
  }

  const hasNoBundler = args.includes("--no-bundler");
  if (!hasNoBundler) {
    args.push("--no-bundler");
  }

  const result = spawnSync("npx", ["expo", "run:ios", ...args], {
    stdio: "inherit",
    shell: true,
    env: process.env,
    cwd: MOBILE_DIR,
  });

  process.exit(result.status ?? 1);
}

main().catch((err) => {
  console.error("[run-ios]", err instanceof Error ? err.message : err);
  process.exit(1);
});
