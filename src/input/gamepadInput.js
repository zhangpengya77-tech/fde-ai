/**
 * USB 遙控器輸入轉接（2026-12-11）
 *
 * 獨立的 input adapter：只讀 navigator.getGamepads()，輸出和其他操作方式相同的
 * { throttle, yaw, pitch, roll }（throttle 0..1，0.5＝保持高度；其餘 -1..1，往上／往右推為正）。
 * 不改動既有的鍵盤、觸控搖桿、手勢、ExamInput 任何邏輯；只有在「操作方式」選了
 * 「USB 遙控器」時，考照模擬器才採用這裡的輸出。
 *
 * - 連線：監聽 gamepadconnected / gamepaddisconnected，並用 requestAnimationFrame 輪詢。
 * - 校正：依序請使用者推「左搖桿上下 / 左右、右搖桿上下 / 左右」，取變化最大的 axis。
 *   結果存在 localStorage（key：fde_gamepad_map），可重新校正、每軸可設反向。
 * - 死區 0.05；油門「回中式」或「不回中式」；搖桿配置 Mode 1 / 2 / 3（預設 Mode 2）。
 * - 安全：沒連線或剛連上時一律輸出中立指令（油門 0.5），油門桿回到中間附近才開始接管油門。
 */

export const MAP_KEY = 'fde_gamepad_map';
export const DEADZONE = 0.05;
/** 實體搖桿的四個軸：左上下、左左右、右上下、右左右 */
export const STICK_AXES = /** @type {const} */ (['lv', 'lh', 'rv', 'rh']);
export const STICK_LABELS = { lv: '左搖桿上下', lh: '左搖桿左右', rv: '右搖桿上下', rh: '右搖桿左右' };
/** 各 Mode 下，每支實體搖桿軸對應的飛行功能 */
export const STICK_MODES = {
  mode1: { lv: 'pitch', lh: 'yaw', rv: 'throttle', rh: 'roll' },
  mode2: { lv: 'throttle', lh: 'yaw', rv: 'pitch', rh: 'roll' },
  mode3: { lv: 'pitch', lh: 'roll', rv: 'throttle', rh: 'yaw' },
};
export const NEUTRAL = Object.freeze({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
/** 油門桿要回到中間這個範圍內，才開始接管油門（避免一接上就爬升或摔落） */
const THROTTLE_ARM_BAND = 0.15;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 預設對應：一般遊戲手把的標準配置（axes 0/1＝左搖桿 X/Y、2/3＝右搖桿 X/Y，Y 往上為負） */
export function defaultMap() {
  return {
    version: 1,
    calibrated: false,
    stickMode: 'mode2',
    throttleMode: 'center',
    axes: {
      lv: { index: 1, invert: true, min: -1, max: 1 },
      lh: { index: 0, invert: false, min: -1, max: 1 },
      rv: { index: 3, invert: true, min: -1, max: 1 },
      rh: { index: 2, invert: false, min: -1, max: 1 },
    },
  };
}

function sanitizeAxis(a, fallback) {
  if (!a || typeof a !== 'object') return { ...fallback };
  const index = Number.isInteger(a.index) && a.index >= 0 && a.index < 32 ? a.index : fallback.index;
  let min = Number.isFinite(a.min) ? a.min : -1;
  let max = Number.isFinite(a.max) ? a.max : 1;
  if (max - min < 0.2) { min = -1; max = 1; }
  return { index, invert: !!a.invert, min, max };
}

/** 讀 localStorage；壞資料或沒有資料就回預設值 */
export function loadMap(storage = globalThis.localStorage) {
  const def = defaultMap();
  try {
    const raw = storage?.getItem(MAP_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw);
    return {
      version: 1,
      calibrated: !!p.calibrated,
      stickMode: p.stickMode in STICK_MODES ? p.stickMode : 'mode2',
      throttleMode: p.throttleMode === 'absolute' ? 'absolute' : 'center',
      axes: Object.fromEntries(STICK_AXES.map((k) => [k, sanitizeAxis(p.axes?.[k], def.axes[k])])),
    };
  } catch {
    return def;
  }
}

export function saveMap(map, storage = globalThis.localStorage) {
  try { storage?.setItem(MAP_KEY, JSON.stringify(map)); } catch { /* 無痕模式等：只在這次有效 */ }
}

/** 死區：|v|≤dz 歸零，其餘重新拉伸回 -1..1，推到底仍是 ±1 */
export function applyDeadzone(v, dz = DEADZONE) {
  if (!Number.isFinite(v)) return 0;
  const c = clamp(v, -1, 1);
  return Math.abs(c) <= dz ? 0 : (Math.sign(c) * (Math.abs(c) - dz)) / (1 - dz);
}

/** 依校正時量到的最小／最大值，把原始 axis 值換成 -1..1（再套反向） */
export function normalizeAxis(raw, cal) {
  if (!Number.isFinite(raw)) return 0;
  const min = cal?.min ?? -1;
  const max = cal?.max ?? 1;
  const span = max - min;
  const v = span > 0.2 ? clamp(((raw - min) / span) * 2 - 1, -1, 1) : clamp(raw, -1, 1);
  return cal?.invert ? -v : v;
}

/** 讀出四支實體搖桿軸的值（-1..1，已套反向，尚未套死區） */
export function readSticks(axes, map) {
  const out = {};
  for (const k of STICK_AXES) {
    const cal = map.axes[k];
    out[k] = normalizeAxis(axes?.[cal.index], cal);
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
export function mapToCommand(axes, map, opts = {}) {
  const stickMode = opts.stickMode ?? map.stickMode ?? 'mode2';
  const throttleMode = opts.throttleMode ?? map.throttleMode ?? 'center';
  const layout = STICK_MODES[stickMode] ?? STICK_MODES.mode2;
  const s = readSticks(axes, map);
  const cmd = { throttle: 0.5, yaw: 0, pitch: 0, roll: 0 };
  for (const k of STICK_AXES) {
    const fn = layout[k];
    cmd[fn] = fn === 'throttle' ? throttleFrom(s[k], throttleMode) : applyDeadzone(s[k]);
  }
  return cmd;
}

/** 目前 Mode 下油門在哪一支實體軸 */
export function throttleStick(map) {
  const layout = STICK_MODES[map.stickMode] ?? STICK_MODES.mode2;
  return STICK_AXES.find((k) => layout[k] === 'throttle') ?? 'lv';
}

// ───────────────────────── 校正精靈 ─────────────────────────

export const CALIBRATION_STEPS = [
  { key: 'lv', text: '左搖桿「上下」推到底來回 2 次，最後停在最上面', end: '上' },
  { key: 'lh', text: '左搖桿「左右」推到底來回 2 次，最後停在最右邊', end: '右' },
  { key: 'rv', text: '右搖桿「上下」推到底來回 2 次，最後停在最上面', end: '上' },
  { key: 'rh', text: '右搖桿「左右」推到底來回 2 次，最後停在最右邊', end: '右' },
];

/** 至少要掃過這麼大的範圍才算偵測到 */
const MIN_RANGE = 0.8;
/** 停在端點多久自動進下一步（毫秒） */
const HOLD_MS = 600;

/**
 * 校正精靈（純邏輯，不碰 DOM，可單元測試）。
 * 每一步記錄所有 axis 的最小／最大值，取「變化最大、且還沒被前面步驟用掉」的 axis；
 * 使用者停在「上／右」端點時的值決定正負號（停在 min 那端就要反向）。
 */
export class CalibrationWizard {
  constructor() {
    this.step = 0;
    this.result = {};
    this._reset();
  }

  get done() { return this.step >= CALIBRATION_STEPS.length; }
  get current() { return CALIBRATION_STEPS[this.step] ?? null; }

  _reset() {
    this.lo = [];
    this.hi = [];
    this.holdSince = null;
    this.candidate = null;
    this.holdKey = null;
  }

  /** 目前這一步偵測到的 axis 與掃過的範圍 */
  detect() {
    const used = new Set(Object.values(this.result).map((r) => r.index));
    let best = null;
    for (let i = 0; i < this.hi.length; i++) {
      if (used.has(i) || this.hi[i] === undefined) continue;
      const range = this.hi[i] - this.lo[i];
      if (!best || range > best.range) best = { index: i, range };
    }
    return best;
  }

  /** 每幀餵入目前的 axes；回傳 'next' 表示這一步完成 */
  feed(axes, nowMs) {
    if (this.done) return 'done';
    axes.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      this.lo[i] = this.lo[i] === undefined ? v : Math.min(this.lo[i], v);
      this.hi[i] = this.hi[i] === undefined ? v : Math.max(this.hi[i], v);
    });
    const best = this.detect();
    this.candidate = best;
    if (!best || best.range < MIN_RANGE) { this.holdSince = null; return 'wait'; }
    const v = axes[best.index];
    const lo = this.lo[best.index];
    const hi = this.hi[best.index];
    const end = Math.abs(v - hi) < best.range * 0.15 ? 'hi' : Math.abs(v - lo) < best.range * 0.15 ? 'lo' : null;
    // 要停在同一端（同一支軸）才計時；換端或換軸就重新計時，避免停錯邊時記錯正負號
    const holdKey = end && `${best.index}:${end}`;
    if (!holdKey) { this.holdSince = null; this.holdKey = null; return 'wait'; }
    if (this.holdKey !== holdKey) { this.holdKey = holdKey; this.holdSince = nowMs; }
    if (nowMs - this.holdSince < HOLD_MS) return 'hold';
    this.commit(axes);
    return 'next';
  }

  /** 手動確認這一步（使用者按「下一步」） */
  commit(axes) {
    const best = this.detect();
    if (!best || best.range < MIN_RANGE) return false;
    const v = axes[best.index];
    const lo = this.lo[best.index];
    const hi = this.hi[best.index];
    // 停在「上／右」端；若停的是 min 那端，表示這支軸往上是負值 → 反向
    const invert = Math.abs(v - lo) < Math.abs(v - hi);
    this.result[this.current.key] = { index: best.index, invert, min: lo, max: hi };
    this.step++;
    this._reset();
    return true;
  }

  /** 套進既有對應（保留 Mode 與油門模式） */
  apply(map) {
    const axes = { ...map.axes };
    for (const k of STICK_AXES) if (this.result[k]) axes[k] = { ...this.result[k] };
    return { ...map, axes, calibrated: this.done };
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
 * 沒連線時 read() 回傳中立指令；onChange 在連上、拔掉、換裝置時通知畫面。
 */
export class GamepadInput {
  /**
   * @param {{ getPads?: () => (Gamepad|null)[] | null, raf?: (cb: FrameRequestCallback) => number, caf?: (id: number) => void, target?: EventTarget, storage?: Storage }} [env]
   */
  constructor(env = {}) {
    this.getPads = env.getPads ?? browserPads;
    this.raf = env.raf ?? ((cb) => globalThis.requestAnimationFrame(cb));
    this.caf = env.caf ?? ((id) => globalThis.cancelAnimationFrame(id));
    this.target = env.target ?? globalThis.window;
    this.storage = env.storage ?? globalThis.localStorage;
    this.map = loadMap(this.storage);
    this.supported = this.getPads() !== null;
    this.connected = false;
    this.id = '';
    this.index = -1;
    this.axes = [];
    this.buttons = [];
    /** 油門是否已接管（剛連上時要先回中） */
    this.throttleArmed = false;
    /** @type {((ev: { type: 'connected'|'disconnected'|'update', id: string }) => void) | null} */
    this.onChange = null;
    this._rafId = 0;
    this._running = false;
    this._onConnect = (e) => { if (!this.connected) this._attach(e.gamepad); };
    this._onDisconnect = (e) => { if (this.connected && e.gamepad?.index === this.index) this._detach(); };
    this._loop = () => { if (!this._running) return; this.poll(); this._rafId = this.raf(this._loop); };
  }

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

  setMap(map) {
    this.map = map;
    this.throttleArmed = false;
    saveMap(map, this.storage);
  }

  /** 目前的指令；沒連線＝中立 */
  read() {
    if (!this.connected) return { ...NEUTRAL };
    const cmd = mapToCommand(this.axes, this.map);
    if (!this.throttleArmed) {
      const v = readSticks(this.axes, this.map)[throttleStick(this.map)];
      if (Math.abs(v) <= THROTTLE_ARM_BAND) this.throttleArmed = true;
      else cmd.throttle = 0.5;
    }
    return cmd;
  }
}
