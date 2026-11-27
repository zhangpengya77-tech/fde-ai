# FDE-AI YOLO Windows Student Installer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify a single offline `FDE-AI-YOLO-Student-Setup-v1.0.exe` that installs a Windows-native YoloWebAgentStarter, creates shortcuts, starts both local services, opens the browser, and preserves student data across upgrades and uninstall.

**Architecture:** Inno Setup installs an allowlisted application payload plus a relocatable, application-local Python 3.12 environment under `%LOCALAPPDATA%`. A self-contained .NET 8 WinForms launcher owns environment checks, process coordination, health checks, Chinese diagnostics, and browser launch. The prebuilt React `dist` is served on port 5173 by the managed Python runtime; FastAPI remains on port 8000 and receives `YWA_DATA_DIR` pointing to the student's Documents folder.

**Tech Stack:** Inno Setup 6, .NET 8 WinForms, C# xUnit tests, Python 3.12, uv relocatable virtual environments, FastAPI/Uvicorn, React/Vite static build, PyTorch/Ultralytics, PowerShell build scripts.

**Spec:** `docs/superpowers/specs/2026-09-11-fde-ai-yolo-student-installer-design.md`

## Global Constraints

- Work only on `package/student-installer-v1`; do not push or merge `main`.
- Do not change annotation, dataset, training, model, evaluation, auto-annotation, or frontend business behavior.
- Install program files under `%LOCALAPPDATA%\FDE-AI\YoloWebAgentStarter` without requiring administrator rights.
- Store all mutable student data under `%USERPROFILE%\Documents\FDE-AI-YOLO`.
- Runtime services bind only to `127.0.0.1`; UI uses port 5173 and API uses port 8000.
- Node.js is build-time only. WSL and system Python are not runtime dependencies.
- The final deliverable is one offline EXE; dependency and model inputs must be allowlisted and hashed.
- Uninstall must never delete the student data root.
- Existing WSL data and the current launcher remain untouched.

## File Map

- `packaging/runtime/requirements-windows.in`: direct Windows runtime requirements, including explicit torch and torchvision versions.
- `packaging/runtime/requirements-windows.lock.txt`: resolved Windows x64 Python 3.12 wheel lock with hashes.
- `packaging/runtime/build-runtime.ps1`: downloads wheels, creates a relocatable runtime, and verifies imports.
- `packaging/runtime/serve_frontend.py`: localhost-only static server with a health endpoint and correct MIME handling.
- `packaging/runtime/tests/test_serve_frontend.py`: static server tests.
- `packaging/launcher/FdeAiYoloLauncher.csproj`: self-contained WinForms launcher build.
- `packaging/launcher/Program.cs`: process entry point and single-instance mutex.
- `packaging/launcher/AppPaths.cs`: installed and student-data path resolution.
- `packaging/launcher/EnvironmentCheck.cs`: environment, imports, GPU, CUDA, and writable-directory checks.
- `packaging/launcher/ServiceCoordinator.cs`: service probes, process launch, timeout handling, and PID metadata.
- `packaging/launcher/StartupForm.cs`: Chinese progress and error UI.
- `packaging/launcher.tests/*.cs`: launcher unit tests.
- `packaging/build/build-student-installer.ps1`: reproducible build orchestrator.
- `packaging/build/payload-allowlist.txt`: only files permitted in Setup payload.
- `packaging/build/verify-payload.ps1`: rejects forbidden files and checks hashes.
- `packaging/installer/FDE-AI-YOLO-Student.iss`: Inno Setup definition.
- `packaging/tests/install-smoke.ps1`: install, shortcut, launch, data-preservation, and uninstall checks.
- `docs/student/學生快速使用說明.md`: student workflow.
- `docs/packaging/TEST_REPORT.md`: executed test evidence.
- `VERSION.txt` and `BUILD_INFO.txt`: version and build metadata templates.

---

### Task 1: Establish a Reproducible Windows Runtime

**Files:**
- Create: `packaging/runtime/requirements-windows.in`
- Create: `packaging/runtime/requirements-windows.lock.txt`
- Create: `packaging/runtime/build-runtime.ps1`
- Create: `packaging/runtime/tests/runtime_probe.py`
- Create: `packaging/runtime/tests/test_runtime_build.ps1`

**Interfaces:**
- Consumes: Python 3.12, uv 0.10.8 or newer, `backend/requirements.txt`.
- Produces: `build/runtime/.venv/Scripts/python.exe`, `build/wheelhouse`, and `build/runtime/runtime-check.json`.

- [ ] **Step 1: Write the failing runtime verification script**

Create `runtime_probe.py` to import every required native package and emit JSON:

```python
import json
import sys

import cv2
import fastapi
import onnxruntime
import pycocotools
import torch
import ultralytics
import uvicorn

result = {
    "python": sys.version.split()[0],
    "torch": torch.__version__,
    "ultralytics": ultralytics.__version__,
    "cuda_available": bool(torch.cuda.is_available()),
    "gpu_count": int(torch.cuda.device_count()),
}
print(json.dumps(result, ensure_ascii=False))
```

- [ ] **Step 2: Add a failing PowerShell runtime contract test**

The test must copy `build/runtime` into a path containing `學生測試`, run the copied Python, parse JSON, and assert Python 3.12, torch 2.14.0, Ultralytics 8.4.115, FastAPI import, and CPU-safe execution.

Run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/runtime/tests/test_runtime_build.ps1
```

Expected: FAIL because `build/runtime/.venv/Scripts/python.exe` does not exist.

- [ ] **Step 3: Define direct runtime requirements**

Use the existing backend requirements and explicitly add:

```text
torch==2.14.0
torchvision==0.29.0
ultralytics==8.4.115
```

Keep backend versions aligned with the inspected working environment. Do not include pytest, Vite, Node, Jupyter, training datasets, or personal checkpoints.

- [ ] **Step 4: Implement offline wheelhouse and relocatable runtime build**

`build-runtime.ps1` must:

```powershell
uv pip compile packaging/runtime/requirements-windows.in `
  --python-version 3.12 --python-platform x86_64-pc-windows-msvc `
  --torch-backend cu130 --generate-hashes `
  -o packaging/runtime/requirements-windows.lock.txt
uv venv build/tooling --python 3.12 --seed
build/tooling/Scripts/python.exe -m pip download `
  -r packaging/runtime/requirements-windows.lock.txt `
  --require-hashes --only-binary=:all: `
  --platform win_amd64 --python-version 312 --implementation cp `
  -d build/wheelhouse
uv venv build/runtime/.venv --python 3.12 --relocatable
uv pip sync packaging/runtime/requirements-windows.lock.txt `
  --python build/runtime/.venv/Scripts/python.exe `
  --no-index --find-links build/wheelhouse --require-hashes
```

The script must set `UV_NO_CONFIG=1`, fail on any source distribution, save SHA-256 for every wheel, and never use the project's WSL environment.

- [ ] **Step 5: Run runtime relocation and import tests**

Expected: PASS from both the build path and copied Chinese path. Save the probe output under `build/evidence/runtime-check.json`.

- [ ] **Step 6: Commit the runtime build definition**

```powershell
git add packaging/runtime
git commit -m "build: define portable Windows AI runtime"
```

---

### Task 2: Add the Local Static Frontend Runtime

**Files:**
- Create: `packaging/runtime/serve_frontend.py`
- Create: `packaging/runtime/tests/test_serve_frontend.py`

**Interfaces:**
- Consumes: `--root`, `--host`, and `--port` command-line arguments.
- Produces: `GET /__health` returning `{"status":"ok","product":"fde-ai-yolo-frontend"}` and static UI content.

- [ ] **Step 1: Write failing static server tests**

Tests must verify localhost binding, `/__health`, `index.html`, JavaScript MIME type, missing-file 404, and refusal to start when the root lacks `index.html`.

Run:

```powershell
python -m pytest packaging/runtime/tests/test_serve_frontend.py -q
```

Expected: FAIL because `serve_frontend.py` does not exist.

- [ ] **Step 2: Implement the minimal static server**

Expose:

```python
def create_server(root: Path, host: str, port: int) -> ThreadingHTTPServer: ...
def main(argv: list[str] | None = None) -> int: ...
```

Reject non-loopback hosts, use `SimpleHTTPRequestHandler(directory=str(root))`, provide the product health response, and write access/error lines to stdout for launcher capture.

- [ ] **Step 3: Run focused tests**

Expected: all `test_serve_frontend.py` tests PASS.

- [ ] **Step 4: Commit**

```powershell
git add packaging/runtime/serve_frontend.py packaging/runtime/tests/test_serve_frontend.py
git commit -m "feat: add packaged frontend server"
```

---

### Task 3: Build the Windows Launcher Core

**Files:**
- Create: `packaging/launcher/FdeAiYoloLauncher.csproj`
- Create: `packaging/launcher/Program.cs`
- Create: `packaging/launcher/AppPaths.cs`
- Create: `packaging/launcher/EnvironmentCheck.cs`
- Create: `packaging/launcher/ServiceCoordinator.cs`
- Create: `packaging/launcher/Models.cs`
- Create: `packaging/launcher.tests/FdeAiYoloLauncher.Tests.csproj`
- Create: `packaging/launcher.tests/AppPathsTests.cs`
- Create: `packaging/launcher.tests/ServiceCoordinatorTests.cs`

**Interfaces:**
- Produces: `AppPaths.FromEnvironment(string installRoot, string documentsRoot)`.
- Produces: `Task<CheckReport> EnvironmentCheck.RunAsync(AppPaths paths, CancellationToken token)`.
- Produces: `Task<LaunchResult> ServiceCoordinator.EnsureReadyAsync(AppPaths paths, CancellationToken token)`.

- [ ] **Step 1: Write failing path and service tests**

Cover student roots with spaces and Chinese characters, fixed ports, loopback URLs, existing healthy services, foreign port occupants, backend timeout, frontend timeout, and duplicate calls.

Run:

```powershell
dotnet test packaging/launcher.tests/FdeAiYoloLauncher.Tests.csproj
```

Expected: FAIL because launcher types do not exist.

- [ ] **Step 2: Implement immutable path and result models**

`AppPaths` must expose `InstallRoot`, `PythonExe`, `BackendRoot`, `FrontendRoot`, `DataRoot`, `Datasets`, `Models`, `Runs`, `Exports`, `Logs`, `Imports`, `Temp`, `Database`, `LauncherLog`, and `PidState`.

`CheckReport` must contain named checks with `Id`, `DisplayNameZh`, `Status`, `DetailZh`, and `RepairZh`.

- [ ] **Step 3: Implement product-aware health probes**

Backend is valid only when `/api/system/health` returns status `ok` and `/api/system/info` returns name `YoloWebAgentStarter`. Frontend is valid only when `/__health` returns product `fde-ai-yolo-frontend`. A successful TCP connection alone is insufficient.

- [ ] **Step 4: Implement process startup**

Backend command:

```text
<PythonExe> -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Backend working directory is `<InstallRoot>\app`; set `PYTHONPATH=<InstallRoot>\app\backend`, `YWA_DATA_DIR=<DataRoot>`, `YWA_IMPORT_ROOT=<Imports>`, `MPLCONFIGDIR=<DataRoot>\cache\matplotlib`, and `YOLO_CONFIG_DIR=<DataRoot>\cache\ultralytics`.

Frontend command:

```text
<PythonExe> <InstallRoot>\runtime\serve_frontend.py --root <FrontendRoot> --host 127.0.0.1 --port 5173
```

Redirect stdout/stderr to dated files under `logs`, wait up to 120 seconds, and terminate only child processes started by this launcher when startup fails.

- [ ] **Step 5: Implement single-instance behavior**

Use the named mutex `Local\FDE-AI-YOLO-Student-Launcher-v1`. A second launcher waits for the first readiness result for up to 130 seconds, then opens the browser without starting processes.

- [ ] **Step 6: Run launcher core tests**

Expected: all path, probe, timeout, conflict, and duplicate-start tests PASS.

- [ ] **Step 7: Commit**

```powershell
git add packaging/launcher packaging/launcher.tests
git commit -m "feat: add Windows service launcher core"
```

---

### Task 4: Add Chinese First-Run and Failure UI

**Files:**
- Create: `packaging/launcher/StartupForm.cs`
- Create: `packaging/launcher/BrowserService.cs`
- Create: `packaging/launcher.tests/EnvironmentCheckTests.cs`
- Modify: `packaging/launcher/Program.cs`
- Modify: `packaging/launcher/EnvironmentCheck.cs`

**Interfaces:**
- Consumes: `CheckReport` and `LaunchResult` from Task 3.
- Produces: interactive first-run status window and non-flashing error handling.

- [ ] **Step 1: Write failing environment-check tests**

Assert checks for Windows x64, Python 3.12, writable data root, imports, PyTorch, Ultralytics, GPU/CUDA, backend, and frontend. Simulate no NVIDIA GPU and CUDA-unavailable states; both must remain usable with CPU.

- [ ] **Step 2: Implement the first-run check process**

Run the managed Python with a JSON probe. Treat CUDA as optional, select `cpu` when unavailable, and show MX450/RTX names when available. If total VRAM is below 4096 MB, add this non-blocking warning:

```text
GPU 顯示記憶體較小；若訓練失敗，請降低 Batch 或 imgsz。
```

Map detected CUDA out-of-memory errors to:

```text
GPU 顯示記憶體不足，請降低 Batch 或 imgsz。
```

- [ ] **Step 3: Implement WinForms progress and error views**

The form lists every check as `檢查中`, `正常`, `使用 CPU`, `警告`, or `失敗`. On success display `環境檢查完成，可以開始使用。`; on failure keep the window open and provide `開啟紀錄資料夾`, `重新檢查`, and `關閉` buttons.

- [ ] **Step 4: Publish and smoke-test the launcher**

```powershell
dotnet publish packaging/launcher/FdeAiYoloLauncher.csproj `
  -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=true -p:PublishTrimmed=false
```

Expected: one `FDE-AI-YOLO-Launcher.exe` starts without a console window.

- [ ] **Step 5: Commit**

```powershell
git add packaging/launcher packaging/launcher.tests
git commit -m "feat: add Chinese launcher diagnostics"
```

---

### Task 5: Build and Validate the Student Payload

**Files:**
- Create: `packaging/build/build-student-installer.ps1`
- Create: `packaging/build/payload-allowlist.txt`
- Create: `packaging/build/verify-payload.ps1`
- Create: `packaging/build/tests/test-payload.ps1`
- Create: `VERSION.txt`
- Create: `BUILD_INFO.txt`

**Interfaces:**
- Consumes: source commit, runtime, launcher publish, and frontend build.
- Produces: `build/student-payload` and `build/evidence/payload-manifest.sha256`.

- [ ] **Step 1: Write a failing payload rejection test**

Create a synthetic payload containing `.git`, `node_modules`, `data`, `runs`, `best.pt`, `launcher.log`, and `__pycache__`; assert `verify-payload.ps1` rejects every forbidden path.

- [ ] **Step 2: Implement allowlist staging**

Build the frontend with `npm ci`, `npm test`, and `npm run build`; copy only `backend/app`, `backend/alembic`, `backend/alembic.ini`, `frontend/dist`, runtime server, launcher EXE, license/notice files, student docs, and version files.

- [ ] **Step 3: Generate build metadata**

`BUILD_INFO.txt` must contain student version `1.0.0`, source commit, UTC build time, Python, torch, torchvision, Ultralytics, FastAPI, Uvicorn, target `win-x64`, requirements lock SHA-256, and payload manifest SHA-256.

- [ ] **Step 4: Run payload verification**

Expected: staged payload passes; any unapproved `.pt` causes failure. If a course baseline weight is approved, identify it by exact relative path and SHA-256 in the allowlist.

- [ ] **Step 5: Commit**

```powershell
git add packaging/build VERSION.txt BUILD_INFO.txt
git commit -m "build: stage verified student payload"
```

---

### Task 6: Create Student Documentation

**Files:**
- Create: `docs/student/學生快速使用說明.md`
- Create: `docs/student/學生快速使用說明.pdf`
- Create: `docs/student/assets/launcher-screen.png`

**Interfaces:**
- Produces: installer-ready Markdown and PDF instructions with no command-line steps.

- [ ] **Step 1: Write the ten-step student guide**

Cover desktop launch, browser wait, dataset creation, image upload, class creation, BBox drawing, annotation save, Train/Val/Test split, training, and locating `best.pt` through the UI. Include the CPU fallback and low-VRAM message.

- [ ] **Step 2: Render PDF and inspect every page**

Use the document/PDF render workflow. Verify Traditional Chinese fonts, no clipped text, no command-line instructions, and readable screenshots.

- [ ] **Step 3: Commit**

```powershell
git add docs/student
git commit -m "docs: add student quick-start guide"
```

---

### Task 7: Build the Inno Setup Installer

**Files:**
- Create: `packaging/installer/FDE-AI-YOLO-Student.iss`
- Create: `packaging/installer/assets/fde-ai-yolo.ico`
- Create: `packaging/installer/tests/verify-installer.ps1`

**Interfaces:**
- Consumes: `build/student-payload`.
- Produces: `build/release/FDE-AI-YOLO-Student-Setup-v1.0.exe`.

- [ ] **Step 1: Write a failing installer metadata test**

Assert output filename, product name, fixed AppId, per-user install path, desktop/start-menu shortcuts, post-install launch, and an uninstall section that never references `FDE-AI-YOLO` under Documents.

- [ ] **Step 2: Implement the Inno definition**

Use `PrivilegesRequired=lowest`, `DefaultDirName={localappdata}\FDE-AI\YoloWebAgentStarter`, `ArchitecturesAllowed=x64compatible`, solid LZMA2 compression, one output EXE, a fixed AppId, and `Uninstallable=yes`. The `[Files]` section may only source `build/student-payload`.

- [ ] **Step 3: Compile Setup.exe**

```powershell
ISCC.exe /DSourceRoot=build\student-payload `
  /DOutputRoot=build\release `
  packaging\installer\FDE-AI-YOLO-Student.iss
```

Expected: exactly one `FDE-AI-YOLO-Student-Setup-v1.0.exe` and its SHA-256 evidence.

- [ ] **Step 4: Verify signature and metadata**

Record that the binary is unsigned for v1 unless a code-signing certificate is available. Verify version resources, product name, size, hash, and that Windows can open the installer UI.

- [ ] **Step 5: Commit**

```powershell
git add packaging/installer
git commit -m "build: add Inno student installer"
```

---

### Task 8: Install, Functional, Upgrade, and Uninstall Verification

**Files:**
- Create: `packaging/tests/install-smoke.ps1`
- Create: `packaging/tests/functional-smoke.py`
- Create: `docs/packaging/TEST_REPORT.md`
- Create: `docs/packaging/MODIFIED_FILES.md`

**Interfaces:**
- Consumes: final Setup.exe.
- Produces: machine-readable evidence and human test report.

- [ ] **Step 1: Test silent installation in an isolated per-user root**

Run Setup with `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART`, verify installed files, uninstall registry entry, desktop shortcut, start-menu shortcut, and absence of WSL/Node/system-Python dependencies.

- [ ] **Step 2: Test launch and duplicate launch**

Start the shortcut twice, verify exactly one valid backend and frontend, health endpoints, browser launch request, Chinese-path logs, and correct data directories.

- [ ] **Step 3: Run the functional API/UI smoke**

Create a temporary detect dataset, add a class, upload a generated image, save one BBox, assign persistent train/val/test splits, validate, and run the existing tiny CPU training smoke. Verify `best.pt` and `last.pt` exist below the student data root and are registered under `models`.

- [ ] **Step 4: Test GPU and CPU behavior**

On the MX450 host, verify CUDA detection and low-VRAM warning. Run again with `CUDA_VISIBLE_DEVICES=-1` to verify CPU-only startup and CPU training. Record CUDA-unavailable behavior separately from no-NVIDIA behavior.

- [ ] **Step 5: Test upgrade and uninstall preservation**

Hash dataset, database, models, runs, and exports; reinstall the same AppId; uninstall; compare hashes and assert the entire Documents data root remains unchanged.

- [ ] **Step 6: Test reboot persistence**

After a real Windows restart, launch from the desktop shortcut and repeat health checks. If automated reboot cannot be performed in the active environment, execute this as a documented manual test before release and attach timestamped evidence.

- [ ] **Step 7: Run the complete regression suite**

```powershell
python -m pytest backend/tests -q
npm --prefix frontend test
npm --prefix frontend run build
dotnet test packaging/launcher.tests/FdeAiYoloLauncher.Tests.csproj -c Release
powershell -File packaging/tests/install-smoke.ps1
```

Expected: all commands PASS. Do not release on partial success.

- [ ] **Step 8: Finalize evidence and copy the deliverable**

Update `TEST_REPORT.md` and `MODIFIED_FILES.md`, run `git diff main...HEAD`, verify the working tree is clean, then copy the verified installer to:

```text
D:\AI\FDE-AI-YOLO-Student-Setup-v1.0.exe
```

- [ ] **Step 9: Commit final evidence without pushing**

```powershell
git add packaging/tests docs/packaging VERSION.txt BUILD_INFO.txt
git commit -m "test: verify Windows student installer"
```

Report the branch, commits, installer SHA-256, local file link, test results, unresolved signing status, and any test that required manual execution. Do not push `main`.
