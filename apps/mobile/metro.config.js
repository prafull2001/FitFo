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

const hoistedReactNativePackages = mapHoistedScopePackages("@react-native");
const brokenNestedPrefix = path.join(
  monorepoNodeModules,
  "react-native",
  "node_modules",
  "@react-native",
);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith("@react-native/")) {
    const segments = moduleName.split("/");
    const packageName = `${segments[0]}/${segments[1]}`;
    const packageDir = hoistedReactNativePackages[packageName];
    if (packageDir) {
      const subpath = segments.slice(2).join("/");
      const candidates = subpath
        ? [path.join(packageDir, subpath)]
        : [
            path.join(packageDir, "index.js"),
            path.join(packageDir, "index.ts"),
            path.join(packageDir, "index.tsx"),
          ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return { type: "sourceFile", filePath: candidate };
        }
      }
    }
  }

  const resolution = context.resolveRequest(context, moduleName, platform);
  const filePath = resolution?.filePath;
  if (
    typeof filePath === "string" &&
    filePath.includes(brokenNestedPrefix) &&
    !fs.existsSync(filePath)
  ) {
    const relative = path.relative(brokenNestedPrefix, filePath);
    const fixed = path.join(monorepoNodeModules, "@react-native", relative);
    if (fs.existsSync(fixed)) {
      return { ...resolution, filePath: fixed };
    }
  }

  return resolution;
};

module.exports = config;
