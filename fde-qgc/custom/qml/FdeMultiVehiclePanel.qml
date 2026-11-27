// FDE-QGC｜多機面板（2026-11-27；FDE 自行實作）
// 操作流程與排版參照：使用者 YouTube 教學系列 1～5、超維空間 CSDN 公開文件（只參照「按鈕順序、欄位、流程」；
// clean-room 重寫，不使用對方的程式、圖示、素材，不反編譯）。
//
// 由上而下：
//   第 1 排（全體）：解鎖／暫停／開始任務／緊急停機／全部返航
//   第 2 排（任務）：讀取任務文件／上傳所有任務（任務方向、任務間距）
//   第 3 排：編隊設置（Follow 參數對話框）／一鍵起飛／一鍵降落／起飛高度
//   第 4 排：模式下拉＋設為選定模式／切換 Follow／讀取文件（id,x,y,z 隊形檔，空中直接變換隊形）
//   第 5 排：編隊台數／一鍵開啟編隊／一鍵關閉編隊／全選／全不選
//   每架一張卡片：模式、狀態、解鎖／暫停／返航；從機多一列「跟隨 N 號設備 X Y Z 保存」
//   最下方：訊息清單（每個動作的結果）
//
// 規則（使用者 2026-11-27）：只改面板。模擬仿真、連線、單機／多機編隊既有功能、八字考核都不動；
//   這個面板只「呼叫」既有函式（takeoffAll／startFollow／commandAll／deployFormation…）
//   與新增的面板函式（FdeSwarmPanel.cc：panelFollowEnable／panelSetParam／panelArm／panelSetMode／panelStartMission）。
// 安全：只對 FDE 模擬機送指令（後端再檢查一次）；真機卡片灰色不可勾選；解鎖、起飛、返航、降落、緊急停機、
//   關閉編隊、空中變換隊形都先跳確認。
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
    spacing: _fh * 0.25

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var  _vehicles: QGroundControl.multiVehicleManager.vehicles
    property int _rev: 0          // 勾選或偏移變動時遞增，觸發畫面更新

    // ---- 面板自己的設定（與舊面板分開存，互不影響） ----
    Settings {
        id: store
        category: "FDE/MultiPanel"
        property int    leaderId: 11
        property string offsetsJson: "{}"   // {id: [x, y, z]}，z 向上為正
        property string excludedJson: "{}"  // 取消勾選的系統 ID
        property real   takeoffAlt: 5       // 一鍵起飛高度（公尺）
        property string missionDir: "h"     // 多機任務方向：h 橫向（往右排開）、v 縱向（往後排開）
        property real   missionGap: 5       // 多機任務間距（公尺）
    }

    // ---- 資料 ----
    function allIds() {
        const out = []
        for (let i = 0; i < _vehicles.count; i++) out.push(_vehicles.get(i).id)
        return out.sort((a, b) => a - b)
    }
    function simIds() { return allIds().filter(id => FdeSwarm.isSimVehicle(id)) }
    function vehicleById(id) { for (let i = 0; i < _vehicles.count; i++) { if (_vehicles.get(i).id === id) return _vehicles.get(i) }; return null }
    function excluded() { try { return JSON.parse(store.excludedJson) } catch (e) { return {} } }
    function isChecked(id) { void _rev; return FdeSwarm.isSimVehicle(id) && !excluded()[id] }
    function setChecked(id, on) { const ex = excluded(); if (on) delete ex[id]; else ex[id] = true; store.excludedJson = JSON.stringify(ex); _rev++ }
    function setAll(on) { const ex = {}; if (!on) simIds().forEach(id => ex[id] = true); store.excludedJson = JSON.stringify(ex); _rev++ }
    function selectedIds() { void _rev; return simIds().filter(id => isChecked(id)) }
    function leader() {
        // 長機必須是模擬機；記住的長機不在線時，改用編號最小的模擬機
        const sims = simIds()
        return sims.indexOf(store.leaderId) >= 0 ? store.leaderId : (sims.length > 0 ? sims[0] : store.leaderId)
    }
    function followerIds() { const L = leader(); return selectedIds().filter(id => id !== L) }
    function setLeader(id) { store.leaderId = id; _rev++; log("長機改為 " + id + " 號") }
    function takeoffAlt() { return store.takeoffAlt }
    function setTakeoffAlt(v) {
        if (isFinite(v) && v >= 2 && v <= 50) { store.takeoffAlt = v; log("一鍵起飛高度設為 " + v + " m") }
        else log("起飛高度必須是 2～50 m")
    }
    function offsets() { try { return JSON.parse(store.offsetsJson) } catch (e) { return {} } }
    function offsetOf(id) { void _rev; const o = offsets()[id]; return o ? o : [0, 0, 0] }
    function setOffsets(map) { const o = offsets(); for (const k in map) o[k] = map[k]; store.offsetsJson = JSON.stringify(o); _rev++ }
    function confirm(title, text, action) { mainWindow._showMessageDialogWorker(mainWindow, title, text, Dialog.Yes | Dialog.No, action) }
    function anyFlying(ids) { return ids.some(id => { const v = vehicleById(id); return v && v.flying }) }

    // ---- 訊息清單 ----
    ListModel { id: logModel }
    function log(line) {
        const t = new Date()
        const hh = ("0" + t.getHours()).slice(-2), mm = ("0" + t.getMinutes()).slice(-2), ss = ("0" + t.getSeconds()).slice(-2)
        logModel.insert(0, { line: hh + ":" + mm + ":" + ss + "  " + line })
        while (logModel.count > 60) logModel.remove(logModel.count - 1)
        if (FdeSelfTest.pages.length > 0) FdeSelfTest.log("mvp log " + line)
    }
    function needSelection() { if (selectedIds().length === 0) { log("請先勾選至少一架模擬機"); return true } return false }

    Connections {
        target: FdeSwarm
        function onPanelLog(line) { root.log(line) }
        function onDeployProgress(vehicleId, stage, ok, text) { if (!ok) root.log(vehicleId + " 號：" + text) }
        function onDeployFinished(succeeded, failed, summary) { root.log(summary) }
        function onFormationMessageChanged() { if (FdeSwarm.formationMessage !== "") root.log(FdeSwarm.formationMessage) }
    }

    // ---- 寫偏移（沿用既有的一鍵部署：寫入 FOLL_* 後回讀驗證；不起飛、不切模式） ----
    function deployRows(rows, followAfter) {
        if (rows.length === 0) { log("沒有要寫入的從機"); return }
        FdeSwarm.deployFormation(leader(), rows.map(r => r.id), rows,
                                 { verify: true, startFollow: followAfter, frame: FdeSwarm.followConfig.frame })
    }
    function saveOne(id) {
        const a = offsetOf(id)
        log(id + " 號 Follow 跟隨偏移量寫入中（X=" + a[0] + ", Y=" + a[1] + ", Z=" + a[2] + "）")
        deployRows([{ id: id, x: a[0], y: a[1], z: a[2] }], false)
    }

    // ---- 隊形檔 id,x,y,z → FDE 隊形檔（sysid,role,x,y,z），再交給既有的檢查器 ----
    // 對應方式：檔案裡的 id 若全部是目前勾選的飛機，就照 id 對應；
    //          否則依「長機在前、其餘由小到大」的順序，把檔案 id 由小到大依序對應（例如檔案 1～3 → 模擬機 11～13）。
    function convertIdCsv(text) {
        const lines = text.replace(/^﻿/, "").split(/\r?\n/)
        const split = s => s.split(/[,\t;，]/).map(c => c.trim())
        let header = -1
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim()
            if (t === "" || t.startsWith("#")) continue
            const c = split(t).map(x => x.toLowerCase())
            if (c.length === 4 && c[0] === "id" && c[1] === "x" && c[2] === "y" && c[3] === "z") header = i
            break
        }
        if (header < 0) return { converted: false, text: text }
        const rows = []
        for (let i = header + 1; i < lines.length; i++) {
            const t = lines[i].trim()
            if (t === "" || t.startsWith("#")) continue
            const c = split(t)
            rows.push({ line: i + 1, id: Number(c[0]), cells: c })
        }
        const L = leader()
        const target = [L].concat(selectedIds().filter(id => id !== L))
        const fileIds = rows.map(r => r.id).filter(n => isFinite(n)).sort((a, b) => a - b)
        const direct = fileIds.length > 0 && fileIds.every(n => target.indexOf(n) >= 0)
        const map = {}
        if (direct) fileIds.forEach(n => map[n] = n)
        else fileIds.forEach((n, i) => { if (i < target.length) map[n] = target[i] })
        // 逐行轉換、行數不變：檢查器回報的「第 N 行」就是原檔的第 N 行
        const out = lines.slice()
        out[header] = "sysid,role,x,y,z"
        let skipped = 0
        for (const r of rows) {
            if (!isFinite(r.id)) { out[r.line - 1] = "?,follower," + r.cells.slice(1).join(","); continue }  // 編號不是數字：交給檢查器報錯
            const id = map[r.id]
            if (id === undefined) { out[r.line - 1] = "# 略過：" + lines[r.line - 1]; skipped++; continue }      // 檔案比勾選的飛機多
            out[r.line - 1] = id + "," + (id === L ? "leader" : "follower") + "," + r.cells.slice(1).join(",")
        }
        let note = direct ? "" : ("檔案編號 " + fileIds.slice(0, target.length).join("、") + " 依序對應到飛機 "
                                  + fileIds.slice(0, target.length).map(n => map[n]).join("、"))
        if (skipped > 0) note += (note ? "；" : "") + "檔案有 " + fileIds.length + " 架、勾選 " + target.length + " 架，多出的 " + skipped + " 列略過"
        return { converted: true, text: out.join("\n"), note: note }
    }
    function applyFormationText(text, name, force) {
        const conv = convertIdCsv(text)
        const r = FdeSwarm.parseFormationText(conv.text, followerIds())
        if (conv.note) log(conv.note)
        if (!r.ok) {
            log("「" + name + "」有錯誤，沒有寫入任何參數：" + r.errors.map(e => (e.line > 0 ? "第 " + e.line + " 行：" : "") + e.text).join("｜"))
            return
        }
        r.warnings.forEach(w => log("提示：" + w))
        const map = {}
        r.rows.forEach(row => map[row.id] = [row.x, row.y, row.z])
        const doIt = function() {
            setOffsets(map)
            log("讀取隊形「" + name + "」：寫入 " + r.rows.length + " 架從機偏移")
            deployRows(r.rows.map(row => ({ id: row.id, x: row.x, y: row.y, z: row.z })), false)
        }
        // 從機已在空中跟隨時，寫入後會直接在空中變換隊形 → 先確認
        // force 只給自我測試用（無人操作時不能按確認）
        if (!force && anyFlying(r.rows.map(row => row.id))) confirm("變換隊形", "從機已在空中，寫入「" + name + "」後會直接在空中變換隊形。確定？", doIt)
        else doIt()
    }

    // ---- 切換 Follow：尚未部署（或長機變了）就先寫一次偏移再切；已部署就直接切 ----
    function switchFollow() {
        const f = followerIds()
        if (f.length === 0) { log("沒有勾選從機"); return }
        if (!FdeSwarm.formationActive || FdeSwarm.leaderId !== leader()) {
            log("先寫入偏移再切換 Follow（長機 " + leader() + "）")
            deployRows(f.map(id => { const a = offsetOf(id); return { id: id, x: a[0], y: a[1], z: a[2] } }), true)
        } else {
            FdeSwarm.startFollow(f)
        }
    }

    // ---- 小元件 ----
    component Btn: QGCButton {
        Layout.fillWidth: true
        Layout.preferredWidth: _fw * 9
        font.pointSize: ScreenTools.smallFontPointSize
    }

    // ===================== 第 1 排：全體 =====================
    GridLayout {
        Layout.fillWidth: true
        columns: 5; columnSpacing: _fw * 0.3; rowSpacing: _fh * 0.2
        Btn { text: "解鎖"; onClicked: if (!needSelection()) confirm("解鎖", "解鎖勾選的 " + selectedIds().length + " 架模擬機？", function() { FdeSwarm.panelArm(selectedIds(), true) }) }
        Btn { text: "暫停"; onClicked: if (!needSelection()) FdeSwarm.commandAll(selectedIds(), "guided") }
        Btn { text: "開始任務"; onClicked: if (!needSelection()) confirm("開始任務", "勾選的模擬機開始執行飛控上的航點任務？", function() { FdeSwarm.panelStartMission(selectedIds()) }) }
        Btn {
            text: "緊急停機"
            background: Rectangle { color: parent.pressed ? "#8b1e22" : "#c92a2a"; radius: 4 }
            onClicked: if (!needSelection()) confirm("緊急停機", "強制上鎖！空中會直接停槳墜落（僅模擬機）。確定？", function() { FdeSwarm.commandAll(selectedIds(), "kill") })
        }
        Btn { text: "全部返航"; onClicked: if (!needSelection()) confirm("全部返航", "勾選的模擬機全部返航（RTL）？", function() { FdeSwarm.commandAll(selectedIds(), "rtl") }) }
    }

    // ===================== 第 2 排：多機任務 =====================
    RowLayout {
        Layout.fillWidth: true
        spacing: _fw * 0.3
        Btn { text: "讀取任務文件"; onClicked: planDialog.open() }
        Btn {
            text: "上傳所有任務"
            enabled: root._planUrl !== ""
            onClicked: if (!needSelection()) confirm("上傳所有任務", "把「" + root._planName + "」依" + (store.missionDir === "h" ? "橫向" : "縱向") + "間距 " + store.missionGap
                                                   + " m 分給勾選的 " + selectedIds().length + " 架模擬機並上傳？", function() {
                FdeSwarm.panelUploadPlan(selectedIds(), root._planUrl, store.missionDir, store.missionGap) })
        }
        QGCComboBox {
            model: ["橫向", "縱向"]; currentIndex: store.missionDir === "h" ? 0 : 1
            Layout.preferredWidth: _fw * 8; font.pointSize: ScreenTools.smallFontPointSize
            onActivated: (i) => store.missionDir = i === 0 ? "h" : "v"
        }
        QGCTextField {
            Layout.preferredWidth: _fw * 5; text: String(store.missionGap); horizontalAlignment: Text.AlignHCenter
            onEditingFinished: { const v = Number(text); if (isFinite(v) && v >= 1 && v <= 50) store.missionGap = v; else text = String(store.missionGap) }
        }
        QGCLabel { text: "m"; font.pointSize: ScreenTools.smallFontPointSize }
    }
    property string _planUrl: ""
    property string _planName: ""
    QGCLabel {
        visible: root._planName !== ""; Layout.fillWidth: true; elide: Text.ElideMiddle
        text: "任務文件：" + root._planName; color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize
    }

    // ===================== 第 3 排：編隊設置／起飛／降落 =====================
    RowLayout {
        Layout.fillWidth: true
        spacing: _fw * 0.3
        Btn { objectName: "mvpFollowParamButton"; text: "編隊設置"; onClicked: paramDialog.open() }
        Btn {
            text: "一鍵起飛"
            onClicked: if (!needSelection()) confirm("一鍵起飛", "勾選的 " + selectedIds().length + " 架模擬機解鎖並起飛到 " + store.takeoffAlt + " m？",
                                                     function() { FdeSwarm.takeoffAll(selectedIds(), store.takeoffAlt) })
        }
        Btn { text: "一鍵降落"; onClicked: if (!needSelection()) confirm("一鍵降落", "勾選的模擬機全部原地降落？", function() { FdeSwarm.commandAll(selectedIds(), "land") }) }
        QGCLabel { text: "起飛"; font.pointSize: ScreenTools.smallFontPointSize }
        QGCTextField {
            Layout.preferredWidth: _fw * 5; text: String(store.takeoffAlt); horizontalAlignment: Text.AlignHCenter
            onEditingFinished: { const v = Number(text); if (isFinite(v) && v >= 2 && v <= 50) store.takeoffAlt = v; else text = String(store.takeoffAlt) }
        }
        QGCLabel { text: "m"; font.pointSize: ScreenTools.smallFontPointSize }
    }

    // ===================== 第 4 排：模式／切換 Follow／讀取文件 =====================
    RowLayout {
        Layout.fillWidth: true
        spacing: _fw * 0.3
        QGCComboBox {
            id: modeCombo
            Layout.preferredWidth: _fw * 11
            font.pointSize: ScreenTools.smallFontPointSize
            model: { void root._rev; const s = root.selectedIds(); return s.length > 0 ? FdeSwarm.panelFlightModes(s[0]) : [] }
        }
        Btn { text: "設為選定模式"; enabled: modeCombo.currentText !== ""; onClicked: if (!needSelection()) FdeSwarm.panelSetMode(selectedIds(), modeCombo.currentText) }
        Btn {
            text: "切換Follow"
            onClicked: confirm("切換 Follow", "從機 " + followerIds().join("、") + " 切到 Follow，跟隨長機 " + leader() + "（已在空中的才會切換）？", function() { root.switchFollow() })
        }
        Btn { objectName: "mvpReadFormationButton"; text: "讀取文件"; onClicked: formationDialog.open() }
    }

    // ===================== 第 5 排：編隊台數／開關編隊 =====================
    RowLayout {
        Layout.fillWidth: true
        spacing: _fw * 0.3
        QGCLabel { text: { void root._rev; return "編隊台數：" + root.selectedIds().length + "/" + root.simIds().length } font.pointSize: ScreenTools.smallFontPointSize }
        Btn { text: "一鍵開啟編隊"; onClicked: if (!needSelection()) FdeSwarm.panelFollowEnable(selectedIds(), true) }
        Btn { text: "一鍵關閉編隊"; onClicked: if (!needSelection()) confirm("關閉編隊", "勾選的模擬機寫入 FOLL_ENABLE=0？正在跟隨的從機會停止跟隨。", function() { FdeSwarm.panelFollowEnable(selectedIds(), false) }) }
        Btn { text: "全選"; onClicked: root.setAll(true) }
        Btn { text: "全不選"; onClicked: root.setAll(false) }
    }

    // ===================== 每架一張卡片 =====================
    Repeater {
        model: { void root._rev; void root._vehicles.count; return root.allIds() }
        delegate: Rectangle {
            id: card
            required property int modelData
            readonly property var  veh: root.vehicleById(modelData)
            readonly property bool sim: FdeSwarm.isSimVehicle(modelData)
            readonly property bool isLeader: sim && modelData === root.leader()
            readonly property var  bat: veh && veh.batteries.count > 0 ? veh.batteries.get(0) : null
            readonly property var  off: root.offsetOf(modelData)
            Layout.fillWidth: true
            implicitHeight: cc.implicitHeight + _fh * 0.5
            radius: 5
            color: sim ? "#2a3550" : "#2d2a26"
            border.color: isLeader ? "#e8b54a" : "#3d4a6a"

            ColumnLayout {
                id: cc
                anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                anchors.margins: _fh * 0.25
                spacing: _fh * 0.15

                RowLayout {
                    spacing: _fw * 0.5
                    QGCLabel { text: card.modelData; font.bold: true }
                    QGCLabel { text: card.veh ? card.veh.flightMode : "未連線"; font.bold: true; font.pointSize: ScreenTools.mediumFontPointSize }
                    QGCLabel {
                        text: !card.sim ? "真機（不開放）" : (card.isLeader ? "長機" : "從機")
                        color: !card.sim ? "#ffa94d" : (card.isLeader ? "#e8b54a" : "#9ec5fe"); font.pointSize: ScreenTools.smallFontPointSize
                    }
                    Item { Layout.fillWidth: true }
                    QGCCheckBox {
                        objectName: "mvpCheck" + card.modelData
                        enabled: card.sim
                        checked: card.sim && root.isChecked(card.modelData)
                        onClicked: root.setChecked(card.modelData, checked)
                    }
                }
                RowLayout {
                    spacing: _fw * 0.8
                    QGCLabel {
                        font.pointSize: ScreenTools.smallFontPointSize; color: "#c8ccd0"
                        text: (card.veh && card.veh.armed ? "已解鎖" : "未解鎖")
                              + "　高度 " + (card.veh ? card.veh.altitudeRelative.rawValue.toFixed(1) : "—") + " m"
                              + "　速度 " + (card.veh ? card.veh.groundSpeed.rawValue.toFixed(1) : "—") + " m/s"
                              + "　電量 " + (card.bat && isFinite(card.bat.percentRemaining.rawValue) ? card.bat.percentRemaining.rawValue.toFixed(0) : "—") + "%"
                              + "　" + (card.veh && !card.veh.vehicleLinkManager.communicationLost ? "已連接" : "斷線")
                    }
                }
                RowLayout {
                    visible: card.sim
                    spacing: _fw * 0.3
                    Btn {
                        text: card.veh && card.veh.armed ? "上鎖" : "解鎖"
                        onClicked: {
                            const arm = !(card.veh && card.veh.armed)
                            root.confirm(arm ? "解鎖" : "上鎖", (arm ? "解鎖 " : "上鎖 ") + card.modelData + " 號？", function() { FdeSwarm.panelArm([card.modelData], arm) })
                        }
                    }
                    Btn { text: "暫停"; onClicked: FdeSwarm.commandAll([card.modelData], "guided") }
                    Btn { text: "返航"; onClicked: root.confirm("返航", card.modelData + " 號返航（RTL）？", function() { FdeSwarm.commandAll([card.modelData], "rtl") }) }
                    Btn { visible: !card.isLeader; text: "設為長機"; onClicked: { store.leaderId = card.modelData; root._rev++; root.log("長機改為 " + card.modelData + " 號（記得在「編隊設置」把 FOLL_SYSID 設成 " + card.modelData + "）") } }
                }
                // 從機：跟隨 N 號設備 X Y Z 保存
                RowLayout {
                    visible: card.sim && !card.isLeader
                    spacing: _fw * 0.3
                    QGCLabel { text: "跟隨" + root.leader() + "號設備"; font.pointSize: ScreenTools.smallFontPointSize }
                    Repeater {
                        model: ["X", "Y", "Z"]
                        delegate: RowLayout {
                            required property string modelData
                            required property int index
                            spacing: 1
                            QGCLabel { text: modelData; font.pointSize: ScreenTools.smallFontPointSize }
                            QGCTextField {
                                objectName: "mvpOff" + card.modelData + modelData
                                Layout.preferredWidth: _fw * 5.5; horizontalAlignment: Text.AlignHCenter
                                text: String(card.off[index])
                                onEditingFinished: {
                                    const v = Number(text)
                                    if (!isFinite(v)) { text = String(card.off[index]); return }
                                    const a = card.off.slice(); a[index] = v
                                    const m = {}; m[card.modelData] = a; root.setOffsets(m)
                                }
                            }
                        }
                    }
                    Btn { text: "保存"; Layout.preferredWidth: _fw * 6; onClicked: root.saveOne(card.modelData) }
                }
            }
        }
    }

    // ===================== 訊息清單 =====================
    RowLayout {
        Layout.fillWidth: true
        QGCLabel { text: "訊息（" + logModel.count + "）"; font.bold: true; font.pointSize: ScreenTools.smallFontPointSize }
        Item { Layout.fillWidth: true }
        QGCButton { text: "清除"; font.pointSize: ScreenTools.smallFontPointSize; onClicked: logModel.clear() }
    }
    Rectangle {
        Layout.fillWidth: true
        Layout.preferredHeight: _fh * 6
        color: "#15181b"; radius: 4
        ListView {
            anchors.fill: parent; anchors.margins: 4
            clip: true
            model: logModel
            delegate: QGCLabel { width: ListView.view.width; wrapMode: Text.WordWrap; text: line; color: "#c8ccd0"; font.pointSize: ScreenTools.smallFontPointSize }
        }
    }

    // ===================== 對話框 =====================
    FdeFollowParamDialog { id: paramDialog; panel: root }

    FileDialog {
        id: formationDialog
        title: "讀取隊形文件（id,x,y,z）"
        nameFilters: ["隊形檔 (*.csv *.txt *.tsv)"]
        onAccepted: {
            const r = FdeSwarm.readFormationFile(selectedFile.toString())
            if (r.ok) root.applyFormationText(r.text, r.name)
            else root.log("無法讀取：" + r.error)
        }
    }
    FileDialog {
        id: planDialog
        title: "讀取任務文件（.plan）"
        nameFilters: ["任務文件 (*.plan)"]
        onAccepted: { root._planUrl = selectedFile.toString(); root._planName = decodeURIComponent(root._planUrl.split("/").pop()); root.log("已選任務文件：" + root._planName) }
    }

    // ===================== 自我測試指令（一般使用不會收到） =====================
    //   mvp:enable／mvp:disable、mvp:param:<名稱>:<數值>、mvp:takeoff、mvp:follow、mvp:file:<路徑>、
    //   mvp:save:<id>:<x>:<y>:<z>、mvp:mode:<模式>、mvp:land、mvp:plan:<路徑>、mvp:upload、mvp:start、mvp:arm、mvp:state
    Connections {
        target: FdeSelfTest
        enabled: FdeSelfTest.pages.length > 0
        function onCommandIssued(command) {
            const p = command.split(":")
            if (p[0] !== "mvp") return
            const rest = p.slice(2).join(":")
            if (p[1] === "enable") FdeSwarm.panelFollowEnable(root.selectedIds(), true)
            else if (p[1] === "disable") FdeSwarm.panelFollowEnable(root.selectedIds(), false)
            else if (p[1] === "param") FdeSwarm.panelSetParam(root.selectedIds(), p[2], Number(p[3]))
            else if (p[1] === "takeoff") FdeSwarm.takeoffAll(root.selectedIds(), store.takeoffAlt)
            else if (p[1] === "follow") root.switchFollow()
            else if (p[1] === "file") { const r = FdeSwarm.readFormationFile(rest); if (r.ok) root.applyFormationText(r.text, r.name, true); else root.log("無法讀取：" + r.error) }
            else if (p[1] === "pos") {
                // 量測：每架相對長機的北／東距離（公尺），用來確認隊形是否到位
                const Lv = root.vehicleById(root.leader())
                const out = root.selectedIds().map(id => {
                    const v = root.vehicleById(id)
                    if (!v || !Lv) return id + ":?"
                    const d = Lv.coordinate.distanceTo(v.coordinate), az = Lv.coordinate.azimuthTo(v.coordinate) * Math.PI / 180
                    return id + ":" + v.flightMode + ":北" + (d * Math.cos(az)).toFixed(1) + "/東" + (d * Math.sin(az)).toFixed(1)
                           + "/高" + v.altitudeRelative.rawValue.toFixed(1)
                           + "@" + v.coordinate.latitude.toFixed(6) + "," + v.coordinate.longitude.toFixed(6)
                })
                FdeSelfTest.log("mvp pos " + out.join(" "))
            }
            else if (p[1] === "save") { const m = {}; m[Number(p[2])] = [Number(p[3]), Number(p[4]), Number(p[5])]; root.setOffsets(m); root.saveOne(Number(p[2])) }
            else if (p[1] === "mode") FdeSwarm.panelSetMode(root.selectedIds(), rest)
            else if (p[1] === "land") FdeSwarm.commandAll(root.selectedIds(), "land")
            else if (p[1] === "arm") FdeSwarm.panelArm(root.selectedIds(), true)
            else if (p[1] === "plan") { root._planUrl = rest; root._planName = rest.split("/").pop() }
            else if (p[1] === "upload") FdeSwarm.panelUploadPlan(root.selectedIds(), root._planUrl, store.missionDir, store.missionGap)
            else if (p[1] === "start") FdeSwarm.panelStartMission(root.selectedIds())
            else if (p[1] === "dialog") paramDialog.open()
            else if (p[1] === "dialogclose") paramDialog.close()
            const pos = root.selectedIds().map(id => {
                const v = root.vehicleById(id)
                return id + ":" + (v ? v.flightMode : "?") + (v && v.armed ? "/armed" : "") + "/alt" + (v ? v.altitudeRelative.rawValue.toFixed(1) : "?")
            })
            FdeSelfTest.log("mvp " + command + " leader=" + root.leader() + " sel=" + JSON.stringify(root.selectedIds())
                            + " offsets=" + store.offsetsJson + " active=" + FdeSwarm.formationActive + " state=" + pos.join(" "))
        }
    }
}
