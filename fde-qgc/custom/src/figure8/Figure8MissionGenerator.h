#pragma once
// FDE-QGC｜八字考核航線生成器（C++20，無 Qt 依賴，可單獨測試）
// 重用 PrecisionWaypointMath.h 的 WGS84 Vincenty 正反算：局部 N/E 偏移 → 經緯度，不使用固定經緯度常數。
// 幾何：兩個外切水平圓，圓心在八字中心 C 的東西兩側各 R；右圓順時針、左圓逆時針，
//       在 C 點兩圓切線方向相同（皆朝北）→ 切線連續，但曲率符號翻轉（不保證無減速通過，見 validate()）。
// 安全：本模組只產生任務資料，不連線、不解鎖、不起飛。
#include "PrecisionWaypointMath.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <sstream>
#include <string>
#include <vector>

namespace FdeQgc {

struct Figure8Params {
    double homeLat = 24.0, homeLon = 120.0, homeAltM = 100.0;   // 演示值，可由 UI 修改
    double centerNorthM = 20.0, centerEastM = 0.0;
    double radiusM = 10.0;
    double relAltM = 5.0;
    double speedMps = 1.5;
    double stepDeg = 10.0;            // 每幾度一個航點
    double loiterAtCenterS = 0.0;     // >0 時在中心插入 LOITER_TIME（會破壞連續性，預設關閉）
    double maxRadiusFromHomeM = 200;  // 仿真區域半徑
    int    maxWaypoints = 200;
    bool   clockwiseRightCircle = true;
    std::string missionType = "SITL_ONLY";
    // 評分門檻（台灣術科考核參考值，與地面站「八字考核」面板一致；可由 UI 修改）
    double latTolM = 2.0;             // 軌跡容許偏差 ±m
    // ---- 台灣術科（民航局 AC107，FDE 網站模擬考照同規格）流程選項 ----
    bool   leftFirst = false;         // true：先左圈逆時針（P4→P1→P2→P3→P4），再右圈順時針（P4→P5→P6→P7→P4）
    double hoverAtHomeS = 0;          // >0：起飛後在起降點 H 定點懸停秒數（術科 5 秒）
    bool   endLandAtHome = false;     // true：八字後「退回 H 等高懸停再降落」（不用 RTL，RTL 會先爬升到 RTL_ALT）
    // true：每個圓用飛控原生 NAV_LOITER_TURNS（繞圓心 1 圈）取代密集折線航點。
    // 注意（2026-11-22 SITL 實測）：ArduCopter 4.7 不理會負半徑，兩圈都飛成順時針，不符合術科「左圈逆時針」，所以術科模式不用；
    // 曾以為折線航點會卡住，實際原因是 SITL 模擬地形（已改 SIM_TERRAIN 0）。plannedLocal 仍保留折線點供評分與畫圖。速度由飛控 CIRCLE_RATE 決定（預設 20°/s，R=6 約 2.1 m/s）。
    bool   useLoiterTurns = false;
    double altTolM = 1.0;             // 高度容許偏差 ±m
};

struct LocalPoint { double northM, eastM; };

struct MissionItem {            // 標準 MAVLink MISSION_ITEM_INT 語意（lat/lon 為度，匯出時再轉）
    int seq = 0;
    int frame = 3;              // 0=GLOBAL(Home), 3=GLOBAL_RELATIVE_ALT
    int command = 16;           // 16 WAYPOINT, 22 TAKEOFF, 20 RTL, 178 DO_CHANGE_SPEED, 19 LOITER_TIME
    double p1 = 0, p2 = 0, p3 = 0, p4 = 0;
    double lat = 0, lon = 0, alt = 0;
    int autocontinue = 1;
};

struct Figure8Mission {
    Figure8Params params;
    LocalPoint centerLocal{}, leftCenterLocal{}, rightCenterLocal{};
    GeoCoordinate center{}, leftCenter{}, rightCenter{};
    std::vector<MissionItem> items;       // items[0] 為 Home
    std::vector<LocalPoint> plannedLocal; // 八字路徑（含進入點與退出點）
    int figure8FirstSeq = 0, figure8LastSeq = 0;
};

// ---- 局部 N/E ↔ WGS84（以 Home 為原點，Vincenty）-------------------------------------
inline GeoCoordinate localToGeo(const GeoCoordinate &home, double n, double e)
{
    const double d = std::hypot(n, e);
    if (d < 1e-9) return home;
    return directWgs84(home, d, detail::deg(std::atan2(e, n)));
}
inline LocalPoint geoToLocal(const GeoCoordinate &home, const GeoCoordinate &p)
{
    const auto r = inverseWgs84(home, p);
    const double b = detail::rad(r.initialBearingDeg);
    return {r.distanceM * std::cos(b), r.distanceM * std::sin(b)};
}

inline Figure8Mission generateFigure8(const Figure8Params &p)
{
    if (p.radiusM <= 0 || p.stepDeg <= 0 || p.stepDeg > 90 || p.relAltM <= 0 || p.speedMps <= 0)
        throw std::invalid_argument("Figure8Params invalid");
    Figure8Mission m; m.params = p;
    const GeoCoordinate home{p.homeLat, p.homeLon};
    const double R = p.radiusM;
    m.centerLocal = {p.centerNorthM, p.centerEastM};
    m.rightCenterLocal = {p.centerNorthM, p.centerEastM + R};
    m.leftCenterLocal  = {p.centerNorthM, p.centerEastM - R};
    m.center = localToGeo(home, m.centerLocal.northM, m.centerLocal.eastM);
    m.rightCenter = localToGeo(home, m.rightCenterLocal.northM, m.rightCenterLocal.eastM);
    m.leftCenter = localToGeo(home, m.leftCenterLocal.northM, m.leftCenterLocal.eastM);

    const int n = static_cast<int>(std::lround(360.0 / p.stepDeg));
    const double step = 2.0 * detail::pi / n;
    auto add = [&](double northM, double eastM) { m.plannedLocal.push_back({northM, eastM}); };
    add(m.centerLocal.northM, m.centerLocal.northM * 0 + m.centerLocal.eastM);   // 進入點 = 中心
    const double sRight = p.clockwiseRightCircle ? -1.0 : 1.0;
    // 右圓：圓心在東側，C 為其西點（角度 180°）。順時針：角度遞減，C 點朝北。
    auto rightCircle = [&]() {
        for (int i = 1; i <= n; ++i) {
            const double a = detail::pi + sRight * step * i;
            add(m.rightCenterLocal.northM + R * std::sin(a), m.rightCenterLocal.eastM + R * std::cos(a));
        }
    };
    // 左圓：圓心在西側，C 為其東點（角度 0°）。逆時針（與右圓相反）：C 點同樣朝北。
    auto leftCircle = [&]() {
        for (int i = 1; i <= n; ++i) {
            const double a = -sRight * step * i;
            add(m.leftCenterLocal.northM + R * std::sin(a), m.leftCenterLocal.eastM + R * std::cos(a));
        }
    };
    if (p.leftFirst) { leftCircle(); rightCircle(); } else { rightCircle(); leftCircle(); }

    int seq = 0;
    auto push = [&](MissionItem it) { it.seq = seq++; m.items.push_back(it); };
    MissionItem h; h.frame = 0; h.lat = p.homeLat; h.lon = p.homeLon; h.alt = p.homeAltM; h.autocontinue = 1; push(h);
    MissionItem to; to.command = 22; to.lat = p.homeLat; to.lon = p.homeLon; to.alt = p.relAltM; push(to);
    if (p.hoverAtHomeS > 0) {   // 術科：起飛後在 H 定點懸停
        MissionItem hv; hv.command = 19; hv.p1 = p.hoverAtHomeS; hv.lat = p.homeLat; hv.lon = p.homeLon; hv.alt = p.relAltM; push(hv);
    }
    MissionItem sp; sp.command = 178; sp.p1 = 1; sp.p2 = p.speedMps; sp.p3 = -1; sp.p4 = 0; sp.lat = sp.lon = sp.alt = 0; push(sp);
    m.figure8FirstSeq = seq;
    if (p.useLoiterTurns) {
        // 先飛到交叉點 C，再依序繞左右圓各 1 圈（半徑正值＝順時針、負值＝逆時針）
        const auto gc = localToGeo(home, m.centerLocal.northM, m.centerLocal.eastM);
        MissionItem wc; wc.command = 16; wc.lat = gc.latitudeDeg; wc.lon = gc.longitudeDeg; wc.alt = p.relAltM; push(wc);
        auto lobe = [&](const GeoCoordinate &c, bool clockwise) {
            MissionItem lt; lt.command = 18; lt.p1 = 1; lt.p3 = clockwise ? R : -R; lt.lat = c.latitudeDeg; lt.lon = c.longitudeDeg; lt.alt = p.relAltM; push(lt);
        };
        const bool rightCw = p.clockwiseRightCircle;
        if (p.leftFirst) { lobe(m.leftCenter, !rightCw); lobe(m.rightCenter, rightCw); }
        else             { lobe(m.rightCenter, rightCw); lobe(m.leftCenter, !rightCw); }
    } else
    for (size_t i = 0; i < m.plannedLocal.size(); ++i) {
        const auto g = localToGeo(home, m.plannedLocal[i].northM, m.plannedLocal[i].eastM);
        MissionItem w; w.command = 16; w.lat = g.latitudeDeg; w.lon = g.longitudeDeg; w.alt = p.relAltM; push(w);
        if (p.loiterAtCenterS > 0 && (i == 0 || i == (size_t)n)) {
            MissionItem l = w; l.command = 19; l.p1 = p.loiterAtCenterS; push(l);
        }
    }
    m.figure8LastSeq = seq - 1;
    if (p.endLandAtHome) {
        // 術科：退回起降點 H、等高懸停 3 秒，再原地降落（LAND 落地後 ArduCopter 會自動上鎖）
        MissionItem wh; wh.command = 16; wh.lat = p.homeLat; wh.lon = p.homeLon; wh.alt = p.relAltM; push(wh);
        MissionItem hh = wh; hh.command = 19; hh.p1 = 3; push(hh);
        MissionItem ld; ld.command = 21; ld.lat = p.homeLat; ld.lon = p.homeLon; ld.alt = 0; push(ld);
    } else {
        MissionItem rtl; rtl.command = 20; rtl.lat = rtl.lon = rtl.alt = 0; push(rtl);
    }
    return m;
}

// ---- 檢查（回傳人類可讀的錯誤/警告；errors 非空則禁止啟動）-------------------------------
struct Figure8Validation { std::vector<std::string> errors, warnings; double minSpacingM = 0, maxSpacingM = 0; bool ok() const { return errors.empty(); } };

inline Figure8Validation validateFigure8(const Figure8Mission &m, double wpnavRadiusM = 2.0)
{
    Figure8Validation v; const auto &p = m.params;
    if (m.items.size() < 5) v.errors.push_back("航線不完整");
    if ((int)m.items.size() > p.maxWaypoints) v.errors.push_back("航點數超出上限");
    if (m.items.empty() || (m.items.back().command != 20 && !(p.endLandAtHome && m.items.back().command == 21)))
        v.errors.push_back(p.endLandAtHome ? "缺少 LAND" : "缺少 RTL");
    // 下限 1 m：術科八字高度 1~2 m（目標 1.5 m）
    if (p.relAltM < 1 || p.relAltM > 30) v.errors.push_back("相對高度需在 1–30 m");
    if (p.speedMps > 5) v.errors.push_back("SITL 速度上限 5 m/s");
    const GeoCoordinate home{p.homeLat, p.homeLon};
    try { detail::checkLatLon(home); } catch (...) { v.errors.push_back("Home 座標無效"); return v; }
    for (const auto &it : m.items) {
        if (it.command == 16 || it.command == 22 || it.command == 19 || it.command == 18) {
            if (!std::isfinite(it.lat) || !std::isfinite(it.lon) || std::fabs(it.lat) > 90 || std::fabs(it.lon) > 180)
                v.errors.push_back("航點 " + std::to_string(it.seq) + " 座標無效");
            if (it.command != 22 && it.seq > 0 && std::fabs(it.alt - p.relAltM) > 1e-6) v.errors.push_back("航點高度不一致 seq=" + std::to_string(it.seq));
        }
    }
    double maxR = 0; v.minSpacingM = 1e18;
    for (size_t i = 0; i < m.plannedLocal.size(); ++i) {
        maxR = std::max(maxR, std::hypot(m.plannedLocal[i].northM, m.plannedLocal[i].eastM));
        if (i) { const double d = std::hypot(m.plannedLocal[i].northM - m.plannedLocal[i-1].northM, m.plannedLocal[i].eastM - m.plannedLocal[i-1].eastM);
                 v.minSpacingM = std::min(v.minSpacingM, d); v.maxSpacingM = std::max(v.maxSpacingM, d); }
    }
    if (maxR > p.maxRadiusFromHomeM) v.errors.push_back("任務超出仿真區域");
    if (v.minSpacingM < 1e17 && v.minSpacingM < wpnavRadiusM * 1.5)
        v.warnings.push_back("相鄰航點間距 " + std::to_string(v.minSpacingM) + " m 小於 WPNAV_RADIUS×1.5；ArduPilot 可能提前切點、切弧。建議 WPNAV_RADIUS≤100 cm 或加大 stepDeg 並以實測確認。");
    v.warnings.push_back("雙圓外切：C 點切線連續但曲率翻轉；密集航點不保證無減速／無超調（V2 評估樣條）。");
    return v;
}

// ---- QGC WPL 110 ----------------------------------------------------------------------
inline std::string toWpl110(const Figure8Mission &m)
{
    std::ostringstream o; o << "QGC WPL 110\n";
    char b[256];
    for (const auto &it : m.items) {
        std::snprintf(b, sizeof b, "%d\t%d\t%d\t%d\t%.8f\t%.8f\t%.8f\t%.8f\t%.8f\t%.8f\t%.6f\t%d\n",
                      it.seq, it.seq == 0 ? 1 : 0, it.frame, it.command, it.p1, it.p2, it.p3, it.p4, it.lat, it.lon, it.alt, it.autocontinue);
        o << b;
    }
    return o.str();
}
inline std::vector<MissionItem> parseWpl110(const std::string &text)
{
    std::istringstream in(text); std::string line; std::vector<MissionItem> out;
    if (!std::getline(in, line) || line.rfind("QGC WPL 110", 0) != 0) throw std::runtime_error("不是 QGC WPL 110");
    while (std::getline(in, line)) {
        if (line.empty() || line == "\r") continue;
        MissionItem it; int cur;
        if (std::sscanf(line.c_str(), "%d %d %d %d %lf %lf %lf %lf %lf %lf %lf %d", &it.seq, &cur, &it.frame, &it.command,
                        &it.p1, &it.p2, &it.p3, &it.p4, &it.lat, &it.lon, &it.alt, &it.autocontinue) != 12)
            throw std::runtime_error("WPL 行格式錯誤: " + line);
        out.push_back(it);
    }
    return out;
}

// ---- 輸出（mission.json / planned_trajectory.csv）---------------------------------------
inline std::string toMissionJson(const Figure8Mission &m, const std::string &missionId, const std::string &studentId = "",
                                 const std::string &autopilot = "ArduCopter", const std::string &fw = "unknown")
{
    const auto &p = m.params; std::ostringstream o; char b[512];
    o << "{\n  \"mission_id\": \"" << missionId << "\",\n  \"student_id\": " << (studentId.empty() ? "null" : "\"" + studentId + "\"")
      << ",\n  \"mission_type\": \"" << p.missionType << "\",\n  \"simulation\": true,\n  \"autopilot\": \"" << autopilot
      << "\",\n  \"firmware_version\": \"" << fw << "\",\n";
    std::snprintf(b, sizeof b, "  \"home\": {\"lat\": %.8f, \"lon\": %.8f, \"alt_m\": %.2f},\n"
        "  \"figure8\": {\"center_north_m\": %.3f, \"center_east_m\": %.3f, \"radius_m\": %.3f, \"rel_alt_m\": %.2f, \"speed_mps\": %.2f, \"step_deg\": %.2f,\n"
        "    \"center\": {\"lat\": %.8f, \"lon\": %.8f}, \"left_center\": {\"lat\": %.8f, \"lon\": %.8f}, \"right_center\": {\"lat\": %.8f, \"lon\": %.8f}},\n",
        p.homeLat, p.homeLon, p.homeAltM, p.centerNorthM, p.centerEastM, p.radiusM, p.relAltM, p.speedMps, p.stepDeg,
        m.center.latitudeDeg, m.center.longitudeDeg, m.leftCenter.latitudeDeg, m.leftCenter.longitudeDeg, m.rightCenter.latitudeDeg, m.rightCenter.longitudeDeg);
    o << b << "  \"items\": [\n";
    for (size_t i = 0; i < m.items.size(); ++i) { const auto &it = m.items[i];
        std::snprintf(b, sizeof b, "    {\"seq\":%d,\"frame\":%d,\"command\":%d,\"p1\":%.3f,\"p2\":%.3f,\"p3\":%.3f,\"p4\":%.3f,\"lat\":%.8f,\"lon\":%.8f,\"alt\":%.3f}%s\n",
                      it.seq, it.frame, it.command, it.p1, it.p2, it.p3, it.p4, it.lat, it.lon, it.alt, i + 1 < m.items.size() ? "," : "");
        o << b; }
    o << "  ],\n  \"note\": \"仿真訓練評分，非民航局正式術科成績\"\n}\n";
    return o.str();
}
inline std::string plannedCsv(const Figure8Mission &m)
{
    std::ostringstream o; o << "idx,north_m,east_m,lat,lon,rel_alt_m\n"; char b[200];
    const GeoCoordinate home{m.params.homeLat, m.params.homeLon};
    for (size_t i = 0; i < m.plannedLocal.size(); ++i) { const auto g = localToGeo(home, m.plannedLocal[i].northM, m.plannedLocal[i].eastM);
        std::snprintf(b, sizeof b, "%zu,%.4f,%.4f,%.8f,%.8f,%.2f\n", i, m.plannedLocal[i].northM, m.plannedLocal[i].eastM, g.latitudeDeg, g.longitudeDeg, m.params.relAltM); o << b; }
    return o.str();
}
} // namespace FdeQgc
