/*
 * P2P & Mental Poker (SRA 257-bit Q_p, deckSize: 108) Adversarial Tests for Canasta Classic.
 * Covers Mode A (11 cards x 4p / 15 cards x 2p), Mode B progressive flipNextPublicCard,
 * tampering rejection, key handover on voluntary leave, spectator sanitization, and P2P prefix.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

assert.equal(P2P.PEER_PREFIX, 'taione-can-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);

// 1. 4-player 108-card Mode A (11 each) + Mode B stock flips + post-round proof verification
const t0 = performance.now();
const session4 = MP.runFullProtocol(['p0', 'p1', 'p2', 'p3'], { deckSize: 108, handSize: 11 });
const hands4 = session4.dealHands();
const seen4 = new Set();
for (const pid of ['p0', 'p1', 'p2', 'p3']) {
  assert.equal(hands4[pid].length, 11);
  for (const u of hands4[pid]) {
    assert.ok(u >= 0 && u < 108 && !seen4.has(u));
    seen4.add(u);
  }
}
// Flip initial upcard + 63 remaining stock cards = 64 flips -> total 108 unique!
let flipped = 0;
while (true) {
  const f = session4.flipNextPublicCard();
  if (!f) break;
  assert.ok(f.card >= 0 && f.card < 108 && !seen4.has(f.card));
  seen4.add(f.card);
  flipped++;
}
assert.equal(flipped, 64);
assert.equal(seen4.size, 108);
const proof4 = session4.buildProofBundle();
assert.equal(MP.verifyProofBundle(proof4).ok, true);
const ms4 = Math.round(performance.now() - t0);

// 2. 2-player 108-card Mode A (15 each) + Mode B stock flips
const session2 = MP.runFullProtocol(['south', 'north'], { deckSize: 108, handSize: 15 });
const hands2 = session2.dealHands();
assert.equal(hands2.south.length, 15);
assert.equal(hands2.north.length, 15);
const f2 = session2.flipNextPublicCard();
assert.ok(f2 && f2.card >= 0 && f2.card < 108);
assert.equal(MP.verifyProofBundle(session2.buildProofBundle()).ok, true);

// 3. Adversarial tampering checks (5/5 must be rejected!)
let rejects = 0;
const badPrime = structuredClone(proof4); badPrime.primeHex = 'ff' + badPrime.primeHex.slice(2);
if (!MP.verifyProofBundle(badPrime).ok) rejects++;
const badShuffle = structuredClone(proof4); [badShuffle.shuffleTranscript[1][0], badShuffle.shuffleTranscript[1][1]] = [badShuffle.shuffleTranscript[1][0], badShuffle.shuffleTranscript[1][0]];
if (!MP.verifyProofBundle(badShuffle).ok) rejects++;
const badRelock = structuredClone(proof4); badRelock.relockTranscript[2][5] = badRelock.relockTranscript[2][6];
if (!MP.verifyProofBundle(badRelock).ok) rejects++;
const badKey = structuredClone(proof4); badKey.participants[0].cardKeys[0].d = '3';
if (!MP.verifyProofBundle(badKey).ok) rejects++;
const badInit = structuredClone(proof4); badInit.initialDeck[0] = badInit.initialDeck[1];
if (!MP.verifyProofBundle(badInit).ok) rejects++;
assert.equal(rejects, 5, 'All 5 tampering vectors must be rejected');

// 4. Spectator sanitization (MUST block private keys, hands & handover bundles!)
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', cards: [1, 2, 3] }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', keys: {} }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', slot: 44, d: 'abc' }));

// 5. Key handover on voluntary leave
const unrev = session4.plan.publicStock.slice(0, 5);
const bundle = MP.exportRemainingKeys(session4.participants[1], unrev);
assert.equal(Object.keys(bundle.keys).length, 5);
const aiProxy = MP.createParticipantState('ai-1', 108);
MP.importSeatKeys(aiProxy, bundle);
for (const slot of unrev) assert.equal(aiProxy.cardKeys[slot].d, session4.participants[1].cardKeys[slot].d);

console.log(`PASS crypto-p2p: 4p-108=${ms4}ms, 2p-108=OK, tamper-reject=${rejects}/5, handover=OK, prefix=${P2P.PEER_PREFIX}`);
