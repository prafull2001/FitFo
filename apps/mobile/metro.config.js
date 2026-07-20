const fs = require("fs");
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, "../..");
const monorepoNodeModules = path.resolve(monorepoRoot, "node_modules");

const config = getDefaultConfig(projectRoot);

// pnpm hoists dependencies to the repo root — keep Metro scoped to the app.
config.watchFolders = [monorepoRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  monorepoNodeModules,
];
config.resolver.disableHierarchicalLookup = true;

// pnpm hoisted installs can leave empty react-native/node_modules/@react-native/*
// directories. Metro then resolves @react-native/* there and fails SHA-1 hashing
// because the packages live at the repo root instead.
function mapHoistedScopePackages(scopeName) {
  const scopeDir = path.join(monorepoNodeModules, scopeName);
  if (!fs.existsSync(scopeDir)) {
    return {};
  }

  const mapped = {};
  for (const name of fs.readdirSync(scopeDir)) {
    const packageDir = path.join(scopeDir, name);
    if (!fs.statSync(packageDir).isDirectory()) {
      continue;
    }
    mapped[`${scopeName}/${name}`] = packageDir;
  }
  return mapped;
}

config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  ...mapHoistedScopePackages("@react-native"),
};

module.exports = config;
