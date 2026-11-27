// FDE-QGC｜多機面板的「Follow 參數設置」對話框（2026-11-27；FDE 自行實作）
// 排版參照使用者 YouTube 教學系列 2 與超維空間 CSDN 公開文件的操作流程：
//   上方兩個大按鈕：所有設備關閉編隊／所有設備開啟編隊
//   下方「所有設備參數統一設置」：每個參數一列，各自一個「設置」按鈕
//     Follow 跟隨主機 ID（FOLL_SYSID）、跟隨最遠距離（FOLL_DIST_MAX）、機頭朝向（FOLL_YAW_BEHAVE）、
//     高度類型（FOLL_ALT_TYPE）、偏移座標系（FOLL_OFS_TYPE）、起飛高度（面板的一鍵起飛高度）
// clean-room 重寫，不使用對方的程式、圖示、素材；所有寫入都經 FdeSwarm.panelSetParam（白名單＋只限模擬機）。
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

Popup {
    id: dlg

    property var panel: null      // FdeMultiVehiclePanel（提供勾選清單、長機、起飛高度、訊息清單）

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var  _cfg: FdeSwarm.followConfig

    modal: true
    focus: true
    padding: _fh * 0.6
    closePolicy: Popup.CloseOnEscape
    anchors.centerIn: Overlay.overlay
    background: Rectangle { color: "#202428"; radius: 8; border.color: "#4c8bd6" }

    // 開啟時帶入目前值
    onOpened: {
        sysid.text = String(panel ? panel.leader() : 11)
        dist.text = String(_cfg.distMax)
        yaw.currentIndex = Math.max(0, Math.min(3, _cfg.yawBehave))
        alt.currentIndex = _cfg.altType === 0 ? 0 : 1
        ofs.currentIndex = _cfg.frame === "ned" ? 0 : 1
        tko.text = String(panel ? panel.takeoffAlt() : 5)
    }

    function ids() { return panel ? panel.selectedIds() : [] }
    function setParam(name, value) {
        if (ids().length === 0) { if (panel) panel.log("請先勾選至少一架模擬機"); return }
        FdeSwarm.panelSetParam(ids(), name, value)
    }

    component Row4: RowLayout {
        property alias label: lb.text
        default property alias content: holder.data
        signal apply()
        spacing: _fw * 0.6
        QGCLabel { id: lb; Layout.preferredWidth: _fw * 16 }
        Item { id: holder; Layout.preferredWidth: _fw * 22; implicitHeight: children.length > 0 ? children[0].implicitHeight : 0 }
        QGCButton { text: "設置"; onClicked: parent.apply() }
    }

    contentItem: ColumnLayout {
        spacing: _fh * 0.4

        RowLayout {
            QGCLabel { text: "Follow 參數設置"; font.bold: true; font.pointSize: ScreenTools.mediumFontPointSize }
            Item { Layout.fillWidth: true }
            QGCButton { text: "關閉"; onClicked: dlg.close() }
        }
        QGCLabel {
            text: { void dlg.opened; return "對象：勾選的模擬機 " + (dlg.ids().join("、") || "（無）") }
            color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize
        }

        RowLayout {
            spacing: _fw * 0.6
            QGCButton {
                text: "所有設備關閉編隊"; Layout.fillWidth: true
                onClicked: mainWindow._showMessageDialogWorker(mainWindow, "關閉編隊", "勾選的模擬機寫入 FOLL_ENABLE=0？", Dialog.Yes | Dialog.No,
                                                               function() { FdeSwarm.panelFollowEnable(dlg.ids(), false) })
            }
            QGCButton { text: "所有設備開啟編隊"; Layout.fillWidth: true; onClicked: FdeSwarm.panelFollowEnable(dlg.ids(), true) }
        }

        QGCLabel { text: "所有設備參數統一設置"; font.bold: true }

        Row4 {
            label: "Follow 跟隨主機 ID"
            QGCTextField { id: sysid; width: _fw * 20 }
            onApply: {
                const v = Number(sysid.text)
                if (!FdeSwarm.isSimVehicle(v)) { if (panel) panel.log("長機必須是已連線的模擬機：" + sysid.text); return }
                if (panel) panel.setLeader(v)
                dlg.setParam("FOLL_SYSID", v)
            }
        }
        Row4 {
            label: "跟隨最遠距離（m）"
            QGCTextField { id: dist; width: _fw * 20 }
            onApply: dlg.setParam("FOLL_DIST_MAX", Number(dist.text))
        }
        Row4 {
            label: "機頭朝向"
            QGCComboBox { id: yaw; width: _fw * 20; model: ["不控制", "朝向長機", "與長機同向", "朝飛行方向"] }
            onApply: dlg.setParam("FOLL_YAW_BEHAVE", yaw.currentIndex)
        }
        Row4 {
            label: "高度類型"
            QGCComboBox { id: alt; width: _fw * 20; model: ["絕對高度（海拔）", "相對高度（起飛點）"] }
            onApply: dlg.setParam("FOLL_ALT_TYPE", alt.currentIndex)
        }
        Row4 {
            label: "偏移座標系"
            QGCComboBox { id: ofs; width: _fw * 20; model: ["北東下（NED）", "相對長機機頭"] }
            onApply: dlg.setParam("FOLL_OFS_TYPE", ofs.currentIndex)
        }
        Row4 {
            label: "起飛高度（m）"
            QGCTextField { id: tko; width: _fw * 20 }
            onApply: { if (panel) panel.setTakeoffAlt(Number(tko.text)) }
        }

        QGCLabel {
            Layout.preferredWidth: _fw * 44; wrapMode: Text.WordWrap
            color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize
            text: "開啟編隊後 FDE 會自動重新讀取參數，不必重開飛控。每架的 X／Y／Z 偏移在面板卡片上填寫後按「保存」，"
                  + "或用「讀取文件」一次寫入整個隊形（id,x,y,z）。只對模擬機有效，真機一律拒絕。"
        }
    }
}
