from fastapi import APIRouter

from app.api.routers import datasets, models, sam, settings, system, training
from app.auto_annotation.router import dataset_router as auto_annotation_dataset_router, task_router as auto_annotation_task_router
from app.logs.router import router as logs_router
from app.inspection.router import router as inspection_router  # 巡檢專案（FDE-AI 2026-11-27）

api_router = APIRouter(prefix="/api")
api_router.include_router(system.router)
api_router.include_router(datasets.router)
api_router.include_router(datasets.file_router)
api_router.include_router(training.router)
api_router.include_router(models.router)
api_router.include_router(sam.router)
api_router.include_router(settings.router)
api_router.include_router(logs_router)
api_router.include_router(auto_annotation_dataset_router)
api_router.include_router(auto_annotation_task_router)
api_router.include_router(inspection_router)
