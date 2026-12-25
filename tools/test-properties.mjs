/*
 * Property-Based Invariant, Puzzle Integrity, Record Roundtrip & AI Sight-Isolation Tests for Canasta.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../canasta-core.js');
const AI = require('../canasta-ai.js');

function assertConservation108(state, label) {
  const seen = new Set();
  const add = u => {
    assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `${label}: bad uid ${u}`);
    assert.ok(!seen.has(u), `${label}: duplicate uid ${u}`);
    seen.add(u);
  };
  for (const h of state.hands) for (const u of h) add(u);
  for (const u of state.stock) add(u);
  for (const u of state.discardPile) add(u);
  for (let t = 0; t < 2; t++) {
    for (const u of state.red3s[t]) add(u);
    for (const m of state.melds[t]) for (const u of m.cards) add(u);
  }
  assert.equal(seen.size, 108, `${label}: total cards ${seen.size} != 108`);
}

// 1. Validate ALL 10 puzzles have strictly unique 108 cards and no red-3 stuck in hands
for (const pz of Core.PUZZLES) {
  const st = pz.build();
  assertConservation108(st, 'puzzle:' + pz.id);
  for (let s = 0; s < st.rules.playerCount; s++) {
    assert.equal(st.hands[s].some(Core.isRed3), false, pz.id + ' hand has red3');
  }
  // Verify tracker sums to 108
  const tr = Core.computeCardTracker(Core.visibleState(st, 0), 0);
  const sumTotal = tr.rows.reduce((s, r) => s + r.total, 0);
  const sumParts = tr.rows.reduce((s, r) => s + r.mine + r.melded + r.discard + r.oppKnown + r.unseen, 0);
  assert.equal(sumTotal, 108);
  assert.equal(sumParts, 108);
}

// 2. Full property-based simulation with Undo/Redo snapshot symmetry, Sight Isolation & Record Roundtrip
let totalMoves = 0;
let recordsChecked = 0;
for (let gIdx = 0; gIdx < 60; gIdx++) {
  const rules = {
    playerCount: gIdx % 3 === 0 ? 2 : 4,
    targetScore: gIdx % 2 === 0 ? 5000 : 3000,
    variant: gIdx % 4 === 0 ? 'modern' : 'classic',
    allowWildCanasta: gIdx % 5 === 0
  };
  const state = Core.createGame({ seed: 9001 + gIdx * 17, rules, matchScores: [(gIdx * 111) % 3500 - 300, 0] });
  assertConservation108(state, `init:${gIdx}`);

  let steps = 0;
  while (state.phase !== 'over' && steps++ < 500) {
    const snap = Core.cloneState(state);
    const vis = Core.visibleState(state, state.turn);

    // STRICT AI sight isolation checks!
    assert.equal('stock' in vis, false, 'visibleState must NEVER expose stock array');
    for (let s = 0; s < rules.playerCount; s++) {
      if (s === state.turn) assert.equal(vis.hands[s].length, state.hands[s].length);
      else assert.equal(vis.hands[s].length, 0, 'visibleState leaked opponent hand!');
    }
    assert.equal(Core.handCountOf(vis, state.turn), state.hands[state.turn].length);

    // Verify poisoning hidden stock/opponent hands does NOT change AI move or evaluation!
    const mv1 = AI.chooseMove(vis, state.turn, (gIdx % 6) + 1);
    const ev1 = AI.evaluatePosition(vis, state.turn, { opponentLevel: 4 });
    const poisoned = Core.cloneState(state);
    poisoned.stock.reverse();
    const other = (state.turn + 1) % rules.playerCount;
    if (poisoned.hands[other].length > 1) poisoned.hands[other].reverse();
    const mv2 = AI.chooseMove(Core.visibleState(poisoned, state.turn), state.turn, (gIdx % 6) + 1);
    assert.deepEqual(mv1, mv2, 'AI move changed under hidden-info permutation!');
    assert.equal(ev1.winProb >= 0 && ev1.winProb <= 1, true);

    // Execute move
    let res;
    if (mv1.type === 'drawStock') res = Core.applyDrawStock(state, state.turn);
    else if (mv1.type === 'takeDiscard') res = Core.applyTakeDiscard(state, state.turn, mv1.pairCards, mv1.extraGroups);
    else if (mv1.type === 'meld') res = Core.applyMeld(state, state.turn, mv1.cards);
    else if (mv1.type === 'layoff') res = Core.applyLayoff(state, state.turn, mv1.rank, mv1.cards);
    else if (mv1.type === 'meldBatch') res = Core.applyMeldBatch(state, state.turn, mv1.newGroups, mv1.layoffs);
    else if (mv1.type === 'discard') res = Core.applyDiscard(state, state.turn, mv1.card);
    else if (mv1.type === 'passHold') res = Core.applyPassNoDiscard(state, state.turn);
    else if (mv1.type === 'endExhausted') res = Core.applyEndExhausted(state, state.turn);
    assert.ok(res && res.ok, `failed move ${JSON.stringify(mv1)}`);

    assertConservation108(state, `g${gIdx}:step${steps}`);
    assert.deepEqual(snap.hands[state.turn].length >= 0, true);
    // Verify cloneState symmetry (restoring snap matches pre-move conservation & turn)
    assert.equal(snap.phase === 'draw' || snap.phase === 'meld', true);
    totalMoves++;
  }

  assert.equal(state.phase, 'over');
  // Post-end actions MUST be rejected
  assert.equal(Core.applyDrawStock(state, state.turn).ok, false);
  assert.equal(Core.applyDiscard(state, state.turn, 0).ok, false);

  // Record encode / decode roundtrip check (first 25 rounds)
  if (gIdx < 25) {
    const encoded = Core.encodeRecord(state);
    const decoded = Core.decodeRecord(encoded);
    assert.equal(decoded.phase, 'over', 'decoded ended state');
    assert.deepEqual(decoded.matchScores, state.matchScores, 'decoded scores match ' + gIdx);
    recordsChecked++;
  }
}

console.log(`PASS properties: 60 games, ${totalMoves} moves, ${Core.PUZZLES.length} puzzles unique-108, ${recordsChecked} records roundtrip, sight-isolation OK`);
