# FDE-GCS 航線規劃任務 API（P4）測試：學員只看自己的、教師只看被指派班級、評分、複製、格式檢查、不存多餘欄位
import json

from django.test import TestCase, override_settings

from learning.models import Cohort
from learning.tests.helpers import create_student_account, enroll_student

from .missions_api import MAX_MISSIONS_PER_USER, clean_mission
from .models import PlannedMission
from .test_results_api import OPEN, OTHER, teacher

URL = "/gcs/api/missions/"


def mission_json(title="測試任務", extra=None, items=None):
    """產生與 planner/mission.js 相同結構的任務備份 JSON"""
    m = {
        "format": "fde-gcs-mission", "version": 1, "title": title,
        "home": {"lat": 24.1, "lon": 120.6, "amsl": 80, "amslVerified": True},
        "hoverSpeed": 5,
        "items": items if items is not None else [
            {"id": "a", "kind": "takeoff", "lat": 24.1, "lon": 120.6, "alt": 10},
            {"id": "b", "kind": "waypoint", "lat": 24.101, "lon": 120.601, "alt": 30},
            {"id": "c", "kind": "rtl", "lat": 0, "lon": 0, "alt": 0},
        ],
        "geoFence": {"circles": [], "polygons": []}, "rallyPoints": [], "formation": None, "unsupported": [],
    }
    m.update(extra or {})
    return json.dumps(m, ensure_ascii=False)


class CleanMissionTests(TestCase):
    def test_accepts_planner_backup(self):
        data, error = clean_mission(mission_json())
        self.assertEqual(error, "")
        self.assertEqual(len(data["items"]), 3)
        self.assertTrue(data["home"]["amslVerified"])

    def test_drops_unknown_fields(self):
        """白名單以外的欄位（例如有人夾帶姓名、Email）一律丟掉"""
        raw = json.loads(mission_json())
        raw["studentName"] = "王小明"
        raw["home"]["email"] = "x@example.com"
        raw["items"][1]["note"] = "電話 0912"
        data, error = clean_mission(json.dumps(raw))
        self.assertEqual(error, "")
        text = json.dumps(data, ensure_ascii=False)
        for word in ("王小明", "x@example.com", "0912"):
            self.assertNotIn(word, text)

    def test_rejects_bad_content(self):
        bad = [
            "", "not json", "[]", json.dumps({"format": "other"}),
            mission_json(extra={"home": {"lat": 999, "lon": 0}}),
            mission_json(items=[{"kind": "explode"}]),
            mission_json(items=[{"kind": "waypoint", "lat": float("nan"), "lon": 0}]).replace("NaN", "NaN"),
            mission_json(items=[{"kind": "waypoint", "lat": 24, "lon": 500}]),
            mission_json(items=[{"kind": "waypoint", "lat": 24, "lon": 120}] * 301),
            "x" * (100 * 1024 + 1),
        ]
        for raw in bad:
            self.assertIsNone(clean_mission(raw)[0], raw[:40])


@override_settings(FDE_GCS_ENABLED=True, FDE_GCS_COHORTS=frozenset({OPEN}))
class MissionsApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.open = Cohort.objects.create(cohort_id=OPEN, name="開放班")
        cls.other = Cohort.objects.create(cohort_id=OTHER, name="其他班")
        cls.student = create_student_account(email="m1@example.com")
        enroll_student(cls.student, cls.open)
        cls.student2 = create_student_account(email="m2@example.com")
        enroll_student(cls.student2, cls.open)
        cls.teacher = teacher("mt1@example.com", [cls.open])
        cls.other_teacher = teacher("mt2@example.com", [cls.other])

    def send(self, method, url, data=None):
        body = json.dumps(data) if data is not None else ""
        return getattr(self.client, method)(url, body, content_type="application/json")

    def create(self, user, title="測試任務"):
        self.client.force_login(user)
        r = self.send("post", URL, {"content": mission_json(title)})
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()["mission"]["id"]

    def test_anonymous_blocked(self):
        self.assertEqual(self.client.get(URL).status_code, 401)

    def test_student_saves_and_loads_own_mission(self):
        pk = self.create(self.student.user)
        item = PlannedMission.objects.get(pk=pk)
        self.assertEqual(item.cohort_id, OPEN)
        self.assertEqual(item.item_count, 3)
        detail = self.client.get(f"{URL}{pk}/").json()["mission"]
        self.assertEqual(json.loads(detail["content"])["title"], "測試任務")
        self.assertTrue(detail["is_mine"])
        # 只顯示公開代號，不顯示 Email
        self.assertNotIn("m1@example.com", json.dumps(detail))

    def test_student_cannot_see_others(self):
        pk = self.create(self.student.user)
        self.client.force_login(self.student2.user)
        self.assertEqual(self.client.get(f"{URL}{pk}/").status_code, 404)
        self.assertEqual(self.client.get(URL).json()["missions"], [])
        self.assertEqual(self.send("delete", f"{URL}{pk}/").status_code, 404)

    def test_teacher_sees_assigned_cohort_only(self):
        pk = self.create(self.student.user)
        self.client.force_login(self.teacher)
        ids = [m["id"] for m in self.client.get(URL).json()["missions"]]
        self.assertIn(pk, ids)
        self.client.force_login(self.other_teacher)
        self.assertEqual(self.client.get(f"{URL}{pk}/").status_code, 404)

    def test_teacher_cannot_edit_student_original(self):
        pk = self.create(self.student.user)
        self.client.force_login(self.teacher)
        self.assertEqual(self.send("put", f"{URL}{pk}/", {"content": mission_json("改掉")}).status_code, 403)
        self.assertEqual(self.send("delete", f"{URL}{pk}/").status_code, 403)
        self.assertTrue(PlannedMission.objects.filter(pk=pk, title="測試任務").exists())

    def test_teacher_review_and_edit_clears_review(self):
        pk = self.create(self.student.user)
        self.client.force_login(self.student.user)
        self.assertEqual(self.send("post", f"{URL}{pk}/review/", {"result": "PASS"}).status_code, 403)
        self.client.force_login(self.teacher)
        r = self.send("post", f"{URL}{pk}/review/", {"result": "PASS", "note": "高度合理"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["mission"]["review_status"], "PASS")
        # 學員修改內容後，評分要清掉重評
        self.client.force_login(self.student.user)
        self.assertEqual(self.send("put", f"{URL}{pk}/", {"content": mission_json("第二版")}).status_code, 200)
        self.assertEqual(PlannedMission.objects.get(pk=pk).review_status, "")

    def test_teacher_copies_to_own_list(self):
        pk = self.create(self.student.user)
        self.client.force_login(self.teacher)
        r = self.send("post", f"{URL}{pk}/copy/", {})
        self.assertEqual(r.status_code, 201)
        copy = PlannedMission.objects.get(pk=r.json()["mission"]["id"])
        self.assertEqual(copy.requester, self.teacher)
        self.assertEqual(copy.copied_from_id, pk)
        self.assertIsNone(copy.cohort_id)
        self.assertTrue(copy.title.startswith("複製－"))
        # 學員看不到教師的複本
        self.client.force_login(self.student.user)
        self.assertEqual(len(self.client.get(URL).json()["missions"]), 1)

    def test_bad_content_rejected(self):
        self.client.force_login(self.student.user)
        r = self.send("post", URL, {"content": json.dumps({"format": "x"})})
        self.assertEqual(r.status_code, 400)
        self.assertFalse(PlannedMission.objects.exists())

    def test_quota(self):
        self.client.force_login(self.student.user)
        PlannedMission.objects.bulk_create([
            PlannedMission(requester=self.student.user, title="t", content="{}", item_count=0, sha256="0")
            for _ in range(MAX_MISSIONS_PER_USER)
        ])
        self.assertEqual(self.send("post", URL, {"content": mission_json()}).status_code, 409)

    def test_csrf_required(self):
        from django.test import Client
        c = Client(enforce_csrf_checks=True)
        c.force_login(self.student.user)
        self.assertEqual(c.post(URL, json.dumps({"content": mission_json()}), content_type="application/json").status_code, 403)


@override_settings(FDE_GCS_ENABLED=False)
class MissionsDisabledTests(TestCase):
    def test_hidden_when_flag_off(self):
        self.client.force_login(teacher("mt9@example.com"))
        self.assertEqual(self.client.get(URL).status_code, 404)
