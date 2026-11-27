# FDE-QGC｜精簡編隊面板 SITL 端對端驗收：3 架模擬機 → 三角隊形 → 編隊起飛 → 開始編隊 → 主機北飛 40 m → 量測隊形 → 降落 → 關閉
param([switch]$NoBuild)
$w = 1..3
$steps = @('fly', 'cmd:formation:show', 'cmd:formq:step:0', 'cmd:formq:launch:3') + (1..12 | % { 'cmd:sitlstate' }) +   # 等模擬機啟動、自動連線、下載參數
         @('cmd:formq:step:1', 'cmd:formq:preset:vee', 'cmd:formq:write') + (1..5 | % { 'cmd:sitlstate' }) +
         @('cmd:formq:write', 'cmd:formq:step:2', 'cmd:formq:takeoff') + (1..8 | % { 'cmd:sitlstate' }) +
         @('cmd:formq:follow') + (1..5 | % { 'cmd:formq:pos' }) + @('cmd:formgoto') + (1..8 | % { 'cmd:formq:pos' }) +
         @('cmd:formq:land') + (1..6 | % { 'cmd:formq:pos' }) + @('cmd:formq:stop', 'cmd:sitlstate')
$a = @{ Pages = ($steps -join ','); Out = 'E:\FDE-QGC-Work\runs\formation-quick' }
if ($NoBuild) { $a.NoBuild = $true }
& 'E:\FDE-QGC-Work\tools\claude\build_stage_selftest.ps1' @a
