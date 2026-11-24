# FDE-GCS 航線規劃版 P0：任務檔格式確認（官方來源）

日期：2026-11-24　狀態：**格式依官方文件實作、待離線版 QGC 實機驗證**（使用者實機回報前不宣稱相容）
定位：網頁版只做規劃／教學／模擬預演；真機連線與飛行一律用離線版 QGC／HyperQGC，兩邊以任務檔交接。

## 1. 官方來源

| 主題 | 來源 |
|---|---|
| QGC `.plan` JSON | https://docs.qgroundcontrol.com/master/en/qgc-dev-guide/file_formats/plan.html |
| QGC WPL 110 文字格式 | https://mavlink.io/en/file_formats/ |
| MAV_FRAME 列舉 | https://github.com/mavlink/mavlink/blob/master/message_definitions/v1.0/common.xml（`<enum name="MAV_FRAME">`，網頁版 https://mavlink.io/en/messages/common.html#MAV_FRAME） |
| ArduPilot Copter 任務指令 | https://ardupilot.org/copter/docs/common-mavlink-mission-command-messages-mav_cmd.html |
| 文件沒寫清楚的部分 | QGroundControl v5.1.5 官方原始碼（本機 `E:\FDE-QGC-Work\qgroundcontrol-v5.1.5`，只讀不複製）：`MissionController.cc` `_loadTextMissionFile`、`SimpleMissionItem.cc`、`QGroundControlQmlGlobal.h` |

## 2. QGC `.plan`（JSON）

- 最上層：`fileType` 必須為 `"Plan"`；`version` 目前為 `1`；`groundStation`（範例 `"QGroundControl"`）；`mission`（至少 1 個 item）；`geoFence`、`rallyPoints` 為必要物件，內容可為空。
- `mission`：`version`（範例 2）、`firmwareType`（MAV_AUTOPILOT，ArduPilot＝3）、`vehicleType`（MAV_TYPE，四旋翼＝2）、`cruiseSpeed`（固定翼）、`hoverSpeed`（多旋翼）、`globalPlanAltitudeMode`、`plannedHomePosition`＝**[緯度, 經度, AMSL 海拔]**、`items`。
- SimpleItem：`type:"SimpleItem"`、`command`（MAV_CMD）、`frame`（MAV_FRAME）、`params`（7 個，順序 param1–4、x、y、z；官方範例 param4 為 `null`）、`autoContinue`（布林）、`doJumpId`（從 1 起自動編號）、`AltitudeMode`、`Altitude`、`AMSLAltAboveTerrain`。
- `AltitudeMode` 數值（官方文件未寫，取自 QGC 原始碼列舉順序）：0 混合、**1 相對 Home**（frame 3）、**2 AMSL**（frame 0）、3 由地形資料換算、**4 地形相對**（frame 10）、5 無。
- ComplexItem（survey、CorridorScan、StructureScan）：本期不產生，匯入時遇到會明確列為「不支援的項目」，不默默丟掉。
- `geoFence`：`version` 2；`circles`（`center`、`radius`、`inclusion`）、`polygons`（順時針點列）。
- `rallyPoints`：`version` 3；每點 `coordinate`［緯度, 經度, 高度］＋`frame`（0／3／10）。

## 3. QGC WPL 110（ArduPilot／Mission Planner `.waypoints`）

- 第一行 `QGC WPL 110`；之後每行以 **Tab** 分隔 12 欄：INDEX、CURRENT WP、COORD FRAME、COMMAND、PARAM1–4、PARAM5／X／緯度、PARAM6／Y／經度、PARAM7／Z／高度、AUTOCONTINUE。
- **第 0 行是 Home**：官方文件沒寫，但 QGC 原始碼註明「ArduPilot file, planned home position is already in position 0」，讀檔時把第 0 行當作計畫 Home，不當任務項。（`QGC WPL 120` 則沒有 Home 行。）
- 不能存：地理圍欄、集結點、複合項目、Home 以外的計畫設定（速度設定要改成任務項 DO_CHANGE_SPEED）。
- 注意：mavlink.io 範例的緯度欄填了 8.548、經度欄填了 47.376，與欄位名稱相反；本實作**以欄位定義為準**（第 9 欄緯度、第 10 欄經度），不依範例數值。

## 4. 高度參考系（MAV_FRAME，取自 common.xml）

| 值 | 名稱 | 意義 | 本實作 |
|---|---|---|---|
| 0 | MAV_FRAME_GLOBAL | WGS84＋海平面高度（MSL） | Home 行使用 |
| 3 | MAV_FRAME_GLOBAL_RELATIVE_ALT | WGS84＋**相對 Home** 高度 | **任務項預設** |
| 5／6／11 | *_INT | 0／3／10 的同義舊值，官方建議改用 0／3／10 | 匯入時轉成 0／3／10，匯出不使用 |
| 10 | MAV_FRAME_GLOBAL_TERRAIN_ALT | 相對地面（AGL） | 本期不產生；匯入時保留並警告 |

ArduPilot Copter 文件：任務指令使用 MAV_FRAME_GLOBAL_RELATIVE_ALT（相對 Home），「其他 frame 不支援任務指令」；Home 以 MAV_FRAME_GLOBAL（AMSL）表示。

## 5. 本期使用的任務指令（ArduPilot Copter 官方說明）

| 指令 | ID | 使用的參數 |
|---|---|---|
| NAV_TAKEOFF | 22 | param7 高度（垂直爬升到此高度） |
| NAV_WAYPOINT | 16 | param1 停留秒數（整數）、param5–7 位置 |
| NAV_LOITER_TIME | 19 | param1 盤旋秒數、param3 半徑 m（正＝順時針） |
| NAV_LOITER_TURNS | 18 | param1 圈數、param3 半徑 m（負＝逆時針） |
| NAV_RETURN_TO_LAUNCH | 20 | 無參數（爬升到 RTL_ALT 後返航） |
| NAV_LAND | 21 | param5–7 位置（緯經度 0＝原地降落） |
| DO_CHANGE_SPEED | 178 | param1 類型（0／1 地速）、param2 速度 m/s |
| DO_DIGICAM_CONTROL | 203 | param5 非 0 即拍照 |
| DO_SET_SERVO | 183 | param1 舵機編號、param2 PWM µs（**本期只顯示、預留**） |

## 6. 兩邊會不一致的地方與處理方式

| # | 不一致 | 處理 |
|---|---|---|
| 1 | Home：`.plan` 存在 `plannedHomePosition`；WPL 存在第 0 行 | 匯出 WPL 時第 0 行寫 Home（frame 0、AMSL）；匯入 WPL 時第 0 行轉回 Home，不當任務項 |
| 2 | 高度參考系 | 一律以 frame 3（相對 Home）規劃；AMSL 與地形相對在匯入時保留原值並列出警告，不自動換算 |
| 3 | Home 海拔未知（網頁沒有接飛控） | 匯出 `.plan`／WPL 都需要 Home AMSL；使用者未填時以 0 m 並在檔案 metadata 與畫面標「Home 海拔未核實」。相對高度任務不受影響，AMSL 換算會錯 |
| 4 | 速度：`.plan` 有 `hoverSpeed` 設定；WPL 沒有 | 速度一律以 DO_CHANGE_SPEED 任務項表達，兩種格式都有；`hoverSpeed` 只當預設值 |
| 5 | 起飛：WPL 匯入後 QGC 會把 TAKEOFF 轉成起飛項；`.plan` 已是 | 兩種格式都寫成 command 22，frame 3 |
| 6 | 降落／返航 | RTL（20）無參數；LAND（21）緯經度 0＝原地；匯出前檢查「起飛點與返航（RTL 或 LAND）是否存在」 |
| 7 | `params` 的 `null` | `.plan` 允許 `null`（官方範例）；WPL 沒有 null → 匯出 WPL 時 `null` 寫 0，並在差異報告中標出 |
| 8 | `doJumpId`、DO_JUMP 序號 | `.plan` 由 1 起；WPL 因第 0 行是 Home，序號＝任務項索引＋1；轉換時一起換算 |
| 9 | 地理圍欄、集結點 | 只存在 `.plan`；轉成 WPL 會遺失 → 匯出 WPL 時明確警告 |
| 10 | 複合項目（測繪等） | 本期不產生；匯入遇到列為不支援並報錯，不默默丟棄 |
| 11 | 數值精度 | 緯經度保留 7 位小數以上（約 1 cm）；來回轉換比對容許誤差 1e-7 度、高度 0.01 m |
| 12 | `.plan` `groundStation` | 寫 `"FDE-GCS"`；另以 `fdeGcs` 欄位記錄版本、產生時間、高度 frame（QGC 讀檔時不使用未知欄位，待實機確認不會報錯）。WPL 沒有註解語法 → metadata 另存同名 `.json` 說明檔 |

## 7. 待使用者決定

- 高度上限（預設 120 m，以相對 Home 高度檢查）
- 電池估算預設值（容量、巡航耗電、保留比例）
- 空域紅／黃區規則（紅區禁止匯出、黃區二次確認）

## 8. 尚未驗證

- 以上格式只依官方文件與原始碼實作，**尚未**用離線版 QGC／HyperQGC 實際載入確認。
- `fdeGcs` 自訂欄位是否會讓 QGC 讀檔警告：待實機驗證；若有問題改為只寫 `groundStation`。
