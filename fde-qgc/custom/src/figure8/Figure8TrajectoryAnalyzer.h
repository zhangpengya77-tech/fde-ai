#pragma once
// FDE-QGC｜八字軌跡分析（無 Qt 依賴）。同一局部座標系（Home 為原點的 N/E），
// 以「點到線段投影」計算橫向偏差，不按採樣點編號逐點相減。
// 注意：此處是「規劃軌跡 vs SITL 估計位置」偏差，不是真機 RTK／外部量測的絕對定位誤差。
#include "Figure8MissionGenerator.h"
#include "Figure8HqgcScore.h"
#include <limits>

namespace FdeQgc {
struct TrackSample { double tSec; double northM, eastM, relAltM, speedMps; int mode = 0; };
struct Figure8Evaluation {
    int samples = 0; double maxDevM = 0, meanDevM = 0, rmsDevM = 0;
    double completionRatio = 0;      // 沿規劃路徑累積進度 / 總長（單調遞增，避免繞圈重複計分）
    bool centerPassed = false; double centerMinDistM = 0;
    bool rtlCompleted = false; double finalDistToHomeM = 0;
    double altMaxDevM = 0;           // 八字段最大高度偏差
    bool passed = false;             // 依 latTolM／altTolM 判定：軌跡、高度、完成度 ≥95%、通過中心、返航落地
    HqgcResult hqgc;                 // 與 HQGC「八字考核」相同公式的評分（評分制分數＋合格制判定）
    bool hqgcStarted = false;        // 是否抓到「到達交叉點」的起點
    std::string label = "SITL 仿真訓練評分（規劃軌跡 vs SITL 估計位置），非民航局正式術科成績";
};
struct SegProj { double dist; double arcAlong; };
inline SegProj projectToPath(const std::vector<LocalPoint> &path, const std::vector<double> &cum, double n, double e, double minArc)
{
    SegProj best{std::numeric_limits<double>::max(), 0};
    for (size_t i = 1; i < path.size(); ++i) {
        const double ax = path[i-1].northM, ay = path[i-1].eastM, bx = path[i].northM, by = path[i].eastM;
        const double dx = bx - ax, dy = by - ay, L2 = dx*dx + dy*dy;
        double t = L2 > 0 ? ((n-ax)*dx + (e-ay)*dy) / L2 : 0; t = std::clamp(t, 0.0, 1.0);
        const double d = std::hypot(n - (ax + t*dx), e - (ay + t*dy));
        const double arc = cum[i-1] + t * std::sqrt(L2);
        if (arc + 1e-9 < minArc - 3.0 || arc > minArc + 10.0) continue;   // 只在「目前進度」前後窗口內匹配：處理 C 點自交與起訖點重合
        if (d < best.dist) best = {d, arc};
    }
    if (best.dist == std::numeric_limits<double>::max()) best = {0, minArc};
    return best;
}
inline Figure8Evaluation evaluateFigure8(const Figure8Mission &m, const std::vector<TrackSample> &track, bool rtlLanded)
{
    Figure8Evaluation ev; const auto &path = m.plannedLocal; if (path.size() < 2 || track.empty()) return ev;
    std::vector<double> cum(path.size(), 0.0);
    for (size_t i = 1; i < path.size(); ++i) cum[i] = cum[i-1] + std::hypot(path[i].northM - path[i-1].northM, path[i].eastM - path[i-1].eastM);
    double sum = 0, sq = 0, arc = 0, cMin = 1e18; int used = 0; bool done = false;
    for (const auto &s : track) {
        cMin = std::min(cMin, std::hypot(s.northM - m.centerLocal.northM, s.eastM - m.centerLocal.eastM));
        if (done || std::fabs(s.relAltM - m.params.relAltM) > 3.0) continue;      // 僅統計在任務高度附近的樣本（排除起降段）
        const auto pr = projectToPath(path, cum, s.northM, s.eastM, arc);
        // 尚未進入八字：必須先到達起點 2 m 內才開始計分（2026-11-22 SITL 實測：原門檻 6 m 會把「從 Home 飛向中心」的最後一段算成 5.6 m 偏差）
        if (pr.dist > 2.0 && arc < 1.0) continue;
        arc = std::max(arc, pr.arcAlong);
        if (arc >= cum.back() - 0.5) done = true;      // 八字走完後的返航段不計入橫向偏差
        sum += pr.dist; sq += pr.dist*pr.dist; ev.maxDevM = std::max(ev.maxDevM, pr.dist); ++used;
        ev.altMaxDevM = std::max(ev.altMaxDevM, std::fabs(s.relAltM - m.params.relAltM));
    }
    ev.samples = used; if (used) { ev.meanDevM = sum / used; ev.rmsDevM = std::sqrt(sq / used); }
    ev.completionRatio = std::min(1.0, arc / cum.back());
    ev.centerMinDistM = cMin; ev.centerPassed = cMin < 2.0;
    ev.finalDistToHomeM = std::hypot(track.back().northM, track.back().eastM);
    ev.rtlCompleted = rtlLanded && ev.finalDistToHomeM < 3.0;
    // HQGC 公式：起點＝第一次到達交叉點 C（1 m 內、任務高度 ±0.5 m）的取樣；航向取北（八字在 C 點的切線方向）
    for (size_t i = 0; i < track.size(); ++i) {
        const auto &s = track[i];
        if (std::hypot(s.northM - m.centerLocal.northM, s.eastM - m.centerLocal.eastM) > 1.0 || std::fabs(s.relAltM - m.params.relAltM) > 0.5) continue;
        std::vector<HqgcSample> hs;
        for (size_t j = i; j < track.size(); ++j) hs.push_back({track[j].tSec, track[j].northM, track[j].eastM, track[j].relAltM, track[j].speedMps});
        HqgcScorer sc; sc.radiusM = m.params.radiusM;
        ev.hqgc = sc.score(hs, s.northM, s.eastM, 0.0, s.relAltM); ev.hqgcStarted = true;
        break;
    }
    ev.passed = ev.samples > 0 && ev.maxDevM <= m.params.latTolM && ev.altMaxDevM <= m.params.altTolM
                && ev.completionRatio >= 0.95 && ev.centerPassed && ev.rtlCompleted;
    return ev;
}
inline std::string evaluationJson(const Figure8Evaluation &e, const std::string &missionId, const std::string &state)
{
    char b[1200]; std::snprintf(b, sizeof b,
      "{\n  \"mission_id\": \"%s\",\n  \"state\": \"%s\",\n  \"samples\": %d,\n  \"max_lateral_dev_m\": %.3f,\n  \"mean_lateral_dev_m\": %.3f,\n  \"rms_lateral_dev_m\": %.3f,\n  \"max_alt_dev_m\": %.3f,\n  \"passed\": %s,\n"
      "  \"completion_ratio\": %.3f,\n  \"center_passed\": %s,\n  \"center_min_dist_m\": %.3f,\n  \"rtl_completed\": %s,\n  \"final_dist_to_home_m\": %.3f,\n  \"label\": \"%s\"\n}\n",
      missionId.c_str(), state.c_str(), e.samples, e.maxDevM, e.meanDevM, e.rmsDevM, e.altMaxDevM, e.passed ? "true":"false", e.completionRatio, e.centerPassed ? "true":"false", e.centerMinDistM,
      e.rtlCompleted ? "true":"false", e.finalDistToHomeM, e.label.c_str());
    return b;
}
} // namespace FdeQgc
