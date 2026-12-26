/* ==========================================================================
   FCG V3 — RULES ENGINE (part 4/5): effect operations & trigger dispatch
   Every operation resolves automatically with deterministic targeting.
   ========================================================================== */
const SOURCE_ONLY_TRIGGERS = new Set([
  'whenPlayed', 'whenKilled', 'whenAttacking', 'beforeAttacking', 'afterAttacking',
  'whenBlocking', 'whenFighting', 'agony', 'uponVirus', 'uponLight',
]);

function parseGrantedClauses(text) {
  const raw = String(text || '').replace(/\bANGOY\b/gi, 'AGONY');
  const { clauses, passive } = splitClauses(raw);
  const out = [];
  const make = (cl) => {
    const copy = Object.assign({}, cl);
    copy.ops = parseOps(copy.text);
    copy.scrap = /\bscrap this (?:card|character|one)\b/i.test(copy.text);
    return copy;
  };
  if (passive && passive.trim()) {
    const ptext = passive.trim();
    if (!clauses.length) {
      // Agony abilities without an explicit timing label are normally
      // activated ("You may remove ... to ...") or continuous effects.
      let trigger = 'agonyPassive';
      let label = 'Agony (Passive)';
      if (/^(?:you may|choose|remove|move|discard|pay|draw|deal|gain|heal|add|deactivate|reactivate|kill|play|place|take|flip)\b/i.test(ptext) ||
          /\bto (?:reactivate|deal|gain|heal|draw|kill|play|move|add)\b/i.test(ptext)) {
        trigger = 'opt';
        label = 'Agony';
      } else if (/^when\b/i.test(ptext)) {
        if (/would be killed|is killed|killed\b/i.test(ptext)) trigger = 'whenKilled';
        else if (/attacks?\b/i.test(ptext) && /blocks?\b/i.test(ptext)) trigger = 'afterAttacking';
        else if (/attacks?\b/i.test(ptext)) trigger = 'whenAttacking';
        else if (/blocks?\b/i.test(ptext)) trigger = 'whenBlocking';
        else trigger = 'agonyPassive';
        label = 'Agony (' + trigger + ')';
      }
      out.push(make({ trigger, label, text: ptext, uses: 1 }));
    } else {
      // Passive prefix attached to labelled trigger(s), e.g. "Cards have -1 JP
      // while blocking this card's attacks. START OF YOUR TURN: ...".
      out.push(make({ trigger: 'agonyPassive', label: 'Agony (Passive)', text: ptext, uses: 1 }));
    }
  }
  for (const cl of clauses) out.push(make(cl));
  return out;
}

/* All clauses a card copy currently has access to: its printed clauses plus
   its own Agony body and Agony-granted abilities from cards in its STACK. */
function effectiveClauses(state, inst) {
  if (!inst) return [];
  const card = getCard(inst.cardId);
  const out = [];
  const grantFromCard = (sourceCard, sourceUid, stackIndex) => {
    if (!sourceCard) return;
    const an = analyzeCard(sourceCard);
    for (const cl of an.clauses) {
      if (cl.trigger !== 'agony') continue;
      for (const sub of parseGrantedClauses(cl.text)) {
        sub.grantedBy = sourceCard.name;
        sub.grantedFromUid = sourceUid || null;
        sub.sourceCardId = sourceCard.id;
        if (stackIndex != null) sub.grantedStackIndex = stackIndex;
        out.push(sub);
      }
    }
  };
  if (card) {
    const an = analyzeCard(card);
    const augs = typeof attachedAugments === 'function' ? attachedAugments(inst) : [];
    const cursedMask = augs.some(a => /You may change that effect to read/i.test((getCard(a.cardId) || {}).effect || ''));
    let replacedOpt = false;
    for (const cl of an.clauses) {
      if (cl.trigger === 'agony') {
        grantFromCard(card, inst.uid, null);
      } else if (cursedMask && cl.trigger === 'opt' && !replacedOpt) {
        // Cursed Freddy Mask: change that {Per Turn} effect to read
        // "{Once Per Turn: Gain 10% Power}".
        const sub = parseGrantedClauses('ONCE PER TURN: Gain 10% Power').find(x => x.trigger === 'opt');
        if (sub) { sub.grantedBy = 'Cursed Freddy Mask'; sub.grantedFromUid = inst.uid; out.push(sub); replacedOpt = true; continue; }
        out.push(Object.assign({}, cl));
      } else {
        out.push(Object.assign({}, cl));
      }
    }
    // Attached AUGMENT cards can grant the host triggered/activated text
    // (e.g. Roxy's Eyes: "That card gains this effect: WHEN ATTACKING: ...").
    for (const a of augs) {
      const ac = getCard(a.cardId);
      const at = (ac && ac.effect) || '';
      const gm = at.match(/gains this effect:\s*([^\n]+?)(?:\.(?:\s|$)|$)/i);
      if (gm) {
        for (const sub of parseGrantedClauses(gm[1])) {
          sub.grantedBy = ac.name;
          sub.grantedFromUid = a.uid;
          out.push(sub);
        }
      }
    }
  }
  const stackEntries = (Array.isArray(inst.stacks) && inst.stacks.length)
    ? inst.stacks
    : (Array.isArray(inst._frozenStackCards) ? inst._frozenStackCards : []);
  if (stackEntries.length) {
    stackEntries.forEach((entry, i) => {
      const cid = typeof entry === 'string' ? entry : entry && entry.cardId;
      const sc = getCard(cid);
      if (sc) grantFromCard(sc, `${inst.uid}:stack:${i}`, i);
    });
  }
  out.forEach((cl, i) => { cl._idx = i; });
  return out;
}

function addCounterToInst(state, inst, name, n, max) {
  if (!inst || !n) return;
  const key = counterKey(name);
  inst.counters = inst.counters || {};
  const cur = inst.counters[key] || 0;
  let add = n;
  if (max != null && cur + add > max) add = Math.max(0, max - cur);
  if (!add) { addLog(state, `${cardName(inst.cardId)} is at its counter limit (${max}).`, 'counter'); return; }
  if (add < 0) {
    inst.counters[key] = Math.max(0, cur + add);
    addLog(state, `${cardName(inst.cardId)} loses ${-add} ${counterLabel(key)} counter (now ${inst.counters[key]}).`, 'counter');
    return;
  }
  // Add one at a time so UPON_VIRUS / UPON_LIGHT triggers fire every time a
  // counter is added while the continuous WITH_* clause requires count >= 1.
  for (let i = 0; i < add; i++) {
    inst.counters[key] = (inst.counters[key] || 0) + 1;
    if (key === 'virus') fireTriggers(state, inst.owner, 'uponVirus', inst);
    else if (key === 'light') fireTriggers(state, inst.owner, 'uponLight', inst);
    if (state.winner !== null) break;
  }
  addLog(state, `${cardName(inst.cardId)} gains ${add} ${counterLabel(key)} counter${Math.abs(add) === 1 ? '' : 's'} (now ${inst.counters[key]}).`, 'counter');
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
  if (inst.jpCounters > 0) {
    inst.jpCounters = Math.max(0, inst.jpCounters - n);
    addLog(state, `${cardName(inst.cardId)} loses ${n} +1 JP counter (now ${inst.jpCounters}).`, 'counter');
    return;
  }
  addLog(state, `${cardName(inst.cardId)} has no counters to remove.`, 'counter');
}

function autoPickTarget(state, p, op, sourceInst) {
  const opp = oppOf(p);
  const oppCards = allInPlay(state, opp).filter(x => !isAttachedZone(x.zone));
  const ownCards = allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const desc = arr => arr.slice().sort((a, b) => effectiveJp(state, b) - effectiveJp(state, a));
  const asc = arr => arr.slice().sort((a, b) => effectiveJp(state, a) - effectiveJp(state, b));
  const pick = (arr, filter) => {
    if (!filter) return arr[0] || null;
    const m = arr.filter(x => matchesFilter(state, x, filter));
    return m[0] || arr[0] || null;
  };
  const scope = op.scope || 'target';

  if (op.type === 'buffTarget') {
    if (scope === 'opp') return pick(desc(oppCards), op.filter);
    if (scope === 'self') return sourceInst;
    return pick(desc(ownCards), op.filter) || sourceInst || null;
  }
  if (op.type === 'reactivateTarget') {
    const tapped = ownCards.filter(x => x.tapped);
    return tapped[0] || sourceInst || ownCards[0] || null;
  }
  if (op.type === 'debuffTarget' || op.type === 'deactivateTarget') {
    if (scope === 'own') return pick(desc(ownCards), op.filter);
    if (scope === 'self') return sourceInst;
    return pick(desc(oppCards), op.filter) || pick(asc(ownCards), op.filter) || null;
  }
  if (op.type === 'destroyTarget') {
    if (scope === 'own') return pick(asc(ownCards), op.filter);
    if (scope === 'self') return sourceInst;
    return pick(desc(oppCards), op.filter);
  }
  if (op.type === 'moveTarget') {
    const pool = (scope === 'own' || scope === 'allOwn') ? ownCards : oppCards;
    return pick(desc(pool), op.filter);
  }
  if (op.type === 'bounceTarget') {
    if (scope === 'own') return pick(asc(ownCards), op.filter);
    return pick(desc(oppCards), op.filter);
  }
  if (op.type === 'addCounter') {
    if (scope === 'self') return sourceInst;
    if (scope === 'opp') return pick(desc(oppCards), op.filter);
    return sourceInst || ownCards[0] || oppCards[0] || null;
  }
  if (op.type === 'removeCounter') return sourceInst;
  return sourceInst || null;
}

function openZoneFor(state, p, card, excludeZone) {
  const pl = state.players[p];
  const allowed = allowedZones(card);
  const a = analyzeCard(card);
  if (allowed.includes('persistent')) return 'persistent';
  if (allowed.includes('attach')) {
    if (a.keywords.augment) return chooseAugmentHost(state, p, card) ? 'attach' : null;
    const hosts = allInPlay(state, p).filter(x => !isAttachedZone(x.zone) && x.zone !== 'persistent' && x.uid && (LANES.includes(x.zone) || isOfficeZone(x.zone) || x.zone === 'offMap'));
    return hosts.length ? 'attach' : null;
  }
  for (const z of LANES) {
    if (!allowed.includes(z) || z === excludeZone) continue;
    if (pl.slots[z] && (!shareHostForCard(state, p, card, z) || a.keywords.giant)) continue;
    if (a.keywords.giant) {
      const partner = (ADJACENT_LANES[z] || []).find(az => !pl.slots[az] && az !== excludeZone);
      if (!partner) continue;
    }
    return z;
  }
  for (const z of OFFICE_ZONES) {
    if (!allowed.includes(z) || z === excludeZone) continue;
    if (pl.slots[z] && (!shareHostForCard(state, p, card, z) || a.keywords.giant)) continue;
    if (a.keywords.giant) {
      const other = z === 'office' ? 'office2' : 'office';
      if (pl.slots[other] || other === excludeZone) continue;
    }
    return z;
  }
  if (allowed.includes('offMap')) return 'offMap';
  return null;
}

function putCardIntoPlay(state, p, cardId, discount, sourceInst, preferredZone) {
  const card = getCard(cardId);
  if (!card || card.power == null) return null;
  const pl = state.players[p];
  let zone = preferredZone || openZoneFor(state, p, card);
  if (!zone) return null;
  const a = analyzeCard(card);
  if (zone !== 'attach' && zone !== 'persistent' && zone !== 'offMap') {
    const allowed = allowedZones(card);
    let zoneOk = allowed.includes(zone) && (!pl.slots[zone] || (shareHostForCard(state, p, card, zone) && !a.keywords.giant));
    if (zoneOk && a.keywords.giant && (LANES.includes(zone) || isOfficeZone(zone))) {
      if (LANES.includes(zone)) zoneOk = !!(ADJACENT_LANES[zone] || []).find(az => !pl.slots[az]);
      else zoneOk = !pl.slots[zone === 'office' ? 'office2' : 'office'];
    }
    if (!zoneOk) zone = openZoneFor(state, p, card);
    if (!zone) return null;
  }
  const inst = createInst(state, cardId, p, zone);
  let host = null;
  const shareHost = (zone !== 'attach' && zone !== 'persistent' && zone !== 'offMap') ? shareHostForCard(state, p, card, zone) : null;
  if (zone === 'attach') {
    if (a.keywords.augment) {
      host = chooseAugmentHost(state, p, card);
    } else {
      const hosts = allInPlay(state, p).filter(x => !isAttachedZone(x.zone) && x.zone !== 'persistent' && (LANES.includes(x.zone) || isOfficeZone(x.zone) || x.zone === 'offMap'))
        .sort((a2, b2) => effectiveJp(state, b2) - effectiveJp(state, a2));
      host = hosts[0] || null;
    }
    if (!host) return null;
    inst.zone = a.keywords.augment ? 'augment' : 'wearable';
    inst.hostUid = host.uid;
    inst.hostOwner = host.owner;
    host.wearables.push(inst);
  } else if (shareHost) {
    setupSharedGuest(state, shareHost, inst);
  } else {
    placeInst(state, p, inst, zone);
    if (a.keywords.giant && (LANES.includes(zone) || isOfficeZone(zone))) {
      let partner = null;
      if (LANES.includes(zone)) {
        partner = (ADJACENT_LANES[zone] || []).find(az => !pl.slots[az]);
      } else {
        const other = zone === 'office' ? 'office2' : 'office';
        if (!pl.slots[other]) partner = other;
      }
      if (!partner) { removeInstFromPlay(state, inst); return null; }
      inst.span = [zone, partner];
      pl.slots[partner] = inst;
    }
  }
  let cost = card.power || 0;
  if (discount) cost = Math.round(cost * (100 - Math.min(100, discount)) / 100);
  if (cost > 0) spendPower(state, p, cost, `${pl.name} plays ${card.name} (cost ${cost}%)`);
  else if (cost < 0) gainPower(state, p, -cost, `${pl.name} gains ${-cost}% from ${card.name}`);
  addLog(state, `${pl.name} plays ${card.name} to ${ZONE_LABEL[inst.zone] || 'the map'} for ${cost}% power.`, 'card');
  applyBizarreOnPlay(state, p, card, a);
  fireTriggers(state, p, 'whenPlayed', inst);
  if (a.keywords.augment && state.winner === null) {
    if (typeof resolveAugmentAttach === 'function') {
      resolveAugmentAttach(state, p, inst, host);
    } else if (a.ops && a.ops.length) {
      executeOps(state, p, a.ops, inst, { targetUid: host ? host.uid : null, augmentHostUid: host ? host.uid : null });
    }
  }
  // One-shot Customizations resolve and move to Scrap.
  if (isOneShotCustomization(card) && state.winner === null) {
    if (a.ops && a.ops.length) executeOps(state, p, a.ops, inst, {});
    if (state.winner === null) {
      removeInstFromPlay(state, inst);
      pl.discard.push(cardId);
      addLog(state, `${card.name} resolves and goes to ${pl.name}'s Scrap pile.`, 'card');
    }
  }
  return inst;
}

function antiRecursionKey(card) {
  if (!card) return '';
  return String(card.name || card.id || '').trim().toLowerCase();
}

function antiRecursionBlocked(state, p, card, sourceInst) {
  if (!card) return true;
  const key = antiRecursionKey(card);
  if (sourceInst) {
    const srcCard = getCard(sourceInst.cardId);
    if (srcCard && antiRecursionKey(srcCard) === key) return true;
  }
  if (state._chainRetrieved && state._chainRetrieved[`${key}#${p}`]) return true;
  return false;
}

function playFromZone(state, p, from, filter, discount, sourceInst) {
  const pl = state.players[p];
  const pool = from === 'salvage' ? pl.discard : from === 'deck' ? pl.deck : pl.hand;
  let idx = -1, best = -1e9;
  for (let i = pool.length - 1; i >= 0; i--) {
    const c = getCard(pool[i]);
    if (!c || c.power == null) continue;
    if (from === 'salvage' && antiRecursionBlocked(state, p, c, sourceInst)) continue;
    if (filter && !matchesFilter(state, { cardId: pool[i] }, filter)) continue;
    const score = (typeof aiCardScore === 'function' ? aiCardScore(c) : (c.jp || 0) * 10) - (c.power || 0) * 0.2;
    if (score > best) { best = score; idx = i; }
  }
  if (idx < 0) return null;
  const cid = pool.splice(idx, 1)[0];
  const card = getCard(cid);
  const inst = putCardIntoPlay(state, p, cid, discount || 0, sourceInst);
  if (!inst) {
    if (from === 'salvage') pl.discard.push(cid);
    else if (from === 'deck') pl.deck.push(cid);
    else pl.hand.push(cid);
    return null;
  }
  if (from === 'salvage' && card) {
    state._chainRetrieved = state._chainRetrieved || {};
    state._chainRetrieved[`${antiRecursionKey(card)}#${p}`] = true;
    addLog(state, `[Anti-Recursion] ${cardName(cid)} played from salvage is locked for this chain.`, 'anti');
  }
  return inst;
}

function bounceInst(state, inst) {
  if (!inst) return;
  const cid = inst.cardId;
  const owner = inst.owner;
  flushStacks(state, inst, 'hand');
  if (typeof detachAttachmentsOnLeave === 'function') detachAttachmentsOnLeave(state, inst);
  removeInstFromPlay(state, inst);
  state.players[owner].hand.push(cid);
  addLog(state, `${cardName(cid)} returns to ${pName(state, owner)}'s hand.`, 'salvage');
}

function moveInstToOpenZone(state, inst) {
  if (!inst) return null;
  const owner = inst.owner;
  const pl = state.players[owner];
  const card = getCard(inst.cardId);
  const a = analyzeCard(card);
  if (a.keywords.giant) {
    const avail = (z) => !pl.slots[z] || pl.slots[z] === inst;
    let dest = null, partner = null;
    const currentSpan = Array.isArray(inst.span) ? inst.span.slice() : null;
    for (const z of LANES) {
      const az = (ADJACENT_LANES[z] || []).find(x => avail(x));
      if (!az) continue;
      if (currentSpan && currentSpan.includes(z) && currentSpan.includes(az)) continue;
      dest = z; partner = az; break;
    }
    if (!dest && avail('office') && avail('office2') &&
        !(currentSpan && currentSpan.includes('office') && currentSpan.includes('office2'))) {
      dest = 'office'; partner = 'office2';
    }
    if (!dest) return null;
    const oldZone = inst.zone;
    removeInstFromPlay(state, inst);
    placeInst(state, owner, inst, dest);
    inst.span = [dest, partner];
    pl.slots[partner] = inst;
    return oldZone === dest ? null : dest;
  }
  const oldZone = inst.zone;
  const dest = openZoneFor(state, owner, card, oldZone);
  if (!dest || dest === oldZone || dest === 'attach') return null;
  removeInstFromPlay(state, inst);
  placeInst(state, owner, inst, dest);
  return dest;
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
  const ownCards = () => allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const oppCards = () => allInPlay(state, opp).filter(x => !isAttachedZone(x.zone));
  const scopedList = (scope, filter) => {
    let list;
    if (scope === 'allOpp' || scope === 'opp') list = oppCards();
    else if (scope === 'all') list = ownCards().concat(oppCards());
    else if (scope === 'adjacent' && sourceInst && LANES.includes(sourceInst.zone)) {
      const i = LANES.indexOf(sourceInst.zone);
      const zones = [LANES[i - 1], LANES[i + 1]].filter(Boolean);
      list = ownCards().filter(x => zones.includes(x.zone));
    } else list = ownCards();
    if (filter) list = list.filter(x => matchesFilter(state, x, filter));
    return list;
  };

  // Chica's Voice Box: a single-target effect from an opponent targeting the
  // augmented card is negated automatically by paying 30% (once per either
  // turn). destroyCard() applies the same protection with its own guard.
  const CHICA_TARGET_OPS = new Set(['debuffTarget', 'deactivateTarget', 'destroyTarget', 'bounceTarget', 'moveTarget', 'addCounter', 'removeCounter', 'buffTarget', 'reactivateTarget']);
  if (CHICA_TARGET_OPS.has(op.type) && typeof tryNegateChicaVoiceBox === 'function') {
    const scope = op.scope || 'target';
    if (scope === 'target' || scope === 'opp' || scope === 'own' || scope === 'self') {
      const t = targetInst();
      if (t && t.owner !== p && tryNegateChicaVoiceBox(state, t, p)) return;
    }
  }

  switch (op.type) {
    case 'draw': drawCards(state, p, op.n); break;
    case 'opponentDraw': drawCards(state, opp, op.n); break;
    case 'bothDraw': drawCards(state, p, op.n); drawCards(state, opp, op.n); break;
    case 'drawToHandSize': {
      const need = Math.max(0, op.n - pl.hand.length);
      if (need > 0) drawCards(state, p, need);
      else addLog(state, `${pl.name} already has ${pl.hand.length} cards in hand.`, 'info');
      break;
    }
    case 'gainPower':
      if (op.pct) gainPower(state, p, op.pct, `${label}: gain ${op.pct}%`);
      break;
    case 'gainPowerEqual': {
      let cost = 0;
      const src = ctx.targetUid ? findInstByUid(state, ctx.targetUid) : null;
      const ref = src || (state._lastKilledCardId ? { cardId: state._lastKilledCardId } : null) || sourceInst;
      if (ref) { const c = getCard(ref.cardId); if (c && c.power != null) cost = Math.abs(c.power); }
      if (!cost) cost = 20;
      gainPower(state, p, cost, `${label}: gain power equal to cost (${cost}%)`);
      break;
    }
    case 'payPower':
      if (op.pct) spendPower(state, p, op.pct, `${label}: pay ${op.pct}%`);
      break;
    case 'setPower': {
      const v = op.value != null ? op.value : 0;
      state.gauge = Math.max(-10, Math.min(10, p === 0 ? -v / 10 : v / 10));
      addLog(state, `${label}: sets Power to ${v}%.`, 'power');
      break;
    }
    case 'heal': healPlayer(state, p, op.n); break;
    case 'damage': if (op.n) damagePlayer(state, opp, op.n); break;
    case 'selfDamage': if (op.n) damagePlayer(state, p, op.n); break;
    case 'loseGame': loseGame(state, p, 'effect'); break;
    case 'winGame': loseGame(state, opp, 'effect'); break;
    case 'buffSelf':
      if (sourceInst) {
        const add = op.max != null ? Math.min(op.n, Math.max(0, op.max - (sourceInst.jpCounters || 0))) : op.n;
        sourceInst.jpCounters = (sourceInst.jpCounters || 0) + add;
        addLog(state, `${cardName(sourceInst.cardId)} gains +${add} JP counter (JP now ${effectiveJp(state, sourceInst)}).`, 'buff');
      }
      break;
    case 'debuffSelf':
      if (sourceInst) {
        sourceInst.jpCounters = (sourceInst.jpCounters || 0) - op.n;
        addLog(state, `${cardName(sourceInst.cardId)} gets -${op.n} JP (JP now ${effectiveJp(state, sourceInst)}).`, 'debuff');
      }
      break;
    case 'buffAll': {
      const list = scopedList(op.scope, op.filter);
      for (const x of list) x.jpCounters = (x.jpCounters || 0) + op.n;
      addLog(state, `${label}: ${list.length} card(s) gain +${op.n} JP.`, 'buff');
      break;
    }
    case 'debuffAll': {
      const list = scopedList(op.scope, op.filter);
      for (const x of list) x.jpCounters = (x.jpCounters || 0) - op.n;
      addLog(state, `${label}: ${list.length} card(s) get -${op.n} JP.`, 'debuff');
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
        addLog(state, `${cardName(t.cardId)} gets -${op.n} JP (JP now ${effectiveJp(state, t)}).`, 'debuff');
      } else addLog(state, `${label}: no valid target for -${op.n} JP.`, 'info');
      break;
    }
    case 'addCounter': {
      const scope = op.scope || 'target';
      let targets = [];
      if (scope === 'self') targets = [sourceInst];
      else if (scope === 'allOwn' || scope === 'own') targets = ownCards().filter(x => !op.filter || matchesFilter(state, x, op.filter));
      else if (scope === 'allOpp') targets = oppCards().filter(x => !op.filter || matchesFilter(state, x, op.filter));
      else if (scope === 'multi') {
        const own = ownCards();
        targets = [sourceInst || own[0], own.find(x => x !== (sourceInst || own[0])) || oppCards()[0]].filter(Boolean);
      } else { const t = targetInst(); if (t) targets = [t]; }
      if (!targets.filter(Boolean).length) addLog(state, `${label}: no valid card for ${op.name} counter.`, 'info');
      for (const t of targets) if (t) addCounterToInst(state, t, op.name, op.n, op.max);
      break;
    }
    case 'removeCounter': {
      const t = ctx.targetUid ? findInstByUid(state, ctx.targetUid)
        : (op.scope === 'self' || !op.scope || op.scope === 'target' ? sourceInst : targetInst());
      if (t) removeCounterFromInst(state, t, op.name, op.all ? 999 : op.n);
      break;
    }
    case 'moveCounter': {
      const from = sourceInst || allInsts(state).find(x => Object.values(x.counters || {}).some(v => v > 0));
      if (!from) break;
      const others = allInsts(state).filter(x => x !== from && !isAttachedZone(x.zone));
      const to = others[0] || from;
      const key = op.name ? counterKey(op.name) : '';
      const srcKey = key && (from.counters[key] || 0) > 0 ? key : Object.keys(from.counters || {}).find(k => from.counters[k] > 0);
      if (srcKey) {
        const moved = Math.min(op.n, from.counters[srcKey] || 0);
        from.counters[srcKey] = Math.max(0, from.counters[srcKey] - moved);
        addCounterToInst(state, to, srcKey, moved);
        addLog(state, `${label}: moves ${moved} ${counterLabel(srcKey)} counter to ${cardName(to.cardId)}.`, 'counter');
      } else if ((from.jpCounters || 0) > 0) {
        from.jpCounters -= op.n;
        to.jpCounters = (to.jpCounters || 0) + op.n;
        addLog(state, `${label}: moves ${op.n} +1 JP counter to ${cardName(to.cardId)}.`, 'counter');
      } else addLog(state, `${label}: no counter to move.`, 'info');
      break;
    }
    case 'deactivateSelf':
      if (sourceInst) {
        sourceInst.tapped = true;
        addLog(state, `${cardName(sourceInst.cardId)} deactivates.`, 'tap');
        if (typeof onCardDeactivated === 'function') onCardDeactivated(state, sourceInst);
      }
      break;
    case 'reactivateSelf':
      if (sourceInst) {
        sourceInst.tapped = false;
        addLog(state, `${cardName(sourceInst.cardId)} reactivates.`, 'ready');
        if (typeof onCardReactivated === 'function') onCardReactivated(state, sourceInst);
      }
      break;
    case 'deactivateTarget': {
      const t = targetInst();
      if (t) {
        const wasTapped = t.tapped;
        t.tapped = true;
        addLog(state, `${cardName(t.cardId)} is deactivated.`, 'tap');
        if (!wasTapped && typeof onCardDeactivated === 'function') onCardDeactivated(state, t);
      }
      break;
    }
    case 'reactivateTarget': {
      const t = targetInst();
      if (t) {
        t.tapped = false;
        addLog(state, `${cardName(t.cardId)} is reactivated.`, 'ready');
        if (typeof onCardReactivated === 'function') onCardReactivated(state, t);
      }
      break;
    }
    case 'deactivateAll': {
      const list = scopedList(op.scope, op.filter);
      for (const x of list) {
        const wasTapped = x.tapped;
        x.tapped = true;
        if (!wasTapped && typeof onCardDeactivated === 'function') onCardDeactivated(state, x);
      }
      addLog(state, `${label}: ${list.length} card(s) deactivated.`, 'tap');
      break;
    }
    case 'reactivateAll': {
      const list = scopedList(op.scope, op.filter);
      for (const x of list) {
        x.tapped = false;
        if (typeof onCardReactivated === 'function') onCardReactivated(state, x);
      }
      addLog(state, `${label}: ${list.length} card(s) reactivated.`, 'ready');
      break;
    }
    case 'destroySelf':
      if (sourceInst) destroyCard(state, sourceInst, { effect: true, byPlayer: p });
      break;
    case 'destroyTarget': {
      const t = targetInst();
      if (t) destroyCard(state, t, { effect: true, byPlayer: p, killer: sourceInst || null });
      else addLog(state, `${label}: no valid target to destroy.`, 'info');
      break;
    }
    case 'destroyAll': {
      const list = scopedList(op.scope, op.filter).slice();
      for (const x of list) { if (state.winner === null) destroyCard(state, x, { effect: true, byPlayer: p, killer: sourceInst || null }); }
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
        pl.discard.push(pl.deck.pop());
        moved++;
      }
      addLog(state, `${pl.name} discards the top ${moved} card(s) of their deck.`, 'discard');
      break;
    }
    case 'millBoth': {
      for (const q of [p, opp]) {
        const qp = state.players[q];
        for (let i = 0; i < op.n; i++) if (qp.deck.length) qp.discard.push(qp.deck.pop());
      }
      addLog(state, `Both players discard the top ${op.n} card(s) of their decks.`, 'discard');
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
    case 'revealBothDecks': {
      const names = [0, 1].map(q => {
        const qpl = state.players[q];
        const top = qpl && qpl.deck.length ? getCard(qpl.deck[qpl.deck.length - 1]) : null;
        return top ? top.name : 'nothing';
      });
      addLog(state, `${pl.name} reveals the top card of both decks (${pName(state, 0)}: ${names[0]}; ${pName(state, 1)}: ${names[1]}) and keeps both on top.`, 'archive');
      break;
    }
    case 'reveal': {
      const n = Math.min(op.n || 1, pl.deck.length);
      const top = pl.deck.slice(pl.deck.length - n).reverse();
      addLog(state, `${pl.name} reveals ${top.map(c => cardName(c)).join(', ') || 'nothing'}.`, 'archive');
      break;
    }
    case 'revealTake': {
      const n = Math.min(op.n || 1, pl.deck.length);
      if (!n) { addLog(state, `${pl.name}'s deck is empty.`, 'info'); break; }
      const top = pl.deck.splice(pl.deck.length - n, n).reverse();
      let idx = top.findIndex(cid => matchesFilter(state, { cardId: cid }, op.filter));
      if (idx < 0) idx = 0;
      const pick = top[idx];
      const rest = top.filter((_, i) => i !== idx);
      pl.hand.push(pick);
      if (rest.length) pl.discard.push(...rest);
      addLog(state, `${pl.name} reveals ${top.map(cardName).join(', ')} and adds ${cardName(pick)} to hand${rest.length ? ' (discards the rest)' : ''}.`, 'archive');
      break;
    }
    case 'revealPlay': {
      const n = Math.min(op.n || 1, pl.deck.length);
      if (!n) break;
      const top = pl.deck.splice(pl.deck.length - n, n).reverse();
      let idx = top.findIndex(cid => { const c = getCard(cid); return c && c.power != null && matchesFilter(state, { cardId: cid }, op.filter); });
      if (idx < 0) idx = top.findIndex(cid => { const c = getCard(cid); return c && c.power != null; });
      const rest = top.filter((_, i) => i !== idx);
      if (idx >= 0) {
        const pick = top[idx];
        const inst = putCardIntoPlay(state, p, pick, 20, sourceInst);
        if (!inst) pl.deck.unshift(pick);
        addLog(state, `${pl.name} reveals ${top.map(cardName).join(', ')} and plays ${cardName(pick)}.`, 'card');
      } else {
        addLog(state, `${pl.name} reveals ${top.map(cardName).join(', ')} — nothing playable.`, 'archive');
      }
      if (rest.length) pl.deck.unshift(...rest.reverse());
      break;
    }
    case 'revealDiscard': {
      const n = Math.min(op.n || 1, pl.deck.length);
      if (!n) break;
      const top = pl.deck.splice(pl.deck.length - n, n).reverse();
      let moved = 0;
      const keep = [];
      for (const cid of top) {
        if (op.filter && matchesFilter(state, { cardId: cid }, op.filter)) { pl.discard.push(cid); moved++; }
        else keep.push(cid);
      }
      if (!moved && keep.length) { pl.discard.push(keep.pop()); moved++; }
      if (keep.length) pl.deck.unshift(...keep.reverse());
      addLog(state, `${pl.name} reveals ${top.map(cardName).join(', ')} — discards ${moved}.`, 'archive');
      break;
    }
    case 'token':
      playToken(state, p, op.name);
      break;
    case 'salvageTop': {
      if (!pl.discard.length) { addLog(state, `${pl.name}'s Scrap pile is empty.`, 'info'); break; }
      let foundIdx = -1;
      for (let i = pl.discard.length - 1; i >= 0; i--) {
        const c = getCard(pl.discard[i]);
        if (!antiRecursionBlocked(state, p, c, sourceInst)) { foundIdx = i; break; }
      }
      if (foundIdx < 0) {
        addLog(state, `[Anti-Recursion] Blocked salvage retrieval: only same-name cards remain in this chain.`, 'anti');
        break;
      }
      const cid = pl.discard[foundIdx];
      const c = getCard(cid);
      const key = antiRecursionKey(c) || cid;
      state._chainRetrieved = state._chainRetrieved || {};
      state._chainRetrieved[`${key}#${p}`] = true;
      pl.discard.splice(foundIdx, 1);
      pl.hand.push(cid);
      addLog(state, `${pl.name} salvages ${cardName(cid)} from Scrap to hand.`, 'salvage');
      break;
    }
    case 'returnSelf': {
      if (!sourceInst) break;
      const scard = getCard(sourceInst.cardId);
      const key = `${antiRecursionKey(scard) || sourceInst.cardId}#${p}`;
      if (state._chainRetrieved && state._chainRetrieved[key]) {
        addLog(state, `[Anti-Recursion] Blocked self-return of ${cardName(sourceInst.cardId)}: already returned in this chain.`, 'anti');
        break;
      }
      state._chainRetrieved = state._chainRetrieved || {};
      state._chainRetrieved[key] = true;
      const cid = sourceInst.cardId;
      const owner = sourceInst.owner;
      flushStacks(state, sourceInst, 'hand');
      detachAttachmentsOnLeave(state, sourceInst);
      removeInstFromPlay(state, sourceInst);
      state.players[owner].hand.push(cid);
      addLog(state, `${cardName(cid)} returns to ${pName(state, owner)}'s hand.`, 'salvage');
      break;
    }
    case 'returnSelfToDeck': {
      if (!sourceInst) break;
      const cid = sourceInst.cardId;
      const owner = sourceInst.owner;
      flushStacks(state, sourceInst, 'deckBottom');
      detachAttachmentsOnLeave(state, sourceInst);
      removeInstFromPlay(state, sourceInst);
      state.players[owner].deck.unshift(cid);
      addLog(state, `${cardName(cid)} returns to the bottom of ${pName(state, owner)}'s deck.`, 'archive');
      break;
    }
    case 'bounceTarget': {
      const t = targetInst();
      if (t) bounceInst(state, t);
      else addLog(state, `${label}: no valid target to return to hand.`, 'info');
      break;
    }
    case 'bounceAll': {
      const list = scopedList(op.scope, op.filter).slice();
      for (const t of list) bounceInst(state, t);
      break;
    }
    case 'playFrom': {
      const inst = playFromZone(state, p, op.from || 'hand', op.filter, op.discount || 0, sourceInst);
      if (!inst) addLog(state, `${label}: no playable card in ${op.from || 'hand'} for this effect.`, 'info');
      break;
    }
    case 'tutor': {
      let idx = -1;
      for (let i = pl.deck.length - 1; i >= 0; i--) {
        if (matchesFilter(state, { cardId: pl.deck[i] }, op.filter)) { idx = i; break; }
      }
      if (idx < 0) { addLog(state, `${label}: no matching card in deck.`, 'info'); break; }
      const cid = pl.deck.splice(idx, 1)[0];
      pl.hand.push(cid);
      addLog(state, `${pl.name} searches their deck and adds ${cardName(cid)} to hand.`, 'draw');
      break;
    }
    case 'moveSelf': {
      if (!sourceInst) break;
      const moved = moveInstToOpenZone(state, sourceInst);
      if (!moved) addLog(state, `${label}: no open space to move to.`, 'info');
      else addLog(state, `${cardName(sourceInst.cardId)} moves to ${ZONE_LABEL[moved]}.`, 'card');
      break;
    }
    case 'moveTarget': {
      const t = targetInst();
      if (!t) { addLog(state, `${label}: no card to move.`, 'info'); break; }
      const moved = moveInstToOpenZone(state, t);
      if (!moved) addLog(state, `${label}: no open space to move ${cardName(t.cardId)}.`, 'info');
      else addLog(state, `${cardName(t.cardId)} moves to ${ZONE_LABEL[moved]}.`, 'card');
      break;
    }
    case 'swapCards': {
      const zones = LANES.concat(OFFICE_ZONES);
      const cards = zones.map(z => pl.slots[z]).filter(Boolean)
        .filter((x, i, arr) => arr.indexOf(x) === i);
      if (cards.length < 2) { addLog(state, `${label}: need two cards on your map to switch places.`, 'info'); break; }
      if (cards.some(x => Array.isArray(x.span) && x.span.length > 1)) {
        addLog(state, `${label}: a Giant cannot switch places with another card.`, 'info');
        break;
      }
      const a = cards[0], b = cards[1];
      const za = a.zone, zb = b.zone;
      pl.slots[za] = b; b.zone = za;
      pl.slots[zb] = a; a.zone = zb;
      addLog(state, `${cardName(a.cardId)} and ${cardName(b.cardId)} switch places.`, 'card');
      break;
    }
    case 'salvageToDeck': {
      if (!pl.discard.length) break;
      const cid = pl.discard.pop();
      pl.deck.unshift(cid);
      addLog(state, `${pl.name} moves ${cardName(cid)} from Scrap to the bottom of their deck.`, 'archive');
      break;
    }
    case 'reorderDeck': {
      if (pl.deck.length < 2) break;
      const top = pl.deck.pop();
      pl.deck.unshift(top);
      addLog(state, `${pl.name} moves the top card of their deck to the bottom.`, 'archive');
      break;
    }
    case 'addToStack': {
      if (!sourceInst) break;
      let cid = null;
      const zones = [['hand', pl.hand], ['salvage', pl.discard], ['deck', pl.deck]];
      for (const [, arr] of zones) {
        let idx = -1;
        for (let i = arr.length - 1; i >= 0; i--) {
          if (!op.filter || matchesFilter(state, { cardId: arr[i] }, op.filter)) { idx = i; break; }
        }
        if (idx >= 0) { cid = arr.splice(idx, 1)[0]; break; }
      }
      if (!cid) { addLog(state, `${label}: no card available to add to stack.`, 'info'); break; }
      sourceInst.stacks = sourceInst.stacks || [];
      sourceInst.stacks.push({ cardId: cid, name: cardName(cid) });
      addLog(state, `${cardName(cid)} is added to ${cardName(sourceInst.cardId)}'s stack (${sourceInst.stacks.length}).`, 'card');
      break;
    }
    case 'discardFromStack': {
      if (!sourceInst || !sourceInst.stacks || !sourceInst.stacks.length) break;
      const count = Math.min(op.n || 1, sourceInst.stacks.length);
      for (let i = 0; i < count; i++) {
        const popped = sourceInst.stacks.pop();
        const cid = typeof popped === 'string' ? popped : popped.cardId;
        if (getCard(cid) && getCard(cid).token) {
          addLog(state, `Token ${cardName(cid)} is removed from ${cardName(sourceInst.cardId)}'s stack.`, 'kill');
          continue;
        }
        state.players[sourceInst.owner].discard.push(cid);
        addLog(state, `${cardName(cid)} is removed from ${cardName(sourceInst.cardId)}'s stack to Scrap.`, 'discard');
      }
      break;
    }
    case 'grantKeyword': {
      const map = { aggressive: 'grantedAggressive', unstoppable: 'grantedUnstoppable', defender: 'grantedDefender' };
      const flag = map[op.kw];
      if (!flag) break;
      const list = op.scope === 'allOwn' || op.scope === 'allOpp' ? scopedList(op.scope, op.filter) : [targetInst() || sourceInst].filter(Boolean);
      for (const t of list) {
        t.flags = t.flags || {};
        t.flags[flag] = true;
        addLog(state, `${cardName(t.cardId)} becomes ${op.kw}.`, 'buff');
      }
      break;
    }
    case 'forcedAttack': {
      if (!sourceInst || (state._forcedDepth || 0) > 2) break;
      if (!canAttack(state, sourceInst, { ignoreRetired: true })) break;
      let bestLane = LANES[0], bestVal = -1e9;
      for (const lane of LANES) {
        const pv = previewAttack(state, sourceInst, lane);
        const val = pv.outcome === 'direct' ? 100 : pv.outcome === 'win' ? 60 : pv.outcome === 'tie' ? -10 : -50;
        if (val > bestVal) { bestVal = val; bestLane = lane; }
      }
      state._forcedDepth = (state._forcedDepth || 0) + 1;
      try { resolveAttack(state, sourceInst.uid, bestLane); } finally { state._forcedDepth--; }
      break;
    }
    case 'negate':
      addLog(state, `${label}: effect negated / prevented.`, 'trigger');
      break;
    case 'augment': {
      const t = targetInst();
      addLog(state, `${label}: ${t ? cardName(t.cardId) : 'card'} is augmented.`, 'buff');
      break;
    }
    case 'flipSelf':
      addLog(state, `${label}: flips over.`, 'trigger');
      break;
    case 'enterTapped':
      if (sourceInst) {
        sourceInst.tapped = true;
        if (typeof onCardDeactivated === 'function') onCardDeactivated(state, sourceInst);
      }
      break;
    case 'skipReady':
      if (sourceInst) { sourceInst.flags = sourceInst.flags || {}; sourceInst.flags.skipReady = true; }
      addLog(state, `${label}: will not reactivate next turn.`, 'tap');
      break;
    case 'choice': {
      const opts = op.options || [];
      const best = opts.slice().sort((a, b) => opsBenefit(b.ops || []) - opsBenefit(a.ops || []))[0];
      if (best) executeOps(state, p, best.ops || [], sourceInst, ctx);
      break;
    }
    case 'auto':
      autoResolveText(state, p, op.text || '', sourceInst, Object.assign({}, ctx, { label }));
      break;
    default:
      addLog(state, `${label}: effect resolves automatically (${op.type}).`, 'trigger');
  }
}

function executeOps(state, p, ops, sourceInst, ctx = {}) {
  return runResolutionChain(state, () => executeOpsInner(state, p, ops, sourceInst, ctx));
}

function executeOpsInner(state, p, ops, sourceInst, ctx = {}) {
  if (!ops || !ops.length) return 0;
  let count = 0;
  for (const rawOp of ops) {
    if (state.winner !== null) break;
    if (rawOp.cond) {
      const cond = rawOp.condNeg && !/^unless/i.test(rawOp.cond) ? 'unless ' + rawOp.cond : rawOp.cond;
      if (!conditionHolds(state, p, cond, sourceInst)) continue;
    }
    const op = applyPerScale(state, p, rawOp, sourceInst);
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
      const list = effectiveClauses(state, inst).filter(cl => cl.trigger === triggerName);
      if (!list.length) continue;
      const owner = inst.owner != null ? inst.owner : p;
      for (const cl of list) {
        if (state.winner !== null) break;
        const key = `${inst.uid}:${triggerName}:${cl._idx != null ? cl._idx : 0}:${state.turnSerial}`;
        state.triggerCounts[key] = (state.triggerCounts[key] || 0) + 1;
        const cap = (triggerName === 'uponVirus' || triggerName === 'uponLight') ? 50 : 8;
        if (state.triggerCounts[key] > cap) {
          addLog(state, `[Anti-Recursion] Blocked repeated ${cl.label} trigger on ${card.name}.`, 'anti');
          continue;
        }
        addLog(state, `[Trigger] ${card.name} — ${cl.label}: ${cl.text}`, 'trigger');
        if (cl.ops && cl.ops.length) executeOps(state, owner, cl.ops, inst, ctx);
        else autoResolveText(state, owner, cl.text, inst, Object.assign({}, ctx, { label: card.name }));
      }
    }
  } finally {
    state.triggerDepth = Math.max(0, (state.triggerDepth || 1) - 1);
  }
}
