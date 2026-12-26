/* ==========================================================================
   FCG V3 — RULES ENGINE (part 2/5): effect text parser & card analysis
   ========================================================================== */
const LABEL_DEFS = [
  { pattern: 'ONCE PER EVERY OTHER TURN\\s*:', trigger: 'opt', uses: 1, either: true, label: 'Once Per Every Other Turn' },
  { pattern: 'ONCE PER OPPONENT\'?S TURN\\s*:', trigger: 'opt', uses: 1, label: "Once Per Opponent's Turn" },
  { pattern: 'ONCE PER EFFECT A TURN\\s*:', trigger: 'opt', uses: 1, label: 'Once Per Effect a Turn' },
  { pattern: 'ONCE PER EITHER TURN\\s*:', trigger: 'opt', uses: 1, either: true, label: 'Once Per Either Turn' },
  { pattern: 'TWICE PER TURN\\s*:', trigger: 'opt', uses: 2, label: 'Twice Per Turn' },
  { pattern: 'THRICE PER TURN\\s*:', trigger: 'opt', uses: 3, label: 'Thrice Per Turn' },
  { pattern: 'ONCE PER TURN\\s*:', trigger: 'opt', uses: 1, label: 'Once Per Turn' },
  { pattern: 'START AND END OF YOUR TURN\\s*:', trigger: 'startAndEnd', label: 'Start and End of Your Turn' },
  { pattern: 'START OF YOUR OPPONENT\'?S TURN\\s*:', trigger: 'startOpponentTurn', label: "Start of Opponent's Turn" },
  { pattern: 'START OF CARD OWNER\'?S TURN\\s*:', trigger: 'startTurn', label: "Start of Owner's Turn" },
  { pattern: 'START OF EITHER TURN\\s*:', trigger: 'startTurnAny', label: 'Start of Either Turn' },
  { pattern: 'START OF YOUR TURN\\s*:', trigger: 'startTurn', label: 'Start of Your Turn' },
  { pattern: 'END OF EITHER TURN\\s*:', trigger: 'endTurnAny', label: 'End of Either Turn' },
  { pattern: 'END OF YOUR TURN\\s*:', trigger: 'endTurn', label: 'End of Your Turn' },
  { pattern: 'WHEN THIS CARD DEACTIVATES OR IS KILLED\\s*:', trigger: 'whenKilled', label: 'When Deactivated or Killed' },
  { pattern: 'WHEN KILLED BY FIGHTING\\s*:', trigger: 'whenKilled', label: 'When Killed By Fighting' },
  { pattern: 'WHEN KILLED\\s*:', trigger: 'whenKilled', label: 'When Killed' },
  { pattern: 'WHEN PLAYED\\s*:', trigger: 'whenPlayed', label: 'When Played' },
  { pattern: 'AFTER ATTACKING OR BLOCKING\\s*:', trigger: 'afterAttacking', label: 'After Attacking/Blocking' },
  { pattern: 'AFTER ATTACKING\\s*:', trigger: 'afterAttacking', label: 'After Attacking' },
  { pattern: 'BEFORE ATTACKING\\s*:', trigger: 'beforeAttacking', label: 'Before Attacking' },
  { pattern: 'WHEN ATTACKING\\s*:', trigger: 'whenAttacking', label: 'When Attacking' },
  { pattern: 'WHEN BLOCKING\\s*:', trigger: 'whenBlocking', label: 'When Blocking' },
  { pattern: 'WHEN FIGHTING\\s*:', trigger: 'whenFighting', label: 'When Fighting' },
  { pattern: 'UPON VIRUS\\s*:', trigger: 'uponVirus', label: 'Upon Virus' },
  { pattern: 'WITH VIRUS\\s*:', trigger: 'withVirus', label: 'With Virus' },
  { pattern: 'UPON LIGHT\\s*:', trigger: 'uponLight', label: 'Upon Light' },
  { pattern: 'WITH LIGHT\\s*:', trigger: 'withLight', label: 'With Light' },
  { pattern: 'AGONY\\s*:', trigger: 'agony', label: 'Agony' },
  { pattern: 'REQUIREMENT\\s*:', trigger: 'requirement', label: 'Requirement' },
];

/* Locate the AGONY ability marker (tolerating typo variants such as ANGOY and
   a parenthetical reminder before the colon), ignoring filter text like
   {AGONY:}. Everything after that marker is the Agony body granted to the
   Master of the stack. */
function findAgonyMarker(text) {
  const s = String(text || '');
  const re = /\b(?:AGONY|ANGOY)\s*(?:\([^)]*\))?\s*:+/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const before = m.index > 0 ? s[m.index - 1] : '';
    if (before === '{' || before === '[' || before === '"' || before === "'") continue;
    return { index: m.index, end: m.index + m[0].length };
  }
  return null;
}
const LABEL_RE = new RegExp('(' + LABEL_DEFS.map(d => d.pattern).join('|') + ')', 'gi');

function splitClauses(text) {
  const clauses = [];
  const matches = [];
  LABEL_RE.lastIndex = 0;
  let m;
  while ((m = LABEL_RE.exec(text)) !== null) {
    const matched = m[0];
    // Ignore filter references such as {AGONY:} or {Defender} prose. A timing
    // label is only a label when it is not wrapped in quotes/braces/brackets.
    const prev = m.index > 0 ? text[m.index - 1] : '';
    if (prev === '{' || prev === '[' || prev === '"' || prev === "'") continue;
    let def = null;
    for (const d of LABEL_DEFS) {
      const r = new RegExp('^' + d.pattern + '$', 'i');
      if (r.test(matched)) { def = d; break; }
    }
    if (!def) continue;
    matches.push({ index: m.index, end: m.index + matched.length, def });
  }
  const passiveParts = [];
  if (!matches.length) {
    passiveParts.push(text);
  } else {
    if (matches[0].index > 0) passiveParts.push(text.slice(0, matches[0].index));
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const next = matches[i + 1];
      const body = text.slice(cur.end, next ? next.index : text.length).trim();
      if (!body) continue;
      if (cur.def.trigger === 'startAndEnd') {
        clauses.push({ trigger: 'startTurn', text: body, label: 'Start of Your Turn' });
        clauses.push({ trigger: 'endTurn', text: body, label: 'End of Your Turn' });
      } else {
        clauses.push({
          trigger: cur.def.trigger, text: body, label: cur.def.label,
          uses: cur.def.uses || 1, either: !!cur.def.either,
        });
      }
    }
  }
  const passive = passiveParts.join('\n').trim();
  return { clauses, passive };
}

function parseOpsLegacy(text) {
  const ops = [];
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return ops;
  const add = (op) => {
    if (!ops.some(o => o.type === op.type && JSON.stringify(o) === JSON.stringify(op))) ops.push(op);
  };
  let m;

  // Draws
  if ((m = t.match(/\beach player draws? (\d+|a|an|one|two|three) cards?/i))) add({ type: 'bothDraw', n: toNum(m[1]) });
  if ((m = t.match(/\b(?:your )?opponent draws? (\d+|a|an|one|two|three) cards?/i))) add({ type: 'opponentDraw', n: toNum(m[1]) });
  if (!/opponent draws?|each player draws?/i.test(t) && (m = t.match(/\bdraw (\d+|a|an|one|two|three) cards?\b/i))) {
    add({ type: 'draw', n: toNum(m[1]) });
  }
  // Power
  if ((m = t.match(/\bgain (\d+)%/i))) add({ type: 'gainPower', pct: parseInt(m[1], 10) });
  if ((m = t.match(/\bpay (\d+)%/i))) add({ type: 'payPower', pct: parseInt(m[1], 10) });
  if (/set the power to (?:exactly )?0%/i.test(t)) add({ type: 'setPower', value: 0 });
  // Health
  if ((m = t.match(/\bheal (\d+)/i))) add({ type: 'heal', n: parseInt(m[1], 10) });
  if ((m = t.match(/\bdeal (\d+) damage/i))) add({ type: 'damage', n: parseInt(m[1], 10) });
  if ((m = t.match(/\btake (\d+) damage/i))) add({ type: 'selfDamage', n: parseInt(m[1], 10) });
  // JP counters
  if ((m = t.match(/this card has \+(\d+) JP/i))) add({ type: 'buffSelf', n: parseInt(m[1], 10) });
  if ((m = t.match(/add (?:a )?\+(\d+) JP counter to this card/i))) add({ type: 'buffSelf', n: parseInt(m[1], 10) });
  if ((m = t.match(/add (\d+|one|two|three|four|five|six|seven|eight|nine|ten) \+1 JP counters? (?:on|to) this card/i))) {
    add({ type: 'buffSelf', n: toNum(m[1]) });
  }
  if ((m = t.match(/add (?:a )?\+(\d+) JP counter to all of your ([^.\n]+)/i))) {
    add({ type: 'buffAll', filter: m[2].replace(/"/g, '').replace(/\s+cards?.*$/i, '').trim(), n: parseInt(m[1], 10) });
  }
  if ((m = t.match(/add (?:a )?-(\d+) JP counter (?:on|to) (?:a|an|target|any) (?:card|character)/i))) {
    add({ type: 'debuffTarget', n: parseInt(m[1], 10) });
  }
  // Named counters
  const skipJp = (s) => /JP/i.test(s);
  if ((m = t.match(/add (?:a |an )?"?([A-Za-z][A-Za-z ]*?)"? counters? (?:to|on) ([^.\n]+)/i)) && !skipJp(m[0])) {
    const tail = m[2];
    let scope = 'target';
    if (/this card/i.test(tail)) scope = 'self';
    else if (/every card you control|all of your|each of your/i.test(tail)) scope = 'allOwn';
    else if (/2 different cards|two different cards/i.test(tail)) scope = 'multi';
    add({ type: 'addCounter', name: m[1].trim(), n: 1, scope });
  }
  if ((m = t.match(/add (\d+) "?([A-Za-z][A-Za-z ]*?)"? counters? (?:to|on) ([^.\n]+)/i)) && !skipJp(m[0])) {
    const tail = m[3];
    let scope = 'target';
    if (/this card/i.test(tail)) scope = 'self';
    else if (/every card you control|all of your|each of your/i.test(tail)) scope = 'allOwn';
    else if (/2 different cards|two different cards/i.test(tail)) scope = 'multi';
    add({ type: 'addCounter', name: m[2].trim(), n: parseInt(m[1], 10), scope });
  }
  if ((m = t.match(/remove (?:a |an )?(?:\d+ )?"?([A-Za-z][A-Za-z ]*?)"? counters?/i)) && !skipJp(m[0])) {
    add({ type: 'removeCounter', name: m[1].trim(), n: 1 });
  }
  // Tap / ready
  if (/deactivate this card/i.test(t)) add({ type: 'deactivateSelf' });
  else if (/\bdeactivate (?:a|an|target|any)\b/i.test(t)) add({ type: 'deactivateTarget' });
  if (/reactivate this card/i.test(t)) add({ type: 'reactivateSelf' });
  else if (/\breactivate\b/i.test(t)) add({ type: 'reactivateTarget' });
  // Destroy / kill
  if (/(?:destroy|kill) this card/i.test(t)) add({ type: 'destroySelf' });
  else if (/\b(?:destroy|kill) (?:a|an|target|any)\b[^.\n]{0,50}?\b(?:card|character|token)/i.test(t)) add({ type: 'destroyTarget' });
  // Discard / mill
  if ((m = t.match(/\bdiscard (?:the )?top (\d+|a|an|one|two|three) cards? of your deck/i))) add({ type: 'mill', n: toNum(m[1]) });
  else if ((m = t.match(/\bdiscard (?:a|an|one|\d+) cards? from (?:your )?deck/i))) add({ type: 'mill', n: toNum(m[1]) });
  if ((m = t.match(/\bdiscard (\d+) cards? from (?:your )?hand/i))) add({ type: 'discard', n: parseInt(m[1], 10) });
  else if (/\bdiscard (?:a|one) card from (?:your )?hand/i.test(t)) add({ type: 'discard', n: 1 });
  if ((m = t.match(/\b(?:opponent|they) (?:must )?discards? (\d+|a|an|one|two|three) cards?/i))) add({ type: 'opponentDiscard', n: toNum(m[1]) });
  // Tokens
  if ((m = t.match(/\b(?:play|place) (?:a |an )?"?([^"{.\n]+?)"? (?:token|\{token\})/i))) add({ type: 'token', name: m[1].trim() });
  // Archive / reveal
  if (/\barchive\b/i.test(t)) {
    const am = t.match(/\barchive (?:the )?(?:top )?(\d+|a|one|two|three)?\s*cards?/i);
    add({ type: 'archive', n: am ? toNum(am[1] || 1) : 1 });
  } else if (/\breveal the top (\d+|a|one|two|three) cards?/i.test(t)) {
    const rm = t.match(/\breveal the top (\d+|a|one|two|three) cards?/i);
    add({ type: 'reveal', n: toNum(rm[1]) });
  }
  // Return self to hand
  if (/return this card to (?:your )?hand/i.test(t)) add({ type: 'returnSelf' });
  // Salvage retrieval
  if (/from (?:your )?salvage/i.test(t) && /\b(?:play|add|return|put)\b/i.test(t)) add({ type: 'salvageTop', n: 1 });
  return ops;
}

/* Every clause is resolved automatically; this helper is retained only for
   backwards compatibility with older call sites. */
function isSimpleClause() { return true; }

function detectKeywords(card, text) {
  const kw = {
    aggressive: false, unstoppable: false, retired: false, defender: false,
    persistent: false, archive: false, bizarre: false, scrap: false,
    agony: false, giant: false, hoax: false, wearable: false, augment: false,
  };
  kw.aggressive = /(^|\n)\s*aggressive\b/i.test(text) || /aggressive\s*\(this card (?:can|may) attack/i.test(text);
  kw.unstoppable = /(^|\n)\s*unstoppable\b/i.test(text) || /unstoppable\s*\(this card can't be blocked/i.test(text);
  kw.retired = /(^|\n)\s*retired\b/i.test(text) || /retired\s*\(this card can't attack/i.test(text);
  kw.defender = /(^|\n)\s*defender\b/i.test(text) || /defender\s*\(this card (?:can )?block/i.test(text);
  kw.persistent = /(^|\n)\s*pers(?:is|i[sn])tent\b/i.test(text) || /persistent\s*\(/i.test(text);
  kw.archive = /\barchive\b/i.test(text);
  // Ignore bracketed/trait references such as [Bizarre] or {BIzaRRE} when
  // deciding whether the card itself carries the keyword.
  const plainText = text.replace(/\{[^}]*\}|\[[^\]]*\]/g, ' ');
  kw.bizarre = /(?:^|[.,\n]\s*|\s)bizarre\b/i.test(plainText) && /\bbizarre\b/i.test(plainText);
  kw.scrap = /(^|\n)\s*SCRAP\b/i.test(text) || /\bSCRAP this card\b/i.test(text);
  kw.agony = /\bagony\b/i.test(text);
  kw.giant = /(^|[.,\n]\s*)giant\b/i.test(plainText);
  kw.hoax = /\bhoax\b/i.test(text);
  kw.wearable = /costume/i.test(card.type || '') || /\bworn by\b|\bwearable\b/i.test(text);
  kw.augment = /\baugment\b/i.test(text);
  return kw;
}

function analyzeCard(card) {
  if (!card) {
    return { keywords: {}, clauses: [], triggers: {}, passive: '', cantAttack: true, immuneEffects: false, ops: [] };
  }
  if (ANALYSIS_CACHE.has(card.id)) return ANALYSIS_CACHE.get(card.id);
  const text = String(card.effect || '').replace(/\r/g, '');
  const keywords = detectKeywords(card, text);
  const marker = findAgonyMarker(text);
  const activeText = marker ? text.slice(0, marker.index) : text;
  const agonyBody = marker
    ? text.slice(marker.end).replace(/\b(?:AGONY|ANGOY)\s*(?:\([^)]*\))?\s*:+/gi, '').trim()
    : '';
  const { clauses, passive } = splitClauses(activeText);
  if (agonyBody) {
    const agonyClause = {
      trigger: 'agony', label: 'Agony', uses: 1,
      text: agonyBody, ops: parseOps(agonyBody),
    };
    agonyClause._idx = clauses.length;
    clauses.push(agonyClause);
  }
  const triggers = {
    whenPlayed: [], whenKilled: [], startTurn: [], startTurnAny: [], startOpponentTurn: [],
    endTurn: [], endTurnAny: [], opt: [], scrap: [], uponVirus: [], uponLight: [],
    whenAttacking: [], beforeAttacking: [], afterAttacking: [], whenBlocking: [], whenFighting: [],
    withVirus: [], withLight: [], agony: [], requirement: [],
  };
  for (const cl of clauses) {
    cl.ops = parseOps(cl.text);
    cl.scrap = /\bscrap this (?:card|character|one)\b/i.test(cl.text);
    if (!triggers[cl.trigger]) triggers[cl.trigger] = [];
    triggers[cl.trigger].push(cl);
  }
  clauses.forEach((cl, i) => { cl._idx = i; });
  // SCRAP abilities live in the passive prefix (e.g. "SCRAP this card- ...")
  const scrapLines = passive.split('\n').filter(l => /\bSCRAP\b/i.test(l));
  if (scrapLines.length) {
    const scrapText = scrapLines.join(' ');
    const scrapOps = parseOps(scrapText);
    const scrapClause = {
      trigger: 'opt', label: 'Scrap', uses: 1, text: scrapText,
      ops: scrapOps, scrap: true,
    };
    scrapClause._idx = clauses.length;
    clauses.push(scrapClause);
    triggers.opt.push(scrapClause);
    triggers.scrap.push(scrapClause);
  }
  const analysis = {
    id: card.id,
    keywords,
    clauses,
    triggers,
    passive,
    ops: parseOps(passive),
    cantAttack: keywords.retired || /\b(?:can(?:'t|not)|won't) attack\b(?![^.]*\b(?:unless|if|while|directly|without)\b)/i.test(text),
    immuneEffects: /can(?:'t|not) be (?:removed from play|destroyed) by (?:card )?effects/i.test(text),
    cannotBeKilledByEffects: /can(?:'t|not) be (?:removed from play|destroyed) by (?:card )?effects/i.test(text),
  };
  ANALYSIS_CACHE.set(card.id, analysis);
  return analysis;
}

function isCustomizationCard(card) {
  if (!card) return false;
  return /customization/i.test(card.type || '');
}

function isOneShotCustomization(card) {
  if (!isCustomizationCard(card)) return false;
  const a = analyzeCard(card);
  if (a.keywords.augment) return false;
  return !a.keywords.persistent;
}

function allowedZones(card) {
  if (!card) return [];
  const type = card.type || '';
  const a = analyzeCard(card);
  if (a.keywords.augment || /costume/i.test(type) || a.keywords.wearable || /\bcan be WORN by\b/i.test(card.effect || '') ||
      /must be played on a card that can(?: it can)? WEAR/i.test(card.effect || '')) return ['attach'];
  if (isCustomizationCard(card) || (a.keywords.persistent && card.jp == null)) return ['persistent'];
  const raw = String(card.map || '').toLowerCase();
  const tokens = raw.split(/[\/,]/).map(s => s.trim().replace(/_/g, ' ')).filter(Boolean);
  const zones = new Set();
  for (const tk of tokens) {
    if (tk === 'off map') zones.add('offMap');
    else if (tk === 'left hall') zones.add('leftHall');
    else if (tk === 'right hall') zones.add('rightHall');
    else if (tk === 'vent') zones.add('vent');
    else if (tk.includes('front')) { LANES.forEach(z => zones.add(z)); }
    else if (tk === 'halls') { zones.add('leftHall'); zones.add('rightHall'); }
    else if (tk.includes('office')) {
      if (tk.includes('left office')) zones.add('office');
      else if (tk.includes('right office')) zones.add('office2');
      else { zones.add('office'); zones.add('office2'); }
    }
    else if (tk === 'left side') { zones.add('leftHall'); zones.add('office'); }
    else if (tk === 'right side') { zones.add('rightHall'); zones.add('office2'); }
    else if (tk === 'omni' || tk === 'uber' || tk.includes('omni')) { LANES.forEach(z => zones.add(z)); zones.add('office'); zones.add('office2'); zones.add('offMap'); }
    else if (tk.startsWith('opponent')) {
      if (tk.includes('vent')) zones.add('vent');
      else if (tk.includes('front')) LANES.forEach(z => zones.add(z));
      else { LANES.forEach(z => zones.add(z)); zones.add('office'); zones.add('office2'); }
    }
  }
  if (!zones.size) zones.add('offMap');
  return Array.from(zones);
}

function canAttack(state, inst, opts = {}) {
  if (!inst || state.phase !== 'playing' || state.winner !== null) return false;
  if (inst.owner !== state.active) return false;
  const dual = typeof withVirusDualActive === 'function' && withVirusDualActive(state, inst);
  if (inst.tapped && !dual) return false;
  if (dual) {
    const used = inst.flags && inst.flags.dualAttacksTurn === state.turnSerial ? (inst.flags.dualAttacks || 0) : 0;
    if (used >= 2) return false;
  }
  const zone = effectiveZoneOf(state, inst);
  if (!LANES.includes(zone) && !isOfficeZone(zone)) return false;
  const card = getCard(inst.cardId);
  if (!card) return false;
  const a = analyzeCard(card);
  const kw = getKeywords(state, inst);
  const text = typeof effectiveRuleText === 'function' ? effectiveRuleText(state, inst) : (card.effect || '');
  if (kw.retired && !opts.ignoreRetired) return false;
  if (inst.flags && inst.flags.frostedLocked) return false;
  if (inst.flags && inst.flags.cantAttack && !opts.ignoreRetired) return false;
  if (a.cantAttack && !opts.ignoreRetired) return false;
  if (/\b(?:this card|it) won't attack\b/i.test(text)) return false;
  if (/can't attack under any conditions/i.test(text)) return false;
  if (/can't attack or block normally/i.test(text) && !opts.ignoreRetired) return false;
  if (inst.enteredTurn === state.turnSerial && !kw.aggressive) return false;
  const hasVirus = ((inst.counters || {}).virus || 0) > 0;
  const isWorn = inst.zone === 'wearable' || !!outerWearable(inst);
  if (/can't attack unless (?:it being WORN or )?has a Virus/i.test(text) && !(hasVirus || isWorn)) return false;
  if (/can't attack unless (?:it being )?WORN/i.test(text) && !isWorn) return false;
  if (/this card can only attack if it has a "Virus" counter/i.test(text) && !hasVirus) return false;
  if (/This card has two modes- "Lights On" & "Lights Off"/i.test(text) && inst.flags && inst.flags.lightsOff === false) return false;
  const opp = state.players[oppOf(inst.owner)];
  if (/can't (?:block or )?attack if there are less then 2 card on your opponent's map/i.test(text)) {
    const n = allInPlay(state, oppOf(inst.owner)).filter(x => !isAttachedZone(x.zone)).length;
    if (n < 2) return false;
  }
  if (/can't attack unless there's a deactivated card in your opponent's office/i.test(text)) {
    if (!OFFICE_ZONES.some(z => opp.slots[z] && opp.slots[z].tapped)) return false;
  }
  if (/cannot attack while it has counters/i.test(text)) {
    const tot = Object.values(inst.counters || {}).reduce((x, y) => x + y, 0) + (inst.jpCounters || 0);
    if (tot > 0) return false;
  }
  if (/can't attack or block unless you discard a card/i.test(text) && !(state.players[inst.owner].hand.length > 0)) return false;
  if (/can't attack unless an effect/i.test(text) && !opts.ignoreRetired) return false;
  if (/cannot attack if there's an active card in its path/i.test(text) || /can't attack while there's an active card in its path/i.test(text)) {
    const pathBlocked = (lane) => {
      const z = OPPOSING_LANE[lane] || lane;
      const front = opp.slots[z];
      if (typeof laneBlockerFor === 'function' ? laneBlockerFor(state, front) : (front && !front.tapped)) return true;
      return OFFICE_ZONES.some(o => {
        const s = opp.slots[o];
        return typeof laneBlockerFor === 'function' ? laneBlockerFor(state, s) : (s && !s.tapped);
      });
    };
    if (isOfficeZone(zone)) {
      if (!LANES.some(lane => !pathBlocked(lane))) return false;
    } else if (pathBlocked(zone)) return false;
  }
  return true;
}

function describeCardType(card) {
  if (!card) return '';
  const t = card.type || 'Character';
  if (/customization|location/i.test(t)) return 'Customization';
  if (/costume/i.test(t)) return 'Costume / Wearable';
  if (/program|virus/i.test(t)) return 'Program / Virus';
  if (/game/i.test(t)) return 'Game';
  if (/spirit/i.test(t)) return 'Spirit';
  if (/puppet/i.test(t)) return 'Puppet';
  if (/animatronic|amalgam|springlock|illusion|human|plush|toon|cyborg|android|abomination/i.test(t)) return 'Character';
  return t || 'Character';
}

function keywordTags(card) {
  if (!card) return [];
  const a = analyzeCard(card);
  const tags = [];
  const map = [
    ['aggressive', 'Aggressive'], ['unstoppable', 'Unstoppable'], ['retired', 'Retired'],
    ['defender', 'Defender'], ['persistent', 'Persistent'], ['archive', 'Archive'],
    ['bizarre', 'Bizarre'], ['scrap', 'Scrap'], ['agony', 'Agony'], ['giant', 'Giant'],
    ['hoax', 'Hoax'], ['wearable', 'Wearable'],
  ];
  for (const [k, label] of map) if (a.keywords[k]) tags.push(label);
  return tags;
}
