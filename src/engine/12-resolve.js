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

function filterAlternatives(filter) {
  const q = quotedFilters(filter);
  if (q.length) return q;
  const s = String(filter || '').replace(/[\[\]{}"']/g, ' ');
  return s.split(/\s*(?:,|&\/or|\/|\bor\b)\s*/i).map(x => x.trim()).filter(Boolean);
}

function filterWords(filter) {
  return String(filter || '').toLowerCase().replace(/[^a-z0-9-]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !FILTER_STOP.has(w));
}

// Keywords/counter names that filters look for in a card's rules text. Other
// filters match only identity fields (name/type/design/traits/aliases), so card
// effect prose cannot create false-positive name/trait matches.
const FILTER_TEXT_WORDS = new Set([
  'agony', 'bizarre', 'giant', 'retired', 'unstoppable', 'defender', 'archive',
  'scrap', 'persistent', 'wearable', 'aggressive', 'hoax', 'virus', 'light',
  'fire', 'cookie', 'blue', 'hour', 'blank', 'music box', 'glitchtrap',
]);

function matchesFilter(state, inst, filter) {
  if (!filter) return true;
  const c = getCard(inst.cardId) || {};
  const aliases = typeof cardAliases === 'function' ? cardAliases(c) : [];
  const aug = typeof augmentHostProfile === 'function' ? augmentHostProfile(inst) : { names: [], traits: [], designs: [], replaceDesign: null };
  const design = aug.replaceDesign || c.design || '';
  const hay = [c.name || '', c.type || '', design, ...(typeof cardTraits === 'function' ? cardTraits(c) : []), ...aliases, ...(aug.names || []), ...(aug.traits || []), ...(aug.designs || [])].join(' ').toLowerCase();
  const effectHay = String(c.effect || '').toLowerCase();
  const textWordHit = w => FILTER_TEXT_WORDS.has(w) && effectHay.includes(w);
  const alts = filterAlternatives(filter);
  if (!alts.length) return true;
  return alts.some(alt => {
    const raw = String(alt || '').trim().toLowerCase().replace(/[^a-z0-9 -]+/g, '').trim();
    if (!raw) return true;
    if (hay.includes(raw) || textWordHit(raw)) return true;
    const words = filterWords(raw);
    if (!words.length) return true;
    return words.every(w => hay.includes(w) || textWordHit(w));
  });
}

function evalCondBody(state, p, body, sourceInst) {
  const b = String(body || '').toLowerCase().trim();
  if (!b) return true;
  const power = powerOf(state, p);
  let m;
  const ownInPlay = () => allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const oppInPlay = () => allInPlay(state, oppOf(p)).filter(x => !isAttachedZone(x.zone));
  const handCards = () => (state.players[p].hand || []).map(id => ({ cardId: id }));
  const allCardsInPlay = () => allInsts(state).filter(x => !isAttachedZone(x.zone));

  // Explicit "no cards ..." conditions (these contain 'no' instead of a negated verb).
  if (/\b(?:have|has|there (?:are|is))\s+no\b|^\s*no\s+(?:cards?|characters?)\b/.test(b)) {
    let mNo = b.match(/no\s+(?:cards?|characters?)\s*(?:with\s+|that\s+have\s+)?(.+?)\s+in\s+(?:your\s+|the\s+)?(hand|deck|salvage|play|map)/);
    if (mNo) {
      const filter = mNo[1];
      const where = mNo[2];
      if (where === 'hand') return !handCards().some(x => matchesFilter(state, x, filter));
      if (where === 'deck') return !state.players[p].deck.some(cid => matchesFilter(state, { cardId: cid }, filter));
      if (where === 'salvage') return !state.players[p].discard.some(cid => matchesFilter(state, { cardId: cid }, filter));
      return !ownInPlay().some(x => matchesFilter(state, x, filter));
    }
    if (/\bhand\b/.test(b)) return state.players[p].hand.length === 0;
    if (/\bdeck\b/.test(b)) return state.players[p].deck.length === 0;
    if (/\bsalvage\b/.test(b)) return state.players[p].discard.length === 0;
    if (/\b(?:in play|map|field)\b/.test(b)) return ownInPlay().length === 0;
    return true;
  }

  // SCRAP requirement/cost availability: needs active matching cards in play.
  let mScrap = b.match(/^\s*(?:you must\s+)?scrap\s+(\d+)\s+(.+?)\s+(?:cards?|characters?)\s+in play/);
  if (mScrap) {
    const need = parseInt(mScrap[1], 10);
    const pool = ownInPlay().filter(x => !x.tapped && matchesFilter(state, x, mScrap[2]));
    return pool.length >= need;
  }

  // "Return N ... you control to your hand" requirements.
  let mRet = b.match(/^\s*(?:retuturn|return)\s+(\d+)\s+(.+?)\s+you control\s+to\s+your\s+hand/);
  if (mRet) {
    const need = parseInt(mRet[1], 10);
    const pool = ownInPlay().filter(x => matchesFilter(state, x, mRet[2]));
    return pool.length >= need;
  }

  // Cards played on / wearing another card.
  if (/must be played on a card that can(?: it can)? wear/i.test(b)) return true;

  // "Kill a ... you control" / "Kill a ... and ... to play this card"
  if (/^\s*kill\b/.test(b)) {
    const quoted = quotedFilters(b);
    if (quoted.length) return quoted.every(q => ownInPlay().some(x => matchesFilter(state, x, q)));
    const km = b.match(/kill\s+(?:a|an|one|\d+)?\s*(.+?)(?:\s+you control|\s+to play this card|$)/);
    if (km) return ownInPlay().some(x => matchesFilter(state, x, km[1]));
  }

  // "Discard ... from your hand" (including counts and unique constraints).
  let mDisc = b.match(/discard\s+(?:a|an|one|(\d+))?\s*(.*?)\s+from\s+your\s+hand/);
  if (mDisc && /^\s*(?:discard|you must discard)\b/.test(b)) {
    let need = mDisc[1] ? parseInt(mDisc[1], 10) : 1;
    let filter = mDisc[2] || '';
    if (/\bunique\b/.test(filter)) {
      // count unique matching card names in hand
      const seen = new Set();
      for (const hc of handCards()) {
        if (!filter.replace(/\bunique\b/i, '').trim() || matchesFilter(state, hc, filter.replace(/\bunique\b/i, '').trim())) {
          const c = getCard(hc.cardId);
          if (c) seen.add(c.name);
        }
      }
      if (seen.size < need) return false;
    } else {
      const matches = handCards().filter(hc => !filter.trim() || matchesFilter(state, hc, filter));
      if (matches.length < need) return false;
    }
    const withPlay = b.match(/with\s+"([^"]+)"\s+in play/);
    if (withPlay && !ownInPlay().some(x => matchesFilter(state, x, withPlay[1]))) return false;
    return true;
  }

  // "A [Human] must have been killed this turn" / "A card you control has sent another card to salvage this turn"
  if (/must have been killed this turn/i.test(b)) {
    const trait = quotedFilters(b)[0] || (b.match(/\[([^\]]+)\]/) || [])[1] || '';
    const kills = (state.killedThisTurn || []);
    return kills.some(k => {
      const c = getCard(k.cardId) || {};
      if (!trait) return true;
      return matchesFilter(state, { cardId: k.cardId }, trait);
    });
  }
  if (/sent another card to the salvage this turn/i.test(b)) {
    return (state.killedThisTurn || []).some(k => k.byOwner === p || k.owner === oppOf(p) && k.byOwner === p);
  }

  // "Reveal a 100% playcost card in your hand"
  let mRev = b.match(/reveal\s+(?:a|an)?\s*(\d+)%\s*(?:play)?cost card in your hand/);
  if (mRev) {
    const n = parseInt(mRev[1], 10);
    return state.players[p].hand.some(cid => { const c = getCard(cid); return c && c.power === n; });
  }

  // "You control a card with N or more +1 JP counters"
  let mJpc = b.match(/control a card with (\d+) or more \+1 jp counters/);
  if (mJpc) return ownInPlay().some(x => (x.jpCounters || 0) >= parseInt(mJpc[1], 10));

  // "N cards with "X" counters in play"
  let mCnt = b.match(/(\d+)\+?\s*cards?\s+with\s+"?([a-z][a-z ]*?)"?\s+counters?\s+in play/);
  if (mCnt) {
    const k = counterKey(mCnt[2]);
    const n = allCardsInPlay().filter(x => ((x.counters || {})[k] || 0) > 0).length;
    return n >= parseInt(mCnt[1], 10);
  }

  // "N cards that have "X" somewhere in their text"
  let mTxt = b.match(/(\d+)\s*cards?\s+that have\s+[\{"']?([^\}"'.,;]+)[\}"']?\s+somewhere in their text/);
  if (mTxt) {
    const needle = mTxt[2].trim().toLowerCase();
    const n = allCardsInPlay().filter(x => {
      const c = getCard(x.cardId) || {};
      return String(c.effect || '').toLowerCase().includes(needle);
    }).length;
    return n >= parseInt(mTxt[1], 10);
  }

  // "Add this card to an existing STACK in play"
  if (/add this card to an existing stack in play/i.test(b)) {
    return allInsts(state).some(x => x.stacks && x.stacks.length > 0);
  }

  // "Add an X and Y card either in play, from your hand, or from your salvage to this card's STACK"
  if (/to this card'?s stack/i.test(b)) {
    const quoted = quotedFilters(b);
    if (quoted.length >= 2) {
      const hasAnywhere = q => allInsts(state).some(x => matchesFilter(state, x, q)) ||
        state.players[p].hand.some(cid => matchesFilter(state, { cardId: cid }, q)) ||
        state.players[p].discard.some(cid => matchesFilter(state, { cardId: cid }, q));
      if (quoted.every(hasAnywhere)) return true;
    }
  }

  if (/\band\b/.test(b) && /\d+%/.test(b)) {
    const parts = b.split(/\s+and\s+/).filter(Boolean);
    if (parts.length > 1) return parts.every(x => evalCondBody(state, p, x, sourceInst));
  }

  // "play cost of N%" / "cost N%" checks
  if (/\bcost\b/.test(b) && /\d+%/.test(b)) {
    const cm = b.match(/(?:play\s+)?cost(?:\s+of)?\s*(\d+)%/i);
    if (cm) {
      const n = parseInt(cm[1], 10);
      const other = ownInPlay().some(x => {
        const c = getCard(x.cardId);
        return c && matchesFilter(state, x, b) && (c.power === n || /\bor more\b|\+/.test(b) && c.power >= n || /\bor less\b|\bor fewer\b/.test(b) && c.power <= n);
      });
      return other;
    }
  }

  if (!/\bcost\b|\bplay cost\b/i.test(b)) {
    if ((m = b.match(/(\d+)%\s*or (?:less|fewer)/))) return power <= parseInt(m[1], 10);
    if ((m = b.match(/(\d+)%\s*or more/))) return power >= parseInt(m[1], 10);
    if ((m = b.match(/(?:less than|below|under|fewer than)\s*(\d+)%/))) return power < parseInt(m[1], 10);
    if ((m = b.match(/(?:more than|over|greater than|above)\s*(\d+)%/))) return power > parseInt(m[1], 10);
    if ((m = b.match(/(?:at|exactly)\s*(\d+)%/))) return power === parseInt(m[1], 10);
  }
  if (/\b(?:negative (?:health|heath)|below 0|less than 0)\b/.test(b)) return state.health < 0;

  if ((m = b.match(/(?:at\s+least\s+)?(\d+)\s*(?:or more|\+)?\s*(?:unique\s+)?(?:non-?\[[^\]]+\]\s*)?(?:[^.;]{0,60}?\s+)?cards?\s+in\s+(?:your\s+|the\s+)?salvage/))) {
    let pool = state.players[p].discard;
    if (/non-?\[customization\]/i.test(b)) {
      pool = pool.filter(cid => !isCustomizationCard(getCard(cid)));
    }
    if (pool.length < parseInt(m[1], 10)) return false;
    if (/including a 100% cost card/.test(b)) {
      return pool.some(cid => { const c = getCard(cid); return c && c.power === 100; });
    }
    return true;
  }
  if ((m = b.match(/(?:have|has)\s+(\d+)[^.]*?\bin\s+(?:your\s+|the\s+)?salvage/))) return state.players[p].discard.length >= parseInt(m[1], 10);
  if (/\b(?:any|a)\b[^.]*\bcard\b[^.]*\bin\s+(?:your\s+|the\s+)?salvage\b/.test(b)) {
    const phrase = b.replace(/^.*?\bin\s+(?:your\s+|the\s+)?salvage\b.*$/, '');
    return state.players[p].discard.some(cid => matchesFilter(state, { cardId: cid }, phrase));
  }
  if (/\bcards?\s+in\s+(?:your\s+|the\s+)?salvage\b/.test(b)) return state.players[p].discard.length > 0;
  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*(?:unique\s+)?cards?\s+in\s+(?:your\s+|the\s+)?hand/))) return state.players[p].hand.length >= parseInt(m[1], 10);
  if (/\bcards?\s+in\s+(?:your\s+|the\s+)?hand\b/.test(b)) return state.players[p].hand.length > 0;
  if ((m = b.match(/(\d+)\s*(?:or|for)?\s*(?:fewer|less)\s+cards?\s+in\s+(?:your\s+|the\s+)?deck/))) return state.players[p].deck.length <= parseInt(m[1], 10);
  if ((m = b.match(/(\d+)\s*or\s+(?:more|fewer|less)\s+cards?\s+in\s+(?:your\s+|the\s+)?deck/))) {
    return /fewer|less/.test(m[0]) ? state.players[p].deck.length <= parseInt(m[1], 10) : state.players[p].deck.length >= parseInt(m[1], 10);
  }
  if (/\bcards?\s+in\s+(?:your\s+|the\s+)?deck\b/.test(b)) return state.players[p].deck.length > 0;
  if (/\bonly one other card on the map/i.test(b)) return allInsts(state).filter(x => !isAttachedZone(x.zone)).length === 2;
  if (/\bonly one other\b/.test(b) && /card/.test(b)) return allInsts(state).filter(x => !isAttachedZone(x.zone)).length <= 2;
  if ((m = b.match(/(\d+)\s*(?:or more\s*)?(?:non-?token\s*)?cards?\s+on the map\s+with\s+(\d+)\s+or more\s+"?(\w+)"?\s*counters?/))) {
    const key = counterKey(m[3]);
    const count = allInsts(state).filter(x => !isAttachedZone(x.zone) && ((x.counters || {})[key] || 0) >= parseInt(m[2], 10)).length;
    return count >= parseInt(m[1], 10);
  }

  // "N <filters> cards in play" (e.g. "4 Nightmare, Child, or Spirit cards in play")
  if ((m = b.match(/(\d+)\s*(?:or more\s*)?(?:unique\s+)?(.+?)\s+cards?\s+(?:in play|on (?:your|the) (?:map|side))/))) {
    const poolList = allInsts(state).filter(x => !isAttachedZone(x.zone));
    const count = poolList.filter(x => matchesFilter(state, x, m[2])).length;
    if (count >= parseInt(m[1], 10)) return true;
    return false;
  }

  if (/any (?:normal|standard) cards? in play/i.test(b) && /opponent/i.test(b)) return allInPlay(state, oppOf(p)).length > 0;
  if (/all of your front row is full/i.test(b)) return LANES.every(z => state.players[p].slots[z]);

  if ((m = b.match(/(\d+)\s*(?:or more|\+)?\s*damage/))) return Math.abs(state.health) >= parseInt(m[1], 10);

  if (/\bthere (?:are|is) no\b/.test(b)) {
    const after = b.replace(/^.*?\bthere (?:are|is) no\b/, ' ');
    return !ownInPlay().some(x => matchesFilter(state, x, after));
  }
  if (/\bno cards?\b|\bnothing\b/.test(b) && /\bin play\b|\bon (?:your|the) map\b/.test(b)) {
    return ownInPlay().length === 0;
  }

  const ctrl = b.match(/(?:you\s+(?:must\s+)?(?:control|have)|control)\s+(?:a|an|one|another|\d+)?\s*([^.,;]+?)(?:\s+(?:card|character|in play|on (?:your|the) map)|$)/);
  if (ctrl) {
    return ownInPlay().some(x => matchesFilter(state, x, ctrl[1]));
  }
  if ((m = b.match(/(?:a|an|any)\s+([^.;]+?)\s+cards?\s+(?:in play|on (?:your|the) (?:map|side))/))) {
    return ownInPlay().some(x => matchesFilter(state, x, m[1]));
  }
  if ((m = b.match(/\bdiscard\s+(?:a|an|one)?\s*([^.;]*?)\s+from\s+your\s+hand/))) {
    if (!state.players[p].hand.length) return false;
    return handCards().some(x => matchesFilter(state, x, m[1]));
  }
  if (/\bkill\s+a\b[^.;]*\bto play this card\b/.test(b)) {
    const quoted = quotedFilters(b);
    if (quoted.length) {
      const poolList = ownInPlay();
      return quoted.every(q => poolList.some(x => matchesFilter(state, x, q)));
    }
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
  let r = evalCondBody(state, p, body, sourceInst);
  if (!r) {
    // Requirements often offer alternatives separated by ", or", "; or", "- OR",
    // or a sentence-level "or". Evaluate each side only when the full text failed.
    const altParts = body.split(/(?:,|;|\s-)\s*or\s+|\s+or\s+(?=(?:you\b|any\b|a\b|an\b|\d+\b|have\b|must\b|control\b))/).map(x => x.trim()).filter(Boolean);
    if (altParts.length > 1) r = altParts.some(part => evalCondBody(state, p, part, sourceInst));
  }
  return neg ? !r : r;
}

function isTwoSidedCard(card) {
  if (!card) return false;
  const text = String(card.effect || '');
  const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sentences = text.split(/[.\n]/);
  const selfFlip = sentences.some(s => {
    if (/\bflip\s+this\s+card\s+over\b/i.test(s)) return true;
    if (/\bflip\s+it\s+over\b/i.test(s) && !/\b(?:that|chosen|target|opponent'?s?|their)\s+card\b/i.test(s)) return true;
    if (/\bflips?\s+sides\b/i.test(s) || /\bthis\s+side\b/i.test(s) ||
        /\bother\s+side\b/i.test(s) || /\btwo[- ]sided\b/i.test(s)) return true;
    return false;
  });
  if (selfFlip) return true;
  // A card referenced by the flip text of a two-sided card is the other face.
  const target = norm(card.name);
  if (!target) return false;
  for (const c of CARDS) {
    if (!c || c.id === card.id || c.altArt) continue;
    if (!/flips?\s+(?:this\s+card|it|this\s+side)\s+over|flips?\s+sides|\bother\s+side\b|flip\s+this\s+card\s+over/i.test(String(c.effect || ''))) continue;
    const refs = String(c.effect || '').match(/\{[^{}]{2,90}\}/g) || [];
    for (const r of refs) {
      const n = norm(r);
      if (n.length >= 3 && (n === target || target.includes(n) || n.includes(target))) return true;
    }
  }
  return false;
}

function evalRequirementText(state, p, text, card, opts = {}) {
  const rt = String(text || '').trim();
  const low = rt.toLowerCase();
  if (!low) return true;
  const pl = state.players[p];
  const oppP = oppOf(p);
  const power = powerOf(state, p);
  const handIds = () => pl.hand.filter((_, i) => i !== opts.handIndex);
  const ownPlay = () => allInPlay(state, p).filter(x => !isAttachedZone(x.zone));
  const allPlay = () => allInsts(state).filter(x => !isAttachedZone(x.zone));
  const cardOf = x => getCard(x.cardId) || {};
  const decodedCardText = c => String((c && c.effect) || '').replace(/\{[^}]*\}/g, ' ');
  const handMatch = f => handIds().some(cid => matchesFilter(state, { cardId: cid }, f));
  const handCount = f => handIds().filter(cid => matchesFilter(state, { cardId: cid }, f)).length;
  const discardMatch = f => pl.discard.some(cid => matchesFilter(state, { cardId: cid }, f));
  const discardCount = f => pl.discard.filter(cid => matchesFilter(state, { cardId: cid }, f)).length;
  const ownMatch = f => ownPlay().some(x => matchesFilter(state, x, f));
  const allMatch = f => allPlay().some(x => matchesFilter(state, x, f));
  const ownName = sub => ownPlay().some(x => String(cardOf(x).name || '').toLowerCase().includes(String(sub).toLowerCase()));
  const ownText = sub => ownPlay().some(x => new RegExp(sub, 'i').test(String(cardOf(x).effect || '')));
  const allCountMatch = f => allPlay().filter(x => matchesFilter(state, x, f)).length;

  // Wearing requirements are validated against the chosen host in requirementHolds.
  if (/must be played on a card that can(?: it can)? wear/i.test(low)) return true;

  // Follow Me. — control a Shadow card or reveal one from hand.
  if (/control a .*shadow.*card or reveal one in your hand/i.test(low)) {
    return ownMatch('"Shadow"') || handMatch('"Shadow"');
  }

  // Survival Logbook — Michael/Mike in play plus a high-cost Spirit.
  if (/michael.*mike.*card in play/i.test(low) && /spirit/i.test(low) && /40%/.test(low)) {
    const mk = allPlay().some(x => /michael|\bmike\b/i.test(String(cardOf(x).name || '')));
    const sp = allPlay().some(x => matchesFilter(state, x, 'Spirit') && ((cardOf(x).power == null ? 0 : cardOf(x).power) >= 40));
    return mk && sp;
  }

  // Fredbear (Novels) — Micheal Brooks or Novel cards totalling 100% cost.
  if (/micheal brooks|michael brooks/i.test(low) && /novel/i.test(low)) {
    const brooks = allPlay().some(x => /micheal brooks|michael brooks/i.test([cardOf(x).name, ...(cardOf(x).aliases || [])].join(' ')));
    const novelTotal = ownPlay().filter(x => matchesFilter(state, x, 'Novel')).reduce((sum, x) => sum + (cardOf(x).power || 0), 0);
    return brooks || novelTotal >= 100;
  }

  // Vengeful Spirit — 7 cards in salvage, or any Springtrap/Afton in salvage.
  if (/^\s*\d+\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage\s*;\s*or\s+any\b/i.test(low)) {
    const m = low.match(/(\d+)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i);
    const need = m ? parseInt(m[1], 10) : 7;
    return pl.discard.length >= need || discardMatch('"Springtrap"') || discardMatch('"Afton"');
  }

  // Molten Amalgam — Freddy/Bonnie/Chica/Foxy/Fredbear in salvage OR 5 Spirits controlled.
  if (/freddy/.test(low) && /bonnie/.test(low) && /chica/.test(low) && /foxy/.test(low) && /fredbear/.test(low) && /salvage/i.test(low)) {
    const needed = ['"Freddy"', '"Bonnie"', '"Chica"', '"Foxy"', '"Fredbear"'];
    if (needed.every(f => discardMatch(f))) return true;
    const sp = low.match(/control\s+(\d+)\s+\[?spirits?\]?/i);
    if (sp) return ownPlay().filter(x => matchesFilter(state, x, '[Spirit]')).length >= parseInt(sp[1], 10);
    return false;
  }

  // Susie's Chica and similar "control a X or a Y on the map" requirements.
  if (/control a ["']?susie["']? card or a \[spirit\] on the map/i.test(low)) {
    return ownMatch('"Susie"') || ownMatch('[Spirit]');
  }

  // Nine-Tails Mangle — 3 Fox/Amalgam in play OR 3 cards with Bizarre text.
  if (/fox/.test(low) && /amalgam/.test(low) && /bizarre/i.test(low)) {
    const foxCount = allPlay().filter(x => matchesFilter(state, x, '[Fox]') || matchesFilter(state, x, '[Amalgam]')).length;
    const bizCount = allPlay().filter(x => /bizarre/i.test(String(cardOf(x).effect || ''))).length;
    return foxCount >= 3 || bizCount >= 3;
  }

  // Stack-placement requirements.
  if (/add an? .+? and .+? card either in play, from your hand, or from your salvage to this card'?s stack/i.test(low)) {
    const filters = quotedFilters(rt).slice(0, 2);
    const entries = [];
    const selfKey = antiRecursionKey(card);
    handIds().forEach(cid => { if (antiRecursionKey(getCard(cid)) !== selfKey) entries.push({ kind: 'hand', cardId: cid }); });
    pl.discard.forEach(cid => { if (antiRecursionKey(getCard(cid)) !== selfKey) entries.push({ kind: 'discard', cardId: cid }); });
    ownPlay().forEach(inst => { if (antiRecursionKey(getCard(inst.cardId)) !== selfKey) entries.push({ kind: 'inst', cardId: inst.cardId, inst }); });
    const pick = (filter, used) => entries.findIndex((e, i) => !used.has(i) && matchesFilter(state, { cardId: e.cardId }, filter));
    if (filters.length < 2) return false;
    const used = new Set();
    for (const f of filters) {
      const idx = pick(f, used);
      if (idx < 0) return false;
      used.add(idx);
    }
    return true;
  }
  if (/choose a character on the map add this card to it'?s stack/i.test(low)) {
    return allPlay().some(x => {
      const c = cardOf(x);
      return c && c.power != null && !isCustomizationCard(c);
    });
  }
  if (/add this card to an existing stack in play/i.test(low)) {
    return allPlay().some(x => Array.isArray(x.stacks) && x.stacks.length > 0);
  }
  if (/use an? .+? card in your hand to create a stack with this card as the master/i.test(low)) {
    return handIds().some(cid => {
      const c = getCard(cid) || {};
      return matchesFilter(state, { cardId: cid }, '"Afton" or "Trap"') ||
        /\bAGONY\b/i.test(c.effect || '') ||
        (analyzeCard(c).clauses || []).some(cl => cl.trigger === 'agony');
    });
  }

  // SCRAP costs.
  let m = low.match(/\bscrap\s+(\d+)\s+([^.]+?)(?:\s+in play)?\s*(?:\.|\bbizarre\b|$)/i);
  if (m) {
    const need = parseInt(m[1], 10);
    const filter = m[2].replace(/\bin play\b/i, '').trim();
    const pool = ownPlay().filter(x => !x.tapped && matchesFilter(state, x, filter));
    return pool.length >= need;
  }

  // Return N matching controlled cards to hand.
  m = low.match(/\b(?:retuturn|return)\s+(\d+)\s+(.+?)\s+you control\s+to your hand/i);
  if (m) {
    const need = parseInt(m[1], 10);
    const filter = m[2];
    const pool = ownPlay().filter(x => matchesFilter(state, x, filter) || (/two sides/i.test(filter) && isTwoSidedCard(cardOf(x))));
    return pool.length >= need;
  }

  // Ruined Eclipse — Sun and Moon in salvage; may kill controlled cards to satisfy.
  if (/card in your salvage/i.test(low) && /may kill cards you control/i.test(low)) {
    const filters = quotedFilters(rt);
    if (!filters.length) return false;
    return filters.every(f => discardMatch(f) || ownMatch(f));
  }

  // Kill a "Gregory" and "Glamrock Freddy" (or similar multi-kill requirement).
  if (/^\s*kill\s+a\s+"[^"]+"\s+and\s+"[^"]+"/i.test(low)) {
    const filters = quotedFilters(rt);
    const used = new Set();
    for (const f of filters) {
      const found = ownPlay().find(x => !used.has(x.uid) && matchesFilter(state, x, f));
      if (!found) return false;
      used.add(found.uid);
    }
    return filters.length > 0;
  }

  // Discard a [Child] from hand or Kill one you control (and reverse ordering).
  if (/(discard\s+.+?from your hand\s+or\s+kill|kill\s+.+?you control\s+or\s+discard)/i.test(low)) {
    const first = quotedFilters(rt)[0] || (low.match(/\[([^\]]+)\]/) || [])[1] || '';
    return handMatch(first) || ownMatch(first);
  }

  // Discard from hand (with optional count / uniqueness / "with X in play").
  m = rt.match(/\bdiscard\s+(?:a|an|one|(\d+))?\s*(.*?)\s+from\s+your\s+hand/i);
  if (m) {
    let need = m[1] ? parseInt(m[1], 10) : 1;
    let filter = (m[2] || '').replace(/\bunique\b/gi, '').trim();
    const unique = /\bunique\b/i.test(rt);
    let ok;
    if (unique) {
      const names = new Set();
      for (const cid of handIds()) {
        if (!filter || matchesFilter(state, { cardId: cid }, filter)) names.add(cardName(cid));
      }
      ok = names.size >= need;
    } else {
      ok = !filter || handCount(filter) >= need;
    }
    if (!ok) return false;
    const wm = low.match(/with\s+"([^"]+)"\s+in play/i);
    if (wm && !allMatch(wm[1])) return false;
    return true;
  }
  if (/^\s*(?:you must\s+)?discard\b/i.test(low) && /\bhand\b/.test(low)) {
    return handIds().length > 0;
  }

  // Sacrifice / kill requirements.
  if (/^\s*kill\b/i.test(low)) {
    const quotes = quotedFilters(rt);
    if (quotes.length > 1 && /\band\b/i.test(low)) {
      const used = new Set();
      for (const q of quotes) {
        const found = ownPlay().find(x => !used.has(x.uid) && matchesFilter(state, x, q));
        if (!found) return false;
        used.add(found.uid);
      }
      return true;
    }
    if (quotes.length) return ownMatch(quotes[0]);
    const km = low.match(/kill\s+(?:a|an|one|\d+)?\s*(.+?)(?:\s+you control|\s+to play this card|$)/);
    return ownMatch(km ? km[1] : '');
  }

  // Kills / salvage history this turn.
  if (/sent another card to the salvage this turn/i.test(low)) {
    return (state.killedThisTurn || []).some(k => k.byPlayer === p);
  }
  if (/must have been killed this turn/i.test(low)) {
    const trait = low.match(/\[([^\]]+)\]/) ? low.match(/\[([^\]]+)\]/)[1] : (quotedFilters(rt)[0] || '');
    return (state.killedThisTurn || []).some(k => !trait || matchesFilter(state, { cardId: k.cardId }, trait));
  }
  if (/\bdamage or more\b/i.test(low) && /\beither side\b/i.test(low)) {
    const dm = low.match(/(\d+)\s*damage/i);
    return Math.abs(state.health) >= (dm ? parseInt(dm[1], 10) : 1);
  }

  // Power checks.
  if (/at\s+(\d+)%\s+exactly/i.test(low)) {
    const pm = low.match(/at\s+(\d+)%\s+exactly/i);
    return power === parseInt(pm[1], 10);
  }
  if (/over\s+(\d+)%\s+power/i.test(low)) {
    const pm = low.match(/over\s+(\d+)%\s+power/i);
    return power > parseInt(pm[1], 10);
  }
  if (/you must be at\s+(\d+)%\s+or\s+(more|less)/i.test(low)) {
    const pm = low.match(/you must be at\s+(\d+)%\s+or\s+(more|less)/i);
    return pm[2].toLowerCase() === 'more' ? power >= parseInt(pm[1], 10) : power <= parseInt(pm[1], 10);
  }

  // Deck / hand / counter / reveal requirements.
  if (/have\s+no\s+cards?\s+with\s+.+?\s+in\s+your\s+hand/i.test(low)) {
    const f = low.match(/have\s+no\s+cards?\s+with\s+(.+?)\s+in\s+your\s+hand/i);
    return !handMatch(f ? f[1] : '');
  }
  if (/^\s*have\s+no\s+cards?\b/i.test(low)) return handIds().length === 0;
  m = low.match(/have\s+(\d+)\s+(?:for|or)\s+(?:fewer|less)\s+cards?\s+in\s+(?:your\s+|the\s+)?deck/i);
  if (m) return pl.deck.length <= parseInt(m[1], 10);
  if ((m = low.match(/reveal\s+(?:a|an)?\s*(\d+)%\s*(?:play)?cost card in your hand/i))) {
    return pl.hand.some(cid => { const c = getCard(cid); return c && c.power === parseInt(m[1], 10); });
  }
  if ((m = low.match(/control a card with (\d+) or more \+1 jp counters/i))) {
    return ownPlay().some(x => (x.jpCounters || 0) >= parseInt(m[1], 10));
  }
  if ((m = low.match(/(\d+)\+?\s*cards?\s+with\s+"?([a-z][a-z ]*?)"?\s+counters?\s+in play/i))) {
    const key = counterKey(m[2]);
    const count = allPlay().filter(x => ((x.counters || {})[key] || 0) > 0).length;
    return count >= parseInt(m[1], 10);
  }

  // Salvage requirements.
  if (/at least\s+(\d+)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i.test(low)) {
    const sm = low.match(/at least\s+(\d+)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i);
    if (pl.discard.length < parseInt(sm[1], 10)) return false;
    if (/including a 100% cost card/i.test(low)) {
      return pl.discard.some(cid => { const c = getCard(cid); return c && c.power === 100; });
    }
    return true;
  }
  if ((m = low.match(/(\d+)\s+or more\s+non-?\[customization\]\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i))) {
    return pl.discard.filter(cid => !isCustomizationCard(getCard(cid))).length >= parseInt(m[1], 10);
  }
  if ((m = low.match(/(\d+)\s+or more\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i))) {
    return pl.discard.length >= parseInt(m[1], 10);
  }
  m = low.match(/have\s+(\d+)\s+(.+?)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i);
  if (m && !/^cards?$/i.test(m[2].trim())) {
    return discardCount(m[2]) >= parseInt(m[1], 10);
  }
  m = low.match(/^\s*(\d+)\s+(.+?)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i);
  if (m) {
    const filter = m[2].trim();
    if (/^(?:or more|cards?)$/i.test(filter)) return pl.discard.length >= parseInt(m[1], 10);
    return discardCount(filter) >= parseInt(m[1], 10);
  }
  if ((m = low.match(/^\s*(\d+)\s+cards?\s+in\s+(?:your\s+|the\s+)?salvage/i))) {
    return pl.discard.length >= parseInt(m[1], 10);
  }
  if (/in\s+(?:your\s+|the\s+)?salvage/i.test(low) && !/cards?\s+in\s+salvage/i.test(low)) {
    const fm = rt.match(/^\s*(.+?)\s+in\s+(?:your\s+|the\s+)?salvage/i);
    if (fm) return discardMatch(fm[1]);
  }

  // Control / presence requirements.
  if ((m = low.match(/control\s+(\d+)\s+(?:or more\s+)?unique\s+(.+?)\s+cards?\s+in play/i))) {
    const names = new Set();
    for (const x of ownPlay()) {
      if (matchesFilter(state, x, m[2])) names.add(cardName(x.cardId));
    }
    return names.size >= parseInt(m[1], 10);
  }
  m = low.match(/control\s+(\d+)\s+(?:or more\s+)?(.+?)(?:\s+cards?)?(?:\s+in play|\s+on the map)?\.?$/i);
  if (m && !/^(?:a|an|one|card)\b/i.test(m[2].trim())) {
    const need = parseInt(m[1], 10);
    const filter = m[2].replace(/\bcards?\b/gi, '').trim();
    if (filter) return ownPlay().filter(x => matchesFilter(state, x, filter)).length >= need;
  }
  if ((m = low.match(/control\s+(?:a|an|one)\s+card\s+with\s+["']([^"']+)["']\s+in\s+its?\s+name/i))) {
    return ownName(m[1]);
  }
  if (/(?:control|must have)\s+(?:a|an|one)\s+(?:card\s+)?with\s+\{?bizarre\}?\s+(?:in\s+its?\s+text|somewhere in their text)/i.test(low)) {
    return ownText('bizarre');
  }
  if (/\bhave\s+(?:a|an|one)\s+card\s+with\s+\{?bizarre\}?\s+in\s+its?\s+text/i.test(low)) {
    return ownText('bizarre');
  }
  if ((m = low.match(/you have\s+(?:a|an|one)\s+(.+?)\s+in play/i))) {
    return ownMatch(m[1]);
  }
  m = low.match(/\bcontrol\s+(?:a|an|one)?\s*(.+?)(?:\s+on the map|\s+in play)?\.?$/i);
  if (m && !/^(?:a card|card with|cards?\b)/i.test(m[1].trim())) {
    const filter = m[1].replace(/\bcards?\b/gi, '').trim();
    if (filter && ownMatch(filter)) return true;
  }

  // Generic "N <filters> cards in play".
  m = low.match(/(\d+)\s+(.+?)\s+cards?\s+in play/i);
  if (m) {
    return allCountMatch(m[2].replace(/\bcards?\b/gi, '').trim()) >= parseInt(m[1], 10);
  }

  return conditionHolds(state, p, rt, null);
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
    return Math.max(0, allInPlay(state, p).filter(x => !isAttachedZone(x.zone)).length - (/other/.test(b) ? 1 : 0));
  }
  if (/\bcards? in play\b|\bon the map\b/.test(b)) return allInsts(state).filter(x => !isAttachedZone(x.zone)).length;
  if (/\bcards?\b/.test(b)) return allInPlay(state, p).filter(x => !isAttachedZone(x.zone)).length;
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

  if (/reveal the top card of both des[ck]/i.test(t)) {
    const names = [0, 1].map(q => {
      const pl = state.players[q];
      const top = pl && pl.deck.length ? getCard(pl.deck[pl.deck.length - 1]) : null;
      return top ? top.name : 'nothing';
    });
    addLog(state, `${label}: reveals the top card of both decks (${pName(state, 0)}: ${names[0]}; ${pName(state, 1)}: ${names[1]}) and keeps both on top.`, 'archive');
    return;
  }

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
