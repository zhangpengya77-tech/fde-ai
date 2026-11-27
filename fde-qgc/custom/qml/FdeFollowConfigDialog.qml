// FDE-QGC｜「Follow 參數」對話框（FDE 自行實作；依公開教學影片可觀察到的「兩個分頁的跟隨參數設定」概念重寫，
// 未使用其他地面站的程式、圖示、配色或文字）。
// 分頁一「一鍵設置」：長機、隊形、間距、高度階梯、偏移座標系與其他 FOLL_* 全域設定 → 儲存／套用（一鍵部署）
// 分頁二「精確設置」：逐架表格（參與、跟隨對象、X、Y、Z、單機寫入）
// 全域設定存在 QSettings「FDE/FollowConfig」（FdeSwarm.followConfig），預設值與舊版寫死的值相同。
// 安全：這個對話框只改參數，不起飛、不切模式；送出前由 FdeSwarm 再檢查一次是否為模擬機。
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import FDE.Tools

Popup {
    id: dlg

    property var dock: null                 // FdeFormationDock（提供飛機清單、偏移與部署）

    readonly property real _fw: ScreenTools.defaultFontPixelWidth
    readonly property real _fh: ScreenTools.defaultFontPixelHeight
    readonly property var  _cfg: FdeSwarm.followConfig

    modal: true
    focus: true
    padding: _fh * 0.6
    closePolicy: Popup.CloseOnEscape
    anchors.centerIn: Overlay.overlay
    background: Rectangle { color: "#202428"; radius: 8; border.color: "#4c8bd6" }

    // 開啟時把目前設定帶進欄位
    onOpened: {
        frameNed.checked = _cfg.frame === "ned"; frameHead.checked = !frameNed.checked
        altType.currentIndex = _cfg.altType === 0 ? 0 : 1
        yaw.currentIndex = Math.max(0, Math.min(3, _cfg.yawBehave))
        distMax.text = String(_cfg.distMax)
        posP.text = _cfg.posP >= 0 ? String(_cfg.posP) : ""
        minSp.text = String(_cfg.minSpacing)
    }

    function saveConfig() {
        const cfg = {
            frame: frameNed.checked ? "ned" : "heading",
            altType: altType.currentIndex === 0 ? 0 : 1,
            yawBehave: yaw.currentIndex,
            distMax: Number(distMax.text),
            posP: posP.text.trim() === "" ? -1 : Number(posP.text),
            minSpacing: Number(minSp.text)
        }
        FdeSwarm.setFollowConfig(cfg)
    }

    contentItem: ColumnLayout {
        spacing: _fh * 0.4

        RowLayout {
            QGCLabel { text: "Follow 參數"; font.bold: true; font.pointSize: ScreenTools.mediumFontPointSize }
            Item { Layout.fillWidth: true }
            QGCButton { text: "關閉"; onClicked: dlg.close() }
        }
        TabBar {
            id: tabs
            Layout.fillWidth: true
            TabButton { text: "一鍵設置" }
            TabButton { text: "精確設置" }
        }

        StackLayout {
            currentIndex: tabs.currentIndex
            Layout.preferredWidth: _fw * 62

            // ---------- 一鍵設置 ----------
            GridLayout {
                columns: 2
                columnSpacing: _fw; rowSpacing: _fh * 0.3
                QGCLabel { text: "長機" }
                QGCLabel { text: dlg.dock ? (dlg.dock.leaderId > 0 ? ("系統 ID " + dlg.dock.leaderId + "（在面板「長機」下拉選單更換）") : "尚未選擇") : "" }
                QGCLabel { text: "偏移座標系" }
                RowLayout {
                    QGCRadioButton { id: frameHead; text: "機頭（X 前／Y 右）" }
                    QGCRadioButton { id: frameNed; text: "NED（X 北／Y 東）" }
                }
                QGCLabel { text: "高度類型" }
                QGCComboBox { id: altType; model: ["0 絕對高度", "1 相對起飛點（預設）"]; Layout.preferredWidth: _fw * 26 }
                QGCLabel { text: "航向行為" }
                // ArduPilot Copter-4.6.3 AP_Follow 原始碼：FOLL_YAW_BEHAVE 只有 0～3（規格寫 0～4，以韌體為準）
                QGCComboBox { id: yaw; model: ["0 不控制", "1 面向長機", "2 與長機同向（預設）", "3 沿飛行方向"]; Layout.preferredWidth: _fw * 26 }
                QGCLabel { text: "失效距離（m）" }
                QGCTextField { id: distMax; Layout.preferredWidth: _fw * 10; inputMethodHints: Qt.ImhFormattedNumbersOnly }
                QGCLabel { text: "位置增益 POS_P" }
                QGCTextField { id: posP; placeholderText: "空白＝用韌體預設"; Layout.preferredWidth: _fw * 18 }
                QGCLabel { text: "最小間距（m）" }
                QGCTextField { id: minSp; Layout.preferredWidth: _fw * 10 }
                Item { width: 1; height: 1 }
                RowLayout {
                    QGCButton { text: "儲存設定"; onClicked: dlg.saveConfig() }
                    QGCButton {
                        text: "儲存並一鍵部署"
                        enabled: dlg.dock && dlg.dock.blockReason("deploy") === ""
                        onClicked: { dlg.saveConfig(); dlg.dock.deployNow(); dlg.close() }
                    }
                }
                QGCLabel {
                    Layout.columnSpan: 2; Layout.preferredWidth: _fw * 60; wrapMode: Text.WordWrap
                    color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize
                    text: "改變座標系後，面板上的 X／Y 標籤會同步改成「前／右」或「北／東」；已輸入的數值不會自動換算。"
                          + (dlg.dock && dlg.dock.blockReason("deploy") !== "" ? "（目前不能部署：" + dlg.dock.blockReason("deploy") + "）" : "")
                }
            }

            // ---------- 精確設置：逐架表格 ----------
            ColumnLayout {
                spacing: _fh * 0.2
                RowLayout {
                    spacing: _fw * 0.6
                    QGCLabel { text: "參與"; Layout.preferredWidth: _fw * 5; color: "#9aa3ab" }
                    QGCLabel { text: "ID"; Layout.preferredWidth: _fw * 4; color: "#9aa3ab" }
                    QGCLabel { text: "跟隨對象"; Layout.preferredWidth: _fw * 8; color: "#9aa3ab" }
                    QGCLabel { text: (dlg.dock && dlg.dock.frameNed ? "X 北" : "X 前") + "　　　" + (dlg.dock && dlg.dock.frameNed ? "Y 東" : "Y 右") + "　　　Z 上"; color: "#9aa3ab" }
                }
                Repeater {
                    model: dlg.dock ? dlg.dock.simIds() : []
                    delegate: RowLayout {
                        required property int modelData
                        readonly property bool lead: dlg.dock.leaderId === modelData
                        spacing: _fw * 0.6
                        QGCCheckBox { Layout.preferredWidth: _fw * 5; checked: dlg.dock.isChecked(modelData); onClicked: dlg.dock.setChecked(modelData, checked) }
                        QGCLabel { text: modelData; font.bold: true; Layout.preferredWidth: _fw * 4 }
                        QGCLabel { text: parent.lead ? "（長機）" : String(dlg.dock.leaderId); Layout.preferredWidth: _fw * 8; color: parent.lead ? "#e8b54a" : "white" }
                        Repeater {
                            model: 3
                            delegate: QGCTextField {
                                required property int index
                                visible: !parent.lead
                                Layout.preferredWidth: _fw * 7
                                text: Number(dlg.dock.offsetOf(parent.modelData)[index]).toFixed(1)
                                onEditingFinished: { const v = Number(text); if (isFinite(v)) dlg.dock.setOffset(parent.modelData, index, v) }
                            }
                        }
                        QGCButton {
                            visible: !parent.lead
                            text: "單機寫入"
                            enabled: dlg.dock.blockReason("deploy") === ""
                            onClicked: dlg.dock.deployOne(modelData)
                        }
                    }
                }
                QGCLabel {
                    Layout.preferredWidth: _fw * 60; wrapMode: Text.WordWrap; color: "#9aa3ab"; font.pointSize: ScreenTools.smallFontPointSize
                    text: "跟隨對象固定為目前長機（地面站只轉送一架長機的位置）。「單機寫入」只改這一架的 FOLL_* 參數並回讀驗證，不影響其他從機。"
                }
            }
        }
    }
}
