// FDE-QGC V2｜浮動面板：八字飛行考核（訓練輔助評分；不能取代民航局正式考試）
// 兩種模式：手動考核（真機／遙控器手動飛，只讀遙測打分）、自動八字（SITL，FdeFigure8AutoControls）
// 使用方式：先把飛機停在八字中心交叉點、機頭沿切線方向（前進方向），按「開始八字飛行」記錄；
//           左右兩圈的圓心在機頭方向的左右兩側各 R 公尺處，兩圈都通過交叉點。
// 評分公式（2026-11-22 改為與 HQGC v2.3.0「八字考核」完全相同；自動八字的 C++ 評分 Figure8HqgcScore.h 也用同一套）：
//   每 0.2 秒取樣，與上一取樣點相距 0.02～20 m 才計入；只在「已解鎖且離地 1 m 以上、已到達目標高度」時取樣（FDE 加的起飛保護）。
//   軌跡誤差＝|到較近圓心距離 − R|、高度誤差＝|高度 − 起點高度|、航向誤差＝「航跡方向」與該點切線夾角、速度合規＝0.3～3 m/s。
//   完成兩圈＝左右各 ≥20 取樣且總距離 ≥ R·π·3.2；完成且回到交叉點 0.8 m 內自動結束。
//   評分制：35·(1−平均軌跡誤差/2.5)+20·(1−最大高度誤差/2)+15·速度合規率+15·(1−平均航向誤差/60)+完成10+用時≤180s 5 分。
//   合格制：完成兩圈、最大軌跡誤差 ≤2 m、最大高度誤差 ≤1 m、速度合規 ≥90%、平均航向誤差 ≤30°、用時 ≤180 s。
// 本面板只讀遙測、不送任何指令。
import QtCore
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtPositioning

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

FdeFloatingPanel {
    id: root
    title: "八字飛行考核"
    icon: "∞"
    panelKey: "figure8Exam"
    defaultShown: false
    defaultRelX: 0.02
    defaultRelY: 0.30
    headerNote: running ? ("計時 " + Math.round(elapsed) + " s") : ""
    footerNote: "訓練輔助評分，不能取代民航局正式考試"

    property var _v: QGroundControl.multiVehicleManager.activeVehicle

    // ---- 評分標準（可調，記憶在 QSettings）----
    Settings {
        id: cfg
        category: "FDE/Figure8Exam"
        property real radius: 6          // 標準圓半徑（直徑 12 m）
        property real tol: 2             // 軌跡容許偏差 ±2 m（內圈 R-2、外圈 R+2）
        property real altTol: 1          // 高度容許 ±1 m
        property real vMin: 0.3          // 速度下限 m/s
        property real vMax: 3            // 速度上限 m/s
        property real hdgTol: 30         // 航向偏差上限（度）
        property real timeLimit: 180     // 時限（秒）
        property real hDist: 6           // 起降點 H 到八字交叉點 P4 的距離（台灣術科：P4 在 H 正前方 6 m；0＝直接從交叉點開始）
        property int  judgeMode: 0       // 0＝合格制、1＝計分制
        property int  panelMode: 0       // 0＝手動考核（真機／遙控器，只讀打分）、1＝自動八字（SITL）
    }

    // ---- 考核狀態 ----
    property bool running: false
    property bool finished: false
    property var  center: QtPositioning.coordinate()
    property real axisHdg: 0             // 開始時的機頭方向＝前進軸
    property real targetAlt: NaN         // 目標高度（相對高度）
    property real elapsed: 0
    property real _tStart: 0
    property bool _reached: false      // 是否已到達目標高度（到達後才開始計分）
    property bool _entered: false      // 是否已從 H 飛到交叉點（到達後才開始計分）
    property var  approach: []           // H → 交叉點這段的航跡（不計分，只畫圖）
    property var  track: []              // 考核座標系 [x, y]（x 向右、y 向前，單位 m）
    property var  st: ({})               // 統計值

    function resetStats() {
        st = { n: 0, devSum: 0, devMax: 0, inBand: 0, altMax: 0, hdgSum: 0, spdOk: 0, dist: 0,
               nL: 0, nR: 0, lastX: NaN, lastY: NaN }
        track = []
        elapsed = 0
    }
    Component.onCompleted: resetStats()

    // 開始：飛機停在起降點 H、機頭朝前（朝交叉點）；交叉點 P4＝H 正前方 hDist 公尺（台灣術科 6 m）。
    // hDist＝0 時沿用舊做法：目前位置就是交叉點。（selftest 可指定軸向與目標高度）
    function start(axis, alt) {
        if (!_v || !_v.coordinate.isValid) { return }
        resetStats()
        axisHdg = (axis !== undefined && !isNaN(axis)) ? axis : _v.heading.rawValue
        center = cfg.hDist > 0 ? _v.coordinate.atDistanceAndAzimuth(cfg.hDist, axisHdg) : _v.coordinate
        _entered = cfg.hDist <= 0
        approach = []
        targetAlt = (alt !== undefined && !isNaN(alt)) ? alt : (_v.altitudeRelative.rawValue > 1 ? _v.altitudeRelative.rawValue : NaN)
        _tStart = 0
        _reached = false
        finished = false
        running = true
    }
    function stop() { running = false; finished = st.n > 0; reportSelfTest() }
    function resetAll() { running = false; finished = false; approach = []; resetStats() }

    // 地理座標 → 考核座標系
    function toLocal(c) {
        const d = center.distanceTo(c)
        const az = center.azimuthTo(c) * Math.PI / 180
        const e = d * Math.sin(az), n = d * Math.cos(az)
        const h = axisHdg * Math.PI / 180
        return [e * Math.cos(h) - n * Math.sin(h), e * Math.sin(h) + n * Math.cos(h)]
    }
    function wrap180(a) { a = (a + 540) % 360 - 180; return a }

    // ---- 取樣 ----
    Timer {
        interval: 200; repeat: true; running: root.running   // HQGC：200 ms 取樣
        onTriggered: root.sample()
    }
    function sample() {
        if (!_v || !_v.armed || isNaN(_v.altitudeRelative.rawValue) || _v.altitudeRelative.rawValue < 1) { return }
        // 尚未到達目標高度（例如從地面開始記錄、仍在爬升）時不計分，避免把起飛爬升算成高度偏差
        if (!isNaN(targetAlt) && !_reached) {
            if (Math.abs(_v.altitudeRelative.rawValue - targetAlt) > cfg.altTol) { return }
            _reached = true
        }
        // 從 H 飛向交叉點的這段不計分；到交叉點 1 m 內才開始計時、計分
        if (!_entered) {
            const q = toLocal(_v.coordinate)
            const a = approach.slice(); a.push([q[0], q[1]]); approach = a
            canvas.requestPaint()
            if (Math.hypot(q[0], q[1]) > 1.0) { return }
            _entered = true
            targetAlt = _v.altitudeRelative.rawValue   // 以到達交叉點時的高度為基準（同 HQGC 起點高度）
        }
        const now = Date.now() / 1000
        if (_tStart === 0) { _tStart = now }
        elapsed = now - _tStart
        if (isNaN(targetAlt)) { targetAlt = _v.altitudeRelative.rawValue }
        const R = cfg.radius
        const p = toLocal(_v.coordinate)
        const x = p[0], y = p[1]
        const s = Object.assign({}, st)
        // HQGC：與上一取樣點距離 0.02～20 m 才計入（第一點以交叉點 (0,0) 為前一點）
        const px = isNaN(s.lastX) ? 0 : s.lastX, py = isNaN(s.lastY) ? 0 : s.lastY
        const seg = Math.hypot(x - px, y - py)
        if (seg < 0.02 || seg > 20) { return }
        const dL = Math.hypot(x + R, y), dR = Math.hypot(x - R, y)
        const left = dL <= dR
        const dev = Math.abs((left ? dL : dR) - R)
        s.n++; s.devSum += dev; s.devMax = Math.max(s.devMax, dev); if (dev <= cfg.tol) { s.inBand++ }
        s.altMax = Math.max(s.altMax, Math.abs(_v.altitudeRelative.rawValue - targetAlt))
        const gs = _v.groundSpeed.rawValue
        if (gs >= cfg.vMin && gs <= cfg.vMax) { s.spdOk++ }
        // HQGC：航向誤差用「航跡方向」（上一點→本點）與切線的夾角，不用機頭方向
        const cx = left ? -R : R
        const trackAng = Math.atan2(x - px, y - py) * 180 / Math.PI
        const radialAng = Math.atan2(x - cx, y) * 180 / Math.PI
        const e1 = Math.abs(wrap180(trackAng - (radialAng + 90))), e2 = Math.abs(wrap180(trackAng - (radialAng - 90)))
        s.hdgSum += Math.min(e1, e2)
        if (left) { s.nL++ } else { s.nR++ }
        s.dist += seg
        s.lastX = x; s.lastY = y
        // 重新指定新物件／新陣列，畫面綁定才會更新（同一個參考不會觸發通知）
        st = Object.assign({}, s)
        const t = track.slice(); t.push([x, y]); track = t
        canvas.requestPaint()
        // 自動結束：完成兩圈且回到交叉點 0.8 m 內（HQGC），或超過時限
        if ((root.loopsDone && Math.hypot(x, y) <= 0.8) || elapsed > cfg.timeLimit) {
            stop()
        }
    }

    // ---- 結果 ----
    readonly property real avgDev: st.n ? st.devSum / st.n : NaN
    readonly property real avgHdg: st.n ? st.hdgSum / st.n : NaN
    readonly property real spdRate: st.n ? st.spdOk / st.n * 100 : NaN
    // HQGC：左右各 ≥20 取樣且總距離 ≥ R·π·3.2 才算完成兩圈
    readonly property bool _manual: cfg.panelMode === 0
    readonly property bool loopL: (st.nL || 0) >= 20
    readonly property bool loopR: (st.nR || 0) >= 20
    readonly property bool loopsDone: loopL && loopR && (st.dist || 0) >= cfg.radius * Math.PI * 3.2
    readonly property var  checks: [
        { k: "八字軌跡完成", ok: loopsDone },
        { k: "水平偏差 ±" + cfg.tol + " m", ok: st.devMax <= cfg.tol },
        { k: "高度偏差", ok: st.altMax <= cfg.altTol },
        { k: "速度合規率 ≥90%", ok: spdRate >= 90 },
        { k: "航向偏差", ok: avgHdg <= cfg.hdgTol },
        { k: "用時", ok: elapsed <= cfg.timeLimit }
    ]
    // HQGC 評分制（連續計分，滿分 100）
    readonly property int score: {
        if (!st.n) { return 0 }
        return Math.round(Math.max(0, 35 * (1 - avgDev / 2.5)) + Math.max(0, 20 * (1 - st.altMax / 2.0))
                          + 15 * (spdRate / 100) + Math.max(0, 15 * (1 - avgHdg / 60))
                          + (loopsDone ? 10 : 0) + (elapsed <= cfg.timeLimit ? 5 : 0))
    }
    readonly property string failureReasons: checks.filter(c => !c.ok).map(c => c.k).join("、")
    // 記錄中只顯示「評分中」，結束後才給判定，避免學員飛到一半看到「不合格」
    readonly property string verdict: !st.n ? "--" : running ? "評分中" : (cfg.judgeMode === 0 ? (checks.every(c => c.ok) ? "合格" : "不合格") : (score + " 分"))

    function fmt(v, d) { return (v === undefined || isNaN(v)) ? "--" : Number(v).toFixed(d) }

    // 自我測試時把結果寫入紀錄
    function reportSelfTest() {
        if (FdeSelfTest.pages.length === 0) { return }
        FdeSelfTest.log("exam result verdict=" + verdict + " score=" + score + " samples=" + st.n + " avgDev=" + fmt(avgDev, 2) + " maxDev=" + fmt(st.devMax, 2)
                        + " inBand=" + fmt(st.n ? st.inBand / st.n * 100 : NaN, 0) + "% altMax=" + fmt(st.altMax, 2) + " avgHdg=" + fmt(avgHdg, 1)
                        + " spdRate=" + fmt(spdRate, 0) + "% dist=" + fmt(st.dist, 1) + " time=" + fmt(elapsed, 1) + " loopL=" + loopL + "(" + st.nL + ") loopR=" + loopR + "(" + st.nR + ") done=" + loopsDone + " reasons=" + failureReasons)
    }
    Connections {
        target: FdeSelfTest
        function onCommandIssued(command) {
            const p = command.split(":")
            if (p[0] !== "exam") { return }
            if (p[1] === "show") { root.setShown(true) }
            else if (p[1] === "radius") { cfg.radius = Number(p[2]) }
            else if (p[1] === "mode") { cfg.panelMode = Number(p[2]) }
            else if (p[1] === "hdist") { cfg.hDist = Number(p[2]); canvas.requestPaint() }
            else if (p[1] === "start") { root.start(Number(p[2]), Number(p[3])) }
            else if (p[1] === "stop") { root.stop() }
            else if (p[1] === "report") { root.reportSelfTest() }
        }
    }

    // ---- 模式切換：手動考核／自動八字 ----
    RowLayout {
        spacing: _fw * 0.4
        Repeater {
            model: ["手動考核（真機／遙控器）", "自動八字（SITL）"]
            delegate: Rectangle {
                required property string modelData
                required property int index
                objectName: "fdeExamMode" + index
                Layout.preferredWidth: _fw * 30; Layout.preferredHeight: _fh * 1.6; radius: height / 2
                color: cfg.panelMode === index ? "#ffe066" : "#2b3035"
                QGCLabel { anchors.centerIn: parent; text: modelData; font.bold: true; color: cfg.panelMode === index ? "#1b1b1b" : "white" }
                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; enabled: !root.running; onClicked: cfg.panelMode = index }
            }
        }
    }
    FdeFigure8AutoControls { visible: !root._manual }

    // ---- 版面（手動考核）----
    RowLayout {
        visible: root._manual
        spacing: _fw * 0.6
        QGCLabel { text: "判定方式"; color: "#adb5bd" }
        QGCComboBox { model: ["合格制", "計分制"]; currentIndex: cfg.judgeMode; onActivated: (i) => cfg.judgeMode = i; Layout.preferredWidth: _fw * 11 }
        QGCLabel { text: "半徑"; color: "#adb5bd" }
        QGCTextField { text: cfg.radius; Layout.preferredWidth: _fw * 5; enabled: !root.running; onEditingFinished: { const v = Number(text); if (v >= 3 && v <= 50) { cfg.radius = v; canvas.requestPaint() } else { text = cfg.radius } } }
        QGCLabel { text: "m　容許 ±"; color: "#adb5bd" }
        QGCTextField { text: cfg.tol; Layout.preferredWidth: _fw * 4; enabled: !root.running; onEditingFinished: { const v = Number(text); if (v > 0 && v <= 10) { cfg.tol = v; canvas.requestPaint() } else { text = cfg.tol } } }
        QGCLabel { text: "m　H→P4"; color: "#adb5bd" }
        QGCTextField { text: cfg.hDist; Layout.preferredWidth: _fw * 4; enabled: !root.running; onEditingFinished: { const v = Number(text); if (v >= 0 && v <= 30) { cfg.hDist = v; canvas.requestPaint() } else { text = cfg.hDist } } }
        QGCLabel { text: "m　" + Math.round(root.elapsed) + " / " + cfg.timeLimit + " s"; color: "white" }
    }
    QGCLabel {
        visible: root._manual
        Layout.preferredWidth: _fw * 62
        wrapMode: Text.WordWrap
        font.pointSize: ScreenTools.smallFontPointSize
        color: "#adb5bd"
        text: (cfg.hDist > 0 ? "先將飛機停在起降點 H、機頭朝前（朝交叉點 P4），按「開始八字飛行」；P4 在 H 正前方 " + cfg.hDist + " m，飛到 P4 才開始計分（H→P4 不計分）。"
                             : "先將飛機置於八字中心交叉點、機頭沿切線方向，再按「開始八字飛行」。") + "標準直徑 " + (cfg.radius * 2) + " m（半徑 " + cfg.radius + " m），"
            + "綠色帶為允許範圍（內圈 " + (cfg.radius - cfg.tol) + " m、外圈 " + (cfg.radius + cfg.tol) + " m）；紅線為實際航跡。"
            + "參考：時限 " + cfg.timeLimit + " s、高度 ±" + cfg.altTol + " m、速度 " + cfg.vMin + "～" + cfg.vMax + " m/s、航向偏差 ≤" + cfg.hdgTol + "°。"
    }

    // 八字軌跡圖：考核座標系（x 右、y 前，前方朝畫面上方）
    Canvas {
        id: canvas
        visible: root._manual
        Layout.preferredWidth: _fw * 62
        Layout.preferredHeight: _fw * 34
        onPaint: {
            const ctx = getContext("2d")
            ctx.reset()
            ctx.fillStyle = "#1a2530"; ctx.fillRect(0, 0, width, height)
            const R = cfg.radius, tol = cfg.tol
            const hD = Math.max(0, cfg.hDist)
            const k = Math.min(width / (4 * R + 2 * tol + 2), height / (2 * R + 2 * tol + 2 + hD))   // 像素／公尺（含 H 點）
            const ox = width / 2, oy = height / 2 - hD * k / 2
            const P = (x, y) => [ox + x * k, oy - y * k]
            ;[-R, R].forEach(cx => {
                const c = P(cx, 0)
                // 允許範圍帶（外圈到內圈）
                ctx.beginPath(); ctx.arc(c[0], c[1], (R + tol) * k, 0, Math.PI * 2); ctx.arc(c[0], c[1], Math.max(0, R - tol) * k, 0, Math.PI * 2, true)
                ctx.fillStyle = "rgba(81,207,102,0.18)"; ctx.fill()
                ctx.strokeStyle = "#4dabf7"; ctx.lineWidth = 3
                ctx.beginPath(); ctx.arc(c[0], c[1], (R + tol) * k, 0, Math.PI * 2); ctx.stroke()
                ctx.beginPath(); ctx.arc(c[0], c[1], Math.max(0, R - tol) * k, 0, Math.PI * 2); ctx.stroke()
                // 標準軌跡（白色虛線）
                ctx.setLineDash([6, 6]); ctx.strokeStyle = "white"; ctx.lineWidth = 2
                ctx.beginPath(); ctx.arc(c[0], c[1], R * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
            })
            // 起降點 H（交叉點正後方 hDist）與 H→P4 連線
            if (hD > 0) {
                const h = P(0, -hD), o2 = P(0, 0)
                ctx.setLineDash([4, 4]); ctx.strokeStyle = "#ffe066"; ctx.lineWidth = 1.5
                ctx.beginPath(); ctx.moveTo(h[0], h[1]); ctx.lineTo(o2[0], o2[1]); ctx.stroke(); ctx.setLineDash([])
                ctx.fillStyle = "#ffe066"; ctx.beginPath(); ctx.arc(h[0], h[1], 9, 0, Math.PI * 2); ctx.fill()
                ctx.fillStyle = "#1b1b1b"; ctx.font = "bold 12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("H", h[0], h[1])
                ctx.fillStyle = "#ffe066"; ctx.textAlign = "left"; ctx.font = "11px sans-serif"; ctx.fillText(hD + " m", h[0] + 12, (h[1] + o2[1]) / 2)
                if (root.approach.length > 1) {
                    ctx.strokeStyle = "#adb5bd"; ctx.lineWidth = 1.5; ctx.beginPath()
                    root.approach.forEach((p, i) => { const q = P(p[0], p[1]); if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]) })
                    ctx.stroke()
                }
            }
            // 交叉點 P4
            const o = P(0, 0); ctx.fillStyle = "#ff922b"; ctx.beginPath(); ctx.arc(o[0], o[1], 5, 0, Math.PI * 2); ctx.fill()
            ctx.fillStyle = "#ff922b"; ctx.font = "11px sans-serif"; ctx.textAlign = "left"; ctx.fillText("P4", o[0] + 8, o[1] - 6)
            // 實際航跡
            if (root.track.length > 1) {
                ctx.strokeStyle = "#ff4d4f"; ctx.lineWidth = 2.5; ctx.beginPath()
                root.track.forEach((p, i) => { const q = P(p[0], p[1]); if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]) })
                ctx.stroke()
            }
            // 目前飛機位置與機頭方向（紅色三角形）
            if (root._v && root._v.coordinate.isValid && root.center.isValid) {
                const lp = root.toLocal(root._v.coordinate), q = P(lp[0], lp[1])
                const h = (root._v.heading.rawValue - root.axisHdg) * Math.PI / 180
                ctx.save(); ctx.translate(q[0], q[1]); ctx.rotate(h)
                ctx.fillStyle = "#ff4d4f"; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(6, 7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill()
                ctx.restore()
            }
        }
    }

    // 結果表
    GridLayout {
        visible: root._manual
        columns: 4
        columnSpacing: _fw * 2
        rowSpacing: 2
        component Res: Column {
            property string k
            property string v
            property bool ok: true
            QGCLabel { text: k; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
            QGCLabel { text: v; color: (v === "--" || ok) ? "white" : "#ff6b6b"; font.bold: true }
        }
        Res { k: "判定結果"; v: root.verdict; ok: root.verdict !== "不合格" && !(cfg.judgeMode === 1 && !root.running && root.score < 60) }   // 計分制 60 分以下標紅
        Res { k: "平均／最大軌跡偏差"; v: root.fmt(root.avgDev, 2) + "／" + root.fmt(root.st.n ? root.st.devMax : NaN, 2) + (root.st.n ? " m" : ""); ok: root.checks[1].ok }
        Res { k: "最大高度偏差"; v: root.fmt(root.st.n ? root.st.altMax : NaN, 2) + (root.st.n ? " m" : ""); ok: root.checks[2].ok }
        Res { k: "平均航向偏差"; v: root.fmt(root.avgHdg, 1) + (root.st.n ? "°" : ""); ok: root.checks[4].ok }
        Res { k: "速度合規率"; v: root.fmt(root.spdRate, 0) + (root.st.n ? "%" : ""); ok: root.checks[3].ok }
        Res { k: "飛行距離"; v: root.fmt(root.st.dist, 1) + " m" }
        Res { k: "用時"; v: Math.round(root.elapsed) + " s"; ok: root.checks[5].ok }
        Res { k: "八字軌跡完成"; v: "左圈" + (root.loopL ? "有" : "無") + "　右圈" + (root.loopR ? "有" : "無") + "　" + (root.loopsDone ? "完成" : "未完成"); ok: root.checks[0].ok }
        Res { k: "未通過原因"; v: root.st.n && !root.running && root.failureReasons !== "" ? root.failureReasons : "--"; ok: false }
    }

    RowLayout {
        visible: root._manual
        spacing: _fw * 0.6
        QGCButton { text: root.running ? "結束記錄" : "開始八字飛行"; primary: !root.running; enabled: !!root._v; onClicked: root.running ? root.stop() : root.start() }
        QGCButton { text: "重置"; onClicked: { root.resetAll(); canvas.requestPaint() } }
        QGCLabel { text: root.running ? "記錄中（已解鎖且離地 1 m 以上才取樣）" : (root.finished ? "已結束" : "未開始"); color: root.running ? "#51cf66" : "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
    }
}
