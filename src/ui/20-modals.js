/* ==========================================================================
   FCG V3 — MODALS: mulligan, game over, manual resolve, piles, rules,
   presets, new match, settings, about, version, concede
   ========================================================================== */
function showModal(innerHtml, name, size) {
  const root = $('modal-root');
  root.innerHTML = `<div class="modal-box ${size || ''}" role="dialog" aria-modal="true">${innerHtml}</div>`;
  root.classList.remove('hidden');
  ui.modal = name || null;
  if (typeof syncHistoryForLayers === 'function') syncHistoryForLayers();
}

function modalShell(title, bodyHtml, footerHtml, opts = {}) {
  return `<div class="modal-head"><span>${title}</span>${opts.noClose ? '' : '<button class="modal-close" type="button" data-modal-close="1" aria-label="Close">✕</button>'}</div>
    <div class="modal-body">${bodyHtml}</div>
    ${footerHtml ? `<div class="modal-actions">${footerHtml}</div>` : ''}`;
}

function closeModal(force) {
  if (!force && state && state.phase === 'mulligan' && ui.modal === 'mulligan') return;
  const root = $('modal-root');
  root.classList.add('hidden');
  root.innerHTML = '';
  ui.modal = null;
  if (typeof syncHistoryForLayers === 'function') syncHistoryForLayers();
}

function refreshOpenModal() {
  if (ui.modal === 'newmatch') {
    const draft = {
      p1DeckId: $('nm-p1deck') ? $('nm-p1deck').value : settings.p1DeckId,
      p2DeckId: $('nm-p2deck') ? $('nm-p2deck').value : settings.p2DeckId,
      mode: $('nm-mode') ? $('nm-mode').value : settings.mode,
      format: settings.format,
      p1Name: $('nm-p1') ? $('nm-p1').value : settings.p1Name,
      p2Name: $('nm-p2') ? $('nm-p2').value : settings.p2Name,
    };
    openNewMatchModal(draft.p1DeckId, draft);
  } else if (ui.modal === 'editor') {
    renderEditorModal();
  } else if (ui.modal === 'presets') {
    openPresetsModal();
  } else if (ui.modal === 'rules') {
    openRulesModal();
  } else if (ui.modal === 'browser') {
    renderCardsBrowser();
  } else if (ui.modal === 'settings') {
    openSettingsModal();
  } else {
    renderAll();
  }
}

/* ---------------- Mulligan ---------------- */
function mulliganModalHtml(p) {
  const pl = state.players[p];
  const cards = pl.hand.map((cid, i) => handCardHtml(cid, i, false, true, false)).join('');
  const oppNote = pl.isAI ? '' : '<p style="font-size:11px;color:var(--paper-dim)">Tip: cards cost Power from the shared Memory gauge. Cheap early plays keep the gauge on your side.</p>';
  return modalShell(`MULLIGAN — ${esc(pl.name)}`,
    `<p><b>${esc(pl.name)}</b>, you drew 5 cards. Keep them, or take <b>one optional mulligan</b>: shuffle these 5 back into your deck and draw 5 new cards.</p>
     <div class="mulligan-hand">${cards}</div>${oppNote}`,
    `<button class="btn" type="button" id="mull-keep">Keep Hand</button>
     <button class="btn primary" type="button" id="mull-take" ${pl.mulliganUsed ? 'disabled' : ''}>Take Mulligan (shuffle & redraw 5)</button>`,
    { noClose: true });
}

function doMulliganChoice(p, doM) {
  if (!state || state.phase !== 'mulligan' || state.mulliganQueue[0] !== p) return;
  E.mulligan(state, p, doM);
  SFX.snap();
  renderAll();
  saveMatch();
  maybeRunAI();
}

function syncMulliganModal() {
  if (!state) return;
  if (state.phase !== 'mulligan') {
    if (ui.modal === 'mulligan') closeModal(true);
    return;
  }
  const p = state.mulliganQueue[0];
  if (p == null) return;
  const pl = state.players[p];
  if (pl.isAI) {
    if (ui.modal !== 'mulligan') {
      showModal(modalShell(`MULLIGAN — ${esc(pl.name)}`,
        `<p><b>${esc(pl.name)}</b> (AI) is reviewing its opening hand…</p>`,
        '<button class="btn" type="button" disabled>Waiting…</button>', { noClose: true }), 'mulligan');
    }
    const token = state.mulliganQueue.join(',') + ':' + aiToken + ':' + state.players[0].hand.join(',') + ':' + state.players[1].hand.join(',');
    if (ui.aiMullToken === token) return;
    ui.aiMullToken = token;
    setTimeout(() => {
      if (!state || state.phase !== 'mulligan' || state.mulliganQueue[0] !== p) return;
      const doM = E.aiMulliganDecision(state, p);
      E.mulligan(state, p, doM);
      SFX.softBeep();
      renderAll();
      saveMatch();
      maybeRunAI();
    }, 850);
    return;
  }
  showModal(mulliganModalHtml(p), 'mulligan');
  const keep = $('mull-keep');
  const take = $('mull-take');
  if (keep) keep.addEventListener('click', () => doMulliganChoice(p, false));
  if (take) take.addEventListener('click', () => doMulliganChoice(p, true));
}

/* ---------------- Game over ---------------- */
function syncGameOverModal() {
  if (!state) return;
  if (state.phase !== 'gameover') {
    if (ui.modal === 'gameover') closeModal(true);
    return;
  }
  if (ui.gameOverFor === state) return;
  ui.gameOverFor = state;
  const w = state.players[state.winner];
  const l = state.players[E.oppOf(state.winner)];
  const reasonLabel = state.winReason === 'deck-out' ? 'Deck-out' : state.winReason === 'concede' ? 'Concession' : 'Health track';
  const reasonText = state.winReason === 'deck-out'
    ? `${esc(l.name)} had to draw from an empty deck.`
    : state.winReason === 'concede'
      ? `${esc(l.name)} conceded the match.`
      : `The shared Health track reached ${state.health < 0 ? '-6 (P1 loss)' : '+6 (P2 loss)'}.`;
  const body = `<h3 style="margin-top:0">${esc(w.name)} wins!</h3>
    <p>${reasonText}</p>
    <div class="insp-stats" style="margin-top:8px">
      <div>Winner: <b>${esc(w.name)}</b></div>
      <div>Reason: <b>${reasonLabel}</b></div>
      <div>Final Health: <b>${E.fmtSigned(state.health)}</b></div>
      <div>Final Power: <b>${E.fmtPct(E.gaugePct(state.gauge))}</b></div>
      <div>Turns played: <b>${state.turn}</b></div>
      <div>Format: <b>${state.format === 'limited' ? 'Limited Credits' : 'Standard'}</b></div>
    </div>
    <p style="font-size:11px;color:var(--paper-dim);margin-top:8px">You can review the board, Undo the last action, or start a rematch.</p>`;
  showModal(modalShell('GAME OVER', body,
    `<button class="btn" type="button" id="go-menu">Main Menu</button>
     <button class="btn" type="button" data-modal-close="1">Review Board</button>
     <button class="btn teal" type="button" id="go-new">New Match</button>
     <button class="btn primary" type="button" id="go-rematch">Rematch</button>`), 'gameover', 'medium');
  const rm = $('go-rematch');
  if (rm) rm.addEventListener('click', () => { SFX.beep(); rematch(); });
  const nw = $('go-new');
  if (nw) nw.addEventListener('click', () => { SFX.click(); openNewMatchModal(); });
  const gm = $('go-menu');
  if (gm) gm.addEventListener('click', () => { goToMenu(); });
}

/* ---------------- Concede confirm ---------------- */
function openConcedeModal() {
  if (!state || state.phase === 'gameover') return;
  const p = state.mode === 'hotseat' ? state.active : 0;
  const pl = state.players[p];
  const body = `<p style="margin-top:0">Concede the match as <b>${esc(pl.name)}</b>?</p>
    <p style="font-size:11px;color:var(--paper-dim)">Your opponent will be declared the winner. You can still Undo after conceding.</p>`;
  showModal(modalShell('CONCEDE MATCH', body,
    `<button class="btn" type="button" data-modal-close="1">Cancel</button>
     <button class="btn danger" type="button" id="concede-confirm">Concede</button>`, { noClose: true }), 'concede', 'medium');
  const btn = $('concede-confirm');
  if (btn) btn.addEventListener('click', () => { closeModal(true); concedeMatch(); });
}

/* ---------------- Manual adjudication / Resolve modal ---------------- */
function describeOp(op) {
  switch (op.type) {
    case 'draw': return `Draw ${op.n}`;
    case 'opponentDraw': return `Opponent draws ${op.n}`;
    case 'bothDraw': return `Each player draws ${op.n}`;
    case 'gainPower': return `Gain ${op.pct}% Power`;
    case 'payPower': return `Pay ${op.pct}% Power`;
    case 'setPower': return 'Set Power to 0%';
    case 'heal': return `Heal ${op.n}`;
    case 'damage': return `Deal ${op.n} damage`;
    case 'selfDamage': return `Take ${op.n} damage`;
    case 'buffSelf': return `+${op.n} JP counter on this card`;
    case 'buffAll': return `+${op.n} JP to your ${op.filter || 'cards'}`;
    case 'buffTarget': return `+${op.n} JP to a target`;
    case 'debuffTarget': return `-${op.n} JP to a target`;
    case 'addCounter': return `Add ${op.n} ${op.name} counter (${op.scope})`;
    case 'removeCounter': return `Remove ${op.n} ${op.name} counter`;
    case 'deactivateSelf': return 'Deactivate this card';
    case 'reactivateSelf': return 'Reactivate this card';
    case 'deactivateTarget': return 'Deactivate a target';
    case 'reactivateTarget': return 'Reactivate a target';
    case 'destroySelf': return 'Destroy this card';
    case 'destroyTarget': return 'Destroy a target';
    case 'discard': return `Discard ${op.n} card(s) from hand`;
    case 'opponentDiscard': return `Opponent discards ${op.n}`;
    case 'mill': return `Discard top ${op.n} of your deck`;
    case 'archive': return `Archive top ${op.n} card(s)`;
    case 'reveal': return `Reveal top ${op.n} card(s)`;
    case 'token': return `Play token: ${op.name}`;
    case 'salvageTop': return 'Salvage top card of Scrap';
    case 'returnSelf': return 'Return this card to hand';
    default: return op.type;
  }
}

const MANUAL_ACTS = [
  ['auto', 'Auto-apply parsed effects'], ['draw1', 'Draw 1'], ['gain10', 'Gain 10% Power'], ['heal1', 'Heal 1'],
  ['damage1', 'Deal 1 damage'], ['buff1', '+1 JP on this card'], ['debuff1', '-1 JP on strongest opponent card'],
  ['deactivate', 'Deactivate strongest opponent card'], ['reactivate', 'Reactivate this card'],
  ['virus', '+1 Virus counter'], ['light', '+1 Light counter'], ['musicbox', '+1 Music Box counter'],
  ['destroy', 'Destroy strongest opponent card'], ['scrap', 'Scrap (destroy) this card'],
];

function openResolveModal(uid, clauseIdx) {
  const inst = E.findInstByUid(state, uid);
  if (!inst) return;
  const card = E.getCard(inst.cardId);
  const a = E.analyzeCard(card);
  const cl = a.clauses[clauseIdx];
  if (!cl) return;
  const parsed = (cl.ops || []).length
    ? `<div class="insp-sub">PARSED OPS (auto-apply)</div><div class="insp-live">${cl.ops.map(o => `<div class="row"><span>${esc(describeOp(o))}</span><span>${cl.simple ? 'auto' : 'conditional'}</span></div>`).join('')}</div>`
    : '<p style="color:var(--mustard)">No automatic operations were parsed for this clause — apply the outcome with the buttons below.</p>';
  const body = `<p><span class="pill mustard">${esc(card.name)}</span> <span class="pill">${esc(cl.label)}</span></p>
    <div class="insp-section"><h3>CLAUSE TEXT</h3><div class="insp-effect">${highlightText(cl.text)}</div></div>
    ${parsed}
    <div class="insp-sub">CHOOSE ONE OR MORE OUTCOMES TO APPLY (in order)</div>
    <div class="manual-grid" id="resolve-acts" style="grid-template-columns:repeat(2,1fr)">
      ${MANUAL_ACTS.map(([k, label]) => `<button class="btn" type="button" data-act="${k}">${esc(label)}</button>`).join('')}
    </div>
    <p style="font-size:11px;color:var(--paper-dim)">Click outcomes in the order they should resolve. "Auto-apply" runs the parsed operations above (if any). Scrap destroys this card after resolving.</p>`;
  showModal(modalShell('MANUAL ADJUDICATION', body,
    `<button class="btn" type="button" data-modal-close="1">Cancel</button>
     <button class="btn" type="button" id="resolve-clear">Clear</button>
     <button class="btn primary" type="button" id="resolve-apply">Apply &amp; Resolve</button>`, { noClose: true }), 'resolve', 'medium');
  const chosen = [];
  const actsEl = $('resolve-acts');
  actsEl.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => {
    const k = btn.getAttribute('data-act');
    if (chosen.includes(k)) { chosen.splice(chosen.indexOf(k), 1); btn.classList.remove('active'); }
    else { chosen.push(k); btn.classList.add('active'); }
    SFX.softBeep();
  }));
  $('resolve-clear').addEventListener('click', () => {
    chosen.length = 0;
    actsEl.querySelectorAll('.active').forEach(b => b.classList.remove('active'));
  });
  $('resolve-apply').addEventListener('click', () => {
    if (!chosen.length) { toast('Pick at least one outcome (or Auto-apply).'); SFX.error(); return; }
    pushUndo();
    const res = E.resolveManualClause(state, state.active, uid, clauseIdx, chosen.slice());
    if (!res.ok) { undoStack.pop(); toast(res.error || 'Cannot resolve that.'); SFX.error(); return; }
    ui.sel = null;
    closeModal(true);
    afterAction();
  });
}

/* ---------------- Pile viewer ---------------- */
function deckGridHtml(list, opts = {}) {
  const cards = list.map(cid => {
    const c = E.getCard(cid);
    if (!c) return '';
    const extra = opts.counts ? `<div class="ed-count">×${opts.counts[E.cardGroupKey(c)] || 1}</div>` : '';
    return `<div class="ed-card" data-pile-card="${esc(cid)}" title="${esc(c.name)}">
      ${extra}
      ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')"><div class="token-art" style="display:none">${esc(c.name)}</div>` : `<div class="token-art">${esc(c.name)}</div>`}
      <div class="ed-name">${esc(c.name)}</div>
      <div class="ed-meta"><span>${esc(powerText(c))}</span><span>JP ${esc(jpText(c))}</span></div>
    </div>`;
  }).join('');
  return `<div class="pile-grid">${cards || '<div class="insp-empty" style="color:var(--paper-dim)">Empty.</div>'}</div>`;
}

function openPileModal(p, pile) {
  const pl = state.players[p];
  const list = pile === 'deck' ? pl.deck.slice().reverse() : pile === 'discard' ? pl.discard.slice().reverse() : pl.retired.slice().reverse();
  const title = `${esc(pl.name)} — ${pile === 'deck' ? 'Deck' : pile === 'discard' ? 'Scrap / Discard' : 'Retired'} (${list.length})`;
  const note = pile === 'deck' ? '<p style="font-size:11px;color:var(--paper-dim)">Shown in draw order (top of deck first). Click a card to inspect it.</p>' : '<p style="font-size:11px;color:var(--paper-dim)">Click a card to inspect it.</p>';
  showModal(modalShell(title, note + deckGridHtml(list),
    '<button class="btn" type="button" data-modal-close="1">Close</button>', { noClose: true }), 'pile', 'medium');
  $('modal-root').querySelectorAll('[data-pile-card]').forEach(el => el.addEventListener('click', () => {
    const cid = el.getAttribute('data-pile-card');
    closeModal(true);
    ui.inspect = { cardId: cid };
    renderAll();
    SFX.click();
  }));
}

function openDeckViewModal(deck) {
  const counts = {};
  for (const cid of deck.deck) {
    const c = E.getCard(cid);
    if (!c) continue;
    const k = E.cardGroupKey(c);
    counts[k] = (counts[k] || 0) + 1;
  }
  const sorted = deck.deck.slice().sort((a, b) => {
    const ca = E.getCard(a), cb = E.getCard(b);
    return ((ca && ca.power) || 0) - ((cb && cb.power) || 0) || E.cardName(a).localeCompare(E.cardName(b));
  });
  const st = E.validateDeck(deck.deck, 'standard');
  const li = E.validateDeck(deck.deck, 'limited');
  const body = `<p><span class="pill mustard">${esc(deck.tag || 'Deck')}</span>
      <span class="pill ${st.valid ? 'teal' : 'crimson'}">Standard: ${st.count} cards · ${st.credits} cr · ${st.valid ? 'Valid' : 'Invalid'}</span>
      <span class="pill ${li.valid ? 'teal' : 'crimson'}">Limited: ${li.count} cards · ${li.credits}/55 cr · ${li.valid ? 'Valid' : 'Invalid'}</span></p>
    <p style="font-size:11px;color:var(--paper-dim)">${esc(deck.desc || '')} Click a card to inspect.</p>
    ${deckGridHtml(sorted, { counts })}
    <div class="modal-actions" style="border:0;background:transparent;padding:8px 0 0">
      <button class="btn primary" type="button" id="deckview-new">New Match with this Deck</button>
      <button class="btn" type="button" id="deckview-edit">Edit in Deck Editor</button>
    </div>`;
  showModal(modalShell(esc(deck.name), body, '<button class="btn" type="button" data-modal-close="1">Close</button>', { noClose: true }), 'deckview', 'medium');
  $('modal-root').querySelectorAll('[data-pile-card]').forEach(el => el.addEventListener('click', () => {
    const cid = el.getAttribute('data-pile-card');
    closeModal(true);
    if (ui.screen === 'match' && state) { ui.inspect = { cardId: cid }; renderAll(); }
    else openCardsBrowser({ selectedId: cid });
    SFX.click();
  }));
  $('deckview-new').addEventListener('click', () => { settings.p1DeckId = deck.id; saveSettings(); openNewMatchModal(deck.id); });
  $('deckview-edit').addEventListener('click', () => openDeckEditor(deck.id));
}

/* ---------------- Presets ---------------- */
function openPresetsModal() {
  const lib = deckLibrary();
  let html = `<p style="margin-top:0;color:var(--paper-dim);font-size:12px">Six built-in archetype decks plus your saved custom decks. Every built-in deck is legal in both Standard and Limited Credits.</p>`;
  for (const d of lib) {
    const st = E.validateDeck(d.deck, 'standard');
    const li = E.validateDeck(d.deck, 'limited');
    html += `<div class="preset-card">
      <h3>${esc(d.name)} <span class="tag">· ${esc(d.tag || '')}</span></h3>
      <p>${esc(d.desc || '')}</p>
      <div class="row">
        <span class="pill">${st.count} cards</span>
        <span class="pill">${st.credits} credits</span>
        <span class="pill ${st.valid ? 'teal' : 'crimson'}">Standard ${st.valid ? 'OK' : 'Invalid'}</span>
        <span class="pill ${li.valid ? 'teal' : 'crimson'}">Limited ${li.valid ? 'OK' : 'Invalid'}</span>
      </div>
      <div class="row" style="margin-top:6px">
        <button class="btn primary small" type="button" data-preset-new="${esc(d.id)}">New Match</button>
        <button class="btn small" type="button" data-preset-view="${esc(d.id)}">View Cards</button>
        <button class="btn small" type="button" data-preset-edit="${esc(d.id)}">Edit in Deck Editor</button>
        ${d.builtin ? '' : `<button class="btn danger small" type="button" data-preset-delete="${esc(d.id)}">Delete</button>`}
      </div>
    </div>`;
  }
  showModal(modalShell('PRESET DECKS', html,
    '<button class="btn" type="button" id="presets-editor">Open Deck Editor</button><button class="btn" type="button" data-modal-close="1">Close</button>', { noClose: true }), 'presets', 'medium');
  const root = $('modal-root');
  root.querySelectorAll('[data-preset-new]').forEach(b => b.addEventListener('click', () => {
    settings.p1DeckId = b.getAttribute('data-preset-new');
    saveSettings();
    openNewMatchModal(settings.p1DeckId);
  }));
  root.querySelectorAll('[data-preset-view]').forEach(b => b.addEventListener('click', () => {
    const d = deckById(b.getAttribute('data-preset-view'));
    if (d) openDeckViewModal(d);
  }));
  root.querySelectorAll('[data-preset-edit]').forEach(b => b.addEventListener('click', () => openDeckEditor(b.getAttribute('data-preset-edit'))));
  root.querySelectorAll('[data-preset-delete]').forEach(b => b.addEventListener('click', () => {
    const id = b.getAttribute('data-preset-delete');
    const list = customDecks().filter(d => d.id !== id);
    saveCustomDecks(list);
    if (settings.p1DeckId === id) { settings.p1DeckId = 'preset:band'; saveSettings(); }
    if (settings.p2DeckId === id) { settings.p2DeckId = 'preset:withered'; saveSettings(); }
    toast('Custom deck deleted.');
    openPresetsModal();
  }));
  const ed = $('presets-editor');
  if (ed) ed.addEventListener('click', () => openDeckEditor());
}

/* ---------------- Rules quick reference ---------------- */
function openRulesModal() {
  const body = `<div class="rules-grid">
    <div class="rules-box"><h3>Objective &amp; Win Conditions</h3>
      Reduce the opponent by pushing the shared <b>Health track</b> to their loss edge: <code>-6</code> = Player 1 loses, <code>+6</code> = Player 2 loses. Each player has six hearts; the hearts in their corner show how many remain. A player who must draw from an empty deck (<b>Deck-Out</b>) loses immediately. You can also concede from the <b>☰</b> match menu.</div>
    <div class="rules-box"><h3>Shared Memory / Power Gauge</h3>
      The gauge runs from <code>100% P1</code> through <code>0%</code> to <code>100% P2</code> in 10% steps. P1 spending pushes the marker toward P2's side (positive); P2 spending pushes it toward P1's side (negative). <b>Turn retention:</b> your turn continues while the gauge is at 0% or on your side. When your action pushes it 10%+ onto the opponent's side, that action finishes resolving and the turn passes. You may also <b>End Turn</b> voluntarily at any time.</div>
    <div class="rules-box"><h3>Turn Structure</h3>
      <b>1. Start Phase:</b> draw 1 card (if your deck is empty you lose by Deck-Out), ready (reactivate) your deactivated cards, then mandatory start-of-turn triggers resolve automatically. <b>2. Main Phase:</b> play cards, activate once-per-turn abilities, declare attacks, in any order. <b>3. End Phase:</b> mandatory end-of-turn triggers resolve, temporary modifiers are cleaned up, and the turn passes.</div>
    <div class="rules-box"><h3>Playing Cards</h3>
      Pay the card's Power cost from the shared gauge. Characters go to a legal empty slot: <b>Left Hall</b>, <b>Vent</b>, <b>Right Hall</b>, <b>Office</b>, or the unlimited <b>Off-Map</b> strip. Customizations / Persistent cards go to your Customizations zone. <b>Costumes</b> attach to one of your characters and share its slot. Negative costs gain Power instead.</div>
    <div class="rules-box"><h3>Combat &amp; JP (Jumpscare Power)</h3>
      A ready character in a lane may attack once per turn (it deactivates after attacking). Attack an opponent lane: the defender's card in that lane blocks if ready. Higher <b>JP</b> wins and destroys the loser; <b>ties destroy both</b>. Unblocked attacks are direct hits: the defender takes 1 damage (health moves 1 toward their loss edge). An <b>Office</b> defender can step in to block a direct hit. <b>Defender</b> cards can block from anywhere, even against Unstoppable. <b>Unstoppable</b> evades standard lane/office blocks. <b>Deactivated</b> cards cannot attack or block.</div>
    <div class="rules-box"><h3>Deckbuilding</h3>
      <b>Standard:</b> 40–50 cards. <b>Limited Credits:</b> 30–50 cards and at most 55 total rarity credits (☆=1, ☆☆=2, ☆☆☆=3, ☆☆☆☆=4). Maximum <b>3 copies</b> of any distinct card name (different incarnations count separately). 5-card opening hand, one optional mulligan each. Use the Deck Editor to build decks or import JSON.</div>
    <div class="rules-box"><h3>Keywords</h3>
      <b>Aggressive:</b> may attack the turn it enters play. <b>Retired:</b> removed to the Retired pile instead of Scrap; cannot be salvaged. <b>Unstoppable / Defender:</b> see combat. <b>Archive:</b> reveal card(s) and put them on the bottom of the deck. <b>Scrap:</b> deactivate/destroy this card as a cost or trigger. <b>Wearables (Costumes):</b> attach to a host and add their JP and keywords. <b>Stacks &amp; Agony:</b> absorbed cards attach under the host and add +1 JP each. <b>Bizarre:</b> discard cards for JP/Power bonuses. <b>Persistent:</b> stays in the Customizations zone.</div>
    <div class="rules-box"><h3>Counters &amp; Timing</h3>
      <b>Virus</b> and <b>Light</b> counters are shown as badges on cards and fire "Upon Virus" / "Upon Light" triggers when added. <b>Music Box</b> counters power Puppet cards. <b>OPT</b> (Once Per Turn) abilities are optional and tracked <b>per card copy</b>. Start/End triggers are mandatory and auto-resolve. <b>Anti-recursion guard:</b> each turn tracks card provenance — self-salvage or same-copy retrieval loops are blocked and logged.</div>
    <div class="rules-box"><h3>Controls</h3>
      <b>Click-to-select → click-to-target:</b> tap a hand card to select it (the inspector opens on the left / above your hand), then tap a highlighted lane or zone. Tap a ready card → <i>Declare Attack</i> → tap a highlighted opponent lane. Drag-and-drop from hand also works on desktop. Tap any card to inspect it; tap empty tabletop or press <b>Esc</b> to close. Use the <b>☰</b> corner menu for Undo (<b>U</b>), Main Menu (<b>M</b> opens the match menu), Audio and Concede. The <b>Chat</b> tab at bottom-right shows the timestamped action log. The main menu hosts New Match, Deck Editor, Preset Decks, Cards, Rules and Settings.</div>
    <div class="rules-box"><h3>Card Text Fidelity</h3>
      This simulator auto-resolves the common effect patterns (draw, power, heal, damage, JP counters, named counters, tap/ready, destroy, discard, mill, archive, tokens, salvage). Unusual or conditional clauses are logged as <code>[Manual]</code> and can be applied with the <b>⚙ Resolve</b> / manual adjudication buttons so every real card remains playable. Data and art mirror the official FCG V3 card gallery.</div>
  </div>`;
  showModal(modalShell('RULES QUICK-REFERENCE', body, '<button class="btn primary" type="button" data-modal-close="1">Got it</button>', { noClose: true }), 'rules', 'wide');
}

/* ---------------- New Match ---------------- */
function deckOptionsHtml(lib, selectedId) {
  return lib.map(d => `<option value="${esc(d.id)}" ${d.id === selectedId ? 'selected' : ''}>${esc(d.name)} (${d.tag || 'Deck'})</option>`).join('');
}

function openNewMatchModal(p1DeckId, draft) {
  const lib = deckLibrary();
  const d = draft || {};
  const fmt = d.format || settings.format || 'standard';
  const p1Id = p1DeckId || d.p1DeckId || settings.p1DeckId;
  const p2Id = d.p2DeckId || settings.p2DeckId;
  const mode = d.mode || settings.mode || 'ai';
  const p1Name = d.p1Name != null ? d.p1Name : settings.p1Name;
  const p2Name = d.p2Name != null ? d.p2Name : settings.p2Name;
  const html = modalShell('NEW MATCH', `
    <div class="form-grid">
      <label class="form-row">Player 1 Name<input type="text" id="nm-p1" maxlength="22" value="${esc(p1Name)}"></label>
      <label class="form-row">Player 2 Name<input type="text" id="nm-p2" maxlength="22" value="${esc(p2Name)}"></label>
      <label class="form-row">Opponent<select id="nm-mode">
        <option value="ai" ${mode === 'ai' ? 'selected' : ''}>AI Opponent</option>
        <option value="hotseat" ${mode === 'hotseat' ? 'selected' : ''}>Hotseat (play both sides)</option>
      </select></label>
      <label class="form-row">Format<select id="nm-format">
        <option value="standard" ${fmt === 'standard' ? 'selected' : ''}>Standard — 40–50 cards</option>
        <option value="limited" ${fmt === 'limited' ? 'selected' : ''}>Limited Credits — 30–50 cards, ≤55 credits</option>
      </select></label>
      <label class="form-row">Player 1 Deck<select id="nm-p1deck">${deckOptionsHtml(lib, p1Id)}</select></label>
      <label class="form-row">Player 2 Deck<select id="nm-p2deck">${deckOptionsHtml(lib, p2Id)}</select></label>
    </div>
    <div id="nm-summary"></div>
    <p style="font-size:11px;color:var(--paper-dim);margin-top:8px">Deck rules: 40–50 cards in Standard (30–50 in Limited Credits, ≤55 total rarity credits; ☆=1 ☆☆=2 ☆☆☆=3 ☆☆☆☆=4), max 3 copies per card name. Each player draws 5 cards and gets one optional mulligan.</p>`,
    `<button class="btn" type="button" data-modal-close="1">Cancel</button>
     <button class="btn teal" type="button" id="nm-editor">Deck Editor</button>
     <button class="btn primary" type="button" id="nm-start">Start Match</button>`, { noClose: true });
  showModal(html, 'newmatch', 'medium');

  const elP1 = $('nm-p1'), elP2 = $('nm-p2'), elMode = $('nm-mode'), elFmt = $('nm-format'), elD1 = $('nm-p1deck'), elD2 = $('nm-p2deck'), sum = $('nm-summary');

  function updateSummary() {
    const f = elFmt.value;
    const blocks = [[elD1.value, 'P1'], [elD2.value, 'P2']].map(([id, tag]) => {
      const deck = deckById(id);
      if (!deck) return '';
      const v = E.validateDeck(deck.deck, f);
      const li = E.validateDeck(deck.deck, 'limited');
      const ok = v.valid;
      return `<div class="insp-section" style="margin-top:6px;background:${ok ? '#DCE8D2' : '#F0D3CF'}">
        <div style="font-size:11px;font-weight:bold;color:#1F1D1B">${tag} · ${esc(deck.name)} — ${v.count} cards · ${v.credits} credits · ${f === 'limited' ? `Limited (${li.credits}/55)` : 'Standard'} — <span style="color:${ok ? '#2E6B4F' : '#9E3A34'}">${ok ? '✓ LEGAL' : '✗ ILLEGAL'}</span></div>
        ${v.errors.length ? `<div style="font-size:10px;color:#9E3A34;font-weight:bold;margin-top:2px">${v.errors.map(esc).join('<br>')}</div>` : ''}
      </div>`;
    }).join('');
    sum.innerHTML = blocks;
  }
  updateSummary();

  elFmt.addEventListener('change', () => {
    settings.format = elFmt.value;
    saveSettings();
    syncToolbar();
    updateSummary();
  });
  elMode.addEventListener('change', () => {
    if (elMode.value === 'hotseat' && elP2.value === 'AI Opponent') elP2.value = 'Player 2';
    if (elMode.value === 'ai' && elP2.value === 'Player 2') elP2.value = 'AI Opponent';
  });
  elD1.addEventListener('change', updateSummary);
  elD2.addEventListener('change', updateSummary);
  $('nm-editor').addEventListener('click', () => openDeckEditor());
  $('nm-start').addEventListener('click', () => {
    const format = elFmt.value;
    const m = elMode.value;
    const d1 = deckById(elD1.value);
    const d2 = deckById(elD2.value);
    if (!d1 || !d2) { toast('Choose decks for both players.'); SFX.error(); return; }
    const v1 = E.validateDeck(d1.deck, format);
    const v2 = E.validateDeck(d2.deck, format);
    if (!v1.valid || !v2.valid) {
      const msg = [];
      if (!v1.valid) msg.push(`P1 (${d1.name}): ${v1.errors[0]}`);
      if (!v2.valid) msg.push(`P2 (${d2.name}): ${v2.errors[0]}`);
      toast(msg.join(' · '), 2800);
      SFX.error();
      return;
    }
    const p1NameVal = elP1.value.trim().slice(0, 22) || 'Player 1';
    const p2NameVal = elP2.value.trim().slice(0, 22) || (m === 'ai' ? 'AI Opponent' : 'Player 2');
    settings.format = format;
    settings.mode = m;
    settings.p1Name = p1NameVal;
    settings.p2Name = p2NameVal;
    settings.p1DeckId = d1.id;
    settings.p2DeckId = d2.id;
    saveSettings();
    SFX.beep();
    startNewMatch({
      p1Name: p1NameVal, p2Name: p2NameVal, mode: m, format,
      p1Deck: d1.deck.slice(), p2Deck: d2.deck.slice(),
    });
  });
}

/* ---------------- Settings ---------------- */
function openSettingsModal() {
  const fmt = state ? state.format : settings.format;
  const fmtTxt = fmt === 'limited' ? 'Format: Limited' : 'Format: Standard';
  const audioTxt = SFX.muted ? 'Audio: Off' : 'Audio: On';
  const swActive = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  const body = `<div class="settings-list">
    <div class="settings-row">
      <div><div class="sr-title">Audio</div><div class="sr-desc">Procedural sound effects for plays, fights, turns and triggers. Stored on this device.</div></div>
      <button class="btn" type="button" id="settings-audio">${audioTxt}</button>
    </div>
    <div class="settings-row">
      <div><div class="sr-title">Deck Format</div><div class="sr-desc">Standard: 40–50 cards. Limited Credits: 30–50 cards and at most 55 rarity credits.</div></div>
      <button class="btn" type="button" id="settings-format">${fmtTxt}</button>
    </div>
    <div class="settings-row">
      <div><div class="sr-title">Offline App</div><div class="sr-desc">${swActive ? 'Offline cache is active. The app shell and viewed card art work without a connection.' : 'The offline cache activates automatically when served over http(s) and reloaded once.'}</div></div>
      <span class="pill ${swActive ? 'teal' : ''}">${swActive ? 'ACTIVE' : 'PENDING'}</span>
    </div>
    <div class="settings-row">
      <div><div class="sr-title">Saved Data</div><div class="sr-desc">Settings, custom decks and the current match are stored locally in this browser. No account or network is required.</div></div>
    </div>
  </div>`;
  showModal(modalShell('SETTINGS', body, '<button class="btn primary" type="button" data-modal-close="1">Done</button>', { noClose: true }), 'settings', 'medium');
  const audio = $('settings-audio');
  if (audio) audio.addEventListener('click', () => { SFX.toggle(); renderMenu(); });
  const format = $('settings-format');
  if (format) format.addEventListener('click', () => { toggleFormat(); renderMenu(); });
}

/* ---------------- About / Version ---------------- */
function openAboutModal() {
  const body = `<img class="about-logo" src="assets/brand/icon.svg" alt="FCG V3 bear logo">
    <h3 style="margin-top:0">FCG V3 — Fredbear's Card Gallery</h3>
    <p>A fan-made, fully offline tabletop simulator for the Fredbear's Card Gallery V3 card game. The rules engine, card database and mirrored gallery art are bundled into a single self-contained app that runs identically on desktop and mobile.</p>
    <p><b>Credits:</b> Card data and artwork belong to their respective creators and the official FCG V3 card gallery. This simulator is an unofficial fan project and is not affiliated with or endorsed by the rights holders.</p>
    <p><b>Fonts:</b> Embedded offline under the SIL Open Font License 1.1: <b>Anton</b> (Copyright 2020 The Anton Project Authors) and <b>IBM Plex Mono</b> (Copyright © 2017 IBM Corp., Reserved Font Name "Plex"). Full license texts ship in <code>assets/fonts/OFL-Anton.txt</code> and <code>assets/fonts/OFL-IBMPlexMono.txt</code>.</p>
    <p><b>App icon:</b> Original vector bear silhouette on a sunset-orange field, drawn for this project.</p>`;
  showModal(modalShell('ABOUT', body, '<button class="btn primary" type="button" data-modal-close="1">Close</button>', { noClose: true }), 'about', 'medium');
}

function openVersionModal() {
  const swActive = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  const body = `<div class="insp-stats">
      <div>Title: <b>FCG V3</b></div>
      <div>Version: <b>${esc(APP_VERSION)}</b></div>
      <div>Release: <b>1.0 "Fredbear's Card Gallery"</b></div>
      <div>Cards bundled: <b>${(window.FCGCards || []).length}</b></div>
      <div>Offline cache: <b>${swActive ? 'Active' : 'Pending reload'}</b></div>
      <div>Build: <b>Single-file HTML</b></div>
    </div>
    <h3>Bundled Assets</h3>
    <ul>
      <li>Local card art for every card (including 8 original placeholder illustrations for dead upstream links).</li>
      <li>Embedded OFL fonts: Anton (display) and IBM Plex Mono (400/600).</li>
      <li>Installable PWA manifest and offline service worker.</li>
    </ul>
    <h3>Font Licenses</h3>
    <p style="font-size:11px;color:var(--paper-dim)">Anton and IBM Plex Mono are licensed under the SIL Open Font License, Version 1.1. The fonts are embedded as base64 WOFF2 so the interface renders identically offline on Android, iOS, Windows and Linux. License texts are included in the <code>assets/fonts/</code> folder.</p>`;
  showModal(modalShell('VERSION', body, '<button class="btn primary" type="button" data-modal-close="1">Close</button>', { noClose: true }), 'version', 'medium');
}
