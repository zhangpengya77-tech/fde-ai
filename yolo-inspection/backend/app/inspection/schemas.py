"""巡檢專案 API 的資料格式（FDE-AI，2026-11-27）。"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class TemplateClassResponse(BaseModel):
    name: str
    english: str
    color: str


class InspectionTemplateResponse(BaseModel):
    key: str
    title: str
    subtitle: str
    description: str
    classes: list[TemplateClassResponse]
    tips: list[str]


class InspectionSettings(BaseModel):
    """檢測參數（對應影片中的「設置」頁：預設門檻、是否顯示標籤與置信度）。"""

    confidence: float = Field(default=0.45, ge=0.01, le=1)
    iou: float = Field(default=0.5, ge=0.01, le=1)
    show_labels: bool = True
    show_confidence: bool = True


class InspectionProjectCreate(BaseModel):
    template: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=200)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("project name cannot be blank")
        return cleaned


class InspectionProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    default_model_id: str | None = None
    clear_default_model: bool = False
    settings: InspectionSettings | None = None


class InspectionProjectResponse(BaseModel):
    id: str
    template: str
    name: str
    dataset_id: str
    dataset_exists: bool
    default_model_id: str | None
    settings: InspectionSettings
    created_at: datetime


class InspectionDetection(BaseModel):
    class_index: int
    class_name: str
    confidence: float
    x: float
    y: float
    width: float
    height: float


class InspectionDetectResult(BaseModel):
    record_id: str
    model_id: str
    file_name: str
    detections: list[InspectionDetection]
    inference_time_ms: float
    created_at: datetime


class InspectionDetectError(BaseModel):
    file_name: str
    message: str


class InspectionBatchResponse(BaseModel):
    results: list[InspectionDetectResult]
    errors: list[InspectionDetectError]


class InspectionRecordResponse(BaseModel):
    record_id: str
    model_id: str
    model_name: str
    file_name: str
    detections: list[InspectionDetection]
    inference_time_ms: float
    created_at: datetime
