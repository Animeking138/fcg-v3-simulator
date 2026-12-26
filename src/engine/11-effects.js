/* ==========================================================================
   FCG V3 — RULES ENGINE: automatic effect-text parser
   Converts every clause into executable operations. Complex clauses fall
   through to an "auto" operation that is interpreted at resolution time, so
   no clause is ever left for manual adjudication.
   ========================================================================== */

const TYPO_FIXES = [
  [/\bdeactive\b/gi, 'deactivate'], [/\bdectivate\b/gi, 'deactivate'], [/\bdeavtivate\b/gi, 'deactivate'],
  [/\bdeativte\b/gi, 'deactivate'], [/\bdeactived\b/gi, 'deactivated'], [/\bdeactivating\b/gi, 'deactivating'],
  [/\bdicard\b/gi, 'discard'], [/\bdeack\b/gi, 'deck'], [/\bdesk\b/gi, 'deck'],
  [/\breacitvate\b/gi, 'reactivate'], [/\breactivae\b/gi, 'reactivate'], [/\breactvated\b/gi, 'reactivated'],
  [/\bopponet\b/gi, 'opponent'], [/\boppenent\b/gi, 'opponent'], [/\bopponnet\b/gi, 'opponent'],
  [/\bsalvege\b/gi, 'salvage'], [/\bsalvvage\b/gi, 'salvage'], [/\bsalavge\b/gi, 'salvage'],
  [/\bsalvaage\b/gi, 'salvage'], [/\bsalavge\b/gi, 'salvage'],
  [/\bthicard\b/gi, 'this card'], [/\bplat\b/gi, 'play'], [/\bunitl\b/gi, 'until'],
  [/\bpermnant\b/gi, 'permanent'], [/\bcouter\b/gi, 'counter'], [/\bdamahe\b/gi, 'damage'],
  [/\battak\b/gi, 'attack'], [/\bcharecter\b/gi, 'character'], [/\bchararcter\b/gi, 'character'],
  [/\bform your\b/gi, 'from your'], [/\bform the\b/gi, 'from the'], [/\bit's cost\b/gi, 'its cost'],
  [/\bist cost\b/gi, 'its cost'], [/\bcannont\b/gi, 'cannot'], [/\bcant\b/gi, "can't"],
  [/\bretuturn\b/gi, 'return'], [/\bretutn\b/gi, 'return'], [/\bthier\b/gi, 'their'],
  [/\bthe this card\b/gi, 'this card'], [/\bplayeD\b/gi, 'played'], [/\bsurvies\b/gi, 'survives'],
  [/\bprevent\b/gi, 'prevent'], [/\bworn\b/gi, 'worn'],
];

function normText(text) {
  let t = String(text || '')
    .replace(/\r/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, rep] of TYPO_FIXES) t = t.replace(re, rep);
  return t.replace(/\s+/g, ' ').trim();
}

function scopeFrom(phrase) {
  const p = String(phrase || '').toLowerCase();
  if (/\bthis (?:card|character)\b|\bitself\b/.test(p)) return 'self';
  if (/\b(?:all|every|each)\b/.test(p) && /\bopponent|enemy/.test(p)) return 'allOpp';
  if (/\b(?:all|every|each)\b/.test(p) && /\byour|you control/.test(p)) return 'allOwn';
  if (/\badjacent\b/.test(p)) return 'adjacent';
  if (/\bopponent'?s?\b|\benemy\b/.test(p)) return 'opp';
  if (/\byou control|your map|your cards|your front|your hall|your vent|your office|your side|your other\b/.test(p)) return 'own';
  if (/\bpath\b/.test(p)) return 'path';
  return 'target';
}

function quotedFilters(t) {
  const out = [];
  const re = /"([^"]{2,40})"|\{([^}]{2,40})\}|\[([^\]]{2,40})\]/g;
  let m;
  while ((m = re.exec(String(t || '')))) {
    const v = (m[1] || m[2] || m[3] || '').trim();
    if (!v) continue;
    if (/^(token|per turn|this card|agony|retired|wearable|scrap|max|it|them|they)$/i.test(v)) continue;
    out.push(v);
  }
  return out;
}

function firstFilter(t) {
  const q = quotedFilters(t);
  if (q.length) return q[0];
  const m = String(t || '').match(/\b(?:play|add|search(?: your deck)? for|reveal|choose|put)\s+(?:a\s+|an\s+|one\s+|any\s+|all\s+)?([A-Za-z][A-Za-z -]{1,24}?)\s+(?:card|character|token|from|to|in|with|for)\b/i);
  if (m) return m[1].trim();
  return '';
}

function extractDiscount(t) {
  const s = String(t || '');
  if (/\bfor (?:no cost|free)\b/i.test(s)) return 100;
  let m = s.match(/\b(?:play )?cost\s*-(\d+)%/i)
    || s.match(/for\s+(?:its|their|it's)\s+(?:play )?cost\s*-(\d+)%/i)
    || s.match(/-(\d+)%\s*(?:for|to play|its cost|their cost)/i);
  if (m) return parseInt(m[1], 10);
  m = s.match(/-(\d+)%/);
  return m ? parseInt(m[1], 10) : 0;
}

function extractPerPhrase(t) {
  const m = String(t || '').match(/\b(?:for (?:every|each)|per)\s+([^.,;]+)/i);
  return m ? m[1].trim() : '';
}

/* Split a leading/trailing condition from the effect body. */
function splitConditionText(text) {
  const t = String(text || '').trim();
  let cond = '', condNeg = false, effect = t;
  const lead = t.match(/^(if|while|unless)\b([\s\S]*?)(?:\s*[-:]\s+)([\s\S]+)$/i);
  if (lead) {
    cond = lead[2].trim();
    condNeg = /^unless/i.test(lead[1]);
    effect = lead[3].trim();
  } else if (/^(otherwise|if not|if you don't|if it didn't|if you couldn't|if it doesn't)\b/i.test(t)) {
    cond = t; condNeg = true;
  } else {
    const tm = t.match(/^([\s\S]+?)\s+(if|unless)\s+([\s\S]+)$/i);
    if (tm && !/^(when|whenever|after|before|during)\b/i.test(t)) {
      effect = tm[1].trim();
      cond = tm[3].trim();
      condNeg = /^unless/i.test(tm[2]);
    }
  }
  return { cond, condNeg, effect };
}

function opKey(op) { return JSON.stringify(op); }

function parseOps(text) {
  const t = normText(text);
  const ops = [];
  if (!t) return ops;
  const add = (op) => {
    if (!op) return;
    const k = opKey(op);
    if (!ops.some(o => opKey(o) === k)) ops.push(op);
  };
  const maxM = t.match(/\(\s*max\.?\s*(\d+)\s*\)/i);
  const max = maxM ? parseInt(maxM[1], 10) : null;

  /* Whole-clause modes resolved dynamically at execution time. */
  if (/\bflip(?:s|ping)? (?:a )?coin\b/i.test(t)) return [{ type: 'auto', text: t, mode: 'coin' }];
  if (/\bchoose one of the following\b/i.test(t) || /\bchoose one\s*:/i.test(t) || /(^|\s)\*/.test(t)) {
    return [{ type: 'auto', text: t, mode: 'choice' }];
  }
  if (/\b(?:you may either|either (?:remove|add|discard|play|draw|gain|kill|deactivate|move|return|place|have|choose|sacrifice|scrap))\b/i.test(t)) {
    return [{ type: 'auto', text: t, mode: 'either' }];
  }

  const sc = splitConditionText(t);
  const e = sc.effect || t;
  const stackCostM = e.match(/^(?:you may\s+)?(?:remove|discard)\s+(a|an|one|two|three|\d+)\s+cards?\s+from\s+(?:this card'?s|its|it'?s|your)\s+(?:stack|STACK)\s+to\b/i);
  if (stackCostM) add({ type: 'discardFromStack', n: toNum(stackCostM[1]) });
  const cap = (op) => {
    if (op && max != null && ['addCounter', 'buffSelf', 'buffTarget', 'buffAll', 'debuffTarget', 'debuffAll'].includes(op.type) && op.max == null) op.max = max;
    return op;
  };
  let m;

  /* ---------------- draws ---------------- */
  if ((m = e.match(/\b(?:each|both) players? draws? ([\w-]+)/i))) {
    add({ type: 'bothDraw', n: toNum(m[1]) });
  } else {
    if ((m = e.match(/\b(?:your )?opponent draws? ([\w-]+)/i)) || (m = e.match(/\b(?:they|opponent) (?:must )?draws? ([\w-]+)/i))) {
      add({ type: 'opponentDraw', n: toNum(m[1]) });
    }
    if ((m = e.match(/\bdraw (?:cards? )?(?:to|until) (?:ensure )?(?:they|you) have at least (\d+)/i))) {
      add({ type: 'drawToHandSize', n: parseInt(m[1], 10) });
    } else if ((m = e.match(/\bdraw\s+(?:(\d+)\s+cards?|(\d+)|(a|an|one)\s+card)\b/i))) {
      if (!/opponent|they/i.test(m[0])) add({ type: 'draw', n: toNum(m[1] || m[2] || m[3]) });
    }
  }

  /* ---------------- power ---------------- */
  if (/\bgain power equal to (?:its|it's|that card'?s?|the [a-z]+ card'?s?|their) (?:play )?cost/i.test(e)) add({ type: 'gainPowerEqual', from: 'cost' });
  if ((m = e.match(/\bgain (\d+)%(?: power)?/i))) add({ type: 'gainPower', pct: parseInt(m[1], 10) });
  if ((m = e.match(/\bpay (?:up to )?(\d+)%/i))) add({ type: 'payPower', pct: parseInt(m[1], 10), upTo: /up to/i.test(m[0]) });
  if ((m = e.match(/\bset (?:the |your )?power to (?:exactly )?(\d+)%/i))) add({ type: 'setPower', value: parseInt(m[1], 10) });
  else if (/\bset (?:the |your )?power to 0%/i.test(e)) add({ type: 'setPower', value: 0 });

  /* ---------------- health ---------------- */
  if ((m = e.match(/\bheal (?:up to )?(\d+|a|an|one|two|three|four|five)\b/i))) add({ type: 'heal', n: toNum(m[1]) });
  if ((m = e.match(/\bdeal (?:up to )?(\d+|a|an|one|two|three|four|five) (?:effect )?damage/i))) add({ type: 'damage', n: toNum(m[1]) });
  else if ((m = e.match(/\bdeals? (one|two|three|\d+) damage/i))) add({ type: 'damage', n: toNum(m[1]) });
  if ((m = e.match(/\btake (?:up to )?(\d+|a|an|one|two|three|four|five) damage/i))) add({ type: 'selfDamage', n: toNum(m[1]) });
  if (/\byou lose the game\b/i.test(e)) add({ type: 'loseGame' });
  if (/\byou win the game\b/i.test(e)) add({ type: 'winGame' });

  /* ---------------- JP modifiers ---------------- */
  if ((m = e.match(/\bthis card (?:has|gains?|gets?) \+(\d+) ?JP/i))) add({ type: 'buffSelf', n: parseInt(m[1], 10) });
  if ((m = e.match(/\bthis card (?:has|gains?|gets?) -(\d+) ?JP/i))) add({ type: 'debuffSelf', n: parseInt(m[1], 10) });

  if ((m = e.match(/\b(?:add|place|put|give|grant)\s+(?:(\d+|a|an|one|two|three|four|five)\s+)?\+(\d+)\s*JP(?: counter)?s?(?:\s+(?:to|on)\s+([^.,;]+))?/i))) {
    const times = m[1] ? toNum(m[1]) : 1;
    const n = times * parseInt(m[2], 10);
    const tail = (m[3] || '').trim();
    const scope = tail ? scopeFrom(tail) : 'self';
    if (scope === 'self' || (!tail && /\bthis card\b/i.test(e))) add(cap({ type: 'buffSelf', n }));
    else if (scope === 'allOwn' || scope === 'allOpp' || scope === 'adjacent') add(cap({ type: 'buffAll', n, filter: tail, scope }));
    else add(cap({ type: 'buffTarget', n, filter: tail, scope }));
  }
  if ((m = e.match(/\b(?:add|place|put|give)\s+(?:(\d+|a|an|one|two|three|four|five)\s+)?-(\d+)\s*JP(?: counter)?s?(?:\s+(?:to|on)\s+([^.,;]+))?/i))) {
    const times = m[1] ? toNum(m[1]) : 1;
    const n = times * parseInt(m[2], 10);
    const tail = (m[3] || '').trim();
    const scope = tail ? scopeFrom(tail) : 'self';
    if (scope === 'self' || (!tail && /\bthis card\b/i.test(e))) add(cap({ type: 'debuffSelf', n }));
    else if (scope === 'allOwn' || scope === 'allOpp' || scope === 'adjacent') add(cap({ type: 'debuffAll', n, filter: tail, scope }));
    else add(cap({ type: 'debuffTarget', n, filter: tail, scope }));
  }
  if ((m = e.match(/\b(?:all|every|each)\s+([^.,;]{0,40}?)(?:cards?|characters?|animatronics?)\s+(?:have|has|gain|gains|get|gets)\s+([+-]\d+)\s*JP/i))) {
    const n = parseInt(m[2], 10);
    add(cap({ type: n >= 0 ? 'buffAll' : 'debuffAll', n: Math.abs(n), filter: m[1], scope: scopeFrom(m[1] + ' cards') }));
  }

  /* ---------------- counters ---------------- */
  if ((m = e.match(/\badd\s+(?:a\s+|an\s+|(\w+)\s+)?counters?\s+(?:to|on)\s+([^.,;]+)/i))) {
    add(cap({ type: 'addCounter', name: 'blank', n: m[1] ? toNum(m[1]) : 1, scope: scopeFrom(m[2]), filter: m[2] }));
  }
  const namedCounter = /\b(?:add|place)\s+(?:a\s+|an\s+|one\s+|(\w+)\s+)?["']([^"']+)["']\s+counters?\s+(?:to|on)\s+([^.,;]+)/i;
  if ((m = e.match(namedCounter)) && !/jp/i.test(m[2])) {
    add(cap({ type: 'addCounter', name: m[2].trim(), n: m[1] ? toNum(m[1]) : 1, scope: scopeFrom(m[3]), filter: m[3] }));
  }
  if ((m = e.match(/\b(?:add|place)\s+(?:a\s+|an\s+|one\s+|(\w+)\s+)?([A-Za-z][A-Za-z ]*?)\s+counters?\s+(?:to|on)\s+([^.,;]+)/i)) && !/jp/i.test(m[2])) {
    add(cap({ type: 'addCounter', name: m[2].trim(), n: m[1] ? toNum(m[1]) : 1, scope: scopeFrom(m[3]), filter: m[3] }));
  }
  if ((m = e.match(/\bremove\s+(?:all\s+|up to\s+)?(?:(\d+|a|an|one|two|three|four|five)\s+)?(?:"([^"]+)"|'([^']+)')?\s*counters?\s+from\s+([^.,;]+)/i))) {
    add({ type: 'removeCounter', n: m[1] ? toNum(m[1]) : 1, name: m[2] || m[3] || '', scope: scopeFrom(m[4]), filter: m[4], all: /\bremove all\b/i.test(e) });
  } else if (/\bremove\b[^.;]{0,40}\bcounters?\b/i.test(e)) {
    add({ type: 'removeCounter', n: 1, name: '', scope: scopeFrom(e), filter: '' });
  }
  if ((m = e.match(/\bmove\s+(?:a\s+|an\s+|(\d+)\s+)?(?:"([^"]+)"|'([^']+)')?\s*counters?\s+(?:from\s+([^.,;]+?)\s+)?(?:to|between)\s+([^.,;]+)/i))) {
    add({ type: 'moveCounter', n: m[1] ? parseInt(m[1], 10) : 1, name: m[2] || m[3] || '', from: m[4] || '', to: m[5], scope: scopeFrom(m[5]) });
  }

  /* ---------------- tap / ready ---------------- */
  if (/\bdeactivate this (?:card|character)\b|\bthis card deactivates\b/i.test(e)) add({ type: 'deactivateSelf' });
  else if ((m = e.match(/\bdeactivate\s+(?:a|an|any|target|that|the|chosen|one|another|up to \d+|all|every)?\s*([^.,;]*)/i)) && !/this card/i.test(m[0])) {
    const tail = (m[1] || '').trim();
    const scope = scopeFrom(tail || e);
    if (/\b(?:all|every|each)\b/i.test(tail)) add({ type: 'deactivateAll', scope, filter: tail });
    else add({ type: 'deactivateTarget', scope, filter: tail });
  }
  if (/\breactivate this (?:card|character)\b|\bthis card reactivates\b/i.test(e)) add({ type: 'reactivateSelf' });
  else if ((m = e.match(/\breactivate\s+(?:a|an|any|target|that|the|chosen|one|another|up to \d+|all|every)?\s*([^.,;]*)/i)) && !/this card/i.test(m[0])) {
    const tail = (m[1] || '').trim();
    const scope = scopeFrom(tail || e);
    if (/\b(?:all|every|each)\b/i.test(tail)) add({ type: 'reactivateAll', scope, filter: tail });
    else add({ type: 'reactivateTarget', scope, filter: tail });
  }

  /* ---------------- destroy / kill / send to salvage ---------------- */
  if (/\b(?:destroy|kill|remove from play)\s+this (?:card|character)\b|\bthis card kills itself\b|\bkill itself\b/i.test(e)) {
    add({ type: 'destroySelf' });
  } else if (/\bsend\b[^.;]*\b(?:top|bottom)\b[^.;]*\bdeck\b/i.test(e)) {
    add({ type: 'mill', n: 1 });
  } else if ((m = e.match(/\b(?:destroy|kill|send)\s+(?:a|an|any|target|that|the|chosen|one|another|up to \d+|all|every)?\s*([^.,;]*?)(?:\s+(?:to|into)\s+(?:the\s+)?(?:salvage|scrap|discard))?/i))) {
    const tail = (m[1] || '').trim();
    const scope = scopeFrom(tail || e);
    if (/\b(?:cards|characters)\b/i.test(tail) && /\b(?:all|every|each|both|two|three)\b/i.test(tail)) add({ type: 'destroyAll', scope, filter: tail });
    else add({ type: 'destroyTarget', scope, filter: tail });
  }

  /* ---------------- discard / mill ---------------- */
  if ((m = e.match(/\bdiscard\s+(?:the\s+)?top\s+(\w+)\s+cards?\s+of\s+(?:your|their)\s+deck/i))) add({ type: 'mill', n: toNum(m[1]) });
  else if (/\bdiscard\s+(?:the\s+)?top\s+card\s+of\s+both/i.test(e)) add({ type: 'millBoth', n: 1 });
  else if (/\bdiscard\s+(?:the\s+)?top\s+card\s+of\s+(?:your|their)\s+deck/i.test(e)) add({ type: 'mill', n: 1 });
  else if ((m = e.match(/\bdiscard\s+(\w+)\s+cards?\s+from\s+(?:your|their)\s+deck/i))) add({ type: 'mill', n: toNum(m[1]) });
  if (/\b(?:opponent|they)\b[^.;]{0,24}\bdiscards?\b/i.test(e) || /\bdiscard\b[^.;]{0,25}\bfrom (?:your )?opponent'?s? hand/i.test(e)) {
    const dm = e.match(/\bdiscards?\s+(?:a\s+|an\s+|one\s+|(\w+)\s+)?cards?/i);
    add({ type: 'opponentDiscard', n: dm && dm[1] ? toNum(dm[1]) : 1 });
  }
  if (/\bdiscard\b[^.;]{0,30}\bfrom\b[^.;]{0,20}\bstack\b/i.test(e)) add({ type: 'discardFromStack', n: 1 });
  if ((m = e.match(/\bdiscard\s+(?:a\s+|an\s+|one\s+|(\d+)\s+)?cards?\s+from\s+(?:your|their)\s+hand/i))) add({ type: 'discard', n: m[1] ? toNum(m[1]) : 1 });
  else if ((m = e.match(/\bdiscard\s+(?:a\s+|an\s+|one\s+)?(?:card|cards)\b/i)) && !/\bfrom\b|\bto\b/i.test(e.slice(m.index, m.index + 44))) add({ type: 'discard', n: 1 });
  if (/\bdiscard (?:your )?hand\b/i.test(e)) add({ type: 'discard', n: 99 });

  /* ---------------- reveal / archive ---------------- */
  if (/reveal the top card of both deck/i.test(e)) add({ type: 'revealBothDecks' });
  else if ((m = e.match(/\breveal\s+(?:the\s+)?(?:top|bottom)\s+(?:(\w+)\s+)?cards?/i))) {
    const n = m[1] ? toNum(m[1]) : 1;
    const filter = firstFilter(e);
    if (/\badd\b[^.;]*\bto (?:your )?hand/i.test(e)) add({ type: 'revealTake', n, filter });
    else if (/\bplay (?:it|them|that card)\b/i.test(e) || (/\bplay\b/i.test(e) && /\bfor\b/i.test(e))) add({ type: 'revealPlay', n, filter });
    else if (/\b(?:discard|archive|salvage|send)\b/i.test(e)) add({ type: 'revealDiscard', n, filter });
    else add({ type: 'reveal', n });
  }
  if (/\barchive\b/i.test(e) && !/\breveal\b/i.test(e)) add({ type: 'archive', n: 1 });

  /* ---------------- play / tutor / stack ---------------- */
  const fromM = e.match(/\bfrom\s+(?:your\s+|their\s+)?(hand|salvage|deck|scrap|stack)\b/i);
  if (/\bplay\b/i.test(e) && fromM) {
    add({ type: 'playFrom', from: /scrap/i.test(fromM[1]) ? 'salvage' : fromM[1].toLowerCase(), filter: firstFilter(e), discount: extractDiscount(e) });
  }
  if (/\bsearch your deck\b|\bfrom your deck to your hand\b|\bfrom your deck into your hand\b/i.test(e)) {
    add({ type: 'tutor', from: 'deck', to: 'hand', filter: firstFilter(e), n: 1 });
  }
  if (/\bfrom (?:the )?salvage to (?:your )?hand\b|\bfrom your salvage to your hand\b/i.test(e)) add({ type: 'salvageTop', n: 1 });
  if (/\badd\b[^.;]*\b(?:to|into)\b[^.;]*\bstack\b/i.test(e)) add({ type: 'addToStack', filter: firstFilter(e) });
  if (/\bmove\b[^.;]*\bfrom your salvage\b[^.;]*\b(?:deck|bottom)\b/i.test(e)) add({ type: 'salvageToDeck', n: 1 });

  /* ---------------- move / return / swap ---------------- */
  if (/\breturn this card\b[^.;]*\bto\b[^.;]*\b(?:top|bottom)\b[^.;]*\bdeck\b/i.test(e)) add({ type: 'returnSelfToDeck' });
  else if (/\breturn this card to (?:your )?hand\b/i.test(e)) add({ type: 'returnSelf' });
  if ((m = e.match(/\breturn\s+(?:a|an|target|that|the|chosen|one|another)?\s*([^.,;]*?)\s+to\s+(?:your|their|its owner'?s?)\s+hand/i)) && !/this card/i.test(m[0])) {
    add({ type: 'bounceTarget', scope: scopeFrom(m[1]), filter: m[1] });
  }
  if (/\breturn\b[^.;]*\b(?:all|every|each)\b[^.;]*\bto\b[^.;]*\bhand\b/i.test(e)) add({ type: 'bounceAll', scope: scopeFrom(e) });
  if (/\bswitch\s+(?:the\s+)?(?:places|positions|spaces)\b/i.test(e)) add({ type: 'swapCards' });
  if (/\bmove this card\b|\bmove to your other (?:hall|space)\b/i.test(e)) add({ type: 'moveSelf' });
  else if ((m = e.match(/\bmove\s+(?:a|an|target|that|the|chosen|one|another)?\s*([^.,;]*?)\s+(?:to|into)\s+(?:one of|an?|their|your|the)\s+[^.,;]*\b(?:hall|vent|office|space|row|map)\b/i)) && !/this card/i.test(m[0])) {
    add({ type: 'moveTarget', scope: scopeFrom(m[1]), filter: m[1] });
  }
  if (/\bmove the top card of your deck to (?:your )?deck bottom/i.test(e) || /\bplace the bottom card of your deck on (?:the )?top/i.test(e)) add({ type: 'reorderDeck', mode: 'cycle' });

  /* ---------------- tokens ---------------- */
  if ((m = e.match(/\b(?:play|place)\s+(?:a\s+|an\s+)?["']([^"']+)["']\s*(?:\{[^}]*\})?\s*token/i))) add({ type: 'token', name: m[1] });
  else if ((m = e.match(/\b(?:play|place)\s+(?:a\s+|an\s+)?([^"'{.,;]+?)\s+token\b/i))) add({ type: 'token', name: m[1].trim() });

  /* ---------------- keywords / attacks ---------------- */
  if ((m = e.match(/\b(?:make|making|becomes?|become|give|grant|gives|grants)\s+([^.,;]{0,55}?)\b(aggressive|unstoppable|defender|retired)\b/i))) {
    add({ type: 'grantKeyword', kw: m[2].toLowerCase(), scope: scopeFrom(m[1]), filter: m[1] });
  } else if ((m = e.match(/\b(?:make|give|grant)\s+(?:it|this card)\s+(?:an?\s+)?(aggressive|unstoppable|defender|retired)\b/i))) {
    add({ type: 'grantKeyword', kw: m[1].toLowerCase(), scope: 'self' });
  }
  if (/^(?:this card|it|that card|the (?:chosen|target) card)\s+(?:must\s+)?attacks?\b/i.test(e) || /\bmust attack\b/i.test(e) || /\bforce\b[^.;]*\bto attack\b/i.test(e)) {
    add({ type: 'forcedAttack' });
  }

  /* ---------------- misc ---------------- */
  if (/\bnegate\b|\bprevent\b[^.;]*\b(?:kill|death|destroy|being killed|effect)\b/i.test(e)) add({ type: 'negate' });
  if (/\baugment\b/i.test(e)) add({ type: 'augment', scope: scopeFrom(e) });
  if (/\bflip this card over\b|\bflip it face down\b/i.test(e)) add({ type: 'flipSelf' });
  if (/\bdeactivated\b/i.test(e) && /\bis played\b/i.test(e)) add({ type: 'enterTapped' });

  if (!ops.length) add({ type: 'auto', text: t });

  const per = extractPerPhrase(e);
  for (const op of ops) {
    if (sc.cond && !op.cond) { op.cond = sc.cond; op.condNeg = sc.condNeg; }
    if (per && op.n != null && !op.per && ['damage', 'heal', 'draw', 'mill', 'buffTarget', 'debuffTarget', 'buffAll', 'debuffAll', 'addCounter', 'removeCounter', 'gainPower', 'discard', 'opponentDiscard', 'selfDamage'].includes(op.type)) {
      op.per = per;
    }
  }
  return ops;
}
