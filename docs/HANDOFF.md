# 專案交接（`canasta`）

## 目標與使用情境
撲克牌類家族第 32 款作品「卡納斯塔（Canasta Classic）」，提供歐美經典 108 張雙副牌 4 人 2v2 搭檔（南＋北 NS vs 東＋西 EW，每人 11 張）與 2 人單挑（每人 15 張）對戰（單人對電腦 Lv.1–6 / 同機傳玩防偷窺 / 線上零信任 P2P 加密對戰＋最多 8 人唯讀觀戰）。

## 當前進度與 Git 狀態
- **版本**：`v002`（本機獨立 Git 儲存庫，分支 `main`，已連線遠端 `peterkuo/canasta`）
- **狀態**：已依 [REVIEW.md](REVIEW.md) 完成 Top 3 與關鍵 Bug 修繕（P2P 客端動作鏈轉發房主仲裁同步、`?room=` 一鍵入房、階段感知單一焦點操作列與手機頂／底列瘦身、新摸牌 `.just-drawn` 高亮、桌機快捷鍵與白話文案收斂），重建 `offline.html` 並通過全套自動化驗收。

## 一鍵補發布指令（待冷卻期結束由總控或專屬窗口執行）
確認已完成 GitHub 建倉授權後，於 `C:\projects\webApp\canasta` 依序執行：

```powershell
Set-Location C:\projects\webApp\canasta
git rev-parse --show-toplevel
git status --short --branch
gh repo create peterkuo/canasta --public --source=. --remote=origin --description "Minimalist 108-card 2v2 & 2P Canasta with natural/mixed Canastas, red-3 bonuses, black-3 freeze defense, Lv.1-6 AI, card tracker, 10 puzzles, and zero-trust Mental Poker P2P."
git push -u origin main
gh api -X POST repos/peterkuo/canasta/pages -f "source[branch]=main" -f "source[path]=/"
# 等待 Pages 部署完成後驗收並同步兩份清單：
node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add canasta "Canasta Classic"
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs canasta --sync
```

> 註：首次新收錄 `webApps` 時，請依 `publishing.md` 與總控流程補齊公開目錄欄位並驗證 `https://peterkuo.github.io/canasta/`、GoatCounter、Sitemap 與正式站手機 QR Code。

## 檔案分工、資料保存、版本與快取機制
- **核心與 AI**：`canasta-core.js`（108 張雙副牌 `uid: 0..107`／紅 3 自動攤出補牌與未攤倒扣／黑 3 單回合阻擋與出光攤出／純・混・選用純百搭卡納斯塔／Classic 抽 1 門檻 120 與 Modern 抽 2 門檻 125／凍結堆雙自然撿堆／`applyPassNoDiscard` 防死鎖／手寫 `cloneState`／`CANASTA-RECORD v1`／10 題殘局題庫）、`canasta-ai.js`（嚴格視野隔離 Lv.1–6 AI＋護純 500＋黑 3/百搭凍堆＋已知對手撿牌迴避＋零配置 CRN＋「◎ 評估」）。
- **家族共用四件套**：`poker-cards.js`（源自 `tractor` 108 張模型，新增選擇性 `isRed3` / `isBlack3` / `isWild` SVG 角標）、`mental-poker.js`（257-bit SRA `deckSize: 108` Mode A+B）、`p2p-net.js`（前綴 `taione-can-`）、`qr.js`。
- **介面與離線**：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系）、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`、`offline.html`、`icons/app-{180,192,512}.png`。
- **資料保存**：偏好鍵 `canasta:v1:prefs`、單多人分離戰績鍵 `canasta:v1:scores`（全數 `try/catch`＋`schemaVersion: 1`，殘局練習不覆寫本機戰績）。
- **離線單檔**：`node tools/offline.mjs` 排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，白名單保留 R042 `moreAppsLink` 與全站意見許願箱 `feedbackLink`。

## 本機預覽、測試與建置指令
```powershell
Set-Location C:\projects\webApp\canasta
node tools/preview.mjs
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```

## 已測項目與結果（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）
- 第 1 道 `test-differential.mjs`：PASS（2714 checks, 80 full rounds）
- 第 2 道 `test-properties.mjs`：PASS（60 games, 5302 moves, 10 puzzles unique-108, 25 records roundtrip, sight-isolation OK）
- 第 3 道 `calibrate-levels.mjs --deals 150`：PASS（5/5 相鄰等級全線單調正 EV，`L6 P95=0.05ms`，0 非法）
- 第 4 道 `test-mutation.mjs`：PASS（12/12 KILLED, 100%）
- 第 5 道 `test-crypto-p2p.mjs`：PASS（`4p-108=782ms, 2p-108=OK, tamper-reject=5/5, handover=OK, prefix=taione-can-`）
- 第 6 道 `verify.mjs`：16/16 PASS；`stability-lint`：`0 error, 0 warn`；`test-e2e-edge.mjs`：PASS（桌機 `0px`、手機 `0px`、`de`/`ar` RTL `0px`、4 分頁保選牌、QR `180×180`、雙分頁 P2P `NJ5L`、`file:// offline.html`、0 error）

## 已知限制、待實機項目與下一步
1. 冷卻期結束後執行上方一鍵補發布指令，驗收正式站 HTTPS、兩份清單、Sitemap、GoatCounter 與手機 QR Code。
2. 實機確認 iPhone Safari 主畫面頂端安全區、Android Chrome 四色花色、跨網 WebRTC P2P 連線與 90 秒斷線重連視窗。
3. 尚未進行 Persona QA 黑盒假人驗貨（轉正式版移除 `Beta` 標記前執行）。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/canasta](https://github.com/peterkuo/canasta)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/canasta/](https://peterkuo.github.io/canasta/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `e1df7754fe62f4b354dd745f476672a7cad14936`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## v002 修繕紀錄（2026-12-26 · Wave4A-PokerRed）
- **P0 — P2P 房主仲裁同步與 `?room=` 一鍵入房**：修正 `app.js` `commitMoveAndSync()`，客端禁止改動本地假牌庫，一律轉發 `{ type: 'action', move }` 由房主執行並回傳 `state_sync`（同步 `stockCount`、`seatTypes`）與 `mp_hand_private`（含 `lastDrawCards`）；客端入房即補發手牌並清空本地假 `state.stock`（`canasta-core.js` `cloneState`/`visibleState` 同步防空值）；`?room=ABCD` 自動切換 P2P 分段、預填房號並聚焦「加入」。雙分頁 E2E 已實測客端實際摸牌與棄牌並核對雙方牌庫／棄牌堆一致。
- **P1 — 階段感知操作列與手機瘦身**：`renderActionButtons()` 依 `draw`/`meld` 階段動態顯隱非當前按鈕，`handLen === 1 && !hasC` 時停用棄牌並以「留牌過」為主按鈕；統一低彩無印按鈕語彙、移除 JS 動態 emoji；手機開 `◎ 評估` 維持於牌桌顯示 `#mobileEvalBar`；語言與外觀統一收進「？」設定區，手機 `.topbar` 縮回單列。
- **P2 — 新摸牌高亮與桌機快捷鍵**：於 `renderHand()` 標記 `state.lastDrawCards`（`.card-btn.just-drawn` 含紅 3 補牌）；新增桌機鍵盤快捷鍵（`Space`/`D` 摸牌、`Enter` 棄牌／攤牌、`Esc` 清選牌、`Ctrl/Cmd+Z` 悔棋）；將 `SRA 257-bit`／`EV` 改為白話「公平驗牌／分差」。
- **驗證結果（v002）**：`verify.mjs` 16/16 PASS、`stability-lint` 0 error/0 warn、`test-e2e-edge.mjs` PASS（含 P2P 客端出牌同步）、`test-properties.mjs` PASS、`test-crypto-p2p.mjs` PASS、`stability-smoke` 5/5 PASS。

## 七點式靜態審查與千局無頭壓測紀錄（2026-12-26 · qa-state）
- **修復摘要（8 項，採最小局部 Diff）**：
  1. `canasta-core.js`：新增統一 `applyAction`（`reqId` 冪等、`seq` 亂序丟棄、`controllerEpoch` 版本檢查與 `Number.isInteger(seat)` 驗權皆置於 `phase === 'over'` 之前）與 `sanitizeStateForPlayer(state, seat)`；`cloneState`/初始建局保存 `seq`/`controllerEpoch`/`processedReqIds`（上限 64）；`createGame` 修正負數／NaN `dealer` 正規化。
  2. `canasta-ai.js`：`findImmediateGoOut` 測試複本移除 `[0]` 假牌佔位改用 `[]`。
  3. `app.js`（`activeViewerSeat`）：補 `!state` 防護。
  4. `app.js`（P2P 驗權）：`action` 與 `mp_key_handover` 必檢 `Number.isInteger(senderSeat) && senderSeat === targetSeat`，阻斷 `undefined === undefined` 穿透與觀戰／他席偽造交棒 AI。
  5. `app.js`（`onPeerJoin`）：空席搜尋限縮於 `1 <= i < n`（修 2P 越界指派 seat 2/3）、重連複用原席並清除舊逾時計時器、滿房明確回 `_rejected`；並補 `renderAll()` 與 `scheduleAiIfNeeded()` 修正房主介面殘留與他席 AI 計時器被誤作廢。
  6. `app.js`（集中式 `cleanup()` 與 `Map` 斷線計時器）：改以 `p2pDisconnectTimers = new Map()` 追蹤每名連線玩家；離房／切模式／載入殘局／`beforeunload` 統一清計時器並重置 `isSpectator=false`、`mySeat=0`、`seatTypes[0]='human'`、`remote -> 'ai'`；斷線逾時改為交棒 AI（不再覆寫 `state.stock = []` 強制結束整局）。
  7. `app.js`（`seq`／`controllerEpoch` 同步與 `applyRemoteStateSync`）：新增 `p2pSyncedRound`/`p2pSyncedSeq` 丟棄亂序重複包、Undo/Redo 保留遞增 `seq`/`controllerEpoch`、客端出牌附 `reqId`/`seq`、房主 `broadcastStateSync` 改走 `Core.sanitizeStateForPlayer(state, -1)`、`applyRemoteStateSync` 深拷貝 `melds` 並於新局／非終局重置 `scoreCommittedForRound` 與隱藏 `#roundResult`、房主新局／下一局改走 `startP2PRound` 維持公平驗牌。
  8. `tools/test-e2e-edge.mjs`：雙分頁 P2P 等待改為同步輪詢房主或客端 `drawStockBtn` 就緒，消除 AI 剛補完前手時房主固定 1.5s 等待逾時之波動。
- **驗證結果**：
  - `node tools/state-test.mjs`：`PASS: [canasta] 1000 games, 0 errors`（含 10% 重複 `reqId`、10% 舊 `seq`、5% `controllerEpoch` 切換、每 5 步 JSON 往返與資訊隔離、108 張守恆、每 100 局記憶體檢查、10 題殘局、終局前冪等與 Undo `seq` 單調遞增）
  - `node tools/offline.mjs`：重建成功
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\canasta`：`PASS stability-lint canasta: 0 error(s), 0 warn(s)`
  - `node tools/test-properties.mjs`：`PASS properties: 60 games, 5302 moves, 10 puzzles unique-108, 25 records roundtrip, sight-isolation OK`
  - `node tools/test-differential.mjs`：`PASS differential: 2714 checks, 80 full rounds`
  - `node tools/test-crypto-p2p.mjs`：`PASS crypto-p2p: 4p-108=1053ms, 2p-108=OK, tamper-reject=5/5, handover=OK, prefix=taione-can-`
  - `node tools/test-e2e-edge.mjs`：`PASS e2e-edge: desk=0px, mob=0px (de/ar RTL=0px), 4-tab=OK, QR=180x180, P2P=24SQ, offline=OK, 0 errors`
- **[KNOWN_BUGS_CANDIDATE]** `[控制權版本號遞增凍結他席 AI] 玩家入離房遞增全域 controllerEpoch 時，會連帶作廢當前行動中其他 AI 席位的 setTimeout 回呼且若未同步遞增 seq、呼叫 renderAll() 與 scheduleAiIfNeeded()，將造成全桌卡死在 thinking… 與房主介面席位標籤脫鉤 -> 每次變更 seatTypes 或全域 controllerEpoch 後必同步遞增 seq、重繪介面並呼叫 scheduleAiIfNeeded() 重排仍屬 AI 之當前回合。`

## UI/Layout 規範對齊紀錄（2026-12-27 · layout-spec-fix）
- **對齊依據**：最新 `POKER-GAME-SPEC.md` 5 大版面與互動規範（參考 `tripeaks-solitaire/style.css` 桌機左欄滿屏黃金範本）。
- **修正摘要**：
  1. **桌機 >= 960px 左側 100% 全滿屏大牌桌**（`style.css`）：置於樣式表末端 `@media (min-width: 960px)`，透過 CSS Grid + `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`312px–344px`）最上方（零重複 DOM id、不影響手機頂列），左側牌桌 `grid-row: 1 / 3` 頂到底 100% 滿屏並中央置中排布；牌面尺寸以 `clamp()` 自適應放大（手牌 `58–90px`、棄牌頂牌 `68–94px`、牌庫 `60–86px`）。
  2. **明確標示玩家所屬家別／方位（18 語系）**（`locales.js`、`index.html`、`app.js`）：補齊 18 語系 `seatSouth`/`seatEast`/`seatNorth`/`seatWest`/`roleYou`/`rolePartner`/`teamNSBase`/`teamEWBase`/`close`/`evalOnLabel`/`evalOffLabel`；重寫 `seatLabel()` 與新增 `teamLabel()`，於牌桌座位、自我狀態、隊伍標籤、計分板、對局紀錄、記牌器對手紀錄、回合橫幅與結算明細一致標示方位＋（你）/（搭檔）（`local` 模式亦保留方位）。
  3. **疊牌／手牌零遮擋與座標 Hit-Test**（`style.css`、`tools/test-e2e-edge.mjs`）：`.card-btn .pcard-svg` 與 `.stock-slot > *` 設 `pointer-events: none`，並於 E2E 驗證手牌重疊列 `document.elementFromPoint(x, y)` 正確命中目標 `.card-btn`。
  4. **消滅偽按鈕與結算彈窗 × 關閉鍵**（`index.html`、`style.css`、`app.js`）：將 `#evalStatusTag` 由 `<span>` 改為可點擊切換的 `<button type="button" class="status-pill status-pill-btn">`（同步 `aria-pressed`、`.on` 與文字）；`#mobileEvalBar` 改為語意化 `<button type="button">`；`.result-card` 新增右上角（RTL 自動翻轉左上角 `inset-inline-end`）低調 `×` 關閉鈕 `#resultCloseBtn`。
  5. **E2E 斷言補齊與離線檔重建**（`tools/test-e2e-edge.mjs`、`offline.html`）：新增桌機頂部對齊與牌桌高度、牌面放大、en/zh-TW 方位＋（你）標籤、手牌 Hit-Test、`#evalStatusTag` 雙端切換、Puzzle 10 實戰關門結算後實點 `#resultCloseBtn` 關閉與手機頂列堆疊斷言。
- **驗證結果**：
  - `node tools/offline.mjs`：重建成功
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\canasta`：`PASS stability-lint canasta: 0 error(s), 0 warn(s)`
  - `node tools/test-e2e-edge.mjs`：`PASS e2e-edge: desk=0px, mob=0px (de/ar RTL=0px), 4-tab=OK, QR=180x180, P2P=TTNA, offline=OK, 0 errors`

## Wave 2 撲克家族對齊紀錄（2026-12-27，`v004`）
- **對齊項目**：`R163` 綠絨桌校準護眼配色（6 色票＋自訂調色盤＋深色記牌條／評估／紅三百搭字色 token 化、持久化、18 語系）、`☰ 模式`「連線大廳」標題與去工程腔文案、`#helpDialog` 移至首個 `<dialog>`（R168）、桌機可拖拉側欄 `#paneResizer` 與 `@container sidepane` 元件同步放大、`R105`/`R154`（`[hidden]` 限 `@media screen`、`#appToast` 預設 `display:none` 錨定頂部安全區）與 `t()` 安全 fallback（R095）。

## 2026-12-29 · wave1 CANASTA-P1-001

單人前進至歷史末端才交回既有 scheduleAiIfNeeded 判斷下一手。保留中途回看，不改叫牌、出牌、棋力、同機或連線規則。 Chrome 桌機及手機尺寸離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v005 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v005

已處理 clipboard-missing-execcommand、moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
