/* ==========================================================================
   FCG V3 — RULES ENGINE (part 5/5): combat, turns, mulligan, abilities
   ========================================================================== */
function attackSourceLanes(state, attacker, chosenLane) {
  if (!attacker) return [];
  const card = getCard(attacker.cardId);
  const a = card ? analyzeCard(card) : null;
  const kw = getKeywords(state, attacker);
  const giant = (a && a.keywords.giant) || kw.giant;
  // Worn Wearables fight from their host's lane/office space but act independently.
  const zone = effectiveZoneOf(state, attacker) || attacker.zone;
  if (giant) {
    let lanes = [];
    if (Array.isArray(attacker.span) && attacker.span.length >= 2) {
      lanes = attacker.span.filter(z => LANES.includes(z)).slice(0, 2);
    } else {
      const own = state.players[attacker.owner];
      const adj = ADJACENT_LANES[zone] || [];
      const partner = adj.find(z => own && own.slots[z] === attacker);
      if (partner) lanes = [zone, partner];
      else if (LANES.includes(zone)) lanes = [zone];
    }
    if (lanes.length) return lanes;
    // A Giant occupying the two Office slots chooses one lane when it attacks.
    if (isOfficeZone(zone)) return LANES.includes(chosenLane) ? [chosenLane] : [];
    return [];
  }
  if (isOfficeZone(zone)) {
    if (LANES.includes(chosenLane)) return [chosenLane];
    return [];
  }
  if (LANES.includes(zone)) return [zone];
  return [];
}

function laneBlockerFor(state, slot) {
  if (!slot) return null;
  const outer = outerWearable(slot);
  if (outer) {
    // The outer Wearable absorbs hits first; the host and Wearable act
    // independently, so either may block while ready.
    if (!outer.tapped) return outer;
    if (!slot.tapped) return slot;
    return null;
  }
  return slot.tapped ? null : slot;
}

function findBlocker(state, attacker, lane, opts = {}) {
  const oppP = oppOf(attacker.owner);
  const opp = state.players[oppP];
  const kwA = getKeywords(state, attacker);
  const sourceLanes = attackSourceLanes(state, attacker, lane);

  // 1) Straight-line opposing front-row slots (mirrored across the table).
  for (const src of sourceLanes) {
    const targetZone = OPPOSING_LANE[src] || src;
    const slot = opp.slots[targetZone];
    const blocker = laneBlockerFor(state, slot);
    if (blocker) {
      const kwL = getKeywords(state, blocker);
      if (!kwA.unstoppable || kwL.defender) {
        return { inst: blocker, type: 'lane', lane: targetZone, host: slot.uid };
      }
    }
  }

  // 2) Defender keyword: global priority blocker anywhere on the board (overrides Unstoppable).
  const defs = allInPlay(state, oppP).filter(x =>
    x.zone !== 'wearable' && !x.tapped &&
    getKeywords(state, x).defender && (LANES.includes(x.zone) || isOfficeZone(x.zone))
  );
  if (defs.length) {
    defs.sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
    for (const d of defs) {
      const bInst = laneBlockerFor(state, d);
      if (bInst) return { inst: bInst, type: 'defender', host: d.uid };
    }
  }

  // 3) Office slots: both offices are always reachable once past the front row.
  if (!kwA.unstoppable) {
    let officeZones = OFFICE_ZONES.filter(z => opp.slots[z]);
    if (opts.officeZone && officeZones.includes(opts.officeZone)) {
      officeZones = [opts.officeZone].concat(officeZones.filter(z => z !== opts.officeZone));
    }
    const candidates = [];
    for (const z of officeZones) {
      const slot = opp.slots[z];
      const blocker = laneBlockerFor(state, slot);
      if (blocker) candidates.push({ inst: blocker, type: 'office', officeZone: z, host: slot.uid });
    }
    if (candidates.length) {
      candidates.sort((a, b) => effectiveJp(state, b.inst) - effectiveJp(state, a.inst));
      return candidates[0];
    }
  }
  return null;
}

function targetInAttackPath(state, attacker, sourceLanes, target) {
  if (!target) return { ok: false, reason: 'Target not found.' };
  const oppP = oppOf(attacker.owner);
  if (target.owner !== oppP) return { ok: false, reason: 'Target is not an opponent card.' };
  if (target.zone !== 'wearable' && target.zone !== 'offMap' && target.zone !== 'persistent') {
    // ignore cards hosted under wearables
  }
  const opp = state.players[oppP];
  const targetZone = effectiveZoneOf(state, target) || target.zone;
  if (LANES.includes(targetZone)) {
    if (!sourceLanes.some(s => (OPPOSING_LANE[s] || s) === targetZone)) {
      return { ok: false, reason: 'Target is not in the attack path.' };
    }
    return { ok: true };
  }
  if (isOfficeZone(targetZone)) {
    // Front-row cards in the opposing lanes protect the office behind them.
    for (const s of sourceLanes) {
      const z = OPPOSING_LANE[s] || s;
      const slot = opp.slots[z];
      if (laneBlockerFor(state, slot)) return { ok: false, reason: 'Front-row card protects the Office.' };
    }
    return { ok: true };
  }
  return { ok: false, reason: 'Target is not in the attack path.' };
}

function previewAttack(state, attacker, lane, opts = {}) {
  const sourceLanes = attackSourceLanes(state, attacker, lane);
  const jpA = effectiveJp(state, attacker);
  const card = getCard(attacker.cardId) || {};
  const text = card.effect || '';
  if (opts.targetUid) {
    const t = findInstByUid(state, opts.targetUid);
    const chk = targetInAttackPath(state, attacker, sourceLanes, t);
    if (chk.ok && t) {
      const kwAtk = getKeywords(state, attacker);
      if (t.tapped) {
        if (kwAtk.giant || (card && analyzeCard(card).keywords.giant)) {
          const b = findBlocker(state, attacker, lane, opts);
          if (b) {
            const jpD = effectiveJp(state, b.inst);
            return { blocker: b, jpA, jpD, outcome: jpA > jpD ? 'win' : jpA < jpD ? 'lose' : 'tie' };
          }
          return { blocker: null, jpA, jpD: 0, outcome: 'direct', pickoff: t.uid };
        }
        // An active Office card protects the other Office slot (unless Unstoppable).
        const tZone = effectiveZoneOf(state, t) || t.zone;
        if (isOfficeZone(tZone) && !kwAtk.unstoppable) {
          const opp = state.players[oppOf(attacker.owner)];
          const other = OFFICE_ZONES.find(z => z !== tZone);
          const otherSlot = other ? opp.slots[other] : null;
          const bob = laneBlockerFor(state, otherSlot);
          if (bob) {
            const jpD = effectiveJp(state, bob);
            return { blocker: { inst: bob, type: 'office', officeZone: other, host: otherSlot.uid }, jpA, jpD,
              outcome: jpA > jpD ? 'win' : jpA < jpD ? 'lose' : 'tie' };
          }
        }
        return { blocker: { inst: t, type: 'pickoff' }, jpA, jpD: effectiveJp(state, t), outcome: 'pickoff' };
      }
      const bInst = outerWearable(t) || t;
      const jpD = effectiveJp(state, bInst);
      const outcome = jpA > jpD ? 'win' : jpA < jpD ? 'lose' : 'tie';
      return { blocker: { inst: bInst, type: 'target' }, jpA, jpD, outcome };
    }
  }
  if (/can only attack directly/i.test(text)) return { blocker: null, jpA, jpD: 0, outcome: 'direct' };
  const blocker = findBlocker(state, attacker, lane, opts);
  if (!blocker) {
    const giant = getKeywords(state, attacker).giant || !!(card && analyzeCard(card).keywords.giant);
    const pick = giant ? findGiantPickoff(state, attacker, sourceLanes) : null;
    return { blocker: null, jpA, jpD: 0, outcome: 'direct', pickoff: pick ? pick.uid : undefined };
  }
  const jpD = effectiveJp(state, blocker.inst);
  let outcome = 'tie';
  if (jpA > jpD) outcome = 'win';
  else if (jpA < jpD) outcome = 'lose';
  return { blocker, jpA, jpD, outcome };
}

function findGiantPickoff(state, attacker, sourceLanes) {
  const oppP = oppOf(attacker.owner);
  const opp = state.players[oppP];
  const candidates = [];
  for (const z of LANES.concat(OFFICE_ZONES)) {
    const inst = opp.slots[z];
    if (inst && inst.tapped) {
      const chk = targetInAttackPath(state, attacker, sourceLanes, inst);
      if (chk.ok) candidates.push(inst);
    }
  }
  candidates.sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  return candidates[0] || null;
}

function resolveAttack(state, attackerUid, lane, opts = {}) {
  return runResolutionChain(state, () => resolveAttackInner(state, attackerUid, lane, opts));
}

function resolveAttackInner(state, attackerUid, lane, opts = {}) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  const attacker = findInstByUid(state, attackerUid);
  if (!attacker) return { ok: false, error: 'Attacker not found.' };
  const forced = (state._forcedDepth || 0) > 0 || !!opts.forced;
  if (!canAttack(state, attacker, { ignoreRetired: forced })) return { ok: false, error: 'This card cannot attack right now.' };
  // The lane argument always names the attacker's own source lane. Front-row
  // cards must use their own lane; Office attackers choose one; Giants use
  // every lane in their two-slot span.
  const card0 = getCard(attacker.cardId);
  const isGiant = !!(card0 && analyzeCard(card0).keywords.giant);
  const attackerZone = effectiveZoneOf(state, attacker) || attacker.zone;
  let sourceLane = lane;
  if (isOfficeZone(attackerZone)) {
    if (!LANES.includes(lane)) return { ok: false, error: 'Office attackers must choose a lane to attack down.' };
    sourceLane = lane;
  } else if (LANES.includes(attackerZone)) {
    if (isGiant) {
      const spanLanes = Array.isArray(attacker.span) && attacker.span.length ? attacker.span.filter(z => LANES.includes(z)) : [attackerZone];
      if (LANES.includes(lane) && !spanLanes.includes(lane)) {
        return { ok: false, error: 'Giant attackers must attack down their occupied lanes.' };
      }
      sourceLane = attackerZone;
    } else {
      if (LANES.includes(lane) && lane !== attackerZone) {
        return { ok: false, error: 'Front-row attackers must attack straight ahead down their lane.' };
      }
      if (lane != null && !LANES.includes(lane) && lane !== attackerZone) {
        return { ok: false, error: 'Invalid attack lane.' };
      }
      sourceLane = attackerZone;
    }
  }
  const sourceLanes = attackSourceLanes(state, attacker, sourceLane);
  if (!sourceLanes.length) return { ok: false, error: 'Choose an attack lane (Left Hall, Vent, or Right Hall).' };
  const p = attacker.owner;
  const oppP = oppOf(p);
  const aCard = getCard(attacker.cardId);
  const pathLabel = sourceLanes.map(s => ZONE_LABEL[OPPOSING_LANE[s] || s]).join(' + ');
  // Validate an explicit target before declaring the attack or firing triggers.
  let targetInst = null;
  if (opts.targetUid) {
    targetInst = findInstByUid(state, opts.targetUid);
    const chk = targetInAttackPath(state, attacker, sourceLanes, targetInst);
    if (!chk.ok) return { ok: false, error: chk.reason };
  }
  addLog(state, `${pName(state, p)}'s ${aCard.name} (JP ${effectiveJp(state, attacker)}) attacks ${pathLabel}!`, 'attack');

  fireTriggers(state, p, 'whenAttacking', attacker);
  fireTriggers(state, p, 'beforeAttacking', attacker);
  if (state.winner !== null) return { ok: true };

  const giantAtt = isGiant;
  let blockerInfo = null;
  let pickoff = null;
  let giantPickoff = null;
  if (targetInst) {
    const t = targetInst;
    if (giantAtt) {
      if (t.tapped) giantPickoff = t;
      else blockerInfo = { inst: outerWearable(t) || t, type: 'target', host: t.uid };
    } else if (t.tapped) {
      // An active Office card protects the other Office slot.
      const tZone = effectiveZoneOf(state, t) || t.zone;
      if (isOfficeZone(tZone) && !getKeywords(state, attacker).unstoppable) {
        const other = OFFICE_ZONES.find(z => z !== tZone);
        const otherSlot = other ? state.players[oppP].slots[other] : null;
        const bob = laneBlockerFor(state, otherSlot);
        if (bob) blockerInfo = { inst: bob, type: 'office', officeZone: other, host: otherSlot.uid };
      }
      if (!blockerInfo) pickoff = t;
    } else {
      blockerInfo = { inst: outerWearable(t) || t, type: 'target', host: t.uid };
    }
  }
  if (!pickoff && !blockerInfo) {
    const cardText = aCard.effect || '';
    let found = null;
    if (/can only attack directly/i.test(cardText)) found = null;
    else found = findBlocker(state, attacker, sourceLane, opts);
    if (giantAtt && found) {
      // Any single blocker in either path stops the whole Giant attack.
      blockerInfo = found;
    } else if (giantAtt && opts.targetUid && giantPickoff) {
      // A targeted deactivated card is still stopped by any active blocker.
      blockerInfo = found;
    } else if (found) {
      blockerInfo = found;
    } else if (giantAtt) {
      const autoPick = giantPickoff || findGiantPickoff(state, attacker, sourceLanes);
      if (autoPick) giantPickoff = autoPick;
    }
  }
  if (giantAtt && blockerInfo) giantPickoff = null;
  let result = { ok: true, outcome: 'direct' };

  if (pickoff) {
    addLog(state, `${aCard.name} strikes deactivated ${cardName(pickoff.cardId)} directly!`, 'fight');
    destroyCard(state, pickoff, { byFight: true, killer: attacker });
    result = { ok: true, outcome: 'pickoff', target: pickoff.cardId };
  } else if (blockerInfo) {
    const blocker = blockerInfo.inst;
    const bCard = getCard(blocker.cardId);
    const typeText = blockerInfo.type === 'office' ? 'steps in from the Office to block'
      : blockerInfo.type === 'defender' ? 'blocks from anywhere (Defender)'
      : blockerInfo.type === 'target' ? 'is targeted in the attack path'
      : 'blocks in the lane';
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
    const jpA = effectiveJp(state, attacker);
    if (/can't attack directly/i.test(aCard.effect || '') && !/can only attack directly/i.test(aCard.effect || '')) {
      addLog(state, `${aCard.name} cannot attack directly — no damage dealt.`, 'info');
      result = { ok: true, outcome: 'blocked-direct', jpA };
    } else {
      addLog(state, `Unblocked attack! Direct hit on ${pName(state, oppP)} for ${jpA} damage.`, 'damage');
      if (jpA > 0) damagePlayer(state, oppP, jpA);
      result = { ok: true, outcome: 'direct', jpA };
      if (giantAtt && giantPickoff && state.winner === null) {
        addLog(state, `${aCard.name} also strikes deactivated ${cardName(giantPickoff.cardId)} in its path!`, 'fight');
        destroyCard(state, giantPickoff, { byFight: true, killer: attacker });
        result.pickoff = giantPickoff.cardId;
      }
    }
  }

  if (state.winner === null && findInstByUid(state, attacker.uid)) {
    attacker.tapped = true;
    addLog(state, `${aCard.name} deactivates after attacking.`, 'tap');
    fireTriggers(state, p, 'afterAttacking', attacker);
  }
  if (state.winner === null) maybePassTurn(state, p, state.actionSpent);
  return result;
}

function beginTurn(state) {
  return runResolutionChain(state, () => beginTurnInner(state));
}

function beginTurnInner(state) {
  if (state.winner !== null) return;
  const p = state.active;
  state.turnSerial++;
  state.turn++;
  state.round = Math.ceil(state.turnSerial / 2);
  state.phase = 'start';
  state.retrievedThisTurn = {};
  state.killedThisTurn = [];
  state.triggerCounts = {};
  state.triggerDepth = 0;
  state.actionSpent = false;
  addLog(state, `=== Turn ${state.turn}: ${pName(state, p)} ===`, 'turn');

  // Start Phase: mandatory draw (P1 skips their Turn 1 draw), then ready cards, then start triggers
  if (!(state.turn === 1 && p === 0)) {
    drawCards(state, p, 1);
    if (state.winner !== null) return;
  } else {
    addLog(state, `${pName(state, p)} skips the Turn 1 draw.`, 'turn');
  }

  const own = allInPlay(state, p);
  let readied = 0;
  for (const inst of own) {
    const skipReady = !!(inst.flags && inst.flags.skipReady);
    if (inst.flags) inst.flags.skipReady = false;
    if (!skipReady) {
      if (inst.tapped) readied++;
      inst.tapped = false;
    }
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
  return runResolutionChain(state, () => endTurnInner(state, forced));
}

function endTurnInner(state, forced = false) {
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
  state.endTurnAfterResolve = false;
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
  const base = cl.either ? 'r' + state.round : 't' + state.turnSerial;
  return base + ':' + (cl._idx != null ? cl._idx : 0);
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
    if (['debuffTarget', 'deactivateTarget', 'destroyTarget', 'bounceTarget', 'moveTarget'].includes(op.type)) {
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
    ['debuffTarget', 'deactivateTarget', 'reactivateTarget', 'destroyTarget', 'buffTarget', 'bounceTarget', 'moveTarget'].includes(op.type) ||
    (op.type === 'addCounter' && op.scope === 'target') ||
    op.type === 'removeCounter'
  );
}

function activateAbility(state, p, uid, clauseIdx, opts = {}) {
  return runResolutionChain(state, () => activateAbilityInner(state, p, uid, clauseIdx, opts));
}

function activateAbilityInner(state, p, uid, clauseIdx, opts = {}) {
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
  if (inst.tapped && (cl.scrap || /\bdeactivate this card\b/i.test(cl.text))) {
    return { ok: false, error: cl.scrap ? 'Card is deactivated and cannot be Scrapped.' : 'Card is deactivated.' };
  }

  // Auto-select a target deterministically when the clause needs one.
  let targetUid = opts.targetUid || null;
  if (!targetUid && opsNeedTarget(cl.ops)) {
    const valid = getValidTargets(state, p, inst, cl.ops);
    if (valid.length) {
      const oppP = oppOf(p);
      const oppValid = valid.filter(x => x.owner === oppP);
      const ownValid = valid.filter(x => x.owner === p);
      const harmful = (cl.ops || []).some(o => ['debuffTarget', 'deactivateTarget', 'destroyTarget', 'bounceTarget', 'moveTarget'].includes(o.type));
      if (harmful) {
        targetUid = (oppValid.slice().sort((x, y) => effectiveJp(state, y) - effectiveJp(state, x))[0] || valid[0]).uid;
      } else if ((cl.ops || []).some(o => ['buffTarget', 'reactivateTarget'].includes(o.type))) {
        targetUid = (ownValid.slice().sort((x, y) => effectiveJp(state, y) - effectiveJp(state, x))[0] || valid[0]).uid;
      } else {
        targetUid = (valid.includes(inst) ? inst : valid[0]).uid;
      }
    }
  }
  const key = clauseUseKey(state, cl);
  inst.optUses[key] = (inst.optUses[key] || 0) + 1;
  state.actionSpent = false;
  addLog(state, `[Ability] ${card.name} — ${cl.label}: ${cl.text}`, 'trigger');
  executeOps(state, p, cl.ops, inst, { targetUid });
  if (cl.scrap) {
    inst.tapped = true;
    addLog(state, `Scrap: ${card.name} deactivates and is destroyed as a cost.`, 'scrap');
    destroyCard(state, inst, { scrap: true });
  }
  if (state.winner === null) maybePassTurn(state, p, state.actionSpent);
  return { ok: true, executed: true };
}
