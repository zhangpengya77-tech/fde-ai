"""巡檢專案範本（FDE-AI，2026-11-27）。

用途：學員選一個範本建立「巡檢專案」，系統自動建立 detect 資料集並預先放好類別，
接著上傳巡檢照片、標註、訓練，得到這個專案專屬的模型，再用「智能檢測工作台」檢測。

類別參照公開資料：
- 電力巡檢：輸電線路部件（參照公開資料集 InsPLAD 的部件類別，中文名稱為 FDE 翻譯）。
  資料集與預訓練模型不隨本程式散布；請自行確認資料授權後再使用。
- 風電巡檢：風力渦輪機與葉片常見檢查目標（FDE 整理的教學建議類別，可在資料集中自行增刪）。
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class TemplateClass:
    name: str          # 顯示與訓練用的類別名稱（中文）
    english: str       # 英文對照，方便對照公開資料集
    color: str         # 標註框顏色


@dataclass(frozen=True)
class InspectionTemplate:
    key: str
    title: str
    subtitle: str
    description: str
    classes: tuple[TemplateClass, ...] = field(default_factory=tuple)
    tips: tuple[str, ...] = field(default_factory=tuple)


# 18 色調色盤（相鄰類別顏色區隔明顯）
_PALETTE = (
    "#e8590c", "#1971c2", "#2f9e44", "#9c36b5", "#f08c00", "#0c8599",
    "#c2255c", "#5c940d", "#3b5bdb", "#d9480f", "#087f5b", "#862e9c",
    "#e67700", "#1864ab", "#a61e4d", "#2b8a3e", "#5f3dc4", "#868e96",
)


def _classes(rows: list[tuple[str, str]]) -> tuple[TemplateClass, ...]:
    return tuple(TemplateClass(name=name, english=english, color=_PALETTE[index % len(_PALETTE)]) for index, (name, english) in enumerate(rows))


POWER = InspectionTemplate(
    key="power",
    title="電力巡檢",
    subtitle="輸電線路部件檢測",
    description="無人機拍攝輸電塔與線路，辨識絕緣子、金具、防振錘等部件，為後續缺陷檢測做準備。",
    classes=_classes([
        ("防振錘", "stockbridge damper"),
        ("聯板", "yoke"),
        ("聯板懸垂金具", "yoke suspension"),
        ("間隔棒", "spacer"),
        ("螺旋減振器", "spiral damper"),
        ("複合絕緣子", "polymer insulator"),
        ("複合絕緣子下掛環", "polymer insulator lower shackle"),
        ("複合絕緣子上掛環", "polymer insulator upper shackle"),
        ("複合絕緣子塔側掛環", "polymer insulator tower shackle"),
        ("玻璃絕緣子", "glass insulator"),
        ("玻璃絕緣子大掛環", "glass insulator big shackle"),
        ("玻璃絕緣子小掛環", "glass insulator small shackle"),
        ("玻璃絕緣子塔側掛環", "glass insulator tower shackle"),
        ("避雷線懸垂金具", "lightning rod suspension"),
        ("避雷線掛環", "lightning rod shackle"),
        ("杆塔號牌", "tower id plate"),
        ("預絞式線夾", "vari-grip"),
        ("航空警示球", "sphere"),
    ]),
    tips=(
        "建議每類至少 50 個標註，部件小的類別（掛環、線夾）多拍近景。",
        "同一座塔不同角度的照片請放在同一個 split，避免訓練與驗證重複。",
        "先做部件檢測，模型穩定後再新增「破損、鏽蝕、異物」等缺陷類別。",
    ),
)

WIND = InspectionTemplate(
    key="wind",
    title="風電巡檢",
    subtitle="風力渦輪機與葉片檢測",
    description="無人機繞飛風機拍攝，先找出風機與葉片，再標出葉片裂紋、前緣侵蝕、污損、雷擊等缺陷。",
    classes=_classes([
        ("風力渦輪機", "wind turbine"),
        ("葉片", "blade"),
        ("機艙", "nacelle"),
        ("塔筒", "tower"),
        ("葉片裂紋", "blade crack"),
        ("葉片前緣侵蝕", "leading edge erosion"),
        ("葉片表面污損", "blade surface contamination"),
        ("雷擊損傷", "lightning damage"),
    ]),
    tips=(
        "遠景照片標「風力渦輪機」，近景葉片照片標缺陷。",
        "缺陷框要貼齊損傷範圍，不要把整片葉片框進去。",
        "逆光、霧天照片也要收進資料集，模型才不會只認晴天。",
    ),
)

TEMPLATES: dict[str, InspectionTemplate] = {item.key: item for item in (POWER, WIND)}
