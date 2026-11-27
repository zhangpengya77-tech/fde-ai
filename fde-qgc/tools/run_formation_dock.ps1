# FDE-QGC｜編隊改造 P3 新面板 SITL 驗收（3 架模擬機）
# 新面板 → 啟動 3 架 → 灰按鈕原因 → 導入錯誤隊形檔（必須不寫入）→ 導入正確隊形檔 → 一鍵部署 → 回讀
# → Follow 參數對話框截圖 → 起飛 → 開始編隊 → 長機北飛 → 量測槽位誤差 → 降落 → 關閉
# 安全：只操作 FDE 模擬連線（系統 ID 11～13）；不使用 5762／8262／8263。
param([switch]$NoBuild)
$T = 'E:/FDE-QGC-Work/runs/formation-testdata'
$steps = @('fly', 'cmd:formation:show', 'cmd:formq:launch:3') + (1..12 | % { 'cmd:sitlstate' }) +
         @('cmd:formq:block', 'cmd:formparams',
           "cmd:formq:import:$T/壞隊形-相撞.tsv", 'cmd:formq:block',
           "cmd:formq:import:$T/壞隊形-數值.csv", 'cmd:formq:block', 'cmd:formparams',
           "cmd:formq:import:$T/隊形一-縱隊.csv", 'cmd:formq:block', 'cmd:formq:deploy') + (1..6 | % { 'cmd:sitlstate' }) +
         @('cmd:formparams', 'cmd:formq:block', 'cmd:formq:cfg', 'cmd:formq:cfgclose', 'cmd:formq:takeoff') + (1..8 | % { 'cmd:sitlstate' }) +
         @('cmd:formq:block', 'cmd:formq:follow') + (1..4 | % { 'cmd:formq:pos' }) + @('cmd:formgoto') + (1..8 | % { 'cmd:formq:pos' }) +
         @('cmd:formq:land') + (1..5 | % { 'cmd:formq:pos' }) + @('cmd:formq:stop', 'cmd:sitlstate')
$a = @{ Pages = ($steps -join ','); Out = 'E:\FDE-QGC-Work\runs\formation-dock' }
if ($NoBuild) { $a.NoBuild = $true }
& 'E:\FDE-QGC-Work\tools\claude\build_stage_selftest.ps1' @a
