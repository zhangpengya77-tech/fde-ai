#include "FdeFigure8Sim.h"

#include "Fact.h"
#include "FdeSitl.h"
#include "FirmwarePlugin.h"
#include "MissionItem.h"
#include "MissionManager.h"
#include "MultiVehicleManager.h"
#include "QmlObjectListModel.h"
#include "Vehicle.h"
#include "VehicleLinkManager.h"

#include <QtCore/QDateTime>
#include <QtCore/QDir>
#include <QtCore/QFile>
#include <QtCore/QJsonDocument>
#include <QtCore/QJsonObject>
#include <QtCore/QStandardPaths>
#include <QtCore/QTimer>
#include <QtPositioning/QGeoCoordinate>

namespace {
// 單機 SITL 連線名稱（FdeSitl::connectLink 建立的動態連線）
const QString kSitlLinkName = QStringLiteral("FDE SITL I11");
// 等待模式切換／任務索引確認的時間（毫秒）
constexpr int kModeWaitMs = 5000;
// 等待任務上傳完成的時間（毫秒；狀態機自身另有 20 秒逾時）
constexpr int kUploadWaitMs = 20000;

/// 只呼叫一次的回呼包裝（訊號、逾時誰先到誰算）
struct OnceDone {
    FdeQgc::Done done;
    bool fired = false;
    void fire(bool ok, const std::string &err)
    {
        if (fired) {
            return;
        }
        fired = true;
        if (done) {
            done(ok, err);
        }
    }
};

/// COMMAND_ACK 回呼需要的資料（堆積配置，回呼後釋放）
struct CmdCtx {
    FdeQgc::Done done;
};

void cmdResultHandler(void *data, int /*compId*/, const mavlink_command_ack_t &ack, Vehicle::MavCmdResultFailureCode_t failureCode)
{
    std::unique_ptr<CmdCtx> ctx(static_cast<CmdCtx *>(data));
    const bool ok = (failureCode == Vehicle::MavCmdResultCommandResultOnly) && (ack.result == MAV_RESULT_ACCEPTED);
    std::string err;
    if (!ok) {
        if (failureCode != Vehicle::MavCmdResultCommandResultOnly) {
            err = Vehicle::mavCmdResultFailureCodeToString(failureCode).toStdString();
        } else {
            err = "飛控拒絕（MAV_RESULT=" + std::to_string(ack.result) + "）";
        }
    }
    // 延到下一輪事件迴圈，避免在 QGC 的 ACK 處理中重入狀態機
    FdeQgc::Done d = ctx->done;
    QTimer::singleShot(0, [d, ok, err]() { if (d) d(ok, err); });
}
} // namespace

// ============================================================================
// FdeFigure8VehicleControl：以 QGC Vehicle 實作 IVehicleControl
// ============================================================================

void FdeFigure8VehicleControl::_later(FdeQgc::Done d, bool ok, const std::string &err)
{
    QTimer::singleShot(0, [d, ok, err]() { if (d) d(ok, err); });
}

void FdeFigure8VehicleControl::uploadMission(const std::vector<FdeQgc::MissionItem> &items, FdeQgc::Done d)
{
    Vehicle *v = _vehicle;
    if (!v || !v->missionManager()) {
        _later(d, false, "沒有飛機");
        return;
    }
    // 轉成 QGC MissionItem（PlanManager 會接手並釋放這些物件）
    QList<MissionItem *> list;
    for (const auto &it : items) {
        list.append(new MissionItem(it.seq, static_cast<MAV_CMD>(it.command), static_cast<MAV_FRAME>(it.frame),
                                    it.p1, it.p2, it.p3, it.p4, it.lat, it.lon, it.alt,
                                    it.autocontinue != 0, it.seq == 0));
    }
    auto once = std::make_shared<OnceDone>();
    once->done = d;
    auto conns = std::make_shared<QList<QMetaObject::Connection>>();
    auto cleanup = [conns]() { for (const auto &c : *conns) QObject::disconnect(c); conns->clear(); };
    // sendComplete(error)：PlanManager 收到飛控 MISSION_ACK（MAV_MISSION_ACCEPTED）後才會以 error=false 發出
    conns->append(connect(v->missionManager(), &PlanManager::sendComplete, this, [once, cleanup](bool error) {
        cleanup();
        once->fire(!error, error ? "飛控未接受任務（MISSION_ACK 錯誤）" : "");
    }));
    conns->append(connect(v->missionManager(), &PlanManager::error, this, [once, cleanup](int, const QString &msg) {
        cleanup();
        once->fire(false, msg.toStdString());
    }));
    QTimer::singleShot(kUploadWaitMs, this, [once, cleanup]() {
        cleanup();
        once->fire(false, "上傳逾時（未收到 MISSION_ACK）");
    });
    v->missionManager()->writeMissionItems(list);
}

void FdeFigure8VehicleControl::_waitMode(const QString &qgcMode, FdeQgc::Done d)
{
    Vehicle *v = _vehicle;
    if (!v) {
        _later(d, false, "沒有飛機");
        return;
    }
    if (qgcMode.isEmpty()) {
        _later(d, false, "此韌體沒有對應的飛行模式");
        return;
    }
    const std::string want = normalizeMode(qgcMode);
    if (normalizeMode(v->flightMode()) == want) {
        _later(d, true, "");
        return;
    }
    auto once = std::make_shared<OnceDone>();
    once->done = d;
    auto conn = std::make_shared<QMetaObject::Connection>();
    // 以 HEARTBEAT 回報的新模式為準（比 COMMAND_ACK 更能證明真的切過去了）
    *conn = connect(v, &Vehicle::flightModeChanged, this, [once, conn, want](const QString &mode) {
        if (normalizeMode(mode) != want) {
            return;
        }
        QObject::disconnect(*conn);
        once->fire(true, "");
    });
    QTimer::singleShot(kModeWaitMs, this, [once, conn, want]() {
        QObject::disconnect(*conn);
        once->fire(false, "切換到 " + want + " 逾時（HEARTBEAT 未回報新模式）");
    });
    v->setFlightMode(qgcMode);
}

void FdeFigure8VehicleControl::setMode(const std::string &mode, FdeQgc::Done d)
{
    Vehicle *v = _vehicle;
    if (!v || !v->firmwarePlugin()) {
        _later(d, false, "沒有飛機");
        return;
    }
    // 狀態機用大寫名稱；轉成此韌體在 QGC 內的模式名稱
    QString qgcMode;
    if (mode == "AUTO") qgcMode = v->firmwarePlugin()->missionFlightMode();
    else if (mode == "RTL") qgcMode = v->firmwarePlugin()->rtlFlightMode();
    else if (mode == "LAND") qgcMode = v->firmwarePlugin()->landFlightMode();
    else if (mode == "BRAKE") qgcMode = v->firmwarePlugin()->pauseFlightMode();
    else qgcMode = QString::fromStdString(mode);
    _waitMode(qgcMode, d);
}

void FdeFigure8VehicleControl::_command(int cmd, float p1, float p2, FdeQgc::Done d)
{
    Vehicle *v = _vehicle;
    if (!v) {
        _later(d, false, "沒有飛機");
        return;
    }
    auto *ctx = new CmdCtx{d};
    const Vehicle::MavCmdAckHandlerInfo_t info{&cmdResultHandler, ctx, nullptr, nullptr};
    v->sendMavCommandWithHandler(&info, v->defaultComponentId(), static_cast<MAV_CMD>(cmd), p1, p2);
}

void FdeFigure8VehicleControl::arm(FdeQgc::Done d)
{
    // MAV_CMD_COMPONENT_ARM_DISARM，param1 = 1（解鎖）；等 COMMAND_ACK
    _command(MAV_CMD_COMPONENT_ARM_DISARM, 1.0f, 0.0f, d);
}

void FdeFigure8VehicleControl::startMission(int firstSeq, FdeQgc::Done d)
{
    // MAV_CMD_MISSION_START；等 COMMAND_ACK。
    // ArduCopter 只接受 param1=param2=0（從任務開頭執行；2026-11-22 SITL 實測帶 param1=1 會回 DENIED），
    // 新上傳的任務本來就從 seq 1（TAKEOFF）開始，所以 firstSeq 只做檢查不送出。
    if (firstSeq != 1) {
        _later(d, false, "此韌體只能從任務開頭啟動");
        return;
    }
    _command(MAV_CMD_MISSION_START, 0.0f, 0.0f, d);
}

void FdeFigure8VehicleControl::setCurrentSeq(int seq, FdeQgc::Done d)
{
    Vehicle *v = _vehicle;
    if (!v || !v->missionManager()) {
        _later(d, false, "沒有飛機");
        return;
    }
    if (v->missionManager()->currentIndex() == seq) {
        _later(d, true, "");
        return;
    }
    auto once = std::make_shared<OnceDone>();
    once->done = d;
    auto conn = std::make_shared<QMetaObject::Connection>();
    // 等飛控回報 MISSION_CURRENT = seq
    *conn = connect(v->missionManager(), &PlanManager::currentIndexChanged, this, [once, conn, seq](int idx) {
        if (idx != seq) {
            return;
        }
        QObject::disconnect(*conn);
        once->fire(true, "");
    });
    QTimer::singleShot(kModeWaitMs, this, [once, conn]() {
        QObject::disconnect(*conn);
        once->fire(false, "設定任務索引逾時（未收到 MISSION_CURRENT）");
    });
    v->setCurrentMissionSequence(seq);
}

void FdeFigure8VehicleControl::pauseHold(FdeQgc::Done d)
{
    // ArduCopter 的暫停模式是 Brake（原地剎停保持）
    setMode("BRAKE", d);
}

void FdeFigure8VehicleControl::rtl(FdeQgc::Done d) { setMode("RTL", d); }
void FdeFigure8VehicleControl::land(FdeQgc::Done d) { setMode("LAND", d); }

// ============================================================================
// FdeFigure8Sim：QML 單例
// ============================================================================

FdeFigure8Sim::FdeFigure8Sim(FdeSitl *sitl, QObject *parent)
    : QObject(parent)
    , _sitl(sitl)
    , _ctl(_control)
{
    _clock.start();
    _timer.setInterval(200);   // 5 Hz 餵遙測
    connect(&_timer, &QTimer::timeout, this, &FdeFigure8Sim::_poll);
    _timer.start();
}

QString FdeFigure8Sim::state() const { return QString::fromLatin1(FdeQgc::toString(_ctl.state())); }

QStringList FdeFigure8Sim::log() const
{
    QStringList out;
    for (const auto &s : _ctl.log()) {
        out.append(QString::fromStdString(s));
    }
    return out;
}

QVariantMap FdeFigure8Sim::evaluation() const
{
    const auto &e = _ctl.evaluation();
    return {
        {QStringLiteral("samples"), e.samples},
        {QStringLiteral("maxDevM"), e.maxDevM},
        {QStringLiteral("meanDevM"), e.meanDevM},
        {QStringLiteral("rmsDevM"), e.rmsDevM},
        {QStringLiteral("completionRatio"), e.completionRatio},
        {QStringLiteral("centerPassed"), e.centerPassed},
        {QStringLiteral("centerMinDistM"), e.centerMinDistM},
        {QStringLiteral("rtlCompleted"), e.rtlCompleted},
        {QStringLiteral("finalDistToHomeM"), e.finalDistToHomeM},
        {QStringLiteral("altMaxDevM"), e.altMaxDevM},
        // HQGC 八字考核公式（評分制分數＋合格制判定）
        {QStringLiteral("hqgcStarted"), e.hqgcStarted},
        {QStringLiteral("hqgcScore"), e.hqgc.score},
        {QStringLiteral("hqgcPassed"), e.hqgc.passed},
        {QStringLiteral("hqgcReasons"), QString::fromStdString(e.hqgc.failureReasons)},
        {QStringLiteral("hqgcMeanPathErrM"), e.hqgc.meanPathErrM},
        {QStringLiteral("hqgcMaxPathErrM"), e.hqgc.maxPathErrM},
        {QStringLiteral("hqgcMaxAltErrM"), e.hqgc.maxAltErrM},
        {QStringLiteral("hqgcSpeedCompliance"), e.hqgc.speedCompliance},
        {QStringLiteral("hqgcMeanHeadingErrDeg"), e.hqgc.meanHeadingErrDeg},
        {QStringLiteral("hqgcElapsedS"), e.hqgc.elapsedS},
        {QStringLiteral("hqgcCompleted"), e.hqgc.completedBothLobes},
        {QStringLiteral("passed"), e.passed},
        {QStringLiteral("latTolM"), _ctl.mission().params.latTolM},
        {QStringLiteral("altTolM"), _ctl.mission().params.altTolM},
        {QStringLiteral("label"), QString::fromStdString(e.label)},
    };
}

QVariantMap FdeFigure8Sim::missionSummary() const
{
    const auto &m = _ctl.mission();
    return {
        {QStringLiteral("items"), static_cast<int>(m.items.size())},
        {QStringLiteral("firstSeq"), m.figure8FirstSeq},
        {QStringLiteral("lastSeq"), m.figure8LastSeq},
        {QStringLiteral("radiusM"), m.params.radiusM},
        {QStringLiteral("relAltM"), m.params.relAltM},
        {QStringLiteral("speedMps"), m.params.speedMps},
        {QStringLiteral("homeValid"), _homeValid},
    };
}

QVariantList FdeFigure8Sim::plannedPath() const
{
    // 規劃路徑（局部 N/E 公尺），給畫面畫預覽圖
    QVariantList out;
    for (const auto &p : _ctl.mission().plannedLocal) {
        out.append(QVariantMap{{QStringLiteral("n"), p.northM}, {QStringLiteral("e"), p.eastM}});
    }
    return out;
}

QVariantList FdeFigure8Sim::trackPath() const
{
    // 實際軌跡最多回傳 600 點（抽樣），避免畫面卡頓
    QVariantList out;
    const auto &t = _ctl.track();
    const size_t step = std::max<size_t>(1, t.size() / 600);
    for (size_t i = 0; i < t.size(); i += step) {
        out.append(QVariantMap{{QStringLiteral("n"), t[i].northM}, {QStringLiteral("e"), t[i].eastM}});
    }
    return out;
}

Vehicle *FdeFigure8Sim::_findSitlVehicle(FdeQgc::VehicleIdentity &id)
{
    // 只找「所有連線都是 FDE SITL I11」的飛機；有數傳等其他連線一律視為真機
    for (int i = 0; i < MultiVehicleManager::instance()->vehicles()->count(); ++i) {
        Vehicle *v = qobject_cast<Vehicle *>(MultiVehicleManager::instance()->vehicles()->get(i));
        if (!v) {
            continue;
        }
        const QStringList names = v->vehicleLinkManager()->linkNames();
        if (names.isEmpty() || names.size() != names.count(kSitlLinkName)) {
            continue;
        }
        id.heartbeat = !v->vehicleLinkManager()->communicationLost();
        id.autopilot = v->apmFirmware() ? "ArduPilot" : "Other";
        id.vehicleType = v->multiRotor() ? "Copter" : "Other";
        // SITL 身份：連線名稱 + FdeSitl 確實由本程式啟動且仍在執行
        id.sitlVerified = _sitl && _sitl->state() == QStringLiteral("running");
        const QGeoCoordinate home = v->homePosition();
        id.homeValid = home.isValid();
        id.armed = v->armed();
        id.missionActive = (FdeFigure8VehicleControl::normalizeMode(v->flightMode()) == "AUTO");
        return v;
    }
    return nullptr;
}

void FdeFigure8Sim::_poll()
{
    FdeQgc::VehicleIdentity id;
    Vehicle *v = _findSitlVehicle(id);
    _control.setVehicle(v);
    const double now = _clock.elapsed() / 1000.0;

    FdeQgc::Telemetry t;
    t.tSec = now;
    if (v) {
        const QGeoCoordinate home = v->homePosition();
        if (home.isValid()) {
            _homeLat = home.latitude(); _homeLon = home.longitude(); _homeAlt = home.altitude(); _homeValid = true;
        }
        t.connected = id.heartbeat;
        t.mode = FdeFigure8VehicleControl::normalizeMode(v->flightMode());
        t.armed = v->armed();
        const QGeoCoordinate c = v->coordinate();
        if (_homeValid && c.isValid()) {
            const auto p = FdeQgc::geoToLocal({_homeLat, _homeLon}, {c.latitude(), c.longitude()});
            t.northM = p.northM; t.eastM = p.eastM;
        }
        t.relAltM = v->altitudeRelative()->rawValue().toDouble();
        t.speedMps = v->groundSpeed()->rawValue().toDouble();
        t.currentSeq = v->missionManager() ? v->missionManager()->currentIndex() : 0;
        // ArduPilot 有 readyToFly 時以它為準；否則以「沒有 Pre-arm 錯誤訊息」判斷
        t.prearmOk = v->readyToFlyAvailable() ? v->readyToFly() : v->prearmError().isEmpty();
        _vehicleInfo = QStringLiteral("系統 ID %1｜%2｜%3｜%4")
                           .arg(v->id())
                           .arg(QString::fromStdString(id.autopilot + " " + id.vehicleType))
                           .arg(v->flightMode())
                           .arg(v->armed() ? QStringLiteral("已解鎖") : QStringLiteral("未解鎖"));
        _sitlReady = id.sitlVerified && id.heartbeat;
        if (!id.sitlVerified) {
            _vehicleInfo += QStringLiteral("｜SITL 未由仿真訓練中心啟動");
        }
    } else {
        _vehicleInfo = QStringLiteral("找不到單機 SITL（請先到「單機訓練」分頁啟動並連線）");
        _sitlReady = false;
    }

    _ctl.setIdentity(id);
    _ctl.onTelemetry(t);
    _ctl.tick(now);

    // 任務結束時自動存報告
    const QString st = state();
    if (_reportPending && st != _prevState && (st == QStringLiteral("COMPLETED") || st == QStringLiteral("ABORTED") || st == QStringLiteral("ERROR"))) {
        _reportPending = false;
        _saveReport();
    }
    _prevState = st;

    // 只有內容變了才通知畫面
    const QString sig = state() + message() + QString::number(_ctl.log().size()) + _vehicleInfo
                        + QString::number(_ctl.track().size() / 25);
    if (sig != _lastSignature) {
        _lastSignature = sig;
        emit changed();
    }
}

bool FdeFigure8Sim::generate(double radiusM, double relAltM, double speedMps, double centerNorthM, double centerEastM, double stepDeg,
                             double latTolM, double altTolM, bool examMode)
{
    // 沒有 Home 座標就不生成（不可用預設座標代替，否則航線會落在別處）；畫面以 missionSummary.homeValid 顯示原因
    if (!_homeValid) {
        emit changed();
        return false;
    }
    FdeQgc::Figure8Params p;
    p.homeLat = _homeLat; p.homeLon = _homeLon; p.homeAltM = _homeAlt;
    p.radiusM = radiusM; p.relAltM = relAltM; p.speedMps = speedMps;
    p.centerNorthM = centerNorthM; p.centerEastM = centerEastM; p.stepDeg = stepDeg;
    p.latTolM = latTolM; p.altTolM = altTolM;
    if (examMode) {   // 民航局 AC107 術科（與 FDE 網站模擬考照同規格）
        p.leftFirst = true; p.hoverAtHomeS = 5; p.endLandAtHome = true;
        // 不用 NAV_LOITER_TURNS：2026-11-22 SITL 實測 ArduCopter 4.7 不理會負半徑（左圈也飛成順時針），
        // 術科要求左圈逆時針，所以維持折線航點（方向由航點順序保證）。先前折線「卡住」的真正原因是模擬地形，已在 FdeSitl 關閉。
        p.useLoiterTurns = false;
    }
    const bool ok = _ctl.generate(p);
    emit changed();
    return ok;
}

bool FdeFigure8Sim::start()
{
    const bool ok = _ctl.start();
    if (ok) {
        _reportPending = true;
    }
    emit changed();
    return ok;
}

void FdeFigure8Sim::_saveReport()
{
    // 報告位置：自我測試時寫到測試輸出資料夾，否則寫到「文件\FDE-QGC\Figure8\<時間>」
    QString base = qEnvironmentVariable("FDE_QGC_SELFTEST_OUT");
    if (base.isEmpty()) {
        base = QStandardPaths::writableLocation(QStandardPaths::DocumentsLocation) + QStringLiteral("/FDE-QGC");
    }
    const QString dir = base + QStringLiteral("/Figure8/") + QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss"));
    if (!QDir().mkpath(dir)) {
        return;
    }
    auto write = [&dir](const QString &name, const QByteArray &body) {
        QFile f(dir + QLatin1Char('/') + name);
        if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
            f.write(body);
        }
    };
    const std::string id = QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMddHHmmss")).toStdString();
    // HQGC 公式評分另存一份（與地面站八字考核面板一致）
    {
        // 用 QJsonObject 組 JSON（避免手寫跳脫字元）
        const auto &h = _ctl.evaluation().hqgc;
        QJsonObject o;
        o.insert(QStringLiteral("formula"), QStringLiteral("HQGC v2.3.0 八字考核"));
        o.insert(QStringLiteral("started"), _ctl.evaluation().hqgcStarted);
        o.insert(QStringLiteral("score"), h.score);
        o.insert(QStringLiteral("passed"), h.passed);
        o.insert(QStringLiteral("mean_path_err_m"), h.meanPathErrM);
        o.insert(QStringLiteral("max_path_err_m"), h.maxPathErrM);
        o.insert(QStringLiteral("max_alt_err_m"), h.maxAltErrM);
        o.insert(QStringLiteral("speed_compliance"), h.speedCompliance);
        o.insert(QStringLiteral("mean_heading_err_deg"), h.meanHeadingErrDeg);
        o.insert(QStringLiteral("elapsed_s"), h.elapsedS);
        o.insert(QStringLiteral("completed_both_lobes"), h.completedBothLobes);
        o.insert(QStringLiteral("failure_reasons"), QString::fromStdString(h.failureReasons));
        write(QStringLiteral("hqgc_score.json"), QJsonDocument(o).toJson());
    }
    write(QStringLiteral("evaluation.json"), QByteArray::fromStdString(FdeQgc::evaluationJson(_ctl.evaluation(), id, FdeQgc::toString(_ctl.state()))));
    // 軌跡：時間、北、東、相對高度、地速
    QByteArray csv("t_s,north_m,east_m,rel_alt_m,speed_mps\n");
    for (const auto &s : _ctl.track()) {
        csv += QByteArray::number(s.tSec, 'f', 2) + ',' + QByteArray::number(s.northM, 'f', 3) + ',' + QByteArray::number(s.eastM, 'f', 3) + ','
               + QByteArray::number(s.relAltM, 'f', 2) + ',' + QByteArray::number(s.speedMps, 'f', 2) + '\n';
    }
    write(QStringLiteral("track.csv"), csv);
    // 規劃路徑：北、東
    QByteArray plan("north_m,east_m\n");
    for (const auto &p : _ctl.mission().plannedLocal) {
        plan += QByteArray::number(p.northM, 'f', 3) + ',' + QByteArray::number(p.eastM, 'f', 3) + '\n';
    }
    write(QStringLiteral("planned.csv"), plan);
    write(QStringLiteral("log.txt"), log().join(QLatin1Char('\n')).toUtf8());
    _lastReportDir = QDir::toNativeSeparators(dir);
}
void FdeFigure8Sim::pause() { _ctl.pause(); emit changed(); }
void FdeFigure8Sim::resume() { _ctl.resume(); emit changed(); }
void FdeFigure8Sim::returnHome() { _ctl.returnHome(); emit changed(); }
void FdeFigure8Sim::abort() { _ctl.abort(); emit changed(); }
