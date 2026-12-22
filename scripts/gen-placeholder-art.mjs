#!/usr/bin/env node
/**
 * Generates original flat placeholder art for the 8 cards whose upstream
 * gallery images were dead Discord links. Output: assets/cards/c0757..c0764.webp
 * and updates data/cards.json image paths to the local files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'assets', 'cards');

const PLACEHOLDERS = [
  { id: 'c0757', initials: 'WB', name: 'WIRE BEAST', bg: '#7A2E22', ink: '#1B1310', accent: '#E8872E', motif: 'bear' },
  { id: 'c0758', initials: 'MM', name: 'MAN IN THE MOUND', bg: '#3B4A32', ink: '#141A12', accent: '#C9B37E', motif: 'mound' },
  { id: 'c0759', initials: 'EC', name: 'EL CHIP 07', bg: '#D9A13B', ink: '#231A0E', accent: '#B03A32', motif: 'chip' },
  { id: 'c0760', initials: 'DC', name: 'DAWN COYOTE', bg: '#3F7C7C', ink: '#12201F', accent: '#F2B45C', motif: 'sun' },
  { id: 'c0761', initials: 'JJ', name: 'JAY JAGUAR', bg: '#6B4B8A', ink: '#1B1424', accent: '#F2E9D8', motif: 'diamond' },
  { id: 'c0762', initials: 'SJ', name: 'SONAJERO', bg: '#6F7B4A', ink: '#1A1F10', accent: '#E8872E', motif: 'snake' },
  { id: 'c0763', initials: 'MM', name: 'MAY MINK', bg: '#B03A32', ink: '#210D0B', accent: '#F2E9D8', motif: 'wave' },
  { id: 'c0764', initials: 'EC', name: "EL CHIP'S CURSE", bg: '#26231F', ink: '#0E0D0C', accent: '#E8872E', motif: 'eye' },
];

function motifSvg(motif, ink, accent) {
  switch (motif) {
    case 'bear':
      return `<g fill="${ink}">
        <circle cx="300" cy="360" r="58"/><circle cx="480" cy="360" r="58"/>
        <circle cx="390" cy="430" r="140"/>
        <ellipse cx="390" cy="480" rx="74" ry="52" fill="${accent}"/>
        <circle cx="348" cy="420" r="16" fill="${accent}"/><circle cx="432" cy="420" r="16" fill="${accent}"/>
      </g>`;
    case 'mound':
      return `<g fill="${ink}">
        <path d="M150 760 Q220 430 390 400 Q560 430 630 760 Z"/>
        <path d="M280 760 Q330 560 390 540 Q450 560 500 760 Z" fill="${accent}"/>
        <circle cx="390" cy="380" r="54"/>
      </g>`;
    case 'chip':
      return `<g fill="${ink}">
        <rect x="210" y="300" width="360" height="360"/>
        <g fill="${accent}">
          <rect x="260" y="350" width="56" height="56"/><rect x="382" y="350" width="56" height="56"/><rect x="504" y="350" width="56" height="56"/>
          <rect x="260" y="472" width="56" height="56"/><rect x="382" y="472" width="56" height="56"/><rect x="504" y="472" width="56" height="56"/>
          <rect x="260" y="594" width="56" height="56"/><rect x="382" y="594" width="56" height="56"/><rect x="504" y="594" width="56" height="56"/>
        </g>
      </g>`;
    case 'sun':
      return `<g fill="${ink}">
        <circle cx="390" cy="470" r="170"/>
        <g fill="${accent}">
          <path d="M80 760 L390 560 L700 760 Z"/>
          <circle cx="390" cy="470" r="96"/>
        </g>
      </g>`;
    case 'diamond':
      return `<g fill="${ink}">
        <path d="M390 250 L610 470 L390 730 L170 470 Z"/>
        <path d="M390 340 L520 470 L390 640 L260 470 Z" fill="${accent}"/>
      </g>`;
    case 'snake':
      return `<g fill="none" stroke="${ink}" stroke-width="72" stroke-linecap="round" stroke-linejoin="round">
        <path d="M210 680 Q390 620 300 500 Q220 390 390 380 Q560 370 500 500 Q450 620 580 680"/>
      </g>
      <circle cx="470" cy="420" r="16" fill="${accent}"/>`;
    case 'wave':
      return `<g fill="${ink}">
        <path d="M120 520 Q220 420 320 520 T520 520 T680 520 L680 760 L120 760 Z"/>
        <circle cx="270" cy="370" r="56" fill="${accent}"/>
        <path d="M470 330 Q540 400 610 330 Q540 470 470 330 Z" fill="${accent}"/>
      </g>`;
    case 'eye':
      return `<g fill="${ink}">
        <path d="M110 480 Q390 240 670 480 Q390 720 110 480 Z"/>
        <circle cx="390" cy="480" r="112" fill="${accent}"/>
        <circle cx="390" cy="480" r="48" fill="${ink}"/>
      </g>`;
    default:
      return '';
  }
}

const CARDS_PATH = path.join(ROOT, 'data', 'cards.json');
const cards = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf8'));
const byId = new Map(cards.map(c => [c.id, c]));
let updated = 0;

for (const p of PLACEHOLDERS) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 1024" width="780" height="1024">
  <rect width="780" height="1024" fill="${p.bg}"/>
  <rect x="28" y="28" width="724" height="968" fill="none" stroke="${p.ink}" stroke-width="14"/>
  <rect x="0" y="0" width="780" height="130" fill="${p.ink}"/>
  <rect x="0" y="894" width="780" height="130" fill="${p.ink}"/>
  <text x="390" y="88" text-anchor="middle" font-family="monospace" font-weight="bold" font-size="44" letter-spacing="8" fill="${p.accent}">FCG V3</text>
  <text x="390" y="950" text-anchor="middle" font-family="monospace" font-weight="bold" font-size="26" letter-spacing="3" fill="${p.accent}">${p.name}</text>
  <text x="390" y="986" text-anchor="middle" font-family="monospace" font-size="16" letter-spacing="4" fill="#B9AC92">PLACEHOLDER ART</text>
  <g opacity="0.28"><circle cx="660" cy="230" r="120" fill="${p.accent}"/><rect x="70" y="720" width="180" height="180" fill="${p.accent}"/></g>
  ${motifSvg(p.motif, p.ink, p.accent)}
  <text x="390" y="850" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="64" letter-spacing="6" fill="${p.accent}">${p.initials}</text>
</svg>`;
  const svgPath = path.join(TMP, `${p.id}.svg`);
  const pngPath = path.join(TMP, `${p.id}.png`);
  const webpPath = path.join(TMP, `${p.id}.webp`);
  fs.writeFileSync(svgPath, svg);
  execFileSync('rsvg-convert', ['-w', '780', '-h', '1024', svgPath, '-o', pngPath]);
  execFileSync('cwebp', ['-quiet', '-q', '82', pngPath, '-o', webpPath]);
  fs.unlinkSync(svgPath);
  fs.unlinkSync(pngPath);
  const card = byId.get(p.id);
  if (card) {
    card.image = `assets/cards/${p.id}.webp`;
    updated++;
  }
}

fs.writeFileSync(CARDS_PATH, JSON.stringify(cards));
console.log(`Generated ${PLACEHOLDERS.length} placeholder WebP images; updated ${updated} card image paths.`);
