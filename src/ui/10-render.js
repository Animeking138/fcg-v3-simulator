/* ==========================================================================
   FCG V3 — UI RENDERERS: gauge, health track, board, hand, inspector, log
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

function slotHtml(p, zone, ctx, attacker) {
  const pl = state.players[p];
  const inst = pl.slots[zone];
  let targetable = false;
  let hint = '';
  let attackCls = '';
  if (ctx.handCard && p === ctx.handOwner) {
    if (ctx.handAllowed.includes('attach')) {
      if (inst) targetable = true;
    } else if (ctx.handAllowed.includes(zone) && !inst) {
      targetable = true;
    }
  }
  if (attacker && isHumanTurn() && p !== state.active && E.LANES.includes(zone)) {
    targetable = true;
    attackCls = 'attack-target';
    const pv = E.previewAttack(state, attacker, zone);
    if (pv.outcome === 'direct') hint = 'DIRECT HIT → -1 HP';
    else {
      const bn = pv.blocker && pv.blocker.inst ? E.cardName(pv.blocker.inst.cardId) : '?';
      const word = pv.outcome === 'win' ? 'WIN' : pv.outcome === 'lose' ? 'LOSE' : 'TIE (both)';
      hint = `${word} vs ${bn} · ${pv.jpA} vs ${pv.jpD} JP`;
    }
  }
  const inner = inst ? instMiniHtml(inst, {
    targetable: ctx.targetUids.has(inst.uid),
    selected: ui.inspect && ui.inspect.uid === inst.uid,
  }) : '';
  return `<div class="slot ${zone} ${targetable ? 'targetable' : ''} ${attackCls}" data-zone="${zone}" data-owner="${p}">
    <span class="slot-label">${esc(E.ZONE_LABEL[zone])}</span>
    ${inner}
    ${hint ? `<div class="preview-hint">${esc(hint)}</div>` : ''}
  </div>`;
}

function lanesHtml(p, order, ctx, attacker) {
  return `<div class="lanes-row p${p + 1}">${order.map(z => slotHtml(p, z, ctx, attacker)).join('')}</div>`;
}

function supportStripHtml(p, ctx) {
  const pl = state.players[p];
  const persTarget = !!(ctx.handCard && p === ctx.handOwner && ctx.handAllowed.includes('persistent'));
  const offTarget = !!(ctx.handCard && p === ctx.handOwner && ctx.handAllowed.includes('offMap'));
  const listHtml = (arr) => arr.map(x => instMiniHtml(x, { small: true, targetable: ctx.targetUids.has(x.uid) })).join('');
  return `<div class="side-support">
    <button class="stack-btn pile-btn" type="button" data-pile="deck" data-owner="${p}" title="View Deck"><b>${pl.deck.length}</b>DECK</button>
    <button class="stack-btn pile-btn" type="button" data-pile="discard" data-owner="${p}" title="View Scrap / Discard"><b>${pl.discard.length}</b>SCRAP</button>
    <button class="stack-btn pile-btn" type="button" data-pile="retired" data-owner="${p}" title="View Retired pile"><b>${pl.retired.length}</b>RETIRED</button>
    <div class="hand-count" title="${esc(pl.name)}'s hand size"><b>${pl.hand.length}</b>HAND</div>
    <div class="zone-block ${persTarget ? 'targetable' : ''}" data-zone="persistent" data-owner="${p}">
      <div class="zone-label">Customizations (${pl.persistent.length})</div>
      <div class="zone-list ${persTarget ? 'targetable' : ''}">${listHtml(pl.persistent) || '<span class="zone-empty">—</span>'}</div>
    </div>
    <div class="zone-block ${offTarget ? 'targetable' : ''}" data-zone="offMap" data-owner="${p}">
      <div class="zone-label">Off-Map (${pl.offMap.length})</div>
      <div class="zone-list ${offTarget ? 'targetable' : ''}">${listHtml(pl.offMap) || '<span class="zone-empty">—</span>'}</div>
    </div>
  </div>`;
}

function sideHtml(p, ctx, attacker) {
  const pl = state.players[p];
  const order = p === 0 ? ['leftHall', 'vent', 'rightHall', 'office'] : ['office', 'rightHall', 'vent', 'leftHall'];
  const isActive = state.phase === 'playing' && state.active === p;
  return `<section class="side side-p${p + 1} ${isActive ? 'active-side' : ''}" data-side="${p}" aria-label="${esc(pl.name)} board">
    ${p === 1 ? supportStripHtml(1, ctx) + lanesHtml(1, order, ctx, attacker) : lanesHtml(0, order, ctx, attacker) + supportStripHtml(0, ctx)}
  </section>`;
}

function turnStripHtml() {
  let info = '';
  let btn = '';
  if (state.phase === 'mulligan') {
    const p = state.mulliganQueue[0];
    info = `MULLIGAN — <span class="${p === 0 ? 'p1' : 'p2'}">${esc(E.pName(state, p))}</span> is choosing an opening hand`;
  } else if (state.phase === 'gameover') {
    const cls = state.winner === 0 ? 'p1' : 'p2';
    info = `GAME OVER — <span class="${cls}">${esc(E.pName(state, state.winner))}</span> WINS (${state.winReason === 'deck-out' ? 'deck-out' : 'health'})`;
  } else {
    const pl = state.players[state.active];
    const cls = state.active === 0 ? 'p1' : 'p2';
    info = `TURN ${state.turn} · <span class="${cls}">${esc(pl.name)}</span> · ${pl.isAI ? 'AI THINKING…' : 'MAIN PHASE'}`;
    btn = `<button id="end-turn-btn" class="btn primary" type="button" ${isHumanTurn() ? '' : 'disabled'}>End Turn</button>`;
  }
  return `<div id="turn-strip"><span id="turn-info">${info}</span>${btn}</div>`;
}

function renderBoard() {
  if (!state) return;
  const ctx = selectionContext();
  let attacker = null;
  if (ui.sel && ui.sel.type === 'attacker') {
    attacker = E.findInstByUid(state, ui.sel.uid);
    if (!attacker || !E.canAttack(state, attacker)) { attacker = null; ui.sel = null; }
  }
  $('board').innerHTML = sideHtml(1, ctx, attacker) + turnStripHtml() + sideHtml(0, ctx, attacker);
}

function renderGauge() {
  const track = $('gauge-track');
  if (!track) return;
  let html = '';
  for (let pos = -10; pos <= 10; pos++) {
    let cls = 'gauge-cell';
    if (pos === 0) cls += ' zero';
    if (pos < 0 && pos >= state.gauge) cls += ' on p1';
    if (pos > 0 && pos <= state.gauge) cls += ' on p2';
    const tip = pos < 0 ? `${Math.abs(pos) * 10}% P1` : pos > 0 ? `${pos * 10}% P2` : '0%';
    html += `<div class="${cls}" title="${tip}"></div>`;
  }
  html += `<div class="gauge-marker" style="left:${((state.gauge + 10) / 20) * 100}%"></div>`;
  track.innerHTML = html;
  const pct = E.gaugePct(state.gauge);
  $('gauge-readout').textContent = E.fmtPct(pct);
  const lev = $('gauge-leverage');
  if (state.gauge < 0) lev.textContent = `P1 leverage: ${Math.abs(pct)}%`;
  else if (state.gauge > 0) lev.textContent = `P2 leverage: ${Math.abs(pct)}%`;
  else lev.textContent = 'Neutral: 0%';
  const p1 = state.players[0], p2 = state.players[1];
  $('deck-counts').textContent = `${p1.name}: ${p1.deck.length} deck / ${p1.hand.length} hand  ·  ${p2.name}: ${p2.deck.length} deck / ${p2.hand.length} hand`;
  $('gauge-left-label').textContent = `100% ${p1.name}`;
  $('gauge-right-label').textContent = `${p2.name} 100%`;
}

function renderHealth() {
  const el = $('health-track');
  if (!el) return;
  let pips = '';
  for (let v = 6; v >= -6; v--) {
    let cls = 'health-pip';
    if (v > 0) cls += ' pos';
    else if (v < 0) cls += ' neg';
    else cls += ' zero';
    if (Math.abs(v) >= 5) cls += ' danger';
    pips += `<div class="${cls}">${v > 0 ? '+' + v : v}</div>`;
  }
  const top = ((6 - state.health) / 12) * 100;
  el.innerHTML = `<div class="health-title">HEALTH</div>
    <div class="health-loss p2">▲ P2 LOSS (+6)</div>
    <div class="health-inner">
      <div class="health-pips">${pips}<div class="health-marker" style="top:${top}%">${E.fmtSigned(state.health)}</div></div>
    </div>
    <div class="health-loss p1">P1 LOSS (-6) ▼</div>`;
}

function handCardHtml(cardId, index, selected, disabled, small) {
  const card = E.getCard(cardId);
  if (!card) return '';
  const tags = E.keywordTags(card).slice(0, 4);
  const cls = ['hand-card'];
  if (selected) cls.push('selected');
  if (disabled) cls.push('disabled');
  return `<div class="${cls.join(' ')}" data-hand-index="${index}" draggable="${disabled ? 'false' : 'true'}" title="${esc(card.name)}">
    ${cardArtHtml(card)}
    ${tags.length ? `<div class="hand-kw">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="name-bar">${esc(card.name)}<small>${esc(cardTypeShort(card))} · ${powerText(card)} · JP ${jpText(card)}</small></div>
  </div>`;
}

function renderHand() {
  const viewer = handViewer();
  const pl = state.players[viewer];
  const label = $('hand-label');
  const hint = $('hand-hint');
  const box = $('hand-cards');
  if (!pl) { box.innerHTML = ''; return; }
  const canAct = isHumanTurn() && state.active === viewer;
  label.textContent = `Hand — ${pl.name} (${pl.hand.length})${state.phase === 'mulligan' ? ' · MULLIGAN' : ''}`;
  if (state.phase === 'mulligan') hint.textContent = 'Choose to keep or take one optional mulligan';
  else if (state.phase === 'gameover') hint.textContent = 'Match over — start a New Match or Undo';
  else if (pl.isAI) hint.textContent = 'AI opponent is taking its turn…';
  else if (!canAct) hint.textContent = 'Waiting for opponent…';
  else if (ui.sel && ui.sel.type === 'hand') hint.textContent = 'Now tap a highlighted lane / zone (or a friendly character for Costumes) — or click again to cancel';
  else if (ui.sel && ui.sel.type === 'attacker') hint.textContent = 'Choose a highlighted opponent lane to attack';
  else if (ui.sel && ui.sel.type === 'abilityTarget') hint.textContent = 'Choose a highlighted card to target';
  else hint.textContent = 'Tap a card to inspect/select · click-to-target or drag to a lane · hover to inspect';
  box.innerHTML = pl.hand.map((cid, i) => handCardHtml(cid, i, !!(ui.sel && ui.sel.type === 'hand' && ui.sel.index === i), !canAct, false)).join('') ||
    '<div class="insp-empty" style="color:#B8AE98">No cards in hand.</div>';
  box.scrollLeft = box.scrollLeft;
}

/* ---------------- Inspector ---------------- */
function zoneNamesFor(card) {
  const allowed = E.allowedZones(card);
  return allowed.map(z => z === 'attach' ? 'Wearable (attach)' : E.ZONE_LABEL[z] || z).join(', ');
}

function manualGridHtml(inst, own) {
  let btns;
  if (!inst) btns = [['draw1', 'Draw 1'], ['gain10', 'Gain 10%'], ['heal1', 'Heal 1'], ['damage1', 'Deal 1 dmg']];
  else if (own) {
    btns = [['draw1', 'Draw 1'], ['gain10', 'Gain 10%'], ['heal1', 'Heal 1'], ['damage1', 'Deal 1 dmg'], ['buff1', '+1 JP'], ['debuff1', '-1 JP'],
      ['deactivate', 'Deactivate'], ['reactivate', 'Reactivate'], ['virus', '+Virus'], ['light', '+Light'], ['musicbox', '+Music Box'], ['destroy', 'Destroy']];
  } else {
    btns = [['debuff1', '-1 JP'], ['deactivate', 'Deactivate'], ['reactivate', 'Reactivate'], ['virus', '+Virus'], ['light', '+Light'], ['destroy', 'Destroy']];
  }
  return `<div class="manual-grid">${btns.map(([act, label]) => `<button class="btn" type="button" data-manual="${act}">${label}</button>`).join('')}</div>`;
}

function abilityLabel(cl, inst) {
  const left = E.abilityUsesLeft(state, inst, cl);
  return `${cl.scrap ? 'SCRAP' : cl.label} · ${left} use${left === 1 ? '' : 's'} left — ${cl.text}`;
}

function renderInspector() {
  const el = $('inspector');
  if (!el) return;
  const app = $('app');
  const insp = ui.inspect;
  if (!insp) { el.classList.add('hidden'); el.innerHTML = ''; if (app) app.classList.remove('insp-open'); return; }
  const card = E.getCard(insp.cardId);
  if (!card) { ui.inspect = null; el.classList.add('hidden'); el.innerHTML = ''; if (app) app.classList.remove('insp-open'); return; }
  if (app) app.classList.toggle('insp-open', !ui.hoverOpened);
  const inst = insp.uid ? E.findInstByUid(state, insp.uid) : null;
  const a = E.analyzeCard(card);
  const human = isHumanTurn();
  const ownActive = human && inst && inst.owner === state.active;
  const tags = E.keywordTags(card);
  const live = inst ? {
    jp: E.effectiveJp(state, inst),
    base: card.jp == null ? 0 : card.jp,
    kw: E.getKeywords(state, inst),
    status: inst.tapped ? 'Deactivated (Tapped)' : 'Active (Ready)',
  } : null;

  let html = `<div class="insp-head"><h2>${esc(card.name)}</h2><button class="insp-close" id="insp-close" type="button" aria-label="Close inspector">✕</button></div>
  <div class="insp-body">
    ${cardArtHtml(card, 'insp-art')}
    <div>
      <span class="pill mustard">${esc(cardTypeShort(card))}</span>
      ${card.rarity ? `<span class="pill">${esc(card.rarity)}</span>` : ''}
      ${tags.map(t => `<span class="pill teal">${esc(t)}</span>`).join('')}
      ${card.design ? `<span class="pill">${esc(card.design)}</span>` : ''}
    </div>
    <div class="insp-stats">
      <div>Power: <b>${powerText(card)}</b></div>
      <div>JP: <b>${live ? live.jp : jpText(card)}</b>${live && live.jp !== live.base ? ` <small>(base ${live.base})</small>` : ''}</div>
      <div>Type: <b>${esc(card.type || '—')}</b></div>
      <div>Zones: <b>${esc(zoneNamesFor(card))}</b></div>
      <div>Set: <b>${esc(card.setId || '—')} #${esc(card.number || '—')}</b></div>
      <div>Rarity: <b>${esc(card.rarity || '—')} (${E.creditCost(card)} cr)</b></div>
    </div>`;

  let liveHtml = '';
  if (inst) {
    const counters = inst.counters || {};
    const cEntries = Object.keys(counters).filter(k => counters[k]).map(k => `${E.counterLabel(k)} ×${counters[k]}`);
    const wearNames = (inst.wearables || []).map(w => E.cardName(w.cardId));
    const stackNames = (inst.stacks || []).map(s => s.name || E.cardName(s.cardId));
    const ctl = state.players[inst.owner];
    liveHtml += `<div class="insp-section"><h3>LIVE STATE</h3>
      <div class="insp-live">
        <div class="row"><span>Controller</span><span>${esc(ctl ? ctl.name : '?')}</span></div>
        <div class="row"><span>Zone</span><span>${esc(E.ZONE_LABEL[inst.zone] || inst.zone)}</span></div>
        <div class="row"><span>Status</span><span>${esc(live.status)}</span></div>
        <div class="row"><span>Effective JP</span><span>${live.jp}</span></div>
        <div class="row"><span>JP counters</span><span>${inst.jpCounters > 0 ? '+' : ''}${inst.jpCounters || 0}</span></div>
        <div class="row"><span>Counters</span><span>${esc(cEntries.join(', ') || 'None')}</span></div>
        <div class="row"><span>Wearables</span><span>${esc(wearNames.join(', ') || 'None')}</span></div>
        <div class="row"><span>Stacks / Agony</span><span>${esc(stackNames.join(', ') || 'None')}</span></div>
      </div></div>`;
  }

  html += `<div class="insp-section"><h3>RULES TEXT</h3><div class="insp-effect">${highlightText(card.effect || '(No effect text.)')}</div></div>`;

  // Trigger summary
  const autoLines = [];
  for (const cl of a.clauses) {
    if (cl.trigger === 'opt') continue;
    autoLines.push(`<b>${esc(cl.label)}:</b> ${highlightText(cl.text)}`);
  }
  if (autoLines.length) {
    html += `<div class="insp-section"><h3>AUTOMATIC TRIGGERS</h3><div class="insp-effect" style="font-weight:normal">${autoLines.join('<br>')}</div></div>`;
  }

  // Actions
  const handSel = ui.sel && ui.sel.type === 'hand' && ui.sel.cardId === card.id;
  const handIndex = handSel ? ui.sel.index : -1;
  let actionsHtml = `<div class="insp-section"><h3>ACTIONS</h3><div class="insp-abilities">`;

  if (handSel && human) {
    const allowed = E.allowedZones(card);
    if (allowed.includes('attach')) {
      actionsHtml += `<div class="insp-note">Costume: select it, then tap one of your characters on the map to wear it. (Or drag it onto a character.)</div>`;
    } else {
      for (const z of allowed) {
        actionsHtml += `<button class="btn ability-btn" type="button" data-quickplay="${esc(z)}">Play to ${esc(E.ZONE_LABEL[z] || z)} — cost ${powerText(card)}</button>`;
      }
    }
    actionsHtml += `<button class="btn ability-btn" type="button" data-deselect="1">Cancel selection</button>`;
  } else if (ui.inspect && ui.inspect.handIndex != null && human && state.players[state.active].hand[ui.inspect.handIndex] === card.id) {
    actionsHtml += `<button class="btn ability-btn" type="button" data-select-hand="${ui.inspect.handIndex}">Select this card to play</button>`;
  }

  if (inst && ownActive) {
    if (E.canAttack(state, inst)) {
      const atkMode = ui.sel && ui.sel.type === 'attacker' && ui.sel.uid === inst.uid;
      actionsHtml += `<button class="btn ${atkMode ? 'danger' : 'primary'} ability-btn" type="button" data-attack="${esc(inst.uid)}">${atkMode ? '✕ Cancel Attack' : '⚔ Declare Attack (choose opponent lane)'}</button>`;
    } else if (E.LANES.includes(inst.zone) && !inst.tapped) {
      const why = inst.enteredTurn === state.turnSerial && !E.getKeywords(state, inst).aggressive ? 'Cannot attack the turn it was played (no Aggressive).' : 'Cannot attack.';
      actionsHtml += `<div class="insp-note">${esc(why)}</div>`;
    }
    const optClauses = a.clauses.map((cl, i) => ({ cl, i })).filter(x => x.cl.trigger === 'opt');
    for (const { cl, i } of optClauses) {
      const left = E.abilityUsesLeft(state, inst, cl);
      const needsManual = !cl.simple;
      actionsHtml += `<button class="btn ability-btn" type="button" data-ability-clause="${i}" ${left <= 0 ? 'disabled' : ''}>
        ${needsManual ? '⚙ Resolve: ' : '▶ '}${esc(abilityLabel(cl, inst))}</button>`;
    }
    if (!optClauses.length) actionsHtml += `<div class="insp-note">No activated abilities on this card.</div>`;
  } else if (inst && human && inst.owner !== state.active) {
    actionsHtml += `<div class="insp-note">Opponent card — use manual adjudication below if an effect targets it.</div>`;
  } else if (inst && !human) {
    actionsHtml += `<div class="insp-note">Waiting for the active player.</div>`;
  }

  if (human && inst && (ownActive || inst.owner !== state.active)) {
    actionsHtml += `</div><div class="insp-sub">MANUAL ADJUDICATION (active player)</div>${manualGridHtml(inst, ownActive)}`;
  } else if (human && !inst && !handSel) {
    actionsHtml += `</div><div class="insp-sub">MANUAL ADJUDICATION (active player)</div>${manualGridHtml(null, true)}`;
  }
  actionsHtml += `</div></div>`;
  html += actionsHtml;
  html += liveHtml;

  el.innerHTML = html;
  el.classList.remove('hidden');

  const closeBtn = el.querySelector('#insp-close');
  if (closeBtn) closeBtn.addEventListener('click', () => { ui.inspect = null; renderInspector(); SFX.click(); });
  el.querySelectorAll('[data-quickplay]').forEach(b => b.addEventListener('click', () => {
    if (handIndex < 0) return;
    tryPlayFromHand(handIndex, b.getAttribute('data-quickplay'), null);
  }));
  el.querySelectorAll('[data-deselect]').forEach(b => b.addEventListener('click', () => { ui.sel = null; renderAll(); }));
  el.querySelectorAll('[data-select-hand]').forEach(b => b.addEventListener('click', () => {
    const idx = parseInt(b.getAttribute('data-select-hand'), 10);
    selectHandCard(idx);
  }));
  el.querySelectorAll('[data-attack]').forEach(b => b.addEventListener('click', () => toggleAttackMode(b.getAttribute('data-attack'))));
  el.querySelectorAll('[data-ability-clause]').forEach(b => b.addEventListener('click', () => {
    attemptAbility(inst.uid, parseInt(b.getAttribute('data-ability-clause'), 10), null);
  }));
  el.querySelectorAll('[data-manual]').forEach(b => b.addEventListener('click', () => {
    const act = b.getAttribute('data-manual');
    pushUndo();
    const res = E.applyManualAction(state, act, inst ? inst.uid : null);
    if (!res.ok) { undoStack.pop(); toast(res.error || 'Cannot do that'); SFX.error(); return; }
    afterAction();
  }));
}

function renderLog() {
  const panel = $('log-panel');
  if (!panel) return;
  panel.classList.toggle('collapsed', !ui.logOpen);
  const toggle = $('log-toggle');
  if (toggle) toggle.textContent = ui.logOpen ? 'ACTION LOG ▾' : 'ACTION LOG ▸';
  const latest = $('log-latest');
  if (latest) {
    const last = state.log[state.log.length - 1];
    latest.textContent = last ? last.text : '';
    latest.className = `log-latest ${last ? esc(last.kind || 'info') : ''}`;
  }
  const body = $('log-body');
  if (!body) return;
  if (ui.logOpen) {
    body.innerHTML = state.log.map(e => `<div class="log-entry ${esc(e.kind || 'info')}">${esc(e.text)}</div>`).join('');
    body.scrollTop = body.scrollHeight;
  }
}

function syncToolbar() {
  const fmt = state ? state.format : settings.format;
  $('btn-format').textContent = fmt === 'limited' ? 'Format: Limited Credits' : 'Format: Standard';
  $('btn-audio').textContent = SFX.muted ? 'Audio: Off' : 'Audio: On';
  $('btn-undo').disabled = !undoStack.length;
}

function renderAll() {
  if (!state) return;
  syncToolbar();
  renderGauge();
  renderBoard();
  renderHealth();
  renderHand();
  renderInspector();
  renderLog();
  syncLogSounds();
  syncMulliganModal();
  syncGameOverModal();
}
