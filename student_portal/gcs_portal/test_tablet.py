# FDE-GCS 平板版測試（P0 相容性測試頁）
from django.test import TestCase, override_settings
from django.urls import reverse


@override_settings(FDE_GCS_ENABLED=True)
class TabletCompatPageTests(TestCase):
    def test_compat_page_needs_no_login(self):
        """相容性頁不讀學員資料，平板未登入也能直接開啟"""
        r = self.client.get(reverse("gcs_portal:tablet_compat"))
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "FDE-GCS 平板相容性測試")
        self.assertContains(r, "gcs_portal/tablet/compat.js")

    def test_compat_page_security_headers(self):
        r = self.client.get(reverse("gcs_portal:tablet_compat"))
        csp = r["Content-Security-Policy"]
        self.assertIn("default-src 'none'", csp)
        self.assertIn("script-src 'self'", csp)
        self.assertEqual(r["X-Frame-Options"], "DENY")
        self.assertIn("no-store", r["Cache-Control"])

    def test_compat_page_has_no_inline_script(self):
        """CSP 不允許行內腳本，頁面也不能有"""
        body = self.client.get(reverse("gcs_portal:tablet_compat")).content.decode()
        self.assertNotRegex(body, r"<script(?![^>]*\bsrc=)[^>]*>")

    def test_post_not_allowed(self):
        self.assertEqual(self.client.post(reverse("gcs_portal:tablet_compat")).status_code, 405)


@override_settings(FDE_GCS_ENABLED=False)
class TabletCompatDisabledTests(TestCase):
    def test_hidden_when_feature_flag_off(self):
        self.assertEqual(self.client.get(reverse("gcs_portal:tablet_compat")).status_code, 404)
