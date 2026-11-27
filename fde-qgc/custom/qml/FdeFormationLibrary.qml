// FDE-QGC｜編隊面板的「隊形庫」（FDE 自行實作；依公開教學影片可觀察到的「從檔案匯入多個隊形、一鍵切換」概念重寫，
// 未使用其他地面站的程式、圖示、配色或文字）。
// - 內建隊形：一字橫、一字縱、V 字、右梯隊、方陣、圓形（用 FdeSwarm.formationOffsets 計算，與舊版相同）
// - 使用者隊形：存在「我的文件／FDE-QGC／Formations／*.csv」（格式見 FdeFormationFormat.h）
// - 導入：檔案（.csv／.txt／.tsv）、從剪貼簿貼上（Excel 複製出來是 Tab 分隔，可直接用）、整個資料夾
// 這個元件只負責「選隊形」：選好後送出 rowsPicked／textImported，由面板（FdeFormationDock）做檢查與部署。
import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

ColumnLayout {
    id: lib

    property int    followerCount: 0       // 目前勾選的從機數（內建隊形依此計算）
    property real   formSpacing: 5          // 內建隊形的間距（公尺）；不可叫 spacing，會和版面的 spacing 撞名
    property real   altStep: 0
    property bool   frameNed: false
    property int    leaderId: 0
    property var    currentRows: []        // 面板目前的隊形（給「另存」「匯出」用）：[{id,x,y,z}]
    property string selectedName: ""
    property bool   locked: false          // 部署中時鎖住

    signal rowsPicked(var rows, string name)          // rows 依槽位排序：[{slot,x,y,z}]
    signal textImported(string text, string name)    // 檔案或剪貼簿的原始文字

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    property int _rev: 0                    // 隊形庫變動時遞增，觸發清單更新
    spacing: _fh * 0.25

    readonly property var builtins: [
        { k: "line",    t: "一字橫" }, { k: "column", t: "一字縱" }, { k: "vee",  t: "V 字" },
        { k: "echelon", t: "右梯隊" }, { k: "grid",   t: "方陣" },   { k: "circle", t: "圓形" }
    ]

    Connections { target: FdeSwarm; function onFormationLibraryChanged() { lib._rev++ } }

    function builtinRows(k) {
        const n = Math.max(1, followerCount)
        const off = FdeSwarm.formationOffsets(k, n, formSpacing, altStep)
        const out = []
        for (let i = 0; i < off.length; i++) out.push({ slot: i + 1, x: Number(off[i].x.toFixed(1)), y: Number(off[i].y.toFixed(1)), z: Number(off[i].z.toFixed(1)) })
        return out
    }
    function userItems() { void _rev; return FdeSwarm.formationNames() }
    function userRows(name) { const r = FdeSwarm.loadFormation(name); return r.ok ? r.rows : [] }

    // ---- 縮圖：長機在中央，X 前（或北）朝上、Y 右（或東）朝右 ----
    component Thumb: Canvas {
        id: th
        property var rows: []
        implicitWidth: _fh * 3.2; implicitHeight: _fh * 3.2
        onRowsChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d"); ctx.reset()
            ctx.fillStyle = "#15181b"; ctx.fillRect(0, 0, width, height)
            let m = 1
            for (const r of rows) m = Math.max(m, Math.abs(r.x), Math.abs(r.y))
            const s = (width / 2 - 5) / m, cx = width / 2, cy = height / 2
            ctx.fillStyle = "#e8b54a"; ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill()
            ctx.fillStyle = "#4c8bd6"
            for (const r of rows) { ctx.beginPath(); ctx.arc(cx + r.y * s, cy - r.x * s, 3, 0, Math.PI * 2); ctx.fill() }
        }
    }
    component Tile: Rectangle {
        id: tile
        property string title
        property var rows: []
        property bool user: false
        signal picked()
        implicitWidth: _fh * 4.4; implicitHeight: _fh * 4.8
        radius: 5
        color: lib.selectedName === title ? "#2b4a6b" : (tma.containsMouse ? "#2a2f34" : "#1e2226")
        border.color: lib.selectedName === title ? "#4c8bd6" : "#3a3f45"
        ColumnLayout {
            anchors.centerIn: parent; spacing: 2
            Thumb { rows: tile.rows; Layout.alignment: Qt.AlignHCenter }
            QGCLabel { text: tile.title; Layout.alignment: Qt.AlignHCenter; font.pointSize: ScreenTools.smallFontPointSize; elide: Text.ElideRight; Layout.maximumWidth: _fh * 4.2 }
        }
        MouseArea { id: tma; anchors.fill: parent; hoverEnabled: true; enabled: !lib.locked; onClicked: tile.picked() }
    }

    // ---- 隊形清單 ----
    Flow {
        Layout.fillWidth: true
        Layout.preferredWidth: _fw * 52
        spacing: _fw * 0.5
        Repeater {
            model: lib.builtins
            delegate: Tile {
                required property var modelData
                objectName: "fdeFormTile_" + modelData.k
                title: modelData.t
                rows: { void lib.followerCount; void lib.formSpacing; return lib.builtinRows(modelData.k) }
                onPicked: { lib.selectedName = modelData.t; lib.rowsPicked(lib.builtinRows(modelData.k), modelData.t) }
            }
        }
        Repeater {
            model: lib.userItems()
            delegate: Tile {
                required property string modelData
                objectName: "fdeFormTileUser_" + modelData
                title: modelData
                user: true
                rows: lib.userRows(modelData)
                // 使用者隊形以原始文字交給面板重新解析（依目前勾選的從機對應、檢查座標系）
                onPicked: { lib.selectedName = modelData; const r = FdeSwarm.loadFormation(modelData); if (r.ok) lib.textImported(r.text, modelData) }
            }
        }
    }

    // ---- 導入／另存／刪除／匯出 ----
    RowLayout {
        spacing: _fw * 0.4
        QGCButton { text: "導入檔案…"; enabled: !lib.locked; onClicked: openDialog.open() }
        QGCButton { text: "從剪貼簿貼上"; enabled: !lib.locked; onClicked: { pasteBox.text = ""; pasteBox.paste(); lib.textImported(pasteBox.text, "剪貼簿") } }
        QGCButton { text: "導入資料夾…"; enabled: !lib.locked; onClicked: folderDialog.open() }
    }
    RowLayout {
        spacing: _fw * 0.4
        QGCTextField { id: saveName; placeholderText: "隊形名稱（例如 隊形一）"; Layout.preferredWidth: _fw * 18 }
        QGCButton {
            text: "另存到隊形庫"
            enabled: !lib.locked && saveName.text.trim() !== "" && lib.currentRows.length > 0
            onClicked: {
                const csv = FdeSwarm.formationToCsv(lib.leaderId, lib.currentRows, lib.frameNed ? "ned" : "heading")
                if (FdeSwarm.saveFormation(saveName.text.trim(), csv)) { lib.selectedName = saveName.text.trim(); saveName.text = "" }
            }
        }
        QGCButton {
            text: "刪除"
            enabled: !lib.locked && lib.userItems().indexOf(lib.selectedName) >= 0
            onClicked: {
                const name = lib.selectedName
                mainWindow._showMessageDialogWorker(mainWindow, "刪除隊形", "從隊形庫刪除「" + name + "」？", Dialog.Yes | Dialog.No,
                                                    function() { if (FdeSwarm.deleteFormation(name)) lib.selectedName = "" })
            }
        }
        QGCButton { text: "匯出…"; enabled: lib.currentRows.length > 0; onClicked: saveDialog.open() }
    }

    // 剪貼簿讀取：用隱藏的文字框 paste() 取得剪貼簿文字（不需要額外權限或套件）
    TextEdit { id: pasteBox; visible: false }

    FileDialog {
        id: openDialog
        title: "導入隊形檔"
        nameFilters: ["隊形檔 (*.csv *.txt *.tsv)"]
        onAccepted: {
            const r = FdeSwarm.readFormationFile(selectedFile.toString())
            if (r.ok) { lib.textImported(r.text, r.name) }
            else { mainWindow._showMessageDialogWorker(mainWindow, "無法導入", r.error, Dialog.Ok, null) }
        }
    }
    FolderDialog {
        id: folderDialog
        title: "選擇含有隊形檔的資料夾"
        onAccepted: FdeSwarm.importFormationFolder(selectedFolder.toString())
    }
    FileDialog {
        id: saveDialog
        title: "匯出隊形檔"
        fileMode: FileDialog.SaveFile
        defaultSuffix: "csv"
        nameFilters: ["CSV (*.csv)"]
        onAccepted: FdeSwarm.exportFormationText(selectedFile.toString(),
                                                 FdeSwarm.formationToCsv(lib.leaderId, lib.currentRows, lib.frameNed ? "ned" : "heading"))
    }
}
