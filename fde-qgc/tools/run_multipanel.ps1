# FDE-QGC｜多機面板（2026-11-27）SITL 驗收（3 架模擬機，系統 ID 11～13）
# 流程：用舊卡片面板既有的 formq:launch 啟動並連線（仿真與連線不改，只借用）→ 切到多機面板 →
#   編隊設置對話框截圖 → 一鍵開啟編隊 → 逐項設參數（含兩個應被拒絕的）→ 單機保存偏移 →
#   讀取 id,x,y,z 隊形檔（壞檔必須不寫入）→ 一鍵起飛 → 切換 Follow → 量測 → 長機移動 → 空中讀取另一個隊形檔（變換隊形）→
#   量測 → 多機任務上傳＋開始任務 → 一鍵降落 → 關閉仿真
# 安全：只操作 FDE 模擬連線；不使用 5762／8262／8263。
param([switch]$NoBuild)
$T = 'E:/FDE-QGC-Work/runs/formation-testdata'
$u8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$T/壞隊形-太近.csv".Replace('/', '\'), "id,x,y,z`r`n1,0,0,0`r`n2,0,1,0`r`n3,0,1.5,0`r`n", $u8)
$w = { param($n, $c) 1..$n | % { $c } }
$steps = @('fly', 'cmd:formation:show', 'cmd:formation:style:dock', 'cmd:formq:launch:3') + (& $w 12 'cmd:sitlstate') +
         @('cmd:formation:style:multi', 'cmd:mvp:state', 'cmd:mvp:dialog', 'cmd:mvp:dialogclose',
           'cmd:mvp:enable') + (& $w 3 'cmd:sitlstate') + @('cmd:formparams',
           'cmd:mvp:param:FOLL_SYSID:11', 'cmd:mvp:param:FOLL_DIST_MAX:150', 'cmd:mvp:param:FOLL_YAW_BEHAVE:1',
           'cmd:mvp:param:FOLL_OFS_TYPE:0', 'cmd:mvp:param:FOLL_ALT_TYPE:1',
           'cmd:mvp:param:FOLL_YAW_BEHAVE:4', 'cmd:mvp:param:SYSID_THISMAV:5') + (& $w 2 'cmd:sitlstate') + @('cmd:formparams',
           'cmd:mvp:save:12:-5:0:0') + (& $w 3 'cmd:sitlstate') + @('cmd:formparams',
           "cmd:mvp:file:$T/壞隊形-太近.csv", 'cmd:formparams',
           "cmd:mvp:file:$T/東向一字.csv") + (& $w 4 'cmd:sitlstate') + @('cmd:formparams',
           'cmd:mvp:takeoff') + (& $w 8 'cmd:sitlstate') + @('cmd:mvp:follow') + (& $w 4 'cmd:mvp:pos') +
         @('cmd:formgoto') + (& $w 6 'cmd:mvp:pos') +
         @("cmd:mvp:file:$T/北向一字.csv") + (& $w 6 'cmd:mvp:pos') + @('cmd:formparams',
           "cmd:mvp:plan:$T/測試任務.plan", 'cmd:mvp:upload') + (& $w 3 'cmd:sitlstate') + @('cmd:mvp:start') + (& $w 6 'cmd:mvp:pos') +
         @('cmd:mvp:land') + (& $w 6 'cmd:mvp:pos') + @('cmd:formation:style:dock', 'cmd:formq:stop', 'cmd:sitlstate')
$a = @{ Pages = ($steps -join ','); Out = 'E:\FDE-QGC-Work\runs\multipanel' }
if ($NoBuild) { $a.NoBuild = $true }
& 'E:\FDE-QGC-Work\tools\claude\build_stage_selftest.ps1' @a
