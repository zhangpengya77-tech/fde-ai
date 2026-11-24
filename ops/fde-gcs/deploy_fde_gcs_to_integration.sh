#!/usr/bin/env bash
# FDE-GCS 上線正式站（2026-11-24，使用者同意「整個 FDE-GCS 上線」）
# 步驟：備份（Git 標籤、正式資料庫、stack.env）→ 快轉合併 → 收集靜態檔 → 只遷移 gcs_portal → 開啟功能開關
# 之後還要由使用者以系統管理員執行 restart_live_clean.ps1（讓 Live 服務載入 /gcs/ 轉送）。
# 回退：見檔尾 ROLLBACK。
set -euo pipefail
INTEG=D:/FDE-AI-UAS-v2.0-integration
RT=D:/FDE-AI-Runtime/v2-integration
V="D:/FDE-AI-UAS-v2.0/.test-temp/django-venv/Scripts/python.exe"
TS=$(date +%Y%m%d_%H%M%S)
TAG=${TAG:-backup/pre-fde-gcs-20261124}   # 第二次以後部署請指定新標籤，例如 TAG=backup/pre-fde-gcs-p4-20261124
TARGET=deploy/fde-gcs-20261124

cd "$INTEG"
test -z "$(git status --porcelain)" || { echo "正式站工作樹有未提交改動，停止"; exit 1; }
git tag "$TAG"
cp "$RT/db/integration.sqlite3" "$RT/db/integration.before-fde-gcs-$TS.sqlite3"
cp "$RT/stack.env" "$RT/stack.env.before-fde-gcs-$TS"
git merge --ff-only "$TARGET"

cd "$INTEG/student_portal"
( source "$RT/stack.env" >/dev/null 2>&1
  "$V" manage.py collectstatic --noinput -v 0
  "$V" manage.py migrate gcs_portal --noinput )

# 功能開關：寫入 stack.env 後，run_service.py 會自動重新載入 Django／閘道／入口
grep -q '^export FDE_GCS_ENABLED=' "$RT/stack.env" || printf '\n# 2026-11-24：FDE-GCS 地面站上線（關閉：改成 0）\nexport FDE_GCS_ENABLED=1\n' >> "$RT/stack.env"
echo "DEPLOY-OK $TS"

# ROLLBACK（需要時手動執行）：
#   sed -i 's/^export FDE_GCS_ENABLED=1/export FDE_GCS_ENABLED=0/' D:/FDE-AI-Runtime/v2-integration/stack.env   # 只關功能，最快
#   git -C D:/FDE-AI-UAS-v2.0-integration reset --keep backup/pre-fde-gcs-20261124                            # 程式退回
#   再以系統管理員執行 restart_live_clean.ps1；gcs_portal 新增的 3 張表不影響其他功能，可保留
