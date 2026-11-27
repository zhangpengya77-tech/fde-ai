# FDE-AI YOLO Student Lite 測試報告

## 測試範圍

- 分支：`package/student-installer-lite-v1`
- 安裝器：`FDE-AI-YOLO-Student-Lite-Setup-v1.0.exe`
- 測試系統：Windows x64，NVIDIA GeForce MX450
- 學生資料：`%USERPROFILE%\Documents\FDE-AI-YOLO`
- 受控執行環境：`%USERPROFILE%\.fde-ai\YoloRuntime`

## 實測結果

| 項目 | 結果 | 證據摘要 |
| --- | --- | --- |
| Lite 建置 | 通過 | 前端 29/29、啟動器 9/9、前端伺服器 5/5、Lite payload 排除檢查通過 |
| 安裝後立即啟動權限 | 通過 | Lite 定義測試確認 `runasoriginaluser`，避免管理員權限阻擋使用者 Python Junction |
| Setup 安裝 | 通過 | Inno Setup 靜默安裝 ExitCode 0 |
| 安裝包體積 | 通過 | 約 66.1 MB，低於 500 MB 上限 |
| 桌面及開始選單捷徑 | 通過 | All Users 桌面及開始選單捷徑成功建立 |
| 首次線上部署 | 通過 | Python 3.12.13、PyTorch 2.14.0+cu130、Ultralytics 8.4.115 |
| GPU 偵測 | 通過 | CUDA 可用，識別 NVIDIA GeForce MX450 |
| Backend | 通過 | `/api/system/health` 回傳 `status=ok` |
| Frontend | 通過 | `/__health`、首頁及 JS 資源皆回傳 HTTP 200 |
| 區域網路模式 | 通過 | 服務監聽 `0.0.0.0`，前端依瀏覽器 hostname 連接 8000，防火牆限 LocalSubnet |
| 自動開啟瀏覽器 | 通過 | Chrome 以 `http://127.0.0.1:5173/` 啟動 |
| 重複雙擊 | 通過 | 第二個啟動器 ExitCode 0，8000/5173 PID 不變 |
| Dataset / Train / Val | 通過 | 建立資料集、上傳兩張圖片並分配 train/val |
| BBox 標註與驗證 | 通過 | 標註保存成功，資料集 validation `valid=true` |
| CPU 訓練 | 通過 | 1 epoch、imgsz 64、batch 1、workers 0 完成 |
| 權重落盤 | 通過 | `best.pt`、`last.pt` 各 5,411,162 bytes，位於學生 runs 目錄 |
| 卸載 | 通過 | ExitCode 0，程式與捷徑移除 |
| 卸載保留學生資料 | 通過 | dataset、runs、best.pt 保留且 SHA256 不變 |

## 體積與網路

- Setup：約 66.1 MB（約 63.0 MiB）；每次壓縮建置可能有數 KB 差異。
- 程式安裝目錄：238,647,567 bytes（約 227.6 MiB）。
- 首次 GPU 環境下載：約 2.1 GiB，其中 PyTorch wheel 約 1.9 GiB。
- 安裝後受控環境與下載快取：7,382,382,118 bytes（約 6.87 GiB）。保留快取是為了支援中斷續裝及避免重複下載。
- 測試後學生資料：59,596,221 bytes，包含測試圖片與訓練權重。

## 修復紀錄

1. 將受控環境由加密的 LocalAppData 改至使用者可寫的 `.fde-ai`，避免 EFS 目錄內 `uv` 出現跨磁碟移動錯誤。
2. 服務日誌改為共享開啟、短暫重試且不從非同步事件回呼拋出 IOException。
3. 啟動器在服務期間隱藏駐留，持續監督 backend/frontend 並持有輸出管道。
4. 後端啟動環境強制 UTF-8，修復 Windows 中文代碼頁讀取 YOLO 輸出的 GBK 解碼失敗。
5. 安裝後「立即啟動」改用原登入使用者權限，修復管理員權限下 `uv` Python Junction 被 Windows 判定為不受信任掛載點（OS error 448）的問題。
6. 前後端新增區域網路模式，手機可透過同一 Wi-Fi 的電腦 IPv4 位址連線；防火牆僅允許 LocalSubnet。

## 尚未實體驗證

- 未在另一台全新 Windows 使用者帳號或重開機後重新執行。
- 尚待以實體手機完成新版安裝後的最終連線確認。
- 未在物理上完全沒有 NVIDIA GPU 的電腦執行首次安裝；本機已用 `device=cpu` 完成真實訓練，`uv --torch-backend auto` 的 CPU wheel 選擇邏輯由工具提供。
- 安裝器尚未做商業程式碼簽章，因此 Windows SmartScreen 可能顯示未知發行者。
