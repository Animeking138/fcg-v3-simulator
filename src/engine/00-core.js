/* ==========================================================================
   FCG V3 — RULES ENGINE (part 1/5): constants, helpers, card lookup
   ========================================================================== */
const LANES = ['leftHall', 'vent', 'rightHall'];
const ZONE_LABEL = {
  leftHall: 'Left Hall', vent: 'Vent', rightHall: 'Right Hall',
  office: 'Office 1', office2: 'Office 2', offMap: 'Off-Map', persistent: 'Customizations', wearable: 'Wearable',
};
const ZONE_ORDER = ['leftHall', 'vent', 'rightHall', 'office', 'office2', 'offMap', 'persistent'];
const OFFICE_ZONES = ['office', 'office2'];
const OPPOSING_LANE = { leftHall: 'rightHall', vent: 'vent', rightHall: 'leftHall' };
const ADJACENT_LANES = { leftHall: ['vent'], rightHall: ['vent'], vent: ['leftHall', 'rightHall'] };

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
  // Stacks themselves do not grant JP; individual cards handle stack JP bonuses.
  // Conditional stat bonuses from card texts
  if (/this card has \+(\d+) JP while it has a "Light" counter on it and 1 \+JP more for every adjacent card with a "Light" counter/i.test(text) && (counters.light || 0) > 0) {
    jp += 1;
    if (LANES.includes(inst.zone)) {
      const idx = LANES.indexOf(inst.zone);
      for (const z of [LANES[idx - 1], LANES[idx + 1]].filter(Boolean)) {
        const n = state.players[inst.owner] && state.players[inst.owner].slots[z];
        if (n && ((n.counters || {}).light || 0) > 0) jp += 1;
      }
    }
  }
  if (/gains \+1 JP while a "Virus" counter is on it but -1 JP on your oppnent'?s turn/i.test(text) && (counters.virus || 0) > 0) {
    jp += (state.active === inst.owner ? 1 : -1);
  }
  if (/this card has \+(\d+) JP while it has a "(?:Virus|Light)" counter/i.test(text)) {
    const mm = text.match(/this card has \+(\d+) JP while it has a "(?:Virus|Light)" counter/i);
    const k = /virus/i.test(mm[0]) ? 'virus' : 'light';
    if ((counters[k] || 0) > 0) jp += parseInt(mm[1], 10);
  }
  if (/this card has -2 JP while deactivated/i.test(text) && inst.tapped) jp -= 2;
  if ((m = text.match(/this card has \+(\d+) JP for every 20% power over 0 either player has/i))) {
    jp += Math.floor(Math.abs(state.gauge || 0) / 2) * parseInt(m[1], 10);
  }
  if (/this card gains \+1 JP for every 4 characters in your salvage/i.test(text)) {
    jp += Math.floor(((state.players[inst.owner] || {}).discard || []).length / 4);
  }
  // Wearing a Costume or holding a Stack grants +1 JP (and +1 more in a fight,
  // applied by combatJpPair).
  if (/If this card is WEARING another card or has a card in its STACK, it has \+1 JP and \+1 more JP when fighting/i.test(text) &&
      (outerWearable(inst) || (inst.stacks || []).length)) jp += 1;
  // AUGMENT static JP bonuses (e.g. The Blade Of Light: "it gains +1 JP").
  const augProfile = augmentHostProfile(inst);
  if (augProfile.text) {
    const blade = (augProfile.text.match(/add a "Light" counter to that card and it gains \+1 JP/gi) || []).length;
    jp += blade;
    if (/This card has \+1 JP while attacking if you control an "Eleanor" card/i.test(text) && state.active === inst.owner) {
      const own = allInPlay(state, inst.owner);
      if (own.some(x => /eleanor/i.test(cardName(x.cardId)))) jp += 1;
    }
  }
  // Wearables act independently: they do not add their JP to the host.
  return Math.max(0, jp);
}

function grantedRuleText(state, inst) {
  if (!inst || typeof effectiveClauses !== 'function') return '';
  try {
    return effectiveClauses(state, inst)
      .filter(cl => cl && cl.grantedBy)
      .map(cl => cl.text || '')
      .join('\n');
  } catch (e) {
    return '';
  }
}

function attachedAugments(inst) {
  if (!inst || !Array.isArray(inst.wearables)) return [];
  return inst.wearables.filter(w => w && w.zone === 'augment');
}

/* Traits, names and designs granted to a host by its attached AUGMENT cards. */
function augmentHostProfile(host) {
  const profile = { names: [], traits: [], designs: [], replaceDesign: null, text: '' };
  if (!host || !Array.isArray(host.wearables)) return profile;
  const flags = host.flags || {};
  if (Array.isArray(flags.extraNames)) profile.names.push(...flags.extraNames);
  if (Array.isArray(flags.extraTraits)) profile.traits.push(...flags.extraTraits);
  if (Array.isArray(flags.extraDesigns)) profile.designs.push(...flags.extraDesigns);
  for (const a of attachedAugments(host)) {
    const c = getCard(a.cardId);
    const t = (c && c.effect) || '';
    profile.text += '\n' + t;
    if (/has "Glamrock Chica" in its name/i.test(t)) profile.names.push('Glamrock Chica');
    if (/has "Roxanne Wolf" in its name/i.test(t)) profile.names.push('Roxanne Wolf');
    if (/(?:has|having) "Monty Gator" in (?:its|it) name/i.test(t)) profile.names.push('Monty Gator');
    if (/(?:has|having) "Freddy" in (?:its|it) name/i.test(t)) profile.names.push('Freddy');
    if (/\[Illusion\] typing/i.test(t)) profile.traits.push('Illusion');
    if (/becomes \[Springlock\] type/i.test(t)) profile.traits.push('Springlock');
    if (/\[Rabbit\] Type/i.test(t)) profile.traits.push('Rabbit');
    if (/\[Alli?g[^\]]*\]\s*design/i.test(t)) profile.designs.push('Alligator');
    if (/\[Bear\]\s*design/i.test(t)) profile.designs.push('Bear');
    if (/its design is replaced with \[Child\]/i.test(t)) profile.replaceDesign = 'Child';
    if (/chosen \[Design\]/i.test(t) && host.flags && host.flags.augmentChosenDesign) profile.designs.push(host.flags.augmentChosenDesign);
    if (/revealed card'?s \[Design\]/i.test(t) && host.flags && Array.isArray(host.flags.augmentRevealedDesigns)) profile.designs.push(...host.flags.augmentRevealedDesigns);
  }
  return profile;
}

function effectiveRuleText(state, inst) {
  if (!inst) return '';
  const card = getCard(inst.cardId);
  return ((card && card.effect) || '') + '\n' + grantedRuleText(state, inst);
}

function getKeywords(state, inst) {
  const card = getCard(inst.cardId);
  const a = analyzeCard(card);
  const kw = Object.assign({}, a.keywords);
  const text = card.effect || '';
  // Agony: abilities granted by stacked cards (and the card's own Agony body)
  // can grant keywords to the Stack Master.
  const gtext = grantedRuleText(state, inst).replace(/\{[^}]*\}|\[[^\]]*\]|"[^"]*"/g, ' ');
  if (/\bdefender\b/i.test(gtext) && !/\b(?:not|isn't|is not|can't be|cannot be)\s+(?:a\s+)?defender\b/i.test(gtext)) kw.defender = true;
  if (/\baggressive\b/i.test(gtext) && !/\b(?:not|isn't|is not)\s+(?:an?\s+)?aggressive\b/i.test(gtext)) kw.aggressive = true;
  if (/\bunstoppable\b/i.test(gtext) && !/\b(?:not|isn't|is not)\s+(?:an?\s+)?unstoppable\b/i.test(gtext)) kw.unstoppable = true;
  if (/\bretired\b/i.test(gtext) && !/\b(?:not|isn't|is not)\s+(?:an?\s+)?retired\b/i.test(gtext)) kw.retired = true;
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
  if (/This card is Retired while it has 3 or fewer "Virus" counter/i.test(text) && (inst.counters.virus || 0) <= 3) {
    kw.retired = true;
  }
  if (/While you control another "Nightmare" card on your map-? this card becomes a dEFENDEr/i.test(text)) {
    if (allInPlay(state, inst.owner).some(x => x.uid !== inst.uid && /nightmare/i.test(cardName(x.cardId)))) kw.defender = true;
  }
  if (inst.flags && inst.flags.grantedAggressive) kw.aggressive = true;
  if (inst.flags && inst.flags.grantedUnstoppable) kw.unstoppable = true;
  if (inst.flags && inst.flags.grantedDefender) kw.defender = true;
  const augProfile = augmentHostProfile(inst);
  if (augProfile.text) {
    if (/\bhas the Keyword \{?Bizarre\}?/i.test(augProfile.text)) kw.bizarre = true;
    if (/make it uNSTOPPABLe/i.test(augProfile.text) && inst.flags && inst.flags.augmentUnstoppable) kw.unstoppable = true;
  }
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

function isAttachedZone(zone) {
  return zone === 'wearable' || zone === 'augment';
}

function outerWearable(inst) {
  if (!inst || !inst.wearables || !inst.wearables.length) return null;
  for (let i = inst.wearables.length - 1; i >= 0; i--) {
    const w = inst.wearables[i];
    if (w && w.zone !== 'augment') return w;
  }
  return null;
}

function isOfficeZone(zone) {
  return zone === 'office' || zone === 'office2';
}

function effectiveZoneOf(state, inst) {
  if (!inst) return null;
  if (inst.zone === 'wearable' && inst.hostUid) {
    const host = findInstByUid(state, inst.hostUid);
    if (host) return host.zone;
  }
  if (inst.sharedWithUid) {
    const host = findInstByUid(state, inst.sharedWithUid);
    if (host) return host.zone;
  }
  return inst.zone;
}

function isCharacterCard(card) {
  return !!(card && card.power != null && !isCustomizationCard(card));
}

function costTier(power) {
  if (power == null) return 'none';
  if (power < 0) return 'neg';
  if (power === 0) return 'zero';
  if (power <= 30) return 'low';
  if (power <= 60) return 'mid';
  if (power <= 90) return 'high';
  return 'max';
}

function cardAliases(card) {
  if (!card) return [];
  const out = new Set();
  const name = String(card.name || '');
  const quoted = name.match(/"([^"]+)"/g) || [];
  for (const q of quoted) {
    for (const part of q.replace(/"/g, '').split(/[,/]/)) {
      const v = part.trim();
      if (v) out.add(v);
    }
  }
  if (/\bmangle\b/i.test(name)) { out.add('Funtime Foxy'); out.add('Toy Foxy'); }
  if (/nightmarionne/i.test(name)) out.add('Nightmare Puppet');
  if (/old yellow one/i.test(name)) out.add('Withered Golden Freddy');
  if (/withered golden freddy/i.test(name)) out.add('The Old Yellow One');
  return Array.from(out);
}

function cardTraits(card) {
  if (!card) return [];
  return [card.design || '', card.type || '', ...cardAliases(card)].join(' ').split(/[^A-Za-z0-9]+/).filter(Boolean);
}

/* Resolution-chain scope used by the anti-recursion rule: cards played or
   retrieved from salvage cannot target themselves or another copy with the
   same name in that chain. A top-level action opens a fresh chain; nested
   triggers/effects share it. */
function runResolutionChain(state, fn) {
  if (!state) return fn();
  const top = (state._chainDepth || 0) === 0;
  if (top) state._chainRetrieved = {};
  state._chainDepth = (state._chainDepth || 0) + 1;
  try {
    return fn();
  } finally {
    state._chainDepth = Math.max(0, (state._chainDepth || 1) - 1);
    if (state._chainDepth === 0) state._chainRetrieved = {};
  }
}
