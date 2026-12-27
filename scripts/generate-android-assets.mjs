import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const res = path.resolve("android/app/src/main/res");
const iconSource = path.resolve("public/icons/icon-512.png");
const iconData = (await readFile(iconSource)).toString("base64");

const densities = {
  mdpi: 1,
  hdpi: 1.5,
  xhdpi: 2,
  xxhdpi: 3,
  xxxhdpi: 4,
};

const launcherSvg = (size) => {
  const circle = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/>
    </svg>`;
  return circle;
};

/* Legacy launcher icons (and the round variants are masked below). */
for (const [density, scale] of Object.entries(densities)) {
  const size = Math.round(48 * scale);
  const dir = path.join(res, `mipmap-${density}`);
  await sharp(iconSource).resize(size, size).png().toFile(path.join(dir, "ic_launcher.png"));
  await sharp(iconSource)
    .resize(size, size)
    .composite([{ input: Buffer.from(launcherSvg(size)), blend: "dest-in" }])
    .png()
    .toFile(path.join(dir, "ic_launcher_round.png"));
}

/* Adaptive-icon foreground: a dark bolt on the amber adaptive background. */
const boltSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">
  <path d="M61 25 34 58h20l-7 25 30-35H55Z" fill="#1A1105"/>
</svg>`;

for (const [density, scale] of Object.entries(densities)) {
  const size = Math.round(108 * scale);
  await sharp(Buffer.from(boltSvg))
    .resize(size, size)
    .png()
    .toFile(path.join(res, `mipmap-${density}`, "ic_launcher_foreground.png"));
}

/* Splash screens: dark canvas, brand icon, wordmark and tagline. */
function splashSvg(width, height) {
  const min = Math.min(width, height);
  const icon = Math.round(min * 0.34);
  const gap = Math.round(min * 0.06);
  const titleSize = Math.round(min * 0.075);
  const subSize = Math.max(8, Math.round(min * 0.026));
  const total = icon + gap + titleSize + subSize * 2.4;
  const top = Math.max(0, Math.round((height - total) / 2));
  const titleY = top + icon + gap + titleSize * 0.86;
  const subY = titleY + subSize * 1.8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <radialGradient id="glow" cx="50%" cy="38%" r="62%">
        <stop offset="0" stop-color="#ffc24b" stop-opacity="0.12"/>
        <stop offset="0.6" stop-color="#ff8b3d" stop-opacity="0.04"/>
        <stop offset="1" stop-color="#080b11" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="#080b11"/>
    <rect width="${width}" height="${height}" fill="url(#glow)"/>
    <image href="data:image/png;base64,${iconData}" x="${Math.round((width - icon) / 2)}" y="${top}" width="${icon}" height="${icon}"/>
    <text x="${width / 2}" y="${titleY}" text-anchor="middle" font-family="DejaVu Sans, Noto Sans, Arial, sans-serif" font-size="${titleSize}" font-weight="800" letter-spacing="-1" fill="#f7f4ed">FlashTok</text>
    <text x="${width / 2}" y="${subY}" text-anchor="middle" font-family="DejaVu Sans, Noto Sans, Arial, sans-serif" font-size="${subSize}" font-weight="600" letter-spacing="${Math.max(1, Math.round(subSize * 0.16))}" fill="#ffc24b">ACTIVE RECALL · LOCAL FIRST</text>
  </svg>`;
}

const splashTargets = [
  ["drawable-port-mdpi", 320, 480],
  ["drawable-port-hdpi", 480, 800],
  ["drawable-port-xhdpi", 720, 1280],
  ["drawable-port-xxhdpi", 960, 1600],
  ["drawable-port-xxxhdpi", 1280, 1920],
  ["drawable-land-mdpi", 480, 320],
  ["drawable-land-hdpi", 800, 480],
  ["drawable-land-xhdpi", 1280, 720],
  ["drawable-land-xxhdpi", 1600, 960],
  ["drawable-land-xxxhdpi", 1920, 1280],
  ["drawable", 480, 320],
];

for (const [dir, width, height] of splashTargets) {
  await sharp(Buffer.from(splashSvg(width, height)))
    .png()
    .toFile(path.join(res, dir, "splash.png"));
}

console.log("Generated launcher icons and splash screens.");
