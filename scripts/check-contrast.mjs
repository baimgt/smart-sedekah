import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const tokensPath = resolve(
  process.cwd(),
  'packages/shared/src/tokens/design-tokens.ts',
);
const source = readFileSync(tokensPath, 'utf8');

const colorsMatch = source.match(/colors:\s*\{([\s\S]*?)\n  \},/);
if (!colorsMatch) {
  console.error('Gagal menemukan blok colors di design-tokens.ts');
  process.exit(1);
}

const colors = {};
for (const match of colorsMatch[1].matchAll(/(\w+):\s*'(#[0-9A-Fa-f]{6})'/g)) {
  colors[match[1]] = match[2].toUpperCase();
}

function srgbToLinear(hexChannel) {
  const s = hexChannel / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

const checks = [
  // Teks normal (WCAG 2.2 AA >= 4.5:1)
  { fg: 'textPrimary', bg: 'surface', min: 4.5, kind: 'teks' },
  { fg: 'textPrimary', bg: 'background', min: 4.5, kind: 'teks' },
  { fg: 'textPrimary', bg: 'surfaceSubtle', min: 4.5, kind: 'teks' },
  { fg: 'textSecondary', bg: 'surface', min: 4.5, kind: 'teks' },
  { fg: 'textSecondary', bg: 'background', min: 4.5, kind: 'teks' },
  { fg: 'textSecondary', bg: 'surfaceSubtle', min: 4.5, kind: 'teks' },
  { fg: 'textInverse', bg: 'primary', min: 4.5, kind: 'teks' },
  { fg: 'textInverse', bg: 'primaryHover', min: 4.5, kind: 'teks' },
  { fg: 'textInverse', bg: 'adminAccent', min: 4.5, kind: 'teks' },
  { fg: 'textInverse', bg: 'adminSidebarBg', min: 4.5, kind: 'teks' },
  { fg: 'primary', bg: 'surface', min: 4.5, kind: 'teks' },
  { fg: 'primary', bg: 'background', min: 4.5, kind: 'teks' },
  { fg: 'primary', bg: 'primaryLight', min: 4.5, kind: 'teks' },
  { fg: 'adminAccent', bg: 'surface', min: 4.5, kind: 'teks' },
  { fg: 'adminAccent', bg: 'background', min: 4.5, kind: 'teks' },
  { fg: 'adminSidebarText', bg: 'adminSidebarBg', min: 4.5, kind: 'teks' },
  { fg: 'adminSidebarMuted', bg: 'adminSidebarBg', min: 4.5, kind: 'teks' },
  { fg: 'successText', bg: 'successBg', min: 4.5, kind: 'teks' },
  { fg: 'warningText', bg: 'warningBg', min: 4.5, kind: 'teks' },
  { fg: 'dangerText', bg: 'dangerBg', min: 4.5, kind: 'teks' },
  { fg: 'infoText', bg: 'infoBg', min: 4.5, kind: 'teks' },
  // Non-text UI / Focus ring (WCAG 2.2 AA >= 3.0:1)
  { fg: 'focusRing', bg: 'surface', min: 3.0, kind: 'non-text' },
  { fg: 'focusRing', bg: 'background', min: 3.0, kind: 'non-text' },
  { fg: 'borderStrong', bg: 'surface', min: 3.0, kind: 'non-text' },
];

let failed = 0;
console.log('Audit Kontras WCAG 2.2 AA — Smart Sedekah designTokens');
console.log('-------------------------------------------------------------------');

for (const c of checks) {
  const fgHex = colors[c.fg];
  const bgHex = colors[c.bg];
  if (!fgHex || !bgHex) {
    console.error(`FAIL  token hilang: ${c.fg} / ${c.bg}`);
    failed += 1;
    continue;
  }
  const ratio = contrastRatio(fgHex, bgHex);
  const pass = ratio >= c.min;
  if (!pass) failed += 1;
  console.log(
    `${pass ? 'PASS' : 'FAIL'}  ${c.fg} (${fgHex}) di atas ${c.bg} (${bgHex}) = ${ratio.toFixed(2)}:1 (min ${c.min}:1, ${c.kind})`,
  );
}

console.log('-------------------------------------------------------------------');
if (failed > 0) {
  console.error(`Ditemukan ${failed} pasangan warna di bawah ambang WCAG 2.2 AA.`);
  process.exit(1);
}
console.log(`Seluruh ${checks.length} pasangan warna lulus WCAG 2.2 AA.`);
