#pragma once

// FDE-QGC｜隊形檔格式 v1（CSV／TSV）解析與輸出 —— 純 C++，不依賴 Qt，方便用 cl 直接做單元測試
// （FDE 自行實作；依公開教學影片可觀察到的「隊形表格：序號＋x/y/z」操作概念重寫，未使用任何其他地面站的程式或素材）
//
// 檔案格式（見 HYPERQGC_FORMATION_DEV_SPEC.md §6）：
//   # FDE-FORMATION v1
//   # frame: heading        <- heading（X 前／Y 右，FOLL_OFS_TYPE=1）或 ned（X 北／Y 東，FOLL_OFS_TYPE=0）
//   # unit: m               <- Z 向上為正（寫入 ArduPilot 時再轉成 FOLL_OFS_Z = −z）
//   sysid,role,x,y,z
//   11,leader,0,0,0
//   12,follower,-5,5,0
//
// 也接受兩種從 Excel 複製出來的簡格式：
//   x,y,z          依序對應從機（從機依系統 ID 由小到大）
//   序號,x,y,z      序號 1 起對應從機（同上排序）
// 分隔符可為「,」「;」Tab 或空白。
//
// 安全界線：這個檔只做「讀檔與檢查」，不送出任何指令；有任何錯誤時 ok=false，呼叫端一律不得寫入參數。

#include <string>
#include <vector>

namespace fde::formation {

/// 一架從機的隊形偏移（公尺；z 向上為正）
struct Row
{
    int id = 0;      ///< 從機系統 ID（尚未對應到實際飛機時為 0）
    int slot = 0;    ///< 第幾個從機槽位（1 起；簡格式依出現順序、序號格式依序號、完整格式依系統 ID 排序）
    double x = 0;
    double y = 0;
    double z = 0;
    int line = 0;    ///< 來源行號（1 起），錯誤訊息用
};

/// 一筆錯誤（附行號；行號 0 代表整份檔案的問題）
struct Issue
{
    int line = 0;
    std::string text;
};

struct Options
{
    std::vector<int> followerIds;            ///< 目前勾選的從機（空清單＝只檢查檔案本身，例如隊形庫預覽）
    std::string currentFrame = "heading";    ///< 目前 Follow 設定使用的座標系
    double minSpacingM = 2.0;                ///< 任兩架（含長機在原點）的最小水平距離
    double maxXY = 100.0;
    double maxZ = 50.0;
};

struct Result
{
    bool ok = false;
    std::vector<Row> rows;                   ///< 依槽位排序的從機偏移
    std::string frame;                       ///< 檔案宣告的座標系；沒宣告時＝currentFrame
    bool frameDeclared = false;
    bool frameMismatch = false;              ///< 檔案座標系與目前設定不同：呼叫端必須讓使用者選擇，不可靜默轉換
    int leaderId = 0;                        ///< 完整格式中的長機系統 ID（沒有時為 0）
    std::vector<std::string> warnings;
    std::vector<Issue> errors;
};

/// 解析隊形檔文字（UTF-8）
Result parse(const std::string &text, const Options &options);

/// 輸出成 v1 完整格式（含檔頭註解）；frame 為 "heading" 或 "ned"
std::string toCsv(int leaderId, const std::vector<Row> &rows, const std::string &frame);

/// 檢查任兩架（含長機在原點）水平距離是否都 ≥ minSpacingM；不符合的配對寫進 errors
void checkSpacing(const std::vector<Row> &rows, double minSpacingM, std::vector<Issue> &errors);

/// 隊形名稱是否可當檔名（不可含路徑字元、不可空白、長度 ≤ 60）
bool isSafeName(const std::string &name);

} // namespace fde::formation
