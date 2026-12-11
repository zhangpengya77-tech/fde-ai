# USB 遙控器輸入模式（2026-12-11）

## 改了什麼
- 新增 `src/input/gamepadInput.js`（＋型別 `gamepadInput.d.ts`）：獨立 input adapter，輸出 `{throttle, yaw, pitch, roll}`，與既有輸入相同格式（throttle 0..1、0.5＝保持高度；其餘 -1..1）。
- 新增 `src/rea/usb-panel.ts`：連線狀態／裝置名稱、油門模式、Mode 1/2/3、每軸反向、校正精靈、除錯面板（8 axes＋按鈕）。
- `src/rea/app.ts`：「操作方式」第四張卡片「🎮 USB 遙控器」；只有選到且已連線時，`pilotCommand()` 才改用 adapter 輸出。鍵盤／觸控搖桿／其他連線（ExamInput、手勢、原子筆、手機）程式路徑未改。
- 校正結果存 `localStorage['fde_gamepad_map']`。死區 0.05。
- 拔掉遙控器：同一幀起指令回中立，並自動切回選 USB 前的模式（鍵盤或觸控搖桿），畫面跳提示。
- 安全：剛連上或改設定後，油門桿要先回到中間（±0.15）才接管油門，避免一接上就爬升或下墜。

## 0908A 實機驗收（人工）
1. Chrome／Edge 開考照模擬器 → 操作方式選「USB 遙控器」→ 撥一下搖桿，看到「● 已連線」與裝置名稱。
2. 打開「除錯面板」，逐支推桿，記下每支搖桿對應的 axis 編號與方向。
3. 按「校正搖桿」，照提示推完四步；完成後四列的 axis 編號應與第 2 步一致。方向不對就勾「反向」。
4. 0908A 油門若不回中，油門選「不回中式」。
5. 開始飛：油門、轉向、前後、左右方向正確；飛行中拔掉 USB → 自動回鍵盤、機體停住不失控。

## 測試
- `npx vitest run`：940 passed（新增 16 個）。
- Playwright `tests/browser/usb-gamepad.spec.ts`：5 passed。
- 既有 `rea-exam.spec.ts`＋`gamepad.spec.ts` 修改前後結果相同（12 passed、2 skipped；「看示範 30 倍」在雲端軟體繪圖逾時，修改前後都同樣失敗）。

## v2（2026-12-11 下午）：第三方加密狗校正重構
針對 0908A 8ch（G3~G7 模式）回報的軸錯位、中立點偏移、方向反轉：
- 三步校正：①中立點採樣 2 秒（標出停在 ±1 的未用通道）②逐軸綁定（相對中立點變化最大的 axis，依推動方向自動判斷反向）③畫圈記錄 min/max。
- 換算：中立點兩側分別依 min/max 拉伸；不回中油門以行程中點為中立；死區可調（預設 0.05）。
- 儲存：`fde_gamepad_map` 依 `gamepad.id` 分開，每支遙控器存 `sticks`（實體軸）與 `channels`（目前 Mode 下的油門／轉向／前後／左右：axisIndex、min、max、center、invert）。
- 畫面打桿點：USB 遙控器生效時，依它的 Mode 畫校正後的邏輯通道，不讀原始 axes。
- 插上已校正過的遙控器（含開網頁時已插著）→ 自動切到「USB 遙控器」；未校正的跳提示「切換並校正」。
- 除錯面板：axes 0～7 進度條＋數值，並標出每個 axis 目前綁定的功能。
