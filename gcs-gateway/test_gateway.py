"""Gateway 單元測試：票證驗證、隊形偏移（不需要 SITL）。執行：python -m unittest gcs-gateway/test_gateway.py"""
import base64
import hashlib
import hmac
import json
import time
import unittest

import math

from fde_gcs_gateway import formation_offsets, validate_mission, verify_ticket

SECRET = b"test-secret-0123456789"


def make(claims, secret=SECRET):
    body = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    sig = base64.urlsafe_b64encode(hmac.new(secret, body.encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{body}.{sig}"


def claims(**kw):
    now = time.time()
    c = {"v": 1, "inst": "sitl-fleet", "scope": "read", "sub": 7, "iat": now, "exp": now + 600, "jti": "abc"}
    c.update(kw)
    return c


class TicketTests(unittest.TestCase):
    def test_valid_read_and_control(self):
        self.assertEqual(verify_ticket(make(claims()), SECRET, set(), 0)["scope"], "read")
        self.assertEqual(verify_ticket(make(claims(scope="control")), SECRET, set(), 0)["scope"], "control")

    def test_rejects_bad_signature_expired_revoked_and_scope(self):
        self.assertIsNone(verify_ticket(make(claims(), b"other-secret-000000"), SECRET, set(), 0))
        self.assertIsNone(verify_ticket(make(claims(exp=time.time() - 1)), SECRET, set(), 0))
        self.assertIsNone(verify_ticket(make(claims()), SECRET, {"abc"}, 0))
        self.assertIsNone(verify_ticket(make(claims(scope="admin")), SECRET, set(), 0))
        self.assertIsNone(verify_ticket(make(claims(inst="real")), SECRET, set(), 0))
        self.assertIsNone(verify_ticket("garbage", SECRET, set(), 0))

    def test_revoke_all_only_affects_older_control_tickets(self):
        t = time.time()
        self.assertIsNone(verify_ticket(make(claims(scope="control", iat=t - 10)), SECRET, set(), t))
        self.assertIsNotNone(verify_ticket(make(claims(scope="read", iat=t - 10)), SECRET, set(), t))
        self.assertIsNotNone(verify_ticket(make(claims(scope="control", iat=t + 1)), SECRET, set(), t))


class FormationTests(unittest.TestCase):
    def test_shapes(self):
        line = formation_offsets("line", 3, 3, 0)
        self.assertAlmostEqual(line[2][0], 6)
        tri = formation_offsets("triangle", 3, 3, 0)
        self.assertAlmostEqual(tri[1][0], -3)
        self.assertAlmostEqual(tri[2][1], -3)
        col = formation_offsets("column", 2, 5, 90)
        self.assertAlmostEqual(col[1][0], -5)


HOME = (24.5873, 120.817)


def wp(lat=24.5878, lon=120.8175, alt=30, frame=3, cmd=16):
    return {"command": cmd, "frame": frame, "params": [0, 0, 0, None, lat, lon, alt]}


class MissionValidateTests(unittest.TestCase):
    """P3：SITL 任務預演的任務項檢查（白名單指令、相對高度、120 m、距離上限）"""

    def test_accepts_planner_items_and_adds_home(self):
        items = validate_mission([wp(cmd=22, alt=10), wp(), {"command": 20, "frame": 3, "params": [0] * 7}], HOME)
        self.assertEqual(len(items), 4)
        self.assertEqual(items[0][1], 16)             # 第 0 項 Home
        self.assertEqual(items[1][1], 22)
        self.assertTrue(math.isnan(items[2][5]))       # p4 null → NaN
        self.assertEqual(items[2][8], 30)

    def test_rejects_unsafe_or_bad_items(self):
        bad = [
            [], "x", [wp()] * 301,
            [wp(alt=121)],                              # 超過 120 m
            [wp(frame=0)], [wp(frame=10)],              # 絕對／地形高度
            [wp(frame=6)],                              # 不支援的座標系
            [wp(cmd=400)],                              # 解鎖指令不在白名單
            [wp(cmd=176)],                              # 改模式不在白名單
            [wp(lat=24.62)],                            # 離 Home 超過 2 km
            [{"command": 16, "frame": 3, "params": [0, 0, 0, 0, float("nan"), 120.8, 20]}],
            [{"command": 16, "frame": 3, "params": [0, 0, 0]}],
            [{"command": 16, "frame": 3, "params": [True, 0, 0, 0, 24.5, 120.8, 20]}],
        ]
        for raw in bad:
            with self.assertRaises(ValueError, msg=str(raw)[:60]):
                validate_mission(raw, HOME)


if __name__ == "__main__":
    unittest.main()
