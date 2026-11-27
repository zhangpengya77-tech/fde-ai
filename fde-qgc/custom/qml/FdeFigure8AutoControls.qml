// FDE-QGC｜飛行畫面「八字考核」浮動面板的「自動八字」模式（精簡版控制）
// 與仿真訓練中心「自動八字」分頁共用同一個 FdeFigure8Sim 單例與同一組參數（Settings 類別 FDE/Figure8Sitl），
// 兩邊看到的狀態、航線、評分完全一樣；完整參數請到仿真訓練中心修改。
// 安全：自動八字只對 FDE SITL 單機模擬機下令；真機請切回「手動考核」由面板只讀打分。
import QtCore
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

ColumnLayout {
    id: root
    spacing: _fh * 0.3

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property string _st: FdeFigure8Sim.state
    readonly property var _sum: FdeFigure8Sim.missionSummary
    readonly property var _ev: FdeFigure8Sim.evaluation
    readonly property bool _flying: ["TAKEOFF", "ENTERING_FIGURE8", "FIGURE8_RUNNING"].indexOf(_st) >= 0
    readonly property bool _busy: ["UPLOADING", "UPLOADED", "PREARM_CHECK", "STARTING", "TAKEOFF", "ENTERING_FIGURE8", "FIGURE8_RUNNING", "RETURNING", "PAUSED"].indexOf(_st) >= 0
    readonly property var _names: ({
        DISCONNECTED: ["未連線", "#868e96"], READY: ["就緒", "#4dabf7"], MISSION_GENERATED: ["航線已生成", "#4dabf7"],
        UPLOADING: ["上傳中", "#ffd43b"], UPLOADED: ["已上傳", "#ffd43b"], PREARM_CHECK: ["Pre-arm 檢查", "#ffd43b"],
        STARTING: ["啟動中", "#ffd43b"], TAKEOFF: ["起飛中", "#69db7c"], ENTERING_FIGURE8: ["進入八字", "#69db7c"],
        FIGURE8_RUNNING: ["八字進行中", "#69db7c"], RETURNING: ["返航中", "#69db7c"], COMPLETED: ["已完成", "#40c057"],
        PAUSED: ["已暫停", "#ffa94d"], ABORTED: ["已終止", "#ffa94d"], ERROR: ["錯誤", "#fa5252"] })

    // 與仿真訓練中心「自動八字」分頁同一組設定
    Settings {
        id: store
        category: "FDE/Figure8Sitl"
        // 預設＝台灣術科「8字水平圓」規格（直徑 12 m、P4 在 H 前方 6 m、高 1.5 m、路徑 ±1 m、高度 ±0.5 m）
        property string radius: "6"
        property string alt: "1.5"
        property string speed: "1.2"
        property string centerN: "6"
        property string centerE: "0"
        property string step: "30"
        property string latTol: "1"
        property string altTol: "0.5"
        property bool exam: true
        property string siteLat: "24.5800"
        property string siteLon: "120.8100"
        property string siteAlt: "15"
        property string siteHdg: "0"
    }
    // 台灣術科「8字水平圓」規格（與 FDE 網站模擬考照、仿真訓練中心同一組）
    function applyExamSpec() {
        store.radius = "6"; store.alt = "1.5"; store.speed = "1.2"
        store.centerN = "6"; store.centerE = "0"; store.step = "30"
        store.latTol = "1"; store.altTol = "0.5"; store.exam = true
    }
    function confirm(title, text, action) {
        mainWindow._showMessageDialogWorker(mainWindow, title, text, Dialog.Yes | Dialog.No, action)
    }
    readonly property string _genReason: !FdeFigure8Sim.sitlReady ? "需先啟動並連線 SITL 模擬機"
                                        : (!_sum.homeValid ? "等待 Home 座標" : (_busy ? "任務進行中" : ""))
    readonly property string _startReason: _genReason !== "" ? _genReason
                                          : ((_st === "MISSION_GENERATED" || _st === "UPLOADED") ? "" : "請先生成航線")

    // ---- 狀態 ----
    RowLayout {
        spacing: _fw * 0.6
        Rectangle {
            Layout.preferredWidth: _fw * 13; Layout.preferredHeight: _fh * 1.5; radius: height / 2
            color: (_names[_st] || ["", "#868e96"])[1]
            QGCLabel { anchors.centerIn: parent; text: (_names[_st] || [_st])[0]; color: "#1b1b1b"; font.bold: true }
        }
        QGCLabel { Layout.preferredWidth: _fw * 46; wrapMode: Text.WordWrap; text: FdeFigure8Sim.message; font.pointSize: ScreenTools.smallFontPointSize }
    }
    QGCLabel { Layout.preferredWidth: _fw * 62; wrapMode: Text.WordWrap; text: "模擬機：" + FdeFigure8Sim.vehicleInfo; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd" }

    // ---- 模擬機與規格 ----
    RowLayout {
        spacing: _fw * 0.5
        QGCButton {
            text: "考照場啟動 SITL"
            enabled: !_busy && FdeSitl.state !== "starting" && FdeSitl.state !== "running"
            onClicked: FdeSitl.start(Number(store.siteLat), Number(store.siteLon), Number(store.siteAlt), Number(store.siteHdg), true)
        }
        QGCButton { text: "連線"; enabled: FdeSitl.state === "running" && !FdeFigure8Sim.sitlReady; onClicked: FdeSitl.connectLink() }
        QGCButton { text: "術科規格"; enabled: !_busy; onClicked: root.applyExamSpec() }
        QGCCheckBox { text: "術科流程"; checked: store.exam; enabled: !_busy; onClicked: store.exam = checked }
    }
    QGCLabel {
        Layout.preferredWidth: _fw * 62; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#adb5bd"
        text: "目前參數：半徑 " + store.radius + " m、高 " + store.alt + " m、" + store.speed + " m/s、交叉點在起飛點北 " + store.centerN + " m"
              + (store.exam ? "、術科流程（H 懸停 5 秒、先左圈、退回 H 降落）" : "、八字後 RTL") + "。詳細參數與起飛點座標在「仿真訓練中心 → 自動八字」。"
    }

    // ---- 操作 ----
    GridLayout {
        columns: 6
        columnSpacing: _fw * 0.4
        QGCButton {
            text: "① 生成"
            enabled: _genReason === ""
            onClicked: FdeFigure8Sim.generate(Number(store.radius), Number(store.alt), Number(store.speed),
                                              Number(store.centerN), Number(store.centerE), Number(store.step),
                                              Number(store.latTol), Number(store.altTol), store.exam)
        }
        QGCButton {
            text: "② 啟動"
            primary: _startReason === ""
            enabled: _startReason === ""
            onClicked: root.confirm("啟動自動八字（SITL）",
                "將對 SITL 模擬機依序執行：上傳 " + _sum.items + " 個任務項 → Pre-arm → GUIDED 解鎖 → AUTO 起飛 " + _sum.relAltM
                + " m → 八字 → " + (store.exam ? "退回 H 降落" : "RTL 返航") + "。\n只會對 FDE SITL 模擬機送出指令。確定執行？",
                function() { FdeFigure8Sim.start() })
        }
        QGCButton { text: "暫停"; enabled: _flying; onClicked: FdeFigure8Sim.pause() }
        QGCButton { text: "繼續"; enabled: _st === "PAUSED"; onClicked: FdeFigure8Sim.resume() }
        QGCButton { text: "返航"; enabled: _busy; onClicked: FdeFigure8Sim.returnHome() }
        QGCButton {
            text: "終止"
            enabled: _busy
            onClicked: root.confirm("終止仿真", "將先 RTL 返航，失敗改 LAND。不會切斷動力。確定？", function() { FdeFigure8Sim.abort() })
        }
    }
    QGCLabel { visible: _startReason !== "" && !_busy; text: "按鈕灰色原因：" + _startReason; color: "#ffa94d"; font.pointSize: ScreenTools.smallFontPointSize }

    // ---- 軌跡圖（黃＝規劃、綠＝實際、藍＝起飛點）----
    Canvas {
        id: plot
        Layout.preferredWidth: _fw * 62
        Layout.preferredHeight: _fw * 30
        property var planned: FdeFigure8Sim.plannedPath
        property var track: FdeFigure8Sim.track
        onPlannedChanged: requestPaint()
        onTrackChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d")
            ctx.reset()
            ctx.fillStyle = "#1a2530"; ctx.fillRect(0, 0, width, height)
            const pts = planned.concat(track).concat([{n: 0, e: 0}])
            let minN = 1e9, maxN = -1e9, minE = 1e9, maxE = -1e9
            for (const p of pts) { minN = Math.min(minN, p.n); maxN = Math.max(maxN, p.n); minE = Math.min(minE, p.e); maxE = Math.max(maxE, p.e) }
            const k = Math.min(width / Math.max(maxE - minE, 1), height / Math.max(maxN - minN, 1)) / 1.15
            const cn = (minN + maxN) / 2, ce = (minE + maxE) / 2
            const X = e => width / 2 + (e - ce) * k
            const Y = n => height / 2 - (n - cn) * k
            function line(arr, color, w) {
                if (arr.length < 2) return
                ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath()
                ctx.moveTo(X(arr[0].e), Y(arr[0].n))
                for (let i = 1; i < arr.length; i++) ctx.lineTo(X(arr[i].e), Y(arr[i].n))
                ctx.stroke()
            }
            line(planned, "#ffe066", 2)
            line(track, "#69db7c", 1.5)
            ctx.fillStyle = "#4dabf7"; ctx.fillRect(X(0) - 4, Y(0) - 4, 8, 8)
        }
    }

    // ---- 評分（HQGC 公式）----
    QGCLabel {
        visible: _ev.hqgcStarted === true
        text: "評分制 " + _ev.hqgcScore + " 分｜合格制：" + (_ev.hqgcPassed ? "合格" : "不合格")
        font.bold: true; color: _ev.hqgcPassed ? "#51cf66" : "#ff6b6b"
    }
    QGCLabel {
        visible: _ev.hqgcStarted === true
        Layout.preferredWidth: _fw * 62; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize
        text: "平均／最大軌跡誤差 " + Number(_ev.hqgcMeanPathErrM).toFixed(2) + "／" + Number(_ev.hqgcMaxPathErrM).toFixed(2)
              + " m｜最大高度誤差 " + Number(_ev.hqgcMaxAltErrM).toFixed(2) + " m｜速度合規 " + (Number(_ev.hqgcSpeedCompliance) * 100).toFixed(0)
              + "%｜航向誤差 " + Number(_ev.hqgcMeanHeadingErrDeg).toFixed(1) + "°｜用時 " + Number(_ev.hqgcElapsedS).toFixed(0) + " s"
              + (!_ev.hqgcPassed && _ev.hqgcReasons ? "｜未通過：" + _ev.hqgcReasons : "")
    }
    QGCLabel {
        Layout.preferredWidth: _fw * 62; wrapMode: Text.WordWrap; font.pointSize: ScreenTools.smallFontPointSize; color: "#ffa94d"
        text: "自動八字只能在 SITL 模擬機上執行。真機或用遙控器手動飛時，請切到「手動考核」，由面板只讀打分（同一套 HQGC 公式）。"
    }
}
