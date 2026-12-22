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
    const hosts = allInPlay(state, p).filter(x => x.zone !== 'wearable' && (LANES.includes(x.zone) || x.zone === 'office'))
      .sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
    if (!hosts.length) return null;
    return { zone: 'attach', targetUid: hosts[0].uid };
  }
  if (allowed.includes('persistent')) return { zone: 'persistent' };
  const lanes = allowed.filter(z => LANES.includes(z) && !pl.slots[z]);
  if (lanes.length) {
    const kw = analyzeCard(card).keywords;
    let best = null, bestScore = -999;
    for (const z of lanes) {
      const oppCard = opp.slots[z];
      let score = 0;
      if (!oppCard) score = 12;
      else if (oppCard.tapped) score = 10;
      else {
        const diff = (card.jp || 0) - effectiveJp(state, oppCard);
        score = diff > 0 ? 8 + diff : diff === 0 ? 2 : -6;
      }
      if (opp.slots.office && !opp.slots.office.tapped && !kw.unstoppable) score -= 1;
      if (score > bestScore) { bestScore = score; best = z; }
    }
    if (best) return { zone: best };
  }
  if (allowed.includes('office') && !pl.slots.office) return { zone: 'office' };
  if (allowed.includes('offMap')) return { zone: 'offMap' };
  return null;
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

  // 2) Activate simple optional abilities
  if (mem.abilities < 4) {
    const own = allInPlay(state, p).filter(x => x.zone !== 'wearable');
    for (const inst of own) {
      const card = getCard(inst.cardId);
      if (!card) continue;
      const a = analyzeCard(card);
      for (let ci = 0; ci < a.clauses.length; ci++) {
        const cl = a.clauses[ci];
        if (cl.trigger !== 'opt' || !cl.simple) continue;
        if (abilityUsesLeft(state, inst, cl) <= 0) continue;
        const ops = cl.ops || [];
        if (!ops.length) continue;
        const goodTypes = new Set(['gainPower', 'draw', 'heal', 'damage', 'buffSelf', 'buffAll', 'token', 'addCounter', 'archive', 'debuffTarget', 'deactivateTarget', 'destroyTarget', 'bothDraw', 'opponentDraw']);
        if (!ops.some(o => goodTypes.has(o.type))) continue;
        if (ops.some(o => o.type === 'selfDamage' && o.n > 2)) continue;
        const pay = ops.find(o => o.type === 'payPower');
        if (pay && pay.pct > safeLimit) continue;
        if (ops.some(o => o.type === 'discard') && pl.hand.length <= 1) continue;
        if (cl.scrap && (card.jp || 0) > 0) continue;
        let targetUid = null;
        if (opsNeedTarget(ops)) {
          const valid = getValidTargets(state, p, inst, ops);
          if (!valid.length) continue;
          const oppP = oppOf(p);
          const oppValid = valid.filter(x => x.owner === oppP);
          const ownValid = valid.filter(x => x.owner === p);
          let t = null;
          if (ops.some(o => ['debuffTarget', 'deactivateTarget', 'destroyTarget'].includes(o.type))) {
            t = oppValid.sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a))[0] || valid[0];
          } else if (ops.some(o => ['buffTarget', 'reactivateTarget'].includes(o.type))) {
            t = ownValid.sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a))[0] || valid[0];
          } else {
            t = valid.includes(inst) ? inst : valid[0];
          }
          targetUid = t ? t.uid : null;
        }
        const res = activateAbility(state, p, inst.uid, ci, { targetUid });
        if (res.ok) {
          mem.abilities++;
          return { done: false, action: 'ability', card: card.name };
        }
      }
    }
  }

  // 3) Attacks
  const attackers = allInPlay(state, p)
    .filter(x => LANES.includes(x.zone) && canAttack(state, x))
    .sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  for (const atk of attackers) {
    if (state.winner !== null) return { done: true, action: 'gameover' };
    if (!canAttack(state, atk)) continue;
    let bestLane = null, bestVal = -999;
    for (const lane of LANES) {
      const pv = previewAttack(state, atk, lane);
      let val = -100;
      if (pv.outcome === 'direct') val = 100 + pv.jpA * 2;
      else if (pv.outcome === 'win') val = 60 + pv.jpD * 8;
      else if (pv.outcome === 'tie') val = pv.jpD === 0 ? 5 : -20;
      if (val > bestVal) { bestVal = val; bestLane = lane; }
    }
    if (bestLane && bestVal > 0) {
      const res = resolveAttack(state, atk.uid, bestLane);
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
  LANES, ZONE_LABEL, ZONE_ORDER,
  initCards, getCard, tokenCardByName, cardName, cardGroupKey, creditCost,
  analyzeCard, allowedZones, effectiveJp, getKeywords, canAttack, keywordTags, describeCardType,
  counterKey, counterLabel, validateDeck,
  createMatch, allInPlay, allInsts, findInstByUid, drawCards, gainPower, spendPower, healPlayer, damagePlayer,
  concede,
  playCard, destroyCard, resolveAttack, previewAttack, findBlocker, beginTurn, endTurn, mulligan,
  activateAbility, resolveManualClause, applyManualAction, abilityUsesLeft, getValidTargets,
  aiMulliganDecision, aiStep,
  fmtSigned, fmtPct, gaugePct, pName, oppOf,
};
root.FCGEngine = FCGEngine;
