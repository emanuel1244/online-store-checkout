// Generates the product images (original illustrations) as optimized WebP in two sizes.
// Run: npm run images
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const OUT = fileURLToPath(new URL('../public/images/products/', import.meta.url));

const frame = (bg1, bg2, art) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.45" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity="0.55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="24" stdDeviation="22" flood-color="#0b1424" flood-opacity="0.35"/></filter>
  </defs>
  <rect width="800" height="800" fill="url(#bg)"/>
  <circle cx="400" cy="360" r="320" fill="url(#glow)"/>
  <ellipse cx="400" cy="690" rx="230" ry="26" fill="#0b1424" opacity="0.18"/>
  <g filter="url(#shadow)">${art}</g>
</svg>`;

const products = {
  headphones: frame('#dfe7f3', '#b9c8df', `
    <path d="M220 430 C220 250 300 170 400 170 C500 170 580 250 580 430" fill="none" stroke="#1d2533" stroke-width="44" stroke-linecap="round"/>
    <path d="M220 430 C220 250 300 170 400 170 C500 170 580 250 580 430" fill="none" stroke="#3a4558" stroke-width="14" stroke-linecap="round"/>
    <rect x="160" y="400" width="130" height="210" rx="60" fill="#1d2533"/>
    <rect x="182" y="425" width="86" height="160" rx="42" fill="#2e3a4f"/>
    <rect x="510" y="400" width="130" height="210" rx="60" fill="#1d2533"/>
    <rect x="532" y="425" width="86" height="160" rx="42" fill="#2e3a4f"/>
    <circle cx="575" cy="505" r="10" fill="#e0a526"/>`),
  smartwatch: frame('#e6eef0', '#bcd3d6', `
    <rect x="320" y="120" width="160" height="170" rx="40" fill="#24303f"/>
    <rect x="320" y="510" width="160" height="170" rx="40" fill="#24303f"/>
    <rect x="250" y="240" width="300" height="320" rx="80" fill="#151b25"/>
    <rect x="276" y="266" width="248" height="268" rx="60" fill="#0d1a2b"/>
    <circle cx="400" cy="400" r="88" fill="none" stroke="#2bd4a4" stroke-width="16" stroke-dasharray="390 160" stroke-linecap="round" transform="rotate(-90 400 400)"/>
    <text x="400" y="392" text-anchor="middle" font-family="Arial" font-size="46" font-weight="700" fill="#fff">10:24</text>
    <text x="400" y="438" text-anchor="middle" font-family="Arial" font-size="24" fill="#9fb3c8">8.452 pasos</text>
    <rect x="550" y="340" width="22" height="60" rx="10" fill="#3a4558"/>`),
  keyboard: frame('#efe9df', '#d9cbb4', `
    <rect x="110" y="250" width="580" height="300" rx="36" fill="#2b2f38"/>
    <rect x="130" y="270" width="540" height="260" rx="24" fill="#3a3f4b"/>
    ${Array.from({ length: 4 }, (_, row) =>
      Array.from({ length: 10 }, (_, col) => {
        const accent = (row === 0 && col === 0) || (row === 3 && col === 9);
        return `<rect x="${150 + col * 51}" y="${290 + row * 56}" width="43" height="46" rx="9" fill="${accent ? '#e0a526' : '#eceff4'}"/>`;
      }).join(''),
    ).join('')}
    <rect x="252" y="290" width="0" height="0"/>`),
};

await mkdir(OUT, { recursive: true });
for (const [name, svg] of Object.entries(products)) {
  const image = sharp(Buffer.from(svg));
  await image.clone().resize(800, 800).webp({ quality: 78 }).toFile(join(OUT, `${name}.webp`));
  await image.clone().resize(400, 400).webp({ quality: 74 }).toFile(join(OUT, `${name}-400.webp`));
  console.log(`generated ${name}.webp and ${name}-400.webp`);
}
