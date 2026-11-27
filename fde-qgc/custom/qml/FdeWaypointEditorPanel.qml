// FDE-QGC｜航線規劃頁「航點編輯器」——版面依華科爾（WKGCS）航線規劃面板的分區與欄位順序重做（FDE 自行實作，未使用其程式或圖檔）
// 右側直排圖示切換四個面板：
//   ☰ 航點列表：每列「編號圓圈＋高度／航向／速度｜轉彎／懸停／角度」，點一列進入「N號航點」。
//   N號航點　：基礎設置（經度⇄、緯度⇄、高度、方位角、相對距離）＋高級設置（轉彎方式、懸停、水平速度、航向）。
//   ◫ 航線設置：起飛點設置（經緯度、起飛高度）＋基礎設置（航線高度、返航高度、返航速度、水平速度、爬升速度、下降速度、航線懸停）
//              ＋高級設置（高度模式、循環行為、航線閉合、轉彎模式、起始點、完成動作）＋航線平移（參考點、經緯度、步進值、方向鍵）＋航線旋轉
//              ＋航線資訊、脫鉤投放、地理圍欄（2026-11-22 由原「航線快捷」面板併入，該面板已移除）。
//   ∩ 相對座標編輯器：基準點、角度類型、角度數值、相對距離＋生成方式（追加／插入）、插入位置；按「添加」或空白鍵新增航點。
//   ⊞ 模板編輯器：圓形／弓形／星形。
// 每個數值欄位都有「−」「＋」按鈕依步進值調整，也可直接輸入；按 Enter 或離開欄位即套用。
// 底部：下載航點（從飛控讀回）、上傳航點（寫入飛控，會先跳確認）。
// 方位角＝真北順時針；距離與座標換算用 WGS84 Vincenty（FdeWaypointTool）。
// 安全：除「上傳航點」外都只改規劃頁上的計畫；返航高度、返航速度、爬升／下降速度是飛控參數，需連線且未解鎖才可寫入。
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQuick.Layouts
import QtPositioning

import QGroundControl
import QGroundControl.Controls
import QGroundControl.FactControls
import FDE.Tools

Rectangle {
    id: root

    FdeWaypointTool { id: tool }

    property var planMasterController
    property bool expanded: true
    property int view: 0                // 0 航點列表、1 單點、2 航線設置、3 相對座標、4 模板
    property int sel: 0
    // 選取的航點同步到地圖：QGC 會把它標示為目前項目（地圖上放大亮起、官方面板展開該項）
    onSelChanged: _syncMapSel()
    function _syncMapSel() { const w = wps[sel]; if (_mc && w) { _mc.setCurrentPlanViewSeqNum(w.no, true) } }
    property int tplKind: 0             // 0 圓形、1 弓形、2 星形
    property bool dms: false            // 經緯度以「度分秒」顯示（⇄ 切換）
    property string message: ""

    readonly property var _mc: planMasterController ? planMasterController.missionController : null
    readonly property var _gfc: planMasterController ? planMasterController.geoFenceController : null
    readonly property var _v: QGroundControl.multiVehicleManager.activeVehicle
    readonly property bool _paramsReady: !!_v && _v.parameterManager.parametersReady
    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property color _bg: "#1c1f23"
    readonly property color _sec: "#24282d"

    property var wps: []
    property var home: QtPositioning.coordinate()
    // 航線設置的目前值（畫面顯示用）
    property var route: ({ takeoffAlt: NaN, alt: NaN, spd: NaN, hold: NaN, loop: 0, closed: false, turn: 0, finish: 0 })

    width: _fw * 40 + strip.width
    height: expanded ? (parent ? Math.min(_fh * 40, parent.height - y - _fh) : _fh * 40) : header.height
    radius: _fw * 0.5
    color: _bg
    border.color: "#3a4048"
    clip: true

    // ================= 小工具 =================
    function fmt(v, d) { return (v === undefined || v === null || !isFinite(v)) ? "--" : Number(v).toFixed(d) }
    function _isWp(it) { return it && it.specifiesCoordinate && !it.isStandaloneCoordinate }
    function dest(lat, lon, d, az) { const r = tool.direct(lat, lon, d, az); return r.ok ? QtPositioning.coordinate(r.lat, r.lon) : QtPositioning.coordinate() }
    function setCoord(it, c) { if (c.isValid) { it.coordinate = QtPositioning.coordinate(c.latitude, c.longitude, it.coordinate.altitude) } }
    // 度 → 度分秒字串（顯示用）
    function toDms(v, pos, neg) {
        if (v === undefined || !isFinite(v)) { return "--" }
        const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60
        return d + "°" + m + "′" + s.toFixed(2) + "″" + (v >= 0 ? pos : neg)
    }
    // 飛控參數存取（需連線）
    Loader { id: ctlLoader; active: root._paramsReady; sourceComponent: Component { FactPanelController { } } }
    function pf(name) {
        const c = ctlLoader.item
        return c && c.parameterExists(-1, name) ? { fact: c.getParameterFact(-1, name, false), name: name } : null
    }
    // ArduPilot 4.7 起參數改用公尺制新名稱（RTL_ALT_M、WP_SPD_UP…），舊版為公分制；兩種都支援
    function _pDef(kind) {
        const defs = {
            rtlAlt: [["RTL_ALT_M", 1], ["RTL_ALT", 0.01]],
            rtlSpd: [["RTL_SPEED_MS", 1], ["RTL_SPEED", 0.01]],
            up:     [["WP_SPD_UP", 1], ["WPNAV_SPEED_UP", 0.01]],
            dn:     [["WP_SPD_DN", 1], ["WPNAV_SPEED_DN", 0.01]]
        }
        for (const d of defs[kind]) { const p = pf(d[0]); if (p) { return { p: p, scale: d[1] } } }
        return null
    }
    function paramValue(kind) { const p = _pDef(kind); return p ? Number(p.p.fact.rawValue) * p.scale : NaN }
    function setParam(kind, v, label) {
        if (!_paramsReady) { message = label + "是飛控參數：請先連線飛控"; return }
        if (_v.armed) { message = "飛機已解鎖，不可修改" + label; return }
        if (!(v >= 0)) { message = label + "不可為負數"; return }
        const p = _pDef(kind)
        if (!p) { message = "此飛控沒有" + label + "參數"; return }
        p.p.fact.rawValue = v / p.scale
        message = label + "已寫入飛控參數 " + p.p.name + "＝" + (v / p.scale)
    }

    // ================= 資料快照 =================
    function refresh() {
        if (!_mc) { wps = []; return }
        home = _mc.plannedHomePosition
        const out = []
        let prev = home, takeoffAlt = NaN
        for (let i = 1; i < _mc.visualItems.count; i++) {
            const it = _mc.visualItems.get(i)
            if (it.isTakeoffItem && it.altitude) { takeoffAlt = Number(it.altitude.value) }
            if (!_isWp(it) || it.isTakeoffItem) { continue }
            const c = it.coordinate
            let d = NaN, az = NaN
            if (prev && prev.isValid && c.isValid) {
                const r = tool.inverse(prev.latitude, prev.longitude, c.latitude, c.longitude)
                if (r.ok) { d = r.distance; az = ((r.bearing % 360) + 360) % 360; if (az >= 359.95) { az = 0 } }   // 359.99… 顯示成 0°
            }
            const simple = it.isSimpleItem
            const ss = simple ? it.speedSection : null
            out.push({
                // no：與地圖標號相同的任務序號（起飛點 H＝0、起飛＝1，第一個航點通常是 2）
                no: it.sequenceNumber, vi: i, item: it, lat: c.latitude, lon: c.longitude,
                alt: simple && it.altitude ? Number(it.altitude.value) : NaN,
                dist: d, az: az,
                hold: simple && (it.command === 16 || it.command === 82) ? tool.itemParam(it, 1) : NaN,
                yaw: simple && it.command === 16 ? tool.itemParam(it, 4) : NaN,
                spd: ss && ss.specifyFlightSpeed ? ss.flightSpeed.rawValue : NaN,
                turn: simple && it.command === 82 ? 1 : 0
            })
            prev = c
        }
        wps = out
        if (sel >= wps.length) { sel = Math.max(0, wps.length - 1) }
        const si = _mc.visualItems.count > 0 ? _mc.visualItems.get(0) : null
        route = {
            takeoffAlt: takeoffAlt,
            alt: wps.length ? wps[0].alt : NaN,
            spd: si && si.speedSection && si.speedSection.specifyFlightSpeed ? si.speedSection.flightSpeed.rawValue : NaN,
            hold: wps.length ? wps[0].hold : NaN,
            loop: _loopCount(), closed: _isClosed(),
            turn: wps.length && wps.every(w => w.turn === 1) ? 1 : 0,
            finish: _finishAction()
        }
    }
    function refNames() { const a = ["起飛點"]; for (const w of wps) { a.push("坐標" + w.no) }; return a }
    function refCoord(k) { return k === 0 ? home : (wps[k - 1] ? QtPositioning.coordinate(wps[k - 1].lat, wps[k - 1].lon) : QtPositioning.coordinate()) }
    function _lastItem() { return _mc && _mc.visualItems.count > 1 ? _mc.visualItems.get(_mc.visualItems.count - 1) : null }
    function _loopCount() { const it = _lastItem(); return it && it.isSimpleItem && it.command === 177 ? Math.round(tool.itemParam(it, 2)) : 0 }
    function _isClosed() {
        if (wps.length < 3) { return false }
        const a = wps[0], b = wps[wps.length - 1]
        const r = tool.inverse(a.lat, a.lon, b.lat, b.lon)
        return r.ok && r.distance < 0.05
    }
    function _finishAction() {
        for (let i = _mc.visualItems.count - 1; i >= 1; i--) {
            const it = _mc.visualItems.get(i)
            if (!it.isSimpleItem) { continue }
            if (it.command === 20) { return 0 }       // 返航 RTL
            if (it.command === 21) { return 1 }       // 降落 LAND
            if (it.command !== 177) { return 2 }      // 懸停（沒有結束指令）
        }
        return 2
    }

    // ================= 單點修改 =================
    // field：lat／lon／alt／az／dist／hold／spd／yaw
    function setField(k, field, value) {
        const w = wps[k]; if (!w) { return }
        const it = w.item
        if (field === "lat" || field === "lon") {
            const lat = field === "lat" ? value : w.lat, lon = field === "lon" ? value : w.lon
            if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) { message = "經緯度不合法"; return }
            setCoord(it, QtPositioning.coordinate(lat, lon))
        } else if (field === "az" || field === "dist") {
            const az = field === "az" ? ((value % 360) + 360) % 360 : w.az
            const d = field === "dist" ? value : w.dist
            if (!(d >= 0 && d <= 10000)) { message = "相對距離需 0～10000 m"; return }
            const prev = refCoord(k)   // 上一點（第 1 點為起飛點）
            if (!prev.isValid) { message = "沒有起飛點座標，無法用方位角／距離推算"; return }
            setCoord(it, dest(prev.latitude, prev.longitude, d, isFinite(az) ? az : 0))
        } else if (field === "alt") {
            if (!(value >= 0 && value <= 500)) { message = "高度需 0～500 m"; return }
            if (it.altitude) { it.altitude.value = value }
        } else if (field === "hold") {
            if (!(value >= 0 && value <= 600)) { message = "懸停需 0～600 秒"; return }
            tool.setItemParam(it, 1, value)
        } else if (field === "yaw") {
            tool.setItemParam(it, 4, ((value % 360) + 360) % 360)
        } else if (field === "spd") {
            const ss = it.speedSection; if (!ss) { return }
            if (!isFinite(value) || value <= 0) { ss.specifyFlightSpeed = false }
            else if (value > 20) { message = "水平速度需 0～20 m/s"; return }
            else { ss.specifyFlightSpeed = true; ss.flightSpeed.value = value }
        }
        message = w.no + "號航點已更新（尚未上傳）"
        refresh()
    }
    // 轉彎方式：0 定點轉彎（一般航點，到點停下再轉）、1 協調轉彎（樣條航點，不停直接轉）
    function _setCmd(w, mode) {
        const hold = w.hold
        w.item.command = mode === 1 ? 82 : 16
        if (isFinite(hold)) { tool.setItemParam(w.item, 1, hold) }
    }
    function setTurn(k, mode) {
        const w = wps[k]; if (!w || !w.item.isSimpleItem) { return }
        _setCmd(w, mode)
        message = w.no + "號航點轉彎方式：" + (mode === 1 ? "協調轉彎" : "定點轉彎")
        refresh()
    }
    function removeWp(k) {
        const w = wps[k]; if (!w) { return }
        _mc.removeVisualItem(w.vi)
        message = "已刪除" + w.no + "號航點（尚未上傳）"
        view = 0
        refresh()
    }

    // ================= 航線設置 =================
    function setRoute(field, value) {
        if (!_mc) { return }
        if (field === "takeoffAlt") {
            let done = false
            for (let i = 1; i < _mc.visualItems.count; i++) {
                const it = _mc.visualItems.get(i)
                if (it.isTakeoffItem && it.altitude) { it.altitude.value = value; done = true }
            }
            message = done ? "起飛高度 " + value + " m（尚未上傳）" : "此航線沒有起飛項目（可在官方工具列加入「起飛」）"
        } else if (field === "alt") {
            if (!(value >= 0 && value <= 500)) { message = "航線高度需 0～500 m"; return }
            for (const w of wps) { if (w.item.isSimpleItem && w.item.altitude) { w.item.altitude.value = value } }
            message = "全部航點高度 " + value + " m（尚未上傳）"
        } else if (field === "hold") {
            if (!(value >= 0 && value <= 600)) { message = "航線懸停需 0～600 秒"; return }
            for (const w of wps) { if (w.item.isSimpleItem && (w.item.command === 16 || w.item.command === 82)) { tool.setItemParam(w.item, 1, value) } }
            message = "全部航點懸停 " + value + " 秒（尚未上傳）"
        } else if (field === "spd") {
            const si = _mc.visualItems.get(0)
            if (!(value > 0 && value <= 20)) { message = "水平速度需 0～20 m/s"; return }
            if (si && si.speedSection) { si.speedSection.specifyFlightSpeed = true; si.speedSection.flightSpeed.value = value }
            message = "任務水平速度 " + value + " m/s（尚未上傳）"
        }
        refresh()
    }
    // 循環行為：在最後加 DO_JUMP（177）跳回第 1 個航點，param2＝重複次數；0＝不循環（刪除）
    function setLoop(times) {
        const last = _lastItem()
        if (last && last.isSimpleItem && last.command === 177) { _mc.removeVisualItem(_mc.visualItems.count - 1) }
        if (times > 0 && wps.length) {
            const it = _mc.insertSimpleMissionItem(QtPositioning.coordinate(wps[0].lat, wps[0].lon), _mc.visualItems.count, false)
            if (it) { it.command = 177; tool.setItemParams(it, wps[0].item.sequenceNumber, times) }
        }
        message = times > 0 ? "循環 " + times + " 次（DO_JUMP 回到 " + wps[0].no + " 號航點）" : "不循環"
        refresh()
    }
    // 航線閉合：最後加一個與第 1 點同座標的航點；取消時刪除該點
    function setClosed(on) {
        if (on === _isClosed()) { return }
        if (on && wps.length >= 2) {
            const it = _mc.insertSimpleMissionItem(QtPositioning.coordinate(wps[0].lat, wps[0].lon), wps[wps.length - 1].vi + 1, false)
            if (it && it.altitude) { it.altitude.value = wps[0].alt }
        } else if (!on) {
            _mc.removeVisualItem(wps[wps.length - 1].vi)
        }
        message = on ? "航線閉合：回到 " + (wps.length ? wps[0].no : "") + " 號航點" : "航線不閉合"
        refresh()
    }
    function setAllTurn(mode) {
        for (const w of wps) { if (w.item.isSimpleItem) { _setCmd(w, mode) } }
        message = "全部航點：" + (mode ? "協調轉彎" : "定點轉彎")
        refresh()
    }
    // 完成動作：0 返航（RTL）、1 降落（LAND）、2 懸停（不加結束指令）
    function setFinish(mode) {
        for (let i = _mc.visualItems.count - 1; i >= 1; i--) {
            const it = _mc.visualItems.get(i)
            if (it.isSimpleItem && (it.command === 20 || it.command === 21)) { _mc.removeVisualItem(i) }
        }
        if (mode === 0) {
            const it = _mc.insertSimpleMissionItem(home, _mc.visualItems.count, false)
            if (it) { it.command = 20 }
        } else if (mode === 1 && wps.length) {
            _mc.insertLandItem(QtPositioning.coordinate(wps[wps.length - 1].lat, wps[wps.length - 1].lon), _mc.visualItems.count, false)
        }
        message = "完成動作：" + ["返航", "降落", "懸停"][mode]
        refresh()
    }
    function setHomeLL(lat, lon) {
        if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) { message = "經緯度不合法"; return }
        _mc.setHomePosition(QtPositioning.coordinate(lat, lon))
        message = "起飛點已設定（航點不動）"
        refresh()
    }
    function setAltMode(mode) {
        _mc.globalAltitudeFrame = mode === 0 ? QGroundControl.AltitudeFrameRelative : QGroundControl.AltitudeFrameAbsolute
        message = "高度模式：" + (mode === 0 ? "相對（起飛點）" : "海拔")
        refresh()
    }

    // ================= 航線平移／旋轉 =================
    function moveTo(refK, lat, lon) {
        const ref = refCoord(refK)
        if (!ref.isValid) { message = "參考點沒有座標"; return }
        const r = tool.inverse(ref.latitude, ref.longitude, lat, lon)
        if (!r.ok) { message = r.error; return }
        const b = r.bearing * Math.PI / 180
        _mc.offsetMission(r.distance * Math.sin(b), r.distance * Math.cos(b), 0, true, true)
        message = "航線平移 " + r.distance.toFixed(2) + " m（起飛點不動）"
        refresh()
    }
    function nudge(east, north) { _mc.offsetMission(east, north, 0, true, true); message = "航線微移：東 " + east + " m、北 " + north + " m"; refresh() }
    function rotate(refK, deg) {
        const ref = refCoord(refK)
        if (!ref.isValid) { message = "參考點沒有座標"; return }
        for (const w of wps) {
            const r = tool.inverse(ref.latitude, ref.longitude, w.lat, w.lon)
            if (!r.ok || r.distance < 0.001) { continue }
            setCoord(w.item, dest(ref.latitude, ref.longitude, r.distance, (r.bearing + deg + 360) % 360))
        }
        message = "航線繞" + refNames()[refK] + (deg >= 0 ? "順" : "逆") + "時針旋轉 " + Math.abs(deg) + "°"
        refresh()
    }

    // ================= 相對座標編輯器 =================
    function addRelative(refK, az, dist, insert, insertK) {
        const base = refCoord(refK)
        if (!base.isValid) { message = "基準點沒有座標（請先設定起飛點）"; return false }
        if (!(dist > 0 && dist <= 10000)) { message = "相對距離需 0～10000 m"; return false }
        const c = dest(base.latitude, base.longitude, dist, ((az % 360) + 360) % 360)
        const vi = insert ? (insertK === 0 ? 1 : wps[insertK - 1].vi + 1) : (wps.length ? wps[wps.length - 1].vi + 1 : _mc.visualItems.count)
        const alt = refK > 0 ? wps[refK - 1].alt : (wps.length ? wps[wps.length - 1].alt : Number(QGroundControl.settingsManager.appSettings.defaultMissionItemAltitude.rawValue))
        const it = _mc.insertSimpleMissionItem(c, vi, false)
        if (!it) { message = "新增失敗"; return false }
        if (isFinite(alt) && it.altitude) { it.altitude.value = alt }
        message = "已" + (insert ? "插入" : "追加") + "航點：" + refNames()[refK] + " 方位角 " + az + "°、" + dist + " m"
        refresh()
        return true
    }

    // ================= 模板編輯器 =================
    function _clearWaypoints() {
        for (let i = _mc.visualItems.count - 1; i >= 1; i--) {
            const it = _mc.visualItems.get(i)
            if (it.isSimpleItem && (it.command === 16 || it.command === 82)) { _mc.removeVisualItem(i) }
        }
    }
    function _addPoints(pts, overwrite) {
        const alt = wps.length ? wps[wps.length - 1].alt : Number(QGroundControl.settingsManager.appSettings.defaultMissionItemAltitude.rawValue)
        if (overwrite) { _clearWaypoints(); refresh() }
        let vi = wps.length ? wps[wps.length - 1].vi + 1 : 1
        for (const c of pts) {
            const it = _mc.insertSimpleMissionItem(c, vi++, false)
            if (it && it.altitude && isFinite(alt)) { it.altitude.value = alt }
        }
    }
    function tplCircle(refK, az, diameter, n, cw, overwrite) {
        const c = refCoord(refK)
        if (!c.isValid) { message = "基準點沒有座標"; return }
        if (!(diameter > 0 && diameter <= 5000) || !(n >= 3 && n <= 72)) { message = "直徑 0～5000 m、航點個數 3～72"; return }
        const pts = []
        for (let i = 0; i < n; i++) { pts.push(dest(c.latitude, c.longitude, diameter / 2, (az + (cw ? 1 : -1) * 360 * i / n + 360) % 360)) }
        _addPoints(pts, overwrite)
        message = "圓形：直徑 " + diameter + " m、" + n + " 點、" + (cw ? "順" : "逆") + "時針"
        refresh()
    }
    function tplBow(refK, az, length, width, spacing, overwrite) {
        const c = refCoord(refK)
        if (!c.isValid) { message = "基準點沒有座標"; return }
        if (!(length > 0 && width >= 0 && spacing > 0) || width / spacing > 100) { message = "長、寬、間距需為正數，且不超過 100 條"; return }
        const pts = [], lines = Math.floor(width / spacing) + 1
        for (let i = 0; i < lines; i++) {
            const s = dest(c.latitude, c.longitude, i * spacing, (az + 90) % 360)
            const e = dest(s.latitude, s.longitude, length, az)
            if (i % 2 === 0) { pts.push(s); pts.push(e) } else { pts.push(e); pts.push(s) }
        }
        _addPoints(pts, overwrite)
        message = "弓形：長 " + length + " m、寬 " + width + " m、間距 " + spacing + " m、" + lines + " 條"
        refresh()
    }
    function tplStar(refK, az, edge, overwrite) {
        const c = refCoord(refK)
        if (!c.isValid) { message = "基準點沒有座標"; return }
        if (!(edge > 0 && edge <= 5000)) { message = "邊長需 0～5000 m"; return }
        const R = edge / (2 * Math.sin(72 * Math.PI / 180)), pts = []
        for (const k of [0, 2, 4, 1, 3]) { pts.push(dest(c.latitude, c.longitude, R, (az + 72 * k) % 360)) }
        _addPoints(pts, overwrite)
        message = "星形：邊長 " + edge + " m"
        refresh()
    }

    // ================= 航線資訊／脫鉤投放／地理圍欄（原「航線快捷」面板併入） =================
    function totalDist() { let d = 0; for (const w of wps) { if (isFinite(w.dist)) d += w.dist }; return d }
    function fmtTime(sec) {
        if (!isFinite(sec) || sec <= 0) { return "--" }
        const s = Math.round(sec), m = Math.floor(s / 60)
        return m > 0 ? (m + " 分 " + (s % 60) + " 秒") : (s + " 秒")
    }
    function estTime() {
        const v = isFinite(route.spd) ? route.spd : Number(QGroundControl.settingsManager.appSettings.offlineEditingHoverSpeed.rawValue)
        let t = v > 0 ? totalDist() / v : NaN
        for (const w of wps) { if (isFinite(w.hold)) t += w.hold }
        return t
    }
    // 在第 wpNo 個航點之後插入脫鉤（投放）指令；mode 0＝夾爪 DO_GRIPPER 釋放、1＝舵機 DO_SET_SERVO
    function addDrop(wpNo, mode, servoCh, pwm) {
        const w = wps.find(x => x.no === wpNo)   // wpNo＝地圖上的航點號碼
        if (!w) { message = "找不到 " + wpNo + " 號航點"; return }
        if (mode === 1 && !(servoCh >= 1 && servoCh <= 16 && pwm >= 800 && pwm <= 2200)) { message = "舵機通道需 1～16、PWM 需 800～2200"; return }
        const item = _mc.insertSimpleMissionItem(QtPositioning.coordinate(w.lat, w.lon), w.vi + 1, false)
        if (!item) { message = "插入失敗"; return }
        if (mode === 0) { item.command = 211; tool.setItemParams(item, 1, 0) }        // 夾爪 1 釋放
        else { item.command = 183; tool.setItemParams(item, servoCh, pwm) }          // 舵機輸出
        message = "已在 " + wpNo + " 號航點後加入脫鉤（" + (mode === 0 ? "夾爪釋放" : "舵機 CH" + servoCh + "＝" + pwm) + "，尚未上傳）"
        refresh()
    }
    // 圍欄範圍：所有航點與起飛點外擴 25%（至少約 30 m）
    function addFence(circle) {
        if (!_gfc) { return }
        let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180, n = 0
        const add = c => { if (!c || !c.isValid) return; minLat = Math.min(minLat, c.latitude); maxLat = Math.max(maxLat, c.latitude); minLon = Math.min(minLon, c.longitude); maxLon = Math.max(maxLon, c.longitude); n++ }
        add(home); for (const w of wps) { add(QtPositioning.coordinate(w.lat, w.lon)) }
        if (n < 2) { message = "請先放至少一個航點"; return }
        const pLat = Math.max((maxLat - minLat) * 0.25, 0.00027), pLon = Math.max((maxLon - minLon) * 0.25, 0.00027 / Math.max(0.1, Math.cos(minLat * Math.PI / 180)))
        const tl = QtPositioning.coordinate(maxLat + pLat, minLon - pLon), br = QtPositioning.coordinate(minLat - pLat, maxLon + pLon)
        if (circle) { _gfc.addInclusionCircle(tl, br) } else { _gfc.addInclusionPolygon(tl, br) }
        message = (circle ? "已加入圓形" : "已加入多邊形") + "圍欄（涵蓋全部航點，可在地圖上拖曳調整；尚未上傳）"
    }

    Timer { interval: 800; running: root.visible && root.expanded; repeat: true; triggeredOnStart: true; onTriggered: root.refresh() }
    MouseArea { anchors.fill: parent; onWheel: (wheel) => wheel.accepted = true }   // 阻擋點擊／滾輪穿透到地圖

    // ================= 共用元件 =================
    // −／＋ 步進按鈕（自繪，文字置中；QGC 原生按鈕會把單一符號擠到角落）
    component StepBtn: Rectangle {
        id: sb
        property string sign
        signal clicked()
        Layout.preferredWidth: _fw * 3.2; Layout.preferredHeight: _fh * 1.4
        radius: 3
        color: !enabled ? "#2a2e33" : (ma.pressed ? "#1971c2" : "#3a4048")
        QGCLabel { anchors.centerIn: parent; text: sb.sign; font.bold: true; font.pointSize: ScreenTools.mediumFontPointSize; color: sb.enabled ? "white" : "#666" }
        MouseArea { id: ma; anchors.fill: parent; enabled: sb.enabled; onClicked: sb.clicked() }
    }
    // 數值欄位：標題｜−｜數值｜＋｜單位；按 −/＋ 依 step 調整並立即套用；直接輸入按 Enter／離開欄位套用
    component NumRow: RowLayout {
        id: nr
        property string label
        property string unit
        property real value: NaN
        property real step: 1
        property int decimals: 1
        property bool editable: true
        property string placeholder: ""
        property bool swapIcon: false
        signal committed(real v)
        signal swapClicked()
        onValueChanged: if (!tf.activeFocus) { tf.text = isFinite(value) ? Number(value).toFixed(decimals) : "" }
        Layout.fillWidth: true
        spacing: _fw * 0.3
        QGCLabel { text: nr.label; color: "#c8ccd0"; Layout.preferredWidth: _fw * 6.5; font.pointSize: ScreenTools.smallFontPointSize }
        QGCLabel { visible: nr.swapIcon; text: "⇄"; color: "#4dabf7"; font.bold: true; MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: nr.swapClicked() } }
        StepBtn { sign: "−"; enabled: nr.editable; onClicked: nr.committed((isFinite(nr.value) ? nr.value : 0) - nr.step) }
        QGCTextField {
            id: tf
            Layout.fillWidth: true; Layout.preferredHeight: _fh * 1.4
            horizontalAlignment: Text.AlignHCenter
            enabled: nr.editable
            placeholderText: nr.placeholder
            text: isFinite(nr.value) ? Number(nr.value).toFixed(nr.decimals) : ""
            // 套用：Enter、離開欄位、或停止輸入約 1 秒後自動套用（不用一定按 Enter）
            function commitNow() {
                autoTimer.stop()
                const v = Number(text)
                if (text !== "" && isFinite(v) && (!isFinite(nr.value) || Math.abs(v - nr.value) > Math.pow(10, -nr.decimals) / 2)) { nr.committed(v) }
            }
            onEditingFinished: commitNow()
            onTextEdited: autoTimer.restart()
            Timer { id: autoTimer; interval: 1000; onTriggered: tf.commitNow() }
        }
        StepBtn { sign: "+"; enabled: nr.editable; onClicked: nr.committed((isFinite(nr.value) ? nr.value : 0) + nr.step) }
        QGCLabel { text: nr.unit; color: "#adb5bd"; Layout.preferredWidth: _fw * 3; font.pointSize: ScreenTools.smallFontPointSize }
    }
    // 選項欄位：標題｜下拉
    component ChoiceRow: RowLayout {
        id: cr
        property string label
        property var options: []
        property int current: 0
        signal chosen(int i)
        Layout.fillWidth: true
        spacing: _fw * 0.3
        QGCLabel { text: cr.label; color: "#c8ccd0"; Layout.preferredWidth: _fw * 6.5; font.pointSize: ScreenTools.smallFontPointSize }
        QGCComboBox { Layout.fillWidth: true; model: cr.options; currentIndex: cr.current; onActivated: (i) => { cr.current = i; cr.chosen(i) } }
    }
    component SecTitle: QGCLabel { Layout.topMargin: _fh * 0.3; font.bold: true; color: "white" }
    component Section: Rectangle {
        default property alias content: secCol.data
        Layout.fillWidth: true
        implicitHeight: secCol.implicitHeight + _fh * 0.6
        color: root._sec; radius: 4
        ColumnLayout { id: secCol; anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: _fw * 0.5; spacing: _fh * 0.25 }
    }
    component Cell: QGCLabel { font.pointSize: ScreenTools.smallFontPointSize }

    // ================= 標題列 =================
    Rectangle {
        id: header
        anchors.left: parent.left; anchors.right: strip.left; anchors.top: parent.top
        height: _fh * 1.8
        color: "#2b3035"
        QGCLabel {
            anchors.left: parent.left; anchors.leftMargin: _fw; anchors.verticalCenter: parent.verticalCenter
            text: (root.view === 1 ? "‹  " : "") + ["航點列表", (root.wps[root.sel] ? root.wps[root.sel].no : "") + "號航點", "航線設置", "相對坐標編輯器", "模板編輯器"][root.view]
            color: "white"; font.bold: true
            MouseArea { anchors.fill: parent; enabled: root.view === 1; onClicked: root.view = 0 }
        }
        QGCLabel {
            anchors.right: parent.right; anchors.rightMargin: _fw; anchors.verticalCenter: parent.verticalCenter
            text: root.expanded ? "收合" : "展開"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
            MouseArea { anchors.fill: parent; anchors.margins: -6; onClicked: root.expanded = !root.expanded }
        }
    }

    // ================= 右側直排圖示 =================
    Column {
        id: strip
        anchors.right: parent.right; anchors.top: parent.top
        width: _fw * 5
        topPadding: _fh * 0.4
        spacing: _fh * 0.4
        Repeater {
            model: [ { t: "☰", v: 0, tip: "航點" }, { t: "◫", v: 2, tip: "航線" }, { t: "∩", v: 3, tip: "相對" }, { t: "⊞", v: 4, tip: "模板" } ]
            delegate: Rectangle {
                required property var modelData
                objectName: "fdeWpStrip" + modelData.v
                width: strip.width - _fw * 0.6; height: width * 1.1; x: _fw * 0.3; radius: 4
                readonly property bool on: root.view === modelData.v || (modelData.v === 0 && root.view === 1)
                color: on ? "#1971c2" : "#2b3035"
                Column {
                    anchors.centerIn: parent
                    QGCLabel { anchors.horizontalCenter: parent.horizontalCenter; text: modelData.t; font.pointSize: ScreenTools.largeFontPointSize; color: "white" }
                    QGCLabel { anchors.horizontalCenter: parent.horizontalCenter; text: modelData.tip; font.pointSize: ScreenTools.smallFontPointSize; color: "#c8ccd0" }
                }
                MouseArea { anchors.fill: parent; onClicked: { root.view = modelData.v; root.expanded = true } }
            }
        }
    }

    // ================= 內容 =================
    QGCFlickable {
        id: body
        anchors.top: header.bottom; anchors.left: parent.left; anchors.right: strip.left; anchors.bottom: footer.top
        anchors.margins: _fw * 0.5
        contentHeight: content.implicitHeight
        visible: root.expanded
        clip: true

        ColumnLayout {
            id: content
            width: body.width
            spacing: _fh * 0.3

            QGCLabel { visible: root.message !== ""; Layout.fillWidth: true; wrapMode: Text.WordWrap; text: root.message; color: "#ffd43b"; font.pointSize: ScreenTools.smallFontPointSize }

            // ---------- 航點列表 ----------
            ColumnLayout {
                visible: root.view === 0
                Layout.fillWidth: true
                spacing: _fh * 0.25
                QGCLabel { visible: wps.length === 0; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; text: "無航點：在地圖上點擊新增，或用「相對」「模板」建立。" }
                Repeater {
                    model: root.wps
                    delegate: Rectangle {
                        required property var modelData
                        required property int index
                        Layout.fillWidth: true; Layout.preferredHeight: _fh * 2.6
                        color: root.sel === index ? "#2f3a46" : root._sec; radius: 4
                        RowLayout {
                            anchors.fill: parent; anchors.leftMargin: _fw * 0.5; spacing: _fw * 0.6
                            Rectangle {
                                Layout.preferredWidth: _fh * 1.9; Layout.preferredHeight: _fh * 1.9; radius: width / 2; color: "#3a4048"
                                QGCLabel { anchors.centerIn: parent; text: modelData.no; font.bold: true; color: "white" }
                            }
                            GridLayout {
                                columns: 6; columnSpacing: _fw * 0.5; rowSpacing: 0
                                Cell { text: "高度"; color: "#adb5bd" }  Cell { text: root.fmt(modelData.alt, 1) }
                                Cell { text: "航向"; color: "#adb5bd" }  Cell { text: isFinite(modelData.yaw) ? root.fmt(modelData.yaw, 0) : "0" }
                                Cell { text: "速度"; color: "#adb5bd" }  Cell { text: isFinite(modelData.spd) ? root.fmt(modelData.spd, 1) : (isFinite(root.route.spd) ? root.fmt(root.route.spd, 1) : "--") }
                                Cell { text: "轉彎"; color: "#adb5bd" }  Cell { text: modelData.turn ? "協調" : "定點" }
                                Cell { text: "懸停"; color: "#adb5bd" }  Cell { text: root.fmt(modelData.hold, 0) + "s" }
                                Cell { text: "角度"; color: "#adb5bd" }  Cell { text: root.fmt(modelData.az, 0) }
                            }
                            Item { Layout.fillWidth: true }
                            QGCLabel { text: root.fmt(modelData.dist, 1) + " m"; color: "#69db7c"; font.pointSize: ScreenTools.smallFontPointSize; Layout.rightMargin: _fw * 0.5 }
                        }
                        MouseArea { anchors.fill: parent; onClicked: { root.sel = index; root._syncMapSel(); root.view = 1 } }
                    }
                }
            }

            // ---------- N號航點 ----------
            ColumnLayout {
                id: one
                visible: root.view === 1 && wps.length > 0
                Layout.fillWidth: true
                spacing: _fh * 0.25
                readonly property var w: root.wps[root.sel] || ({})
                SecTitle { text: "基礎設置" }
                Section {
                    NumRow { visible: !root.dms; label: "經度"; unit: "°"; swapIcon: true; decimals: 8; step: 0.00001; value: one.w.lon !== undefined ? one.w.lon : NaN; onCommitted: (v) => root.setField(root.sel, "lon", v); onSwapClicked: root.dms = true }
                    NumRow { visible: !root.dms; label: "緯度"; unit: "°"; swapIcon: true; decimals: 8; step: 0.00001; value: one.w.lat !== undefined ? one.w.lat : NaN; onCommitted: (v) => root.setField(root.sel, "lat", v); onSwapClicked: root.dms = true }
                    RowLayout {
                        visible: root.dms; Layout.fillWidth: true
                        QGCLabel { text: "經度 ⇄"; color: "#4dabf7"; Layout.preferredWidth: _fw * 7; MouseArea { anchors.fill: parent; onClicked: root.dms = false } }
                        QGCLabel { text: root.toDms(one.w.lon, "E", "W") }
                    }
                    RowLayout {
                        visible: root.dms; Layout.fillWidth: true
                        QGCLabel { text: "緯度 ⇄"; color: "#4dabf7"; Layout.preferredWidth: _fw * 7; MouseArea { anchors.fill: parent; onClicked: root.dms = false } }
                        QGCLabel { text: root.toDms(one.w.lat, "N", "S") }
                    }
                    NumRow { label: "高度"; unit: "m"; step: 1; decimals: 1; value: one.w.alt !== undefined ? one.w.alt : NaN; onCommitted: (v) => root.setField(root.sel, "alt", v) }
                    NumRow { label: "方位角"; unit: "°"; step: 1; decimals: 1; value: one.w.az !== undefined ? one.w.az : NaN; onCommitted: (v) => root.setField(root.sel, "az", v) }
                    NumRow { label: "相對距離"; unit: "m"; step: 1; decimals: 1; value: one.w.dist !== undefined ? one.w.dist : NaN; onCommitted: (v) => root.setField(root.sel, "dist", v) }
                }
                QGCLabel { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
                           text: "方位角、相對距離都相對" + (root.sel === 0 ? "起飛點" : root.wps[root.sel - 1].no + "號航點") + "；修改後從那一點精確推算新位置。⇄ 切換度分秒顯示。" }
                SecTitle { text: "高級設置" }
                Section {
                    ChoiceRow { label: "轉彎方式"; options: ["定點轉彎", "協調轉彎"]; current: one.w.turn || 0; onChosen: (i) => root.setTurn(root.sel, i) }
                    NumRow { label: "懸停"; unit: "s"; step: 1; decimals: 0; value: one.w.hold !== undefined ? one.w.hold : NaN; onCommitted: (v) => root.setField(root.sel, "hold", Math.max(0, v)) }
                    NumRow { label: "水平速度"; unit: "m/s"; step: 0.5; decimals: 1; placeholder: "任務速度"; value: one.w.spd !== undefined ? one.w.spd : NaN; onCommitted: (v) => root.setField(root.sel, "spd", v) }
                    NumRow { label: "航向"; unit: "°"; step: 5; decimals: 0; value: isFinite(one.w.yaw) ? one.w.yaw : 0; editable: one.w.turn === 0; onCommitted: (v) => root.setField(root.sel, "yaw", v) }
                }
                RowLayout {
                    spacing: _fw * 0.4
                    QGCButton { text: "上一點"; enabled: root.sel > 0; onClicked: root.sel-- }
                    QGCButton { text: "下一點"; enabled: root.sel < wps.length - 1; onClicked: root.sel++ }
                    QGCButton { text: "刪除航點"; onClicked: root.removeWp(root.sel) }
                }
            }

            // ---------- 航線設置 ----------
            ColumnLayout {
                visible: root.view === 2
                Layout.fillWidth: true
                spacing: _fh * 0.25
                SecTitle { text: "起飛點設置" }
                Section {
                    NumRow { label: "經度"; unit: "°"; decimals: 8; step: 0.00001; swapIcon: true; value: root.home.isValid ? root.home.longitude : NaN; onCommitted: (v) => root.setHomeLL(root.home.latitude, v) }
                    NumRow { label: "緯度"; unit: "°"; decimals: 8; step: 0.00001; swapIcon: true; value: root.home.isValid ? root.home.latitude : NaN; onCommitted: (v) => root.setHomeLL(v, root.home.longitude) }
                    NumRow { label: "起飛高度"; unit: "m"; step: 0.5; decimals: 1; value: root.route.takeoffAlt; onCommitted: (v) => root.setRoute("takeoffAlt", Math.max(0.5, v)) }
                }
                SecTitle { text: "基礎設置" }
                Section {
                    NumRow { label: "航線高度"; unit: "m"; step: 1; decimals: 1; value: root.route.alt; onCommitted: (v) => root.setRoute("alt", v) }
                    NumRow { label: "返航高度"; unit: "m"; step: 1; decimals: 1; value: root.paramValue("rtlAlt"); editable: root._paramsReady; placeholder: "需連線"; onCommitted: (v) => root.setParam("rtlAlt", v, "返航高度") }
                    NumRow { label: "返航速度"; unit: "m/s"; step: 0.5; decimals: 1; value: root.paramValue("rtlSpd"); editable: root._paramsReady; placeholder: "需連線"; onCommitted: (v) => root.setParam("rtlSpd", v, "返航速度") }
                    NumRow { label: "水平速度"; unit: "m/s"; step: 0.5; decimals: 1; value: root.route.spd; onCommitted: (v) => root.setRoute("spd", v) }
                    NumRow { label: "爬升速度"; unit: "m/s"; step: 0.5; decimals: 1; value: root.paramValue("up"); editable: root._paramsReady; placeholder: "需連線"; onCommitted: (v) => root.setParam("up", v, "爬升速度") }
                    NumRow { label: "下降速度"; unit: "m/s"; step: 0.5; decimals: 1; value: root.paramValue("dn"); editable: root._paramsReady; placeholder: "需連線"; onCommitted: (v) => root.setParam("dn", v, "下降速度") }
                    NumRow { label: "航線懸停"; unit: "s"; step: 1; decimals: 0; value: root.route.hold; onCommitted: (v) => root.setRoute("hold", Math.max(0, v)) }
                }
                QGCLabel { visible: !root._paramsReady; Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
                           text: "返航高度、返航速度、爬升／下降速度是飛控參數，連線飛控（且未解鎖）後才可修改，修改會直接寫入飛控。" }
                SecTitle { text: "高級設置" }
                Section {
                    ChoiceRow { label: "高度模式"; options: ["相對", "海拔"]; current: root._mc && root._mc.globalAltitudeFrame === QGroundControl.AltitudeFrameAbsolute ? 1 : 0; onChosen: (i) => root.setAltMode(i) }
                    ChoiceRow { label: "循環行為"; options: ["不循環", "循環 1 次", "循環 2 次", "循環 3 次", "循環 5 次"]; current: Math.max(0, [0, 1, 2, 3, 5].indexOf(root.route.loop)); onChosen: (i) => root.setLoop([0, 1, 2, 3, 5][i]) }
                    ChoiceRow { label: "航線閉合"; options: ["不閉合", "閉合"]; current: root.route.closed ? 1 : 0; onChosen: (i) => root.setClosed(i === 1) }
                    ChoiceRow { label: "轉彎模式"; options: ["定點轉彎", "協調轉彎"]; current: root.route.turn; onChosen: (i) => root.setAllTurn(i) }
                    ChoiceRow { label: "起始點"; options: ["起飛點"]; current: 0 }
                    ChoiceRow { label: "完成動作"; options: ["返航", "降落", "懸停"]; current: root.route.finish; onChosen: (i) => root.setFinish(i) }
                }
                SecTitle { text: "航線平移" }
                Section {
                    ChoiceRow { id: mvRef; label: "參考點"; options: root.refNames(); current: 0
                                onChosen: (i) => { const c = root.refCoord(i); if (c.isValid) { mvLon.value = c.longitude; mvLat.value = c.latitude } } }
                    NumRow { id: mvLon; label: "經度"; unit: "°"; decimals: 8; step: 0.00001; swapIcon: true; value: NaN; onCommitted: (v) => value = v }
                    NumRow { id: mvLat; label: "緯度"; unit: "°"; decimals: 8; step: 0.00001; swapIcon: true; value: NaN; onCommitted: (v) => value = v }
                    QGCButton { Layout.fillWidth: true; text: "平移　確定"; primary: true; onClicked: root.moveTo(mvRef.current, mvLat.value, mvLon.value) }
                    QGCLabel { text: "步進值設置"; color: "#c8ccd0"; font.pointSize: ScreenTools.smallFontPointSize }
                    RowLayout {
                        Layout.fillWidth: true
                        NumRow { id: stepRow; label: "步進"; unit: "m"; step: 1; decimals: 1; value: 1; onCommitted: (v) => value = Math.max(0.1, v) }
                        GridLayout {
                            columns: 3; rowSpacing: 0; columnSpacing: 0
                            Item { width: 1; height: 1 }
                            QGCButton { text: "▲"; Layout.preferredWidth: _fw * 3.4; onClicked: root.nudge(0, stepRow.value) }
                            Item { width: 1; height: 1 }
                            QGCButton { text: "◀"; Layout.preferredWidth: _fw * 3.4; onClicked: root.nudge(-stepRow.value, 0) }
                            Item { width: _fw * 3.4; height: 1 }
                            QGCButton { text: "▶"; Layout.preferredWidth: _fw * 3.4; onClicked: root.nudge(stepRow.value, 0) }
                            Item { width: 1; height: 1 }
                            QGCButton { text: "▼"; Layout.preferredWidth: _fw * 3.4; onClicked: root.nudge(0, -stepRow.value) }
                            Item { width: 1; height: 1 }
                        }
                    }
                }
                SecTitle { text: "航線旋轉" }
                Section {
                    ChoiceRow { id: rtRef; label: "參考點"; options: root.refNames(); current: 0 }
                    NumRow { id: rtDeg; label: "旋轉角度"; unit: "°"; step: 5; decimals: 0; value: 15; onCommitted: (v) => value = v }
                    RowLayout {
                        QGCButton { text: "順時針旋轉"; Layout.fillWidth: true; onClicked: root.rotate(rtRef.current, Math.abs(rtDeg.value)) }
                        QGCButton { text: "逆時針旋轉"; Layout.fillWidth: true; onClicked: root.rotate(rtRef.current, -Math.abs(rtDeg.value)) }
                    }
                }
                SecTitle { text: "航線資訊" }
                Section {
                    QGCLabel { text: "航點 " + root.wps.length + " 個｜全程 " + root.totalDist().toFixed(1) + " m｜預估 " + root.fmtTime(root.estTime()); font.pointSize: ScreenTools.smallFontPointSize }
                    QGCLabel { text: "預估＝全程距離 ÷ 水平速度 ＋ 各點懸停（不含起降）"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
                }
                SecTitle { text: "脫鉤投放" }
                Section {
                    NumRow { id: dropWp; label: "在幾號航點後"; unit: "號"; step: 1; decimals: 0; value: root.wps.length ? root.wps[0].no : 2; onCommitted: (v) => value = Math.max(1, Math.round(v)) }
                    ChoiceRow { id: dropMode; label: "投放方式"; options: ["夾爪釋放", "舵機"]; current: 0 }
                    NumRow { id: dropCh; visible: dropMode.current === 1; label: "舵機通道"; unit: "CH"; step: 1; decimals: 0; value: 9; onCommitted: (v) => value = Math.max(1, Math.min(16, Math.round(v))) }
                    NumRow { id: dropPwm; visible: dropMode.current === 1; label: "PWM"; unit: "μs"; step: 50; decimals: 0; value: 1900; onCommitted: (v) => value = Math.max(800, Math.min(2200, Math.round(v))) }
                    QGCButton { Layout.fillWidth: true; text: "加入脫鉤"; enabled: root.wps.length > 0; onClicked: root.addDrop(dropWp.value, dropMode.current, dropCh.value, dropPwm.value) }
                    QGCLabel { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
                               text: "飛到該航點後送出釋放指令；需飛控已設定夾爪（GRIP_ENABLE）或舵機輸出。真機投放前由教官確認下方淨空。" }
                }
                SecTitle { text: "地理圍欄（圓形 " + (root._gfc ? root._gfc.circles.count : 0) + "、多邊形 " + (root._gfc ? root._gfc.polygons.count : 0) + "）" }
                Section {
                    RowLayout {
                        QGCButton { text: "＋圓形"; Layout.fillWidth: true; onClicked: root.addFence(true) }
                        QGCButton { text: "＋多邊形"; Layout.fillWidth: true; onClicked: root.addFence(false) }
                        QGCButton {
                            text: "清除"; Layout.fillWidth: true
                            enabled: root._gfc && (root._gfc.circles.count + root._gfc.polygons.count) > 0
                            onClicked: mainWindow._showMessageDialogWorker(mainWindow, "清除地理圍欄", "確定清除規劃頁上的所有地理圍欄？（尚未上傳）",
                                                                          Dialog.Yes | Dialog.No, function() { root._gfc.clearAllInteractive(); root.message = "已清除圍欄" })
                        }
                    }
                    QGCLabel { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
                               text: "圍欄涵蓋全部航點與起飛點，可在地圖上拖曳調整。" }
                }
            }

            // ---------- 相對坐標編輯器 ----------
            ColumnLayout {
                visible: root.view === 3
                Layout.fillWidth: true
                spacing: _fh * 0.25
                SecTitle { text: "基礎設置" }
                Section {
                    ChoiceRow { id: rcBase; label: "基準點"; options: root.refNames(); current: 0 }
                    ChoiceRow { id: rcType; label: "角度類型"; options: ["方位角", "相對前一航段"]; current: 0 }
                    NumRow { id: rcAng; label: "角度數值"; unit: "°"; step: 5; decimals: 1; value: 0; onCommitted: (v) => value = ((v % 360) + 360) % 360 }
                    NumRow { id: rcDist; label: "相對距離"; unit: "m"; step: 1; decimals: 1; value: 10; onCommitted: (v) => value = Math.max(0.1, v) }
                }
                SecTitle { text: "高級設置" }
                Section {
                    ChoiceRow { id: rcMode; label: "生成方式"; options: ["追加", "插入"]; current: 0 }
                    ChoiceRow { id: rcPos; label: "插入位置"; visible: rcMode.current === 1; options: root.refNames(); current: 0 }
                }
                QGCLabel { Layout.alignment: Qt.AlignHCenter; text: "空白鍵可添加航點"; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize }
                QGCButton {
                    id: rcAdd
                    Layout.fillWidth: true; text: "添加"; primary: true
                    onClicked: {
                        let az = rcAng.value
                        // 相對前一航段：以基準點的「進入方向」為 0°（基準點為起飛點時等同方位角）
                        if (rcType.current === 1 && rcBase.current >= 1) { const w = root.wps[rcBase.current - 1]; if (isFinite(w.az)) { az = (w.az + az) % 360 } }
                        if (root.addRelative(rcBase.current, az, rcDist.value, rcMode.current === 1, rcPos.current) && rcMode.current === 0) {
                            rcBase.current = root.wps.length     // 追加後基準點自動換成新航點，可連續添加
                        }
                    }
                }
                Item { focus: root.view === 3 && root.visible; Keys.onSpacePressed: rcAdd.clicked() }
            }

            // ---------- 模板編輯器 ----------
            ColumnLayout {
                visible: root.view === 4
                Layout.fillWidth: true
                spacing: _fh * 0.25
                RowLayout {
                    Layout.fillWidth: true
                    Repeater {
                        model: ["圓形", "弓形", "星形"]
                        delegate: QGCLabel {
                            required property string modelData; required property int index
                            Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter
                            text: modelData; color: root.tplKind === index ? "#4dabf7" : "#c8ccd0"; font.bold: root.tplKind === index
                            MouseArea { anchors.fill: parent; onClicked: root.tplKind = index }
                        }
                    }
                }
                Section {
                    ChoiceRow { id: tpRef; label: "基準點"; options: root.refNames(); current: 0 }
                    NumRow { id: tpAz; label: root.tplKind === 1 ? "航線方向" : "方位角"; unit: "°"; step: 5; decimals: 0; value: 90; onCommitted: (v) => value = ((v % 360) + 360) % 360 }
                    ChoiceRow { id: tpMode; label: "生成方式"; options: ["覆蓋", "追加"]; current: 0 }
                    ChoiceRow { id: tpDir; label: "生成方向"; visible: root.tplKind === 0; options: ["順時針", "逆時針"]; current: 0 }
                    NumRow { id: tpDia; label: "直徑"; unit: "m"; visible: root.tplKind === 0; step: 5; decimals: 1; value: 100; onCommitted: (v) => value = Math.max(1, v) }
                    NumRow { id: tpN; label: "航點個數"; unit: "個"; visible: root.tplKind === 0; step: 1; decimals: 0; value: 6; onCommitted: (v) => value = Math.max(3, Math.min(72, Math.round(v))) }
                    NumRow { id: tpLen; label: "長度"; unit: "m"; visible: root.tplKind === 1; step: 5; decimals: 1; value: 100; onCommitted: (v) => value = Math.max(1, v) }
                    NumRow { id: tpWid; label: "寬度"; unit: "m"; visible: root.tplKind === 1; step: 5; decimals: 1; value: 50; onCommitted: (v) => value = Math.max(0, v) }
                    NumRow { id: tpSp; label: "間距"; unit: "m"; visible: root.tplKind === 1; step: 1; decimals: 1; value: 10; onCommitted: (v) => value = Math.max(0.5, v) }
                    NumRow { id: tpEdge; label: "邊長"; unit: "m"; visible: root.tplKind === 2; step: 5; decimals: 1; value: 100; onCommitted: (v) => value = Math.max(1, v) }
                }
                QGCButton {
                    Layout.fillWidth: true; text: "添加"; primary: true
                    onClicked: {
                        const ow = tpMode.current === 0
                        if (root.tplKind === 0) { root.tplCircle(tpRef.current, tpAz.value, tpDia.value, tpN.value, tpDir.current === 0, ow) }
                        else if (root.tplKind === 1) { root.tplBow(tpRef.current, tpAz.value, tpLen.value, tpWid.value, tpSp.value, ow) }
                        else { root.tplStar(tpRef.current, tpAz.value, tpEdge.value, ow) }
                    }
                }
                QGCLabel { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: "#adb5bd"; font.pointSize: ScreenTools.smallFontPointSize
                           text: "覆蓋＝先刪除原有一般航點再生成；追加＝加在最後。圓形以基準點為圓心、第一點在方位角方向；弓形以基準點為起點；星形以基準點為中心。" }
            }
        }
    }

    // ================= 底部：下載／上傳航點 =================
    Item {
        id: footer
        anchors.left: parent.left; anchors.right: strip.left; anchors.bottom: parent.bottom
        height: root.expanded ? _fh * 2.4 : 0
        visible: root.expanded
        RowLayout {
            anchors.fill: parent; anchors.margins: _fw * 0.5; spacing: _fw * 0.5
            Rectangle {
                Layout.fillWidth: true; Layout.fillHeight: true; radius: 4; color: root._v ? "#f08c00" : "#5c4a2a"
                QGCLabel { anchors.centerIn: parent; text: root._v ? "下載航點" : "下載航點（未連線）"; color: "white"; font.bold: true }
                MouseArea { anchors.fill: parent; enabled: !!root._v
                    onClicked: mainWindow._showMessageDialogWorker(mainWindow, "下載航點", "從飛控讀回航線，會取代規劃頁上目前的航線。確定？", Dialog.Yes | Dialog.No,
                                                                   function() { root.planMasterController.loadFromVehicle(); root.message = "已從飛控下載航點" }) }
            }
            Rectangle {
                Layout.fillWidth: true; Layout.fillHeight: true; radius: 4; color: root._v ? "#1971c2" : "#283a50"
                QGCLabel { anchors.centerIn: parent; text: root._v ? "上傳航點" : "上傳航點（未連線）"; color: "white"; font.bold: true }
                MouseArea { anchors.fill: parent; enabled: !!root._v
                    onClicked: mainWindow._showMessageDialogWorker(mainWindow, "上傳航點", "將 " + root.wps.length + " 個航點寫入飛控（會覆蓋飛控上的航線）。確定？", Dialog.Yes | Dialog.No,
                                                                   function() { root.planMasterController.sendToVehicle(); root.message = "已上傳航點到飛控" }) }
            }
        }
    }

    // 自我測試：wpedit:home:lat:lon、wpedit:rel:az:dist（從最後一點追加）、wpedit:set:N:field:value、wpedit:view:N、wpedit:sel:N、wpedit:tpl:dia:n
    Connections {
        target: FdeSelfTest
        function onCommandIssued(command) {
            const p = command.split(":")
            if (p[0] !== "wpedit") { return }
            root.refresh()
            if (p[1] === "home") { root.setHomeLL(Number(p[2]), Number(p[3])) }
            else if (p[1] === "rel") { root.addRelative(root.wps.length, Number(p[2]), Number(p[3]), false, 0) }
            else if (p[1] === "set") { root.setField(Number(p[2]), p[3], Number(p[4])) }
            else if (p[1] === "view") { root.view = Number(p[2]) }
            else if (p[1] === "sel") { root.sel = Number(p[2]) }
            else if (p[1] === "tpl") { root.tplCircle(0, 0, Number(p[2]), Number(p[3]), true, false) }
            root.refresh()
            FdeSelfTest.log("wpedit " + command + " n=" + root.wps.length + " msg=" + root.message + " wps="
                            + JSON.stringify(root.wps.map(w => [w.no, Number(root.fmt(w.dist, 2)), Number(root.fmt(w.az, 1)), w.alt, w.hold])))
        }
    }
}
