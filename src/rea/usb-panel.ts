/**
 * 「USB 遙控器」操作方式的設定面板（2026-12-11，v2）
 *
 * 只負責畫面：連線狀態與裝置名稱、油門模式、Mode 1/2/3、死區、每軸反向、
 * 三步校正精靈（中立點 → 逐軸綁定 → 行程）、除錯面板（axes 0..7）。
 * 輸入換算全部在 ../input/gamepadInput.js，不碰既有輸入模式。
 */

import {
  BIND_STEPS,
  CalibrationWizard,
  STICK_AXES,
  STICK_LABELS,
  STICK_MODES,
  CHANNEL_LABELS,
  type GamepadInput,
  type StickAxis,
  type StickMode,
  type ThrottleMode,
} from '../input/gamepadInput.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2));

export interface UsbPanel {
  refresh(): void;
  /** 打開校正精靈（自動切換提示用） */
  calibrate(): void;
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
        <option value="mode2">美國手 Mode 2（左：油門／轉向，右：前後／左右）</option>
        <option value="mode1">日本手 Mode 1（左：前後／轉向，右：油門／左右）</option>
        <option value="mode3">Mode 3（左：前後／左右，右：油門／轉向）</option>
      </select></label>
      <label>死區<input type="range" min="0" max="0.2" step="0.01" data-usb-dz><output data-usb-dz-out></output></label>
    </div>
    <div class="rea-usb-axes" data-usb-axes></div>
    <div class="rea-usb-btns">
      <button type="button" class="rea-deck-btn primary" data-usb-calib>🎯 校正搖桿</button>
      <button type="button" class="rea-deck-btn" data-usb-reset>重置校正</button>
    </div>
    <details class="rea-usb-debug" data-usb-debug>
      <summary>除錯面板（原始 axes 0～7 與按鈕即時數值）</summary>
      <div class="rea-usb-dbg-axes">${Array.from({ length: 8 }, (_, i) => `
        <div class="rea-usb-dbg-row" data-usb-dbg-row="${i}"><span>axis ${i}</span><span class="rea-usb-bar"><i data-usb-dbg-bar="${i}"></i></span><code data-usb-dbg-val="${i}">—</code><small data-usb-dbg-tag="${i}"></small></div>`).join('')}
      </div>
      <div class="rea-usb-dbg-btns" data-usb-dbg-btns></div>
      <div class="rea-usb-dbg-cmd" data-usb-dbg-cmd></div>
    </details>
    <div class="rea-usb-wiz" data-usb-wiz hidden role="dialog" aria-modal="true" aria-labelledby="rea-usb-wiz-title">
      <div class="rea-usb-wiz-card">
        <h3 id="rea-usb-wiz-title">校正 USB 遙控器 <small data-usb-wiz-n></small></h3>
        <ol class="rea-usb-wiz-steps"><li data-usb-wiz-s="center">中立點</li><li data-usb-wiz-s="bind">逐軸綁定</li><li data-usb-wiz-s="range">行程</li></ol>
        <p class="rea-usb-wiz-text" data-usb-wiz-text></p>
        <div class="rea-usb-prog"><i data-usb-wiz-prog></i></div>
        <div class="rea-usb-wiz-list" data-usb-wiz-list></div>
        <p class="rea-muted" data-usb-wiz-detect></p>
        <footer>
          <button type="button" class="rea-deck-btn" data-usb-wiz-cancel>取消</button>
          <span class="rea-spacer"></span>
          <button type="button" class="rea-deck-btn" data-usb-wiz-restart>從頭再來</button>
          <button type="button" class="rea-deck-btn primary" data-usb-wiz-finish hidden>完成校正</button>
        </footer>
      </div>
    </div>`;
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => box.querySelector<T>(sel)!;

  let wizard: CalibrationWizard | null = null;
  let raf = 0;

  /** 每支實體軸目前對應的邏輯通道（依 Mode） */
  const fnOf = (k: StickAxis) => CHANNEL_LABELS[STICK_MODES[gp.settings.stickMode][k]];

  function renderAxes(): void {
    const d = gp.device;
    $('[data-usb-axes]').innerHTML = STICK_AXES.map((k) => `
      <label class="rea-usb-axis"><span>${STICK_LABELS[k]}<small>${fnOf(k)}</small></span><code>axis ${d.sticks[k].axisIndex}</code>
        <span class="rea-usb-bar"><i data-usb-live="${k}"></i></span>
        <span class="rea-check"><input type="checkbox" data-usb-inv="${k}" ${d.sticks[k].invert ? 'checked' : ''}> 反向</span></label>`).join('');
    box.querySelectorAll<HTMLInputElement>('[data-usb-inv]').forEach((cb) => cb.addEventListener('change', () => {
      gp.setInvert(cb.dataset.usbInv as StickAxis, cb.checked);
    }));
  }

  function refresh(): void {
    const st = $('[data-usb-status]');
    let html: string;
    if (!gp.supported) html = '<b class="bad">● 這個瀏覽器不支援 Gamepad API</b>，請改用 Chrome 或 Edge。';
    else if (gp.connected) html = `<b class="ok">● 已連線</b> <span data-usb-name>${esc(gp.id)}</span>`;
    else html = '<b class="bad">● 未連線</b> 請插上 USB 遙控器，並<b>撥一下搖桿或按任一鍵</b>喚醒（瀏覽器要有操作才會偵測到）。';
    if (gp.connected) {
      html += gp.calibrated
        ? '<br><span class="okish">已套用這支遙控器的校正。</span>'
        : gp.usable
          ? '<br><span class="warn">尚未校正：目前用標準手把對應，建議按「校正搖桿」。</span>'
          : '<br><span class="warn">這支遙控器尚未校正：第三方加密狗的通道順序常不標準，<b>校正前不會控制無人機</b>（保持停懸），請先按「校正搖桿」。</span>';
    }
    if (st.innerHTML !== html) st.innerHTML = html;
    $<HTMLSelectElement>('[data-usb-throttle]').value = gp.settings.throttleMode;
    $<HTMLSelectElement>('[data-usb-mode]').value = gp.settings.stickMode;
    $<HTMLInputElement>('[data-usb-dz]').value = String(gp.settings.deadzone);
    $('[data-usb-dz-out]').textContent = gp.settings.deadzone.toFixed(2);
    box.dataset.usbConnected = gp.connected ? '1' : '0';
    box.dataset.usbCalibrated = gp.calibrated ? '1' : '0';
    renderAxes();
  }

  $('[data-usb-throttle]').addEventListener('change', (e) => { gp.setOptions({ throttleMode: (e.target as HTMLSelectElement).value as ThrottleMode }); refresh(); });
  $('[data-usb-mode]').addEventListener('change', (e) => { gp.setOptions({ stickMode: (e.target as HTMLSelectElement).value as StickMode }); refresh(); });
  $('[data-usb-dz]').addEventListener('input', (e) => {
    gp.setOptions({ deadzone: Number((e.target as HTMLInputElement).value) });
    $('[data-usb-dz-out]').textContent = gp.settings.deadzone.toFixed(2);
  });
  $('[data-usb-reset]').addEventListener('click', () => {
    if (!gp.connected) return;
    if (!confirm('要清除這支遙控器的校正嗎？清除後需要重新校正。')) return;
    gp.setDevice(null);
    refresh();
  });

  // ── 校正精靈 ──
  function showWizard(): void {
    if (!wizard) return;
    const w = wizard;
    box.querySelectorAll<HTMLElement>('[data-usb-wiz-s]').forEach((li) => {
      const order = ['center', 'bind', 'range', 'done'];
      li.classList.toggle('on', li.dataset.usbWizS === w.phase);
      li.classList.toggle('ok', order.indexOf(li.dataset.usbWizS!) < order.indexOf(w.phase));
    });
    const n = w.phase === 'center' ? '1 / 3' : w.phase === 'bind' ? `2 / 3（${w.bindStep + 1}/4）` : '3 / 3';
    $('[data-usb-wiz-n]').textContent = n;
    let text = '';
    if (w.phase === 'center') {
      text = '第 1 步：右手搖桿放開回中，左手油門拉到最低，兩手都不要動，保持 2 秒。';
    } else if (w.phase === 'bind') {
      text = `第 2 步：${w.currentBind!.text}（停住約 0.5 秒自動記錄）。`;
    } else if (w.phase === 'range') {
      text = '第 3 步：兩支搖桿都慢慢畫大圈、打滿四個角，畫 2～3 圈後按「完成校正」。';
    }
    $('[data-usb-wiz-text]').textContent = text;
    $('[data-usb-wiz-finish]').hidden = w.phase !== 'range';
    // 已綁定清單
    const rows = BIND_STEPS.map((s) => {
      const b = w.bound[s.key];
      const r = w.rangeOf(s.key);
      return `<div class="${b ? 'ok' : ''}"><span>${STICK_LABELS[s.key]}（${fnOf(s.key)}）</span><code>${b ? `axis ${b.axisIndex}${b.invert ? '・反向' : ''}` : '—'}</code><code>${r ? `${fmt(r.min)} ～ ${fmt(r.max)}` : ''}</code></div>`;
    }).join('');
    let extra = '';
    if (w.phase !== 'center' && w.stuck.some(Boolean)) {
      extra = `<p class="rea-muted">中立時停在 ±1 的通道（可能未使用）：${w.stuck.map((s, i) => (s ? `axis ${i}` : '')).filter(Boolean).join('、')}</p>`;
    }
    const list = $('[data-usb-wiz-list]');
    const html = rows + extra;
    if (list.innerHTML !== html) list.innerHTML = html;
  }
  function openWizard(): void {
    if (!gp.connected) {
      refresh();
      $('[data-usb-status]').classList.add('flash');
      setTimeout(() => $('[data-usb-status]').classList.remove('flash'), 800);
      return;
    }
    wizard = new CalibrationWizard();
    $('[data-usb-wiz]').hidden = false;
    $('[data-usb-wiz-detect]').textContent = '';
    showWizard();
  }
  function closeWizard(save: boolean): void {
    if (wizard && save && wizard.done) {
      gp.setDevice(wizard.result());
      refresh();
    }
    wizard = null;
    $('[data-usb-wiz]').hidden = true;
  }
  $('[data-usb-calib]').addEventListener('click', openWizard);
  $('[data-usb-wiz-cancel]').addEventListener('click', () => closeWizard(false));
  $('[data-usb-wiz-restart]').addEventListener('click', () => { wizard = new CalibrationWizard(); showWizard(); });
  $('[data-usb-wiz-finish]').addEventListener('click', () => {
    if (!wizard) return;
    if (wizard.finishRange(performance.now())) closeWizard(true);
    else $('[data-usb-wiz-detect]').textContent = wizard.message;
  });

  // ── 每幀更新 ──
  const bar = (el: Element | null, v: number) => {
    if (el) (el as HTMLElement).style.transform = `translateX(${(Math.max(-1, Math.min(1, v)) * 50).toFixed(1)}%)`;
  };
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (box.hidden && !wizard) return;
    if (gp.connected) {
      const s = gp.sticks();
      for (const k of STICK_AXES) bar(box.querySelector(`[data-usb-live="${k}"]`), s[k]);
    }
    if ($<HTMLDetailsElement>('[data-usb-debug]').open) {
      const d = gp.device;
      const tagOf = (i: number) => STICK_AXES.filter((k) => d.sticks[k].axisIndex === i).map((k) => fnOf(k)).join('／');
      for (let i = 0; i < 8; i++) {
        const v = gp.axes[i];
        bar(box.querySelector(`[data-usb-dbg-bar="${i}"]`), v ?? 0);
        const el = box.querySelector(`[data-usb-dbg-val="${i}"]`)!;
        const t = fmt(v);
        if (el.textContent !== t) el.textContent = t;
        const tag = v === undefined ? '（沒有這個通道）' : tagOf(i);
        const te = box.querySelector(`[data-usb-dbg-tag="${i}"]`)!;
        if (te.textContent !== tag) te.textContent = tag;
      }
      const btns = gp.buttons.map((b, i) => `<span class="${b > 0.5 ? 'on' : ''}">B${i} ${b.toFixed(2)}</span>`).join('') || '<span>（沒有按鈕資料）</span>';
      const bb = $('[data-usb-dbg-btns]');
      if (bb.innerHTML !== btns) bb.innerHTML = btns;
      const c = gp.read();
      $('[data-usb-dbg-cmd]').textContent = `輸出 → 油門 ${c.throttle.toFixed(2)}　轉向 ${fmt(c.yaw)}　前後 ${fmt(c.pitch)}　左右 ${fmt(c.roll)}${gp.connected && !gp.throttleArmed ? '（油門桿先推到中間才接管）' : ''}`;
    }
    if (wizard) {
      if (!gp.connected) { closeWizard(false); refresh(); return; }
      const ev = wizard.feed(gp.axes, now);
      const prog = wizard.phase === 'center' || wizard.phase === 'range' ? wizard.progress(now) : 0;
      ($('[data-usb-wiz-prog]') as HTMLElement).style.width = `${(prog * 100).toFixed(0)}%`;
      if (wizard.phase === 'bind') {
        const b = wizard.strongest(gp.axes);
        $('[data-usb-wiz-detect]').textContent = b && Math.abs(b.delta) >= 0.15
          ? `偵測到 axis ${b.index}（變化 ${fmt(b.delta)}）${ev === 'hold' ? '・停住中…' : ''}`
          : '等待推桿…';
      } else if (wizard.phase === 'center') {
        $('[data-usb-wiz-detect]').textContent = '採樣中，請不要動搖桿…';
      } else if (ev !== 'wait' || !$('[data-usb-wiz-detect]').textContent) {
        $('[data-usb-wiz-detect]').textContent = '';
      }
      showWizard();
    }
  };
  raf = requestAnimationFrame(tick);

  refresh();
  return {
    refresh,
    calibrate: openWizard,
    dispose() { cancelAnimationFrame(raf); box.innerHTML = ''; },
  };
}
