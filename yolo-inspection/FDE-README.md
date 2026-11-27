# FDE-AI YOLO 訓練平台（學員版＋巡檢專案）原始碼快照

2026-11-27 從開發機同步，對應分支 `feat/inspection-projects`（提交 499bde3＝學員 Lite v1.2，基於 Lite v1.1 72c7820）。

- 新增「巡檢專案」：電力巡檢（18 類輸電線路部件）、風電巡檢（8 類風機與葉片缺陷）範本，
  智能檢測工作台、批量任務、模型對比、檢測記錄、設定；程式在 `backend/app/inspection/` 與 `frontend/src/pages/InspectionView.tsx`。
- v1.2 另含訓練修正：預設關閉 fliplr／flipud 翻轉增強；中文 Windows 以 UTF-8 讀取訓練輸出。
- 原專案為 MIT 授權（見 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`）。
- 不含資料集、模型權重、安裝程式與虛擬環境。電力類別參照公開資料集 InsPLAD，使用其資料前請先確認授權。
