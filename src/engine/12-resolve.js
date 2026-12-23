/* ==========================================================================
   FCG V3 — RULES ENGINE: automatic interpretation of complex clauses
   Every clause resolves deterministically. Conditions are evaluated, "for
   each" scaling is applied, and coin flips / choices / either-or branches
   are picked automatically.
   ========================================================================== */

function powerOf(state, p) {
  return p === 0 ? -state.gauge * 10 : state.gauge * 10;
}

const FILTER_STOP = new Set(('a an the card cards character characters you your control controls have has in play on map of with or and any one another ' +
  'this that it them they their non from to at least more fewer unique other open space front row hall vent office deck hand salvage stack counter ' +
  'counters jp power damage health name named type design trait same different each every all is are be being was were would could should must may can ' +
  'than less equal greater below above exactly only up as if when then there no not').split(/\s+/));

function filterWords(filter) {
  const q = quotedFilters(filter);
  if (q.length) return q.map(s => s.toLowerCase());
  return String(filter || '').toLowerCase().replace(/["'{}[\]]/g, ' ').split(/[^a-z0-9-]+/)
    .filter(w => w.length >= 3 && !FILTER_STOP.has(w));
}

function matchesFilter(state, inst, filter) {
  if (!filter) return true;
  const words = filterWords(filter);
  if (!words.length) return true;
  const c = getCard(inst.cardId) || {};
  const hay = ((c.name || '') + ' ' + (c.type || '') + ' ' + (c.design || '') + ' ' + (c.effect || '')).toLowerCase();
  return words.some(w => hay.includes(w));
}

function evalCondBody(state, p, body, sourceInst) {
  const b = String(body || '').toLowerCase().trim();
  if (!b) return true;
  const power = powerOf(state, p);
  let m;

  if (/\band\b/.test(b) && /\d+%/.test(b)) {
    const parts = b.split(/\s+and\s+/).filter(Boolean);
    if (parts.length > 1) return parts.every(x => evalCondBody(state, p, x, sourceInst));
  }

  if ((m = b.match(/(\d+)%\s*or (?:less|fewer)/))) return power <= parseInt(m[1], 10);
  if ((m = b.match(/(\d+)%\s*or more/))) return power >= parseInt(m[1], 10);
  if ((m = b.match(/(?:less than|below|under|fewer than)\s*(\d+)%/))) return power < parseInt(m[1], 10);
  if ((m = b.match(/(?:more than|over|greater than|above)\s*(\d+)%/))) return power > parseInt(m[1], 10);
  if ((m = b.match(/(?:at|exactly)\s*(\d+)%/))) return power === parseInt(m[1], 10);
  if (/\b(?:negative (?:health|heath)|below 0|less than 0)\b/.test(b)) return state.health < 0;

  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*(?:unique\s+)?cards?\s+in (?:your|the) salvage/))) return state.players[p].discard.length >= parseInt(m[1], 10);
  if (/\bcards?\s+in (?:your|the) salvage\b/.test(b)) return state.players[p].discard.length > 0;
  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*cards?\s+in (?:your|the) hand/))) return state.players[p].hand.length >= parseInt(m[1], 10);
  if ((m = b.match(/(\d+)\s*(?:or fewer|or less)\s*cards?\s+in (?:your|the) deck/))) return state.players[p].deck.length <= parseInt(m[1], 10);

  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*damage/))) return Math.abs(state.health) >= parseInt(m[1], 10);

  if (/\bthere (?:are|is) no\b/.test(b)) {
    const after = b.replace(/^.*?\bthere (?:are|is) no\b/, ' ');
    const own = allInPlay(state, p).filter(x => x.zone !== 'wearable');
    return !own.some(x => matchesFilter(state, x, after));
  }
  if (/\bno cards?\b|\bnothing\b/.test(b) && /\bin play\b|\bon (?:your|the) map\b/.test(b)) {
    return allInPlay(state, p).filter(x => x.zone !== 'wearable').length === 0;
  }

  const ctrl = b.match(/(?:you (?:control|have)|control)\s+(?:a|an|one|another|\d+)?\s*([^.,;]+?)(?:\s+(?:card|character|in play|on (?:your|the) map)|$)/);
  if (ctrl) {
    const own = allInPlay(state, p).filter(x => x.zone !== 'wearable');
    return own.some(x => matchesFilter(state, x, ctrl[1]));
  }

  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*counters?/))) {
    if (sourceInst) {
      const tot = Object.values(sourceInst.counters || {}).reduce((a, c) => a + c, 0) + (sourceInst.jpCounters || 0);
      return tot >= parseInt(m[1], 10);
    }
  }
  if (/\bthis card has an?\b[^.]*\bcounter\b/.test(b)) {
    return !!(sourceInst && (Object.values(sourceInst.counters || {}).some(v => v > 0) || (sourceInst.jpCounters || 0) > 0));
  }
  return true;
}

function conditionHolds(state, p, cond, sourceInst) {
  if (!cond) return true;
  let body = String(cond).toLowerCase().trim();
  let neg = false;
  if (/^unless\b/.test(body)) { neg = true; body = body.replace(/^unless\s+/, ''); }
  if (/^if not\b|^otherwise\b/.test(body)) { neg = !neg; body = body.replace(/^if not\b|^otherwise\b/, ' '); }
  if (/\b(?:do not|don't|doesn't|does not|isn't|is not|aren't|no longer|cannot|can't)\b/.test(body)) {
    neg = !neg;
    body = body.replace(/\b(?:do not|don't|doesn't|does not|isn't|is not|aren't|no longer|cannot|can't)\b/g, ' ');
  }
  const r = evalCondBody(state, p, body, sourceInst);
  return neg ? !r : r;
}

function countEntities(state, p, phrase, sourceInst) {
  const b = String(phrase || '').toLowerCase();
  if (/\bsalvage\b/.test(b)) return state.players[p].discard.length;
  if (/\bhand\b/.test(b)) return state.players[p].hand.length;
  if (/\bdeck\b/.test(b)) return state.players[p].deck.length;
  if (/\b(?:virus|light|music box)\b/.test(b)) {
    const key = /virus/.test(b) ? 'virus' : /light/.test(b) ? 'light' : 'musicBox';
    let n = 0;
    for (const x of allInsts(state)) n += (x.counters && x.counters[key]) || 0;
    return n;
  }
  if (/\bcounters?\b/.test(b) || /\bjp\b/.test(b)) {
    if (/\bthis card\b/.test(b) && sourceInst) {
      return Object.values(sourceInst.counters || {}).reduce((a, c) => a + c, 0) + (sourceInst.jpCounters || 0);
    }
    let tot = 0;
    for (const x of allInsts(state)) tot += Object.values(x.counters || {}).reduce((a, c) => a + c, 0);
    return tot;
  }
  if (/\bpower\b/.test(b) && /\d+%/.test(b)) {
    const pct = parseInt((b.match(/(\d+)%/) || [])[1] || 20, 10);
    return Math.max(0, Math.floor(powerOf(state, p) / pct));
  }
  if (/\bdamage\b/.test(b)) return Math.max(0, Math.abs(state.health));
  if (/\b(?:other )?cards? (?:you control|on your map|on your side)\b/.test(b)) {
    return Math.max(0, allInPlay(state, p).filter(x => x.zone !== 'wearable').length - (/other/.test(b) ? 1 : 0));
  }
  if (/\bcards? in play\b|\bon the map\b/.test(b)) return allInsts(state).filter(x => x.zone !== 'wearable').length;
  if (/\bcards?\b/.test(b)) return allInPlay(state, p).filter(x => x.zone !== 'wearable').length;
  return 1;
}

function applyPerScale(state, p, op, sourceInst) {
  if (!op || !op.per) return op;
  const k = Math.max(0, Math.min(10, countEntities(state, p, op.per, sourceInst)));
  const out = Object.assign({}, op);
  if (out.n != null) out.n = out.n * k;
  if (out.pct != null) out.pct = out.pct * k;
  out._scaled = k;
  return out;
}

/* ---------------- choice / coin / either ---------------- */

function choiceOptions(raw) {
  let parts = String(raw || '').split(/\s*\*\s*/).map(s => s.trim()).filter(Boolean);
  if (parts.length <= 1) {
    const ei = String(raw || '').search(/\beither\b/i);
    if (ei >= 0) {
      const rest = String(raw).slice(ei + 6).replace(/^\s*(?:you\s+may\s+)?/, '');
      parts = rest.split(/\s+or\s+/i).map(s => s.trim()).filter(Boolean);
    }
  }
  return parts.map(s => s.replace(/^[+-]?\d+\s*:\s*/, '').trim()).filter(Boolean);
}

function opBenefit(op) {
  switch (op.type) {
    case 'draw': return 6 * (op.n || 1);
    case 'drawToHandSize': return 5;
    case 'bothDraw': return 3;
    case 'opponentDraw': return -2;
    case 'gainPower': return 4;
    case 'gainPowerEqual': return 6;
    case 'payPower': return -3;
    case 'heal': return 6 * (op.n || 1);
    case 'damage': return 8 * (op.n || 1);
    case 'selfDamage': return -6 * (op.n || 1);
    case 'buffSelf': return 6 * (op.n || 1);
    case 'buffTarget': case 'buffAll': return 5 * (op.n || 1);
    case 'debuffTarget': case 'debuffAll': return 6 * (op.n || 1);
    case 'addCounter': return /virus|light/i.test(op.name || '') ? 3 : 2;
    case 'removeCounter': return 1;
    case 'deactivateTarget': return 6;
    case 'reactivateTarget': case 'reactivateSelf': return 4;
    case 'deactivateSelf': return -2;
    case 'destroyTarget': case 'destroyAll': return 9;
    case 'destroySelf': return -10;
    case 'discard': return -3 * (op.n || 1);
    case 'opponentDiscard': return 5 * (op.n || 1);
    case 'mill': return -1;
    case 'archive': return 1;
    case 'reveal': return 1;
    case 'revealTake': return 7;
    case 'revealPlay': return 8;
    case 'revealDiscard': return 2;
    case 'token': return 8;
    case 'salvageTop': return 5;
    case 'playFrom': return 9;
    case 'tutor': return 7;
    case 'bounceTarget': return 4;
    case 'moveSelf': case 'moveTarget': return 2;
    case 'grantKeyword': return 4;
    case 'forcedAttack': return 3;
    case 'setPower': return 5;
    case 'auto': return 1;
    default: return 1;
  }
}

function opsBenefit(ops) {
  let s = 0;
  for (const o of ops) s += opBenefit(o);
  return s;
}

function pickBestOption(opts) {
  let best = null, bestScore = -1e9;
  for (const text of opts) {
    if (!text) continue;
    const ops = parseOps(text);
    const score = opsBenefit(ops);
    if (score > bestScore) { bestScore = score; best = { text, ops }; }
  }
  return best;
}

function resolveChoice(state, p, raw, sourceInst, ctx, label) {
  const best = pickBestOption(choiceOptions(raw));
  if (!best) return;
  addLog(state, `${label}: chooses "${best.text.slice(0, 90)}".`, 'trigger');
  executeOps(state, p, best.ops, sourceInst, Object.assign({}, ctx, { autoDepth: (ctx.autoDepth || 0) + 1, label }));
}

function resolveEither(state, p, t, sourceInst, ctx, label) {
  const ei = t.search(/\beither\b/i);
  let rest = ei >= 0 ? t.slice(ei + 6) : t;
  rest = rest.replace(/^\s*(?:you\s+may\s+)?/, '');
  const parts = rest.split(/\s+or\s+/i).map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return resolveChoice(state, p, t, sourceInst, ctx, label);
  const best = pickBestOption(parts);
  if (!best) return;
  addLog(state, `${label}: chooses "${best.text.slice(0, 90)}".`, 'trigger');
  executeOps(state, p, best.ops, sourceInst, Object.assign({}, ctx, { autoDepth: (ctx.autoDepth || 0) + 1, label }));
}

function resolveCoin(state, p, t, sourceInst, ctx, label) {
  const flip = Math.random() < 0.5 ? 'heads' : 'tails';
  addLog(state, `${label}: flips a coin — ${flip.toUpperCase()}.`, 'trigger');
  const hIdx = t.search(/\bif heads\b/i);
  const tIdx = t.search(/\bif tails\b/i);
  let branch = '';
  if (hIdx >= 0 && tIdx >= 0) {
    const start = flip === 'heads' ? hIdx : tIdx;
    const end = flip === 'heads' ? (tIdx > start ? tIdx : t.length) : (hIdx > start ? hIdx : t.length);
    branch = t.slice(start, end);
  } else if (hIdx >= 0 && flip === 'heads') branch = t.slice(hIdx);
  else if (tIdx >= 0 && flip === 'tails') branch = t.slice(tIdx);
  else branch = t;
  branch = branch.replace(/^if (?:heads|tails)[-:, ]*/i, '').replace(/\bif (?:heads|tails)\b/gi, '').trim();
  if (!branch || /^flip\b/i.test(branch)) return;
  executeOps(state, p, parseOps(branch), sourceInst, Object.assign({}, ctx, { autoDepth: (ctx.autoDepth || 0) + 1, label }));
}

/* ---------------- fallback text interpreter ---------------- */

function autoResolveText(state, p, text, sourceInst, ctx = {}) {
  if ((ctx.autoDepth || 0) > 5) return;
  const raw = String(text || '');
  const t = normText(raw);
  if (!t) return;
  const label = ctx.label || (sourceInst ? cardName(sourceInst.cardId) : pName(state, p));

  if (/\bflip(?:s|ping)? (?:a )?coin\b/i.test(t)) { resolveCoin(state, p, t, sourceInst, ctx, label); return; }
  if (/(^|\s)\*/.test(raw) || /\bchoose one of the following\b/i.test(t) || /\bchoose one\s*:/i.test(t)) { resolveChoice(state, p, raw, sourceInst, ctx, label); return; }
  if (/\b(?:you may either|either (?:remove|add|discard|play|draw|gain|kill|deactivate|move|return|place|have|choose))\b/i.test(t)) {
    resolveEither(state, p, t, sourceInst, ctx, label); return;
  }

  const heur = [];
  const addH = (op) => { if (!heur.some(o => opKey(o) === opKey(op))) heur.push(op); };
  if (/\bdraw\b/.test(t)) addH({ type: 'draw', n: 1 });
  if (/\bopponent\b[^.;]{0,24}\bdiscard/.test(t)) addH({ type: 'opponentDiscard', n: 1 });
  else if (/\bdiscard\b/.test(t) && !/\btop\b[^.;]{0,16}\bdeck\b/.test(t)) addH({ type: 'discard', n: 1 });
  if (/\bdiscard\b[^.;]{0,20}\btop\b[^.;]{0,20}\bdeck\b/.test(t)) addH({ type: 'mill', n: 1 });
  if (/\bgain\b[^.;]{0,24}\d+%/.test(t)) addH({ type: 'gainPower', pct: parseInt((t.match(/gain[^.;]{0,24}?(\d+)%/) || [])[1] || 10, 10) });
  if (/\bpay\b[^.;]{0,24}\d+%/.test(t)) addH({ type: 'payPower', pct: parseInt((t.match(/pay[^.;]{0,24}?(\d+)%/) || [])[1] || 10, 10) });
  if (/\bheal\b/.test(t)) addH({ type: 'heal', n: 1 });
  if (/\bdamage\b/.test(t) && /\bdeal|take|takes|deals\b/.test(t)) addH({ type: /\btake/.test(t) ? 'selfDamage' : 'damage', n: 1 });
  if (/\b(?:kill|destroy)\b/.test(t) && !/\bcan'?t\b|\bcannot\b/.test(t)) addH({ type: 'destroyTarget', scope: scopeFrom(t) });
  if (/\bdeactivate\b/.test(t)) addH({ type: /\bthis card\b/.test(t) ? 'deactivateSelf' : 'deactivateTarget', scope: scopeFrom(t) });
  if (/\breactivate\b/.test(t)) addH({ type: /\bthis card\b/.test(t) ? 'reactivateSelf' : 'reactivateTarget', scope: scopeFrom(t) });
  if (/\bcounters?\b/.test(t)) {
    if (/\bremove\b/.test(t)) addH({ type: 'removeCounter', n: 1, name: '', scope: scopeFrom(t) });
    else if (/\bmove\b/.test(t)) addH({ type: 'moveCounter', n: 1, name: '', from: '', to: t, scope: scopeFrom(t) });
    else {
      const nm = (t.match(/["']([^"']+)["']\s+counters?/i) || [])[1] || 'blank';
      addH({ type: 'addCounter', name: nm, n: 1, scope: scopeFrom(t) });
    }
  }
  if (/\bplay\b/.test(t) && /\bfrom\b/.test(t)) {
    addH({ type: 'playFrom', from: /salvage/.test(t) ? 'salvage' : /deck/.test(t) ? 'deck' : 'hand', filter: firstFilter(t), discount: extractDiscount(t) });
  }
  if (/\bmove\b/.test(t) && !/\bcounter/.test(t)) addH({ type: 'moveSelf' });
  if (/\breturn\b[^.;]*\bhand\b/.test(t)) addH({ type: 'bounceTarget', scope: scopeFrom(t) });
  if (/\bsalvage\b/.test(t) && !heur.length) addH({ type: 'salvageTop', n: 1 });
  if (/\bstack\b/.test(t)) addH({ type: 'addToStack', filter: firstFilter(t) });
  if (/\bflip\b/.test(t)) addH({ type: 'flipSelf' });
  if (/\battack/.test(t)) addH({ type: 'forcedAttack' });
  if (/\bjp\b/i.test(t)) addH({ type: /\b(?:lose|lower|remove|-)\b/.test(t) ? 'debuffTarget' : 'buffTarget', n: 1, scope: scopeFrom(t) });
  if (!heur.length && /\bpower\b/.test(t)) addH({ type: 'gainPower', pct: 10 });

  if (heur.length) {
    executeOps(state, p, heur, sourceInst, Object.assign({}, ctx, { autoDepth: (ctx.autoDepth || 0) + 1, label }));
  } else {
    addLog(state, `${label}: ${t.slice(0, 150)}${t.length > 150 ? '…' : ''} — resolves automatically.`, 'trigger');
  }
}
