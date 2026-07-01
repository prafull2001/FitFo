const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const W = 1200;
const H = 630;

async function writeSquareIcon(sourcePath, outPath, size) {
  await sharp(sourcePath)
    .resize(size, size, { fit: "cover", position: "centre" })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

/** Full FitFo wordmark on solid black — readable in Google search thumbnails. */
async function writeBrandSquare(wordmarkPath, outPath, size) {
  const logoHeight = Math.round(size * 0.55);
  const logo = await sharp(wordmarkPath)
    .resize({ height: logoHeight, withoutEnlargement: false })
    .png()
    .toBuffer();
  const meta = await sharp(logo).metadata();
  const left = Math.max(0, Math.round((size - (meta.width || 0)) / 2));
  const top = Math.max(0, Math.round((size - (meta.height || 0)) / 2));

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 1 },
    },
  })
    .composite([{ input: logo, top, left }])
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

async function main() {
  const root = path.join(__dirname, "..");
  const publicDir = path.join(root, "public");

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="8%" y1="0%" x2="92%" y2="100%">
      <stop offset="0%" stop-color="#d4c0c0"/>
      <stop offset="28%" stop-color="#f28c5f"/>
      <stop offset="55%" stop-color="#8b3328"/>
      <stop offset="100%" stop-color="#0f0c1d"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <text x="72" y="222" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="42" font-weight="700" fill="#ffffff">Turn TikTok &amp; Instagram</text>
  <text x="72" y="284" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="42" font-weight="700" fill="#ffdcc4">workouts into real training</text>
  <text x="72" y="352" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="22" font-weight="500" fill="rgba(255,255,255,0.9)">FitFo: share a Reel, train the plan</text>
</svg>`;

  const base = await sharp(Buffer.from(svg)).png().toBuffer();

  const wordmarkPath = path.join(publicDir, "fitfo-logo.png");
  const wordmarkFallbackPath = path.join(publicDir, "vector-no-bg.png");
  const iconPath = path.join(publicDir, "Fitfo-VectorTrace-512.png");
  const phonePath = path.join(publicDir, "assets/IMG_4970.PNG");
  const composites = [];

  if (fs.existsSync(wordmarkPath)) {
    const logo = await sharp(wordmarkPath).resize({ height: 84 }).png().toBuffer();
    composites.push({ input: logo, top: 48, left: 72 });
  } else if (fs.existsSync(wordmarkFallbackPath)) {
    const logo = await sharp(wordmarkFallbackPath).resize({ height: 84 }).png().toBuffer();
    composites.push({ input: logo, top: 48, left: 72 });
  }

  if (fs.existsSync(phonePath)) {
    const phone = await sharp(phonePath)
      .resize({ height: 490, width: 238, fit: "cover", position: "top" })
      .png()
      .toBuffer();
    composites.push({ input: phone, top: 72, left: W - 278 });
  }

  await sharp(base)
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, "og-image.png"));

  const brandSource = fs.existsSync(wordmarkPath) ? wordmarkPath : wordmarkFallbackPath;
  if (fs.existsSync(brandSource)) {
    await writeBrandSquare(brandSource, path.join(publicDir, "brand-square.png"), 512);
    await writeBrandSquare(brandSource, path.join(publicDir, "apple-touch-icon.png"), 180);
    await writeBrandSquare(brandSource, path.join(publicDir, "icon-192.png"), 192);
    console.log("Wrote brand-square.png, apple-touch-icon.png, icon-192.png (FitFo wordmark on black)");
  }

  if (fs.existsSync(iconPath)) {
    await writeSquareIcon(iconPath, path.join(publicDir, "favicon-16x16.png"), 16);
    await writeSquareIcon(iconPath, path.join(publicDir, "favicon-32x32.png"), 32);
    await writeSquareIcon(iconPath, path.join(publicDir, "favicon-48x48.png"), 48);
    console.log("Wrote favicon-16x16.png, favicon-32x32.png, favicon-48x48.png");
  }

  console.log("Wrote public/og-image.png", composites.length ? `(+${composites.length} overlays)` : "");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
