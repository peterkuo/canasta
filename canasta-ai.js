/*
 * Canasta Classic — Human-ceiling 2v2 / 2P AI (Lv.1–Lv.6) & real-time Evaluation engine.
 * Strict visibleState isolation: NEVER reads hidden stock order or opponent hands.
 * Key tactics: exact initial meld (15/50/90/120/125), Natural Canasta (+500) protection,
 * Black-3 / Wild discard freeze against large piles, known-opponent-pickup avoidance,
 * red-3 penalty urgency, partner Canasta go-out timing, and zero-allocation CRN risk check for L6.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./canasta-core.js')
    : root.CanastaCore;
  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  function clampLevel(lvl) {
    const n = Number(lvl);
    if (!Number.isFinite(n)) return 4;
    return Math.max(1, Math.min(6, Math.round(n)));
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

  function hashVis(vis, seat) {
    let h = 2166136261 >>> 0;
    const mix = x => { h = Math.imul(h ^ (x & 0xff), 16777619) >>> 0; };
    mix(seat); mix(vis.turn); mix(vis.stockCount); mix(vis.discardPile.length); mix(vis.round);
    const hand = vis.hands[seat] || [];
    for (let i = 0; i < hand.length; i++) mix(hand[i]);
    if (vis.discardPile.length) mix(vis.discardPile[vis.discardPile.length - 1]);
    return h >>> 0;
  }

  function groupHandByRank(hand) {
    const map = new Map();
    const wilds = [];
    const black3s = [];
    for (let i = 0; i < hand.length; i++) {
      const u = hand[i];
      if (Core.isWild(u)) wilds.push(u);
      else if (Core.isBlack3(u)) black3s.push(u);
      else if (Core.isNatural(u)) {
        const f = PC.faceOf(u);
        if (!map.has(f)) map.set(f, []);
        map.get(f).push(u);
      }
    }
    wilds.sort((a, b) => Core.cardPoints(a) - Core.cardPoints(b)); // 2s first, Jokers last
    return { map, wilds, black3s };
  }

  // Evaluate how strongly the next opponent wants to pick up a candidate discard card
  function discardFeedRisk(vis, seat, card, tracker, level) {
    if (Core.isRed3(card)) return 99999;
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const oppTeam = 1 - myTeam;
    const nextSeat = (seat + 1) % n;
    const pileLen = vis.discardPile.length;
    const pilePts = Core.meldPointsSum(vis.discardPile);
    const oppHasMelded = vis.teamHasMelded[oppTeam];
    const oppMinHand = Math.min(...Core.teamSeats(oppTeam, n).map(s => Core.handCountOf(vis, s)));
    const nextHandCount = Core.handCountOf(vis, nextSeat);
    const frozenNow = vis.pileFrozenByWild;

    // L1: blind to opponents' melds & rarely freezes
    if (level === 1) {
      if (Core.isBlack3(card)) return 5;
      if (Core.isWild(card)) return 15;
      return 0;
    }

    // Black 3 completely stops next player for 1 turn!
    if (Core.isBlack3(card)) {
      const saveBonus = oppHasMelded ? (pileLen * 18 + pilePts * 0.65) : (pileLen * 7 + pilePts * 0.2);
      const urgentThreat = nextHandCount <= 3 ? 60 : 0;
      const mult = level === 2 ? 0.35 : (level === 3 ? 0.7 : 1.1);
      return -Math.min(280, (12 + saveBonus + urgentThreat) * mult);
    }

    // Wild freezes the pile for future turns (costly to lose a 2 or Joker!)
    if (Core.isWild(card)) {
      const cardVal = Core.cardPoints(card) === 50 ? 250 : 125;
      if (level <= 2) return 40; // L2 sometimes wastes wilds!
      if (level === 3) return cardVal + 20;
      // L4-L6: smartly freeze with a 2 only when pile is truly dangerous & not already frozen
      if (!frozenNow && oppHasMelded && (pileLen >= 6 || pilePts >= 85) && Core.cardPoints(card) === 20) {
        const freezeReward = pileLen * 24 + pilePts * 0.85 + (oppMinHand <= 4 ? 65 : 0);
        return Math.max(-65, cardVal - freezeReward);
      }
      return cardVal + (Core.cardPoints(card) === 50 ? 120 : 25);
    }

    const rank = PC.faceOf(card);
    const oppMeld = vis.melds[oppTeam].find(m => m.rank === rank);
    const myMeld = vis.melds[myTeam].find(m => m.rank === rank);
    const row = tracker.rows.find(r => r.cat === 'nat' && Core.FACE_NAMES[rank] === r.key);
    const unseenCount = row ? row.unseen : 4;

    let risk = 0;

    // Direct match to opponent's already-melded rank!
    if (oppMeld) {
      if (!frozenNow && oppHasMelded) {
        // Guaranteed pickup for next player!
        const directScale = level === 2 ? 0.35 : (level === 3 ? 0.72 : 1.15);
        risk += (175 + pileLen * 26 + pilePts * 0.9) * directScale;
        if (oppMeld.cards.length >= 5) risk += 150 * directScale;
        if (oppMeld.wilds === 0 && oppMeld.cards.length === 6) risk += 200 * directScale;
      } else {
        const probPair = Math.min(0.68, Math.max(0, (unseenCount - 1) * 0.17));
        risk += probPair * (95 + pileLen * 16 + pilePts * 0.55) * (level >= 4 ? 1.0 : 0.45);
      }
    } else if (oppHasMelded) {
      // L5-L6: track opponent's known picked-up discard cards!
      const known = vis.knownOppPicks[nextSeat] || [];
      let knownMatches = 0;
      for (let i = 0; i < known.length; i++) {
        if (Core.isNatural(known[i]) && PC.faceOf(known[i]) === rank) knownMatches++;
      }
      if (level >= 5 && knownMatches >= 2) {
        risk += 165 + pileLen * 24 + pilePts * 0.75;
      } else if (level >= 5 && knownMatches === 1) {
        risk += 68 + pileLen * 12 + pilePts * 0.35;
      } else if (level >= 4) {
        const pileWeight = frozenNow ? (pileLen * 5 + pilePts * 0.15) : (pileLen * 12 + pilePts * 0.42);
        const unseenProb = Math.min(0.55, Math.max(0, (unseenCount - 1) * 0.12));
        risk += unseenProb * pileWeight;
      }
    } else if (level >= 4) {
      const unseenProb = Math.min(0.45, Math.max(0, (unseenCount - 1) * 0.09));
      risk += unseenProb * (pileLen * 8 + pilePts * 0.3);
    }

    // L4-L6 card-counting safe discards (dead cards impossible to pair!)
    if (myMeld && myMeld.canasta) risk -= level >= 4 ? 22 : 8;
    if (level >= 4) {
      if (unseenCount <= 1) risk -= 28;
      if (unseenCount === 0) risk -= 55;
    }

    // Dump high-value penalty cards when opponent threatens to go out or stock is getting low!
    const val = Core.cardPoints(card);
    if (vis.stockCount <= 18 || oppMinHand <= 4) {
      risk -= val * (level >= 5 ? 1.45 : (level >= 4 ? 0.95 : 0.4));
    }
    return risk;
  }

  // Evaluate keeping vs discarding value of a card in own hand
  function cardKeepValue(vis, seat, card, grouped, tracker, level) {
    if (Core.isRed3(card)) return 9999;
    if (Core.isWild(card)) {
      return Core.cardPoints(card) === 50 ? 155 : 95;
    }
    if (Core.isBlack3(card)) {
      // Hold 1-2 black 3s as defensive stop cards when pile might grow!
      const pileLen = vis.discardPile.length;
      const myTeam = Core.teamOf(seat, vis.rules.playerCount);
      if (Core.hasAnyCanasta(vis, myTeam) && grouped.black3s.length >= 3) return 75;
      if (grouped.black3s.length >= 2 && pileLen < 4) return 22;
      if (pileLen >= 5) return 5; // encourage discarding black 3 NOW to freeze big pile!
      return 34; // keep as emergency brake
    }
    const rank = PC.faceOf(card);
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const myMeld = vis.melds[myTeam].find(m => m.rank === rank);
    const sameInHand = (grouped.map.get(rank) || []).length;
    const val = Core.cardPoints(card);
    const row = tracker.rows.find(r => r.cat === 'nat' && Core.FACE_NAMES[rank] === r.key);
    const unseenCount = row ? row.unseen : 4;

    if (myMeld) {
      if (myMeld.canasta) return 10 + val * 0.25; // already scored +500/+300; fine to discard or lay off
      const need = 7 - myMeld.cards.length;
      let v = 68 + (myMeld.wilds === 0 ? 22 : 6) + (need <= 2 ? 32 : 0);
      if (level >= 4 && myMeld.wilds === 0 && myMeld.cards.length >= 4) v += 24;
      return v;
    }

    let keep = 8 + val * 0.5;
    if (sameInHand >= 3) keep += 72;
    else if (sameInHand === 2) keep += 46 + (unseenCount >= 2 ? 12 : 0); // precious pair for pickup & opening!
    else {
      // Singleton
      if (unseenCount === 0) keep -= 10;
      else if (unseenCount >= 4) keep += 12;
      else if (unseenCount === 1) keep -= 6;
    }
    if (!vis.teamHasMelded[myTeam]) {
      const req = Core.initialMeldMin(vis.initialMatchScores[myTeam], vis.rules);
      if (sameInHand >= 2 && val >= 10) keep += req >= 90 ? 22 : 12;
    }
    return keep;
  }

  // Decide whether to take the discard pile vs draw from stock (draw phase)
  function evaluateDrawDecision(vis, seat, level, rng) {
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const options = Core.findLegalTakeDiscardOptions(vis, seat, 10);
    const pileLen = vis.discardPile.length;
    const pilePts = Core.meldPointsSum(vis.discardPile);
    const red3InPile = vis.discardPile.filter(Core.isRed3).length;
    const wildsInPile = vis.discardPile.filter(Core.isWild).length;

    // Estimate stock draw baseline EV
    const drawN = Core.drawCountOf(vis.rules);
    const stockEv = drawN * 26 + (vis.stockCount < 14 ? 8 : 0) + (vis.red3s[myTeam].length >= 2 && !vis.teamHasMelded[myTeam] ? -12 : 0);

    if (options.length === 0) {
      return {
        action: 'drawStock',
        ev: stockEv,
        stockEv,
        bestTake: null,
        candidates: [{ action: 'drawStock', label: 'drawStock', ev: Math.round(stockEv), cards: [] }]
      };
    }

    // Score every legal pickup option
    const myHand = vis.hands[seat] || [];
    const grouped = groupHandByRank(myHand);
    let best = null;
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      const top = Core.topDiscard(vis);
      const topRank = Core.naturalFaceOf(top);
      const existing = Core.findTeamMeld(vis, myTeam, topRank);
      const usesWild = opt.pairCards.some(Core.isWild);

      // Compute buried-pile value (excluding top card)
      let buriedVal = pilePts - Core.cardPoints(top);
      let bonus = 0;
      if (red3InPile > 0) bonus += red3InPile * (red3InPile === 4 ? 190 : 95);
      if (wildsInPile > 0) bonus += wildsInPile * 85;
      if (!vis.teamHasMelded[myTeam]) bonus += 55 + vis.red3s[myTeam].length * 90; // opening rescue!
      if (existing && !existing.canasta && existing.cards.length + 1 + opt.pairCards.length >= 7) {
        bonus += existing.wilds === 0 && !usesWild ? 420 : 250; // instant Canasta!
      }
      // Match synergy inside buried pile
      for (let k = 0; k < vis.discardPile.length - 1; k++) {
        const bc = vis.discardPile[k];
        if (Core.isNatural(bc)) {
          const bf = PC.faceOf(bc);
          const bm = Core.findTeamMeld(vis, myTeam, bf);
          if (bm && !bm.canasta) bonus += 24;
          else if ((grouped.map.get(bf) || []).length >= 2) bonus += 26;
          else if ((grouped.map.get(bf) || []).length === 1) bonus += 9;
        }
      }

      // Cost of committing a wild or bloating hand near opponent go-out
      let cost = 0;
      if (usesWild) {
        const w = opt.pairCards.find(Core.isWild);
        cost += Core.cardPoints(w) === 50 ? 115 : 58;
        if (existing && existing.wilds === 0 && existing.cards.length >= 4 && level >= 3) {
          cost += 160; // protect Natural Canasta +500!
        }
      }
      const oppMinHand = Math.min(...Core.teamSeats(1 - myTeam, n).map(s => Core.handCountOf(vis, s)));
      if (pileLen >= 10 && oppMinHand <= 2 && vis.stockCount < 14 && level >= 4) {
        cost += 140; // danger of opponent going out while we hold a huge pile!
      }
      // Tiny pile penalty if we're giving away pair flexibility late without Canasta gain
      if (pileLen === 1 && vis.teamHasMelded[myTeam] && !existing && !usesWild) {
        cost += 18;
      }

      const ev = buriedVal + bonus - cost + (pileLen >= 3 ? pileLen * 12 : 6);
      if (!best || ev > best.ev) {
        best = { opt, ev };
      }
    }

    // L1–L2 deliberately miss profitable pickups or take weak ones occasionally
    const drawCand = { action: 'drawStock', label: 'drawStock', ev: Math.round(stockEv), cards: [] };
    const takeCand = {
      action: 'takeDiscard',
      label: 'takeDiscard',
      ev: Math.round(best.ev),
      cards: best.opt.pairCards.slice(),
      extraGroups: best.opt.extraGroups.map(g => g.slice())
    };

    const margin = best.ev - stockEv;
    let pickTake = margin > 0;

    if (level === 1) {
      if (rng && rng() < 0.55) pickTake = false; // L1 misses most profitable pickups!
    } else if (level === 2) {
      if (Math.abs(margin) < 60 && rng && rng() < 0.40) pickTake = !pickTake;
    } else if (level === 3) {
      // L3 is too timid on big pickups or wastes wild on small 1-2 card piles
      if (best.opt.pairCards.some(Core.isWild) && pileLen <= 3) pickTake = false;
      else if (pileLen >= 2 && margin > 5) pickTake = true;
    } else if (level === 4) {
      pickTake = margin > -5 && (pileLen >= 2 || best.ev > stockEv + 18);
    } else if (level >= 5) {
      // L5-L6 aggressively grab medium/large piles when EV > stockEv & no disaster risk
      pickTake = margin > -10 && (pileLen >= 2 || !best.opt.pairCards.some(Core.isWild));
      if (level === 6 && vis.stockCount > 0 && pileLen >= 4 && !vis.pileFrozenByWild) {
        pickTake = true; // never leave a fat unfrozen pile for the enemy!
      }
    }

    const candidates = pickTake ? [takeCand, drawCand] : [drawCand, takeCand];
    return {
      action: pickTake ? 'takeDiscard' : 'drawStock',
      ev: pickTake ? best.ev : stockEv,
      stockEv,
      bestTake: best,
      candidates
    };
  }

  // Decide the best meld / layoff action during 'meld' phase (returns null if best to proceed to discard)
  function chooseMeldAction(vis, seat, level, rng) {
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const hand = vis.hands[seat] || [];
    const grouped = groupHandByRank(hand);
    const alreadyHasCanasta = Core.hasAnyCanasta(vis, myTeam);
    const teamOpened = vis.teamHasMelded[myTeam];
    const req = Core.initialMeldMin(vis.initialMatchScores[myTeam], vis.rules);
    const red3Count = vis.red3s[myTeam].length;
    const oppMinHand = Math.min(...Core.teamSeats(1 - myTeam, n).map(s => Core.handCountOf(vis, s)));

    // 1. Check immediate Concealed Going Out or Normal Going Out via melds/black3!
    const goOutBatch = findImmediateGoOut(vis, seat);
    if (goOutBatch && level >= 2) {
      return {
        type: 'meldBatch',
        newGroups: goOutBatch.newGroups,
        layoffs: goOutBatch.layoffs,
        reason: goOutBatch.concealed ? 'concealedGoOut' : 'goOut',
        ev: goOutBatch.concealed ? 950 : 600
      };
    }

    // 2. If team has NOT opened yet: open promptly to avoid red-3 flips & stranded penalty cards!
    if (!teamOpened) {
      const openGroups = Core.findOpeningGroups(hand, vis.rules, req, null);
      if (!openGroups) return null;

      const usedCount = openGroups.reduce((s, g) => s + g.length, 0);
      const addedCanasta = openGroups.some(g => g.length >= 7);
      if (hand.length - usedCount === 0 && !addedCanasta) return null;

      if (level === 1 && rng && rng() < 0.45) return null; // L1 forgets to open!
      if (level === 2 && rng && rng() < 0.18) return null;

      return {
        type: 'meldBatch',
        newGroups: openGroups,
        layoffs: [],
        reason: 'openMeld',
        ev: Core.meldPointsSum(openGroups.flat()) + red3Count * 90 + (addedCanasta ? 400 : 0)
      };
    }

    // 3. Team IS opened: first check natural layoffs onto existing team melds (especially to complete Canasta!)
    const teamMelds = vis.melds[myTeam];
    for (let i = 0; i < teamMelds.length; i++) {
      const m = teamMelds[i];
      if (m.kind !== 'natural') continue;
      const matches = (grouped.map.get(m.rank) || []).slice();
      if (matches.length > 0 && Core.canLayoffToMeld(m, matches, vis.rules)) {
        const willEmpty = hand.length - matches.length === 0;
        const willHaveCanasta = alreadyHasCanasta || (m.cards.length + matches.length >= 7);
        if (!willEmpty || willHaveCanasta) {
          // If adding completes a Natural Canasta (+500), ALWAYS do it immediately!
          const completesNat = !m.canasta && m.wilds === 0 && m.cards.length + matches.length >= 7;
          // L5-L6: if team already has a Canasta and pile is small, still add naturals to advance toward Canasta
          return {
            type: 'layoff',
            rank: m.rank,
            cards: matches,
            reason: completesNat ? 'completeNatural' : 'layoffNatural',
            ev: completesNat ? 560 : (110 + Core.meldPointsSum(matches))
          };
        }
      }
    }

    // 4. Open new natural 3+ sets (zero wild cost!)
    for (const [rank, list] of grouped.map.entries()) {
      if (list.length < 3) continue;
      if (Core.findTeamMeld(vis, myTeam, rank)) continue;
      const willEmpty = hand.length - list.length === 0;
      const willHaveCanasta = alreadyHasCanasta || list.length >= 7;
      if (willEmpty && !willHaveCanasta) continue;
      return {
        type: 'meld',
        cards: list.slice(),
        reason: list.length >= 7 ? 'completeNatural' : 'newNaturalSet',
        ev: Core.meldPointsSum(list) + (list.length >= 7 ? 520 : 95)
      };
    }

    // 5. Smart Wild usage: NEVER spoil a pure Natural meld (+500) at L4+; eagerly finish Mixed Canastas (+300)!
    if (grouped.wilds.length > 0) {
      const cheapestWild = grouped.wilds[0]; // 2 before Joker
      const lateOrUrgent = vis.stockCount <= 16 || oppMinHand <= 4 || (Core.hasAnyCanasta(vis, 1 - myTeam) && !alreadyHasCanasta);

      for (let i = 0; i < teamMelds.length; i++) {
        const m = teamMelds[i];
        if (m.kind !== 'natural' || m.canasta) continue;
        if (m.wilds >= 3) continue;
        if (!Core.canLayoffToMeld(m, [cheapestWild], vis.rules)) continue;
        const willEmpty = hand.length - 1 === 0;
        const willHaveCanasta = alreadyHasCanasta || (m.cards.length + 1 >= 7);
        if (willEmpty && !willHaveCanasta) continue;

        // ALWAYS rush to complete an ALREADY-MIXED Canasta (wilds > 0) with L4+!
        if (level >= 4 && m.wilds > 0 && m.cards.length >= 4 && m.wilds < 3 && (m.cards.length === 6 || grouped.wilds.length >= 2 || lateOrUrgent)) {
          return {
            type: 'layoff',
            rank: m.rank,
            cards: [cheapestWild],
            reason: 'completeMixed',
            ev: m.cards.length === 6 ? 360 : 185
          };
        }
        // Complete Mixed Canasta when already 6 cards
        if (m.wilds > 0 && m.cards.length === 6) {
          return {
            type: 'layoff',
            rank: m.rank,
            cards: [cheapestWild],
            reason: 'completeMixed',
            ev: 340
          };
        }
        // L1-L3 carelessly spoil pure natural melds (losing +200 bonus!)
        if (m.wilds === 0) {
          if (level >= 4 && !lateOrUrgent) continue; // PRESERVE +500 Natural Canasta!
          if (level <= 2 && rng && rng() < 0.55) {
            return {
              type: 'layoff',
              rank: m.rank,
              cards: [cheapestWild],
              reason: 'layoffWild',
              ev: 50
            };
          }
          if (level === 3 && m.cards.length >= 4 && rng && rng() < 0.35) {
            return {
              type: 'layoff',
              rank: m.rank,
              cards: [cheapestWild],
              reason: 'layoffWild',
              ev: 60
            };
          }
        }
        // Late game / danger rescue: force first Canasta before enemy goes out!
        if (level >= 4 && lateOrUrgent && m.cards.length >= 5 && !alreadyHasCanasta) {
          return {
            type: 'layoff',
            rank: m.rank,
            cards: [cheapestWild],
            reason: 'completeMixed',
            ev: 310
          };
        }
      }

      // Open pair + 2 (wild) only when late, holding many wilds, or high-rank pair with small risk
      if ((lateOrUrgent || grouped.wilds.length >= 3) && level >= 2) {
        for (const [rank, list] of grouped.map.entries()) {
          if (list.length !== 2) continue;
          if (Core.findTeamMeld(vis, myTeam, rank)) continue;
          const group = [list[0], list[1], cheapestWild];
          const willEmpty = hand.length - 3 === 0;
          if (willEmpty && !alreadyHasCanasta) continue;
          if (lateOrUrgent || grouped.wilds.length >= 3) {
            return {
              type: 'meld',
              cards: group,
              reason: 'newMixedSet',
              ev: Core.meldPointsSum(group) + 40
            };
          }
        }
      }
    }

    // 6. Optional pure wild meld (when enabled and 3+ wilds sitting late)
    if (vis.rules.allowWildCanasta && grouped.wilds.length >= 3) {
      const willEmpty = hand.length - grouped.wilds.length === 0;
      const willHaveCanasta = alreadyHasCanasta || grouped.wilds.length >= 7;
      if ((!willEmpty || willHaveCanasta) && (grouped.wilds.length >= 5 || vis.stockCount <= 10)) {
        return {
          type: 'meld',
          cards: grouped.wilds.slice(),
          reason: grouped.wilds.length >= 7 ? 'completeWildCanasta' : 'newWildSet',
          ev: grouped.wilds.length >= 7 ? 1050 : 120
        };
      }
    }

    return null;
  }

  // Try to construct an atomic batch that empties hand legally (including Black-3 go-out sets!)
  function findImmediateGoOut(vis, seat) {
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const hand = vis.hands[seat] || [];
    if (hand.length === 0) return null;
    const grouped = groupHandByRank(hand);
    const newGroups = [];
    const layoffs = [];
    let used = 0;
    let addedCanasta = 0;
    const teamOpened = vis.teamHasMelded[myTeam];
    const req = Core.initialMeldMin(vis.initialMatchScores[myTeam], vis.rules);

    // Try laying off onto existing team melds
    if (teamOpened) {
      for (const m of vis.melds[myTeam]) {
        if (m.kind !== 'natural') continue;
        const list = grouped.map.get(m.rank);
        if (list && Core.canLayoffToMeld(m, list, vis.rules)) {
          layoffs.push({ rank: m.rank, cards: list.slice() });
          used += list.length;
          if (!m.canasta && m.cards.length + list.length >= 7) addedCanasta++;
          grouped.map.delete(m.rank);
        }
      }
    }
    // Natural sets
    for (const [rank, list] of grouped.map.entries()) {
      if (list.length >= 3 && !Core.findTeamMeld(vis, myTeam, rank)) {
        newGroups.push(list.slice());
        used += list.length;
        if (list.length >= 7) addedCanasta++;
      }
    }
    // Black 3 set (3-4 pure)
    if (grouped.black3s.length >= 3) {
      newGroups.push(grouped.black3s.slice());
      used += grouped.black3s.length;
    }

    const remain = hand.length - used;
    const hasC = Core.hasAnyCanasta(vis, myTeam) || addedCanasta > 0;
    if (!hasC || remain > 1) return null;
    if (newGroups.length === 0 && layoffs.length === 0) return null;

    if (!teamOpened) {
      const pts = Core.meldPointsSum(newGroups.flat());
      if (pts < req) return null;
    }
    // Verify via core rules on a cloned state
    const test = Core.cloneState({
      rules: vis.rules, seed: 1, round: vis.round, dealer: vis.dealer, turn: seat, phase: 'meld',
      stock: [], discardPile: vis.discardPile, pileFrozenByWild: vis.pileFrozenByWild,
      hands: Array.from({ length: n }, (_, i) => i === seat ? hand.slice() : [0]),
      red3s: vis.red3s, melds: vis.melds, teamHasMelded: vis.teamHasMelded,
      teamHadMeldBeforeTurn: vis.teamHadMeldBeforeTurn,
      initialMatchScores: vis.initialMatchScores, matchScores: vis.matchScores,
      knownOppPicks: vis.knownOppPicks, log: [], goingOutSeat: -1, goingOutTeam: -1,
      goingOutConcealed: false, endReason: null, roundResult: null
    });
    const res = Core.applyMeldBatch(test, seat, newGroups, layoffs);
    if (!res.ok) return null;
    return {
      newGroups,
      layoffs,
      concealed: !vis.teamHadMeldBeforeTurn[myTeam],
      remain
    };
  }

  // Score all legal discards (higher score = better card to discard!)
  function rankDiscards(vis, seat, level, rng) {
    const hand = vis.hands[seat] || [];
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const hasCanasta = Core.hasAnyCanasta(vis, myTeam);
    const tracker = Core.computeCardTracker(vis, seat);
    const grouped = groupHandByRank(hand);
    const scored = [];

    for (let i = 0; i < hand.length; i++) {
      const card = hand[i];
      if (Core.isRed3(card)) continue;
      if (hand.length === 1 && !hasCanasta) continue;

      const keep = cardKeepValue(vis, seat, card, grouped, tracker, level);
      const feed = discardFeedRisk(vis, seat, card, tracker, level);
      // Higher utility = BETTER discard (low keep value + low/negative feed risk)
      let util = -(keep + feed * (level <= 2 ? 0.35 : 0.95));
      if (hand.length === 1 && hasCanasta) util += 1000; // immediate going out!

      // Slight level-based noise on L1-L3 so each tier strictly separates; L4-L6 zero noise!
      if (level === 1 && rng) util += (rng() - 0.5) * 260;
      else if (level === 2 && rng) util += (rng() - 0.5) * 140;
      else if (level === 3 && rng) util += (rng() - 0.5) * 55;

      scored.push({
        card,
        util,
        keep: Math.round(keep),
        feed: Math.round(feed),
        isFreeze: Core.isBlack3(card) || (Core.isWild(card) && feed < 0)
      });
    }

    scored.sort((a, b) => b.util - a.util);

    // L6 zero-allocation CRN check across ALL non-freeze candidate discards: verify unseen-deck safety!
    if (level === 6 && scored.length >= 2) {
      const topK = Math.min(6, scored.length);
      const nextSeat = (seat + 1) % n;
      const oppTeam = 1 - myTeam;
      const oppHasMelded = vis.teamHasMelded[oppTeam];
      const crnRng = makeRng(hashVis(vis, seat) ^ 0x9e3779b9);
      const pileLen = vis.discardPile.length;
      const pilePts = Core.meldPointsSum(vis.discardPile);
      // Pre-draw world pool OUTSIDE candidate loop (zero allocation CRN rule!)
      const pool = [];
      const seen = new Set(hand);
      for (let t = 0; t < 2; t++) {
        for (const m of vis.melds[t]) for (const c of m.cards) seen.add(c);
        for (const c of vis.red3s[t]) seen.add(c);
      }
      for (const c of vis.discardPile) seen.add(c);
      for (let u = 0; u < Core.DECK_SIZE; u++) if (!seen.has(u)) pool.push(u);
      const nextHandN = Math.min(pool.length, Core.handCountOf(vis, nextSeat));
      const known = new Set(vis.knownOppPicks[nextSeat] || []);
      const knownArr = [...known].filter(u => !seen.has(u));
      const TRIALS = 24;
      const worlds = [];
      for (let tr = 0; tr < TRIALS; tr++) {
        const w = knownArr.slice(0, nextHandN);
        while (w.length < nextHandN && pool.length > 0) {
          const idx = Math.floor(crnRng() * pool.length);
          const pick = pool[idx];
          if (w.indexOf(pick) === -1) w.push(pick);
          else if (w.length + 1 >= pool.length) break;
        }
        worlds.push(w);
      }

      for (let k = 0; k < topK; k++) {
        const cand = scored[k];
        if (Core.isBlack3(cand.card) || Core.isWild(cand.card)) continue;
        const rank = PC.faceOf(cand.card);
        const oppHasMeld = Boolean(Core.findTeamMeld(vis, oppTeam, rank));
        let hits = 0;
        for (let tr = 0; tr < TRIALS; tr++) {
          const wh = worlds[tr];
          let natMatch = 0;
          for (let j = 0; j < wh.length; j++) {
            if (Core.isNatural(wh[j]) && PC.faceOf(wh[j]) === rank) natMatch++;
          }
          if (oppHasMeld && !vis.pileFrozenByWild && oppHasMelded) hits += 1.0;
          else if (natMatch >= 2 && (oppHasMelded || pilePts >= 40)) hits += 0.9;
          else if (natMatch === 1 && oppHasMelded && !vis.pileFrozenByWild) hits += 0.35;
        }
        const pickupProb = hits / TRIALS;
        const penalty = pickupProb * (pileLen * 24 + pilePts * 0.75);
        cand.util -= penalty * 0.8;
      }
      scored.sort((a, b) => b.util - a.util);
    }

    return scored;
  }

  // Main step selector (returns ONE atomic move object for the current phase)
  function chooseMove(vis, seat, level, rngOverride) {
    const lv = clampLevel(level);
    const rng = rngOverride || makeRng(hashVis(vis, seat) ^ (lv * 2654435761));

    if (vis.phase === 'over' || vis.turn !== seat) return null;

    if (vis.phase === 'draw') {
      if (vis.stockCount === 0) {
        const opts = Core.findLegalTakeDiscardOptions(vis, seat, 4);
        if (opts.length > 0) {
          return {
            type: 'takeDiscard',
            pairCards: opts[0].pairCards,
            extraGroups: opts[0].extraGroups
          };
        }
        return { type: 'endExhausted' };
      }
      const d = evaluateDrawDecision(vis, seat, lv, rng);
      if (d.action === 'takeDiscard' && d.bestTake) {
        return {
          type: 'takeDiscard',
          pairCards: d.bestTake.opt.pairCards,
          extraGroups: d.bestTake.opt.extraGroups
        };
      }
      return { type: 'drawStock' };
    }

    if (vis.phase === 'meld') {
      const m = chooseMeldAction(vis, seat, lv, rng);
      if (m) return m;
      const discards = rankDiscards(vis, seat, lv, rng);
      if (discards.length > 0) {
        return { type: 'discard', card: discards[0].card };
      }
      const myTeam = Core.teamOf(seat, vis.rules.playerCount);
      if ((vis.hands[seat] || []).length === 1 && !Core.hasAnyCanasta(vis, myTeam)) {
        return { type: 'passHold' };
      }
      return null;
    }

    return null;
  }

  // Real-time Assistant Evaluation ("◎ Eval") — strictly visibleState only!
  function evaluatePosition(vis, seat, opts) {
    const o = opts || {};
    const oppLevel = clampLevel(o.opponentLevel || 4);
    const n = vis.rules.playerCount;
    const myTeam = Core.teamOf(seat, n);
    const oppTeam = 1 - myTeam;
    const tracker = Core.computeCardTracker(vis, seat);

    // Heuristic win probability estimation relative to opponent strength
    const myCan = Core.teamCanastaCount(vis, myTeam);
    const oppCan = Core.teamCanastaCount(vis, oppTeam);
    const scoreDiff = (vis.initialMatchScores[myTeam] - vis.initialMatchScores[oppTeam]);
    const myMeldPts = vis.melds[myTeam].reduce((s, m) => s + Core.meldPointsSum(m.cards), 0);
    const oppMeldPts = vis.melds[oppTeam].reduce((s, m) => s + Core.meldPointsSum(m.cards), 0);
    const myR3 = vis.red3s[myTeam].length * (vis.teamHasMelded[myTeam] ? 100 : -45);
    const oppR3 = vis.red3s[oppTeam].length * (vis.teamHasMelded[oppTeam] ? 100 : -45);
    const myWilds = (vis.hands[seat] || []).filter(Core.isWild).length;

    let rawAdv = scoreDiff * 0.0005 + (myCan - oppCan) * 0.65 + (myMeldPts - oppMeldPts) * 0.002 +
      (myR3 - oppR3) * 0.001 + myWilds * 0.08 + (vis.teamHasMelded[myTeam] ? 0.15 : -0.1) - (vis.teamHasMelded[oppTeam] ? 0.12 : 0);
    // Adjust subtly for opponent level without masking tactical blunders
    rawAdv += (4 - oppLevel) * 0.12;
    const winProb = 1 / (1 + Math.exp(-rawAdv * 1.4));

    const req = Core.initialMeldMin(vis.initialMatchScores[myTeam], vis.rules);
    const warnings = [];
    if (vis.red3s[myTeam].length >= 2 && !vis.teamHasMelded[myTeam]) {
      warnings.push('red3Risk');
    }
    if (vis.melds[myTeam].some(m => !m.canasta && m.wilds === 0 && m.cards.length >= 5)) {
      warnings.push('protectNatural');
    }
    if (vis.discardPile.length >= 6 && !vis.pileFrozenByWild && vis.teamHasMelded[oppTeam]) {
      warnings.push('bigPileThreat');
    }

    if (vis.phase === 'over') {
      return {
        phase: 'over',
        winProb,
        openMin: req,
        opened: vis.teamHasMelded[myTeam],
        warnings,
        recommended: null,
        candidates: [],
        wildUnseen: tracker.wildUnseen
      };
    }

    if (vis.phase === 'draw') {
      const drawEval = evaluateDrawDecision(vis, seat, 6, null);
      const top = drawEval.candidates[0];
      return {
        phase: 'draw',
        winProb,
        openMin: req,
        opened: vis.teamHasMelded[myTeam],
        pileFrozen: Core.isPileFrozenForTeam(vis, myTeam),
        warnings,
        recommended: top,
        candidates: drawEval.candidates,
        wildUnseen: tracker.wildUnseen
      };
    }

    // Meld phase: show top meld recommendation + top 2 safe discards / freeze actions
    const candidates = [];
    const meldRec = chooseMeldAction(vis, seat, 6, null);
    if (meldRec) {
      const cards = meldRec.type === 'meldBatch'
        ? meldRec.newGroups.flat().concat(meldRec.layoffs.flatMap(l => l.cards))
        : (meldRec.cards || []);
      candidates.push({
        action: meldRec.type,
        label: meldRec.reason,
        ev: Math.round(meldRec.ev),
        cards,
        rank: meldRec.rank
      });
    }
    const discards = rankDiscards(vis, seat, 6, null);
    for (let i = 0; i < Math.min(2, discards.length); i++) {
      const d = discards[i];
      candidates.push({
        action: 'discard',
        label: d.isFreeze ? 'freezeDiscard' : 'safeDiscard',
        ev: Math.round(d.util),
        cards: [d.card],
        feedRisk: d.feed
      });
    }

    return {
      phase: 'meld',
      winProb,
      openMin: req,
      opened: vis.teamHasMelded[myTeam],
      warnings,
      recommended: candidates[0] || null,
      candidates,
      wildUnseen: tracker.wildUnseen
    };
  }

  const api = {
    clampLevel,
    discardFeedRisk,
    cardKeepValue,
    evaluateDrawDecision,
    chooseMeldAction,
    findImmediateGoOut,
    rankDiscards,
    chooseMove,
    evaluatePosition
  };

  root.CanastaAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
