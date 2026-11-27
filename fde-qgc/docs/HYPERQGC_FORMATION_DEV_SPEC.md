# FDE-QGC 編隊面板改造｜Claude Code 開發指令

> 目標：把 FDE-QGC 的「編隊」部分（隊形格式、面板、操作流程、一鍵部署）改成南京超維 HyperQGC 的操作方式。
> **仿真不改**：多機仿真的啟動、連線、關閉維持原樣。
> 本文件由影片觀察 + 現有程式碼盤點產生；未對 HyperQGC 做任何反編譯（見 §0.3）。

---

## 0. 硬性邊界（違反任一條就是做錯）

### 0.1 絕對不動（仿真與連線）
- `src/FdeSwarm.cc/.h` 中的：`startSwarm` `stopSwarm` `refresh` `connectAll` `tcpPortFor` `firstInstance(21)` `firstSysId(11)` `maxCount(6)` `distro` `_runWsl` `_setState`，以及屬性 `state` `lastMessage` `runningCount`。
- `src/FdeSitl.cc/.h`（單機 SITL，instance 11）。
- `qml/FdeSwarmLaunchControls.qml`、`qml/FdeSimCenterPage.qml` 的仿真啟動邏輯。
- 仿真參數約定不變：WSL `FDE-DT-Ubuntu`，instance 21～26、系統 ID 11～16、TCP 5970～6020、`fde.parm` 預先寫入 `FOLL_ENABLE 1` 與 `SIM_TERRAIN 0`。
- 驗收時用 `git diff` 確認上述區段零差異。

### 0.2 保留的安全界線
- 編隊所有控制只送給 FDE 模擬連線（`FdeSwarm::isSimVehicle`、`_simVehicle` 把關），真機一律拒絕並顯示原因。
- 起飛、開始編隊、返航、降落、緊急停機一律先跳確認視窗（沿用 `mainWindow._showMessageDialogWorker`）。
- 不自動上傳航點、不自動 ARM（全體起飛是使用者按鈕＋確認才執行）。

### 0.3 Clean-room（沿用你現有檔案的原則）
- 現有程式碼註解寫明「FDE 自行實作，未使用其程式或素材」。本次維持：**不使用 HyperQGC 的程式、QML、圖示、配色、字串**。
- 只依據公開影片可觀察到的**行為與流程**重寫。不要對 HyperQGC 執行檔做 IDA／Ghidra 反編譯或資源抽取。
- 超維空間科技在 gitee 有 QGC 4.3 leader-follow swarm 倉庫；其授權未確認，**不要複製其程式碼**，只當作概念參考。若真的需要看原始碼，先向對方確認授權。

### 0.4 技術底座（已確認，不要換）
- 韌體：ArduPilot（ArduCopter SITL）。編隊 = ArduPilot **Follow 模式**：從機設 `FOLL_SYSID`＝長機系統 ID、`FOLL_OFS_X/Y/Z`、`FOLL_OFS_TYPE` 等。
- 因每架模擬機只連到地面站，從機彼此聽不到長機，所以 `FdeSwarm::_startRelay` 把長機的 `GLOBAL_POSITION_INT`（保留長機 sysid）轉送給每架從機連線。這條機制保留。
- 不要引入 PX4 後端（先前討論過 PX4，已確認不適用）。

---

## 1. 現況盤點（`D:\FDE-QGC-V1.0-App\source\custom`）

| 檔案 | 現有作用 | 本次處置 |
|---|---|---|
| `src/FdeSwarm.h/.cc` | 多機仿真（§0.1）＋編隊：`formationOffsets` `applyFormation` `applyCustomFormation` `startFollow` `takeoffAll` `commandAll` `stopFormation`、轉送機制 | **擴充**編隊部分，仿真部分不動 |
| `qml/FdeFormationQuick.qml` | 飛行畫面「編隊」精簡三步：①仿真機 ②隊形 ③操作；預設 5 種隊形＋逐架 X/Y/Z（−／＋）；設定存 `Settings{category:"FDE/FormationQuick"}` | **重寫為單一面板**（§4） |
| `qml/FdeFormationPanel.qml` | `FdeFloatingPanel` 外殼，內嵌 `FdeFormationQuick`，面板鍵 `formation` | 保留外殼，換內容 |
| `qml/FdeFormationControls.qml` | 設定頁「編隊飛行」完整版：6 種隊形、預覽 Canvas、`_blockReason` 灰按鈕原因提示、高度階梯 | 保留；把可複用的預覽 Canvas、`_blockReason` 邏輯抽出共用 |
| `qml/FlyViewCustomLayer.qml` | 飛行畫面自訂層 | 加**地圖疊加層**（§3 G8） |
| `qml/MainWindow.qml` | 含自我測試鉤子（`formq:*`、`swarm:*`） | 擴充測試鉤子 |
| `custom.qrc`／`CMakeLists.txt` | 資源與來源清單（QML 在 CMakeLists 第 43–46 行登記） | 新增檔案要同步登記 |
| `i18n/fde_qgc_zh_TW.ts` | 繁中翻譯 | 新字串用繁中直接寫在 QML，必要時更新 .ts |

現有編隊參數寫死：`FOLL_OFS_TYPE=1`、`FOLL_ALT_TYPE=1`、`FOLL_YAW_BEHAVE=2`、`FOLL_DIST_MAX=300`。現有流程的痛點：FOLL_* 參數不存在時要「等約 10 秒後再按一次」。

---

## 2. HyperQGC 行為分析（來源：FDE-Ai 頻道「開源系統無人機編隊飛行與仿真教學」系列 1–4）

> 限制：YouTube 擋逐字稿，僅能抽樣畫面與畫面內自動配音字幕；錄影解析度低，面板小字無法逐字還原。以下是**行為層級**結論。

| 集 | 時長 | 看到的行為 |
|---|---|---|
| 1 | 6:40 | 「軟體設置」下的**仿真設定頁**：本地／遠端切換、數量等欄位、啟動按鈕、下方載具列表。**（對應你已有的仿真中心，不改）** |
| 2 | 10:49 | 旁白：3 台載具、韌體 4.6.0；通訊參數頁（降低通訊壓力）；**「Follow參數設置」對話框**（兩個分頁；旁白：偏移以長機為準，**X 為北、Y 為東**）；右側浮動面板：頂部多個分頁、長機下拉、**每架一張卡片（勾選框＋圓環儀表＋小輸入框）**；旁白「apply to all checked simulations. So, click Arm」；解鎖起飛後從機高度與長機一致；旁白提到某選項設為 2 時會「轉發」（推測為位置轉發模式，未證實） |
| 3 | 5:03 | 地圖上以**彩色連線畫出隊形多邊形（三角形）**；底部有模式選擇列 |
| 4 | 4:39 | **「一鍵管理隊形變化」**：從檔案總管選多個隊形檔（旁邊開著 Excel：序號＋三欄數字 x/y/z），**一鍵導入即變換隊形**，≥6 架；旁白「set to a line formation oriented toward the…」 |

與 FDE 現況的關鍵差異：HyperQGC 對話框說明偏移是 **NED（X 北／Y 東）**；FDE 目前用 **機頭座標（X 前／Y 右）**。→ 本次做成可切換（§3 G7）。

---

## 3. 差距清單與設計（每項都要做，除非標註「可選」）

### G1 單一右側浮動面板（取代 ①②③ 步驟切換）
- 版面（由上到下）：
  1. 標題列：`編隊中・長機 N`／`N 架已連線`；右上「Follow 參數」按鈕。
  2. 連線狀態條（唯讀）：顯示 `FdeSwarm.state`、`runningCount`、已連線模擬機數；附「前往仿真中心」連結。**不放啟動按鈕**（仿真不改）。若要保留舊的「啟動並連線」快捷，只能原樣呼叫既有 `startSwarm/connectAll/stopSwarm`，且預設摺疊。
  3. 長機下拉＋全選。
  4. 艦隊卡片列表（G2）。
  5. 隊形區（G3／G4）。
  6. 批量操作列（§5 流程）。
  7. 狀態/灰按鈕原因（移植 `_blockReason`）。
- 保留 `FdeFloatingPanel` 的隱藏/全屏/縮放與 `panelKey:"formation"`。

### G2 艦隊卡片（影片：每架一張卡）
每架模擬機一張卡：勾選框、系統 ID、角色（長機金色／從機）、飛行模式徽章、解鎖狀態、**三個圓環（高度／速度／電量）**、從機的 X/Y/Z 內聯編輯（−／＋與直接輸入，沿用 `MiniNum` 概念）、「目標槽位誤差 m」。點卡片→地圖聚焦該機。真機不可勾選並標「真機（不開放）」。

### G3 隊形庫（Formation Library）
- 內建：一字橫、一字縱、V 字、右梯隊、方陣、圓形（沿用 `FdeSwarm::formationOffsets`，保持其簽名）。
- 使用者隊形：存成 CSV（§6 格式）於 `QStandardPaths::DocumentsLocation/FDE-QGC/Formations/*.csv`。
- UI：清單＋縮圖預覽（Canvas，沿用 `FdeFormationControls` 的預覽）＋「套用」「另存」「刪除」「匯出」。
- 顯示名稱用檔名（如「隊形一」「隊形二」）。**點一下即套用到目前勾選的飛機**（G5）。

### G4 隊形檔導入（影片系列 4 的核心）
- 入口：「導入隊形…」（檔案對話框，`.csv`/`.txt`/`.tsv`）、「從剪貼簿貼上」（Excel 複製出來是 TSV，直接可用）、「導入資料夾」（把資料夾內所有 CSV 加入隊形庫）。
- 解析與驗證規則見 §6；有錯誤時列出逐行原因，**一律不寫入任何參數**。
- 導入成功後預設「僅載入預覽」；勾選「導入後立即部署」才直接走 G5。
- 不新增 xlsx 解析依賴；用 CSV/TSV＋剪貼簿覆蓋 Excel 需求（若使用者堅持 .xlsx，列為「可選」，先確認 Qt 內是否已有可用元件，不要為此引入大型第三方庫）。

### G5 一鍵部署 `deployFormation`
一個按鈕完成，逐機回報進度：
1. 檢查：長機/從機皆為模擬機、已連線、參數下載完成、彼此最小間距 ≥ 設定值（預設 2 m）。
2. 若某機缺 `FOLL_OFS_X`：寫 `FOLL_ENABLE=1`→`refreshAllParameters()`→**監聽參數就緒事件自動續做**（逾時 20 s 才報錯），**取代**現在「請 10 秒後再按一次」。
3. 寫入 `FOLL_SYSID/OFS_TYPE/OFS_X/OFS_Y/OFS_Z/ALT_TYPE/YAW_BEHAVE/POS_P/DIST_MAX`（值來自 G7 設定；`FOLL_OFS_Z = −z`，因 ArduPilot 向下為正）。
4. **回讀驗證**：讀回參數與期望值比對，不一致就重寫一次再報錯。
5. 啟動位置轉送（`_startRelay`，既有）。
6. 選項 `startFollow:true` 且從機已起飛 → 切 Follow 模式。
7. 輸出彙整結果（成功／失敗清單與原因）。

### G6 飛行中換隊形（影片系列 4「隊形變化」）
- 已在 Follow 中時再套用另一隊形＝換隊形。
- 選項 `transition`：
  - `direct`：直接改寫 `FOLL_OFS_*`（從機自行飛往新位置）。
  - `staged`（預設）：①先把各從機 Z 暫時錯層（第 k 架 +k×階梯，預設 2 m）→ ②改寫 X/Y → ③全部到位（誤差 < 容許值，預設 1.5 m）後 → ④Z 回到目標值。降低交叉飛行碰撞。
- ArduPilot 是否在 Follow 中即時採用改寫後的 `FOLL_OFS_*`，**請在仿真實測確認**後再定案；若不即時生效，改為「切 Guided 懸停→改參數→再切 Follow」。實測結果寫進 §8 驗收紀錄。

### G7 「Follow 參數設置」對話框（影片系列 2）
兩個分頁：
- **一鍵設置**：長機、隊形、間距、高度階梯、偏移座標系、套用。
- **精確設置**：逐架表格：啟用、跟隨對象、X、Y、Z、單機寫入。
全域設定（存 `Settings{category:"FDE/FollowConfig"}`，預設值＝現有寫死值以免行為改變）：
| 欄位 | 參數 | 預設 | 備註 |
|---|---|---|---|
| 偏移座標系 | `FOLL_OFS_TYPE` | 1（機頭：X 前/Y 右） | 0＝NED（X 北/Y 東），影片所示 |
| 高度類型 | `FOLL_ALT_TYPE` | 1（相對 Home） | 0＝絕對 |
| 航向行為 | `FOLL_YAW_BEHAVE` | 2（同長機） | 0～4 |
| 位置增益 | `FOLL_POS_P` | 韌體預設，不寫入除非使用者改 | |
| 失效距離 | `FOLL_DIST_MAX` | 300 | |
座標系切換時，面板上所有 X/Y 標籤同步改名（前/右 ⇄ 北/東），CSV 檔頭記錄座標系（§6）。

### G8 地圖疊加層（影片系列 3）
在 `FlyViewCustomLayer.qml`：
- 每架從機的**目標槽位**（長機位置＋偏移；機頭座標系時依長機航向旋轉）畫半透明圓點與 ID。
- 長機→各從機虛線、**隊形多邊形**（依槽位順時針連線）。
- 從機到自己槽位的偏差線與誤差數值（m）。
- 受面板開關控制；不編隊時不顯示。計算用 `QGeoCoordinate::atDistanceAndAzimuth`，沿用 `MainWindow.qml` 自我測試 `pos` 的座標換算。

### G9 灰按鈕原因與狀態
把 `FdeFormationControls._blockReason` 的「按鈕為何是灰的、下一步按哪裡」邏輯移植到新面板，並加入 CSV 驗證錯誤與部署進度。

### G10 緊急停機與批量指令
保留：全體懸停／返航／降落／緊急停機（紅色，強制上鎖）／停止編隊。保持確認對話框。

---

## 4. 目標面板示意（行為示意，非像素規格；不要仿 HyperQGC 的配色與圖示）

```
┌ 編隊飛行  ◆  編隊中・長機 11            [Follow 參數] [✕] ┐
│ 仿真：執行中 3 架｜已連線 3 架   [前往仿真中心]            │
│ 長機 ▼ 11            [全選]                               │
│ ┌─────────────────────────────────────────────────────┐ │
│ │☑ 11 長機  GUIDED 已解鎖  (高)(速)(電)                │ │
│ │☑ 12 從機  FOLLOW 已解鎖  (高)(速)(電)  X[-][ -5 ][+]  │ │
│ │                                  Y[-][  5 ][+]  Z.. 誤差0.4m │ │
│ │☑ 13 從機  …                                          │ │
│ └─────────────────────────────────────────────────────┘ │
│ 隊形：[隊形一][隊形二][一字橫][V字]…  [導入…][貼上][另存] │
│ [一鍵部署]  換隊形方式：(•)錯層 ( )直接                   │
│ [全體起飛][開始編隊][懸停][返航][降落][停止編隊][緊急停機] │
│ ▶ 下一步提示 / 部署進度                                   │
└──────────────────────────────────────────────────────────┘
```

---

## 5. 目標操作流程

```
（既有）仿真中心：啟動模擬機 → 連線全部           ← 不改
→ 面板：勾選飛機、選長機
→ 選隊形（內建／隊形庫／導入 CSV／貼上）→ 預覽
→ 一鍵部署（寫 FOLL_*、回讀驗證、啟動轉送）
→ 全體起飛（確認）→ 開始編隊（從機切 Follow，確認）
→ 操作長機（地圖「飛到這裡」或自動任務），從機保持隊形，地圖顯示槽位與誤差
→ 點另一隊形＝飛行中換隊形（G6）
→ 全體懸停 → 返航／降落 → 停止編隊
```

---

## 6. 隊形檔格式 v1（CSV / TSV）

```
# FDE-FORMATION v1
# frame: heading        <- heading（X前/Y右）或 ned（X北/Y東）
# unit: m               <- Z 向上為正
sysid,role,x,y,z
11,leader,0,0,0
12,follower,-5,5,0
13,follower,-5,-5,0
```
解析規則（`parseFormationText` 實作，並寫單元測試）：
1. 忽略空行、`#` 註解行與表頭行；分隔符接受 `,` `;` Tab、空白。
2. 欄位：完整格式 `sysid,role,x,y,z`；相容簡格式 `x,y,z`（依序對應從機，依系統 ID 由小到大）與 `序號,x,y,z`（序號 1 起對應從機）——後兩者對應影片 Excel 表格。
3. `frame` 缺省為目前 G7 設定；與目前設定不同時**提示並讓使用者選擇轉換或取消**（不要靜默轉換）。
4. 檢查：數值皆有限；|x|,|y| ≤ 100、|z| ≤ 50；兩兩水平距離 ≥ 最小間距（預設 2 m，可調）；sysid 不可重複；leader 列的偏移必為 0（有則忽略並警告）。
5. 檔案中的 sysid 不在目前勾選清單：警告並忽略；勾選的從機在檔案中缺席：**錯誤**，不部署。
6. 回傳 `{ok, rows:[{id,x,y,z}], frame, warnings:[], errors:[{line,text}]}`。

---

## 7. C++／QML 介面設計（`FdeSwarm` 擴充，**新增**不改舊簽名）

```cpp
// 隊形庫與檔案
Q_INVOKABLE QVariantMap  parseFormationText(const QString &text, const QVariantList &followerIds) const;
Q_INVOKABLE QString      formationToCsv(int leaderId, const QVariantList &rows, const QString &frame) const;
Q_INVOKABLE QStringList  formationNames() const;
Q_INVOKABLE QVariantMap  loadFormation(const QString &name) const;
Q_INVOKABLE bool         saveFormation(const QString &name, const QString &csvText);
Q_INVOKABLE bool         deleteFormation(const QString &name);
Q_INVOKABLE int          importFormationFolder(const QString &folderUrl);
// 部署
Q_INVOKABLE void deployFormation(int leaderId, const QVariantList &followerIds, const QVariantList &rows,
                                 const QVariantMap &options); // {startFollow, transition:"staged|direct", verify:true}
Q_INVOKABLE void setFollowConfig(const QVariantMap &cfg);     // 見 §3 G7
Q_PROPERTY(QVariantMap followConfig READ followConfig NOTIFY followConfigChanged)
// 進度（逐機）
signals: void deployProgress(int vehicleId, const QString &stage, bool ok, const QString &text);
         void followConfigChanged(); void formationLibraryChanged();
```
- `applyFormation`／`applyCustomFormation` 保留，內部改走 `deployFormation`（行為相容）。
- 新增 QML：`FdeFormationDock.qml`（新面板內容）、`FdeFleetCard.qml`、`FdeFollowConfigDialog.qml`、`FdeFormationLibrary.qml`、`FdeFormationOverlay.qml`；舊 `FdeFormationQuick.qml` 在新面板驗收通過前不刪除（`FdeFormationPanel.qml` 用一個旗標切換新舊內容，方便回退）。
- 所有新檔登記到 `CMakeLists.txt`（QML 清單與 C++ 清單）。

---

## 8. 分階段任務與驗收（每階段單獨提交、單獨可回退）

| 階段 | 內容 | 驗收 |
|---|---|---|
| P0 盤點 | 找出現有建置指令（先搜尋 `tools\claude\` 下腳本、CMake preset），**不要重裝工具鏈**；確認能編譯並啟動目前版本 | 建置成功、記錄指令；`git status` 乾淨 |
| P1 檔案格式與庫 | `parseFormationText`、`formationToCsv`、庫 CRUD、Follow 設定持久化＋**單元測試**（沿用 `tests/` 風格） | 測試涵蓋 §6 全部規則：合法/簡格式/序號格式/碰撞/缺席/座標系不符/壞數值 |
| P2 部署 | `deployFormation`（自動續做、回讀驗證、進度訊號）；舊 API 相容 | 3 機仿真：一次點擊完成寫入；回讀值相符；不再需要「再按一次」 |
| P3 面板 | 新面板（G1/G2/G3/G4/G7/G9/G10） | 自我測試鉤子可驅動；灰按鈕原因正確；真機被拒 |
| P4 地圖疊加 | G8 | 起飛後槽位點與實際從機位置誤差顯示正確 |
| P5 換隊形 | G6（先實測 ArduPilot 行為） | 6 機仿真：隊形一→二→三，無碰撞（任兩機水平距離 < 1 m 的次數為 0） |
| P6 收尾 | 翻譯、說明、回歸 | §0.1 `git diff` 零差異；自我測試全過 |

自我測試鉤子（擴充 `formq:*`）：`formq:import:<檔案>`、`formq:deploy`、`formq:switch:<隊形名>`、`formq:pos`（既有，輸出每架相對長機「前/右/上」）。通過標準：穩定後每架實測位置與目標偏移差 ≤ 1.5 m。

---

## 9. 約束提醒
- 開發在 **D 槽**；C 槽保持 20 GB 以上可用；大型暫存檔放 E 槽。
- 繁中（台灣正體）介面字串；註解沿用現有風格（中文＋安全界線說明）。
- 不引入新的大型相依；不改仿真；不碰真機；不複製 HyperQGC 程式或素材。
- 每階段完成後回報：改了哪些檔、跑了哪些測試、結果。

---

## 10. 貼給 Claude Code 的啟動提示詞

```
你在 D:\FDE-QGC-V1.0-App\source\custom 工作（FDE-QGC，QGC Custom Build，Qt6，ArduPilot SITL）。
先完整閱讀同目錄上層的 HYPERQGC_FORMATION_DEV_SPEC.md，嚴格遵守 §0 邊界：
仿真（FdeSwarm 的 startSwarm/connectAll/stopSwarm 與 FdeSitl）一律不改；只改編隊的格式、面板、操作流程與一鍵部署。
從 P0 開始，每個階段完成後停下來回報（改動檔案、測試結果），等我說「繼續」再做下一階段。
先做 P0：找出現有建置方式並確認可編譯，不要重裝任何工具鏈，不要修改任何檔案。
```
