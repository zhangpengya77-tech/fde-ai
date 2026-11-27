"""巡檢專案（電力／風電）後端測試（FDE-AI 2026-11-27）。

不需要真的 YOLO 權重：檢測用 monkeypatch 把受管 PT 的推論換成固定結果，只驗證專案流程與資料歸屬。
"""

from __future__ import annotations

import io

from PIL import Image

from app.core.models import ModelVersion


def _png() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (64, 48), "white").save(output, format="PNG")
    return output.getvalue()


def _add_model(client, tmp_path, model_id: str, dataset_id: str) -> None:
    source = tmp_path / f"{model_id}.pt"
    source.write_bytes(b"fake")
    with client.app.state.database.session_factory() as session:
        managed = client.app.state.storage.copy_model_artifact(source, model_id, "best.pt")
        session.add(ModelVersion(id=model_id, name=model_id, version="v1", dataset_id=dataset_id, source="training_task", artifact_type="best", format="pt", task_type="detect", engine_type="ultralytics", model_path=str(managed), status="active", metrics_json={}, notes="", map50=0.8))
        session.commit()


def test_templates_list_power_and_wind(client):
    templates = {item["key"]: item for item in client.get("/api/inspection/templates").json()}
    assert set(templates) == {"power", "wind"}
    assert len(templates["power"]["classes"]) == 18
    assert templates["power"]["classes"][0]["name"] == "防振錘"
    assert templates["wind"]["classes"][0]["name"] == "風力渦輪機"


def test_create_project_builds_detect_dataset_with_template_classes(client):
    project = client.post("/api/inspection/projects", json={"template": "wind", "name": "風電一號"}).json()
    assert project["dataset_exists"] is True
    assert project["settings"]["confidence"] == 0.45
    dataset = client.get(f"/api/datasets/{project['dataset_id']}").json()
    assert dataset["task_type"] == "detect"
    classes = client.get(f"/api/datasets/{project['dataset_id']}/classes").json()
    assert [item["name"] for item in classes][:2] == ["風力渦輪機", "葉片"]
    assert len(client.get("/api/inspection/projects").json()) == 1


def test_unknown_template_rejected(client):
    assert client.post("/api/inspection/projects", json={"template": "solar", "name": "x"}).status_code == 422


def test_default_model_must_belong_to_project_dataset(client, tmp_path):
    project = client.post("/api/inspection/projects", json={"template": "power", "name": "電力一號"}).json()
    other = client.post("/api/datasets", json={"name": "other", "task_type": "detect"}).json()
    _add_model(client, tmp_path, "model-other", other["id"])
    assert client.patch(f"/api/inspection/projects/{project['id']}", json={"default_model_id": "model-other"}).status_code == 422
    _add_model(client, tmp_path, "model-own", project["dataset_id"])
    updated = client.patch(f"/api/inspection/projects/{project['id']}", json={"default_model_id": "model-own", "settings": {"confidence": 0.3, "iou": 0.6}}).json()
    assert updated["default_model_id"] == "model-own"
    assert updated["settings"]["confidence"] == 0.3


def test_detect_requires_model_then_saves_records(client, tmp_path, monkeypatch):
    project = client.post("/api/inspection/projects", json={"template": "power", "name": "電力二號"}).json()
    files = [("files", ("a.png", _png(), "image/png")), ("files", ("b.png", _png(), "image/png"))]
    assert client.post(f"/api/inspection/projects/{project['id']}/detect", files=files).status_code == 422

    _add_model(client, tmp_path, "model-power", project["dataset_id"])
    client.patch(f"/api/inspection/projects/{project['id']}", json={"default_model_id": "model-power"})
    fake = {"model_id": "model-power", "task_type": "detect", "inference_time_ms": 12.5,
            "detections": [{"class_index": 0, "class_name": "防振錘", "confidence": 0.9, "x": 1, "y": 2, "width": 10, "height": 8}]}
    monkeypatch.setattr("app.models.service.ModelService.run_test_inference", lambda *_args, **_kwargs: fake)

    batch = client.post(f"/api/inspection/projects/{project['id']}/detect?confidence=0.5", files=files).json()
    assert len(batch["results"]) == 2 and batch["errors"] == []
    assert batch["results"][0]["detections"][0]["class_name"] == "防振錘"

    records = client.get(f"/api/inspection/projects/{project['id']}/records").json()
    assert len(records) == 2 and records[0]["model_name"].startswith("model-power")
    image = client.get(f"/api/inspection/projects/{project['id']}/records/{records[0]['record_id']}/image")
    assert image.status_code == 200 and image.content[:4] == b"\x89PNG"


def test_delete_project_keeps_dataset(client):
    project = client.post("/api/inspection/projects", json={"template": "wind", "name": "暫存"}).json()
    assert client.delete(f"/api/inspection/projects/{project['id']}").status_code == 204
    assert client.get("/api/inspection/projects").json() == []
    assert client.get(f"/api/datasets/{project['dataset_id']}").status_code == 200
