/* ==========================================================================
   FCG V3 — RULES ENGINE (part 5/5): combat, turns, mulligan, abilities
   ========================================================================== */
function activeWithClauses(state, inst, trigger) {
  if (!inst) return [];
  const c = inst.counters || {};
  if (trigger === 'withVirus') {
    if ((c.virus || 0) <= 0) return [];
  } else if (trigger === 'withLight') {
    if ((c.light || 0) <= 0) return [];
  }
  return effectiveClauses(state, inst).filter(cl => cl.trigger === trigger);
}

function withVirusDualActive(state, inst) {
  return activeWithClauses(state, inst, 'withVirus').some(cl => /two sep\w*rate cards/i.test(cl.text || ''));
}

function combatJpPair(state, a, b) {
  let ja = effectiveJp(state, a);
  let jb = effectiveJp(state, b);
  const textA = effectiveRuleText(state, a);
  const textB = effectiveRuleText(state, b);
  for (const cl of activeWithClauses(state, a, 'withLight')) {
    if (/fights?.*-1 JP for the fight/i.test(cl.text || '')) jb -= 1;
  }
  for (const cl of activeWithClauses(state, b, 'withLight')) {
    if (/fights?.*-1 JP for the fight/i.test(cl.text || '')) ja -= 1;
  }
  if (/Cards have -1 JP while blocking this card'?s attacks/i.test(textA)) jb -= 1;
  if (/Cards have -1 JP while blocking this card'?s attacks/i.test(textB)) ja -= 1;
  // Extra +1 JP when fighting while wearing a Costume or holding a Stack.
  const stackClause = /If this card is WEARING another card or has a card in its STACK, it has \+1 JP and \+1 more JP when fighting/i;
  if (stackClause.test(textA) && (outerWearable(a) || (a.stacks || []).length)) ja += 1;
  if (stackClause.test(textB) && (outerWearable(b) || (b.stacks || []).length)) jb += 1;
  // Monty's Claws: +1 JP while fighting cards with the chosen Design.
  for (const aug of attachedAugments(a)) {
    if (/Monty'?s Claws/i.test(cardName(aug.cardId))) {
      const d = (aug.flags && aug.flags.montyDesign) || (a.flags && a.flags.montyDesign);
      if (d && b && matchesFilter(state, b, d)) ja += 1;
    }
  }
  for (const aug of attachedAugments(b)) {
    if (/Monty'?s Claws/i.test(cardName(aug.cardId))) {
      const d = (aug.flags && aug.flags.montyDesign) || (b.flags && b.flags.montyDesign);
      if (d && a && matchesFilter(state, a, d)) jb += 1;
    }
  }
  return { jpA: Math.max(0, ja), jpD: Math.max(0, jb) };
}

/* The Blade Of Light: when the augmented card fights a card with a Virus
   counter, deal 1 damage and gain 10%. */
function processAugmentFight(state, fighter, opponent) {
  if (!fighter || !opponent || state.winner !== null) return;
  if ((((opponent.counters || {}).virus) || 0) <= 0) return;
  for (const aug of attachedAugments(fighter)) {
    if (/The Blade Of Light/i.test(cardName(aug.cardId))) {
      addLog(state, `${cardName(aug.cardId)}: ${cardName(fighter.cardId)} fought a Virus card — deal 1 damage and gain 10%.`, 'trigger');
      damagePlayer(state, oppOf(fighter.owner), 1);
      if (state.winner === null) gainPower(state, fighter.owner, 10, `${cardName(aug.cardId)} trigger`);
    }
  }
}

function attackerAllowsActiveTarget(state, attacker, target) {
  if (!target) return true;
  const card = getCard(attacker.cardId);
  const text = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((card && card.effect) || '');
  const tc = target ? (getCard(target.cardId) || {}) : {};
  if (attacker.flags && attacker.flags.canAttackActiveThisTurn) return true;
  if (/cannot Target Attack Deactivated cards/i.test(text)) return true;
  if (/may Target Attack any Deactivated Character on the Map/i.test(text)) return false;
  let m = text.match(/may attack active (\d+) JP cards? in (?:its|his|their) path/i);
  if (m) return effectiveJp(state, target) === parseInt(m[1], 10);
  if (/may attack active cards? in (?:its|his|their) path/i.test(text)) return true;
  if (/can Target Attack Active cards? in (?:its|his|their) path/i.test(text)) return true;
  if (/may attack Active cards? in (?:its|his) path/i.test(text)) return true;
  if (/may attack active cards? with a "Virus" or "Light" counter/i.test(text)) {
    return ((target.counters || {}).virus || 0) > 0 || ((target.counters || {}).light || 0) > 0;
  }
  if (/may attack any card with a "Virus" counter/i.test(text)) return ((target.counters || {}).virus || 0) > 0;
  if (/can attack any card on the map with a -JP counter/i.test(text)) {
    return (target.jpCounters || 0) < 0;
  }
  if (/may attack any Active cards? in it path which share a \[Design\] or \[Type\] with a card in this card'?s STACK/i.test(text)) {
    const stackCards = (attacker.stacks || []).map(s => getCard(typeof s === 'string' ? s : s.cardId)).filter(Boolean);
    return stackCards.some(sc => (sc.design && tc.design && sc.design === tc.design) || (sc.type && tc.type && sc.type === tc.type));
  }
  if (/may Target Attack any cards on the map with/i.test(text)) return true;
  if (/may Target Attack a card with the same Design or Type on the map/i.test(text)) return true;
  if (/it may attack Active cards in its path/i.test(text)) return true;
  return false;
}

function attackerIgnoresTargetPathing(state, attacker, target) {
  const card = getCard(attacker.cardId);
  const text = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((card && card.effect) || '');
  if (/Target Attacks ignore normal pathing/i.test(text) && target && target.tapped) return true;
  if (/may attack any card with a "Virus" counter/i.test(text)) return true;
  if (/can attack any card on the map with a -JP counter/i.test(text)) return true;
  if (/may Target Attack any cards on the map/i.test(text)) return true;
  if (/may Target Attack a card with the same Design or Type on the map/i.test(text)) return true;
  if (/may attack any Active cards? in it path/i.test(text)) return true;
  if (/may attack Active cards in its path/i.test(text)) return true;
  return false;
}

function attackSourceLanes(state, attacker, chosenLane, opts = {}) {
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
    }
    if (!lanes.length && LANES.includes(zone)) {
      const own = state.players[attacker.owner];
      const adj = ADJACENT_LANES[zone] || [];
      const partner = adj.find(z => own && own.slots[z] === attacker);
      if (partner) lanes = [zone, partner];
      else lanes = [zone];
    }
    if (lanes.length) return lanes;
    // A Giant occupying the two Office slots chooses 2 lanes when it attacks.
    if (isOfficeZone(zone)) {
      if (Array.isArray(opts.lanes)) {
        const valid = Array.from(new Set(opts.lanes.filter(z => LANES.includes(z))));
        if (valid.length) return valid.slice(0, 2);
      }
      if (LANES.includes(chosenLane)) {
        const other = LANES.find(z => z !== chosenLane) || chosenLane;
        return [chosenLane, other];
      }
      return [];
    }
    return [];
  }
  if (isOfficeZone(zone)) {
    if (LANES.includes(chosenLane)) return [chosenLane];
    return [];
  }
  if (LANES.includes(zone)) return [zone];
  return [];
}

function canBlockInst(state, inst) {
  if (!inst) return false;
  if (inst.zone === 'augment' || inst.zone === 'persistent' || inst.zone === 'stack') return false;
  if (inst.flags && inst.flags.frostedLocked) return false;
  const card = getCard(inst.cardId);
  const text = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, inst) : ((card && card.effect) || '');
  if (/only block while it being WORN/i.test(text)) {
    const wornByHost = inst.zone === 'wearable' && !!inst.hostUid;
    if (!wornByHost) return false;
  }
  // Cards that explicitly cannot block/won't block. "can't be blocked" is a
  // different phrase and does not prevent this card from blocking.
  if (/\b(?:won't|will not|can't|cannot|can not) block\b/i.test(text) && !/\bcan block any\b/i.test(text)) return false;
  if (/\bcan't (?:attack or )?block normally\b/i.test(text)) return false;
  if (/\bcan't (?:attack, )?block, or use effects\b/i.test(text)) return false;
  if (/\bcannot attack or block\b/i.test(text)) return false;
  return true;
}

function dualBlocksUsed(state, inst) {
  if (!inst || !inst.flags) return 0;
  return inst.flags.dualBlocksTurn === state.turnSerial ? (inst.flags.dualBlocks || 0) : 0;
}

function dualCanBlock(state, inst) {
  return withVirusDualActive(state, inst) && dualBlocksUsed(state, inst) < 2 && canBlockInst(state, inst);
}

function canBlockNow(state, inst) {
  if (!inst || !canBlockInst(state, inst)) return false;
  if (!inst.tapped) return true;
  return dualCanBlock(state, inst);
}

function laneBlockerFor(state, slot) {
  if (!slot) return null;
  const outer = outerWearable(slot);
  if (outer) {
    // The outer Wearable absorbs hits first; the host and Wearable act
    // independently, so either may block while ready.
    if (canBlockNow(state, outer)) return outer;
    if (canBlockNow(state, slot)) return slot;
    return null;
  }
  return canBlockNow(state, slot) ? slot : null;
}

function findBlocker(state, attacker, lane, opts = {}) {
  const oppP = oppOf(attacker.owner);
  const opp = state.players[oppP];
  const kwA = getKeywords(state, attacker);
  const cardA = getCard(attacker.cardId);
  const isGiant = kwA.giant || !!(cardA && analyzeCard(cardA).keywords.giant);
  const sourceLanes = opts.sourceLanes || attackSourceLanes(state, attacker, lane, opts);
  const target = opts.targetInst || (opts.targetUid ? findInstByUid(state, opts.targetUid) : null);
  const targetZone = target ? (effectiveZoneOf(state, target) || target.zone) : null;
  const targetFrontTapped = !!(target && LANES.includes(targetZone) && target.tapped);
  const attackerText = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((cardA && cardA.effect) || '');
  if (/\bother cards cannot block (?:this attack|the attack)\b/i.test(attackerText) && target) return null;
  // If the attacker cannot be blocked by anything (Secret Code / BIG TOP), no
  // blocker can step in. Merely being Unstoppable still allows a Defender.
  // Conditional clauses ("When this card attacks a deactivated card ... the
  // attack can't be blocked", "Attacking this way can't be blocked") do not
  // make every attack unblockable.
  const unconditionalUnblockable = (() => {
    for (const seg of String(attackerText).split(/[.\n]/)) {
      if (!/\bcan'?t be blocked(?!\s+(?:by (?!anything)|unless|except|if|or))/i.test(seg)) continue;
      if (/\b(?:when|whenever|if|while|unless|attacking this way|this way)\b/i.test(seg)) continue;
      return true;
    }
    return false;
  })();
  const unblockableByAnything = !!((attacker.flags && attacker.flags.unblockable) || unconditionalUnblockable);

  const candidates = [];
  const seen = new Set();
  const excluded = opts.excludeUids || null;
  const addCand = (inst, meta) => {
    if (!inst || seen.has(inst.uid) || (excluded && excluded.has(inst.uid))) return;
    if (target && (inst.uid === target.uid || inst.hostUid === target.uid)) return;
    seen.add(inst.uid);
    candidates.push(Object.assign({ inst }, meta));
  };

  // 1) Defender keyword: can block any attack from anywhere and overrides
  // Unstoppable, lane limits and target restrictions.
  const defs = unblockableByAnything ? [] : allInPlay(state, oppP).filter(x =>
    !isAttachedZone(x.zone) &&
    (LANES.includes(x.zone) || isOfficeZone(x.zone)) &&
    getKeywords(state, x).defender
  );
  defs.sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  for (const d of defs) {
    if (target && d.uid === target.uid) continue;
    const bInst = laneBlockerFor(state, d);
    if (bInst) addCand(bInst, { type: 'defender', host: d.uid });
  }

  const occupantsOf = (slot) => slot ? [slot].concat(Array.isArray(slot.sharedGuests) ? slot.sharedGuests : []) : [];

  if (!kwA.unstoppable && !unblockableByAnything && !(attacker.flags && attacker.flags.unblockable)) {
    // 2) Opposing front-row lanes (mirrored across the board).
    for (const src of sourceLanes) {
      const tz = OPPOSING_LANE[src] || src;
      for (const occ of occupantsOf(opp.slots[tz])) {
        if (target && occ.uid === target.uid) continue;
        const blocker = laneBlockerFor(state, occ);
        if (blocker) addCand(blocker, { type: 'lane', lane: tz, host: occ.uid });
      }
    }

    // 3) Office slots. Both Offices are always reachable as targets and may
    // block Direct or Office attacks. They cannot step in to protect a
    // deactivated front-row card.
    if (!targetFrontTapped || isGiant) {
      const officeZones = OFFICE_ZONES.slice().sort((a, b) => {
        if (opts.officeZone === a) return -1;
        if (opts.officeZone === b) return 1;
        return 0;
      });
      for (const z of officeZones) {
        for (const occ of occupantsOf(opp.slots[z])) {
          if (target && occ.uid === target.uid) continue;
          const blocker = laneBlockerFor(state, occ);
          if (blocker) addCand(blocker, { type: 'office', officeZone: z, host: occ.uid });
        }
      }
    }
  }

  if (!candidates.length) return null;

  // Deterministic defender-optimal blocker: prefer a blocker that wins the
  // fight, then a tie, then the highest JP; ties in quality prefer lanes over
  // Offices over Defender (unless only Defender was eligible).
  const scoreCand = (cand) => {
    const { jpA, jpD } = combatJpPair(state, attacker, cand.inst);
    const outcome = jpD > jpA ? 3 : jpD === jpA ? 2 : 1;
    const typeRank = cand.type === 'lane' ? 3 : cand.type === 'office' ? 2 : 1;
    return { outcome, jpD, typeRank };
  };
  candidates.sort((a, b) => {
    const sa = scoreCand(a), sb = scoreCand(b);
    if (sa.outcome !== sb.outcome) return sb.outcome - sa.outcome;
    if (sa.jpD !== sb.jpD) return sb.jpD - sa.jpD;
    if (sa.typeRank !== sb.typeRank) return sb.typeRank - sa.typeRank;
    return String(a.inst.uid).localeCompare(String(b.inst.uid));
  });
  return candidates[0];
}

function targetInAttackPath(state, attacker, sourceLanes, target) {
  if (!target) return { ok: false, reason: 'Target not found.' };
  const oppP = oppOf(attacker.owner);
  if (target.owner !== oppP) return { ok: false, reason: 'Target is not an opponent card.' };
  if (isAttachedZone(target.zone) || target.zone === 'offMap' || target.zone === 'persistent' || target.zone === 'stack') {
    return { ok: false, reason: 'Target is not on the map.' };
  }
  const targetZone = effectiveZoneOf(state, target) || target.zone;
  if (!LANES.includes(targetZone) && !isOfficeZone(targetZone)) {
    return { ok: false, reason: 'Target is not in the attack path.' };
  }
  const card = getCard(attacker.cardId);
  const text = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((card && card.effect) || '');
  if (/\bcan only attack directly\b/i.test(text)) {
    return { ok: false, reason: 'This card can only attack directly.' };
  }
  if (!target.tapped) {
    if (!attackerAllowsActiveTarget(state, attacker, target)) {
      return { ok: false, reason: 'Targeted attacks can only target a deactivated enemy card.' };
    }
  } else if (/cannot Target Attack Deactivated cards/i.test(text)) {
    return { ok: false, reason: 'This card can only Target Attack active cards.' };
  }
  if (isOfficeZone(targetZone)) {
    // Both Offices are always reachable; front-row cards block them, not protect them.
    return { ok: true };
  }
  if (attackerIgnoresTargetPathing(state, attacker, target)) return { ok: true };
  if (!sourceLanes.some(s => (OPPOSING_LANE[s] || s) === targetZone)) {
    return { ok: false, reason: 'Target is not in the attack path.' };
  }
  return { ok: true };
}

function giantPickoffTargets(state, attacker, sourceLanes, opts = {}) {
  const oppP = oppOf(attacker.owner);
  const opp = state.players[oppP];
  const picks = [];
  const used = new Set();
  const addExplicit = (uid) => {
    if (!uid) return;
    const t = findInstByUid(state, uid);
    if (!t || !t.tapped || used.has(t.uid)) return;
    const chk = targetInAttackPath(state, attacker, sourceLanes, t);
    if (!chk.ok) return;
    picks.push(t); used.add(t.uid);
  };
  if (Array.isArray(opts.targetUids)) opts.targetUids.forEach(addExplicit);
  if (opts.targetUid) addExplicit(opts.targetUid);
  const occsOf = (slot) => slot ? [slot].concat(Array.isArray(slot.sharedGuests) ? slot.sharedGuests : []) : [];
  for (const src of sourceLanes) {
    const front = opp.slots[OPPOSING_LANE[src] || src];
    for (const occ of occsOf(front)) {
      if (occ.tapped && !used.has(occ.uid) && targetInAttackPath(state, attacker, sourceLanes, occ).ok) {
        picks.push(occ); used.add(occ.uid);
      }
    }
  }
  const offices = OFFICE_ZONES.flatMap(z => occsOf(opp.slots[z])).filter(t =>
    t && t.tapped && !used.has(t.uid) && targetInAttackPath(state, attacker, sourceLanes, t).ok
  ).sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  // Giant may also strike deactivated Offices along its paths (one per path).
  for (const t of offices) {
    if (picks.length >= Math.max(2, sourceLanes.length + 2)) break;
    picks.push(t); used.add(t.uid);
  }
  return picks;
}

function findGiantPickoff(state, attacker, sourceLanes) {
  const picks = giantPickoffTargets(state, attacker, sourceLanes, {});
  return picks[0] || null;
}

function previewAttack(state, attacker, lane, opts = {}) {
  const sourceLanes = attackSourceLanes(state, attacker, lane, opts);
  const jpA = effectiveJp(state, attacker);
  const card = getCard(attacker.cardId) || {};
  const isGiant = getKeywords(state, attacker).giant || !!(card && analyzeCard(card).keywords.giant);
  let target = null;
  if (opts.targetUid) {
    target = findInstByUid(state, opts.targetUid);
    const chk = targetInAttackPath(state, attacker, sourceLanes, target);
    if (!chk.ok) target = null;
  }
  const fightResult = (blocker) => {
    const { jpA: ja, jpD: jd } = combatJpPair(state, attacker, blocker.inst);
    const outcome = ja > jd ? 'win' : ja < jd ? 'lose' : 'tie';
    return { blocker, jpA: ja, jpD: jd, outcome };
  };
  if (target) {
    if (isGiant) {
      const b = findBlocker(state, attacker, lane, Object.assign({}, opts, { sourceLanes, targetInst: target }));
      if (b) return fightResult(b);
      const picks = giantPickoffTargets(state, attacker, sourceLanes, opts);
      const first = picks[0] ? fightResult({ inst: outerWearable(picks[0]) || picks[0], type: 'pickoff', host: picks[0].uid }) : null;
      return { blocker: null, jpA, jpD: 0, outcome: 'direct', pickoff: picks[0] ? picks[0].uid : undefined, pickoffs: picks.map(p => p.uid), pickFight: first };
    }
    const b = findBlocker(state, attacker, lane, Object.assign({}, opts, { sourceLanes, targetInst: target }));
    if (b) return fightResult(b);
    const dInst = outerWearable(target) || target;
    const fr = fightResult({ inst: dInst, type: target.tapped ? 'pickoff' : 'target', host: target.uid });
    if (target.tapped) {
      if (fr.outcome === 'win') return { blocker: { inst: dInst, type: 'pickoff', host: target.uid }, jpA: fr.jpA, jpD: fr.jpD, outcome: 'pickoff', targetUid: target.uid, fight: fr };
      return Object.assign({ targetUid: target.uid, fight: fr }, fr, { blocker: { inst: dInst, type: 'pickoff', host: target.uid } });
    }
    return Object.assign({ targetUid: target.uid }, fr);
  }
  const b = findBlocker(state, attacker, lane, Object.assign({}, opts, { sourceLanes, targetInst: null }));
  if (b) return fightResult(b);
  if (isGiant) {
    const picks = giantPickoffTargets(state, attacker, sourceLanes, opts);
    return { blocker: null, jpA, jpD: 0, outcome: 'direct', pickoff: picks[0] ? picks[0].uid : undefined, pickoffs: picks.map(p => p.uid) };
  }
  const pvText = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : (card.effect || '');
  if (/\bcan't attack directly\b/i.test(pvText) && !/\bcan only attack directly\b/i.test(pvText)) {
    return { blocker: null, jpA, jpD: 0, outcome: 'blocked-direct' };
  }
  return { blocker: null, jpA, jpD: 0, outcome: 'direct' };
}

function resolveAttack(state, attackerUid, lane, opts = {}) {
  return runResolutionChain(state, () => resolveAttackInner(state, attackerUid, lane, opts));
}

function resolveAttackInner(state, attackerUid, lane, opts = {}) {
  if (state.phase !== 'playing' || state.winner !== null) return { ok: false, error: 'Not in play phase.' };
  const attacker = findInstByUid(state, attackerUid);
  if (!attacker) return { ok: false, error: 'Attacker not found.' };
  const p = attacker.owner;
  if (p !== state.active) return { ok: false, error: 'Not your turn.' };
  if (activeRelativePower(state, p) < 0) {
    maybePassTurn(state, p);
    return { ok: false, error: 'Power is on your opponent\'s side — turn passes.' };
  }
  // Wearable Costumes and their hosts act independently; Augment equipment does not attack.
  if (attacker.zone === 'augment') return { ok: false, error: 'An Augment attachment cannot attack on its own.' };
  const forced = (state._forcedDepth || 0) > 0 || !!opts.forced;
  if (withVirusDualActive(state, attacker) && attacker.flags &&
      attacker.flags.dualAttacksTurn === state.turnSerial && (attacker.flags.dualAttacks || 0) >= 2) {
    return { ok: false, error: 'This card has already attacked twice this turn.' };
  }
  if (!canAttack(state, attacker, { ignoreRetired: forced })) return { ok: false, error: 'This card cannot attack right now.' };
  // The lane argument always names the attacker's own source lane. Front-row
  // cards must use their own lane; Office attackers choose one; Giants use
  // every lane in their two-slot span.
  const card0 = getCard(attacker.cardId);
  const isGiant = getKeywords(state, attacker).giant || !!(card0 && analyzeCard(card0).keywords.giant);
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

  const oppP = oppOf(p);
  const aCard = card0;
  const pathLabel = sourceLanes.map(s => ZONE_LABEL[OPPOSING_LANE[s] || s]).join(' + ');
  // Validate an explicit target before paying any costs, declaring, or firing triggers.
  let targetInst = null;
  if (opts.targetUid) {
    targetInst = findInstByUid(state, opts.targetUid);
    const chk = targetInAttackPath(state, attacker, sourceLanes, targetInst);
    if (!chk.ok) return { ok: false, error: chk.reason };
  }

  // WITH VIRUS (DJ Music Man): may attack as if two separate cards, paying 10%.
  const dualAttack = withVirusDualActive(state, attacker);
  if (dualAttack) {
    attacker.flags = attacker.flags || {};
    if (attacker.flags.dualAttacksTurn !== state.turnSerial) {
      attacker.flags.dualAttacksTurn = state.turnSerial;
      attacker.flags.dualAttacks = 0;
    }
    if (attacker.flags.dualAttacks >= 2) return { ok: false, error: 'This card has already attacked twice this turn.' };
    spendPower(state, p, 10, `${cardName(attacker.cardId)} (With Virus) pays 10% to attack`);
  }

  addLog(state, `${pName(state, p)}'s ${aCard.name} (JP ${effectiveJp(state, attacker)}) attacks ${pathLabel}!`, 'attack');
  addRoyalLanternLight(state, attacker, 'attack');

  fireTriggers(state, p, 'whenAttacking', attacker);
  fireTriggers(state, p, 'beforeAttacking', attacker);
  if (state.winner !== null) return { ok: true };

  // Determine whether a blocker steps in. Giant attacks are stopped entirely by
  // any single eligible blocker in either path.
  let blockerInfo = null;
  if (targetInst) {
    blockerInfo = findBlocker(state, attacker, sourceLane, Object.assign({}, opts, { sourceLanes, targetInst }));
  } else {
    blockerInfo = findBlocker(state, attacker, sourceLane, Object.assign({}, opts, { sourceLanes, targetInst: null }));
  }

  // WITH VIRUS blocker also pays 10% and may block twice as two separate cards.
  const excludedBlockers = new Set();
  for (let guard = 0; blockerInfo && guard < 5; guard++) {
    if (!withVirusDualActive(state, blockerInfo.inst)) break;
    const bInst = blockerInfo.inst;
    bInst.flags = bInst.flags || {};
    if (bInst.flags.dualBlocksTurn !== state.turnSerial) {
      bInst.flags.dualBlocksTurn = state.turnSerial;
      bInst.flags.dualBlocks = 0;
    }
    if (bInst.flags.dualBlocks >= 2) {
      excludedBlockers.add(bInst.uid);
      blockerInfo = findBlocker(state, attacker, sourceLane, Object.assign({}, opts, {
        sourceLanes, targetInst: targetInst || null, excludeUids: excludedBlockers,
      }));
      continue;
    }
    spendPower(state, bInst.owner, 10, `${cardName(bInst.cardId)} (With Virus) pays 10% to block`);
    bInst.flags.dualBlocks++;
    break;
  }

  const result = { ok: true, outcome: 'direct' };
  let attackerSurvives = true;
  let blockerSurvives = false;
  let blockerWasTapped = false;

  const destroyInst = (inst, killer) => {
    if (!inst) return;
    if (!findInstByUid(state, inst.uid)) return;
    destroyCard(state, inst, { byFight: true, killer: killer || null });
  };

  const fight = (defenderInst, meta) => {
    const defCard = getCard(defenderInst.cardId);
    if (!defCard) return { outcome: 'none' };
    const typeText = meta.type === 'office' ? 'steps in from the Office to block'
      : meta.type === 'defender' ? 'blocks from anywhere (Defender)'
      : meta.type === 'pickoff' ? 'is struck while deactivated'
      : meta.type === 'target' ? 'is targeted in the attack path'
      : 'blocks in the lane';
    addLog(state, `${pName(state, oppP)}'s ${defCard.name} ${typeText}.`, 'fight');
    if (meta.type !== 'pickoff' && meta.type !== 'target') {
      const blockHost = meta.host ? findInstByUid(state, meta.host) : defenderInst;
      if (blockHost) addRoyalLanternLight(state, blockHost, 'block');
      fireTriggers(state, defenderInst.owner, 'whenBlocking', defenderInst);
    }
    fireTriggers(state, p, 'whenFighting', attacker);
    fireTriggers(state, defenderInst.owner, 'whenFighting', defenderInst);
    if (state.winner !== null) return { outcome: 'win' };
    processAugmentFight(state, attacker, defenderInst);
    processAugmentFight(state, defenderInst, attacker);
    if (state.winner !== null) return { outcome: 'win' };
    const { jpA, jpD } = combatJpPair(state, attacker, defenderInst);
    addLog(state, `JP comparison: ${aCard.name} ${jpA} vs ${defCard.name} ${jpD}`, 'fight');
    if (jpA > jpD) {
      addLog(state, `${aCard.name} wins the clash! ${defCard.name} is destroyed.`, 'fight');
      destroyInst(defenderInst, attacker);
      attackerSurvives = !!findInstByUid(state, attacker.uid);
      blockerSurvives = false;
      const res = { outcome: meta.type === 'pickoff' ? 'pickoff' : 'win', jpA, jpD, target: defenderInst.cardId };
      if (meta.type === 'pickoff') addLog(state, `${aCard.name} strikes deactivated ${defCard.name} down!`, 'fight');
      return res;
    }
    if (jpA < jpD) {
      addLog(state, `${defCard.name} wins the clash! ${aCard.name} is destroyed.`, 'fight');
      destroyInst(attacker, defenderInst);
      attackerSurvives = false;
      blockerSurvives = !!findInstByUid(state, defenderInst.uid);
      blockerWasTapped = !!defenderInst.tapped;
      return { outcome: 'lose', jpA, jpD, target: defenderInst.cardId };
    }
    addLog(state, `JP tie (${jpA} vs ${jpD}) — both cards are destroyed!`, 'fight');
    destroyInst(defenderInst, attacker);
    destroyInst(attacker, defenderInst);
    attackerSurvives = false;
    blockerSurvives = false;
    return { outcome: 'tie', jpA, jpD, target: defenderInst.cardId };
  };

  if (blockerInfo) {
    blockerWasTapped = !!blockerInfo.inst.tapped;
    const r = fight(blockerInfo.inst, blockerInfo);
    Object.assign(result, r);
    result.outcome = r.outcome;
  } else if (targetInst && !isGiant) {
    // Unblocked targeted attack: if the target wears an outer Costume, the
    // outer Costume absorbs the fight instead of the host.
    const defenderInst = outerWearable(targetInst) || targetInst;
    const meta = { type: targetInst.tapped ? 'pickoff' : 'target', host: targetInst.uid };
    blockerWasTapped = !!defenderInst.tapped;
    const r = fight(defenderInst, meta);
    Object.assign(result, r);
    if (r.outcome === 'win' || r.outcome === 'pickoff') result.outcome = targetInst.tapped ? 'pickoff' : 'win';
    if (targetInst.tapped) result.target = targetInst.cardId;
    if (!targetInst.tapped && state.winner === null && findInstByUid(state, defenderInst.uid)) blockerSurvives = true;
  } else if (isGiant) {
    // Unblocked Giant: direct damage plus targeted hits on deactivated cards in
    // either of its paths simultaneously.
    const jpA = effectiveJp(state, attacker);
    const aRuleText = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((aCard && aCard.effect) || '');
    if (/\bcan't attack directly\b/i.test(aRuleText) && !/\bcan only attack directly\b/i.test(aRuleText)) {
      addLog(state, `${aCard.name} cannot attack directly — no health damage.`, 'info');
      result.outcome = 'blocked-direct';
      result.jpA = jpA;
    } else {
      addLog(state, `Unblocked attack! Direct hit on ${pName(state, oppP)} for ${jpA} damage.`, 'damage');
      if (jpA > 0) damagePlayer(state, oppP, jpA);
      result.outcome = 'direct';
      result.jpA = jpA;
    }
    const picks = giantPickoffTargets(state, attacker, sourceLanes, opts);
    result.pickoffs = picks.map(x => x.uid);
    if (state.winner === null && picks.length) {
      const hitResults = [];
      for (const pk of picks) {
        if (state.winner !== null || !findInstByUid(state, attacker.uid)) break;
        const pTarget = findInstByUid(state, pk.uid);
        if (!pTarget) continue;
        const defInst = outerWearable(pTarget) || pTarget;
        const r = fight(defInst, { type: 'pickoff', host: pTarget.uid });
        hitResults.push(r);
        if (r.outcome !== 'pickoff' && r.outcome !== 'win') { result.attackerLost = true; break; }
      }
      if (picks[0]) result.pickoff = picks[0].cardId;
      result.pickResults = hitResults;
    }
  } else {
    const jpA = effectiveJp(state, attacker);
    const aRuleText = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, attacker) : ((aCard && aCard.effect) || '');
    if (/\bcan't attack directly\b/i.test(aRuleText) && !/\bcan only attack directly\b/i.test(aRuleText)) {
      addLog(state, `${aCard.name} cannot attack directly — no damage dealt.`, 'info');
      result.outcome = 'blocked-direct';
      result.jpA = jpA;
    } else {
      addLog(state, `Unblocked attack! Direct hit on ${pName(state, oppP)} for ${jpA} damage.`, 'damage');
      if (jpA > 0) damagePlayer(state, oppP, jpA);
      result.outcome = 'direct';
      result.jpA = jpA;
    }
  }

  // Step 4: surviving Attacker and surviving Blocker both deactivate.
  if (state.winner === null) {
    const liveAttacker = findInstByUid(state, attacker.uid);
    if (liveAttacker) {
      liveAttacker.tapped = true;
      if (typeof onCardDeactivated === 'function') onCardDeactivated(state, liveAttacker);
      if (dualAttack) {
        liveAttacker.flags = liveAttacker.flags || {};
        liveAttacker.flags.dualAttacks = (liveAttacker.flags.dualAttacks || 0) + 1;
      }
      addLog(state, `${aCard.name} deactivates after attacking.`, 'tap');
      fireTriggers(state, p, 'afterAttacking', liveAttacker);
    }
    if (blockerInfo) {
      const liveBlocker = findInstByUid(state, blockerInfo.inst.uid);
      if (liveBlocker) {
        if (!liveBlocker.tapped) addLog(state, `${cardName(liveBlocker.cardId)} deactivates after blocking.`, 'tap');
        liveBlocker.tapped = true;
        if (typeof onCardDeactivated === 'function') onCardDeactivated(state, liveBlocker);
      }
    }
  }
  if (state.winner === null) maybePassTurn(state, p);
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
  state.salvageHistoryThisTurn = [];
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
    const dream = attachedAugments(inst).some(a => /Dream Sphere/i.test(cardName(a.cardId)));
    const skipReady = !!(inst.flags && inst.flags.skipReady) || dream;
    if (inst.flags) {
      inst.flags.skipReady = false;
      // Frosted Over restrictions last only until the owner's next turn.
      inst.flags.frostedLocked = false;
    }
    if (!skipReady) {
      const wasTapped = !!inst.tapped;
      if (wasTapped) readied++;
      inst.tapped = false;
      if (wasTapped && typeof onCardReactivated === 'function') onCardReactivated(state, inst);
    }
    inst.tempJp = 0;
    if (inst.flags) {
      inst.flags.grantedAggressive = false;
      inst.flags.grantedUnstoppable = false;
      inst.flags.grantedDefender = false;
      inst.flags.canAttackActiveThisTurn = false;
      inst.flags.mustAttackThisTurn = false;
    }
  }
  if (readied) addLog(state, `${pName(state, p)} readies ${readied} card(s).`, 'ready');

  // Mandatory start-of-turn triggers (auto-resolved)
  fireTriggers(state, p, 'startTurn', null);
  fireTriggers(state, 0, 'startTurnAny', null);
  fireTriggers(state, 1, 'startTurnAny', null);
  fireTriggers(state, oppOf(p), 'startOpponentTurn', null);
  if (typeof processAugmentStartTurn === 'function') processAugmentStartTurn(state, p);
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
  // Mandatory attack (The Monty Within tails): a chosen card that must attack
  // resolves its best available attack automatically before the turn can end.
  if (!forced && state.winner === null) {
    for (const inst of allInPlay(state, p)) {
      if (state.winner !== null) break;
      if (!(inst.flags && inst.flags.mustAttackThisTurn)) continue;
      if (!canAttack(state, inst)) continue;
      let bestLane = LANES[0], bestVal = -Infinity;
      for (const lane of LANES) {
        const pv = previewAttack(state, inst, lane);
        const val = pv.outcome === 'direct' ? 100 : pv.outcome === 'win' ? 60 : pv.outcome === 'tie' ? -10 : -50;
        if (val > bestVal) { bestVal = val; bestLane = lane; }
      }
      addLog(state, `${cardName(inst.cardId)} must attack (The Monty Within) — resolving its attack automatically.`, 'attack');
      resolveAttack(state, inst.uid, bestLane);
    }
    if (state.winner !== null) return;
  }
  addLog(state, `${pName(state, p)} ends turn${forced ? ' (forced by Power gauge)' : ''}.`, 'turn');
  fireTriggers(state, p, 'endTurn', null);
  fireTriggers(state, 0, 'endTurnAny', null);
  fireTriggers(state, 1, 'endTurnAny', null);
  if (state.winner === null && typeof processAugmentEndTurn === 'function') processAugmentEndTurn(state, p);
  // Clean up temporary turn modifiers and the salvage history (anti-recursion
  // is per turn). Flipping the active player negates relative Power under the
  // P1-fixed gauge convention (p0 power = -gauge, p1 power = +gauge).
  for (const inst of allInsts(state)) {
    inst.tempJp = 0;
    if (inst.flags) {
      inst.flags.grantedAggressive = false;
      inst.flags.grantedUnstoppable = false;
      inst.flags.grantedDefender = false;
      inst.flags.canAttackActiveThisTurn = false;
      inst.flags.mustAttackThisTurn = false;
    }
  }
  state.salvageHistoryThisTurn = [];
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
  const all = allInsts(state).filter(x => !isAttachedZone(x.zone));
  const own = allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const opp = allInPlay(state, oppOf(p)).filter(x => !isAttachedZone(x.zone));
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
  if (activeRelativePower(state, p) < 0) {
    maybePassTurn(state, p);
    return { ok: false, error: 'Power is on your opponent\'s side — turn passes.' };
  }
  const inst = findInstByUid(state, uid);
  if (!inst) return { ok: false, error: 'Card not in play.' };
  const card = getCard(inst.cardId);
  // Controlled Shock may be Scrapped by the augmented Funtime's owner even if
  // the opponent played the Augment onto it.
  const csHost = (inst.zone === 'augment' && /Controlled Shock/i.test((card && card.name) || ''))
    ? (inst.hostUid ? findInstByUid(state, inst.hostUid) : null) : null;
  if (inst.owner !== p && !(csHost && csHost.owner === p)) return { ok: false, error: 'You do not control that card.' };
  if (inst.flags && inst.flags.frostedLocked) return { ok: false, error: 'This card cannot use effects right now.' };
  if (inst.zone === 'augment') {
    // V.A.N.N.I. Mask: owner may return it to hand at any time, restoring the
    // host to the map as it leaves play.
    if (/V\.?A\.?N\.?N\.?I\.? Mask/i.test(card.name || '')) {
      const host = inst.hostUid ? findInstByUid(state, inst.hostUid) : null;
      removeInstFromPlay(state, inst);
      state.players[inst.owner].hand.push(inst.cardId);
      if (host) restoreVananniHost(state, inst, host);
      addLog(state, `V.A.N.N.I. Mask returns to ${pName(state, inst.owner)}'s hand.`, 'salvage');
      return { ok: true, executed: true };
    }
    // Controlled Shock: its owner may SCRAP the attached card to reactivate the
    // Funtime host (exactly 2 JP for the turn) starting next turn.
    if (/Controlled Shock/i.test(card.name || '')) {
      const host = inst.hostUid ? findInstByUid(state, inst.hostUid) : null;
      if (!host) return { ok: false, error: 'The augmented card is no longer in play.' };
      if (state.turnSerial < (inst.flags && inst.flags.controlledShockFromTurn || 0)) {
        return { ok: false, error: 'Controlled Shock cannot be used until its owner\'s next turn.' };
      }
      if (!host.tapped) return { ok: false, error: 'That card is already active.' };
      const hc = getCard(host.cardId) || {};
      removeInstFromPlay(state, inst);
      state.players[inst.owner].discard.push(inst.cardId);
      host.tapped = false;
      host.tempJp = 2 - effectiveJp(state, host);
      if (typeof onCardReactivated === 'function') onCardReactivated(state, host);
      addLog(state, `Controlled Shock is Scrapped to reactivate ${hc.name} with exactly 2 JP for the turn.`, 'ready');
      return { ok: true, executed: true };
    }
    return { ok: false, error: 'Attached equipment cannot use effects on its own.' };
  }
  // V.A.N.N.I. Mask host: a card off the map cannot deactivate to use effects.
  if (inst.zone === 'offMap' && attachedAugments(inst).some(a => /V\.?A\.?N\.?N\.?I\.? Mask/i.test(cardName(a.cardId)))) {
    const probe = effectiveClauses(state, inst)[clauseIdx];
    if (probe && (probe.scrap || probe.ops.some(o => ['deactivateSelf', 'destroySelf'].includes(o.type)) || /\bdeactivate this card\b/i.test(probe.text || ''))) {
      return { ok: false, error: 'This card cannot deactivate to use effects while off the map.' };
    }
  }
  const cl = effectiveClauses(state, inst)[clauseIdx];
  if (!cl || cl.trigger !== 'opt') return { ok: false, error: 'No such activated ability.' };
  if (abilityUsesLeft(state, inst, cl) <= 0) return { ok: false, error: 'Ability already used this turn.' };
  if ((cl.ops || []).some(o => o.type === 'discardFromStack') && (!inst.stacks || !inst.stacks.length)) {
    return { ok: false, error: 'There is no card in the STACK to remove.' };
  }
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
    if (typeof onCardDeactivated === 'function') onCardDeactivated(state, inst);
    addLog(state, `Scrap: ${card.name} deactivates and is destroyed as a cost.`, 'scrap');
    destroyCard(state, inst, { scrap: true });
  }
  if (state.winner === null) maybePassTurn(state, p);
  return { ok: true, executed: true };
}
