#!/usr/bin/env node
/**
 * FCG card mirror.
 * Downloads the card database + every card image from https://fcg-cards-k3x8.vercel.app/
 * and stores them locally:
 *   data/cards.json      - normalized card database (local image paths)
 *   data/cards.raw.json  - untouched mirror of the upstream cards.js array
 *   assets/cards/*.webp  - locally mirrored card art
 *
 * Usage: node scripts/mirror.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://fcg-cards-k3x8.vercel.app/';
const CARDS_JS_URL = SITE + 'cards.js';
const OUT_IMG = path.join(ROOT, 'assets', 'cards');
const OUT_DATA = path.join(ROOT, 'data');
const TMP = path.join(OUT_IMG, '.tmp');
const CONCURRENCY = 8;
const MAX_TRIES = 4;

fs.mkdirSync(OUT_IMG, { recursive: true });
fs.mkdirSync(OUT_DATA, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchBuf(url, tries = MAX_TRIES) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (FCG local mirror)',
          'Referer': SITE,
        },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) throw new Error('Too small: ' + buf.length);
      return buf;
    } catch (e) {
      lastErr = e;
      await sleep(600 * (i + 1));
    }
  }
  throw lastErr;
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(cmd + ' exited ' + code))));
    p.on('error', reject);
  });
}

function sizeUrl(url) {
  // Ask wixmp for a tablet/card-sized render instead of the 1MB original.
  if (url.includes('images-wixmp')) {
    if (/\/v1\/(fit|fill)\/w_\d+,h_\d+\//.test(url)) {
      return url.replace(/\/v1\/(fit|fill)\/w_\d+,h_\d+\//, '/v1/fit/w_414,h_543/');
    }
    // Bare wixmp URLs: append resize params via query fallback is unreliable, use as-is.
  }
  return url;
}

function cleanEffect(html) {
  if (!html) return '';
  let t = String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return t
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function normPower(p) {
  if (p === undefined || p === null) return null;
  const s = String(p).trim();
  if (s === '_Null' || s.toLowerCase() === 'null') return null;
  if (s === 'H100') return 100;
  if (s === '10G') return 10;
  if (s === '0W') return 0;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function normJp(j) {
  if (j === undefined || j === null) return null;
  const s = String(j).trim().replace(/[()]/g, '');
  if (s === '???') return null;
  if (s === 'X') return 0;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : 0;
}

function rarityStars(r) {
  const s = String(r || '');
  if (s === '★') return 0; // token
  return (s.match(/☆/g) || []).length;
}

async function main() {
  console.log('Fetching', CARDS_JS_URL);
  let js;
  try {
    js = await (await fetch(CARDS_JS_URL)).text();
  } catch (e) {
    const cached = path.join(TMP, 'cards.js');
    if (!fs.existsSync(cached)) throw e;
    js = fs.readFileSync(cached, 'utf8');
  }
  fs.writeFileSync(path.join(TMP, 'cards.js'), js);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(js + ';this.cards = cards;', ctx);
  const raw = ctx.cards;
  console.log('Upstream cards:', raw.length);
  fs.writeFileSync(path.join(OUT_DATA, 'cards.raw.json'), JSON.stringify(raw, null, 1));

  const total = raw.length;
  let done = 0, failed = 0;
  const out = new Array(total);

  async function work(i) {
    const c = raw[i];
    const id = 'c' + String(i + 1).padStart(4, '0');
    const localRel = `assets/cards/${id}.webp`;
    const localAbs = path.join(ROOT, localRel);
    const tmpPng = path.join(TMP, id + '.img');

    let ok = fs.existsSync(localAbs) && fs.statSync(localAbs).size > 1000;
    if (!ok) {
      try {
        const buf = await fetchBuf(sizeUrl(c.image));
        fs.writeFileSync(tmpPng, buf);
        // Convert to compact webp for the local mirror.
        try {
          await run('cwebp', ['-quiet', '-q', '78', tmpPng, '-o', localAbs]);
        } catch {
          // Fallback: keep raw bytes with matching extension if cwebp missing.
          const ext = buf[0] === 0x89 ? '.png' : buf[0] === 0xff ? '.jpg' : '.webp';
          const alt = localAbs.replace(/\.webp$/, ext);
          fs.writeFileSync(alt, buf);
        }
        fs.rmSync(tmpPng, { force: true });
        ok = fs.existsSync(localAbs);
      } catch (e) {
        failed++;
        console.warn(`[FAIL] ${id} ${c.name}: ${e.message}`);
      }
    }
    out[i] = {
      id,
      name: String(c.name || 'Unknown').trim(),
      origin: c.origin || '',
      set: c.set || '',
      setId: (c.set || '').replace(/-(\d+|D00R|[xX]+).*$/, ''),
      number: (c.set || '').match(/-([^-]+)(?: \(Alt Art\))?$/)?.[1] || '',
      altArt: /\(Alt Art\)/.test(c.set || ''),
      credit: c.credit || c.creadit || '',
      rarity: c.rarity || '',
      stars: rarityStars(c.rarity),
      design: c.design || '',
      type: c.type || '',
      jp: normJp(c.Jp),
      jpRaw: c.Jp === undefined ? '' : String(c.Jp),
      power: normPower(c.power),
      powerRaw: c.power === undefined ? '' : String(c.power),
      map: c.Map || c.map || 'Off Map',
      effect: cleanEffect(c.effect),
      effectRaw: c.effect || '',
      image: ok ? localRel : c.image,
      sourceImage: c.image,
      mirrored: ok,
    };
    done++;
    if (done % 25 === 0 || done === total) {
      console.log(`  ${done}/${total} (failed ${failed})`);
    }
  }

  let next = 0;
  async function runner() {
    while (true) {
      const i = next++;
      if (i >= total) return;
      await work(i);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, runner));

  fs.writeFileSync(path.join(OUT_DATA, 'cards.json'), JSON.stringify(out));
  console.log(`Done. ${total - failed}/${total} images mirrored. Failed: ${failed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
