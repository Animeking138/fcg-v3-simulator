/* ==========================================================================
   FCG V3 — RULES ENGINE (part 4/5): effect operations & trigger dispatch
   ========================================================================== */
const SOURCE_ONLY_TRIGGERS = new Set([
  'whenPlayed', 'whenKilled', 'whenAttacking', 'beforeAttacking', 'afterAttacking',
  'whenBlocking', 'whenFighting', 'agony', 'uponVirus', 'uponLight',
]);

function addCounterToInst(state, inst, name, n) {
  if (!inst || !n) return;
  const key = counterKey(name);
  inst.counters = inst.counters || {};
  inst.counters[key] = (inst.counters[key] || 0) + n;
  addLog(state, `${cardName(inst.cardId)} gains ${n} ${counterLabel(key)} counter${Math.abs(n) === 1 ? '' : 's'} (now ${inst.counters[key]}).`, 'counter');
  if (key === 'virus' && n > 0) fireTriggers(state, inst.owner, 'uponVirus', inst);
  if (key === 'light' && n > 0) fireTriggers(state, inst.owner, 'uponLight', inst);
}

function removeCounterFromInst(state, inst, name, n = 1) {
  if (!inst) return;
  inst.counters = inst.counters || {};
  const key = counterKey(name);
  if (key && inst.counters[key] > 0) {
    inst.counters[key] = Math.max(0, inst.counters[key] - n);
    addLog(state, `${cardName(inst.cardId)} loses ${n} ${counterLabel(key)} counter (now ${inst.counters[key]}).`, 'counter');
    return;
  }
  for (const k of Object.keys(inst.counters)) {
    if (inst.counters[k] > 0) {
      inst.counters[k] = Math.max(0, inst.counters[k] - n);
      addLog(state, `${cardName(inst.cardId)} loses ${n} ${counterLabel(k)} counter (now ${inst.counters[k]}).`, 'counter');
      return;
    }
  }
  addLog(state, `${cardName(inst.cardId)} has no counters to remove.`, 'counter');
}

function autoPickTarget(state, p, op, sourceInst) {
  const opp = oppOf(p);
  const oppCards = allInPlay(state, opp).filter(x => x.zone !== 'wearable');
  const ownCards = allInPlay(state, p).filter(x => x.zone !== 'wearable');
  const byJp = (arr) => arr.slice().sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  if (op.type === 'destroyTarget' || op.type === 'debuffTarget' || op.type === 'deactivateTarget') {
    const best = byJp(oppCards)[0];
    return best || null;
  }
  if (op.type === 'buffTarget' || op.type === 'reactivateTarget') {
    return sourceInst || ownCards[0] || null;
  }
  if (op.type === 'addCounter') {
    if (op.scope === 'self') return sourceInst;
    if (op.scope === 'target') return sourceInst || ownCards[0] || byJp(oppCards)[0] || null;
  }
  return sourceInst || null;
}

function applyOp(state, p, op, sourceInst, ctx = {}) {
  if (!op || state.winner !== null) return;
  const pl = state.players[p];
  const opp = oppOf(p);
  const label = ctx.label || (sourceInst ? cardName(sourceInst.cardId) : pName(state, p));
  const targetInst = () => {
    if (ctx.targetUid) {
      const t = findInstByUid(state, ctx.targetUid);
      if (t) return t;
    }
    return autoPickTarget(state, p, op, sourceInst);
  };
  switch (op.type) {
    case 'draw':
      drawCards(state, p, op.n);
      break;
    case 'opponentDraw':
      drawCards(state, opp, op.n);
      break;
    case 'bothDraw':
      drawCards(state, p, op.n);
      drawCards(state, opp, op.n);
      break;
    case 'gainPower':
      gainPower(state, p, op.pct, `${label}: gain ${op.pct}%`);
      break;
    case 'payPower':
      spendPower(state, p, op.pct, `${label}: pay ${op.pct}%`);
      break;
    case 'setPower':
      state.gauge = 0;
      addLog(state, `${label}: sets the Power gauge to 0%.`, 'power');
      break;
    case 'heal':
      healPlayer(state, p, op.n);
      break;
    case 'damage':
      damagePlayer(state, opp, op.n);
      break;
    case 'selfDamage':
      damagePlayer(state, p, op.n);
      break;
    case 'buffSelf':
      if (sourceInst) {
        sourceInst.jpCounters = (sourceInst.jpCounters || 0) + op.n;
        addLog(state, `${cardName(sourceInst.cardId)} gains +${op.n} JP counter (JP now ${effectiveJp(state, sourceInst)}).`, 'buff');
      }
      break;
    case 'buffAll': {
      const filter = String(op.filter || '').toLowerCase();
      const cards = allInPlay(state, p).filter(x => x.zone !== 'wearable');
      const matches = cards.filter(x => {
        const c = getCard(x.cardId) || {};
        if (!filter) return true;
        if (filter.includes('music box')) return (x.counters.musicBox || 0) > 0;
        if (filter.includes('least jp')) return true;
        return (c.name || '').toLowerCase().includes(filter) || (c.type || '').toLowerCase().includes(filter) || (c.design || '').toLowerCase().includes(filter);
      });
      for (const x of matches) x.jpCounters = (x.jpCounters || 0) + op.n;
      addLog(state, `${label}: ${matches.length} card(s) gain +${op.n} JP.`, 'buff');
      break;
    }
    case 'buffTarget': {
      const t = targetInst();
      if (t) {
        t.jpCounters = (t.jpCounters || 0) + op.n;
        addLog(state, `${cardName(t.cardId)} gains +${op.n} JP (JP now ${effectiveJp(state, t)}).`, 'buff');
      }
      break;
    }
    case 'debuffTarget': {
      const t = targetInst();
      if (t) {
        t.jpCounters = (t.jpCounters || 0) - op.n;
        addLog(state, `${cardName(t.cardId)} gets -${op.n} JP counter (JP now ${effectiveJp(state, t)}).`, 'debuff');
      } else addLog(state, `${label}: no valid target for -${op.n} JP.`, 'info');
      break;
    }
    case 'addCounter': {
      if (op.scope === 'allOwn') {
        for (const x of allInPlay(state, p).filter(x => x.zone !== 'wearable')) addCounterToInst(state, x, op.name, op.n);
      } else if (op.scope === 'multi') {
        const own = allInPlay(state, p).filter(x => x.zone !== 'wearable');
        const oppC = allInPlay(state, opp).filter(x => x.zone !== 'wearable');
        const picks = [sourceInst || own[0], own.find(x => x !== (sourceInst || own[0])) || oppC[0]].filter(Boolean);
        for (const x of picks.slice(0, 2)) addCounterToInst(state, x, op.name, op.n);
      } else {
        const t = op.scope === 'self' ? sourceInst : targetInst();
        if (t) addCounterToInst(state, t, op.name, op.n);
        else addLog(state, `${label}: no valid card for ${op.name} counter.`, 'info');
      }
      break;
    }
    case 'removeCounter': {
      const t = ctx.targetUid ? findInstByUid(state, ctx.targetUid) : sourceInst;
      if (t) removeCounterFromInst(state, t, op.name, op.n);
      break;
    }
    case 'deactivateSelf':
      if (sourceInst) { sourceInst.tapped = true; addLog(state, `${cardName(sourceInst.cardId)} deactivates.`, 'tap'); }
      break;
    case 'reactivateSelf':
      if (sourceInst) { sourceInst.tapped = false; addLog(state, `${cardName(sourceInst.cardId)} reactivates.`, 'ready'); }
      break;
    case 'deactivateTarget': {
      const t = targetInst();
      if (t) { t.tapped = true; addLog(state, `${cardName(t.cardId)} is deactivated.`, 'tap'); }
      break;
    }
    case 'reactivateTarget': {
      const t = targetInst();
      if (t) { t.tapped = false; addLog(state, `${cardName(t.cardId)} is reactivated.`, 'ready'); }
      break;
    }
    case 'destroySelf':
      if (sourceInst) destroyCard(state, sourceInst, { effect: true });
      break;
    case 'destroyTarget': {
      const t = targetInst();
      if (t) destroyCard(state, t, { effect: true });
      else addLog(state, `${label}: no valid target to destroy.`, 'info');
      break;
    }
    case 'discard': {
      for (let i = 0; i < op.n; i++) {
        if (!pl.hand.length) { addLog(state, `${pl.name} has no cards to discard.`, 'info'); break; }
        const cid = pl.hand.pop();
        pl.discard.push(cid);
        addLog(state, `${pl.name} discards ${cardName(cid)}.`, 'discard');
      }
      break;
    }
    case 'opponentDiscard': {
      const o = state.players[opp];
      for (let i = 0; i < op.n; i++) {
        if (!o.hand.length) break;
        const cid = o.hand.pop();
        o.discard.push(cid);
        addLog(state, `${o.name} discards ${cardName(cid)}.`, 'discard');
      }
      break;
    }
    case 'mill': {
      let moved = 0;
      for (let i = 0; i < op.n; i++) {
        if (!pl.deck.length) break;
        const cid = pl.deck.pop();
        pl.discard.push(cid);
        moved++;
      }
      addLog(state, `${pl.name} discards the top ${moved} card(s) of their deck.`, 'discard');
      break;
    }
    case 'archive': {
      const n = Math.min(op.n || 1, pl.deck.length);
      if (!n) { addLog(state, `${pl.name}'s deck is empty (Archive).`, 'info'); break; }
      const top = pl.deck.splice(pl.deck.length - n, n).reverse();
      pl.deck.unshift(...top);
      addLog(state, `${pl.name} reveals ${top.map(c => cardName(c)).join(', ')} and Archives ${n === 1 ? 'it' : 'them'} to the bottom of the deck.`, 'archive');
      break;
    }
    case 'reveal': {
      const n = Math.min(op.n || 1, pl.deck.length);
      const top = pl.deck.slice(pl.deck.length - n).reverse();
      addLog(state, `${pl.name} reveals ${top.map(c => cardName(c)).join(', ') || 'nothing'}.`, 'archive');
      break;
    }
    case 'token':
      playToken(state, p, op.name);
      break;
    case 'salvageTop': {
      if (!pl.discard.length) { addLog(state, `${pl.name}'s Scrap pile is empty.`, 'info'); break; }
      const cid = pl.discard[pl.discard.length - 1];
      const key = `${cid}#${p}`;
      if (state.retrievedThisTurn[key]) {
        addLog(state, `[Anti-Recursion] Blocked retrieval of ${cardName(cid)}: same copy already salvaged this turn.`, 'anti');
        break;
      }
      state.retrievedThisTurn[key] = true;
      pl.discard.pop();
      pl.hand.push(cid);
      addLog(state, `${pl.name} salvages ${cardName(cid)} from Scrap to hand.`, 'salvage');
      break;
    }
    case 'returnSelf': {
      if (!sourceInst) break;
      const key = `${sourceInst.cardId}#${sourceInst.uid}`;
      if (state.retrievedThisTurn[key]) {
        addLog(state, `[Anti-Recursion] Blocked self-return of ${cardName(sourceInst.cardId)}: already returned this turn.`, 'anti');
        break;
      }
      state.retrievedThisTurn[key] = true;
      const cid = sourceInst.cardId;
      removeInstFromPlay(state, sourceInst);
      state.players[sourceInst.owner].hand.push(cid);
      addLog(state, `${cardName(cid)} returns to ${pName(state, sourceInst.owner)}'s hand.`, 'salvage');
      break;
    }
    default:
      addLog(state, `[Manual] ${label}: unresolved op "${op.type}".`, 'manual');
  }
}

function executeOps(state, p, ops, sourceInst, ctx = {}) {
  if (!ops || !ops.length) return 0;
  let count = 0;
  for (const op of ops) {
    if (state.winner !== null) break;
    applyOp(state, p, op, sourceInst, ctx);
    count++;
  }
  return count;
}

function playToken(state, p, rawName) {
  const pl = state.players[p];
  const card = tokenCardByName(rawName);
  const zones = allowedZones(card);
  let zone = null;
  for (const z of LANES) if (zones.includes(z) && !pl.slots[z]) { zone = z; break; }
  if (!zone) {
    addLog(state, `${pl.name} cannot place ${card.name}: no open lane space.`, 'info');
    return null;
  }
  const inst = createInst(state, card.id, p, zone);
  if (/aggressive/i.test(card.effect || '')) inst.flags.grantedAggressive = true;
  placeInst(state, p, inst, zone);
  addLog(state, `${pl.name} plays token ${card.name} to ${ZONE_LABEL[zone]}.`, 'token');
  return inst;
}

function fireTriggers(state, p, triggerName, sourceInst, ctx = {}) {
  if (state.winner !== null) return;
  if ((state.triggerDepth || 0) > 8) {
    addLog(state, `[Anti-Recursion] Trigger chain depth exceeded while resolving ${triggerName}; blocked.`, 'anti');
    return;
  }
  state.triggerDepth = (state.triggerDepth || 0) + 1;
  try {
    const sources = [];
    if (SOURCE_ONLY_TRIGGERS.has(triggerName) && sourceInst) {
      sources.push(sourceInst);
    } else {
      const seen = new Set();
      for (const x of allInPlay(state, p)) { if (!seen.has(x.uid)) { seen.add(x.uid); sources.push(x); } }
      if (sourceInst && !seen.has(sourceInst.uid)) sources.push(sourceInst);
    }
    for (const inst of sources) {
      if (state.winner !== null) break;
      const card = getCard(inst.cardId);
      if (!card) continue;
      const a = analyzeCard(card);
      const list = (a.triggers && a.triggers[triggerName]) || [];
      if (!list.length) continue;
      const owner = inst.owner != null ? inst.owner : p;
      for (const cl of list) {
        if (state.winner !== null) break;
        const key = `${inst.uid}:${triggerName}:${state.turnSerial}`;
        state.triggerCounts[key] = (state.triggerCounts[key] || 0) + 1;
        if (state.triggerCounts[key] > 4) {
          addLog(state, `[Anti-Recursion] Blocked repeated ${cl.label} trigger on ${card.name}.`, 'anti');
          continue;
        }
        addLog(state, `[Trigger] ${card.name} — ${cl.label}: ${cl.text}`, 'trigger');
        if (cl.ops && cl.ops.length) {
          executeOps(state, owner, cl.ops, inst, ctx);
          if (!cl.simple) addLog(state, `[Manual] ${card.name}: apply any conditional part of "${cl.text.slice(0, 120)}" if it applies.`, 'manual');
        } else {
          addLog(state, `[Manual] ${card.name}: resolve "${cl.text.slice(0, 160)}" manually.`, 'manual');
        }
      }
    }
  } finally {
    state.triggerDepth = Math.max(0, (state.triggerDepth || 1) - 1);
  }
}
