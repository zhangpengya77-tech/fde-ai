# FDE-AI YOLO 學員版打包檢查報告

檢查日期：2026-09-11

## 結論

YoloWebAgentStarter 可以製作成 Windows 原生學員版，核心標註、資料集、訓練與模型流程不需要為此改寫。現行 WSL 僅是部署方式，不是程式本身的必要條件。正式學員版建議使用 Windows 原生 Python 3.12、預先建置的前端靜態檔、獨立啟動器與 Inno Setup，學員端不需要 WSL、Node.js 或系統 Python。

## 現況

| 項目 | 結果 |
|---|---|
| 專案根目錄 | `D:\AI\YoloWebAgentStarter` |
| 檢查時分支 | `main` |
| 檢查時提交 | `b906dc9c836a3bb4ae3dc6272961e67c6a03b168` |
| Git 狀態 | 與 `origin/main` 同步，工作樹乾淨 |
| 後端 | FastAPI 0.115.6、Uvicorn 0.32.1、SQLite、Alembic |
| 前端 | React 18、TypeScript、Vite 6 |
| WSL Python | 3.12.3 |
| Windows Python | 3.14.4，未安裝專案依賴 |
| Ultralytics | 8.4.115 |
| PyTorch | 2.14.0+cu130 |
| GPU | NVIDIA GeForce MX450，2 GB VRAM，CUDA 可用 |
| Web UI | `http://127.0.0.1:5173` |
| API | `http://127.0.0.1:8000` |
| 健康檢查 | `http://127.0.0.1:8000/api/system/health` |

## 現行啟動流程

`D:\AI\start-YoloWebAgentStarter.ps1` 在 Windows 檢查 5173 與 8000，接著於 Ubuntu 24.04 WSL 啟動後端、於 Windows 使用 Node/Vite 啟動前端，服務可用後開啟瀏覽器。後端資料目前位於 `/home/fde/ywa-data`，匯入根目錄位於 `/home/fde/ywa-import`。

現行啟動紀錄曾出現重複啟動與等待逾時。腳本沒有跨程序互斥鎖、可靠 PID 管理、程序身分驗證、結構化診斷或完整中文錯誤視窗。

## 資料與模型路徑

程式透過 `YWA_DATA_DIR` 管理資料根目錄，因此可以在不改訓練核心的情況下，將學員資料移至 `%USERPROFILE%\Documents\FDE-AI-YOLO`。

- Dataset：`<data>\datasets`
- 訓練輸出：`<data>\runs\training`
- 評估輸出：`<data>\runs\evaluation`
- 自動標註輸出：`<data>\runs\auto-annotation`
- 訓練權重：`<task>\run\weights\best.pt` 與 `last.pt`
- 受管模型副本：`<data>\models\<model-id>`
- 匯出內容：`<data>\exports`
- 執行紀錄：`<data>\logs`
- SQLite：`<data>\yolowebagent-starter.db`

## 安裝包範圍

需要包含後端應用與 migration、固定版本依賴、預先建置的 `frontend/dist`、受管 Python 3.12、啟動器、版本資訊、學生說明、授權文件及必要的最小基礎權重。

不得包含 `.git`、`.github`、`node_modules`、開發快取、個人 dataset、個人 runs、SQLite 資料庫、既有 best/last 權重、臨時檔、開發 log、測試輸出或未核准模型。

## 方案比較

Windows 原生方案不需要啟用虛擬化或 WSL，不需要重開機，適合每使用者安裝，也較容易在 20 至 30 台教室電腦部署。WSL 封裝方案需要處理 Windows 功能、虛擬化、Linux 發行版、跨檔案系統路徑與重啟，故不作為主方案，只保留為現有環境的回退。

## 容量估算

現有 WSL 虛擬環境約 6.1 GB，其中 NVIDIA 套件約 3.2 GB、PyTorch 約 1.2 GB。完整離線、同時支援 CUDA 與 CPU 回退的單一安裝包，初估壓縮後約 2.5 至 4.5 GB，安裝後約 6 至 8 GB。實際容量以 Windows wheelhouse 與 Inno Setup 建置結果為準。

## 主要風險

1. 原專案 CI 尚未覆蓋 Windows。
2. `requirements.txt` 沒有明確固定 PyTorch 與 torchvision 版本。
3. PyTorch、ONNX、pycocotools 與 Python 3.12 的 Windows wheel 組合必須實測。
4. CUDA 版依賴體積大；CPU-only 電腦仍須驗證可正常載入並回退。
5. MX450 僅 2 GB VRAM，容易在較大 batch 或 imgsz 發生記憶體不足。
6. `frontend/dist` 被 Git 忽略，建置流程必須保證產物與來源提交一致。
7. 命名模型可能在首次訓練時連網下載；離線版必須提供經授權且經校驗的最小基礎權重。
8. 中文使用者名稱、中文路徑、升級及解除安裝資料保留必須以實機驗證。
9. 現有 WSL 資料不會自然出現在 Windows 資料根目錄，若需要沿用，必須另做明確遷移。

