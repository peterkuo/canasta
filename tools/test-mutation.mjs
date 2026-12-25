/*
 * Targeted P0/P1 Mutation Testing for Canasta Classic (isolated temp copies).
 * Requires 12/12 (100%) mutants KILLED by the core rule assertions.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const baseDir = new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const coreSrc = readFileSync(join(baseDir, 'canasta-core.js'), 'utf8');
const cardsPath = join(baseDir, 'poker-cards.js');

const U = (s, f, d = 0) => d * 54 + s * 13 + f;
const JK = (big, d = 0) => d * 54 + (big ? 53 : 52);

function runSuite(Core) {
  // M1: Wild count limit (>3 illegal)
  assert.equal(Core.classifyMeldCards([U(0,7),U(1,7),U(0,1),U(1,1),U(2,1),JK(0)], Core.DEFAULT_RULES), null);
  // M2: Minimum 2 natural cards
  assert.equal(Core.classifyMeldCards([U(0,7),U(0,1),U(1,1)], Core.DEFAULT_RULES), null);
  // M3: Canasta threshold is 7 cards
  const m6 = Core.updateMeldStats({ rank: 7, kind: 'natural', cards: [U(0,7),U(1,7),U(2,7),U(3,7),U(0,7,1),U(1,7,1)], naturals:0, wilds:0, canasta:null });
  assert.equal(m6.canasta, null);
  const m7 = Core.updateMeldStats({ rank: 7, kind: 'natural', cards: [U(0,7),U(1,7),U(2,7),U(3,7),U(0,7,1),U(1,7,1),U(2,7,1)], naturals:0, wilds:0, canasta:null });
  assert.equal(m7.canasta, 'natural');
  // M4: Natural Canasta bonus = 500, Mixed = 300
  const g4 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g4.phase='meld'; g4.turn=0; g4.teamHasMelded=[true,false]; g4.teamHadMeldBeforeTurn=[true,false];
  g4.melds=[[m7],[]]; g4.hands=[[U(0,4)],[U(0,5)],[U(0,6)],[U(0,8)]]; g4.red3s=[[],[]];
  Core.applyDiscard(g4, 0, U(0,4));
  assert.equal(g4.roundResult.teams[0].canastaBonus, 500);
  // M5: Mixed Canasta bonus = 300
  const mix7 = Core.updateMeldStats({ rank: 8, kind: 'natural', cards: [U(0,8),U(1,8),U(2,8),U(3,8),U(0,8,1),U(1,8,1),U(0,1)], naturals:0, wilds:0, canasta:null });
  assert.equal(mix7.canasta, 'mixed');
  const g5 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g5.phase='meld'; g5.turn=0; g5.teamHasMelded=[true,false]; g5.teamHadMeldBeforeTurn=[true,false];
  g5.melds=[[mix7],[]]; g5.hands=[[U(0,4)],[U(0,5)],[U(0,6)],[U(0,7)]]; g5.red3s=[[],[]];
  Core.applyDiscard(g5, 0, U(0,4));
  assert.equal(g5.roundResult.teams[0].canastaBonus, 300);
  // M6: Initial meld min thresholds
  assert.equal(Core.initialMeldMin(-10, Core.DEFAULT_RULES), 15);
  assert.equal(Core.initialMeldMin(1495, Core.DEFAULT_RULES), 50);
  assert.equal(Core.initialMeldMin(1500, Core.DEFAULT_RULES), 90);
  assert.equal(Core.initialMeldMin(3000, Core.DEFAULT_RULES), 120);
  // M7: 4 Red 3s = +800 (and -800 when unmelded)
  const g7 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g7.phase='draw'; g7.turn=0; g7.stock=[]; g7.discardPile=[U(0,2)];
  g7.teamHasMelded=[false,true]; g7.melds=[[],[]];
  g7.red3s=[[U(1,2),U(2,2),U(1,2,1),U(2,2,1)],[]];
  Core.applyEndExhausted(g7, 0);
  assert.equal(g7.roundResult.teams[0].red3Bonus, -800);
  // M8: Black-3 stops discard pickup
  const g8 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g8.discardPile = [U(0, 2)];
  assert.equal(Core.isTopBlocked(g8), true);
  // M9: Frozen pile rejects 1 natural + 1 wild
  const g9 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g9.phase='draw'; g9.turn=0; g9.pileFrozenByWild=true; g9.teamHasMelded=[true,true];
  g9.discardPile=[U(0,1),U(2,11)];
  g9.hands[0]=[U(0,11),U(1,1),U(0,4)];
  assert.equal(Core.validateTakeDiscard(g9, 0, [U(0,11), U(1,1)], []).ok, false);
  // M10: Concealed Going Out = +200
  const g10 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g10.phase='meld'; g10.turn=0; g10.teamHasMelded=[false,false]; g10.teamHadMeldBeforeTurn=[false,false];
  g10.melds=[[],[]]; g10.red3s=[[],[]];
  g10.hands=[[U(0,12),U(1,12),U(2,12),U(3,12),U(0,12,1),U(1,12,1),U(2,12,1)],[U(0,4)],[U(0,5)],[U(0,6)]];
  const r10 = Core.applyMeld(g10, 0, g10.hands[0].slice());
  assert.equal(r10.concealed, true);
  assert.equal(g10.roundResult.teams[0].goOutBonus, 200);
  // M11: Cannot go out with zero Canastas
  const g11 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g11.phase='meld'; g11.turn=0; g11.teamHasMelded=[true,false]; g11.melds=[[],[]];
  g11.hands[0]=[U(0,4)];
  assert.equal(Core.applyDiscard(g11, 0, U(0,4)).ok, false);
  // M12: Discarding a wild freezes pile
  const g12 = Core.createGame({ seed: 1, matchScores: [0,0] });
  g12.phase='meld'; g12.turn=0; g12.pileFrozenByWild=false;
  g12.hands[0]=[U(0,1),U(0,4)];
  Core.applyDiscard(g12, 0, U(0,1));
  assert.equal(g12.pileFrozenByWild, true);
}

const MUTANTS = [
  ['M1_allow_4_wilds', 'if (wilds > 3) return null;', 'if (wilds > 4) return null;'],
  ['M2_allow_1_natural', 'if (naturals < 2) return null;', 'if (naturals < 1) return null;'],
  ['M3_canasta_size_6', 'if (m.cards.length >= 7) {', 'if (m.cards.length >= 6) {'],
  ['M4_natural_bonus_400', 'natCanastas * 500', 'natCanastas * 400'],
  ['M5_mixed_bonus_200', 'mixCanastas * 300', 'mixCanastas * 200'],
  ['M6_open_min_90_to_80', 'if (s < 3000) return 90;', 'if (s < 3000) return 80;'],
  ['M7_four_red3_no_penalty', 'const red3Bonus = r3Count === 0 ? 0 : (hasAnyMeld ? r3Abs : -r3Abs);', 'const red3Bonus = r3Count === 0 ? 0 : r3Abs;'],
  ['M8_black3_no_block', 'return isBlack3(top) || isRed3(top) || isWild(top);', 'return isRed3(top) || isWild(top);'],
  ['M9_frozen_accepts_wild', "if (!isNatural(pair[i]) || PC.faceOf(pair[i]) !== topRank) {", "if (false) {"],
  ['M10_concealed_bonus_100', 'concealed ? 200 : 100', 'concealed ? 100 : 100'],
  ['M11_go_out_no_canasta', 'if (willEmpty && !hasAnyCanasta(state, team)) {', 'if (false) {'],
  ['M12_wild_discard_no_freeze', 'if (isWild(card)) {\n      state.pileFrozenByWild = true;', 'if (false) {\n      state.pileFrozenByWild = true;']
];

// Verify unmutated core passes first
const clean = require('../canasta-core.js');
runSuite(clean);

const tmp = mkdtempSync(join(tmpdir(), 'canasta-mut-'));
let killed = 0;
try {
  writeFileSync(join(tmp, 'poker-cards.js'), readFileSync(cardsPath));
  for (const [name, target, replacement] of MUTANTS) {
    assert.ok(coreSrc.includes(target), 'Mutant target missing: ' + name);
    const mutated = coreSrc.replace(target, replacement);
    const mutFile = join(tmp, name + '.js');
    writeFileSync(mutFile, mutated);
    const Mod = require(mutFile);
    let survived = false;
    try { runSuite(Mod); survived = true; } catch { killed++; }
    if (survived) throw Error('SURVIVED mutant: ' + name);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
