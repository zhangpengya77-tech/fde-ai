# FDE-AI YOLO Student Lite 修改檔案

## 啟動器

- `packaging/launcher/AppPaths.cs`：學生資料與 Lite 受控執行環境路徑。
- `packaging/launcher/Bootstrapper.cs`：Python、venv、PyTorch/YOLO 線上部署與版本標記。
- `packaging/launcher/Program.cs`：首次部署及隱藏服務監督程序。
- `packaging/launcher/ResilientLog.cs`：不會因暫時檔案占用而終止的服務日誌。
- `packaging/launcher/ServiceCoordinator.cs`：UTF-8 Python 環境、安全日誌與區域網路服務綁定。

## 啟動器測試

- `packaging/launcher.tests/AppPathsTests.cs`
- `packaging/launcher.tests/BootstrapperTests.cs`
- `packaging/launcher.tests/PythonEnvironmentTests.cs`
- `packaging/launcher.tests/ResilientLogTests.cs`

## Lite 打包

- `packaging/lite/FDE-AI-YOLO-Student-Lite.iss`
- `packaging/lite/build-lite-setup.ps1`
- `packaging/lite/build-student-lite.ps1`
- `packaging/lite/requirements-online.txt`
- `packaging/lite/verify-lite-payload.ps1`
- `packaging/lite/tests/test-lite-payload.ps1`
- `packaging/lite/tests/test-lite-installer.ps1`

## 區域網路前端

- `packaging/runtime/serve_frontend.py`
- `packaging/runtime/tests/test_serve_frontend.py`
- `frontend/src/api/client.ts`
- `frontend/src/api/client.test.ts`
- `frontend/src/annotation/AnnotationCanvas.tsx`

## 文件與忽略規則

- `.gitignore`：忽略根目錄 build/release 產物。
- `docs/packaging/FDE-AI-YOLO-Student-Lite-Test-Report.md`
- `docs/packaging/FDE-AI-YOLO-Student-Lite-Modified-Files.md`

原始 YoloWebAgentStarter backend、frontend 與 Full Offline Prototype 未修改。
