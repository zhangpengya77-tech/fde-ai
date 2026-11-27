#pragma once
// FDE-QGC｜八字考核評分（與 HQGC v2.3.0「八字考核」面板相同的公式；無 Qt 依賴，可單獨測試）
// 來源：HQGC PC v2.3.0 LocalTest5 內建 QML（本機 D:\HQGC），2026-11-22 依其邏輯以 C++ 重寫。
// 規則（全部照 HQGC）：
//   - 起點＝八字交叉點；左右圓心在起點航向的左右各 R（6 m）處。
//   - 取樣：與上一取樣點相距 0.02～20 m 才計入。
//   - 軌跡誤差＝|到較近圓心距離 − R|；高度誤差＝|高度 − 起點高度|；
//     航向誤差＝航跡方向與該點切線的夾角；速度合規＝地速在 0.3～3.0 m/s。
//   - 完成兩圈＝左、右各 ≥20 個取樣且總距離 ≥ R·π·3.2（理論兩圈 75.4 m 的 80%）。
//   - 評分制：35·(1−平均軌跡誤差/2.5) + 20·(1−最大高度誤差/2) + 15·速度合規率
//             + 15·(1−平均航向誤差/60) + 完成 10 + 用時 ≤180 s 再 5 分（各項不低於 0，四捨五入）。
//   - 合格制：完成兩圈、最大軌跡誤差 ≤2 m、最大高度誤差 ≤1 m、速度合規 ≥90%、平均航向誤差 ≤30°、用時 ≤180 s。
//   - 完成兩圈且回到起點 0.8 m 內即自動結束。
// 注意：訓練輔助評分，不能取代民航局官方考試結論。
#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

namespace FdeQgc {

// MSVC 預設沒有 M_PI，自行定義圓周率
constexpr double kHqgcPi = 3.14159265358979323846;

struct HqgcSample { double tSec, northM, eastM, relAltM, speedMps; };   // 局部座標（北、東，公尺）

struct HqgcResult {
    int samples = 0, leftSamples = 0, rightSamples = 0;
    double totalDistanceM = 0, meanPathErrM = 0, maxPathErrM = 0, maxAltErrM = 0;
    double speedCompliance = 0, meanHeadingErrDeg = 0, elapsedS = 0;
    bool completedBothLobes = false, passed = false;
    int score = 0;
    std::string failureReasons;   // 以「、」分隔，與 HQGC 用語一致（繁體）
};

struct HqgcScorer {
    double radiusM = 6.0, allowedPathDevM = 2.0, maxAltErrM = 1.0, timeLimitS = 180;
    double vMin = 0.3, vMax = 3.0;

    static double angDiff(double a, double b) { double d = std::fmod(std::fabs(a - b), 360.0); return d > 180 ? 360 - d : d; }
    static double azimuthDeg(double n0, double e0, double n1, double e1) { double a = std::atan2(e1 - e0, n1 - n0) * 180 / kHqgcPi; return a < 0 ? a + 360 : a; }

    /// startN/startE：交叉點；headingDeg：起點航向（前進方向）；startAlt：起點高度
    HqgcResult score(const std::vector<HqgcSample> &s, double startN, double startE, double headingDeg, double startAlt) const
    {
        HqgcResult r; if (s.empty()) return r;
        const double h = headingDeg * kHqgcPi / 180;
        // 左圓心在航向 −90°、右圓心在 +90°
        const double lN = startN + radiusM * std::cos(h - kHqgcPi / 2), lE = startE + radiusM * std::sin(h - kHqgcPi / 2);
        const double rN = startN + radiusM * std::cos(h + kHqgcPi / 2), rE = startE + radiusM * std::sin(h + kHqgcPi / 2);
        double lastN = startN, lastE = startE, pathSum = 0, hdgSum = 0; int spdOk = 0;
        const double t0 = s.front().tSec; double tEnd = t0;
        for (const auto &p : s) {
            const double seg = std::hypot(p.northM - lastN, p.eastM - lastE);
            if (seg < 0.02 || seg > 20) continue;
            const double dL = std::hypot(p.northM - lN, p.eastM - lE), dR = std::hypot(p.northM - rN, p.eastM - rE);
            const bool useLeft = dL <= dR;
            const double cN = useLeft ? lN : rN, cE = useLeft ? lE : rE;
            const double pathErr = std::fabs((useLeft ? dL : dR) - radiusM);
            const double altErr = std::fabs(p.relAltM - startAlt);
            const double trackHdg = azimuthDeg(lastN, lastE, p.northM, p.eastM);
            const double radial = azimuthDeg(cN, cE, p.northM, p.eastM);
            const double tanErr = std::min(angDiff(trackHdg, radial + 90), angDiff(trackHdg, radial - 90));
            r.totalDistanceM += seg; pathSum += pathErr; r.maxPathErrM = std::max(r.maxPathErrM, pathErr);
            r.maxAltErrM = std::max(r.maxAltErrM, altErr); hdgSum += tanErr; ++r.samples;
            if (p.speedMps >= vMin && p.speedMps <= vMax) ++spdOk;
            if (useLeft) ++r.leftSamples; else ++r.rightSamples;
            lastN = p.northM; lastE = p.eastM; tEnd = p.tSec;
            r.completedBothLobes = r.leftSamples >= 20 && r.rightSamples >= 20 && r.totalDistanceM >= radiusM * kHqgcPi * 3.2;
            if (r.completedBothLobes && std::hypot(p.northM - startN, p.eastM - startE) <= 0.8) break;   // 回到起點自動結束
        }
        if (!r.samples) return r;
        r.meanPathErrM = pathSum / r.samples; r.meanHeadingErrDeg = hdgSum / r.samples;
        r.speedCompliance = double(spdOk) / r.samples; r.elapsedS = std::floor(tEnd - t0);
        const double sc = std::max(0.0, 35 * (1 - r.meanPathErrM / 2.5)) + std::max(0.0, 20 * (1 - r.maxAltErrM / 2.0))
                        + 15 * r.speedCompliance + std::max(0.0, 15 * (1 - r.meanHeadingErrDeg / 60))
                        + (r.completedBothLobes ? 10 : 0) + (r.elapsedS <= timeLimitS ? 5 : 0);
        r.score = static_cast<int>(std::lround(sc));
        r.passed = r.completedBothLobes && r.maxPathErrM <= allowedPathDevM && r.maxAltErrM <= maxAltErrM
                   && r.speedCompliance >= 0.90 && r.meanHeadingErrDeg <= 30 && r.elapsedS <= timeLimitS;
        std::vector<std::string> why;
        if (!r.completedBothLobes) why.push_back("八字軌跡未完成");
        if (r.maxPathErrM > allowedPathDevM) why.push_back("水平偏差超過 ±2 m");
        if (r.maxAltErrM > maxAltErrM) why.push_back("高度偏差超限");
        if (r.speedCompliance < 0.90) why.push_back("速度合規率不足");
        if (r.meanHeadingErrDeg > 30) why.push_back("航向偏差超限");
        if (r.elapsedS > timeLimitS) why.push_back("用時超限");
        for (size_t i = 0; i < why.size(); ++i) r.failureReasons += (i ? "、" : "") + why[i];
        return r;
    }
};
} // namespace FdeQgc
