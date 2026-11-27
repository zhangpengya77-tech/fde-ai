// FDE-QGC｜隊形檔格式 v1 單元測試（不依賴 Qt；MSVC：cl /std:c++20 /utf-8 /EHsc）
// 涵蓋 HYPERQGC_FORMATION_DEV_SPEC.md §6 全部規則：合法完整格式、簡格式、序號格式、碰撞、缺席、座標系不符、壞數值。
#include "../src/FdeFormationFormat.h"

#include <cmath>
#include <iostream>
#include <string>

static int failures = 0;
#define CHECK(cond, msg) do { if (!(cond)) { std::cout << "FAIL " << msg << "\n"; ++failures; } else { std::cout << "PASS " << msg << "\n"; } } while (0)

using namespace fde::formation;

static Options opts(std::vector<int> followers, std::string frame = "heading")
{
    Options o;
    o.followerIds = std::move(followers);
    o.currentFrame = std::move(frame);
    return o;
}

static bool hasError(const Result &r, const std::string &needle)
{
    for (const auto &e : r.errors) {
        if (e.text.find(needle) != std::string::npos) {
            return true;
        }
    }
    return false;
}

static bool hasWarning(const Result &r, const std::string &needle)
{
    for (const auto &w : r.warnings) {
        if (w.find(needle) != std::string::npos) {
            return true;
        }
    }
    return false;
}

int main()
{
    // 1. 合法完整格式（含檔頭註解、表頭、BOM、CRLF）
    {
        const std::string text = "\xEF\xBB\xBF# FDE-FORMATION v1\r\n# frame: heading\r\n# unit: m\r\nsysid,role,x,y,z\r\n"
                                 "11,leader,0,0,0\r\n12,follower,-5,5,0\r\n13,follower,-5,-5,1.5\r\n";
        const Result r = parse(text, opts({12, 13}));
        CHECK(r.ok, "full format ok");
        CHECK(r.leaderId == 11, "full format leader id");
        CHECK(r.rows.size() == 2 && r.rows[0].id == 12 && r.rows[1].id == 13, "full format rows mapped by sysid");
        CHECK(std::abs(r.rows[1].z - 1.5) < 1e-9 && r.rows[1].x == -5 && r.rows[1].y == -5, "full format values");
        CHECK(!r.frameMismatch && r.frameDeclared && r.frame == "heading", "full format frame declared heading");
    }

    // 2. 簡格式 x,y,z（Excel 複製出來的 Tab 分隔），依系統 ID 由小到大對應從機
    {
        const std::string text = "x\ty\tz\n-5\t5\t0\n-5\t-5\t0\n-10\t0\t2\n";
        const Result r = parse(text, opts({14, 12, 13}));
        CHECK(r.ok, "simple tsv ok");
        CHECK(r.rows.size() == 3 && r.rows[0].id == 12 && r.rows[1].id == 13 && r.rows[2].id == 14, "simple format maps to sorted followers");
        CHECK(r.rows[2].x == -10 && r.rows[2].z == 2, "simple format values");
    }

    // 3. 序號格式（中文表頭、分號與空白分隔）
    {
        const std::string text = "序號;x;y;z\n2; -5 ; -5 ; 0\n1; -5 ; 5 ; 0\n";
        const Result r = parse(text, opts({12, 13}));
        CHECK(r.ok, "indexed format ok");
        CHECK(r.rows.size() == 2 && r.rows[0].slot == 1 && r.rows[0].id == 12 && r.rows[0].y == 5, "indexed slot 1 -> first follower");
        CHECK(r.rows[1].id == 13 && r.rows[1].y == -5, "indexed slot 2 -> second follower");
    }

    // 4. 碰撞：兩架從機太近、從機壓在長機上
    {
        const Result near = parse("-5,5,0\n-5,6,0\n", opts({12, 13}));
        CHECK(!near.ok && hasError(near, "最小間距"), "two followers too close -> error");
        const Result onLeader = parse("0,1,5\n-5,-5,0\n", opts({12, 13}));
        CHECK(!onLeader.ok && hasError(onLeader, "長機"), "follower over leader -> error (horizontal only)");
        Options wide = opts({12, 13});
        wide.minSpacingM = 0.5;
        CHECK(parse("-5,5,0\n-5,6,0\n", wide).ok, "custom min spacing respected");
    }

    // 5. 缺席與多餘：勾選的從機在檔案中缺席 → 錯誤；檔案中多出未勾選的 → 警告並忽略
    {
        const Result missing = parse("sysid,role,x,y,z\n11,leader,0,0,0\n12,follower,-5,5,0\n", opts({12, 13}));
        CHECK(!missing.ok && hasError(missing, "13"), "checked follower missing -> error");
        const Result extra = parse("11,leader,0,0,0\n12,follower,-5,5,0\n13,follower,-5,-5,0\n15,follower,-10,0,0\n", opts({12, 13}));
        CHECK(extra.ok && extra.rows.size() == 2 && hasWarning(extra, "15"), "extra sysid not checked -> warning and ignored");
        const Result fewer = parse("-5,5,0\n-5,-5,0\n-10,0,0\n", opts({12, 13}));
        CHECK(fewer.ok && fewer.rows.size() == 2 && hasWarning(fewer, "第 3 個位置"), "extra simple row -> warning and ignored");
    }

    // 6. 座標系不符：提示（frameMismatch），不靜默轉換數值
    {
        const Result r = parse("# frame: ned\n-5,5,0\n", opts({12}, "heading"));
        CHECK(r.ok && r.frameMismatch && r.frame == "ned" && r.rows[0].x == -5, "frame mismatch flagged, values untouched");
        const Result bad = parse("# frame: xyz\n-5,5,0\n", opts({12}));
        CHECK(!bad.ok && hasError(bad, "座標系"), "unknown frame -> error");
        const Result none = parse("-5,5,0\n", opts({12}, "ned"));
        CHECK(none.ok && none.frame == "ned" && !none.frameDeclared && !none.frameMismatch, "no frame -> current setting");
    }

    // 7. 壞數值與範圍
    {
        CHECK(!parse("-5,abc,0\n", opts({12})).ok, "non-numeric value -> error");
        CHECK(!parse("-5,5m,0\n", opts({12})).ok, "value with unit -> error");
        CHECK(!parse("-5,nan,0\n", opts({12})).ok, "NaN -> error");
        CHECK(!parse("-5,inf,0\n", opts({12})).ok, "inf -> error");
        const Result far = parse("-101,0,0\n", opts({12}));
        CHECK(!far.ok && hasError(far, "X／Y"), "|x| > 100 -> error");
        const Result high = parse("-5,5,51\n", opts({12}));
        CHECK(!high.ok && hasError(high, "Z"), "|z| > 50 -> error");
        CHECK(!parse("-5,5\n", opts({12})).ok, "only two columns -> not accepted");
        // 2026-11-27 SITL 驗收發現：第一行就是壞資料時不可被當成表頭略過，必須報出那一行
        const Result firstBad = parse("序號,x,y,z\n1,-5,abc,0\n2,-5,-5,0\n", opts({12, 13}));
        CHECK(!firstBad.ok && hasError(firstBad, "無法解析") && firstBad.errors[0].line == 2, "first data row bad -> value error on that line, not header");
        const Result cols = parse("-5,5,0\n1,2\n", opts({12}));
        CHECK(!cols.ok && hasError(cols, "欄位數"), "wrong column count after data -> error with line");
        CHECK(cols.errors.size() > 0 && cols.errors[0].line == 2, "error carries line number");
    }

    // 8. 重複與長機規則
    {
        const Result dup = parse("12,follower,-5,5,0\n12,follower,-5,-5,0\n", opts({12}));
        CHECK(!dup.ok && hasError(dup, "重複"), "duplicate sysid -> error");
        const Result dupIdx = parse("1,-5,5,0\n1,-5,-5,0\n", opts({12}));
        CHECK(!dupIdx.ok && hasError(dupIdx, "序號 1 重複"), "duplicate index -> error");
        const Result leaderOff = parse("11,leader,3,0,0\n12,follower,-5,5,0\n", opts({12}));
        CHECK(leaderOff.ok && hasWarning(leaderOff, "長機的偏移固定為 0"), "leader offset ignored with warning");
        const Result twoLeaders = parse("11,leader,0,0,0\n12,長機,0,0,0\n13,從機,-5,5,0\n", opts({13}));
        CHECK(!twoLeaders.ok && hasError(twoLeaders, "兩架長機"), "two leaders -> error; Chinese role words accepted");
        const Result mixed = parse("-5,5,0\n2,-5,-5,0\n", opts({12, 13}));
        CHECK(!mixed.ok && hasError(mixed, "混用"), "mixed formats -> error");
        const Result empty = parse("# only comments\n\n", opts({}));
        CHECK(!empty.ok && hasError(empty, "沒有任何從機"), "empty file -> error");
    }

    // 9. 沒有勾選清單（隊形庫預覽）：只檢查檔案本身，不做缺席檢查
    {
        const Result r = parse("-5,5,0\n-5,-5,0\n", opts({}));
        CHECK(r.ok && r.rows.size() == 2 && r.rows[0].id == 0 && r.rows[1].slot == 2, "preview without followers");
    }

    // 10. 輸出 CSV 後再讀回，內容一致（完整格式與序號格式各一次）
    {
        std::vector<Row> rows = {{12, 1, -5, 5, 0, 0}, {13, 2, -5, -5, 1.25, 0}};
        const std::string csv = toCsv(11, rows, "ned");
        const Result back = parse(csv, opts({12, 13}, "ned"));
        CHECK(back.ok && back.leaderId == 11 && back.frame == "ned" && !back.frameMismatch, "toCsv full round trip header");
        CHECK(back.rows.size() == 2 && back.rows[1].z == 1.25 && back.rows[0].y == 5, "toCsv full round trip values");
        std::vector<Row> tmpl = {{0, 1, -5, 5, 0, 0}, {0, 2, -5, -5, 0, 0}};
        const std::string t = toCsv(0, tmpl, "heading");
        CHECK(t.find("slot,x,y,z") != std::string::npos, "template without ids uses index format");
        const Result tb = parse(t, opts({21, 22}));
        CHECK(tb.ok && tb.rows[0].id == 21 && tb.rows[1].id == 22, "template maps to followers on load");
    }

    // 11. 隊形名稱（當檔名）安全檢查
    {
        CHECK(isSafeName("隊形一") && isSafeName("V shape 2"), "safe names accepted");
        CHECK(!isSafeName("") && !isSafeName("../x") && !isSafeName("a/b") && !isSafeName("a:b") && !isSafeName(" a") && !isSafeName(".."),
              "unsafe names rejected");
    }

    std::cout << (failures == 0 ? "FormationFormat PASS\n" : "FormationFormat FAIL\n");
    return failures == 0 ? 0 : 1;
}
