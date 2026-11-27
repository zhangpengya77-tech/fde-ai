"""巡檢專案 API（FDE-AI，2026-11-27）。路由只做 HTTP 轉接，邏輯在 InspectionService。"""

from __future__ import annotations

import mimetypes

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile
from sqlalchemy.orm import Session

from app.api.dependencies import get_session, get_settings, get_storage
from app.core.config import Settings
from app.core.errors import ValidationError
from app.core.storage import Storage
from app.inspection.schemas import (
    InspectionBatchResponse,
    InspectionProjectCreate,
    InspectionProjectResponse,
    InspectionProjectUpdate,
    InspectionRecordResponse,
    InspectionTemplateResponse,
)
from app.inspection.service import InspectionService

router = APIRouter(prefix="/inspection", tags=["inspection"])


@router.get("/templates", response_model=list[InspectionTemplateResponse])
def list_templates(storage: Storage = Depends(get_storage)) -> list[InspectionTemplateResponse]:
    return InspectionService(storage).list_templates()


@router.get("/projects", response_model=list[InspectionProjectResponse])
def list_projects(session: Session = Depends(get_session), storage: Storage = Depends(get_storage)) -> list[InspectionProjectResponse]:
    return InspectionService(storage).list_projects(session)


@router.post("/projects", response_model=InspectionProjectResponse, status_code=201)
def create_project(payload: InspectionProjectCreate, session: Session = Depends(get_session), storage: Storage = Depends(get_storage)) -> InspectionProjectResponse:
    return InspectionService(storage).create_project(session, payload)


@router.patch("/projects/{project_id}", response_model=InspectionProjectResponse)
def update_project(project_id: str, payload: InspectionProjectUpdate, session: Session = Depends(get_session), storage: Storage = Depends(get_storage)) -> InspectionProjectResponse:
    return InspectionService(storage).update_project(session, project_id, payload)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, storage: Storage = Depends(get_storage)) -> Response:
    InspectionService(storage).delete_project(project_id)
    return Response(status_code=204)


@router.post("/projects/{project_id}/detect", response_model=InspectionBatchResponse)
async def detect(
    project_id: str,
    files: list[UploadFile] = File(...),
    model_id: str | None = Query(default=None),
    confidence: float | None = Query(default=None, ge=0.01, le=1),
    iou: float | None = Query(default=None, ge=0.01, le=1),
    session: Session = Depends(get_session),
    storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_settings),
) -> InspectionBatchResponse:
    payload: list[tuple[str, bytes]] = []
    for upload in files:
        content = await upload.read(settings.max_upload_bytes + 1)
        if len(content) > settings.max_upload_bytes:
            raise ValidationError("upload_too_large", f"{upload.filename} exceeds the {settings.max_upload_bytes // (1024 * 1024)} MB limit.")
        payload.append((upload.filename or "image.jpg", content))
    return InspectionService(storage).detect_batch(session, project_id, model_id, payload, confidence, iou)


@router.get("/projects/{project_id}/records", response_model=list[InspectionRecordResponse])
def list_records(project_id: str, limit: int = Query(default=200, ge=1, le=1000), session: Session = Depends(get_session), storage: Storage = Depends(get_storage)) -> list[InspectionRecordResponse]:
    return InspectionService(storage).list_records(session, project_id, limit)


@router.get("/projects/{project_id}/records/{record_id}/image")
def record_image(project_id: str, record_id: str, session: Session = Depends(get_session), storage: Storage = Depends(get_storage)) -> Response:
    content, file_name = InspectionService(storage).record_image(session, project_id, record_id)
    media_type = mimetypes.guess_type(file_name)[0] or "image/jpeg"
    return Response(content=content, media_type=media_type)
