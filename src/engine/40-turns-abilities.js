/* ==========================================================================
   FCG V3 — RULES ENGINE (part 5/5): combat, turns, mulligan, abilities
   ========================================================================== */
function findBlocker(state, attacker, lane) {
  const oppP = oppOf(attacker.owner);
  const opp = state.players[oppP];
  const kwA = getKeywords(state, attacker);
  const laneCard = opp.slots[lane];
  if (laneCard && !laneCard.tapped) {
    const kwL = getKeywords(state, laneCard);
    if (!kwA.unstoppable || kwL.defender) return { inst: laneCard, type: 'lane' };
  }
  // Defender keyword = priority blocking from anywhere (even vs Unstoppable)
  const defs = allInPlay(state, oppP).filter(x =>
    x.uid !== (laneCard && laneCard.uid) && x.zone !== 'wearable' && !x.tapped &&
    getKeywords(state, x).defender && (LANES.includes(x.zone) || x.zone === 'office')
  );
  if (defs.length) {
    defs.sort((a, b) => effectiveJp(state, a) - effectiveJp(state, b));
    return { inst: defs[0], type: 'defender' };
  }
  if (!kwA.unstoppable) {
    const office = opp.slots.office;
    if (office && !office.tapped) return { inst: office, type: 'office' };
  }
  return null;
}

function previewAttack(state, attacker, lane) {
  const blocker = findBlocker(state, attacker, lane);
  const jpA = effectiveJp(state, attacker);
  if (!blocker) return { blocker: null, jpA, jpD: 0, outcome: 'direct' };
  const jpD = effectiveJp(state, blocker.inst);
  let outcome = 'tie';
  if (jpA > jpD) outcome = 'win';
  else if (jpA < jpD) outcome = 'lose';
  return { blocker, jpA, jpD, outcome };
}

function resolveAttack(state, attackerUid, lane) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  if (!LANES.includes(lane)) return { ok: false, error: 'Choose an opponent lane (Left Hall, Vent, or Right Hall).' };
  const attacker = findInstByUid(state, attackerUid);
  if (!attacker) return { ok: false, error: 'Attacker not found.' };
  if (!canAttack(state, attacker)) return { ok: false, error: 'This card cannot attack right now.' };
  const p = attacker.owner;
  const oppP = oppOf(p);
  const aCard = getCard(attacker.cardId);
  addLog(state, `${pName(state, p)}'s ${aCard.name} (JP ${effectiveJp(state, attacker)}) attacks ${ZONE_LABEL[lane]}!`, 'attack');

  fireTriggers(state, p, 'whenAttacking', attacker);
  fireTriggers(state, p, 'beforeAttacking', attacker);
  if (state.winner !== null) return { ok: true };

  const blockerInfo = findBlocker(state, attacker, lane);
  let result = { ok: true, outcome: 'direct' };

  if (blockerInfo) {
    const blocker = blockerInfo.inst;
    const bCard = getCard(blocker.cardId);
    const typeText = blockerInfo.type === 'office' ? 'steps in from the Office to block'
      : blockerInfo.type === 'defender' ? 'blocks from anywhere (Defender)' : 'blocks in the lane';
    addLog(state, `${pName(state, oppP)}'s ${bCard.name} ${typeText}.`, 'fight');
    fireTriggers(state, oppP, 'whenBlocking', blocker);
    fireTriggers(state, p, 'whenFighting', attacker);
    fireTriggers(state, oppP, 'whenFighting', blocker);
    if (state.winner !== null) return { ok: true };
    const jpA = effectiveJp(state, attacker);
    const jpD = effectiveJp(state, blocker);
    addLog(state, `JP comparison: ${aCard.name} ${jpA} vs ${bCard.name} ${jpD}`, 'fight');
    if (jpA > jpD) {
      addLog(state, `${aCard.name} wins the clash! ${bCard.name} is destroyed.`, 'fight');
      destroyCard(state, blocker, { byFight: true, killer: attacker });
      result = { ok: true, outcome: 'win', jpA, jpD };
    } else if (jpA < jpD) {
      addLog(state, `${bCard.name} wins the clash! ${aCard.name} is destroyed.`, 'fight');
      destroyCard(state, attacker, { byFight: true, killer: blocker });
      result = { ok: true, outcome: 'lose', jpA, jpD };
    } else {
      addLog(state, `JP tie (${jpA} vs ${jpD}) — both cards are destroyed!`, 'fight');
      destroyCard(state, blocker, { byFight: true });
      destroyCard(state, attacker, { byFight: true });
      result = { ok: true, outcome: 'tie', jpA, jpD };
    }
  } else {
    addLog(state, `Unblocked attack! Direct hit on ${pName(state, oppP)}.`, 'damage');
    damagePlayer(state, oppP, 1);
    result = { ok: true, outcome: 'direct' };
  }

  if (state.winner === null && findInstByUid(state, attacker.uid)) {
    attacker.tapped = true;
    addLog(state, `${aCard.name} deactivates after attacking.`, 'tap');
    fireTriggers(state, p, 'afterAttacking', attacker);
  }
  return result;
}

function beginTurn(state) {
  if (state.winner !== null) return;
  const p = state.active;
  state.turnSerial++;
  state.turn++;
  state.round = Math.ceil(state.turnSerial / 2);
  state.phase = 'start';
  state.retrievedThisTurn = {};
  state.triggerCounts = {};
  state.triggerDepth = 0;
  state.actionSpent = false;
  addLog(state, `=== Turn ${state.turn}: ${pName(state, p)} ===`, 'turn');

  // Start Phase: mandatory draw (deck-out if empty), then ready cards, then start triggers
  drawCards(state, p, 1);
  if (state.winner !== null) return;

  const own = allInPlay(state, p);
  let readied = 0;
  for (const inst of own) {
    if (inst.tapped) readied++;
    inst.tapped = false;
    inst.tempJp = 0;
    if (inst.flags) {
      inst.flags.grantedAggressive = false;
      inst.flags.grantedUnstoppable = false;
      inst.flags.grantedDefender = false;
    }
  }
  if (readied) addLog(state, `${pName(state, p)} readies ${readied} card(s).`, 'ready');

  // Mandatory start-of-turn triggers (auto-resolved)
  fireTriggers(state, p, 'startTurn', null);
  fireTriggers(state, 0, 'startTurnAny', null);
  fireTriggers(state, 1, 'startTurnAny', null);
  fireTriggers(state, oppOf(p), 'startOpponentTurn', null);
  if (state.winner !== null) return;

  state.phase = 'playing';
  state.aiMemory = { turnSerial: state.turnSerial, plays: 0, abilities: 0, attacks: 0 };
  addLog(state, `${pName(state, p)} — Main Phase.`, 'turn');
}

function endTurn(state, forced = false) {
  if (state.phase !== 'playing' || state.winner !== null) return;
  const p = state.active;
  addLog(state, `${pName(state, p)} ends turn${forced ? ' (forced by Power gauge)' : ''}.`, 'turn');
  fireTriggers(state, p, 'endTurn', null);
  fireTriggers(state, 0, 'endTurnAny', null);
  fireTriggers(state, 1, 'endTurnAny', null);
  // Clean up temporary turn modifiers
  for (const inst of allInsts(state)) {
    inst.tempJp = 0;
    if (inst.flags) {
      inst.flags.grantedAggressive = false;
      inst.flags.grantedUnstoppable = false;
      inst.flags.grantedDefender = false;
    }
  }
  if (state.winner !== null) return;
  state.active = oppOf(p);
  beginTurn(state);
}

function mulligan(state, p, doMulligan) {
  if (state.phase !== 'mulligan') return { ok: false, error: 'Not in mulligan phase.' };
  if (state.mulliganQueue[0] !== p) return { ok: false, error: 'Not your mulligan.' };
  const pl = state.players[p];
  if (doMulligan && !pl.mulliganUsed) {
    pl.deck.push(...pl.hand);
    pl.hand = [];
    pl.deck = shuffleArr(pl.deck);
    pl.mulliganUsed = true;
    for (let i = 0; i < 5 && pl.deck.length; i++) pl.hand.push(pl.deck.pop());
    addLog(state, `${pl.name} takes a mulligan: hand shuffled back and 5 new cards drawn.`, 'turn');
  } else {
    addLog(state, `${pl.name} keeps their opening hand.`, 'turn');
  }
  state.mulliganQueue.shift();
  if (!state.mulliganQueue.length) {
    state.phase = 'playing';
    state.active = 0;
    beginTurn(state);
    return { ok: true, done: true };
  }
  return { ok: true, done: false, next: state.mulliganQueue[0] };
}

function clauseUseKey(state, cl) {
  return cl.either ? 'r' + state.round : 't' + state.turnSerial;
}

function abilityUsesLeft(state, inst, cl) {
  const key = clauseUseKey(state, cl);
  const used = (inst.optUses && inst.optUses[key]) || 0;
  return Math.max(0, (cl.uses || 1) - used);
}

function getValidTargets(state, p, sourceInst, ops) {
  const out = [];
  const seen = new Set();
  const add = (inst) => { if (inst && !seen.has(inst.uid)) { seen.add(inst.uid); out.push(inst); } };
  const all = allInsts(state).filter(x => x.zone !== 'wearable');
  const own = allInPlay(state, p).filter(x => x.zone !== 'wearable');
  const opp = allInPlay(state, oppOf(p)).filter(x => x.zone !== 'wearable');
  for (const op of ops) {
    if (['debuffTarget', 'deactivateTarget', 'destroyTarget'].includes(op.type)) {
      for (const x of all) if (x.uid !== (sourceInst && sourceInst.uid)) add(x);
      if (!out.length) for (const x of all) add(x);
    } else if (['buffTarget', 'reactivateTarget'].includes(op.type)) {
      for (const x of own) add(x);
    } else if (op.type === 'addCounter' && op.scope === 'target') {
      for (const x of all) add(x);
    } else if (op.type === 'removeCounter') {
      for (const x of own) add(x);
    }
  }
  return out;
}

function opsNeedTarget(ops) {
  return ops.some(op =>
    ['debuffTarget', 'deactivateTarget', 'reactivateTarget', 'destroyTarget', 'buffTarget'].includes(op.type) ||
    (op.type === 'addCounter' && op.scope === 'target') ||
    op.type === 'removeCounter'
  );
}

function activateAbility(state, p, uid, clauseIdx, opts = {}) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  if (state.active !== p) return { ok: false, error: 'Not your turn.' };
  const inst = findInstByUid(state, uid);
  if (!inst) return { ok: false, error: 'Card not in play.' };
  if (inst.owner !== p) return { ok: false, error: 'You do not control that card.' };
  const card = getCard(inst.cardId);
  const a = analyzeCard(card);
  const cl = a.clauses[clauseIdx];
  if (!cl || cl.trigger !== 'opt') return { ok: false, error: 'No such activated ability.' };
  if (abilityUsesLeft(state, inst, cl) <= 0) return { ok: false, error: 'Ability already used this turn.' };
  if (inst.tapped && !cl.scrap && /\bdeactivate this card\b/i.test(cl.text)) return { ok: false, error: 'Card is deactivated.' };

  if (opsNeedTarget(cl.ops) && !opts.targetUid) {
    const valid = getValidTargets(state, p, inst, cl.ops);
    if (valid.length) return { ok: false, needsTarget: true, validUids: valid.map(x => x.uid), clauseIdx, uid };
  }
  if (!cl.simple) {
    return { ok: false, needsManual: true, clause: cl, clauseIdx, uid };
  }
  const key = clauseUseKey(state, cl);
  inst.optUses[key] = (inst.optUses[key] || 0) + 1;
  state.actionSpent = false;
  addLog(state, `[Ability] ${card.name} — ${cl.label}: ${cl.text}`, 'trigger');
  executeOps(state, p, cl.ops, inst, { targetUid: opts.targetUid });
  if (cl.scrap) {
    addLog(state, `Scrap: ${card.name} deactivates and is destroyed as a cost.`, 'scrap');
    destroyCard(state, inst, { scrap: true });
  }
  if (state.winner === null) maybePassTurn(state, p, state.actionSpent);
  return { ok: true, executed: true };
}

function resolveManualClause(state, p, uid, clauseIdx, actions = []) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  if (state.active !== p) return { ok: false, error: 'Not your turn.' };
  const inst = findInstByUid(state, uid);
  if (!inst) return { ok: false, error: 'Card not in play.' };
  const card = getCard(inst.cardId);
  const a = analyzeCard(card);
  const cl = a.clauses[clauseIdx];
  if (!cl || cl.trigger !== 'opt') return { ok: false, error: 'No such ability.' };
  if (abilityUsesLeft(state, inst, cl) <= 0) return { ok: false, error: 'Ability already used this turn.' };
  const key = clauseUseKey(state, cl);
  inst.optUses[key] = (inst.optUses[key] || 0) + 1;
  state.actionSpent = false;
  addLog(state, `[Manual Resolve] ${card.name} — ${cl.label}: ${cl.text}`, 'manual');
  const opp = oppOf(p);
  const oppBest = allInPlay(state, opp).filter(x => x.zone !== 'wearable').sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a))[0];
  for (const act of actions) {
    if (state.winner !== null) break;
    if (act === 'auto') executeOps(state, p, cl.ops, inst, {});
    else if (act === 'draw1') drawCards(state, p, 1);
    else if (act === 'gain10') gainPower(state, p, 10, `${card.name}: gain 10%`);
    else if (act === 'heal1') healPlayer(state, p, 1);
    else if (act === 'damage1') damagePlayer(state, opp, 1);
    else if (act === 'buff1') { inst.jpCounters++; addLog(state, `${card.name} gains +1 JP counter.`, 'buff'); }
    else if (act === 'debuff1' && oppBest) { oppBest.jpCounters--; addLog(state, `${cardName(oppBest.cardId)} gets -1 JP counter.`, 'debuff'); }
    else if (act === 'deactivate' && oppBest) { oppBest.tapped = true; addLog(state, `${cardName(oppBest.cardId)} is deactivated.`, 'tap'); }
    else if (act === 'reactivate') { inst.tapped = false; addLog(state, `${card.name} reactivates.`, 'ready'); }
    else if (act === 'virus') addCounterToInst(state, inst, 'Virus', 1);
    else if (act === 'light') addCounterToInst(state, inst, 'Light', 1);
    else if (act === 'musicbox') addCounterToInst(state, inst, 'Music Box', 1);
    else if (act === 'destroy' && oppBest) destroyCard(state, oppBest, { effect: true });
    else if (act === 'scrap') destroyCard(state, inst, { scrap: true });
  }
  if (cl.scrap && (actions.includes('auto') || actions.includes('scrap')) && findInstByUid(state, inst.uid)) {
    destroyCard(state, inst, { scrap: true });
  }
  if (state.winner === null) maybePassTurn(state, p, state.actionSpent);
  return { ok: true };
}

function applyManualAction(state, action, uid) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  const p = state.active;
  const opp = oppOf(p);
  const inst = uid ? findInstByUid(state, uid) : null;
  addLog(state, `[Manual] ${pName(state, p)}: ${action}${inst ? ' on ' + cardName(inst.cardId) : ''}`, 'manual');
  switch (action) {
    case 'draw1': drawCards(state, p, 1); break;
    case 'gain10': gainPower(state, p, 10, `${pName(state, p)} gains 10% (manual)`); break;
    case 'heal1': healPlayer(state, p, 1); break;
    case 'damage1': damagePlayer(state, opp, 1); break;
    case 'buff1': if (inst) { inst.jpCounters++; addLog(state, `${cardName(inst.cardId)} gains +1 JP.`, 'buff'); } break;
    case 'debuff1': if (inst) { inst.jpCounters--; addLog(state, `${cardName(inst.cardId)} gets -1 JP.`, 'debuff'); } break;
    case 'deactivate': if (inst) { inst.tapped = true; addLog(state, `${cardName(inst.cardId)} is deactivated.`, 'tap'); } break;
    case 'reactivate': if (inst) { inst.tapped = false; addLog(state, `${cardName(inst.cardId)} reactivates.`, 'ready'); } break;
    case 'virus': if (inst) addCounterToInst(state, inst, 'Virus', 1); break;
    case 'light': if (inst) addCounterToInst(state, inst, 'Light', 1); break;
    case 'musicbox': if (inst) addCounterToInst(state, inst, 'Music Box', 1); break;
    case 'destroy': if (inst) destroyCard(state, inst, { effect: true }); break;
    default: return { ok: false, error: 'Unknown manual action.' };
  }
  return { ok: true };
}
