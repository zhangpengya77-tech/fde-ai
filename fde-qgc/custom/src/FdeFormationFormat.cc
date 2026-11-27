// FDE-QGC｜隊形檔格式 v1 解析與輸出（純 C++，不依賴 Qt）。說明見 FdeFormationFormat.h。
#include "FdeFormationFormat.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <set>
#include <sstream>

namespace fde::formation {

namespace {

std::string trim(const std::string &s)
{
    const auto b = s.find_first_not_of(" \t\r\n");
    if (b == std::string::npos) {
        return {};
    }
    const auto e = s.find_last_not_of(" \t\r\n");
    return s.substr(b, e - b + 1);
}

std::string lower(std::string s)
{
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

/// 把「,」「;」Tab、全形逗號「，」都當成分隔，再以空白切開（Excel 複製出來是 Tab）
std::vector<std::string> tokens(const std::string &line)
{
    std::string s = line;
    const std::string fullComma = "\xEF\xBC\x8C";   // 全形逗號（UTF-8）
    for (size_t p = s.find(fullComma); p != std::string::npos; p = s.find(fullComma, p)) {
        s.replace(p, fullComma.size(), " ");
    }
    for (char &c : s) {
        if (c == ',' || c == ';' || c == '\t') {
            c = ' ';
        }
    }
    std::vector<std::string> out;
    std::istringstream in(s);
    std::string t;
    while (in >> t) {
        out.push_back(t);
    }
    return out;
}

/// 整個字串都是有限數字才算成功（"5m"、"nan"、"inf" 都不接受）
bool toNumber(const std::string &s, double &out)
{
    if (s.empty()) {
        return false;
    }
    char *end = nullptr;
    const double v = std::strtod(s.c_str(), &end);
    if (end == s.c_str() || *end != '\0' || !std::isfinite(v)) {
        return false;
    }
    out = v;
    return true;
}

bool toInt(const std::string &s, int &out)
{
    double v = 0;
    if (!toNumber(s, v) || v != std::floor(v) || std::fabs(v) > 1e6) {
        return false;
    }
    out = static_cast<int>(v);
    return true;
}

enum class Role { None, Leader, Follower };

Role roleOf(const std::string &raw)
{
    const std::string r = lower(raw);
    // 英文與中文（繁／簡）的長機、從機寫法都接受
    if (r == "leader" || r == "l" || r == "lead" || raw == "長機" || raw == "长机" || raw == "主機" || raw == "主机") {
        return Role::Leader;
    }
    if (r == "follower" || r == "f" || r == "follow" || raw == "從機" || raw == "从机" || raw == "僚機" || raw == "僚机") {
        return Role::Follower;
    }
    return Role::None;
}

enum class Kind { Unknown, Full, Indexed, Simple };

std::string fmt(double v)
{
    // 最多 3 位小數，去掉多餘的 0（-0 輸出成 0）
    if (std::fabs(v) < 0.0005) {
        v = 0;
    }
    char buf[64];
    std::snprintf(buf, sizeof(buf), "%.3f", v);
    std::string s = buf;
    while (!s.empty() && s.back() == '0') {
        s.pop_back();
    }
    if (!s.empty() && s.back() == '.') {
        s.pop_back();
    }
    return s;
}

} // namespace

bool isSafeName(const std::string &name)
{
    const std::string t = trim(name);
    if (t.empty() || t != name || name.size() > 60 * 3) {   // 中文 1 字約 3 位元組
        return false;
    }
    for (unsigned char c : name) {
        if (c < 0x20 || std::string("\\/:*?\"<>|").find(static_cast<char>(c)) != std::string::npos) {
            return false;
        }
    }
    return name != "." && name != "..";
}

void checkSpacing(const std::vector<Row> &rows, double minSpacingM, std::vector<Issue> &errors)
{
    // 長機固定在原點 (0,0)；只比較水平距離（高度錯層不能取代水平間距，起降時仍會重疊）
    std::vector<Row> all = rows;
    Row leader;
    leader.slot = 0;
    all.insert(all.begin(), leader);
    for (size_t i = 0; i < all.size(); ++i) {
        for (size_t j = i + 1; j < all.size(); ++j) {
            const double d = std::hypot(all[i].x - all[j].x, all[i].y - all[j].y);
            if (d < minSpacingM) {
                const auto who = [](const Row &r) {
                    if (r.slot == 0) {
                        return std::string("長機");
                    }
                    return r.id > 0 ? "從機 " + std::to_string(r.id) : "第 " + std::to_string(r.slot) + " 架從機";
                };
                errors.push_back({all[j].line, who(all[i]) + " 與 " + who(all[j]) + " 水平距離只有 " + fmt(d) +
                                                    " m，小於最小間距 " + fmt(minSpacingM) + " m（可能相撞）"});
            }
        }
    }
}

Result parse(const std::string &text, const Options &options)
{
    Result r;
    r.frame = options.currentFrame;

    std::vector<int> followers = options.followerIds;
    std::sort(followers.begin(), followers.end());
    followers.erase(std::unique(followers.begin(), followers.end()), followers.end());
    const bool mapToFollowers = !followers.empty();

    Kind kind = Kind::Unknown;
    bool sawData = false;
    std::vector<Row> parsed;
    std::set<int> seenIds;
    std::set<int> seenSlots;
    int simpleCount = 0;

    std::istringstream in(text);
    std::string raw;
    int lineNo = 0;
    while (std::getline(in, raw)) {
        ++lineNo;
        if (lineNo == 1 && raw.size() >= 3 && raw.compare(0, 3, "\xEF\xBB\xBF") == 0) {
            raw.erase(0, 3);   // 去掉 Excel 存檔常見的 UTF-8 BOM
        }
        const std::string line = trim(raw);
        if (line.empty()) {
            continue;
        }
        if (line[0] == '#') {
            // 註解行；只讀「# frame: heading|ned」
            const std::string body = lower(trim(line.substr(1)));
            if (body.rfind("frame:", 0) == 0) {
                const std::string f = trim(body.substr(6));
                if (f == "heading" || f == "ned") {
                    r.frame = f;
                    r.frameDeclared = true;
                } else {
                    r.errors.push_back({lineNo, "座標系只能是 heading（X 前／Y 右）或 ned（X 北／Y 東），讀到：" + f});
                }
            }
            continue;
        }

        const std::vector<std::string> t = tokens(line);
        // 判斷這一行是哪種格式
        double nums[4] = {0, 0, 0, 0};
        Kind rowKind = Kind::Unknown;
        Role role = Role::None;
        if (t.size() == 5 && (role = roleOf(t[1])) != Role::None) {
            rowKind = Kind::Full;
        } else if (t.size() == 4) {
            rowKind = Kind::Indexed;
        } else if (t.size() == 3) {
            rowKind = Kind::Simple;
        }

        // 數值欄位
        std::vector<std::string> numericCols;
        if (rowKind == Kind::Full) {
            numericCols = {t[0], t[2], t[3], t[4]};
        } else if (rowKind == Kind::Indexed) {
            numericCols = t;
        } else if (rowKind == Kind::Simple) {
            numericCols = {"1", t[0], t[1], t[2]};
        }
        bool numeric = rowKind != Kind::Unknown;
        for (size_t i = 0; numeric && i < numericCols.size(); ++i) {
            numeric = toNumber(numericCols[i], nums[i]);
        }

        if (!numeric) {
            // 第一筆資料前「每一欄都不是數字」的行才視為表頭（例如 sysid,role,x,y,z、序號,x,y,z）。
            // 只要有任何一欄是數字（例如「1,-5,abc,0」），就是一筆壞資料，必須報錯而不是當表頭略過。
            //（2026-11-27 SITL 驗收發現：舊規則把第一行壞資料當表頭，錯誤訊息誤報成「從機缺席」）
            double ignored = 0;
            const bool anyNumber = std::any_of(t.begin(), t.end(), [&ignored](const std::string &x) { return toNumber(x, ignored); });
            if (!sawData && !anyNumber) {
                continue;
            }
            if (rowKind == Kind::Unknown) {
                r.errors.push_back({lineNo, "欄位數不對：應為「sysid,role,x,y,z」「序號,x,y,z」或「x,y,z」，這行有 " +
                                                 std::to_string(t.size()) + " 欄"});
            } else {
                r.errors.push_back({lineNo, "有數值無法解析（必須是一般數字，不可空白、不可帶單位或 NaN）：" + line});
            }
            continue;
        }
        if (rowKind == Kind::Unknown) {
            r.errors.push_back({lineNo, "欄位數不對：這行有 " + std::to_string(t.size()) + " 欄"});
            continue;
        }
        sawData = true;
        if (kind == Kind::Unknown) {
            kind = rowKind;
        } else if (kind != rowKind) {
            r.errors.push_back({lineNo, "同一份檔案混用了不同格式（完整格式／序號格式／x,y,z 簡格式只能擇一）"});
            continue;
        }

        Row row;
        row.line = lineNo;
        row.x = nums[1];
        row.y = nums[2];
        row.z = nums[3];

        if (rowKind == Kind::Full) {
            int id = 0;
            if (!toInt(numericCols[0], id) || id < 1 || id > 255) {
                r.errors.push_back({lineNo, "系統 ID 必須是 1～255 的整數"});
                continue;
            }
            if (!seenIds.insert(id).second) {
                r.errors.push_back({lineNo, "系統 ID " + std::to_string(id) + " 重複"});
                continue;
            }
            if (role == Role::Leader) {
                if (r.leaderId != 0) {
                    r.errors.push_back({lineNo, "檔案中有兩架長機"});
                    continue;
                }
                r.leaderId = id;
                if (row.x != 0 || row.y != 0 || row.z != 0) {
                    r.warnings.push_back("第 " + std::to_string(lineNo) + " 行：長機的偏移固定為 0，檔案中的數值已忽略");
                }
                continue;
            }
            row.id = id;
        } else if (rowKind == Kind::Indexed) {
            int idx = 0;
            if (!toInt(numericCols[0], idx) || idx < 1) {
                r.errors.push_back({lineNo, "序號必須是從 1 開始的整數"});
                continue;
            }
            if (!seenSlots.insert(idx).second) {
                r.errors.push_back({lineNo, "序號 " + std::to_string(idx) + " 重複"});
                continue;
            }
            row.slot = idx;
        } else {
            row.slot = ++simpleCount;
        }

        // 範圍檢查
        if (std::fabs(row.x) > options.maxXY || std::fabs(row.y) > options.maxXY) {
            r.errors.push_back({lineNo, "X／Y 超出範圍（必須在 ±" + fmt(options.maxXY) + " m 以內）"});
            continue;
        }
        if (std::fabs(row.z) > options.maxZ) {
            r.errors.push_back({lineNo, "Z 超出範圍（必須在 ±" + fmt(options.maxZ) + " m 以內）"});
            continue;
        }
        parsed.push_back(row);
    }

    // 完整格式：依系統 ID 排出槽位
    if (kind == Kind::Full) {
        std::sort(parsed.begin(), parsed.end(), [](const Row &a, const Row &b) { return a.id < b.id; });
        for (size_t i = 0; i < parsed.size(); ++i) {
            parsed[i].slot = static_cast<int>(i) + 1;
        }
    } else {
        std::sort(parsed.begin(), parsed.end(), [](const Row &a, const Row &b) { return a.slot < b.slot; });
    }

    // 對應到目前勾選的從機
    if (mapToFollowers) {
        std::vector<Row> mapped;
        for (Row row : parsed) {
            if (kind == Kind::Full) {
                if (!std::binary_search(followers.begin(), followers.end(), row.id)) {
                    r.warnings.push_back("系統 ID " + std::to_string(row.id) + " 不在目前勾選的從機中，已忽略");
                    continue;
                }
            } else {
                if (row.slot > static_cast<int>(followers.size())) {
                    r.warnings.push_back("第 " + std::to_string(row.slot) + " 個位置沒有對應的勾選從機（只勾了 " +
                                         std::to_string(followers.size()) + " 架），已忽略");
                    continue;
                }
                row.id = followers[row.slot - 1];
            }
            mapped.push_back(row);
        }
        for (int id : followers) {
            const bool found = std::any_of(mapped.begin(), mapped.end(), [id](const Row &x) { return x.id == id; });
            if (!found) {
                r.errors.push_back({0, "勾選的從機 " + std::to_string(id) + " 在隊形檔中沒有對應位置"});
            }
        }
        parsed = mapped;
    }

    if (parsed.empty() && r.errors.empty()) {
        r.errors.push_back({0, "檔案中沒有任何從機位置"});
    }
    checkSpacing(parsed, options.minSpacingM, r.errors);

    if (r.frameDeclared && r.frame != options.currentFrame) {
        r.frameMismatch = true;
        r.warnings.push_back("檔案座標系是「" + r.frame + "」，與目前設定「" + options.currentFrame +
                             "」不同：請選擇改用檔案的座標系，或取消");
    }
    r.rows = parsed;
    r.ok = r.errors.empty();
    return r;
}

std::string toCsv(int leaderId, const std::vector<Row> &rows, const std::string &frame)
{
    std::string out;
    out += "# FDE-FORMATION v1\n";
    out += "# frame: " + std::string(frame == "ned" ? "ned" : "heading") + "\n";
    out += "# unit: m\n";
    // 每架都有系統 ID → 完整格式；有任何一架還沒對應到系統 ID（例如隊形庫範本）→ 序號格式（序號,x,y,z）
    const bool allHaveIds = !rows.empty() && std::all_of(rows.begin(), rows.end(), [](const Row &r) { return r.id > 0; });
    if (allHaveIds) {
        out += "sysid,role,x,y,z\n";
        if (leaderId > 0) {
            out += std::to_string(leaderId) + ",leader,0,0,0\n";
        }
        for (const Row &row : rows) {
            out += std::to_string(row.id) + ",follower," + fmt(row.x) + "," + fmt(row.y) + "," + fmt(row.z) + "\n";
        }
    } else {
        out += "slot,x,y,z\n";
        int n = 0;
        for (const Row &row : rows) {
            out += std::to_string(row.slot > 0 ? row.slot : ++n) + "," + fmt(row.x) + "," + fmt(row.y) + "," + fmt(row.z) + "\n";
        }
    }
    return out;
}

} // namespace fde::formation
