#pragma once

// FDE-QGC｜自動八字 SITL 仿真（仿真訓練中心 → 「自動八字」分頁）
//
// 架構：
//   - 任務狀態機在 figure8/Figure8SitlController.h（無 Qt 依賴、已有單元測試）。
//   - 本檔是 Qt 端接線：FdeFigure8VehicleControl 以 QGC 的 Vehicle / MissionManager 實作 IVehicleControl，
//     每個動作都等到飛控確認（MISSION_ACK、COMMAND_ACK、或 HEARTBEAT 回報的新模式）才回呼。
//   - FdeFigure8Sim 是給 QML 用的單例：每 200 ms 把目前飛機的遙測餵給狀態機，並把狀態、訊息、紀錄、評分傳回畫面。
//
// 安全界線（與狀態機一致）：
//   - 只接受「FDE SITL I11」單機模擬連線上的 ArduCopter，且 FdeSitl 必須是 running；真機一律拒絕。
//   - 生成航線／預覽不發任何指令；只有使用者按「啟動仿真」（QML 端先跳確認）才會上傳、解鎖、起飛。
//   - 終止 = 先 RTL，失敗改 LAND，再失敗要求人工接管；不切斷動力。

#include <QtCore/QElapsedTimer>
#include <QtCore/QObject>
#include <QtCore/QPointer>
#include <QtCore/QStringList>
#include <QtCore/QTimer>
#include <QtCore/QVariantList>
#include <QtCore/QVariantMap>

#include <memory>

#include "figure8/Figure8SitlController.h"
// QPointer 需要完整類型
#include "FdeSitl.h"
#include "Vehicle.h"

/// 以 QGC Vehicle 實作狀態機需要的飛控動作
class FdeFigure8VehicleControl : public QObject, public FdeQgc::IVehicleControl
{
    Q_OBJECT
public:
    explicit FdeFigure8VehicleControl(QObject *parent = nullptr) : QObject(parent) {}
    /// 指定要操作的飛機（只會是已驗證的 SITL 飛機）
    void setVehicle(Vehicle *vehicle) { _vehicle = vehicle; }
    Vehicle *vehicle() const { return _vehicle; }

    void uploadMission(const std::vector<FdeQgc::MissionItem> &items, FdeQgc::Done d) override;
    void setMode(const std::string &mode, FdeQgc::Done d) override;
    void arm(FdeQgc::Done d) override;
    void startMission(int firstSeq, FdeQgc::Done d) override;
    void setCurrentSeq(int seq, FdeQgc::Done d) override;
    void pauseHold(FdeQgc::Done d) override;
    void rtl(FdeQgc::Done d) override;
    void land(FdeQgc::Done d) override;

    /// 計算 QGC 飛行模式名稱的大寫版本（例："Auto"→"AUTO"），與狀態機比對用
    static std::string normalizeMode(const QString &qgcMode) { return qgcMode.trimmed().toUpper().toStdString(); }

private:
    /// 送出 MAV_CMD 並在 COMMAND_ACK 回來時呼叫 d
    void _command(int cmd, float p1, float p2, FdeQgc::Done d);
    /// 切到 qgcMode，等 HEARTBEAT 回報新模式（或逾時）才回呼
    void _waitMode(const QString &qgcMode, FdeQgc::Done d);
    /// 回呼只呼叫一次；在下一輪事件迴圈執行，避免在 QGC 訊號處理中重入狀態機
    static void _later(FdeQgc::Done d, bool ok, const std::string &err);

    QPointer<Vehicle> _vehicle;
};

class FdeFigure8Sim : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString message READ message NOTIFY changed)
    Q_PROPERTY(QStringList log READ log NOTIFY changed)
    Q_PROPERTY(QString vehicleInfo READ vehicleInfo NOTIFY changed)
    Q_PROPERTY(bool sitlReady READ sitlReady NOTIFY changed)
    Q_PROPERTY(QVariantMap evaluation READ evaluation NOTIFY changed)
    Q_PROPERTY(QVariantMap missionSummary READ missionSummary NOTIFY changed)
    Q_PROPERTY(QVariantList plannedPath READ plannedPath NOTIFY changed)
    Q_PROPERTY(QVariantList track READ trackPath NOTIFY changed)
    /// 最近一次自動儲存的報告資料夾（任務結束時寫入：評分 JSON、軌跡 CSV、執行紀錄）
    Q_PROPERTY(QString lastReportDir READ lastReportDir NOTIFY changed)

public:
    explicit FdeFigure8Sim(FdeSitl *sitl, QObject *parent = nullptr);

    QString state() const;
    QString message() const { return QString::fromStdString(_ctl.message()); }
    QStringList log() const;
    QString vehicleInfo() const { return _vehicleInfo; }
    bool sitlReady() const { return _sitlReady; }
    QVariantMap evaluation() const;
    QVariantMap missionSummary() const;
    QVariantList plannedPath() const;
    QVariantList trackPath() const;
    QString lastReportDir() const { return _lastReportDir; }

    /// 生成八字航線（只產生預覽，不碰飛控）。Home 取自目前 SITL 飛機的 Home 座標。
    Q_INVOKABLE bool generate(double radiusM, double relAltM, double speedMps, double centerNorthM, double centerEastM, double stepDeg,
                              double latTolM = 2.0, double altTolM = 1.0, bool examMode = false);   // examMode：台灣術科流程（先左圈、H 懸停 5 秒、退回 H 降落）
    /// 使用者確認後啟動：檢查身份 → 上傳 → Pre-arm → AUTO → 解鎖 → 起飛
    Q_INVOKABLE bool start();
    Q_INVOKABLE void pause();
    Q_INVOKABLE void resume();
    Q_INVOKABLE void returnHome();
    Q_INVOKABLE void abort();

signals:
    void changed();

private:
    void _poll();
    /// 任務結束（完成／終止／錯誤）時寫報告；每次啟動只寫一次
    void _saveReport();
    /// 找出單機 SITL 飛機；不是 SITL 時回傳 nullptr 並設定 _vehicleInfo 說明原因
    Vehicle *_findSitlVehicle(FdeQgc::VehicleIdentity &id);

    QPointer<FdeSitl> _sitl;
    FdeFigure8VehicleControl _control;
    FdeQgc::Figure8SitlController _ctl;
    QTimer _timer;
    QElapsedTimer _clock;
    QString _vehicleInfo;
    QString _lastSignature;
    bool _sitlReady = false;
    double _homeLat = 0, _homeLon = 0, _homeAlt = 0;
    bool _homeValid = false;
    QString _lastReportDir;
    QString _prevState;
    bool _reportPending = false;   // start() 成功後才需要寫報告
};
