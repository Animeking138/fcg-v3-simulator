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
    slots: { leftHall: null, vent: null, rightHall: null, office: null },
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
  for (const z of ['leftHall', 'vent', 'rightHall', 'office']) {
    if (pl.slots[z]) {
      list.push(pl.slots[z]);
      for (const w of (pl.slots[z].wearables || [])) list.push(w);
    }
  }
  for (const x of pl.offMap) {
    list.push(x);
    for (const w of (x.wearables || [])) list.push(w);
  }
  for (const x of pl.persistent) {
    list.push(x);
    for (const w of (x.wearables || [])) list.push(w);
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
    if (host) host.wearables = host.wearables.filter(w => w.uid !== inst.uid);
    return;
  }
  if (inst.zone === 'offMap') {
    pl.offMap = pl.offMap.filter(x => x.uid !== inst.uid);
  } else if (inst.zone === 'persistent') {
    pl.persistent = pl.persistent.filter(x => x.uid !== inst.uid);
  } else if (pl.slots[inst.zone] && pl.slots[inst.zone].uid === inst.uid) {
    pl.slots[inst.zone] = null;
  } else {
    for (const z of Object.keys(pl.slots)) {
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
  const crossed = (p === 0 && state.gauge > 0) || (p === 1 && state.gauge < 0);
  if (crossed) {
    addLog(state, `Power is on ${pName(state, oppOf(p))}'s side — turn passes after the action resolves.`, 'turn');
    endTurn(state, true);
    return true;
  }
  return false;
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
  const slot = state.players[p].slots[zone];
  if (slot) return { ok: false, error: `${ZONE_LABEL[zone]} is occupied.` };
  return { ok: true };
}

function playCard(state, p, handIndex, zone, opts = {}) {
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
  const check = resolvePlayZone(state, p, card, zone);
  if (!check.ok) return check;
  let host = null;
  if (zone === 'attach') {
    host = opts.targetUid ? findInstByUid(state, opts.targetUid) : null;
    if (!host || host.owner !== p || host.zone === 'wearable') {
      return { ok: false, error: 'Choose one of your characters to wear this Costume.' };
    }
  }
  pl.hand.splice(handIndex, 1);
  const inst = createInst(state, cardId, p, zone);
  if (zone === 'attach') {
    inst.zone = 'wearable';
    inst.hostUid = host.uid;
    host.wearables.push(inst);
    addLog(state, `${pl.name} plays ${card.name} (Costume) on ${cardName(host.cardId)} for ${card.power}% power.`, 'card');
  } else {
    placeInst(state, p, inst, zone);
    addLog(state, `${pl.name} plays ${card.name} to ${ZONE_LABEL[zone]} for ${card.power}% power.`, 'card');
  }
  state.actionSpent = false;
  const cost = card.power || 0;
  if (cost > 0) spendPower(state, p, cost, `${pl.name} spends ${cost}% for ${card.name}`);
  else if (cost < 0) gainPower(state, p, -cost, `${pl.name} gains ${-cost}% from ${card.name} (negative cost)`);
  // Fire when-played triggers on the new card (and any friendly listeners)
  fireTriggers(state, p, 'whenPlayed', inst);
  if (state.winner === null) {
    const spent = state.actionSpent && cost > 0;
    maybePassTurn(state, p, spent);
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
  removeInstFromPlay(state, inst);
  const pl = state.players[inst.owner];
  if (card.token) {
    addLog(state, `Token ${card.name} is removed from play.`, 'kill');
  } else if (analyzeCard(card).keywords.retired || opts.retire) {
    pl.retired.push(inst.cardId);
    addLog(state, `${card.name} is Retired (removed from play).`, 'kill');
  } else {
    pl.discard.push(inst.cardId);
    addLog(state, `${card.name} goes to ${pl.name}'s Scrap pile.`, 'kill');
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
  // Last words / death triggers
  fireTriggers(state, inst.owner, 'whenKilled', inst);
}
