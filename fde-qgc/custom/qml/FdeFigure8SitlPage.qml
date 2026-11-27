// FDE-QGC｜仿真訓練中心「自動八字」分頁
// 流程：① 單機訓練分頁啟動並連線 SITL → ② 設定參數、生成航線（只預覽）→ ③ 啟動仿真（跳確認）
//       → 狀態機自動：上傳任務 → Pre-arm → AUTO → 解鎖 → 起飛 → 八字 → 返航落地 → 評分。
// 安全：只對「FDE SITL I11」單機模擬機下令；暫停＝Brake 保持；終止＝先 RTL，失敗改 LAND，不切斷動力。
// 灰色按鈕旁一定顯示原因。
import QtCore
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

Item {
    id: root

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property string _st: FdeFigure8Sim.state
    readonly property var _sum: FdeFigure8Sim.missionSummary
    readonly property var _ev: FdeFigure8Sim.evaluation

    // 各狀態的中文名稱與顏色
    readonly property var _names: ({
        DISCONNECTED: ["未連線", "#868e96"], READY: ["就緒", "#4dabf7"], MISSION_GENERATED: ["航線已生成", "#4dabf7"],
        UPLOADING: ["上傳中", "#ffd43b"], UPLOADED: ["已上傳", "#ffd43b"], PREARM_CHECK: ["Pre-arm 檢查", "#ffd43b"],
        STARTING: ["啟動中", "#ffd43b"], TAKEOFF: ["起飛中", "#69db7c"], ENTERING_FIGURE8: ["進入八字", "#69db7c"],
        FIGURE8_RUNNING: ["八字進行中", "#69db7c"], RETURNING: ["返航中", "#69db7c"], COMPLETED: ["已完成", "#40c057"],
        PAUSED: ["已暫停", "#ffa94d"], ABORTED: ["已終止", "#ffa94d"], ERROR: ["錯誤", "#fa5252"] })
    readonly property bool _flying: ["TAKEOFF", "ENTERING_FIGURE8", "FIGURE8_RUNNING"].indexOf(_st) >= 0
    readonly property bool _busy: ["UPLOADING", "UPLOADED", "PREARM_CHECK", "STARTING", "TAKEOFF", "ENTERING_FIGURE8", "FIGURE8_RUNNING", "RETURNING", "PAUSED"].indexOf(_st) >= 0

    QGCPalette { id: pal; colorGroupEnabled: true }

    // 參數記住上次的值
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
        property bool exam: true          // 術科流程：先左圈逆時針、H 懸停 5 秒、退回 H 降落
        // 考照場起飛點（預設：苗栗後龍溪河濱公園術科測驗場「概略位置」，請以實地座標替換）
        property string siteLat: "24.5800"
        property string siteLon: "120.8100"
        property string siteAlt: "15"
        property string siteHdg: "0"
    }

    // 台灣術科「8字水平圓」規格（民航局 AC107；與 FDE 網站模擬考照同一組數值）：
    //   圓直徑 12 m（半徑 6 m）、交叉點 P4 在起降點 H 正前方 6 m、高度 1~2 m（目標 1.5 m ±0.5 m）、
    //   路徑容許 1 m、先左圈逆時針 P4→P1→P2→P3→P4、再右圈順時針 P4→P5→P6→P7→P4、H 懸停 5 秒、退回 H
    function applyExamSpec() {
        store.radius = "6"; store.alt = "1.5"; store.speed = "1.2"
        store.centerN = "6"; store.centerE = "0"; store.step = "30"
        store.latTol = "1"; store.altTol = "0.5"; store.exam = true
    }

    function confirm(title, text, action) {
        mainWindow._showMessageDialogWorker(mainWindow, title, text, Dialog.Yes | Dialog.No, action)
    }

    // 灰色按鈕的原因
    readonly property string _genReason: !FdeFigure8Sim.sitlReady ? "需先啟動並連線單機 SITL"
                                        : (!_sum.homeValid ? "等待 SITL 回報 Home 座標" : (_busy ? "任務進行中" : ""))
    readonly property string _startReason: _genReason !== "" ? _genReason
                                          : ((_st === "MISSION_GENERATED" || _st === "UPLOADED") ? "" : "請先生成航線")

    QGCFlickable {
        anchors.fill: parent
        anchors.margins: _fw * 2
        contentHeight: col.height
        clip: true

        ColumnLayout {
            id: col
            width: Math.min(parent.width, _fw * 120)
            spacing: _fh * 0.5

            QGCLabel {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                text: "自動八字只在 SITL 模擬機上執行（不對真機下令）。先在「單機訓練」分頁啟動並連線模擬機，再回到這裡生成航線、啟動。"
                      + "評分為「規劃軌跡 vs SITL 估計位置」的訓練參考，非民航局正式術科成績。"
            }

            // ---- 狀態列 ----
            RowLayout {
                spacing: _fw
                Rectangle {
                    objectName: "fdeFigure8State"
                    Layout.preferredWidth: _fw * 18; Layout.preferredHeight: _fh * 1.8; radius: height / 2
                    color: (_names[_st] || ["", "#868e96"])[1]
                    QGCLabel { anchors.centerIn: parent; text: (_names[_st] || [_st])[0]; color: "#1b1b1b"; font.bold: true }
                }
                QGCLabel { Layout.fillWidth: true; wrapMode: Text.WordWrap; text: FdeFigure8Sim.message }
            }
            QGCLabel { text: "模擬機：" + FdeFigure8Sim.vehicleInfo; font.pointSize: ScreenTools.smallFontPointSize }

            // ---- 考照場起飛點 ----
            QGCLabel { text: "考照場起飛點（SITL Home）"; font.bold: true }
            GridLayout {
                columns: 8
                columnSpacing: _fw; rowSpacing: _fh * 0.3
                QGCLabel { text: "緯度" }
                QGCTextField { Layout.preferredWidth: _fw * 12; text: store.siteLat; onEditingFinished: store.siteLat = text }
                QGCLabel { text: "經度" }
                QGCTextField { Layout.preferredWidth: _fw * 12; text: store.siteLon; onEditingFinished: store.siteLon = text }
                QGCLabel { text: "海拔 m" }
                QGCTextField { Layout.preferredWidth: _fw * 8; text: store.siteAlt; onEditingFinished: store.siteAlt = text }
                QGCLabel { text: "機頭 °" }
                QGCTextField { Layout.preferredWidth: _fw * 8; text: store.siteHdg; onEditingFinished: store.siteHdg = text }
            }
            RowLayout {
                spacing: _fw * 0.5
                QGCButton {
                    objectName: "fdeFigure8SiteStart"
                    text: "以考照場啟動模擬機"
                    enabled: !_busy && FdeSitl.state !== "starting" && FdeSitl.state !== "running"
                    onClicked: FdeSitl.start(Number(store.siteLat), Number(store.siteLon), Number(store.siteAlt), Number(store.siteHdg), true)
                }
                QGCButton { text: "連線模擬機"; enabled: FdeSitl.state === "running" && !FdeFigure8Sim.sitlReady; onClicked: FdeSitl.connectLink() }
                QGCButton { text: "關閉模擬機"; enabled: !_busy && FdeSitl.state === "running"; onClicked: FdeSitl.stop() }
                QGCButton { text: "套用術科八字規格"; enabled: !_busy; onClicked: root.applyExamSpec() }
                QGCCheckBox { text: "術科流程"; checked: store.exam; enabled: !_busy; onClicked: store.exam = checked }
                QGCLabel { text: "模擬機：" + FdeSitl.state; font.pointSize: ScreenTools.smallFontPointSize }
            }
            QGCLabel {
                Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#ffa94d"
                font.pointSize: ScreenTools.smallFontPointSize
                text: "預設座標為苗栗後龍溪河濱公園術科測驗場的概略位置，非實測座標；請改成考場起降區實際經緯度。"
                      + "八字規格與 FDE 網站模擬考照相同（民航局 AC107：直徑 12 m、P4 在 H 前方 6 m、高度 1.5±0.5 m、路徑 ±1 m、先左圈逆時針再右圈順時針）。"
                      + "勾選「術科流程」會在 H 懸停 5 秒、八字後退回 H 降落；不勾則八字後 RTL。模擬機已在執行時要先關閉才能換起飛點。"
            }

            // ---- 參數 ----
            QGCLabel { text: "航線參數"; font.bold: true }
            GridLayout {
                columns: 6
                columnSpacing: _fw; rowSpacing: _fh * 0.3
                QGCLabel { text: "圓半徑 m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.radius; onEditingFinished: store.radius = text }
                QGCLabel { text: "相對高度 m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.alt; onEditingFinished: store.alt = text }
                QGCLabel { text: "速度 m/s" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.speed; onEditingFinished: store.speed = text }
                QGCLabel { text: "中心 北 m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.centerN; onEditingFinished: store.centerN = text }
                QGCLabel { text: "中心 東 m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.centerE; onEditingFinished: store.centerE = text }
                QGCLabel { text: "航點間隔 °" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.step; onEditingFinished: store.step = text }
                QGCLabel { text: "軌跡容許 ±m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.latTol; onEditingFinished: store.latTol = text }
                QGCLabel { text: "高度容許 ±m" }
                QGCTextField { Layout.preferredWidth: _fw * 10; text: store.altTol; onEditingFinished: store.altTol = text }
            }

            // ---- 操作 ----
            GridLayout {
                columns: 6
                columnSpacing: _fw * 0.5
                QGCButton {
                    objectName: "fdeFigure8Generate"
                    text: "① 生成航線"
                    enabled: _genReason === ""
                    onClicked: FdeFigure8Sim.generate(Number(store.radius), Number(store.alt), Number(store.speed),
                                                      Number(store.centerN), Number(store.centerE), Number(store.step),
                                                      Number(store.latTol), Number(store.altTol), store.exam)
                }
                QGCButton {
                    objectName: "fdeFigure8Start"
                    text: "② 啟動仿真"
                    enabled: _startReason === ""
                    onClicked: root.confirm("啟動自動八字（SITL）",
                        "將對單機模擬機依序執行：上傳 " + _sum.items + " 個任務項 → Pre-arm 檢查 → AUTO → 解鎖 → 起飛 "
                        + _sum.relAltM + " m → 八字 → 返航降落。\n只會對 FDE SITL 模擬機送出指令。確定執行？",
                        function() { FdeFigure8Sim.start() })
                }
                QGCButton { text: "暫停"; enabled: _flying; onClicked: FdeFigure8Sim.pause() }
                QGCButton { text: "繼續"; enabled: _st === "PAUSED"; onClicked: FdeFigure8Sim.resume() }
                QGCButton { text: "返回起飛點"; enabled: _busy; onClicked: FdeFigure8Sim.returnHome() }
                QGCButton {
                    text: "終止仿真"
                    enabled: _busy
                    onClicked: root.confirm("終止仿真", "將先 RTL 返航，失敗改 LAND。不會切斷動力。確定？", function() { FdeFigure8Sim.abort() })
                }
            }
            QGCLabel {
                visible: _startReason !== "" && !_busy
                text: "按鈕灰色原因：" + _startReason
                color: "#ffa94d"
            }

            // ---- 預覽圖（規劃路徑：黃；實際軌跡：綠）----
            RowLayout {
                spacing: _fw * 2
                Canvas {
                    id: plot
                    Layout.preferredWidth: _fw * 50; Layout.preferredHeight: _fw * 50
                    property var planned: FdeFigure8Sim.plannedPath
                    property var track: FdeFigure8Sim.track
                    onPlannedChanged: requestPaint()
                    onTrackChanged: requestPaint()
                    onPaint: {
                        const ctx = getContext("2d")
                        ctx.fillStyle = "#1e2226"; ctx.fillRect(0, 0, width, height)
                        const pts = planned.concat(track).concat([{n: 0, e: 0}])
                        let minN = 1e9, maxN = -1e9, minE = 1e9, maxE = -1e9
                        for (const p of pts) { minN = Math.min(minN, p.n); maxN = Math.max(maxN, p.n); minE = Math.min(minE, p.e); maxE = Math.max(maxE, p.e) }
                        const span = Math.max(maxN - minN, maxE - minE, 1) * 1.15
                        const cn = (minN + maxN) / 2, ce = (minE + maxE) / 2
                        const k = width / span
                        const X = e => width / 2 + (e - ce) * k
                        const Y = n => height / 2 - (n - cn) * k   // 北朝上
                        function line(arr, color, w) {
                            if (arr.length < 2) return
                            ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath()
                            ctx.moveTo(X(arr[0].e), Y(arr[0].n))
                            for (let i = 1; i < arr.length; i++) ctx.lineTo(X(arr[i].e), Y(arr[i].n))
                            ctx.stroke()
                        }
                        line(planned, "#ffe066", 2)
                        line(track, "#69db7c", 1.5)
                        ctx.fillStyle = "#4dabf7"; ctx.fillRect(X(0) - 4, Y(0) - 4, 8, 8)   // Home
                    }
                }
                ColumnLayout {
                    Layout.alignment: Qt.AlignTop
                    QGCLabel { text: "黃線＝規劃路徑、綠線＝SITL 實際軌跡、藍點＝Home"; font.pointSize: ScreenTools.smallFontPointSize }
                    QGCLabel { text: "任務項：" + _sum.items + "（八字 seq " + _sum.firstSeq + "～" + _sum.lastSeq + "）" }
                    QGCLabel { text: "八字考核評分（HQGC 公式）"; font.bold: true; visible: _ev.hqgcStarted === true }
                    QGCLabel {
                        visible: _ev.hqgcStarted === true
                        text: "評分制：" + _ev.hqgcScore + " 分｜合格制：" + (_ev.hqgcPassed ? "合格" : "不合格")
                        font.bold: true; color: _ev.hqgcPassed ? "#40c057" : "#fa5252"
                    }
                    QGCLabel { visible: _ev.hqgcStarted === true && !_ev.hqgcPassed && _ev.hqgcReasons !== ""; text: "未通過原因：" + _ev.hqgcReasons; color: "#ff9a9a" }
                    QGCLabel {
                        visible: _ev.hqgcStarted === true
                        font.pointSize: ScreenTools.smallFontPointSize
                        text: "平均／最大軌跡誤差 " + Number(_ev.hqgcMeanPathErrM).toFixed(2) + "／" + Number(_ev.hqgcMaxPathErrM).toFixed(2) + " m（±2 m）｜最大高度誤差 "
                              + Number(_ev.hqgcMaxAltErrM).toFixed(2) + " m（≤1 m）｜速度合規 " + (Number(_ev.hqgcSpeedCompliance) * 100).toFixed(0)
                              + "%（≥90%）｜平均航向誤差 " + Number(_ev.hqgcMeanHeadingErrDeg).toFixed(1) + "°（≤30°）｜用時 " + Number(_ev.hqgcElapsedS).toFixed(0) + " s（≤180 s）"
                        Layout.maximumWidth: _fw * 50; wrapMode: Text.WordWrap
                    }
                    QGCLabel { text: "航線比對"; font.bold: true; visible: _ev.samples > 0 }
                    QGCLabel {
                        visible: _ev.samples > 0 && (_st === "COMPLETED" || _st === "ABORTED" || _st === "ERROR")
                        text: _ev.passed ? "判定：合格（訓練參考）" : "判定：不合格（訓練參考）"
                        font.bold: true; color: _ev.passed ? "#40c057" : "#fa5252"
                    }
                    QGCLabel { visible: _ev.samples > 0; text: "最大高度偏差：" + _ev.altMaxDevM.toFixed(2) + " m（容許 ±" + _ev.altTolM + " m）" }
                    QGCLabel { visible: _ev.samples > 0; text: "完成度：" + (_ev.completionRatio * 100).toFixed(0) + " %" }
                    QGCLabel { visible: _ev.samples > 0; text: "最大偏差：" + _ev.maxDevM.toFixed(2) + " m（容許 ±" + _ev.latTolM + " m）｜RMS：" + _ev.rmsDevM.toFixed(2) + " m" }
                    QGCLabel { visible: _ev.samples > 0; text: "通過中心：" + (_ev.centerPassed ? "是" : "否") + "（最近 " + _ev.centerMinDistM.toFixed(2) + " m）" }
                    QGCLabel { visible: _ev.samples > 0; text: "返航落地：" + (_ev.rtlCompleted ? "完成" : "未完成") + "（距 Home " + _ev.finalDistToHomeM.toFixed(2) + " m）" }
                    QGCLabel { visible: FdeFigure8Sim.lastReportDir !== ""; text: "報告已存：" + FdeFigure8Sim.lastReportDir; font.pointSize: ScreenTools.smallFontPointSize; Layout.maximumWidth: _fw * 50; wrapMode: Text.WrapAnywhere }
                    QGCLabel { visible: _ev.samples > 0; text: _ev.label; font.pointSize: ScreenTools.smallFontPointSize; Layout.maximumWidth: _fw * 50; wrapMode: Text.WordWrap }
                }
            }

            // ---- 紀錄 ----
            QGCLabel { text: "執行紀錄"; font.bold: true }
            Rectangle {
                Layout.fillWidth: true; Layout.preferredHeight: _fh * 12
                color: "#1e2226"; radius: 4
                ListView {
                    id: logView
                    anchors.fill: parent; anchors.margins: _fw * 0.5
                    clip: true
                    model: FdeFigure8Sim.log
                    delegate: QGCLabel { required property string modelData; text: modelData; font.pointSize: ScreenTools.smallFontPointSize }
                    onCountChanged: positionViewAtEnd()
                }
            }
        }
    }
}
