// Renders the app icon SVG to PNGs with the preinstalled Chromium (Playwright).
// Usage: node scripts/gen-icons.mjs
import fs from "node:fs";
import { chromium } from "playwright";

const orb = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#0c1f19"/><stop offset="1" stop-color="#030504"/></radialGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0.45" stop-color="#10d68c" stop-opacity="0.55"/><stop offset="1" stop-color="#10d68c" stop-opacity="0"/></radialGradient>
    <radialGradient id="orb" cx="38%" cy="34%" r="70%"><stop offset="0" stop-color="#d9fff0"/><stop offset="0.22" stop-color="#34f5b4"/><stop offset="0.62" stop-color="#0a6b48"/><stop offset="1" stop-color="#021510"/></radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <g transform="translate(256 256) scale(${1 - pad}) translate(-256 -256)">
    <circle cx="256" cy="256" r="230" fill="url(#glow)"/>
    <ellipse cx="256" cy="256" rx="205" ry="58" fill="none" stroke="#34f5b4" stroke-opacity="0.35" stroke-width="5" transform="rotate(-20 256 256)"/>
    <circle cx="256" cy="256" r="140" fill="url(#orb)"/>
    <circle cx="256" cy="256" r="140" fill="none" stroke="#9dffd9" stroke-opacity="0.5" stroke-width="3"/>
    <ellipse cx="208" cy="196" rx="46" ry="30" fill="#fff" fill-opacity="0.35" transform="rotate(-30 208 196)"/>
  </g>
</svg>`;

const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="30" fill="#fff"/><ellipse cx="48" cy="48" rx="44" ry="12" fill="none" stroke="#fff" stroke-width="5" transform="rotate(-20 48 48)"/></svg>`;

const out = "public/icons";
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(`${out}/favicon.svg`, orb(0.05));
const browser = await chromium.launch();
const page = await browser.newPage();
async function render(svg, size, file, transparent = false) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: `${out}/${file}`, omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
}
await render(orb(0.05), 192, "icon-192.png");
await render(orb(0.05), 512, "icon-512.png");
await render(orb(0.22), 512, "maskable-512.png"); // safe zone for adaptive icons
await render(orb(0.12), 180, "apple-touch-icon.png");
await render(badge, 96, "badge-96.png", true);
await browser.close();
console.log("icons written to", out);
