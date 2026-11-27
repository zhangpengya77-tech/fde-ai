# FDE-QGC｜多機面板：多機任務（讀取任務文件→上傳所有任務→開始任務）SITL 驗收（3 架模擬機 11～13）
# 安全：只操作 FDE 模擬連線；不使用 5762／8262／8263。
param([switch]$NoBuild)
$T = 'E:/FDE-QGC-Work/runs/formation-testdata'
$w = { param($n, $c) 1..$n | % { $c } }
$steps = @('fly', 'cmd:formation:show', 'cmd:formation:style:dock', 'cmd:formq:launch:3') + (& $w 12 'cmd:sitlstate') +
         @('cmd:formation:style:multi', 'cmd:mvp:pos', 'cmd:mvp:takeoff') + (& $w 8 'cmd:sitlstate') + @('cmd:mvp:pos',
           "cmd:mvp:plan:$T/測試任務.plan", 'cmd:mvp:upload') + (& $w 4 'cmd:sitlstate') + @('cmd:mvp:start') + (& $w 10 'cmd:mvp:pos') +
         @('cmd:mvp:land') + (& $w 6 'cmd:mvp:pos') + @('cmd:formation:style:dock', 'cmd:formq:stop', 'cmd:sitlstate')
$a = @{ Pages = ($steps -join ','); Out = 'E:\FDE-QGC-Work\runs\multipanel-mission' }
if ($NoBuild) { $a.NoBuild = $true }
& 'E:\FDE-QGC-Work\tools\claude\build_stage_selftest.ps1' @a
