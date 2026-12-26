/* ==========================================================================
   FCG V3 — UI RENDERERS: tabletop board, hearts, memory gauge, hand fan,
   inspector dock, chat/log, main menu
   ========================================================================== */

function handViewer() {
  if (!state) return 0;
  if (state.phase === 'playing') {
    const pl = state.players[state.active];
    return pl && !pl.isAI ? state.active : 0;
  }
  return 0;
}

function instMiniHtml(inst, opts = {}) {
  const card = E.getCard(inst.cardId);
  if (!card) return '';
  const jp = E.effectiveJp(state, inst);
  const baseJp = card.jp == null ? 0 : card.jp;
  const cls = ['mini-card'];
  if (opts.small) cls.push('small');
  if (inst.tapped) cls.push('tapped');
  cls.push('tier-' + E.costTier(card.power));
  if (inst.span && inst.span.length > 1) cls.push('giant');
  if (inst.owner === 1) cls.push('opp-token');
  if (opts.targetable) cls.push('targetable');
  if (opts.selected) cls.push('selected');
  const cparts = [];
  const counters = inst.counters || {};
  for (const k of Object.keys(counters)) {
    if (!counters[k]) continue;
    const short = k === 'musicBox' ? 'MB' : k === 'virus' ? 'V' : k === 'light' ? 'L' : k === 'agony' ? 'AG' : E.counterLabel(k).slice(0, 2).toUpperCase();
    cparts.push(`<span class="cpip ${esc(k)}" title="${esc(E.counterLabel(k))} counters">${short}${counters[k]}</span>`);
  }
  if (inst.jpCounters) cparts.push(`<span class="cpip stacks" title="JP counters">JP${inst.jpCounters > 0 ? '+' : ''}${inst.jpCounters}</span>`);
  if (inst.wearables && inst.wearables.length) cparts.push(`<span class="cpip wear" title="Wearable costumes attached">W${inst.wearables.length}</span>`);
  if (inst.stacks && inst.stacks.length) cparts.push(`<span class="cpip stacks" title="Agony / absorbed stacks">S${inst.stacks.length}</span>`);
  return `<div class="${cls.join(' ')}" data-uid="${esc(inst.uid)}" data-owner="${inst.owner}">
    ${cardArtHtml(card)}
    ${cparts.length ? `<div class="counters">${cparts.join('')}</div>` : ''}
    <div class="jb ${jp < baseJp ? 'low' : ''}" title="Jumpscare Power">${jp}</div>
    <div class="tapped-tag">DEACTIVATED</div>
    <div class="name-bar">${esc(card.name)}</div>
  </div>`;
}

function handAttachAllowed(inst, handCard) {
  if (!inst || !handCard || !state) return false;
  if (inst.zone === 'wearable' || inst.zone === 'augment') return false;
  const a = E.analyzeCard(handCard);
  if (a.keywords.augment) return E.augmentHostEligible(state, state.active, handCard, inst);
  const hostZoneOk = E.LANES.includes(inst.zone) || E.isOfficeZone(inst.zone) || inst.zone === 'offMap';
  return inst.owner === state.active && hostZoneOk;
}

function selectionContext() {
  const ctx = { targetUids: new Set(), handCard: null, handAllowed: [], handOwner: -1 };
  if (!ui.sel || !state) return ctx;
  if (ui.sel.type === 'hand' && isHumanTurn()) {
    ctx.handCard = E.getCard(ui.sel.cardId);
    ctx.handAllowed = E.allowedZones(ctx.handCard);
    ctx.handOwner = state.active;
  } else if (ui.sel.type === 'abilityTarget') {
    for (const uid of ui.sel.validUids) ctx.targetUids.add(uid);
  }
  return ctx;
}

function slotHasReadyBlocker(slot) {
  if (!slot) return false;
  const outer = E.outerWearable(slot);
  if (outer) return !outer.tapped || !slot.tapped;
  return !slot.tapped;
}

function attackerIsGiant(inst) {
  if (!inst) return false;
  const card = E.getCard(inst.cardId);
  return !!(card && E.analyzeCard(card).keywords.giant);
}

function attackerLanes(inst) {
  if (!inst) return [];
  if (attackerIsGiant(inst)) {
    if (Array.isArray(inst.span) && inst.span.length) {
      const ls = inst.span.filter(z => E.LANES.includes(z));
      if (ls.length) return ls;
    }
    const own = state && state.players[inst.owner];
    if (own) {
      const ls = E.LANES.filter(z => own.slots[z] === inst);
      if (ls.length) return ls;
    }
    return [];
  }
  const zone = E.effectiveZoneOf ? E.effectiveZoneOf(state, inst) : inst.zone;
  return E.LANES.includes(zone) ? [zone] : [];
}

/* Returns the source lane the engine should be given for an attack clicked on
   `zone` (the opponent's zone), or null when that zone is not in the attack
   path. Handles mirrored front rows, office attackers choosing a lane, and
   Giant two-lane paths. */
function attackTargetFor(attacker, p, zone, inst) {
  if (!attacker || !state || p === state.active) return null;
  if (zone === 'offMap' || zone === 'persistent') return null;
  const atkZone = E.effectiveZoneOf ? E.effectiveZoneOf(state, attacker) : attacker.zone;
  const officeAtk = E.isOfficeZone(atkZone);
  const giant = attackerIsGiant(attacker);
  const myLanes = attackerLanes(attacker);
  if (E.LANES.includes(zone)) {
    let src;
    if (officeAtk) {
      src = E.OPPOSING_LANE[zone] || zone;
    } else {
      src = myLanes.find(s => (E.OPPOSING_LANE[s] || s) === zone);
      if (!src) return null;
    }
    const laneArg = (giant && !officeAtk) ? atkZone : src;
    const sourceLanes = E.attackSourceLanes(state, attacker, laneArg);
    let targetUid = null;
    if (inst && E.targetInAttackPath(state, attacker, sourceLanes, inst).ok) targetUid = inst.uid;
    return { sourceLane: laneArg, targetUid };
  }
  if (E.isOfficeZone(zone)) {
    if (!inst) return null;
    const candidateLanes = officeAtk ? E.LANES : (giant ? E.LANES.filter(z => myLanes.includes(z)) : myLanes);
    if (!candidateLanes.length) return null;
    for (const src of candidateLanes) {
      const laneArg = (officeAtk || giant) ? src : src;
      const sourceLanes = E.attackSourceLanes(state, attacker, laneArg);
      if (E.targetInAttackPath(state, attacker, sourceLanes, inst).ok) {
        const engineLane = officeAtk ? src : (giant ? (E.isOfficeZone(atkZone) ? src : atkZone) : src);
        return { sourceLane: engineLane, targetUid: inst.uid };
      }
    }
    return null;
  }
  return null;
}

function attackHintText(pv) {
  if (!pv) return '';
  if (pv.outcome === 'pickoff') {
    const bn = pv.blocker && pv.blocker.inst ? E.cardName(pv.blocker.inst.cardId) : 'card';
    return `PICKOFF ${bn}`;
  }
  if (pv.outcome === 'direct') {
    let h = `DIRECT HIT → ${pv.jpA} DMG`;
    if (pv.pickoff) h += ' + PICKOFF';
    return h;
  }
  const bn = pv.blocker && pv.blocker.inst ? E.cardName(pv.blocker.inst.cardId) : '?';
  const word = pv.outcome === 'win' ? 'WIN' : pv.outcome === 'lose' ? 'LOSE' : 'TIE (both)';
  return `${word} vs ${bn} · ${pv.jpA} vs ${pv.jpD} JP`;
}

function slotHtml(p, zone, ctx, attacker) {
  const pl = state.players[p];
  let targetable = false;
  let hint = '';
  let attackCls = '';
  let inner = '';
  const letter = zone === 'leftHall' ? 'L' : zone === 'vent' ? 'V' : zone === 'rightHall' ? 'R'
    : zone === 'office' ? 'O1' : zone === 'office2' ? 'O2' : 'M';

  const inst = (zone === 'offMap' || zone === 'persistent') ? null : pl.slots[zone];

  if (zone === 'offMap') {
    if (ctx.handCard && p === ctx.handOwner && ctx.handAllowed.includes('offMap')) targetable = true;
    const attachEligible = !!(ctx.handCard && ctx.handAllowed.includes('attach') && E.analyzeCard(ctx.handCard).keywords.augment);
    if (ctx.handCard && p === ctx.handOwner && ctx.handAllowed.includes('attach') && !attachEligible) targetable = true;
    const list = pl.offMap || [];
    inner = `<div class="zone-list">${list.map(x => instMiniHtml(x, {
      small: true,
      targetable: ctx.targetUids.has(x.uid) || !!(ctx.handCard && ctx.handAllowed.includes('attach') && handAttachAllowed(x, ctx.handCard)),
      selected: !!(ui.inspect && ui.inspect.uid === x.uid),
    })).join('') || '<span class="zone-empty">EMPTY</span>'}</div>`;
  } else {
    if (ctx.handCard && ctx.handAllowed.includes('attach')) {
      if (inst && handAttachAllowed(inst, ctx.handCard)) targetable = true;
    } else if (ctx.handCard && p === ctx.handOwner) {
      if (ctx.handAllowed.includes(zone) && !inst) {
        targetable = true;
      }
    }
    if (attacker && isHumanTurn() && p !== state.active) {
      const atkInfo = attackTargetFor(attacker, p, zone, inst);
      if (atkInfo) {
        targetable = true;
        attackCls = 'attack-target';
        const pv = E.previewAttack(state, attacker, atkInfo.sourceLane,
          atkInfo.targetUid ? { targetUid: atkInfo.targetUid } : {});
        hint = attackHintText(pv);
      }
    }
    inner = inst ? instMiniHtml(inst, {
      targetable: ctx.targetUids.has(inst.uid),
      selected: !!(ui.inspect && ui.inspect.uid === inst.uid),
    }) : '';
  }

  return `<div class="slot ${zone} ${targetable ? 'targetable' : ''} ${attackCls}" data-zone="${zone}" data-owner="${p}">
    <span class="slot-letter" aria-hidden="true">${letter}</span>
    <span class="slot-label">${esc(E.ZONE_LABEL[zone])}</span>
    ${inner}
    ${hint ? `<div class="preview-hint">${esc(hint)}</div>` : ''}
  </div>`;
}

function heartPathSvg() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.6-4.7-10.1-9.3C.2 8 2.4 4 6.2 4c2.1 0 3.9 1.2 5.8 3.4C14 5.2 15.7 4 17.8 4 21.6 4 23.8 8 22.1 11.7 19.6 16.3 12 21 12 21z"/></svg>';
}

function heartsRemaining(p) {
  return p === 0 ? 6 + Math.min(0, state.health) : 6 - Math.max(0, state.health);
}

function heartsHtml(p) {
  const rem = heartsRemaining(p);
  const pl = state.players[p];
  let hearts = '';
  for (let i = 1; i <= 6; i++) {
    const alive = i <= rem;
    hearts += `<div class="heart ${alive ? 'alive' : 'lost'}" title="Heart ${i} — ${alive ? 'remaining' : 'lost'}" aria-label="Heart ${i} ${alive ? 'remaining' : 'lost'}">
      ${heartPathSvg()}
      <span class="heart-num">${i}</span>
    </div>`;
  }
  return `<div class="corner-hearts ${rem <= 2 ? 'danger' : ''}" data-owner="${p}" aria-label="${esc(pl.name)} hearts: ${rem} of 6 remaining">
    <div class="hearts-grid">${hearts}</div>
    <div class="hearts-label">HEARTS ${rem}/6</div>
  </div>`;
}

function pilesHtml(p, ctx) {
  const pl = state.players[p];
  const persTarget = !!(ctx.handCard && p === ctx.handOwner && ctx.handAllowed.includes('persistent'));
  const listHtml = arr => arr.map(x => instMiniHtml(x, {
    small: true,
    targetable: ctx.targetUids.has(x.uid),
    selected: !!(ui.inspect && ui.inspect.uid === x.uid),
  })).join('');
  return `<div class="corner-piles">
    <div class="pile-stack">
      <button class="stack-btn pile-btn pile-deck" type="button" data-pile="deck" data-owner="${p}" title="View Deck (${pl.deck.length})"><b>${pl.deck.length}</b>DECK</button>
      <button class="stack-btn pile-btn pile-discard" type="button" data-pile="discard" data-owner="${p}" title="View Scrap / Salvage (${pl.discard.length})"><b>${pl.discard.length}</b>SCRAP</button>
    </div>
    <div class="persistent-zone ${persTarget ? 'targetable' : ''}" data-zone="persistent" data-owner="${p}" title="Customizations / Persistent cards">
      <div class="zone-label">CUSTOMIZATIONS (${pl.persistent.length})</div>
      <div class="zone-list ${persTarget ? 'targetable' : ''}">${listHtml(pl.persistent) || '<span class="zone-empty">—</span>'}</div>
    </div>
  </div>`;
}

function nameplateHtml(p) {
  const pl = state.players[p];
  const isActive = state.phase === 'playing' && state.active === p;
  return `<div class="nameplate">
    <span class="np-name">${isActive ? '<span class="np-turn" aria-hidden="true">▶</span> ' : ''}${esc(pl.name)}${pl.isAI ? ' <span class="np-tag">AI</span>' : ''}</span>
    <span class="np-stats">${pl.hand.length} hand · ${pl.deck.length} deck · ${pl.discard.length} scrap</span>
  </div>`;
}

function sideHtml(p, ctx, attacker) {
  const pl = state.players[p];
  const isActive = state.phase === 'playing' && state.active === p;
  const innerOrder = p === 0 ? ['leftHall', 'vent', 'rightHall'] : ['rightHall', 'vent', 'leftHall'];
  const outerOrder = p === 0 ? ['offMap', 'office', 'office2'] : ['office2', 'office', 'offMap'];
  const innerRow = `<div class="lane-row inner">${innerOrder.map(z => slotHtml(p, z, ctx, attacker)).join('')}</div>`;
  const outerRow = `<div class="lane-row outer">${outerOrder.map(z => slotHtml(p, z, ctx, attacker)).join('')}</div>`;
  const lanes = `<div class="lanes-area">${p === 0 ? innerRow + outerRow : outerRow + innerRow}</div>`;
  const leftCorner = p === 0 ? heartsHtml(0) : pilesHtml(1, ctx);
  const rightCorner = p === 0 ? pilesHtml(0, ctx) : heartsHtml(1);
  return `<section class="side side-p${p + 1} ${isActive ? 'active-side' : ''}" data-side="${p}" aria-label="${esc(pl.name)} board">
    ${nameplateHtml(p)}
    ${leftCorner}
    ${lanes}
    ${rightCorner}
  </section>`;
}

function gaugeCellsHtml() {
  let html = '';
  for (let pos = -10; pos <= 10; pos++) {
    let cls = 'gauge-cell';
    if (pos === 0) cls += ' zero';
    if (pos < 0 && pos >= state.gauge) cls += ' on p1';
    if (pos > 0 && pos <= state.gauge) cls += ' on p2';
    const tip = pos < 0 ? `${Math.abs(pos) * 10}% ${state.players[0].name}` : pos > 0 ? `${pos * 10}% ${state.players[1].name}` : '0%';
    html += `<div class="${cls}" title="${esc(tip)}"></div>`;
  }
  html += `<div class="gauge-marker" style="left:${((state.gauge + 10) / 20) * 100}%"></div>`;
  return html;
}

function centerDividerHtml() {
  const p1 = state.players[0], p2 = state.players[1];
  const pct = E.gaugePct(state.gauge);
  let info = '';
  let btn = '';
  if (state.phase === 'mulligan') {
    const p = state.mulliganQueue[0];
    info = `MULLIGAN — <span class="${p === 0 ? 'p1' : 'p2'}">${esc(E.pName(state, p))}</span> CHOOSING`;
  } else if (state.phase === 'gameover') {
    const cls = state.winner === 0 ? 'p1' : 'p2';
    const reason = state.winReason === 'deck-out' ? 'DECK-OUT' : state.winReason === 'concede' ? 'CONCESSION' : 'HEALTH';
    info = `GAME OVER — <span class="${cls}">${esc(E.pName(state, state.winner))}</span> WINS (${reason})`;
  } else {
    const pl = state.players[state.active];
    const cls = state.active === 0 ? 'p1' : 'p2';
    info = `TURN ${state.turn} · <span class="${cls}">${esc(pl.name)}</span> · ${pl.isAI ? 'AI THINKING…' : 'MAIN PHASE'}`;
    btn = `<button id="end-turn-btn" class="btn primary" type="button" ${isHumanTurn() ? '' : 'disabled'}>End Turn</button>`;
  }
  const lev = state.gauge < 0
    ? `P1 leverage: ${Math.abs(pct)}%`
    : state.gauge > 0
      ? `P2 leverage: ${Math.abs(pct)}%`
      : 'Neutral: 0%';
  const deckCounts = `${p1.name}: ${p1.deck.length} deck / ${p1.hand.length} hand  ·  ${p2.name}: ${p2.deck.length} deck / ${p2.hand.length} hand`;
  return `<div class="center-divider">
    <div class="turn-box">
      <span id="turn-info">${info}</span>
      ${btn}
    </div>
    <div class="memory-box">
      <div class="gauge-top">
        <span id="gauge-left-label">100% ${esc(p1.name)}</span>
        <span id="gauge-leverage">${esc(lev)}</span>
        <span id="gauge-readout">${esc(E.fmtPct(pct))}</span>
        <span id="gauge-right-label">${esc(p2.name)} 100%</span>
      </div>
      <div class="gauge-track" id="gauge-track">${gaugeCellsHtml()}</div>
      <div class="power-info"><span id="deck-counts">${esc(deckCounts)}</span></div>
    </div>
  </div>`;
}

function renderBoard() {
  if (!state) return;
  const ctx = selectionContext();
  let attacker = null;
  if (ui.sel && ui.sel.type === 'attacker') {
    attacker = E.findInstByUid(state, ui.sel.uid);
    if (!attacker || !E.canAttack(state, attacker)) { attacker = null; ui.sel = null; }
  }
  const board = $('board');
  if (!board) return;
  board.innerHTML = sideHtml(1, ctx, attacker) + centerDividerHtml() + sideHtml(0, ctx, attacker);
}

function renderGauge() {
  if (!state) return;
  const track = $('gauge-track');
  if (!track) return;
  track.innerHTML = gaugeCellsHtml();
  const pct = E.gaugePct(state.gauge);
  const readout = $('gauge-readout');
  if (readout) readout.textContent = E.fmtPct(pct);
  const lev = $('gauge-leverage');
  if (lev) {
    if (state.gauge < 0) lev.textContent = `P1 leverage: ${Math.abs(pct)}%`;
    else if (state.gauge > 0) lev.textContent = `P2 leverage: ${Math.abs(pct)}%`;
    else lev.textContent = 'Neutral: 0%';
  }
  const p1 = state.players[0], p2 = state.players[1];
  const dc = $('deck-counts');
  if (dc) dc.textContent = `${p1.name}: ${p1.deck.length} deck / ${p1.hand.length} hand  ·  ${p2.name}: ${p2.deck.length} deck / ${p2.hand.length} hand`;
  const gl = $('gauge-left-label'), gr = $('gauge-right-label');
  if (gl) gl.textContent = `100% ${p1.name}`;
  if (gr) gr.textContent = `${p2.name} 100%`;
}

function handCardHtml(cardId, index, selected, disabled, small, inspected) {
  const card = E.getCard(cardId);
  if (!card) return '';
  const tags = E.keywordTags(card).slice(0, 4);
  const cls = ['hand-card', 'tier-' + E.costTier(card.power)];
  if (selected) cls.push('selected');
  else if (inspected) cls.push('inspecting');
  if (disabled) cls.push('disabled');
  if (small) cls.push('small');
  return `<div class="${cls.join(' ')}" data-hand-index="${index}" data-cost-tier="${esc(E.costTier(card.power))}" draggable="${disabled ? 'false' : 'true'}" title="${esc(card.name)}" aria-label="${esc(card.name)}">
    ${cardArtHtml(card)}
    <div class="hand-name-label">${esc(card.name)}</div>
    ${tags.length ? `<div class="hand-kw">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="name-bar">${esc(card.name)}<small>${esc(cardTypeShort(card))} · ${powerText(card)} · JP ${jpText(card)}</small></div>
  </div>`;
}

function renderHand() {
  if (!state) return;
  const viewer = handViewer();
  const pl = state.players[viewer];
  const label = $('hand-label');
  const countEl = $('hand-count');
  const hint = $('hand-tip');
  const box = $('hand-cards');
  if (!box) return;
  if (!pl) { box.innerHTML = ''; return; }
  const canAct = isHumanTurn() && state.active === viewer;
  const prevScroll = box.scrollLeft;
  if (label) {
    label.textContent = 'HAND';
    label.title = `${pl.name}'s hand`;
  }
  if (countEl) countEl.textContent = String(pl.hand.length);
  if (hint) {
    if (state.phase === 'mulligan') hint.textContent = 'Choose keep or mulligan';
    else if (state.phase === 'gameover') hint.textContent = 'Match over';
    else if (pl.isAI) hint.textContent = 'AI opponent is taking its turn…';
    else if (!canAct) hint.textContent = 'Waiting for opponent…';
    else if (ui.sel && ui.sel.type === 'hand') hint.textContent = 'Tap a highlighted zone — or tap the card again to cancel';
    else if (ui.sel && ui.sel.type === 'attacker') hint.textContent = 'Choose a highlighted opponent lane to attack';
    else if (ui.sel && ui.sel.type === 'abilityTarget') hint.textContent = 'Choose a highlighted card to target';
    else hint.textContent = 'Tap a card to inspect/select · drag to a lane';
  }
  const inspectedIdx = ui.inspect && ui.inspect.handIndex != null ? ui.inspect.handIndex : -1;
  box.innerHTML = pl.hand.map((cid, i) => handCardHtml(
    cid, i,
    !!(ui.sel && ui.sel.type === 'hand' && ui.sel.index === i),
    !canAct,
    false,
    !(ui.sel && ui.sel.type === 'hand' && ui.sel.index === i) && i === inspectedIdx
  )).join('') || '<div class="hand-empty">No cards in hand.</div>';
  box.scrollLeft = prevScroll;
  computeHandFan(box);
}

function computeHandFan(box) {
  if (!box) return;
  const cards = box.querySelectorAll('.hand-card');
  if (cards.length <= 1) {
    box.style.setProperty('--fan-overlap', '0px');
    return;
  }
  const cw = cards[0].getBoundingClientRect ? cards[0].getBoundingClientRect().width : 0;
  const cardW = cw || 80;
  const available = Math.max(120, box.clientWidth - 28);
  const baseOverlap = -Math.round(cardW * 0.22);
  let overlap = baseOverlap;
  const fit = (available - cardW) / (cards.length - 1) - cardW;
  if (fit < overlap) overlap = fit;
  const minOverlap = -Math.round(cardW * 0.62);
  if (overlap < minOverlap) overlap = minOverlap;
  box.style.setProperty('--fan-overlap', `${Math.round(overlap)}px`);
}

/* ---------------- Inspector ---------------- */
function zoneNamesFor(card) {
  const allowed = E.allowedZones(card);
  return allowed.map(z => z === 'attach' ? 'Wearable (attach)' : E.ZONE_LABEL[z] || z).join(', ');
}

function abilityLabel(cl, inst) {
  const left = E.abilityUsesLeft(state, inst, cl);
  return `${cl.scrap ? 'SCRAP' : cl.label} · ${left} use${left === 1 ? '' : 's'} left — ${cl.text}`;
}

function renderInspector() {
  const el = $('inspector');
  if (!el) return;
  const insp = ui.inspect;
  const ms = $('match-screen');
  if (!insp || !state) {
    el.classList.add('hidden');
    el.innerHTML = '';
    if (ms) ms.classList.remove('insp-open');
    return;
  }
  const card = E.getCard(insp.cardId);
  if (!card) {
    ui.inspect = null;
    el.classList.add('hidden');
    el.innerHTML = '';
    if (ms) ms.classList.remove('insp-open');
    return;
  }
  const inst = insp.uid ? E.findInstByUid(state, insp.uid) : null;
  const a = E.analyzeCard(card);
  const clauses = inst && E.effectiveClauses ? E.effectiveClauses(state, inst) : a.clauses;
  const human = isHumanTurn();
  const ownActive = human && inst && inst.owner === state.active;
  const tags = E.keywordTags(card);
  const live = inst ? {
    jp: E.effectiveJp(state, inst),
    base: card.jp == null ? 0 : card.jp,
    status: inst.tapped ? 'Deactivated (Tapped)' : 'Active (Ready)',
  } : null;

  const counters = inst ? (inst.counters || {}) : {};
  const cEntries = Object.keys(counters).filter(k => counters[k]).map(k => `${E.counterLabel(k)} ×${counters[k]}`);
  const wearNames = inst ? (inst.wearables || []).map(w => E.cardName(w.cardId)) : [];
  const stackNames = inst ? (inst.stacks || []).map(s => s.name || E.cardName(s.cardId)) : [];
  const counterChips = [];
  if (inst) {
    for (const k of Object.keys(counters)) {
      if (!counters[k]) continue;
      const cls = k === 'virus' ? 'purple' : k === 'light' ? 'mustard' : k === 'agony' ? 'crimson' : k === 'musicBox' ? 'teal' : '';
      counterChips.push(`<span class="pill ${cls}">${esc(E.counterLabel(k))} ×${counters[k]}</span>`);
    }
    if (inst.jpCounters) counterChips.push(`<span class="pill">JP ${inst.jpCounters > 0 ? '+' : ''}${inst.jpCounters}</span>`);
    if (wearNames.length) counterChips.push(`<span class="pill teal">Wearables ×${wearNames.length}</span>`);
    for (const w of (inst.wearables || [])) {
      counterChips.push(`<button class="pill teal" type="button" data-inspect-uid="${esc(w.uid)}" title="Inspect ${esc(E.cardName(w.cardId))}">${esc(E.cardName(w.cardId))}</button>`);
    }
    if (stackNames.length) counterChips.push(`<span class="pill crimson">Stacks ×${stackNames.length}</span>`);
  }

  let html = `<div class="insp-head">
      <span class="insp-kicker">CARD INSPECTOR</span>
      <button class="insp-close" id="insp-close" type="button" aria-label="Close inspector">✕</button>
    </div>
    <div class="insp-body">
      ${cardArtHtml(card, 'insp-art')}
      <h2 class="insp-name">${esc(card.name)}</h2>
      <div class="insp-meta">
        <span class="pill mustard">${esc(cardTypeShort(card))}</span>
        <span class="pill">${esc(card.setId || card.set || '—')}${card.number ? ' #' + esc(card.number) : ''}</span>
        <span class="pill">${esc(card.rarity || '—')}</span>
        ${card.design ? `<span class="pill">${esc(card.design)}</span>` : ''}
      </div>
      <div class="insp-chips">
        <div class="chip tier-${esc(E.costTier(card.power))}"><span>POWER</span><b>${esc(powerText(card))}</b></div>
        <div class="chip"><span>JP</span><b>${live ? live.jp : esc(jpText(card))}</b>${live && live.jp !== live.base ? `<small>base ${live.base}</small>` : ''}</div>
        <div class="chip"><span>CREDIT</span><b>${E.creditCost(card)}</b></div>
      </div>
      ${counterChips.length ? `<div class="insp-counters">${counterChips.join('')}</div>` : ''}
      <div class="insp-section"><h3>EFFECT</h3><div class="insp-effect">${highlightText(card.effect || '(No effect text.)')}</div></div>`;

  if (tags.length) {
    html += `<div class="insp-tags">${tags.map(t => `<span class="pill teal">${esc(t)}</span>`).join('')}</div>`;
  }

  if (inst) {
    const ctl = state.players[inst.owner];
    const host = inst.hostUid ? E.findInstByUid(state, inst.hostUid) : null;
    const spanTxt = inst.span && inst.span.length ? inst.span.map(z => E.ZONE_LABEL[z] || z).join(' + ') : '';
    const zoneTxt = inst.zone === 'wearable' && host
      ? `Wearable on ${E.cardName(host.cardId)}`
      : (E.ZONE_LABEL[inst.zone] || inst.zone);
    const kw = E.getKeywords(state, inst);
    const kwList = Object.keys(kw).filter(k => kw[k]).map(k => k.charAt(0).toUpperCase() + k.slice(1));
    html += `<div class="insp-section"><h3>LIVE STATE</h3>
      <div class="insp-live">
        <div class="row"><span>Controller</span><span>${esc(ctl ? ctl.name : '?')}</span></div>
        <div class="row"><span>Zone</span><span>${esc(zoneTxt)}</span></div>
        ${spanTxt ? `<div class="row"><span>Giant Span</span><span>${esc(spanTxt)}</span></div>` : ''}
        ${host ? `<div class="row"><span>Host</span><span>${esc(E.cardName(host.cardId))}</span></div>` : ''}
        <div class="row"><span>Status</span><span>${esc(live.status)}</span></div>
        <div class="row"><span>Effective JP</span><span>${live.jp}</span></div>
        <div class="row"><span>Keywords</span><span>${esc(kwList.join(', ') || 'None')}</span></div>
        <div class="row"><span>JP counters</span><span>${inst.jpCounters > 0 ? '+' : ''}${inst.jpCounters || 0}</span></div>
        <div class="row"><span>Counters</span><span>${esc(cEntries.join(', ') || 'None')}</span></div>
        <div class="row"><span>Wearables</span><span>${esc(wearNames.join(', ') || 'None')}</span></div>
        <div class="row"><span>Stacks / Agony</span><span>${esc(stackNames.join(', ') || 'None')}</span></div>
      </div></div>`;
  }

  const autoLines = [];
  for (const cl of clauses) {
    if (cl.trigger === 'opt') continue;
    const src = cl.grantedBy ? ` <span class="pill crimson">Agony · ${esc(cl.grantedBy)}</span>` : '';
    autoLines.push(`<b>${esc(cl.label)}:</b> ${highlightText(cl.text)}${src}`);
  }
  if (autoLines.length) {
    html += `<div class="insp-section"><h3>AUTOMATIC TRIGGERS</h3><div class="insp-effect" style="font-weight:normal">${autoLines.join('<br>')}</div></div>`;
  }

  const handSel = ui.sel && ui.sel.type === 'hand' && ui.sel.cardId === card.id;
  const handIndex = handSel ? ui.sel.index : -1;
  const activeHand = state.players[state.active] ? state.players[state.active].hand : [];
  const inspHandOk = insp.handIndex != null && human && activeHand[insp.handIndex] === card.id;
  let actionsHtml = `<div class="insp-section"><h3>ACTIONS</h3><div class="insp-abilities">`;

  if (handSel && human) {
    const allowed = E.allowedZones(card);
    if (allowed.includes('attach')) {
      const isAug = E.analyzeCard(card).keywords.augment;
      actionsHtml += `<div class="insp-note">${isAug ? 'Augment: select it, then tap a qualifying host card on either map to attach it. (Or drag it onto a host.)' : 'Wearable / Costume: select it, then tap one of your characters on the map to wear it. (Or drag it onto a character.)'}</div>`;
    } else {
      for (const z of allowed) {
        actionsHtml += `<button class="btn ability-btn" type="button" data-quickplay="${esc(z)}">Play to ${esc(E.ZONE_LABEL[z] || z)} — cost ${powerText(card)}</button>`;
      }
    }
    actionsHtml += `<button class="btn ability-btn" type="button" data-deselect="1">Cancel selection</button>`;
  } else if (inspHandOk && card.power != null) {
    actionsHtml += `<button class="btn ability-btn" type="button" data-select-hand="${insp.handIndex}">Select this card to play</button>`;
  }

  if (inst && ownActive) {
    if (E.canAttack(state, inst)) {
      const atkMode = ui.sel && ui.sel.type === 'attacker' && ui.sel.uid === inst.uid;
      const attackZone = E.effectiveZoneOf(state, inst) || inst.zone;
      const atkLabel = E.isOfficeZone(attackZone)
        ? '⚔ Declare Attack (choose a lane)'
        : attackerIsGiant(inst)
          ? '⚔ Declare Attack (two-lane path)'
          : '⚔ Declare Attack (choose target in path)';
      actionsHtml += `<button class="btn ${atkMode ? 'danger' : 'primary'} ability-btn" type="button" data-attack="${esc(inst.uid)}">${atkMode ? '✕ Cancel Attack' : atkLabel}</button>`;
    } else if ((E.LANES.includes(E.effectiveZoneOf(state, inst) || inst.zone) || E.isOfficeZone(E.effectiveZoneOf(state, inst) || inst.zone)) && !inst.tapped) {
      const why = inst.enteredTurn === state.turnSerial && !E.getKeywords(state, inst).aggressive ? 'Cannot attack the turn it was played (no Aggressive).' : 'Cannot attack.';
      actionsHtml += `<div class="insp-note">${esc(why)}</div>`;
    }
    const optClauses = clauses.map((cl, i) => ({ cl, i })).filter(x => x.cl.trigger === 'opt');
    for (const { cl, i } of optClauses) {
      const left = E.abilityUsesLeft(state, inst, cl);
      const srcTag = cl.grantedBy ? ` [Agony: ${cl.grantedBy}]` : '';
      const label = inst.zone === 'augment' && /Controlled Shock/i.test(card.name || '')
        ? 'Scrap — Reactivate host'
        : abilityLabel(cl, inst);
      actionsHtml += `<button class="btn ability-btn" type="button" data-ability-clause="${i}" ${left <= 0 ? 'disabled' : ''}>
        ▶ ${esc(label)}${esc(srcTag)}</button>`;
    }
    if (inst.zone === 'augment' && /V\.?A\.?N\.?N\.?I\.? Mask/i.test(card.name || '')) {
      actionsHtml += `<button class="btn ability-btn" type="button" data-ability-clause="0">▶ Return to hand</button>`;
    }
    // Controlled Shock attached by the opponent to your Funtime: the host's
    // controller is the one allowed to Scrap it.
    for (const w of (inst.wearables || [])) {
      if (w.zone === 'augment' && /Controlled Shock/i.test(E.cardName(w.cardId)) && w.owner !== inst.owner) {
        actionsHtml += `<button class="btn ability-btn" type="button" data-ability-uid="${esc(w.uid)}" data-ability-clause="0">▶ Scrap — Reactivate this card</button>`;
      }
    }
    if (!optClauses.length && !(inst.zone === 'augment' && /V\.?A\.?N\.?N\.?I\.? Mask/i.test(card.name || ''))) {
      actionsHtml += `<div class="insp-note">No activated abilities on this card.</div>`;
    }
  } else if (inst && human && inst.owner !== state.active) {
    actionsHtml += `<div class="insp-note">Opponent card — effects targeting it resolve automatically.</div>`;
  } else if (inst && !human) {
    actionsHtml += `<div class="insp-note">Waiting for the active player.</div>`;
  } else if (!inst && !handSel && !inspHandOk) {
    actionsHtml += `<div class="insp-note">Inspect a card in your hand to select it, or tap a card on the board.</div>`;
  }

  actionsHtml += `</div></div>`;
  html += actionsHtml;
  html += `</div>`;

  el.innerHTML = html;
  el.classList.remove('hidden');
  if (ms) ms.classList.add('insp-open');

  const closeBtn = el.querySelector('#insp-close');
  if (closeBtn) closeBtn.addEventListener('click', () => {
    ui.inspect = null;
    ui.sel = null;
    SFX.click();
    renderAll();
  });
  el.querySelectorAll('[data-quickplay]').forEach(b => b.addEventListener('click', () => {
    if (handIndex < 0) return;
    tryPlayFromHand(handIndex, b.getAttribute('data-quickplay'), null);
  }));
  el.querySelectorAll('[data-deselect]').forEach(b => b.addEventListener('click', () => {
    ui.sel = null;
    ui.inspect = null;
    SFX.click();
    renderAll();
  }));
  el.querySelectorAll('[data-select-hand]').forEach(b => b.addEventListener('click', () => {
    const idx = parseInt(b.getAttribute('data-select-hand'), 10);
    selectHandCard(idx);
  }));
  el.querySelectorAll('[data-attack]').forEach(b => b.addEventListener('click', () => toggleAttackMode(b.getAttribute('data-attack'))));
  el.querySelectorAll('[data-inspect-uid]').forEach(b => b.addEventListener('click', () => {
    const w = E.findInstByUid(state, b.getAttribute('data-inspect-uid'));
    if (!w) return;
    ui.sel = null;
    ui.inspect = { cardId: w.cardId, uid: w.uid };
    SFX.click();
    renderAll();
  }));
  el.querySelectorAll('[data-ability-uid]').forEach(b => b.addEventListener('click', () => {
    attemptAbility(b.getAttribute('data-ability-uid'), parseInt(b.getAttribute('data-ability-clause'), 10) || 0);
  }));
  el.querySelectorAll('[data-ability-clause]').forEach(b => b.addEventListener('click', () => {
    if (!inst) return;
    attemptAbility(inst.uid, parseInt(b.getAttribute('data-ability-clause'), 10), null);
  }));
}

/* ---------------- Chat / action log ---------------- */
function logSpeaker(e) {
  if (!state || !state.players) return { who: 'sys', avatar: 'SYS', name: 'System' };
  const t = String(e.text || '');
  const p1 = state.players[0], p2 = state.players[1];
  if (p1 && p1.name && t.indexOf(p1.name) === 0) return { who: 'p1', avatar: 'P1', name: p1.name };
  if (p2 && p2.name && t.indexOf(p2.name) === 0) return { who: 'p2', avatar: 'P2', name: p2.name };
  return { who: 'sys', avatar: 'SYS', name: 'System' };
}

function renderChat() {
  const panel = $('chat-panel');
  const tab = $('chat-tab');
  const badge = $('chat-badge');
  const body = $('chat-body');
  if (!panel || !tab || !body) return;
  const open = !!ui.chatOpen;
  panel.classList.toggle('hidden', !open);
  const ms = $('match-screen');
  if (ms) ms.classList.toggle('chat-open', open);
  tab.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!state || !state.log) {
    body.innerHTML = '';
    if (badge) badge.classList.add('hidden');
    return;
  }
  const maxN = maxLogN(state);
  if (open) ui.chatSeenN = Math.max(ui.chatSeenN || 0, maxN);
  const unread = state.log.filter(e => e.n > (ui.chatSeenN || 0)).length;
  if (badge) {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('hidden', unread <= 0 || open);
  }
  body.innerHTML = state.log.map(e => {
    const sp = logSpeaker(e);
    const kind = e.kind || 'info';
    return `<div class="chat-row who-${sp.who} k-${esc(kind)}" data-log-n="${e.n}">
      <div class="chat-avatar" aria-hidden="true">${sp.avatar}</div>
      <div class="chat-main">
        <div class="chat-meta"><b>${esc(sp.name)}</b><time>${esc(formatLogTime(e.ts))}</time></div>
        <div class="chat-text">${esc(e.text)}</div>
      </div>
    </div>`;
  }).join('');
  if (open) body.scrollTop = body.scrollHeight;
}

/* ---------------- Toolbar / chrome sync ---------------- */
function syncToolbar() {
  const fmt = state ? state.format : settings.format;
  const audioTxt = SFX.muted ? 'Audio: Off' : 'Audio: On';
  const fmtTxt = fmt === 'limited' ? 'Format: Limited' : 'Format: Standard';
  const ma = $('menu-audio-toggle');
  if (ma) ma.textContent = audioTxt;
  const mf = $('menu-format-toggle');
  if (mf) mf.textContent = fmtTxt;
  const gear = $('menu-gear');
  if (gear) gear.setAttribute('aria-label', `Quick settings — ${audioTxt}, ${fmtTxt}`);
  const undo = $('ingame-undo');
  if (undo) undo.disabled = !undoStack.length;
  const ia = $('ingame-audio');
  if (ia) ia.textContent = audioTxt;
  const menu = $('ingame-menu');
  if (menu) menu.classList.toggle('hidden', !ui.ingameMenuOpen);
  const btn = $('ingame-menu-btn');
  if (btn) btn.setAttribute('aria-expanded', ui.ingameMenuOpen ? 'true' : 'false');
  const sa = $('settings-audio');
  if (sa) sa.textContent = audioTxt;
  const sf = $('settings-format');
  if (sf) sf.textContent = fmtTxt;
}

/* ---------------- Main menu ---------------- */
function hasSavedMatch() {
  return !!state || !!loadSavedMatch();
}

function renderMenu() {
  const list = $('menu-list');
  if (!list) return;
  const saved = hasSavedMatch();
  const items = [];
  if (saved) items.push({ action: 'continue', label: 'Continue', icon: 'play', primary: true });
  items.push({ action: 'new', label: 'New Match', icon: 'plus', primary: !saved });
  items.push({ action: 'editor', label: 'Deck Editor', icon: 'editor' });
  items.push({ action: 'presets', label: 'Preset Decks', icon: 'presets' });
  items.push({ action: 'cards', label: 'Cards', icon: 'cards' });
  items.push({ action: 'rules', label: 'Rules', icon: 'rules' });
  items.push({ action: 'settings', label: 'Settings', icon: 'gear' });
  list.innerHTML = items.map(it => `<button class="menu-item ${it.primary ? 'primary' : ''}" type="button" data-menu-action="${it.action}">
    <span class="menu-item-left">${svgIcon(it.icon)}<span>${esc(it.label)}</span></span>
    <span class="menu-item-arrow" aria-hidden="true">▸</span>
  </button>`).join('');

  const collage = $('menu-collage');
  if (collage) {
    const picks = ['Freddy Fazbear', 'Bonnie', 'Chica', 'Foxy'];
    const rots = [-10, 5, -4, 9];
    const cards = window.FCGCards || [];
    collage.innerHTML = picks.map((name, i) => {
      const c = cards.find(x => x.name === name && !x.altArt && x.image) || cards.find(x => x.name === name && x.image);
      if (!c) return '';
      return `<div class="collage-card" style="--rot:${rots[i]}deg"><img src="${esc(c.image)}" alt="" loading="lazy" draggable="false"></div>`;
    }).join('');
  }
  const build = $('menu-build');
  if (build) build.textContent = `v${APP_VERSION} · ${(window.FCGCards || []).length} CARDS · OFFLINE READY`;
  const gear = $('menu-gear');
  if (gear && !gear.firstChild) gear.innerHTML = svgIcon('gear');
  syncToolbar();
}

function renderAll() {
  if (!state || ui.screen !== 'match') {
    renderMenu();
    if (typeof syncHistoryForLayers === 'function') syncHistoryForLayers();
    return;
  }
  syncToolbar();
  renderBoard();
  renderGauge();
  renderHand();
  renderInspector();
  renderChat();
  syncLogSounds();
  syncMulliganModal();
  syncGameOverModal();
  if (typeof syncHistoryForLayers === 'function') syncHistoryForLayers();
}
