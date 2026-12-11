/**
 * 「USB 遙控器」操作方式的設定面板（2026-12-11）
 *
 * 只負責畫面：連線狀態與裝置名稱、油門模式、Mode 1/2/3、每軸反向、校正精靈、除錯面板。
 * 輸入換算全部在 ../input/gamepadInput.js，不碰既有輸入模式。
 */

import {
  CALIBRATION_STEPS,
  CalibrationWizard,
  STICK_AXES,
  STICK_LABELS,
  defaultMap,
  readSticks,
  type GamepadInput,
  type GamepadMap,
  type StickMode,
  type ThrottleMode,
} from '../input/gamepadInput.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (v: number | undefined) => (v === undefined ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2));

export interface UsbPanel {
  refresh(): void;
  dispose(): void;
}

export function mountUsbPanel(box: HTMLElement, gp: GamepadInput): UsbPanel {
  box.innerHTML = `
    <div class="rea-usb-status" data-usb-status></div>
    <div class="rea-grid">
      <label>油門<select data-usb-throttle>
        <option value="center">回中式（放開回中＝保持高度）</option>
        <option value="absolute">不回中式（拉到底＝0、推到底＝1）</option>
      </select></label>
      <label>搖桿配置<select data-usb-mode>
        <option value="mode2">Mode 2（美國手：左油門／轉向，右前後／左右）</option>
        <option value="mode1">Mode 1（日本手：左前後／轉向，右油門／左右）</option>
        <option value="mode3">Mode 3（左前後／左右，右油門／轉向）</option>
      </select></label>
    </div>
    <div class="rea-usb-axes" data-usb-axes></div>
    <div class="rea-usb-btns">
      <button type="button" class="rea-deck-btn primary" data-usb-calib>🎯 校正搖桿</button>
      <button type="button" class="rea-deck-btn" data-usb-reset>還原預設對應</button>
    </div>
    <details class="rea-usb-debug" data-usb-debug>
      <summary>除錯面板（8 個 axes 與按鈕即時數值）</summary>
      <div class="rea-usb-dbg-axes" data-usb-dbg-axes>${Array.from({ length: 8 }, (_, i) => `
        <div class="rea-usb-dbg-row"><span>axis ${i}</span><span class="rea-usb-bar"><i data-usb-dbg-bar="${i}"></i></span><code data-usb-dbg-val="${i}">—</code></div>`).join('')}
      </div>
      <div class="rea-usb-dbg-btns" data-usb-dbg-btns></div>
      <div class="rea-usb-dbg-cmd" data-usb-dbg-cmd></div>
    </details>
    <div class="rea-usb-wiz" data-usb-wiz hidden role="dialog" aria-modal="true" aria-labelledby="rea-usb-wiz-title">
      <div class="rea-usb-wiz-card">
        <h3 id="rea-usb-wiz-title">校正 USB 遙控器 <small data-usb-wiz-n></small></h3>
        <p class="rea-usb-wiz-text" data-usb-wiz-text></p>
        <div class="rea-usb-bar big"><i data-usb-wiz-bar></i></div>
        <p class="rea-muted" data-usb-wiz-detect></p>
        <footer>
          <button type="button" class="rea-deck-btn" data-usb-wiz-cancel>取消</button>
          <span class="rea-spacer"></span>
          <button type="button" class="rea-deck-btn" data-usb-wiz-redo>重做這一步</button>
          <button type="button" class="rea-deck-btn primary" data-usb-wiz-next>下一步</button>
        </footer>
      </div>
    </div>`;
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => box.querySelector<T>(sel)!;

  let wizard: CalibrationWizard | null = null;
  let raf = 0;

  function renderAxes(): void {
    const m = gp.map;
    $('[data-usb-axes]').innerHTML = STICK_AXES.map((k) => `
      <label class="rea-usb-axis"><span>${STICK_LABELS[k]}</span><code>axis ${m.axes[k].index}</code>
        <span class="rea-usb-bar"><i data-usb-live="${k}"></i></span>
        <span class="rea-check"><input type="checkbox" data-usb-inv="${k}" ${m.axes[k].invert ? 'checked' : ''}> 反向</span></label>`).join('');
    box.querySelectorAll<HTMLInputElement>('[data-usb-inv]').forEach((cb) => cb.addEventListener('change', () => {
      const k = cb.dataset.usbInv as (typeof STICK_AXES)[number];
      gp.setMap({ ...gp.map, axes: { ...gp.map.axes, [k]: { ...gp.map.axes[k], invert: cb.checked } } });
    }));
  }

  function refresh(): void {
    const st = $('[data-usb-status]');
    let html: string;
    if (!gp.supported) html = '<b class="bad">● 這個瀏覽器不支援 Gamepad API</b>，請改用 Chrome 或 Edge。';
    else if (gp.connected) html = `<b class="ok">● 已連線</b> <span data-usb-name>${esc(gp.id)}</span>`;
    else html = '<b class="bad">● 未連線</b> 請插上 USB 遙控器，並<b>撥一下搖桿或按任一鍵</b>喚醒（瀏覽器要有操作才會偵測到）。';
    if (gp.connected && !gp.map.calibrated) html += '<br><span class="warn">尚未校正：目前用一般手把的預設對應，建議先按「校正搖桿」。</span>';
    if (st.innerHTML !== html) st.innerHTML = html;
    $<HTMLSelectElement>('[data-usb-throttle]').value = gp.map.throttleMode;
    $<HTMLSelectElement>('[data-usb-mode]').value = gp.map.stickMode;
    box.dataset.usbConnected = gp.connected ? '1' : '0';
    renderAxes();
  }

  $('[data-usb-throttle]').addEventListener('change', (e) => {
    gp.setMap({ ...gp.map, throttleMode: (e.target as HTMLSelectElement).value as ThrottleMode });
  });
  $('[data-usb-mode]').addEventListener('change', (e) => {
    gp.setMap({ ...gp.map, stickMode: (e.target as HTMLSelectElement).value as StickMode });
  });
  $('[data-usb-reset]').addEventListener('click', () => {
    const d = defaultMap();
    gp.setMap({ ...d, stickMode: gp.map.stickMode, throttleMode: gp.map.throttleMode });
    refresh();
  });

  // ── 校正精靈 ──
  function showStep(): void {
    if (!wizard) return;
    const s = wizard.current;
    $('[data-usb-wiz-n]').textContent = s ? `${wizard.step + 1} / ${CALIBRATION_STEPS.length}` : '完成';
    $('[data-usb-wiz-text]').textContent = s
      ? `${s.text}。停住約 0.6 秒會自動進下一步，也可以按「下一步」。`
      : '';
  }
  function openWizard(): void {
    wizard = new CalibrationWizard();
    $('[data-usb-wiz]').hidden = false;
    showStep();
  }
  function closeWizard(save: boolean): void {
    if (wizard && save) {
      gp.setMap(wizard.apply(gp.map));
      refresh();
    }
    wizard = null;
    $('[data-usb-wiz]').hidden = true;
  }
  $('[data-usb-calib]').addEventListener('click', () => {
    if (!gp.connected) { refresh(); $('[data-usb-status]').classList.add('flash'); setTimeout(() => $('[data-usb-status]').classList.remove('flash'), 800); return; }
    openWizard();
  });
  $('[data-usb-wiz-cancel]').addEventListener('click', () => closeWizard(false));
  $('[data-usb-wiz-redo]').addEventListener('click', () => {
    if (!wizard) return;
    const keep = { ...wizard.result };
    const step = wizard.step;
    wizard = new CalibrationWizard();
    wizard.result = keep;
    wizard.step = step;
    showStep();
  });
  $('[data-usb-wiz-next]').addEventListener('click', () => {
    if (!wizard) return;
    if (!wizard.commit(gp.axes)) {
      $('[data-usb-wiz-detect]').textContent = '還沒偵測到明顯的變化，請把搖桿推到底再試一次。';
      return;
    }
    if (wizard.done) closeWizard(true); else showStep();
  });

  // ── 每幀更新：即時軸位、除錯面板、校正精靈 ──
  const bar = (el: Element | null, v: number) => {
    if (el) (el as HTMLElement).style.transform = `translateX(${(Math.max(-1, Math.min(1, v)) * 50).toFixed(1)}%)`;
  };
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (box.hidden && !wizard) return;
    if (gp.connected) {
      const s = readSticks(gp.axes, gp.map);
      for (const k of STICK_AXES) bar(box.querySelector(`[data-usb-live="${k}"]`), s[k]);
    }
    if ($<HTMLDetailsElement>('[data-usb-debug]').open) {
      for (let i = 0; i < 8; i++) {
        bar(box.querySelector(`[data-usb-dbg-bar="${i}"]`), gp.axes[i] ?? 0);
        const v = box.querySelector(`[data-usb-dbg-val="${i}"]`)!;
        const t = fmt(gp.axes[i]);
        if (v.textContent !== t) v.textContent = t;
      }
      const btns = gp.buttons.map((b, i) => `<span class="${b > 0.5 ? 'on' : ''}">B${i} ${b.toFixed(2)}</span>`).join('') || '<span>（沒有按鈕資料）</span>';
      const bb = $('[data-usb-dbg-btns]');
      if (bb.innerHTML !== btns) bb.innerHTML = btns;
      const c = gp.read();
      $('[data-usb-dbg-cmd]').textContent = `輸出 → 油門 ${c.throttle.toFixed(2)}　轉向 ${fmt(c.yaw)}　前後 ${fmt(c.pitch)}　左右 ${fmt(c.roll)}${gp.connected && !gp.throttleArmed ? '（油門桿先回到中間才接管）' : ''}`;
    }
    if (wizard) {
      if (!gp.connected) { closeWizard(false); refresh(); return; }
      const r = wizard.feed(gp.axes, now);
      const c = wizard.candidate;
      $('[data-usb-wiz-detect]').textContent = c && c.range >= 0.3
        ? `偵測到 axis ${c.index}（變化 ${c.range.toFixed(2)}）${r === 'hold' ? '・停住中…' : ''}`
        : '等待推桿…';
      if (c) bar($('[data-usb-wiz-bar]'), gp.axes[c.index] ?? 0);
      if (r === 'next') { if (wizard.done) closeWizard(true); else showStep(); }
    }
  };
  raf = requestAnimationFrame(tick);

  refresh();
  return {
    refresh,
    dispose() { cancelAnimationFrame(raf); box.innerHTML = ''; },
  };
}

export type { GamepadMap };
