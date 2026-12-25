# 卡納斯塔 (`canasta`)｜專案知識庫

> 最後更新：2026-12-25（`v001` 首版完成與 6 道驗收）
> 跨撲克家族共通原則與避坑請參閱 `webapp-kit/docs/KNOWLEDGE-POKER.md`；本檔只記「卡納斯塔」專屬知識。

## 🎯 第一層：願景、憲法與真人原話（神聖不可動）
- 撲克牌類家族第 32 款作品「卡納斯塔 (canasta)」，歐美經典 108 張雙副牌 4 人 2v2 搭檔（南＋北 NS vs 東＋西 EW，11 張）與 2 人單挑（15 張）拉米神作。
- 完整對齊 `POKER-GAME-SPEC.md` 10 項憲法核對清單：大老二母版零擅自省略、真人不夠 AI 補、悔棋電腦隨時同意／真人同意制、Mental Poker 257-bit SRA 零信任加密、人類天花板 AI＋L1–L6 校準、變體規則選項化全鏈路同步、`CANASTA-RECORD v1` 牌譜＋10 題殘局、桌機雙欄＋手機 4 輕分頁＋同機防偷窺、純 SVG＋四色花色＋多局累計戰績、純休閒零賭博。
- 本輪採 **GitHub 建倉冷卻策略**：完成全部實作、6 道驗收、本機 Git 初始提交後，暫不執行 `gh repo create`，於 `docs/HANDOFF.md` 留存一鍵補發布指令。

## 💡 第二層：給人看的技術真相與決策依據
1. **無卡納斯塔時剩最後 1 張的停棄規則（Hold & Pass）**：官方 Canasta 禁止隊伍在沒有任何 7 張卡納斯塔的情況下出光手牌。若玩家原本剩 2 張牌、摸牌或攤牌後真的只剩 1 張且無法貼成卡納斯塔，系統提供合法 `applyPassNoDiscard`（「留牌過」按鈕），保留最後 1 張直接結束回合，徹底消滅死鎖。
2. **破冰暫存區（`pendingOpenGroups`）維持 108 張守恆**：未破冰隊伍常需一次攤兩組才能達 50 / 90 / 120 門檻。實作時不將暫存牌移出手牌陣列，僅記錄待提交之 `uid[]` 清單，按「確認破冰」時再以單一原子 `applyMeldBatch` 一次攤出，確保 `108` 張守恆、Undo/Redo 嚴格對稱且零殘留副作用。
3. **原子批量紀錄（`meldBatch` & `extras`）保證牌譜 100% 等價還原**：未破冰時「撿堆＋額外破冰組」或「一次攤多組」若拆成單筆 log 會導致重播因未達門檻被拒；因此在 `log` 中保留原子 `extras`、`groups`、`layoffs`、`passHold`、`endExhausted`，25 局隨機編解碼往返完全一致。
4. **AI L4 過度保守曾導致反轉**：初版 L4 因扣留鬼牌不肯破冰、也不積極補齊已混組（`wilds > 0`），反而被 L3 快攻關門倒扣紅 3。修正為「保護純組（`wilds === 0`）保 +500、積極補齊已混組搶 +300、及時破冰防紅 3 倒扣、L6 預抽 24 組 CRN 評估丟牌被撿風險」，Duplicate 2v2 立即達到 5/5 全線單調正 EV（L6 P95 僅 0.05ms）。

## ⭐ 第三層：核心決策與踩坑解法
- `poker-cards.js` 沿用 `tractor` 的 108 張雙副牌 `uid: 0..107` 模型，註解避開裸寫 `SJ`（改寫 `Spade Jack`），並新增選擇性 `isRed3` (`+100`)、`isBlack3` (`STOP`)、`isWild` (`W`) SVG 角標。
- `canasta-core.js` 的 `decodeRecord` 內 `JSON.parse()` 必包 `try/catch`，達到 `stability-lint` `0 error / 0 warn`。
- 撿棄牌堆夾帶的紅 3 依國際規則直接擺入隊伍紅 3 區計分，**不額外從牌庫補牌**；起手與摸牌拿到的紅 3 則自動循環補牌。
- `commitMoveAndSync()` 僅於 `mv.seat === activeViewerSeat()` 時清空 `selectedUids`/`hintedUids`，避免 AI 輪動時意外清掉玩家思考中的預選手牌（由實機無頭 Edge E2E 捕獲並根治）。

## 📥 第四層：近期收件區
- 2026-12-25：`v001` 首版開發完成並通過 6 道驗收，等待總控冷卻期結束補建 GitHub 倉庫與同步 `webApps`。
