import { expect, test, type Page } from '@playwright/test';

/**
 * 2026-12-11：「USB 遙控器」第四張操作方式卡片（src/input/gamepadInput.js）。
 *
 * 遙控器用 Gamepad API 測試替身模擬（假設 0908A：axis 0 roll、1 pitch、2 throttle、3 yaw，
 * 往上推為負，和一般手把相同），可以插上、拔除。真機仍需人工對照除錯面板驗收。
 */

const PAD_ID = 'USB Joystick 0908A (Vendor: 0483 Product: 5750)';

async function installPad(page: Page, plugged: boolean): Promise<void> {
  await page.addInitScript(([id, plugged]) => {
    const pad = { id, index: 0, connected: true, mapping: '', timestamp: 0, axes: [0, 0, -1, 0.06, -1, -1, 0.5, -0.5], buttons: Array.from({ length: 12 }, () => ({ value: 0, pressed: false })) };
    const w = window as unknown as { __pad: typeof pad; __plugged: boolean; __plug: () => void; __unplug: () => void };
    w.__pad = pad;
    w.__plugged = plugged as boolean;
    const impl = () => (w.__plugged ? [pad] : []);
    Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, writable: true, value: impl });
    w.__plug = () => { w.__plugged = true; const e = new Event('gamepadconnected'); Object.defineProperty(e, 'gamepad', { value: pad }); window.dispatchEvent(e); };
    w.__unplug = () => { w.__plugged = false; const e = new Event('gamepaddisconnected'); Object.defineProperty(e, 'gamepad', { value: pad }); window.dispatchEvent(e); };
    try {
      localStorage.setItem('fde-rea-touch-tour-v1', '1');
      // 只在第一次載入時指定鍵盤；reload 後保留頁面自己存的設定
      if (!localStorage.getItem('fde-rea-exam-prefs-v1')) localStorage.setItem('fde-rea-exam-prefs-v1', JSON.stringify({ touchSticks: false }));
    } catch { /* 忽略 */ }
  }, [PAD_ID, plugged] as const);
}

const setAxes = (page: Page, values: Record<number, number>) =>
  page.evaluate((v) => { const p = (window as unknown as { __pad: { axes: number[] } }).__pad; for (const [i, x] of Object.entries(v)) p.axes[Number(i)] = x; }, values);

const hud = (page: Page, key: 'alt' | 'y') =>
  page.evaluate((k) => Number(document.querySelector<HTMLElement>('[data-rea-hud]')?.dataset[k] ?? 'NaN'), key);

/** 0908A（假設）：axis 0 右左右、1 右上下（往上為負）、2 油門（最低 -1，不回中）、3 左左右；4、5 停在 -1 */
const IDLE = { 0: 0, 1: 0, 2: -1, 3: 0.06 };

/** 三步校正：中立 2 秒 → 四個動作各推到底停住 → 畫圈後按完成 */
async function calibrate(page: Page): Promise<void> {
  await page.locator('[data-usb-calib]').click();
  await expect(page.locator('[data-usb-wiz]')).toBeVisible();
  await expect(page.locator('[data-usb-wiz-text]')).toContainText('第 1 步');
  await setAxes(page, IDLE);
  await expect(page.locator('[data-usb-wiz-text]')).toContainText('左手搖桿「往上推到最頂」', { timeout: 6000 });
  await expect(page.locator('[data-usb-wiz-list]')).toContainText('axis 4');
  const hold = async (axis: number, v: number, next: string) => {
    await setAxes(page, { [axis]: v });
    await expect(page.locator('[data-usb-wiz-text]')).toContainText(next, { timeout: 5000 });
  };
  await hold(2, 1, '左手搖桿「往右打到底」'); // 油門推滿後留在頂端
  await hold(3, 1, '右手搖桿「往上推到最頂」');
  await setAxes(page, { 3: 0.06 });
  await hold(1, -1, '右手搖桿「往右打到底」');
  await setAxes(page, { 1: 0 });
  await hold(0, 1, '第 3 步');
  for (let k = 0; k < 40; k++) {
    const a = k / 4;
    await setAxes(page, { 0: Math.sin(a), 1: Math.cos(a), 2: Math.sin(a * 0.7), 3: Math.cos(a * 0.7) + 0.06 });
    await page.waitForTimeout(90);
  }
  await setAxes(page, IDLE);
  await page.locator('[data-usb-wiz-finish]').click();
  await expect(page.locator('[data-usb-wiz]')).toBeHidden();
}

test.describe('USB 遙控器（第四張卡片）', () => {
  test('沒插遙控器：四張卡片、預設不啟用，鍵盤行為與原本相同', async ({ page }) => {
    await installPad(page, false);
    await page.goto('/?mode=exam&exam=0');
    await expect(page.locator('[data-rea-input]')).toHaveCount(4);
    await expect(page.locator('[data-rea-input="usb"]')).toContainText('USB 遙控器');
    await expect(page.locator('[data-rea-input="keyboard"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-rea-input="usb"]')).not.toHaveClass(/\bon\b/);
    await expect(page.locator('[data-rea-usb]')).toBeHidden();
    await page.locator('[data-rea-pick="hover"]').click();
    await page.locator('[data-rea-start]').click();
    await page.waitForTimeout(3300);
    await expect(page.locator('[data-rea-src]')).toHaveText('輸入：鍵盤');
    await page.locator('[data-rea-canvas]').click({ force: true });
    await page.keyboard.down('r');
    await page.waitForTimeout(1500);
    await page.keyboard.up('r');
    expect(await hud(page, 'alt')).toBeGreaterThan(0.8);
  });

  test('選 USB 遙控器但沒插：顯示未連線，不影響原本的鍵盤輸入', async ({ page }) => {
    await installPad(page, false);
    await page.goto('/?mode=exam&exam=0');
    await page.locator('[data-rea-input="usb"]').click();
    await expect(page.locator('[data-rea-usb]')).toBeVisible();
    await expect(page.locator('[data-usb-status]')).toContainText('未連線');
    await expect(page.locator('[data-rea-src]')).toContainText('等待 USB 遙控器');
    // 切回鍵盤：面板收起
    await page.locator('[data-rea-input="keyboard"]').click();
    await expect(page.locator('[data-rea-usb]')).toBeHidden();
    await expect(page.locator('[data-rea-src]')).toHaveText('輸入：鍵盤');
  });

  test('插上 → 顯示裝置名稱 → 校正 → 飛行 → 拔掉自動回到鍵盤且不失控', async ({ page }) => {
    await installPad(page, false);
    await page.goto('/?mode=exam&exam=0');
    await page.locator('[data-rea-input="usb"]').click();
    await page.evaluate(() => (window as unknown as { __plug: () => void }).__plug());
    await expect(page.locator('[data-usb-status]')).toContainText('已連線');
    await expect(page.locator('[data-usb-name]')).toHaveText(PAD_ID);

    // 除錯面板：8 個 axes 與按鈕
    await page.locator('[data-usb-debug] summary').click();
    await expect(page.locator('[data-usb-dbg-val]')).toHaveCount(8);
    await expect(page.locator('[data-usb-dbg-val="6"]')).toHaveText('+0.50');
    await expect(page.locator('[data-usb-dbg-val="7"]')).toHaveText('-0.50');
    await expect(page.locator('[data-usb-dbg-btns] span')).toHaveCount(12);

    await calibrate(page);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fde_gamepad_map') ?? 'null'));
    expect(saved.devices[`USB Joystick 0908A (Vendor: 0483 Product: 5750)`]).toMatchObject({
      calibrated: true,
      sticks: { lv: { axisIndex: 2, invert: false }, lh: { axisIndex: 3, invert: false }, rv: { axisIndex: 1, invert: true }, rh: { axisIndex: 0, invert: false } },
      channels: { throttle: { axisIndex: 2 }, pitch: { axisIndex: 1, invert: true } },
    });
    await expect(page.locator('[data-rea-usb]')).toHaveAttribute('data-usb-calibrated', '1');
    // 不回中油門
    await page.locator('[data-usb-throttle]').selectOption('absolute');

    // 飛：Mode 2，左上下＝油門（往上推 = axis 2 負值）
    await page.locator('[data-rea-pick="hover"]').click();
    await page.locator('[data-rea-mode]').click(); // 定位模式
    await page.locator('[data-rea-start]').click();
    await page.waitForTimeout(3300);
    await expect(page.locator('[data-rea-src]')).toHaveText('輸入：USB 遙控器');
    // 畫面打桿點：右邊置中、左邊在最下方（油門最低）
    const dot = (sel: string) => page.locator(sel).evaluate((el) => ({ left: parseFloat((el as HTMLElement).style.left), top: parseFloat((el as HTMLElement).style.top) }));
    await expect.poll(() => dot('[data-rea-stick-r]')).toEqual({ left: 50, top: 50 });
    await expect.poll(() => dot('[data-rea-stick-l]')).toEqual({ left: 50, top: 50 }); // 油門還沒接管前顯示 0.5
    await setAxes(page, { 2: 0 }); // 推到中間 → 接管
    await page.waitForTimeout(200);
    await setAxes(page, { 2: 0.9 });
    await page.waitForTimeout(1500);
    expect(await hud(page, 'alt')).toBeGreaterThan(1);
    const y0 = await hud(page, 'y');
    await setAxes(page, { 2: 0 }); // 油門回中間＝保持高度
    await setAxes(page, { 1: -0.8 }); // 右搖桿往前
    await page.waitForTimeout(1200);
    expect(await hud(page, 'y')).toBeGreaterThan(y0 + 0.5);

    // 拔掉（油門、前進都還推著）→ 自動回到鍵盤，指令回中立
    await page.evaluate(() => (window as unknown as { __unplug: () => void }).__unplug());
    await expect(page.locator('[data-rea-usb-toast]')).toContainText('已切回「鍵盤」');
    await expect(page.locator('[data-rea-input="keyboard"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-rea-usb]')).toBeHidden();
    await expect(page.locator('[data-rea-src]')).toHaveText('輸入：鍵盤');
    await page.waitForTimeout(1500);
    const a1 = await hud(page, 'alt');
    const yy1 = await hud(page, 'y');
    await page.waitForTimeout(1500);
    // 不再爬升、不再前衝（定位模式放開＝停住）
    expect(Math.abs((await hud(page, 'alt')) - a1)).toBeLessThan(0.3);
    expect(Math.abs((await hud(page, 'y')) - yy1)).toBeLessThan(0.5);
    expect(a1).toBeGreaterThan(0.5);
  });

  test('拔掉時回到「先前」的模式：原本是觸控搖桿就回觸控搖桿', async ({ page }) => {
    await installPad(page, true);
    await page.goto('/?mode=exam&exam=0');
    await page.locator('[data-rea-input="touch"]').click();
    await expect(page.locator('[data-rea-input="touch"]')).toHaveClass(/\bon\b/);
    await page.locator('[data-rea-input="usb"]').click();
    await expect(page.locator('[data-usb-status]')).toContainText('已連線');
    await page.evaluate(() => (window as unknown as { __unplug: () => void }).__unplug());
    await expect(page.locator('[data-rea-input="touch"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-rea-usb-toast]')).toContainText('觸控搖桿');
  });

  test('油門模式、Mode 1/2/3 與每軸反向會存進 fde_gamepad_map', async ({ page }) => {
    await installPad(page, true);
    await page.goto('/?mode=exam&exam=0');
    await page.locator('[data-rea-input="usb"]').click();
    await expect(page.locator('[data-usb-mode]')).toHaveValue('mode2');
    await page.locator('[data-usb-throttle]').selectOption('absolute');
    await page.locator('[data-usb-mode]').selectOption('mode3');
    await page.locator('[data-usb-inv="rh"]').check();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fde_gamepad_map') ?? 'null'));
    expect(saved).toMatchObject({ throttleMode: 'absolute', stickMode: 'mode3', devices: { [PAD_ID]: { sticks: { rh: { invert: true } } } } });
    await page.reload();
    await expect(page.locator('[data-rea-input="usb"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-usb-mode]')).toHaveValue('mode3');
    await expect(page.locator('[data-usb-throttle]')).toHaveValue('absolute');
  });

  test('已校正過的遙控器重新插上：自動切到 USB 遙控器；未校正的只提示', async ({ page }) => {
    await installPad(page, false);
    await page.goto('/?mode=exam&exam=0');
    // 未校正：只提示，不切換
    await page.evaluate(() => (window as unknown as { __plug: () => void }).__plug());
    await expect(page.locator('[data-rea-usb-toast]')).toContainText('偵測到 USB 遙控器');
    await expect(page.locator('[data-rea-input="keyboard"]')).toHaveClass(/\bon\b/);
    await page.locator('[data-rea-usb-switch]').click();
    await expect(page.locator('[data-rea-input="usb"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-usb-wiz]')).toBeVisible();
    await page.locator('[data-usb-wiz-cancel]').click();
    // 寫入一份校正，切回鍵盤，拔掉再插 → 自動切換
    await page.evaluate(() => {
      const id = 'USB Joystick 0908A (Vendor: 0483 Product: 5750)';
      const cal = (i: number, inv: boolean) => ({ axisIndex: i, min: -1, max: 1, center: 0, invert: inv });
      localStorage.setItem('fde_gamepad_map', JSON.stringify({ version: 2, stickMode: 'mode2', throttleMode: 'absolute', deadzone: 0.05, devices: { [id]: { calibrated: true, sticks: { lv: cal(2, false), lh: cal(3, false), rv: cal(1, true), rh: cal(0, false) } } } }));
    });
    await page.reload();
    await page.locator('[data-rea-input="keyboard"]').click();
    await page.evaluate(() => (window as unknown as { __plug: () => void }).__plug());
    await page.evaluate(() => (window as unknown as { __unplug: () => void }).__unplug());
    await page.evaluate(() => (window as unknown as { __plug: () => void }).__plug());
    await expect(page.locator('[data-rea-input="usb"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-rea-usb-toast]')).toContainText('已切換到「USB 遙控器」');
  });
});
