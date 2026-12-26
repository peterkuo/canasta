# 產品評審團審查意見：`canasta`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**74 / 100**（🔴 <75 需重構或大修）｜美學 78 · 介面合理性 66 · 極簡 70 · 傳播 72 · 護城河 86
> 一句總評：單機規則與 L1–L6 AI 深度堪稱 108 張卡納斯塔教科書，但 P2P 客端動作鏈斷線且手機底部疊了四排按鈕急需減法。

---

## 1. 一句總評與五維短評

**一句總評**：單機規則引擎與 L1–L6 AI 深度堪稱 108 張卡納斯塔教科書，但 P2P 客端動作鏈根本斷線、手機底部還疊了四排按鈕把牌桌壓到快喘不過氣。

| 評審維度 | 分數 | 一句短評 |
| --- | --- | --- |
| 🎨 美學與視覺氣質 | **78** | 無印紙感底色、四種牌桌布與純 SVG 牌面角標極佳，但操作列七彩按鈕同時亮燈與 JS 動態塞入 `⛔/❄/⚠` 破了低彩克制。 |
| 🖐️ 介面合理性與功能核實 | **66** | 單機／同機規則極穩，卻抓出 P2P 客端從未發送 `action` 給房主、還會拿本地假牌庫自抽撞牌的嚴重斷鏈；手機 3 層底部工具列亦過度擁擠。 |
| ✂️ KISS 與 80/20 極簡 | **70** | 首屏 1 秒直達可玩牌桌很棒，但操作列一口氣攤出 7–10 顆跨階段按鈕、手機頂列折成兩行、外觀設定在兩處彈窗重複出現。 |
| 🚀 病毒傳播與分享力 | **72** | 具備獨立 `#shareBtn`＋QR Code、10 題 `#puzzle=...` 與 `CANASTA-RECORD v1` 牌譜，但 `?room=` 深連結半殘且 P2P 實戰會壞，朋友掃了也打不成。 |
| 💎 差異化護城河 | **86** | 雙副 108 張正宗規則（紅 3、黑 3、凍結堆、無卡納斯塔留牌過）＋0.05ms 人類天花板 AI＋108 張即時記牌器，市場極為稀缺。 |

---

## 2. 七問直擊

### 賣點是什麼？
- **核心客群與情境**：鎖定歐美經典 **108 張雙副牌 4 人 2v2 搭檔／2 人單挑 Canasta** 玩家，主打「單機練功（L1–L6 AI＋◎ 評估＋10 題戰術殘局）」、「零上傳全離線 108 張記牌」與「朋友 4 碼房號線上對戰」。
- **賣點診斷**：單機與戰術學習（108 張追蹤器＋保護純組 +500＋紅 3 倒扣警告）非常鮮明，但一旦玩家衝著 README 寫的「Zero-Trust Mental Poker P2P」開房約戰，就會撞上嚴重的同步漏洞，把王牌賣點變成負評地雷。

### 功能有達到宣稱嗎？（功能核實）
逐條核實 `README.md`、`docs/HANDOFF.md` 與 `index.html` 宣稱 vs 實際 JS：
1. **❌【重大半成品／斷鏈】Online P2P 客端動作未送達房主，牌庫會錯亂撞牌**：
   - `app.js` L1435 房主監聽 `msg.type === 'action'`，但整份 `app.js` **完全沒有任何程式碼發送 `type: 'action'`！**
   - 非房主玩家（`!p2pIsHost`）在 `commitMoveAndSync()`（L377–420）執行摸牌／攤牌／棄牌時，竟直接在本地跑 `Core.applyDrawStock(state, mv.seat)`（從開機時本機洗出的假 `state.stock` 摸牌！）再把假狀態 `broadcastStateSync()` 給房主。
   - 且 `applyRemoteStateSync()`（L1327–1351）**沒同步 `stockCount` 也沒清空客端的假 `state.stock`**，而 `renderCenter()`（L505）寫成 `state.stock ? state.stock.length : (state.stockCount || 0)`——導致客端牌庫張數永遠顯示自己本地那副假牌庫，摸出來的牌還可能跟房主手牌重複！
2. **⚠️【宣稱誇大】所謂「Mode A + Mode B 漸進式零信任 SRA」其實在房主單機跑完**：
   - `startP2PRound()`（L1443–1468）是在房主記憶體一次呼叫 `MP.runFullProtocol()` 產生所有人的金鑰，當場把全部牌庫翻完塞進 `state.stock`，再明文傳 `mp_hand_private` 給客人，並非分散式多方逐手加密翻牌。
3. **⚠️【半成品深連結】`?room=ABCD` 網址打開後只開一半**：
   - `boot()`（L1697–1716）偵測到 `?room=` 僅填寫 `#joinRoomInput` 並開啟 `#modeDialog`，但沒把 `#modeSegRow` 切到 `Online P2P` 的 `.active` 狀態，也沒自動連線加入。
4. **✅【極紮實】108 張核心規則與 AI 引擎（`canasta-core.js` / `canasta-ai.js`）**：
   - 紅 3 自動攤補與未破冰倒扣、撿堆夾帶紅 3 不另補牌、黑 3 單回合止撿＋出光才可攤、純 500／混 300／百搭 1000、Classic(120)／Modern(125)、凍結堆雙自然、`pendingOpenGroups` 原子破冰、`applyPassNoDiscard` 防死鎖、`CANASTA-RECORD v1` 編解碼與 10 題唯一 108 牌組殘局，**規則準確度極高**。

### 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **端到端流程檢查（打開 → 操作 → 結果 → 分享／重來）**：
  - **開局**：0 遮罩 1 秒進入 Solo 4P 牌桌，點牌上浮（`-10px`）、貼牌可直接點選場上亮綠框的 `.meld-chip.can-layoff`，流暢直覺。
  - **卡點 1 — 摸牌沒有「剛摸到哪幾張」提示**：`canasta-core.js` 已經精確記錄 `state.lastDrawCards` 與 `lastDrawRed3s`，但 `app.js` 的 `renderHand()` **完全沒讀取這兩個欄位**！尤其在 Modern（一次摸 2 張）或摸到紅 3 補牌後，手牌瞬間依點數排序插進 15 張牌中間，玩家根本不知道剛才摸進來哪兩張。
  - **卡點 2 — `handLen === 1` 無卡納斯塔的棄牌陷阱**：`renderActionButtons()`（L778）在僅剩 1 張且隊伍無卡納斯塔時，沒有順勢禁用 `#discardBtn`，只把 `#passHoldBtn` 亮在旁邊；玩家依習慣選最後 1 張點「棄牌」會先撞錯誤 Toast，才發現旁邊還有顆「留牌過」。
  - **卡點 3 — 手機底部「三層疊羅漢」嚴重壓縮牌桌**：390px 手機上，手牌下方依序排了 `.hand-actions`（常駐 7 顆換行成 2 排）＋ `.mobile-quick-bar`（5 顆）＋ `.mobile-tabs`（4 顆），共 **4 排按鈕**佔滿下半螢幕；撿大堆時 25 張手牌折成 3 排，牌桌空間幾乎窒息。
  - **卡點 4 — 手機開「◎ 評估」會被踢離牌桌**：`toggleEval()`（L1087）強制執行 `switchSideTab('eval')`，但玩家其實只想看牌桌頂端的 `#mobileEvalBar` 邊看建議邊打牌，結果開個輔助就被切頁斷鏈。
  - **卡點 5 — 桌機鍵盤流空白**：`keydown`（L1672）只綁了 `?` 鍵，沒有 `Space/D` 摸牌、`Esc` 取消選牌、`Enter` 出／棄牌、`Ctrl+Z` 悔棋。

### KISS 了嗎？最簡了嗎？
- **不達標處**：
  1. **主頁違背 80/20 與單一焦點**：`#handActions` 同時把互斥階段的按鈕全部排出來（`drawStockBtn` 與 `discardBtn` 兩顆同時掛 `.primary`，加上綠 `meldBtn`、黃 `stageOpenBtn`、藍 `layoffBtn`、金 `takeDiscardBtn` 滿畫面色塊）。在「摸牌階段」其實只需呈現 `摸牌庫` 與 `撿整堆`；在「出牌階段」才呈現 `攤牌 / 貼牌 / 棄牌`。
  2. **手機頂列折成兩行**：`.top-controls` 在 `<= 959px` 換行佔第二列，把低頻的 `#language` 與在非 Solo 模式根本無效的 `#levelSelect` 長駐在頂部。
  3. **重複設定與工程師腔**：外觀設定（桌布＋四色）同時重複塞在 `#modeDialog` 與 `#helpDialog`；介面出現 `SRA 257-bit`、`EV 142` 等工程字眼，應改為「公平驗牌／推薦分差」。

### 有更好的做法嗎？
1. **P2P 改採明確的「房主權威仲裁＋真動作轉發」架構**（或明確標示為「房主公證 P2P」不硬凹分散式 SRA 漸進翻牌）：客端在 `playMode === 'p2p' && !p2pIsHost` 時禁止本地改 `state`，改發 `{ type: 'action', move }` 給房主執行並回傳精簡狀態＋個人手牌增量；並把 `?room=` 改為開啟即自動顯示「一鍵加入房號 ABCD」大按鈕。
2. **階段感知動作列（Phase-Aware Single-Focus Bar）**：依 `state.phase` 動態隱藏非當前階段按鈕（`draw` 階段只留「摸牌庫」為主強調色＋「撿整堆」；`meld` 階段只留「棄牌」與視選牌數浮現的「攤牌／貼牌」），讓手機底部從 4 排瘦身成 2 排、手牌呼吸感倍增。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：四套無印風桌布與純 SVG 卡片（`+100`、`STOP`、`W`）水準極高，但 `#handActions` 一次排開六種糖果色按鈕外加 JS 塞進的 `⛔`、`❄`、`⚠`、`🂠`，瞬間把日系低彩質感打回一般網頁遊戲。
- **🖐️ 互動／流程與介面合理性審查員**：`applyRemoteStateSync` 沒清本地假 `stock`、客端又不發 `action` 給房主，代表 P2P 對戰在實機第 2 手就會雙端分裂；另外拜託把 `lastDrawCards` 接上發光框，Modern 摸兩張全混進手牌裡真的很痛苦。
- **✂️ 80/20 減法極簡師**：HTML 塞了 72 顆按鈕實在太重了——手機版頂部兩排、底部又疊「動作列＋快捷列＋分頁列」共四排，把「語言」和「外觀」徹底收進「？」與「☰」，再按 `phase` 隱藏無效按鈕，主畫面至少清出 30% 呼吸空間。
- **🚀 病毒傳播與分享顧問**：10 題殘局和 `CANASTA-RECORD v1` 牌譜是很棒的社群素材，但目前 P2P 房號分享連過去得自己按「線上 P2P」再按「加入」，接上單鍵入房跟修好 P2P 才真的推得出去。
- **😈 魔鬼代言人**：為什麼過了 6 道自動驗收（含雙分頁 P2P `NJ5L`）卻沒發現客端出牌完全沒傳 `action`？因為自動化測試只驗證了「雙分頁建房進房連線」，根本沒讓客人打完一手牌！別被全綠的 `AUDIT_REPORT.md` 催眠了。
- **🎯 領域／目標族群專家**：Canasta 老手最在乎的「凍結堆雙自然」、「護純 500 不亂貼百搭」、「紅 3 沒破冰倒扣預警」與「無卡納斯塔留 1 張過牌」全部做對了，這正是它最珍貴的靈魂；只要把「摸牌高亮」和「撿堆前預覽破冰組合」補上，老外玩家會愛死。

> **評審團觀點衝突點**：**領域專家**堅持保留「108 張記牌矩陣、破冰門檻計算與 `+破冰組` 暫存」以應付 Canasta 複雜規則；**極簡師**則要求大砍底部按鈕數。**共識解法**：核心專業功能一概不刪，而是改用**「依 `phase` 動態顯隱按鈕」**（如未破冰且選滿 3 張才顯示 `+破冰組`，`draw` 階段隱藏 `meld/layoff/discard`），同時滿足極簡版面與專業深度。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **修復 P2P 客端動作同步斷鏈與 `?room=` 一鍵入房（最高優先／止血 P2P）**
   - **位置**：`app.js` `commitMoveAndSync()`（L377–420）、`applyRemoteStateSync()`（L1327）、`renderCenter()`（L505）與 `boot()`（L1697）。
   - **怎麼改**：
     - 當 `playMode === 'p2p' && !p2pIsHost` 時，`commitMoveAndSync` 改為 `transport.sendTo(transport.hostPeerId, { type: 'action', move: mv })`，不在客端偷改本地假 `state.stock`；房主收到後執行權威邏輯，再分別以 `mp_hand_private` 與 `state_sync`（務必同步 `stockCount`、`seatTypes`、`state.stock = null`）回傳。
     - `?room=ABCD` 啟動時自動點亮 `#modeSegRow [data-mode="p2p"]` 並顯示清楚的一鍵加入提示。
   - **改了多爽**：徹底消滅雙端牌庫不同步與 108 張撞牌災難，讓 README 宣稱的 P2P 線上對戰真正能打完一整局。

2. **階段感知單一焦點操作列＋手機底部瘦身（投入小×爽度爆表）**
   - **位置**：`index.html` `#handActions`、`style.css` `@media (max-width: 959px)`、`app.js` `renderActionButtons()`。
   - **怎麼改**：
     - 依 `state.phase` 動態隱藏非當前階段按鈕：`draw` 階段隱藏 `meldBtn`/`stageOpenBtn`/`layoffBtn`/`discardBtn`，只留唯一強調色 `摸牌庫`＋牌桌 `撿整堆`＋`提示/排序`；`meld` 階段隱藏 `drawStockBtn`，只留 `棄牌`（或當 `handLen === 1 && !hasC` 時**直接停用 `棄牌` 並將 `留牌過` 設為唯一主強調按鈕**），移除五顏六色的按鈕底色改用一致無印低彩語彙。
     - 手機 `toggleEval()` 開啟時只顯示牌桌頂端 `#mobileEvalBar`，不再強制跳轉分頁踢出牌桌；手機頂列把 `#language` 收進「？」或「☰」，讓 `.topbar` 縮回單列。
   - **改了多爽**：手機主畫面直接少掉 1~2 排按鈕擁擠感，單手拇指點牌不誤觸、視線零跳痛。

3. **新增「剛摸進牌（`lastDrawCards`）」視覺高亮與桌面快捷鍵**
   - **位置**：`app.js` `renderHand()`（L710–743）與 `keydown`（L1672）、`style.css` `.card-btn.just-drawn`。
   - **怎麼改**：
     - 讀取引擎已經算好的 `state.lastDrawCards`，在 `renderHand()` 為剛摸進來（含紅 3 替補牌）的手牌加上細緻角點／淡框標記，直到玩家選牌或出牌才清除；並補充桌機鍵盤流（`Space` 摸牌、`Esc` 清選牌、`Enter` 棄單張或攤牌）。
   - **改了多爽**：玩 Modern 一次摸 2 張再也不用在 20 張手牌裡找「剛剛進了什麼牌」，桌面滑鼠／鍵盤打牌節奏快一倍。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

1. **`canasta-core.js` 的 108 張防死鎖與原子破冰設計**：`pendingOpenGroups` 不把牌移出手牌就能湊滿 50/90/120 分破冰門檻，加上無卡納斯塔剩 1 張的 `applyPassNoDiscard`（「留牌過」），與 `CANASTA-RECORD v1` 原子 `meldBatch` 往返，是經過 6 道測試驗證的精品核心。
2. **護純 +500／黑 3 凍堆／零配置 CRN 的 `canasta-ai.js`**：嚴格 `visibleState` 隔離、L1–L6 全線單調正 EV 且 L6 P95 僅 `0.05ms`，對 Canasta 戰術理解極深，切勿為改 UI 動到這套 AI 邏輯。
3. **純 SVG 108 張牌面角標與 10 題戰術殘局**：紅 3 (`+100`)、黑 3 (`STOP`)、百搭 (`W`) 一眼辨識，搭配 10 題涵蓋破冰／黑 3 止撿／雙自然撿凍結堆／隱藏關門的殘局題庫，教學與可玩性極高。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請針對 `canasta`（`v001`）安排一次精準打磨迭代（先不改動 `canasta-core.js` 規則與 `canasta-ai.js` 權重）：
> 1. **修通 P2P 客端動作鏈（P0）**：修正 `app.js` `commitMoveAndSync()`，在 `playMode === 'p2p' && !p2pIsHost` 時禁止本地執行摸牌/攤牌/棄牌，改透過 `transport` 發送 `{ type: 'action', move }` 給房主仲裁；`applyRemoteStateSync()` 同步清空客端本地 `state.stock` 並確實更新 `stockCount` 與 `seatTypes`，同時將 `?room=ABCD` 深連結自動切到 P2P 分段與一鍵加入；實補「客端實際出完一手牌」的雙分頁 E2E 測試案例。
> 2. **階段感知動作列與手機瘦身（P1）**：於 `renderActionButtons()` 依 `state.phase` 隱藏非當前階段按鈕（`draw` 隱藏攤牌/貼牌/棄牌；`meld` 隱藏摸牌；`handLen === 1 && !hasC` 時禁用 `discardBtn` 並突顯 `passHoldBtn`），統一 `.act-btn` 單一主強調色、移除多餘彩虹色塊與 JS 動態 emoji 符號（`⛔/❄/⚠/🂠`）；手機版開啟 `◎ 評估` 時維持在牌桌並顯示 `#mobileEvalBar`，勿強制跳離分頁。
> 3. **摸牌高亮與收斂重複設定（P2）**：在 `renderHand()` 標示 `state.lastDrawCards` 讓 Classic/Modern 新摸牌一眼可見；移除 `#modeDialog` 與 `#helpDialog` 兩處重複的外觀設定（統一收斂），把 `SRA`、`EV` 等工程字眼翻譯為一般玩家看得懂的白話文案，並補上基礎鍵盤快捷鍵（`Space`/`Enter`/`Esc`）。
