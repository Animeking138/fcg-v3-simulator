/* ==========================================================================
   FCG V3 — INTERACTIONS: select/target, drag-drop, AI loop, match lifecycle
   ========================================================================== */
let settings = {
  format: 'standard', mode: 'ai',
  p1Name: 'Player 1', p2Name: 'AI Opponent',
  p1DeckId: 'preset:band', p2DeckId: 'preset:withered',
};
let lastConfig = null;

function saveSettings() { STORAGE.set('fcg_settings_v1', settings); }

/* ---------------- Deck library (presets + saved custom decks) ---------------- */
function customDecks() { return STORAGE.get('fcg_custom_decks_v1', []); }
function saveCustomDecks(list) { STORAGE.set('fcg_custom_decks_v1', list); }

function saveCustomDeck(name, deck) {
  const list = customDecks();
  const clean = String(name || '').trim().slice(0, 44) || 'Custom Deck';
  let entry = list.find(d => d.name.toLowerCase() === clean.toLowerCase());
  if (entry) { entry.deck = deck.slice(); entry.updated = Date.now(); }
  else {
    entry = { id: 'custom:' + Date.now().toString(36) + Math.floor(Math.random() * 1000), name: clean, deck: deck.slice(), updated: Date.now() };
    list.push(entry);
  }
  saveCustomDecks(list);
  return entry;
}

function deckLibrary() {
  const list = (window.FCG_PRESETS || []).map(p => ({
    id: 'preset:' + p.id, name: p.name, deck: p.deck, tag: p.tag, desc: p.desc, builtin: true,
  }));
  for (const d of customDecks()) {
    list.push({ id: d.id, name: d.name, deck: d.deck, tag: 'Custom', desc: 'Saved custom deck.', builtin: false });
  }
  return list;
}

function deckById(id) {
  const lib = deckLibrary();
  return lib.find(d => d.id === id) || lib[0] || null;
}

/* ---------------- Match persistence ---------------- */
function saveMatch() {
  if (!state) return;
  try { STORAGE.set('fcg_match_v1', state); } catch (e) { /* quota */ }
}

function loadSavedMatch() {
  const s = STORAGE.get('fcg_match_v1', null);
  if (!s || !Array.isArray(s.players) || s.players.length !== 2) return null;
  if (!s.players[0].slots || !Array.isArray(s.players[0].hand) || !Array.isArray(s.players[0].deck)) return null;
  if (!s.log) s.log = [];
  if (typeof s.logSeq !== 'number') s.logSeq = maxLogN(s) + 1;
  return s;
}

/* ---------------- Match lifecycle ---------------- */
function startNewMatch(opts) {
  aiToken++; aiRunning = false;
  undoStack = [];
  ui.sel = null; ui.inspect = null;
  ui.chatOpen = false; ui.chatUnread = 0;
  ui.ingameMenuOpen = false;
  ui.historyPushed = false;
  lastLogN = 0;
  lastConfig = {
    p1Name: opts.p1Name, p2Name: opts.p2Name, mode: opts.mode, format: opts.format,
    p1Deck: opts.p1Deck.slice(), p2Deck: opts.p2Deck.slice(),
  };
  state = E.createMatch(opts);
  ui.gameOverFor = null;
  ui.chatSeenN = maxLogN(state);
  ui.lastGauge = state.gauge;
  ui.lastHealth = state.health;
  closeModal(true);
  showScreen('match');
  renderAll();
  saveMatch();
  maybeRunAI();
}

function continueMatch() {
  if (!state) state = loadSavedMatch();
  if (!state) { toast('No saved match to continue.'); SFX.error(); renderMenu(); return; }
  ui.sel = null; ui.inspect = null;
  ui.chatOpen = false; ui.ingameMenuOpen = false;
  ui.gameOverFor = null;
  lastLogN = maxLogN(state);
  ui.chatSeenN = maxLogN(state);
  closeModal(true);
  SFX.click();
  showScreen('match');
  renderAll();
  maybeRunAI();
}

function goToMenu() {
  aiToken++; aiRunning = false;
  ui.sel = null; ui.inspect = null;
  ui.chatOpen = false; ui.ingameMenuOpen = false;
  closeModal(true);
  if (state) saveMatch();
  SFX.click();
  showScreen('menu');
  renderMenu();
}

function rematch() {
  if (!lastConfig) {
    const p1 = deckById(settings.p1DeckId), p2 = deckById(settings.p2DeckId);
    if (!state || !p1 || !p2) { openNewMatchModal(); return; }
    lastConfig = {
      p1Name: state.players[0].name, p2Name: state.players[1].name,
      mode: state.mode, format: state.format,
      p1Deck: p1.deck.slice(), p2Deck: p2.deck.slice(),
    };
  }
  startNewMatch({
    p1Name: lastConfig.p1Name, p2Name: lastConfig.p2Name, mode: lastConfig.mode, format: lastConfig.format,
    p1Deck: lastConfig.p1Deck, p2Deck: lastConfig.p2Deck,
  });
}

function toggleFormat() {
  const cur = state ? state.format : settings.format;
  const next = cur === 'limited' ? 'standard' : 'limited';
  settings.format = next;
  saveSettings();
  if (state) state.format = next;
  if (ui.editor) ui.editor.format = next;
  toast(next === 'limited' ? 'Limited Credits: 30–50 cards · max 55 credits' : 'Standard: 40–50 cards · max 3 copies per name');
  SFX.beep();
  if (state) saveMatch();
  if (['newmatch', 'editor', 'settings'].includes(ui.modal)) refreshOpenModal();
  else if (ui.screen === 'match' && state) renderAll();
  else renderMenu();
  syncToolbar();
}

/* ---------------- Post-action pipeline ---------------- */
function afterAction() {
  renderAll();
  saveMatch();
  maybeRunAI();
}

/* ---------------- Selection & playing ---------------- */
function selectHandCard(index) {
  if (!state) return;
  const viewer = handViewer();
  const pl = state.players[viewer];
  if (!pl) return;
  const cid = pl.hand[index];
  if (cid == null) return;
  const card = E.getCard(cid);
  if (!card) return;

  // Tapping an already-selected card deselects it and closes the inspector.
  if (ui.sel && ui.sel.type === 'hand' && ui.sel.index === index && state.active === viewer) {
    ui.sel = null;
    ui.inspect = null;
    SFX.click();
    renderAll();
    return;
  }

  const canAct = state.phase === 'playing' && isHumanTurn() && state.active === viewer;
  if (!canAct) {
    ui.sel = null;
    ui.inspect = { cardId: cid, handIndex: index };
    SFX.click();
    renderAll();
    return;
  }

  if (card.power == null) {
    ui.sel = null;
    ui.inspect = { cardId: cid, handIndex: index };
    SFX.error();
    renderAll();
    toast('This card cannot be played normally — it is played by card effects.');
    return;
  }
  ui.sel = { type: 'hand', index, cardId: cid };
  ui.inspect = { cardId: cid, handIndex: index };
  SFX.softBeep();
  renderAll();
}

function tryPlayFromHand(index, zone, targetUid) {
  if (!state || !isHumanTurn()) { toast('Not your turn'); SFX.error(); return false; }
  const pl = state.players[state.active];
  const cid = pl.hand[index];
  const card = E.getCard(cid);
  if (!card) return false;
  if (card.power == null) { toast('This card cannot be played normally.'); SFX.error(); return false; }
  const allowed = E.allowedZones(card);
  if (allowed.includes('attach')) zone = 'attach';
  pushUndo();
  const res = E.playCard(state, state.active, index, zone, { targetUid });
  if (!res.ok) {
    undoStack.pop();
    toast(res.error || 'Cannot play there.');
    SFX.error();
    return false;
  }
  ui.sel = null;
  ui.inspect = { cardId: res.inst.cardId, uid: res.inst.uid };
  afterAction();
  return true;
}

function toggleAttackMode(uid) {
  if (!state || !isHumanTurn()) return;
  const inst = E.findInstByUid(state, uid);
  if (!inst) return;
  if (ui.sel && ui.sel.type === 'attacker' && ui.sel.uid === uid) {
    ui.sel = null;
    SFX.click();
    renderAll();
    return;
  }
  if (!E.canAttack(state, inst)) { toast('This card cannot attack right now.'); SFX.error(); return; }
  ui.sel = { type: 'attacker', uid };
  ui.inspect = { cardId: inst.cardId, uid };
  SFX.softBeep();
  renderAll();
}

function doAttack(lane, targetUid) {
  if (!state || !isHumanTurn() || !ui.sel || ui.sel.type !== 'attacker') return;
  const uid = ui.sel.uid;
  pushUndo();
  const res = E.resolveAttack(state, uid, lane, targetUid ? { targetUid } : {});
  if (!res.ok) { undoStack.pop(); toast(res.error || 'Attack failed'); SFX.error(); return; }
  ui.sel = null;
  const inst = E.findInstByUid(state, uid);
  ui.inspect = inst ? { cardId: inst.cardId, uid: inst.uid } : null;
  afterAction();
}

function attemptAbility(uid, clauseIdx, targetUid) {
  if (!state || !isHumanTurn()) return;
  const inst = E.findInstByUid(state, uid);
  if (!inst) return;
  pushUndo();
  const res = E.activateAbility(state, state.active, uid, clauseIdx, targetUid ? { targetUid } : {});
  if (!res.ok) {
    undoStack.pop();
    toast(res.error || 'Cannot use that ability.');
    SFX.error();
    return;
  }
  ui.sel = null;
  afterAction();
}

function onEndTurn() {
  if (!state || !isHumanTurn()) return;
  pushUndo();
  ui.sel = null;
  E.endTurn(state, false);
  afterAction();
}

function concedeMatch() {
  if (!state || state.phase === 'gameover' || state.winner !== null) return;
  const p = state.mode === 'hotseat' ? state.active : 0;
  pushUndo();
  const res = E.concede(state, p);
  if (!res.ok) { undoStack.pop(); toast(res.error || 'Cannot concede.'); SFX.error(); return; }
  ui.sel = null;
  ui.inspect = null;
  ui.ingameMenuOpen = false;
  SFX.buzz();
  afterAction();
}

/* ---------------- Board click handling ---------------- */
function handleInstClick(inst, zoneEl) {
  if (ui.sel && ui.sel.type === 'abilityTarget') {
    if (ui.sel.validUids.includes(inst.uid)) {
      attemptAbility(ui.sel.sourceUid, ui.sel.clauseIdx, inst.uid);
    } else {
      ui.sel = null;
      ui.inspect = { cardId: inst.cardId, uid: inst.uid };
      toast('Invalid target — cancelled.');
      renderAll();
    }
    return;
  }
  if (ui.sel && ui.sel.type === 'attacker') {
    if (ui.sel.uid === inst.uid) { toggleAttackMode(inst.uid); return; }
    if (inst.owner !== state.active) {
      const attacker = E.findInstByUid(state, ui.sel.uid);
      const info = attacker ? attackTargetFor(attacker, inst.owner, inst.zone, inst) : null;
      if (info) { doAttack(info.sourceLane, info.targetUid); return; }
    }
    ui.sel = null;
    ui.inspect = { cardId: inst.cardId, uid: inst.uid };
    renderAll();
    return;
  }
  if (ui.sel && ui.sel.type === 'hand') {
    const card = E.getCard(ui.sel.cardId);
    const allowed = E.allowedZones(card);
    if (allowed.includes('attach')) {
      if (handAttachAllowed(inst, card)) {
        tryPlayFromHand(ui.sel.index, 'attach', inst.uid);
        return;
      }
      const isAug = E.analyzeCard(card).keywords.augment;
      toast(isAug ? 'Choose a qualifying host card for this Augment.' : 'Choose one of your own characters to wear this Costume.');
      SFX.error();
      return;
    }
    if (zoneEl && inst.owner === state.active) {
      const zone = inst.zone;
      if (allowed.includes(zone)) {
        toast(`${E.ZONE_LABEL[zone]} is occupied.`);
        SFX.error();
        return;
      }
    }
    // Clicking any card while holding a play selection inspects it and cancels selection
    ui.sel = null;
    ui.inspect = { cardId: inst.cardId, uid: inst.uid };
    renderAll();
    return;
  }
  // Toggle inspection off when clicking the same card again.
  if (ui.inspect && ui.inspect.uid === inst.uid) {
    ui.inspect = null;
    SFX.click();
    renderAll();
    return;
  }
  ui.inspect = { cardId: inst.cardId, uid: inst.uid };
  SFX.click();
  renderAll();
}

function handleZoneClick(p, zone) {
  if (!state) return;
  if (ui.sel && ui.sel.type === 'attacker') {
    if (p !== state.active) {
      const attacker = E.findInstByUid(state, ui.sel.uid);
      const info = attacker ? attackTargetFor(attacker, p, zone, null) : null;
      if (info) { doAttack(info.sourceLane, null); return; }
    }
    ui.sel = null;
    renderAll();
    return;
  }
  if (ui.sel && ui.sel.type === 'abilityTarget') {
    ui.sel = null;
    toast('Target selection cancelled.');
    renderAll();
    return;
  }
  if (ui.sel && ui.sel.type === 'hand') {
    const owner = state.active;
    if (p !== owner) { toast("That's your opponent's zone."); SFX.error(); return; }
    const card = E.getCard(ui.sel.cardId);
    const allowed = E.allowedZones(card);
    if (allowed.includes('attach')) {
      const isAug = E.analyzeCard(card).keywords.augment;
      toast(isAug ? 'Choose a qualifying host card for this Augment.' : 'Choose one of your own characters on the map to wear this Costume.');
      SFX.error();
      return;
    }
    if (!allowed.includes(zone)) {
      toast(`${card.name} cannot be played to ${E.ZONE_LABEL[zone]}.`);
      SFX.error();
      return;
    }
    tryPlayFromHand(ui.sel.index, zone, null);
    return;
  }
  // Empty-board click closes the inspector / deselects.
  if (ui.inspect || ui.sel) {
    ui.sel = null;
    ui.inspect = null;
    renderAll();
  }
}

function onBoardClick(e) {
  if (!state) return;
  const endBtn = e.target.closest('#end-turn-btn');
  if (endBtn) { onEndTurn(); return; }
  const pileEl = e.target.closest('.pile-btn');
  if (pileEl) { openPileModal(parseInt(pileEl.getAttribute('data-owner'), 10), pileEl.getAttribute('data-pile')); return; }
  const cardEl = e.target.closest('.mini-card');
  const zoneEl = e.target.closest('[data-zone][data-owner]');
  if (cardEl && cardEl.dataset.uid) {
    const inst = E.findInstByUid(state, cardEl.dataset.uid);
    if (inst) { handleInstClick(inst, zoneEl); return; }
  }
  if (zoneEl) {
    handleZoneClick(parseInt(zoneEl.getAttribute('data-owner'), 10), zoneEl.getAttribute('data-zone'));
    return;
  }
  // Empty tabletop click: deselect and close inspector.
  if (ui.sel || ui.inspect) {
    ui.sel = null;
    ui.inspect = null;
    renderAll();
  }
}

function onHandClick(e) {
  if (!state) return;
  const el = e.target.closest('.hand-card');
  if (!el) return;
  const idx = parseInt(el.getAttribute('data-hand-index'), 10);
  selectHandCard(idx);
}

/* ---------------- Drag & drop (optional, pointer enhancement) ---------------- */
function clearDropHints() {
  document.querySelectorAll('.dragover').forEach(el => el.classList.remove('dragover'));
}

function onDragStart(e) {
  const el = e.target.closest && e.target.closest('.hand-card');
  if (!el || el.classList.contains('disabled')) { e.preventDefault(); return; }
  const idx = parseInt(el.getAttribute('data-hand-index'), 10);
  ui.drag = { index: idx };
  el.classList.add('dragging');
  try { e.dataTransfer.setData('text/plain', String(idx)); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* ignore */ }
}

function onDragEnd(e) {
  const el = e.target.closest && e.target.closest('.hand-card');
  if (el) el.classList.remove('dragging');
  ui.drag = null;
  clearDropHints();
}

function dropTargetInfo(e) {
  const zoneEl = e.target.closest && e.target.closest('[data-zone][data-owner]');
  if (!zoneEl) return null;
  const p = parseInt(zoneEl.getAttribute('data-owner'), 10);
  const zone = zoneEl.getAttribute('data-zone');
  const cardEl = e.target.closest('.mini-card');
  const uid = cardEl && cardEl.dataset.uid ? cardEl.dataset.uid : null;
  return { p, zone, uid, zoneEl };
}

function onDragOver(e) {
  if (!state || !isHumanTurn() || !ui.drag) return;
  const info = dropTargetInfo(e);
  clearDropHints();
  if (!info) return;
  const card = E.getCard(state.players[state.active].hand[ui.drag.index]);
  if (!card) return;
  const allowed = E.allowedZones(card);
  const isAttach = allowed.includes('attach');
  if (!isAttach && info.p !== state.active) return;
  let ok = false;
  if (isAttach) {
    if (info.uid) {
      const host = E.findInstByUid(state, info.uid);
      ok = !!(host && handAttachAllowed(host, card));
    }
  } else if (info.uid && info.zone !== 'offMap' && info.zone !== 'persistent') ok = false;
  else ok = allowed.includes(info.zone);
  if (ok) {
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
    info.zoneEl.classList.add('dragover');
  }
}

function onDrop(e) {
  if (!state || !isHumanTurn() || !ui.drag) return;
  const info = dropTargetInfo(e);
  clearDropHints();
  const idx = ui.drag.index;
  ui.drag = null;
  if (!info) return;
  const card = E.getCard(state.players[state.active].hand[idx]);
  if (!card) return;
  const allowed = E.allowedZones(card);
  if (allowed.includes('attach')) {
    const isAug = E.analyzeCard(card).keywords.augment;
    if (info.p !== state.active && !isAug) return;
    e.preventDefault();
    if (info.uid) {
      const host = E.findInstByUid(state, info.uid);
      if (host && handAttachAllowed(host, card)) tryPlayFromHand(idx, 'attach', host.uid);
      else toast(isAug ? 'Augments must be dropped onto a qualifying host card.' : 'Costumes must be dropped onto one of your characters.');
    } else toast(isAug ? 'Drop the Augment onto a qualifying host card.' : 'Drop the Costume onto one of your characters.');
    return;
  }
  if (info.p !== state.active) return;
  e.preventDefault();
  if (info.uid && info.zone !== 'offMap' && info.zone !== 'persistent') { toast(`${E.ZONE_LABEL[info.zone]} is occupied.`); SFX.error(); return; }
  tryPlayFromHand(idx, info.zone, null);
}

/* ---------------- AI loop ---------------- */
function maybeRunAI() {
  if (!state || state.phase !== 'playing' || state.winner !== null) return;
  const pl = state.players[state.active];
  if (!pl || !pl.isAI) return;
  if (aiRunning) return;
  aiRunning = true;
  const token = ++aiToken;
  const tick = () => {
    if (token !== aiToken) return;
    if (!state || state.phase !== 'playing' || state.winner !== null || !state.players[state.active].isAI) {
      aiRunning = false; renderAll(); return;
    }
    let r;
    try { r = E.aiStep(state); }
    catch (err) { console.error('AI error', err); r = { done: true, action: 'error' }; }
    if (r.done) {
      aiRunning = false;
      if (state.phase === 'playing' && state.players[state.active].isAI) E.endTurn(state, false);
      renderAll();
      saveMatch();
      return;
    }
    renderAll();
    saveMatch();
    if (state.phase === 'playing' && state.winner === null && state.players[state.active].isAI) {
      setTimeout(tick, 700);
    } else {
      aiRunning = false;
      renderAll();
      saveMatch();
    }
  };
  setTimeout(tick, 560);
}
