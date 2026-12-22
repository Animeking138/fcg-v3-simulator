/* ==========================================================================
   FCG V3 — BOOTSTRAP & GLOBAL EVENT WIRING
   ========================================================================== */
function bindEvents() {
  $('btn-new').addEventListener('click', () => { openNewMatchModal(); });
  $('btn-presets').addEventListener('click', () => { openPresetsModal(); });
  $('btn-editor').addEventListener('click', () => { openDeckEditor(); });
  $('btn-format').addEventListener('click', () => { toggleFormat(); });
  $('btn-undo').addEventListener('click', () => { undoLast(); });
  $('btn-audio').addEventListener('click', () => { SFX.toggle(); });
  $('btn-rules').addEventListener('click', () => { openRulesModal(); });
  $('log-toggle').addEventListener('click', () => { ui.logOpen = !ui.logOpen; SFX.click(); renderLog(); });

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
  $('board-wrap').addEventListener('mouseover', onBoardHover);
  $('board-wrap').addEventListener('mouseout', onBoardHover);
  $('hand-bar').addEventListener('mouseover', onBoardHover);
  $('hand-bar').addEventListener('mouseout', onBoardHover);

  $('modal-root').addEventListener('click', (e) => {
    const c = e.target.closest('[data-modal-close]');
    if (c) { SFX.click(); closeModal(true); }
  });

  // Soft relay click for toolbar buttons (modal buttons trigger their own SFX)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.btn');
    if (!b || b.disabled) return;
    if (b.closest('#modal-root') || b.closest('#inspector') || b.closest('#log-panel')) return;
    SFX.click();
  });

  // Keyboard shortcuts: Esc = cancel selection / close modal, U = undo
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);
    if (e.key === 'Escape') {
      if (ui.modal) {
        if (['newmatch', 'editor', 'mulligan'].includes(ui.modal)) return;
        closeModal(true);
        return;
      }
      if (ui.sel) { ui.sel = null; renderAll(); return; }
      if (ui.inspect) { ui.inspect = null; renderInspector(); }
      return;
    }
    if (!typing && !ui.modal && (e.key === 'u' || e.key === 'U') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      undoLast();
    }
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
  ui.logOpen = false;
  bindEvents();
  $('btn-audio').textContent = SFX.muted ? 'Audio: Off' : 'Audio: On';

  const restored = loadSavedMatch();
  if (restored) {
    state = restored;
    lastLogN = maxLogN(state);
    undoStack = [];
    ui.lastGauge = state.gauge;
    ui.lastHealth = state.health;
    ui.gameOverFor = null;
    renderAll();
    saveMatch();
    maybeRunAI();
  } else {
    syncToolbar();
    openNewMatchModal();
  }
  window.__fcgBooted = true;
  const errEl = document.getElementById('boot-error');
  if (errEl) errEl.style.display = 'none';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
