from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.auth.views import redirect_to_login
from django.http import Http404
from django.shortcuts import render
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .access import ALLOWED, ANONYMOUS, DISABLED, NOT_IN_COHORT, UNVERIFIED, evaluate_access, gcs_enabled

# 只允許同源資源；不允許 inline script／style、第三方 CDN、被嵌入框架。
# connect-src 預設只有同源；P4 設定 SITL Gateway 後，page_csp() 只額外加入 Gateway 與考照場景兩個來源。
CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)

DENIED_MESSAGES = {
    UNVERIFIED: "你的學員帳號尚未完成啟用，請聯絡教師確認。",
    NOT_IN_COHORT: "你所在的班級尚未開放 FDE-AI 地面站，請等待教師開放。",
}


def _origin(url):
    """取出 scheme://host:port（CSP 只能列來源，不能帶路徑或查詢字串）。"""
    parts = urlsplit(url or "")
    return f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else ""


def sitl_enabled():
    return len(getattr(settings, "FDE_GCS_GATEWAY_SECRET", "")) >= 16


def page_csp():
    """P4：設定了 SITL Gateway 金鑰時，才在 connect-src 加 Gateway、frame-src 加考照場景；其餘維持嚴格政策。"""
    if not sitl_enabled():
        return CONTENT_SECURITY_POLICY
    gateway = _origin(settings.FDE_GCS_GATEWAY_URL)
    sim = _origin(settings.FDE_GCS_SIM_URL)
    policy = CONTENT_SECURITY_POLICY.replace("connect-src 'self'", f"connect-src 'self' {gateway}".strip())
    return policy + (f"; frame-src {sim}" if sim else "")


def _secure(response, csp=CONTENT_SECURITY_POLICY):
    response["Content-Security-Policy"] = csp
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    response["Referrer-Policy"] = "same-origin"
    response["X-Frame-Options"] = "DENY"
    return response


@never_cache
@require_GET
def gcs_home(request):
    state = evaluate_access(request)
    if state == DISABLED:
        raise Http404
    if state == ANONYMOUS:
        return redirect_to_login(request.get_full_path(), reverse("learning:student_login"))
    if state != ALLOWED:
        response = render(
            request,
            "gcs_portal/denied.html",
            {"message": DENIED_MESSAGES.get(state, DENIED_MESSAGES[NOT_IN_COHORT])},
            status=403,
        )
        return _secure(response)
    role = "teacher" if request.user.is_staff else "student"
    context = {"gcs_role": role, "sitl_enabled": sitl_enabled(),
               "sitl_sim_url": settings.FDE_GCS_SIM_URL if sitl_enabled() else ""}
    response = render(request, "gcs_portal/home.html", context)
    return _secure(response, page_csp())


@never_cache
@require_GET
def gcs_tablet_compat(request):
    """平板版 P0：瀏覽器相容性實測頁。
    不需登入（頁面只在瀏覽器本地偵測、不讀任何學員資料、不連飛控、不上傳結果），
    但仍受 Feature Flag 控制：FDE-GCS 關閉時一樣回 404。"""
    if not gcs_enabled():
        raise Http404
    return _secure(render(request, "gcs_portal/tablet_compat.html"))


# 航線規劃頁的 CSP：在共用規則上只多開放兩類外部來源
#  - 底圖瓦片：國土測繪中心電子地圖、Esri World Topo Map（只讀圖片）
#  - 民航局空域公開圖層（dronegis.caa.gov.tw，JSONP，只用於匯出前空域檢查）
PLANNER_CSP = "; ".join(
    [
        "default-src 'none'",
        "script-src 'self' https://dronegis.caa.gov.tw",
        "style-src 'self'",
        "img-src 'self' data: blob: https://wmts.nlsc.gov.tw https://server.arcgisonline.com",
        "font-src 'self'",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)


@never_cache
@require_GET
def gcs_planner(request):
    """航線規劃頁：只做規劃、教學、模擬預演；真機連線與飛行用離線版 QGC／HyperQGC。
    權限與地面站首頁相同（功能開關、登入、期別）；任務草稿存在瀏覽器；使用者按「存到雲端」才會存到伺服器（missions_api，只存航線內容、不含個人資料）。"""
    state = evaluate_access(request)
    if state == DISABLED:
        raise Http404
    if state == ANONYMOUS:
        return redirect_to_login(request.get_full_path(), reverse("learning:student_login"))
    if state != ALLOWED:
        response = render(request, "gcs_portal/denied.html",
                          {"message": DENIED_MESSAGES.get(state, DENIED_MESSAGES[NOT_IN_COHORT])}, status=403)
        return _secure(response)
    role = "teacher" if request.user.is_staff else "student"
    # P3：設定了 SITL Gateway 金鑰時，教師可把任務送到本機 SITL 預演；CSP 只多開 Gateway 來源
    sitl = sitl_enabled() and role == "teacher"
    csp = PLANNER_CSP
    if sitl:
        csp = csp.replace("connect-src 'self'", f"connect-src 'self' {_origin(settings.FDE_GCS_GATEWAY_URL)}".strip())
    return _secure(render(request, "gcs_portal/planner.html", {"gcs_role": role, "gcs_sitl": sitl}), csp)
