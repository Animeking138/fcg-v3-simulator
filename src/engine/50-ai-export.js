/* ==========================================================================
   FCG V3 — RULES ENGINE (AI opponent + deck validation + public API)
   ========================================================================== */
function validateDeck(cardIds, format = 'standard') {
  const errors = [];
  const list = Array.isArray(cardIds) ? cardIds : [];
  const min = format === 'limited' ? 30 : 40;
  const max = 50;
  let credits = 0;
  const groups = {};
  let badCards = 0;
  for (const id of list) {
    const card = getCard(id);
    if (!card) { badCards++; continue; }
    if (card.token || card.power == null) badCards++;
    credits += creditCost(card);
    const key = cardGroupKey(card);
    if (!groups[key]) groups[key] = { name: card.name, count: 0 };
    groups[key].count++;
  }
  if (list.length < min) errors.push(`Deck has ${list.length} cards; minimum is ${min}.`);
  if (list.length > max) errors.push(`Deck has ${list.length} cards; maximum is ${max}.`);
  if (badCards) errors.push(`${badCards} invalid/token card(s) cannot be in a deck.`);
  for (const k of Object.keys(groups)) {
    if (groups[k].count > 3) errors.push(`More than 3 copies of "${groups[k].name}" (${groups[k].count}).`);
  }
  if (format === 'limited' && credits > 55) errors.push(`Limited Credits cap exceeded: ${credits}/55 credits.`);
  return { valid: errors.length === 0, errors, count: list.length, credits, groups };
}

function aiMulliganDecision(state, p) {
  const pl = state.players[p];
  if (pl.mulliganUsed) return false;
  const cards = pl.hand.map(getCard).filter(Boolean);
  const chars = cards.filter(c => c.jp != null && c.power != null && c.power >= 0);
  const cheap = chars.filter(c => c.power <= 40);
  const avg = chars.length ? chars.reduce((s, c) => s + c.power, 0) / chars.length : 99;
  if (cheap.length < 2) return true;
  if (avg > 65) return true;
  return false;
}

function aiChooseZone(state, p, card, allowed) {
  const pl = state.players[p];
  const opp = state.players[oppOf(p)];
  if (allowed.includes('attach')) {
    if (analyzeCard(card).keywords.augment) {
      const host = typeof chooseAugmentHost === 'function' ? chooseAugmentHost(state, p, card) : null;
      if (!host) return null;
      return { zone: 'attach', targetUid: host.uid };
    }
    const hosts = allInPlay(state, p).filter(x => !isAttachedZone(x.zone) && x.zone !== 'persistent' && (LANES.includes(x.zone) || isOfficeZone(x.zone) || x.zone === 'offMap'))
      .sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
    if (!hosts.length) return null;
    return { zone: 'attach', targetUid: hosts[0].uid };
  }
  if (allowed.includes('persistent')) return { zone: 'persistent' };
  const kwA = analyzeCard(card).keywords;
  const lanes = allowed.filter(z => LANES.includes(z) && !pl.slots[z]);
  if (lanes.length) {
    let best = null, bestScore = -999;
    for (const z of lanes) {
      if (kwA.giant) {
        const partner = (ADJACENT_LANES[z] || []).find(az => !pl.slots[az]);
        if (!partner) continue;
      }
      const facing = OPPOSING_LANE[z] || z;
      const oppCard = opp.slots[facing];
      let score = 0;
      if (!oppCard) score = 12;
      else if (oppCard.tapped) score = 10;
      else {
        const diff = (card.jp || 0) - effectiveJp(state, oppCard);
        score = diff > 0 ? 8 + diff : diff === 0 ? 2 : -6;
      }
      if (!kwA.unstoppable && OFFICE_ZONES.some(o => opp.slots[o] && !opp.slots[o].tapped)) score -= 1;
      if (score > bestScore) { bestScore = score; best = z; }
    }
    if (best) return { zone: best };
  }
  for (const z of OFFICE_ZONES) {
    if (allowed.includes(z) && !pl.slots[z]) return { zone: z };
  }
  if (allowed.includes('offMap')) return { zone: 'offMap' };
  return null;
}

function aiAttackLanes(state, atk) {
  if (!atk) return [];
  const card = getCard(atk.cardId);
  const a = card ? analyzeCard(card) : null;
  const zone = effectiveZoneOf(state, atk) || atk.zone;
  if ((a && a.keywords.giant) || getKeywords(state, atk).giant) {
    if (isOfficeZone(zone)) return LANES.slice();
    if (Array.isArray(atk.span) && atk.span.length) {
      const lane = atk.span.find(z => LANES.includes(z));
      return lane ? [lane] : LANES.slice();
    }
    return LANES.includes(zone) ? [zone] : [];
  }
  if (isOfficeZone(zone)) return LANES.slice();
  return LANES.includes(zone) ? [zone] : [];
}

function aiCardScore(card) {
  const a = analyzeCard(card);
  const kw = a.keywords;
  const text = (card.effect || '').toLowerCase();
  let score = (card.jp || 0) * 12;
  if (card.power != null) score -= card.power * 0.08;
  else score -= 20;
  if (/customization|location/i.test(card.type || '')) score += 4;
  else score += 6;
  if (kw.aggressive) score += 5;
  if (kw.unstoppable) score += 5;
  if (kw.defender) score += 3;
  if (kw.retired) score -= 4;
  if (kw.wearable) score += 4;
  if (kw.augment) score += 3;
  if (kw.giant) score += 4;
  if (/draw \d|draw a|gain \d+%|deal \d+ damage|heal \d+|token|\+1 jp/i.test(text)) score += 4;
  if (a.cantAttack && !kw.retired) score -= 3;
  return score;
}

function aiStep(state) {
  if (state.phase !== 'playing' || state.winner !== null) return { done: true, action: 'none' };
  const p = state.active;
  const pl = state.players[p];
  if (!pl.isAI) return { done: true, action: 'none' };
  if (!state.aiMemory || state.aiMemory.turnSerial !== state.turnSerial) {
    state.aiMemory = { turnSerial: state.turnSerial, plays: 0, abilities: 0, attacks: 0 };
  }
  const mem = state.aiMemory;
  if (mem.plays + mem.abilities + mem.attacks > 30) {
    endTurn(state, false);
    return { done: true, action: 'end' };
  }
  const safeLimit = p === 0 ? -state.gauge * 10 : state.gauge * 10;
  if (safeLimit < 0) {
    endTurn(state, false);
    return { done: true, action: 'end' };
  }

  // 1) Play cards
  const safe = [], crossing = [];
  for (let i = 0; i < pl.hand.length; i++) {
    const card = getCard(pl.hand[i]);
    if (!card || card.power == null || card.token) continue;
    const allowed = allowedZones(card);
    const dest = aiChooseZone(state, p, card, allowed);
    if (!dest) continue;
    const cost = card.power;
    const cand = { index: i, card, cost, dest, score: aiCardScore(card) + (cost < 0 ? 8 : 0) };
    if (cost <= safeLimit) safe.push(cand);
    else crossing.push(cand);
  }
  safe.sort((a, b) => b.score - a.score);
  crossing.sort((a, b) => b.score - a.score);
  let pick = safe[0] || null;
  if (!pick && crossing.length) {
    const threshold = Math.max(20, safeLimit + 20);
    pick = crossing.find(c => c.cost <= threshold) || null;
  }
  if (pick) {
    const res = playCard(state, p, pick.index, pick.dest.zone, { targetUid: pick.dest.targetUid });
    if (res.ok) {
      mem.plays++;
      return { done: false, action: 'play', card: pick.card.name };
    }
    // If placement failed, avoid looping: end turn
    endTurn(state, false);
    return { done: true, action: 'end' };
  }

  // 2) Activate optional abilities — every clause resolves automatically
  if (mem.abilities < 6) {
    const own = allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
    for (const inst of own) {
      const card = getCard(inst.cardId);
      if (!card) continue;
      const cls = typeof effectiveClauses === 'function' ? effectiveClauses(state, inst) : analyzeCard(card).clauses;
      for (let ci = 0; ci < cls.length; ci++) {
        const cl = cls[ci];
        if (cl.trigger !== 'opt') continue;
        if (abilityUsesLeft(state, inst, cl) <= 0) continue;
        const ops = cl.ops || [];
        if (!ops.length) continue;
        // Skip reactive-only clauses (they trigger on their own).
        if (/^\s*(?:when|whenever|during|after)\b/i.test(cl.text)) continue;
        if (cl.scrap && (card.jp || 0) > 1) continue;
        const pay = ops.find(o => o.type === 'payPower');
        if (pay && pay.pct > safeLimit) continue;
        if (ops.some(o => o.type === 'discard') && pl.hand.length <= 1) continue;
        if (ops.some(o => o.type === 'selfDamage' && o.n > 2)) continue;
        if (ops.some(o => o.type === 'destroySelf' || o.type === 'loseGame')) continue;
        if (opsBenefit(ops) <= 0) continue;
        const res = activateAbility(state, p, inst.uid, ci, {});
        if (res.ok) {
          mem.abilities++;
          return { done: false, action: 'ability', card: card.name };
        }
      }
    }
  }

  // 3) Attacks
  const attackers = allInPlay(state, p)
    .filter(x => (LANES.includes(effectiveZoneOf(state, x) || x.zone) || isOfficeZone(effectiveZoneOf(state, x) || x.zone)) && canAttack(state, x))
    .sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  const oppDeactivated = allInPlay(state, oppOf(p)).filter(x => !isAttachedZone(x.zone) && x.tapped);
  for (const atk of attackers) {
    if (state.winner !== null) return { done: true, action: 'gameover' };
    if (!canAttack(state, atk)) continue;
    let bestLane = null, bestVal = -999, bestTarget = null;
    for (const lane of aiAttackLanes(state, atk)) {
      const tryOption = (targetUid) => {
        let pv;
        try {
          const opts = targetUid ? { targetUid } : {};
          pv = previewAttack(state, atk, lane, opts);
        } catch (e) { return; }
        let val = -100;
        if (pv.outcome === 'direct') {
          val = 100 + pv.jpA * 2 + (pv.pickoffs && pv.pickoffs.length ? pv.pickoffs.length * 8 : 0);
        } else if (pv.outcome === 'win') val = 60 + pv.jpD * 8;
        else if (pv.outcome === 'tie') val = pv.jpD === 0 ? 5 : -20;
        else if (pv.outcome === 'pickoff') val = 45 + pv.jpD * 5;
        if (val > bestVal) { bestVal = val; bestLane = lane; bestTarget = targetUid; }
      };
      tryOption(null);
      if (oppDeactivated.length) {
        const srcLanes = attackSourceLanes(state, atk, lane);
        for (const t of oppDeactivated) {
          if (targetInAttackPath(state, atk, srcLanes, t).ok) tryOption(t.uid);
        }
      }
    }
    if (bestLane && bestVal > 0) {
      const res = resolveAttack(state, atk.uid, bestLane, bestTarget ? { targetUid: bestTarget } : {});
      if (res.ok) {
        mem.attacks++;
        return { done: false, action: 'attack', card: cardName(atk.cardId), lane: bestLane };
      }
    }
  }

  // 4) End turn
  endTurn(state, false);
  return { done: true, action: 'end' };
}

const FCGEngine = {
  LANES, ZONE_LABEL, ZONE_ORDER, OFFICE_ZONES, OPPOSING_LANE, ADJACENT_LANES,
  initCards, getCard, tokenCardByName, cardName, cardGroupKey, creditCost,
  analyzeCard, allowedZones, effectiveJp, getKeywords, canAttack, keywordTags, describeCardType,
  counterKey, counterLabel, validateDeck, isOfficeZone, outerWearable, effectiveZoneOf, costTier, cardAliases, cardTraits,
  createMatch, allInPlay, allInsts, findInstByUid, drawCards, gainPower, spendPower, healPlayer, damagePlayer,
  concede,
  playCard, destroyCard, resolveAttack, previewAttack, findBlocker, beginTurn, endTurn, mulligan,
  activateAbility, abilityUsesLeft, getValidTargets, effectiveClauses, activeRelativePower,
  targetInAttackPath, attackSourceLanes, augmentHostEligible, chooseAugmentHost, effectiveRuleText,
  parseOps, applyOp, executeOps, fireTriggers, autoResolveText, conditionHolds, requirementHolds, evalRequirementText, requirementText,
  addCounterToInst, removeCounterFromInst,
  aiMulliganDecision, aiStep, aiAttackLanes,
  fmtSigned, fmtPct, gaugePct, pName, oppOf,
};
root.FCGEngine = FCGEngine;
