from __future__ import annotations

import importlib.metadata
import json
import sys

import cv2
import fastapi
import onnxruntime
import pycocotools
import torch
import ultralytics
import uvicorn


def version(distribution: str) -> str:
    return importlib.metadata.version(distribution)


result = {
    "python": sys.version.split()[0],
    "torch": torch.__version__,
    "torchvision": version("torchvision"),
    "ultralytics": ultralytics.__version__,
    "fastapi": fastapi.__version__,
    "uvicorn": uvicorn.__version__,
    "opencv": cv2.__version__,
    "onnxruntime": onnxruntime.__version__,
    "pycocotools": version("pycocotools"),
    "cuda_available": bool(torch.cuda.is_available()),
    "gpu_count": int(torch.cuda.device_count()),
}

print(json.dumps(result, ensure_ascii=False))
