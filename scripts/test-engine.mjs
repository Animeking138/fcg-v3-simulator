#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const engineDir = path.join(ROOT, 'src', 'engine');
const files = fs.readdirSync(engineDir).filter(f => f.endsWith('.js')).sort();
const code = files.map(f => fs.readFileSync(path.join(engineDir, f), 'utf8')).join('\n');
new Function('root', code)(globalThis);
const E = globalThis.FCGEngine;
const cards = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cards.json'), 'utf8'));
E.initCards(cards);
const nonAlt = cards.filter(c => !c.altArt);

let failures = 0;
function assert(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// --- helpers ---
const byName = re => nonAlt.find(c => re instanceof RegExp ? re.test(c.name) : c.name === re);
const byExact = name => nonAlt.find(c => c.name === name);
const byType = re => nonAlt.find(c => c.power != null && !c.token && re.test(c.type || ''));
const byDesign = re => nonAlt.find(c => c.power != null && !c.token && re.test(c.design || ''));
const deck40 = [];
const pool = cards.filter(c => c.power != null && !c.token && !c.altArt && c.number && !isNaN(parseInt(c.number)) && c.stars === 1);
for (let i = 0; i < 14 && deck40.length < 40; i++) {
  for (let k = 0; k < 3 && deck40.length < 40; k++) deck40.push(pool[i].id);
}
let uidSeq = 0;
function mkInst(st, cardId, p, zone = 'offMap', opts = {}) {
  const inst = {
    uid: 't' + (++uidSeq), cardId, owner: p, zone, tapped: false, jpCounters: 0, tempJp: 0,
    counters: {}, wearables: [], stacks: [], enteredTurn: Math.max(0, st.turnSerial - 1),
    optUses: {}, flags: {}, hostUid: null, ...opts,
  };
  if (zone === 'offMap') st.players[p].offMap.push(inst);
  else if (zone === 'persistent') st.players[p].persistent.push(inst);
  else if (zone === 'wearable') {
    const host = opts.host || null;
    inst.zone = 'wearable';
    if (host) { inst.hostUid = host.uid; host.wearables.push(inst); }
  } else st.players[p].slots[zone] = inst;
  return inst;
}
function freshMatch() {
  const st = E.createMatch({ p1Deck: deck40.slice(), p2Deck: deck40.slice(), mode: 'hotseat', format: 'standard' });
  E.mulligan(st, 0, false);
  E.mulligan(st, 1, false);
  st.players[0].hand = [];
  st.players[1].hand = [];
  st.players[0].deck = deck40.slice();
  st.players[1].deck = deck40.slice();
  st.gauge = 0;
  st.health = 0;
  st.phase = 'playing';
  st.active = 0;
  st.winner = null;
  st.actionSpent = false;
  st.endTurnAfterResolve = false;
  return st;
}

// --- analysis ---
const freddy = cards.find(c => c.id === 'c0001');
const a = E.analyzeCard(freddy);
assert(a.clauses.some(c => c.trigger === 'opt'), 'Freddy has OPT clause');
const chica = cards.find(c => c.name === 'Chica' && !c.altArt && c.number === '003');
const ca = E.analyzeCard(chica);
assert(ca.clauses.some(c => c.trigger === 'opt' && c.ops.some(o => o.type === 'heal')), 'Chica OPT heal parsed');
const puppet = cards.find(c => c.name.startsWith('The Puppet'));
const pa = E.analyzeCard(puppet);
assert(pa.keywords.unstoppable, 'Puppet unstoppable');
assert(pa.clauses.some(c => c.trigger === 'whenPlayed' && c.ops.some(o => o.type === 'addCounter' && o.name === 'Music Box' && o.n === 15)), 'Puppet when played 15 Music Box');
const wchica = cards.find(c => c.name === 'Withered Chica' && !c.altArt);
const wa = E.analyzeCard(wchica);
assert(wa.keywords.defender, 'Withered Chica defender');
assert(E.isOfficeZone('office') && E.isOfficeZone('office2') && E.OFFICE_ZONES.length === 2, 'two office zones');
assert(E.OPPOSING_LANE.leftHall === 'rightHall' && E.OPPOSING_LANE.rightHall === 'leftHall' && E.OPPOSING_LANE.vent === 'vent', 'mirrored lane map');
assert(E.costTier(-10) === 'neg' && E.costTier(0) === 'zero' && E.costTier(20) === 'low' && E.costTier(50) === 'mid' && E.costTier(80) === 'high' && E.costTier(100) === 'max', 'cost tiers');

// --- deck validation ---
assert(E.validateDeck(deck40, 'standard').valid, '40-card common deck valid standard');
assert(E.validateDeck(deck40, 'limited').valid, '40-card common deck valid limited');

// --- match flow, turn 1 draw skip ---
const state = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'hotseat', format: 'standard' });
assert(state.phase === 'mulligan', 'starts in mulligan');
E.mulligan(state, 0, false);
E.mulligan(state, 1, false);
assert(state.phase === 'playing' && state.active === 0 && state.turn === 1, 'turn 1 P1 begins');
assert(state.players[0].hand.length === 5, 'P1 skipped Turn 1 draw (still 5 cards)');
assert(/skips the Turn 1 draw/i.test(state.log.map(l => l.text).join('\n')), 'turn 1 draw skip logged');

const P1 = state.players[0];
P1.hand = [chica.id, freddy.id, byExact('Funtime Freddy').id];
state.gauge = -3;
const resPlay = E.playCard(state, 0, 0, 'rightHall');
assert(resPlay.ok, 'play Chica');
assert(state.gauge === 0, 'gauge moves -30% -> 0% after 30% cost');
assert(state.active === 0, 'P1 retains turn (gauge at 0%)');
const chicaInst = state.players[0].slots.rightHall;
const ab = E.activateAbility(state, 0, chicaInst.uid, E.analyzeCard(chica).clauses.findIndex(c => c.trigger === 'opt'));
assert(ab.ok, 'activate Chica heal');
const ab2 = E.activateAbility(state, 0, chicaInst.uid, E.analyzeCard(chica).clauses.findIndex(c => c.trigger === 'opt'));
assert(!ab2.ok, 'Chica OPT cannot be used twice per turn');
const resPlay2 = E.playCard(state, 0, 0, 'rightHall');
assert(!resPlay2.ok, 'occupied lane rejected');
const resPlay3 = E.playCard(state, 0, 1, 'leftHall');
assert(resPlay3.ok && state.gauge === 6 && state.active === 1, 'crossing power passes turn to P2');
assert(state.players[1].hand.length === 6, 'P2 draws on their first turn');

// --- combat: mirrored paths, two offices, direct hit = JP ---
let st = freshMatch();
const attackerCard = byExact('Chica');
const blockerCard = byExact('Bonnie');
const a1 = mkInst(st, attackerCard.id, 0, 'leftHall');
const wrongLane = mkInst(st, blockerCard.id, 1, 'leftHall');
const offices = [];
const direct = E.resolveAttack(st, a1.uid, 'leftHall');
assert(direct.ok && direct.outcome === 'direct', 'P1 Left Hall attack ignores P2 Left Hall (mirrored path)');
assert(st.health === E.effectiveJp(st, a1), 'direct hit damage equals attacker JP');
assert(st.players[1].slots.leftHall && st.players[1].slots.leftHall.uid === wrongLane.uid, 'off-path card survives');

st = freshMatch();
const a2 = mkInst(st, attackerCard.id, 0, 'leftHall');
const b2 = mkInst(st, byExact('Bonnie').id, 1, 'rightHall');
const fight = E.resolveAttack(st, a2.uid, 'leftHall');
assert(fight.ok && ['win', 'lose', 'tie'].includes(fight.outcome), 'Left Hall attacks opposing Right Hall card');
assert(!st.players[1].slots.rightHall, 'blocking card removed after JP clash');

// Both offices reachable and active office protects the other office
st = freshMatch();
const atk3 = mkInst(st, attackerCard.id, 0, 'vent');
const offTapped = mkInst(st, byExact('Bonnie').id, 1, 'office', { tapped: true });
const offActive = mkInst(st, byExact('Chica').id, 1, 'office2');
const pv = E.previewAttack(st, atk3, 'vent', { targetUid: offTapped.uid });
assert(pv.blocker && pv.blocker.inst.uid === offActive.uid, 'active Office 2 protects tapped Office 1 in preview');
const prot = E.resolveAttack(st, atk3.uid, 'vent', { targetUid: offTapped.uid });
assert(prot.ok && prot.outcome !== 'pickoff', 'active Office protects the other Office from pickoff');
assert(st.players[1].slots.office && st.players[1].slots.office.uid === offTapped.uid, 'protected tapped Office card survives');
assert(st.players[1].slots.office2 === null || !st.players[1].slots.office2, 'office clash resolved');

st = freshMatch();
const atk4 = mkInst(st, byExact('Golden Freddy').id, 0, 'vent');
const offT4 = mkInst(st, byExact('Bonnie').id, 1, 'office', { tapped: true });
const pick = E.resolveAttack(st, atk4.uid, 'vent', { targetUid: offT4.uid });
assert(pick.ok && pick.outcome === 'pickoff', 'unprotected tapped Office card can be picked off');
assert(!st.players[1].slots.office && st.players[1].discard.includes(offT4.cardId), 'picked-off card goes to salvage');

st = freshMatch();
const atk5 = mkInst(st, attackerCard.id, 0, 'leftHall');
const frontProt = mkInst(st, byExact('Bonnie').id, 1, 'rightHall');
const offBehind = mkInst(st, byExact('Chica').id, 1, 'office');
const blocked = E.resolveAttack(st, atk5.uid, 'leftHall');
assert(blocked.outcome !== 'direct' && blocked.outcome !== 'pickoff', 'front-row card protects the Office behind it');
assert(st.players[1].slots.office && st.players[1].slots.office.uid === offBehind.uid, 'Office card untouched while front row blocks');

// --- Unstoppable vs Defender / normal blocks ---
st = freshMatch();
const unstoppableCard = byName(/^The Puppet "The Great Toy Master"/);
const atkU = mkInst(st, unstoppableCard.id, 0, 'leftHall');
const laneBlock = mkInst(st, byExact('Bonnie').id, 1, 'rightHall');
const defCard = byExact('Withered Chica');
const defInst = mkInst(st, defCard.id, 1, 'leftHall');
const fb = E.findBlocker(st, atkU, 'leftHall');
assert(fb && fb.inst.uid === defInst.uid && fb.type === 'defender', 'Defender blocks globally even against Unstoppable');
st.players[1].slots.leftHall = null;
const fb2 = E.findBlocker(st, atkU, 'leftHall');
assert(fb2 === null, 'Unstoppable skips normal lane/Office blockers');

// --- SCRAP requires active card; requirement paid before power cost ---
st = freshMatch();
st.gauge = -10;
const chipper = byName(/Chipper's Revenge/);
const gameCard = nonAlt.find(c => /game/i.test(c.type || '') && c.power != null && !c.token);
st.players[0].hand = [chipper.id];
const scraps = ['leftHall', 'vent', 'rightHall', 'office', 'offMap'].map((z, i) =>
  mkInst(st, i === 0 ? gameCard.id : gameCard.id, 0, z, z === 'offMap' ? {} : {}));
// use matching active cards (all Game/Beaver/name containing Chip)
assert(E.requirementHolds(st, 0, chipper, { zone: 'office2' }).ok, 'Chipper requirement met with 5 active matching cards');
st.players[0].slots.leftHall.tapped = true;
assert(!E.requirementHolds(st, 0, chipper, { zone: 'office2' }).ok, 'Chipper rejects a deactivated SCRAP card');
st.players[0].slots.leftHall.tapped = false;
const chiRes = E.playCard(st, 0, 0, 'office2');
assert(chiRes.ok, 'Chipper plays to Office 2 after SCRAP payment');
assert(st.players[0].discard.filter(id => id === gameCard.id).length === 5, 'Chipper SCRAPs 5 cards to salvage');
assert(st.players[0].slots.office2 && st.players[0].slots.office2.cardId === chipper.id, 'Chipper occupies Office 2');

// --- Bizarre: optional discard on play gives +20% ---
st = freshMatch();
const bizarreCard = byExact('Primal Chica');
st.gauge = -8; // P1 has 80% power
const filler = byExact('Bonnie');
st.players[0].hand = [bizarreCard.id, filler.id];
const bzStartPower = -st.gauge * 10;
const bzRes = E.playCard(st, 0, 0, 'leftHall');
assert(bzRes.ok, 'Bizarre card plays');
assert(st.players[0].discard.includes(filler.id), 'Bizarre auto-discards a card from hand');
assert(-st.gauge * 10 === bzStartPower - bizarreCard.power + 20, 'Bizarre gains +20% Power after cost');
assert(st.log.some(l => /Bizarre:/i.test(l.text)), 'Bizarre logged');

// --- one-shot Customization resolves then goes to Scrap ---
st = freshMatch();
st.gauge = -10;
const oneShot = byExact('Hallucinations');
st.players[0].hand = [oneShot.id];
st.players[1].hand = [filler.id];
const osRes = E.playCard(st, 0, 0, 'persistent');
assert(osRes.ok, 'one-shot Customization played');
assert(st.players[0].persistent.length === 0, 'one-shot Customization not left in play');
assert(st.players[0].discard.includes(oneShot.id), 'one-shot Customization goes to Scrap after resolving');

// --- Giant: occupies 2 spaces, direct + pickoff, any blocker stops ---
st = freshMatch();
st.gauge = -10;
const giantCard = byExact(`DJ Music Man "The Glamrock's DJ"`);
const giantHand = [giantCard.id];
st.players[0].hand = giantHand.slice();
const giantRes = E.playCard(st, 0, 0, 'leftHall');
assert(giantRes.ok, 'Giant plays to two open adjacent spaces');
const giantInst = st.players[0].slots.leftHall;
assert(giantInst && st.players[0].slots.vent && st.players[0].slots.vent.uid === giantInst.uid, 'Giant occupies both adjacent slots');
assert(Array.isArray(giantInst.span) && giantInst.span.length === 2, 'Giant span recorded');
st.players[0].slots.leftHall.tapped = false;
st.players[0].slots.leftHall.enteredTurn = 0;
const gTapped = mkInst(st, byExact('Bonnie').id, 1, 'vent', { tapped: true });
const gJp = E.effectiveJp(st, giantInst);
const gAtk = E.resolveAttack(st, giantInst.uid, 'leftHall');
assert(gAtk.ok && gAtk.outcome === 'direct', 'unblocked Giant attacks directly');
assert(st.health === gJp, 'Giant direct hit equals its JP');
assert(st.players[1].slots.vent === null && st.players[1].discard.includes(gTapped.cardId), 'Giant also picks off a deactivated card');

st = freshMatch();
st.gauge = -10;
st.players[0].hand = [giantCard.id];
const giantRes2 = E.playCard(st, 0, 0, 'leftHall');
const giantInst2 = st.players[0].slots.leftHall;
giantInst2.tapped = false; giantInst2.enteredTurn = 0;
const activeStop = mkInst(st, byExact('Bonnie').id, 1, 'vent');
const tappedFar = mkInst(st, byExact('Chica').id, 1, 'rightHall', { tapped: true });
const gBlocked = E.resolveAttack(st, giantInst2.uid, 'leftHall');
assert(gBlocked.ok && gBlocked.outcome !== 'direct', 'any single blocker stops a Giant attack');
assert(st.health === 0 && st.players[1].slots.rightHall && st.players[1].slots.rightHall.uid === tappedFar.uid, 'blocked Giant deals no direct damage and no pickoff');

st = freshMatch();
st.gauge = -10;
mkInst(st, byExact('Bonnie').id, 0, 'vent');
st.players[0].hand = [giantCard.id];
const giantBad = E.playCard(st, 0, 0, 'leftHall');
assert(!giantBad.ok && /Giant/i.test(giantBad.error || ''), 'Giant cannot play without two adjacent open spaces');

// --- Retired: cannot declare normal attack, forced attack works, destroyed -> salvage ---
st = freshMatch();
const retiredCard = byName(/Toy Freddy/);
const retiredInst = mkInst(st, retiredCard.id, 0, 'office');
const shot = mkInst(st, attackerCard.id, 0, 'vent');
assert(!E.canAttack(st, retiredInst), 'Retired card cannot declare a normal attack');
const forced = E.resolveAttack(st, retiredInst.uid, 'vent', { forced: true });
assert(forced.ok, 'forced attack bypasses Retired');
E.destroyCard(st, shot, { effect: true, byPlayer: 1 });
assert(st.players[0].discard.includes(shot.cardId) && !st.players[0].retired.includes(shot.cardId), 'destroyed Retired card goes to salvage');
assert(st.killedThisTurn.some(k => k.cardId === shot.cardId && k.byPlayer === 1), 'kill attribution recorded for Lost Mask Bonnie');

// --- wearables: independent, outer absorbs host hits ---
st = freshMatch();
const humanCard = byType(/Human/);
const hostInst = mkInst(st, humanCard.id, 0, 'leftHall');
const wearCard = byName(/Rosie Porkchop/);
const worn = mkInst(st, wearCard.id, 0, 'wearable', { host: hostInst });
assert(worn && worn.zone === 'wearable' && E.effectiveJp(st, hostInst) === (humanCard.jp || 0), 'wearable does not add its JP to host');
E.destroyCard(st, hostInst, { effect: true });
assert(hostInst.wearables.length === 0 && st.players[0].slots.leftHall === hostInst && st.players[0].discard.includes(wearCard.id), 'outer wearable absorbs first hit on host');
E.destroyCard(st, hostInst, { effect: true });
assert(st.players[0].slots.leftHall === null && st.players[0].discard.includes(humanCard.id), 'second hit after wearable destroyed removes host');

st = freshMatch();
const springCard = byName(/^Springbonnie$/);
const wHost = mkInst(st, humanCard.id, 0, 'leftHall');
const wAtk = mkInst(st, springCard.id, 0, 'wearable', { host: wHost });
const wAtkJp = E.effectiveJp(st, wAtk);
const wRes = E.resolveAttack(st, wAtk.uid, 'leftHall');
assert(wRes.ok && wRes.outcome === 'direct' && st.health === wAtkJp, 'worn Wearable attacks independently from its host lane');
assert(wAtk.tapped && !wHost.tapped, 'worn Wearable deactivates independently of its host');

// --- requirements (representative hard cases) ---
const reqOk = (s, card, p = 0, opts = {}) => E.requirementHolds(s, p, card, { zone: opts.zone || 'persistent', targetUid: opts.targetUid, handIndex: opts.handIndex }).ok;
const zoneList = ['leftHall', 'vent', 'rightHall', 'office', 'office2'];

st = freshMatch();
const shadowCard = byName(/Shadow/);
let follow = byName(/Follow Me/);
mkInst(st, shadowCard.id, 0, 'leftHall');
assert(reqOk(st, follow), 'Follow Me: Shadow in play');
st = freshMatch();
st.players[0].hand = [shadowCard.id, follow.id];
assert(reqOk(st, follow, 0, { handIndex: 1 }), 'Follow Me: reveal Shadow from hand');

st = freshMatch();
const nightmareCard = nonAlt.find(c => /nightmare/i.test(c.name));
const childCard = nonAlt.find(c => /child/i.test((c.design || '') + (c.type || '')) && c.power != null && !c.token);
const spiritCard = nonAlt.find(c => /spirit/i.test((c.type || '') + (c.design || '')));
[nightmareCard, childCard, spiritCard].forEach((c, i) => mkInst(st, c.id, 0, zoneList[i]));
const nf = byName(/Nightmare Fredbear/);
assert(!reqOk(st, nf), 'Nightmare Fredbear: 3 matching fails');
mkInst(st, childCard.id, 0, 'office');
assert(reqOk(st, nf), 'Nightmare Fredbear: 4 Nightmare/Child/Spirit passes');

st = freshMatch();
const giga = byName(/Giga Monty/);
const monty = byName(/Montgomery Gator/);
const unload = byName(/Unload The Area/);
st.players[0].hand = [giga.id, unload.id];
mkInst(st, monty.id, 0, 'vent');
assert(reqOk(st, giga, 0, { handIndex: 0 }), 'Giga Monty requirement');
const gigaRes = E.playCard(st, 0, 0, 'rightHall');
assert(gigaRes.ok && st.players[0].discard.includes(unload.id) && !st.players[0].hand.includes(unload.id), 'Giga Monty auto-discards Unload the Area');

st = freshMatch();
const hippo = byName(/Glamrock Hippo/);
const medi = nonAlt.filter(c => /mediocre|glamrock/i.test([c.name, c.type, c.design, c.effect].join(' ')) && c.power != null && !c.token);
st.players[0].hand = medi.slice(0, 5).map(c => c.id);
assert(reqOk(st, hippo), 'Glamrock Hippo: 5 unique matching cards');
st.players[0].hand = [medi[0].id, medi[0].id, medi[1].id, medi[1].id, medi[2].id];
assert(!reqOk(st, hippo), 'Glamrock Hippo rejects duplicates');

st = freshMatch();
const eclipse = byName(/Ruined Eclipse/);
const sunCard = byName(/^Sun \(Daycare/);
const moonCard = byName(/^Moon \(Daycare/);
st.players[0].discard = [sunCard.id, moonCard.id];
assert(reqOk(st, eclipse), 'Ruined Eclipse: Sun + Moon in salvage');
st = freshMatch();
mkInst(st, sunCard.id, 0, 'leftHall');
st.players[0].discard = [moonCard.id];
st.gauge = -10;
st.players[0].hand = [eclipse.id];
const eclRes = E.playCard(st, 0, 0, 'office');
assert(eclRes.ok && st.players[0].discard.includes(sunCard.id), 'Ruined Eclipse kills a matching controlled card to satisfy');

st = freshMatch();
const molten = byName(/The Molten Amalgam/);
st.players[0].discard = [byName(/Freddy/).id, byName(/Bonnie/).id, byName(/Chica/).id, byName(/Foxy/).id, byName(/Fredbear/).id];
assert(reqOk(st, molten), 'Molten Amalgam: all five names in salvage');
st = freshMatch();
const spirit40 = nonAlt.find(c => c.power >= 40 && /spirit/i.test((c.type || '') + (c.design || '')));
zoneList.slice(0, 5).forEach((z, i) => mkInst(st, spirit40.id, 0, z));
assert(reqOk(st, molten), 'Molten Amalgam: 5 Spirits in play');

st = freshMatch();
const lmb = byName(/Lost Mask Doll: Bonnie/);
const victim = mkInst(st, byExact('Bonnie').id, 1, 'offMap');
E.destroyCard(st, victim, { byPlayer: 0, effect: true });
assert(reqOk(st, lmb), 'Lost Mask Bonnie: opponent card was sent to salvage by P1 card this turn');

st = freshMatch();
const rosie = byName(/Rosie Porkchop/);
const hInst = mkInst(st, humanCard.id, 0, 'leftHall');
assert(!reqOk(st, rosie, 0, { zone: 'leftHall' }) && reqOk(st, rosie, 0, { zone: 'attach', targetUid: hInst.uid }), 'Rosie must be attached to a Human');
const m2 = nonAlt.find(c => /^M2 \(Endo Mode\)/.test(c.name));
const mimicCostume = byName(/The Mimic \(Costume\)/);
const mimicInst = mkInst(st, mimicCostume.id, 0, 'vent');
assert(reqOk(st, m2, 0, { zone: 'attach', targetUid: mimicInst.uid }), 'M2 must attach to a Mimic Costume');

st = freshMatch();
const agony = byName(/Agony Colossus/);
const eleanor = byName(/^Eleanor \(Beautiful/);
const afton = byName(/^Afton "Scraptrap"/);
st.gauge = -10;
st.players[0].hand = [agony.id, eleanor.id, afton.id];
const agRes = E.playCard(st, 0, 0, 'leftHall');
assert(agRes.ok && agRes.inst.stacks && agRes.inst.stacks.length === 2, 'Agony Colossus moves Eleanor + Afton into its stack');
assert(st.players[0].hand.length === 2, 'Agony Colossus draws for cards added to stack');

st = freshMatch();
const seab = byName(/Seabonnies/);
const seabHost = mkInst(st, humanCard.id, 0, 'leftHall');
st.gauge = -10;
st.players[0].hand = [seab.id];
const seabRes = E.playCard(st, 0, 0, 'offMap');
assert(seabRes.ok && !st.players[0].offMap.some(x => x.cardId === seab.id) && seabHost.stacks.length === 1 && seabHost.stacks[0].cardId === seab.id, 'Seabonnies joins a chosen Character stack');

st = freshMatch();
const stitch = byName(/Andrew \(Stitchwraith\)/);
const stackHost = mkInst(st, humanCard.id, 0, 'leftHall', { stacks: [{ cardId: filler.id, name: 'Bonnie' }] });
assert(reqOk(st, stitch), 'Stitchwraith requires an existing stack');
st = freshMatch();
const veng = byName(/Andrew \(Vengeful\)/);
st.players[0].hand = [veng.id, afton.id];
const vengRes = E.playCard(st, 0, 0, 'offMap');
assert(vengRes.ok && vengRes.inst.stacks && vengRes.inst.stacks.length === 1 && vengRes.inst.stacks[0].cardId === afton.id, 'Andrew (Vengeful) creates a stack from a hand Afton');

st = freshMatch();
const notFreddy = byName(/Not-Freddy/);
const movies = nonAlt.filter(c => /\(movie\)/i.test(c.name)).slice(0, 5);
movies.slice(0, 4).forEach((c, i) => mkInst(st, c.id, 0, zoneList[i]));
assert(!reqOk(st, notFreddy), 'Not-Freddy needs 5 unique (Movie) cards');
mkInst(st, movies[4].id, 0, 'office2');
assert(reqOk(st, notFreddy), 'Not-Freddy passes with 5 unique (Movie) cards');

st = freshMatch();
const nine = byName(/Nine-Tails Mangle/);
const braceOnly = nonAlt.find(c => /bizarre/i.test(c.effect || '') && !/bizarre/i.test((c.effect || '').replace(/\{[^}]*\}/g, '')));
zoneList.slice(0, 3).forEach(z => mkInst(st, braceOnly.id, 0, z));
assert(reqOk(st, nine), 'Nine-Tails passes with 3 {Bizarre} text cards (brace-only text)');
st = freshMatch();
const normalHuman = nonAlt.find(c => /human/i.test(c.type || '') && !/adult/i.test((c.design || '') + ' ' + (c.name || '')));
mkInst(st, normalHuman.id, 0, 'leftHall');
assert(!reqOk(st, byName(/Training Tape/)), 'Training Tape requires [Adult Human], not any Human');
mkInst(st, humanCard.id, 0, 'vent');
assert(reqOk(st, byName(/Training Tape/)), 'Training Tape passes with [Adult Human]');

st = freshMatch();
const rah = byName(/Rah's Sun/);
st.gauge = -10;
st.players[0].hand = [rah.id];
const suns = [
  mkInst(st, sunCard.id, 0, 'leftHall'),
  mkInst(st, sunCard.id, 0, 'vent'),
  mkInst(st, sunCard.id, 0, 'offMap'),
];
const rahRes = E.playCard(st, 0, 0, 'rightHall');
assert(rahRes.ok && st.players[0].hand.concat(st.players[0].discard).filter(id => id === sunCard.id).length === 3 && !st.players[0].slots.leftHall, 'Rah\'s Sun returns 3 Sun cards to hand (Bizarre may auto-discard one)');

st = freshMatch();
const moonDay = byName(/^Moon \(Daycare/);
const ruinedSun = byName(/^Ruined Sun/);
[sunCard, moonDay, ruinedSun].forEach((c, i) => mkInst(st, c.id, 0, zoneList[i]));
assert(reqOk(st, byName(/Rah's Sun/)), 'Rah\'s Sun counts Sun/Moon and two-sided cards');

st = freshMatch();
const dooro = byName(/Dooroboros/);
st.gauge = -10;
st.players[0].hand = [dooro.id];
const doors = zoneList.slice(0, 3).map(z => mkInst(st, 'token:door', 0, z));
assert(reqOk(st, dooro), 'Dooroboros requirement met with 3 active Door cards');
st.players[0].slots.leftHall.tapped = true;
assert(!reqOk(st, dooro), 'Dooroboros rejects a deactivated Door card');
st.players[0].slots.leftHall.tapped = false;
const doorRes = E.playCard(st, 0, 0, 'office');
assert(doorRes.ok && st.players[0].discard.filter(id => id === dooro.id).length === 0, 'Dooroboros plays and consumes Door cards');
assert(!st.players[0].slots.leftHall && !st.players[0].slots.vent, 'Door cards SCRAPped');

st = freshMatch();
assert(!reqOk(st, byName(/\(Un\)Necessary Evil/)), 'Necessary Evil requires Bizarre text in play');
mkInst(st, byName(/Nine-Tails Mangle/).id, 0, 'leftHall');
assert(reqOk(st, byName(/\(Un\)Necessary Evil/)), 'Necessary Evil passes with Bizarre text card in play');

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
Math.random = () => 0.1;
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

// --- anti-recursion: retrieval skips same-name copies in chain ---
const fakeCards = cards.concat([
  {
    id: 'test:loop', name: 'Loop Test', type: 'Animatronic', design: 'Bear', power: 0, jp: 1,
    map: 'Front', effect: 'WHEN PLAYED: Return a card from your salvage to your hand.', token: false, altArt: false,
  },
  {
    id: 'test:loop2', name: 'Loop Test', type: 'Animatronic', design: 'Bear', power: 0, jp: 1,
    map: 'Front', effect: 'Token.', token: false, altArt: false,
  },
  {
    id: 'test:killed', name: 'Killed Test', type: 'Animatronic', design: 'Bear', power: 0, jp: 1,
    map: 'Front', effect: 'WHEN KILLED: Draw 1 card.', token: false, altArt: false,
  },
  {
    id: 'test:atkdraw', name: 'Attack Draw Test', type: 'Animatronic', design: 'Bear', power: 0, jp: 1,
    map: 'Front', effect: 'WHEN ATTACKING: Draw 1 card.', token: false, altArt: false,
  },
]);
E.initCards(fakeCards);
st = freshMatch();
st.gauge = 0;
const loopCard = E.getCard('test:loop');
assert(!!loopCard, 'synthetic anti-recursion card registered');
st.players[0].discard = ['test:loop2', byExact('Bonnie').id];
st.players[0].hand = ['test:loop'];
const loopRes = E.playCard(st, 0, 0, 'leftHall');
assert(loopRes.ok, 'loop test card played');
assert(st.players[0].discard.includes('test:loop2'), 'anti-recursion skips same-name copy in salvage');
assert(st.players[0].hand.includes(byExact('Bonnie').id), 'retrieval still takes a different card from salvage');

// ON_KILLED fires only for play -> salvage, and failed target validation fires no attack triggers.
st = freshMatch();
st.gauge = 0;
st.players[0].hand = ['test:killed'];
const killedRes = E.playCard(st, 0, 0, 'leftHall');
assert(killedRes.ok, 'ON_KILLED test card played');
const hBeforeKill = st.players[0].hand.length;
E.destroyCard(st, killedRes.inst, { effect: true, byPlayer: 1 });
assert(st.players[0].hand.length === hBeforeKill + 1, 'ON_KILLED trigger fires when card goes to salvage');
st = freshMatch();
st.gauge = 0;
st.players[0].hand = ['test:atkdraw'];
const atkDrawRes = E.playCard(st, 0, 0, 'leftHall');
const offTarget = mkInst(st, byExact('Bonnie').id, 1, 'offMap');
const hBeforeAtk = st.players[0].hand.length;
const badAtk = E.resolveAttack(st, atkDrawRes.inst.uid, 'leftHall', { targetUid: offTarget.uid });
assert(!badAtk.ok && st.players[0].hand.length === hBeforeAtk && !atkDrawRes.inst.tapped, 'invalid target rejected before attack triggers/declaration');
E.initCards(cards);

// --- effective clauses: WITH VIRUS dual attack, cost, and twice-per-turn cap ---
st = freshMatch();
st.gauge = -5;
const djMM = byName(/^DJ Music Man/);
const djInst = mkInst(st, djMM.id, 0, 'leftHall', { enteredTurn: 0 });
st.players[0].slots.vent = djInst;
djInst.span = ['leftHall', 'vent'];
djInst.counters.virus = 1;
const dj1 = E.resolveAttack(st, djInst.uid, 'leftHall');
assert(dj1.ok && dj1.outcome === 'direct' && djInst.flags.dualAttacks === 1, 'WITH VIRUS card attacks as two separate cards');
assert(st.gauge === -4, 'WITH VIRUS attack pays 10% power');
st.health = 0;
const dj2 = E.resolveAttack(st, djInst.uid, 'leftHall');
assert(dj2.ok && djInst.flags.dualAttacks === 2 && st.gauge === -3, 'WITH VIRUS card can attack a second time and pays 10% again');
const dj3 = E.resolveAttack(st, djInst.uid, 'leftHall');
assert(!dj3.ok && /already attacked twice/i.test(dj3.error || ''), 'WITH VIRUS third attack rejected');

// --- Secret Code thresholds, Defenders, and cleanup when the Augment leaves ---
st = freshMatch();
st.gauge = -5;
const gfInst = mkInst(st, byExact('Golden Freddy').id, 0, 'leftHall', { enteredTurn: 0 });
st.players[0].hand = ['c0026'];
const scPlay = E.playCard(st, 0, 0, 'attach', { targetUid: gfInst.uid });
assert(scPlay.ok, 'Secret Code attaches to 5 JP host');
assert(E.effectiveJp(st, gfInst) === 6 && E.getKeywords(st, gfInst).unstoppable, 'Secret Code +1 JP reaches 6 JP and grants Unstoppable');
const defHost = mkInst(st, byExact('Withered Chica').id, 1, 'office', { enteredTurn: 0 });
assert(E.findBlocker(st, gfInst, 'leftHall')?.inst.uid === defHost.uid, 'Unstoppable is still blockable by a Defender');
E.destroyCard(st, scPlay.inst, { effect: true, byPlayer: 1 });
assert(E.effectiveJp(st, gfInst) === 5 && !E.getKeywords(st, gfInst).unstoppable && !gfInst.flags.augmentUnstoppable, 'Secret Code removal restores JP and clears Unstoppable');
const rfInst = mkInst(st, byExact('Retrograft Puppet "Master of The Withered & Toys Alike"').id, 0, 'vent', { enteredTurn: 0 });
st.players[0].hand = ['c0026'];
const sc2 = E.playCard(st, 0, st.players[0].hand.length - 1, 'attach', { targetUid: rfInst.uid });
assert(sc2.ok && rfInst.flags.unblockable && E.findBlocker(st, rfInst, 'vent') === null, 'Secret Code makes an already Unstoppable 6+ JP card unblockable by anything');

// --- Office blocking rules and Giant pickoffs ---
st = freshMatch();
st.gauge = -5;
const attC = mkInst(st, byExact('Bonnie').id, 0, 'leftHall', { enteredTurn: 0 });
const frontT = mkInst(st, byExact('Chica').id, 1, 'rightHall', { enteredTurn: 0, tapped: true });
const officeB = mkInst(st, byExact('Toy Bonnie').id, 1, 'office', { enteredTurn: 0 });
assert(E.findBlocker(st, attC, 'leftHall', { targetUid: frontT.uid }) === null, 'Office cannot step in to protect a deactivated front-row card');
assert(E.findBlocker(st, attC, 'leftHall')?.inst.uid === officeB.uid, 'Office can block a direct attack down its lane');
st.players[1].slots.rightHall = null;
st.players[1].slots.office = null;
const dread = mkInst(st, byName(/^Dreadbear/).id, 0, 'leftHall', { enteredTurn: 0 });
st.players[0].slots.vent = dread;
dread.span = ['leftHall', 'vent'];
const frontTap = mkInst(st, byExact('Chica').id, 1, 'rightHall', { tapped: true });
const officeTap = mkInst(st, byExact('Toy Bonnie').id, 1, 'office', { tapped: true });
st.health = 0;
const giantPickRes = E.resolveAttack(st, dread.uid, 'leftHall');
assert(giantPickRes.ok && giantPickRes.outcome === 'direct' && st.health === 3, 'Unblocked Giant deals direct damage');
assert(!st.players[1].slots.rightHall && !st.players[1].slots.office, 'Giant also hits deactivated cards in its two paths');

// --- Chica's Voice Box negates a targeted opponent effect once per either turn ---
st = freshMatch();
st.gauge = -5;
st.round = 1;
const grFred = mkInst(st, byExact('Glamrock Freddy').id, 0, 'leftHall', { enteredTurn: 0 });
const grHost = mkInst(st, byName(/^Glamrock Freddy$/).id, 0, 'vent', { enteredTurn: 0 });
st.players[0].hand = ['c0411'];
const cvb = E.playCard(st, 0, 0, 'attach', { targetUid: grHost.uid });
assert(cvb.ok, "Chica's Voice Box attaches to a Glamrock host");
st.players[0].slots.leftHall = null;
const jpBeforeCvb = E.effectiveJp(st, grHost);
E.executeOps(st, 1, [{ type: 'debuffTarget', n: 1 }], null, { targetUid: grHost.uid });
assert(E.effectiveJp(st, grHost) === jpBeforeCvb && st.log.some(l => /pays 30% to negate the effect targeting Glamrock Freddy/i.test(l.text)), "Chica's Voice Box pays 30% to negate a targeted effect");
E.executeOps(st, 1, [{ type: 'debuffTarget', n: 1 }], null, { targetUid: grHost.uid });
assert(E.effectiveJp(st, grHost) === jpBeforeCvb - 1, "Chica's Voice Box cannot negate a second effect in the same round");

// --- Nightmare Gas cohabitation ---
st = freshMatch();
st.gauge = -5;
const humanInst = mkInst(st, byExact('Jeremy Fitzgerald').id, 0, 'leftHall', { enteredTurn: 0 });
st.players[0].hand = ['c0655'];
const ngPlay = E.playCard(st, 0, 0, 'attach', { targetUid: humanInst.uid });
assert(ngPlay.ok, 'Nightmare Gas attaches to a Human');
st.players[0].hand = [byExact('Nightmare Bonnie').id];
const guestPlay = E.playCard(st, 0, 0, 'leftHall');
assert(guestPlay.ok && humanInst.sharedGuests.length === 1 && humanInst.sharedGuests[0].uid === guestPlay.inst.uid, 'Nightmare card shares a slot with the Nightmare Gas host');
E.destroyCard(st, humanInst, { effect: true, byPlayer: 1 });
assert(st.players[0].slots.leftHall && st.players[0].slots.leftHall.uid === guestPlay.inst.uid, 'shared guest takes over the slot when the host leaves play');

// --- AI turn loop ---
const st2 = E.createMatch({ p1Deck: deck40, p2Deck: deck40, mode: 'ai', format: 'standard' });
E.mulligan(st2, 0, false);
E.mulligan(st2, 1, E.aiMulliganDecision(st2, 1));
assert(st2.phase === 'playing' && st2.active === 0, 'AI match starts P1');
E.endTurn(st2, false);
assert(st2.active === 1, 'P2 AI turn');
let steps = 0;
while (st2.phase === 'playing' && st2.active === 1 && steps < 60) {
  const r = E.aiStep(st2);
  steps++;
  if (r.done) break;
}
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

// exposed API sanity
assert(typeof E.activateAbility === 'function' && typeof E.executeOps === 'function', 'automatic engine API exposed');
assert(E.resolveManualClause === undefined && E.applyManualAction === undefined, 'manual resolution API removed');
assert(typeof E.previewAttack === 'function' && typeof E.requirementHolds === 'function', 'new spec helpers exposed');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
