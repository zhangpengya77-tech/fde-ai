import { describe, expect, it } from 'vitest';
import {
  CalibrationWizard,
  CENTER_MS,
  DEADZONE,
  GamepadInput,
  MAP_KEY,
  applyDeadzone,
  commandToSticks,
  defaultDevice,
  loadSettings,
  mapToCommand,
  normalizeAxis,
  saveSettings,
  throttleFrom,
  type DeviceCal,
} from '../../src/input/gamepadInput.js';

/**
 * 模擬 0908A 在 G3~G7 模式的通道（假設，實機以除錯面板為準）：
 *   axis 0＝右手左右（往右＋）、1＝右手上下（往上「－」）、2＝左手油門（最低 -1、不回中）、
 *   3＝左手左右（往右＋，中立點偏 +0.06）、4..7 未使用，停在 -1.0
 */
const IDLE = [0, 0, -1, 0.06, -1, -1, -1, -1];

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

/** 跑完整的三步校正，回傳結果 */
function runWizard(rangeTo = 1): DeviceCal {
  const w = new CalibrationWizard();
  let t = 0;
  const frame = (axes: number[]) => w.feed(axes, (t += 16));
  // 第 1 步：中立點
  while (w.phase === 'center') frame([...IDLE]);
  expect(w.stuck.slice(4)).toEqual([true, true, true, true]);
  // 第 2 步：四個動作
  const push = (axis: number, v: number) => {
    const a = [...IDLE];
    a[axis] = v;
    let r = '';
    for (let i = 0; i < 60 && r !== 'bound' && r !== 'next'; i++) r = frame(a);
    expect(['bound', 'next']).toContain(r);
  };
  push(2, 1); // 左手上下：油門推滿（-1 → +1）
  push(3, 1); // 左手往右
  push(1, -1); // 右手往上（這支是負值）
  push(0, 1); // 右手往右
  expect(w.phase).toBe('range');
  // 第 3 步：畫圈（行程只到 ±rangeTo）
  for (let k = 0; k < 250; k++) {
    const a = Math.sin(k / 10) * rangeTo;
    frame([a, Math.cos(k / 10) * rangeTo, Math.sin(k / 7) * rangeTo, Math.cos(k / 7) * rangeTo + 0.06, -1, -1, -1, -1]);
  }
  expect(w.finishRange(t)).toBe(true);
  return w.result();
}

describe('gamepadInput：死區與油門', () => {
  it('死區預設 0.05：以內歸零、推到底仍是 ±1', () => {
    expect(DEADZONE).toBe(0.05);
    expect(applyDeadzone(0.049)).toBe(0);
    expect(applyDeadzone(1)).toBe(1);
    expect(applyDeadzone(-1)).toBe(-1);
    expect(applyDeadzone(0.525)).toBeCloseTo(0.5, 5);
    expect(applyDeadzone(0.1, 0)).toBe(0.1);
  });
  it('回中式：中間＝0.5；不回中式：-1..1 對應 0..1', () => {
    expect(throttleFrom(0, 'center')).toBe(0.5);
    expect(throttleFrom(-1, 'absolute')).toBe(0);
    expect(throttleFrom(1, 'absolute')).toBe(1);
    expect(throttleFrom(0, 'absolute')).toBeCloseTo(0.5, 5);
  });
  it('中立點偏移：兩側分開拉伸，回中＝0，推到底＝±1', () => {
    const cal = { axisIndex: 0, min: -0.8, max: 0.9, center: 0.1, invert: false };
    expect(normalizeAxis(0.1, cal)).toBe(0);
    expect(normalizeAxis(0.9, cal)).toBe(1);
    expect(normalizeAxis(-0.8, cal)).toBe(-1);
    expect(normalizeAxis(0.5, cal)).toBeCloseTo(0.5, 5);
    expect(normalizeAxis(0.5, { ...cal, invert: true })).toBeCloseTo(-0.5, 5);
    // 不回中：以行程中點當中立
    expect(normalizeAxis(0.05, cal, false)).toBeCloseTo(0, 5);
  });
});

describe('0908A 症狀重現：未校正錯位 → 校正後正確', () => {
  it('未校正（標準手把預設）時確實錯位：油門沒反應、右手上下被讀成別的', () => {
    const d = defaultDevice();
    const idle = mapToCommand(IDLE, d);
    // 預設 lv=axis1、lh=axis0、rv=axis3、rh=axis2 → 停在 -1 的油門 axis2 被當成右手左右，打到最左
    expect(idle.roll).toBe(-1);
    const up = [...IDLE];
    up[2] = 1; // 推油門
    expect(mapToCommand(up, d).throttle).toBe(0.5); // 油門沒反應
  });

  it('三步校正：綁到正確 axis、自動判斷反向、記住中立點與行程', () => {
    const r = runWizard(0.85);
    expect(r.calibrated).toBe(true);
    expect(r.sticks.lv).toMatchObject({ axisIndex: 2, invert: false });
    expect(r.sticks.lh).toMatchObject({ axisIndex: 3, invert: false });
    expect(r.sticks.rv).toMatchObject({ axisIndex: 1, invert: true });
    expect(r.sticks.rh).toMatchObject({ axisIndex: 0, invert: false });
    expect(r.sticks.lh.center).toBeCloseTo(0.06, 5);
    expect(r.sticks.rh.min).toBeLessThan(-0.8);
    expect(r.sticks.rh.max).toBeGreaterThan(0.8);
    // 未使用的 axis 4..7 都沒被綁到
    for (const k of ['lv', 'lh', 'rv', 'rh'] as const) expect(r.sticks[k].axisIndex).toBeLessThan(4);
  });

  it('校正後：不動＝右搖桿置中、油門最低；推右手往上＝前進', () => {
    const d = runWizard(1);
    const opts = { stickMode: 'mode2' as const, throttleMode: 'absolute' as const };
    const idle = mapToCommand(IDLE, d, opts);
    expect(idle).toEqual({ throttle: 0, yaw: 0, pitch: 0, roll: 0 });
    // 畫面上的兩個打桿點：右邊置中、左邊在最下方（油門最低）
    const st = commandToSticks(idle, 'mode2');
    expect(st.r).toEqual({ x: 0, y: 0 });
    expect(st.l).toEqual({ x: 0, y: -1 });
    const fwd = [...IDLE];
    fwd[1] = -1;
    expect(mapToCommand(fwd, d, opts).pitch).toBe(1);
    const thr = [...IDLE];
    thr[2] = 1;
    const c = mapToCommand(thr, d, opts);
    expect(c.throttle).toBe(1);
    expect(c.yaw).toBe(0);
    expect(c.roll).toBe(0);
  });

  it('日本手（Mode 1）：同一份校正，左上下改成前後、右上下改成油門', () => {
    const d = runWizard(1);
    const thr = [...IDLE];
    thr[2] = 1;
    const c = mapToCommand(thr, d, { stickMode: 'mode1', throttleMode: 'absolute' });
    expect(c.pitch).toBe(1);
  });

  it('中立點採樣要滿 2 秒；行程太小不能完成', () => {
    const w = new CalibrationWizard();
    let t = 0;
    for (; t < CENTER_MS - 100; t += 16) expect(w.feed([...IDLE], t)).toBe('wait');
    while (w.phase === 'center') w.feed([...IDLE], (t += 16));
    expect(w.phase).toBe('bind');
    // 推一下就放：不到 0.5 秒不綁定
    const a = [...IDLE];
    a[2] = 1;
    for (let i = 0; i < 10; i++) expect(w.feed(a, (t += 16))).not.toBe('bound');
  });
});

describe('localStorage：依 gamepad.id 分開儲存', () => {
  it('存兩支遙控器、各自讀回；也存邏輯通道', () => {
    const s = memStorage();
    const st = loadSettings(s);
    st.devices['0908A'] = runWizard(1);
    st.devices['Other'] = defaultDevice();
    saveSettings(st, s);
    const raw = JSON.parse(s.getItem(MAP_KEY)!);
    expect(raw.devices['0908A'].channels.throttle).toMatchObject({ axisIndex: 2, stick: 'lv' });
    expect(raw.devices['0908A'].channels.pitch).toMatchObject({ axisIndex: 1, invert: true });
    const back = loadSettings(s);
    expect(back.devices['0908A'].sticks.lv.axisIndex).toBe(2);
    expect(back.devices['Other'].calibrated).toBe(false);
  });
  it('壞資料回預設；v1 格式轉成預設裝置', () => {
    const s = memStorage();
    s.setItem(MAP_KEY, '{oops');
    expect(loadSettings(s).devices).toEqual({});
    s.setItem(MAP_KEY, JSON.stringify({ version: 1, calibrated: true, stickMode: 'mode1', axes: { lv: { index: 2, invert: false, min: -1, max: 1 } } }));
    const v = loadSettings(s);
    expect(v.stickMode).toBe('mode1');
    expect(v.devices['*'].sticks.lv.axisIndex).toBe(2);
  });
});

describe('GamepadInput：連線、輪詢、拔除與安全', () => {
  function rig(preCal?: DeviceCal) {
    const pad = { id: '0908A', index: 0, connected: true, axes: [...IDLE], buttons: [{ value: 0, pressed: false }] };
    let pads: (typeof pad | null)[] = [];
    const frames: FrameRequestCallback[] = [];
    const target = new EventTarget();
    const storage = memStorage();
    if (preCal) {
      const st = loadSettings(storage);
      st.devices['0908A'] = preCal;
      st.throttleMode = 'absolute';
      saveSettings(st, storage);
    }
    const gp = new GamepadInput({ getPads: () => pads, raf: (cb) => frames.push(cb), caf: () => undefined, target, storage });
    const events: string[] = [];
    gp.onChange = (e) => events.push(`${e.type}:${e.id}`);
    return { gp, pad, frames, target, events, plug: () => { pads = [pad]; }, unplug: () => { pads = []; } };
  }

  it('沒插：read() 永遠中立', () => {
    const { gp } = rig();
    gp.start();
    expect(gp.read()).toEqual({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
  });

  it('插上讀到名稱與校正；拔掉回中立並通知', () => {
    const { gp, pad, frames, events, plug, unplug } = rig(runWizard(1));
    gp.start();
    plug();
    frames.shift()!(0);
    expect(gp.connected).toBe(true);
    expect(gp.calibrated).toBe(true);
    pad.axes[2] = 0; // 油門推到中間 → 接管
    pad.axes[0] = 1;
    gp.poll();
    expect(gp.read().roll).toBe(1);
    unplug();
    frames.shift()!(16);
    expect(gp.read()).toEqual({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
    expect(events).toEqual(['connected:0908A', 'disconnected:0908A']);
  });

  it('安全：不回中油門停在最低時，先維持 0.5，推到中間才接管', () => {
    const { gp, pad, plug } = rig(runWizard(1));
    plug();
    gp.start();
    expect(gp.read().throttle).toBe(0.5);
    pad.axes[2] = 0.02;
    gp.poll();
    gp.read();
    pad.axes[2] = -1;
    gp.poll();
    expect(gp.read().throttle).toBe(0);
  });

  it('非標準手把未校正：輸出中立（不讓錯位的對應控制無人機）；標準手把可直接用', () => {
    const { gp, pad, plug } = rig();
    pad.axes[0] = 1;
    plug();
    gp.start();
    expect(gp.connected).toBe(true);
    expect(gp.usable).toBe(false);
    expect(gp.read()).toEqual({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
    const std = rig();
    (std.pad as { mapping?: string }).mapping = 'standard';
    std.plug();
    std.gp.start();
    expect(std.gp.usable).toBe(true);
  });

  it('重置校正：只清這支遙控器', () => {
    const { gp, plug } = rig(runWizard(1));
    plug();
    gp.start();
    gp.setDevice(null);
    expect(gp.calibrated).toBe(false);
    expect(gp.device.sticks.lv.axisIndex).toBe(1);
  });
});
