// FDE-QGC｜飛行畫面「編隊」隱藏欄（精簡三步）——流程參照南京超維 HyperQGC 的編隊方案、
// 隊形參照阿木實驗室常用的一字／三角／方陣隊形；FDE 自行實作，未使用其程式或圖檔。
// ① 仿真機：設定數量 → 一鍵啟動並連線（只用 SITL，系統 ID 11 起）
// ② 隊形　：勾選設備、指定主機；選預設隊形自動填入，或逐架填 X（前）／Y（右）／Z（上）偏移，每個數值都有 −／＋
//           → 「寫入隊形」把 FOLL_* 參數寫進從機（ArduPilot Follow 模式）
// ③ 操作　：編隊起飛 → 開始編隊（從機切 Follow）→ 全部懸停／返航／降落；紅色「緊急停機」強制上鎖
// 安全：所有指令只送給 FDE 模擬連線上的飛機；起飛、編隊、返航、降落、緊急停機都會先跳確認。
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
    spacing: _fh * 0.3

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var _vehicles: QGroundControl.multiVehicleManager.vehicles
    property int step: 0                 // 0 仿真機、1 隊形、2 操作
    property int _rev: 0                 // 勾選或偏移變動時遞增，觸發畫面更新

    Settings {
        id: store
        category: "FDE/FormationQuick"
        property int count: 3
        property string lat: "24.5800"       // 起飛區（預設台灣考場概略位置，可改）
        property string lon: "120.8100"
        property real takeoffAlt: 5
        property real spacing: 5
        property int leaderId: 11
        property string offsetsJson: "{}"    // 每架從機的 {id: [x, y, z]}
        property string excludedJson: "{}"   // 被取消勾選的系統 ID
    }

    // ---------- 資料 ----------
    function simIds() {
        void _rev; void _vehicles.count
        const out = []
        for (let i = 0; i < _vehicles.count; i++) {
            const v = _vehicles.get(i)
            if (FdeSwarm.isSimVehicle(v.id)) { out.push(v.id) }
        }
        return out.sort((a, b) => a - b)
    }
    function vehicleById(id) { for (let i = 0; i < _vehicles.count; i++) { if (_vehicles.get(i).id === id) return _vehicles.get(i) }; return null }
    function excluded() { try { return JSON.parse(store.excludedJson) } catch (e) { return {} } }
    function selectedIds() { void _rev; const ex = excluded(); return simIds().filter(id => !ex[id]) }
    function followerIds() { return selectedIds().filter(id => id !== store.leaderId) }
    function setIncluded(id, on) { const ex = excluded(); if (on) delete ex[id]; else ex[id] = true; store.excludedJson = JSON.stringify(ex); _rev++ }
    function offsets() { try { return JSON.parse(store.offsetsJson) } catch (e) { return {} } }
    function offsetOf(id) { void _rev; const o = offsets()[id]; return o ? o : [0, 0, 0] }
    function setOffset(id, k, v) { const o = offsets(); const a = o[id] ? o[id] : [0, 0, 0]; a[k] = Math.round(v * 10) / 10; o[id] = a; store.offsetsJson = JSON.stringify(o); _rev++ }
    // 預設隊形：用 FdeSwarm.formationOffsets 算好填入每架從機
    function applyPreset(shape) {
        const f = followerIds()
        if (f.length === 0) { FdeSwarm.formationMessageChanged(); return }
        const off = FdeSwarm.formationOffsets(shape, f.length, store.spacing, 0)
        const o = offsets()
        for (let i = 0; i < f.length; i++) { o[f[i]] = [Number(off[i].x.toFixed(1)), Number(off[i].y.toFixed(1)), Number(off[i].z.toFixed(1))] }
        store.offsetsJson = JSON.stringify(o); _rev++
    }
    function writeFormation() {
        const f = followerIds()
        FdeSwarm.applyCustomFormation(store.leaderId, f, f.map(id => { const a = offsetOf(id); return { x: a[0], y: a[1], z: a[2] } }))
    }
    function confirm(title, text, action) { mainWindow._showMessageDialogWorker(mainWindow, title, text, Dialog.Yes | Dialog.No, action) }

    // ---------- 共用元件 ----------
    component StepBtn: Rectangle {
        id: sb
        property string sign
        signal clicked()
        implicitWidth: _fw * 2.8; implicitHeight: _fh * 1.6
        radius: 3
        color: !enabled ? "#2a2e33" : (ma.pressed ? "#1971c2" : "#3a4048")
        QGCLabel { anchors.centerIn: parent; text: sb.sign; font.bold: true; color: sb.enabled ? "white" : "#666" }
        MouseArea { id: ma; anchors.fill: parent; enabled: sb.enabled; onClicked: sb.clicked() }
    }
    // 小數值欄：−｜數值｜＋
    component MiniNum: RowLayout {
        id: mn
        property real value: 0
        property real step: 1
        property string unit: ""
        property int decimals: 1
        signal committed(real v)
        spacing: 2
        StepBtn { sign: "−"; onClicked: mn.committed(mn.value - mn.step) }
        QGCTextField {
            Layout.preferredWidth: _fw * 7; Layout.preferredHeight: _fh * 1.6; horizontalAlignment: Text.AlignHCenter
            text: Number(mn.value).toFixed(mn.decimals)
            onEditingFinished: { const v = Number(text); if (isFinite(v)) mn.committed(v) }
        }
        StepBtn { sign: "+"; onClicked: mn.committed(mn.value + mn.step) }
        QGCLabel { visible: mn.unit !== ""; text: mn.unit; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
    }
    component BigBtn: Rectangle {
        id: bb
        property string label
        property color tint: "#1971c2"
        signal clicked()
        Layout.fillWidth: true; Layout.preferredHeight: _fh * 2.2
        radius: 5
        color: !enabled ? "#2a2e33" : (bma.pressed ? Qt.darker(tint, 1.3) : tint)
        QGCLabel { anchors.centerIn: parent; text: bb.label; color: bb.enabled ? "white" : "#777"; font.bold: true }
        MouseArea { id: bma; anchors.fill: parent; enabled: bb.enabled; onClicked: bb.clicked() }
    }

    // ---------- 步驟切換 ----------
    RowLayout {
        spacing: _fw * 0.3
        Repeater {
            model: ["① 仿真機", "② 隊形", "③ 操作"]
            delegate: Rectangle {
                required property string modelData
                required property int index
                objectName: "fdeFormQuickStep" + index
                Layout.preferredWidth: _fw * 13; Layout.preferredHeight: _fh * 1.6; radius: height / 2
                color: root.step === index ? "#ffe066" : "#2b3035"
                QGCLabel { anchors.centerIn: parent; text: modelData; font.bold: true; color: root.step === index ? "#1b1b1b" : "white" }
                MouseArea { anchors.fill: parent; onClicked: root.step = index }
            }
        }
    }
    QGCLabel {
        visible: FdeSwarm.formationMessage !== "" || FdeSwarm.lastMessage !== ""
        Layout.preferredWidth: _fw * 46; wrapMode: Text.WordWrap; color: "#ffd43b"; font.pointSize: ScreenTools.smallFontPointSize
        text: root.step === 0 ? FdeSwarm.lastMessage : FdeSwarm.formationMessage
    }

    // ---------- ① 仿真機 ----------
    ColumnLayout {
        visible: root.step === 0
        spacing: _fh * 0.25
        RowLayout {
            spacing: _fw * 0.5
            QGCLabel { text: "數量"; Layout.preferredWidth: _fw * 6 }
            MiniNum { value: store.count; decimals: 0; unit: "架"; onCommitted: (v) => store.count = Math.max(2, Math.min(FdeSwarm.maxCount, Math.round(v))) }
            QGCLabel { text: "間距"; Layout.leftMargin: _fw }
            MiniNum { value: store.spacing; step: 1; decimals: 0; unit: "m"; onCommitted: (v) => store.spacing = Math.max(2, Math.min(30, v)) }
        }
        RowLayout {
            spacing: _fw * 0.5
            QGCLabel { text: "起飛區"; Layout.preferredWidth: _fw * 6 }
            QGCTextField { text: store.lat; Layout.preferredWidth: _fw * 11; onEditingFinished: store.lat = text }
            QGCTextField { text: store.lon; Layout.preferredWidth: _fw * 11; onEditingFinished: store.lon = text }
        }
        RowLayout {
            spacing: _fw * 0.5
            BigBtn {
                label: "啟動 " + store.count + " 架並連線"
                enabled: FdeSwarm.state !== "starting" && FdeSwarm.state !== "stopping"
                onClicked: { FdeSwarm.startSwarm(store.count, Number(store.lat), Number(store.lon), 15, 0, store.spacing, true); connectTimer.restart() }
            }
            BigBtn { label: "連線"; tint: "#2f9e44"; enabled: FdeSwarm.runningCount > 0; onClicked: FdeSwarm.connectAll() }
            BigBtn { label: "關閉仿真"; tint: "#495057"; enabled: FdeSwarm.runningCount > 0 || FdeSwarm.state === "error"; onClicked: root.confirm("關閉仿真", "關閉全部模擬機？", function() { FdeSwarm.stopSwarm() }) }
        }
        // 啟動後自動連線（模擬機約 8 秒後才接受連線）
        Timer { id: connectTimer; interval: 9000; onTriggered: FdeSwarm.connectAll() }
        QGCLabel {
            Layout.preferredWidth: _fw * 46; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd"
            text: "狀態：" + ({ running: "執行中 " + FdeSwarm.runningCount + " 架", stopped: "未執行", starting: "啟動中…", stopping: "關閉中…", error: "錯誤" }[FdeSwarm.state] || FdeSwarm.state)
                  + "｜已連線模擬機 " + root.simIds().length + " 架（系統 ID " + FdeSwarm.firstSysId + " 起）。起飛點沿右側每架間隔「間距」排開。"
        }
    }

    // ---------- ② 隊形 ----------
    ColumnLayout {
        visible: root.step === 1
        spacing: _fh * 0.25
        QGCLabel { visible: root.simIds().length === 0; text: "還沒有連線的模擬機，請先做「① 仿真機」。"; color: "#ffa94d" }
        RowLayout {
            spacing: _fw * 0.3
            QGCLabel { text: "預設隊形"; color: "#c8ccd0" }
            Repeater {
                model: [ { k: "line", t: "一字橫" }, { k: "column", t: "一字縱" }, { k: "vee", t: "三角" }, { k: "grid", t: "方陣" }, { k: "circle", t: "圓形" } ]
                delegate: QGCButton { required property var modelData; text: modelData.t; enabled: root.followerIds().length > 0; onClicked: root.applyPreset(modelData.k) }
            }
        }
        // 表頭
        RowLayout {
            spacing: _fw * 0.4
            QGCLabel { text: "參與"; Layout.preferredWidth: _fw * 4; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
            QGCLabel { text: "ID"; Layout.preferredWidth: _fw * 3; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
            QGCLabel { text: "主機"; Layout.preferredWidth: _fw * 4; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
            QGCLabel { text: "X 前 (m)　　　　　Y 右 (m)　　　　　Z 上 (m)"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
        }
        Repeater {
            model: root.simIds()
            delegate: RowLayout {
                required property int modelData
                readonly property bool inc: { void root._rev; return !root.excluded()[modelData] }
                readonly property bool lead: store.leaderId === modelData
                spacing: _fw * 0.4
                QGCCheckBox { checked: parent.inc; Layout.preferredWidth: _fw * 4; onClicked: root.setIncluded(modelData, checked) }
                QGCLabel { text: modelData; font.bold: true; Layout.preferredWidth: _fw * 3 }
                QGCRadioButton { checked: parent.lead; Layout.preferredWidth: _fw * 4; onClicked: { store.leaderId = modelData; root._rev++ } }
                QGCLabel { visible: parent.lead; text: "主機（由你操作或跑航線）"; color: "#ffe066" }
                MiniNum { visible: !parent.lead; value: root.offsetOf(modelData)[0]; onCommitted: (v) => root.setOffset(modelData, 0, v) }
                MiniNum { visible: !parent.lead; value: root.offsetOf(modelData)[1]; onCommitted: (v) => root.setOffset(modelData, 1, v) }
                MiniNum { visible: !parent.lead; value: root.offsetOf(modelData)[2]; onCommitted: (v) => root.setOffset(modelData, 2, v) }
            }
        }
        BigBtn {
            label: "寫入隊形（" + root.followerIds().length + " 架從機）"
            enabled: root.followerIds().length > 0
            onClicked: root.writeFormation()
        }
        QGCLabel {
            Layout.preferredWidth: _fw * 46; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd"
            text: "偏移以主機機頭方向為準：X＞0 在主機前方、Y＞0 在右方、Z＞0 比主機高。第一次寫入時從機會先開啟 Follow 功能並重新下載參數，約 10 秒後再按一次「寫入隊形」。"
        }
    }

    // ---------- ③ 操作 ----------
    ColumnLayout {
        visible: root.step === 2
        spacing: _fh * 0.3
        RowLayout {
            spacing: _fw * 0.5
            QGCLabel { text: "起飛高度" }
            MiniNum { value: store.takeoffAlt; step: 1; decimals: 0; unit: "m"; onCommitted: (v) => store.takeoffAlt = Math.max(2, Math.min(50, v)) }
            QGCLabel { text: "參與 " + root.selectedIds().length + " 架・主機 " + store.leaderId; color: "#adb5bd" }
        }
        // 每架狀態
        Repeater {
            model: root.selectedIds()
            delegate: QGCLabel {
                required property int modelData
                readonly property var v: { void QGroundControl.multiVehicleManager.vehicles.count; return root.vehicleById(modelData) }
                font.pointSize: ScreenTools.smallFontPointSize
                text: modelData + (modelData === store.leaderId ? "（主）" : "") + "　" + (v ? (v.flightMode + "｜" + (v.armed ? "已解鎖" : "未解鎖") + "｜高 " + v.altitudeRelative.rawValue.toFixed(1) + " m") : "未連線")
                color: v && v.armed ? "#69db7c" : "#c8ccd0"
            }
        }
        RowLayout {
            spacing: _fw * 0.5
            BigBtn {
                label: "① 編隊起飛"
                enabled: root.selectedIds().length > 0
                onClicked: root.confirm("編隊起飛（模擬機）", "對 " + root.selectedIds().length + " 架模擬機依序：Guided → 解鎖 → 起飛到 " + store.takeoffAlt + " m。確定？",
                                        function() { FdeSwarm.takeoffAll(root.selectedIds(), store.takeoffAlt) })
            }
            BigBtn {
                label: "② 開始編隊"; tint: "#2f9e44"
                enabled: root.followerIds().length > 0
                onClicked: root.confirm("開始編隊", "從機 " + root.followerIds().join("、") + " 切換 Follow 模式，飛到隊形位置並跟隨主機 " + store.leaderId + "。確定？",
                                        function() { FdeSwarm.startFollow(root.followerIds()) })
            }
        }
        RowLayout {
            spacing: _fw * 0.5
            BigBtn { label: "全部懸停"; tint: "#495057"; enabled: root.selectedIds().length > 0; onClicked: FdeSwarm.commandAll(root.selectedIds(), "guided") }
            BigBtn { label: "全部返航"; tint: "#e67700"; enabled: root.selectedIds().length > 0; onClicked: root.confirm("全部返航", "全部切 RTL 返航？", function() { FdeSwarm.commandAll(root.selectedIds(), "rtl") }) }
            BigBtn { label: "全部降落"; tint: "#e67700"; enabled: root.selectedIds().length > 0; onClicked: root.confirm("全部降落", "全部原地降落？", function() { FdeSwarm.commandAll(root.selectedIds(), "land") }) }
        }
        BigBtn {
            label: "緊急停機"; tint: "#c92a2a"
            enabled: root.selectedIds().length > 0
            onClicked: root.confirm("緊急停機", "強制上鎖：螺旋槳立即停止，空中的模擬機會直接墜落。只在失控時使用。確定？",
                                    function() { FdeSwarm.commandAll(root.selectedIds(), "kill") })
        }
        QGCLabel {
            Layout.preferredWidth: _fw * 46; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd"
            text: "順序：編隊起飛 → 開始編隊 → 操作主機（地圖「飛到這裡」或跑航線），從機自動保持隊形。結束時先「全部懸停」，再返航或降落。"
        }
    }

    // 自我測試：formq:step:N、formq:preset:shape、formq:write、formq:start:N
    Connections {
        target: FdeSelfTest
        function onCommandIssued(command) {
            const p = command.split(":")
            if (p[0] !== "formq") { return }
            if (p[1] === "step") { root.step = Number(p[2]) }
            else if (p[1] === "preset") { root.applyPreset(p[2]) }
            else if (p[1] === "write") { root.writeFormation() }
            else if (p[1] === "follow") { FdeSwarm.startFollow(root.followerIds()) }
            else if (p[1] === "takeoff") { FdeSwarm.takeoffAll(root.selectedIds(), store.takeoffAlt) }
            else if (p[1] === "launch") { FdeSwarm.startSwarm(Number(p[2]), Number(store.lat), Number(store.lon), 15, 0, store.spacing, true); connectTimer.restart() }
            else if (p[1] === "connect") { FdeSwarm.connectAll() }
            else if (p[1] === "land") { FdeSwarm.commandAll(root.selectedIds(), "land") }
            else if (p[1] === "stop") { FdeSwarm.stopSwarm() }
            else if (p[1] === "pos") {
                // 記錄每架相對主機的位置（以主機機頭為準：前、右、上）
                const L = root.vehicleById(store.leaderId)
                const out = []
                for (const id of root.selectedIds()) {
                    const v = root.vehicleById(id); if (!v || !L) continue
                    const d = L.coordinate.distanceTo(v.coordinate), az = (L.coordinate.azimuthTo(v.coordinate) - L.heading.rawValue) * Math.PI / 180
                    out.push(id + ":" + v.flightMode + ":前" + (d * Math.cos(az)).toFixed(1) + "/右" + (d * Math.sin(az)).toFixed(1) + "/上" + (v.altitudeRelative.rawValue - L.altitudeRelative.rawValue).toFixed(1))
                }
                FdeSelfTest.log("formq pos " + out.join(" "))
                return
            }
            FdeSelfTest.log("formq " + command + " sims=" + JSON.stringify(root.simIds()) + " leader=" + store.leaderId
                            + " offsets=" + store.offsetsJson + " msg=" + FdeSwarm.formationMessage)
        }
    }
}
