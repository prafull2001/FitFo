const { withInfoPlist, withAndroidManifest } = require("@expo/config-plugins");

function ensureInstagramQueries(manifest) {
  if (!manifest.queries) {
    manifest.queries = [];
  }

  const queries = manifest.queries;
  const hasInstagramPackage = queries.some((entry) => {
    const packages = entry.package || [];
    return packages.some(
      (pkg) => pkg.$?.["android:name"] === "com.instagram.android",
    );
  });

  if (!hasInstagramPackage) {
    queries.push({
      package: [{ $: { "android:name": "com.instagram.android" } }],
    });
  }

  return manifest;
}

function withInstagramStoriesShare(config) {
  const next = withInfoPlist(config, (cfg) => {
    const schemes = new Set(cfg.modResults.LSApplicationQueriesSchemes || []);
    schemes.add("instagram");
    schemes.add("instagram-stories");
    cfg.modResults.LSApplicationQueriesSchemes = Array.from(schemes);
    return cfg;
  });

  return withAndroidManifest(next, (cfg) => {
    cfg.modResults.manifest = ensureInstagramQueries(cfg.modResults.manifest);
    return cfg;
  });
}

module.exports = withInstagramStoriesShare;
