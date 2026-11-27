#pragma once
// FDE-QGC｜自動八字 SITL 任務狀態機與啟動閉環（無 Qt 依賴；以 IVehicleControl 抽象 MAVLink 動作）
// 真實接線：Qt 端以 QGC Vehicle / MissionManager 實作 IVehicleControl，每個動作必須等到飛控 ACK 才回呼 Done(true)。
// 安全原則：
//  1. 建構／預覽／生成航線期間「零指令」：只有使用者呼叫 start() 才會碰飛控。
//  2. 必須有明確的 SITL 身份驗證（identity.sitlVerified，由受控的 FdeSitl 實例啟動流程設定），不能只靠 127.0.0.1。
//  3. COMPLETED 只在「已落地且已上鎖且在 Home 附近」成立；飛機仍在空中絕不顯示完成。
//  4. 終止 ≠ 切斷動力：先 RTL，失敗再 LAND，再失敗 → ERROR 並要求人工處理。SITL 進程另行管理。
#include "Figure8TrajectoryAnalyzer.h"
#include <algorithm>
#include <set>
#include <functional>
#include <memory>

namespace FdeQgc {

enum class SimState { DISCONNECTED, READY, MISSION_GENERATED, UPLOADING, UPLOADED, PREARM_CHECK, STARTING, TAKEOFF,
                      ENTERING_FIGURE8, FIGURE8_RUNNING, RETURNING, COMPLETED, PAUSED, ABORTED, ERROR };
inline const char *toString(SimState s)
{
    static const char *n[] = {"DISCONNECTED","READY","MISSION_GENERATED","UPLOADING","UPLOADED","PREARM_CHECK","STARTING","TAKEOFF",
                              "ENTERING_FIGURE8","FIGURE8_RUNNING","RETURNING","COMPLETED","PAUSED","ABORTED","ERROR"};
    return n[static_cast<int>(s)];
}

struct VehicleIdentity {
    bool heartbeat = false; std::string autopilot, vehicleType;   // 例如 "ArduPilot" / "Copter"
    bool sitlVerified = false;   // 僅當連線來自受控 SITL 實例（FdeSitl instance 11）時為 true
    bool homeValid = false, armed = false, missionActive = false;
};
struct Telemetry { double tSec = 0; bool connected = false; std::string mode; bool armed = false;
                   double northM = 0, eastM = 0, relAltM = 0, speedMps = 0; int currentSeq = 0; bool prearmOk = false; };
using Done = std::function<void(bool ok, const std::string &err)>;
class IVehicleControl {
public:
    virtual ~IVehicleControl() = default;
    virtual void uploadMission(const std::vector<MissionItem> &items, Done d) = 0;  // 等待飛控 MISSION_ACK
    virtual void setMode(const std::string &mode, Done d) = 0;                      // 等 COMMAND_ACK 並由 HEARTBEAT 確認
    virtual void arm(Done d) = 0;
    virtual void startMission(int firstSeq, Done d) = 0;                            // MISSION_SET_CURRENT + MAV_CMD_MISSION_START
    virtual void setCurrentSeq(int seq, Done d) = 0;
    virtual void pauseHold(Done d) = 0;                                             // MAV_CMD_DO_PAUSE_CONTINUE 或 BRAKE/LOITER（依韌體實測）
    virtual void rtl(Done d) = 0;
    virtual void land(Done d) = 0;
};

class Figure8SitlController {
public:
    explicit Figure8SitlController(IVehicleControl &v) : _v(v) {}
    SimState state() const { return _state; }
    const std::string &message() const { return _msg; }
    const std::vector<std::string> &log() const { return _log; }
    const Figure8Mission &mission() const { return _mission; }
    bool safeActionPending() const { return _safePending; }

    void setIdentity(const VehicleIdentity &id) { _id = id; _linked = id.heartbeat; _idle(); }

    bool generate(const Figure8Params &p)     // 只產生預覽，不碰飛控
    {
        if (_active()) { _fail("任務進行中，不可重新生成"); return false; }
        _mission = generateFigure8(p); _validation = validateFigure8(_mission); _hasMission = _validation.ok();
        _addLog(_hasMission ? "航線已生成" : "航線檢查失敗");
        if (!_hasMission) for (auto &e : _validation.errors) _addLog("  ✗ " + e);
        _idle(); return _hasMission;
    }

    // ---- 使用者明確點擊「啟動仿真」---------------------------------------------------------
    bool start()
    {
        if (_state != SimState::MISSION_GENERATED && _state != SimState::UPLOADED) { return _reject("狀態 " + std::string(toString(_state)) + " 不可啟動"); }
        // Step 1：確認 SITL
        if (!_id.heartbeat || !_tel.connected) return _reject("無 MAVLink Heartbeat");
        if (_id.autopilot != "ArduPilot" || _id.vehicleType != "Copter") return _reject("不是 ArduCopter");
        if (!_id.sitlVerified) return _reject("無法確認 SITL 身份：禁止自動解鎖／起飛（127.0.0.1 不足以證明）");
        if (!_id.homeValid) return _reject("Home 座標無效");
        if (_id.armed || _tel.armed) return _reject("飛機已解鎖");
        if (_id.missionActive || _tel.mode == "AUTO") return _reject("已有任務在執行");
        // Step 2：檢查航線
        _validation = validateFigure8(_mission);
        if (!_validation.ok()) return _reject("航線檢查失敗：" + _validation.errors.front());
        // Step 3：上傳
        _runId++; _armAcked = false; const int run = _runId; _setState(SimState::UPLOADING, "上傳任務中"); _deadline(20);
        _v.uploadMission(_mission.items, [this, run](bool ok, const std::string &e) {
            if (run != _runId || _state != SimState::UPLOADING) return;
            if (!ok) { _setState(SimState::ERROR, "任務上傳失敗：" + e); return; }
            _setState(SimState::UPLOADED, "任務上傳完成（飛控已 ACK）"); _prearm(run);
        });
        return true;
    }
    void pause()
    {
        if (!(_state == SimState::TAKEOFF || _state == SimState::ENTERING_FIGURE8 || _state == SimState::FIGURE8_RUNNING)) { _reject("目前不可暫停"); return; }
        const int run = _runId; _resumeSeq = _tel.currentSeq; _resumeN = _tel.northM; _resumeE = _tel.eastM; _resumeFrom = _state;
        _v.pauseHold([this, run](bool ok, const std::string &e) {
            if (run != _runId) return;
            if (!ok) { _addLog("暫停失敗：" + e + "（任務繼續）"); _msg = "暫停失敗：" + e; return; }
            _setState(SimState::PAUSED, "已暫停（保持）");
        });
    }
    void resume()
    {
        if (_state != SimState::PAUSED) { _reject("尚未暫停"); return; }
        if (!_tel.connected) { _reject("斷線，不可繼續"); return; }
        if (!_tel.armed) { _reject("飛機已上鎖，不可繼續"); return; }
        if (_resumeSeq < _mission.figure8FirstSeq - 2 || _resumeSeq >= (int)_mission.items.size()) { _reject("任務索引無效"); return; }
        if (std::hypot(_tel.northM - _resumeN, _tel.eastM - _resumeE) > 15.0) { _reject("位置已偏離暫停點 >15 m，不自動繼續"); return; }
        const int run = _runId;
        _v.setCurrentSeq(_resumeSeq, [this, run](bool ok, const std::string &e) {
            if (run != _runId || _state != SimState::PAUSED) return;
            if (!ok) { _msg = "設定任務索引失敗：" + e; _addLog(_msg); return; }
            _v.setMode("AUTO", [this, run](bool ok2, const std::string &e2) {
                if (run != _runId || _state != SimState::PAUSED) return;
                if (!ok2) { _msg = "切換 AUTO 失敗：" + e2; _addLog(_msg); return; }
                _setState(_resumeFrom, "已繼續任務 seq=" + std::to_string(_resumeSeq));
            });
        });
    }
    void returnHome() { _safeAction("返回起飛點"); }
    void abort() { _safeAction("終止仿真"); }   // 不切斷動力；SITL 進程由 FdeSitl 另行處理

    // ---- 遙測輸入／逾時 -------------------------------------------------------------------------
    void onTelemetry(const Telemetry &t)
    {
        _tel = t; _id.armed = t.armed; if (!t.connected) _linked = false; else _linked = true;
        if (!t.connected && _active()) { _setState(SimState::ERROR, "MAVLink 斷線：飛控將依自身 failsafe 處理，GCS 不再發令"); return; }
        if (_active() || _state == SimState::PAUSED) _track.push_back({t.tSec, t.northM, t.eastM, t.relAltM, t.speedMps, 0});
        const auto &m = _mission; const double tgt = m.params.relAltM;
        switch (_state) {
        case SimState::STARTING:
            if (t.armed && t.mode == "AUTO") { _setState(SimState::TAKEOFF, "起飛中"); _deadline(60); } break;
        case SimState::TAKEOFF:
            if (_modeLost(t)) return;
            if (t.relAltM >= tgt * 0.9 || t.currentSeq >= m.figure8FirstSeq) { _setState(SimState::ENTERING_FIGURE8, "飛向八字中心"); _deadline(90); } break;
        case SimState::ENTERING_FIGURE8:
            if (_modeLost(t)) return;
            if (t.currentSeq > m.figure8FirstSeq && std::hypot(t.northM - m.centerLocal.northM, t.eastM - m.centerLocal.eastM) < 4.0) { _setState(SimState::FIGURE8_RUNNING, "八字進行中"); _deadline(300); } break;
        case SimState::FIGURE8_RUNNING:
            if (_modeLost(t)) return;
            if (t.currentSeq > m.figure8LastSeq || t.mode == "RTL") { _setState(SimState::RETURNING, "返航中"); _deadline(180); } break;
        case SimState::RETURNING:
            if (!t.armed && t.relAltM < 0.5 && std::hypot(t.northM, t.eastM) < 3.0) { _setState(SimState::COMPLETED, "任務完成：已落地並上鎖"); _evaluate(true); }
            else if (!t.armed && t.relAltM < 0.5) { _setState(SimState::ERROR, "已落地但距 Home >3 m：RTL 未完成"); _evaluate(false); }
            break;
        default: break;
        }
        if (_safePending && !t.armed && t.relAltM < 0.5) { _safePending = false; if (_state != SimState::ERROR) _setState(SimState::ABORTED, "已安全落地並上鎖"); }
    }
    void tick(double nowSec)
    {
        if (_deadlineAt > 0 && nowSec > _deadlineAt && (_active() || _state == SimState::UPLOADING || _state == SimState::PREARM_CHECK)) {
            _deadlineAt = 0; const SimState s = _state;
            _setState(SimState::ERROR, std::string("逾時於 ") + toString(s));
            if (_tel.armed) _safeAction("逾時保護");
        }
    }
    const std::vector<TrackSample> &track() const { return _track; }
    const Figure8Evaluation &evaluation() const { return _eval; }
    void setNow(double s) { _now = s; }

private:
    bool _active() const { return _state == SimState::UPLOADING || _state == SimState::UPLOADED || _state == SimState::PREARM_CHECK || _state == SimState::STARTING ||
                                  _state == SimState::TAKEOFF || _state == SimState::ENTERING_FIGURE8 || _state == SimState::FIGURE8_RUNNING || _state == SimState::RETURNING; }
    void _idle() { if (_active() || _state == SimState::PAUSED || _state == SimState::COMPLETED || _state == SimState::ABORTED || _state == SimState::ERROR) return;
                   _state = !_linked ? SimState::DISCONNECTED : (_hasMission ? SimState::MISSION_GENERATED : SimState::READY); }
    void _setState(SimState s, const std::string &m) { _state = s; _msg = m; _addLog(std::string("[") + toString(s) + "] " + m); }
    void _addLog(const std::string &s) { _log.push_back(s); }
    void _fail(const std::string &m) { _msg = m; _addLog(m); }
    bool _reject(const std::string &m) { _fail("拒絕：" + m); return false; }   // 不改狀態、不發令
    void _deadline(double sec) { _deadlineAt = _tel.tSec + sec; }
    bool _modeLost(const Telemetry &t)
    {
        if (t.mode == "AUTO" || t.mode == "RTL") return false;
        _setState(SimState::ERROR, "模式被切換為 " + t.mode + "，GCS 停止發令"); return true;
    }
    void _prearm(int run)
    {
        _setState(SimState::PREARM_CHECK, "檢查 Pre-arm"); _deadline(20);
        if (!_tel.prearmOk) { _setState(SimState::ERROR, "Pre-arm 未通過（GPS/EKF/參數），未解鎖"); return; }
        // ArduCopter 預設不允許在 AUTO 模式解鎖（AUTO_OPTIONS bit0 未開）→ 先 GUIDED 解鎖，再切 AUTO 啟動任務
        // （2026-11-22 SITL 實測：AUTO 下解鎖回 MAV_RESULT_FAILED）
        _setState(SimState::STARTING, "切 GUIDED → 解鎖 → 切 AUTO → 啟動任務"); _deadline(30);
        _v.setMode("GUIDED", [this, run](bool ok, const std::string &e) {
            if (run != _runId || _state != SimState::STARTING) return;
            if (!ok) { _setState(SimState::ERROR, "切換 GUIDED 失敗：" + e); return; }
            _v.arm([this, run](bool ok2, const std::string &e2) {
                if (run != _runId || _state != SimState::STARTING) return;
                if (!ok2) { _setState(SimState::ERROR, "解鎖失敗：" + e2); return; }
                _armAcked = true;   // 飛控已 ACK 解鎖，即使遙測尚未更新也視為在動力狀態
                _v.setMode("AUTO", [this, run](bool ok3, const std::string &e3) {
                    if (run != _runId || _state != SimState::STARTING) return;
                    if (!ok3) { _setState(SimState::ERROR, "切換 AUTO 失敗：" + e3); _safeAction("切 AUTO 失敗保護"); return; }
                    _v.startMission(1, [this, run](bool ok4, const std::string &e4) {    // seq 1 = TAKEOFF
                        if (run != _runId || _state != SimState::STARTING) return;
                        if (!ok4) { _setState(SimState::ERROR, "起飛／任務啟動失敗：" + e4); _safeAction("起飛失敗保護"); }
                    });
                });
            });
        });
    }
    void _safeAction(const std::string &why)
    {
        if (!_tel.connected) { _reject("斷線，無法執行：" + why); return; }
        if (!_tel.armed && !_armAcked) { if (_state != SimState::ERROR) _setState(SimState::ABORTED, why + "：飛機在地面，無需動作"); return; }
        _safePending = true; const int run = _runId; _addLog(why + "：先 RTL");
        _v.rtl([this, run, why](bool ok, const std::string &e) {
            if (run != _runId) return;
            if (ok) { if (_state != SimState::ERROR) _msg = why + "：RTL 已接受，等待落地"; _addLog(_msg); if (_state == SimState::RETURNING || _state == SimState::ERROR) return; _state = SimState::RETURNING; return; }
            _addLog("RTL 失敗(" + e + ")，改 LAND");
            _v.land([this, run](bool ok2, const std::string &e2) {
                if (run != _runId) return;
                if (!ok2) { _safePending = false; _setState(SimState::ERROR, "RTL 與 LAND 皆失敗：" + e2 + "。請人工接管（遙控器／QGC 原生控制）"); return; }
                _addLog("LAND 已接受，等待落地");
            });
        });
    }
    void _evaluate(bool rtl) { _eval = evaluateFigure8(_mission, _track, rtl); }

    IVehicleControl &_v; SimState _state = SimState::DISCONNECTED; std::string _msg; std::vector<std::string> _log;
    VehicleIdentity _id; Telemetry _tel; Figure8Mission _mission; Figure8Validation _validation; bool _armAcked = false, _hasMission = false, _linked = false, _safePending = false;
    int _runId = 0, _resumeSeq = 0; double _resumeN = 0, _resumeE = 0, _deadlineAt = 0, _now = 0; SimState _resumeFrom = SimState::FIGURE8_RUNNING;
    std::vector<TrackSample> _track; Figure8Evaluation _eval;
};
} // namespace FdeQgc
