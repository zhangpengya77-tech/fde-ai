// @vitest-environment jsdom
// FDE-AI 2026-11-27：巡檢專案頁測試（範本顯示、建立專案、沒有模型時引導到「資料與訓練」）

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Dataset, InspectionProject, InspectionTemplate } from "../types";

const templates: InspectionTemplate[] = [
  { key: "power", title: "電力巡檢", subtitle: "輸電線路部件檢測", description: "電力", classes: [{ name: "防振錘", english: "stockbridge damper", color: "#e8590c" }], tips: ["多拍近景"] },
  { key: "wind", title: "風電巡檢", subtitle: "風力渦輪機與葉片檢測", description: "風電", classes: [{ name: "風力渦輪機", english: "wind turbine", color: "#1971c2" }], tips: [] },
];
const project: InspectionProject = { id: "insp-1", template: "power", name: "電力一號", dataset_id: "ds-1", dataset_exists: true, default_model_id: null, settings: { confidence: 0.45, iou: 0.5, show_labels: true, show_confidence: true }, created_at: "2026-11-27T00:00:00Z" };
const dataset: Dataset = { id: "ds-1", name: "電力一號", description: null, task_type: "detect", image_count: 3, annotated_image_count: 1, class_count: 18, created_at: "", updated_at: "" };

const mocks = vi.hoisted(() => ({
  inspectionTemplates: vi.fn(),
  inspectionProjects: vi.fn(),
  createInspectionProject: vi.fn(),
  listModels: vi.fn(),
}));
vi.mock("../api/client", () => ({ api: mocks, apiUrl: (path: string) => path }));

import { InspectionView } from "./InspectionView";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.inspectionTemplates.mockResolvedValue(templates);
  mocks.inspectionProjects.mockResolvedValue([project]);
  mocks.createInspectionProject.mockResolvedValue({ ...project, id: "insp-2", template: "wind", name: "風電一號" });
  mocks.listModels.mockResolvedValue({ items: [], total: 0 });
});
afterEach(() => { act(() => root?.unmount()); container?.remove(); vi.clearAllMocks(); });

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const props = { datasets: [dataset], onRefreshDatasets: vi.fn(async () => undefined), onOpenDataset: vi.fn(), onContinueAnnotation: vi.fn(), onOpenTraining: vi.fn(), onOpenModels: vi.fn() };

describe("InspectionView", () => {
  it("shows both templates and existing projects", async () => {
    act(() => root!.render(<InspectionView {...props} />));
    await flush();
    expect(container!.textContent).toContain("電力巡檢");
    expect(container!.textContent).toContain("風電巡檢");
    expect(container!.textContent).toContain("電力一號");
    expect(container!.textContent).toContain("已標註 1");
  });

  it("guides to data and training when the project has no model yet", async () => {
    act(() => root!.render(<InspectionView {...props} />));
    await flush();
    const open = Array.from(container!.querySelectorAll("button")).find((button) => button.textContent === "開啟專案")!;
    act(() => open.click());
    await flush();
    expect(container!.textContent).toContain("還沒有專屬模型");
    const go = Array.from(container!.querySelectorAll("button")).find((button) => button.textContent?.includes("前往「資料與訓練」"))!;
    act(() => go.click());
    expect(container!.textContent).toContain("① 上傳巡檢照片");
    const annotate = Array.from(container!.querySelectorAll("button")).find((button) => button.textContent === "繼續標註")!;
    act(() => annotate.click());
    expect(props.onContinueAnnotation).toHaveBeenCalledWith(dataset);
  });
});
