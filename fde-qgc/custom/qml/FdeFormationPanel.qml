// FDE-QGC V2-3｜飛行畫面浮動面板：編隊飛行（預設隱藏；由下方面板開關列開啟；可隱藏、全屏、縮放）
// 內容與設定頁「編隊飛行」共用 FdeFormationControls；有全屏、隱藏、縮放（FdeFloatingPanel 提供）。
import QtCore
import QtQuick
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

FdeFloatingPanel {
    id: root
    title: "編隊飛行"
    icon: "◆"
    panelKey: "formation"
    defaultRelX: 0.62
    defaultRelY: 0.05
    defaultShown: false
    // 標題列右側：編隊中顯示長機編號，否則顯示目前連線架數
    headerNote: FdeSwarm.formationActive ? ("編隊中・長機 " + FdeSwarm.leaderId)
                                         : (QGroundControl.multiVehicleManager.vehicles.count + " 架已連線")
    footerNote: "僅限模擬機・完整設定在「仿真訓練中心 → 多機編隊」"

    // 2026-11-22：改成精簡三步（參照 HyperQGC 編隊流程）；完整設定仍在「仿真訓練中心 → 多機編隊」
    // 2026-11-27 P3：新版單一面板 FdeFormationDock；舊版 FdeFormationQuick 保留，方便回退。
    //   回退方式：設定檔 FDE-QGC.ini 的 [FDE/FormationPanel] useNewDock=false（重開程式後生效）。
    //   用 Loader 只建立其中一個，避免兩個面板同時接收自我測試指令。
    // 2026-11-27：預設改為「多機面板」FdeMultiVehiclePanel（照使用者教學影片／CSDN 文件的操作流程）。
    //   panelStyle：multi＝多機面板（預設）、dock＝P3 卡片面板、legacy＝舊版三步面板；面板上方的下拉選單可直接切換。
    //   舊的 useNewDock 保留不刪（只在 panelStyle 為空時參考），避免舊設定檔讀不到。
    Settings {
        id: panelFlags
        category: "FDE/FormationPanel"
        property bool   useNewDock: true
        property string panelStyle: "multi"
    }
    readonly property var _styles: ["multi", "dock", "legacy"]
    readonly property string _style: _styles.indexOf(panelFlags.panelStyle) >= 0 ? panelFlags.panelStyle
                                                                                 : (panelFlags.useNewDock ? "dock" : "legacy")
    RowLayout {
        Layout.fillWidth: true
        QGCLabel { text: "面板樣式"; font.pointSize: ScreenTools.smallFontPointSize; color: "#9aa3ab" }
        QGCComboBox {
            Layout.preferredWidth: ScreenTools.defaultFontPixelWidth * 16
            font.pointSize: ScreenTools.smallFontPointSize
            model: ["多機面板", "卡片面板", "舊版三步"]
            currentIndex: root._styles.indexOf(root._style)
            onActivated: (i) => panelFlags.panelStyle = root._styles[i]
        }
        Item { Layout.fillWidth: true }
    }
    Loader {
        Layout.fillWidth: true
        sourceComponent: root._style === "multi" ? multiPanel : (root._style === "dock" ? newDock : oldQuick)
    }
    Component { id: multiPanel; FdeMultiVehiclePanel { } }
    Component { id: newDock;  FdeFormationDock { } }
    Component { id: oldQuick; FdeFormationQuick { } }

    // 自我測試用：formation:show／formation:hide（一般使用不會收到）
    Connections {
        target: FdeSelfTest
        function onCommandIssued(command) {
            if (command === "formation:show") { root.setShown(true) }
            else if (command === "formation:hide") { root.setShown(false) }
            else if (command.startsWith("formation:style:")) { panelFlags.panelStyle = command.substring(16) }
        }
    }
}
