# Audit Report — Canasta Classic (`canasta` v001)

- **Date**: 2026-12-25
- **Scope**: 108-card double-deck Canasta (4P 2v2 NS vs EW & 2P 1v1), initial release `v001` (local Git repo only — `gh repo create` deferred per GitHub cooldown strategy).
- **Poker Constitution Check (`POKER-GAME-SPEC.md` 10 items)**:
  1. Big Two baseline features preserved — **PASS**
  2. Flexible human + AI seat mixing (Solo / Pass & Play / Online P2P, Lv.1–6) — **PASS**
  3. Undo rule (AI always grants; human-vs-human request/accept/decline; `↶ Undo │ ↷ Forward`) — **PASS**
  4. Zero-trust Mental Poker 257-bit SRA (`deckSize: 108`, Mode A + Mode B progressive stock flips + post-round proof) — **PASS**
  5. Human-ceiling AI + strict visibleState isolation + Duplicate 2v2 L1–L6 calibration — **PASS**
  6. Variant rules optioned (4P/2P, 2000/3000/5000, Classic Draw-1 / Modern Draw-2, Wild Canasta +1000) & synced across record/share/P2P/AI — **PASS**
  7. Record codec (`CANASTA-RECORD v1` w/ paste restore & atomic opening batches) + 10 unique-108 puzzles — **PASS**
  8. Dual-pane desktop (`1280×800`) + mobile full-screen 4 tabs (`390×844`) + Pass & Play anti-peek curtain — **PASS**
  9. Pure SVG cards (red-3 `+100` / black-3 `STOP` / wild `W`), 4-color suit option, 4 felt themes, separate solo/multi scoreboards — **PASS**
  10. Pure casual virtual scoring, zero gambling boundary — **PASS**

## 6-Gate Verification Results

| Gate | Command | Result | Key Metrics |
| --- | --- | --- | --- |
| 1. Differential | `node tools/test-differential.mjs` | **PASS** | 2,714 checks, 80 full rounds across Classic/Modern/2P/4P/Wild; zero mismatch, no `-0` |
| 2. Properties & Sight | `node tools/test-properties.mjs` | **PASS** | 60 games, 5,302 moves, 10/10 puzzles unique-108, 25/25 record roundtrips, zero hidden-info leakage |
| 3. AI Calibration | `node tools/calibrate-levels.mjs --deals 150` | **PASS** | 5/5 adjacent pairs positive EV (`L2>L1 +411.5`, `L3>L2 +156.3`, `L4>L3 +39.0`, `L5>L4 +19.2`, `L6>L5 +19.7`), 0 illegal moves, **L6 P95 = 0.05ms** |
| 4. Mutation Testing | `node tools/test-mutation.mjs` | **PASS** | **12/12 KILLED (100%)** (wild limit, min 2 naturals, 7-card threshold, +500/+300 bonuses, 15/50/90/120 min, 4 red-3 flip, black-3 block, frozen double-natural, concealed +200, no-canasta go-out block, wild discard freeze) |
| 5. Crypto & P2P | `node tools/test-crypto-p2p.mjs` | **PASS** | `4p-108=782ms`, `2p-108=OK`, tampering reject `5/5`, key handover `OK`, spectator filter `OK`, prefix `taione-can-` |
| 6. Kit, Lint & Edge E2E | `verify.mjs` + `stability-lint` + `test-e2e-edge.mjs` | **PASS** | `verify.mjs` **16/16**, `stability-lint` **0 error / 0 warn**, Edge CDP: desk `0px`, mob `0px` (`de` / `ar` RTL `0px`), 4-tab selection preservation `OK`, QR `180×180`, dual-tab P2P `NJ5L`, `file:// offline.html` `OK`, **0 console/page errors** |

## Real Bugs Found & Fixed During Verification
1. **No-Canasta last-card deadlock (`canasta-core.js` / `canasta-ai.js`)**: Discovered during Gate 1 when a player melded down to 1 card with 0 Canastas. Added official Canasta safeguard `applyPassNoDiscard` (`Hold & Pass` button) so neither humans nor AI ever deadlock.
2. **Opening batch record roundtrip (`canasta-core.js`)**: Discovered during Gate 2 when `takeDiscard` extra opening groups or multi-group `meldBatch` logged separate entries that failed initial meld minimums on decode. Upgraded log to record atomic `extras`, `groups`, `layoffs`, `passHold`, and `endExhausted`.
3. **AI L4 conservatism inversion (`canasta-ai.js`)**: Discovered during Gate 3 when L4 withheld Jokers from opening and delayed completing already-mixed melds. Fixed to preserve pure natural melds (`+500`) while promptly opening against red-3 risk, rushing already-mixed Canastas (`+300`), and applying zero-allocation 24-world CRN discard safety for L6.
4. **AI turn clearing human pre-selected cards (`app.js`)**: Discovered during Gate 6 real Edge E2E mobile tab check when an AI move triggered `selectedUids.clear()` mid-selection. Scoped clearing strictly to `mv.seat === activeViewerSeat()`.
5. **Static safety warnings (`poker-cards.js` / `canasta-core.js`)**: Removed comment mention of `SJ` in `poker-cards.js` and wrapped `JSON.parse(body)` in `decodeRecord` with `try/catch` (`stability-lint` `0 error / 0 warn`).
