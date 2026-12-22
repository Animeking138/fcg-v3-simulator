#!/usr/bin/env node
/**
 * Builds the single-file app `index.html` by inlining:
 *   - src/style.css
 *   - data/cards.json (slimmed card database, local image paths)
 *   - generated preset decks
 *   - all src/engine/*.js + src/ui/*.js
 * Also writes data/presets.json and validates every preset deck in both formats.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(read(p));

const fullCards = readJson('data/cards.json');

const SLIM_KEYS = [
  'id', 'name', 'origin', 'set', 'setId', 'number', 'altArt', 'credit', 'rarity', 'stars',
  'design', 'type', 'jp', 'jpRaw', 'power', 'powerRaw', 'map', 'effect', 'image',
];
const slimCards = fullCards.map(c => {
  const o = {};
  for (const k of SLIM_KEYS) if (c[k] !== undefined) o[k] = c[k];
  return o;
});

/* ---------------- Preset decks (all use real mirrored cards) ---------------- */
const PRESET_SPECS = [
  {
    id: 'band', name: "Freddy's Band", tag: 'Starter',
    desc: 'The classic core four plus friendly staff. Cheap, aggressive, easy to learn.',
    cards: [
      ['Freddy Fazbear', 3], ['Bonnie', 3], ['Chica', 3], ['Foxy', 3], ['Endo-01', 3],
      ['Toy Freddy', 2], ['Toy Bonnie', 2], ['Toy Chica', 2], ['Ballora "The Funtime Dancer"', 3],
      ['Bonnet "Bonnie Hand Puppet 2"', 2], ['Chica (LLC)', 3], ['Toy Bonnie (LLC)', 3],
      ['Foxy (LLC)', 3], ['Mangle (LLC) "The broken Funtime/Toy Remade"', 2], ['Space Freddy', 2],
      ['Prototrash Chica', 1],
    ],
  },
  {
    id: 'toy', name: 'Toy Brigade', tag: 'Aggro',
    desc: 'Toy Freddy, Bonnie, Chica and Mangle flood the Vent and Front row.',
    cards: [
      ['Toy Freddy', 3], ['Toy Bonnie', 3], ['Toy Chica', 3], ['Mangle "Funtime/Toy Foxy"', 3],
      ['Mangle (LLC) "The broken Funtime/Toy Remade"', 3], ['Toy Bonnie (LLC)', 3], ['Chica', 3],
      ['Freddy Fazbear', 3], ['Foxy', 3], ['Endo-01', 3], ['Ballora "The Funtime Dancer"', 3],
      ['Bonnet "Bonnie Hand Puppet 2"', 2], ['Space Freddy', 2], ['Chica (LLC)', 3],
    ],
  },
  {
    id: 'withered', name: 'Withered Crew', tag: 'Control',
    desc: 'Withered animatronics hold the lanes with Defender and discard effects.',
    cards: [
      ['Withered Freddy', 3], ['Withered Bonnie', 3], ['Withered Chica', 3], ['Withered Foxy', 3],
      ['Freddy Fazbear', 3], ['Bonnie', 3], ['Chica', 3], ['Foxy', 3],
      ['Ballora "The Funtime Dancer"', 3], ['Bonnet "Bonnie Hand Puppet 2"', 2], ['Endo-01', 3],
      ['Space Freddy', 3], ['Chica (LLC)', 3], ['Foxy (LLC)', 2],
    ],
  },
  {
    id: 'funtime', name: 'Funtime Rentals', tag: 'Midrange',
    desc: 'Funtime Freddy, Foxy, Chica and Ballora swarm the halls with tokens.',
    cards: [
      ['Funtime Freddy', 3], ['Funtime Foxy (Sister Location Variant)', 3], ['Funtime Chica', 2],
      ['Ballora "The Funtime Dancer"', 3], ['Bonnet "Bonnie Hand Puppet 2"', 3],
      ['Yenndo "Spare Funtime Endo"', 1], ['Mangle "Funtime/Toy Foxy"', 2],
      ['Mangle (LLC) "The broken Funtime/Toy Remade"', 2], ['Toy Bonnie', 2], ['Toy Chica', 2],
      ['Freddy Fazbear', 3], ['Chica', 3], ['Foxy', 3], ['Endo-01', 2], ['Foxy (LLC)', 1],
      ['Space Freddy', 2], ['Chica (LLC)', 3],
    ],
  },
  {
    id: 'puppet', name: 'Puppet Strings', tag: 'Combo',
    desc: 'Music Box counters, Unstoppable Puppets and salvage tricks.',
    cards: [
      ['The Puppet "The Great Toy Master"', 1], ['Shadow Puppet', 2],
      ['Nightmarionne "The Nightmare Puppet"', 1], ['Security Puppet "Funtime Security System"', 1],
      ['L.E.F.T.E. "Charlie\'s Tomb, Rockstar Lefty"', 1], ['Charlie.', 1],
      ['Bonnet "Bonnie Hand Puppet 2"', 3], ['Ballora "The Funtime Dancer"', 3],
      ['Freddy Fazbear', 3], ['Bonnie', 3], ['Chica', 3], ['Foxy', 3],
      ['Toy Chica', 3], ['Toy Bonnie', 3], ['Endo-01', 3], ['Space Freddy', 3], ['Chica (LLC)', 3],
    ],
  },
  {
    id: 'arcade', name: 'Arcade Chaos', tag: 'Control',
    desc: 'Customizations and utility spells support a core of classic animatronics.',
    cards: [
      ["Freddy Fazbear's Pizza", 3], ['Backup Generator', 2], ['Cameras', 2], ['Jumpscare', 2],
      ['The Fan', 2], ['Hallucinations', 2], ["Foxy's Pirate Humming", 2], ['Power Outage', 2],
      ['FlashLight', 2], ['Pizza!', 2], ['Flat Soda', 2],
      ['Freddy Fazbear', 3], ['Bonnie', 3], ['Chica', 3], ['Foxy', 3],
      ['Ballora "The Funtime Dancer"', 3], ['Bonnet "Bonnie Hand Puppet 2"', 2],
    ],
  },
];

function resolvePresets() {
  const byName = new Map();
  for (const c of fullCards) {
    if (c.altArt) continue;
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(c);
  }
  const presets = [];
  for (const spec of PRESET_SPECS) {
    const deck = [];
    for (const [name, copies] of spec.cards) {
      const matches = byName.get(name);
      if (!matches || !matches.length) throw new Error(`Preset ${spec.id}: card not found: ${name}`);
      const card = matches[0];
      for (let i = 0; i < copies; i++) deck.push(card.id);
    }
    presets.push({ id: spec.id, name: spec.name, tag: spec.tag, desc: spec.desc, deck });
  }
  return presets;
}

const presets = resolvePresets();

/* ---------------- Validate decks using the engine ---------------- */
const engineDir = path.join(ROOT, 'src', 'engine');
const engineFiles = fs.readdirSync(engineDir).filter(f => f.endsWith('.js')).sort();
const engineCode = engineFiles.map(f => fs.readFileSync(path.join(engineDir, f), 'utf8')).join('\n');
const sandbox = {};
new Function('root', engineCode)(sandbox);
const E = sandbox.FCGEngine;
E.initCards(slimCards);
let bad = false;
for (const p of presets) {
  const st = E.validateDeck(p.deck, 'standard');
  const li = E.validateDeck(p.deck, 'limited');
  console.log(`Preset ${p.id}: ${p.deck.length} cards, ${st.credits} credits | standard ${st.valid ? 'OK' : 'FAIL ' + st.errors.join('; ')} | limited ${li.valid ? 'OK' : 'FAIL ' + li.errors.join('; ')}`);
  if (!st.valid || !li.valid) bad = true;
}
if (bad) { console.error('Preset validation failed.'); process.exit(1); }
fs.writeFileSync(path.join(ROOT, 'data', 'presets.json'), JSON.stringify(presets, null, 1));

/* ---------------- Build single-file index.html ---------------- */
const uiDir = path.join(ROOT, 'src', 'ui');
const uiFiles = fs.readdirSync(uiDir).filter(f => f.endsWith('.js')).sort();
const uiCode = uiFiles.map(f => fs.readFileSync(path.join(uiDir, f), 'utf8')).join('\n');

/* ---------------- Inline OFL fonts as base64 WOFF2 ---------------- */
const FONT_FACES = [
  { family: 'FCG Display', file: 'assets/fonts/anton-latin.woff2', weight: '400', style: 'normal' },
  { family: 'FCG Mono', file: 'assets/fonts/plexmono-400-latin.woff2', weight: '400', style: 'normal' },
  { family: 'FCG Mono', file: 'assets/fonts/plexmono-600-latin.woff2', weight: '600', style: 'normal' },
];
const fontFaceCss = FONT_FACES.map(f => {
  const b64 = fs.readFileSync(path.join(ROOT, f.file)).toString('base64');
  return `@font-face{font-family:'${f.family}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:${f.weight};font-style:${f.style};font-display:swap;}`;
}).join('\n');

const template = read('src/index.template.html');
const css = read('src/style.css').replace('/*__FONTS__*/', () => fontFaceCss);
const html = template
  .replace('/*__CSS__*/', () => css)
  .replace('/*__CARDS__*/', () => JSON.stringify(slimCards))
  .replace('/*__PRESETS__*/', () => JSON.stringify(presets))
  .replace('/*__ENGINE__*/', () => `(function(root){\n'use strict';\n${engineCode}\n})(typeof window !== 'undefined' ? window : globalThis);`)
  .replace('/*__UI__*/', () => `(function(){\n'use strict';\nconst E = window.FCGEngine;\n${uiCode}\n})();`);

fs.writeFileSync(path.join(ROOT, 'index.html'), html);

/* ---------------- PWA manifest + service worker ---------------- */
const PWA_ICONS = [
  'assets/brand/icon-192.png',
  'assets/brand/icon-512.png',
  'assets/brand/icon-maskable-512.png',
  'assets/brand/apple-touch-icon-180.png',
  'assets/brand/icon.svg',
  'assets/brand/favicon.svg',
];
for (const icon of PWA_ICONS) {
  if (!fs.existsSync(path.join(ROOT, icon))) throw new Error(`Missing PWA icon: ${icon}`);
}

const manifest = {
  name: "FCG V3 — Fredbear's Card Gallery",
  short_name: 'FCG V3',
  description: "Offline tabletop simulator for Fredbear's Card Gallery V3.",
  start_url: './index.html',
  scope: './',
  display: 'standalone',
  orientation: 'any',
  background_color: '#171412',
  theme_color: '#2E6B4F',
  icons: [
    { src: 'assets/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'assets/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'assets/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: 'assets/brand/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
};
fs.writeFileSync(path.join(ROOT, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');

const buildHash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 12);
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  ...PWA_ICONS,
];
const sw = `/* FCG V3 service worker — generated by scripts/build.mjs (build ${buildHash}) */
const CACHE = 'fcg-v3-${buildHash}';
const PRECACHE = ${JSON.stringify(PRECACHE, null, 2)};
const SHELL_URL = new URL('./index.html', self.location.href).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('fcg-v3-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheFirst(request) {
  return caches.match(request).then((hit) => {
    if (hit) return hit;
    return fetch(request).then((res) => {
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
      }
      return res;
    });
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(SHELL_URL, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(SHELL_URL).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }
  event.respondWith(cacheFirst(request));
});
`;
fs.writeFileSync(path.join(ROOT, 'sw.js'), sw);

const kb = (s) => (Buffer.byteLength(s, 'utf8') / 1024).toFixed(1) + ' KB';
console.log(`Built index.html: ${kb(html)} (cards ${kb(JSON.stringify(slimCards))}, css ${kb(css)}, engine ${kb(engineCode)}, ui ${kb(uiCode)})`);
console.log(`Generated manifest.webmanifest and sw.js (cache fcg-v3-${buildHash}, precache ${PRECACHE.length} URLs)`);
