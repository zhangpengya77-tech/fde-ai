# FDE-QGC｜編隊改造 P1／P2 SITL 端對端驗收（3 架模擬機）
# 隊形庫 CRUD → 參數基線 → 把 13 號的 Follow 關掉（模擬「Follow 尚未開啟」）→「一次」一鍵部署 → 回讀參數
# → 起飛 → 開始編隊 → 長機北飛 40 m → 量測隊形 → 降落 → 關閉模擬機
# 安全：只操作 FDE 模擬連線（系統 ID 11～13），不碰真機；不使用 5762／8262／8263。
param([switch]$NoBuild)
$steps = @('fly', 'cmd:formation:show', 'cmd:formq:step:0', 'cmd:formq:launch:3') + (1..12 | % { 'cmd:sitlstate' }) +
         @('cmd:formlib', 'cmd:formparams', 'cmd:formfolloff') + (1..6 | % { 'cmd:sitlstate' }) +
         @('cmd:formparams', 'cmd:formdeploy') + (1..10 | % { 'cmd:sitlstate' }) +
         @('cmd:formparams', 'cmd:formtakeoff') + (1..8 | % { 'cmd:sitlstate' }) +
         @('cmd:formfollow') + (1..5 | % { 'cmd:formq:pos' }) + @('cmd:formgoto') + (1..8 | % { 'cmd:formq:pos' }) +
         @('cmd:formland') + (1..6 | % { 'cmd:formq:pos' }) + @('cmd:formq:stop', 'cmd:sitlstate')
$a = @{ Pages = ($steps -join ','); Out = 'E:\FDE-QGC-Work\runs\formation-deploy' }
if ($NoBuild) { $a.NoBuild = $true }
& 'E:\FDE-QGC-Work\tools\claude\build_stage_selftest.ps1' @a
