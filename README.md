# Canasta Classic

Live site (pending initial GitHub Pages publication): `https://peterkuo.github.io/canasta/`
Public directory: `https://peterkuo.github.io/webApps/`

A minimalist, zero-dependency, 108-card double-deck **Canasta** Web App for 4-player 2v2 partnership play (South + North vs East + West, 11 cards each) and 2-player duels (15 cards each).

## Features
- **Full 108-Card Rules**: Double deck (`uid: 0..107`, 2 Jokers + 2 Jokers, 4 Red 3s, 4 Black 3s). Red 3s auto-lay for replacement draws (+100 each, +800 for all 4, flipped negative if the team never melds). Black 3s act as single-turn stop cards blocking discard pickup, and may be melded as 3–4 pure cards only when going out.
- **Natural, Mixed & Optional Wild Canastas**: Rank sets only (4–A, min 3 cards, ≥2 naturals, ≤3 wilds). Pure Natural Canasta (7 cards, 0 wilds) = +500; Mixed Canasta (1–3 wilds) = +300; optional pure Wild Canasta = +1000.
- **Initial Meld Minimums & Variants**: `<0 → 15`, `0–1495 → 50`, `1500–2995 → 90`, `≥3000 → 120` (Classic Draw-1) or `125` (Modern Draw-2). Frozen discard piles require 2 natural cards matching the top card (buried cards never count toward opening minimums). Target score selectable: 2000 / 3000 / 5000.
- **Human-Ceiling Lv.1–6 AI & Live Evaluation (`◎ Eval`)**: Strict visible-state isolation with zero peeking, Duplicate 2v2 calibrated L1–L6 levels, Natural Canasta (+500) protection, Black-3/wild pile freeze defense, known opponent pickup tracking, and zero-allocation CRN discard safety checks.
- **108-Card Tracker & 10 Tactical Puzzles**: Real-time breakdown across all 108 cards (highlighting unseen wilds and Red/Black 3s), `CANASTA-RECORD v1` export/import/paste restore, and 10 shareable strategy puzzles.
- **Flexible Play Modes & Zero-Trust P2P**: Solo vs AI, Pass & Play with anti-peek curtain, and Online P2P (`4-char room code`, QR code, up to 8 read-only spectators) powered by 257-bit SRA Mental Poker (Mode A hand deal + Mode B progressive stock flips + post-round proof verification).
- **18 Languages, Dual-Pane & Offline HTML**: Single-page dual-pane desktop (`1280×800`), full-screen mobile with 4 lightweight bottom tabs (`390×844`), 4 felt themes, 4-color suit option, and standalone offline HTML (`Ctrl+S` / `⌘S`).

## Install on Home Screen
- **iPhone / iPad (Safari)**: Open the live URL, tap **Share** → **Add to Home Screen**, enable **Open as Web App**, and tap **Add**.
- **Android (Chrome)**: Open the menu → **Install app** / **Add to Home screen**.

## Offline & Privacy
- All cards and icons are inline pure SVG / locally generated PNGs with zero runtime CDN dependencies.
- Local preferences and separate solo/multiplayer scoreboards stay strictly in browser storage on your device.
- Public GitHub Pages online views only use cookieless GoatCounter (`/canasta/`) without URL parameters or game data.

## Development & Verification
```powershell
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```

## License & Author
MIT License — Copyright (c) 2026 TaiOne.
I write under the pen name **TaiOne**, which sounds like Taiwan. Hope you enjoy this game.
