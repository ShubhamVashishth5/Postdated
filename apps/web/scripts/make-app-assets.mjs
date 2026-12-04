// Renders the source images @capacitor/assets turns into Android icons and splash screens.
// Run: npm run assets -w @postdated/web
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const PAPER = "#f7f4ee";
const INK_DARK = "#161514";
const RED = "#b4321f";
const RED_ON_DARK = "#e06b55";
const out = fileURLToPath(new URL("../assets/", import.meta.url));

/** The envelope mark, centred on a square canvas, `scale` of its width. */
function envelope(size, scale, color, background) {
  const w = size * scale;
  const h = w * 0.68;
  const x = (size - w) / 2;
  const y = (size - h) / 2;
  const stroke = w * 0.075;
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : "";
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  ${bg}
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w * 0.09}" fill="none" stroke="${color}" stroke-width="${stroke}"/>
  <path d="M${x + stroke * 0.9} ${y + stroke * 1.1} L${size / 2} ${y + h * 0.56} L${x + w - stroke * 0.9} ${y + stroke * 1.1}"
        fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round"/>
</svg>`);
}

await mkdir(out, { recursive: true });
const render = (svg, name) => sharp(svg).png().toFile(out + name);

await Promise.all([
  // Adaptive icon: the foreground must sit inside the central safe zone (~61% of the canvas).
  render(envelope(1024, 0.5, RED), "icon-foreground.png"),
  render(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${PAPER}"/></svg>`), "icon-background.png"),
  render(envelope(1024, 0.6, RED, PAPER), "icon-only.png"),
  render(envelope(2732, 0.16, RED, PAPER), "splash.png"),
  render(envelope(2732, 0.16, RED_ON_DARK, INK_DARK), "splash-dark.png"),
]);
console.log("wrote", out);
