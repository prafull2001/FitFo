#!/usr/bin/env node
/**
 * Lets `pnpm ios` run on the iPhone simulator when no watchOS runtime is installed.
 * Xcode refuses to run schemes that embed a Watch app unless a watchOS simulator exists.
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const MOBILE_DIR = path.resolve(__dirname, "..");

function resolveExistingPath(...candidates) {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveIosDir() {
  const mobileIos = path.join(MOBILE_DIR, "ios");
  const rootIos = path.resolve(MOBILE_DIR, "..", "..", "ios");
  const cwd = process.cwd();
  const candidates =
    cwd === MOBILE_DIR || cwd.startsWith(`${MOBILE_DIR}${path.sep}`)
      ? [mobileIos, rootIos]
      : [rootIos, mobileIos];
  for (const candidate of candidates) {
    if (
      fs.existsSync(path.join(candidate, "FitFo.xcodeproj", "project.pbxproj")) ||
      fs.existsSync(path.join(candidate, "Fitfo.xcodeproj", "project.pbxproj"))
    ) {
      return candidate;
    }
  }
  return mobileIos;
}

function resolveProjectPath(iosDir) {
  return resolveExistingPath(
    path.join(iosDir, "FitFo.xcodeproj", "project.pbxproj"),
    path.join(iosDir, "Fitfo.xcodeproj", "project.pbxproj"),
  );
}

function watchSimulatorRuntimeInstalled() {
  try {
    const out = execSync("xcrun simctl list runtimes", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return /watchOS/i.test(out);
  } catch {
    return false;
  }
}

/** Remove Watch embed + target dependency from the phone app (idempotent). */
function detachEmbeddedWatchForPhoneSimulator(iosDir = resolveIosDir()) {
  const projectPath = resolveProjectPath(iosDir);
  if (!projectPath) {
    throw new Error(`Could not find Xcode project under ${iosDir}`);
  }
  let source = fs.readFileSync(projectPath, "utf8");
  const embedPhaseLine =
    /\t\t\t\t7E0C764971F84D788D831ADA \/\* Embed Watch Content \*\/,\n/;
  const watchDependencyBlock =
    /\t\t\tdependencies = \(\n\t\t\t\t47122A67765040F99FA63E81 \/\* PBXTargetDependency \*\/,\n\t\t\t\);\n(\t\t\tname = Fitfo;)/;

  if (!embedPhaseLine.test(source) && !watchDependencyBlock.test(source)) {
    return false;
  }

  source = source.replace(embedPhaseLine, "");
  source = source.replace(
    watchDependencyBlock,
    "\t\t\tdependencies = (\n\t\t\t);\n$1",
  );
  fs.writeFileSync(projectPath, source);
  return true;
}

function preparePhoneSimulatorWithoutWatch() {
  if (watchSimulatorRuntimeInstalled()) return false;
  const changed = detachEmbeddedWatchForPhoneSimulator();
  console.log(
    "[run-ios] No watchOS simulator runtime — using iPhone-only build for local dev.",
  );
  if (changed) {
    console.log(
      "[run-ios] Install watchOS in Xcode → Settings → Platforms to embed the Watch app again.",
    );
  }
  return true;
}

module.exports = {
  detachEmbeddedWatchForPhoneSimulator,
  preparePhoneSimulatorWithoutWatch,
  resolveIosDir,
  watchSimulatorRuntimeInstalled,
};
