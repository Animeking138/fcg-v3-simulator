/* ==========================================================================
   FCG V3 — RULES ENGINE (part 1/5): constants, helpers, card lookup
   ========================================================================== */
const LANES = ['leftHall', 'vent', 'rightHall'];
const ZONE_LABEL = {
  leftHall: 'Left Hall', vent: 'Vent', rightHall: 'Right Hall',
  office: 'Office', offMap: 'Off-Map', persistent: 'Customizations', wearable: 'Wearable',
};
const ZONE_ORDER = ['leftHall', 'vent', 'rightHall', 'office', 'offMap', 'persistent'];

const TOKEN_DEFS = {
  bonbon: {
    id: 'token:bonbon', name: 'Bon-Bon', type: 'Puppet', design: 'Rabbit', jp: 1, power: 0,
    map: 'Front', token: true, rarity: '★', stars: 0,
    effect: 'Token. Treated as a Funtime while in play. Rabbit / Child.',
    image: '', setId: 'Token', number: 'T1', altArt: false, origin: '', credit: '',
  },
  cupcake: {
    id: 'token:cupcake', name: 'Mr. Cupcake', type: 'Cupcake', design: 'Cupcake', jp: 0, power: 0,
    map: 'Vent', token: true, rarity: '★', stars: 0, effect: 'Token. Cupcake.',
    image: '', setId: 'Token', number: 'T2', altArt: false, origin: '', credit: '',
  },
  nightmarecupcake: {
    id: 'token:nightmarecupcake', name: 'Nightmare Cupcake', type: 'Cupcake', design: 'Cupcake', jp: 0, power: 0,
    map: 'Front', token: true, rarity: '★', stars: 0, effect: 'Token. Cupcake. Aggressive.',
    image: '', setId: 'Token', number: 'T3', altArt: false, origin: '', credit: '',
  },
  endo: {
    id: 'token:endo', name: 'Endo token', type: 'Animatronic', design: 'Endo', jp: 0, power: 0,
    map: 'Front', token: true, rarity: '★', stars: 0, effect: 'Token. Endo / Animatronic.',
    image: '', setId: 'Token', number: 'T4', altArt: false, origin: '', credit: '',
  },
  door: {
    id: 'token:door', name: 'Door token', type: 'Door', design: 'Door', jp: 0, power: 0,
    map: 'Front', token: true, rarity: '★', stars: 0, effect: "Token. This card can't attack.",
    image: '', setId: 'Token', number: 'T5', altArt: false, origin: '', credit: '',
  },
};

let CARDS = [];
const CARD_BY_ID = new Map();
const ANALYSIS_CACHE = new Map();
const TOKEN_CACHE = new Map();

function initCards(cards) {
  CARDS = Array.isArray(cards) ? cards : [];
  CARD_BY_ID.clear();
  ANALYSIS_CACHE.clear();
  TOKEN_CACHE.clear();
  for (const c of CARDS) CARD_BY_ID.set(c.id, c);
  for (const k of Object.keys(TOKEN_DEFS)) TOKEN_CACHE.set(TOKEN_DEFS[k].id, TOKEN_DEFS[k]);
}

function getCard(cardId) {
  if (!cardId) return null;
  return CARD_BY_ID.get(cardId) || TOKEN_CACHE.get(cardId) || null;
}

function tokenCardByName(name) {
  const raw = String(name || 'Token').replace(/[{}\[\]]/g, '').trim();
  const k = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (k.includes('bonbon')) return TOKEN_DEFS.bonbon;
  if (k.includes('nightmarecupcake')) return TOKEN_DEFS.nightmarecupcake;
  if (k.includes('cupcake')) return TOKEN_DEFS.cupcake;
  if (k.includes('endo')) return TOKEN_DEFS.endo;
  if (k.includes('door')) return TOKEN_DEFS.door;
  const id = 'token:' + (k || 'token');
  if (!TOKEN_CACHE.has(id)) {
    TOKEN_CACHE.set(id, {
      id, name: raw || 'Token', type: 'Token', design: 'Token', jp: 0, power: 0,
      map: 'Front', token: true, rarity: '★', stars: 0,
      effect: 'Token.', image: '', setId: 'Token', number: 'T?', altArt: false, origin: '', credit: '',
    });
  }
  return TOKEN_CACHE.get(id);
}

const WORD_NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
function toNum(s) {
  const str = String(s || '').trim().toLowerCase();
  if (/^-?\d+$/.test(str)) return parseInt(str, 10);
  return WORD_NUM[str] != null ? WORD_NUM[str] : 1;
}

function cardName(cardId) {
  const c = getCard(cardId);
  return c ? c.name : String(cardId || '?');
}

function cardGroupKey(card) {
  if (!card) return '';
  if (card.token) return card.id;
  return `${card.name}|${card.setId || ''}|${card.number || ''}`;
}

function creditCost(card) {
  if (!card) return 0;
  if (card.rarity === '★') return 0;
  const stars = card.stars || (String(card.rarity || '').match(/☆/g) || []).length;
  return Math.max(1, stars || 1);
}

function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pName(state, p) { return state.players[p] ? state.players[p].name : `Player ${p + 1}`; }
function oppOf(p) { return p === 0 ? 1 : 0; }

function addLog(state, text, kind = 'info') {
  if (!state.log) state.log = [];
  state.log.push({ n: state.logSeq++, text, kind, ts: Date.now() });
  if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
}

function fmtPct(pct) {
  const n = Math.round(pct);
  return (n > 0 ? '+' : '') + n + '%';
}

function gaugePct(g) { return Math.round(g * 10); }

function powerLog(state, before, after, label) {
  addLog(state, `${label} | Power ${fmtPct(before * 10)} -> ${fmtPct(after * 10)}`, 'power');
}

function effectiveJp(state, inst) {
  if (!inst) return 0;
  const card = getCard(inst.cardId);
  if (!card) return 0;
  const text = card.effect || '';
  const counters = inst.counters || {};
  let jp = (card.jp == null ? 0 : card.jp) + (inst.jpCounters || 0) + (inst.tempJp || 0);

  let m;
  if ((m = text.match(/While the Power is set to 0%-?\s*this card has \+(\d+) JP/i)) && state.gauge === 0) {
    jp += parseInt(m[1], 10);
  }
  if (/this card has \+(\d+) JP while it has a "Music Box" counter/i.test(text) && (counters.musicBox || 0) > 0) {
    const mm = text.match(/this card has \+(\d+) JP while it has a "Music Box" counter/i);
    jp += parseInt(mm[1], 10);
    if (/5 or more "Music Box" counters,? make \+2 JP/i.test(text) && (counters.musicBox || 0) >= 5) jp += 1;
  }
  if (/this card has \+1 JP while you have "Bon-Bon" or "Funtime Freddy"/i.test(text)) {
    const own = allInPlay(state, inst.owner);
    if (own.some(x => /bon-bon|funtime freddy/i.test(cardName(x.cardId)))) jp += 1;
  }
  if (/this card has -1 JP while its Deactivated/i.test(text) && inst.tapped) jp -= 1;
  if (/Your cards with "Music Box" counters have \+1 JP/i.test(text) && (counters.musicBox || 0) > 0) jp += 1;
  // Global aura: any controller card granting +1 JP to cards with Music Box counters.
  if ((counters.musicBox || 0) > 0) {
    const own = allInPlay(state, inst.owner);
    if (own.some(x => x.uid !== inst.uid && /Your cards with "Music Box" counters have \+1 JP/i.test((getCard(x.cardId) || {}).effect || ''))) jp += 1;
  }
  // Agony stacks
  if (inst.stacks && inst.stacks.length && /\bAGONY\b/i.test(text)) jp += inst.stacks.length;
  // Wearables share the slot and add their JP
  for (const w of (inst.wearables || [])) {
    const wc = getCard(w.cardId);
    if (!wc) continue;
    jp += (wc.jp == null ? 0 : wc.jp) + (w.jpCounters || 0) + (w.tempJp || 0);
  }
  return Math.max(0, jp);
}

function getKeywords(state, inst) {
  const card = getCard(inst.cardId);
  const a = analyzeCard(card);
  const kw = Object.assign({}, a.keywords);
  const text = card.effect || '';
  // Conditional keywords from well-known FCG card texts
  if (/If the Power is at 0% during your turn,? make this card aGGRESSIVe & uNSTOPPABLe/i.test(text) && state.gauge === 0) {
    kw.aggressive = true; kw.unstoppable = true;
  }
  if (/If all of your front row is full-? this card is aGGRESSIVe/i.test(text)) {
    const p = state.players[inst.owner];
    if (p && LANES.every(z => p.slots[z])) kw.aggressive = true;
  }
  if (/While this card has a "Music Box" counter on it-? it becomes a dEFENDEr/i.test(text) && (inst.counters.musicBox || 0) > 0) {
    kw.defender = true;
  }
  if (/While you control another "Nightmare" card on your map-? this card becomes a dEFENDEr/i.test(text)) {
    if (allInPlay(state, inst.owner).some(x => x.uid !== inst.uid && /nightmare/i.test(cardName(x.cardId)))) kw.defender = true;
  }
  for (const w of (inst.wearables || [])) {
    const wa = analyzeCard(getCard(w.cardId));
    for (const k of Object.keys(wa.keywords)) if (wa.keywords[k]) kw[k] = true;
  }
  if (inst.flags && inst.flags.grantedAggressive) kw.aggressive = true;
  if (inst.flags && inst.flags.grantedUnstoppable) kw.unstoppable = true;
  if (inst.flags && inst.flags.grantedDefender) kw.defender = true;
  return kw;
}

function counterKey(name) {
  const k = String(name || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (k === 'music box' || k === 'musicbox') return 'musicBox';
  if (k === 'virus') return 'virus';
  if (k === 'light') return 'light';
  if (k === 'agony') return 'agony';
  if (k === 'freddle') return 'freddle';
  return k.replace(/\s+([a-z])/g, (_, c) => c.toUpperCase());
}

function counterLabel(key) {
  if (key === 'musicBox') return 'Music Box';
  if (key === 'virus') return 'Virus';
  if (key === 'light') return 'Light';
  if (key === 'agony') return 'Agony';
  return key.charAt(0).toUpperCase() + key.slice(1);
}
