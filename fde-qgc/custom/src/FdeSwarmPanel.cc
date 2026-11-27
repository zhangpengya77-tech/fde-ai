// FDE-QGC｜多機面板專用後端（2026-11-27；FDE 自行實作）
//
// 為什麼獨立成這個檔：使用者規定「只改面板」——模擬仿真、連線、單機／多機編隊既有功能、八字考核都不能動。
// 所以新面板需要、但舊程式沒有的動作（開關編隊、逐項設參數、解鎖、切模式、開始任務、多機任務）全部「新增」在這裡，
// 既有的 FdeSwarm.cc／FdeSwarmFormation.cc 一行不改；能重用的既有功能（起飛、跟隨、返航、降落、懸停、緊急停機、
// 一鍵部署）由 QML 直接呼叫原本的函式。
//
// 操作流程參照：使用者 YouTube 教學系列 1～5 與超維空間 CSDN 公開文件（只參照「流程與欄位」，clean-room 重寫，
// 不使用對方程式、圖示、素材，不反編譯）。
//
// 安全界線（與既有編隊相同）：
//   - 只對「FDE 模擬連線」上的飛機送指令（_simVehicle 把關），真機一律拒絕並寫進面板訊息。
//   - 參數只開放 FOLL_* 白名單，數值超出範圍直接拒絕。
//   - 這個檔不會起飛、不會自動解鎖；解鎖、開始任務都由使用者在面板上按（面板先跳確認）。
#include "FdeSwarm.h"

#include "Fact.h"
#include "FirmwarePlugin.h"
#include "MissionController.h"
#include "MissionItem.h"
#include "MissionManager.h"
#include "MultiVehicleManager.h"
#include "ParameterManager.h"
#include "PlanMasterController.h"
#include "Vehicle.h"

#include <QtCore/QFileInfo>
#include <QtCore/QHash>
#include <QtCore/QUrl>
#include <QtCore/QPointer>
#include <QtCore/QTimer>
#include <QtCore/QtNumeric>

namespace {

/// 面板「Follow 參數設置」可以寫的參數與合法範圍（白名單；其他名稱一律拒絕）
struct ParamRule {
    double minV;
    double maxV;
    bool integer;
};

const QHash<QString, ParamRule> &panelParamRules()
{
    static const QHash<QString, ParamRule> rules = {
        { QStringLiteral("FOLL_SYSID"),      { 1, 255, true } },    // 跟隨主機（長機）系統 ID
        { QStringLiteral("FOLL_DIST_MAX"),   { 1, 1000, false } },  // 跟隨最遠距離（公尺），超過就不跟
        { QStringLiteral("FOLL_YAW_BEHAVE"), { 0, 3, true } },      // 機頭朝向：0 不控制、1 朝向長機、2 同長機航向、3 朝飛行方向
        { QStringLiteral("FOLL_ALT_TYPE"),   { 0, 1, true } },      // 高度類型：0 絕對（海拔）、1 相對（起飛點）
        { QStringLiteral("FOLL_OFS_TYPE"),   { 0, 1, true } },      // 偏移座標系：0 北東下、1 相對長機機頭
    };
    return rules;
}

QString idsText(const QStringList &ids)
{
    return ids.isEmpty() ? QStringLiteral("（無）") : ids.join(QStringLiteral("、"));
}

} // namespace

// ---------------------------------------------------------------------------
// 一鍵開啟／關閉編隊：所有勾選的模擬機寫 FOLL_ENABLE=1／0
// 開啟後 ArduPilot 才會出現其他 FOLL_* 參數，所以接著把整份參數重新讀一次（FDE 做法：不必重開飛控）。
// ---------------------------------------------------------------------------
void FdeSwarm::panelFollowEnable(const QVariantList &ids, bool enable)
{
    QStringList errors;
    QStringList done;
    for (const QVariant &idVar : ids) {
        const int id = idVar.toInt();
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        if (!_setParam(v, QStringLiteral("FOLL_ENABLE"), enable ? 1 : 0)) {
            errors << QStringLiteral("%1 號沒有 FOLL_ENABLE 參數（參數尚未載入完成？）").arg(id);
            continue;
        }
        done << QString::number(id);
        // 等寫入完成後再重新讀參數，讓 FOLL_OFS_X 等參數出現（或消失）
        QPointer<Vehicle> guard(v);
        QTimer::singleShot(1500, this, [guard]() {
            if (guard) {
                guard->parameterManager()->refreshAllParameters();
            }
        });
    }
    emit panelLog(QStringLiteral("%1編隊（FOLL_ENABLE=%2）：%3")
                      .arg(enable ? QStringLiteral("已開啟") : QStringLiteral("已關閉"))
                      .arg(enable ? 1 : 0)
                      .arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}

// ---------------------------------------------------------------------------
// Follow 參數逐項設置（每列一個「設置」按鈕）：白名單＋範圍檢查後寫入所有勾選的模擬機。
// 同時更新 followConfig，讓之後的「保存偏移」「讀取隊形檔」（一鍵部署）沿用同一組值，不會被蓋回舊值。
// ---------------------------------------------------------------------------
void FdeSwarm::panelSetParam(const QVariantList &ids, const QString &name, double value)
{
    const auto &rules = panelParamRules();
    if (!rules.contains(name)) {
        emit panelLog(QStringLiteral("拒絕：面板不開放設定參數 %1").arg(name));
        return;
    }
    const ParamRule rule = rules.value(name);
    if (!qIsFinite(value) || value < rule.minV || value > rule.maxV || (rule.integer && value != qRound(value))) {
        emit panelLog(QStringLiteral("拒絕：%1 必須是 %2～%3%4，收到 %5")
                          .arg(name).arg(rule.minV).arg(rule.maxV)
                          .arg(rule.integer ? QStringLiteral(" 的整數") : QString())
                          .arg(value));
        return;
    }

    QStringList errors;
    QStringList done;
    for (const QVariant &idVar : ids) {
        const int id = idVar.toInt();
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        if (!_setParam(v, name, value)) {
            errors << QStringLiteral("%1 號沒有 %2（請先「一鍵開啟編隊」）").arg(id).arg(name);
            continue;
        }
        done << QString::number(id);
    }

    // 同步到既有的 followConfig（只改對應的那一項；FOLL_SYSID 由面板自己記長機）
    QVariantMap cfg;
    if (name == QLatin1String("FOLL_DIST_MAX")) {
        cfg.insert(QStringLiteral("distMax"), value);
    } else if (name == QLatin1String("FOLL_YAW_BEHAVE")) {
        cfg.insert(QStringLiteral("yawBehave"), qRound(value));
    } else if (name == QLatin1String("FOLL_ALT_TYPE")) {
        cfg.insert(QStringLiteral("altType"), qRound(value));
    } else if (name == QLatin1String("FOLL_OFS_TYPE")) {
        cfg.insert(QStringLiteral("frame"), qRound(value) == 0 ? QStringLiteral("ned") : QStringLiteral("heading"));
    }
    if (!cfg.isEmpty()) {
        setFollowConfig(cfg);
    }

    emit panelLog(QStringLiteral("所有勾選設備的 %1 已設為 %2：%3").arg(name).arg(value).arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}

// ---------------------------------------------------------------------------
// 解鎖／上鎖（一般上鎖，不強制；空中上鎖 ArduPilot 會拒絕——要強制停槳請用既有的「緊急停機」）
// ---------------------------------------------------------------------------
void FdeSwarm::panelArm(const QVariantList &ids, bool arm)
{
    QStringList errors;
    QStringList done;
    for (const QVariant &idVar : ids) {
        const int id = idVar.toInt();
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        v->setArmedShowError(arm);
        done << QString::number(id);
    }
    emit panelLog(QStringLiteral("已送出%1：%2").arg(arm ? QStringLiteral("解鎖") : QStringLiteral("上鎖")).arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}

// ---------------------------------------------------------------------------
// 設為選定模式：下拉選單選好模式後，所有勾選的模擬機切換過去（模式名稱必須是該機支援的）
// ---------------------------------------------------------------------------
void FdeSwarm::panelSetMode(const QVariantList &ids, const QString &mode)
{
    QStringList errors;
    QStringList done;
    for (const QVariant &idVar : ids) {
        const int id = idVar.toInt();
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        if (!v->flightModes().contains(mode)) {
            errors << QStringLiteral("%1 號不支援模式 %2").arg(id).arg(mode);
            continue;
        }
        v->setFlightMode(mode);
        done << QString::number(id);
    }
    emit panelLog(QStringLiteral("已切換模式 %1：%2").arg(mode).arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}

// ---------------------------------------------------------------------------
// 多機任務：同一個 .plan 依「方向＋間距」平移後分給每架模擬機上傳
//   第 i 架（依系統 ID 由小到大，從 0 起算）：橫向 → 往東 i×間距；縱向 → 往南 i×間距（排在後面）
//   用 QGC 內建 PlanMasterController（與飛行畫面「上傳航線」相同流程），每架一個，上傳完成後自動刪除。
//   這裡只上傳航點，不解鎖、不起飛、不切模式；要執行請再按「開始任務」。
// ---------------------------------------------------------------------------
void FdeSwarm::panelUploadPlan(const QVariantList &ids, const QString &planUrl, const QString &direction, double spacingM)
{
    const QUrl url(planUrl);
    const QString path = url.isLocalFile() ? url.toLocalFile() : planUrl;
    if (path.isEmpty() || !QFileInfo::exists(path) || !path.endsWith(QStringLiteral(".plan"), Qt::CaseInsensitive)) {
        emit panelLog(QStringLiteral("請先「讀取任務文件」選一個 .plan 檔"));
        return;
    }
    if (!qIsFinite(spacingM) || spacingM < 1 || spacingM > 50) {
        emit panelLog(QStringLiteral("任務間距必須是 1～50 m"));
        return;
    }
    QList<int> sorted;
    for (const QVariant &idVar : ids) {
        sorted << idVar.toInt();
    }
    std::sort(sorted.begin(), sorted.end());

    QStringList errors;
    QStringList done;
    int slot = 0;
    for (int id : sorted) {
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        const double shift = slot * spacingM;
        const double east = direction == QLatin1String("v") ? 0.0 : shift;
        const double north = direction == QLatin1String("v") ? -shift : 0.0;
        ++slot;

        // deleteWhenSendCompleted=true：上傳完成後自己刪除；60 秒後若還在（例如上傳失敗）也收掉，避免殘留
        auto *pmc = new PlanMasterController(this);
        pmc->startStaticActiveVehicle(v, true);
        pmc->loadFromFile(path);
        if (!pmc->containsItems()) {
            errors << QStringLiteral("%1 號：任務文件沒有航點或無法讀取").arg(id);
            pmc->deleteLater();
            continue;
        }
        pmc->missionController()->offsetMission(east, north, 0.0, true, true);
        // 上傳完成時回報：航點數與第一個有座標航點的位置（讓使用者確認每架拿到的是平移後的航線）
        MissionManager *mm = v->missionManager();
        connect(mm, &PlanManager::sendComplete, this, [this, id, mm](bool error) {
            if (error) {
                emit panelLog(QStringLiteral("%1 號任務上傳失敗").arg(id));
                return;
            }
            QString first;
            for (const MissionItem *item : mm->missionItems()) {
                if (item->command() == MAV_CMD_NAV_WAYPOINT) {
                    first = QStringLiteral("，第一個航點 %1, %2").arg(item->param5(), 0, 'f', 6).arg(item->param6(), 0, 'f', 6);
                    break;
                }
            }
            emit panelLog(QStringLiteral("%1 號任務上傳完成：%2 個項目%3").arg(id).arg(mm->missionItems().count()).arg(first));
        }, Qt::SingleShotConnection);
        pmc->sendToVehicle();
        QPointer<PlanMasterController> guard(pmc);
        QTimer::singleShot(60000, this, [guard]() {
            if (guard) {
                guard->deleteLater();
            }
        });
        done << QStringLiteral("%1 號（東 %2 m、北 %3 m）").arg(id).arg(east).arg(north);
    }
    emit panelLog(QStringLiteral("上傳任務「%1」：%2").arg(QFileInfo(path).fileName()).arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}

QStringList FdeSwarm::panelFlightModes(int vehicleId) const
{
    Vehicle *v = MultiVehicleManager::instance()->getVehicleById(vehicleId);
    return v ? v->flightModes() : QStringList();
}

// ---------------------------------------------------------------------------
// 開始任務：已解鎖、且飛控上已有航點的模擬機切到任務模式開始執行（QGC 內建 startMission）
// ---------------------------------------------------------------------------
void FdeSwarm::panelStartMission(const QVariantList &ids)
{
    QStringList errors;
    QStringList done;
    for (const QVariant &idVar : ids) {
        const int id = idVar.toInt();
        Vehicle *v = _simVehicle(id, errors);
        if (!v) {
            continue;
        }
        if (!v->armed()) {
            errors << QStringLiteral("%1 號未解鎖").arg(id);
            continue;
        }
        v->startMission();
        done << QString::number(id);
    }
    emit panelLog(QStringLiteral("已送出開始任務：%1").arg(idsText(done))
                  + (errors.isEmpty() ? QString() : QStringLiteral("；注意：") + errors.join(QStringLiteral("；"))));
}
