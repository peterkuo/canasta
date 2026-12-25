/*
 * Duplicate 2v2 Partnership AI Calibration Gate (Lv.1 - Lv.6) for Canasta Classic.
 * Uses paired Duplicate deals (swapping NS / EW seats with exact same 108-card deal)
 * to eliminate card-luck variance. Checks monotonic average round score EV, 0% illegal moves,
 * and P95 move latency (L1-L5 <= 400ms, L6 <= 1000ms).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../canasta-core.js');
const AI = require('../canasta-ai.js');

const args = process.argv.slice(2);
const dIdx = args.indexOf('--deals');
const DEALS = dIdx !== -1 ? Math.max(40, Number(args[dIdx + 1]) || 80) : 80;

function playRound(seed, teamLevels) {
  const g = Core.createGame({ seed, rules: { playerCount: 4, targetScore: 5000, variant: 'classic', allowWildCanasta: false }, matchScores: [0, 0] });
  const latencies = [[], [], [], [], [], []];
  let steps = 0;
  while (g.phase !== 'over' && steps++ < 600) {
    const seat = g.turn;
    const lv = teamLevels[Core.teamOf(seat, 4)];
    const vis = Core.visibleState(g, seat);
    const t0 = performance.now();
    const mv = AI.chooseMove(vis, seat, lv);
    latencies[lv - 1].push(performance.now() - t0);
    assert.ok(mv, 'null move');
    let res;
    if (mv.type === 'drawStock') res = Core.applyDrawStock(g, seat);
    else if (mv.type === 'takeDiscard') res = Core.applyTakeDiscard(g, seat, mv.pairCards, mv.extraGroups);
    else if (mv.type === 'meld') res = Core.applyMeld(g, seat, mv.cards);
    else if (mv.type === 'layoff') res = Core.applyLayoff(g, seat, mv.rank, mv.cards);
    else if (mv.type === 'meldBatch') res = Core.applyMeldBatch(g, seat, mv.newGroups, mv.layoffs);
    else if (mv.type === 'discard') res = Core.applyDiscard(g, seat, mv.card);
    else if (mv.type === 'passHold') res = Core.applyPassNoDiscard(g, seat);
    else if (mv.type === 'endExhausted') res = Core.applyEndExhausted(g, seat);
    assert.equal(res && res.ok, true, 'illegal move in calibration: ' + JSON.stringify(mv));
  }
  assert.equal(g.phase, 'over');
  return {
    diff0: g.roundResult.teams[0].roundDelta - g.roundResult.teams[1].roundDelta,
    score0: g.roundResult.teams[0].roundDelta,
    score1: g.roundResult.teams[1].roundDelta,
    latencies
  };
}

function p95(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

const allLat = [[], [], [], [], [], []];
const rows = [];
for (let lo = 1; lo <= 5; lo++) {
  const hi = lo + 1;
  let totalDiff = 0;
  let wins = 0;
  for (let d = 0; d < DEALS; d++) {
    const seed = 10000 + lo * 1000 + d;
    // Duplicate seat swap!
    const a = playRound(seed, [hi, lo]); // Team 0 = hi
    const b = playRound(seed, [lo, hi]); // Team 1 = hi
    const netDiff = a.diff0 - b.diff0;
    totalDiff += netDiff;
    if (netDiff > 0) wins++;
    else if (netDiff === 0) wins += 0.5;
    for (let i = 0; i < 6; i++) {
      allLat[i].push(...a.latencies[i], ...b.latencies[i]);
    }
  }
  const avgDiff = totalDiff / (DEALS * 2);
  const winRate = wins / DEALS;
  rows.push({ pair: `L${hi} vs L${lo}`, avgDiff: Math.round(avgDiff * 10) / 10, winRate: Math.round(winRate * 1000) / 10, p95Hi: Math.round(p95(allLat[hi - 1]) * 100) / 100 });
}

console.log(`=== Canasta Duplicate 2v2 Calibration (${DEALS} paired deals = ${DEALS * 2} games/pair) ===`);
for (const r of rows) {
  console.log(`  ${r.pair}: avgEV=${r.avgDiff >= 0 ? '+' : ''}${r.avgDiff} pts | dupWin=${r.winRate}% | P95=${r.p95Hi}ms`);
}

for (const r of rows) {
  assert.ok(r.avgDiff > 0, `Calibration inversion at ${r.pair}: avgEV=${r.avgDiff}`);
}
for (let i = 0; i < 5; i++) assert.ok(p95(allLat[i]) <= 400, `L${i+1} too slow`);
assert.ok(p95(allLat[5]) <= 1000, 'L6 too slow');

console.log(`PASS calibrate-levels: 5/5 adjacent pairs positive EV, 0 illegal moves, L6 P95=${p95(allLat[5]).toFixed(2)}ms`);
