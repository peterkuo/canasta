/*
 * Canasta Classic — 108-card double-deck 2v2 partnership & 2P core engine.
 * Features: uid 0..107 (cardId = uid % 54, 52=JB, 53=JR), red-3 auto-lay & replacement,
 * black-3 stop card & go-out meld, natural (+500) / mixed (+300) / optional wild (+1000) Canastas,
 * initial meld minimum (15/50/90/120 classic; 15/50/90/125 modern draw-2), frozen pile double-natural
 * pickup, concealed go-out (+200), pure hand-written cloneState, visibleState isolation,
 * CANASTA-RECORD v1 codec, and 10 classic tactical puzzles.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const DECK_SIZE = 108;
  const RECORD_HEADER = 'CANASTA-RECORD v1';

  const DEFAULT_RULES = {
    playerCount: 4,          // 4 (2v2 NS vs EW, 11 cards) | 2 (1v1, 15 cards)
    targetScore: 5000,       // 2000 | 3000 | 5000
    variant: 'classic',      // 'classic' (draw 1, min 15/50/90/120) | 'modern' (draw 2, min 15/50/90/125)
    allowWildCanasta: false  // false (standard) | true (allow 3..7+ pure wild melds, 7+ = +1000)
  };

  const RULE_PRESETS = {
    classic4p: { playerCount: 4, targetScore: 5000, variant: 'classic', allowWildCanasta: false },
    duel2p:    { playerCount: 2, targetScore: 5000, variant: 'classic', allowWildCanasta: false },
    modern4p:  { playerCount: 4, targetScore: 5000, variant: 'modern',  allowWildCanasta: true },
    quick2000: { playerCount: 4, targetScore: 2000, variant: 'classic', allowWildCanasta: false }
  };

  // Canonical rank order for Canasta display: 4,5,6,7,8,9,10,J,Q,K,A (black3, red3, 2, JB, JR separated)
  const MELD_FACES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0];
  const FACE_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const WILD_RANK_KEY = 99;
  const BLACK3_RANK_KEY = 98;

  function negZero(n) { return n === 0 ? 0 : n; }

  function normalizeRules(raw) {
    const r = raw || {};
    const pc = Number(r.playerCount);
    const ts = Number(r.targetScore);
    return {
      playerCount: pc === 2 ? 2 : 4,
      targetScore: (ts === 2000 || ts === 3000 || ts === 5000) ? ts : 5000,
      variant: r.variant === 'modern' ? 'modern' : 'classic',
      allowWildCanasta: Boolean(r.allowWildCanasta)
    };
  }

  function rulesEqual(a, b) {
    const x = normalizeRules(a), y = normalizeRules(b);
    return x.playerCount === y.playerCount &&
      x.targetScore === y.targetScore &&
      x.variant === y.variant &&
      x.allowWildCanasta === y.allowWildCanasta;
  }

  function initialHandSize(playerCount) { return playerCount === 2 ? 15 : 11; }
  function drawCountOf(rules) { return rules && rules.variant === 'modern' ? 2 : 1; }
  function teamOf(seat, playerCount) { return playerCount === 2 ? (seat & 1) : (seat & 1); }
  function teamSeats(team, playerCount) {
    return playerCount === 2 ? [team] : (team === 0 ? [0, 2] : [1, 3]);
  }
  function partnerOf(seat, playerCount) {
    if (playerCount === 2) return -1;
    return (seat + 2) % 4;
  }

  function isJoker(uid) {
    const c = PC.toCardId(uid);
    return c === 52 || c === 53;
  }

  function isWild(uid) {
    const c = PC.toCardId(uid);
    if (c === 52 || c === 53) return true;
    return (c % 13) === 1; // Deuce (2)
  }

  function isRed3(uid) {
    const c = PC.toCardId(uid);
    if (c >= 52) return false;
    const f = c % 13;
    const s = (c / 13) | 0;
    return f === 2 && (s === 1 || s === 2); // ♦3 or ♥3
  }

  function isBlack3(uid) {
    const c = PC.toCardId(uid);
    if (c >= 52) return false;
    const f = c % 13;
    const s = (c / 13) | 0;
    return f === 2 && (s === 0 || s === 3); // ♣3 or ♠3
  }

  function isNatural(uid) {
    return !isWild(uid) && !isRed3(uid) && !isBlack3(uid);
  }

  function naturalFaceOf(uid) {
    if (!isNatural(uid)) return -1;
    return PC.faceOf(uid);
  }

  function cardPoints(uid) {
    const c = PC.toCardId(uid);
    if (c === 52 || c === 53) return 50;
    const f = c % 13;
    if (f === 1) return 20;      // 2 (wild)
    if (f === 0) return 20;      // A
    if (f >= 7) return 10;       // 8..K
    if (f >= 3) return 5;        // 4..7
    if (isBlack3(uid)) return 5; // Black 3
    return 0;                    // Red 3 is scored as bonus (+100 / 800 for 4)
  }

  function faceName(face) {
    if (face === WILD_RANK_KEY) return 'W';
    if (face === BLACK3_RANK_KEY) return '3♣♠';
    return FACE_NAMES[face] || '?';
  }

  function initialMeldMin(teamMatchScore, rules) {
    const s = Number(teamMatchScore) || 0;
    if (s < 0) return 15;
    if (s < 1500) return 50;
    if (s < 3000) return 90;
    return (rules && rules.variant === 'modern') ? 125 : 120;
  }

  function makeRng(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(rng) {
    const arr = new Array(DECK_SIZE);
    for (let i = 0; i < DECK_SIZE; i++) arr[i] = i;
    for (let i = DECK_SIZE - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }

  function sortCardsByRank(cards) {
    return cards.slice().sort((a, b) => {
      const wa = isWild(a), wb = isWild(b);
      if (wa !== wb) return wa ? 1 : -1;
      if (wa && wb) return PC.faceOf(a) - PC.faceOf(b) || a - b;
      const b3a = isBlack3(a), b3b = isBlack3(b);
      if (b3a !== b3b) return b3a ? -1 : 1;
      const r3a = isRed3(a), r3b = isRed3(b);
      if (r3a !== r3b) return r3a ? -1 : 1;
      const fa = PC.faceOf(a), fb = PC.faceOf(b);
      const oa = fa === 0 ? 13 : fa;
      const ob = fb === 0 ? 13 : fb;
      if (oa !== ob) return oa - ob;
      return PC.suitOf(a) - PC.suitOf(b) || a - b;
    });
  }

  function sortCardsBySuit(cards) {
    return cards.slice().sort((a, b) => {
      const wa = isWild(a), wb = isWild(b);
      if (wa !== wb) return wa ? 1 : -1;
      if (wa && wb) return PC.faceOf(a) - PC.faceOf(b) || a - b;
      const sa = PC.suitOf(a), sb = PC.suitOf(b);
      if (sa !== sb) return sa - sb;
      const fa = PC.faceOf(a), fb = PC.faceOf(b);
      const oa = fa === 0 ? 13 : fa;
      const ob = fb === 0 ? 13 : fb;
      return oa - ob || a - b;
    });
  }

  function cloneMeld(m) {
    return {
      rank: m.rank,
      kind: m.kind, // 'natural' | 'wild' | 'black3'
      cards: m.cards.slice(),
      naturals: m.naturals,
      wilds: m.wilds,
      canasta: m.canasta // null | 'natural' | 'mixed' | 'wild'
    };
  }

  function cloneState(s) {
    const n = s.rules.playerCount;
    const hands = new Array(n);
    const knownOppPicks = new Array(n);
    for (let i = 0; i < n; i++) {
      hands[i] = s.hands[i].slice();
      knownOppPicks[i] = s.knownOppPicks[i].slice();
    }
    const melds = [
      s.melds[0].map(cloneMeld),
      s.melds[1].map(cloneMeld)
    ];
    const log = new Array(s.log.length);
    for (let i = 0; i < s.log.length; i++) {
      const e = s.log[i];
      log[i] = {
        seat: e.seat,
        type: e.type,
        cards: e.cards ? e.cards.slice() : undefined,
        rank: e.rank,
        points: e.points,
        count: e.count,
        red3s: e.red3s ? e.red3s.slice() : undefined,
        extras: e.extras ? e.extras.map(g => g.slice()) : undefined,
        groups: e.groups ? e.groups.map(g => g.slice()) : undefined,
        layoffs: e.layoffs ? e.layoffs.map(l => ({ rank: l.rank, cards: l.cards.slice() })) : undefined,
        concealed: e.concealed
      };
    }
    return {
      rules: {
        playerCount: s.rules.playerCount,
        targetScore: s.rules.targetScore,
        variant: s.rules.variant,
        allowWildCanasta: s.rules.allowWildCanasta
      },
      seed: s.seed,
      round: s.round,
      dealer: s.dealer,
      turn: s.turn,
      phase: s.phase, // 'draw' | 'meld' | 'over'
      stock: Array.isArray(s.stock) ? s.stock.slice() : null,
      stockCount: Array.isArray(s.stock) ? s.stock.length : (s.stockCount || 0),
      discardPile: s.discardPile.slice(),
      pileFrozenByWild: s.pileFrozenByWild,
      hands,
      red3s: [s.red3s[0].slice(), s.red3s[1].slice()],
      melds,
      teamHasMelded: [s.teamHasMelded[0], s.teamHasMelded[1]],
      teamHadMeldBeforeTurn: [s.teamHadMeldBeforeTurn[0], s.teamHadMeldBeforeTurn[1]],
      initialMatchScores: [s.initialMatchScores[0], s.initialMatchScores[1]],
      matchScores: [s.matchScores[0], s.matchScores[1]],
      knownOppPicks,
      initialDeck: s.initialDeck ? s.initialDeck.slice() : null,
      log,
      goingOutSeat: s.goingOutSeat,
      goingOutTeam: s.goingOutTeam,
      goingOutConcealed: s.goingOutConcealed,
      endReason: s.endReason,
      roundResult: s.roundResult ? {
        teams: s.roundResult.teams.map(t => Object.assign({}, t)),
        goingOutSeat: s.roundResult.goingOutSeat,
        goingOutTeam: s.roundResult.goingOutTeam,
        goingOutConcealed: s.roundResult.goingOutConcealed,
        endReason: s.roundResult.endReason,
        matchWinner: s.roundResult.matchWinner
      } : null,
      puzzleId: s.puzzleId || null,
      p2pVerified: s.p2pVerified || false,
      lastDrawCards: s.lastDrawCards ? s.lastDrawCards.slice() : [],
      lastDrawRed3s: s.lastDrawRed3s ? s.lastDrawRed3s.slice() : [],
      seq: Number.isInteger(s.seq) ? s.seq : 0,
      controllerEpoch: Number.isInteger(s.controllerEpoch) ? s.controllerEpoch : 0,
      processedReqIds: Array.isArray(s.processedReqIds) ? s.processedReqIds.slice() : []
    };
  }

  function updateMeldStats(m) {
    let nat = 0, wld = 0;
    for (let i = 0; i < m.cards.length; i++) {
      if (isWild(m.cards[i])) wld++;
      else nat++;
    }
    m.naturals = nat;
    m.wilds = wld;
    if (m.cards.length >= 7) {
      if (m.kind === 'wild') m.canasta = 'wild';
      else if (wld === 0 && m.kind === 'natural') m.canasta = 'natural';
      else if (m.kind === 'natural') m.canasta = 'mixed';
      else m.canasta = null;
    } else {
      m.canasta = null;
    }
    return m;
  }

  function teamCanastaCount(state, team) {
    const ms = state.melds[team];
    let count = 0;
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].canasta) count++;
    }
    return count;
  }

  function hasAnyCanasta(state, team) {
    return teamCanastaCount(state, team) > 0;
  }

  function meldPointsSum(cards) {
    let sum = 0;
    for (let i = 0; i < cards.length; i++) sum += cardPoints(cards[i]);
    return sum;
  }

  function findTeamMeld(state, team, rank) {
    const ms = state.melds[team];
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].rank === rank) return ms[i];
    }
    return null;
  }

  function drainRed3s(state, seat, allowDraw) {
    const team = teamOf(seat, state.rules.playerCount);
    const drawn = [];
    const moved = [];
    let safety = 0;
    while (safety++ < 20) {
      let foundIdx = -1;
      const hand = state.hands[seat];
      for (let i = 0; i < hand.length; i++) {
        if (isRed3(hand[i])) { foundIdx = i; break; }
      }
      if (foundIdx === -1) break;
      const r3 = hand.splice(foundIdx, 1)[0];
      state.red3s[team].push(r3);
      moved.push(r3);
      if (allowDraw && state.stock.length > 0) {
        const rep = state.stock.pop();
        hand.push(rep);
        drawn.push(rep);
      }
    }
    return { moved, drawn };
  }

  function createGame(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const n = rules.playerCount;
    const seed = o.seed != null ? (Number(o.seed) >>> 0) : ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    const rawDealer = o.dealer != null ? Number(o.dealer) : 0;
    const dealer = Number.isFinite(rawDealer) ? (((Math.trunc(rawDealer) % n) + n) % n) : 0;
    const round = o.round != null ? Number(o.round) : 1;
    const initScores = Array.isArray(o.matchScores) && o.matchScores.length >= 2
      ? [negZero(Number(o.matchScores[0]) || 0), negZero(Number(o.matchScores[1]) || 0)]
      : [0, 0];

    let deck;
    if (Array.isArray(o.deck) && o.deck.length === DECK_SIZE) {
      deck = o.deck.slice();
    } else {
      deck = shuffleDeck(makeRng(seed));
    }
    const initialDeck = deck.slice();
    // We pop from the end as stock top; reverse copy only if needed, keeping initialDeck unambiguous.
    const stock = deck.slice();
    const hands = [];
    const knownOppPicks = [];
    for (let i = 0; i < n; i++) { hands.push([]); knownOppPicks.push([]); }

    const handSize = initialHandSize(n);
    const firstTurn = (dealer + 1) % n;
    for (let r = 0; r < handSize; r++) {
      for (let k = 0; k < n; k++) {
        const s = (firstTurn + k) % n;
        hands[s].push(stock.pop());
      }
    }

    const state = {
      rules,
      seed,
      round,
      dealer,
      turn: firstTurn,
      phase: 'draw',
      stock,
      discardPile: [],
      pileFrozenByWild: false,
      hands,
      red3s: [[], []],
      melds: [[], []],
      teamHasMelded: [false, false],
      teamHadMeldBeforeTurn: [false, false],
      initialMatchScores: [initScores[0], initScores[1]],
      matchScores: [initScores[0], initScores[1]],
      knownOppPicks,
      initialDeck,
      log: [],
      goingOutSeat: -1,
      goingOutTeam: -1,
      goingOutConcealed: false,
      endReason: null,
      roundResult: null,
      puzzleId: null,
      p2pVerified: Boolean(o.p2pVerified),
      lastDrawCards: [],
      lastDrawRed3s: [],
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };

    // Auto-lay red 3s with replacement in turn order
    for (let k = 0; k < n; k++) {
      const s = (firstTurn + k) % n;
      const res = drainRed3s(state, s, true);
      if (res.moved.length) {
        state.log.push({ seat: s, type: 'red3', red3s: res.moved.slice() });
      }
      state.hands[s] = sortCardsByRank(state.hands[s]);
    }

    // Flip initial upcard; if red 3 or wild, place sideways (freeze pile) and continue flipping
    while (state.stock.length > 0) {
      const up = state.stock.pop();
      state.discardPile.push(up);
      if (isWild(up) || isRed3(up)) {
        state.pileFrozenByWild = true;
        continue;
      }
      break;
    }

    return state;
  }

  // Create game from exact SRA-dealt hands & remaining stock (order preserved)
  function createFromP2PDeal(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const n = rules.playerCount;
    const initScores = Array.isArray(o.matchScores) ? [negZero(Number(o.matchScores[0]) || 0), negZero(Number(o.matchScores[1]) || 0)] : [0, 0];
    const rawDealer = o.dealer != null ? Number(o.dealer) : 0;
    const dealer = Number.isFinite(rawDealer) ? (((Math.trunc(rawDealer) % n) + n) % n) : 0;
    const firstTurn = (dealer + 1) % n;
    const state = {
      rules,
      seed: o.seed || 1,
      round: o.round || 1,
      dealer,
      turn: firstTurn,
      phase: 'draw',
      stock: (o.stock || []).slice(), // pop() draws top
      discardPile: (o.discardPile || []).slice(),
      pileFrozenByWild: Boolean(o.pileFrozenByWild),
      hands: o.hands.map(h => sortCardsByRank(h.slice())),
      red3s: o.red3s ? [o.red3s[0].slice(), o.red3s[1].slice()] : [[], []],
      melds: [[], []],
      teamHasMelded: [false, false],
      teamHadMeldBeforeTurn: [false, false],
      initialMatchScores: [initScores[0], initScores[1]],
      matchScores: [initScores[0], initScores[1]],
      knownOppPicks: Array.from({ length: n }, () => []),
      initialDeck: null,
      log: [],
      goingOutSeat: -1,
      goingOutTeam: -1,
      goingOutConcealed: false,
      endReason: null,
      roundResult: null,
      puzzleId: null,
      p2pVerified: Boolean(o.p2pVerified),
      lastDrawCards: [],
      lastDrawRed3s: [],
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
    return state;
  }

  function topDiscard(state) {
    const d = state.discardPile;
    return d.length ? d[d.length - 1] : -1;
  }

  function isTopBlocked(state) {
    const top = topDiscard(state);
    if (top === -1) return true;
    return isBlack3(top) || isRed3(top) || isWild(top);
  }

  function isPileFrozenForTeam(state, team) {
    return Boolean(state.pileFrozenByWild || !state.teamHasMelded[team]);
  }

  function isPileVisuallyFrozen(state) {
    return Boolean(state.pileFrozenByWild);
  }

  function classifyMeldCards(cards, rules, opts) {
    if (!Array.isArray(cards) || cards.length < 3) return null;
    const o = opts || {};
    const seen = new Set();
    let wilds = 0, black3s = 0, red3s = 0;
    const natFaces = new Set();
    for (let i = 0; i < cards.length; i++) {
      const u = cards[i];
      if (!Number.isInteger(u) || u < 0 || u >= DECK_SIZE || seen.has(u)) return null;
      seen.add(u);
      if (isRed3(u)) { red3s++; return null; }
      if (isWild(u)) wilds++;
      else if (isBlack3(u)) black3s++;
      else natFaces.add(PC.faceOf(u));
    }

    // Pure Black-3 meld allowed ONLY when going out
    if (black3s > 0) {
      if (!o.allowBlack3) return null;
      if (wilds > 0 || natFaces.size > 0) return null;
      if (black3s < 3 || black3s > 4) return null;
      return {
        rank: BLACK3_RANK_KEY,
        kind: 'black3',
        naturals: black3s,
        wilds: 0,
        points: meldPointsSum(cards)
      };
    }

    // Pure Wild meld (optional variant rule)
    if (natFaces.size === 0) {
      if (!rules || !rules.allowWildCanasta) return null;
      if (wilds < 3) return null;
      return {
        rank: WILD_RANK_KEY,
        kind: 'wild',
        naturals: 0,
        wilds,
        points: meldPointsSum(cards)
      };
    }

    // Standard natural rank set (4..A)
    if (natFaces.size !== 1) return null;
    const naturals = cards.length - wilds;
    if (naturals < 2) return null;
    if (wilds > 3) return null;
    const rank = [...natFaces][0];
    return {
      rank,
      kind: 'natural',
      naturals,
      wilds,
      points: meldPointsSum(cards)
    };
  }

  function hasAllInHand(hand, cards) {
    if (!Array.isArray(cards) || cards.length === 0) return true;
    const set = new Set(hand);
    const used = new Set();
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (!set.has(c) || used.has(c)) return false;
      used.add(c);
    }
    return true;
  }

  function canLayoffToMeld(meld, cards, rules) {
    if (!meld || !Array.isArray(cards) || cards.length === 0) return false;
    if (meld.kind === 'black3') return false;
    const seen = new Set(meld.cards);
    let addWild = 0;
    for (let i = 0; i < cards.length; i++) {
      const u = cards[i];
      if (!Number.isInteger(u) || u < 0 || u >= DECK_SIZE || seen.has(u)) return false;
      seen.add(u);
      if (isRed3(u) || isBlack3(u)) return false;
      if (meld.kind === 'wild') {
        if (!rules || !rules.allowWildCanasta || !isWild(u)) return false;
        addWild++;
      } else {
        if (isWild(u)) addWild++;
        else if (PC.faceOf(u) !== meld.rank) return false;
      }
    }
    if (meld.kind === 'natural' && meld.wilds + addWild > 3) return false;
    return true;
  }

  function removeCards(arr, toRemove) {
    const rm = new Set(toRemove);
    return arr.filter(c => !rm.has(c));
  }

  function removeKnownPick(state, seat, cards) {
    const rm = new Set(cards);
    state.knownOppPicks[seat] = state.knownOppPicks[seat].filter(c => !rm.has(c));
  }

  // Validate whether seat can pick up the discard pile using pairCards (+ optional extraGroups for opening)
  function validateTakeDiscard(state, seat, pairCards, extraGroups) {
    if (state.phase !== 'draw' || state.turn !== seat) return { ok: false, reason: 'not_draw_phase' };
    if (isTopBlocked(state)) return { ok: false, reason: 'top_blocked' };
    const top = topDiscard(state);
    const topRank = naturalFaceOf(top);
    const team = teamOf(seat, state.rules.playerCount);
    const frozen = isPileFrozenForTeam(state, team);
    const pair = Array.isArray(pairCards) ? pairCards.slice() : [];
    const extras = Array.isArray(extraGroups) ? extraGroups : [];

    // Check duplicates and hand ownership across pair + extras
    const hand = state.hands[seat];
    const allHandUsed = pair.slice();
    for (let i = 0; i < extras.length; i++) {
      if (!Array.isArray(extras[i])) return { ok: false, reason: 'invalid_extra' };
      for (let j = 0; j < extras[i].length; j++) allHandUsed.push(extras[i][j]);
    }
    if (!hasAllInHand(hand, allHandUsed)) return { ok: false, reason: 'not_in_hand' };

    for (let i = 0; i < pair.length; i++) {
      if (isRed3(pair[i]) || isBlack3(pair[i])) return { ok: false, reason: 'invalid_pair_card' };
    }

    const existing = findTeamMeld(state, team, topRank);
    let topGroupPoints = 0;
    let isAddExisting = false;

    if (frozen) {
      // Must use TWO natural cards matching topRank!
      if (pair.length !== 2) return { ok: false, reason: 'frozen_need_two_naturals' };
      for (let i = 0; i < 2; i++) {
        if (!isNatural(pair[i]) || PC.faceOf(pair[i]) !== topRank) {
          return { ok: false, reason: 'frozen_need_two_naturals' };
        }
      }
      if (existing) {
        isAddExisting = true;
        topGroupPoints = meldPointsSum([top, ...pair]);
      } else {
        topGroupPoints = meldPointsSum([top, ...pair]);
      }
    } else {
      // Unfrozen and team has already melded!
      if (existing) {
        if (pair.length === 0) {
          isAddExisting = true;
          topGroupPoints = cardPoints(top);
        } else {
          if (!canLayoffToMeld(existing, [top, ...pair], state.rules)) {
            return { ok: false, reason: 'too_many_wilds' };
          }
          isAddExisting = true;
          topGroupPoints = meldPointsSum([top, ...pair]);
        }
      } else {
        // Opening a brand-new rank meld with top card: need 2 matching cards (at least 1 natural + 1 natural or wild)
        if (pair.length !== 2) return { ok: false, reason: 'need_two_pair_cards' };
        const info = classifyMeldCards([top, ...pair], state.rules);
        if (!info || info.rank !== topRank) return { ok: false, reason: 'invalid_pair_meld' };
        topGroupPoints = info.points;
      }
    }

    // Validate optional extra opening groups
    let totalOpenPoints = topGroupPoints;
    let extraCanasta = 0;
    const seenRanks = new Set([topRank]);
    const extraClassified = [];
    for (let i = 0; i < extras.length; i++) {
      const g = extras[i];
      const info = classifyMeldCards(g, state.rules);
      if (!info) return { ok: false, reason: 'invalid_extra_meld' };
      if (findTeamMeld(state, team, info.rank) || seenRanks.has(info.rank)) {
        return { ok: false, reason: 'duplicate_meld_rank' };
      }
      seenRanks.add(info.rank);
      totalOpenPoints += info.points;
      if (g.length >= 7) extraCanasta++;
      extraClassified.push({ cards: g, info });
    }

    // Initial meld minimum check (only top + pair + extras count — NEVER buried pile cards!)
    if (!state.teamHasMelded[team]) {
      const req = initialMeldMin(state.initialMatchScores[team], state.rules);
      if (totalOpenPoints < req) {
        return { ok: false, reason: 'below_initial_min', points: totalOpenPoints, required: req };
      }
    }

    // Prevent leaving 0 cards in hand without a Canasta
    const addedCount = state.discardPile.length - 1; // rest of pile besides top
    const finalHandCount = hand.length - allHandUsed.length + addedCount;
    const topMeldLen = (existing ? existing.cards.length : 0) + 1 + pair.length;
    const willHaveCanasta = hasAnyCanasta(state, team) || topMeldLen >= 7 || extraCanasta > 0;
    if (finalHandCount === 0 && !willHaveCanasta) {
      return { ok: false, reason: 'no_canasta_to_go_out' };
    }

    return {
      ok: true,
      top,
      topRank,
      isAddExisting,
      totalOpenPoints,
      extraClassified,
      willGoOut: finalHandCount === 0 && willHaveCanasta
    };
  }

  function canSeatTakeDiscardAny(state, seat) {
    if (state.phase !== 'draw' || state.turn !== seat || isTopBlocked(state)) return false;
    return findLegalTakeDiscardOptions(state, seat).length > 0;
  }

  // Find simple legal pairCards (and opening extra combos if needed) for picking up the discard pile
  function findLegalTakeDiscardOptions(state, seat, limit) {
    const out = [];
    if (state.phase !== 'draw' || state.turn !== seat || isTopBlocked(state)) return out;
    const maxOut = limit || 12;
    const top = topDiscard(state);
    const topRank = naturalFaceOf(top);
    const team = teamOf(seat, state.rules.playerCount);
    const frozen = isPileFrozenForTeam(state, team);
    const hand = state.hands[seat];
    const nats = [];
    const wilds = [];
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i];
      if (isNatural(c) && PC.faceOf(c) === topRank) nats.push(c);
      else if (isWild(c)) wilds.push(c);
    }
    const existing = findTeamMeld(state, team, topRank);
    const candidates = [];

    if (!frozen && existing) {
      candidates.push([]);
      if (nats.length >= 1) candidates.push([nats[0]]);
    }
    if (nats.length >= 2) {
      candidates.push([nats[0], nats[1]]);
    }
    if (!frozen && !existing && nats.length >= 1 && wilds.length >= 1) {
      // Pick cheapest wild (2 before Joker) first
      const sortedW = wilds.slice().sort((a, b) => cardPoints(a) - cardPoints(b));
      candidates.push([nats[0], sortedW[0]]);
    }

    for (let i = 0; i < candidates.length; i++) {
      const pair = candidates[i];
      const direct = validateTakeDiscard(state, seat, pair, []);
      if (direct.ok) {
        out.push({ pairCards: pair, extraGroups: [], points: direct.totalOpenPoints });
        if (out.length >= maxOut) return out;
        continue;
      }
      if (!state.teamHasMelded[team] && direct.reason === 'below_initial_min') {
        const remaining = removeCards(hand, pair);
        const need = direct.required - direct.points;
        const extras = findOpeningGroups(remaining, state.rules, need, new Set([topRank]));
        if (extras) {
          const check = validateTakeDiscard(state, seat, pair, extras);
          if (check.ok) {
            out.push({ pairCards: pair, extraGroups: extras, points: check.totalOpenPoints });
            if (out.length >= maxOut) return out;
          }
        }
      }
    }
    return out;
  }

  // Greedy + backtracking solver to find disjoint legal opening melds reaching minPoints
  function findOpeningGroups(cards, rules, minPoints, excludedRanks) {
    const byRank = new Map();
    const wilds = [];
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (isWild(c)) wilds.push(c);
      else if (isNatural(c)) {
        const f = PC.faceOf(c);
        if (excludedRanks && excludedRanks.has(f)) continue;
        if (!byRank.has(f)) byRank.set(f, []);
        byRank.get(f).push(c);
      }
    }
    // Sort wilds high-to-low when we strictly need opening points (Jokers 50 before 2s 20)
    const wildPool = wilds.slice().sort((a, b) => cardPoints(b) - cardPoints(a));
    // Natural groups of size >= 3 first (zero wild cost!)
    const rankEntries = [...byRank.entries()].sort((a, b) => {
      const pa = meldPointsSum(a[1]);
      const pb = meldPointsSum(b[1]);
      if (pb !== pa) return pb - pa;
      return b[1].length - a[1].length;
    });

    const groups = [];
    let total = 0;
    const usedRanks = new Set();

    // Pass 1: pure natural sets (3+ cards)
    for (let i = 0; i < rankEntries.length; i++) {
      const [rank, list] = rankEntries[i];
      if (list.length >= 3) {
        groups.push(list.slice());
        total += meldPointsSum(list);
        usedRanks.add(rank);
      }
    }
    if (total >= minPoints) return groups;

    // Pass 2: natural pairs + 1 wild (prefer highest-value pairs like A/K/Q first)
    const pairs = rankEntries
      .filter(([rank, list]) => !usedRanks.has(rank) && list.length === 2)
      .sort((a, b) => meldPointsSum(b[1]) - meldPointsSum(a[1]));

    let wIdx = 0;
    for (let i = 0; i < pairs.length && total < minPoints && wIdx < wildPool.length; i++) {
      const [rank, list] = pairs[i];
      const g = [list[0], list[1], wildPool[wIdx++]];
      groups.push(g);
      total += meldPointsSum(g);
      usedRanks.add(rank);
    }
    if (total >= minPoints) return groups;

    // Pass 3: add leftover wilds to existing natural groups (up to 3 wilds total per group)
    for (let i = 0; i < groups.length && total < minPoints && wIdx < wildPool.length; i++) {
      let curWilds = groups[i].filter(isWild).length;
      while (curWilds < 3 && total < minPoints && wIdx < wildPool.length) {
        const w = wildPool[wIdx++];
        groups[i].push(w);
        total += cardPoints(w);
        curWilds++;
      }
    }
    if (total >= minPoints) return groups;

    // Pass 4: optional wild canasta meld if allowed and >= 3 wilds remain
    if (rules && rules.allowWildCanasta && wildPool.length - wIdx >= 3) {
      const wg = wildPool.slice(wIdx);
      groups.push(wg);
      total += meldPointsSum(wg);
    }
    return total >= minPoints ? groups : null;
  }

  function buildEndResult(state, endReason, goingOutSeat, concealed) {
    const n = state.rules.playerCount;
    const goTeam = goingOutSeat >= 0 ? teamOf(goingOutSeat, n) : -1;
    state.phase = 'over';
    state.goingOutSeat = goingOutSeat;
    state.goingOutTeam = goTeam;
    state.goingOutConcealed = Boolean(concealed);
    state.endReason = endReason;

    const teams = [0, 1].map(t => {
      const hasAnyMeld = state.melds[t].length > 0;
      const r3Count = state.red3s[t].length;
      const r3Abs = r3Count === 4 ? 800 : r3Count * 100;
      const red3Bonus = r3Count === 0 ? 0 : (hasAnyMeld ? r3Abs : -r3Abs);

      let natCanastas = 0, mixCanastas = 0, wildCanastas = 0;
      let meldBase = 0;
      for (let i = 0; i < state.melds[t].length; i++) {
        const m = state.melds[t][i];
        meldBase += meldPointsSum(m.cards);
        if (m.canasta === 'natural') natCanastas++;
        else if (m.canasta === 'mixed') mixCanastas++;
        else if (m.canasta === 'wild') wildCanastas++;
      }
      const canastaBonus = natCanastas * 500 + mixCanastas * 300 + wildCanastas * 1000;
      const goOutBonus = (goTeam === t) ? (concealed ? 200 : 100) : 0;

      let handPenalty = 0;
      const seats = teamSeats(t, n);
      for (let i = 0; i < seats.length; i++) {
        handPenalty += meldPointsSum(state.hands[seats[i]]);
      }

      const roundDelta = negZero(red3Bonus + canastaBonus + goOutBonus + meldBase - handPenalty);
      const newMatchScore = negZero(state.initialMatchScores[t] + roundDelta);
      state.matchScores[t] = newMatchScore;

      return {
        team: t,
        red3Count: r3Count,
        red3Bonus: negZero(red3Bonus),
        natCanastas,
        mixCanastas,
        wildCanastas,
        canastaBonus: negZero(canastaBonus),
        goOutBonus: negZero(goOutBonus),
        meldBase: negZero(meldBase),
        handPenalty: negZero(handPenalty),
        roundDelta,
        matchScore: newMatchScore
      };
    });

    const target = state.rules.targetScore;
    let matchWinner = -1;
    const s0 = teams[0].matchScore, s1 = teams[1].matchScore;
    if (s0 >= target || s1 >= target) {
      if (s0 > s1) matchWinner = 0;
      else if (s1 > s0) matchWinner = 1;
      else matchWinner = -1; // tie -> play another round
    }

    state.roundResult = {
      teams,
      goingOutSeat,
      goingOutTeam: goTeam,
      goingOutConcealed: Boolean(concealed),
      endReason,
      matchWinner
    };
  }

  function applyDrawStock(state, seat, forcedCards) {
    if (state.phase !== 'draw' || state.turn !== seat) return { ok: false, reason: 'not_draw_phase' };
    if (state.stock.length === 0) return { ok: false, reason: 'stock_empty' };

    const team = teamOf(seat, state.rules.playerCount);
    state.teamHadMeldBeforeTurn[team] = state.teamHasMelded[team];

    const want = drawCountOf(state.rules);
    const drawn = [];
    if (Array.isArray(forcedCards) && forcedCards.length > 0) {
      for (let i = 0; i < forcedCards.length; i++) {
        state.hands[seat].push(forcedCards[i]);
        drawn.push(forcedCards[i]);
      }
    } else {
      for (let i = 0; i < want && state.stock.length > 0; i++) {
        const c = state.stock.pop();
        state.hands[seat].push(c);
        drawn.push(c);
      }
    }

    const r3 = drainRed3s(state, seat, !Array.isArray(forcedCards));
    state.hands[seat] = sortCardsByRank(state.hands[seat]);
    state.lastDrawCards = drawn.concat(r3.drawn);
    state.lastDrawRed3s = r3.moved;
    state.phase = 'meld';
    state.log.push({
      seat,
      type: 'drawStock',
      count: drawn.length,
      red3s: r3.moved.length ? r3.moved.slice() : undefined
    });
    return { ok: true, drawn, red3s: r3.moved, replacements: r3.drawn };
  }

  function applyTakeDiscard(state, seat, pairCards, extraGroups) {
    const check = validateTakeDiscard(state, seat, pairCards, extraGroups);
    if (!check.ok) return check;
    const team = teamOf(seat, state.rules.playerCount);
    state.teamHadMeldBeforeTurn[team] = state.teamHasMelded[team];

    const pair = Array.isArray(pairCards) ? pairCards.slice() : [];
    const extras = Array.isArray(extraGroups) ? extraGroups : [];
    const top = state.discardPile.pop();
    const restPile = state.discardPile.splice(0, state.discardPile.length);
    state.pileFrozenByWild = false;

    // Remove pair & extras from hand
    const used = pair.slice();
    for (let i = 0; i < extras.length; i++) {
      for (let j = 0; j < extras[i].length; j++) used.push(extras[i][j]);
    }
    state.hands[seat] = removeCards(state.hands[seat], used);
    removeKnownPick(state, seat, used);

    // Apply top + pair meld
    const existing = findTeamMeld(state, team, check.topRank);
    if (existing) {
      existing.cards.push(top, ...pair);
      updateMeldStats(existing);
    } else {
      const m = updateMeldStats({
        rank: check.topRank,
        kind: 'natural',
        cards: [top, ...pair],
        naturals: 0,
        wilds: 0,
        canasta: null
      });
      state.melds[team].push(m);
    }

    // Apply extra opening melds
    for (let i = 0; i < check.extraClassified.length; i++) {
      const ec = check.extraClassified[i];
      const m = updateMeldStats({
        rank: ec.info.rank,
        kind: ec.info.kind,
        cards: ec.cards.slice(),
        naturals: 0,
        wilds: 0,
        canasta: null
      });
      state.melds[team].push(m);
    }

    state.teamHasMelded[team] = true;

    // Add buried pile cards to hand & track publicly known pickups for AI/Card Tracker!
    const pickedRed3s = [];
    for (let i = 0; i < restPile.length; i++) {
      const c = restPile[i];
      if (isRed3(c)) {
        state.red3s[team].push(c);
        pickedRed3s.push(c);
      } else {
        state.hands[seat].push(c);
        state.knownOppPicks[seat].push(c);
      }
    }
    state.hands[seat] = sortCardsByRank(state.hands[seat]);
    state.lastDrawCards = [top];
    state.lastDrawRed3s = pickedRed3s;
    state.log.push({
      seat,
      type: 'takeDiscard',
      cards: [top, ...pair],
      rank: check.topRank,
      count: restPile.length + 1,
      points: check.totalOpenPoints,
      extras: check.extraClassified.length ? check.extraClassified.map(ec => ec.cards.slice()) : undefined,
      red3s: pickedRed3s.length ? pickedRed3s : undefined
    });

    if (state.hands[seat].length === 0 && hasAnyCanasta(state, team)) {
      const concealed = !state.teamHadMeldBeforeTurn[team];
      state.log.push({ seat, type: 'goOut', concealed });
      buildEndResult(state, 'goOut', seat, concealed);
      return { ok: true, wentOut: true, concealed, tookCount: restPile.length + 1 };
    }

    state.phase = 'meld';
    return { ok: true, tookCount: restPile.length + 1, red3s: pickedRed3s, totalOpenPoints: check.totalOpenPoints };
  }

  // Atomic meldBatch: melds 1 or more new groups (and optional layoffs) simultaneously!
  // Crucial for initial opening minimum (e.g. two 25-pt melds = 50 pts) & Concealed Going Out!
  function applyMeldBatch(state, seat, newGroups, layoffs) {
    if (state.phase !== 'meld' || state.turn !== seat) return { ok: false, reason: 'not_meld_phase' };
    const groups = Array.isArray(newGroups) ? newGroups : [];
    const lays = Array.isArray(layoffs) ? layoffs : [];
    if (groups.length === 0 && lays.length === 0) return { ok: false, reason: 'empty_meld' };

    const team = teamOf(seat, state.rules.playerCount);
    const hand = state.hands[seat];
    const allUsed = [];
    for (let i = 0; i < groups.length; i++) {
      if (!Array.isArray(groups[i])) return { ok: false, reason: 'invalid_group' };
      for (let j = 0; j < groups[i].length; j++) allUsed.push(groups[i][j]);
    }
    for (let i = 0; i < lays.length; i++) {
      if (!lays[i] || !Array.isArray(lays[i].cards)) return { ok: false, reason: 'invalid_layoff' };
      for (let j = 0; j < lays[i].cards.length; j++) allUsed.push(lays[i].cards[j]);
    }
    if (!hasAllInHand(hand, allUsed)) return { ok: false, reason: 'not_in_hand' };

    // Calculate if team will have a Canasta after this batch
    let addedCanastas = 0;
    const seenRanks = new Set();
    const parsedGroups = [];
    let batchPoints = 0;
    let hasBlack3Group = false;

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      // Allow black 3 provisionally; we verify final hand count == 0 or 1 below
      const info = classifyMeldCards(g, state.rules, { allowBlack3: true });
      if (!info) return { ok: false, reason: 'invalid_meld' };
      if (info.kind === 'black3') hasBlack3Group = true;
      if (findTeamMeld(state, team, info.rank) || seenRanks.has(info.rank)) {
        return { ok: false, reason: 'duplicate_meld_rank' };
      }
      seenRanks.add(info.rank);
      batchPoints += info.points;
      if (info.kind !== 'black3' && g.length >= 7) addedCanastas++;
      parsedGroups.push({ cards: g.slice(), info });
    }

    // Validate layoffs (cannot lay off onto existing meld before opening!)
    if (lays.length > 0 && !state.teamHasMelded[team]) {
      return { ok: false, reason: 'must_open_first' };
    }
    const parsedLays = [];
    const layTotals = new Map();
    for (let i = 0; i < lays.length; i++) {
      const l = lays[i];
      const target = findTeamMeld(state, team, l.rank);
      if (!target) return { ok: false, reason: 'meld_not_found' };
      const prevAdd = layTotals.get(l.rank) || [];
      const merged = prevAdd.concat(l.cards);
      if (!canLayoffToMeld(target, merged, state.rules)) {
        return { ok: false, reason: 'illegal_layoff' };
      }
      layTotals.set(l.rank, merged);
      if (!target.canasta && target.cards.length + merged.length >= 7) {
        addedCanastas++;
      }
      batchPoints += meldPointsSum(l.cards);
      parsedLays.push({ rank: l.rank, cards: l.cards.slice() });
    }

    // Initial meld minimum check
    if (!state.teamHasMelded[team]) {
      const req = initialMeldMin(state.initialMatchScores[team], state.rules);
      // Black-3 go-out points count only if team already has a Canasta in this concealed hand!
      if (batchPoints < req) {
        return { ok: false, reason: 'below_initial_min', points: batchPoints, required: req };
      }
    }

    const remainCount = hand.length - allUsed.length;
    const willHaveCanasta = hasAnyCanasta(state, team) || addedCanastas > 0;
    if (hasBlack3Group) {
      if (!willHaveCanasta || remainCount > 1) {
        return { ok: false, reason: 'black3_only_go_out' };
      }
    }
    if (remainCount === 0 && !willHaveCanasta) {
      return { ok: false, reason: 'no_canasta_to_go_out' };
    }

    // Commit changes
    state.hands[seat] = sortCardsByRank(removeCards(hand, allUsed));
    removeKnownPick(state, seat, allUsed);

    for (let i = 0; i < parsedGroups.length; i++) {
      const pg = parsedGroups[i];
      const m = updateMeldStats({
        rank: pg.info.rank,
        kind: pg.info.kind,
        cards: pg.cards,
        naturals: 0,
        wilds: 0,
        canasta: null
      });
      state.melds[team].push(m);
    }
    for (let i = 0; i < parsedLays.length; i++) {
      const pl = parsedLays[i];
      const target = findTeamMeld(state, team, pl.rank);
      target.cards.push(...pl.cards);
      updateMeldStats(target);
    }
    if (parsedGroups.length + parsedLays.length === 1) {
      if (parsedGroups.length === 1) {
        const pg = parsedGroups[0];
        state.log.push({ seat, type: 'meld', rank: pg.info.rank, cards: pg.cards.slice(), points: pg.info.points });
      } else {
        const pl = parsedLays[0];
        state.log.push({ seat, type: 'layoff', rank: pl.rank, cards: pl.cards.slice(), points: meldPointsSum(pl.cards) });
      }
    } else {
      state.log.push({
        seat,
        type: 'meldBatch',
        groups: parsedGroups.map(pg => pg.cards.slice()),
        layoffs: parsedLays.map(pl => ({ rank: pl.rank, cards: pl.cards.slice() })),
        points: batchPoints
      });
    }
    state.teamHasMelded[team] = true;

    if (state.hands[seat].length === 0) {
      const concealed = !state.teamHadMeldBeforeTurn[team];
      state.log.push({ seat, type: 'goOut', concealed });
      buildEndResult(state, 'goOut', seat, concealed);
      return { ok: true, wentOut: true, concealed, points: batchPoints };
    }
    return { ok: true, wentOut: false, points: batchPoints };
  }

  function applyMeld(state, seat, cards) {
    return applyMeldBatch(state, seat, [cards], []);
  }

  function applyLayoff(state, seat, rank, cards) {
    return applyMeldBatch(state, seat, [], [{ rank, cards }]);
  }

  function applyDiscard(state, seat, card) {
    if (state.phase !== 'meld' || state.turn !== seat) return { ok: false, reason: 'not_meld_phase' };
    const hand = state.hands[seat];
    if (!hasAllInHand(hand, [card])) return { ok: false, reason: 'not_in_hand' };
    if (isRed3(card)) return { ok: false, reason: 'cannot_discard_red3' };

    const team = teamOf(seat, state.rules.playerCount);
    const willEmpty = hand.length === 1;
    if (willEmpty && !hasAnyCanasta(state, team)) {
      return { ok: false, reason: 'no_canasta_to_go_out' };
    }

    state.hands[seat] = sortCardsByRank(removeCards(hand, [card]));
    removeKnownPick(state, seat, [card]);
    state.discardPile.push(card);
    if (isWild(card)) {
      state.pileFrozenByWild = true;
    }
    state.log.push({ seat, type: 'discard', cards: [card] });

    if (willEmpty) {
      const concealed = !state.teamHadMeldBeforeTurn[team];
      state.log.push({ seat, type: 'goOut', concealed });
      buildEndResult(state, 'goOut', seat, concealed);
      return { ok: true, wentOut: true, concealed };
    }

    // Advance turn
    state.turn = (seat + 1) % state.rules.playerCount;
    state.phase = 'draw';
    const nextTeam = teamOf(state.turn, state.rules.playerCount);
    state.teamHadMeldBeforeTurn[nextTeam] = state.teamHasMelded[nextTeam];

    // If stock is empty and next player cannot take the discard pile, round ends immediately!
    if (state.stock.length === 0 && !canSeatTakeDiscardAny(state, state.turn)) {
      buildEndResult(state, 'stockEmpty', -1, false);
      return { ok: true, wentOut: false, stockEnded: true };
    }

    return { ok: true, wentOut: false };
  }

  function applyEndExhausted(state, seat) {
    if (state.phase !== 'draw' || state.turn !== seat || state.stock.length > 0) {
      return { ok: false, reason: 'cannot_end_exhausted' };
    }
    state.log.push({ seat, type: 'endExhausted' });
    buildEndResult(state, 'stockEmpty', -1, false);
    return { ok: true };
  }

  // Classic Canasta safeguard: when a player has exactly 1 card left and their team
  // has no Canasta yet, they may NOT discard it to go out; instead they keep it and pass.
  function applyPassNoDiscard(state, seat) {
    if (state.phase !== 'meld' || state.turn !== seat) return { ok: false, reason: 'not_meld_phase' };
    const team = teamOf(seat, state.rules.playerCount);
    if (state.hands[seat].length !== 1 || hasAnyCanasta(state, team)) {
      return { ok: false, reason: 'must_discard' };
    }
    state.log.push({ seat, type: 'passHold' });
    state.turn = (seat + 1) % state.rules.playerCount;
    state.phase = 'draw';
    const nextTeam = teamOf(state.turn, state.rules.playerCount);
    state.teamHadMeldBeforeTurn[nextTeam] = state.teamHasMelded[nextTeam];
    if (state.stock.length === 0 && !canSeatTakeDiscardAny(state, state.turn)) {
      buildEndResult(state, 'stockEmpty', -1, false);
      return { ok: true, stockEnded: true };
    }
    return { ok: true };
  }

  // Unified action dispatcher: checks reqId idempotency, stale seq & controllerEpoch
  // strictly BEFORE checking phase === 'over' (prevents late-retry/replay errors).
  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') {
      return { ok: false, reason: 'invalid_action' };
    }
    if (!Array.isArray(state.processedReqIds)) state.processedReqIds = [];
    if (!Number.isInteger(state.seq)) state.seq = 0;
    if (!Number.isInteger(state.controllerEpoch)) state.controllerEpoch = 0;

    const reqId = (typeof action.reqId === 'string' && action.reqId.length > 0) ? action.reqId : null;
    if (reqId && state.processedReqIds.includes(reqId)) {
      return { ok: false, reason: 'duplicate_req', ignored: true };
    }
    if (Number.isInteger(action.seq) && action.seq < state.seq) {
      return { ok: false, reason: 'stale_seq', ignored: true };
    }
    if (Number.isInteger(action.controllerEpoch) && action.controllerEpoch !== state.controllerEpoch) {
      return { ok: false, reason: 'stale_epoch', ignored: true };
    }
    if (state.phase === 'over') {
      return { ok: false, reason: 'game_over' };
    }
    const n = state.rules.playerCount;
    if (!Number.isInteger(action.seat) || action.seat < 0 || action.seat >= n) {
      return { ok: false, reason: 'invalid_seat' };
    }

    let res = { ok: false, reason: 'unknown_action' };
    if (action.type === 'drawStock') {
      res = applyDrawStock(state, action.seat);
    } else if (action.type === 'takeDiscard') {
      res = applyTakeDiscard(state, action.seat, action.pairCards || [], action.extraGroups || []);
    } else if (action.type === 'meld') {
      res = applyMeld(state, action.seat, action.cards || []);
    } else if (action.type === 'layoff') {
      res = applyLayoff(state, action.seat, action.rank, action.cards || []);
    } else if (action.type === 'meldBatch') {
      res = applyMeldBatch(state, action.seat, action.newGroups || [], action.layoffs || []);
    } else if (action.type === 'discard') {
      res = applyDiscard(state, action.seat, action.card);
    } else if (action.type === 'passHold') {
      res = applyPassNoDiscard(state, action.seat);
    } else if (action.type === 'endExhausted') {
      res = applyEndExhausted(state, action.seat);
    }

    if (res && res.ok) {
      state.seq += 1;
      if (reqId) {
        state.processedReqIds.push(reqId);
        if (state.processedReqIds.length > 64) state.processedReqIds.shift();
      }
    }
    return res;
  }

  // Strictly isolated state snapshot for a specific player (or -1 for spectator / public sync).
  function sanitizeStateForPlayer(state, playerSeat) {
    const target = Number.isInteger(playerSeat) ? playerSeat : -1;
    const vis = visibleState(state, target);
    vis.seq = Number.isInteger(state.seq) ? state.seq : 0;
    vis.controllerEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;
    return vis;
  }

  // Strictly isolated visibleState for AI & Evaluation (never leaks opponent hands or stock order!)
  function visibleState(state, seat) {
    const n = state.rules.playerCount;
    const hands = new Array(n);
    const handCounts = new Array(n);
    const knownOppPicks = new Array(n);
    for (let i = 0; i < n; i++) {
      hands[i] = i === seat ? (state.hands[i] ? state.hands[i].slice() : []) : [];
      handCounts[i] = handCountOf(state, i);
      knownOppPicks[i] = state.knownOppPicks[i] ? state.knownOppPicks[i].slice() : [];
    }
    return {
      rules: {
        playerCount: state.rules.playerCount,
        targetScore: state.rules.targetScore,
        variant: state.rules.variant,
        allowWildCanasta: state.rules.allowWildCanasta
      },
      viewerSeat: seat,
      round: state.round,
      dealer: state.dealer,
      turn: state.turn,
      phase: state.phase,
      stockCount: Array.isArray(state.stock) ? state.stock.length : (state.stockCount || 0),
      discardPile: state.discardPile.slice(),
      pileFrozenByWild: state.pileFrozenByWild,
      hands,
      handCounts,
      red3s: [state.red3s[0].slice(), state.red3s[1].slice()],
      melds: [
        state.melds[0].map(cloneMeld),
        state.melds[1].map(cloneMeld)
      ],
      teamHasMelded: [state.teamHasMelded[0], state.teamHasMelded[1]],
      teamHadMeldBeforeTurn: [state.teamHadMeldBeforeTurn[0], state.teamHadMeldBeforeTurn[1]],
      initialMatchScores: [state.initialMatchScores[0], state.initialMatchScores[1]],
      matchScores: [state.matchScores[0], state.matchScores[1]],
      knownOppPicks,
      log: state.log.map(e => ({
        seat: e.seat,
        type: e.type,
        cards: e.cards ? e.cards.slice() : undefined,
        rank: e.rank,
        points: e.points,
        count: e.count,
        red3s: e.red3s ? e.red3s.slice() : undefined,
        concealed: e.concealed
      })),
      goingOutSeat: state.goingOutSeat,
      goingOutTeam: state.goingOutTeam,
      goingOutConcealed: state.goingOutConcealed,
      endReason: state.endReason,
      roundResult: state.roundResult ? Object.assign({}, state.roundResult) : null
    };
  }

  // Hand count helper reading handCounts first when available
  function handCountOf(state, seat) {
    if (state.handCounts && Number.isInteger(state.handCounts[seat])) return state.handCounts[seat];
    return state.hands && state.hands[seat] ? state.hands[seat].length : 0;
  }

  // Compute remaining distribution across all 108 cards for the Card Tracker page
  function computeCardTracker(vis, seat) {
    const myHand = new Set(vis.hands[seat] || []);
    const meldedSet = new Set();
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < vis.melds[t].length; i++) {
        const cs = vis.melds[t][i].cards;
        for (let j = 0; j < cs.length; j++) meldedSet.add(cs[j]);
      }
      for (let i = 0; i < vis.red3s[t].length; i++) meldedSet.add(vis.red3s[t][i]);
    }
    const discardSet = new Set(vis.discardPile || []);
    const oppPickSet = new Set();
    const n = vis.rules.playerCount;
    for (let s = 0; s < n; s++) {
      if (s === seat) continue;
      const kp = vis.knownOppPicks[s] || [];
      for (let j = 0; j < kp.length; j++) oppPickSet.add(kp[j]);
    }

    const bucketOrder = [
      { key: 'A', label: 'A', match: u => !isJoker(u) && PC.faceOf(u) === 0, total: 8, cat: 'nat' },
      { key: 'K', label: 'K', match: u => !isJoker(u) && PC.faceOf(u) === 12, total: 8, cat: 'nat' },
      { key: 'Q', label: 'Q', match: u => !isJoker(u) && PC.faceOf(u) === 11, total: 8, cat: 'nat' },
      { key: 'J', label: 'J', match: u => !isJoker(u) && PC.faceOf(u) === 10, total: 8, cat: 'nat' },
      { key: '10', label: '10', match: u => !isJoker(u) && PC.faceOf(u) === 9, total: 8, cat: 'nat' },
      { key: '9', label: '9', match: u => !isJoker(u) && PC.faceOf(u) === 8, total: 8, cat: 'nat' },
      { key: '8', label: '8', match: u => !isJoker(u) && PC.faceOf(u) === 7, total: 8, cat: 'nat' },
      { key: '7', label: '7', match: u => !isJoker(u) && PC.faceOf(u) === 6, total: 8, cat: 'nat' },
      { key: '6', label: '6', match: u => !isJoker(u) && PC.faceOf(u) === 5, total: 8, cat: 'nat' },
      { key: '5', label: '5', match: u => !isJoker(u) && PC.faceOf(u) === 4, total: 8, cat: 'nat' },
      { key: '4', label: '4', match: u => !isJoker(u) && PC.faceOf(u) === 3, total: 8, cat: 'nat' },
      { key: 'R3', label: '♥♦3', match: isRed3, total: 4, cat: 'red3' },
      { key: 'B3', label: '♣♠3', match: isBlack3, total: 4, cat: 'blk3' },
      { key: '2', label: '2★', match: u => !isJoker(u) && PC.faceOf(u) === 1, total: 8, cat: 'wild' },
      { key: 'JK', label: 'Jkr', match: isJoker, total: 4, cat: 'wild' }
    ];

    const rows = bucketOrder.map(b => {
      let mine = 0, melded = 0, discard = 0, oppKnown = 0;
      for (let u = 0; u < DECK_SIZE; u++) {
        if (!b.match(u)) continue;
        if (myHand.has(u)) mine++;
        else if (meldedSet.has(u)) melded++;
        else if (discardSet.has(u)) discard++;
        else if (oppPickSet.has(u)) oppKnown++;
      }
      const unseen = b.total - mine - melded - discard - oppKnown;
      return { key: b.key, label: b.label, cat: b.cat, total: b.total, mine, melded, discard, oppKnown, unseen };
    });

    const wildRow2 = rows.find(r => r.key === '2');
    const wildRowJ = rows.find(r => r.key === 'JK');
    return {
      rows,
      wildUnseen: wildRow2.unseen + wildRowJ.unseen,
      wildTotal: 12,
      red3Out: vis.red3s[0].length + vis.red3s[1].length
    };
  }

  // Record Codec (CANASTA-RECORD v1)
  function encodeRecord(state) {
    const payload = {
      v: 1,
      rules: normalizeRules(state.rules),
      seed: state.seed,
      dealer: state.dealer,
      round: state.round,
      initialMatchScores: state.initialMatchScores.slice(),
      moves: state.log.filter(e => e.type !== 'red3').map(e => {
        const m = { s: e.seat, t: e.type };
        if (e.cards && e.cards.length) m.c = e.cards.slice();
        if (e.rank !== undefined) m.r = e.rank;
        if (e.extras && e.extras.length) m.ex = e.extras.map(g => g.slice());
        if (e.groups && e.groups.length) m.g = e.groups.map(g => g.slice());
        if (e.layoffs && e.layoffs.length) m.l = e.layoffs.map(l => ({ r: l.rank, c: l.cards.slice() }));
        if (e.concealed) m.x = 1;
        return m;
      })
    };
    return RECORD_HEADER + '\n' + JSON.stringify(payload);
  }

  function decodeRecord(text) {
    if (typeof text !== 'string') throw Error('Invalid record text');
    const trimmed = text.trim();
    const lines = trimmed.split(/\r?\n/);
    if (lines[0].trim() !== RECORD_HEADER) throw Error('Missing CANASTA-RECORD v1 header');
    const body = lines.slice(1).join('\n').trim();
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw Error('Corrupted record JSON');
    }
    if (!data || data.v !== 1 || !Number.isFinite(Number(data.seed))) throw Error('Invalid record payload');
    const rules = normalizeRules(data.rules);
    const state = createGame({
      rules,
      seed: Number(data.seed) >>> 0,
      dealer: Number(data.dealer) || 0,
      round: Number(data.round) || 1,
      matchScores: Array.isArray(data.initialMatchScores) ? data.initialMatchScores : [0, 0]
    });
    const moves = Array.isArray(data.moves) ? data.moves : [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!m || state.phase === 'over') break;
      if (m.t === 'drawStock') {
        applyDrawStock(state, m.s);
      } else if (m.t === 'takeDiscard') {
        const pair = Array.isArray(m.c) ? m.c.slice(1) : [];
        applyTakeDiscard(state, m.s, pair, Array.isArray(m.ex) ? m.ex : []);
      } else if (m.t === 'meld') {
        applyMeld(state, m.s, m.c || []);
      } else if (m.t === 'layoff') {
        applyLayoff(state, m.s, m.r, m.c || []);
      } else if (m.t === 'meldBatch') {
        const lay = Array.isArray(m.l) ? m.l.map(x => ({ rank: x.r, cards: x.c })) : [];
        applyMeldBatch(state, m.s, Array.isArray(m.g) ? m.g : [], lay);
      } else if (m.t === 'discard') {
        if (Array.isArray(m.c) && m.c.length) applyDiscard(state, m.s, m.c[0]);
      } else if (m.t === 'passHold') {
        applyPassNoDiscard(state, m.s);
      } else if (m.t === 'endExhausted') {
        applyEndExhausted(state, m.s);
      }
    }
    return state;
  }

  // Helper to build a guaranteed-unique 108-card puzzle state
  function buildPuzzleState(spec) {
    const used = new Set();
    const take = uid => {
      if (!Number.isInteger(uid) || uid < 0 || uid >= DECK_SIZE || used.has(uid)) {
        throw Error('Puzzle duplicate or invalid uid: ' + uid + ' in ' + spec.id);
      }
      used.add(uid);
      return uid;
    };
    const rules = normalizeRules(spec.rules || DEFAULT_RULES);
    const n = rules.playerCount;
    const hands = spec.hands.map(h => sortCardsByRank(h.map(take)));
    const red3s = [
      (spec.red3s && spec.red3s[0] ? spec.red3s[0].map(take) : []),
      (spec.red3s && spec.red3s[1] ? spec.red3s[1].map(take) : [])
    ];
    const melds = [0, 1].map(t => ((spec.melds && spec.melds[t]) || []).map(m => {
      const cs = m.cards.map(take);
      return updateMeldStats({ rank: m.rank, kind: m.kind || 'natural', cards: cs, naturals: 0, wilds: 0, canasta: null });
    }));
    const discardPile = (spec.discardPile || []).map(take);
    const stock = [];
    for (let u = 0; u < DECK_SIZE; u++) {
      if (!used.has(u)) stock.push(u);
    }
    const initScores = spec.initialMatchScores ? spec.initialMatchScores.slice() : [0, 0];
    return {
      rules,
      seed: spec.seed || 1001,
      round: 1,
      dealer: n - 1,
      turn: 0,
      phase: spec.phase || 'meld',
      stock,
      discardPile,
      pileFrozenByWild: Boolean(spec.pileFrozenByWild),
      hands,
      red3s,
      melds,
      teamHasMelded: [melds[0].length > 0, melds[1].length > 0],
      teamHadMeldBeforeTurn: [melds[0].length > 0, melds[1].length > 0],
      initialMatchScores: [initScores[0], initScores[1]],
      matchScores: [initScores[0], initScores[1]],
      knownOppPicks: Array.from({ length: n }, () => []),
      initialDeck: null,
      log: [],
      goingOutSeat: -1,
      goingOutTeam: -1,
      goingOutConcealed: false,
      endReason: null,
      roundResult: null,
      puzzleId: spec.id,
      p2pVerified: false,
      lastDrawCards: [],
      lastDrawRed3s: [],
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
  }

  // Exact UID helper: cardId = suit*13 + face (0=C,1=D,2=H,3=S; 0=A,1=2,2=3..12=K; 52=JB,53=JR), deck 0 or 1
  const U = (suit, face, d) => (d ? 54 : 0) + (suit * 13 + face);
  const JK = (big, d) => (d ? 54 : 0) + (big ? 53 : 52);

  // 10 Classic Tactical Canasta Puzzles (every uid strictly unique in 0..107!)
  const PUZZLES = [
    {
      id: 'p1-open-50',
      theme: 'opening',
      titleKey: 'pz1Title',
      goalKey: 'pz1Goal',
      hintKey: 'pz1Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [400, 320],
          phase: 'meld',
          hands: [
            // A A (40) + 2 (20) = 60 pts! Opens past 50 cleanly!
            [U(0,0,0), U(2,0,0), U(1,1,0), U(0,12,0), U(3,12,0), U(0,8,0), U(1,6,0), U(2,5,0), U(3,4,0), U(0,3,0), U(1,9,0)],
            [U(1,10,0), U(2,10,0), U(3,10,0), U(0,7,0), U(1,7,0), U(2,7,0), U(0,4,0), U(1,4,0), U(2,4,0), U(0,2,0), U(3,2,0)],
            [U(0,11,0), U(1,11,0), U(2,11,0), U(0,9,0), U(2,9,0), U(3,9,0), U(0,6,0), U(2,6,0), U(3,6,0), U(0,5,0), U(1,5,0)],
            [U(1,12,0), U(2,12,0), U(0,10,0), U(0,8,1), U(1,8,0), U(2,8,0), U(3,8,0), U(3,7,0), U(3,5,0), U(1,3,0), U(2,3,0)]
          ],
          discardPile: [U(3,11,0)]
        });
      }
    },
    {
      id: 'p2-open-90',
      theme: 'opening',
      titleKey: 'pz2Title',
      goalKey: 'pz2Goal',
      hintKey: 'pz2Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [1850, 1200],
          phase: 'meld',
          hands: [
            // A A + JR (20+20+50 = 90!) OR K K K + Q Q Q (60) + JR
            [U(0,0,0), U(1,0,0), JK(1,0), U(0,12,0), U(1,12,0), U(2,12,0), U(0,11,0), U(1,11,0), U(2,11,0), U(0,3,0), U(1,3,0)],
            [U(0,10,0), U(1,10,0), U(2,10,0), U(0,9,0), U(1,9,0), U(2,9,0), U(0,8,0), U(1,8,0), U(2,8,0), U(0,4,0), U(1,4,0)],
            [U(0,7,0), U(1,7,0), U(2,7,0), U(0,6,0), U(1,6,0), U(2,6,0), U(0,5,0), U(1,5,0), U(2,5,0), U(3,5,0), U(3,6,0)],
            [U(3,12,0), U(3,11,0), U(3,10,0), U(3,9,0), U(3,8,0), U(3,7,0), U(3,4,0), U(2,4,0), U(2,3,0), U(3,3,0), U(0,2,0)]
          ],
          discardPile: [U(2,0,0)]
        });
      }
    },
    {
      id: 'p3-open-120',
      theme: 'opening',
      titleKey: 'pz3Title',
      goalKey: 'pz3Goal',
      hintKey: 'pz3Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [3450, 2900],
          phase: 'meld',
          hands: [
            // A A A + JR (110) + 10 10 10 (30) = 140 >= 120!
            [U(0,0,0), U(1,0,0), U(2,0,0), JK(1,0), U(0,9,0), U(1,9,0), U(2,9,0), U(0,4,0), U(1,4,0), U(2,4,0), U(3,3,0)],
            [U(0,12,0), U(1,12,0), U(2,12,0), U(0,11,0), U(1,11,0), U(2,11,0), U(0,8,0), U(1,8,0), U(2,8,0), U(0,5,0), U(1,5,0)],
            [U(0,10,0), U(1,10,0), U(2,10,0), U(0,7,0), U(1,7,0), U(2,7,0), U(0,6,0), U(1,6,0), U(2,6,0), U(3,6,0), U(3,7,0)],
            [U(3,12,0), U(3,11,0), U(3,10,0), U(3,9,0), U(3,8,0), U(3,5,0), U(2,5,0), U(3,4,0), U(2,3,0), U(0,3,0), U(0,2,0)]
          ],
          discardPile: [U(3,0,0)]
        });
      }
    },
    {
      id: 'p4-black3-stop',
      theme: 'freeze',
      titleKey: 'pz4Title',
      goalKey: 'pz4Goal',
      hintKey: 'pz4Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [1100, 1400],
          phase: 'meld',
          melds: [
            [{ rank: 10, kind: 'natural', cards: [U(0,10,0), U(1,10,0), U(2,10,0)] }],
            [{ rank: 12, kind: 'natural', cards: [U(0,12,0), U(1,12,0), U(2,12,0)] }]
          ],
          hands: [
            // Discard Black 3 to block East from picking the huge 9-card pile topped by K♠!
            [U(0,2,0), U(0,3,0), U(1,4,0), U(2,5,0), U(3,6,0)],
            [U(3,12,1), U(0,12,1), U(1,11,0), U(2,11,0), U(3,11,0)],
            [U(0,7,0), U(1,7,0), U(2,7,0), U(0,8,0), U(1,8,0)],
            [U(0,9,0), U(1,9,0), U(2,9,0), U(3,9,0), U(0,11,0)]
          ],
          discardPile: [U(0,4,0), U(1,5,0), U(2,6,0), U(3,7,0), U(0,5,0), U(1,6,0), U(2,4,0), U(3,5,0), U(3,12,0)]
        });
      }
    },
    {
      id: 'p5-wild-freeze',
      theme: 'freeze',
      titleKey: 'pz5Title',
      goalKey: 'pz5Goal',
      hintKey: 'pz5Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [900, 1200],
          phase: 'meld',
          melds: [
            [{ rank: 7, kind: 'natural', cards: [U(0,7,0), U(1,7,0), U(2,7,0)] }],
            [{ rank: 9, kind: 'natural', cards: [U(0,9,0), U(1,9,0), U(2,9,0)] }]
          ],
          hands: [
            // No Black 3! Freeze the 8-card discard pile with a 2 (wild) to stop opponent's easy pickup!
            [U(0,1,0), U(0,9,1), U(1,5,0), U(2,4,0), U(3,3,0)],
            [U(3,9,0), U(1,9,1), U(0,10,0), U(1,10,0), U(2,10,0)],
            [U(0,11,0), U(1,11,0), U(2,11,0), U(0,12,0), U(1,12,0)],
            [U(0,6,0), U(1,6,0), U(2,6,0), U(0,8,0), U(1,8,0)]
          ],
          discardPile: [U(0,3,0), U(1,4,0), U(2,5,0), U(3,6,0), U(0,5,0), U(1,3,0), U(2,3,0), U(3,4,0)]
        });
      }
    },
    {
      id: 'p6-frozen-pickup',
      theme: 'pickup',
      titleKey: 'pz6Title',
      goalKey: 'pz6Goal',
      hintKey: 'pz6Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [500, 600],
          phase: 'draw',
          pileFrozenByWild: true,
          hands: [
            // Frozen pile topped by Q♠! Hold 2 natural Qs + K K K (30) + Q Q Q (30) = 60 >= 50!
            [U(0,11,0), U(1,11,0), U(0,12,0), U(1,12,0), U(2,12,0), U(0,4,0), U(1,5,0)],
            [U(0,10,0), U(1,10,0), U(2,10,0), U(0,9,0), U(1,9,0), U(2,9,0), U(3,9,0)],
            [U(0,8,0), U(1,8,0), U(2,8,0), U(0,7,0), U(1,7,0), U(2,7,0), U(3,7,0)],
            [U(0,6,0), U(1,6,0), U(2,6,0), U(0,5,0), U(2,5,0), U(3,5,0), U(0,2,0)]
          ],
          discardPile: [U(0,1,0), U(0,3,0), U(1,3,0), U(2,3,0), U(3,4,0), U(0,0,0), U(1,0,0), U(2,0,0), U(3,11,0)]
        });
      }
    },
    {
      id: 'p7-protect-natural',
      theme: 'canasta',
      titleKey: 'pz7Title',
      goalKey: 'pz7Goal',
      hintKey: 'pz7Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [2100, 1950],
          phase: 'meld',
          melds: [
            // 6 pure natural 8s! Do NOT spoil with a wild (+300)! Add 8♠ for Natural +500!
            [{ rank: 7, kind: 'natural', cards: [U(0,7,0), U(1,7,0), U(2,7,0), U(3,7,0), U(0,7,1), U(1,7,1)] }],
            [{ rank: 10, kind: 'natural', cards: [U(0,10,0), U(1,10,0), U(2,10,0), U(3,10,0)] }]
          ],
          hands: [
            [U(2,7,1), U(0,1,0), U(0,4,0), U(1,5,0), U(2,6,0)],
            [U(0,12,0), U(1,12,0), U(2,12,0), U(3,12,0), U(0,2,0)],
            [U(0,9,0), U(1,9,0), U(2,9,0), U(3,9,0), U(0,3,0)],
            [U(0,11,0), U(1,11,0), U(2,11,0), U(3,11,0), U(1,3,0)]
          ],
          discardPile: [U(3,8,0)]
        });
      }
    },
    {
      id: 'p8-concealed-goout',
      theme: 'canasta',
      titleKey: 'pz8Title',
      goalKey: 'pz8Goal',
      hintKey: 'pz8Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [3800, 3500],
          phase: 'meld',
          hands: [
            // Team has NOT melded yet! Complete 7 pure Kings right out of hand for Concealed Going Out (+200 + +500)!
            [U(0,12,0), U(1,12,0), U(2,12,0), U(3,12,0), U(0,12,1), U(1,12,1), U(2,12,1), U(0,0,0), U(1,0,0), U(2,0,0), U(0,4,0)],
            [U(0,11,0), U(1,11,0), U(2,11,0), U(0,10,0), U(1,10,0), U(2,10,0), U(0,9,0), U(1,9,0), U(2,9,0), U(0,5,0), U(1,5,0)],
            [U(0,8,0), U(1,8,0), U(2,8,0), U(0,7,0), U(1,7,0), U(2,7,0), U(0,6,0), U(1,6,0), U(2,6,0), U(3,6,0), U(3,7,0)],
            [U(3,11,0), U(3,10,0), U(3,9,0), U(3,8,0), U(3,5,0), U(2,5,0), U(3,4,0), U(2,4,0), U(1,4,0), U(0,3,0), U(1,3,0)]
          ],
          discardPile: [U(3,0,0)]
        });
      }
    },
    {
      id: 'p9-red3-rescue',
      theme: 'red3',
      titleKey: 'pz9Title',
      goalKey: 'pz9Goal',
      hintKey: 'pz9Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [200, 1400],
          phase: 'meld',
          red3s: [[U(1,2,0), U(2,2,0), U(1,2,1)], []],
          melds: [
            [],
            [{ rank: 12, kind: 'natural', cards: [U(0,12,0), U(1,12,0), U(2,12,0), U(3,12,0), U(0,12,1), U(1,12,1), U(2,12,1)] }]
          ],
          hands: [
            // Danger! Team holds 3 red 3s (-300 penalty if unmelded!). Open Q Q Q + A A + 2 = 70 >= 50 to flip -300 -> +300 (+600 swing)!
            [U(0,11,0), U(1,11,0), U(2,11,0), U(0,0,0), U(1,0,0), U(0,1,0), U(0,4,0)],
            [U(0,9,0), U(1,9,0), U(2,9,0), U(0,3,0)],
            [U(0,8,0), U(1,8,0), U(2,8,0), U(0,7,0), U(1,7,0), U(2,7,0)],
            [U(0,10,0), U(1,10,0), U(2,10,0), U(0,6,0), U(1,6,0), U(2,6,0)]
          ],
          discardPile: [U(3,3,0)]
        });
      }
    },
    {
      id: 'p10-black3-goout',
      theme: 'goout',
      titleKey: 'pz10Title',
      goalKey: 'pz10Goal',
      hintKey: 'pz10Hint',
      build() {
        return buildPuzzleState({
          id: this.id,
          initialMatchScores: [4200, 3900],
          phase: 'meld',
          melds: [
            [{ rank: 8, kind: 'natural', cards: [U(0,8,0), U(1,8,0), U(2,8,0), U(3,8,0), U(0,8,1), U(1,8,1), U(2,8,1)] }],
            [{ rank: 11, kind: 'natural', cards: [U(0,11,0), U(1,11,0), U(2,11,0)] }]
          ],
          hands: [
            // Team already has 1 Canasta! Meld 3 pure Black 3s to go out (+100 + 15 pts)!
            [U(0,2,0), U(3,2,0), U(0,2,1)],
            [U(0,12,0), U(1,12,0), U(2,12,0), U(0,10,0), U(1,10,0)],
            [U(0,7,0), U(1,7,0), U(2,7,0), U(0,6,0), U(1,6,0)],
            [U(0,9,0), U(1,9,0), U(2,9,0), U(0,5,0), U(1,5,0)]
          ],
          discardPile: [U(0,4,0)]
        });
      }
    }
  ];

  const api = {
    DECK_SIZE,
    RECORD_HEADER,
    DEFAULT_RULES,
    RULE_PRESETS,
    MELD_FACES,
    FACE_NAMES,
    WILD_RANK_KEY,
    BLACK3_RANK_KEY,
    PUZZLES,
    negZero,
    normalizeRules,
    rulesEqual,
    initialHandSize,
    drawCountOf,
    teamOf,
    teamSeats,
    partnerOf,
    isJoker,
    isWild,
    isRed3,
    isBlack3,
    isNatural,
    naturalFaceOf,
    cardPoints,
    faceName,
    initialMeldMin,
    makeRng,
    shuffleDeck,
    sortCardsByRank,
    sortCardsBySuit,
    cloneState,
    updateMeldStats,
    teamCanastaCount,
    hasAnyCanasta,
    meldPointsSum,
    findTeamMeld,
    drainRed3s,
    createGame,
    createFromP2PDeal,
    topDiscard,
    isTopBlocked,
    isPileFrozenForTeam,
    isPileVisuallyFrozen,
    classifyMeldCards,
    hasAllInHand,
    canLayoffToMeld,
    validateTakeDiscard,
    canSeatTakeDiscardAny,
    findLegalTakeDiscardOptions,
    findOpeningGroups,
    applyDrawStock,
    applyTakeDiscard,
    applyMeldBatch,
    applyMeld,
    applyLayoff,
    applyDiscard,
    applyPassNoDiscard,
    applyEndExhausted,
    applyAction,
    sanitizeStateForPlayer,
    visibleState,
    handCountOf,
    computeCardTracker,
    encodeRecord,
    decodeRecord
  };

  root.CanastaCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
