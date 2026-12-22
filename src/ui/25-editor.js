/* ==========================================================================
   FCG V3 — DECK EDITOR: 794-card searchable pool, deck building, presets,
   custom JSON import/export, validation
   ========================================================================== */
const EDITOR_PAGE_SIZE = 24;

function editorTypeBucket(c) {
  const t = (c.type || '').toLowerCase();
  if (/costume/.test(t)) return 'costume';
  if (/customization|location/.test(t)) return 'customization';
  if (/program|virus/.test(t)) return 'program';
  if (/animatronic|animtronic|human|puppet|spirit|springlock|illusion|plush|amalgam|toon|cyborg|android|abomination|corpse|kaiju|cupcake|dispenser|floorsign|effigy|variable|door|food/.test(t)) return 'character';
  return 'other';
}

function openDeckEditor(deckId) {
  const fmt = state ? state.format : (settings.format || 'standard');
  let deck = [];
  let name = 'My Custom Deck';
  let savedId = null;
  if (deckId) {
    const d = deckById(deckId);
    if (d) {
      deck = d.deck.slice();
      name = d.builtin ? `${d.name} (Custom)` : d.name;
      savedId = d.builtin ? null : d.id;
    }
  }
  ui.editor = {
    deck, name, search: '', type: 'all', rarity: 'all', sort: 'name', page: 0,
    format: fmt, ioOpen: false, ioMode: 'import', savedId, notice: '',
  };
  renderEditorModal();
}

function editorFilteredCards() {
  const ed = ui.editor;
  const q = ed.search.trim().toLowerCase();
  let pool = (window.FCGCards || []).filter(c => !c.altArt && c.power != null && !c.token);
  if (ed.type !== 'all') pool = pool.filter(c => editorTypeBucket(c) === ed.type);
  if (ed.rarity !== 'all') pool = pool.filter(c => String(E.creditCost(c)) === ed.rarity);
  if (q) {
    pool = pool.filter(c => `${c.name} ${c.type || ''} ${c.design || ''} ${c.setId || ''} ${c.number || ''} ${c.effect || ''}`.toLowerCase().includes(q));
  }
  const byName = (a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
  const sorters = {
    name: byName,
    costAsc: (a, b) => (a.power || 0) - (b.power || 0) || byName(a, b),
    costDesc: (a, b) => (b.power || 0) - (a.power || 0) || byName(a, b),
    jpDesc: (a, b) => (b.jp || 0) - (a.jp || 0) || byName(a, b),
    rarity: (a, b) => (b.stars || 0) - (a.stars || 0) || byName(a, b),
  };
  return pool.slice().sort(sorters[ed.sort] || sorters.name);
}

function editorGroupCounts() {
  const counts = {};
  const ed = ui.editor;
  if (!ed) return counts;
  for (const cid of ed.deck) {
    const c = E.getCard(cid);
    if (!c) continue;
    const k = E.cardGroupKey(c);
    counts[k] = (counts[k] || 0) + 1;
  }
  return counts;
}

function renderEditorGrid() {
  const ed = ui.editor;
  const grid = $('ed-grid');
  if (!grid || !ed) return;
  const pool = editorFilteredCards();
  const totalPages = Math.max(1, Math.ceil(pool.length / EDITOR_PAGE_SIZE));
  if (ed.page >= totalPages) ed.page = totalPages - 1;
  if (ed.page < 0) ed.page = 0;
  const slice = pool.slice(ed.page * EDITOR_PAGE_SIZE, (ed.page + 1) * EDITOR_PAGE_SIZE);
  const counts = editorGroupCounts();
  const prevScroll = grid.scrollTop;
  grid.innerHTML = slice.map(c => {
    const key = E.cardGroupKey(c);
    const n = counts[key] || 0;
    return `<div class="ed-card ${n ? 'in-deck' : ''}" data-id="${esc(c.id)}" title="${esc(c.name)} — ${esc(c.type || '')} · ${powerText(c)} · JP ${jpText(c)}&#10;Click to add · Shift-click to remove">
      ${n ? `<div class="ed-count">×${n}</div>` : ''}
      ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')"><div class="token-art" style="display:none">${esc(c.name)}</div>` : `<div class="token-art">${esc(c.name)}</div>`}
      <div class="ed-name">${esc(c.name)}</div>
      <div class="ed-meta"><span>${esc(powerText(c))} · ${'☆'.repeat(c.stars || 1)}</span><span>JP ${esc(jpText(c))}</span></div>
    </div>`;
  }).join('') || '<div class="insp-empty" style="grid-column:1/-1;color:#B8AE98">No cards match those filters.</div>';
  grid.scrollTop = prevScroll;
  const pager = $('ed-pager');
  if (pager) {
    pager.innerHTML = `<button class="btn small" type="button" id="ed-prev" ${ed.page <= 0 ? 'disabled' : ''}>◀ Prev</button>
      <span>Page ${ed.page + 1} / ${totalPages} · ${pool.length} cards</span>
      <button class="btn small" type="button" id="ed-next" ${ed.page >= totalPages - 1 ? 'disabled' : ''}>Next ▶</button>`;
    const prev = $('ed-prev'), next = $('ed-next');
    if (prev) prev.addEventListener('click', () => { ed.page--; renderEditorGrid(); });
    if (next) next.addEventListener('click', () => { ed.page++; renderEditorGrid(); });
  }
}

function editorAddCard(id) {
  const ed = ui.editor;
  if (!ed) return;
  const c = E.getCard(id);
  if (!c || c.power == null || c.token) return;
  const key = E.cardGroupKey(c);
  const counts = editorGroupCounts();
  if ((counts[key] || 0) >= 3) { toast(`Max 3 copies of ${c.name}.`); SFX.error(); return; }
  if (ed.deck.length >= 50) { toast('Deck is full (50 cards max).'); SFX.error(); return; }
  ed.deck.push(id);
  SFX.snap();
  renderEditorGrid();
  renderEditorSide();
}

function editorRemoveCard(id) {
  const ed = ui.editor;
  if (!ed) return;
  const idx = ed.deck.lastIndexOf(id);
  if (idx < 0) return;
  ed.deck.splice(idx, 1);
  SFX.click();
  renderEditorGrid();
  renderEditorSide();
}

function editorIoHtml() {
  const ed = ui.editor;
  if (!ed.ioOpen) return '';
  if (ed.ioMode === 'export') {
    return `<div class="editor-io">
      <div class="zone-label" style="color:var(--mustard);font-size:9px">EXPORT JSON (${ed.deck.length} cards)</div>
      <textarea class="import-area" id="ed-io-text" readonly>${esc(ed.ioText)}</textarea>
      <div class="row"><button class="btn small primary" type="button" id="ed-io-copy">Copy</button><button class="btn small" type="button" id="ed-io-close">Close</button></div>
    </div>`;
  }
  return `<div class="editor-io">
    <div class="zone-label" style="color:var(--mustard);font-size:9px">IMPORT DECK — JSON OR "3x Card Name" LINES</div>
    <textarea class="import-area" id="ed-io-text" placeholder='{"name":"My Deck","cards":["c0001","c0001","c0002"]}&#10;or:&#10;3x Freddy Fazbear&#10;2x Chica' >${esc(ed.ioText || '')}</textarea>
    <div class="row"><button class="btn small primary" type="button" id="ed-io-apply">Apply Import</button><button class="btn small" type="button" id="ed-io-close">Cancel</button></div>
  </div>`;
}

function renderEditorSide() {
  const ed = ui.editor;
  const el = $('ed-side');
  if (!el || !ed) return;
  const v = E.validateDeck(ed.deck, ed.format);
  const groups = {};
  for (const cid of ed.deck) {
    const c = E.getCard(cid);
    if (!c) continue;
    const k = E.cardGroupKey(c);
    if (!groups[k]) groups[k] = { card: c, count: 0, lastId: cid };
    groups[k].count++;
    groups[k].lastId = cid;
  }
  const rows = Object.values(groups).sort((a, b) => (a.card.power || 0) - (b.card.power || 0) || a.card.name.localeCompare(b.card.name));
  const deckHtml = rows.map(g => `<div class="deck-row" data-remove-id="${esc(g.lastId)}" title="Click to remove one copy of ${esc(g.card.name)}"><span>${esc(g.card.name)}</span><span class="x">×${g.count}</span></div>`).join('')
    || '<div class="insp-empty" style="color:#B8AE98;font-size:11px">No cards yet. Click cards on the left to add up to 3 copies.</div>';
  const lib = deckLibrary();
  const loadOpts = lib.map(d => `<option value="${esc(d.id)}" ${ed.savedId === d.id ? 'selected' : ''}>${esc(d.name)}${d.builtin ? '' : ' (custom)'}</option>`).join('');
  const fmtLabel = ed.format === 'limited' ? 'Limited Credits (30–50 · ≤55 cr)' : 'Standard (40–50)';
  el.innerHTML = `
    <h3>DECK BUILDER</h3>
    <label class="form-row" style="margin-bottom:0">Deck Name
      <input type="text" id="ed-name" maxlength="44" value="${esc(ed.name)}">
    </label>
    <div class="deck-stats">
      <div>Cards: <b style="color:${v.count >= (ed.format === 'limited' ? 30 : 40) && v.count <= 50 ? '#9FD3A0' : '#F08A7E'}">${v.count}</b> / 50 &nbsp; Credits: <b style="color:${v.credits <= 55 ? '#9FD3A0' : '#F08A7E'}">${v.credits}</b>${ed.format === 'limited' ? ' / 55' : ''}</div>
      <div>Format: <b>${fmtLabel}</b></div>
      ${v.valid ? '<div class="ok-box" style="margin-top:3px">✓ LEGAL DECK</div>' : `<div class="err-box" style="margin-top:3px">${v.errors.map(esc).join('<br>')}</div>`}
      ${ed.notice ? `<div class="ok-box" style="margin-top:3px">${esc(ed.notice)}</div>` : ''}
    </div>
    <div class="deck-list" id="ed-deck-list">${deckHtml}</div>
    <div class="row">
      <button class="btn primary small" type="button" id="ed-save">Save Deck</button>
      <button class="btn teal small" type="button" id="ed-use-p1">Use as P1</button>
      <button class="btn teal small" type="button" id="ed-use-p2">Use as P2</button>
      <button class="btn small" type="button" id="ed-clear">Clear</button>
    </div>
    <div class="row">
      <select id="ed-load" style="flex:1;min-width:90px"><option value="">Load deck…</option>${loadOpts}</select>
    </div>
    <div class="row">
      <button class="btn small" type="button" id="ed-import">Import JSON / Text</button>
      <button class="btn small" type="button" id="ed-export">Export JSON</button>
    </div>
    ${editorIoHtml()}`;

  const nameInput = $('ed-name');
  nameInput.addEventListener('input', () => { ed.name = nameInput.value; });
  $('ed-deck-list').addEventListener('click', (e) => {
    const row = e.target.closest('.deck-row');
    if (!row) return;
    editorRemoveCard(row.getAttribute('data-remove-id'));
  });
  $('ed-save').addEventListener('click', () => {
    ed.name = (nameInput.value || '').trim() || 'My Custom Deck';
    const entry = saveCustomDeck(ed.name, ed.deck);
    ed.savedId = entry.id;
    ed.name = entry.name;
    ed.notice = `Saved "${entry.name}" to your custom decks.`;
    toast(ed.notice);
    SFX.beep();
    renderEditorSide();
  });
  $('ed-use-p1').addEventListener('click', () => editorUseInMatch(0));
  $('ed-use-p2').addEventListener('click', () => editorUseInMatch(1));
  $('ed-clear').addEventListener('click', () => {
    ed.deck = []; ed.notice = '';
    renderEditorGrid(); renderEditorSide(); SFX.click();
  });
  $('ed-load').addEventListener('change', (e) => {
    const id = e.target.value;
    if (!id) return;
    const d = deckById(id);
    if (!d) return;
    ed.deck = d.deck.slice();
    ed.name = d.builtin ? `${d.name} (Custom)` : d.name;
    ed.savedId = d.builtin ? null : d.id;
    ed.page = 0; ed.notice = `Loaded ${d.name}.`;
    renderEditorModal();
  });
  $('ed-import').addEventListener('click', () => {
    ed.ioOpen = true; ed.ioMode = 'import'; ed.ioText = '';
    renderEditorSide();
    const ta = $('ed-io-text'); if (ta) ta.focus();
  });
  $('ed-export').addEventListener('click', () => {
    ed.ioOpen = true; ed.ioMode = 'export';
    ed.ioText = JSON.stringify({ name: ed.name, format: ed.format, cards: ed.deck }, null, 1);
    renderEditorSide();
  });
  const ioClose = $('ed-io-close');
  if (ioClose) ioClose.addEventListener('click', () => { ed.ioOpen = false; renderEditorSide(); });
  const ioApply = $('ed-io-apply');
  if (ioApply) ioApply.addEventListener('click', () => {
    const ta = $('ed-io-text');
    const text = ta ? ta.value : '';
    const res = parseDeckImport(text);
    ed.ioOpen = false;
    if (!res.deck.length) {
      ed.notice = '';
      toast(res.warnings[0] || 'Nothing could be imported.', 2600);
      SFX.error();
      renderEditorSide();
      return;
    }
    ed.deck = res.deck;
    if (res.name) ed.name = res.name.slice(0, 44);
    ed.savedId = null;
    ed.page = 0;
    ed.notice = `Imported ${res.deck.length} card(s)${res.warnings.length ? ` · ${res.warnings.length} warning(s): ${res.warnings.slice(0, 2).join('; ')}` : ''}`;
    toast(`Imported ${res.deck.length} card(s).`);
    SFX.snap();
    renderEditorModal();
  });
  const ioCopy = $('ed-io-copy');
  if (ioCopy) ioCopy.addEventListener('click', () => {
    const ta = $('ed-io-text');
    if (!ta) return;
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ed.ioText).then(() => toast('Copied JSON to clipboard')).catch(() => toast('Select the text and copy manually'));
    } else toast(ok ? 'Copied JSON to clipboard' : 'Select the text and copy manually');
    SFX.click();
  });
}

function editorUseInMatch(slot) {
  const ed = ui.editor;
  if (!ed) return;
  const v = E.validateDeck(ed.deck, ed.format);
  if (!v.valid) {
    toast(`Deck is not legal: ${v.errors[0]}`, 2800);
    SFX.error();
    return;
  }
  ed.name = (ed.name || '').trim() || 'My Custom Deck';
  const entry = saveCustomDeck(ed.name, ed.deck);
  if (slot === 0) settings.p1DeckId = entry.id;
  else settings.p2DeckId = entry.id;
  settings.format = ed.format;
  saveSettings();
  closeModal(true);
  SFX.beep();
  toast(`"${entry.name}" set as Player ${slot + 1}'s deck.`);
  openNewMatchModal(settings.p1DeckId, { p2DeckId: settings.p2DeckId, format: ed.format });
}

function renderEditorModal() {
  const ed = ui.editor;
  if (!ed) return;
  const html = modalShell(`DECK EDITOR — ${ed.format === 'limited' ? 'Limited Credits' : 'Standard'}`, `
    <div class="editor-wrap">
      <div class="editor-main">
        <div class="editor-filters">
          <input type="text" id="ed-search" placeholder="Search name / text / type…" value="${esc(ed.search)}">
          <select id="ed-type">
            <option value="all">All types</option>
            <option value="character">Characters</option>
            <option value="customization">Customizations</option>
            <option value="costume">Costumes</option>
            <option value="program">Programs / Virus</option>
            <option value="other">Other</option>
          </select>
          <select id="ed-rarity">
            <option value="all">All rarities</option>
            <option value="1">☆ (1 credit)</option>
            <option value="2">☆☆ (2 credits)</option>
            <option value="3">☆☆☆ (3 credits)</option>
            <option value="4">☆☆☆☆ (4 credits)</option>
          </select>
          <select id="ed-sort">
            <option value="name">Sort: Name</option>
            <option value="costAsc">Sort: Cost ↑</option>
            <option value="costDesc">Sort: Cost ↓</option>
            <option value="jpDesc">Sort: JP ↓</option>
            <option value="rarity">Sort: Rarity ↓</option>
          </select>
          <button class="btn small" type="button" id="ed-toggle-format" title="Toggle Standard / Limited Credits">Format: ${ed.format === 'limited' ? 'Limited' : 'Standard'}</button>
        </div>
        <div class="editor-grid" id="ed-grid"></div>
        <div class="editor-pager" id="ed-pager"></div>
      </div>
      <div class="editor-side" id="ed-side"></div>
    </div>`,
    `<span style="font-size:11px;color:var(--paper-dim);margin-right:auto">Click a card to add it (max 3 per name) · Shift-click or click a deck row to remove · ${ed.deck.length} cards in deck</span>
     <button class="btn" type="button" data-modal-close="1">Close</button>`, { noClose: true });
  showModal(html, 'editor', 'wide');
  const search = $('ed-search'), type = $('ed-type'), rarity = $('ed-rarity'), sort = $('ed-sort');
  search.value = ed.search; type.value = ed.type; rarity.value = ed.rarity; sort.value = ed.sort;
  search.addEventListener('input', () => { ed.search = search.value; ed.page = 0; renderEditorGrid(); });
  type.addEventListener('change', () => { ed.type = type.value; ed.page = 0; renderEditorGrid(); });
  rarity.addEventListener('change', () => { ed.rarity = rarity.value; ed.page = 0; renderEditorGrid(); });
  sort.addEventListener('change', () => { ed.sort = sort.value; renderEditorGrid(); });
  $('ed-toggle-format').addEventListener('click', () => { toggleFormat(); });
  const grid = $('ed-grid');
  grid.addEventListener('click', (e) => {
    const el = e.target.closest('.ed-card');
    if (!el) return;
    const id = el.getAttribute('data-id');
    if (e.shiftKey) editorRemoveCard(id); else editorAddCard(id);
  });
  renderEditorGrid();
  renderEditorSide();
}

/* ---------------- Import parsing (JSON or text) ---------------- */
function findCardByName(query) {
  const q = String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return null;
  const pool = (window.FCGCards || []).filter(c => !c.altArt && c.power != null && !c.token);
  let c = pool.find(x => x.id.toLowerCase() === q);
  if (c) return c;
  c = pool.find(x => x.name.toLowerCase() === q);
  if (c) return c;
  c = pool.find(x => x.name.toLowerCase().replace(/\s+/g, ' ') === q);
  if (c) return c;
  const matches = pool.filter(x => x.name.toLowerCase().includes(q));
  if (matches.length) return matches.slice().sort((a, b) => a.name.length - b.name.length)[0];
  return null;
}

function parseDeckImport(text) {
  const out = { name: '', deck: [], warnings: [] };
  const raw = String(text || '').trim();
  if (!raw) { out.warnings.push('Nothing to import.'); return out; }
  let entries = null;
  let parsedJson = false;
  try {
    const j = JSON.parse(raw);
    parsedJson = true;
    if (Array.isArray(j)) entries = j;
    else if (j && typeof j === 'object') {
      if (j.name) out.name = String(j.name);
      entries = j.cards || j.deck || j.cardIds || j.list || null;
      if (entries && !Array.isArray(entries) && typeof entries === 'object') {
        entries = Object.keys(entries).map(k => ({ name: k, count: entries[k] }));
      }
    }
  } catch (e) { parsedJson = false; }
  if (!parsedJson) {
    entries = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || /^(\/\/|#)/.test(trimmed)) continue;
      const clean = trimmed.replace(/\/\/.*$/, '').trim();
      const m = clean.match(/^(\d+)\s*[x×*]?\s+(.+)$/i);
      if (m) entries.push({ name: m[2].trim(), count: parseInt(m[1], 10) });
      else entries.push(clean);
    }
  }
  if (!Array.isArray(entries)) { out.warnings.push('Could not find a card list in the import.'); return out; }
  for (const entry of entries) {
    if (entry == null) continue;
    let card = null;
    let count = 1;
    if (typeof entry === 'string' || typeof entry === 'number') {
      const s = String(entry).trim();
      if (/^c\d{4}$/i.test(s)) card = (window.FCGCards || []).find(c => c.id.toLowerCase() === s.toLowerCase()) || null;
      if (!card) card = findCardByName(s);
    } else if (typeof entry === 'object') {
      const rawCount = entry.count != null ? entry.count : entry.copies != null ? entry.copies : entry.qty != null ? entry.qty : 1;
      count = Math.max(1, Math.min(99, parseInt(rawCount, 10) || 1));
      if (entry.id) card = (window.FCGCards || []).find(c => c.id === entry.id) || null;
      if (!card && entry.name) card = findCardByName(entry.name);
      if (!card && entry.card) card = findCardByName(entry.card);
    }
    if (!card) {
      out.warnings.push(`Not found: ${typeof entry === 'string' ? entry : JSON.stringify(entry).slice(0, 60)}`);
      continue;
    }
    if (card.power == null || card.token || card.altArt) {
      out.warnings.push(`Not deck-eligible: ${card.name}`);
      continue;
    }
    for (let i = 0; i < count; i++) out.deck.push(card.id);
  }
  return out;
}
