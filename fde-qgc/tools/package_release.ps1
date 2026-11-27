# FDE-QGC｜打包「網站下載用」Windows 免安裝版（只打包，不上線）
# 來源：E:\FDE-QGC-Work\dist\FDE-QGC-V1.0（自測腳本 cmake --install 的最新輸出，含 windeployqt 執行環境）
# 輸出：D:\FDE-QGC-Release\FDE-QGC地面站\FDE-QGC-V1.0-Windows-x64-編隊版-<日期>.zip ＋ SHA256.txt ＋ 使用說明
# 安全：不碰 D:\下載中心文件（上線時才由部署步驟複製過去）、不碰 D:\FDE-QGC-V1.0 與 D:\FDE-QGC-V1.0-App 的安裝。
param(
    [string]$Stage = 'E:\FDE-QGC-Work\dist\FDE-QGC-V1.0',
    [string]$Src = 'E:\FDE-QGC-Work\qgroundcontrol-v5.1.5',
    [string]$OutRoot = 'D:\FDE-QGC-Release\FDE-QGC地面站'
)
$ErrorActionPreference = 'Stop'
$day = Get-Date -Format 'yyyyMMdd'
$commit = (& git -C "$Src\custom" rev-parse --short HEAD).Trim()

# 1) 組出要壓縮的目錄（暫存在 E 槽，避免壓縮途中 D 槽多出半成品）
$tmp = "E:\FDE-QGC-Work\release-tmp\FDE-QGC-V1.0"
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
New-Item -ItemType Directory -Force $tmp | Out-Null
Copy-Item -Recurse "$Stage\*" $tmp

# 2) 授權檔與對應原始碼（GPL 散布義務：附上 custom/ 原始碼與官方原始碼位置）
$lic = Join-Path $tmp 'LICENSES'
New-Item -ItemType Directory -Force $lic | Out-Null
Copy-Item "$Src\LICENSE-APACHE" "$lic\QGC-LICENSE-APACHE.txt"
Copy-Item "$Src\LICENSE-GPL" "$lic\QGC-LICENSE-GPL.txt"
@"
FDE-QGC V1.0 編隊版（基於 QGroundControl v5.1.5；FDE 原始碼版本 $commit）
- QGroundControl：Apache-2.0 / GPL-3.0 雙授權；本執行檔含 GPL-3.0 的 Qt 模組，整體依 GPL-3.0 散布。
- Qt 6.11.1 開源版：LGPL-3.0 / GPL-3.0（動態連結）。
- 對應原始碼：source\FDE-QGC-custom-overlay.zip（custom/ 目錄）＋ QGC 官方 v5.1.5（https://github.com/mavlink/qgroundcontrol/tree/v5.1.5）。
"@ | Set-Content -Encoding utf8 "$lic\README-授權說明.txt"
$srcDir = Join-Path $tmp 'source'
New-Item -ItemType Directory -Force $srcDir | Out-Null
# 原始碼壓縮時排除 .git，只放程式與文件
$srcCopy = "E:\FDE-QGC-Work\release-tmp\custom"
if (Test-Path $srcCopy) { Remove-Item -Recurse -Force $srcCopy }
& robocopy "$Src\custom" $srcCopy /E /XD .git /NFL /NDL /NJH /NJS | Out-Null
Compress-Archive -Path $srcCopy -DestinationPath "$srcDir\FDE-QGC-custom-overlay.zip" -Force

# 3) 使用說明（學員看的）
@"
FDE-QGC V1.0 地面站（編隊版）— Windows 10／11 64 位元

【安裝】
1. 把整個壓縮檔解壓到任一資料夾（例如 D:\FDE-QGC），路徑可以有中文。
2. 第一次使用若出現缺少 VC++ 執行環境，先執行 bin\vc_redist.x64.exe。
3. 執行 bin\FDE-QGC.exe。

【編隊飛行（僅限模擬機）】
- 先到「仿真訓練中心」啟動並連線模擬機，再打開飛行畫面的「編隊飛行」面板。
- 多機面板（預設）：「一鍵開啟編隊」→「編隊設置」設長機 ID 等參數 →「一鍵起飛」→「切換Follow」
  → 每架填 X／Y／Z 按「保存」，或「讀取文件」一次寫入整個隊形；在空中再讀另一個隊形檔即可變換隊形。
- 多機任務：「讀取任務文件」（.plan）→ 選橫向／縱向與間距 →「上傳所有任務」→「開始任務」。
- 面板上方「面板樣式」可切換成卡片面板或舊版三步面板。
- 編隊指令只送給 FDE 模擬連線的飛機；真機一律拒絕。危險操作會先跳出確認。

【隊形檔格式】
最簡單的寫法（id＝飛機編號，長機那列 0,0,0；編號不符時依序對應到勾選的飛機）：
  id,x,y,z
  1,0,0,0
  2,0,4,0
  3,0,8,0
完整寫法：
  # FDE-FORMATION v1
  # frame: heading      （heading＝跟長機機頭；ned＝北東座標）
  sysid,role,x,y,z
  11,leader,0,0,0
  12,follower,-5,5,0
  13,follower,-5,-5,0
x＝前、y＝右、z＝上（公尺）。也可以只寫 x,y,z 三欄，或「序號,x,y,z」。

版本：$commit　打包日期：$day
"@ | Set-Content -Encoding utf8 (Join-Path $tmp '使用說明.txt')

# 4) 壓縮並產生 SHA256
New-Item -ItemType Directory -Force $OutRoot | Out-Null
$zip = Join-Path $OutRoot "FDE-QGC-V1.0-Windows-x64-編隊版-$day.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $tmp -DestinationPath $zip -CompressionLevel Optimal
$h = (Get-FileHash -Algorithm SHA256 $zip).Hash
"$h  $(Split-Path $zip -Leaf)" | Set-Content -Encoding utf8 (Join-Path $OutRoot 'SHA256.txt')
Copy-Item (Join-Path $tmp '使用說明.txt') (Join-Path $OutRoot 'FDE-QGC使用說明.txt') -Force
Remove-Item -Recurse -Force 'E:\FDE-QGC-Work\release-tmp'
"ZIP → $zip"
"大小 → {0:N1} MB" -f ((Get-Item $zip).Length / 1MB)
"SHA256 → $h"
