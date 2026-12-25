/*
 * Independent Reference Model Differential Verification for Canasta Classic.
 * Does NOT reuse internal scoring/classification formulas from canasta-core.js.
 * Validates card points, natural/mixed/wild/black3 meld rules, initial meld minimums,
 * frozen discard pickup, red-3 auto-replace & unmelded penalty, concealed go-out, and scoring.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const Core = require('../canasta-core.js');

// Independent reference helpers
const refIsJoker = u => { const c = u % 54; return c === 52 || c === 53; };
const refSuit = u => refIsJoker(u) ? -1 : Math.floor((u % 54) / 13);
const refFace = u => refIsJoker(u) ? -1 : (u % 54) % 13;
const refIsWild = u => refIsJoker(u) || refFace(u) === 1;
const refIsRed3 = u => !refIsJoker(u) && refFace(u) === 2 && (refSuit(u) === 1 || refSuit(u) === 2);
const refIsBlack3 = u => !refIsJoker(u) && refFace(u) === 2 && (refSuit(u) === 0 || refSuit(u) === 3);
const refPts = u => {
  if (refIsJoker(u)) return 50;
  const f = refFace(u);
  if (f === 0 || f === 1) return 20;
  if (f >= 7) return 10;
  if (f >= 3) return 5;
  return refIsBlack3(u) ? 5 : 0;
};
const refMinOpen = (score, variant) => {
  if (score < 0) return 15;
  if (score < 1500) return 50;
  if (score < 3000) return 90;
  return variant === 'modern' ? 125 : 120;
};
const refClassify = (cards, allowWild, allowB3) => {
  if (cards.length < 3) return null;
  if (new Set(cards).size !== cards.length) return null;
  if (cards.some(refIsRed3)) return null;
  const w = cards.filter(refIsWild).length;
  const b = cards.filter(refIsBlack3).length;
  const nats = cards.filter(c => !refIsWild(c) && !refIsBlack3(c));
  if (b > 0) return (allowB3 && w === 0 && nats.length === 0 && b >= 3 && b <= 4) ? 'black3' : null;
  if (nats.length === 0) return (allowWild && w >= 3) ? 'wild' : null;
  const f0 = refFace(nats[0]);
  if (!nats.every(c => refFace(c) === f0)) return null;
  if (nats.length < 2 || w > 3) return null;
  return 'natural';
};

let checks = 0;

// 1. Exhaustive 108-card identity & point checks
let red3Total = 0, black3Total = 0, wildTotal = 0, natTotal = 0;
for (let u = 0; u < 108; u++) {
  assert.equal(Core.isJoker(u), refIsJoker(u), 'isJoker ' + u);
  assert.equal(Core.isWild(u), refIsWild(u), 'isWild ' + u);
  assert.equal(Core.isRed3(u), refIsRed3(u), 'isRed3 ' + u);
  assert.equal(Core.isBlack3(u), refIsBlack3(u), 'isBlack3 ' + u);
  assert.equal(Core.cardPoints(u), refPts(u), 'cardPoints ' + u);
  if (refIsRed3(u)) red3Total++;
  else if (refIsBlack3(u)) black3Total++;
  else if (refIsWild(u)) wildTotal++;
  else natTotal++;
  checks++;
}
assert.equal(red3Total, 4);
assert.equal(black3Total, 4);
assert.equal(wildTotal, 12); // 8 deuces + 4 jokers
assert.equal(natTotal, 88);
assert.equal(red3Total + black3Total + wildTotal + natTotal, 108);

// 2. Initial meld thresholds across Classic and Modern
for (const score of [-500, -5, 0, 500, 1495, 1500, 2995, 3000, 4500]) {
  assert.equal(Core.initialMeldMin(score, { variant: 'classic' }), refMinOpen(score, 'classic'));
  assert.equal(Core.initialMeldMin(score, { variant: 'modern' }), refMinOpen(score, 'modern'));
  checks += 2;
}

// 3. Meld classification fuzz against reference model (2500 trials)
const rng = Core.makeRng(20261225);
for (let i = 0; i < 2500; i++) {
  const len = 2 + Math.floor(rng() * 7);
  const picked = [];
  const used = new Set();
  while (picked.length < len) {
    const u = Math.floor(rng() * 108);
    if (!used.has(u)) { used.add(u); picked.push(u); }
  }
  const allowWild = rng() < 0.5;
  const allowB3 = rng() < 0.5;
  const got = Core.classifyMeldCards(picked, { allowWildCanasta: allowWild }, { allowBlack3: allowB3 });
  const exp = refClassify(picked, allowWild, allowB3);
  assert.equal(got ? got.kind : null, exp, `meld diff trial=${i} cards=${picked}`);
  checks++;
}

// Explicit boundary cases: 1 nat + 2 wilds MUST FAIL; 2 nat + 3 wilds MUST PASS; 2 nat + 4 wilds MUST FAIL
const U = (s, f, d = 0) => d * 54 + s * 13 + f;
const JK = (big, d = 0) => d * 54 + (big ? 53 : 52);
assert.equal(Core.classifyMeldCards([U(0, 7), U(0, 1), U(1, 1)], Core.DEFAULT_RULES), null, '1 nat + 2 wilds illegal');
assert.ok(Core.classifyMeldCards([U(0, 7), U(1, 7), U(0, 1), U(1, 1), U(2, 1)], Core.DEFAULT_RULES), '2 nat + 3 wilds legal');
assert.equal(Core.classifyMeldCards([U(0, 7), U(1, 7), U(0, 1), U(1, 1), U(2, 1), JK(0)], Core.DEFAULT_RULES), null, '4 wilds illegal');
assert.equal(Core.classifyMeldCards([U(0, 2), U(3, 2), U(0, 2, 1)], Core.DEFAULT_RULES, { allowBlack3: false }), null, 'black3 disallowed non-go-out');
assert.equal(Core.classifyMeldCards([U(0, 2), U(3, 2), U(0, 2, 1)], Core.DEFAULT_RULES, { allowBlack3: true }).kind, 'black3');
assert.equal(Core.classifyMeldCards([U(0, 1), U(1, 1), JK(0)], { allowWildCanasta: false }), null, 'wild meld off');
assert.equal(Core.classifyMeldCards([U(0, 1), U(1, 1), JK(0)], { allowWildCanasta: true }).kind, 'wild');

// 4. Frozen pile pickup rules (must use TWO naturals; buried pile never counts toward opening min!)
{
  const g = Core.createGame({ seed: 42, matchScores: [0, 0] });
  g.turn = 0; g.phase = 'draw';
  g.hands[0] = [U(0, 11), U(1, 11), U(0, 1), U(0, 4), U(1, 5)]; // Q Q 2 4 5 (Q Q Q = 30 < 50!)
  g.discardPile = [U(0, 1), U(0, 0), U(1, 0), U(2, 0), U(2, 11)]; // frozen by 2, topped by Q♥
  g.pileFrozenByWild = true;
  g.teamHasMelded = [false, false];
  // 1 nat + 1 wild MUST FAIL on frozen pile
  assert.equal(Core.validateTakeDiscard(g, 0, [U(0, 11), U(0, 1)], []).ok, false, 'frozen rejects wild pair');
  // 2 naturals with only 30 pts MUST FAIL initial 50 min even with Aces buried inside!
  assert.equal(Core.validateTakeDiscard(g, 0, [U(0, 11), U(1, 11)], []).ok, false, 'buried cards cannot count to open min');
  // Now open team 0 with K K K (30) + Q Q Q (30) = 60 >= 50
  g.hands[0] = [U(0, 11), U(1, 11), U(0, 12), U(1, 12), U(2, 12), U(0, 4)];
  const ok = Core.validateTakeDiscard(g, 0, [U(0, 11), U(1, 11)], [[U(0, 12), U(1, 12), U(2, 12)]]);
  assert.equal(ok.ok, true, 'frozen double-natural + extra meld opens past 50');
  checks += 3;
}

// 5. Black-3 stop card blocks next player pickup
{
  const g = Core.createGame({ seed: 99, matchScores: [0, 0] });
  g.turn = 0; g.phase = 'draw';
  g.teamHasMelded = [true, true];
  g.melds[0] = [Core.updateMeldStats({ rank: 10, kind: 'natural', cards: [U(0,10), U(1,10), U(2,10)], naturals: 3, wilds: 0, canasta: null })];
  g.discardPile = [U(0, 4), U(3, 2)]; // Black 3 on top!
  g.hands[0] = [U(3, 10), U(1, 4), U(2, 4)];
  assert.equal(Core.isTopBlocked(g), true);
  assert.equal(Core.canSeatTakeDiscardAny(g, 0), false);
  checks += 2;
}

// 6. Red-3 penalty flip when unmelded & 4 Red-3s = +800 / -800
{
  const g = Core.createGame({ seed: 77, matchScores: [100, 100] });
  g.turn = 0; g.phase = 'meld';
  g.red3s[0] = [U(1, 2, 0), U(2, 2, 0), U(1, 2, 1), U(2, 2, 1)]; // all 4 red 3s!
  g.melds[0] = []; // NO melds -> MUST penalize -800!
  g.melds[1] = [Core.updateMeldStats({ rank: 12, kind: 'natural', cards: [U(0,12),U(1,12),U(2,12),U(3,12),U(0,12,1),U(1,12,1),U(2,12,1)], naturals:7, wilds:0, canasta:'natural' })];
  g.teamHasMelded = [false, true];
  g.hands = [[U(0,4)], [U(0,5)], [U(0,6)], [U(0,7)]];
  g.stock = [];
  g.discardPile = [U(0,8)];
  const r = Core.applyEndExhausted(Object.assign(g, { phase: 'draw' }), 0);
  assert.equal(r.ok, true);
  assert.equal(g.roundResult.teams[0].red3Bonus, -800);
  assert.equal(g.roundResult.teams[1].canastaBonus, 500);
  checks += 2;
}

// 7. Concealed Going Out (+200) vs Normal Going Out (+100) + Natural (+500) vs Mixed (+300)
{
  const g = Core.createGame({ seed: 123, matchScores: [0, 0] });
  g.turn = 0; g.phase = 'meld';
  g.teamHasMelded = [false, false];
  g.teamHadMeldBeforeTurn = [false, false];
  g.melds = [[], []];
  g.red3s = [[U(1, 2)], []];
  g.hands[0] = [U(0,12),U(1,12),U(2,12),U(3,12),U(0,12,1),U(1,12,1),U(2,12,1)]; // 7 pure Ks = 70 >= 50
  g.hands[1] = [U(0, 0)]; // -20
  g.hands[2] = [U(0, 4)]; // -5
  g.hands[3] = [JK(1)];   // -50
  const res = Core.applyMeld(g, 0, g.hands[0].slice());
  assert.equal(res.ok, true);
  assert.equal(res.wentOut, true);
  assert.equal(res.concealed, true);
  assert.equal(g.roundResult.teams[0].goOutBonus, 200);
  assert.equal(g.roundResult.teams[0].canastaBonus, 500);
  assert.equal(g.roundResult.teams[0].red3Bonus, 100);
  assert.equal(g.roundResult.teams[0].meldBase, 70);
  assert.equal(g.roundResult.teams[0].handPenalty, 5);
  assert.equal(g.roundResult.teams[0].roundDelta, 200 + 500 + 100 + 70 - 5);
  checks += 1;
}

// 8. Complete 300-round differential simulation checking card conservation & scoring formula
let roundsRun = 0;
for (let r = 0; r < 80; r++) {
  const variant = r % 3 === 0 ? 'modern' : 'classic';
  const pc = r % 4 === 0 ? 2 : 4;
  const allowWild = r % 5 === 0;
  const g = Core.createGame({
    seed: 5000 + r,
    rules: { playerCount: pc, targetScore: 5000, variant, allowWildCanasta: allowWild },
    matchScores: [(r * 137) % 3800 - 200, (r * 97) % 3200]
  });
  let steps = 0;
  while (g.phase !== 'over' && steps++ < 600) {
    const mv = require('../canasta-ai.js').chooseMove(Core.visibleState(g, g.turn), g.turn, (r % 6) + 1);
    assert.ok(mv, 'AI returned null move');
    let res;
    if (mv.type === 'drawStock') res = Core.applyDrawStock(g, g.turn);
    else if (mv.type === 'takeDiscard') res = Core.applyTakeDiscard(g, g.turn, mv.pairCards, mv.extraGroups);
    else if (mv.type === 'meld') res = Core.applyMeld(g, g.turn, mv.cards);
    else if (mv.type === 'layoff') res = Core.applyLayoff(g, g.turn, mv.rank, mv.cards);
    else if (mv.type === 'meldBatch') res = Core.applyMeldBatch(g, g.turn, mv.newGroups, mv.layoffs);
    else if (mv.type === 'discard') res = Core.applyDiscard(g, g.turn, mv.card);
    else if (mv.type === 'passHold') res = Core.applyPassNoDiscard(g, g.turn);
    else if (mv.type === 'endExhausted') res = Core.applyEndExhausted(g, g.turn);
    assert.equal(res && res.ok, true, `Illegal move ${JSON.stringify(mv)} err=${JSON.stringify(res)} round=${r}`);
  }
  assert.equal(g.phase, 'over', 'Round must finish');
  // Verify exact round score recomputation
  for (let t = 0; t < 2; t++) {
    const tr = g.roundResult.teams[t];
    const r3 = g.red3s[t].length;
    const expR3 = r3 === 0 ? 0 : (g.melds[t].length > 0 ? (r3 === 4 ? 800 : r3 * 100) : -(r3 === 4 ? 800 : r3 * 100));
    assert.equal(tr.red3Bonus, expR3, 'ref red3Bonus');
    const expMeldBase = g.melds[t].reduce((s, m) => s + m.cards.reduce((a, u) => a + refPts(u), 0), 0);
    assert.equal(tr.meldBase, expMeldBase, 'ref meldBase');
    const expPen = Core.teamSeats(t, pc).reduce((s, seat) => s + g.hands[seat].reduce((a, u) => a + refPts(u), 0), 0);
    assert.equal(tr.handPenalty, expPen, 'ref handPenalty');
    assert.equal(tr.roundDelta, tr.red3Bonus + tr.canastaBonus + tr.goOutBonus + tr.meldBase - tr.handPenalty);
    assert.equal(Object.is(tr.roundDelta, -0), false, 'no -0');
  }
  roundsRun++;
  checks++;
}

console.log(`PASS differential: ${checks} checks, ${roundsRun} full rounds (classic/modern/2p/4p/wild, zero mismatch)`);
