# Canasta (`canasta`) — 專案規範與開發入口

- 屬 `webapp-kit` 撲克牌類家族第 32 款作品（類別 **(B) 經典紙牌遊戲**，開放完整 18 語系，不標記硬地區限定 `data-region`）。
- 嚴格遵守：
  1. [撲克牌類遊戲共通規範](../webapp-kit/docs/POKER-GAME-SPEC.md)（10 項憲法核對清單）
  2. [撲克牌類共享知識庫](../webapp-kit/docs/KNOWLEDGE-POKER.md)
  3. [專案交接](docs/HANDOFF.md) 與 [專案知識庫](docs/KNOWLEDGE.md)
- 本專案為獨立 Git 儲存庫，主分支 `main`。動手編輯前必先執行 `node ../webapp-kit/tools/lock.mjs acquire canasta ...`。
- 離線單檔排除清單：`site.js`、`download.js`、`versions.js`、`p2p-net.js`；白名單僅保留 R042 公開目錄與全站意見許願箱前綴 `https://peterkuo.github.io/webApps/feedback/`。
- 常用指令：
  - `node tools/preview.mjs`
  - `node tools/offline.mjs`
  - `node --test tools/verify.mjs`
  - `node tools/test-differential.mjs`
  - `node tools/test-properties.mjs`
  - `node tools/test-mutation.mjs`
  - `node tools/test-crypto-p2p.mjs`
  - `node tools/calibrate-levels.mjs --deals 150`
  - `node tools/test-e2e-edge.mjs`
