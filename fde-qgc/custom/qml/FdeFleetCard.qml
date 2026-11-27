// FDE-QGC｜編隊面板的「艦隊卡片」：每架飛機一張（FDE 自行實作；依公開教學影片可觀察到的「每架一張卡」操作概念重寫，
// 未使用其他地面站的程式、圖示、配色或文字）。
// 內容：勾選框、系統 ID、角色（長機／從機）、飛行模式、解鎖狀態、高度／速度／電量三個圓環、
//       從機的 X／Y／Z 偏移（−／＋與直接輸入）、目前離自己槽位的誤差（公尺）。
// 安全：真機（非 FDE 模擬連線）不可勾選，標「真機（不開放）」；這張卡片本身不送任何指令。
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls

Rectangle {
    id: card

    property var    vehicle: null          // QGC Vehicle 物件（可能為 null：已斷線）
    property int    vehicleId: 0
    property bool   isSim: false            // 是否為 FDE 模擬機（只有模擬機可參與編隊）
    property bool   isLeader: false
    property bool   checked: false
    property bool   frameNed: false         // true：X 北／Y 東；false：X 前／Y 右
    property var    offset: [0, 0, 0]       // [x, y, z]，z 向上為正
    property real   slotError: -1           // 離槽位的水平誤差（公尺）；−1＝無法計算
    property bool   editable: true          // 部署進行中時鎖住數值

    signal toggled(bool on)
    signal offsetCommitted(int axis, real value)
    signal focusRequested()
    signal leaderRequested()

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var  _bat: vehicle && vehicle.batteries.count > 0 ? vehicle.batteries.get(0) : null

    implicitWidth: _fw * 50
    implicitHeight: col.implicitHeight + _fh * 0.6
    radius: 6
    color: isSim ? "#1e2226" : "#26221e"
    border.width: isLeader ? 2 : 1
    border.color: isLeader ? "#e8b54a" : (checked ? "#4c8bd6" : "#3a3f45")

    // ---- 小元件 ----
    // 圓環儀表：value／max 畫成弧線，中間寫數值
    component Ring: Item {
        id: ring
        property real value: 0
        property real max: 100
        property string label: ""
        property string text: ""
        property color tint: "#4c8bd6"
        implicitWidth: _fh * 2.6; implicitHeight: _fh * 3.2
        Canvas {
            id: cv
            width: parent.width; height: parent.width
            onPaint: {
                const ctx = getContext("2d"); ctx.reset()
                const r = width / 2 - 3, c = width / 2
                ctx.lineWidth = 4
                ctx.strokeStyle = "#3a3f45"; ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke()
                const f = Math.max(0, Math.min(1, ring.max > 0 ? ring.value / ring.max : 0))
                ctx.strokeStyle = ring.tint; ctx.beginPath(); ctx.arc(c, c, r, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke()
            }
            Connections { target: ring; function onValueChanged() { cv.requestPaint() } function onTintChanged() { cv.requestPaint() } }
        }
        QGCLabel { anchors.centerIn: cv; text: ring.text; font.pointSize: ScreenTools.smallFontPointSize; font.bold: true }
        QGCLabel { anchors.top: cv.bottom; anchors.horizontalCenter: cv.horizontalCenter; text: ring.label; color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize * 0.9 }
    }
    // 小數值欄：−｜數值｜＋
    component Num: RowLayout {
        id: nm
        property real value: 0
        property string axis: ""
        signal committed(real v)
        spacing: 2
        QGCLabel { text: nm.axis; color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize; Layout.preferredWidth: _fw * 3 }
        QGCButton { text: "−"; enabled: card.editable; Layout.preferredWidth: _fw * 3.2; onClicked: nm.committed(nm.value - 1) }
        QGCTextField {
            enabled: card.editable
            Layout.preferredWidth: _fw * 6; horizontalAlignment: Text.AlignHCenter
            text: Number(nm.value).toFixed(1)
            onEditingFinished: { const v = Number(text); if (isFinite(v)) nm.committed(v); else text = Number(nm.value).toFixed(1) }
        }
        QGCButton { text: "+"; enabled: card.editable; Layout.preferredWidth: _fw * 3.2; onClicked: nm.committed(nm.value + 1) }
    }

    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: _fh * 0.3
        spacing: _fh * 0.2

        RowLayout {
            spacing: _fw * 0.6
            QGCCheckBox {
                objectName: "fdeFleetCheck" + card.vehicleId
                checked: card.checked && card.isSim
                enabled: card.isSim
                onClicked: card.toggled(checked)
            }
            QGCLabel { text: card.vehicleId; font.bold: true; font.pointSize: ScreenTools.mediumFontPointSize }
            Rectangle {
                radius: 3; color: card.isLeader ? "#e8b54a" : "#34495e"
                implicitWidth: roleText.implicitWidth + _fw; implicitHeight: roleText.implicitHeight + 4
                QGCLabel { id: roleText; anchors.centerIn: parent; text: !card.isSim ? "真機（不開放）" : (card.isLeader ? "長機" : "從機"); color: card.isLeader ? "#1b1b1b" : "white"; font.pointSize: ScreenTools.smallFontPointSize }
            }
            QGCLabel { text: card.vehicle ? card.vehicle.flightMode : "未連線"; color: "#c8ccd0"; font.pointSize: ScreenTools.smallFontPointSize }
            QGCLabel { text: card.vehicle && card.vehicle.armed ? "已解鎖" : "未解鎖"; color: card.vehicle && card.vehicle.armed ? "#69db7c" : "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize }
            Item { Layout.fillWidth: true }
            QGCButton { visible: card.isSim && !card.isLeader; text: "設為長機"; onClicked: card.leaderRequested() }
            QGCButton { text: "地圖定位"; enabled: card.vehicle !== null; onClicked: card.focusRequested() }
        }

        RowLayout {
            spacing: _fw * 1.2
            Ring {
                label: "高度 m"
                value: card.vehicle ? Math.abs(card.vehicle.altitudeRelative.rawValue) : 0; max: 50
                text: card.vehicle ? card.vehicle.altitudeRelative.rawValue.toFixed(1) : "—"
                tint: "#4c8bd6"
            }
            Ring {
                label: "速度 m/s"
                value: card.vehicle ? card.vehicle.groundSpeed.rawValue : 0; max: 15
                text: card.vehicle ? card.vehicle.groundSpeed.rawValue.toFixed(1) : "—"
                tint: "#2fb380"
            }
            Ring {
                label: "電量 %"
                value: card._bat && isFinite(card._bat.percentRemaining.rawValue) ? card._bat.percentRemaining.rawValue : 0; max: 100
                text: card._bat && isFinite(card._bat.percentRemaining.rawValue) ? card._bat.percentRemaining.rawValue.toFixed(0) : "—"
                tint: value < 25 ? "#e5484d" : "#e8b54a"
            }
            // 從機：X／Y／Z 偏移與槽位誤差；長機：說明
            ColumnLayout {
                visible: card.isSim && !card.isLeader
                spacing: 1
                Num { axis: card.frameNed ? "X 北" : "X 前"; value: card.offset[0]; onCommitted: (v) => card.offsetCommitted(0, v) }
                Num { axis: card.frameNed ? "Y 東" : "Y 右"; value: card.offset[1]; onCommitted: (v) => card.offsetCommitted(1, v) }
                Num { axis: "Z 上"; value: card.offset[2]; onCommitted: (v) => card.offsetCommitted(2, v) }
                QGCLabel {
                    text: card.slotError >= 0 ? ("離槽位 " + card.slotError.toFixed(1) + " m") : "離槽位 —"
                    color: card.slotError < 0 ? "#9aa3ab" : (card.slotError <= 1.5 ? "#69db7c" : "#ffa94d")
                    font.pointSize: ScreenTools.smallFontPointSize
                }
            }
            QGCLabel {
                visible: card.isSim && card.isLeader
                Layout.preferredWidth: _fw * 18; wrapMode: Text.WordWrap
                text: "長機由你操作：地圖「飛到這裡」或自動任務；從機依偏移跟隨。"
                color: "#c8ccd0"; font.pointSize: ScreenTools.smallFontPointSize
            }
        }
    }
}
