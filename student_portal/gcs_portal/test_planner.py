# FDE-GCS 航線規劃頁測試：權限與地面站首頁一致、CSP 只多開底圖與民航局空域、不提供真機控制
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse


def make_teacher():
    return get_user_model().objects.create_user(username="planner-teacher@example.com", password="A-strong-passphrase-984!", is_staff=True)


@override_settings(FDE_GCS_ENABLED=True)
class PlannerPageTests(TestCase):
    def test_anonymous_redirects_to_login(self):
        r = self.client.get(reverse("gcs_portal:planner"))
        self.assertEqual(r.status_code, 302)
        self.assertIn("next=", r["Location"])

    def test_teacher_sees_planner(self):
        self.client.force_login(make_teacher())
        r = self.client.get(reverse("gcs_portal:planner"))
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "gcs_portal/planner/planner.js")
        self.assertContains(r, 'data-gcs-role="teacher"')
        self.assertContains(r, "請用離線版 QGC")

    def test_csp_only_adds_map_tiles_and_caa(self):
        self.client.force_login(make_teacher())
        csp = self.client.get(reverse("gcs_portal:planner"))["Content-Security-Policy"]
        self.assertIn("default-src 'none'", csp)
        self.assertIn("script-src 'self' https://dronegis.caa.gov.tw", csp)
        self.assertIn("https://wmts.nlsc.gov.tw", csp)
        self.assertIn("connect-src 'self'", csp)
        self.assertNotIn("unsafe-inline", csp)

    def test_no_real_vehicle_controls(self):
        """網頁版不提供真機解鎖、起飛、參數寫入、Web Serial 連線"""
        self.client.force_login(make_teacher())
        body = self.client.get(reverse("gcs_portal:planner")).content.decode()
        # 頁面文字會提醒「解鎖請用離線版」，所以只檢查實際的控制元件與真機 API
        for word in ("gcsConnect", "gcsArm", "data-cmd=\"arm", "requestPort", "navigator.serial", "mavlink/"):
            self.assertNotIn(word, body)

    def test_home_links_to_planner_and_tablet(self):
        self.client.force_login(make_teacher())
        body = self.client.get(reverse("gcs_portal:home")).content.decode()
        self.assertIn(reverse("gcs_portal:planner"), body)
        self.assertIn(reverse("gcs_portal:tablet_compat"), body)


@override_settings(FDE_GCS_ENABLED=False)
class PlannerDisabledTests(TestCase):
    def test_hidden_when_flag_off(self):
        self.client.force_login(make_teacher())
        self.assertEqual(self.client.get(reverse("gcs_portal:planner")).status_code, 404)


@override_settings(FDE_GCS_ENABLED=True, FDE_GCS_GATEWAY_SECRET="x" * 32, FDE_GCS_GATEWAY_URL="ws://127.0.0.1:8261")
class PlannerSitlTests(TestCase):
    """P3：有 SITL 金鑰時，教師頁面才開放 Gateway 連線（CSP）與送到 SITL 按鈕"""

    def test_teacher_gets_gateway_in_csp(self):
        self.client.force_login(make_teacher())
        r = self.client.get(reverse("gcs_portal:planner"))
        self.assertIn("connect-src 'self' ws://127.0.0.1:8261", r["Content-Security-Policy"])
        self.assertContains(r, 'data-sitl="1"')

    def test_student_role_gets_no_gateway(self):
        from django.test import RequestFactory  # noqa: F401（只確認匯入，學員權限由 evaluate_access 決定）
        user = get_user_model().objects.create_user(username="planner-s@example.com", password="A-strong-passphrase-984!")
        user.is_staff = False
        # 非教師沒有加入期別會被擋（403），不會拿到 Gateway 連線
        self.client.force_login(user)
        r = self.client.get(reverse("gcs_portal:planner"))
        self.assertNotIn("8261", r.get("Content-Security-Policy", ""))
