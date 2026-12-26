/* ==========================================================================
   FCG V3 — RULES ENGINE (part 3/5): state, gauge, placement, destruction
   ========================================================================== */
function makePlayer(idx, name, isAI, deckIds) {
  return {
    idx, name, isAI,
    deck: shuffleArr(deckIds),
    hand: [],
    discard: [],
    retired: [],
    slots: { leftHall: null, vent: null, rightHall: null, office: null, office2: null },
    offMap: [],
    persistent: [],
    mulliganUsed: false,
  };
}

function createMatch(opts) {
  const format = opts.format === 'limited' ? 'limited' : 'standard';
  const mode = opts.mode === 'hotseat' ? 'hotseat' : 'ai';
  const state = {
    format, mode,
    phase: 'mulligan',
    active: 0,
    turn: 0,
    round: 0,
    turnSerial: 0,
    gauge: 0,
    health: 0,
    winner: null,
    winReason: '',
    players: [
      makePlayer(0, opts.p1Name || 'Player 1', false, opts.p1Deck || []),
      makePlayer(1, opts.p2Name || (mode === 'ai' ? 'AI Opponent' : 'Player 2'), mode === 'ai', opts.p2Deck || []),
    ],
    mulliganQueue: [0, 1],
    log: [],
    logSeq: 1,
    retrievedThisTurn: {},
    killedThisTurn: [],
    salvageHistoryThisTurn: [],
    triggerCounts: {},
    triggerDepth: 0,
    nextUid: 1,
    actionSpent: false,
    aiMemory: { turnSerial: -1, plays: 0, abilities: 0, attacks: 0 },
  };
  addLog(state, `Match created (${format === 'limited' ? 'Limited Credits' : 'Standard'} format, ${mode === 'ai' ? 'vs AI' : 'Hotseat'}).`, 'turn');
  for (let p = 0; p < 2; p++) {
    for (let i = 0; i < 5; i++) {
      if (state.players[p].deck.length) state.players[p].hand.push(state.players[p].deck.pop());
    }
  }
  addLog(state, 'Opening hands dealt: 5 cards each. Mulligan phase.', 'turn');
  return state;
}

function allInPlay(state, p) {
  const pl = state.players[p];
  if (!pl) return [];
  const list = [];
  const seen = new Set();
  const add = (x) => { if (x && !seen.has(x.uid)) { seen.add(x.uid); list.push(x); } };
  const addWithAttachments = (x) => {
    add(x);
    for (const w of (x.wearables || [])) add(w);
    for (const g of (x.sharedGuests || [])) {
      add(g);
      for (const w of (g.wearables || [])) add(w);
    }
  };
  for (const z of ['leftHall', 'vent', 'rightHall', 'office', 'office2']) {
    if (pl.slots[z]) addWithAttachments(pl.slots[z]);
  }
  for (const x of pl.offMap) {
    add(x);
    for (const w of (x.wearables || [])) add(w);
  }
  for (const x of pl.persistent) {
    add(x);
    for (const w of (x.wearables || [])) add(w);
  }
  return list;
}

function allInsts(state) {
  return allInPlay(state, 0).concat(allInPlay(state, 1));
}

function findInstByUid(state, uid) {
  for (const x of allInsts(state)) if (x.uid === uid) return x;
  return null;
}

function createInst(state, cardId, owner, zone) {
  const card = getCard(cardId);
  const inst = {
    uid: 'i' + (state.nextUid++),
    cardId, owner, zone,
    tapped: false,
    jpCounters: 0,
    tempJp: 0,
    counters: {},
    wearables: [],
    sharedGuests: [],
    stacks: [],
    enteredTurn: state.turnSerial,
    optUses: {},
    flags: {},
    hostUid: null,
  };
  if (card && /is played deactivated/i.test(card.effect || '')) {
    inst.tapped = true;
    if (typeof onCardDeactivated === 'function') onCardDeactivated(state, inst);
  }
  return inst;
}

function placeInst(state, p, inst, zone) {
  const pl = state.players[p];
  inst.zone = zone;
  if (zone === 'offMap') pl.offMap.push(inst);
  else if (zone === 'persistent') pl.persistent.push(inst);
  else pl.slots[zone] = inst;
}

function shareHostForCard(state, p, card, zone) {
  const pl = state.players[p];
  if (!pl || !card || !zone || (!LANES.includes(zone) && !isOfficeZone(zone))) return null;
  if (card.token || isCustomizationCard(card)) return null;
  if (!matchesFilter(state, { cardId: card.id }, 'Nightmare')) return null;
  const slot = pl.slots[zone];
  if (!slot) return null;
  if (Array.isArray(slot.sharedGuests) && slot.sharedGuests.length >= 1) return null;
  const hasGas = attachedAugments(slot).some(a => /Nightmare Gas/i.test(cardName(a.cardId)));
  if (!hasGas || !matchesFilter(state, slot, 'Human')) return null;
  return slot;
}

function canShareSlot(state, p, card, zone) {
  return !!shareHostForCard(state, p, card, zone);
}

function setupSharedGuest(state, host, guest) {
  guest.zone = host.zone;
  guest.sharedWithUid = host.uid;
  host.sharedGuests = host.sharedGuests || [];
  host.sharedGuests.push(guest);
}

function promoteSharedGuests(state, host, hostZone) {
  if (!host || !Array.isArray(host.sharedGuests) || !host.sharedGuests.length) return;
  const pl = state.players[host.owner];
  const guests = host.sharedGuests.slice();
  host.sharedGuests = [];
  for (const g of guests) {
    g.sharedWithUid = null;
    if (!pl) continue;
    const zoneKey = hostZone || Object.keys(pl.slots).find(z => pl.slots[z] && pl.slots[z].uid === host.uid);
    if (zoneKey && pl.slots[zoneKey] && pl.slots[zoneKey].uid === host.uid) {
      pl.slots[zoneKey] = g;
      g.zone = zoneKey;
    } else {
      g.zone = 'offMap';
      pl.offMap.push(g);
    }
  }
}

function cleanupRemovedAugment(state, inst, host) {
  if (!inst || inst.zone !== 'augment' || !host) return;
  const cname = cardName(inst.cardId);
  const remaining = (re) => attachedAugments(host).some(a => a.uid !== inst.uid && re.test(cardName(a.cardId)));
  host.flags = host.flags || {};
  if (/Secret Code/i.test(cname) && !remaining(/Secret Code/i)) {
    const bonus = inst.flags && inst.flags.jpBonusApplied ? inst.flags.jpBonusApplied : 0;
    if (bonus) host.jpCounters = (host.jpCounters || 0) - bonus;
    if (inst.flags) inst.flags.jpBonusApplied = 0;
    host.flags.augmentUnstoppable = false;
    host.flags.unblockable = false;
  }
  if (/Monty'?s Claws/i.test(cname) && !remaining(/Monty'?s Claws/i)) host.flags.montyDesign = null;
  if (/Halloween Masks/i.test(cname) && !remaining(/Halloween Masks/i)) host.flags.augmentChosenDesign = null;
  if (/Fazbear Nanobots/i.test(cname) && !remaining(/Fazbear Nanobots/i)) host.flags.augmentRevealedDesigns = [];
}

function removeInstFromPlay(state, inst) {
  const pl = state.players[inst.owner];
  if (!pl || !inst) return;
  if (isAttachedZone(inst.zone) && inst.hostUid) {
    const host = findInstByUid(state, inst.hostUid);
    if (host) {
      if (inst.zone === 'augment') cleanupRemovedAugment(state, inst, host);
      if (host.wearables) host.wearables = host.wearables.filter(w => w.uid !== inst.uid);
    }
    return;
  }
  if (inst.sharedWithUid) {
    const host = findInstByUid(state, inst.sharedWithUid);
    if (host && host.sharedGuests) host.sharedGuests = host.sharedGuests.filter(g => g.uid !== inst.uid);
    inst.sharedWithUid = null;
    return;
  }
  promoteSharedGuests(state, inst);
  if (inst.zone === 'offMap') {
    pl.offMap = pl.offMap.filter(x => x.uid !== inst.uid);
  } else if (inst.zone === 'persistent') {
    pl.persistent = pl.persistent.filter(x => x.uid !== inst.uid);
  }
  // Clear every board slot occupied by this instance (giants span two lanes).
  for (const z of Object.keys(pl.slots)) {
    if (pl.slots[z] && pl.slots[z].uid === inst.uid) pl.slots[z] = null;
  }
  // Also clear ghost references if a giant was stored in an adjacent slot.
  if (inst.span) {
    for (const z of inst.span) {
      if (pl.slots[z] && pl.slots[z].uid === inst.uid) pl.slots[z] = null;
    }
  }
}

/* Host leaves play without being destroyed (bounced/returned to deck): its
   attached Costumes and Augments leave play too, and Springlock Vest still
   punishes the owner for the host leaving play. */
function detachAttachmentsOnLeave(state, host) {
  if (!host || !Array.isArray(host.wearables) || !host.wearables.length) return;
  const hCard = getCard(host.cardId) || {};
  const worn = host.wearables.slice();
  host.wearables = [];
  for (const w of worn) {
    if (!w) continue;
    const wOwner = w.owner != null ? w.owner : host.owner;
    const wpl = state.players[wOwner] || state.players[host.owner];
    const wc = getCard(w.cardId);
    if (wc && /Springlock Vest/i.test(wc.name) && !(w.flags && w.flags.springlockFired)) {
      w.flags = w.flags || {};
      w.flags.springlockFired = true;
      damagePlayer(state, host.owner, 1);
    }
    if (!wc || wc.token) {
      addLog(state, `Token ${wc ? wc.name : cardName(w.cardId)} (attached to ${hCard.name || 'host'}) is removed from play.`, 'kill');
      continue;
    }
    if (wpl) wpl.discard.push(w.cardId);
    addLog(state, `${cardName(w.cardId)} (attached to ${hCard.name || 'host'}) leaves play and goes to ${pName(state, wOwner)}'s Scrap pile.`, 'kill');
    fireTriggers(state, wOwner, 'whenKilled', w);
  }
}

function loseGame(state, p, reason) {
  if (state.winner !== null) return;
  state.winner = oppOf(p);
  state.winReason = reason;
  state.phase = 'gameover';
  const msg = reason === 'deck-out'
    ? `${pName(state, p)} cannot draw (deck-out) and loses! ${pName(state, state.winner)} wins!`
    : reason === 'concede'
      ? `${pName(state, p)} concedes. ${pName(state, state.winner)} wins!`
      : `${pName(state, p)} is eliminated! ${pName(state, state.winner)} wins!`;
  addLog(state, 'GAME OVER: ' + msg, 'gameover');
}

function concede(state, p) {
  if (!state || state.phase === 'gameover' || state.winner !== null) return { ok: false, error: 'Match is already over.' };
  if (p !== 0 && p !== 1) return { ok: false, error: 'Invalid player.' };
  loseGame(state, p, 'concede');
  return { ok: true };
}

function drawCards(state, p, n, opts = {}) {
  const pl = state.players[p];
  let drawn = 0;
  for (let i = 0; i < n; i++) {
    if (state.winner !== null) break;
    if (!pl.deck.length) {
      addLog(state, `${pl.name} must draw but the deck is empty!`, 'gameover');
      loseGame(state, p, 'deck-out');
      break;
    }
    const cid = pl.deck.pop();
    pl.hand.push(cid);
    drawn++;
    if (!opts.silent) addLog(state, `${pl.name} draws ${cardName(cid)}.`, 'draw');
  }
  return drawn;
}

function shiftGauge(state, p, spendPct, label) {
  const before = state.gauge;
  const delta = spendPct / 10;
  if (p === 0) state.gauge += delta;
  else state.gauge -= delta;
  state.gauge = Math.max(-10, Math.min(10, state.gauge));
  const after = state.gauge;
  if (before !== after) powerLog(state, before, after, label);
  return after;
}

function gainPower(state, p, pct, label) {
  return shiftGauge(state, p, -Math.abs(pct), label || `${pName(state, p)} gains ${Math.abs(pct)}%`);
}

function spendPower(state, p, pct, label) {
  state.actionSpent = true;
  return shiftGauge(state, p, pct, label || `${pName(state, p)} pays ${pct}%`);
}

function healPlayer(state, p, n) {
  const before = state.health;
  if (p === 0) state.health = state.health < 0 ? Math.min(0, state.health + n) : state.health;
  else state.health = state.health > 0 ? Math.max(0, state.health - n) : state.health;
  if (state.health !== before) {
    addLog(state, `${pName(state, p)} heals ${n}. Health track: ${fmtSigned(state.health)}`, 'heal');
  } else {
    addLog(state, `${pName(state, p)} heals ${n} (no damage to recover).`, 'heal');
  }
}

function damagePlayer(state, target, n) {
  if (state.winner !== null) return;
  if (target === 0) state.health -= n;
  else state.health += n;
  state.health = Math.max(-6, Math.min(6, state.health));
  addLog(state, `${pName(state, target)} takes ${n} damage! Health track: ${fmtSigned(state.health)}`, 'damage');
  if (state.health <= -6) loseGame(state, 0, 'health');
  else if (state.health >= 6) loseGame(state, 1, 'health');
}

function fmtSigned(n) { return (n > 0 ? '+' : '') + n; }

function activeRelativePower(state, p) {
  if (!state) return 0;
  return p === 0 ? -state.gauge * 10 : state.gauge * 10;
}

function maybePassTurn(state, p, spent) {
  if (state.phase !== 'playing' || state.winner !== null) return false;
  if (state.active !== p) return false;
  // Relative power <= -10 (10% increments) means the active player overspent.
  // This is checked after every action/effect resolves, regardless of whether
  // the action itself spent Power.
  const activePower = activeRelativePower(state, p);
  if (activePower <= -10) {
    state.endTurnAfterResolve = true;
    addLog(state, `Power is on ${pName(state, oppOf(p))}'s side — turn passes after the action resolves.`, 'turn');
    endTurn(state, true);
    state.endTurnAfterResolve = false;
    return true;
  }
  return false;
}

/* When a Master card leaves play, all cards in its STACK are sent to the same
   destination (hand, deck bottom, or salvage). */
function flushStacks(state, inst, dest, ownerP) {
  if (!inst || !Array.isArray(inst.stacks) || !inst.stacks.length) return;
  const p = ownerP != null ? ownerP : inst.owner;
  const pl = state.players[p];
  const cards = inst.stacks.map(e => typeof e === 'string' ? e : (e && e.cardId)).filter(Boolean);
  inst.stacks = [];
  if (!pl || !cards.length) return;
  for (const cid of cards) {
    if (dest === 'hand') pl.hand.push(cid);
    else if (dest === 'deckBottom') pl.deck.unshift(cid);
    else pl.discard.push(cid);
  }
  addLog(state, `${cards.length} stacked card(s) follow ${cardName(inst.cardId)} to ${dest === 'hand' ? 'hand' : dest === 'deckBottom' ? 'the deck bottom' : 'Scrap'}.`, 'card');
}

/* Central notification when a card becomes deactivated/reactivated. Used by
   AUGMENT cards whose delayed effects key off those events (Frosted Over,
   Dream Sphere). */
function onCardDeactivated(state, inst) {
  if (!inst || state.winner !== null) return;
  const augs = attachedAugments(inst);
  for (const aug of augs) {
    if (!aug) continue;
    if (aug.flags && aug.flags.frostedDeadline != null) aug.flags.hostDeactivatedInWindow = true;
    if (!aug.flags || !aug.flags.frostedPendingKill) continue;
    aug.flags.frostedPendingKill = false;
    addLog(state, `${cardName(aug.cardId)}: ${cardName(inst.cardId)} deactivated — the Augment is killed.`, 'kill');
    destroyCard(state, aug, { effect: true, byPlayer: oppOf(aug.owner) });
    if (state.winner !== null) return;
  }
}

function onCardReactivated(state, inst) {
  if (!inst || state.winner !== null) return;
  const augs = attachedAugments(inst);
  for (const aug of augs) {
    if (!aug) continue;
    if (/Dream Sphere/i.test(cardName(aug.cardId))) {
      addLog(state, `Dream Sphere: ${cardName(inst.cardId)} reactivated — the Augment is killed.`, 'kill');
      destroyCard(state, aug, { effect: true, byPlayer: aug.owner });
      if (state.winner !== null) return;
    }
  }
}

function giantPartnerZone(state, p, zone) {
  const pl = state.players[p];
  if (!pl) return null;
  if (LANES.includes(zone)) {
    for (const z of (ADJACENT_LANES[zone] || [])) if (!pl.slots[z]) return z;
    return null;
  }
  if (isOfficeZone(zone)) {
    const other = zone === 'office' ? 'office2' : 'office';
    return !pl.slots[other] ? other : null;
  }
  return null;
}

function augmentClauseText(card) {
  const raw = String((card && card.effect) || '');
  const m = raw.match(/\baugment\s+([\s\S]+)/i);
  if (!m) return '';
  let cl = m[1].split(/\n|\.(?:\s|$)/)[0];
  // Some cards continue the same sentence with an unrelated effect after a
  // comma ("AUGMENT a card in play, Add a "Light" counter ...").
  cl = cl.split(/,\s*(?:that card|it\b|Add|add|when|When|if|If|then|Then)\b/)[0];
  cl = cl.split(/\s*[-–—]\s*(?:if|when)\b/i)[0];
  return cl.trim();
}

function augmentHostEligible(state, p, card, host) {
  if (!card || !host || !analyzeCard(card).keywords.augment) return true;
  if (!LANES.includes(host.zone) && !isOfficeZone(host.zone) && host.zone !== 'offMap') return false;
  if (isAttachedZone(host.zone)) return false;
  if (host.uid && host.zone === 'augment') return false;
  const cl = augmentClauseText(card);
  const low = cl.toLowerCase();
  const wantsOpponent = /\bopponent controls\b|\bopponent'?s card\b/.test(low);
  const restrictedOwner = wantsOpponent || /you control|\byour map\b/.test(low);
  if (wantsOpponent ? host.owner === p : (restrictedOwner && host.owner !== p)) return false;
  if (/\bactive\b/.test(low) && host.tapped) return false;
  const requiresMap = /\bon your map\b|\bon the map\b/.test(low);
  if (requiresMap && !(LANES.includes(host.zone) || isOfficeZone(host.zone))) return false;
  if (/\bcharacter\b/i.test(low)) {
    const hc = getCard(host.cardId);
    if (hc && (hc.power == null || isCustomizationCard(hc))) return false;
  }
  // Exclusion phrases such as 'other than "Glamrock Chica"' or 'without "Monty" in its name'
  const exclusions = [];
  const exRe = /(?:other th[ae]n|without)\s+["']([^"']+)["']/gi;
  let em;
  while ((em = exRe.exec(cl)) !== null) exclusions.push(em[1].trim());
  for (const ex of exclusions) {
    if (matchesFilter(state, host, ex)) return false;
  }
  // Positive trait/name filters from quoted/bracketed words in the AUGMENT sentence.
  let filters = quotedFilters(cl).filter(f => !exclusions.some(ex => f.toLowerCase() === ex.toLowerCase()));
  // "[...] effect"/"{...}" filters that are not traits are handled separately.
  filters = filters.filter(f => !/^per turn$/i.test(f));
  const cardText = String(card.effect || '');
  if (/\{[^}]*per turn[^}]*\}\s*effect/i.test(cardText)) {
    const hostCard = getCard(host.cardId);
    const hostClauses = typeof effectiveClauses === 'function' ? effectiveClauses(state, host) : analyzeCard(hostCard).clauses;
    if (!hostClauses.some(x => x.trigger === 'opt')) return false;
  }
  if (filters.length) {
    const joined = filters.join(' or ');
    if (!matchesFilter(state, host, joined)) return false;
  }
  return true;
}

function chooseAugmentHost(state, p, card) {
  const pool = allInPlay(state, p).concat(allInPlay(state, oppOf(p)))
    .filter(x => x && !isAttachedZone(x.zone) && !x.attachedTo)
    .filter(x => augmentHostEligible(state, p, card, x));
  pool.sort((a, b) => {
    const ao = a.owner === p ? 1 : 0, bo = b.owner === p ? 1 : 0;
    if (ao !== bo) return bo - ao;
    return effectiveJp(state, b) - effectiveJp(state, a);
  });
  return pool[0] || null;
}

function requirementText(cl) {
  return String(cl.text || '').split(/\.\s+(?=[A-Z])/)[0].replace(/\s+to play this card\.?$/i, '').trim();
}

function requirementHolds(state, p, card, opts = {}) {
  if (!card) return { ok: true };
  const a = analyzeCard(card);
  const reqs = (a.triggers && a.triggers.requirement) || [];
  for (const cl of reqs) {
    const reqText = requirementText(cl);
    const demandsWear = /must be played on a card that can(?: it can)? wear/i.test(reqText);
    if (demandsWear) {
      if (opts.zone !== 'attach') return { ok: false, reason: 'Choose a card to wear/host this card.' };
      const host = opts.targetUid ? findInstByUid(state, opts.targetUid) : null;
      if (!host || host.owner !== p) return { ok: false, reason: 'Choose one of your characters to wear this card.' };
      const hostZoneOk = LANES.includes(host.zone) || isOfficeZone(host.zone) || host.zone === 'offMap' || host.zone === 'persistent' || host.zone === 'wearable';
      if (!hostZoneOk) return { ok: false, reason: 'Choose a card in play to host this card.' };
      const wearerReq = String(card.effect || '').match(/can be WORN by\s+([^.\n]+)/i);
      if (wearerReq) {
        const filter = wearerReq[1].replace(/\b(?:a|an|any|the)\b/gi, ' ').trim();
        if (!matchesFilter(state, host, filter)) return { ok: false, reason: `Host must be ${filter}` };
      }
      const wearsReq = String(card.effect || '').match(/may WEAR\s+(?:any\s+)?(.+?)\s+(?:card\s+)?on your map/i);
      if (wearsReq) {
        const raw = wearsReq[1];
        const filters = quotedFilters(raw);
        if (filters.length) {
          if (!filters.every(f => matchesFilter(state, host, f))) return { ok: false, reason: `Host must be ${raw}` };
        } else if (!matchesFilter(state, host, raw)) {
          return { ok: false, reason: `Host must be ${raw}` };
        }
      }
      continue;
    }
    if (!evalRequirementText(state, p, reqText, card, opts)) {
      return { ok: false, reason: reqText };
    }
  }
  return { ok: true };
}

/* Auto-pay the action part of REQUIREMENT clauses (Discard / Kill / Scrap /
   Return) after the requirement has been checked and before the card's Power
   cost is paid, as required by the spec. */
function payRequirementCosts(state, p, card, excludeHandIndex) {
  if (!card) return { ok: true };
  const a = analyzeCard(card);
  const reqs = (a.triggers && a.triggers.requirement) || [];
  const pl = state.players[p];
  const ownPool = () => allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const handPick = (filter, count, unique) => {
    const idxs = [];
    const seen = new Set();
    for (let i = pl.hand.length - 1; i >= 0 && idxs.length < count; i--) {
      const cid = pl.hand[i];
      if (filter && !matchesFilter(state, { cardId: cid }, filter)) continue;
      if (unique) {
        const nm = cardName(cid);
        if (seen.has(nm)) continue;
        seen.add(nm);
      }
      idxs.push(i);
    }
    if (idxs.length < count) return null;
    return idxs.sort((x, y) => y - x);
  };
  const discardPicked = (idxs) => {
    for (const i of idxs) {
      const cid = pl.hand.splice(i, 1)[0];
      pl.discard.push(cid);
      addLog(state, `${pName(state, p)} discards ${cardName(cid)} to satisfy ${card.name}'s requirement.`, 'discard');
    }
  };
  const killInst = (x) => {
    addLog(state, `${pName(state, p)} kills ${cardName(x.cardId)} to satisfy ${card.name}'s requirement.`, 'kill');
    destroyCard(state, x, { effect: true, byPlayer: p });
  };
  const returnPool = (filter) => ownPool().filter(x =>
    matchesFilter(state, x, filter) || (/two sides/i.test(filter) && isTwoSidedCard(getCard(x.cardId))));

  for (const cl of reqs) {
    const rt = requirementText(cl);
    const low = rt.toLowerCase();
    // Wearing and stack placement requirements have no discard/scrap cost;
    // stack placement is performed in placeRequirementStacks after creation.
    if (/must be played on a card that can(?: it can)? wear/i.test(low)) continue;
    if (/add an? .+? and .+? card either in play, from your hand, or from your salvage to this card'?s stack/i.test(low)) continue;
    if (/choose a character on the map add this card to it'?s stack/i.test(low)) continue;
    if (/add this card to an existing stack in play/i.test(low)) continue;
    if (/use an? .+? card in your hand to create a stack with this card as the master/i.test(low)) continue;

    // SCRAP N matching active cards in play.
    let m = low.match(/\bscrap\s+(\d+)\s+([^.]+?)(?:\s+in play)?\s*(?:\.|\bbizarre\b|$)/i);
    if (m) {
      const need = parseInt(m[1], 10);
      const filter = m[2].replace(/\bin play\b/i, '').trim();
      const pool = ownPool().filter(x => !x.tapped && matchesFilter(state, x, filter));
      if (pool.length < need) return { ok: false, error: `Requirement not met: ${rt}` };
      pool.sort((x, y) => effectiveJp(state, x) - effectiveJp(state, y));
      for (const x of pool.slice(0, need)) {
        x.tapped = true;
        if (typeof onCardDeactivated === 'function') onCardDeactivated(state, x);
        addLog(state, `${pName(state, p)} SCRAPs ${cardName(x.cardId)} to satisfy ${card.name}'s requirement.`, 'scrap');
        destroyCard(state, x, { scrap: true, effect: true, byPlayer: p });
      }
      continue;
    }

    // Return N controlled matching cards to hand.
    m = low.match(/\b(?:retuturn|return)\s+(\d+)\s+(.+?)\s+you control\s+to your hand/i);
    if (m) {
      const need = parseInt(m[1], 10);
      const pool = returnPool(m[2]);
      if (pool.length < need) return { ok: false, error: `Requirement not met: ${rt}` };
      pool.sort((x, y) => effectiveJp(state, x) - effectiveJp(state, y));
      for (const x of pool.slice(0, need)) bounceInst(state, x);
      continue;
    }

    // Ruined Eclipse — kill matching controlled cards when not already in salvage.
    if (/card in your salvage/i.test(low) && /may kill cards you control/i.test(low)) {
      const filters = quotedFilters(rt);
      const used = new Set();
      const picks = [];
      for (const f of filters) {
        if (pl.discard.some(cid => matchesFilter(state, { cardId: cid }, f))) continue;
        const found = ownPool().find(x => !used.has(x.uid) && matchesFilter(state, x, f));
        if (!found) return { ok: false, error: `Requirement not met: ${rt}` };
        used.add(found.uid);
        picks.push(found);
      }
      for (const x of picks) killInst(x);
      continue;
    }

    // Kill a "Gregory" and "Glamrock Freddy" (multiple distinct kills).
    if (/^\s*kill\s+a\s+"[^"]+"\s+and\s+"[^"]+"/i.test(low)) {
      const filters = quotedFilters(rt);
      const used = new Set();
      const picks = [];
      for (const f of filters) {
        const found = ownPool().find(x => !used.has(x.uid) && matchesFilter(state, x, f));
        if (!found) return { ok: false, error: `Requirement not met: ${rt}` };
        used.add(found.uid);
        picks.push(found);
      }
      for (const x of picks) killInst(x);
      continue;
    }

    // Discard a ... from hand OR kill one you control.
    if (/(discard\s+.+?from your hand\s+or\s+kill|kill\s+.+?you control\s+or\s+discard)/i.test(low)) {
      const filter = quotedFilters(rt)[0] || (low.match(/\[([^\]]+)\]/) || [])[1] || '';
      const idxs = handPick(filter, 1, false);
      if (idxs) { discardPicked(idxs); continue; }
      const found = ownPool().find(x => matchesFilter(state, x, filter));
      if (!found) return { ok: false, error: `Requirement not met: ${rt}` };
      killInst(found);
      continue;
    }

    // Discard from hand (including count / unique / "with X in play").
    m = rt.match(/\bdiscard\s+(?:a|an|one|(\d+))?\s*(.*?)\s+from\s+your\s+hand/i);
    if (m) {
      const need = m[1] ? parseInt(m[1], 10) : 1;
      const filter = (m[2] || '').replace(/\bunique\b/gi, '').trim();
      const unique = /\bunique\b/i.test(rt);
      const idxs = handPick(filter, need, unique);
      if (!idxs) return { ok: false, error: `Requirement not met: ${rt}` };
      discardPicked(idxs);
      continue;
    }

    // Kill one or more matching controlled cards.
    if (/^\s*kill\b/i.test(low)) {
      const quotes = quotedFilters(rt);
      if (quotes.length > 1 && /\band\b/i.test(low)) {
        const used = new Set();
        const picks = [];
        for (const q of quotes) {
          const found = ownPool().find(x => !used.has(x.uid) && matchesFilter(state, x, q));
          if (!found) return { ok: false, error: `Requirement not met: ${rt}` };
          used.add(found.uid);
          picks.push(found);
        }
        for (const x of picks) killInst(x);
        continue;
      }
      const filter = quotes.length ? quotes[0] : ((low.match(/kill\s+(?:a|an|one|\d+)?\s*(.+?)(?:\s+you control|$)/) || [])[1] || '');
      const found = ownPool().find(x => matchesFilter(state, x, filter));
      if (!found) return { ok: false, error: `Requirement not met: ${rt}` };
      killInst(found);
      continue;
    }
  }
  return { ok: true };
}

function placeRequirementStacks(state, p, card, inst) {
  if (!card || !inst) return;
  const a = analyzeCard(card);
  const reqs = (a.triggers && a.triggers.requirement) || [];
  const pl = state.players[p];
  const ownPlay = () => allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const allPlay = () => allInsts(state).filter(x => !isAttachedZone(x.zone));
  const cardOf = x => getCard(x.cardId) || {};
  const pushEntry = (host, cid) => {
    host.stacks = host.stacks || [];
    host.stacks.push({ cardId: cid, name: cardName(cid) });
  };
  for (const cl of reqs) {
    const rt = requirementText(cl);
    const low = rt.toLowerCase();
    if (/add an? .+? and .+? card either in play, from your hand, or from your salvage to this card'?s stack/i.test(low)) {
      const filters = quotedFilters(rt).slice(0, 2);
      const entries = [];
      const selfKey = antiRecursionKey(card);
      pl.hand.forEach((cid, idx) => { if (antiRecursionKey(getCard(cid)) !== selfKey) entries.push({ kind: 'hand', idx, cardId: cid }); });
      pl.discard.forEach((cid, idx) => { if (antiRecursionKey(getCard(cid)) !== selfKey) entries.push({ kind: 'discard', idx, cardId: cid }); });
      ownPlay().forEach(x => {
        if (x.uid !== inst.uid && antiRecursionKey(getCard(x.cardId)) !== selfKey) entries.push({ kind: 'inst', cardId: x.cardId, inst: x });
      });
      const used = new Set();
      let added = 0;
      for (const f of filters) {
        const ei = entries.findIndex((e, i) => !used.has(i) && matchesFilter(state, { cardId: e.cardId }, f));
        if (ei < 0) continue;
        used.add(ei);
        const e = entries[ei];
        let cid = e.cardId;
        if (e.kind === 'hand') {
          const idx = pl.hand.indexOf(cid);
          if (idx >= 0) pl.hand.splice(idx, 1);
        } else if (e.kind === 'discard') {
          const idx = pl.discard.indexOf(cid);
          if (idx >= 0) pl.discard.splice(idx, 1);
        } else if (e.kind === 'inst') {
          if (e.inst.stacks && e.inst.stacks.length) {
            inst.stacks = (inst.stacks || []).concat(e.inst.stacks);
            added += e.inst.stacks.length;
          }
          removeInstFromPlay(state, e.inst);
        }
        pushEntry(inst, cid);
        added++;
        addLog(state, `${cardName(cid)} is added to ${card.name}'s STACK.`, 'card');
      }
      if (added > 0) drawCards(state, p, added);
      if (state.health < 0) healPlayer(state, p, Math.abs(state.health));
      continue;
    }
    if (/choose a character on the map add this card to it'?s stack/i.test(low)) {
      const hosts = allPlay().filter(x => {
        const c = cardOf(x);
        return c && c.power != null && !isCustomizationCard(c);
      }).sort((x, y) => {
        const ox = x.owner === p ? 1 : 0, oy = y.owner === p ? 1 : 0;
        if (ox !== oy) return oy - ox;
        return effectiveJp(state, y) - effectiveJp(state, x);
      });
      const host = hosts[0];
      if (host) {
        removeInstFromPlay(state, inst);
        pushEntry(host, inst.cardId);
        inst.zone = 'stack';
        inst.hostUid = host.uid;
        addLog(state, `${card.name} is added to ${cardName(host.cardId)}'s STACK.`, 'card');
      }
      continue;
    }
    if (/add this card to an existing stack in play/i.test(low)) {
      const hosts = allPlay().filter(x => x.uid !== inst.uid && Array.isArray(x.stacks) && x.stacks.length > 0)
        .sort((x, y) => (y.owner === p ? 1 : 0) - (x.owner === p ? 1 : 0));
      const host = hosts[0];
      if (host) {
        removeInstFromPlay(state, inst);
        pushEntry(host, inst.cardId);
        inst.zone = 'stack';
        inst.hostUid = host.uid;
        addLog(state, `${card.name} is added to ${cardName(host.cardId)}'s STACK.`, 'card');
      }
      continue;
    }
    if (/use an? .+? card in your hand to create a stack with this card as the master/i.test(low)) {
      let idx = -1;
      for (let i = pl.hand.length - 1; i >= 0; i--) {
        const c = getCard(pl.hand[i]) || {};
        if (matchesFilter(state, { cardId: pl.hand[i] }, '"Afton" or "Trap"') ||
            /\bAGONY\b/i.test(c.effect || '') ||
            (analyzeCard(c).clauses || []).some(x => x.trigger === 'agony')) { idx = i; break; }
      }
      if (idx >= 0) {
        const cid = pl.hand.splice(idx, 1)[0];
        pushEntry(inst, cid);
        addLog(state, `${cardName(cid)} is placed in ${card.name}'s STACK.`, 'card');
      }
      continue;
    }
  }
}

/* Resolve an AUGMENT customization attaching to its qualifying host. Each
   card's attach clause is implemented deterministically; the augment stays
   attached as equipment and shares its host's fate. */
function resolveAugmentAttach(state, p, augInst, host) {
  if (!augInst || !host || state.winner !== null) return;
  const card = getCard(augInst.cardId) || {};
  const text = card.effect || '';
  const hostCard = getCard(host.cardId) || {};
  const pl = state.players[p];
  augInst.flags = augInst.flags || {};
  host.flags = host.flags || {};
  addLog(state, `[Augment] ${card.name} attaches to ${cardName(host.cardId)}.`, 'buff');

  // Secret Code: 1-9-8-7
  if (/Give that card \+1 JP and make it uNSTOPPABLe if it has 6 or more JP now/i.test(text)) {
    const wasUnstoppable = getKeywords(state, host).unstoppable;
    host.jpCounters = (host.jpCounters || 0) + 1;
    augInst.flags.jpBonusApplied = (augInst.flags.jpBonusApplied || 0) + 1;
    if (effectiveJp(state, host) >= 6) {
      host.flags.augmentUnstoppable = true;
      addLog(state, `${cardName(host.cardId)} gains +1 JP and is Unstoppable (JP ${effectiveJp(state, host)}).`, 'buff');
      if (wasUnstoppable) {
        host.flags.unblockable = true;
        addLog(state, `${cardName(host.cardId)} cannot be blocked by anything.`, 'buff');
      }
    } else {
      addLog(state, `${cardName(host.cardId)} gains +1 JP (JP ${effectiveJp(state, host)}).`, 'buff');
    }
  }

  // Royal Lantern / The Blade Of Light: add a Light counter to the host.
  if (/AUGMENT[^]*Add a "Light" counter to that card/i.test(text) || /Add a "Light" counter to that card and it gains \+1 JP/i.test(text)) {
    addCounterToInst(state, host, 'Light', 1);
  }

  // Controlled Shock: deactivate host; setup SCRAP-to-reactivate next turn.
  if (/AUGMENT an active "Funtime" card in play\. Deactivate that card/i.test(text)) {
    host.tapped = true;
    if (typeof onCardDeactivated === 'function') onCardDeactivated(state, host);
    augInst.flags.controlledShock = true;
    augInst.flags.controlledShockFromTurn = host.owner === state.active ? state.turnSerial + 2 : state.turnSerial + 1;
    host.flags.controlledShockAug = augInst.uid;
    host.flags.skipReady = true;
    addLog(state, `${cardName(host.cardId)} is deactivated by Controlled Shock.`, 'tap');
  }

  // What Can We Use?: remember when it was played; the host's death grants power.
  if (/If it'?s killed on the turn this card is played[^A-Za-z]*Gain 20%/i.test(text)) {
    augInst.flags.playedTurnSerial = state.turnSerial;
    augInst.flags.whatCanWeUse = true;
  }

  // All Of Those Little Souls: persists through opponent's turn.
  if (/AUGMENT a card you control until the end of your opponent's turn/i.test(text)) {
    augInst.flags.untilOpponentEnd = true;
  }

  // Halloween Masks: choose a design present on another card in play.
  if (/Choose a \[Design\] from other existing cards in play/i.test(text)) {
    const designs = [];
    for (const x of allInsts(state)) {
      if (x.uid === host.uid || isAttachedZone(x.zone)) continue;
      const xc = getCard(x.cardId) || {};
      if (xc.design) designs.push(xc.design);
      const prof = augmentHostProfile(x);
      for (const d of prof.designs) designs.push(d);
    }
    const chosen = designs.find(Boolean) || 'Animatronic';
    host.flags.augmentChosenDesign = chosen;
    augInst.flags.chosenDesign = chosen;
    addLog(state, `Halloween Masks chooses [${chosen}] for ${cardName(host.cardId)}.`, 'buff');
  }

  // Give Gift Give Life / El Chip's Curse / replacement saves are handled in destroyCard.
  if (/when a the chosen card would be killed send this to the salvage instead/i.test(text)) {
    augInst.flags.saveHost = true;
  }

  // Roxy's Eyes / Cursed Freddy Mask granted clauses are exposed via effectiveClauses.
  if (/You may change that effect to read/i.test(text)) {
    augInst.flags.grantedClause = 'ONCE PER TURN: Gain 10% Power';
  }

  // Monty's Claws: choose a Design; host gets +1 JP while fighting it.
  if (/\+1 JP while fighting all cards with a \[Design\] of your choice/i.test(text)) {
    const countMap = new Map();
    for (const x of allInsts(state)) {
      if (x.uid === host.uid || isAttachedZone(x.zone)) continue;
      const d = (getCard(x.cardId) || {}).design;
      if (!d) continue;
      const weight = x.owner !== host.owner ? 2 : 1;
      countMap.set(d, (countMap.get(d) || 0) + weight);
    }
    const chosen = Array.from(countMap.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || 'Animatronic';
    host.flags.montyDesign = chosen;
    augInst.flags.montyDesign = chosen;
    addLog(state, `Monty's Claws chooses [${chosen}] for ${cardName(host.cardId)}.`, 'buff');
  }

  // V.A.N.N.I. Mask: move a Human host off the map, remembering its space.
  if (/AUGMENT a \[Human\] you control on the map & move it outside of the map/i.test(text)) {
    const orig = host.zone;
    if (orig !== 'offMap') {
      promoteSharedGuests(state, host, orig);
      for (const z of Object.keys(pl.slots)) if (pl.slots[z] && pl.slots[z].uid === host.uid) pl.slots[z] = null;
      if (orig === 'persistent') pl.persistent = pl.persistent.filter(x => x.uid !== host.uid);
      host.zone = 'offMap';
      if (!pl.offMap.includes(host)) pl.offMap.push(host);
      host.flags.vananniOriginalZone = orig;
      augInst.flags.vananni = true;
      addLog(state, `${cardName(host.cardId)} is moved off the map by V.A.N.N.I. Mask (was ${ZONE_LABEL[orig] || orig}).`, 'card');
    }
  }

  // Fox's Curse: counters equal to host cost / 10%.
  if (/Add a counter to this card for every 10% of its play cost/i.test(text)) {
    const n = Math.max(0, Math.floor((hostCard.power || 0) / 10));
    augInst.counters = augInst.counters || {};
    augInst.counters.blank = n;
    addLog(state, `${card.name} gains ${n} counter(s).`, 'counter');
  }

  // Dream Sphere: deactivate host; start-of-turn choice handled in beginTurn.
  if (/AUGMENT a \[Human\] on your map and deactivate it/i.test(text)) {
    host.tapped = true;
    if (typeof onCardDeactivated === 'function') onCardDeactivated(state, host);
    augInst.flags.dreamSphere = true;
    host.flags.dreamSphereAug = augInst.uid;
    addLog(state, `${cardName(host.cardId)} is deactivated by Dream Sphere.`, 'tap');
  }

  // Fazbear Nanobots: reveal a card in hand and adopt its Design.
  if (/AUGMENT a card in play- then reveal card in your hand/i.test(text)) {
    let cid = null;
    for (let i = pl.hand.length - 1; i >= 0; i--) {
      const hc = getCard(pl.hand[i]);
      if (hc && hc.design) { cid = pl.hand[i]; break; }
    }
    if (cid == null && pl.hand.length) cid = pl.hand[pl.hand.length - 1];
    const rc = cid != null ? getCard(cid) : null;
    if (rc) {
      addLog(state, `${pl.name} reveals ${rc.name} for Fazbear Nanobots.`, 'archive');
      if (rc.design) {
        host.flags.augmentRevealedDesigns = host.flags.augmentRevealedDesigns || [];
        host.flags.augmentRevealedDesigns.push(rc.design);
      }
    }
  }

  // El Chip's Curse: counters equal to counters on host.
  if (/Add counters to this card for every counter currently on that card/i.test(text)) {
    const sum = Object.values(host.counters || {}).reduce((a, b) => a + (b || 0), 0) + (host.jpCounters || 0);
    augInst.counters = augInst.counters || {};
    augInst.counters.blank = Math.max(0, sum);
    addLog(state, `${card.name} gains ${Math.max(0, sum)} counter(s).`, 'counter');
    if (state.winner === null) maybeKillElChipCurseZero(state, augInst);
  }

  // Frosted Over: if the host does not deactivate by the end of its owner's
  // next turn, it cannot attack, block, or use effects until their next turn.
  if (/AUGMENT a card in play- if that card doesn'?t deactivate by the end of its owner'?s next turn/i.test(text)) {
    host.flags.frostedOverAug = augInst.uid;
    augInst.flags.frostedDeadline = state.turn + (host.owner === state.active ? 2 : 1);
    augInst.flags.hostDeactivatedInWindow = false;
  }

  // Sound Illusion Disk / Springlock Vest / Nightmare Gas / The Monty Within /
  // Roxy's Eyes / Chica's Voice Box / Galaxy Mask are exposed continuously via
  // augmentHostProfile() and effectiveClauses().
}

/* End-of-turn upkeep for attached AUGMENT cards. */
function processAugmentEndTurn(state, p) {
  for (const inst of allInsts(state).slice()) {
    if (state.winner !== null) return;
    if (inst.zone !== 'augment' || !inst.hostUid) continue;
    const host = findInstByUid(state, inst.hostUid);
    if (!host) continue;
    const card = getCard(inst.cardId) || {};
    const text = card.effect || '';
    // Frosted Over: if the host did not deactivate by the end of its owner's
    // next turn, lock it out of attacking, blocking, and effects until its
    // owner's following turn.
    if (inst.flags && inst.flags.frostedDeadline != null && host.owner === p && state.turn >= inst.flags.frostedDeadline) {
      if (!inst.flags.hostDeactivatedInWindow) {
        host.flags = host.flags || {};
        host.flags.frostedLocked = true;
        inst.flags.frostedPendingKill = true;
        inst.flags.frostedTriggered = true;
        addLog(state, `${card.name}: ${cardName(host.cardId)} never deactivated — it cannot attack, block, or use effects until its next turn.`, 'debuff');
      } else {
        addLog(state, `${card.name}: ${cardName(host.cardId)} deactivated in time — its effect does not trigger.`, 'info');
      }
      inst.flags.frostedDeadline = null;
    }
    if (inst.flags && inst.flags.untilOpponentEnd && oppOf(inst.owner) === p) {
      destroyCard(state, inst, { effect: true, byPlayer: oppOf(inst.owner) });
      continue;
    }
    if (/At the end of your oppenent'?s turn if you don'?t control a "Charlie" or a "Puppet" card- kill this card/i.test(text) && oppOf(inst.owner) === p) {
      const has = allInPlay(state, inst.owner).some(x => !isAttachedZone(x.zone) && matchesFilter(state, x, 'Charlie or Puppet'));
      if (!has) {
        addLog(state, `Give Gift Give Life: no Charlie or Puppet controlled — ${card.name} is killed.`, 'kill');
        destroyCard(state, inst, { effect: true, byPlayer: oppOf(inst.owner) });
      }
      continue;
    }
    if (/At the end of their turn add a -1 JP counter to it\. When that card has 0 JP kill it/i.test(text) && host.owner === p) {
      host.jpCounters = (host.jpCounters || 0) - 1;
      addLog(state, `${cardName(host.cardId)} gets -1 JP from ${card.name} (JP now ${effectiveJp(state, host)}).`, 'debuff');
      if (effectiveJp(state, host) <= 0) {
        const killedCardId = host.cardId;
        const hOwner = host.owner;
        destroyCard(state, host, { effect: true, byPlayer: inst.owner });
        const stackHost = allInsts(state).find(x => !isAttachedZone(x.zone) && Array.isArray(x.stacks) && x.stacks.length);
        if (stackHost) {
          const dpl = state.players[hOwner];
          const idx = dpl.discard.lastIndexOf(killedCardId);
          if (idx >= 0) {
            dpl.discard.splice(idx, 1);
            stackHost.stacks.push({ cardId: killedCardId, name: cardName(killedCardId) });
            addLog(state, `${cardName(killedCardId)} is added to ${cardName(stackHost.cardId)}'s STACK by ${card.name}.`, 'card');
          }
        }
      }
    }
  }
}

/* Start-of-turn upkeep for attached AUGMENT cards. */
function processAugmentStartTurn(state, p) {
  for (const inst of allInsts(state).slice()) {
    if (state.winner !== null) return;
    if (inst.zone !== 'augment' || !inst.hostUid) continue;
    const host = findInstByUid(state, inst.hostUid);
    if (!host || host.owner !== p) continue;
    const card = getCard(inst.cardId) || {};
    const text = card.effect || '';
    inst.counters = inst.counters || {};
    if (/start of your turn:?\s*remove a counter from this card/i.test(text)) {
      if ((inst.counters.blank || 0) <= 0) {
        if (/kill both it & the Augmented card/i.test(text)) {
          destroyCard(state, host, { effect: true, byPlayer: inst.owner });
          if (state.winner === null && findInstByUid(state, inst.uid)) destroyCard(state, inst, { effect: true, byPlayer: inst.owner });
        } else {
          destroyCard(state, inst, { effect: true, byPlayer: inst.owner });
        }
        continue;
      }
      inst.counters.blank = (inst.counters.blank || 0) - 1;
      addLog(state, `${card.name} loses a counter (now ${inst.counters.blank}).`, 'counter');
      if ((inst.counters.blank || 0) <= 0) {
        if (/kill both it & the Augmented card/i.test(text)) {
          destroyCard(state, host, { effect: true, byPlayer: inst.owner });
          if (state.winner === null && findInstByUid(state, inst.uid)) destroyCard(state, inst, { effect: true, byPlayer: inst.owner });
        } else if (/When it has no counters anymore kill this card/i.test(text)) {
          destroyCard(state, inst, { effect: true, byPlayer: inst.owner });
        }
      }
      continue;
    }
    if (/At the start of your turn you may choose not to reactivate it- if you do draw 1 card/i.test(text)) {
      if (!host.tapped) {
        destroyCard(state, inst, { effect: true, byPlayer: inst.owner });
      } else if (!state.players[inst.owner].deck.length) {
        addLog(state, `Dream Sphere: ${cardName(host.cardId)} reactivates instead of drawing from an empty deck.`, 'ready');
        host.tapped = false;
        if (typeof onCardReactivated === 'function') onCardReactivated(state, host);
      } else {
        drawCards(state, inst.owner, 1);
        const hasMoon = allInPlay(state, inst.owner).some(x => !isAttachedZone(x.zone) && matchesFilter(state, x, 'Moon'));
        if (hasMoon && state.winner === null) gainPower(state, inst.owner, 20, 'Dream Sphere');
        addLog(state, `Dream Sphere keeps ${cardName(host.cardId)} deactivated and draws 1.`, 'draw');
      }
      continue;
    }
    if (/START OF YOUR TURN: Flip a coin\. If tails- the chosen card must attack/i.test(text)) {
      const heads = Math.random() < 0.5;
      addLog(state, `The Monty Within flips ${heads ? 'heads' : 'tails'}.`, 'trigger');
      host.flags = host.flags || {};
      if (!heads) {
        host.flags.grantedAggressive = true;
        host.flags.canAttackActiveThisTurn = true;
        host.flags.mustAttackThisTurn = true;
      } else {
        host.flags.canAttackActiveThisTurn = false;
        host.flags.mustAttackThisTurn = false;
      }
      continue;
    }
  }
}

function resolvePlayZone(state, p, card, zone) {
  if (!card) return { ok: false, error: 'Unknown card.' };
  const allowed = allowedZones(card);
  if (zone === 'attach') {
    if (!allowed.includes('attach')) return { ok: false, error: 'This card is not a Wearable/Costume.' };
    return { ok: true };
  }
  if (!allowed.includes(zone)) return { ok: false, error: `Cannot be played to ${ZONE_LABEL[zone] || zone}.` };
  if (zone === 'offMap' || zone === 'persistent') return { ok: true };
  const pl = state.players[p];
  const a = analyzeCard(card);
  if (pl.slots[zone]) {
    if (a.keywords.giant || !shareHostForCard(state, p, card, zone)) {
      return { ok: false, error: `${ZONE_LABEL[zone]} is occupied.` };
    }
  }
  if (a.keywords.giant && (LANES.includes(zone) || isOfficeZone(zone)) && !giantPartnerZone(state, p, zone)) {
    return { ok: false, error: 'Giant cards need two adjacent open spaces.' };
  }
  return { ok: true };
}

function applyBizarreOnPlay(state, p, card, a) {
  if (!card || !a || !a.keywords || !a.keywords.bizarre) return;
  const pl = state.players[p];
  if (!pl || !pl.hand.length) return;
  let idx = 0;
  let worst = Infinity;
  for (let i = 0; i < pl.hand.length; i++) {
    const c = getCard(pl.hand[i]);
    const sc = (c ? (c.jp || 0) * 10 - (c.power || 0) * 0.1 : 0);
    if (sc < worst) { worst = sc; idx = i; }
  }
  const cid = pl.hand.splice(idx, 1)[0];
  pl.discard.push(cid);
  addLog(state, `Bizarre: ${pl.name} discards ${cardName(cid)} to gain 20% Power.`, 'discard');
  gainPower(state, p, 20, `${pl.name} Bizarre trigger`);
  // Galaxy Mask: when you play a character and use its Bizarre effect, you
  // may deactivate the augmented character to return a character from salvage.
  if (!isCharacterCard(card)) return;
  const galaxy = allInsts(state).find(x => x.zone === 'augment' && x.owner === p &&
    /Galaxy Mask/i.test(cardName(x.cardId)));
  if (galaxy && galaxy.hostUid) {
    const host = findInstByUid(state, galaxy.hostUid);
    if (host && !host.tapped) {
      let sidx = -1;
      for (let i = pl.discard.length - 1; i >= 0; i--) {
        const c = getCard(pl.discard[i]);
        if (isCharacterCard(c) && !c.token) { sidx = i; break; }
      }
      if (sidx >= 0) {
        const back = pl.discard.splice(sidx, 1)[0];
        pl.hand.push(back);
        host.tapped = true;
        if (typeof onCardDeactivated === 'function') onCardDeactivated(state, host);
        addLog(state, `Galaxy Mask: ${cardName(host.cardId)} deactivates to return ${cardName(back)} from Scrap to hand.`, 'trigger');
      }
    }
  }
}

function playCard(state, p, handIndex, zone, opts = {}) {
  return runResolutionChain(state, () => playCardInner(state, p, handIndex, zone, opts));
}

function playCardInner(state, p, handIndex, zone, opts = {}) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  if (state.active !== p) return { ok: false, error: 'Not your turn.' };
  if (activeRelativePower(state, p) < 0) {
    maybePassTurn(state, p);
    return { ok: false, error: 'Power is on your opponent\'s side — turn passes.' };
  }
  const pl = state.players[p];
  if (handIndex < 0 || handIndex >= pl.hand.length) return { ok: false, error: 'Card not in hand.' };
  const cardId = pl.hand[handIndex];
  const card = getCard(cardId);
  if (!card) return { ok: false, error: 'Unknown card.' };
  if (card.power == null) return { ok: false, error: 'This card cannot be played normally.' };
  const allowed = allowedZones(card);
  if (allowed.includes('attach')) zone = 'attach';
  const a = analyzeCard(card);
  let host = null;
  if (zone === 'attach') {
    if (a.keywords.augment) {
      host = opts.targetUid ? findInstByUid(state, opts.targetUid) : chooseAugmentHost(state, p, card);
      if (!host || !augmentHostEligible(state, p, card, host)) {
        return { ok: false, error: 'Choose a qualifying card to Augment.' };
      }
    } else {
      host = opts.targetUid ? findInstByUid(state, opts.targetUid) : null;
      const hostZoneOk = host && (LANES.includes(host.zone) || isOfficeZone(host.zone) || host.zone === 'offMap');
      if (!host || host.owner !== p || !hostZoneOk) {
        return { ok: false, error: 'Choose one of your characters to wear this Costume.' };
      }
    }
  }
  const req = requirementHolds(state, p, card, { zone, targetUid: host ? host.uid : opts.targetUid, handIndex });
  if (!req.ok) return { ok: false, error: `Requirement not met: ${req.reason}` };
  const check = resolvePlayZone(state, p, card, zone);
  if (!check.ok) return check;
  const oneShot = isOneShotCustomization(card);
  const giant = !!a.keywords.giant && (LANES.includes(zone) || isOfficeZone(zone));
  const giantAdj = giant ? giantPartnerZone(state, p, zone) : null;
  pl.hand.splice(handIndex, 1);
  const paidReq = payRequirementCosts(state, p, card);
  if (!paidReq.ok) {
    pl.hand.splice(handIndex, 0, cardId);
    return { ok: false, error: paidReq.error || 'Requirement cost could not be paid.' };
  }
  const inst = createInst(state, cardId, p, zone);
  if (zone === 'attach') {
    inst.zone = a.keywords.augment ? 'augment' : 'wearable';
    inst.hostUid = host.uid;
    inst.hostOwner = host.owner;
    host.wearables.push(inst);
    addLog(state, `${pl.name} plays ${card.name} (${a.keywords.augment ? 'Augment' : 'Costume'}) on ${cardName(host.cardId)} for ${card.power}% power.`, 'card');
  } else {
    const shareHost = shareHostForCard(state, p, card, zone);
    if (shareHost) {
      setupSharedGuest(state, shareHost, inst);
      addLog(state, `${pl.name} plays ${card.name} into ${ZONE_LABEL[zone]} sharing space with ${cardName(shareHost.cardId)} (Nightmare Gas) for ${card.power}% power.`, 'card');
    } else {
      placeInst(state, p, inst, zone);
      if (giant && giantAdj) {
        inst.span = [zone, giantAdj];
        pl.slots[giantAdj] = inst;
      }
      addLog(state, `${pl.name} plays ${card.name} to ${ZONE_LABEL[zone]} for ${card.power}% power.`, 'card');
    }
  }
  placeRequirementStacks(state, p, card, inst);
  state.actionSpent = false;
  const cost = card.power || 0;
  if (cost > 0) spendPower(state, p, cost, `${pl.name} spends ${cost}% for ${card.name}`);
  else if (cost < 0) gainPower(state, p, -cost, `${pl.name} gains ${-cost}% from ${card.name} (negative cost)`);

  // BIZARRE: optional discard from hand on play to gain +20% Power (automatic).
  applyBizarreOnPlay(state, p, card, a);

  // Fire when-played triggers on the new card (and any friendly listeners)
  fireTriggers(state, p, 'whenPlayed', inst);

  // AUGMENT equipment stays attached; its attach effects resolve on the host now.
  if (a.keywords.augment && state.winner === null) {
    resolveAugmentAttach(state, p, inst, host);
  }

  // One-shot Customizations resolve their passive effect, then go to Scrap.
  if (oneShot && state.winner === null) {
    const ops = a.ops || [];
    if (ops.length) executeOps(state, p, ops, inst, {});
    if (state.winner === null) {
      removeInstFromPlay(state, inst);
      pl.discard.push(cardId);
      addLog(state, `${card.name} resolves and goes to ${pl.name}'s Scrap pile.`, 'card');
    }
  }
  if (state.winner === null) {
    maybePassTurn(state, p);
  }
  return { ok: true, inst };
}

/* Return a V.A.N.N.I. Mask host to its original map slot (or any open map
   slot, or Scrap if none is open) when the Mask leaves play. */
function restoreVananniHost(state, augInst, host) {
  if (!host || host.zone !== 'offMap') return;
  const pl = state.players[host.owner];
  if (!pl) return;
  const orig = host.flags && host.flags.vananniOriginalZone;
  let dest = null;
  if (orig && (LANES.includes(orig) || isOfficeZone(orig)) && !pl.slots[orig]) dest = orig;
  if (!dest) dest = ['leftHall', 'vent', 'rightHall', 'office', 'office2'].find(z => !pl.slots[z]) || null;
  pl.offMap = pl.offMap.filter(x => x.uid !== host.uid);
  if (dest) {
    placeInst(state, host.owner, host, dest);
    host.zone = dest;
    addLog(state, `V.A.N.N.I. Mask: ${cardName(host.cardId)} returns to ${ZONE_LABEL[dest]}.`, 'ready');
  } else {
    removeInstFromPlay(state, host);
    host.zone = 'offMap';
    pl.discard.push(host.cardId);
    addLog(state, `V.A.N.N.I. Mask: no open space — ${cardName(host.cardId)} goes to Scrap.`, 'kill');
  }
}

/* Royal Lantern: when the augmented card attacks or blocks, add a "Light"
   counter to an adjacent card (deterministic: first adjacent friendly card). */
function addRoyalLanternLight(state, host, contextLabel) {
  if (!host || !Array.isArray(host.wearables)) return;
  const lantern = attachedAugments(host).find(a => /Royal Lantern/i.test(cardName(a.cardId)));
  if (!lantern) return;
  const pl = state.players[host.owner];
  let target = null;
  if (pl && LANES.includes(host.zone)) {
    const i = LANES.indexOf(host.zone);
    for (const z of [LANES[i - 1], LANES[i + 1]].filter(Boolean)) {
      if (pl.slots[z]) { target = pl.slots[z]; break; }
    }
  }
  if (!target) {
    target = allInPlay(state, host.owner).find(x => x.uid !== host.uid && !isAttachedZone(x.zone));
  }
  if (target) {
    addCounterToInst(state, target, 'Light', 1);
    addLog(state, `${cardName(lantern.cardId)} (${contextLabel}) adds a Light counter to ${cardName(target.cardId)}.`, 'counter');
  }
}

function maybeKillElChipCurseZero(state, augInst) {
  if (!augInst || state.winner !== null) return;
  if (!findInstByUid(state, augInst.uid)) return;
  const card = getCard(augInst.cardId);
  if (!card || !/El Chip'?s Curse/i.test(card.name || '')) return;
  const cnt = Object.values(augInst.counters || {}).reduce((a, b) => a + (b || 0), 0);
  if (cnt > 0) return;
  const host = augInst.hostUid ? findInstByUid(state, augInst.hostUid) : null;
  addLog(state, `${card.name} has no counters — it and the Augmented card are killed.`, 'kill');
  if (host) destroyCard(state, host, { effect: true, byPlayer: augInst.owner });
  if (state.winner === null && findInstByUid(state, augInst.uid)) {
    destroyCard(state, augInst, { effect: true, byPlayer: augInst.owner });
  }
}

/* Chica's Voice Box: once per either turn the augmented card's owner may pay
   30% to negate an opponent's effect that targets that card. */
function tryNegateChicaVoiceBox(state, target, effectPlayer) {
  if (!target || state.winner !== null) return false;
  if (effectPlayer != null && effectPlayer === target.owner) return false;
  for (const aug of attachedAugments(target)) {
    if (!aug || aug.owner !== target.owner) continue;
    const at = (getCard(aug.cardId) || {}).effect || '';
    if (!/when that card would be targeted with an effect you can pay 30% to negate it/i.test(at)) continue;
    aug.flags = aug.flags || {};
    if (aug.flags.negateRound === state.round) continue;
    aug.flags.negateRound = state.round;
    spendPower(state, aug.owner, 30, `${cardName(aug.cardId)} negates an effect on ${cardName(target.cardId)}`);
    addLog(state, `${cardName(aug.cardId)} pays 30% to negate the effect targeting ${cardName(target.cardId)}.`, 'trigger');
    return true;
  }
  return false;
}

function destroyCard(state, inst, opts = {}) {
  if (!inst || state.winner !== null) return;
  const card = getCard(inst.cardId);
  if (!card) return;

  // Attached AUGMENT cards can have their own leave-play rules.
  const isAugmentInst = inst.zone === 'augment';
  if (isAugmentInst) {
    const text = card.effect || '';
    const host = inst.hostUid ? findInstByUid(state, inst.hostUid) : null;
    if (host && inst.flags && inst.flags.jpBonusApplied) {
      host.jpCounters = (host.jpCounters || 0) - inst.flags.jpBonusApplied;
      inst.flags.jpBonusApplied = 0;
      if (/Secret Code/i.test(card.name || '')) {
        const other = attachedAugments(host).some(a => a.uid !== inst.uid && /Secret Code/i.test(cardName(a.cardId)));
        if (!other) {
          host.flags = host.flags || {};
          host.flags.augmentUnstoppable = false;
          host.flags.unblockable = false;
        }
      }
    }
    if (inst.flags && inst.flags.vananni && host) {
      restoreVananniHost(state, inst, host);
    }
    if (/Springlock Vest/i.test(card.name) || /the owner of it takes 1 damage/i.test(text)) {
      inst.flags = inst.flags || {};
      const dmgOwner = host ? host.owner : (inst.hostOwner != null ? inst.hostOwner : inst.owner);
      if (!inst.flags.springlockFired) {
        inst.flags.springlockFired = true;
        damagePlayer(state, dmgOwner, 1);
      }
    }
  }

  if (opts.effect && analyzeCard(card).immuneEffects) {
    addLog(state, `[Blocked] ${card.name} cannot be removed by effects.`, 'anti');
    return;
  }

  // Outer Wearable absorbs hits/effects targeting its host first. Augment
  // equipment is not a Costume and never absorbs hits.
  if (!opts.ignoreWearables && !isAugmentInst && inst.wearables && inst.wearables.length) {
    const outer = outerWearable(inst);
    if (outer) {
      addLog(state, `${cardName(outer.cardId)} (outer Wearable) absorbs the hit meant for ${card.name}.`, 'anti');
      destroyCard(state, outer, Object.assign({}, opts, { ignoreWearables: true, absorbedFor: inst.uid }));
      return;
    }
  }

  // Replacement effects from attached AUGMENT equipment when the host would
  // be killed/removed.
  if (!isAugmentInst && !opts.bypassAugReplace) {
    const augs = attachedAugments(inst);
    // Chica's Voice Box: once per either turn, pay 30% to negate an effect
    // targeting the augmented card.
    if (opts.effect && tryNegateChicaVoiceBox(state, inst, opts.byPlayer)) return;
    // Give Gift Give Life: send this to Scrap instead of the chosen card.
    for (const aug of augs) {
      const at = (getCard(aug.cardId) || {}).effect || '';
      if (/when a the chosen card would be killed send this to the salvage instead/i.test(at)) {
        addLog(state, `${cardName(aug.cardId)} is sent to Scrap instead of ${card.name}.`, 'anti');
        destroyCard(state, aug, { effect: true, byPlayer: opts.byPlayer, bypassAugReplace: true });
        return;
      }
    }
    // El Chip's Curse: SCRAP this card to negate the death (and kill itself
    // too if it has more counters than the killer's JP x2). Only a character
    // killer triggers this protection.
    for (const aug of augs) {
      const at = (getCard(aug.cardId) || {}).effect || '';
      const killerCard = opts.killer ? getCard(opts.killer.cardId) : null;
      if (/SCRAP this card to negate that death instead/i.test(at) && opts.killer && isCharacterCard(killerCard)) {
        aug.flags = aug.flags || {};
        if (!aug.flags.negateUsed) {
          aug.flags.negateUsed = true;
          const cnt = Object.values(aug.counters || {}).reduce((a, b) => a + (b || 0), 0);
          const killerJp = effectiveJp(state, opts.killer);
          destroyCard(state, aug, { scrap: true, effect: true, byPlayer: opts.byPlayer, bypassAugReplace: true });
          addLog(state, `${cardName(aug.cardId)} SCRAPs itself to negate the death of ${card.name}.`, 'anti');
          if (!(cnt > killerJp * 2)) return;
          addLog(state, `${cardName(aug.cardId)} had ${cnt} counters (> ${killerJp * 2}) — ${card.name} is still killed.`, 'kill');
        }
      }
    }
    // Halloween Masks: a card of the chosen Design killing the host kills the
    // Mask instead.
    for (const aug of augs) {
      const at = (getCard(aug.cardId) || {}).effect || '';
      if (/would kill the Augmented card you must kill this card instead/i.test(at) && opts.killer) {
        const chosen = (aug.flags && aug.flags.chosenDesign) || (inst.flags && inst.flags.augmentChosenDesign);
        if (chosen && matchesFilter(state, opts.killer, chosen)) {
          addLog(state, `Halloween Masks: ${cardName(aug.cardId)} is killed instead of ${card.name}.`, 'anti');
          destroyCard(state, aug, { effect: true, byPlayer: opts.byPlayer, bypassAugReplace: true });
          return;
        }
      }
    }
  }

  state._lastKilledCardId = inst.cardId;
  const worn = (inst.wearables || []).slice();

  // Springlock Vest: when the host leaves play, its owner takes 1 damage.
  if (!isAugmentInst) {
    for (const w of worn) {
      if (/Springlock Vest/i.test(cardName(w.cardId))) {
        w.flags = w.flags || {};
        if (!w.flags.springlockFired) {
          w.flags.springlockFired = true;
          damagePlayer(state, inst.owner, 1);
        }
      }
    }
    // All Of Those Little Souls: an effect killing a [Child] adds +1 JP to the
    // augmented card while this Customization is in play.
    if (opts.effect && matchesFilter(state, inst, 'Child')) {
      for (const w of allInsts(state).slice()) {
        if (!w || w.zone !== 'augment' || !/All Of Those Little Souls/i.test(cardName(w.cardId))) continue;
        const h = w.hostUid ? findInstByUid(state, w.hostUid) : null;
        if (h && h.uid !== inst.uid && findInstByUid(state, h.uid)) {
          h.jpCounters = (h.jpCounters || 0) + 1;
          addLog(state, `${cardName(w.cardId)} gives ${cardName(h.cardId)} +1 JP after an effect killed a Child.`, 'buff');
        }
      }
    }
  }

  // Royal Lantern: augmented character killed a card with a Virus counter.
  if (opts.killer && (((inst.counters || {}).virus) || 0) > 0) {
    const killerAugs = attachedAugments(opts.killer);
    for (const aug of killerAugs) {
      if (/Royal Lantern/i.test(cardName(aug.cardId))) {
        const pool = allInsts(state).filter(x => x.uid !== inst.uid && !isAttachedZone(x.zone));
        const t = pool.find(x => !((x.counters || {}).light)) || pool[0];
        if (t) {
          addCounterToInst(state, t, 'Light', 1);
          addLog(state, `${cardName(aug.cardId)} adds a Light counter to ${cardName(t.cardId)}.`, 'counter');
        }
      }
    }
  }

  // The Fox's Curse: when an opponent's card kills the augmented [Fox],
  // kill that card too.
  if (opts.killer && (opts.byFight || opts.effect) && opts.killer.owner !== inst.owner && !opts.ignoreFoxCurse && (opts._foxDepth || 0) < 3) {
    const fox = worn.find(w => /The Fox's Curse/i.test(cardName(w.cardId)));
    if (fox && findInstByUid(state, opts.killer.uid)) {
      addLog(state, `${cardName(fox.cardId)} takes ${cardName(opts.killer.cardId)} down with it.`, 'kill');
      destroyCard(state, opts.killer, {
        effect: true, byPlayer: inst.owner, _foxDepth: (opts._foxDepth || 0) + 1,
      });
    }
  }

  // If a host with a worn Costume/Augment is destroyed, send remaining attached
  // cards to Scrap, and send any STACK cards to the same destination.
  // Preserve the stack contents for this resolution so Agony-triggered
  // ON_KILLED abilities from stacked cards can still fire after removal.
  inst._frozenStackCards = Array.isArray(inst.stacks) ? inst.stacks.slice() : [];
  flushStacks(state, inst, 'salvage');
  removeInstFromPlay(state, inst);
  const pl = state.players[inst.owner];
  let wentToSalvage = false;
  const byPlayer = opts.killer ? opts.killer.owner : (opts.byPlayer != null ? opts.byPlayer : inst.owner);
  if (card.token) {
    addLog(state, `Token ${card.name} is removed from play.`, 'kill');
  } else {
    pl.discard.push(inst.cardId);
    wentToSalvage = true;
    state.killedThisTurn = state.killedThisTurn || [];
    state.killedThisTurn.push({
      cardId: inst.cardId,
      owner: inst.owner,
      byPlayer,
      turnSerial: state.turnSerial,
    });
    state.salvageHistoryThisTurn = state.salvageHistoryThisTurn || [];
    state.salvageHistoryThisTurn.push({
      cardId: inst.cardId,
      owner: inst.owner,
      byPlayer,
      turnSerial: state.turnSerial,
    });
    addLog(state, `${card.name} goes to ${pl.name}'s Scrap pile.`, 'kill');
  }
  for (const w of worn) {
    const wc = getCard(w.cardId);
    const wOwner = w.owner != null ? w.owner : inst.owner;
    const wpl = state.players[wOwner] || pl;
    if (w.zone === 'augment' && /What Can We Use\?/i.test(cardName(w.cardId))) {
      const sameTurn = w.flags && w.flags.playedTurnSerial === state.turnSerial;
      gainPower(state, wOwner, sameTurn ? 20 : 10, `${cardName(w.cardId)} (host killed ${sameTurn ? 'this turn' : 'later'})`);
    }
    if (wc && wc.token) {
      addLog(state, `Token ${wc.name} (worn by ${card.name}) is removed from play.`, 'kill');
    } else {
      wpl.discard.push(w.cardId);
      state.killedThisTurn = state.killedThisTurn || [];
      state.killedThisTurn.push({ cardId: w.cardId, owner: wOwner, byPlayer, turnSerial: state.turnSerial });
      state.salvageHistoryThisTurn = state.salvageHistoryThisTurn || [];
      state.salvageHistoryThisTurn.push({ cardId: w.cardId, owner: wOwner, byPlayer, turnSerial: state.turnSerial });
      addLog(state, `${cardName(w.cardId)} (worn by ${card.name}) goes to ${wpl.name}'s Scrap pile.`, 'kill');
      fireTriggers(state, wOwner, 'whenKilled', w);
    }
  }
  // ON_KILLED only fires when the card is sent from play to Scrap (not tokens/retired/discards).
  if (wentToSalvage) {
    // WITH LIGHT (e.g. Fury Glamrock Freddy): when one of your cards with a Light
    // counter is killed while this continuous clause is active, return it to hand
    // (or gain 10% if returning is not possible), automatically.
    if (((inst.counters || {}).light || 0) > 0) {
      const lightSrc = allInsts(state).find(x =>
        x.uid !== inst.uid && x.owner === inst.owner && activeWithClauses(state, x, 'withLight').some(cl =>
          /when one of your cards with a ["']?light["']? counter is killed/i.test(cl.text || ''))
      );
      if (lightSrc && !card.token) {
        const idx = pl.discard.lastIndexOf(inst.cardId);
        if (idx >= 0) pl.discard.splice(idx, 1);
        pl.hand.push(inst.cardId);
        addLog(state, `${cardName(lightSrc.cardId)} (With Light) returns ${card.name} to ${pl.name}'s hand.`, 'trigger');
      } else if (lightSrc) {
        gainPower(state, lightSrc.owner, 10, `${cardName(lightSrc.cardId)} (With Light)`);
      }
    }
    fireTriggers(state, inst.owner, 'whenKilled', inst);
  }
  inst._frozenStackCards = null;
}
