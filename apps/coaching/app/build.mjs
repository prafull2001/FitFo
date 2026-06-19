#!/usr/bin/env node
/**
 * R28 build (revised in R29b): precompile the inline JSX in index.html.
 *
 * What this fixes vs the previous in-browser Babel Standalone path:
 *   The SPA used to run <script type="text/babel"> through Babel Standalone
 *   in the browser. Any parse error (e.g. R23's duplicate function
 *   declaration) left the page stuck on "Loading…" with no console open
 *   and no way for the user to know. Precompiling at deploy time catches
 *   the same class of bug, Vercel build fails loudly instead of shipping
 *   a silently broken bundle.
 *
 * R29b changes vs first cut:
 *   - Sourcemap is EXTERNAL, not inline. The previous inline base64 source
 *     map exposed every comment in the SPA (panel critiques, R-numbers,
 *     internal context) to any visitor with DevTools. (Devon P0 + Priya P1.)
 *     External .map is fetched only when DevTools opens, so regular users
 *     pay no extra wire bytes either.
 *   - JSX extraction now uses an explicit HTML-comment sentinel pair
 *     instead of a fragile regex over the raw <script> tag. The old non-
 *     greedy regex would silently truncate on any string literal containing
 *     "</script", adding that string to the codebase would have shipped a
 *     half-app with no warning. (Priya P0.)
 *   - Output is content-hashed (app.[hash].js) and the rewritten HTML
 *     references the hashed filename. Vercel can now cache /app.[hash].js
 *     forever without serving stale JS on a new deploy. (Priya P1.)
 *   - Bundle is minified. Identifiers stay readable for the sourcemap to
 *     resolve, but whitespace + dead code shrinks 1.5 MB → ~300 KB. Cold
 *     load on mid-tier mobile drops to ~1.5s. (Priya P2.)
 *   - Copies manifest.webmanifest + icon-badge.png that the old script
 *     missed via wrong filename. (Priya P1.)
 *   - Fails the build if dist/app.[hash].js comes out empty. (Mike's nit.)
 *
 * Sentinel contract in app/index.html:
 *   The inline JSX block must be wrapped in HTML comments:
 *     <!-- BEGIN_JSX -->
 *     <script type="text/babel" data-presets="react">
 *       ...JSX...
 *     </script>
 *     <!-- END_JSX -->
 *   This lets us reliably extract the body without regex-over-tag pitfalls.
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT  = __dirname;
const DIST  = path.join(ROOT, 'dist');

// ---------- Read source ----------
const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');

// Extract the JSX block via explicit sentinels (R29b fix).
const sentinelRe = /<!--\s*BEGIN_JSX\s*-->([\s\S]*?)<!--\s*END_JSX\s*-->/;
const sm = sentinelRe.exec(html);
if (!sm) {
  console.error('build.mjs: could not find <!-- BEGIN_JSX --> ... <!-- END_JSX --> sentinels in index.html.');
  console.error('Wrap the <script type="text/babel"> block in these HTML comments before building.');
  process.exit(1);
}
const block = sm[1];

// Inside the sentinel block, extract the <script>...</script> body.
const scriptRe = /<script\s+type="text\/babel"[^>]*>([\s\S]*?)<\/script>/;
const sm2 = scriptRe.exec(block);
if (!sm2) {
  console.error('build.mjs: found sentinels but no <script type="text/babel"> inside them.');
  process.exit(1);
}
const jsxBody = sm2[1];

// ---------- Compile the JSX ----------
// React + ReactDOM are loaded as UMD globals by the remaining CDN script
// tags. esbuild compiles JSX → React.createElement; we don't bundle.
// We write the extracted JSX to a temp file so esbuild can resolve the
// external sourcemap path; stdin mode doesn't support sourcemap=external.
await fs.mkdir(DIST, { recursive: true });
const TMP_JSX = path.join(DIST, '_app.jsx');
const TMP_JS  = path.join(DIST, '_app.js');
await fs.writeFile(TMP_JSX, jsxBody);

await build({
  entryPoints: [TMP_JSX],
  outfile: TMP_JS,
  bundle: false,
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  target: ['es2020'],
  format: 'iife',
  // R29b: minify true (shrinks 1.5 MB → ~300 KB), keep identifiers readable
  // so the external sourcemap can still produce useful stack traces in prod.
  minify: true,
  keepNames: true,
  sourcemap: 'external',
  logLevel: 'warning',
});

const jsText  = await fs.readFile(TMP_JS, 'utf8');
const mapText = await fs.readFile(TMP_JS + '.map', 'utf8').catch(() => null);
if (!jsText || !jsText.length) {
  console.error('build.mjs: esbuild produced no JS output. Something is very wrong.');
  process.exit(2);
}
// Reshape so the rest of the script works with the same vars as before.
const jsFile = { text: jsText };
const mapFile = mapText ? { text: mapText } : null;

// Content-hash for cache busting (R29b). 8 hex chars is plenty; collisions
// would need an attacker to find a SHA-256 collision in their own JS, which
// is not how cache invalidation works.
const hash = createHash('sha256').update(jsFile.text).digest('hex').slice(0, 8);
const jsName  = `app.${hash}.js`;
const mapName = `app.${hash}.js.map`;

// Rewrite the sourceMappingURL inside the JS to point at the hashed map.
let jsOut = jsFile.text;
jsOut = jsOut.replace(/\/\/# sourceMappingURL=.*$/m, `//# sourceMappingURL=${mapName}`);
if (!/sourceMappingURL=/.test(jsOut)) {
  jsOut += `\n//# sourceMappingURL=${mapName}\n`;
}

await fs.writeFile(path.join(DIST, jsName), jsOut);
console.log(`✅ Wrote dist/${jsName} (${(jsOut.length / 1024).toFixed(1)} KB)`);
if (mapFile) {
  await fs.writeFile(path.join(DIST, mapName), mapFile.text);
  console.log(`✅ Wrote dist/${mapName} (${(mapFile.text.length / 1024).toFixed(1)} KB, external)`);
}

// ---------- Rewrite HTML ----------
let html2 = html;
// Strip the Babel Standalone CDN <script> tag.
html2 = html2.replace(
  /<script\s+src="https:\/\/unpkg\.com\/@babel\/standalone[^"]*"[^>]*><\/script>\s*/,
  ''
);
// Replace the whole sentinel block with a reference to the hashed bundle.
// Also embeds window.__BUILD_HASH__ so the running app can compare against
// /version.json to detect a new deploy and prompt the user to reload (PWA
// installs cache the app shell aggressively, without this the user has to
// nuke and reinstall to see updates).
html2 = html2.replace(
  sentinelRe,
  `<script>window.__BUILD_HASH__="${hash}";</script>\n<script src="/${jsName}" defer></script>`
);

await fs.writeFile(path.join(DIST, 'index.html'), html2);
console.log(`✅ Wrote dist/index.html (references /${jsName})`);

// /version.json, a small file the running SPA can poll cheaply. Vercel won't
// cache it as immutable (no fingerprint), so each request hits a fresh value.
const versionJson = JSON.stringify({ hash, built_at: new Date().toISOString() });
await fs.writeFile(path.join(DIST, 'version.json'), versionJson);
console.log(`✅ Wrote dist/version.json (hash=${hash})`);

// ---------- Copy static assets ----------
// Correct filenames after Priya P1 catch.
for (const file of ['sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-badge.png', 'apple-touch-icon.png']) {
  try {
    await fs.copyFile(path.join(ROOT, file), path.join(DIST, file));
    console.log(`✅ Copied ${file}`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    console.warn(`⚠ ${file} not found, skipping`);
  }
}

// Clean up temp files that esbuild wrote.
await fs.unlink(TMP_JSX).catch(() => {});
await fs.unlink(TMP_JS).catch(() => {});
await fs.unlink(TMP_JS + '.map').catch(() => {});

console.log('\nBuild complete. Deploy `dist/` as the static output.');
