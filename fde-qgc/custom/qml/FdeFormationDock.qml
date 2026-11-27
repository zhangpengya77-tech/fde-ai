// FDE-QGC｜編隊面板（新版，單一面板；P3）——取代舊版「①②③步驟切換」（舊版 FdeFormationQuick 保留，可用旗標切回）。
// FDE 自行實作；依公開教學影片可觀察到的「右側浮動面板、每架一張卡、隊形檔一鍵導入、Follow 參數兩分頁」操作流程重寫，
// 未使用其他地面站的程式、QML、圖示、配色或文字。
//
// 版面（由上到下）：狀態列（仿真狀態，唯讀）→ 長機＋全選 → 艦隊卡片 → 隊形庫／導入 → 一鍵部署 → 批量操作 → 下一步提示與部署進度
// 流程：（仿真中心啟動並連線，不在這裡改）→ 勾選飛機、選長機 → 選隊形（內建／隊形庫／導入／貼上）→ 一鍵部署
//       → 全體起飛（確認）→ 開始編隊（確認）→ 操作長機 → 全體懸停 → 返航／降落 → 停止編隊
//
// 安全界線：
//   - 只有 FDE 模擬連線上的飛機可勾選與接收指令（FdeSwarm 端再檢查一次）；真機卡片標「真機（不開放）」。
//   - 起飛、開始編隊、返航、降落、停止編隊、緊急停機都先跳確認視窗；不自動起飛、不自動解鎖、不上傳航點。
//   - 隊形檔有任何錯誤時列出逐行原因，一律不寫入參數。
import QtCore
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

ColumnLayout {
    id: root
    spacing: _fh * 0.35

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var  _vehicles: QGroundControl.multiVehicleManager.vehicles
    readonly property bool frameNed: FdeSwarm.followConfig.frame === "ned"
    readonly property int  leaderId: store.leaderId
    property int  _rev: 0                    // 勾選或偏移變動時遞增，觸發畫面更新
    property int  _tick: 0                   // 每秒遞增，更新槽位誤差
    property var  _progress: ({})            // 系統 ID → 最新部署進度文字
    property string _note: ""                // 導入錯誤或其他提示（紅字）

    Settings {
        id: store
        category: "FDE/FormationDock"
        property int    leaderId: 11
        property string offsetsJson: "{}"    // 每架從機 {id: [x, y, z]}（z 向上為正）
        property string excludedJson: "{}"   // 被取消勾選的系統 ID
        property real   takeoffAlt: 5
        property real   spacing: 5
        property bool   deployOnPick: false  // 選隊形／導入後立即部署（預設關：只載入預覽）
        property bool   followAfterDeploy: false
        property bool   showLegacy: false    // 舊的「啟動並連線」快捷（預設摺疊）
    }
    Timer { interval: 1000; running: true; repeat: true; onTriggered: root._tick++ }

    // ================= 資料 =================
    function allIds() {
        void _rev; void _vehicles.count
        const out = []
        for (let i = 0; i < _vehicles.count; i++) out.push(_vehicles.get(i).id)
        return out.sort((a, b) => a - b)
    }
    function simIds() { return allIds().filter(id => FdeSwarm.isSimVehicle(id)) }
    function vehicleById(id) { for (let i = 0; i < _vehicles.count; i++) { if (_vehicles.get(i).id === id) return _vehicles.get(i) }; return null }
    function excluded() { try { return JSON.parse(store.excludedJson) } catch (e) { return {} } }
    function isChecked(id) { void _rev; return FdeSwarm.isSimVehicle(id) && !excluded()[id] }
    function setChecked(id, on) { const ex = excluded(); if (on) delete ex[id]; else ex[id] = true; store.excludedJson = JSON.stringify(ex); _rev++ }
    function selectedIds() { return simIds().filter(id => isChecked(id)) }
    function followerIds() { return selectedIds().filter(id => id !== store.leaderId) }
    function selectAll() { store.excludedJson = "{}"; _rev++ }
    function offsets() { try { return JSON.parse(store.offsetsJson) } catch (e) { return {} } }
    function offsetOf(id) { void _rev; const o = offsets()[id]; return o ? o : [0, 0, 0] }
    function setOffset(id, axis, v) {
        const o = offsets(); const a = o[id] ? o[id] : [0, 0, 0]
        a[axis] = Math.round(Math.max(axis === 2 ? -50 : -100, Math.min(axis === 2 ? 50 : 100, v)) * 10) / 10
        o[id] = a; store.offsetsJson = JSON.stringify(o); _rev++
    }
    function currentRows() { return followerIds().map(id => { const a = offsetOf(id); return { id: id, x: a[0], y: a[1], z: a[2] } }) }
    function confirm(title, text, action) { mainWindow._showMessageDialogWorker(mainWindow, title, text, Dialog.Yes | Dialog.No, action) }

    // 從機離槽位的水平誤差（公尺）：槽位＝長機位置＋偏移（機頭座標系依長機航向旋轉；NED 不旋轉）
    function slotError(id) {
        void _tick
        const L = vehicleById(store.leaderId), F = vehicleById(id)
        if (!L || !F || !L.coordinate.isValid || !F.coordinate.isValid || id === store.leaderId) return -1
        const a = offsetOf(id)
        const dist = Math.hypot(a[0], a[1])
        const bearing = Math.atan2(a[1], a[0]) * 180 / Math.PI + (frameNed ? 0 : L.heading.rawValue)
        const slot = dist > 0.01 ? L.coordinate.atDistanceAndAzimuth(dist, bearing) : L.coordinate
        return slot.distanceTo(F.coordinate)
    }

    // ================= 灰按鈕原因（G9）：回傳空字串＝可以按 =================
    function blockReason(action) {
        void _rev; void _vehicles.count; void _tick
        if (simIds().length === 0) return "還沒有連線的模擬機：請到「仿真訓練中心」啟動並連線。"
        if (FdeSwarm.deploying && (action === "deploy" || action === "follow")) return "部署進行中，請等它完成。"
        const sel = selectedIds()
        if (action === "deploy" || action === "follow") {
            if (!FdeSwarm.isSimVehicle(store.leaderId)) return "請先在「長機」下拉選單選一架模擬機當長機。"
            if (sel.indexOf(store.leaderId) < 0) return "長機 " + store.leaderId + " 沒有勾選。"
            if (followerIds().length === 0) return "請至少勾選一架從機。"
        }
        if (action === "follow") {
            if (!FdeSwarm.formationActive || FdeSwarm.leaderId !== store.leaderId) return "請先按「一鍵部署」寫入隊形。"
            const grounded = followerIds().filter(id => { const v = vehicleById(id); return !v || !v.armed || !v.flying })
            if (grounded.length > 0) return "從機 " + grounded.join("、") + " 還沒起飛：請先「全體起飛」。"
        }
        if ((action === "takeoff" || action === "cmd") && sel.length === 0) return "請至少勾選一架飛機。"
        return ""
    }
    // 下一步提示
    function nextHint() {
        if (simIds().length === 0) return "① 到「仿真訓練中心」啟動模擬機並連線。"
        if (followerIds().length === 0) return "② 勾選要參與的飛機，並選一架長機。"
        if (!FdeSwarm.formationActive) return "③ 選一個隊形（或導入隊形檔），再按「一鍵部署」。"
        const flying = selectedIds().every(id => { const v = vehicleById(id); return v && v.armed && v.flying })
        if (!flying) return "④ 按「全體起飛」。"
        return "⑤ 按「開始編隊」，再用地圖「飛到這裡」操作長機。點其他隊形可重新部署。"
    }

    // ================= 隊形套用與部署 =================
    // 內建隊形或依槽位排列的 rows → 依系統 ID 由小到大填入目前勾選的從機
    function applySlotRows(rows, name) {
        const f = followerIds()
        if (f.length === 0) { _note = "請先勾選從機，再選隊形。"; return }
        const o = offsets()
        for (let i = 0; i < f.length && i < rows.length; i++) o[f[i]] = [rows[i].x, rows[i].y, rows[i].z]
        store.offsetsJson = JSON.stringify(o); _rev++
        _note = ""
        if (store.deployOnPick) deployNow()
    }
    // 隊形檔／剪貼簿文字：先依目前勾選的從機解析檢查，有錯就列出逐行原因、不寫入
    function importText(text, name) {
        const r = FdeSwarm.parseFormationText(text, followerIds())
        if (!r.ok) {
            _note = "「" + name + "」有錯誤，沒有寫入任何參數：\n" + r.errors.map(e => (e.line > 0 ? "第 " + e.line + " 行：" : "") + e.text).join("\n")
            return
        }
        const load = function() {
            const o = offsets()
            for (const row of r.rows) o[row.id] = [row.x, row.y, row.z]
            store.offsetsJson = JSON.stringify(o); _rev++
            _note = r.warnings.length > 0 ? ("已載入「" + name + "」（注意：" + r.warnings.join("；") + "）") : ""
            if (store.deployOnPick) deployNow()
        }
        if (r.frameMismatch) {
            // 座標系不同：讓使用者決定改用檔案的座標系或取消（不靜默換算數值）
            confirm("座標系不同", "「" + name + "」使用「" + (r.frame === "ned" ? "NED（X 北／Y 東）" : "機頭（X 前／Y 右）")
                    + "」，與目前設定不同。要改用檔案的座標系並載入嗎？按「否」取消導入。",
                    function() { FdeSwarm.setFollowConfig({ frame: r.frame }); load() })
            return
        }
        load()
    }
    function deployNow() {
        const why = blockReason("deploy")
        if (why !== "") { _note = why; return }
        _progress = ({})
        FdeSwarm.deployFormation(store.leaderId, followerIds(), currentRows(),
                                 { verify: true, startFollow: store.followAfterDeploy, frame: FdeSwarm.followConfig.frame })
    }
    function deployOne(id) {
        const why = blockReason("deploy")
        if (why !== "") { _note = why; return }
        const a = offsetOf(id)
        FdeSwarm.deployFormation(store.leaderId, [id], [{ id: id, x: a[0], y: a[1], z: a[2] }],
                                 { verify: true, startFollow: false, frame: FdeSwarm.followConfig.frame })
    }

    Connections {
        target: FdeSwarm
        function onDeployProgress(vehicleId, stage, ok, text) { const p = Object.assign({}, root._progress); p[vehicleId] = (ok ? "" : "⚠ ") + text; root._progress = p }
    }

    // ================= 版面 =================
    // 1. 標題列下方：Follow 參數按鈕
    RowLayout {
        spacing: _fw * 0.5
        QGCLabel { text: FdeSwarm.formationActive ? ("編隊中・長機 " + FdeSwarm.leaderId + "・轉送 " + FdeSwarm.relayCount) : "尚未編隊"; color: FdeSwarm.formationActive ? "#69db7c" : "#c8ccd0" }
        Item { Layout.fillWidth: true }
        QGCButton { objectName: "fdeFollowConfigButton"; text: "Follow 參數"; onClicked: { cfgDialog.dock = root; cfgDialog.open() } }
    }

    // 2. 仿真狀態（唯讀；啟動與連線在仿真訓練中心，這裡不改）
    RowLayout {
        spacing: _fw * 0.5
        QGCLabel {
            Layout.fillWidth: true; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd"
            text: "仿真：" + ({ running: "執行中 " + FdeSwarm.runningCount + " 架", stopped: "未執行", starting: "啟動中…", stopping: "關閉中…", error: "錯誤" }[FdeSwarm.state] || FdeSwarm.state)
                  + "｜已連線模擬機 " + root.simIds().length + " 架"
        }
        QGCButton { text: "前往仿真中心"; onClicked: mainWindow.showTool("仿真訓練中心", "qrc:/qml/FDE/Ui/FdeSimCenterPage.qml", "/qmlimages/Joystick.png") }
        QGCButton { text: store.showLegacy ? "收起快捷" : "快捷啟動…"; onClicked: store.showLegacy = !store.showLegacy }
    }
    // 舊的快捷（預設摺疊）：只原樣呼叫既有的 startSwarm／connectAll／stopSwarm，不改仿真
    RowLayout {
        visible: store.showLegacy
        spacing: _fw * 0.5
        QGCButton { text: "啟動 3 架並連線"; enabled: FdeSwarm.state !== "starting" && FdeSwarm.state !== "stopping"; onClicked: root.legacyLaunch(3) }
        QGCButton { text: "連線"; enabled: FdeSwarm.runningCount > 0; onClicked: FdeSwarm.connectAll() }
        QGCButton { text: "關閉仿真"; enabled: FdeSwarm.runningCount > 0 || FdeSwarm.state === "error"; onClicked: root.confirm("關閉仿真", "關閉全部模擬機？", function() { FdeSwarm.stopSwarm() }) }
    }
    Timer { id: connectTimer; interval: 9000; onTriggered: FdeSwarm.connectAll() }
    function legacyLaunch(n) { FdeSwarm.startSwarm(n, 24.58, 120.81, 15, 0, store.spacing, true); connectTimer.restart() }

    // 3. 長機下拉＋全選
    RowLayout {
        spacing: _fw * 0.5
        QGCLabel { text: "長機" }
        QGCComboBox {
            objectName: "fdeLeaderCombo"
            Layout.preferredWidth: _fw * 12
            model: root.simIds().map(id => String(id))
            currentIndex: root.simIds().indexOf(store.leaderId)
            onActivated: (i) => { store.leaderId = root.simIds()[i]; root._rev++ }
        }
        QGCButton { text: "全選"; onClicked: root.selectAll() }
        QGCLabel { text: "已勾選 " + root.selectedIds().length + " 架（從機 " + root.followerIds().length + "）"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
    }

    // 4. 艦隊卡片
    Repeater {
        model: root.allIds()
        delegate: FdeFleetCard {
            required property int modelData
            Layout.fillWidth: true
            vehicleId: modelData
            vehicle: { void root._vehicles.count; return root.vehicleById(modelData) }
            isSim: FdeSwarm.isSimVehicle(modelData)
            isLeader: modelData === store.leaderId
            checked: root.isChecked(modelData)
            frameNed: root.frameNed
            offset: root.offsetOf(modelData)
            slotError: root.slotError(modelData)
            editable: !FdeSwarm.deploying
            onToggled: (on) => root.setChecked(modelData, on)
            onOffsetCommitted: (axis, v) => root.setOffset(modelData, axis, v)
            onLeaderRequested: { store.leaderId = modelData; root.setChecked(modelData, true) }
            onFocusRequested: { const v = root.vehicleById(modelData); if (v) QGroundControl.multiVehicleManager.activeVehicle = v }
        }
    }

    // 5. 隊形庫與導入
    RowLayout {
        spacing: _fw * 0.5
        QGCLabel { text: "隊形"; font.bold: true }
        QGCLabel { text: "間距"; color: "#adb5bd" }
        QGCTextField { Layout.preferredWidth: _fw * 6; text: String(store.spacing); onEditingFinished: { const v = Number(text); if (isFinite(v)) store.spacing = Math.max(2, Math.min(50, v)) } }
        QGCLabel { text: "m（內建隊形用）"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
    }
    FdeFormationLibrary {
        id: library
        followerCount: root.followerIds().length
        formSpacing: store.spacing
        frameNed: root.frameNed
        leaderId: store.leaderId
        currentRows: { void root._rev; return root.currentRows() }
        locked: FdeSwarm.deploying
        onRowsPicked: (rows, name) => root.applySlotRows(rows, name)
        onTextImported: (text, name) => root.importText(text, name)
    }

    // 6. 一鍵部署
    RowLayout {
        spacing: _fw * 0.5
        QGCButton {
            objectName: "fdeDeployButton"
            text: FdeSwarm.deploying ? "部署中…" : "一鍵部署"
            enabled: root.blockReason("deploy") === ""
            onClicked: root.deployNow()
        }
        QGCCheckBox { text: "選隊形／導入後立即部署"; checked: store.deployOnPick; onClicked: store.deployOnPick = checked }
        QGCCheckBox { text: "部署後已起飛的從機直接開始編隊"; checked: store.followAfterDeploy; onClicked: store.followAfterDeploy = checked }
    }

    // 7. 批量操作（都先確認）
    RowLayout {
        spacing: _fw * 0.4
        QGCLabel { text: "起飛高度"; color: "#adb5bd" }
        QGCTextField { Layout.preferredWidth: _fw * 5; text: String(store.takeoffAlt); onEditingFinished: { const v = Number(text); if (isFinite(v)) store.takeoffAlt = Math.max(2, Math.min(50, v)) } }
        QGCButton {
            text: "全體起飛"; enabled: root.blockReason("takeoff") === ""
            onClicked: root.confirm("全體起飛（模擬機）", "對 " + root.selectedIds().length + " 架模擬機依序：Guided → 解鎖 → 起飛到 " + store.takeoffAlt + " m。確定？",
                                    function() { FdeSwarm.takeoffAll(root.selectedIds(), store.takeoffAlt) })
        }
        QGCButton {
            text: "開始編隊"; enabled: root.blockReason("follow") === ""
            onClicked: root.confirm("開始編隊", "從機 " + root.followerIds().join("、") + " 切換 Follow 模式，飛到隊形位置並跟隨長機 " + store.leaderId + "。確定？",
                                    function() { FdeSwarm.startFollow(root.followerIds()) })
        }
        QGCButton { text: "全體懸停"; enabled: root.blockReason("cmd") === ""; onClicked: FdeSwarm.commandAll(root.selectedIds(), "guided") }
    }
    RowLayout {
        spacing: _fw * 0.4
        QGCButton { text: "全體返航"; enabled: root.blockReason("cmd") === ""; onClicked: root.confirm("全體返航", "全部切 RTL 返航？", function() { FdeSwarm.commandAll(root.selectedIds(), "rtl") }) }
        QGCButton { text: "全體降落"; enabled: root.blockReason("cmd") === ""; onClicked: root.confirm("全體降落", "全部原地降落？", function() { FdeSwarm.commandAll(root.selectedIds(), "land") }) }
        QGCButton {
            text: "停止編隊"; enabled: FdeSwarm.formationActive
            onClicked: root.confirm("停止編隊", "停止轉送長機位置。從機會因收不到長機位置而跟隨逾時，建議先「全體懸停」。確定停止？", function() { FdeSwarm.stopFormation() })
        }
        Rectangle {
            implicitWidth: killText.implicitWidth + _fw * 2; implicitHeight: _fh * 1.8; radius: 4
            color: root.blockReason("cmd") === "" ? (killMa.pressed ? "#8f1d1d" : "#c92a2a") : "#3a2a2a"
            QGCLabel { id: killText; anchors.centerIn: parent; text: "緊急停機"; color: "white"; font.bold: true }
            MouseArea {
                id: killMa; anchors.fill: parent; enabled: root.blockReason("cmd") === ""
                onClicked: root.confirm("緊急停機", "強制上鎖：螺旋槳立即停止，空中的模擬機會直接墜落。只在失控時使用。確定？",
                                        function() { FdeSwarm.commandAll(root.selectedIds(), "kill") })
            }
        }
    }

    // 8. 提示、灰按鈕原因、部署進度
    QGCLabel {
        Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#ffe066"
        text: "▶ " + root.nextHint() + (root.blockReason("deploy") !== "" && root.simIds().length > 0 ? "（一鍵部署：" + root.blockReason("deploy") + "）" : "")
    }
    QGCLabel { visible: root._note !== ""; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#ff8787"; text: root._note }
    QGCLabel { visible: FdeSwarm.formationMessage !== ""; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize; text: FdeSwarm.formationMessage }
    Repeater {
        model: Object.keys(root._progress)
        delegate: QGCLabel { required property string modelData; font.pointSize: ScreenTools.smallFontPointSize; color: "#c8ccd0"; text: "從機 " + modelData + "：" + root._progress[modelData] }
    }

    FdeFollowConfigDialog { id: cfgDialog }

    // ================= 自我測試（只在 FDE_QGC_SELFTEST 時收到）=================
    // 沿用舊版 formq:* 指令（launch／connect／preset／write／takeoff／follow／land／stop／pos），並新增：
    //   formq:deploy、formq:import:<檔案路徑>、formq:switch:<內建鍵或隊形庫名稱>、formq:cfg、formq:block
    Connections {
        target: FdeSelfTest
        function onCommandIssued(command) {
            const p = command.split(":")
            if (p[0] !== "formq") { return }
            const arg = p.slice(2).join(":")
            if (p[1] === "step") { /* 新面板沒有步驟切換，保留指令相容 */ }
            else if (p[1] === "preset") { root.applySlotRows(library.builtinRows(arg), arg) }
            else if (p[1] === "write" || p[1] === "deploy") { root.deployNow() }
            else if (p[1] === "import") { const r = FdeSwarm.readFormationFile(arg); if (r.ok) root.importText(r.text, r.name); else root._note = r.error }
            else if (p[1] === "switch") {
                const keys = library.builtins.map(b => b.k)
                if (keys.indexOf(arg) >= 0) { root.applySlotRows(library.builtinRows(arg), arg) }
                else { const r = FdeSwarm.loadFormation(arg); if (r.ok) root.importText(r.text, arg); else root._note = "找不到隊形 " + arg }
                root.deployNow()
            }
            else if (p[1] === "follow") { FdeSwarm.startFollow(root.followerIds()) }
            else if (p[1] === "takeoff") { FdeSwarm.takeoffAll(root.selectedIds(), store.takeoffAlt) }
            else if (p[1] === "launch") { root.legacyLaunch(Number(arg)) }
            else if (p[1] === "connect") { FdeSwarm.connectAll() }
            else if (p[1] === "land") { FdeSwarm.commandAll(root.selectedIds(), "land") }
            else if (p[1] === "stop") { FdeSwarm.stopSwarm() }
            else if (p[1] === "cfg") { cfgDialog.dock = root; cfgDialog.open() }
            else if (p[1] === "cfgclose") { cfgDialog.close() }
            else if (p[1] === "pos") {
                // 每架相對長機的位置（以長機機頭為準：前、右、上）與槽位誤差
                const L = root.vehicleById(store.leaderId)
                const out = []
                for (const id of root.selectedIds()) {
                    const v = root.vehicleById(id); if (!v || !L) continue
                    const d = L.coordinate.distanceTo(v.coordinate), az = (L.coordinate.azimuthTo(v.coordinate) - L.heading.rawValue) * Math.PI / 180
                    const e = root.slotError(id)
                    out.push(id + ":" + v.flightMode + ":前" + (d * Math.cos(az)).toFixed(1) + "/右" + (d * Math.sin(az)).toFixed(1)
                             + "/上" + (v.altitudeRelative.rawValue - L.altitudeRelative.rawValue).toFixed(1) + (e >= 0 ? "/誤差" + e.toFixed(1) : ""))
                }
                FdeSelfTest.log("formq pos " + out.join(" "))
                return
            }
            FdeSelfTest.log("formq " + command + " sims=" + JSON.stringify(root.simIds()) + " leader=" + store.leaderId
                            + " offsets=" + store.offsetsJson + " block(deploy)=" + root.blockReason("deploy")
                            + " block(follow)=" + root.blockReason("follow") + " note=" + root._note.replace(/\n/g, " | ")
                            + " msg=" + FdeSwarm.formationMessage)
        }
    }
}
