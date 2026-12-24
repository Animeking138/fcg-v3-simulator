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
  for (const z of ['leftHall', 'vent', 'rightHall', 'office', 'office2']) {
    if (pl.slots[z]) {
      add(pl.slots[z]);
      for (const w of (pl.slots[z].wearables || [])) add(w);
    }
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
    stacks: [],
    enteredTurn: state.turnSerial,
    optUses: {},
    flags: {},
    hostUid: null,
  };
  if (card && /is played deactivated/i.test(card.effect || '')) inst.tapped = true;
  return inst;
}

function placeInst(state, p, inst, zone) {
  const pl = state.players[p];
  inst.zone = zone;
  if (zone === 'offMap') pl.offMap.push(inst);
  else if (zone === 'persistent') pl.persistent.push(inst);
  else pl.slots[zone] = inst;
}

function removeInstFromPlay(state, inst) {
  const pl = state.players[inst.owner];
  if (!pl || !inst) return;
  if (inst.zone === 'wearable' && inst.hostUid) {
    const host = findInstByUid(state, inst.hostUid);
    if (host && host.wearables) host.wearables = host.wearables.filter(w => w.uid !== inst.uid);
    return;
  }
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

function maybePassTurn(state, p, spent) {
  if (state.phase !== 'playing' || state.winner !== null) return false;
  if (state.active !== p) return false;
  if (!spent) return false;
  // Relative power <= -10 (10% increments) means the active player overspent.
  const activePower = p === 0 ? -state.gauge * 10 : state.gauge * 10;
  if (activePower <= -10) {
    state.endTurnAfterResolve = true;
    addLog(state, `Power is on ${pName(state, oppOf(p))}'s side — turn passes after the action resolves.`, 'turn');
    endTurn(state, true);
    state.endTurnAfterResolve = false;
    return true;
  }
  return false;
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
  const ownPool = () => allInPlay(state, p).filter(x => x.zone !== 'wearable');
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
  const ownPlay = () => allInPlay(state, p).filter(x => x.zone !== 'wearable');
  const allPlay = () => allInsts(state).filter(x => x.zone !== 'wearable');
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
  if (pl.slots[zone]) return { ok: false, error: `${ZONE_LABEL[zone]} is occupied.` };
  const a = analyzeCard(card);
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
}

function playCard(state, p, handIndex, zone, opts = {}) {
  return runResolutionChain(state, () => playCardInner(state, p, handIndex, zone, opts));
}

function playCardInner(state, p, handIndex, zone, opts = {}) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  if (state.active !== p) return { ok: false, error: 'Not your turn.' };
  const pl = state.players[p];
  if (handIndex < 0 || handIndex >= pl.hand.length) return { ok: false, error: 'Card not in hand.' };
  const cardId = pl.hand[handIndex];
  const card = getCard(cardId);
  if (!card) return { ok: false, error: 'Unknown card.' };
  if (card.power == null) return { ok: false, error: 'This card cannot be played normally.' };
  const allowed = allowedZones(card);
  if (allowed.includes('attach')) zone = 'attach';
  const req = requirementHolds(state, p, card, { zone, targetUid: opts.targetUid, handIndex });
  if (!req.ok) return { ok: false, error: `Requirement not met: ${req.reason}` };
  const check = resolvePlayZone(state, p, card, zone);
  if (!check.ok) return check;
  let host = null;
  if (zone === 'attach') {
    host = opts.targetUid ? findInstByUid(state, opts.targetUid) : null;
    const hostZoneOk = host && (LANES.includes(host.zone) || isOfficeZone(host.zone) || host.zone === 'offMap');
    if (!host || host.owner !== p || !hostZoneOk) {
      return { ok: false, error: 'Choose one of your characters to wear this Costume.' };
    }
  }
  const a = analyzeCard(card);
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
    inst.zone = 'wearable';
    inst.hostUid = host.uid;
    host.wearables.push(inst);
    addLog(state, `${pl.name} plays ${card.name} (Costume) on ${cardName(host.cardId)} for ${card.power}% power.`, 'card');
  } else {
    placeInst(state, p, inst, zone);
    if (giant && giantAdj) {
      inst.span = [zone, giantAdj];
      pl.slots[giantAdj] = inst;
    }
    addLog(state, `${pl.name} plays ${card.name} to ${ZONE_LABEL[zone]} for ${card.power}% power.`, 'card');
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
    maybePassTurn(state, p, state.actionSpent);
  }
  return { ok: true, inst };
}

function destroyCard(state, inst, opts = {}) {
  if (!inst || state.winner !== null) return;
  const card = getCard(inst.cardId);
  if (!card) return;
  if (opts.effect && analyzeCard(card).immuneEffects) {
    addLog(state, `[Blocked] ${card.name} cannot be removed by effects.`, 'anti');
    return;
  }
  state._lastKilledCardId = inst.cardId;
  // Outer Wearable absorbs hits/effects targeting its host first.
  if (!opts.ignoreWearables && inst.wearables && inst.wearables.length) {
    const outer = outerWearable(inst);
    addLog(state, `${cardName(outer.cardId)} (outer Wearable) absorbs the hit meant for ${card.name}.`, 'anti');
    destroyCard(state, outer, Object.assign({}, opts, { ignoreWearables: true, absorbedFor: inst.uid }));
    return;
  }
  // If a host with a worn Costume is destroyed, send remaining wearables to Scrap.
  const worn = (inst.wearables || []).slice();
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
    addLog(state, `${card.name} goes to ${pl.name}'s Scrap pile.`, 'kill');
  }
  for (const w of worn) {
    const wc = getCard(w.cardId);
    if (wc && wc.token) {
      addLog(state, `Token ${wc.name} (worn by ${card.name}) is removed from play.`, 'kill');
    } else {
      pl.discard.push(w.cardId);
      state.killedThisTurn = state.killedThisTurn || [];
      state.killedThisTurn.push({ cardId: w.cardId, owner: pl.idx, byPlayer, turnSerial: state.turnSerial });
      addLog(state, `${cardName(w.cardId)} (worn by ${card.name}) goes to ${pl.name}'s Scrap pile.`, 'kill');
      if (w.owner != null) fireTriggers(state, w.owner, 'whenKilled', w);
    }
  }
  if (opts.byFight && opts.killer) {
    const killerCard = getCard(opts.killer.cardId);
    if (killerCard && /\bAGONY\b/i.test(killerCard.effect || '')) {
      opts.killer.stacks = opts.killer.stacks || [];
      opts.killer.stacks.push({ cardId: inst.cardId, name: card.name });
      addLog(state, `Agony: ${killerCard.name} absorbs ${card.name} as a stack (+1 JP).`, 'trigger');
      fireTriggers(state, opts.killer.owner, 'agony', opts.killer);
    }
  }
  // ON_KILLED only fires when the card is sent from play to Scrap (not tokens/retired/discards).
  if (wentToSalvage) fireTriggers(state, inst.owner, 'whenKilled', inst);
}
