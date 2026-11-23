// FDE-GCS 平板版相容性測試頁：顯示偵測結果表，可截圖或複製 JSON 回報
import { detect, capabilityPlan, STATUS_TEXT } from './compat_detect.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function render() {
  const rows = detect(window);
  const plan = capabilityPlan(rows);
  $('compatTime').textContent = new Date().toLocaleString('zh-TW', { hour12: false });
  $('compatRows').innerHTML = rows.map(r => `<tr data-key="${r.key}" data-status="${r.status}">
      <th scope="row">${esc(r.name)}</th>
      <td><span class="compat-badge" data-status="${r.status}">${STATUS_TEXT[r.status]}</span></td>
      <td class="compat-value">${esc(r.value)}</td>
      <td class="compat-note">${esc(r.note)}</td></tr>`).join('');
  const items = [
    ['模擬模式（SITL 閘道）', plan.simulation], ['回放模式（載入遙測檔）', plan.replay],
    ['真機模式（USB 連飛控）', plan.realDevice], ['全螢幕', plan.fullscreen], ['螢幕常亮', plan.wakeLock], ['離線殼（PWA）', plan.offlineShell]
  ];
  $('compatPlan').innerHTML = items.map(([n, v]) => `<li data-on="${v}"><span>${v ? '✓ 會提供' : '✕ 不提供'}</span>${esc(n)}</li>`).join('');
  $('compatReal').hidden = plan.realDevice;
  window.__fdeCompat = { rows, plan };   // 供自動化測試讀取
  return { rows, plan };
}

const result = render();
$('compatCopy').addEventListener('click', async () => {
  const text = JSON.stringify({ when: new Date().toISOString(), ...result }, null, 2);
  try { await navigator.clipboard.writeText(text); $('compatMsg').textContent = '已複製，可貼到 LINE 傳給我們。'; }
  catch { $('compatJson').hidden = false; $('compatJson').value = text; $('compatJson').select(); $('compatMsg').textContent = '此瀏覽器不允許自動複製，請長按下方文字全選後複製。'; }
});
$('compatAgain').addEventListener('click', () => { render(); $('compatMsg').textContent = '已重新偵測。'; });
window.addEventListener('resize', () => render());
