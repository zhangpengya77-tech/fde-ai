import { describe, expect, it } from 'vitest';
import {
  CalibrationWizard,
  DEADZONE,
  GamepadInput,
  MAP_KEY,
  applyDeadzone,
  defaultMap,
  loadMap,
  mapToCommand,
  saveMap,
  throttleFrom,
  type GamepadMap,
} from '../../src/input/gamepadInput.js';

/** 0908A 類遙控器的假設對應：0 roll、1 pitch、2 throttle、3 yaw；全部往上／往右為正 */
function rcMap(over: Partial<GamepadMap> = {}): GamepadMap {
  return {
    ...defaultMap(),
    calibrated: true,
    axes: {
      lv: { index: 2, invert: false, min: -1, max: 1 },
      lh: { index: 3, invert: false, min: -1, max: 1 },
      rv: { index: 1, invert: false, min: -1, max: 1 },
      rh: { index: 0, invert: false, min: -1, max: 1 },
    },
    ...over,
  };
}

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

describe('gamepadInput：死區與油門', () => {
  it('死區 0.05：以內歸零、推到底仍是 ±1', () => {
    expect(DEADZONE).toBe(0.05);
    expect(applyDeadzone(0.049)).toBe(0);
    expect(applyDeadzone(-0.05)).toBe(0);
    expect(applyDeadzone(1)).toBe(1);
    expect(applyDeadzone(-1)).toBe(-1);
    expect(applyDeadzone(0.525)).toBeCloseTo(0.5, 5);
    expect(applyDeadzone(Number.NaN)).toBe(0);
  });

  it('回中式：中間＝0.5 保持高度，中間有死區', () => {
    expect(throttleFrom(0, 'center')).toBe(0.5);
    expect(throttleFrom(0.04, 'center')).toBe(0.5);
    expect(throttleFrom(1, 'center')).toBe(1);
    expect(throttleFrom(-1, 'center')).toBe(0);
  });

  it('不回中式：-1..1 對應 0..1，兩端有死區', () => {
    expect(throttleFrom(-1, 'absolute')).toBe(0);
    expect(throttleFrom(-0.96, 'absolute')).toBe(0);
    expect(throttleFrom(1, 'absolute')).toBe(1);
    expect(throttleFrom(0, 'absolute')).toBeCloseTo(0.5, 5);
    expect(throttleFrom(0.5, 'absolute')).toBeGreaterThan(0.7);
  });
});

describe('gamepadInput：Mode 1 / 2 / 3', () => {
  // 左搖桿往上推（lv=+1），其他放開
  const axes = [0, 0, 1, 0];
  it('預設 Mode 2：左上下＝油門', () => {
    const c = mapToCommand(axes, rcMap());
    expect(c).toEqual({ throttle: 1, yaw: 0, pitch: 0, roll: 0 });
  });
  it('Mode 1：左上下＝前後', () => {
    const c = mapToCommand(axes, rcMap({ stickMode: 'mode1' }));
    expect(c).toEqual({ throttle: 0.5, yaw: 0, pitch: 1, roll: 0 });
  });
  it('Mode 3：左上下＝前後、左左右＝左右、右左右＝轉向', () => {
    const c = mapToCommand([0.6, 0, 0, -1], rcMap({ stickMode: 'mode3' }));
    expect(c.pitch).toBe(0);
    expect(c.roll).toBe(-1); // lh（axis 3）
    expect(c.yaw).toBeGreaterThan(0.5); // rh（axis 0）
  });
  it('反向：同一支軸設反向後正負相反', () => {
    const m = rcMap();
    m.axes.rv.invert = true;
    expect(mapToCommand([0, 1, 0, 0], m).pitch).toBe(-1);
  });
  it('校正量到的範圍會重新拉伸（遙控器推到底只有 0.8 也算 1）', () => {
    const m = rcMap();
    m.axes.rh = { index: 0, invert: false, min: -0.8, max: 0.8 };
    expect(mapToCommand([0.8, 0, 0, 0], m).roll).toBe(1);
    expect(mapToCommand([0, 0, 0, 0], m).roll).toBe(0);
  });
});

describe('gamepadInput：校正精靈', () => {
  it('依序偵測變化最大的 axis，停在最下面的軸會自動標成反向', () => {
    const w = new CalibrationWizard();
    let t = 0;
    const run = (idx: number, endAtMin: boolean) => {
      const seq = [0, 1, -1, 1, -1, endAtMin ? -1 : 1];
      for (const v of seq) {
        const axes = [0.01, -0.01, 0, 0, 0.3, 0, 0, 0];
        axes[idx] = v;
        w.feed(axes, (t += 16));
      }
      const hold = [0.01, -0.01, 0, 0, 0.3, 0, 0, 0];
      hold[idx] = endAtMin ? -1 : 1;
      let r = '';
      for (let i = 0; i < 50 && r !== 'next'; i++) r = w.feed(hold, (t += 16));
      expect(r).toBe('next');
    };
    run(1, true); // 左上下：一般手把往上是 -1
    run(0, false);
    run(3, true);
    run(2, false);
    expect(w.done).toBe(true);
    const m = w.apply(defaultMap());
    expect(m.calibrated).toBe(true);
    expect(m.axes.lv).toMatchObject({ index: 1, invert: true });
    expect(m.axes.lh).toMatchObject({ index: 0, invert: false });
    expect(m.axes.rv).toMatchObject({ index: 3, invert: true });
    expect(m.axes.rh).toMatchObject({ index: 2, invert: false });
  });

  it('從一端直接跳到另一端：重新計時，以最後停住的那端決定正負號', () => {
    const w = new CalibrationWizard();
    let t = 0;
    // 每個端點只停 300ms（不到 0.6 秒），最後停在 +1
    for (const v of [1, -1, 1, -1]) for (let i = 0; i < 19; i++) expect(w.feed([0, 0, v], (t += 16))).not.toBe('next');
    let r = '';
    for (let i = 0; i < 60 && r !== 'next'; i++) r = w.feed([0, 0, 1], (t += 16));
    expect(r).toBe('next');
    expect(w.result.lv).toMatchObject({ index: 2, invert: false });
  });

  it('沒推到底不會進下一步；commit 也會拒絕', () => {
    const w = new CalibrationWizard();
    for (let i = 0; i < 100; i++) expect(w.feed([0.2 * Math.sin(i), 0], i * 16)).not.toBe('next');
    expect(w.commit([0, 0])).toBe(false);
    expect(w.step).toBe(0);
  });
});

describe('gamepadInput：存取 localStorage', () => {
  it(`存在 ${MAP_KEY}，讀回相同；壞資料回預設`, () => {
    const s = memStorage();
    const m = rcMap({ stickMode: 'mode3', throttleMode: 'absolute' });
    saveMap(m, s);
    expect(JSON.parse(s.getItem('fde_gamepad_map')!)).toBeTruthy();
    expect(loadMap(s)).toEqual(m);
    s.setItem(MAP_KEY, '{oops');
    expect(loadMap(s)).toEqual(defaultMap());
    expect(loadMap(memStorage()).stickMode).toBe('mode2');
  });
});

describe('GamepadInput：連線、輪詢與拔除', () => {
  function rig() {
    const pad = { id: '0908A Joystick', index: 0, connected: true, axes: [0, 0, 0, 0, 0, 0, 0, 0], buttons: [{ value: 0, pressed: false }] };
    let pads: (typeof pad | null)[] = [];
    const frames: FrameRequestCallback[] = [];
    const target = new EventTarget();
    const storage = memStorage();
    saveMap(rcMap(), storage);
    const gp = new GamepadInput({ getPads: () => pads, raf: (cb) => frames.push(cb), caf: () => undefined, target, storage });
    const events: string[] = [];
    gp.onChange = (e) => events.push(`${e.type}:${e.id}`);
    return { gp, pad, frames, target, events, plug: () => { pads = [pad]; }, unplug: () => { pads = []; } };
  }

  it('沒插遙控器：read() 永遠是中立指令', () => {
    const { gp } = rig();
    gp.start();
    expect(gp.connected).toBe(false);
    expect(gp.read()).toEqual({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
  });

  it('rAF 輪詢偵測到插上、讀到裝置名稱；拔掉後立刻回中立並通知', () => {
    const { gp, pad, frames, events, plug, unplug } = rig();
    gp.start();
    plug();
    frames.shift()!(0);
    expect(gp.connected).toBe(true);
    expect(gp.id).toBe('0908A Joystick');
    pad.axes[2] = 0; // 油門回中 → 接管
    pad.axes[0] = 1;
    gp.poll();
    expect(gp.read().roll).toBe(1);
    unplug();
    frames.shift()!(16);
    expect(gp.connected).toBe(false);
    expect(gp.read()).toEqual({ throttle: 0.5, yaw: 0, pitch: 0, roll: 0 });
    expect(events).toEqual(['connected:0908A Joystick', 'disconnected:0908A Joystick']);
  });

  it('gamepaddisconnected 事件也會觸發拔除', () => {
    const { gp, pad, target, plug, events } = rig();
    plug();
    gp.start();
    const ev = new Event('gamepaddisconnected') as Event & { gamepad: typeof pad };
    Object.defineProperty(ev, 'gamepad', { value: pad });
    target.dispatchEvent(ev);
    expect(gp.connected).toBe(false);
    expect(events.at(-1)).toBe('disconnected:0908A Joystick');
  });

  it('安全：剛連上時油門桿不在中間 → 油門維持 0.5，回中後才接管', () => {
    const { gp, pad, plug } = rig();
    pad.axes[2] = 1; // 一插上油門就在最上面
    plug();
    gp.start();
    expect(gp.read().throttle).toBe(0.5);
    pad.axes[2] = 0.05;
    gp.poll();
    expect(gp.read().throttle).toBe(0.5);
    pad.axes[2] = 1;
    gp.poll();
    expect(gp.read().throttle).toBe(1);
  });
});
