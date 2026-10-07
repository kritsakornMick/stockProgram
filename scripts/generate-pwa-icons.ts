import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import sharp from "sharp";

// Generates the PWA icons in public/icons from the brand mark (public/brand/mark.svg):
//  * icon-192.png and icon-512.png: the mark centred on the page background colour;
//  * icon-maskable-512.png: the same with extra margin, because Android crops a maskable icon to a
//    circle or rounded square (the mark must stay inside the central 80%).
// Background colour: --background in docs/DESIGN.md. Usage: npx tsx scripts/generate-pwa-icons.ts

const BACKGROUND = "#F1EFE8";
const OUT = path.resolve("public", "icons");
const mark = readFileSync(path.resolve("public", "brand", "mark.svg"));

async function icon(size: number, markShare: number, file: string) {
  const markWidth = Math.round(size * markShare);
  const markPng = await sharp(mark, { density: 600 })
    .resize({ width: markWidth })
    .png()
    .toBuffer();
  await sharp({
    create: { width: size, height: size, channels: 4, background: BACKGROUND },
  })
    .composite([{ input: markPng, gravity: "center" }])
    .png()
    .toFile(path.join(OUT, file));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  await icon(192, 0.66, "icon-192.png");
  await icon(512, 0.66, "icon-512.png");
  await icon(512, 0.5, "icon-maskable-512.png");
  console.log("PWA icons written to public/icons");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
