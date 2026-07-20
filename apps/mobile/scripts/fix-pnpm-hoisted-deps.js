#!/usr/bin/env node
/**
 * pnpm (hoisted) leaves react-native/node_modules/@react-native/* empty while the
 * real packages live at the repo root. Metro resolves the nested paths and fails
 * SHA-1 hashing when those directories exist but contain no files.
 */
const fs = require("fs");
const path = require("path");

const mobileRoot = path.resolve(__dirname, "..");
const monorepoRoot = path.resolve(mobileRoot, "../..");
const monorepoNodeModules = path.join(monorepoRoot, "node_modules");
const reactNativeRoot = path.join(monorepoNodeModules, "react-native");
const nestedScopeRoot = path.join(reactNativeRoot, "node_modules", "@react-native");
const hoistedScopeRoot = path.join(monorepoNodeModules, "@react-native");

function ensureSymlink(linkPath, targetPath) {
  if (!fs.existsSync(targetPath)) {
    return false;
  }

  if (fs.existsSync(linkPath)) {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      const currentTarget = fs.readlinkSync(linkPath);
      if (path.resolve(path.dirname(linkPath), currentTarget) === targetPath) {
        return false;
      }
      fs.unlinkSync(linkPath);
    } else if (stat.isDirectory()) {
      const entries = fs.readdirSync(linkPath);
      if (entries.length > 0) {
        return false;
      }
      fs.rmdirSync(linkPath);
    } else {
      fs.unlinkSync(linkPath);
    }
  }

  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const relativeTarget = path.relative(path.dirname(linkPath), targetPath);
  fs.symlinkSync(relativeTarget, linkPath, "dir");
  return true;
}

function main() {
  if (!fs.existsSync(hoistedScopeRoot) || !fs.existsSync(reactNativeRoot)) {
    console.log("fix-pnpm-hoisted-deps: react-native hoisted deps not present, skipping");
    return;
  }

  let linked = 0;
  for (const packageName of fs.readdirSync(hoistedScopeRoot)) {
    const hoistedPackageDir = path.join(hoistedScopeRoot, packageName);
    if (!fs.statSync(hoistedPackageDir).isDirectory()) {
      continue;
    }
    const nestedLink = path.join(nestedScopeRoot, packageName);
    if (ensureSymlink(nestedLink, hoistedPackageDir)) {
      linked += 1;
    }
  }

  console.log(
    linked > 0
      ? `fix-pnpm-hoisted-deps: linked ${linked} @react-native package(s) under react-native/node_modules`
      : "fix-pnpm-hoisted-deps: nested @react-native links already OK",
  );
}

main();
