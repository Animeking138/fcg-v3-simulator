/* ==========================================================================
   FCG V3 — BOOTSTRAP, SCREEN SWITCHING, HISTORY LAYERS & GLOBAL EVENTS
   ========================================================================== */
function showScreen(screen) {
  ui.screen = screen === 'match' ? 'match' : 'menu';
  const menu = $('menu-screen');
  const match = $('match-screen');
  if (menu) menu.classList.toggle('hidden', ui.screen !== 'menu');
  if (match) match.classList.toggle('hidden', ui.screen !== 'match');
  const pop = $('menu-gear-pop');
  if (pop && ui.screen !== 'menu') pop.classList.add('hidden');
  if (ui.screen === 'menu') renderMenu();
  if (typeof syncHistoryForLayers === 'function') syncHistoryForLayers();
}

function anyLayerOpen() {
  return !!(ui.modal || ui.chatOpen || ui.ingameMenuOpen || ui.inspect || ui.sel);
}

function syncHistoryForLayers() {
  if (!window.history || typeof history.pushState !== 'function') return;
  const open = anyLayerOpen();
  if (open && !ui.historyPushed) {
    try { history.pushState({ fcgLayer: 1 }, ''); ui.historyPushed = true; } catch (e) { /* ignore */ }
  } else if (!open && ui.historyPushed) {
    ui.historyPushed = false;
    try { history.back(); } catch (e) { /* ignore */ }
  }
}

function closeTopLayer() {
  if (ui.modal) {
    if (ui.modal === 'mulligan') return false;
    closeModal(true);
    return true;
  }
  if (ui.chatOpen) {
    ui.chatOpen = false;
    SFX.click();
    renderChat();
    syncHistoryForLayers();
    return true;
  }
  if (ui.ingameMenuOpen) {
    ui.ingameMenuOpen = false;
    SFX.click();
    syncToolbar();
    syncHistoryForLayers();
    return true;
  }
  if (ui.sel || ui.inspect) {
    ui.sel = null;
    ui.inspect = null;
    SFX.click();
    renderAll();
    return true;
  }
  const pop = $('menu-gear-pop');
  if (pop && !pop.classList.contains('hidden')) {
    pop.classList.add('hidden');
    return true;
  }
  return false;
}

function toggleIngameMenu(open) {
  if (!state || ui.screen !== 'match') return;
  ui.ingameMenuOpen = typeof open === 'boolean' ? open : !ui.ingameMenuOpen;
  if (ui.ingameMenuOpen) {
    ui.chatOpen = false;
    renderChat();
  }
  SFX.click();
  syncToolbar();
  syncHistoryForLayers();
}

function toggleChat(open) {
  if (!state) return;
  ui.chatOpen = typeof open === 'boolean' ? open : !ui.chatOpen;
  if (ui.chatOpen) {
    ui.ingameMenuOpen = false;
    syncToolbar();
    ui.chatSeenN = maxLogN(state);
  }
  SFX.click();
  renderChat();
  syncHistoryForLayers();
}

function onMenuAction(action) {
  switch (action) {
    case 'continue': continueMatch(); break;
    case 'new': openNewMatchModal(); break;
    case 'editor': openDeckEditor(); break;
    case 'presets': openPresetsModal(); break;
    case 'cards': openCardsBrowser({ reset: true }); break;
    case 'rules': openRulesModal(); break;
    case 'settings': openSettingsModal(); break;
    default: break;
  }
}

function bindEvents() {
  const about = $('menu-about');
  if (about) about.addEventListener('click', () => { SFX.click(); openAboutModal(); });
  const version = $('menu-version');
  if (version) version.addEventListener('click', () => { SFX.click(); openVersionModal(); });
  const menuList = $('menu-list');
  if (menuList) menuList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu-action]');
    if (!b) return;
    SFX.click();
    onMenuAction(b.getAttribute('data-menu-action'));
  });
  const gear = $('menu-gear');
  if (gear) gear.addEventListener('click', () => {
    const pop = $('menu-gear-pop');
    if (!pop) return;
    pop.classList.toggle('hidden');
    SFX.click();
  });
  const menuAudio = $('menu-audio-toggle');
  if (menuAudio) menuAudio.addEventListener('click', () => { SFX.toggle(); });
  const menuFormat = $('menu-format-toggle');
  if (menuFormat) menuFormat.addEventListener('click', () => { toggleFormat(); });

  const imb = $('ingame-menu-btn');
  if (imb) imb.addEventListener('click', () => { toggleIngameMenu(); });
  const igUndo = $('ingame-undo');
  if (igUndo) igUndo.addEventListener('click', () => { toggleIngameMenu(false); undoLast(); });
  const igHome = $('ingame-home');
  if (igHome) igHome.addEventListener('click', () => { toggleIngameMenu(false); goToMenu(); });
  const igAudio = $('ingame-audio');
  if (igAudio) igAudio.addEventListener('click', () => { SFX.toggle(); });
  const igConcede = $('ingame-concede');
  if (igConcede) igConcede.addEventListener('click', () => { toggleIngameMenu(false); openConcedeModal(); });

  const chatTab = $('chat-tab');
  if (chatTab) chatTab.addEventListener('click', () => { toggleChat(); });
  const chatClose = $('chat-close');
  if (chatClose) chatClose.addEventListener('click', () => { toggleChat(false); });

  $('board').addEventListener('click', onBoardClick);
  $('hand-cards').addEventListener('click', onHandClick);
  $('hand-cards').addEventListener('dragstart', onDragStart);
  $('hand-cards').addEventListener('dragend', onDragEnd);
  $('board').addEventListener('dragover', onDragOver);
  $('board').addEventListener('drop', onDrop);
  $('board').addEventListener('dragleave', (e) => {
    const to = e.relatedTarget;
    if (!to || !to.closest || !to.closest('[data-zone]')) clearDropHints();
  });

  $('modal-root').addEventListener('click', (e) => {
    const c = e.target.closest('[data-modal-close]');
    if (c) { SFX.click(); closeModal(true); }
  });

  // Soft relay click for buttons (modal/inspector buttons trigger their own SFX)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.btn');
    if (!b || b.disabled) return;
    if (b.closest('#modal-root') || b.closest('#inspector') || b.closest('#chat-panel')) return;
    SFX.click();
  });

  // Close transient popovers when clicking outside of them.
  document.addEventListener('click', (e) => {
    if (ui.ingameMenuOpen && !e.target.closest('#ingame-menu') && !e.target.closest('#ingame-menu-btn')) {
      ui.ingameMenuOpen = false;
      syncToolbar();
      syncHistoryForLayers();
    }
    const pop = $('menu-gear-pop');
    if (pop && !pop.classList.contains('hidden') && !e.target.closest('#menu-gear') && !e.target.closest('#menu-gear-pop')) {
      pop.classList.add('hidden');
    }
  });

  // Keyboard shortcuts: Esc = close top layer / deselect, U = undo, M = match menu
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || !!(e.target && e.target.isContentEditable);
    if (e.key === 'Escape') {
      if (closeTopLayer()) e.preventDefault();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'u' || e.key === 'U') && ui.screen === 'match' && !ui.modal) {
      undoLast();
    } else if ((e.key === 'm' || e.key === 'M') && ui.screen === 'match' && !ui.modal) {
      toggleIngameMenu();
    }
  });

  // Android Back / browser history: close the top open layer.
  window.addEventListener('popstate', () => {
    if (!ui.historyPushed) return;
    ui.historyPushed = false;
    closeTopLayer();
    syncHistoryForLayers();
  });

  window.addEventListener('beforeunload', saveMatch);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveMatch(); });
}

function boot() {
  E.initCards(window.FCGCards || []);
  const saved = STORAGE.get('fcg_settings_v1', null);
  if (saved && typeof saved === 'object') {
    settings = Object.assign(settings, saved);
    if (settings.format !== 'limited') settings.format = 'standard';
    if (settings.mode !== 'hotseat') settings.mode = 'ai';
  }
  const lib = deckLibrary();
  if (!lib.some(d => d.id === settings.p1DeckId)) settings.p1DeckId = lib[0] ? lib[0].id : 'preset:band';
  if (!lib.some(d => d.id === settings.p2DeckId)) settings.p2DeckId = lib[1] ? lib[1].id : (lib[0] ? lib[0].id : 'preset:band');

  ui.screen = 'menu';
  ui.historyPushed = false;
  ui.chatOpen = false;
  ui.chatUnread = 0;
  ui.ingameMenuOpen = false;
  ui.sel = null;
  ui.inspect = null;

  const restored = loadSavedMatch();
  if (restored) {
    state = restored;
    lastLogN = maxLogN(state);
    ui.chatSeenN = maxLogN(state);
    undoStack = [];
    ui.lastGauge = state.gauge;
    ui.lastHealth = state.health;
    ui.gameOverFor = null;
  }

  const imb = $('ingame-menu-btn');
  if (imb) imb.innerHTML = svgIcon('menu');

  bindEvents();
  showScreen('menu');
  renderMenu();
  syncToolbar();
  window.__fcgBooted = true;
  const errEl = document.getElementById('boot-error');
  if (errEl) errEl.style.display = 'none';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
