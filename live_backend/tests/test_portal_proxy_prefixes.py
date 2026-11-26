"""Live 代理到 Django 的路由，都必須在 Cookie 放行清單（PORTAL_PROXY_PREFIXES）裡。

2026-11-27：/gcs/ 只在 main.py 加了路由、漏加放行清單，結果學員登入後進 /gcs/ 仍被當成未登入。
這個測試用原始碼比對，之後新增任何 django_portal_proxy 路由時漏加都會失敗。
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from app.credential_isolation import is_portal_route


class PortalProxyPrefixTests(unittest.TestCase):
    def test_every_django_proxy_route_keeps_cookies(self):
        source = (Path(__file__).resolve().parents[1] / "app" / "main.py").read_text(encoding="utf-8")
        paths = re.findall(r'Route\("([^"]+)",\s*django_portal_proxy', source)
        self.assertTrue(paths, "找不到任何 django_portal_proxy 路由，測試本身需要更新")
        missing = []
        for path in paths:
            # 路由樣板（例如 /gcs/{portal_path:path}）換成實際網址再檢查
            sample = re.sub(r"\{[^}]+\}", "x", path)
            if not is_portal_route(sample):
                missing.append(path)
        self.assertEqual(missing, [], f"這些路由沒有加進 PORTAL_PROXY_PREFIXES，登入 Cookie 會被剝掉：{missing}")

    def test_gcs_keeps_cookies(self):
        for path in ("/gcs/", "/gcs/plan/", "/gcs/api/missions/", "/gcs/compat/"):
            self.assertTrue(is_portal_route(path), path)


if __name__ == "__main__":
    unittest.main()
