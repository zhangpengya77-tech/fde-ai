/**
 * USB 遙控器輸入轉接（2026-12-11，v2：三步校正、依裝置分開儲存）
 *
 * 獨立的 input adapter：只讀 navigator.getGamepads()，輸出和其他操作方式相同的
 * { throttle, yaw, pitch, roll }（throttle 0..1，0.5＝保持高度；其餘 -1..1，往上／往右推為正）。
 * 不改動既有的鍵盤、觸控搖桿、手勢、ExamInput 任何邏輯；只有在「操作方式」選了
 * 「USB 遙控器」時，考照模擬器才採用這裡的輸出。
 *
 * 第三方模擬器加密狗（例如 0908A 8ch 在 G3~G7 模式）的 axes 順序不標準，
 * 未使用的通道常停在 -1.0，所以一定要先校正：
 *   第 1 步 中立點採樣：右搖桿回中、油門拉到最低，保持 2 秒 → 每個 axis 的基準值
 *   第 2 步 逐軸綁定：依序推「左上下／左左右／右上下／右左右」到上（右）端，
 *          變化量（相對基準）最大的 axis 就綁定給該動作，變化為負值就記成反向
 *   第 3 步 行程：雙搖桿畫圈打滿，記錄每個綁定軸的 min / max
 * 結果存在 localStorage（key：fde_gamepad_map），依 gamepad.id 分開。
 */

export const MAP_KEY = 'fde_gamepad_map';
export const DEADZONE = 0.05;
/** 實體搖桿的四個軸：左上下、左左右、右上下、右左右 */
export const STICK_AXES = /** @type {const} */ (['lv', 'lh', 'rv', 'rh']);
export const STICK_LABELS = { lv: '左搖桿上下', lh: '左搖桿左右', rv: '右搖桿上下', rh: '右搖桿左右' };
export const CHANNELS = /** @type {const} */ (['throttle', 'yaw', 'pitch', 'roll']);
export const CHANNEL_LABELS = { throttle: '油門', yaw: '轉向', pitch: '前後', roll: '左右' };
/** 各 Mode 下，每支實體搖桿軸對應的飛行功能 */
export const STICK_MODES = {
  mode1: { lv: 'pitch', lh: 'yaw', rv: 'throttle', rh: 'roll' },
  mode2: { lv: 'throttle', lh: 'yaw', rv: 'pitch', rh: 'roll' },
  mode3: { lv: 'pitch', lh: 'roll', rv: 'throttle', rh: 'yaw' },
};
export const NEUTRAL = Object.freeze({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
/** 油門桿要回到中間這個範圍內，才開始接管油門（避免一接上就爬升或摔落） */
const THROTTLE_ARM_BAND = 0.15;
/** 基準值貼在 ±1 視為「可能沒有使用的通道」 */
const STUCK_LEVEL = 0.98;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(v) ? v : d);

// ───────────────────────── 對應表 ─────────────────────────

/** 一支實體搖桿軸的校正：axis 編號、行程、中立點、是否反向 */
function axisCal(index, invert) {
  return { axisIndex: index, min: -1, max: 1, center: 0, invert };
}

/** 未校正時的預設：一般遊戲手把（axes 0/1＝左 X/Y、2/3＝右 X/Y，Y 往上為負） */
export function defaultDevice() {
  return {
    calibrated: false,
    sticks: { lv: axisCal(1, true), lh: axisCal(0, false), rv: axisCal(3, true), rh: axisCal(2, false) },
  };
}

/** 整份設定：Mode、油門模式、死區是共用的；校正結果依 gamepad.id 分開 */
export function defaultSettings() {
  return { version: 2, stickMode: 'mode2', throttleMode: 'center', deadzone: DEADZONE, devices: {} };
}

function sanitizeAxis(a, fallback) {
  if (!a || typeof a !== 'object') return { ...fallback };
  const idx = Number.isInteger(a.axisIndex) ? a.axisIndex : a.index;
  const axisIndex = Number.isInteger(idx) && idx >= 0 && idx < 32 ? idx : fallback.axisIndex;
  let min = num(a.min, -1);
  let max = num(a.max, 1);
  if (max - min < 0.2) { min = -1; max = 1; }
  const center = clamp(num(a.center, (min + max) / 2), min, max);
  return { axisIndex, min, max, center, invert: !!a.invert };
}

function sanitizeDevice(d) {
  const def = defaultDevice();
  if (!d || typeof d !== 'object') return def;
  return {
    calibrated: !!d.calibrated,
    calibratedAt: Number.isFinite(d.calibratedAt) ? d.calibratedAt : undefined,
    sticks: Object.fromEntries(STICK_AXES.map((k) => [k, sanitizeAxis(d.sticks?.[k] ?? d.axes?.[k], def.sticks[k])])),
  };
}

/** 讀 localStorage；壞資料回預設。v1（單一對應、不分裝置）會轉成「預設裝置」。 */
export function loadSettings(storage = globalThis.localStorage) {
  const out = defaultSettings();
  try {
    const raw = storage?.getItem(MAP_KEY);
    if (!raw) return out;
    const p = JSON.parse(raw);
    out.stickMode = p.stickMode in STICK_MODES ? p.stickMode : 'mode2';
    out.throttleMode = p.throttleMode === 'absolute' ? 'absolute' : 'center';
    out.deadzone = clamp(num(p.deadzone, DEADZONE), 0, 0.3);
    if (p.version === 2 && p.devices && typeof p.devices === 'object') {
      for (const [id, d] of Object.entries(p.devices)) out.devices[id] = sanitizeDevice(d);
    } else if (p.axes) {
      out.devices['*'] = sanitizeDevice({ calibrated: p.calibrated, axes: p.axes });
    }
  } catch { /* 壞資料：用預設 */ }
  return out;
}

/** 依目前 Mode 把實體軸換成「邏輯通道」寫進儲存（方便教練直接看懂） */
export function channelsOf(device, stickMode) {
  const layout = STICK_MODES[stickMode] ?? STICK_MODES.mode2;
  const ch = {};
  for (const k of STICK_AXES) ch[layout[k]] = { ...device.sticks[k], stick: k };
  return ch;
}

export function saveSettings(s, storage = globalThis.localStorage) {
  const devices = {};
  for (const [id, d] of Object.entries(s.devices)) devices[id] = { ...d, channels: channelsOf(d, s.stickMode) };
  try { storage?.setItem(MAP_KEY, JSON.stringify({ ...s, devices })); } catch { /* 無痕模式：只在這次有效 */ }
}

/** 取得某支遙控器的校正；沒有就回 v1 轉來的或預設 */
export function deviceFor(s, id) {
  return s.devices[id] ?? s.devices['*'] ?? defaultDevice();
}

// ───────────────────────── 換算 ─────────────────────────

/** 死區：|v|≤dz 歸零，其餘重新拉伸回 -1..1，推到底仍是 ±1 */
export function applyDeadzone(v, dz = DEADZONE) {
  if (!Number.isFinite(v)) return 0;
  const c = clamp(v, -1, 1);
  if (dz <= 0) return c;
  return Math.abs(c) <= dz ? 0 : (Math.sign(c) * (Math.abs(c) - dz)) / (1 - dz);
}

/**
 * 原始值 → -1..1：中立點兩側分別依 min / max 拉伸（中立點不在正中間的通道也能回到 0），
 * 再套反向。centered=false 時以行程中點當中立（不回中的油門）。
 */
export function normalizeAxis(raw, cal, centered = true) {
  if (!Number.isFinite(raw)) return 0;
  const min = cal.min;
  const max = cal.max;
  const c = centered ? clamp(cal.center, min, max) : (min + max) / 2;
  let v;
  if (raw >= c) v = max - c > 1e-3 ? (raw - c) / (max - c) : 0;
  else v = c - min > 1e-3 ? (raw - c) / (c - min) : 0;
  v = clamp(v, -1, 1);
  return cal.invert ? -v : v;
}

/** 目前 Mode 下油門在哪一支實體軸 */
export function throttleStickOf(stickMode) {
  const layout = STICK_MODES[stickMode] ?? STICK_MODES.mode2;
  return STICK_AXES.find((k) => layout[k] === 'throttle') ?? 'lv';
}

/** 讀出四支實體搖桿軸的值（-1..1，已套中立點、行程、反向；尚未套死區） */
export function readSticks(axes, device, opts = {}) {
  const thr = throttleStickOf(opts.stickMode ?? 'mode2');
  const absolute = opts.throttleMode === 'absolute';
  const out = {};
  for (const k of STICK_AXES) {
    const cal = device.sticks[k];
    out[k] = normalizeAxis(axes?.[cal.axisIndex], cal, !(absolute && k === thr));
  }
  return out;
}

/**
 * 油門換算：
 *  - center（回中式）：放開回中＝0.5 保持高度；中間有死區。
 *  - absolute（不回中式）：-1..1 線性對應 0..1；死區放在兩端（拉到底＝0、推到底＝1）。
 */
export function throttleFrom(v, mode, dz = DEADZONE) {
  if (mode === 'absolute') {
    const t = (clamp(v, -1, 1) + 1) / 2;
    if (t <= dz / 2) return 0;
    if (t >= 1 - dz / 2) return 1;
    return (t - dz / 2) / (1 - dz);
  }
  return clamp(0.5 + applyDeadzone(v, dz) / 2, 0, 1);
}

/** axes 陣列 → { throttle, yaw, pitch, roll } */
export function mapToCommand(axes, device, opts = {}) {
  const stickMode = opts.stickMode ?? 'mode2';
  const throttleMode = opts.throttleMode ?? 'center';
  const dz = opts.deadzone ?? DEADZONE;
  const layout = STICK_MODES[stickMode] ?? STICK_MODES.mode2;
  const s = readSticks(axes, device, { stickMode, throttleMode });
  const cmd = { throttle: 0.5, yaw: 0, pitch: 0, roll: 0 };
  for (const k of STICK_AXES) {
    const fn = layout[k];
    cmd[fn] = fn === 'throttle' ? throttleFrom(s[k], throttleMode, dz) : applyDeadzone(s[k], dz);
  }
  return cmd;
}

/** 依 Mode 把指令畫回兩支搖桿（畫面上的打桿位置用；全部是校正後的邏輯值） */
export function commandToSticks(cmd, stickMode = 'mode2') {
  const layout = STICK_MODES[stickMode] ?? STICK_MODES.mode2;
  const val = (fn) => (fn === 'throttle' ? (cmd.throttle - 0.5) * 2 : cmd[fn]);
  return { l: { x: val(layout.lh), y: val(layout.lv) }, r: { x: val(layout.rh), y: val(layout.rv) } };
}

// ───────────────────────── 三步校正 ─────────────────────────

export const BIND_STEPS = [
  { key: 'lv', text: '左手搖桿「往上推到最頂」並保持', end: '上' },
  { key: 'lh', text: '左手搖桿「往右打到底」並保持', end: '右' },
  { key: 'rv', text: '右手搖桿「往上推到最頂」並保持', end: '上' },
  { key: 'rh', text: '右手搖桿「往右打到底」並保持', end: '右' },
];
export const CENTER_MS = 2000;
const BIND_MIN_DELTA = 0.5;
const BIND_HOLD_MS = 500;
const RANGE_MIN_MS = 3000;

/**
 * 校正精靈（純邏輯，不碰 DOM，可單元測試）。
 * phase：'center' → 'bind'（四個動作）→ 'range' → 'done'
 */
export class CalibrationWizard {
  constructor() {
    this.phase = 'center';
    this.bindStep = 0;
    this.baseline = [];
    this.stuck = [];
    this.bound = {};
    this.message = '';
    this._t0 = null;
    this._sum = [];
    this._n = 0;
    this._hold = null;
    this._range = {};
  }

  get done() { return this.phase === 'done'; }
  get currentBind() { return BIND_STEPS[this.bindStep] ?? null; }

  /** 0..1 的進度（中立點採樣、行程用） */
  progress(nowMs) {
    if (this._t0 === null) return 0;
    if (this.phase === 'center') return clamp((nowMs - this._t0) / CENTER_MS, 0, 1);
    if (this.phase === 'range') return clamp((nowMs - this._t0) / RANGE_MIN_MS, 0, 1);
    return 0;
  }

  /** 第 2 步：目前變化量最大的 axis（排除已綁定的） */
  strongest(axes) {
    const used = new Set(Object.values(this.bound).map((b) => b.axisIndex));
    let best = null;
    axes.forEach((v, i) => {
      if (used.has(i) || !Number.isFinite(v)) return;
      const d = v - (this.baseline[i] ?? 0);
      if (!best || Math.abs(d) > Math.abs(best.delta)) best = { index: i, delta: d };
    });
    return best;
  }

  /** 每幀餵入目前的 axes；回傳事件：'wait' | 'hold' | 'bound' | 'next' | 'done' */
  feed(axes, nowMs) {
    if (this.phase === 'done') return 'done';
    if (this._t0 === null) this._t0 = nowMs;

    if (this.phase === 'center') {
      axes.forEach((v, i) => { this._sum[i] = (this._sum[i] ?? 0) + num(v, 0); });
      this._n++;
      if (nowMs - this._t0 < CENTER_MS) return 'wait';
      this.baseline = this._sum.map((s) => s / this._n);
      this.stuck = this.baseline.map((b) => Math.abs(b) >= STUCK_LEVEL);
      this.phase = 'bind';
      this._t0 = nowMs;
      return 'next';
    }

    if (this.phase === 'bind') {
      const best = this.strongest(axes);
      if (!best || Math.abs(best.delta) < BIND_MIN_DELTA) { this._hold = null; return 'wait'; }
      const key = `${best.index}:${Math.sign(best.delta)}`;
      if (!this._hold || this._hold.key !== key) this._hold = { key, t: nowMs };
      if (nowMs - this._hold.t < BIND_HOLD_MS) return 'hold';
      const step = this.currentBind;
      this.bound[step.key] = { axisIndex: best.index, invert: best.delta < 0, center: this.baseline[best.index] ?? 0 };
      this._hold = null;
      this.bindStep++;
      // 推到底的值也算進行程
      this._range[best.index] = { min: Math.min(this.baseline[best.index] ?? 0, axes[best.index]), max: Math.max(this.baseline[best.index] ?? 0, axes[best.index]) };
      if (this.bindStep >= BIND_STEPS.length) { this.phase = 'range'; this._t0 = nowMs; return 'next'; }
      // 已綁定的 axis 之後不會再被選到，所以不必等放開回中；不回中的油門停在頂端也沒關係
      return 'bound';
    }

    if (this.phase === 'range') {
      for (const b of Object.values(this.bound)) {
        const v = axes[b.axisIndex];
        if (!Number.isFinite(v)) continue;
        const r = this._range[b.axisIndex] ?? { min: v, max: v };
        this._range[b.axisIndex] = { min: Math.min(r.min, v), max: Math.max(r.max, v) };
      }
      return 'wait';
    }
    return 'wait';
  }

  /** 第 3 步按「完成」：至少畫圈 3 秒，且每個軸行程夠大 */
  finishRange(nowMs) {
    if (this.phase !== 'range') return false;
    if (nowMs - this._t0 < RANGE_MIN_MS) { this.message = '請再多畫幾圈（至少 3 秒）。'; return false; }
    const small = STICK_AXES.filter((k) => {
      const r = this._range[this.bound[k].axisIndex];
      return !r || r.max - r.min < 0.6;
    });
    if (small.length) { this.message = `${small.map((k) => STICK_LABELS[k]).join('、')} 行程太小，請打滿再按完成。`; return false; }
    this.phase = 'done';
    this.message = '';
    return true;
  }

  /** 每個綁定軸目前量到的行程（畫面顯示用） */
  rangeOf(stick) {
    const b = this.bound[stick];
    return b ? this._range[b.axisIndex] ?? null : null;
  }

  /** 產生裝置校正結果 */
  result() {
    const sticks = {};
    for (const k of STICK_AXES) {
      const b = this.bound[k];
      const r = this._range[b.axisIndex];
      sticks[k] = sanitizeAxis({ axisIndex: b.axisIndex, invert: b.invert, center: b.center, min: r.min, max: r.max }, axisCal(b.axisIndex, b.invert));
    }
    return { calibrated: true, calibratedAt: Date.now(), sticks };
  }
}

// ───────────────────────── 連線與輪詢 ─────────────────────────

function browserPads() {
  try {
    const nav = globalThis.navigator;
    return typeof nav?.getGamepads === 'function' ? Array.from(nav.getGamepads() ?? []) : null;
  } catch {
    return null;
  }
}

/**
 * USB 遙控器輸入。start() 之後會一直輪詢（rAF），read() 回傳當下的指令。
 * 沒連線時 read() 回傳中立指令；onChange 在連上、拔掉時通知畫面。
 */
export class GamepadInput {
  /**
   * @param {{ getPads?: () => any[] | null, raf?: (cb: FrameRequestCallback) => number, caf?: (id: number) => void, target?: EventTarget, storage?: Storage }} [env]
   */
  constructor(env = {}) {
    this.getPads = env.getPads ?? browserPads;
    this.raf = env.raf ?? ((cb) => globalThis.requestAnimationFrame(cb));
    this.caf = env.caf ?? ((id) => globalThis.cancelAnimationFrame(id));
    this.target = env.target ?? globalThis.window;
    this.storage = env.storage ?? globalThis.localStorage;
    this.settings = loadSettings(this.storage);
    this.supported = this.getPads() !== null;
    this.connected = false;
    this.id = '';
    this.index = -1;
    this.mapping = '';
    this.axes = [];
    this.buttons = [];
    this.throttleArmed = false;
    /** @type {((ev: { type: 'connected'|'disconnected', id: string }) => void) | null} */
    this.onChange = null;
    this._rafId = 0;
    this._running = false;
    this._onConnect = (e) => { if (!this.connected) this._attach(e.gamepad); };
    this._onDisconnect = (e) => { if (this.connected && e.gamepad?.index === this.index) this._detach(); };
    this._loop = () => { if (!this._running) return; this.poll(); this._rafId = this.raf(this._loop); };
  }

  /** 目前這支遙控器的校正 */
  get device() { return deviceFor(this.settings, this.id); }
  /** 這支遙控器是否已在本機校正過（依 gamepad.id） */
  get calibrated() { return !!this.settings.devices[this.id]?.calibrated; }
  hasCalibration(id) { return !!this.settings.devices[id]?.calibrated; }

  start() {
    if (this._running) return;
    this._running = true;
    this.target?.addEventListener?.('gamepadconnected', this._onConnect);
    this.target?.addEventListener?.('gamepaddisconnected', this._onDisconnect);
    this.poll();
    this._rafId = this.raf(this._loop);
  }

  stop() {
    this._running = false;
    this.caf(this._rafId);
    this.target?.removeEventListener?.('gamepadconnected', this._onConnect);
    this.target?.removeEventListener?.('gamepaddisconnected', this._onDisconnect);
  }

  _attach(pad) {
    if (!pad) return;
    this.connected = true;
    this.id = pad.id;
    this.index = pad.index;
    this.mapping = pad.mapping ?? '';
    this.throttleArmed = false;
    this._copy(pad);
    this.onChange?.({ type: 'connected', id: this.id });
  }

  _detach() {
    const id = this.id;
    this.connected = false;
    this.index = -1;
    this.axes = [];
    this.buttons = [];
    this.throttleArmed = false;
    this.onChange?.({ type: 'disconnected', id });
  }

  _copy(pad) {
    this.axes = Array.from(pad.axes ?? [], (v) => (Number.isFinite(v) ? v : 0));
    this.buttons = Array.from(pad.buttons ?? [], (b) => (Number.isFinite(b?.value) ? b.value : b?.pressed ? 1 : 0));
  }

  /** 輪詢一次（rAF 會自動呼叫；測試也可手動呼叫） */
  poll() {
    const pads = this.getPads();
    if (!pads) return;
    const live = pads.filter((p) => p && p.connected);
    if (this.connected) {
      const pad = live.find((p) => p.index === this.index && p.id === this.id);
      if (!pad) { this._detach(); return; }
      this._copy(pad);
    } else if (live.length) {
      this._attach(live[0]);
    }
  }

  /** 改共用設定（Mode、油門模式、死區） */
  setOptions(patch) {
    this.settings = { ...this.settings, ...patch };
    this.throttleArmed = false;
    saveSettings(this.settings, this.storage);
  }

  /** 存這支遙控器的校正（null＝重置校正） */
  setDevice(device) {
    const devices = { ...this.settings.devices };
    if (device) devices[this.id] = device; else delete devices[this.id];
    this.settings = { ...this.settings, devices };
    this.throttleArmed = false;
    saveSettings(this.settings, this.storage);
  }

  /** 只改這支遙控器某一軸的反向 */
  setInvert(stick, invert) {
    const d = this.device;
    this.setDevice({ ...d, sticks: { ...d.sticks, [stick]: { ...d.sticks[stick], invert } } });
  }

  sticks() {
    return readSticks(this.axes, this.device, this.settings);
  }

  /**
   * 能不能直接用預設對應：瀏覽器回報 standard mapping 的一般手把可以；
   * 第三方加密狗（mapping 空白、通道順序不標準）要先校正，否則輸出中立，避免錯位亂飛。
   */
  get usable() { return this.connected && (this.calibrated || !!this.settings.devices['*']?.calibrated || this.mapping === 'standard'); }

  /** 目前的指令；沒連線或尚未校正（非標準手把）＝中立 */
  read() {
    if (!this.usable) return { ...NEUTRAL };
    const cmd = mapToCommand(this.axes, this.device, this.settings);
    if (!this.throttleArmed) {
      const v = this.sticks()[throttleStickOf(this.settings.stickMode)];
      if (Math.abs(v) <= THROTTLE_ARM_BAND) this.throttleArmed = true;
      else cmd.throttle = 0.5;
    }
    return cmd;
  }
}
