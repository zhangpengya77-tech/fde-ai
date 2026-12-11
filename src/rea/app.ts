/**
 * REA 考照模擬器主介面：選科目 → 選機型 → 設定 → 開始飛 → 評等／回放。
 *
 * 流程與資訊架構參考 drone.sean.cat/simulator 的公開操作流程（REA 研究），
 * 介面、程式、圖像均為本專案自行實作。
 * 輸入沿用既有 ExamInput（五種連線方式＋既有「🔗 連線方式」面板），不改原有連線實作。
 */

import './rea.css';
import { ExamInput } from '../exam/exam-input';
import { mountFloatingLinkPanel } from '../ui/link-panel';
import { SUBJECTS, fieldOf, subjectById, type AirframeId, type License, type Subject } from './courses';
import { AIRFRAMES, type Command, type FlightMode, horizontalSpeed, norm360 } from './physics';
import { Autopilot } from './autopilot';
import { FlightSession, sampleAt, type Sample } from './session';
import type { FlightEngine } from './engine';
import { nextViewZoom, viewZoomLabel } from './view-zoom';
import { READ_ATTACHMENT_RENEW_EVENT, SitlEngine, consumeExternalReadAttachment, parseReadAttachment } from './sitl-client';
import { TrainingEvidencePipeline, buildTrainingExport, trainingExportFilename, type TrainingExportRecord, type TrainingSummary } from './training-pipeline';
import { TIER_LABELS, type CourseResult } from './runner';
import { DEFAULT_WIND, WIND_FROM_LABELS, levelToSpeed, type WindFrom, type WindSettings } from './wind';
import { ExamScene, type ExamineeCam } from './scene';
import type { RenderQuality } from './render-quality';
import { drawTrack, type TrackColoring } from './track-view';
import { normalizeInputSource, showPracticeToast, syncPractice } from '../report/practice-sync';
import { Narrator, introNarration, stepNarration } from './narrator';
import { RotorAudio, rotorTarget } from './rotor-audio';
import { touchToStick, sticksToCommand, type StickXY } from '../phone/stick-math';
import { IDLE_LEFT, IDLE_RIGHT, TOUR, describeLeft, describeRight, tourSvg } from './touch-deck';
import { subjectSvg } from './subject-diagram';
import { PHYSICS_DT } from './session';
import { GamepadInput, commandToSticks } from '../input/gamepadInput.js';
import { mountUsbPanel } from './usb-panel';
import { CHALLENGES, ChallengeRun, FIELD_CAGE, challengeById, challengeSubject, type Challenge } from './challenges';

// 2026-11-08：新增 demo（示範播放中：背景已試飛完成，畫面依時間播放，可暫停、變速、拖曳）
// preparing：PHYSICS PRO 等待 SITL 驗證、定位與解鎖
type Phase = 'setup' | 'preparing' | 'countdown' | 'flying' | 'demo' | 'challenge' | 'result';
type EngineKind = 'web_lite' | 'physics_pro';
type StickMode = 'mode2' | 'mode1';

interface Prefs {
  subjectId: string;
  airframeId: AirframeId;
  airframeFixed: boolean;
  mode: FlightMode;
  wind: WindSettings;
  sunny: boolean;
  hour: number;
  facingDeg: number;
  stickMode: StickMode;
  examineeCam: ExamineeCam;
  showSticks: boolean;
  showHud: boolean;
  quality: RenderQuality;
  license: License | 'all';
  /** 2026-11-08：示範飛行語音解說（台灣女聲） */
  narration: boolean;
  /** 2026-11-08：槳葉旋轉聲音 */
  rotorSound: boolean;
  /** 2026-11-08：解說字幕（預設關：以語音為主，畫面留給無人機） */
  captions: boolean;
  /** 2026-11-08：觸控搖桿（用這支手機的螢幕當搖桿；手機預設開） */
  touchSticks: boolean;
  /** 2026-12-11：USB 遙控器（gamepadInput.js）；選到才啟用 */
  usbPad: boolean;
  /** 選 USB 遙控器之前是不是觸控搖桿（拔掉遙控器時回到這個模式） */
  usbPrevTouch: boolean;
  /** 飛行引擎：WEB LITE（瀏覽器簡化物理）／PHYSICS PRO（本機 ArduPilot SITL） */
  engine: EngineKind;
  proBase: string;
  proToken: string;
}

const PREFS_KEY = 'fde-rea-exam-prefs-v1';
const DEFAULT_PREFS: Prefs = {
  subjectId: 'figure-eight', airframeId: 'quad-4kg', airframeFixed: false, mode: 'attitude', wind: { ...DEFAULT_WIND },
  sunny: true, hour: 10, facingDeg: 0, stickMode: 'mode2', examineeCam: 'follow', showSticks: true, showHud: true, quality: 'medium', license: 'all',
  narration: true, rotorSound: true, captions: false,
  // 手機、平板（手指操作）預設開觸控搖桿；電腦預設用鍵盤
  touchSticks: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches,
  usbPad: false, usbPrevTouch: false,
  engine: 'web_lite', proBase: 'http://127.0.0.1:8200', proToken: '',
};

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw), wind: { ...DEFAULT_WIND, ...(JSON.parse(raw).wind ?? {}) } };
  } catch { /* 無痕模式等：用預設值 */ }
  return { ...DEFAULT_PREFS };
}

function savePrefs(p: Prefs): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* 忽略 */ }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface ReaApp { dispose(): void }

export function createReaApp(root: HTMLElement): ReaApp {
  const prefs = loadPrefs();
  root.innerHTML = '';
  root.classList.add('rea-root');
  root.innerHTML = `
  <div class="rea-layout">
    <section class="rea-stage" data-rea-stage>
      <div class="rea-topbar">
        <a class="rea-chip rea-home" href="../">← 仿真訓練</a>
        <button class="rea-chip" data-rea-mode title="定位模式：放開搖桿會停住；姿態模式：放開搖桿機身擺平但會被風吹走"></button>
        <span class="rea-chip rea-title" data-rea-title></span>
        <button class="rea-chip rea-src" data-rea-src title="目前生效的輸入來源；點一下選操作方式"></button>
        <span class="rea-chip rea-engine" data-rea-engine title="simulator_type／physics_model_version／firmware_version"></span>
      </div>
      <div class="rea-hint" data-rea-hint></div>
      <div class="rea-caption" data-rea-caption hidden></div>
      <div class="rea-usb-toast" data-rea-usb-toast role="status" hidden></div>
      <div class="rea-hud" data-rea-hud></div>
      <div class="rea-faults" data-rea-faults hidden>
        <button class="rea-chip" data-rea-fault="gps_loss">注入 GPS 異常</button>
        <button class="rea-chip" data-rea-fault="gps_restore">恢復 GPS</button>
      </div>
      <div class="rea-sticks" data-rea-sticks>
        <div class="rea-stick"><i data-rea-stick-l></i><span>左手</span></div>
        <div class="rea-stick"><i data-rea-stick-r></i><span>右手</span></div>
      </div>
      <div class="rea-countdown" data-rea-countdown></div>
      <div class="rea-bottombar">
        <button class="rea-chip" data-rea-restart title="重來（Backspace）">重來 ⌫</button>
        <span class="rea-spacer"></span>
        <button class="rea-chip" data-rea-view title="切換視角（V）">考生視角 V</button>
        <button class="rea-chip" data-rea-full title="全螢幕（G）">全螢幕 G</button>
      </div>
      <div class="rea-result" data-rea-result hidden></div>
      <div class="rea-demobar" data-rea-demobar hidden>
        <div class="rea-db-title"><b data-rea-db-name></b> 示範・<span data-rea-db-step></span></div>
        <div class="rea-db-row">
          <button type="button" class="rea-db-btn" data-rea-db-play>⏸ 暫停</button>
          <span class="rea-db-speeds">${[1, 1.5, 3, 6].map((v) => `<button type="button" class="rea-db-btn" data-rea-db-speed="${v}">×${v}</button>`).join('')}</span>
          <span class="rea-spacer"></span><span class="rea-db-time" data-rea-db-time></span>
        </div>
        <div class="rea-db-track"><div class="rea-db-marks" data-rea-db-marks></div><input type="range" min="0" max="1000" value="0" step="1" data-rea-db-seek aria-label="示範進度"></div>
        <div class="rea-db-row"><button type="button" class="rea-db-btn" data-rea-db-exit>結束示範</button><span class="rea-spacer"></span><button type="button" class="rea-db-btn primary" data-rea-db-fly>換我飛</button></div>
      </div>
    </section>
    <div class="rea-deck" data-rea-deck hidden>
      <div class="rea-deck-top">
        <div class="rea-seg" data-rea-seg-mode role="group" aria-label="飛行模式"><button type="button" data-v="position">定位</button><button type="button" data-v="attitude">姿態</button></div>
        <button type="button" class="rea-deck-btn" data-rea-help>❓ 怎麼操控</button>
        <span class="rea-spacer"></span>
        <button type="button" class="rea-deck-btn" data-rea-deck-demo>看示範</button>
        <button type="button" class="rea-deck-btn primary" data-rea-deck-start>開始飛</button>
      </div>
      <div class="rea-deck-sticks">
        <div class="rea-joy" data-rea-joy="l"><div class="rea-joy-ring" data-rea-ring="l"><i data-rea-knob="l"></i></div><p data-rea-joy-text="l"></p></div>
        <div class="rea-joy" data-rea-joy="r"><div class="rea-joy-ring" data-rea-ring="r"><i data-rea-knob="r"></i></div><p data-rea-joy-text="r"></p></div>
      </div>
    </div>
    <div class="rea-tour" data-rea-tour hidden role="dialog" aria-modal="true" aria-labelledby="rea-tour-title">
      <div class="rea-tour-card">
        <header><h2 id="rea-tour-title">怎麼操控</h2><button type="button" class="rea-link" data-rea-tour-skip>跳過教學</button></header>
        <div class="rea-tour-body"><p class="rea-muted">美國手（左手油門）</p><div class="rea-tour-pic" data-rea-tour-pic></div><h3 data-rea-tour-h></h3><p data-rea-tour-text></p></div>
        <footer><span data-rea-tour-n></span><span class="rea-spacer"></span><button type="button" class="rea-deck-btn" data-rea-tour-prev>上一步</button><button type="button" class="rea-deck-btn primary" data-rea-tour-next>下一步</button></footer>
      </div>
    </div>
    <aside class="rea-side" data-rea-side>
      <h1 class="rea-h1">臺灣無人機考照模擬器 <small>FDE-AI V2.0・REA 重建版</small></h1>
      <p class="rea-note">練習評等為本站自訂標準，<b>不是民航局官方評分</b>；考場尺寸依 AC 107-005D。</p>
      <div class="rea-inputsel" data-rea-inputsel>
        <div class="rea-h2">操作方式 <small class="rea-muted" data-rea-input-now></small></div>
        <div class="rea-inputsel-btns">
          <button type="button" data-rea-input="touch">👆 觸控搖桿<small>用這支手機的螢幕飛</small></button>
          <button type="button" data-rea-input="keyboard">⌨️ 鍵盤<small>電腦 WASD＋QE／RF</small></button>
          <button type="button" data-rea-input="link">🔗 其他連線<small>USB 遙控器、另一支手機掃碼、原子筆、手勢</small></button>
          <button type="button" data-rea-input="usb">🎮 USB 遙控器<small>插上遙控器，校正後即可飛</small></button>
        </div>
        <div class="rea-usb" data-rea-usb hidden></div>
      </div>
      <div class="rea-tabs" role="tablist">
        <button role="tab" data-rea-tab="exam" aria-selected="true">考試科目</button>
        <button role="tab" data-rea-tab="challenge" aria-selected="false">趣味挑戰</button>
      </div>
      <div data-rea-pane="exam">
        <div class="rea-filter" data-rea-filter></div>
        <div class="rea-subjects" data-rea-subjects></div>
      </div>
      <div data-rea-pane="challenge" hidden>
        <p class="rea-muted">計時挑戰：越快完成星星越多（撞網每次加罰 2 秒）。選好後按「開始挑戰」。</p>
        <div class="rea-subjects" data-rea-challenges></div>
      </div>
      <h2 class="rea-h2">選機型 <label class="rea-switch"><input type="checkbox" data-rea-af-fixed> 固定（不隨科目）</label></h2>
      <div class="rea-airframes" data-rea-airframes></div>
      <details class="rea-settings">
        <summary>考場設定（風況、陽光、搖桿模式…）</summary>
        <div class="rea-grid">
          <label>風向<select data-rea-wind-from>${Object.entries(WIND_FROM_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label>風力<input type="range" min="0" max="5" step="1" data-rea-wind-level><output data-rea-wind-level-out></output></label>
          <label>陣風<input type="range" min="0" max="8" step="1" data-rea-wind-gust><output data-rea-wind-gust-out></output></label>
          <label>風向擺動<select data-rea-wind-sway><option value="small">小</option><option value="medium">中</option><option value="large">大</option><option value="crazy">瘋狂</option></select></label>
          <label>陽光<select data-rea-sunny><option value="1">晴天</option><option value="0">陰天</option></select></label>
          <label>時間<select data-rea-hour>${[8, 10, 12, 14, 16].map((h) => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('')}</select></label>
          <label>考生面向<select data-rea-facing>${['北', '東北', '東', '東南', '南', '西南', '西', '西北'].map((n, i) => `<option value="${i * 45}">${n}</option>`).join('')}</select></label>
          <label>搖桿模式<select data-rea-stick-mode><option value="mode2">美國手（Mode 2，左手油門）</option><option value="mode1">日本手（Mode 1，右手油門）</option></select></label>
          <label>考生視角<select data-rea-excam><option value="fixed">固定</option><option value="follow">自動轉頭</option><option value="zoom">飛遠拉近</option></select></label>
          <label>畫質<select data-rea-quality-select><option value="low">低（MX450 節能）</option><option value="medium">中（建議）</option><option value="high">高（高效能裝置）</option></select></label>
          <label class="rea-check"><input type="checkbox" data-rea-show-sticks> 顯示打桿位置</label>
          <label class="rea-check"><input type="checkbox" data-rea-show-hud> 顯示高度、速度與機頭角</label>
          <label class="rea-check"><input type="checkbox" data-rea-narration> 示範語音解說（台灣女聲）</label>
          <label class="rea-check"><input type="checkbox" data-rea-rotor-sound> 槳葉旋轉聲音</label>
          <label class="rea-check"><input type="checkbox" data-rea-captions> 顯示解說字幕</label>
          <p class="rea-muted" data-rea-voice-name></p>
          <label>飛行引擎<select data-rea-engine-pick><option value="web_lite">WEB LITE（瀏覽器簡化物理）</option><option value="physics_pro">PHYSICS PRO（本機 ArduPilot SITL）</option></select></label>
          <label data-rea-pro-row>服務位址<input data-rea-pro-base spellcheck="false"></label>
          <label data-rea-pro-row>服務金鑰<input data-rea-pro-token type="password" autocomplete="off"></label>
        </div>
        <p class="rea-muted" data-rea-safety></p>
        <p class="rea-muted" data-rea-pro-note>PHYSICS PRO 需要在這台電腦啟動 FDE-DT 服務（ArduPilot SITL，只連本機 127.0.0.1）；示範飛行固定使用 WEB LITE。機型參數尚未實測校準，不代表真機手感。</p>
        <button class="rea-link" data-rea-reset-prefs>恢復預設</button>
      </details>
      <div class="rea-actions">
        <button class="rea-primary" data-rea-start>開始飛</button>
        <button class="rea-secondary" data-rea-demo>看示範</button>
      </div>
      <p class="rea-brief" data-rea-brief></p>
      <div class="rea-links">
        <p class="rea-muted">🔗 <b>連線方式</b>：沿用原系統五種方式（⌨️ 鍵盤、🎮 實體遙控器、✋ 手勢、🖊️ 原子筆＋鏡頭、📱 手機遙控器），按畫面右下「🔗 連線方式」切換。優先順序：實體遙控器 → 手機 → 手勢 → 原子筆 → 鍵盤；訊號中斷超過 0.25 秒自動懸停。</p>
        <p class="rea-muted">鍵盤：W/S 前後、A/D 左右、Q/E 轉向、R/F 升降。快捷鍵：Enter 開始飛、Backspace 重來、V 切換視角、G 全螢幕。</p>
      </div>
    </aside>
  </div>`;

  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const stage = $('[data-rea-stage]');
  const scene = new ExamScene(stage);
  // 滑鼠滾輪縮放 3D 畫面（全螢幕也適用）；雙擊重設。只改攝影機 zoom，不影響飛行與評分。
  const zoomTip = document.createElement('div');
  zoomTip.className = 'rea-zoomtip';
  zoomTip.dataset.reaZoomTip = '';
  zoomTip.hidden = true;
  stage.appendChild(zoomTip);
  let zoomTipTimer = 0;
  const showZoom = () => {
    zoomTip.textContent = viewZoomLabel(scene.viewZoom);
    zoomTip.hidden = false;
    stage.dataset.reaViewZoom = scene.viewZoom.toFixed(3);
    window.clearTimeout(zoomTipTimer);
    zoomTipTimer = window.setTimeout(() => { zoomTip.hidden = true; }, 1_500);
  };
  scene.renderer.domElement.addEventListener('wheel', (e) => {
    e.preventDefault(); // 不讓頁面捲動或瀏覽器縮放
    scene.viewZoom = nextViewZoom(scene.viewZoom, e.deltaY, e.deltaMode);
    showZoom();
  }, { passive: false });
  scene.renderer.domElement.addEventListener('dblclick', () => { scene.viewZoom = 1; showZoom(); });
  scene.renderer.domElement.classList.add('rea-canvas');
  stage.prepend(scene.renderer.domElement);

  const input = new ExamInput();
  void input.start();
  const unmountLink = input.pen && input.phone ? mountFloatingLinkPanel(input.pen, input.phone, input.gesture ?? undefined) : () => undefined;
  // 2026-12-11：USB 遙控器（獨立 adapter，只有選了「USB 遙控器」才採用它的輸出）
  const usbPad = new GamepadInput();
  usbPad.start();
  const usbPanel = mountUsbPanel(root.querySelector<HTMLElement>('[data-rea-usb]')!, usbPad);
  let usbToastTimer = 0;

  let phase: Phase = 'setup';
  let session: FlightEngine | null = null;
  /** 只在 Runner 注入唯讀 attach 時存在；不提供任何控制指令介面。 */
  let training: TrainingEvidencePipeline | null = null;
  /** 已送進管線的最後一筆觀測序號（同一筆觀測在多個畫面幀重複出現，只送一次） */
  let lastFedSample = 0;
  /** 最近一次科目的訓練評分摘要（教師唯讀檢視與 JSON 匯出用） */
  let lastTraining: TrainingSummary | null = null;
  /** 最近一次科目的教師唯讀匯出紀錄（只供下載覆核，不含任何寫入授權） */
  let lastExport: TrainingExportRecord | null = null;
  let demo: Autopilot | null = null;
  let countdownT = 0;
  let miniToggle: (() => void) | null = null;   // 結果畫面的收合／展開（快捷鍵 H）
  let replay: { samples: Sample[]; t: number; speed: number; playing: boolean; result: CourseResult; coloring: TrackColoring } | null = null;
  let raf = 0;
  /** 最近一次的輸入來源（存成長日誌時記錄操作方式） */
  let lastSource: { kind: 'keyboard' | 'adapter'; label: string } = { kind: 'keyboard', label: '鍵盤' };
  let last = performance.now();
  // 測試／快速預覽用：?reaSpeed=N 只加速「示範飛行」（1–40 倍），真人飛行永遠是實際時間
  const demoSpeed = Math.min(40, Math.max(1, Number(new URLSearchParams(location.search).get('reaSpeed')) || 1));

  // 2026-11-08：示範語音解說與槳葉聲音
  const narrator = new Narrator();
  const rotor = new RotorAudio();
  let narratedStep = -1;
  let captionTimer = 0;
  narrator.onText = (text) => {
    // 字幕只在「使用者打開字幕」或「瀏覽器不能發聲」時顯示，避免擋住無人機
    if (!prefs.captions && narrator.canSpeak) return;
    const cap = $('[data-rea-caption]');
    cap.textContent = `🎙️ ${text}`;
    cap.hidden = false;
    clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => { cap.hidden = true; }, Math.max(4000, text.length * 260));
  };
  const hideCaption = () => { clearTimeout(captionTimer); $('[data-rea-caption]').hidden = true; };

  // 2026-11-08：觸控搖桿狀態（美國手 Mode 2：左＝油門／轉向，右＝前後／左右）
  const touch: { l: StickXY; r: StickXY; down: Record<'l' | 'r', number | null> } = { l: { x: 0, y: 0 }, r: { x: 0, y: 0 }, down: { l: null, r: null } };
  const openLinkPanel = () => (document.querySelector<HTMLButtonElement>('[data-action="open-link"]'))?.click();
  // 操控盤：手指按下的位置就是搖桿中心（浮動中心），往外推就是打桿；半徑 56 像素
  const JOY_R = 56;
  root.querySelectorAll<HTMLElement>('[data-rea-joy]').forEach((zone) => {
    const side = zone.dataset.reaJoy as 'l' | 'r';
    const ring = zone.querySelector<HTMLElement>('[data-rea-ring]')!;
    let origin = { x: 0, y: 0 };
    zone.addEventListener('pointerdown', (e) => {
      if (!prefs.touchSticks || demo || touch.down[side] !== null) return;
      e.preventDefault();
      touch.down[side] = e.pointerId;
      zone.setPointerCapture?.(e.pointerId);
      rotor.unlock();
      const z = zone.getBoundingClientRect();
      origin = { x: e.clientX, y: e.clientY };
      // 圓圈移到手指位置（不超出區塊）
      ring.style.left = `${Math.min(z.width - JOY_R, Math.max(JOY_R, e.clientX - z.left))}px`;
      ring.style.top = `${Math.min(z.height - JOY_R - 24, Math.max(JOY_R, e.clientY - z.top))}px`;
      zone.classList.add('active');
      touch[side] = { x: 0, y: 0 };
    });
    zone.addEventListener('pointermove', (e) => {
      if (touch.down[side] !== e.pointerId) return;
      touch[side] = touchToStick(e.clientX - origin.x, e.clientY - origin.y, JOY_R);
    });
    const up = (e: PointerEvent) => {
      if (touch.down[side] !== e.pointerId) return;
      touch.down[side] = null;
      touch[side] = { x: 0, y: 0 }; // 放開回中：油門 0.5＝保持高度，其他歸零
      ring.style.left = '';
      ring.style.top = '';
      zone.classList.remove('active');
    };
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
  });

  // 「怎麼操控」教學（第一次用觸控搖桿時自動出現，之後可按「❓ 怎麼操控」再看）
  const TOUR_KEY = 'fde-rea-touch-tour-v1';
  let tourPage = 0;
  const renderTour = () => {
    const pg = TOUR[tourPage];
    $('[data-rea-tour-pic]').innerHTML = tourSvg(pg);
    $('[data-rea-tour-h]').textContent = pg.title;
    $('[data-rea-tour-text]').textContent = pg.text;
    $('[data-rea-tour-n]').textContent = `${tourPage + 1} / ${TOUR.length}`;
    $<HTMLButtonElement>('[data-rea-tour-prev]').hidden = tourPage === 0;
    $('[data-rea-tour-next]').textContent = tourPage === TOUR.length - 1 ? '開始練習' : '下一步';
  };
  const openTour = () => { tourPage = 0; renderTour(); $('[data-rea-tour]').hidden = false; };
  const closeTour = () => {
    $('[data-rea-tour]').hidden = true;
    try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* 無痕模式：下次再顯示也沒關係 */ }
  };
  const maybeTour = () => {
    let seen = false;
    try { seen = localStorage.getItem(TOUR_KEY) === '1'; } catch { /* 忽略 */ }
    if (!seen && prefs.touchSticks) openTour();
  };
  $('[data-rea-help]').addEventListener('click', openTour);
  $('[data-rea-tour-skip]').addEventListener('click', closeTour);
  $('[data-rea-tour-prev]').addEventListener('click', () => { tourPage = Math.max(0, tourPage - 1); renderTour(); });
  $('[data-rea-tour-next]').addEventListener('click', () => {
    if (tourPage >= TOUR.length - 1) { closeTour(); return; }
    tourPage += 1;
    renderTour();
  });

  // ---------- 示範播放（2026-11-08） ----------
  let demoPlay: { t: number; dur: number; speed: number; playing: boolean; lastIdx: number; stepT: number[] } | null = null;
  const demoBar = $('[data-rea-demobar]');
  const DEMO_SPEEDS = [1, 1.5, 3, 6];
  const markLabel = (label: string): string => {
    if (label.startsWith('起飛')) return '起飛';
    const m = label.match(/(P\d|H)(?!.*(P\d|H))/);
    return m ? m[1] : '';
  };
  function renderDemoBar(): void {
    if (!demoPlay || !session) return;
    $('[data-rea-db-name]').textContent = subject().name;
    $('[data-rea-db-play]').textContent = demoPlay.playing ? '⏸ 暫停' : '▶ 播放';
    root.querySelectorAll<HTMLElement>('[data-rea-db-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.reaDbSpeed) === demoPlay!.speed));
    // 進度條上的步驟標記（角錐、H、起飛），太擠的就省略
    let lastPct = -100;
    let lastLab = '';
    $('[data-rea-db-marks]').innerHTML = subject().steps.map((st, i) => {
      const lab = markLabel(st.label);
      const pct = (demoPlay!.stepT[i] / demoPlay!.dur) * 100;
      if (!lab || lab === lastLab || !Number.isFinite(pct) || pct - lastPct < 7) return '';
      lastPct = pct;
      lastLab = lab;
      return `<span style="left:${pct.toFixed(1)}%">${lab}</span>`;
    }).join('');
  }
  function seekDemo(t: number): void {
    if (!demoPlay || !session) return;
    demoPlay.t = Math.max(0, Math.min(demoPlay.dur, t));
    const upto = session.samples.filter((smp) => smp.t <= demoPlay!.t);
    scene.setTrailFromSamples(upto);
    // 拖曳後：從目前這一步重新開始解說
    narrator.stop();
    const smp = sampleAt(session.samples, demoPlay.t);
    demoPlay.lastIdx = smp ? smp.stepIndex : -1;
    narratedStep = demoPlay.lastIdx;
  }
  $('[data-rea-db-play]').addEventListener('click', () => {
    if (!demoPlay) return;
    if (!demoPlay.playing && demoPlay.t >= demoPlay.dur - 0.05) seekDemo(0);
    demoPlay.playing = !demoPlay.playing;
    if (!demoPlay.playing) narrator.stop();
    rotor.unlock();
    renderDemoBar();
  });
  root.querySelectorAll<HTMLElement>('[data-rea-db-speed]').forEach((b) => b.addEventListener('click', () => {
    if (!demoPlay) return;
    demoPlay.speed = Number(b.dataset.reaDbSpeed);
    if (demoPlay.speed > 1.5) narrator.stop(); // 快轉時不念解說
    renderDemoBar();
  }));
  $<HTMLInputElement>('[data-rea-db-seek]').addEventListener('input', (e) => {
    if (!demoPlay) return;
    seekDemo((Number((e.target as HTMLInputElement).value) / 1000) * demoPlay.dur);
  });
  $('[data-rea-db-exit]').addEventListener('click', () => restart());
  $('[data-rea-db-fly]').addEventListener('click', () => start(false));
  function hideDemoBar(): void {
    demoPlay = null;
    demoBar.hidden = true;
    root.classList.remove('rea-demoing');
  }

  // ---------- 趣味挑戰（2026-11-08） ----------
  let chSel: Challenge | null = null; // 目前選的挑戰（選了挑戰，「開始」就是開始挑戰）
  let chRun: ChallengeRun | null = null;
  let chCountdown = 0;
  function chIcon(ch: Challenge): string {
    // 卡片小圖：俯視目標位置（自行繪製）
    const pts = ch.targets;
    const xs = pts.map((t) => t.x), ys = pts.map((t) => t.y);
    const x0 = Math.min(-3, ...xs) - 2, x1 = Math.max(3, ...xs) + 2, y0 = Math.min(-2, ...ys) - 2, y1 = Math.max(...ys) + 2;
    const W = x1 - x0, H = y1 - y0, X = (x: number) => (x - x0).toFixed(1), Y = (y: number) => (y1 - y).toFixed(1);
    const path = ch.ordered ? `<path d="M${X(0)} ${Y(0)} ${pts.map((t) => `L${X(t.x)} ${Y(t.y)}`).join(' ')}" fill="none" stroke="#1769aa" stroke-width="${(W / 60).toFixed(2)}" stroke-dasharray="${(W / 40).toFixed(2)}"/>` : '';
    const marks = pts.map((t, i) => t.kind === 'balloon'
      ? `<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="${(W / 22).toFixed(2)}" fill="#e63946"/>`
      : `<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="${(W / 26).toFixed(2)}" fill="none" stroke="${t.goal ? '#f4c430' : '#ff8c1a'}" stroke-width="${(W / 50).toFixed(2)}"/>${ch.ordered ? `<text x="${X(t.x)}" y="${(Number(Y(t.y)) + W / 70).toFixed(2)}" font-size="${(W / 24).toFixed(2)}" text-anchor="middle" fill="#17212b" font-weight="700">${i + 1}</text>` : ''}`).join('');
    const bg = ch.arena === 'cage' ? '#2f9e44' : '#c9cdd1';
    return `<svg viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" preserveAspectRatio="xMidYMid meet"><rect width="100%" height="100%" fill="${bg}"/>${path}<circle cx="${X(0)}" cy="${Y(0)}" r="${(W / 30).toFixed(2)}" fill="#fff"/>${marks}</svg>`;
  }
  function renderChallenges(): void {
    $('[data-rea-challenges]').innerHTML = CHALLENGES.map((ch) => `
      <button class="rea-subject${chSel?.id === ch.id ? ' on' : ''}" data-rea-ch="${ch.id}">
        <span class="rea-subj-pic">${chIcon(ch)}</span>
        <b>${esc(ch.name)}</b><small>${ch.arena === 'cage' ? '室內網籠' : '考場'}・${ch.targets.length} 個目標</small>
      </button>`).join('');
  }
  function stopChallenge(): void {
    chRun = null;
    scene.buildChallenge(null);
  }
  function startChallenge(ch: Challenge): void {
    endResult();
    hideDemoBar();
    session = null;
    demo = null;
    narrator.stop();
    hideCaption();
    chRun = new ChallengeRun(ch, AIRFRAMES[prefs.airframeId], prefs.mode, { ...prefs.wind });
    scene.buildField(ch.arena === 'cage' ? FIELD_CAGE : fieldOf('I'), challengeSubject(ch));
    scene.buildChallenge(ch);
    scene.buildDrone(AIRFRAMES[prefs.airframeId]);
    scene.clearTrail();
    phase = 'challenge';
    root.dataset.reaPhase = 'countdown';
    chCountdown = 3;
    stage.classList.remove('rea-demo');
    rotor.unlock();
    if (prefs.narration) narrator.speak(`${ch.name}挑戰。${ch.brief}`, true);
  }
  function showChallengeResult(): void {
    if (!chRun) return;
    const r = chRun.result();
    phase = 'result';
    root.dataset.reaPhase = 'result';
    rotor.silence();
    const stars = r.finished ? '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) : '';
    const box = $('[data-rea-result]');
    box.innerHTML = `
      <div class="rea-result-head"><b>${esc(chRun.ch.name)}</b>・趣味挑戰</div>
      <div class="rea-ch-result">
        ${r.finished ? `<p class="rea-ch-stars">${stars}</p><p>完成時間 <b>${fmt(r.timeS)}</b>（${r.timeS.toFixed(1)} 秒）${r.bumps ? `・撞網 ${r.bumps} 次（加罰 ${r.bumps * 2} 秒）` : ''}</p>`
          : `<p class="rea-ch-fail">挑戰中止：${esc(r.failure ?? '')}</p><p>完成 ${r.hits} / ${r.total} 個目標</p>`}
        <p class="rea-muted">三星：${chRun.ch.stars[0]} 秒內・兩星：${chRun.ch.stars[1]} 秒內・一星：${chRun.ch.stars[2]} 秒內</p>
      </div>
      <div class="rea-result-actions"><button class="rea-primary" data-rea-ch-again>再挑戰一次</button><button class="rea-secondary" data-rea-ch-close>回到準備</button></div>`;
    box.hidden = false;
    box.querySelector('[data-rea-ch-again]')!.addEventListener('click', () => { const ch = chRun!.ch; startChallenge(ch); box.hidden = true; });
    box.querySelector('[data-rea-ch-close]')!.addEventListener('click', () => { box.hidden = true; restart(); });
    if (prefs.narration) narrator.speak(r.finished ? `挑戰完成，花了${Math.round(r.timeS)}秒，得到${r.stars}顆星。` : `挑戰中止，${r.failure ?? ''}。`, true);
  }

  const subject = (): Subject => subjectById(prefs.subjectId) ?? SUBJECTS[3];

  // ---------- 側欄 ----------
  function renderFilter(): void {
    const opts: (License | 'all')[] = ['all', 'I2', 'I', 'G1', 'G2', 'G3'];
    $('[data-rea-filter]').innerHTML = opts.map((o) =>
      `<button class="rea-pill${prefs.license === o ? ' on' : ''}" data-rea-lic="${o}">${o === 'all' ? '全部' : o}</button>`).join('');
  }

  function renderSubjects(): void {
    const list = SUBJECTS.filter((s) => prefs.license === 'all' || s.licenses.includes(prefs.license as License));
    $('[data-rea-subjects]').innerHTML = list.map((s) => `
      <button class="rea-subject${s.id === prefs.subjectId ? ' on' : ''}" data-rea-pick="${s.id}" ${s.implemented ? '' : 'disabled'}>
        <span class="rea-subj-pic" data-rea-pic="${s.id}">${diagrams.get(s.id) ?? ''}</span>
        <b>${esc(s.name)}</b><small>${s.licenses.join('・')}${s.field === 'I2' ? '・小場地' : ''}${s.implemented ? '' : '・尚未實作'}</small>
      </button>`).join('');
    fillDiagrams(list);
  }

  // 2026-11-08：科目航線示意圖（背景試飛一次產生；一張一張做，避免手機卡頓）
  const diagrams = new Map<string, string>();
  let diagramTimer = 0;
  function fillDiagrams(list: Subject[]): void {
    clearTimeout(diagramTimer);
    const todo = list.filter((s) => !diagrams.has(s.id));
    const next = () => {
      const s = todo.shift();
      if (!s) return;
      try { diagrams.set(s.id, subjectSvg(s)); } catch { diagrams.set(s.id, ''); }
      const el = root.querySelector<HTMLElement>(`[data-rea-pic="${s.id}"]`);
      if (el) el.innerHTML = diagrams.get(s.id) ?? '';
      diagramTimer = window.setTimeout(next, 16);
    };
    diagramTimer = window.setTimeout(next, 50);
  }

  function renderAirframes(): void {
    $<HTMLInputElement>('[data-rea-af-fixed]').checked = prefs.airframeFixed;
    $('[data-rea-airframes]').innerHTML = Object.values(AIRFRAMES).map((a) => `
      <button class="rea-af${a.id === prefs.airframeId ? ' on' : ''}" data-rea-af="${a.id}"><b>${a.name}</b><small>${a.detail}</small></button>`).join('');
  }

  function renderSettings(): void {
    const w = prefs.wind;
    $<HTMLSelectElement>('[data-rea-wind-from]').value = w.from;
    $<HTMLInputElement>('[data-rea-wind-level]').value = String(w.level);
    $('[data-rea-wind-level-out]').textContent = `${w.level} 級（約 ${levelToSpeed(w.level)} m/s）`;
    $<HTMLInputElement>('[data-rea-wind-gust]').value = String(w.gust);
    $('[data-rea-wind-gust-out]').textContent = w.gust ? `${w.gust}` : '沒有';
    $<HTMLSelectElement>('[data-rea-wind-sway]').value = w.sway;
    $<HTMLSelectElement>('[data-rea-sunny]').value = prefs.sunny ? '1' : '0';
    $<HTMLSelectElement>('[data-rea-hour]').value = String(prefs.hour);
    $<HTMLSelectElement>('[data-rea-facing]').value = String(prefs.facingDeg);
    $<HTMLSelectElement>('[data-rea-stick-mode]').value = prefs.stickMode;
    $<HTMLSelectElement>('[data-rea-excam]').value = prefs.examineeCam;
    $<HTMLSelectElement>('[data-rea-quality-select]').value = prefs.quality;
    $<HTMLInputElement>('[data-rea-show-sticks]').checked = prefs.showSticks;
    $<HTMLInputElement>('[data-rea-show-hud]').checked = prefs.showHud;
    $<HTMLInputElement>('[data-rea-narration]').checked = prefs.narration;
    $<HTMLInputElement>('[data-rea-rotor-sound]').checked = prefs.rotorSound;
    $<HTMLInputElement>('[data-rea-captions]').checked = prefs.captions;
    root.querySelectorAll<HTMLElement>('[data-rea-input]').forEach((b) => b.classList.toggle('on', prefs.usbPad
      ? b.dataset.reaInput === 'usb'
      : (b.dataset.reaInput === 'touch') === prefs.touchSticks && b.dataset.reaInput !== 'link' && b.dataset.reaInput !== 'usb'));
    $('[data-rea-usb]').hidden = !prefs.usbPad;
    if (prefs.usbPad) usbPanel.refresh();
    root.classList.toggle('rea-touchmode', prefs.touchSticks);
    $('[data-rea-deck]').hidden = !prefs.touchSticks;
    root.querySelectorAll<HTMLElement>('[data-rea-seg-mode] button').forEach((b) => b.classList.toggle('on', b.dataset.v === prefs.mode));
    if (!prefs.captions) hideCaption();
    narrator.enabled = prefs.narration;
    rotor.enabled = prefs.rotorSound;
    if (!prefs.narration) { narrator.stop(); hideCaption(); }
    if (!prefs.rotorSound) rotor.silence();
    $('[data-rea-voice-name]').textContent = !narrator.canSpeak
      ? '這個瀏覽器不支援語音，示範時只顯示解說字幕。'
      : narrator.voiceName ? `解說聲音：${narrator.voiceName}` : '解說聲音：使用系統預設中文聲音（沒有找到台灣女聲）';
    const safety = levelToSpeed(w.level) >= 7.5 || levelToSpeed(w.level) + w.gust * 0.6 >= 10;
    $('[data-rea-safety]').textContent = safety ? '⚠️ 已達規範的安全宣告門檻（平均風 7.5 m/s 或陣風 10 m/s），實際考試時監評會做安全宣告。' : '';
    scene.examineeCam = prefs.examineeCam;
    prefs.quality = scene.setQuality(prefs.quality);
    scene.setSun({ hour: prefs.hour, facingDeg: prefs.facingDeg, sunny: prefs.sunny });
    // 觸控模式：打桿位置改顯示在下方操控盤，考場畫面不再放打桿框
    $('[data-rea-sticks]').hidden = !prefs.showSticks || prefs.touchSticks;
    $('[data-rea-hud]').hidden = !prefs.showHud;
    $<HTMLSelectElement>('[data-rea-engine-pick]').value = prefs.engine;
    $<HTMLInputElement>('[data-rea-pro-base]').value = prefs.proBase;
    $<HTMLInputElement>('[data-rea-pro-token]').value = prefs.proToken;
    root.querySelectorAll<HTMLElement>('[data-rea-pro-row]').forEach((el) => (el.hidden = prefs.engine !== 'physics_pro'));
  }

  /** 上方常駐的引擎標示（保真度聲明：WEB LITE 不得標示為高精度）。 */
  function renderEngineChip(): void {
    const labels = session?.labels ?? (prefs.engine === 'physics_pro'
      ? { display: 'PHYSICS PRO・ArduPilot SITL（尚未連線）', simulator_type: 'ardupilot_sitl', physics_model_version: '—', firmware_version: '—' }
      : { display: 'WEB LITE・瀏覽器簡化物理（非高精度）', simulator_type: 'web_lite', physics_model_version: 'rea-lite-1', firmware_version: 'none' });
    const el = $('[data-rea-engine]');
    el.textContent = labels.display;
    el.dataset.simulatorType = labels.simulator_type;
    el.title = `simulator_type=${labels.simulator_type}｜physics_model_version=${labels.physics_model_version}｜firmware_version=${labels.firmware_version}`;
  }

  function renderHeader(): void {
    const s = subject();
    $('[data-rea-title]').textContent = chSel ? `趣味挑戰・${chSel.name}` : `術科模擬器・${s.name}`;
    $('[data-rea-start]').textContent = chSel ? `開始挑戰・${chSel.name}` : `開始飛・${s.name}`;
    $('[data-rea-brief]').textContent = chSel ? chSel.brief : s.brief;
    $<HTMLButtonElement>('[data-rea-demo]').hidden = !!chSel;
    $<HTMLButtonElement>('[data-rea-deck-demo]').hidden = !!chSel;
    $('[data-rea-mode]').textContent = prefs.mode === 'position' ? '定位模式' : '姿態模式';
    $('[data-rea-view]').textContent = scene.view === 'drone' ? '飛機視角 V' : scene.view === 'top' ? '俯視 V' : '考生視角 V';
  }

  function refreshAll(): void {
    renderFilter();
    renderSubjects();
    renderChallenges();
    renderAirframes();
    renderSettings();
    renderHeader();
    renderEngineChip();
    savePrefs(prefs);
    if (phase === 'setup') prepareIdle();
  }

  /** 待機畫面：機體停在 H 上。 */
  function prepareIdle(): void {
    const s = subject();
    if (chSel) {
      scene.buildField(chSel.arena === 'cage' ? FIELD_CAGE : fieldOf('I'), challengeSubject(chSel));
      scene.buildChallenge(chSel);
    } else {
      scene.buildChallenge(null);
      scene.buildField(fieldOf(s.field), s);
    }
    scene.buildDrone(AIRFRAMES[prefs.airframeId]);
    scene.setDrone(0, 0, 0, 0, 0, 0, false, 0);
    scene.clearTrail();
    $('[data-rea-hint]').textContent = '選好科目與機型後按「開始飛」（Enter）。';
  }

  // ---------- 事件 ----------
  /**
   * 換科目／機型／模式前先結束目前這趟（飛行中、倒數中、評等畫面都一樣），回到準備狀態。
   * 2026-11-08：原本飛行中會直接忽略點擊，使用者以為「點不了」；評等畫面換科目時 3D 考場也沒更新。
   */
  function stopForChange(): void {
    const wasActive = phase !== 'setup';
    training?.cancel();
    session?.dispose();
    session = null;
    clearAttachObservation();
    demo = null;
    phase = 'setup';
    root.dataset.reaPhase = 'setup';
    $('[data-rea-countdown]').textContent = '';
    stage.classList.remove('rea-demo');
    hideDemoBar();
    chRun = null;
    narrator.stop();
    hideCaption();
    rotor.silence();
    endResult();
    if (wasActive) $('[data-rea-hint]').textContent = '已結束上一趟，換好後按「開始飛」。';
  }

  /** 這裡只清除測試證據欄位；絕不攜帶任何控制能力。 */
  function clearAttachObservation(): void {
    const d = scene.renderer.domElement.dataset;
    for (const key of ['reaAuthoritySample', 'reaAuthorityPositionEnu', 'reaAuthorityAttitudeDeg',
      'reaAuthorityMode', 'reaAuthorityArmed', 'reaAuthorityMission', 'reaAuthoritySourceAt',
      'reaAuthorityReceivedAt', 'reaAuthorityLink']) delete d[key];
  }

  root.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    const pick = t.closest<HTMLElement>('[data-rea-pick]');
    if (pick) {
      stopForChange();
      prefs.subjectId = pick.dataset.reaPick!;
      chSel = null;
      if (!prefs.airframeFixed) prefs.airframeId = subject().defaultAirframe;
      refreshAll();
      return;
    }
    const chPick = t.closest<HTMLElement>('[data-rea-ch]');
    if (chPick) {
      stopForChange();
      chSel = challengeById(chPick.dataset.reaCh!) ?? null;
      refreshAll();
      return;
    }
    const lic = t.closest<HTMLElement>('[data-rea-lic]');
    if (lic) { prefs.license = lic.dataset.reaLic as Prefs['license']; refreshAll(); return; }
    const af = t.closest<HTMLElement>('[data-rea-af]');
    if (af) { stopForChange(); prefs.airframeId = af.dataset.reaAf as AirframeId; refreshAll(); return; }
    const tab = t.closest<HTMLElement>('[data-rea-tab]');
    if (tab) {
      root.querySelectorAll<HTMLElement>('[data-rea-tab]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
      root.querySelectorAll<HTMLElement>('[data-rea-pane]').forEach((p) => (p.hidden = p.dataset.reaPane !== tab.dataset.reaTab));
      return;
    }
  });
  $('[data-rea-mode]').addEventListener('click', () => {
    stopForChange();
    prefs.mode = prefs.mode === 'position' ? 'attitude' : 'position';
    refreshAll();
  });
  $<HTMLInputElement>('[data-rea-af-fixed]').addEventListener('change', (e) => { prefs.airframeFixed = (e.target as HTMLInputElement).checked; refreshAll(); });
  const bindSetting = (sel: string, apply: (v: string, el: HTMLInputElement) => void) => {
    const element = $(sel);
    const update = (e: Event) => { const el = e.target as HTMLInputElement; apply(el.value, el); refreshAll(); };
    element.addEventListener('input', update);
    // 下拉選單必須主動發布已確定的變更；
    // 有些瀏覽器在程式化選取時不會觸發 input 事件。
    if (element instanceof HTMLSelectElement) element.addEventListener('change', update);
  };
  bindSetting('[data-rea-wind-from]', (v) => (prefs.wind.from = v as WindFrom));
  bindSetting('[data-rea-wind-level]', (v) => (prefs.wind.level = Number(v)));
  bindSetting('[data-rea-wind-gust]', (v) => (prefs.wind.gust = Number(v)));
  bindSetting('[data-rea-wind-sway]', (v) => (prefs.wind.sway = v as WindSettings['sway']));
  bindSetting('[data-rea-sunny]', (v) => (prefs.sunny = v === '1'));
  bindSetting('[data-rea-hour]', (v) => (prefs.hour = Number(v)));
  bindSetting('[data-rea-facing]', (v) => (prefs.facingDeg = Number(v)));
  bindSetting('[data-rea-stick-mode]', (v) => (prefs.stickMode = v as StickMode));
  bindSetting('[data-rea-excam]', (v) => (prefs.examineeCam = v as ExamineeCam));
  bindSetting('[data-rea-quality-select]', (v) => (prefs.quality = v as RenderQuality));
  bindSetting('[data-rea-show-sticks]', (_v, el) => (prefs.showSticks = el.checked));
  bindSetting('[data-rea-show-hud]', (_v, el) => (prefs.showHud = el.checked));
  bindSetting('[data-rea-narration]', (_v, el) => (prefs.narration = el.checked));
  bindSetting('[data-rea-rotor-sound]', (_v, el) => (prefs.rotorSound = el.checked));
  bindSetting('[data-rea-captions]', (_v, el) => (prefs.captions = el.checked));
  bindSetting('[data-rea-engine-pick]', (v) => { stopForChange(); prefs.engine = v as EngineKind; });
  $('[data-rea-pro-base]').addEventListener('change', (e) => { prefs.proBase = (e.target as HTMLInputElement).value.trim().replace(/\/+$/, ''); savePrefs(prefs); });
  $('[data-rea-pro-token]').addEventListener('change', (e) => { prefs.proToken = (e.target as HTMLInputElement).value; savePrefs(prefs); });
  root.querySelectorAll<HTMLElement>('[data-rea-fault]').forEach((b) => b.addEventListener('click', () => {
    if (session instanceof SitlEngine) session.injectFault(b.dataset.reaFault as 'gps_loss' | 'gps_restore');
  }));
  $('[data-rea-reset-prefs]').addEventListener('click', () => { Object.assign(prefs, { ...DEFAULT_PREFS, wind: { ...DEFAULT_WIND }, subjectId: prefs.subjectId }); refreshAll(); });

  root.querySelectorAll<HTMLElement>('[data-rea-input]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.reaInput;
    if (v === 'link') { openLinkPanel(); return; }
    if (v === 'usb') {
      if (!prefs.usbPad) prefs.usbPrevTouch = prefs.touchSticks;
      prefs.usbPad = true;
      prefs.touchSticks = false;
      refreshAll();
      return;
    }
    prefs.usbPad = false;
    prefs.touchSticks = v === 'touch';
    refreshAll();
    maybeTour();
    // 手機：選好後捲回飛行畫面
    if (prefs.touchSticks) stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $('[data-rea-src]').addEventListener('click', () => openLinkPanel());
  $('[data-rea-deck-start]').addEventListener('click', () => start(false));
  $('[data-rea-deck-demo]').addEventListener('click', () => start(true));
  root.querySelectorAll<HTMLElement>('[data-rea-seg-mode] button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.v === prefs.mode) return;
    stopForChange();
    prefs.mode = b.dataset.v as FlightMode;
    refreshAll();
  }));
  $('[data-rea-start]').addEventListener('click', () => start(false));
  $('[data-rea-demo]').addEventListener('click', () => start(true));
  $('[data-rea-restart]').addEventListener('click', () => restart());
  $('[data-rea-view]').addEventListener('click', () => cycleView());
  $('[data-rea-full]').addEventListener('click', () => toggleFull());

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.closest('input,select,textarea')) return;
    if (e.key === 'Enter' && phase === 'setup') start(false);
    else if (e.key === 'Backspace') { e.preventDefault(); restart(); }
    else if (e.key === 'v' || e.key === 'V') cycleView();
    else if (e.key === 'g' || e.key === 'G') toggleFull();
    else if ((e.key === 'h' || e.key === 'H') && phase === 'result') miniToggle?.();   // 回放時收合／展開評等表
  };
  window.addEventListener('keydown', onKey);
  // 唯讀 ticket 飛行中續發：只在 attach 模式有效；身分與效期由 SitlEngine 再次驗證，伺服器也會獨立驗證
  window.addEventListener(READ_ATTACHMENT_RENEW_EVENT, (ev) => {
    const next = parseReadAttachment((ev as CustomEvent<unknown>).detail);
    const ok = !!next && session instanceof SitlEngine && session.renewReadAttachment(next);
    // 只給測試讀取的續發結果：不含 ticket
    root.dataset.reaReadRenewals = String(Number(root.dataset.reaReadRenewals ?? 0) + (ok ? 1 : 0));
    if (!ok) root.dataset.reaReadRenewRejected = String(Number(root.dataset.reaReadRenewRejected ?? 0) + 1);
  });

  function cycleView(): void {
    scene.view = scene.view === 'examinee' ? 'drone' : scene.view === 'drone' ? 'top' : 'examinee';
    renderHeader();
  }

  function toggleFull(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen?.().catch(() => undefined);
  }

  // ---------- 飛行流程 ----------
  function start(isDemo: boolean): void {
    if (chSel && !isDemo) { startChallenge(chSel); return; }
    stopChallenge();
    const s = subject();
    if (!s.implemented) return;
    endResult();
    session?.dispose();
    clearAttachObservation();
    const opts = { subject: s, airframeId: prefs.airframeId, mode: isDemo ? 'position' as const : prefs.mode, wind: { ...prefs.wind } };
    // 示範固定用 WEB LITE（自動駕駛依簡化物理設計）；真人飛行依設定選引擎
    const usePro = !isDemo && prefs.engine === 'physics_pro';
    // 僅由受控測試 Runner 注入的一次性短效 read ticket 會在此消費；
    // 它不會寫入偏好，也不會把 Gateway 管理 token 帶入 attach 模式。
    const attach = usePro ? consumeExternalReadAttachment(window.sessionStorage) : undefined;
    session = usePro
      ? new SitlEngine(opts, { base: prefs.proBase || 'http://127.0.0.1:8200', token: prefs.proToken, facingDeg: prefs.facingDeg, attach })
      : new FlightSession(opts);
    // 只有受控 Runner 注入的唯讀 attach 才建立訓練證據轉接器（沒有任何控制介面）
    // 只有受控 Runner 注入的唯讀 attach 才建立訓練證據管線（沒有任何控制介面）
    training?.cancel();
    training = attach ? TrainingEvidencePipeline.forSubject(s.id, attach, 3_000, prefs.facingDeg) : null;
    lastFedSample = 0;
    lastTraining = null;
    lastExport = null;
    demo = isDemo ? new Autopilot(AIRFRAMES[prefs.airframeId]) : null;
    hideDemoBar();
    if (isDemo && demo) {
      // 背景把整個科目先飛完（同一套物理與評等），再依時間播放，才能暫停、變速、拖曳
      const ap = demo;
      // 示範固定 WEB LITE（usePro 排除示範），這裡一定是 FlightSession
      if (!(session instanceof FlightSession)) throw new Error('示範只支援 WEB LITE');
      const sess = session;
      const maxSteps = Math.round((8 * 60) / PHYSICS_DT);
      for (let i = 0; i < maxSteps && !sess.done; i++) sess.stepOnce(ap.command(sess.runner, sess.state));
      const stepT = s.steps.map((_st, i) => sess.samples.find((smp) => smp.stepIndex >= i)?.t ?? sess.t);
      demoPlay = { t: 0, dur: sess.t, speed: DEMO_SPEEDS.includes(demoSpeed) ? demoSpeed : demoSpeed > 1 ? demoSpeed : 1, playing: true, lastIdx: -1, stepT };
      (prefs.touchSticks ? $('[data-rea-deck]') : stage).appendChild(demoBar);
      demoBar.hidden = false;
      root.classList.add('rea-demoing');
      renderDemoBar();
    }
    scene.buildField(fieldOf(s.field), s);
    scene.buildDrone(AIRFRAMES[prefs.airframeId]);
    scene.clearTrail();
    // 示範固定 WEB LITE（背景試飛後播放）；PHYSICS PRO 先進 preparing 等 SITL 就緒
    phase = isDemo ? 'demo' : usePro ? 'preparing' : 'countdown';
    root.dataset.reaPhase = isDemo ? 'flying' : phase;
    countdownT = isDemo ? 0 : 3;
    renderEngineChip();
    stage.classList.toggle('rea-demo', isDemo);
    // 使用者剛按了按鈕：此時才能喚醒音訊（瀏覽器規定）
    rotor.unlock();
    narratedStep = -1;
    narrator.stop();
    hideCaption();
    // 加速示範（自動化測試用）不念解說
    if (isDemo && demoPlay && demoPlay.speed <= 1.5) narrator.speak(introNarration(s), true);
  }

  function restart(): void {
    if (phase === 'setup') return;
    training?.cancel();
    session?.dispose();
    session = null;
    clearAttachObservation();
    demo = null;
    phase = 'setup';
    $('[data-rea-countdown]').textContent = '';
    stage.classList.remove('rea-demo');
    hideDemoBar();
    chRun = null;
    narrator.stop();
    hideCaption();
    rotor.silence();
    endResult();
    prepareIdle();
  }

  function finish(): void {
    if (!session) return;
    const result = session.result();
    if (training) {
      training.finish(result);
      lastTraining = training.summary();
      lastExport = buildTrainingExport(training, subject().id);
      root.dataset.reaTrainingStatus = lastTraining.status;
    }
    phase = 'result';
    root.dataset.reaPhase = 'result';
    replay = { samples: session.samples, t: 0, speed: 1, playing: false, result, coloring: 'time' };
    scene.setTrailFromSamples(session.samples);
    showResult();
    rotor.silence();
    const demoNarrate = !!demoPlay && demoPlay.speed <= 1.5;
    hideDemoBar();
    if (demo && demoNarrate) narrator.speak(result.failure ? '示範結束。' : '示範完成。接下來換你試試看，按「開始飛」就可以練習這個科目。');
    // 真人飛完（示範不算）：沿用既有機制，已登入學員時把成績摘要存入成長日誌「模擬練飛紀錄」
    // 唯讀 attach（training 存在）不是學員操作，絕不寫入成績
    if (!demo && !training) {
      const s = subject();
      void syncPractice({
        mode: 'exam',
        title: `術科模擬・${s.name}`,
        grade: TIER_LABELS[result.grade],
        passed: !result.failure && result.finished,
        duration_seconds: Math.round(result.durationS),
        input_source: normalizeInputSource(lastSource.kind, lastSource.label),
        summary: {
          subject: s.id, airframe: session.opts.airframeId, mode: session.opts.mode,
          wind_mps: levelToSpeed(session.opts.wind.level), failure: result.failure,
          steps: result.steps.map((st) => ({ label: st.label, grade: TIER_LABELS[st.tier] })),
          note: '練習評等，非民航局官方評分',
          simulator_type: session.labels.simulator_type,
          physics_model_version: session.labels.physics_model_version,
          firmware_version: session.labels.firmware_version,
        },
      }).then(showPracticeToast);
    }
  }

  function endResult(): void {
    replay = null;
    const box = $('[data-rea-result]');
    box.hidden = true;
    box.innerHTML = '';
  }

  /** 標準化指令 + 日本手換軸（只對實體遙控器；手機與原子筆固定為美國手）。 */
  function pilotCommand(): Command {
    const r = input.tick();
    const c = r.command;
    let cmd: Command = { throttle: c.throttle, pitch: c.pitch, roll: c.roll, yaw: c.yaw };
    const isGamepad = r.source.kind === 'adapter' && r.source.adapterId === input.gamepad.id;
    if (prefs.stickMode === 'mode1' && isGamepad) {
      cmd = { ...cmd, throttle: 0.5 + c.pitch / 2, pitch: (c.throttle - 0.5) * 2 };
    }
    const src = $('[data-rea-src]');
    let label = r.source.kind === 'adapter' ? r.source.label : '鍵盤';
    lastSource = { kind: r.source.kind, label };
    if (prefs.touchSticks && r.source.kind === 'keyboard') {
      const t = sticksToCommand(touch.l, touch.r);
      cmd = { throttle: t.throttle, pitch: t.pitch, roll: t.roll, yaw: t.yaw };
      label = '觸控搖桿';
      // 成長日誌的操作方式欄位：用手機操作一律記為「手機遙控器」
      lastSource = { kind: 'adapter', label: '手機遙控器' };
    }
    // 2026-12-11：選了 USB 遙控器且已連線 → 改用 gamepadInput.js 的輸出（其他模式完全不經過這裡）
    if (prefs.usbPad && usbPad.connected) {
      cmd = usbPad.read();
      label = 'USB 遙控器';
      lastSource = { kind: 'adapter', label: '實體遙控器' };
    } else if (prefs.usbPad) {
      label = `${label}（等待 USB 遙控器）`;
    }
    if (src.textContent !== `輸入：${label}`) src.textContent = `輸入：${label}`;
    const now = $('[data-rea-input-now]');
    if (now.textContent !== `目前：${label}`) now.textContent = `目前：${label}`;
    return cmd;
  }

  // ---------- 評等與回放 ----------
  /** 教師檢視表格：證據過多時只列前 20 與後 20 筆，完整內容在 JSON */
  function teacherRows(rec: TrainingExportRecord): string {
    const all = rec.run.samples;
    const pick = all.length > 40 ? [...all.slice(0, 20), null, ...all.slice(-20)] : all;
    return pick.map((x) => x === null
      ? `<tr><td colspan="6">…（中間 ${all.length - 40} 筆略，完整見 JSON）</td></tr>`
      : `<tr><td>${x.localSequence ?? x.sampleId}</td><td>${x.position.x.toFixed(2)}</td><td>${x.position.y.toFixed(2)}</td><td>${x.position.altitudeM.toFixed(2)}</td><td>${esc(x.missionState)}</td><td>${esc(x.safetyEvents.join('、'))}</td></tr>`).join('');
  }

  function showResult(): void {
    if (!replay) return;
    const r = replay.result;
    const s = subject();
    const box = $('[data-rea-result]');
    // 沒有完成任何步驟，或訓練證據鏈 INVALID（例如遙測過期）時，不得顯示任何等級，避免空資料被誤讀為高分
    const ungraded = r.steps.length === 0 || lastTraining?.status === 'INVALID';
    const rows = r.steps.map((st) => `
      <tr class="t${st.tier}"><td>${esc(st.label)}</td><td><b>${TIER_LABELS[st.tier]}</b></td>
      <td>${st.metrics.map((m) => `<span class="m t${m.tier}">${esc(m.label)} ${m.value}${m.unit}</span>`).join('')}</td>
      <td><button class="rea-link" data-rea-seek="${st.startT}">看這段</button></td></tr>`).join('');
    const markers = r.steps.map((st) => `<i style="left:${(st.startT / Math.max(r.durationS, 1)) * 100}%" title="${esc(st.label)}"></i>`).join('');
    box.innerHTML = `
      <div class="rea-result-head">
        <div><small>練習評等</small>${ungraded ? '<div class="rea-grade" data-rea-ungraded>未評等</div>' : `<div class="rea-grade t${r.grade}">${TIER_LABELS[r.grade]}</div>`}</div>
        <div class="rea-result-meta">
          <b>${esc(s.name)}</b>・${AIRFRAMES[session?.opts.airframeId ?? prefs.airframeId].name}・${session?.opts.mode === 'position' ? '定位' : '姿態'}模式${demo ? '・示範' : ''}<br>
          全程 ${Math.round(r.durationS)} 秒・風 ${levelToSpeed(prefs.wind.level)} m/s${r.failure ? `<br><span class="rea-fail">❌ ${esc(r.failure)}</span>` : ''}
          <br><span class="rea-engine-line" data-rea-result-engine>${esc(session?.labels.display ?? '')}｜simulator_type=${esc(session?.labels.simulator_type ?? '')}｜physics_model_version=${esc(session?.labels.physics_model_version ?? '')}｜firmware_version=${esc(session?.labels.firmware_version ?? '')}</span>
        </div>
        <div class="rea-result-btns"><button class="rea-primary" data-rea-again>再飛一次</button><button class="rea-secondary" data-rea-close>換科目</button></div>
      </div>
      <p class="rea-disclaimer">${esc(r.disclaimer)}</p>
      ${lastTraining ? `<p class="rea-training" data-rea-training-summary>訓練模板：${esc(lastTraining.taskName)}｜狀態 <b>${lastTraining.status}</b>${lastTraining.reason ? `（${esc(lastTraining.reason)}）` : ''}｜證據 ${lastTraining.sampleCount} 筆（瀏覽器端序號）｜安全事件 ${lastTraining.score.safetyEvents}｜<b>${lastTraining.score.recommendation}</b>｜${lastTraining.classification}，非官方評分</p>` : ''}
      ${lastExport ? `<details class="rea-teacher" data-rea-teacher-view>
        <summary>教師唯讀檢視（${lastExport.run.samples.length} 筆證據）</summary>
        <p class="rea-disclaimer">唯讀：本頁不提供教師核可功能（Gateway 沒有教師寫入端點）。下載 JSON 後由教師另行覆核。</p>
        <table class="rea-table"><thead><tr><th>序號（瀏覽器端）</th><th>東 m</th><th>北 m</th><th>高 m</th><th>模式</th><th>安全事件</th></tr></thead><tbody>
        ${teacherRows(lastExport)}
        </tbody></table>
        <button class="rea-secondary" data-rea-export-json>下載訓練證據 JSON</button>
      </details>` : ''}
      <div class="rea-result-body">
        <div class="rea-track">
          <canvas width="360" height="300" data-rea-track></canvas>
          <label>軌跡上色 <select data-rea-coloring><option value="time">照時間</option><option value="cross">照偏離航線</option><option value="heading">照機頭偏差</option></select></label>
        </div>
        <div class="rea-table-wrap"><table class="rea-table"><thead><tr><th>步驟</th><th>評等</th><th>指標</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="4">沒有完成任何步驟</td></tr>'}</tbody></table></div>
      </div>
      <div class="rea-replay">
        <button class="rea-chip rea-mini-btn" data-rea-mini title="收合評等表，只留回放列看 3D 畫面（快捷鍵 H）">⤓ 收合看畫面</button>
        <button class="rea-chip" data-rea-play>▶ 回放</button>
        ${[1, 1.5, 3, 6].map((x) => `<button class="rea-chip${x === 1 ? ' on' : ''}" data-rea-speed="${x}">×${x}</button>`).join('')}
        <div class="rea-scrub"><input type="range" min="0" max="${r.durationS.toFixed(2)}" step="0.05" value="0" data-rea-scrub><div class="rea-markers">${markers}</div></div>
        <span data-rea-time>00:00 / ${fmt(r.durationS)}</span>
      </div>`;
    box.hidden = false;
    box.classList.remove('mini');
    // 回放時評等表會擋住 3D 畫面：可收合成只剩回放列（按「看這段」或開始回放時自動收合）
    const setMini = (on: boolean): void => {
      box.classList.toggle('mini', on);
      const b = box.querySelector('[data-rea-mini]');
      if (b) b.textContent = on ? '📋 展開評等' : '⤓ 收合看畫面';
    };
    box.querySelector('[data-rea-mini]')!.addEventListener('click', () => setMini(!box.classList.contains('mini')));
    miniToggle = () => setMini(!box.classList.contains('mini'));
    box.querySelector('[data-rea-export-json]')?.addEventListener('click', () => {
      if (!lastExport) return;
      // 純前端下載：不送出任何網路請求
      const blob = new Blob([JSON.stringify(lastExport, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = trainingExportFilename(lastExport);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1_000);
    });
    box.querySelector('[data-rea-again]')!.addEventListener('click', () => start(!!demo));
    box.querySelector('[data-rea-close]')!.addEventListener('click', () => restart());
    box.querySelector('[data-rea-play]')!.addEventListener('click', () => {
      rotor.unlock(); // 回放時也有槳葉聲音
      if (!replay) return;
      if (replay.t >= r.durationS - 0.05) replay.t = 0;
      replay.playing = !replay.playing;
      if (replay.playing) setMini(true);
      updateReplayUi();
    });
    box.querySelectorAll<HTMLElement>('[data-rea-speed]').forEach((b) => b.addEventListener('click', () => {
      if (!replay) return;
      replay.speed = Number(b.dataset.reaSpeed);
      box.querySelectorAll('[data-rea-speed]').forEach((x) => x.classList.toggle('on', x === b));
    }));
    box.querySelector<HTMLInputElement>('[data-rea-scrub]')!.addEventListener('input', (e) => {
      if (!replay) return;
      replay.t = Number((e.target as HTMLInputElement).value);
      replay.playing = false;
      updateReplayUi();
    });
    box.querySelectorAll<HTMLElement>('[data-rea-seek]').forEach((b) => b.addEventListener('click', () => {
      if (!replay) return;
      replay.t = Number(b.dataset.reaSeek);
      replay.playing = true;
      setMini(true);
      updateReplayUi();
    }));
    box.querySelector<HTMLSelectElement>('[data-rea-coloring]')!.addEventListener('change', (e) => {
      if (!replay) return;
      replay.coloring = (e.target as HTMLSelectElement).value as TrackColoring;
      paintTrack();
    });
    paintTrack();
    updateReplayUi();
  }

  function paintTrack(): void {
    if (!replay) return;
    const cv = root.querySelector<HTMLCanvasElement>('[data-rea-track]');
    if (cv) drawTrack(cv, fieldOf(subject().field), replay.samples, replay.coloring, replay.t, subject().track);
  }

  function updateReplayUi(): void {
    if (!replay) return;
    const box = $('[data-rea-result]');
    const scrub = box.querySelector<HTMLInputElement>('[data-rea-scrub]');
    if (scrub) scrub.value = String(replay.t);
    const time = box.querySelector('[data-rea-time]');
    if (time) time.textContent = `${fmt(replay.t)} / ${fmt(replay.result.durationS)}`;
    const play = box.querySelector('[data-rea-play]');
    if (play) play.textContent = replay.playing ? '⏸ 暫停' : '▶ 回放';
  }

  // ---------- 主迴圈 ----------
  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const hint = $('[data-rea-hint]');
    let cmd: Command = { throttle: 0.5, pitch: 0, roll: 0, yaw: 0 };

    if (phase === 'setup') {
      cmd = pilotCommand(); // 讓使用者在起飛前就看得到打桿位置、確認連線
    } else if (phase === 'preparing' && session) {
      // PHYSICS PRO：等 SITL 驗證、定位與解鎖完成後才開始倒數
      cmd = pilotCommand();
      hint.textContent = session.failed ? `⚠️ ${session.failed}` : session.statusText;
      renderEngineChip();
      // 唯讀 attach：Runner 已結束 Session（未飛行或飛行後才連上）→ 直接進結果畫面，提供教師唯讀檢視
      if (training && session instanceof SitlEngine && session.readOnlyLinkStatus === 'disconnected') {
        if (!training.terminal) training.sessionLost('Session 遺失（Gateway 已結束）');
        finish();
      } else if (session.ready) { phase = 'countdown'; countdownT = 3; }
    } else if (phase === 'countdown' && session) {
      cmd = pilotCommand();
      countdownT -= dt;
      $('[data-rea-countdown]').textContent = countdownT > 0 ? String(Math.ceil(countdownT)) : '';
      hint.textContent = '說「3、2、1、Go」：油門推高起飛';
      if (countdownT <= 0) { phase = 'flying'; $('[data-rea-countdown]').textContent = ''; }
    } else if (phase === 'flying' && session) {
      const sess = session;
      const ap = demo;
      // 每幀讀一次輸入，同一幀內的物理子步共用（避免每秒輪詢 120 次裝置）
      const userCmd = ap ? null : pilotCommand();
      if (ap) for (let k = 0; k < demoSpeed; k++) sess.advance(dt, (s) => ap.command(s.runner, s.state));
      else sess.advance(dt, () => userCmd!);
      cmd = sess.lastCmd;
      const st = sess.state;
      scene.pushTrail(st.x, st.y, st.h);
      const step = sess.runner.step;
      if (ap && demoSpeed === 1 && step && sess.runner.index !== narratedStep) {
        narratedStep = sess.runner.index;
        narrator.speak(stepNarration(step));
      }
      const holdLeft = step && step.kind === 'hold' ? '' : '';
      hint.textContent = sess.runner.returnCalled && step?.kind === 'emergency-return'
        ? '🚨 緊急返航！立刻停住，再飛回較近的八字內圈降落'
        : step ? `下一步：${step.label}${holdLeft}` : '完成';
      // 唯讀 attach（training 只在 attach 時存在）：飛行生命週期由 Mission Runner 擁有，
      // 本地課程判定不得提早結束畫面，否則權威遙測停止更新、訓練任務被提早轉為 COMPLETED/FAILED。
      if (training && sess instanceof SitlEngine) {
        if (sess.readOnlyLinkStatus === 'disconnected') finish();
      } else if (sess.failed) { training?.sessionLost(`Session 遺失：${sess.failed}`); hint.textContent = `⚠️ ${sess.failed}`; finish(); }
      else if (sess.done) finish();
    } else if (phase === 'challenge' && chRun) {
      const run = chRun;
      cmd = pilotCommand();
      if (chCountdown > 0) {
        chCountdown -= dt;
        $('[data-rea-countdown]').textContent = chCountdown > 0 ? String(Math.ceil(chCountdown)) : '';
        hint.textContent = '3、2、1，開始！左桿往上推起飛';
        if (chCountdown <= 0) root.dataset.reaPhase = 'flying';
      } else {
        run.advance(dt, cmd);
        const st = run.state;
        scene.pushTrail(st.x, st.y, st.h);
        const nx = run.next;
        hint.textContent = `目標 ${run.hits} / ${run.ch.targets.length}・${fmt(run.t)}${run.bumps ? `・撞網 ${run.bumps}` : ''}${nx >= 0 ? `・下一個：${run.ch.targets[nx].goal ? '球門' : `第 ${nx + 1} 個圈`}` : ''}`;
        if (run.finished) showChallengeResult();
      }
      const st = run.state;
      scene.setDrone(st.x, st.y, st.h, st.heading, st.pitchDeg, st.rollDeg, !st.landed, dt);
      scene.updateChallenge(run.hit, run.next);
      const hud = $('[data-rea-hud]');
      hud.textContent = `高度 ${st.h.toFixed(1)} m・速度 ${horizontalSpeed(st).toFixed(1)} m/s・機頭 ${Math.round(norm360(st.heading))}°`;
      hud.dataset.alt = st.h.toFixed(3);
      hud.dataset.x = st.x.toFixed(3);
      hud.dataset.y = st.y.toFixed(3);
    } else if (phase === 'demo' && session && demoPlay) {
      const dp = demoPlay;
      if (dp.playing) dp.t = Math.min(dp.dur, dp.t + dt * dp.speed);
      const smp = sampleAt(session.samples, dp.t);
      if (smp) {
        cmd = smp.cmd;
        scene.setDrone(smp.x, smp.y, smp.h, smp.heading, smp.pitchDeg, smp.rollDeg, smp.h > 0.02 || dp.t < dp.dur - 0.5, dt);
        if (dp.playing) scene.pushTrail(smp.x, smp.y, smp.h);
        const st = subject().steps[smp.stepIndex];
        hint.textContent = st ? `下一步：${st.label}` : '完成';
        $('[data-rea-db-step]').textContent = st?.label ?? '完成';
        // 換步驟時念解說（×1、×1.5 才念）
        if (dp.playing && dp.speed <= 1.5 && smp.stepIndex !== narratedStep && st) {
          narratedStep = smp.stepIndex;
          narrator.speak(stepNarration(st));
        }
        const hud = $('[data-rea-hud]');
        hud.textContent = `高度 ${smp.h.toFixed(1)} m・機頭 ${Math.round(norm360(smp.heading))}°`;
        hud.dataset.alt = smp.h.toFixed(3);
        hud.dataset.x = smp.x.toFixed(3);
        hud.dataset.y = smp.y.toFixed(3);
        hud.dataset.heading = smp.heading.toFixed(1);
      }
      $('[data-rea-db-time]').textContent = `${fmt(dp.t)} / ${fmt(dp.dur)}`;
      const seek = $<HTMLInputElement>('[data-rea-db-seek]');
      if (document.activeElement !== seek) seek.value = String(Math.round((dp.t / Math.max(0.01, dp.dur)) * 1000));
      if (dp.t >= dp.dur && dp.playing) finish();
    } else if (phase === 'result' && replay) {
      if (replay.playing) {
        replay.t = Math.min(replay.result.durationS, replay.t + dt * replay.speed);
        if (replay.t >= replay.result.durationS) replay.playing = false;
        updateReplayUi();
        paintTrack();
      }
      const smp = sampleAt(replay.samples, replay.t);
      if (smp) {
        cmd = smp.cmd;
        scene.setDrone(smp.x, smp.y, smp.h, smp.heading, smp.pitchDeg, smp.rollDeg, smp.h > 0.02, dt);
        hint.textContent = `回放：${subject().steps[smp.stepIndex]?.label ?? ''}`;
      }
    }

    if (session && phase !== 'result' && phase !== 'demo') {
      const st = session.state;
      const sampleId = session instanceof SitlEngine ? session.observation?.sampleId : undefined;
      scene.setDrone(st.x, st.y, st.h, st.heading, st.pitchDeg, st.rollDeg, !st.landed, dt, sampleId);
      if (session instanceof SitlEngine && session.observation) {
        const o = session.observation;
        const d = scene.renderer.domElement.dataset;
        d.reaAuthoritySample = String(o.sampleId);
        d.reaAuthorityPositionEnu = JSON.stringify(o.positionEnu);
        d.reaAuthorityAttitudeDeg = JSON.stringify(o.attitudeDeg);
        d.reaAuthorityMode = o.mode;
        d.reaAuthorityArmed = String(o.armed);
        d.reaAuthorityMission = JSON.stringify(o.missionProgress ?? {});
        d.reaAuthoritySourceAt = String(o.sourceTimestamp);
        d.reaAuthorityReceivedAt = String(o.receivedTimestamp);
        d.reaAuthorityLink = session.readOnlyLinkStatus;
      } else if (session instanceof SitlEngine) {
        scene.renderer.domElement.dataset.reaAuthorityLink = session.readOnlyLinkStatus;
      }
      scene.setWindSock(session.windAt(session.t));
      if (session instanceof SitlEngine && training && session.observation && session.observation.sampleId !== lastFedSample) {
        lastFedSample = session.observation.sampleId;
        const evidence = training.observe(session.observation, session.readOnlyLinkStatus, Date.now());
        // 只給測試讀取的生命週期狀態：不含 ticket、token 或任何控制介面
        root.dataset.reaTrainingEvidence = evidence;
        root.dataset.reaTrainingStatus = training.run.status;
        root.dataset.reaTrainingSamples = String(training.run.samples.length);
      }
      // 遙測過期或 Session 結束時不會再有新觀測，必須主動依連線狀態判定 INVALID
      if (session instanceof SitlEngine && training && !training.terminal
          && (session.readOnlyLinkStatus === 'stale' || session.readOnlyLinkStatus === 'disconnected')) {
        training.sessionLost(session.readOnlyLinkStatus === 'stale' ? '遙測資料過期（Gateway 來源停止）' : 'Session 遺失（Gateway 已結束）');
        root.dataset.reaTrainingStatus = training.run.status;
        root.dataset.reaTrainingReason = training.run.reason ?? '';
      }
      const hud = $('[data-rea-hud]');
      hud.textContent = `高度 ${st.h.toFixed(1)} m・速度 ${horizontalSpeed(st).toFixed(1)} m/s・機頭 ${Math.round(norm360(st.heading))}°`;
      $('[data-rea-faults]').hidden = !(session instanceof SitlEngine && phase === 'flying');
      // 給自動化測試讀取的數值（不影響畫面）
      hud.dataset.alt = st.h.toFixed(3);
      hud.dataset.x = st.x.toFixed(3);
      hud.dataset.y = st.y.toFixed(3);
      hud.dataset.heading = st.heading.toFixed(1);
      root.dataset.reaPhase = phase;
    }
    // 槳葉聲音：倒數／飛行中跟著真實狀態；回放播放中跟著紀錄；其他時候停槳
    const afId = session?.opts.airframeId ?? prefs.airframeId;
    if (session && (phase === 'flying' || phase === 'countdown')) {
      rotor.update(rotorTarget(afId, cmd, session.state));
    } else if (phase === 'challenge' && chRun) {
      rotor.update(rotorTarget(afId, chRun.lastCmd, chRun.state));
    } else if (phase === 'demo' && session && demoPlay?.playing) {
      const smp = sampleAt(session.samples, demoPlay.t);
      rotor.update(smp ? rotorTarget(afId, smp.cmd, { armed: true, landed: smp.h < 0.02, crashed: false, pitchDeg: smp.pitchDeg, rollDeg: smp.rollDeg }) : { spin: 0, freq: 0, gain: 0 });
    } else if (phase === 'result' && replay?.playing) {
      const smp = sampleAt(replay.samples, replay.t);
      rotor.update(smp ? rotorTarget(afId, smp.cmd, { armed: true, landed: smp.h < 0.02, crashed: false, pitchDeg: smp.pitchDeg, rollDeg: smp.rollDeg }) : { spin: 0, freq: 0, gain: 0 });
    } else {
      rotor.update({ spin: 0, freq: 0, gain: 0 });
    }
    // 唯讀 Mission attach 的本地課程畫面可能比 Runner 的「過期 → DELETE」
    // 生命週期驗證更早結束；此處持續公開連線狀態，
    // 但不恢復任何控制、也不改動模型。
    if (session instanceof SitlEngine) {
      scene.renderer.domElement.dataset.reaAuthorityLink = session.readOnlyLinkStatus;
    }
    drawSticks(cmd);
    scene.render();
  }

  function drawDeck(c: Command): void {
    if (!prefs.touchSticks) return;
    // 示範時顯示自動駕駛的打桿，學員可以邊看邊學
    const l = { x: c.yaw, y: (c.throttle - 0.5) * 2 };
    const r = { x: c.roll, y: c.pitch };
    const knob = (side: 'l' | 'r', v: StickXY) => {
      const el = root.querySelector<HTMLElement>(`[data-rea-knob="${side}"]`)!;
      el.style.transform = `translate(${(v.x * JOY_R).toFixed(1)}px, ${(-v.y * JOY_R).toFixed(1)}px)`;
    };
    knob('l', l);
    knob('r', r);
    const tl = describeLeft(l);
    const tr = describeRight(r);
    const pl = $('[data-rea-joy-text="l"]');
    const pr = $('[data-rea-joy-text="r"]');
    const tlx = tl || IDLE_LEFT;
    const trx = tr || IDLE_RIGHT;
    if (pl.textContent !== tlx) { pl.textContent = tlx; pl.classList.toggle('on', !!tl); }
    if (pr.textContent !== trx) { pr.textContent = trx; pr.classList.toggle('on', !!tr); }
  }

  function drawSticks(c: Command): void {
    drawDeck(c);
    if (!prefs.showSticks || prefs.touchSticks) return;
    // 畫面上的搖桿以使用者選的手別呈現
    let l = prefs.stickMode === 'mode2' ? { x: c.yaw, y: (c.throttle - 0.5) * 2 } : { x: c.yaw, y: c.pitch };
    let r = prefs.stickMode === 'mode2' ? { x: c.roll, y: c.pitch } : { x: c.roll, y: (c.throttle - 0.5) * 2 };
    // 2026-12-11：USB 遙控器生效時，依它自己的 Mode 畫校正後的邏輯通道（不讀原始 axes）
    if (prefs.usbPad && usbPad.connected) ({ l, r } = commandToSticks(c, usbPad.settings.stickMode));
    const set = (el: HTMLElement, p: { x: number; y: number }) => {
      el.style.left = `${50 + p.x * 40}%`;
      el.style.top = `${50 - p.y * 40}%`;
    };
    set($('[data-rea-stick-l]'), l);
    set($('[data-rea-stick-r]'), r);
  }

  // 2026-12-11：拔掉 USB 遙控器 → 自動回到先前的操作方式。
  // 拔掉的那一幀起 usbPad.connected 已是 false，pilotCommand 立刻改走原本的輸入（放開＝中立），不會沿用最後的打桿。
  usbPad.onChange = (ev) => {
    if (ev.type === 'disconnected' && prefs.usbPad) {
      prefs.usbPad = false;
      prefs.touchSticks = prefs.usbPrevTouch;
      refreshAll();
      const hint = $('[data-rea-usb-toast]');
      hint.textContent = `USB 遙控器已拔除，已切回「${prefs.touchSticks ? '觸控搖桿' : '鍵盤'}」。`;
      hint.hidden = false;
      clearTimeout(usbToastTimer);
      usbToastTimer = window.setTimeout(() => { hint.hidden = true; }, 5000);
    } else if (ev.type === 'connected' && !prefs.usbPad) {
      // 已在本機校正過的遙控器：自動切到「USB 遙控器」；沒校正過：提示切換並校正
      if (usbPad.hasCalibration(ev.id)) {
        prefs.usbPrevTouch = prefs.touchSticks;
        prefs.usbPad = true;
        prefs.touchSticks = false;
        refreshAll();
        showUsbToast(`偵測到已校正的遙控器，已切換到「USB 遙控器」。`, false);
      } else {
        showUsbToast(`偵測到 USB 遙控器：${ev.id}`, true);
      }
    } else if (prefs.usbPad) {
      usbPanel.refresh();
    }
  };
  // 開網頁時遙控器早已插著：start() 在設定 onChange 之前就連上了，這裡補發一次
  if (usbPad.connected) usbPad.onChange({ type: 'connected', id: usbPad.id });
  function showUsbToast(text: string, offer: boolean): void {
    const hint = $('[data-rea-usb-toast]');
    hint.innerHTML = '';
    hint.append(text);
    if (offer) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rea-usb-toast-btn';
      b.dataset.reaUsbSwitch = '';
      b.textContent = '切換並校正';
      b.addEventListener('click', () => {
        hint.hidden = true;
        if (!prefs.usbPad) prefs.usbPrevTouch = prefs.touchSticks;
        prefs.usbPad = true;
        prefs.touchSticks = false;
        refreshAll();
        usbPanel.calibrate();
      });
      hint.append(' ', b);
    }
    hint.hidden = false;
    clearTimeout(usbToastTimer);
    usbToastTimer = window.setTimeout(() => { hint.hidden = true; }, offer ? 12000 : 5000);
  }

  refreshAll();
  maybeTour();
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      session?.dispose();
      clearAttachObservation();
      window.removeEventListener('keydown', onKey);
      unmountLink();
      usbPad.stop();
      usbPanel.dispose();
      clearTimeout(usbToastTimer);
      narrator.stop();
      rotor.dispose();
      scene.dispose();
      session?.dispose();
    },
  };
}

function fmt(s: number): string {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
