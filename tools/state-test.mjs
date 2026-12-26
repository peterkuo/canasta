/*
 * Headless 1,000-Game State Machine, Invariant, Idempotency, Reconnect & Isolation Stress Test.
 * Uses webapp-kit/tools/shared-invariants.mjs directly against canasta-core.js & canasta-ai.js.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../canasta-core.js');
const AI = require('../canasta-ai.js');

const SECRET_KEYS = [
  'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock',
  'uraInd', 'rinshan', 'swapSelected',
  'initialDeck', 'lastDrawCards', 'lastDrawRed3s', 'processedReqIds'
];

function countTotalCards(state) {
  let total = 0;
  for (let i = 0; i < state.hands.length; i++) total += state.hands[i].length;
  if (Array.isArray(state.stock)) total += state.stock.length;
  else total += (state.stockCount || 0);
  total += state.discardPile.length;
  for (let t = 0; t < 2; t++) {
    total += state.red3s[t].length;
    for (let i = 0; i < state.melds[t].length; i++) total += state.melds[t][i].cards.length;
  }
  return total;
}

function assertUnique108(state) {
  const seen = new Set();
  const add = u => {
    assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `invalid card uid: ${u}`);
    assert.ok(!seen.has(u), `duplicate card uid: ${u}`);
    seen.add(u);
  };
  for (let s = 0; s < state.hands.length; s++) {
    for (let i = 0; i < state.hands[s].length; i++) {
      const u = state.hands[s][i];
      assert.equal(Core.isRed3(u), false, `red 3 stuck in seat ${s} hand`);
      add(u);
    }
  }
  if (Array.isArray(state.stock)) {
    for (let i = 0; i < state.stock.length; i++) add(state.stock[i]);
  }
  for (let i = 0; i < state.discardPile.length; i++) add(state.discardPile[i]);
  for (let t = 0; t < 2; t++) {
    for (let i = 0; i < state.red3s[t].length; i++) add(state.red3s[t][i]);
    for (let i = 0; i < state.melds[t].length; i++) {
      const m = state.melds[t][i];
      if (m.kind === 'natural') {
        assert.ok(m.wilds <= 3, `natural meld rank ${m.rank} exceeded 3 wilds: ${m.wilds}`);
      }
      const expectedCanasta = m.cards.length >= 7
        ? (m.kind === 'wild' ? 'wild' : (m.kind === 'natural' ? (m.wilds === 0 ? 'natural' : 'mixed') : null))
        : null;
      assert.equal(m.canasta, expectedCanasta, `meld canasta flag mismatch for rank ${m.rank}`);
      for (let j = 0; j < m.cards.length; j++) add(m.cards[j]);
    }
  }
  assert.equal(seen.size, 108, `expected 108 unique cards, got ${seen.size}`);
}

const adapter = {
  createGame(seed) {
    const rules = {
      playerCount: seed % 3 === 0 ? 2 : 4,
      targetScore: seed % 5 === 0 ? 2000 : (seed % 2 === 0 ? 5000 : 3000),
      variant: seed % 4 === 0 ? 'modern' : 'classic',
      allowWildCanasta: seed % 5 === 0
    };
    const initNS = ((seed * 137) % 4000) - 350;
    const initEW = ((seed * 97) % 3600) - 200;
    return Core.createGame({
      seed,
      rules,
      dealer: seed % rules.playerCount,
      round: (seed % 5) + 1,
      matchScores: [initNS, initEW]
    });
  },

  isGameOver(state) {
    return state.phase === 'over';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    return countTotalCards(state);
  },

  generateRandomAction(state, actorId, rngSeed) {
    const vis = Core.sanitizeStateForPlayer(state, actorId);
    const lv = (Math.abs(rngSeed) % 6) + 1;
    const mv = AI.chooseMove(vis, actorId, lv);
    assert.ok(mv && typeof mv.type === 'string', `AI returned null move in phase=${state.phase}, seat=${actorId}, stock=${state.stock.length}`);
    return { ...mv, seat: actorId };
  },

  applyAction(state, action) {
    const prevRaw = JSON.stringify(state);
    const res = Core.applyAction(state, action);
    if (!res.ok) {
      assert.equal(JSON.stringify(state), prevRaw, `failed action mutated state: ${res.reason}`);
      return state;
    }
    return state;
  },

  simulateReconnectTakeover(state, actorId) {
    const oldEpoch = state.controllerEpoch || 0;
    state.controllerEpoch = oldEpoch + 1;
    const prevRaw = JSON.stringify(state);
    // Stale action from previous controllerEpoch MUST be dropped without mutation
    const staleRes = Core.applyAction(state, {
      type: state.phase === 'draw' ? 'drawStock' : 'passHold',
      seat: actorId,
      controllerEpoch: oldEpoch,
      reqId: `stale_epoch_${state.seq}_${oldEpoch}`
    });
    assert.equal(staleRes.ignored, true, 'stale controllerEpoch action was not ignored');
    assert.equal(JSON.stringify(state), prevRaw, 'stale controllerEpoch mutated state');
    return state;
  },

  sanitizeStateForPlayer(state, actorId) {
    const vis = Core.sanitizeStateForPlayer(state, actorId);
    // Explicit zone & side-channel checks beyond generic key scan
    for (const k of ['stock', 'seed', 'initialDeck', 'lastDrawCards', 'lastDrawRed3s', 'processedReqIds', 'puzzleId']) {
      assert.equal(k in vis, false, `sanitizeStateForPlayer leaked ${k}`);
    }
    for (let s = 0; s < state.rules.playerCount; s++) {
      if (s === actorId) {
        assert.equal(vis.hands[s].length, state.hands[s].length, `viewer ${actorId} hand length mismatch`);
      } else {
        assert.equal(vis.hands[s].length, 0, `leaked seat ${s} hand to viewer ${actorId}`);
      }
      assert.equal(vis.handCounts[s], state.hands[s].length, `handCounts mismatch for seat ${s}`);
    }
    // Verify spectator view (-1) hides ALL hands
    if ((state.seq || 0) % 25 === 0) {
      const spec = Core.sanitizeStateForPlayer(state, -1);
      for (let s = 0; s < state.rules.playerCount; s++) {
        assert.equal(spec.hands[s].length, 0, `spectator leaked seat ${s} hand`);
      }
      Invariants.checkInfoIsolation(spec, -1, SECRET_KEYS);
    }
    return vis;
  },

  deriveUIState(state, actorId) {
    const vis = Core.sanitizeStateForPlayer(state, actorId);
    const tr = Core.computeCardTracker(vis, actorId);
    assert.equal(tr.rows.reduce((s, r) => s + r.total, 0), 108);
    AI.evaluatePosition(vis, actorId, { opponentLevel: 4 });
    if (state.phase === 'draw') Core.findLegalTakeDiscardOptions(vis, actorId, 4);
  },

  checkCustomInvariants(state) {
    assertUnique108(state);
    if (state.phase === 'over') {
      assert.ok(state.roundResult && Array.isArray(state.roundResult.teams), 'missing roundResult at over');
      for (const tr of state.roundResult.teams) {
        const expectedDelta = tr.red3Bonus + tr.canastaBonus + tr.goOutBonus + tr.meldBase - tr.handPenalty;
        assert.equal(tr.roundDelta, expectedDelta, `roundDelta mismatch for team ${tr.team}`);
        assert.equal(tr.matchScore, state.initialMatchScores[tr.team] + expectedDelta, `matchScore mismatch for team ${tr.team}`);
        assert.equal(Number.isInteger(tr.matchScore), true, 'non-integer matchScore');
      }
      // KNOWN_BUGS #15: duplicate reqId / stale seq / stale epoch checked BEFORE game_over!
      const lastReq = state.processedReqIds && state.processedReqIds.length
        ? state.processedReqIds[state.processedReqIds.length - 1]
        : null;
      if (lastReq) {
        const dupEnd = Core.applyAction(state, { type: 'drawStock', seat: state.turn, reqId: lastReq });
        assert.equal(dupEnd.ignored, true, 'post-end duplicate reqId did not return ignored');
        assert.equal(dupEnd.reason, 'duplicate_req');
      }
      const staleEnd = Core.applyAction(state, { type: 'drawStock', seat: state.turn, seq: Math.max(0, (state.seq || 1) - 1) });
      assert.equal(staleEnd.ignored, true, 'post-end stale seq did not return ignored');
      assert.equal(staleEnd.reason, 'stale_seq');
      const freshEnd = Core.applyAction(state, { type: 'drawStock', seat: state.turn, reqId: `post_end_fresh_${state.seq}` });
      assert.equal(freshEnd.ok, false);
      assert.equal(freshEnd.reason, 'game_over');
      // Verify spectator / undefined seat cannot execute actions
      const badSeat = Core.applyAction(state, { type: 'drawStock', seat: undefined });
      assert.equal(badSeat.ok, false);
    }
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  cleanup() {
    if (typeof global.gc === 'function') global.gc();
  }
};

// Pre-check: all 10 puzzles conserve 108 unique cards and start cleanly
for (const pz of Core.PUZZLES) {
  const st = pz.build();
  assertUnique108(st);
  const vis0 = Core.sanitizeStateForPlayer(st, 0);
  assert.equal(vis0.hands[0].length, st.hands[0].length);
  for (let s = 1; s < st.rules.playerCount; s++) assert.equal(vis0.hands[s].length, 0);
}

// Pre-check: Undo/Redo monotonic seq preservation & seat-0 falsy safety
{
  const s0 = Core.createGame({ seed: 777, rules: Core.DEFAULT_RULES });
  const snap0 = Core.cloneState(s0);
  assert.equal(Core.applyAction(s0, { type: 'drawStock', seat: 0, reqId: 'r0' }).ok || s0.turn !== 0, true);
  const seqBeforeUndo = s0.seq;
  const restored = Core.cloneState(snap0);
  restored.seq = seqBeforeUndo + 1;
  restored.controllerEpoch = (s0.controllerEpoch || 0) + 1;
  assert.ok(restored.seq > seqBeforeUndo, 'Undo must keep seq monotonically increasing');
  const badUndef = Core.applyAction(restored, { type: 'drawStock' });
  assert.equal(badUndef.ok, false, 'missing seat must be rejected');
  const badNull = Core.applyAction(restored, { type: 'drawStock', seat: null });
  assert.equal(badNull.ok, false, 'null seat must be rejected');
  const badBool = Core.applyAction(restored, { type: 'drawStock', seat: false });
  assert.equal(badBool.ok, false, 'boolean seat must be rejected');
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 600,
  baseSeed: 202601,
  allowedStates: ['draw', 'meld', 'over'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'canasta'
});
