# FDE-AI YOLO Windows 學員一鍵安裝版設計規格

日期：2026-09-11

## 目標

交付單一 `FDE-AI-YOLO-Student-Setup-v1.0.exe`。學生以普通 Windows 使用者完成安裝後，可透過桌面捷徑啟動本地後端與前端並自動開啟瀏覽器，不需要操作 PowerShell、CMD、WSL、Python、pip、npm。學生資料在升級與解除安裝後仍保留。

## 非目標

本版本不修改標註、資料集、資料交換、訓練、模型管理、評估、自動標註或前端業務介面。也不新增登入、多使用者、雲端訓練、遠端部署或服務常駐功能。

## 部署架構

採 Windows 原生每使用者安裝：

```text
Inno Setup
  -> %LOCALAPPDATA%\FDE-AI\YoloWebAgentStarter\
       app\                 後端程式與 Alembic
       frontend\dist\       預建 React 靜態檔
       runtime\              受管 Python 3.12 與固定依賴
       launcher\             FDE-AI-YOLO-Launcher.exe
       docs\                 學生說明與版本資訊

桌面/開始功能表捷徑
  -> FDE-AI-YOLO-Launcher.exe
       -> Uvicorn 127.0.0.1:8000
       -> 靜態前端 127.0.0.1:5173
       -> 預設瀏覽器 http://127.0.0.1:5173

%USERPROFILE%\Documents\FDE-AI-YOLO\
  datasets\ models\ runs\ exports\ logs\ imports\ tmp\
  yolowebagent-starter.db
```

Node.js 僅用於建置 `frontend/dist`，不進入學生電腦。WSL 不作為正式版依賴。

## 安裝器

使用 Inno Setup 建立單一離線 EXE，預設安裝到 `%LOCALAPPDATA%`，避免要求管理員權限。安裝器建立桌面與開始功能表捷徑、提供完成後立即啟動，並註冊正常解除安裝。

解除安裝只移除 `%LOCALAPPDATA%\FDE-AI\YoloWebAgentStarter` 下的程式檔，不刪除 `%USERPROFILE%\Documents\FDE-AI-YOLO`。升級使用固定 AppId，覆蓋程式但保留學生資料。

## Python 與 AI 執行環境

安裝包內提供受管 Python 3.12 與已固定版本的 Windows x64 套件，不讀取系統 Python。正式 wheelhouse 必須由乾淨 Windows 建置環境產生並記錄 hash。

PyTorch 使用可在無 NVIDIA GPU 時執行 CPU、在相容 NVIDIA 驅動存在時使用 CUDA 的建置。啟動器與後端環境檢查同時驗證：

- `import torch`
- `torch.cuda.is_available()`
- GPU 名稱、VRAM 總量與可用量
- `import ultralytics`
- FastAPI、Uvicorn、ONNX Runtime 與 OpenCV

沒有 CUDA 時平台照常啟動並使用 CPU。VRAM 低於安全門檻或發生 CUDA OOM 時顯示：「GPU 顯示記憶體不足，請降低 Batch 或 imgsz。」

## 啟動器

建立 `FDE-AI-YOLO-Launcher.exe`，採 Windows GUI，正常成功流程不顯示命令列視窗。啟動器職責如下：

1. 建立並取得每使用者 named mutex，避免多個啟動器同時啟動服務。
2. 建立學生資料目錄與 log。
3. 驗證安裝目錄、Python、關鍵 import、前端靜態檔及資料目錄可寫。
4. 檢查 8000 健康端點；只有在端點身分為本產品時才視為既有後端。
5. 未啟動時，以明確環境變數啟動 Uvicorn。
6. 等待後端健康檢查成功，記錄 stdout/stderr。
7. 檢查 5173；未啟動時，以受管 Python 靜態服務啟動預建前端。
8. 等待前端可訪問後開啟預設瀏覽器。
9. 若服務已存在且身分正確，只開啟瀏覽器。
10. 連接埠被其他程式占用、依賴遺失、資料不可寫或服務逾時時，顯示中文錯誤視窗與 log 路徑。

啟動器保存 PID、啟動時間與程序命令摘要，但不依賴 PID 單獨判定服務身分。服務 log 寫入學生資料區 `logs`，按大小輪替。

## 首次啟動檢查

第一次成功啟動前顯示檢查視窗：Windows、Python、Ultralytics、PyTorch、GPU、CUDA、資料目錄、Backend、Frontend。成功後保存檢查版本；相同版本後續啟動僅顯示簡短進度，失敗時重新展開完整診斷。

## 資料隔離

啟動後端時固定設定：

- `YWA_DATA_DIR=%USERPROFILE%\Documents\FDE-AI-YOLO`
- `YWA_IMPORT_ROOT=%USERPROFILE%\Documents\FDE-AI-YOLO\imports`
- `YWA_HOST=127.0.0.1`
- `YWA_PORT=8000`
- `YWA_CORS_ORIGINS=http://127.0.0.1:5173,http://localhost:5173`
- `MPLCONFIGDIR` 與 `YOLO_CONFIG_DIR` 指向學生可寫資料區

所有 dataset、資料庫、runs、best.pt、last.pt、受管模型與匯出內容因此不會寫入安裝目錄。

## 建置輸入與排除

安裝 payload 只包含執行必要的後端、migration、預建前端、Python runtime、固定 wheel 內容、啟動器、授權與學生文件。建置前執行 allowlist 檢查，若發現 `.git`、`node_modules`、`data`、`runs`、快取、開發 log、測試輸出或未核准模型則失敗。

必要的課程基礎權重必須以明確 allowlist、SHA-256 與來源授權記錄加入；不從專案根目錄自動收集任意 `.pt`。

## 版本資訊

安裝目錄生成 `VERSION.txt` 與 `BUILD_INFO.txt`，記錄原專案版本、學生版版本、Git commit、建置日期、Python、Ultralytics、PyTorch、目標架構、依賴鎖檔 hash 及安裝包 hash。

## 測試策略

1. 原專案 Backend 測試、Frontend 測試與 build 必須先通過。
2. 新增啟動器單元測試：mutex、既有服務、端口衝突、逾時、錯誤訊息、資料路徑與 GPU 判斷。
3. 在乾淨 Windows 測試安裝、桌面捷徑、首次啟動、瀏覽器、自動重啟及解除安裝。
4. 使用臨時學生資料根目錄完成 dataset、BBox、label、split、CPU 微型訓練與 best/last 路徑驗證。
5. 以 CUDA 主機驗證 GPU；以隱藏 GPU 或 CPU-only 環境驗證回退。
6. 使用中文 Windows 使用者路徑驗證安裝、訓練與匯出。
7. 升級與解除安裝前後比較學生資料 hash，確認未刪除或改寫。
8. 關機重開測試需在可重啟的 Windows 實機或 VM 執行；若目前主機無法自動化重啟，列為人工驗證並保留證據。

## 交付物

- `FDE-AI-YOLO-Student-Setup-v1.0.exe`
- Inno Setup 原始腳本
- `FDE-AI-YOLO-Launcher.exe` 與來源
- 學生快速使用說明 Markdown/PDF
- `VERSION.txt`、`BUILD_INFO.txt`
- 測試報告、修改檔案清單與 Git diff
- `package/student-installer-v1` 分支及提交資訊

不 push `main`，也不在未確認前合併。
