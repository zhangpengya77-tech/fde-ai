"""FDE-GCS 航線規劃任務 API（P4）。

- 學員：只能看、改、刪自己的任務。
- 教師：看得到自己被指派且已開放 FDE-GCS 班級的學員任務，可評分 PASS／NG、可複製到自己名下；不能改學員的原件。
- 伺服器會檢查任務內容格式，只接受 FDE-GCS 任務備份 JSON，並用白名單移除不認識的欄位，避免夾帶個人資料。
"""
import hashlib
import json
import math

from django.db.models import Q
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .api import _body, _guard, _json_error, _student_cohort, teacher_visible_cohorts
from .models import PlannedMission
from .results_api import _review

MAX_MISSION_BYTES = 100 * 1024   # 單一任務上限 100 KB
MAX_ITEMS = 300                  # 單一任務最多任務項
MAX_MISSIONS_PER_USER = 50       # 每人最多保存任務數
KINDS = {"takeoff", "waypoint", "loiter_time", "loiter_turns", "photo", "speed", "servo", "rtl", "land"}
# 允許保存的欄位（白名單，對應 planner/mission.js 的 newMission／newItem），其他欄位一律丟掉
MISSION_KEYS = {"format", "version", "title", "home", "hoverSpeed", "items", "geoFence", "rallyPoints",
                "formation", "unsupported"}
HOME_KEYS = {"lat", "lon", "amsl", "amslVerified"}
ITEM_KEYS = {"id", "kind", "lat", "lon", "alt", "hold", "speed", "loiterSeconds", "loiterTurns", "radius",
             "servo", "pwm", "frame"}


def _num(value, low, high):
    """是有限的數字且在範圍內（排除 True/False、NaN、無限大）"""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and low <= value <= high


def clean_mission(raw):
    """檢查並整理任務 JSON；回傳 (整理後的 dict, 錯誤訊息)。"""
    if not isinstance(raw, str) or not raw.strip():
        return None, "任務內容是空的。"
    if len(raw.encode("utf-8")) > MAX_MISSION_BYTES:
        return None, "任務檔案太大。"
    try:
        data = json.loads(raw)
    except ValueError:
        return None, "任務內容不是正確的 JSON。"
    if not isinstance(data, dict) or data.get("format") != "fde-gcs-mission":
        return None, "不是 FDE-GCS 任務格式。"
    home = data.get("home")
    if not isinstance(home, dict) or not _num(home.get("lat"), -90, 90) or not _num(home.get("lon"), -180, 180):
        return None, "Home 位置不正確。"
    items = data.get("items")
    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        return None, "任務項格式不正確或數量超過上限。"
    clean_items = []
    for n, item in enumerate(items, start=1):
        if not isinstance(item, dict) or item.get("kind") not in KINDS:
            return None, f"第 {n} 個任務項種類不正確。"
        if item.get("lat") is not None and not _num(item["lat"], -90, 90):
            return None, f"第 {n} 個任務項緯度不正確。"
        if item.get("lon") is not None and not _num(item["lon"], -180, 180):
            return None, f"第 {n} 個任務項經度不正確。"
        clean_items.append({k: v for k, v in item.items() if k in ITEM_KEYS})
    result = {k: v for k, v in data.items() if k in MISSION_KEYS}
    result["home"] = {k: v for k, v in home.items() if k in HOME_KEYS}
    result["items"] = clean_items
    result["title"] = str(data.get("title") or "未命名任務")[:60]
    return result, ""


def _visible(user):
    """教師：自己的＋被指派班級的；學員：只有自己的"""
    if user.is_staff:
        return PlannedMission.objects.filter(Q(requester=user) | Q(cohort__in=teacher_visible_cohorts(user)))
    return PlannedMission.objects.filter(requester=user)


def _save_fields(item, mission):
    item.content = json.dumps(mission, ensure_ascii=False, separators=(",", ":"))
    item.title = mission["title"]
    item.item_count = len(mission["items"])
    item.sha256 = hashlib.sha256(item.content.encode("utf-8")).hexdigest()


def _owner_fields(user):
    profile = getattr(user, "student_profile", None)
    if user.is_staff or profile is None:
        return {"student": None, "cohort": None}
    return {"student": profile, "cohort": _student_cohort(profile)}


def _entry(item, user, with_content=False):
    data = item.to_dict(with_content)
    data["is_mine"] = item.requester_id == user.pk
    data["can_review"] = user.is_staff and not data["is_mine"]
    return data


def _quota_full(user):
    return PlannedMission.objects.filter(requester=user).count() >= MAX_MISSIONS_PER_USER


@never_cache
@require_http_methods(["GET", "POST"])
def missions(request):
    blocked = _guard(request)
    if blocked:
        return blocked
    if request.method == "GET":
        items = _visible(request.user).select_related("student")[:200]
        return JsonResponse({"missions": [_entry(i, request.user) for i in items]})
    data = _body(request)
    if data is None:
        return _json_error("請求格式錯誤。", 400)
    if _quota_full(request.user):
        return _json_error(f"每人最多保存 {MAX_MISSIONS_PER_USER} 個任務，請先刪除舊任務。", 409)
    mission, error = clean_mission(data.get("content"))
    if error:
        return _json_error(error, 400)
    item = PlannedMission(requester=request.user, **_owner_fields(request.user))
    _save_fields(item, mission)
    item.save()
    return JsonResponse({"mission": _entry(item, request.user)}, status=201)


@never_cache
@require_http_methods(["GET", "PUT", "DELETE"])
def mission_detail(request, pk):
    blocked = _guard(request)
    if blocked:
        return blocked
    item = _visible(request.user).filter(pk=pk).first()
    if item is None:
        return _json_error("not_found", 404)
    if request.method == "GET":
        return JsonResponse({"mission": _entry(item, request.user, with_content=True)})
    # 修改與刪除只限本人；教師不能改學員的原件（要先複製）
    if item.requester_id != request.user.pk:
        return _json_error("只能修改自己的任務。", 403)
    if request.method == "DELETE":
        item.delete()
        return JsonResponse({"deleted": pk})
    data = _body(request)
    if data is None:
        return _json_error("請求格式錯誤。", 400)
    mission, error = clean_mission(data.get("content"))
    if error:
        return _json_error(error, 400)
    _save_fields(item, mission)
    # 內容改了，舊的評分不再適用，清掉
    item.review_status = ""
    item.review_note = ""
    item.reviewed_by = None
    item.reviewed_at = None
    item.save()
    return JsonResponse({"mission": _entry(item, request.user)})


@never_cache
@require_http_methods(["POST"])
def mission_review(request, pk):
    """教師評分 PASS／NG（沿用參數備份的覆核規則：不能評自己的）"""
    error, item = _review(request, _visible(request.user), pk)
    return error or JsonResponse({"mission": _entry(item, request.user)})


@never_cache
@require_http_methods(["POST"])
def mission_copy(request, pk):
    """複製一份到自己名下（教師複製學員任務當範例，或學員複製自己的任務）。"""
    blocked = _guard(request)
    if blocked:
        return blocked
    source = _visible(request.user).filter(pk=pk).first()
    if source is None:
        return _json_error("not_found", 404)
    if _quota_full(request.user):
        return _json_error(f"每人最多保存 {MAX_MISSIONS_PER_USER} 個任務，請先刪除舊任務。", 409)
    mission = json.loads(source.content)
    mission["title"] = ("複製－" + mission.get("title", ""))[:60]
    item = PlannedMission(requester=request.user, copied_from=source, **_owner_fields(request.user))
    _save_fields(item, mission)
    item.save()
    return JsonResponse({"mission": _entry(item, request.user)}, status=201)
