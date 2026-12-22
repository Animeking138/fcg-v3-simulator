/* ==========================================================================
   FCG V3 — CARDS BROWSER: searchable / filterable / sortable / paginated
   card database with a detail view (reuses deck-editor grid patterns)
   ========================================================================== */
const BROWSER_PAGE_SIZE = 24;

function browserFilteredCards() {
  const br = ui.browser || { search: '', type: 'all', rarity: 'all', sort: 'name' };
  const q = String(br.search || '').trim().toLowerCase();
  let pool = (window.FCGCards || []).slice();
  if (br.type !== 'all') pool = pool.filter(c => editorTypeBucket(c) === br.type);
  if (br.rarity !== 'all') pool = pool.filter(c => String(c.stars || 0) === String(br.rarity));
  if (q) {
    pool = pool.filter(c => `${c.name || ''} ${c.type || ''} ${c.design || ''} ${c.setId || ''} ${c.set || ''} ${c.number || ''} ${c.effect || ''} ${c.credit || ''} ${c.origin || ''}`.toLowerCase().includes(q));
  }
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || '')) || (a.id < b.id ? -1 : 1);
  const cost = c => (c.power == null ? 999 : c.power);
  const sorters = {
    name: byName,
    costAsc: (a, b) => cost(a) - cost(b) || byName(a, b),
    costDesc: (a, b) => (b.power == null ? -999 : b.power) - (a.power == null ? -999 : a.power) || byName(a, b),
    jpDesc: (a, b) => (b.jp || 0) - (a.jp || 0) || byName(a, b),
    rarity: (a, b) => (b.stars || 0) - (a.stars || 0) || byName(a, b),
    set: (a, b) => String(a.setId || '').localeCompare(String(b.setId || '')) || String(a.number || '').localeCompare(String(b.number || '')) || byName(a, b),
  };
  return pool.sort(sorters[br.sort] || sorters.name);
}

function browserDetailHtml(card) {
  if (!card) return '<div class="insp-empty">Select a card to view its details.</div>';
  const tags = E.keywordTags(card);
  const allowed = (card.power != null && !card.token) ? zoneNamesFor(card) : '—';
  return `${cardArtHtml(card, 'insp-art')}
    <h3>${esc(card.name)}</h3>
    <div class="insp-meta">
      <span class="pill mustard">${esc(cardTypeShort(card))}</span>
      <span class="pill">${esc(card.setId || card.set || '—')}${card.number ? ' #' + esc(card.number) : ''}</span>
      <span class="pill">${esc(card.rarity || '—')}</span>
      ${card.altArt ? '<span class="pill purple">ALT ART</span>' : ''}
      ${card.token ? '<span class="pill crimson">TOKEN</span>' : ''}
      ${card.design ? `<span class="pill">${esc(card.design)}</span>` : ''}
    </div>
    <div class="insp-chips">
      <div class="chip"><span>POWER</span><b>${esc(powerText(card))}</b></div>
      <div class="chip"><span>JP</span><b>${esc(jpText(card))}</b></div>
      <div class="chip"><span>CREDIT</span><b>${E.creditCost(card)}</b></div>
    </div>
    ${tags.length ? `<div class="insp-tags">${tags.map(t => `<span class="pill teal">${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="insp-section"><h3>EFFECT</h3><div class="insp-effect">${highlightText(card.effect || '(No effect text.)')}</div></div>
    <div class="insp-section"><h3>CARD DATA</h3>
      <div class="insp-live">
        <div class="row"><span>Type</span><span>${esc(card.type || '—')}</span></div>
        <div class="row"><span>Set</span><span>${esc(card.setId || card.set || '—')} #${esc(card.number || '—')}</span></div>
        <div class="row"><span>Rarity</span><span>${esc(card.rarity || '—')} (${E.creditCost(card)} credits)</span></div>
        <div class="row"><span>Design</span><span>${esc(card.design || '—')}</span></div>
        <div class="row"><span>Credit</span><span>${esc(card.credit || '—')}</span></div>
        <div class="row"><span>Origin</span><span>${esc(card.origin || '—')}</span></div>
        <div class="row"><span>Zones</span><span>${esc(allowed)}</span></div>
        <div class="row"><span>Card ID</span><span>${esc(card.id || '—')}</span></div>
      </div>
    </div>`;
}

function renderBrowserDetail() {
  const el = $('br-detail');
  if (!el) return;
  const br = ui.browser;
  const card = br && br.selectedId ? E.getCard(br.selectedId) : null;
  el.innerHTML = browserDetailHtml(card);
  el.scrollTop = 0;
}

function renderBrowserGrid() {
  const br = ui.browser;
  const grid = $('br-grid');
  if (!br || !grid) return;
  const pool = browserFilteredCards();
  const totalPages = Math.max(1, Math.ceil(pool.length / BROWSER_PAGE_SIZE));
  if (br.page >= totalPages) br.page = totalPages - 1;
  if (br.page < 0) br.page = 0;
  const slice = pool.slice(br.page * BROWSER_PAGE_SIZE, (br.page + 1) * BROWSER_PAGE_SIZE);
  const prevScroll = grid.scrollTop;
  grid.innerHTML = slice.map(c => `<div class="ed-card ${br.selectedId === c.id ? 'selected' : ''}" data-browser-id="${esc(c.id)}" title="${esc(c.name)} — ${esc(c.type || '')} · ${powerText(c)} · JP ${jpText(c)}">
      ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')"><div class="token-art" style="display:none">${esc(c.name)}</div>` : `<div class="token-art">${esc(c.name)}</div>`}
      <div class="ed-name">${esc(c.name)}</div>
      <div class="ed-meta"><span>${esc(powerText(c))} · ${'☆'.repeat(c.stars || 1)}</span><span>JP ${esc(jpText(c))}</span></div>
    </div>`).join('') || '<div class="insp-empty" style="grid-column:1/-1;color:var(--paper-dim)">No cards match those filters.</div>';
  grid.scrollTop = prevScroll;
  const pager = $('br-pager');
  if (pager) {
    pager.innerHTML = `<button class="btn small" type="button" id="br-prev" ${br.page <= 0 ? 'disabled' : ''}>◀ Prev</button>
      <span>Page ${br.page + 1} / ${totalPages} · ${pool.length} cards</span>
      <button class="btn small" type="button" id="br-next" ${br.page >= totalPages - 1 ? 'disabled' : ''}>Next ▶</button>`;
    const prev = $('br-prev'), next = $('br-next');
    if (prev) prev.addEventListener('click', () => { br.page--; renderBrowserGrid(); });
    if (next) next.addEventListener('click', () => { br.page++; renderBrowserGrid(); });
  }
}

function renderCardsBrowser() {
  const br = ui.browser;
  if (!br) return;
  const total = (window.FCGCards || []).length;
  const html = modalShell(`CARDS — ${total} CARD DATABASE`, `
    <div class="browser-wrap">
      <div class="browser-main">
        <div class="editor-filters">
          <input type="text" id="br-search" placeholder="Search name / text / type / set…" value="${esc(br.search)}">
          <select id="br-type">
            <option value="all" ${br.type === 'all' ? 'selected' : ''}>All types</option>
            <option value="character" ${br.type === 'character' ? 'selected' : ''}>Characters</option>
            <option value="customization" ${br.type === 'customization' ? 'selected' : ''}>Customizations</option>
            <option value="costume" ${br.type === 'costume' ? 'selected' : ''}>Costumes</option>
            <option value="program" ${br.type === 'program' ? 'selected' : ''}>Programs / Virus</option>
            <option value="other" ${br.type === 'other' ? 'selected' : ''}>Other / Tokens</option>
          </select>
          <select id="br-rarity">
            <option value="all" ${br.rarity === 'all' ? 'selected' : ''}>All rarities</option>
            <option value="4" ${br.rarity === '4' ? 'selected' : ''}>☆☆☆☆ (4 credits)</option>
            <option value="3" ${br.rarity === '3' ? 'selected' : ''}>☆☆☆ (3 credits)</option>
            <option value="2" ${br.rarity === '2' ? 'selected' : ''}>☆☆ (2 credits)</option>
            <option value="1" ${br.rarity === '1' ? 'selected' : ''}>☆ (1 credit)</option>
            <option value="0" ${br.rarity === '0' ? 'selected' : ''}>★ (Token)</option>
          </select>
          <select id="br-sort">
            <option value="name" ${br.sort === 'name' ? 'selected' : ''}>Sort: Name</option>
            <option value="costAsc" ${br.sort === 'costAsc' ? 'selected' : ''}>Sort: Cost ↑</option>
            <option value="costDesc" ${br.sort === 'costDesc' ? 'selected' : ''}>Sort: Cost ↓</option>
            <option value="jpDesc" ${br.sort === 'jpDesc' ? 'selected' : ''}>Sort: JP ↓</option>
            <option value="rarity" ${br.sort === 'rarity' ? 'selected' : ''}>Sort: Rarity ↓</option>
            <option value="set" ${br.sort === 'set' ? 'selected' : ''}>Sort: Set</option>
          </select>
        </div>
        <div class="editor-grid" id="br-grid"></div>
        <div class="editor-pager" id="br-pager"></div>
      </div>
      <div class="browser-detail" id="br-detail"></div>
    </div>`,
    `<span style="font-size:11px;color:var(--paper-dim);margin-right:auto">Search, filter and sort every card in the database · click a card for details</span>
     <button class="btn" type="button" data-modal-close="1">Close</button>`, { noClose: true });
  showModal(html, 'browser', 'wide');
  const search = $('br-search'), type = $('br-type'), rarity = $('br-rarity'), sort = $('br-sort');
  search.value = br.search; type.value = br.type; rarity.value = br.rarity; sort.value = br.sort;
  search.addEventListener('input', () => { br.search = search.value; br.page = 0; renderBrowserGrid(); renderBrowserDetail(); });
  type.addEventListener('change', () => { br.type = type.value; br.page = 0; renderBrowserGrid(); renderBrowserDetail(); });
  rarity.addEventListener('change', () => { br.rarity = rarity.value; br.page = 0; renderBrowserGrid(); renderBrowserDetail(); });
  sort.addEventListener('change', () => { br.sort = sort.value; br.page = 0; renderBrowserGrid(); renderBrowserDetail(); });
  const grid = $('br-grid');
  grid.addEventListener('click', (e) => {
    const el = e.target.closest('.ed-card');
    if (!el) return;
    br.selectedId = el.getAttribute('data-browser-id');
    grid.querySelectorAll('.ed-card.selected').forEach(x => x.classList.remove('selected'));
    el.classList.add('selected');
    renderBrowserDetail();
    SFX.click();
  });
  renderBrowserGrid();
  renderBrowserDetail();
}

function openCardsBrowser(opts = {}) {
  if (!ui.browser || opts.reset || opts.selectedId) {
    ui.browser = {
      search: '', type: 'all', rarity: 'all', sort: 'name', page: 0,
      selectedId: opts.selectedId || null,
    };
  }
  const br = ui.browser;
  if (opts.selectedId) {
    const pool = browserFilteredCards();
    const idx = pool.findIndex(c => c.id === opts.selectedId);
    br.page = idx >= 0 ? Math.floor(idx / BROWSER_PAGE_SIZE) : 0;
  }
  if (!br.selectedId) {
    const pool = browserFilteredCards();
    br.selectedId = pool[0] ? pool[0].id : null;
  }
  renderCardsBrowser();
}
