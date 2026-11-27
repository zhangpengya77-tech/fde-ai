// FDE-AI｜巡檢專案頁（2026-11-27）
// 電力巡檢／風電巡檢兩個專案範本：建立專案 → 上傳照片與標註 → 訓練專屬模型 → 智能檢測工作台。
// 面板與功能參照使用者的兩支教學影片（電力巡檢部件檢測網頁系統、風電渦輪機檢測系統），
// 只參照「版面、欄位與操作流程」，程式由 FDE 自行撰寫，不使用影片中系統的程式或素材。
//
// 分頁：
//   智能檢測：影像檢視（檢測結果／原始圖像、縮放、縮圖列）＋檢測配置（模型、置信度、IoU、拖曳上傳）
//            ＋識別結果（目標數、平均置信度、各類計數）＋目標列表（類別、置信度、座標）＋類別過濾＋匯出
//   批量任務：一次檢測多張，彙總每張與每類數量，可匯出 CSV
//   模型對比：專案所有模型的 Precision／Recall／mAP50／mAP50-95 長條比較，一鍵設成預設模型
//   資料與訓練：專案流程四步驟（上傳 → 標註 → 訓練 → 模型），範本類別與標註建議
//   檢測記錄：每次檢測自動保存，可回看框選結果
//   設定：預設置信度、IoU、是否顯示標籤與置信度
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { api } from "../api/client";
import type {
  Dataset,
  InspectionDetection,
  InspectionDetectResult,
  InspectionProject,
  InspectionRecord,
  InspectionSettings,
  InspectionTemplate,
  ModelVersion,
} from "../types";
import "../inspection.css";

type Tab = "detect" | "batch" | "models" | "data" | "records" | "settings";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "detect", label: "智能檢測" },
  { id: "batch", label: "批量任務" },
  { id: "models", label: "模型對比" },
  { id: "data", label: "資料與訓練" },
  { id: "records", label: "檢測記錄" },
  { id: "settings", label: "設定" },
];

// 範本沒有定義的類別（學員自己新增的）用這組顏色輪替
const FALLBACK = ["#e8590c", "#1971c2", "#2f9e44", "#9c36b5", "#f08c00", "#0c8599", "#c2255c", "#5c940d"];

interface Props {
  datasets: Dataset[];
  onRefreshDatasets: () => Promise<void>;
  onOpenDataset: (dataset: Dataset) => void;
  onContinueAnnotation: (dataset: Dataset) => void;
  onOpenTraining: (dataset: Dataset) => void;
  onOpenModels: (dataset: Dataset) => void;
}

export function InspectionView(props: Props) {
  const [templates, setTemplates] = useState<InspectionTemplate[]>([]);
  const [projects, setProjects] = useState<InspectionProject[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = async () => {
    const [nextTemplates, nextProjects] = await Promise.all([api.inspectionTemplates(), api.inspectionProjects()]);
    setTemplates(nextTemplates);
    setProjects(nextProjects);
  };
  useEffect(() => { reload().catch((reason: unknown) => setError(message(reason))); }, []);

  const active = projects.find((item) => item.id === activeId);
  const template = templates.find((item) => item.key === active?.template);

  const createProject = async (templateKey: string, name: string) => {
    setError("");
    try {
      const created = await api.createInspectionProject(templateKey, name);
      await props.onRefreshDatasets();
      await reload();
      setActiveId(created.id);
      setNotice(`已建立專案「${created.name}」，並自動建立資料集與類別。`);
    } catch (reason) { setError(message(reason)); }
  };

  const replaceProject = (next: InspectionProject) => setProjects((items) => items.map((item) => item.id === next.id ? next : item));

  return (
    <div className="insp-page">
      {error && <div className="toast error" onClick={() => setError("")}>{error}</div>}
      {notice && <div className="toast success" onClick={() => setNotice("")}>{notice}</div>}
      {active && template ? (
        <ProjectDetail
          key={active.id}
          project={active}
          template={template}
          dataset={props.datasets.find((item) => item.id === active.dataset_id)}
          onBack={() => setActiveId(undefined)}
          onProjectChange={replaceProject}
          onError={setError}
          onNotice={setNotice}
          onOpenDataset={props.onOpenDataset}
          onContinueAnnotation={props.onContinueAnnotation}
          onOpenTraining={props.onOpenTraining}
          onOpenModels={props.onOpenModels}
        />
      ) : (
        <ProjectHome
          templates={templates}
          projects={projects}
          datasets={props.datasets}
          onCreate={createProject}
          onOpen={setActiveId}
          onDelete={async (project) => {
            if (!window.confirm(`移除專案「${project.name}」？\n（只移除專案設定，資料集、標註與模型都會保留）`)) return;
            try { await api.deleteInspectionProject(project.id); await reload(); } catch (reason) { setError(message(reason)); }
          }}
        />
      )}
    </div>
  );
}

// ======================= 專案首頁：兩個範本＋已建立的專案 =======================
function ProjectHome(props: {
  templates: InspectionTemplate[];
  projects: InspectionProject[];
  datasets: Dataset[];
  onCreate: (template: string, name: string) => void;
  onOpen: (projectId: string) => void;
  onDelete: (project: InspectionProject) => void;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  return (
    <>
      <header className="insp-head">
        <div>
          <h1>巡檢專案</h1>
          <p className="muted">選一個範本建立專案：系統自動建立資料集與類別 → 上傳巡檢照片並標註 → 訓練出專屬模型 → 用智能檢測工作台檢測。</p>
        </div>
      </header>
      <section className="insp-template-grid">
        {props.templates.map((template) => (
          <article key={template.key} className={`insp-template insp-template--${template.key}`}>
            <div className="insp-template-badge">{template.key === "power" ? "⚡" : "🌀"}</div>
            <h2>{template.title}<small>{template.subtitle}</small></h2>
            <p>{template.description}</p>
            <div className="insp-chips">
              {template.classes.map((item) => <span key={item.name} className="insp-chip" style={{ borderColor: item.color, color: item.color }} title={item.english}>{item.name}</span>)}
            </div>
            <div className="insp-create">
              <input
                placeholder={`專案名稱，例如：${template.title}練習一`}
                value={names[template.key] ?? ""}
                onChange={(event) => setNames({ ...names, [template.key]: event.target.value })}
              />
              <button
                className="button primary"
                disabled={!(names[template.key] ?? "").trim()}
                onClick={() => { props.onCreate(template.key, (names[template.key] ?? "").trim()); setNames({ ...names, [template.key]: "" }); }}
              >建立{template.title}專案</button>
            </div>
          </article>
        ))}
      </section>

      <h2 className="insp-section-title">我的專案（{props.projects.length}）</h2>
      {props.projects.length === 0 ? <p className="muted">還沒有專案，先從上面的範本建立一個。</p> : (
        <section className="insp-project-grid">
          {props.projects.map((project) => {
            const dataset = props.datasets.find((item) => item.id === project.dataset_id);
            const template = props.templates.find((item) => item.key === project.template);
            return (
              <article key={project.id} className="insp-project panel">
                <span className={`insp-tag insp-tag--${project.template}`}>{template?.title ?? project.template}</span>
                <h3>{project.name}</h3>
                {dataset ? (
                  <p className="muted">圖片 {dataset.image_count}・已標註 {dataset.annotated_image_count}・類別 {dataset.class_count}</p>
                ) : <p className="insp-warn">資料集已被刪除</p>}
                <p className="muted">預設模型：{project.default_model_id ? "已設定" : "尚未設定"}</p>
                <div className="insp-row">
                  <button className="button primary" disabled={!project.dataset_exists} onClick={() => props.onOpen(project.id)}>開啟專案</button>
                  <button className="button" onClick={() => props.onDelete(project)}>移除</button>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </>
  );
}

// ======================= 專案內頁 =======================
function ProjectDetail(props: {
  project: InspectionProject;
  template: InspectionTemplate;
  dataset?: Dataset;
  onBack: () => void;
  onProjectChange: (project: InspectionProject) => void;
  onError: (text: string) => void;
  onNotice: (text: string) => void;
  onOpenDataset: (dataset: Dataset) => void;
  onContinueAnnotation: (dataset: Dataset) => void;
  onOpenTraining: (dataset: Dataset) => void;
  onOpenModels: (dataset: Dataset) => void;
}) {
  const { project, template, dataset } = props;
  const [tab, setTab] = useState<Tab>("detect");
  const [models, setModels] = useState<ModelVersion[]>([]);

  useEffect(() => {
    api.listModels(project.dataset_id, false)
      .then((result) => setModels(result.items.filter((item) => item.format === "pt" && item.engine_type === "ultralytics" && item.task_type === "detect")))
      .catch((reason: unknown) => props.onError(message(reason)));
  }, [project.dataset_id]);

  const colors = useMemo(() => {
    const map: Record<string, string> = {};
    template.classes.forEach((item) => { map[item.name] = item.color; });
    return map;
  }, [template]);
  const colorOf = (name: string, index: number) => colors[name] ?? FALLBACK[index % FALLBACK.length];

  const best = models.reduce<ModelVersion | undefined>((top, item) => (item.map50 ?? -1) > (top?.map50 ?? -1) ? item : top, undefined);
  const defaultModel = models.find((item) => item.id === project.default_model_id);

  const setDefault = async (modelId: string) => {
    try {
      props.onProjectChange(await api.updateInspectionProject(project.id, { default_model_id: modelId }));
      props.onNotice("已設成預設模型");
    } catch (reason) { props.onError(message(reason)); }
  };

  return (
    <>
      <header className="insp-head">
        <div>
          <button className="button ghost" onClick={props.onBack}>← 巡檢專案</button>
          <h1><span className={`insp-tag insp-tag--${project.template}`}>{template.title}</span> {project.name}</h1>
          <p className="muted">{template.subtitle}・資料集「{dataset?.name ?? "（已刪除）"}」</p>
        </div>
      </header>

      <section className="insp-stats">
        <Stat label="支援部件" value={`${dataset?.class_count ?? template.classes.length} 類`} />
        <Stat label="檢測模型" value={`${models.length} 個`} />
        <Stat label="已標註圖片" value={dataset ? `${dataset.annotated_image_count} / ${dataset.image_count}` : "—"} />
        <Stat label="最佳 mAP50" value={best?.map50 != null ? pct(best.map50) : "—"} note={best ? `${best.name} ${best.version}` : "尚未訓練"} />
      </section>

      <nav className="insp-tabs">
        {TABS.map((item) => <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>{item.label}</button>)}
      </nav>

      {tab === "detect" && <DetectTab project={project} models={models} defaultModel={defaultModel} colorOf={colorOf} onError={props.onError} onGoData={() => setTab("data")} />}
      {tab === "batch" && <BatchTab project={project} models={models} defaultModel={defaultModel} onError={props.onError} />}
      {tab === "models" && <ModelsTab models={models} defaultId={project.default_model_id} onSetDefault={setDefault} onOpenModels={() => dataset && props.onOpenModels(dataset)} />}
      {tab === "data" && <DataTab template={template} dataset={dataset} models={models} onOpenDataset={props.onOpenDataset} onContinueAnnotation={props.onContinueAnnotation} onOpenTraining={props.onOpenTraining} onOpenModels={props.onOpenModels} />}
      {tab === "records" && <RecordsTab project={project} colorOf={colorOf} onError={props.onError} />}
      {tab === "settings" && <SettingsTab project={project} onSaved={(next) => { props.onProjectChange(next); props.onNotice("設定已儲存"); }} onError={props.onError} />}
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="insp-stat panel"><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>;
}

// ======================= 檢測框疊圖 =======================
function BoxedImage(props: {
  src: string;
  detections: InspectionDetection[];
  showBoxes: boolean;
  showLabels: boolean;
  showConfidence: boolean;
  colorOf: (name: string, index: number) => string;
  zoom?: number;
}) {
  const [size, setSize] = useState<{ w: number; h: number }>();
  const stroke = size ? Math.max(2, Math.round(Math.max(size.w, size.h) / 400)) : 2;
  const font = size ? Math.max(12, Math.round(Math.max(size.w, size.h) / 55)) : 14;
  return (
    <div className="insp-boxed" style={{ transform: `scale(${props.zoom ?? 1})` }}>
      <img src={props.src} alt="" onLoad={(event) => setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })} />
      {size && props.showBoxes && (
        <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
          {props.detections.map((item, index) => {
            const color = props.colorOf(item.class_name, item.class_index);
            const label = [props.showLabels ? item.class_name : "", props.showConfidence ? item.confidence.toFixed(2) : ""].filter(Boolean).join(" ");
            return (
              <g key={index}>
                <rect x={item.x} y={item.y} width={item.width} height={item.height} fill="none" stroke={color} strokeWidth={stroke} />
                {label && <>
                  <rect x={item.x} y={Math.max(0, item.y - font - 4)} width={label.length * font * 0.62 + 8} height={font + 4} fill={color} />
                  <text x={item.x + 4} y={Math.max(font, item.y - 4)} fontSize={font} fill="#fff">{label}</text>
                </>}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

// ======================= 智能檢測 =======================
interface WorkItem { key: string; file: File; url: string; result?: InspectionDetectResult; error?: string; }

function DetectTab(props: {
  project: InspectionProject;
  models: ModelVersion[];
  defaultModel?: ModelVersion;
  colorOf: (name: string, index: number) => string;
  onError: (text: string) => void;
  onGoData: () => void;
}) {
  const { project } = props;
  const [items, setItems] = useState<WorkItem[]>([]);
  const [current, setCurrent] = useState(0);
  const [modelId, setModelId] = useState(props.defaultModel?.id ?? props.models[0]?.id ?? "");
  const [confidence, setConfidence] = useState(project.settings.confidence);
  const [iou, setIou] = useState(project.settings.iou);
  const [showResult, setShowResult] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});   // 類別過濾：被隱藏的類別
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!modelId && (props.defaultModel || props.models[0])) setModelId(props.defaultModel?.id ?? props.models[0].id); }, [props.models, props.defaultModel]);
  useEffect(() => () => items.forEach((item) => URL.revokeObjectURL(item.url)), []);

  const addFiles = (files: FileList | File[]) => {
    const images = Array.from(files).filter((file) => /\.(jpe?g|png|bmp|webp)$/i.test(file.name));
    if (images.length === 0) return;
    const added = images.map((file) => ({ key: `${file.name}-${file.size}-${Math.random()}`, file, url: URL.createObjectURL(file) }));
    setItems((list) => { setCurrent(list.length); return [...list, ...added]; });
  };
  const onDrop = (event: DragEvent) => { event.preventDefault(); addFiles(event.dataTransfer.files); };

  const run = async (targets: number[]) => {
    if (!modelId) { props.onError("這個專案還沒有模型：請先到「資料與訓練」完成標註並訓練。"); return; }
    setBusy(true);
    try {
      const files = targets.map((index) => items[index].file);
      const response = await api.inspectionDetect(project.id, files, { modelId, confidence, iou });
      setItems((list) => list.map((item, index) => {
        const at = targets.indexOf(index);
        if (at < 0) return item;
        const result = response.results.find((entry) => entry.file_name === item.file.name.split(/[\\/]/).pop());
        const failed = response.errors.find((entry) => entry.file_name === item.file.name);
        return { ...item, result: result ?? item.result, error: failed?.message };
      }));
      setShowResult(true);
    } catch (reason) { props.onError(message(reason)); } finally { setBusy(false); }
  };

  const item = items[current];
  const detections = (item?.result?.detections ?? []).filter((entry) => !hidden[entry.class_name]);
  const allDetections = item?.result?.detections ?? [];
  const counts = countByClass(allDetections);
  const avg = allDetections.length ? allDetections.reduce((sum, entry) => sum + entry.confidence, 0) / allDetections.length : 0;
  const maxCount = Math.max(1, ...Object.values(counts).map((entry) => entry.count));

  if (props.models.length === 0) {
    return (
      <section className="panel insp-empty">
        <h2>還沒有專屬模型</h2>
        <p className="muted">巡檢專案要先有自己的模型才能檢測：上傳巡檢照片 → 標註 → 訓練。</p>
        <button className="button primary" onClick={props.onGoData}>前往「資料與訓練」</button>
      </section>
    );
  }

  return (
    <section className="insp-workbench">
      <div className="insp-main">
        <div className="panel insp-viewer">
          <div className="insp-viewer-head">
            <strong>巡檢影像</strong>
            <div className="insp-toggle">
              <button className={showResult ? "active" : ""} onClick={() => setShowResult(true)}>檢測結果</button>
              <button className={!showResult ? "active" : ""} onClick={() => setShowResult(false)}>原始圖像</button>
            </div>
            <span className="muted insp-file">{item?.file.name ?? ""}</span>
            <span className="insp-spacer" />
            <button className="button" disabled={!item?.result} onClick={() => item?.result && downloadAnnotated(item.url, detections, props.colorOf, `${item.file.name}-檢測結果.png`)}>下載框選圖</button>
          </div>
          <div className="insp-stage" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
            {item ? (
              <BoxedImage src={item.url} detections={detections} showBoxes={showResult} showLabels={project.settings.show_labels} showConfidence={project.settings.show_confidence} colorOf={props.colorOf} zoom={zoom} />
            ) : <div className="insp-drop" onClick={() => fileInput.current?.click()}>把巡檢照片拖到這裡，或點一下選擇（JPG／PNG）</div>}
            {item && (
              <div className="insp-zoom">
                <button onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}>−</button>
                <span>{Math.round(zoom * 100)}%</span>
                <button onClick={() => setZoom((value) => Math.min(3, value + 0.25))}>＋</button>
                <button onClick={() => setZoom(1)}>⟲</button>
              </div>
            )}
            {item?.result && <div className="insp-done">● 檢測完成・{item.result.inference_time_ms.toFixed(1)} ms</div>}
            {item?.error && <div className="insp-done insp-done--error">檢測失敗：{item.error}</div>}
          </div>
          <div className="insp-thumbs">
            {items.map((entry, index) => (
              <button key={entry.key} className={index === current ? "active" : ""} onClick={() => setCurrent(index)} title={entry.file.name}>
                <img src={entry.url} alt="" />
                <span>{entry.result ? `${entry.result.detections.length} 個` : entry.file.name}</span>
              </button>
            ))}
            <button className="insp-thumb-add" onClick={() => fileInput.current?.click()}>＋</button>
          </div>
        </div>

        <div className="panel insp-table">
          <div className="insp-viewer-head">
            <strong>識別目標列表</strong>
            <span className="insp-spacer" />
            <button className="button" disabled={!allDetections.length} onClick={() => item?.result && exportCsv([item.result], `${item.file.name}-目標列表.csv`)}>匯出 CSV</button>
            <button className="button" disabled={!allDetections.length} onClick={() => item?.result && exportJson(item.result, `${item.file.name}-檢測結果.json`)}>匯出 JSON</button>
          </div>
          <table>
            <thead><tr><th>#</th><th>類別</th><th>置信度</th><th>X</th><th>Y</th><th>寬</th><th>高</th></tr></thead>
            <tbody>
              {detections.map((entry, index) => (
                <tr key={index}>
                  <td>{index + 1}</td>
                  <td><span className="insp-dot" style={{ background: props.colorOf(entry.class_name, entry.class_index) }} />{entry.class_name}</td>
                  <td>{pct(entry.confidence)}</td>
                  <td>{Math.round(entry.x)}</td><td>{Math.round(entry.y)}</td><td>{Math.round(entry.width)}</td><td>{Math.round(entry.height)}</td>
                </tr>
              ))}
              {!detections.length && <tr><td colSpan={7} className="muted">{item?.result ? "沒有符合的目標" : "選一張照片並按「開始檢測」"}</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="panel insp-validation">
          <strong>模型驗證表現</strong><span className="muted">　mAP50（訓練時的驗證集）</span>
          {props.models.map((model) => (
            <div key={model.id} className="insp-bar">
              <span>{model.name} {model.version}</span>
              <div><i style={{ width: `${(model.map50 ?? 0) * 100}%` }} /></div>
              <b>{model.map50 != null ? pct(model.map50) : "—"}</b>
            </div>
          ))}
        </div>
      </div>

      <aside className="insp-side">
        <div className="panel insp-config">
          <strong>檢測配置</strong>
          <label>檢測模型
            <select value={modelId} onChange={(event) => setModelId(event.target.value)}>
              {props.models.map((model) => <option key={model.id} value={model.id}>{model.name} {model.version}（mAP50 {model.map50 != null ? pct(model.map50) : "—"}）{model.id === props.defaultModel?.id ? "・預設" : ""}</option>)}
            </select>
          </label>
          <label>置信度閾值 <b>{confidence.toFixed(2)}</b>
            <input type="range" min={0.05} max={0.95} step={0.01} value={confidence} onChange={(event) => setConfidence(Number(event.target.value))} />
          </label>
          <label>IoU 閾值 <b>{iou.toFixed(2)}</b>
            <input type="range" min={0.1} max={0.9} step={0.01} value={iou} onChange={(event) => setIou(Number(event.target.value))} />
          </label>
          <div className="insp-drop insp-drop--small" onClick={() => fileInput.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
            拖曳圖片至此，或點擊上傳・JPG／PNG
          </div>
          <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(event: ChangeEvent<HTMLInputElement>) => { if (event.target.files) addFiles(event.target.files); event.target.value = ""; }} />
          <button className="button primary insp-big" disabled={busy || !item} onClick={() => void run([current])}>{busy ? "檢測中…" : "開始檢測"}</button>
          <button className="button" disabled={busy || items.length < 2} onClick={() => void run(items.map((_entry, index) => index))}>全部檢測（{items.length} 張）</button>
        </div>

        <div className="panel insp-result">
          <div className="insp-viewer-head"><strong>識別結果</strong><span className="insp-spacer" /><span className="insp-tag">{props.models.find((model) => model.id === modelId)?.name ?? ""}</span></div>
          <div className="insp-result-big">
            <div><b>{allDetections.length}</b><span>檢出目標</span></div>
            <div><b>{allDetections.length ? pct(avg) : "—"}</b><span>平均置信度</span></div>
          </div>
          {Object.entries(counts).sort((a, b) => b[1].count - a[1].count).map(([name, entry]) => (
            <label key={name} className="insp-class-row" title="取消勾選可隱藏這一類的框">
              <input type="checkbox" checked={!hidden[name]} onChange={(event) => setHidden({ ...hidden, [name]: !event.target.checked })} />
              <span className="insp-dot" style={{ background: props.colorOf(name, entry.index) }} />
              <span className="insp-class-name">{name}</span>
              <div className="insp-mini"><i style={{ width: `${(entry.count / maxCount) * 100}%`, background: props.colorOf(name, entry.index) }} /></div>
              <b>{entry.count}</b>
              <small>最高 {pct(entry.max)}</small>
            </label>
          ))}
        </div>
      </aside>
    </section>
  );
}

// ======================= 批量任務 =======================
function BatchTab(props: { project: InspectionProject; models: ModelVersion[]; defaultModel?: ModelVersion; onError: (text: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [modelId, setModelId] = useState(props.defaultModel?.id ?? props.models[0]?.id ?? "");
  const [results, setResults] = useState<InspectionDetectResult[]>([]);
  const [errors, setErrors] = useState<Array<{ file_name: string; message: string }>>([]);
  const [progress, setProgress] = useState("");

  const run = async () => {
    if (!modelId) { props.onError("這個專案還沒有模型。"); return; }
    setResults([]); setErrors([]);
    const all: InspectionDetectResult[] = [];
    const failed: Array<{ file_name: string; message: string }> = [];
    // 每批最多 10 張送出，顯示進度
    for (let start = 0; start < files.length; start += 10) {
      setProgress(`檢測中 ${start}/${files.length}…`);
      try {
        const response = await api.inspectionDetect(props.project.id, files.slice(start, start + 10), { modelId });
        all.push(...response.results); failed.push(...response.errors);
        setResults([...all]); setErrors([...failed]);
      } catch (reason) { props.onError(message(reason)); break; }
    }
    setProgress(`完成：${all.length} 張成功${failed.length ? `、${failed.length} 張失敗` : ""}`);
  };

  const totals = countByClass(results.flatMap((item) => item.detections));
  return (
    <section className="panel insp-batch">
      <div className="insp-viewer-head">
        <strong>批量任務</strong>
        <span className="insp-spacer" />
        <select value={modelId} onChange={(event) => setModelId(event.target.value)}>
          {props.models.map((model) => <option key={model.id} value={model.id}>{model.name} {model.version}</option>)}
        </select>
        <label className="button">選擇照片…<input type="file" accept="image/*" multiple hidden onChange={(event) => { setFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /></label>
        <button className="button primary" disabled={!files.length || !modelId} onClick={() => void run()}>開始批量檢測（{files.length} 張）</button>
        <button className="button" disabled={!results.length} onClick={() => exportCsv(results, "批量檢測結果.csv")}>匯出 CSV</button>
      </div>
      {progress && <p className="muted">{progress}</p>}
      {results.length > 0 && (
        <div className="insp-chips">
          {Object.entries(totals).map(([name, entry]) => <span key={name} className="insp-chip">{name} × {entry.count}</span>)}
        </div>
      )}
      <table>
        <thead><tr><th>檔名</th><th>目標數</th><th>類別</th><th>耗時</th></tr></thead>
        <tbody>
          {results.map((item) => (
            <tr key={item.record_id}><td>{item.file_name}</td><td>{item.detections.length}</td>
              <td>{Object.entries(countByClass(item.detections)).map(([name, entry]) => `${name}×${entry.count}`).join("、") || "—"}</td>
              <td>{item.inference_time_ms.toFixed(0)} ms</td></tr>
          ))}
          {errors.map((item) => <tr key={item.file_name} className="insp-warn"><td>{item.file_name}</td><td colSpan={3}>失敗：{item.message}</td></tr>)}
        </tbody>
      </table>
    </section>
  );
}

// ======================= 模型對比 =======================
function ModelsTab(props: { models: ModelVersion[]; defaultId: string | null; onSetDefault: (modelId: string) => void; onOpenModels: () => void }) {
  const metrics: Array<{ key: "precision" | "recall" | "map50" | "map50_95"; label: string }> = [
    { key: "precision", label: "Precision" }, { key: "recall", label: "Recall" }, { key: "map50", label: "mAP50" }, { key: "map50_95", label: "mAP50-95" },
  ];
  const palette = ["#2f9e44", "#3157d5", "#9c36b5", "#e8590c", "#0c8599"];
  if (!props.models.length) return <section className="panel insp-empty"><p className="muted">還沒有模型可以比較。</p></section>;
  return (
    <section className="insp-models">
      <div className="insp-model-cards">
        {props.models.map((model, index) => (
          <article key={model.id} className={`panel insp-model-card${model.id === props.defaultId ? " active" : ""}`}>
            <span className="insp-dot" style={{ background: palette[index % palette.length] }} />
            <strong>{model.name} {model.version}</strong>
            <b>{model.map50 != null ? pct(model.map50) : "—"}</b><small>mAP50</small>
            {model.id === props.defaultId ? <span className="insp-tag">預設模型</span>
              : <button className="button" onClick={() => props.onSetDefault(model.id)}>設為預設</button>}
          </article>
        ))}
      </div>
      <div className="panel insp-compare">
        <div className="insp-viewer-head"><strong>指標對比</strong><span className="insp-spacer" /><button className="button" onClick={props.onOpenModels}>到模型庫做完整評估</button></div>
        {metrics.map((metric) => (
          <div key={metric.key} className="insp-metric">
            <span>{metric.label}</span>
            <div>
              {props.models.map((model, index) => (
                <div key={model.id} className="insp-bar insp-bar--thin">
                  <div><i style={{ width: `${(model[metric.key] ?? 0) * 100}%`, background: palette[index % palette.length] }} /></div>
                  <b>{model[metric.key] != null ? pct(model[metric.key] as number) : "—"}</b>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ======================= 資料與訓練（專案流程） =======================
function DataTab(props: {
  template: InspectionTemplate;
  dataset?: Dataset;
  models: ModelVersion[];
  onOpenDataset: (dataset: Dataset) => void;
  onContinueAnnotation: (dataset: Dataset) => void;
  onOpenTraining: (dataset: Dataset) => void;
  onOpenModels: (dataset: Dataset) => void;
}) {
  const { dataset } = props;
  if (!dataset) return <section className="panel insp-empty"><p className="insp-warn">這個專案的資料集已被刪除。</p></section>;
  const steps = [
    { title: "① 上傳巡檢照片", done: dataset.image_count > 0, text: `目前 ${dataset.image_count} 張`, action: "前往資料集上傳", run: () => props.onOpenDataset(dataset) },
    { title: "② 標註", done: dataset.annotated_image_count > 0, text: `已標註 ${dataset.annotated_image_count} / ${dataset.image_count}`, action: "繼續標註", run: () => props.onContinueAnnotation(dataset) },
    { title: "③ 訓練專屬模型", done: props.models.length > 0, text: "選 YOLO 基礎權重，本機訓練", action: "前往訓練", run: () => props.onOpenTraining(dataset) },
    { title: "④ 模型與評估", done: props.models.length > 0, text: `已有 ${props.models.length} 個模型`, action: "前往模型庫", run: () => props.onOpenModels(dataset) },
  ];
  return (
    <section className="insp-data">
      <div className="insp-steps">
        {steps.map((step) => (
          <article key={step.title} className={`panel insp-step${step.done ? " done" : ""}`}>
            <strong>{step.title}</strong>
            <span className="muted">{step.text}</span>
            <button className="button" onClick={step.run}>{step.action}</button>
          </article>
        ))}
      </div>
      <div className="panel insp-classes">
        <strong>範本類別（{props.template.classes.length}）</strong>
        <p className="muted">建立專案時已自動加入資料集；可以在標註頁新增自己的類別（例如缺陷類別）。</p>
        <table>
          <thead><tr><th>#</th><th>類別</th><th>英文對照</th></tr></thead>
          <tbody>{props.template.classes.map((item, index) => <tr key={item.name}><td>{index}</td><td><span className="insp-dot" style={{ background: item.color }} />{item.name}</td><td className="muted">{item.english}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="panel insp-tips">
        <strong>標註建議</strong>
        <ul>{props.template.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
      </div>
    </section>
  );
}

// ======================= 檢測記錄 =======================
function RecordsTab(props: { project: InspectionProject; colorOf: (name: string, index: number) => string; onError: (text: string) => void }) {
  const [records, setRecords] = useState<InspectionRecord[]>([]);
  const [selected, setSelected] = useState<InspectionRecord>();
  const [keyword, setKeyword] = useState("");
  useEffect(() => { api.inspectionRecords(props.project.id).then((items) => { setRecords(items); setSelected(items[0]); }).catch((reason: unknown) => props.onError(message(reason))); }, [props.project.id]);
  const shown = records.filter((item) => !keyword || item.file_name.includes(keyword) || item.detections.some((entry) => entry.class_name.includes(keyword)));
  return (
    <section className="insp-records">
      <div className="panel insp-record-list">
        <div className="insp-viewer-head">
          <strong>我的檢測記錄（{records.length}）</strong>
          <span className="insp-spacer" />
          <input placeholder="搜尋檔名或類別" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
          <button className="button" disabled={!shown.length} onClick={() => exportCsv(shown, "檢測記錄.csv")}>匯出 CSV</button>
        </div>
        <table>
          <thead><tr><th>檔名</th><th>模型</th><th>目標數</th><th>時間</th></tr></thead>
          <tbody>
            {shown.map((item) => (
              <tr key={item.record_id} className={selected?.record_id === item.record_id ? "active" : ""} onClick={() => setSelected(item)}>
                <td>{item.file_name}</td><td>{item.model_name}</td><td>{item.detections.length}</td><td>{new Date(item.created_at).toLocaleString()}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={4} className="muted">還沒有檢測記錄</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel insp-record-detail">
        {selected ? (
          <>
            <strong>{selected.file_name}</strong>
            <div className="insp-stage insp-stage--small">
              <BoxedImage src={api.inspectionRecordImageUrl(props.project.id, selected.record_id)} detections={selected.detections} showBoxes showLabels showConfidence colorOf={props.colorOf} />
            </div>
            <div className="insp-chips">{Object.entries(countByClass(selected.detections)).map(([name, entry]) => <span key={name} className="insp-chip">{name} × {entry.count}</span>)}</div>
            <button className="button" onClick={() => exportJson(selected, `${selected.file_name}-檢測結果.json`)}>匯出 JSON</button>
          </>
        ) : <p className="muted">選一筆記錄查看框選結果</p>}
      </div>
    </section>
  );
}

// ======================= 設定 =======================
function SettingsTab(props: { project: InspectionProject; onSaved: (project: InspectionProject) => void; onError: (text: string) => void }) {
  const [draft, setDraft] = useState<InspectionSettings>(props.project.settings);
  return (
    <section className="panel insp-settings">
      <strong>預設檢測配置</strong>
      <label>置信度閾值 <b>{draft.confidence.toFixed(2)}</b>
        <input type="range" min={0.05} max={0.95} step={0.01} value={draft.confidence} onChange={(event) => setDraft({ ...draft, confidence: Number(event.target.value) })} />
      </label>
      <label>IoU 閾值 <b>{draft.iou.toFixed(2)}</b>
        <input type="range" min={0.1} max={0.9} step={0.01} value={draft.iou} onChange={(event) => setDraft({ ...draft, iou: Number(event.target.value) })} />
      </label>
      <label className="insp-switch"><input type="checkbox" checked={draft.show_labels} onChange={(event) => setDraft({ ...draft, show_labels: event.target.checked })} /> 顯示類別標籤</label>
      <label className="insp-switch"><input type="checkbox" checked={draft.show_confidence} onChange={(event) => setDraft({ ...draft, show_confidence: event.target.checked })} /> 顯示置信度</label>
      <button className="button primary" onClick={async () => {
        try { props.onSaved(await api.updateInspectionProject(props.project.id, { settings: draft })); } catch (reason) { props.onError(message(reason)); }
      }}>儲存設定</button>
    </section>
  );
}

// ======================= 共用小工具 =======================
function countByClass(detections: InspectionDetection[]): Record<string, { count: number; max: number; index: number }> {
  const out: Record<string, { count: number; max: number; index: number }> = {};
  detections.forEach((item) => {
    const entry = out[item.class_name] ?? { count: 0, max: 0, index: item.class_index };
    entry.count += 1;
    entry.max = Math.max(entry.max, item.confidence);
    out[item.class_name] = entry;
  });
  return out;
}

function pct(value: number): string { return `${(value * 100).toFixed(1)}%`; }
function message(reason: unknown): string { return reason instanceof Error ? reason.message : String(reason); }

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportJson(data: unknown, name: string) { saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), name); }
function exportCsv(results: InspectionDetectResult[], name: string) {
  const rows = [["檔名", "類別", "置信度", "X", "Y", "寬", "高"]];
  results.forEach((result) => result.detections.forEach((item) => rows.push([result.file_name, item.class_name, item.confidence.toFixed(4), item.x.toFixed(1), item.y.toFixed(1), item.width.toFixed(1), item.height.toFixed(1)])));
  const text = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  saveBlob(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }), name);   // 加 BOM，Excel 打開中文不亂碼
}
function downloadAnnotated(src: string, detections: InspectionDetection[], colorOf: (name: string, index: number) => string, name: string) {
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, 0, 0);
    const line = Math.max(2, Math.round(Math.max(canvas.width, canvas.height) / 400));
    const font = Math.max(12, Math.round(Math.max(canvas.width, canvas.height) / 55));
    ctx.font = `${font}px sans-serif`;
    detections.forEach((item) => {
      const color = colorOf(item.class_name, item.class_index);
      ctx.strokeStyle = color; ctx.lineWidth = line; ctx.strokeRect(item.x, item.y, item.width, item.height);
      const label = `${item.class_name} ${item.confidence.toFixed(2)}`;
      const width = ctx.measureText(label).width + 8;
      ctx.fillStyle = color; ctx.fillRect(item.x, Math.max(0, item.y - font - 4), width, font + 4);
      ctx.fillStyle = "#fff"; ctx.fillText(label, item.x + 4, Math.max(font, item.y - 4));
    });
    canvas.toBlob((blob) => blob && saveBlob(blob, name), "image/png");
  };
  image.src = src;
}
