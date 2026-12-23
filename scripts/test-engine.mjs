#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const engineDir = path.join(ROOT, 'src', 'engine');
const files = fs.readdirSync(engineDir).filter(f => f.endsWith('.js')).sort();
const code = files.map(f => fs.readFileSync(path.join(engineDir, f), 'utf8')).join('\n');
new Function('root', code)(globalThis);
const E = globalThis.FCGEngine;
const cards = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cards.json'), 'utf8'));
E.initCards(cards);

let failures = 0;
function assert(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// --- analysis ---
const freddy = cards.find(c => c.id === 'c0001');
const a = E.analyzeCard(freddy);
console.log('Freddy keywords:', a.keywords, 'clauses:', a.clauses.map(c => [c.trigger, c.label, c.simple, c.ops]));
assert(a.clauses.some(c => c.trigger === 'opt'), 'Freddy has OPT clause');

const chica = cards.find(c => c.name === 'Chica' && !c.altArt && c.number === '003');
const ca = E.analyzeCard(chica);
console.log('Chica:', ca.clauses.map(c => [c.trigger, c.simple, c.ops]));
assert(ca.clauses.some(c => c.trigger === 'opt' && c.ops.some(o => o.type === 'heal')), 'Chica OPT heal parsed');

const puppet = cards.find(c => c.name.startsWith('The Puppet'));
const pa = E.analyzeCard(puppet);
console.log('Puppet:', pa.keywords, pa.clauses.map(c => [c.trigger, c.simple, c.ops]));
assert(pa.keywords.unstoppable, 'Puppet unstoppable');
assert(pa.clauses.some(c => c.trigger === 'whenPlayed' && c.ops.some(o => o.type === 'addCounter' && o.name === 'Music Box' && o.n === 15)), 'Puppet when played 15 Music Box');

const wchica = cards.find(c => c.name === 'Withered Chica' && !c.altArt);
const wa = E.analyzeCard(wchica);
console.log('Withered Chica:', wa.keywords, wa.clauses.map(c => [c.trigger, c.simple, c.ops]));
assert(wa.keywords.defender, 'Withered Chica defender');

// --- deck validation ---
const deck40 = [];
const pool = cards.filter(c => c.power != null && !c.token && !c.altArt && c.number && !isNaN(parseInt(c.number)) && c.stars === 1);
for (let i = 0; i < 14 && deck40.length < 40; i++) {
  const c = pool[i];
  for (let k = 0; k < 3 && deck40.length < 40; k++) deck40.push(c.id);
}
console.log('deck40', deck40.length, E.validateDeck(deck40, 'standard'), E.validateDeck(deck40, 'limited').credits);
assert(E.validateDeck(deck40, 'standard').valid, '40-card common deck valid standard');
assert(E.validateDeck(deck40, 'limited').valid, '40-card common deck valid limited');

// --- match flow ---
const state = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
assert(state.phase === 'mulligan', 'starts in mulligan');
E.mulligan(state, 0, false);
E.mulligan(state, 1, false);
assert(state.phase === 'playing' && state.active === 0 && state.turn === 1, 'turn 1 P1 begins');

// Force known hands for deterministic test
const P1 = state.players[0];
P1.hand = [chica.id, freddy.id, cards.find(c => c.name === 'Funtime Freddy' && !c.altArt).id];
state.gauge = -3; // P1 leverage: 30% on P1's side
const resPlay = E.playCard(state, 0, 0, 'rightHall');
console.log('play chica:', resPlay.ok, state.gauge, state.active, state.log.slice(-6).map(l => l.text));
assert(resPlay.ok, 'play Chica');
assert(state.gauge === 0, 'gauge moves -30% -> 0% after 30% cost');
assert(state.active === 0, 'P1 retains turn (gauge at 0%)');

const chicaInst = state.players[0].slots.rightHall;
const ab = E.activateAbility(state, 0, chicaInst.uid, E.analyzeCard(chica).clauses.findIndex(c => c.trigger === 'opt'));
console.log('chica ability:', ab);
assert(ab.ok, 'activate Chica heal');
const ab2 = E.activateAbility(state, 0, chicaInst.uid, E.analyzeCard(chica).clauses.findIndex(c => c.trigger === 'opt'));
assert(!ab2.ok, 'Chica OPT cannot be used twice per turn');

// play Freddy to occupied rightHall -> should fail
const resPlay2 = E.playCard(state, 0, 0, 'rightHall');
console.log('play freddy occupied:', resPlay2);
assert(!resPlay2.ok, 'occupied lane rejected');
// Play Funtime Freddy (halls) cost 60 -> gauge 0+6=+6 crosses -> pass to P2
const resPlay3 = E.playCard(state, 0, 1, 'leftHall');
console.log('play funtime freddy:', resPlay3.ok, 'gauge', state.gauge, 'active', state.active, 'turn', state.turn);
assert(resPlay3.ok && state.gauge === 6 && state.active === 1, 'crossing power passes turn to P2');

// --- combat direct hit / fight ---
state.players[1].hand = [chica.id];
const p2play = E.playCard(state, 1, 0, 'rightHall');
console.log('p2 play chica:', p2play.ok, state.gauge, state.active);
assert(p2play.ok && state.gauge === 3 && state.active === 1, 'P2 at +60% spends 30% -> +30%, retains turn');
// Make P1's Chica tapped so P2 Chica attacks rightHall -> office? P1 office empty -> direct hit on P1
state.players[0].slots.rightHall.tapped = true;
const p2chica = state.players[1].slots.rightHall;
p2chica.enteredTurn = 0; // not summoning sick
const atk = E.resolveAttack(state, p2chica.uid, 'rightHall');
console.log('p2 attack:', atk, 'health', state.health);
assert(atk.ok && atk.outcome === 'direct' && state.health === -1, 'direct hit moves health to -1 (P1 damage)');

// --- fight test ---
state.phase = 'playing'; state.active = 0; state.winner = null; state.health = 0;
state.turnSerial = 99;
const p1Inst = state.players[0].slots.rightHall; // Chica tapped; ready it
p1Inst.tapped = false; p1Inst.enteredTurn = 1;
// P2 has Chica jp 2 in rightHall; make P1 Chica attack: tie jp 2 vs 2 -> both destroyed
state.players[0].slots.vent = null;
const p2Inst = state.players[1].slots.rightHall;
p2Inst.enteredTurn = 1; p2Inst.tapped = false;
// Put P1 Chica in vent and P2 Chica in vent to fight
state.players[0].slots.rightHall = null;
state.players[1].slots.rightHall = null;
p1Inst.zone = 'vent'; state.players[0].slots.vent = p1Inst;
p2Inst.zone = 'vent'; state.players[1].slots.vent = p2Inst;
const fight = E.resolveAttack(state, p1Inst.uid, 'vent');
console.log('fight tie:', fight, state.players[0].slots.vent, state.players[1].slots.vent);
assert(fight.outcome === 'tie' && !state.players[0].slots.vent && !state.players[1].slots.vent, 'JP tie destroys both');

// --- AI turn loop ---
const st2 = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'ai', format: 'standard' });
E.mulligan(st2, 0, false);
E.mulligan(st2, 1, E.aiMulliganDecision(st2, 1));
assert(st2.phase === 'playing' && st2.active === 0, 'AI match starts P1');
// force end P1 turn to give AI turn
E.endTurn(st2, false);
assert(st2.active === 1, 'P2 AI turn');
let steps = 0;
while (st2.phase === 'playing' && st2.active === 1 && steps < 40) {
  const r = E.aiStep(st2);
  steps++;
  if (r.done) break;
}
console.log('AI steps:', steps, 'active:', st2.active, 'phase:', st2.phase, 'gauge:', st2.gauge, 'health:', st2.health);
console.log(st2.log.slice(-25).map(l => `[${l.kind}] ${l.text}`).join('\n'));
assert(st2.phase === 'gameover' || st2.active === 0, 'AI completes turn and passes back to P1');

// --- log timestamps + concede ---
const st3 = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'ai', format: 'standard' });
assert(st3.log.length > 0 && st3.log.every(l => typeof l.ts === 'number' && l.ts > 0), 'all log entries carry numeric ts');
const beforeTs = st3.log[0].ts;
const concedeRes = E.concede(st3, 0);
assert(concedeRes.ok && st3.phase === 'gameover' && st3.winner === 1 && st3.winReason === 'concede', 'concede sets opponent winner with reason');
const lastLog = st3.log[st3.log.length - 1];
assert(lastLog.kind === 'gameover' && /concedes/i.test(lastLog.text), 'concede logged as gameover');
assert(typeof lastLog.ts === 'number' && lastLog.ts >= beforeTs, 'concede log has timestamp');
assert(!E.concede(st3, 1).ok, 'cannot concede after gameover');
assert(!E.concede(st3, 5).ok, 'invalid player rejected');
const st4 = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
E.mulligan(st4, 0, false); E.mulligan(st4, 1, false);
const c2 = E.concede(st4, 1);
assert(c2.ok && st4.winner === 0 && st4.winReason === 'concede', 'P2 concede awards P1');

// --- automatic engine: every clause resolves, no manual adjudication ---
let missingOps = 0;
for (const c of cards) {
  if (c.altArt) continue;
  const an = E.analyzeCard(c);
  for (const cl of an.clauses) if (!cl.ops || !cl.ops.length) missingOps++;
}
assert(missingOps === 0, `every clause parses to >=1 op (${missingOps} missing)`);

const condOps = E.parseOps('If you control a [Springlock] card- Draw 1');
assert(condOps.length === 1 && condOps[0].type === 'draw' && !!condOps[0].cond, 'conditional clause keeps condition');
const stc = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
E.mulligan(stc, 0, false); E.mulligan(stc, 1, false);
const handBefore = stc.players[0].hand.length;
E.executeOps(stc, 0, condOps, stc.players[0].slots.leftHall || null, {});
assert(stc.players[0].hand.length === handBefore, 'condition false -> effect skipped');

const perOps = E.parseOps('Draw 1 for each card in your salvage');
assert(perOps[0] && perOps[0].per, 'for-each scaling captured');
const stp = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
E.mulligan(stp, 0, false); E.mulligan(stp, 1, false);
stp.players[0].discard = [deck40[0], deck40[1], deck40[2]];
const hb = stp.players[0].hand.length;
E.executeOps(stp, 0, perOps, null, {});
assert(stp.players[0].hand.length === hb + 3, 'for-each draws scaled cards');

const coinOps = E.parseOps('Flip a coin- if heads draw 1- if tails gain 10%');
assert(coinOps[0] && coinOps[0].type === 'auto' && coinOps[0].mode === 'coin', 'coin clause delegated to auto');
const stcoin = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
E.mulligan(stcoin, 0, false); E.mulligan(stcoin, 1, false);
const realRandom = Math.random;
Math.random = () => 0.1; // heads
const hcBefore = stcoin.players[0].hand.length;
E.executeOps(stcoin, 0, coinOps, null, {});
Math.random = realRandom;
assert(stcoin.players[0].hand.length === hcBefore + 1, 'coin flip resolves heads branch automatically');

const choiceOps = E.parseOps('Choose one of the following: *Draw 2 cards *Discard 2 cards from your hand');
assert(choiceOps[0] && choiceOps[0].type === 'auto' && choiceOps[0].mode === 'choice', 'choice clause delegated to auto');
const stch = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
E.mulligan(stch, 0, false); E.mulligan(stch, 1, false);
const chBefore = stch.players[0].hand.length;
E.executeOps(stch, 0, choiceOps, null, {});
assert(stch.players[0].hand.length === chBefore + 2, 'choice picks beneficial option automatically');

let manualHits = 0, execErrors = 0;
for (const c of cards) {
  if (c.altArt || c.token) continue;
  const an = E.analyzeCard(c);
  if (!an.clauses.length) continue;
  const stm = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
  E.mulligan(stm, 0, false); E.mulligan(stm, 1, false);
  const inst = { uid: 'i' + (stm.nextUid++), cardId: c.id, owner: 0, zone: 'leftHall', tapped: false, jpCounters: 0, tempJp: 0, counters: {}, wearables: [], stacks: [], enteredTurn: stm.turnSerial, optUses: {}, flags: {}, hostUid: null };
  stm.players[0].slots.leftHall = inst;
  try {
    for (let i = 0; i < an.clauses.length; i++) {
      const cl = an.clauses[i];
      if (cl.trigger === 'opt') E.activateAbility(stm, 0, inst.uid, i, {});
      else E.executeOps(stm, 0, cl.ops, inst, {});
      if (stm.phase !== 'playing' || stm.winner !== null) break;
    }
  } catch (err) { execErrors++; }
  for (const l of stm.log) if (l.kind === 'manual' || /\[Manual\]/.test(l.text)) manualHits++;
}
assert(execErrors === 0, `all clauses execute without errors (${execErrors} errors)`);
assert(manualHits === 0, 'no [Manual] log entries produced by any card clause');

// exposed API sanity
assert(typeof E.activateAbility === 'function' && typeof E.executeOps === 'function', 'automatic engine API exposed');
assert(E.resolveManualClause === undefined && E.applyManualAction === undefined, 'manual resolution API removed');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
