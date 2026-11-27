"""巡檢專案服務（FDE-AI，2026-11-27）。

一個「巡檢專案」＝ 一個範本（電力／風電）＋ 一個 detect 資料集 ＋ 預設模型 ＋ 檢測參數。
- 建立專案：依範本自動建立資料集與類別 → 學員上傳照片、標註 → 用既有訓練頁訓練 → 得到專屬模型。
- 檢測（單張／批量）：重用既有的受管 PT 快速測試（ModelService.run_test_inference），結果同樣存成測試記錄，
  所以「檢測記錄」就是這個專案所有模型的測試記錄。
- 專案設定只存在 data/inspection/projects.json（經 Storage 邊界讀寫），不改資料庫 schema。
功能與排版參照使用者的電力巡檢、風電巡檢教學影片（只參照流程與欄位，程式由 FDE 自行撰寫）。
"""

from __future__ import annotations

import json
import threading
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.core.ids import new_id
from app.core.models import ClassLabel, Dataset, ModelTestRecord, ModelVersion
from app.core.schemas import ClassLabelCreate, DatasetCreate
from app.core.storage import Storage
from app.core.time import utc_now
from app.dataset import service as dataset_service
from app.inspection.schemas import (
    InspectionBatchResponse,
    InspectionDetectError,
    InspectionDetectResult,
    InspectionDetection,
    InspectionProjectCreate,
    InspectionProjectResponse,
    InspectionProjectUpdate,
    InspectionRecordResponse,
    InspectionSettings,
    InspectionTemplateResponse,
    TemplateClassResponse,
)
from app.inspection.templates import TEMPLATES
from app.models.service import ModelService

# 同一個行程內避免兩個請求同時改設定檔
_LOCK = threading.Lock()
MAX_BATCH_FILES = 50


def _detections(result: dict) -> list[InspectionDetection]:
    return [
        InspectionDetection(
            class_index=int(item.get("class_index", 0)),
            class_name=str(item.get("class_name", "")),
            confidence=float(item.get("confidence", 0)),
            x=float(item.get("x", 0)),
            y=float(item.get("y", 0)),
            width=float(item.get("width", 0)),
            height=float(item.get("height", 0)),
        )
        for item in result.get("detections", [])
    ]


class InspectionService:
    def __init__(self, storage: Storage) -> None:
        self.storage = storage
        self.path = storage.inspection_projects_path()

    # ---------------- 設定檔 ----------------
    def _load(self) -> list[dict]:
        if not self.path.is_file():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return data.get("projects", []) if isinstance(data, dict) else []

    def _save(self, projects: list[dict]) -> None:
        temporary = self.path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps({"projects": projects}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    def _find(self, projects: list[dict], project_id: str) -> dict:
        for item in projects:
            if item.get("id") == project_id:
                return item
        raise NotFoundError("inspection_project_not_found", "Inspection project was not found.")

    def _response(self, session: Session, item: dict) -> InspectionProjectResponse:
        return InspectionProjectResponse(
            id=item["id"],
            template=item["template"],
            name=item["name"],
            dataset_id=item["dataset_id"],
            dataset_exists=session.get(Dataset, item["dataset_id"]) is not None,
            default_model_id=item.get("default_model_id"),
            settings=InspectionSettings.model_validate(item.get("settings") or {}),
            created_at=datetime.fromisoformat(item["created_at"]),
        )

    # ---------------- 範本與專案 ----------------
    def list_templates(self) -> list[InspectionTemplateResponse]:
        return [
            InspectionTemplateResponse(
                key=template.key,
                title=template.title,
                subtitle=template.subtitle,
                description=template.description,
                classes=[TemplateClassResponse(name=item.name, english=item.english, color=item.color) for item in template.classes],
                tips=list(template.tips),
            )
            for template in TEMPLATES.values()
        ]

    def list_projects(self, session: Session) -> list[InspectionProjectResponse]:
        with _LOCK:
            projects = self._load()
        return [self._response(session, item) for item in projects]

    def get_project(self, session: Session, project_id: str) -> InspectionProjectResponse:
        with _LOCK:
            item = self._find(self._load(), project_id)
        return self._response(session, item)

    def create_project(self, session: Session, payload: InspectionProjectCreate) -> InspectionProjectResponse:
        template = TEMPLATES.get(payload.template)
        if template is None:
            raise ValidationError("inspection_template_unknown", f"Unknown inspection template: {payload.template}")
        # 依範本建立 detect 資料集與類別（類別順序＝範本順序，之後可在資料集中自行增刪）
        dataset = dataset_service.create_dataset(
            session,
            DatasetCreate(name=payload.name, description=f"{template.title}專案：{template.subtitle}", task_type="detect"),
        )
        for item in template.classes:
            dataset_service.create_class(session, dataset.id, ClassLabelCreate(name=item.name, color=item.color))
        record = {
            "id": new_id("insp"),
            "template": template.key,
            "name": payload.name,
            "dataset_id": dataset.id,
            "default_model_id": None,
            "settings": InspectionSettings().model_dump(),
            "created_at": utc_now().isoformat(),
        }
        with _LOCK:
            projects = self._load()
            projects.append(record)
            self._save(projects)
        return self._response(session, record)

    def update_project(self, session: Session, project_id: str, payload: InspectionProjectUpdate) -> InspectionProjectResponse:
        with _LOCK:
            projects = self._load()
            item = self._find(projects, project_id)
            if payload.name is not None:
                item["name"] = payload.name.strip()
            if payload.clear_default_model:
                item["default_model_id"] = None
            elif payload.default_model_id is not None:
                model = session.get(ModelVersion, payload.default_model_id)
                if model is None or model.dataset_id != item["dataset_id"]:
                    raise ValidationError("inspection_model_mismatch", "The default model must be trained on this project's dataset.")
                item["default_model_id"] = model.id
            if payload.settings is not None:
                item["settings"] = payload.settings.model_dump()
            self._save(projects)
        return self._response(session, item)

    def delete_project(self, project_id: str) -> None:
        """只移除專案設定，不刪資料集與模型（避免學員誤刪標註成果）。"""
        with _LOCK:
            projects = self._load()
            self._find(projects, project_id)
            self._save([item for item in projects if item.get("id") != project_id])

    # ---------------- 檢測 ----------------
    def _project_model(self, session: Session, project: InspectionProjectResponse, model_id: str | None) -> ModelVersion:
        chosen = model_id or project.default_model_id
        if not chosen:
            raise ValidationError("inspection_model_required", "Train a model for this project (or choose one) before detecting.")
        model = session.get(ModelVersion, chosen)
        if model is None or model.dataset_id != project.dataset_id:
            raise ValidationError("inspection_model_mismatch", "The model must be trained on this project's dataset.")
        return model

    def detect_batch(
        self,
        session: Session,
        project_id: str,
        model_id: str | None,
        files: list[tuple[str, bytes]],
        confidence: float | None,
        iou: float | None,
    ) -> InspectionBatchResponse:
        if not files:
            raise ValidationError("inspection_no_files", "Choose at least one image.")
        if len(files) > MAX_BATCH_FILES:
            raise ValidationError("inspection_too_many_files", f"At most {MAX_BATCH_FILES} images per batch.")
        project = self.get_project(session, project_id)
        model = self._project_model(session, project, model_id)
        conf = confidence if confidence is not None else project.settings.confidence
        iou_value = iou if iou is not None else project.settings.iou
        models = ModelService(self.storage)
        results: list[InspectionDetectResult] = []
        errors: list[InspectionDetectError] = []
        for file_name, content in files:
            try:
                result = models.run_test_inference(session, model.id, content, conf, iou_value)
                record = models.save_test_record(session, model.id, file_name, content, result)
            except Exception as exc:  # 單張失敗不影響整批：記下原因繼續下一張
                errors.append(InspectionDetectError(file_name=file_name, message=str(exc) or exc.__class__.__name__))
                continue
            results.append(
                InspectionDetectResult(
                    record_id=record.id,
                    model_id=model.id,
                    file_name=record.file_name,
                    detections=_detections(result),
                    inference_time_ms=float(result.get("inference_time_ms", 0)),
                    created_at=record.created_at,
                )
            )
        return InspectionBatchResponse(results=results, errors=errors)

    # ---------------- 檢測記錄 ----------------
    def list_records(self, session: Session, project_id: str, limit: int = 200) -> list[InspectionRecordResponse]:
        project = self.get_project(session, project_id)
        rows = session.execute(
            select(ModelTestRecord, ModelVersion)
            .join(ModelVersion, ModelVersion.id == ModelTestRecord.model_id)
            .where(ModelVersion.dataset_id == project.dataset_id)
            .order_by(ModelTestRecord.created_at.desc())
            .limit(limit)
        ).all()
        return [
            InspectionRecordResponse(
                record_id=record.id,
                model_id=model.id,
                model_name=f"{model.name} {model.version}".strip(),
                file_name=record.file_name,
                detections=_detections(record.result_json or {}),
                inference_time_ms=float((record.result_json or {}).get("inference_time_ms", 0)),
                created_at=record.created_at,
            )
            for record, model in rows
        ]

    def record_image(self, session: Session, project_id: str, record_id: str) -> tuple[bytes, str]:
        project = self.get_project(session, project_id)
        record = session.get(ModelTestRecord, record_id)
        if record is None:
            raise NotFoundError("inspection_record_not_found", "Detection record was not found.")
        model = session.get(ModelVersion, record.model_id)
        if model is None or model.dataset_id != project.dataset_id:
            raise NotFoundError("inspection_record_not_found", "Detection record was not found.")
        return self.storage.read_model_test_image(record.image_path), record.file_name

    def class_names(self, session: Session, project_id: str) -> list[str]:
        project = self.get_project(session, project_id)
        return [item.name for item in session.scalars(select(ClassLabel).where(ClassLabel.dataset_id == project.dataset_id).order_by(ClassLabel.class_index))]
