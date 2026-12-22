/* ==========================================================================
   FCG V3 — UI CORE: state handles, audio synth, undo, toasts, icons, helpers
   ========================================================================== */
const APP_VERSION = '1.0.0';
const APP_TITLE = 'FCG V3 — Fredbear\'s Card Gallery';
const $ = (id) => document.getElementById(id);
const STORAGE = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ } },
  remove(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } },
};

let state = null;
let aiToken = 0;
let aiRunning = false;
let undoStack = [];
let toastTimer = null;
let lastLogN = 0;
const ui = {
  sel: null,          // {type:'hand'|'attacker'|'abilityTarget', ...}
  inspect: null,      // {cardId, uid?, handIndex?}
  chatOpen: false,
  chatUnread: 0,
  chatSeenN: 0,
  ingameMenuOpen: false,
  screen: 'menu',     // 'menu' | 'match'
  editor: null,
  browser: null,
  modal: null,
  drag: null,
  lastGauge: 0,
  lastHealth: 0,
  lastActive: -1,
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------------- Inline SVG icon set (no emoji) ---------------- */
const ICON_PATHS = {
  menu: '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  editor: '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 5l3 3"/>',
  presets: '<path d="M4 7l8-4 8 4-8 4z"/><path d="M4 12l8 4 8-4"/><path d="M4 17l8 4 8-4"/>',
  cards: '<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>',
  rules: '<path d="M4 5h7v15H4z"/><path d="M13 5h7v15h-7z"/><path d="M6.5 9h2M15.5 9h2M6.5 12.5h2M15.5 12.5h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 10.5v6"/><circle cx="12" cy="7.2" r="0.8" fill="currentColor"/>',
  tag: '<path d="M4 4h7l9 9-7 7-9-9z"/><circle cx="8" cy="8" r="1.2"/>',
  undo: '<path d="M9 5L4 10l5 5"/><path d="M4 10h9a6 6 0 016 6v2"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
  audio: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 010 7"/>',
  flag: '<path d="M6 21V4"/><path d="M6 5h12l-2.5 4L18 13H6"/>',
};
function svgIcon(name, cls) {
  const p = ICON_PATHS[name] || '';
  return `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}

function highlightText(text) {
  let h = esc(text || '');
  h = h.replace(/\b(Once Per Turn|Twice Per Turn|Thrice Per Turn|Once Per Either Turn|When Played|When Killed|When Attacking|When Blocking|Start of Your Turn|End of Your Turn|Start of Either Turn|End of Either Turn|Aggressive|Unstoppable|Defender|Retired|Scrap|Archive|Bizarre|Agony|Persistent|Upon Virus|Upon Light|Requirement)\b/gi,
    '<b class="kw-hl">$1</b>');
  return h;
}

function cardArtHtml(card, extraClass = '') {
  if (!card) return '';
  if (card.image) {
    return `<img src="${esc(card.image)}" alt="${esc(card.name)}" class="${extraClass}" draggable="false" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')">` +
      `<div class="token-art ${extraClass}" style="display:none">${esc(card.name)}</div>`;
  }
  return `<div class="token-art ${extraClass}">${esc(card.name)}</div>`;
}

function cardTypeShort(card) {
  if (!card) return '';
  const t = card.type || '';
  if (/customization|location/i.test(t)) return 'Customization';
  if (/costume/i.test(t)) return 'Costume';
  if (/program/i.test(t)) return 'Program';
  if (/puppet/i.test(t)) return 'Puppet';
  if (/spirit/i.test(t)) return 'Spirit';
  if (/game/i.test(t)) return 'Game';
  if (/virus/i.test(t)) return 'Virus';
  if (/animatronic|amalgam|springlock|illusion|human|plush|toon|cyborg|android|abomination|boss|kaiju/i.test(t)) return 'Character';
  return t || 'Character';
}

function powerText(card) {
  if (!card) return '—';
  if (card.power == null) return 'Null';
  return card.power + '%';
}

function jpText(card) {
  if (!card) return '—';
  if (card.jp == null) return '—';
  return String(card.jp);
}

function isHumanTurn() {
  return !!state && state.phase === 'playing' && state.winner === null && !state.players[state.active].isAI;
}

function activePl() { return state ? state.players[state.active] : null; }

function matchVisible() {
  const el = $('match-screen');
  return !!el && !el.classList.contains('hidden');
}

function toast(msg, ms = 1900) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ---------------- Web Audio procedural SFX ---------------- */
const SFX = {
  ctx: null,
  muted: STORAGE.get('fcg_muted', false),
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch (e) { return null; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },
  tone(freq, dur, type = 'square', vol = 0.05, slideTo = null, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    } catch (e) { /* ignore */ }
  },
  noise(dur, vol = 0.08, filterFreq = 1800, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = filterFreq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(flt); flt.connect(gain); gain.connect(ctx.destination);
      src.start(t0);
    } catch (e) { /* ignore */ }
  },
  snap() { this.noise(0.055, 0.11, 3200); this.tone(900, 0.035, 'triangle', 0.03, 500); },
  clack() { this.noise(0.025, 0.07, 2400); this.tone(240, 0.045, 'square', 0.035, 180); this.tone(190, 0.04, 'square', 0.025, 150, 0.045); },
  thud() { this.tone(95, 0.22, 'sine', 0.14, 42); this.noise(0.16, 0.12, 500); this.tone(110, 0.12, 'sawtooth', 0.035, 85, 0.02); },
  beep() { this.tone(880, 0.035, 'square', 0.028, 880); this.tone(660, 0.04, 'square', 0.02, 660, 0.055); },
  softBeep() { this.tone(520, 0.03, 'triangle', 0.018, 520); },
  buzz() { this.tone(115, 0.28, 'sawtooth', 0.05, 80); this.noise(0.2, 0.05, 600); },
  click() { this.tone(440, 0.02, 'triangle', 0.022, 440); },
  error() { this.tone(160, 0.12, 'square', 0.04, 110); },
  toggle() {
    this.muted = !this.muted;
    STORAGE.set('fcg_muted', this.muted);
    if (!this.muted) { this.ensure(); this.beep(); }
    if (typeof syncToolbar === 'function') syncToolbar();
    if (typeof refreshOpenModal === 'function' && ui.modal === 'settings') refreshOpenModal();
  },
};

function playLogSounds(entries) {
  if (!entries.length || SFX.muted) return;
  let snaps = 0, thuds = 0, clicks = 0, powers = 0, beeps = 0;
  for (const e of entries) {
    const k = e.kind;
    if ((k === 'card' || k === 'draw' || k === 'token') && snaps < 3) { SFX.snap(); snaps++; }
    else if ((k === 'fight' || k === 'damage') && thuds < 2) { SFX.thud(); thuds++; }
    else if (k === 'power' && powers < 2) { SFX.clack(); powers++; }
    else if (k === 'turn') { if (beeps < 2) { SFX.beep(); beeps++; } }
    else if (k === 'trigger' || k === 'ready' || k === 'buff' || k === 'counter') { if (beeps < 3) { SFX.softBeep(); beeps++; } }
    else if (k === 'anti' || k === 'gameover') { SFX.buzz(); }
    else if (k === 'manual' || k === 'tap' || k === 'kill' || k === 'discard' || k === 'archive' || k === 'salvage') { if (clicks < 2) { SFX.click(); clicks++; } }
  }
}

function syncLogSounds() {
  if (!state || !state.log) return;
  const fresh = state.log.filter(e => e.n > lastLogN);
  if (fresh.length) {
    lastLogN = Math.max(...state.log.map(e => e.n));
    playLogSounds(fresh);
  }
}

/* ---------------- Undo snapshots ---------------- */
function pushUndo() {
  if (!state) return;
  try {
    undoStack.push(typeof structuredClone === 'function' ? structuredClone(state) : JSON.parse(JSON.stringify(state)));
    if (undoStack.length > 80) undoStack.shift();
  } catch (e) { /* ignore */ }
}

function undoLast() {
  if (!undoStack.length) { toast('Nothing to undo'); SFX.error(); return; }
  aiToken++; aiRunning = false;
  state = undoStack.pop();
  ui.sel = null;
  ui.inspect = null;
  lastLogN = state.log && state.log.length ? Math.max(...state.log.map(e => e.n)) : 0;
  ui.lastGauge = state.gauge;
  ui.lastHealth = state.health;
  renderAll();
  saveMatch();
  SFX.click();
  toast('Undid last action');
}

function maxLogN(st) {
  return st && st.log && st.log.length ? Math.max(...st.log.map(e => e.n)) : 0;
}

function formatLogTime(ts) {
  if (!ts) return '--:--';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
