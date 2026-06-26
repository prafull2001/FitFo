const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const W = 1200;
const H = 630;

async function main() {
  const root = path.join(__dirname, "..");
  const outDir = path.join(root, "public/og");
  fs.mkdirSync(outDir, { recursive: true });

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1a0f0c"/>
      <stop offset="45%" stop-color="#0b0708"/>
      <stop offset="100%" stop-color="#050406"/>
    </linearGradient>
    <radialGradient id="glow" cx="72%" cy="42%" r="55%">
      <stop offset="0%" stop-color="rgba(255,106,44,0.38)"/>
      <stop offset="55%" stop-color="rgba(255,90,20,0.08)"/>
      <stop offset="100%" stop-color="rgba(255,90,20,0)"/>
    </radialGradient>
    <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#ff8a4c"/>
      <stop offset="100%" stop-color="#ff5a14"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect x="0" y="${H - 88}" width="${W}" height="88" fill="rgba(8,5,4,0.92)"/>
  <rect x="72" y="118" rx="999" ry="999" width="198" height="34" fill="rgba(255,106,44,0.14)" stroke="rgba(255,138,76,0.45)" stroke-width="1.5"/>
  <circle cx="92" cy="135" r="5" fill="#ff6a2c"/>
  <text x="108" y="140" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="2.2" fill="#ff8a4c">PRESALE NOW OPEN</text>
  <text x="72" y="228" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="54" font-weight="700" fill="#f7f6f5">Two coaches.</text>
  <text x="72" y="296" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="54" font-weight="700" fill="url(#accent)">One mission: you.</text>
  <text x="72" y="356" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="24" font-weight="500" fill="#d6d3d1">2:1 Coaching with Jacob &amp; Nuno</text>
  <text x="72" y="394" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="20" font-weight="500" fill="#a1a1aa">Custom plans · weekly accountability · $0 today</text>
  <text x="72" y="${H - 38}" font-family="system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="22" font-weight="700" fill="#f5f5f4">fitfo.app/coaching/jacob-and-nuno</text>
</svg>`;

  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  const composites = [];

  const logoPath = path.join(root, "public/vector-no-bg.png");
  if (fs.existsSync(logoPath)) {
    const logo = await sharp(logoPath).resize({ height: 56 }).png().toBuffer();
    composites.push({ input: logo, top: 44, left: 72 });
  }

  const jacobPath = path.join(root, "public/assets/team/jacob1.jpeg");
  const nunoPath = path.join(root, "public/assets/team/nuno1.jpeg");

  if (fs.existsSync(jacobPath)) {
    const jacob = await sharp(jacobPath)
      .resize({ width: 260, height: 340, fit: "cover", position: "top" })
      .png()
      .toBuffer();
    composites.push({ input: jacob, top: 150, left: W - 560 });
  }

  if (fs.existsSync(nunoPath)) {
    const nuno = await sharp(nunoPath)
      .resize({ width: 260, height: 340, fit: "cover", position: "top" })
      .png()
      .toBuffer();
    composites.push({ input: nuno, top: 150, left: W - 300 });
  }

  const outPath = path.join(outDir, "coaching-jacob-and-nuno.png");
  await sharp(base)
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toFile(outPath);

  console.log(`Wrote ${path.relative(root, outPath)} (+${composites.length} overlays)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
