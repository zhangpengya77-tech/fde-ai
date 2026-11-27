// FDE-QGC｜編隊：隊形檔、隊形庫、Follow 設定、一鍵部署（FdeSwarm 的擴充；FDE 自行實作，未使用其他地面站的程式或素材）
//
// 為什麼獨立成這個檔：多機仿真（startSwarm／connectAll／stopSwarm／refresh／tcpPortFor…）都在 FdeSwarm.cc，
// 這次改造規定仿真一律不動，所以新的編隊功能全部寫在這裡，FdeSwarm.cc 只保留舊編隊 API 的相容轉接。
//
// 安全界線（與 FdeSwarm.cc 相同）：
//   - 只對「FDE 模擬連線」上的飛機改參數或切模式（_simVehicle 把關），真機一律拒絕並說明原因。
//   - 隊形檔有任何錯誤時一律不寫入參數。
//   - 部署不會起飛、不會解鎖、不會上傳航點；只有 options.startFollow 且從機「已在空中」時才切 Follow。
#include "FdeSwarm.h"
#include "FdeFormationFormat.h"

#include "Fact.h"
#include "FirmwarePlugin.h"
#include "MultiVehicleManager.h"
#include "ParameterManager.h"
#include "Vehicle.h"

#include <QtCore/QDateTime>
#include <QtCore/QDir>
#include <QtCore/QFile>
#include <QtCore/QFileInfo>
#include <QtCore/QHash>
#include <QtCore/QSettings>
#include <QtCore/QStandardPaths>
#include <QtCore/QTimer>
#include <QtCore/QUrl>
#include <QtCore/QtMath>

namespace ff = fde::formation;

namespace {

const char *kCfgGroup = "FDE/FollowConfig";   // 與 QML Settings { category: "FDE/FollowConfig" } 共用

/// QVariantList（[{id,x,y,z}]）→ 純 C++ 列表
std::vector<ff::Row> toRows(const QVariantList &rows)
{
    std::vector<ff::Row> out;
    int slot = 0;
    for (const QVariant &v : rows) {
        const QVariantMap m = v.toMap();
        ff::Row r;
        r.id = m.value(QStringLiteral("id")).toInt();
        r.slot = m.contains(QStringLiteral("slot")) ? m.value(QStringLiteral("slot")).toInt() : ++slot;
        r.x = m.value(QStringLiteral("x")).toDouble();
        r.y = m.value(QStringLiteral("y")).toDouble();
        r.z = m.value(QStringLiteral("z")).toDouble();
        out.push_back(r);
    }
    return out;
}

QVariantMap resultToMap(const ff::Result &r)
{
    QVariantList rows;
    for (const ff::Row &row : r.rows) {
        rows << QVariantMap{{QStringLiteral("id"), row.id}, {QStringLiteral("slot"), row.slot}, {QStringLiteral("x"), row.x},
                            {QStringLiteral("y"), row.y}, {QStringLiteral("z"), row.z}, {QStringLiteral("line"), row.line}};
    }
    QVariantList warnings;
    for (const std::string &w : r.warnings) {
        warnings << QString::fromStdString(w);
    }
    QVariantList errors;
    for (const ff::Issue &e : r.errors) {
        errors << QVariantMap{{QStringLiteral("line"), e.line}, {QStringLiteral("text"), QString::fromStdString(e.text)}};
    }
    return {{QStringLiteral("ok"), r.ok},
            {QStringLiteral("rows"), rows},
            {QStringLiteral("frame"), QString::fromStdString(r.frame)},
            {QStringLiteral("frameDeclared"), r.frameDeclared},
            {QStringLiteral("frameMismatch"), r.frameMismatch},
            {QStringLiteral("leaderId"), r.leaderId},
            {QStringLiteral("warnings"), warnings},
            {QStringLiteral("errors"), errors}};
}

/// 參數比對容許誤差（float 參數經 MAVLink 來回會有小數誤差）
bool sameValue(double a, double b)
{
    return qAbs(a - b) <= 0.01 + 1e-4 * qAbs(b);
}

} // namespace

// ======================= Follow 設定 =======================

QVariantMap FdeSwarm::followConfig() const
{
    // 預設值＝舊版寫死的值（FOLL_OFS_TYPE=1、ALT_TYPE=1、YAW_BEHAVE=2、DIST_MAX=300），升級後行為不變
    QSettings s;
    s.beginGroup(QLatin1String(kCfgGroup));
    QVariantMap m;
    m.insert(QStringLiteral("frame"), s.value(QStringLiteral("frame"), QStringLiteral("heading")).toString());
    m.insert(QStringLiteral("altType"), s.value(QStringLiteral("altType"), 1).toInt());
    m.insert(QStringLiteral("yawBehave"), s.value(QStringLiteral("yawBehave"), 2).toInt());
    m.insert(QStringLiteral("posP"), s.value(QStringLiteral("posP"), -1.0).toDouble());
    m.insert(QStringLiteral("distMax"), s.value(QStringLiteral("distMax"), 300.0).toDouble());
    m.insert(QStringLiteral("minSpacing"), s.value(QStringLiteral("minSpacing"), 2.0).toDouble());
    s.endGroup();
    return m;
}

void FdeSwarm::setFollowConfig(const QVariantMap &cfg)
{
    QStringList bad;
    QVariantMap accepted;
    auto num = [&](const QString &key, double lo, double hi) {
        if (!cfg.contains(key)) {
            return;
        }
        bool ok = false;
        const double v = cfg.value(key).toDouble(&ok);
        if (!ok || !qIsFinite(v) || v < lo || v > hi) {
            bad << QStringLiteral("%1 必須在 %2～%3").arg(key).arg(lo).arg(hi);
            return;
        }
        accepted.insert(key, v);
    };
    if (cfg.contains(QStringLiteral("frame"))) {
        const QString f = cfg.value(QStringLiteral("frame")).toString();
        if (f == QLatin1String("heading") || f == QLatin1String("ned")) {
            accepted.insert(QStringLiteral("frame"), f);
        } else {
            bad << QStringLiteral("座標系只能是 heading 或 ned");
        }
    }
    num(QStringLiteral("altType"), 0, 1);
    num(QStringLiteral("yawBehave"), 0, 3);       // ArduPilot AP_Follow：0 不控制、1 面向長機、2 同長機、3 沿飛行方向
    num(QStringLiteral("posP"), -1, 10);          // −1＝不寫入，沿用韌體預設
    num(QStringLiteral("distMax"), 10, 10000);
    num(QStringLiteral("minSpacing"), 0.5, 50);
    if (!bad.isEmpty()) {
        _setFormationMessage(QStringLiteral("Follow 設定未儲存：") + bad.join(QStringLiteral("；")));
        return;   // 有任何一欄不合法就整批不存，避免半套設定
    }
    QSettings s;
    s.beginGroup(QLatin1String(kCfgGroup));
    for (auto it = accepted.cbegin(); it != accepted.cend(); ++it) {
        const bool isInt = it.key() == QLatin1String("altType") || it.key() == QLatin1String("yawBehave");
        s.setValue(it.key(), isInt ? QVariant(qRound(it.value().toDouble())) : it.value());
    }
    s.endGroup();
    emit followConfigChanged();
}

// ======================= 隊形檔 =======================

QVariantMap FdeSwarm::parseFormationText(const QString &text, const QVariantList &followerIds) const
{
    const QVariantMap cfg = followConfig();
    ff::Options o;
    for (const QVariant &v : followerIds) {
        o.followerIds.push_back(v.toInt());
    }
    o.currentFrame = cfg.value(QStringLiteral("frame")).toString().toStdString();
    o.minSpacingM = cfg.value(QStringLiteral("minSpacing")).toDouble();
    return resultToMap(ff::parse(text.toStdString(), o));
}

QString FdeSwarm::formationToCsv(int leaderId, const QVariantList &rows, const QString &frame) const
{
    return QString::fromStdString(ff::toCsv(leaderId, toRows(rows), frame.toStdString()));
}

// ======================= 隊形庫 =======================

QString FdeSwarm::formationLibraryDir() const
{
    return QStandardPaths::writableLocation(QStandardPaths::DocumentsLocation) + QStringLiteral("/FDE-QGC/Formations");
}

QStringList FdeSwarm::formationNames() const
{
    QDir dir(formationLibraryDir());
    QStringList names;
    for (const QFileInfo &fi : dir.entryInfoList({QStringLiteral("*.csv")}, QDir::Files, QDir::Name)) {
        names << fi.completeBaseName();
    }
    return names;
}

QVariantMap FdeSwarm::loadFormation(const QString &name) const
{
    QVariantMap out;
    if (!ff::isSafeName(name.toStdString())) {
        out.insert(QStringLiteral("ok"), false);
        out.insert(QStringLiteral("errors"), QVariantList{QVariantMap{{QStringLiteral("line"), 0}, {QStringLiteral("text"), QStringLiteral("隊形名稱不合法")}}});
        return out;
    }
    QFile f(formationLibraryDir() + QLatin1Char('/') + name + QStringLiteral(".csv"));
    if (!f.open(QIODevice::ReadOnly)) {
        out.insert(QStringLiteral("ok"), false);
        out.insert(QStringLiteral("errors"), QVariantList{QVariantMap{{QStringLiteral("line"), 0}, {QStringLiteral("text"), QStringLiteral("找不到隊形「%1」").arg(name)}}});
        return out;
    }
    const QString text = QString::fromUtf8(f.readAll());
    out = parseFormationText(text, {});   // 只檢查檔案本身；部署前再依勾選的從機重新解析
    out.insert(QStringLiteral("name"), name);
    out.insert(QStringLiteral("text"), text);
    return out;
}

bool FdeSwarm::saveFormation(const QString &name, const QString &csvText)
{
    if (!ff::isSafeName(name.toStdString())) {
        _setFormationMessage(QStringLiteral("隊形名稱不可空白，也不可含 \\ / : * ? \" < > | 等字元"));
        return false;
    }
    const QVariantMap check = parseFormationText(csvText, {});
    if (!check.value(QStringLiteral("ok")).toBool()) {
        _setFormationMessage(QStringLiteral("隊形「%1」有錯誤，沒有存入隊形庫").arg(name));
        return false;
    }
    if (!QDir().mkpath(formationLibraryDir())) {
        _setFormationMessage(QStringLiteral("無法建立隊形庫資料夾：") + formationLibraryDir());
        return false;
    }
    QFile f(formationLibraryDir() + QLatin1Char('/') + name + QStringLiteral(".csv"));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        _setFormationMessage(QStringLiteral("無法寫入隊形檔：") + f.fileName());
        return false;
    }
    f.write(csvText.toUtf8());
    f.close();
    emit formationLibraryChanged();
    return true;
}

bool FdeSwarm::deleteFormation(const QString &name)
{
    if (!ff::isSafeName(name.toStdString())) {
        return false;
    }
    const bool ok = QFile::remove(formationLibraryDir() + QLatin1Char('/') + name + QStringLiteral(".csv"));
    if (ok) {
        emit formationLibraryChanged();
    }
    return ok;
}

int FdeSwarm::importFormationFolder(const QString &folderUrl)
{
    const QUrl url(folderUrl);
    const QString path = url.isLocalFile() ? url.toLocalFile() : folderUrl;
    QDir dir(path);
    if (!dir.exists()) {
        _setFormationMessage(QStringLiteral("找不到資料夾：") + path);
        return 0;
    }
    int added = 0;
    QStringList skipped;
    const QStringList existing = formationNames();
    for (const QFileInfo &fi : dir.entryInfoList({QStringLiteral("*.csv"), QStringLiteral("*.txt"), QStringLiteral("*.tsv")}, QDir::Files, QDir::Name)) {
        QFile f(fi.absoluteFilePath());
        if (!f.open(QIODevice::ReadOnly)) {
            skipped << fi.fileName();
            continue;
        }
        const QString text = QString::fromUtf8(f.readAll());
        if (!parseFormationText(text, {}).value(QStringLiteral("ok")).toBool()) {
            skipped << fi.fileName();
            continue;
        }
        // 同名時加上「 (2)」「 (3)」…，不覆蓋隊形庫裡已有的隊形
        QString name = fi.completeBaseName();
        for (int n = 2; existing.contains(name) || QFile::exists(formationLibraryDir() + QLatin1Char('/') + name + QStringLiteral(".csv")); ++n) {
            name = QStringLiteral("%1 (%2)").arg(fi.completeBaseName()).arg(n);
        }
        if (saveFormation(name, text)) {
            ++added;
        } else {
            skipped << fi.fileName();
        }
    }
    QString msg = QStringLiteral("已加入 %1 個隊形到隊形庫。").arg(added);
    if (!skipped.isEmpty()) {
        msg += QStringLiteral("有錯誤或無法讀取而略過：") + skipped.join(QStringLiteral("、"));
    }
    _setFormationMessage(msg);
    return added;
}

// ---- P3：檔案對話框的讀檔與匯出（只處理純文字隊形檔，避免誤讀大型或二進位檔）----
namespace {
QString localPathOf(const QString &fileUrl)
{
    const QUrl url(fileUrl);
    return url.isLocalFile() ? url.toLocalFile() : fileUrl;
}
bool isFormationTextFile(const QString &path)
{
    const QString suffix = QFileInfo(path).suffix().toLower();
    return suffix == QLatin1String("csv") || suffix == QLatin1String("txt") || suffix == QLatin1String("tsv");
}
} // namespace

QVariantMap FdeSwarm::readFormationFile(const QString &fileUrl) const
{
    const QString path = localPathOf(fileUrl);
    const QFileInfo fi(path);
    QVariantMap out{{QStringLiteral("ok"), false}, {QStringLiteral("name"), fi.completeBaseName()}};
    if (!isFormationTextFile(path)) {
        out.insert(QStringLiteral("error"), QStringLiteral("只能導入 .csv、.txt 或 .tsv 文字檔（Excel 請另存成 CSV，或直接複製貼上）"));
        return out;
    }
    if (fi.size() > 1024 * 1024) {
        out.insert(QStringLiteral("error"), QStringLiteral("檔案超過 1 MB，不像是隊形檔"));
        return out;
    }
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        out.insert(QStringLiteral("error"), QStringLiteral("無法讀取檔案：") + path);
        return out;
    }
    out.insert(QStringLiteral("ok"), true);
    out.insert(QStringLiteral("text"), QString::fromUtf8(f.readAll()));
    return out;
}

bool FdeSwarm::exportFormationText(const QString &fileUrl, const QString &text)
{
    const QString path = localPathOf(fileUrl);
    if (!isFormationTextFile(path)) {
        _setFormationMessage(QStringLiteral("匯出檔名請用 .csv、.txt 或 .tsv"));
        return false;
    }
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        _setFormationMessage(QStringLiteral("無法寫入：") + path);
        return false;
    }
    f.write(text.toUtf8());
    _setFormationMessage(QStringLiteral("已匯出隊形檔：") + path);
    return true;
}

// ======================= 一鍵部署（P2）=======================

// 流程（每架從機各自一個小狀態機，由 250 ms 計時器推進；不阻塞畫面）：
//   check        → 確認是模擬機、參數已下載；缺 FOLL_OFS_X 就寫 FOLL_ENABLE=1 並重新下載參數
//   wait-params  → 等初次參數下載完成（逾時 20 秒）
//   enable-wait  → 等 FOLL_* 參數出現（取代舊版「約 10 秒後請再按一次」；逾時 20 秒）
//   write        → 寫入 FOLL_SYSID／OFS_TYPE／OFS_X／OFS_Y／OFS_Z／ALT_TYPE／YAW_BEHAVE／DIST_MAX（＋POS_P）
//   verify-wait  → 等飛控回覆寫入（pendingWrites 清空，最多 5 秒），再重新讀取 FOLL_* 參數
//   verify-read  → 2.5 秒後比對期望值；不符就重寫一次，第二次仍不符才報錯
// 全部結束後：替成功的從機啟動長機位置轉送；options.startFollow 時只替「已解鎖且在空中」的從機切 Follow。

namespace {
constexpr qint64 kWaitParamsMs = 20000;
constexpr qint64 kPendingWriteMs = 5000;
constexpr qint64 kReadBackMs = 2500;
qint64 nowMs() { return QDateTime::currentMSecsSinceEpoch(); }
} // namespace

void FdeSwarm::deployFormation(int leaderId, const QVariantList &followerIds, const QVariantList &rows, const QVariantMap &options)
{
    if (!_deployJobs.isEmpty()) {
        _setFormationMessage(QStringLiteral("上一次部署還在進行中，請等它完成"));
        return;
    }
    QStringList errors;
    if (!_simVehicle(leaderId, errors)) {
        _setFormationMessage(QStringLiteral("無法部署隊形：") + errors.join(QStringLiteral("；")));
        return;
    }
    const QVariantMap cfg = followConfig();
    const QString frame = options.value(QStringLiteral("frame"), cfg.value(QStringLiteral("frame"))).toString();
    if (frame != QLatin1String("heading") && frame != QLatin1String("ned")) {
        _setFormationMessage(QStringLiteral("無法部署隊形：座標系只能是 heading 或 ned"));
        return;
    }

    // 從機清單（排除長機、去重）與每架的偏移
    QList<int> ids;
    for (const QVariant &v : followerIds) {
        const int id = v.toInt();
        if (id != leaderId && id > 0 && !ids.contains(id)) {
            ids << id;
        }
    }
    if (ids.isEmpty()) {
        _setFormationMessage(QStringLiteral("請至少勾選一架從機"));
        return;
    }
    QHash<int, QVariantMap> byId;
    for (const QVariant &v : rows) {
        const QVariantMap m = v.toMap();
        byId.insert(m.value(QStringLiteral("id")).toInt(), m);
    }
    std::vector<ff::Row> check;
    QStringList missing;
    for (int id : std::as_const(ids)) {
        if (!byId.contains(id)) {
            missing << QString::number(id);
            continue;
        }
        const QVariantMap m = byId.value(id);
        ff::Row r;
        r.id = id;
        r.x = m.value(QStringLiteral("x")).toDouble();
        r.y = m.value(QStringLiteral("y")).toDouble();
        r.z = m.value(QStringLiteral("z")).toDouble();
        if (!qIsFinite(r.x) || !qIsFinite(r.y) || !qIsFinite(r.z) || qAbs(r.x) > 100 || qAbs(r.y) > 100 || qAbs(r.z) > 50) {
            _setFormationMessage(QStringLiteral("無法部署隊形：從機 %1 的偏移超出範圍（X／Y ±100 m、Z ±50 m）").arg(id));
            return;
        }
        check.push_back(r);
    }
    if (!missing.isEmpty()) {
        _setFormationMessage(QStringLiteral("無法部署隊形：從機 %1 沒有隊形位置").arg(missing.join(QStringLiteral("、"))));
        return;
    }
    // 最小間距：任何一對太近就整批不寫（避免一架寫好、一架沒寫的半套隊形）
    std::vector<ff::Issue> spacing;
    ff::checkSpacing(check, cfg.value(QStringLiteral("minSpacing")).toDouble(), spacing);
    if (!spacing.empty()) {
        _setFormationMessage(QStringLiteral("無法部署隊形：") + QString::fromStdString(spacing.front().text));
        return;
    }

    _deployLeaderId = leaderId;
    _deployOptions = options;
    _deployOptions.insert(QStringLiteral("frame"), frame);
    for (const ff::Row &r : check) {
        DeployJob job;
        job.id = r.id;
        job.x = r.x;
        job.y = r.y;
        job.z = r.z;
        job.stage = QStringLiteral("check");
        _deployJobs << job;
    }
    if (!_deployTimer) {
        _deployTimer = new QTimer(this);
        _deployTimer->setInterval(250);
        connect(_deployTimer, &QTimer::timeout, this, &FdeSwarm::_deployTick);
    }
    QStringList idText;
    for (int id : std::as_const(ids)) {
        idText << QString::number(id);
    }
    _setFormationMessage(QStringLiteral("正在部署隊形到從機 %1（長機 %2）…").arg(idText.join(QStringLiteral("、"))).arg(leaderId));
    emit deployingChanged();
    _deployTimer->start();
    _deployTick();
}

void FdeSwarm::_deployReport(DeployJob &job, const QString &stage, bool ok, const QString &text)
{
    job.stage = stage;
    job.text = text;
    emit deployProgress(job.id, stage, ok, text);
}

void FdeSwarm::_deployFinish(DeployJob &job, bool ok, const QString &text)
{
    job.finished = true;
    job.ok = ok;
    _deployReport(job, ok ? QStringLiteral("done") : QStringLiteral("failed"), ok, text);
}

QList<QPair<QString, double>> FdeSwarm::_deployExpected(const DeployJob &job) const
{
    const QVariantMap cfg = followConfig();
    const bool ned = _deployOptions.value(QStringLiteral("frame")).toString() == QLatin1String("ned");
    QList<QPair<QString, double>> p;
    // FOLL_ENABLE 也要寫並回讀：仿真實測發現，飛控把 FOLL_ENABLE 改成 0 後，QGC 參數快取裡仍留著舊的 FOLL_OFS_X，
    // 只看「FOLL_OFS_X 是否存在」會誤以為已開啟，結果從機切不進 Follow（2026-11-26 SITL：13 號停在 Guided）。
    p << qMakePair(QStringLiteral("FOLL_ENABLE"), 1.0);
    p << qMakePair(QStringLiteral("FOLL_SYSID"), double(_deployLeaderId));                      // 跟隨對象＝長機
    p << qMakePair(QStringLiteral("FOLL_OFS_TYPE"), ned ? 0.0 : 1.0);                             // 0＝NED（X 北／Y 東）、1＝機頭（X 前／Y 右）
    p << qMakePair(QStringLiteral("FOLL_OFS_X"), job.x);
    p << qMakePair(QStringLiteral("FOLL_OFS_Y"), job.y);
    p << qMakePair(QStringLiteral("FOLL_OFS_Z"), -job.z);                                         // ArduPilot 的 Z 以「向下」為正
    p << qMakePair(QStringLiteral("FOLL_ALT_TYPE"), cfg.value(QStringLiteral("altType")).toDouble());
    p << qMakePair(QStringLiteral("FOLL_YAW_BEHAVE"), cfg.value(QStringLiteral("yawBehave")).toDouble());
    p << qMakePair(QStringLiteral("FOLL_DIST_MAX"), cfg.value(QStringLiteral("distMax")).toDouble());
    const double posP = cfg.value(QStringLiteral("posP")).toDouble();
    if (posP >= 0) {
        p << qMakePair(QStringLiteral("FOLL_POS_P"), posP);                                       // 使用者有改才寫，否則沿用韌體預設
    }
    return p;
}

bool FdeSwarm::_deployWrite(DeployJob &job)
{
    QStringList errors;
    Vehicle *v = _simVehicle(job.id, errors);
    if (!v) {
        _deployFinish(job, false, errors.join(QStringLiteral("；")));
        return false;
    }
    QStringList missingParams;
    for (const auto &p : _deployExpected(job)) {
        if (!_setParam(v, p.first, p.second)) {
            missingParams << p.first;
        }
    }
    if (!missingParams.isEmpty()) {
        _deployFinish(job, false, QStringLiteral("韌體沒有參數 %1（Follow 功能可能未編入）").arg(missingParams.join(QStringLiteral("、"))));
        return false;
    }
    ++job.attempts;
    return true;
}

void FdeSwarm::_deployStep(DeployJob &job)
{
    if (job.finished) {
        return;
    }
    QStringList errors;
    Vehicle *v = _simVehicle(job.id, errors);   // 每一步都重新確認：飛機可能中途斷線
    if (!v) {
        _deployFinish(job, false, errors.join(QStringLiteral("；")));
        return;
    }
    ParameterManager *pm = v->parameterManager();
    const int comp = ParameterManager::defaultComponentId;
    const bool hasFollow = pm->parameterExists(comp, QStringLiteral("FOLL_OFS_X"));
    const qint64 now = nowMs();

    if (job.stage == QLatin1String("check")) {
        if (!pm->parametersReady()) {
            job.deadlineMs = now + kWaitParamsMs;
            _deployReport(job, QStringLiteral("wait-params"), true, QStringLiteral("等待參數下載完成…"));
        } else if (!hasFollow) {
            if (!_setParam(v, QStringLiteral("FOLL_ENABLE"), 1)) {
                _deployFinish(job, false, QStringLiteral("韌體沒有 Follow 功能（找不到 FOLL_ENABLE）"));
                return;
            }
            pm->refreshAllParameters();
            job.deadlineMs = now + kWaitParamsMs;
            _deployReport(job, QStringLiteral("enable"), true, QStringLiteral("已開啟 Follow 功能，正在重新下載參數（自動續做）…"));
            job.stage = QStringLiteral("enable-wait");
        } else {
            job.stage = QStringLiteral("write");
        }
        return;
    }
    if (job.stage == QLatin1String("wait-params")) {
        if (pm->parametersReady()) {
            job.stage = QStringLiteral("check");
        } else if (now > job.deadlineMs) {
            _deployFinish(job, false, QStringLiteral("等待參數下載逾時（20 秒）"));
        }
        return;
    }
    if (job.stage == QLatin1String("enable-wait")) {
        if (hasFollow && pm->parametersReady()) {
            job.stage = QStringLiteral("write");
        } else if (now > job.deadlineMs) {
            _deployFinish(job, false, QStringLiteral("開啟 Follow 後等待 FOLL_* 參數逾時（20 秒）"));
        }
        return;
    }
    if (job.stage == QLatin1String("write")) {
        if (!_deployWrite(job)) {
            return;
        }
        if (!_deployOptions.value(QStringLiteral("verify"), true).toBool()) {
            _deployFinish(job, true, QStringLiteral("已寫入（未要求回讀驗證）"));
            return;
        }
        job.deadlineMs = now + kPendingWriteMs;
        _deployReport(job, QStringLiteral("write"), true, job.attempts > 1 ? QStringLiteral("已重寫 FOLL_* 參數，等待飛控確認…")
                                                                          : QStringLiteral("已寫入 FOLL_* 參數，等待飛控確認…"));
        job.stage = QStringLiteral("verify-wait");
        return;
    }
    if (job.stage == QLatin1String("verify-wait")) {
        if (pm->pendingWrites() && now <= job.deadlineMs) {
            return;
        }
        pm->refreshParametersPrefix(comp, QStringLiteral("FOLL_"));   // 從飛控重新讀回 FOLL_* 參數
        job.deadlineMs = now + kReadBackMs;
        _deployReport(job, QStringLiteral("verify"), true, QStringLiteral("回讀驗證中…"));
        return;
    }
    if (job.stage == QLatin1String("verify")) {
        if (now <= job.deadlineMs) {
            return;
        }
        QStringList diff;
        for (const auto &p : _deployExpected(job)) {
            Fact *f = pm->getParameter(comp, p.first);
            const double got = f ? f->rawValue().toDouble() : qQNaN();
            if (!f || !sameValue(got, p.second)) {
                diff << QStringLiteral("%1 期望 %2、讀回 %3").arg(p.first).arg(p.second).arg(f ? QString::number(got) : QStringLiteral("無"));
            }
        }
        if (diff.isEmpty()) {
            _deployFinish(job, true, QStringLiteral("已寫入並回讀驗證：X %1、Y %2、Z %3 m").arg(job.x).arg(job.y).arg(job.z));
        } else if (job.attempts < 2) {
            _deployReport(job, QStringLiteral("write"), false, QStringLiteral("回讀不符，重寫一次：") + diff.join(QStringLiteral("；")));
            job.stage = QStringLiteral("write");
        } else {
            _deployFinish(job, false, QStringLiteral("重寫後回讀仍不符：") + diff.join(QStringLiteral("；")));
        }
        return;
    }
}

void FdeSwarm::_deployTick()
{
    bool allDone = true;
    for (DeployJob &job : _deployJobs) {
        _deployStep(job);
        allDone = allDone && job.finished;
    }
    if (!allDone) {
        return;
    }
    _deployTimer->stop();

    // 彙整：替成功的從機啟動長機位置轉送（既有機制 _startRelay，保留長機系統 ID）
    QVariantList succeeded;
    QVariantList failed;
    QList<int> relayTo;
    QStringList failText;
    for (const DeployJob &job : std::as_const(_deployJobs)) {
        if (job.ok) {
            succeeded << job.id;
            relayTo << job.id;
        } else {
            failed << job.id;
            failText << QStringLiteral("%1：%2").arg(job.id).arg(job.text);
        }
    }
    if (!relayTo.isEmpty()) {
        // 同一架長機時合併既有的轉送對象：「單機寫入」只部署一架，不可把其他正在跟隨的從機踢出轉送清單
        QList<int> all = (_leaderId == _deployLeaderId) ? _followerIds : QList<int>();
        for (int id : std::as_const(relayTo)) {
            if (!all.contains(id)) {
                all << id;
            }
        }
        _startRelay(_deployLeaderId, all);
    }

    // 選項：從機已在空中才切 Follow（地面上的不切，避免在地面切模式失敗或誤動作）
    QStringList followed;
    QStringList notFlying;
    if (_deployOptions.value(QStringLiteral("startFollow")).toBool()) {
        for (int id : std::as_const(relayTo)) {
            QStringList errors;
            Vehicle *v = _simVehicle(id, errors);
            if (v && v->armed() && v->flying()) {
                v->setFlightMode(v->firmwarePlugin()->followFlightMode());
                followed << QString::number(id);
                emit deployProgress(id, QStringLiteral("follow"), true, QStringLiteral("已切換到 Follow 模式"));
            } else {
                notFlying << QString::number(id);
                emit deployProgress(id, QStringLiteral("follow"), false, QStringLiteral("尚未起飛，沒有切 Follow（起飛後再按「開始編隊」）"));
            }
        }
    }

    QStringList okText;
    for (const QVariant &v : std::as_const(succeeded)) {
        okText << v.toString();
    }
    QString summary;
    if (!succeeded.isEmpty()) {
        summary += QStringLiteral("已部署隊形到從機 %1（長機 %2，已回讀驗證）。").arg(okText.join(QStringLiteral("、"))).arg(_deployLeaderId);
    }
    if (!followed.isEmpty()) {
        summary += QStringLiteral("從機 %1 已開始編隊。").arg(followed.join(QStringLiteral("、")));
    }
    if (!notFlying.isEmpty()) {
        summary += QStringLiteral("從機 %1 尚未起飛，起飛後再開始編隊。").arg(notFlying.join(QStringLiteral("、")));
    }
    if (!failText.isEmpty()) {
        summary += QStringLiteral("失敗：") + failText.join(QStringLiteral("；"));
    }
    _deployJobs.clear();
    emit deployingChanged();
    _setFormationMessage(summary);
    emit deployFinished(succeeded, failed, summary);
}
