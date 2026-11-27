# FDE-QGC 地面站（V1.0 編隊版）原始碼快照

這個資料夾是 FDE-QGC 的 `custom/` 覆寫層（QGroundControl v5.1.5 custom build），2026-11-27 從開發機同步。

- `custom/`：FDE 自行撰寫的外掛、面板與編隊功能（多機面板、Follow 參數設置、隊形檔、一鍵部署、多機任務）。
  原始開發倉庫：`E:\FDE-QGC-Work\qgroundcontrol-v5.1.5`，分支 `fde/formation-hyperqgc`（最新提交 2247076）。
- `docs/`：編隊改造規格與教學影片操作流程筆記（只記錄流程與欄位，程式為 clean-room 自行撰寫）。
- `tools/`：建置、自我測試（SITL 驗收）與打包腳本。

## 建置

需要官方 QGroundControl v5.1.5 原始碼，把 `custom/` 放到原始碼根目錄後依官方 custom build 流程以 Qt 6 編譯。

## 授權

QGroundControl 為 Apache-2.0／GPL-3.0 雙授權；本執行檔含 GPL-3.0 的 Qt 模組，整體依 GPL-3.0 散布。
官方原始碼：https://github.com/mavlink/qgroundcontrol/tree/v5.1.5
