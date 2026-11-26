// FDE-GCS 航線規劃頁（網頁版只負責規劃、教學、模擬預演；真機連線與飛行請用離線版 QGC／HyperQGC）
// 觸控優先：點擊區 ≥48px；地圖支援單指拖曳、雙指縮放、滾輪縮放；不依賴滑鼠 hover 與鍵盤。
import { KINDS, DEFAULT_LIMITS, newMission, newItem, stats, preflightCheck, fmtTime, offset, distance } from './mission.js';
import { toPlan, toWaypoints, toBackup, fromBackup, importAny, itemToMav } from './formats.js';
import { checkMission } from './airspace.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STORE = 'fde-gcs-planner-v1';
const ROLE = document.body.dataset.gcsRole || 'student';

// ---------- 狀態 ----------
let mission = load() || newMission({ lat: 24.5873, lon: 120.8170, amsl: 0, amslVerified: false });
let limits = { ...DEFAULT_LIMITS, ...(loadLimits() || {}) };
let selected = null;        // 選取中的任務項 id
let addKind = null;         // 點地圖新增的種類（null＝瀏覽）
let settingHome = false;
const view = { lat: mission.home.lat, lon: mission.home.lon, z: 17 };
let sitlPos = null;         // SITL 第 1 架位置（P3）

function load() { try { const j = JSON.parse(localStorage.getItem(STORE) || 'null'); return j && j.mission; } catch { return null; } }
function loadLimits() { try { return JSON.parse(localStorage.getItem(STORE) || 'null')?.limits; } catch { return null; } }
function save() { try { localStorage.setItem(STORE, JSON.stringify({ mission, limits })); } catch { /* 私密模式 */ } }
function msg(text, kind = 'info') { const el = $('plMsg'); el.textContent = text; el.dataset.kind = kind; }

// ---------- 地圖（Web 墨卡托瓦片；z≤11 Esri 世界地形、z≥12 國土測繪中心電子地圖）----------
const TILE = 256;
const proj = (lat, lon, z) => { const s = TILE * 2 ** z, x = (lon + 180) / 360 * s, r = Math.sin(lat * Math.PI / 180); return { x, y: (0.5 - Math.log((1 + r) / (1 - r)) / (4 * Math.PI)) * s }; };
const unproj = (x, y, z) => { const s = TILE * 2 ** z, lon = x / s * 360 - 180, n = Math.PI - 2 * Math.PI * y / s; return { lat: 180 / Math.PI * Math.atan(Math.sinh(n)), lon }; };
const tileUrl = (z, x, y) => z >= 12 ? `https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/${z}/${y}/${x}` : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`;

function toScreen(p) { const map = $('plMap'), c = proj(view.lat, view.lon, view.z), q = proj(p.lat, p.lon, view.z); return { x: q.x - c.x + map.clientWidth / 2, y: q.y - c.y + map.clientHeight / 2 }; }
function fromScreen(x, y) { const map = $('plMap'), c = proj(view.lat, view.lon, view.z); return unproj(c.x + x - map.clientWidth / 2, c.y + y - map.clientHeight / 2, view.z); }

function drawTiles() {
  const map = $('plMap'), layer = $('plTiles'), w = map.clientWidth, h = map.clientHeight;
  const c = proj(view.lat, view.lon, view.z), n = 2 ** view.z;
  const x0 = Math.floor((c.x - w / 2) / TILE), x1 = Math.floor((c.x + w / 2) / TILE), y0 = Math.floor((c.y - h / 2) / TILE), y1 = Math.floor((c.y + h / 2) / TILE);
  const want = new Set(), frag = [];
  for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) {
    if (ty < 0 || ty >= n) continue;
    const wx = ((tx % n) + n) % n, key = `${view.z}/${wx}/${ty}`; want.add(key);
    const left = Math.round(tx * TILE - c.x + w / 2), top = Math.round(ty * TILE - c.y + h / 2);
    let img = layer.querySelector(`img[data-k="${key}"]`);
    if (!img) { img = document.createElement('img'); img.dataset.k = key; img.alt = ''; img.draggable = false; img.src = tileUrl(view.z, wx, ty); frag.push(img); }
    img.style.transform = `translate(${left}px,${top}px)`;
  }
  layer.querySelectorAll('img').forEach(i => { if (!want.has(i.dataset.k)) i.remove(); });
  frag.forEach(i => layer.appendChild(i));
}

function drawOverlay() {
  const s = stats(mission, limits), svg = $('plSvg');
  const pts = s.path.map(toScreen);
  let h = `<polyline points="${pts.map(p => `${p.x},${p.y}`).join(' ')}" class="pl-route"/>`;
  const hp = toScreen(mission.home);
  h += `<g class="pl-home" transform="translate(${hp.x},${hp.y})"><circle r="16"/><text y="5">H</text></g>`;
  let n = 0;
  mission.items.forEach(it => {
    const k = KINDS[it.kind]; if (!k.nav || it.kind === 'takeoff' || it.kind === 'rtl') return;
    n++; const p = toScreen(it.kind === 'land' && !it.lat ? mission.home : it);
    h += `<g class="pl-wp ${it.id === selected ? 'sel' : ''}" data-id="${it.id}" transform="translate(${p.x},${p.y})"><circle r="20"/><text y="6">${n}</text></g>`;
  });
  if (preview.on) { const p = toScreen(preview.pos); h += `<g class="pl-drone" transform="translate(${p.x},${p.y})"><circle r="11"/></g>`; }
  // SITL 第 1 架的即時位置（來自 Gateway 遙測；斷線時 sitlPos 會清空）
  if (sitlPos) { const p = toScreen(sitlPos); h += `<g class="pl-drone pl-sitl" transform="translate(${p.x},${p.y})"><circle r="9"/><text x="14" y="22">SITL</text></g>`; }
  svg.innerHTML = h;
}

// 匯入或開啟任務後：把地圖中心移到任務範圍中央，並縮放到整條航線都看得到（最大 z19，留 15% 邊界）
function fitView() {
  const pts = [mission.home, ...mission.items.filter(i => KINDS[i.kind].nav && (i.lat || i.lon))];
  const lats = pts.map(p => p.lat), lons = pts.map(p => p.lon);
  const box = { n: Math.max(...lats), s: Math.min(...lats), e: Math.max(...lons), w: Math.min(...lons) };
  view.lat = (box.n + box.s) / 2; view.lon = (box.e + box.w) / 2;
  const map = $('plMap'), W = map.clientWidth * 0.7 || 600, H = map.clientHeight * 0.7 || 400;
  let z = 19;
  while (z > 3) { const a = proj(box.n, box.w, z), b = proj(box.s, box.e, z); if (b.x - a.x <= W && b.y - a.y <= H) break; z--; }
  view.z = z;
}
function redraw() { drawTiles(); drawOverlay(); }

// 指標事件：拖曳地圖、拖曳航點、雙指縮放、點擊新增
const pointers = new Map(); let drag = null, pinch = null;
function setupMap() {
  const map = $('plMap');
  map.addEventListener('pointerdown', e => {
    map.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const wp = e.target.closest?.('.pl-wp');
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: view.z }; drag = null; return; }
    drag = { x: e.clientX, y: e.clientY, moved: false, wp: wp ? wp.dataset.id : null, c: proj(view.lat, view.lon, view.z) };
    if (drag.wp) { selected = drag.wp; renderList(); }
  });
  map.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) { const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const nz = Math.max(4, Math.min(19, Math.round(pinch.z + Math.log2(d / pinch.d)))); if (nz !== view.z) { view.z = nz; redraw(); } return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 6) drag.moved = true;
    if (!drag.moved) return;
    if (drag.wp) {
      const r = map.getBoundingClientRect(); const ll = fromScreen(e.clientX - r.left, e.clientY - r.top);
      const it = mission.items.find(x => x.id === drag.wp); Object.assign(it, ll); drawOverlay(); renderStats();
    } else { const ll = unproj(drag.c.x - dx, drag.c.y - dy, view.z); view.lat = ll.lat; view.lon = ll.lon; redraw(); }
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (drag && !drag.moved && !drag.wp) { const r = map.getBoundingClientRect(); onMapTap(fromScreen(e.clientX - r.left, e.clientY - r.top)); }
    if (drag && drag.wp && drag.moved) { save(); renderList(); }
    drag = null;
  };
  map.addEventListener('pointerup', end); map.addEventListener('pointercancel', end);
  map.addEventListener('wheel', e => { e.preventDefault(); view.z = Math.max(4, Math.min(19, view.z + (e.deltaY < 0 ? 1 : -1))); redraw(); }, { passive: false });
  new ResizeObserver(redraw).observe(map);
}

function onMapTap(ll) {
  if (settingHome) { mission.home = { ...mission.home, lat: ll.lat, lon: ll.lon }; settingHome = false; $('plSetHome').classList.remove('on'); commit('已設定起點（Home）'); return; }
  if (!addKind) return;
  const it = newItem(addKind, { ...ll, alt: lastAlt() });
  insertItem(it); commit(`已新增${KINDS[addKind].name}`);
}
function lastAlt() { const n = [...mission.items].reverse().find(i => KINDS[i.kind].nav && i.alt > 0); return n ? n.alt : 20; }
function insertItem(it) {
  // 插在返航／降落之前，避免航點落在任務結束之後
  const endIdx = mission.items.findIndex(i => i.kind === 'rtl' || i.kind === 'land');
  if (endIdx >= 0 && !['rtl', 'land'].includes(it.kind)) mission.items.splice(endIdx, 0, it); else mission.items.push(it);
  selected = it.id;
}
function commit(text) { save(); renderList(); redraw(); renderStats(); if (text) msg(text, 'ok'); }

// ---------- 任務清單與編輯 ----------
function renderList() {
  $('plItems').innerHTML = mission.items.map((it, i) => `<li class="${it.id === selected ? 'sel' : ''}" data-id="${it.id}">
    <button type="button" class="pl-row" data-act="sel" data-id="${it.id}"><b>${i + 1}</b>${esc(KINDS[it.kind].name)}${KINDS[it.kind].nav && !['rtl', 'land'].includes(it.kind) ? `<small>${it.alt} m</small>` : ''}${it.frame !== undefined && it.frame !== 3 ? '<small class="warn">非相對高度</small>' : ''}</button>
    <button type="button" class="pl-icon" data-act="up" data-id="${it.id}" aria-label="上移">↑</button>
    <button type="button" class="pl-icon" data-act="down" data-id="${it.id}" aria-label="下移">↓</button>
    <button type="button" class="pl-icon danger" data-act="del" data-id="${it.id}" aria-label="刪除">✕</button></li>`).join('') || '<li class="pl-empty">還沒有任務項：先按「起飛」，再選「航點」並點地圖。</li>';
  if (mission.unsupported.length) $('plItems').insertAdjacentHTML('beforeend', `<li class="pl-empty warn">另有 ${mission.unsupported.length} 個匯入時不支援的項目（不會匯出）</li>`);
  renderEditor();
}
$('plItems').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const i = mission.items.findIndex(x => x.id === b.dataset.id); if (i < 0) return;
  if (b.dataset.act === 'sel') { selected = b.dataset.id; const it = mission.items[i]; if (KINDS[it.kind].nav && it.lat) { view.lat = it.lat; view.lon = it.lon; } renderList(); redraw(); return; }
  if (b.dataset.act === 'del') { mission.items.splice(i, 1); selected = null; return commit('已刪除'); }
  const j = b.dataset.act === 'up' ? i - 1 : i + 1; if (j < 0 || j >= mission.items.length) return;
  [mission.items[i], mission.items[j]] = [mission.items[j], mission.items[i]]; commit();
});

function field(label, key, it, step = 1, min = 0, unit = '') {
  return `<label class="pl-field">${label}<input type="number" inputmode="decimal" step="${step}" min="${min}" data-key="${key}" value="${it[key] ?? ''}"><span>${unit}</span></label>`;
}
function renderEditor() {
  const it = mission.items.find(x => x.id === selected), el = $('plEditor');
  if (!it) { el.innerHTML = '<p class="pl-hint">點清單或地圖上的航點來編輯。</p>'; return; }
  let h = `<h3>${esc(KINDS[it.kind].name)}</h3>`;
  if (KINDS[it.kind].nav && !['rtl', 'land'].includes(it.kind)) h += field('高度（相對 Home）', 'alt', it, 1, 0, 'm');
  if (it.kind === 'waypoint') h += field('停留', 'hold', it, 1, 0, '秒');
  if (it.kind === 'loiter_time') h += field('盤旋時間', 'loiterSeconds', it, 1, 0, '秒') + field('半徑（正＝順時針）', 'radius', it, 1, -500, 'm');
  if (it.kind === 'loiter_turns') h += field('圈數', 'loiterTurns', it, 1, 1, '圈') + field('半徑（負＝逆時針）', 'radius', it, 1, -500, 'm');
  if (it.kind === 'speed') h += field('速度', 'speed', it, 0.5, 0.5, 'm/s');
  if (it.kind === 'servo') h += field('舵機編號', 'servo', it, 1, 1) + field('PWM', 'pwm', it, 10, 800, 'µs') + '<p class="pl-hint">預留功能：只寫進任務檔，網頁不會控制任何舵機。</p>';
  if (it.kind === 'photo') h += '<p class="pl-hint">寫入 DO_DIGICAM_CONTROL（拍一張）。</p>';
  if (it.kind === 'rtl') h += '<p class="pl-hint">返航：先爬升到飛控設定的返航高度，回 Home 後降落。</p>';
  if (KINDS[it.kind].nav && it.lat && !['takeoff', 'rtl'].includes(it.kind)) h += `<p class="pl-hint">位置 ${it.lat.toFixed(7)}, ${it.lon.toFixed(7)}（可直接在地圖拖曳）</p>`;
  el.innerHTML = h;
}
$('plEditor').addEventListener('change', e => {
  const k = e.target.dataset.key; if (!k) return;
  const it = mission.items.find(x => x.id === selected); const v = Number(e.target.value);
  if (Number.isFinite(v)) { it[k] = v; commit(); }
});

// ---------- 統計與高度剖面 ----------
function renderStats() {
  const c = preflightCheck(mission, limits), s = c.stats;
  $('plStats').innerHTML = `<div><small>水平航程</small><b>${Math.round(s.horiz)} m</b></div><div><small>預估時間</small><b>${fmtTime(s.time)}</b></div>
    <div><small>最高高度</small><b>${s.maxAlt} m</b></div><div><small>離起點最遠</small><b>${Math.round(s.maxHome)} m</b></div>
    <div><small>預估用電</small><b class="${s.batteryUse > 1 ? 'bad' : s.batteryUse > 0.8 ? 'warn' : ''}">${isFinite(s.batteryUse) ? Math.round(s.batteryUse * 100) + '%' : '—'}</b></div>`;
  $('plCheck').innerHTML = c.errors.map(x => `<li class="bad">✕ ${esc(x)}</li>`).join('') + c.warnings.map(x => `<li class="warn">！${esc(x)}</li>`).join('') || '<li class="ok">✓ 基本檢查通過（匯出時還會查空域）</li>';
  drawProfile(s.profile);
}
function drawProfile(pr) {
  const cv = $('plProfile'), g = cv.getContext('2d'), W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientHeight * devicePixelRatio;
  g.clearRect(0, 0, W, H);
  const maxD = Math.max(1, pr.at(-1)?.d || 1), maxA = Math.max(limits.maxAltRel, ...pr.map(p => p.alt)) * 1.1;
  const X = d => 40 * devicePixelRatio + d / maxD * (W - 50 * devicePixelRatio), Y = a => H - 20 * devicePixelRatio - a / maxA * (H - 30 * devicePixelRatio);
  g.strokeStyle = '#e5534b'; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(X(0), Y(limits.maxAltRel)); g.lineTo(X(maxD), Y(limits.maxAltRel)); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#9fb2d0'; g.font = `${11 * devicePixelRatio}px sans-serif`; g.fillText(`上限 ${limits.maxAltRel} m`, X(0), Y(limits.maxAltRel) - 4);
  g.strokeStyle = '#38bdf8'; g.lineWidth = 2 * devicePixelRatio; g.beginPath(); pr.forEach((p, i) => i ? g.lineTo(X(p.d), Y(p.alt)) : g.moveTo(X(p.d), Y(p.alt))); g.stroke();
  g.fillText('0', 6 * devicePixelRatio, Y(0)); g.fillText(`${Math.round(maxD)} m`, W - 60 * devicePixelRatio, H - 4 * devicePixelRatio);
}

// ---------- 工具列 ----------
document.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.add;
  if (!KINDS[k].nav || k === 'takeoff' || k === 'rtl') { insertItem(newItem(k, { alt: k === 'takeoff' ? 10 : lastAlt() })); return commit(`已新增${KINDS[k].name}`); }
  addKind = addKind === k ? null : k; settingHome = false;
  document.querySelectorAll('[data-add]').forEach(x => x.classList.toggle('on', x.dataset.add === addKind));
  msg(addKind ? `點地圖新增「${KINDS[k].name}」，再按一次結束` : '瀏覽模式');
}));
$('plSetHome').addEventListener('click', () => { settingHome = !settingHome; addKind = null; document.querySelectorAll('[data-add]').forEach(x => x.classList.remove('on')); $('plSetHome').classList.toggle('on', settingHome); msg(settingHome ? '點地圖設定起點（Home）' : '瀏覽模式'); });
$('plHomeAmsl').addEventListener('change', e => { mission.home.amsl = Number(e.target.value) || 0; mission.home.amslVerified = $('plHomeVerified').checked; commit(); });
$('plHomeVerified').addEventListener('change', e => { mission.home.amslVerified = e.target.checked; commit(); });
$('plTitle').addEventListener('change', e => { mission.title = e.target.value.slice(0, 60); save(); });
$('plNew').addEventListener('click', () => { if (!confirm('清除目前任務，重新開始？（已匯出的檔案不受影響）')) return; mission = newMission(mission.home); selected = null; setCloudId(null); commit('已建立新任務'); refreshCloud(); });

// 限制設定
const LIM_FIELDS = [['maxAltRel', '高度上限（相對 Home）', 'm'], ['maxDistHome', '離起點最遠', 'm'], ['maxRoute', '總航程上限', 'm'], ['flightMinutes', '電池可用飛行時間', '分鐘'], ['reservePct', '電量保留', '%']];
$('plLimits').innerHTML = LIM_FIELDS.map(([k, n, u]) => `<label class="pl-field">${n}<input type="number" inputmode="decimal" data-lim="${k}" value="${limits[k]}"><span>${u}</span></label>`).join('') + '<button type="button" class="pl-btn ghost" id="plLimReset">恢復預設</button>';
$('plLimits').addEventListener('change', e => { const k = e.target.dataset.lim; if (k && Number.isFinite(Number(e.target.value))) { limits[k] = Number(e.target.value); save(); renderStats(); } });
$('plLimits').addEventListener('click', e => { if (e.target.id === 'plLimReset') { limits = { ...DEFAULT_LIMITS }; save(); location.reload(); } });

// ---------- 匯入／匯出 ----------
$('plImportFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const r = importAny(f.name, await f.text());
    mission = r.mission; selected = null; fitView();
    $('plTitle').value = mission.title || f.name; $('plHomeAmsl').value = mission.home.amsl; $('plHomeVerified').checked = !!mission.home.amslVerified;
    commit(`已匯入 ${f.name}（${mission.items.length} 項）`);
    if (r.warnings.length) showDialog('匯入完成，但有以下提醒', r.warnings.map(w => `<li class="warn">${esc(w)}</li>`).join(''), [['知道了', null]]);
  } catch (err) { showDialog('匯入失敗（原任務未改變）', `<li class="bad">${esc(err.message)}</li>`, [['關閉', null]]); }
});

async function doExport(kind) {
  msg('匯出前檢查：查詢民航局空域中…');
  const s = stats(mission, limits);
  const pts = s.path.filter(p => p.item && p.label !== 'Home');
  let air = [];
  try { air = await checkMission(pts, (i, n) => msg(`查詢空域 ${i}／${n}…`)); } catch { air = [{ zone: 'unknown', name: '空域查詢失敗' }]; }
  const c = preflightCheck(mission, limits, air);
  if (!c.ok) { msg('匯出前檢查未通過', 'bad'); return showDialog('不能匯出：請先修正', c.errors.map(x => `<li class="bad">✕ ${esc(x)}</li>`).join('') + c.warnings.map(x => `<li class="warn">！${esc(x)}</li>`).join(''), [['關閉', null]]); }
  const go = () => {
    const base = (mission.title || 'mission').replace(/[\\/:*?"<>|]/g, '_');
    if (kind === 'plan') download(`${base}.plan`, toPlan(mission), 'application/json');
    if (kind === 'waypoints') { const w = toWaypoints(mission); download(`${base}.waypoints`, w.text, 'text/plain'); download(`${base}.waypoints.json`, w.sidecar, 'application/json'); if (w.lost.length) msg(`已匯出；注意 WPL 不含：${w.lost.join('、')}`, 'warn'); }
    if (kind === 'json') download(`${base}.fde-gcs.json`, toBackup(mission), 'application/json');
    if (!msg.lastWarn) msg('已匯出。格式依官方文件實作，請在離線版 QGC 載入確認。', 'ok');
  };
  const notes = c.warnings.map(x => `<li class="warn">！${esc(x)}</li>`).join('');
  if (c.needConfirm.length) return showDialog('黃區提醒：需要再確認一次', c.needConfirm.map(x => `<li class="warn">${esc(x)}</li>`).join('') + notes, [['我已確認，匯出', go], ['取消', null]]);
  if (notes) return showDialog('匯出提醒', notes, [['匯出', go], ['取消', null]]);
  go();
}
document.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', () => doExport(b.dataset.export)));

function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function showDialog(title, listHtml, buttons) {
  const d = $('plDialog');
  d.innerHTML = `<h3>${esc(title)}</h3><ul class="pl-list">${listHtml}</ul><div class="pl-actions">${buttons.map((b, i) => `<button type="button" class="pl-btn ${i ? 'ghost' : ''}" data-i="${i}">${esc(b[0])}</button>`).join('')}</div>`;
  d.querySelectorAll('button').forEach(b => b.onclick = () => { d.close(); const f = buttons[Number(b.dataset.i)][1]; if (f) f(); });
  d.showModal();
}

// ---------- 本機模擬預演（非 SITL、非真機）：沿規劃路徑移動並記錄回放檔 ----------
const preview = { on: false, pos: null, t: 0, raf: 0, rec: [] };
$('plPreview').addEventListener('click', () => {
  if (preview.on) { stopPreview('已停止預演'); return; }
  const c = preflightCheck(mission, limits);
  if (c.errors.length) return showDialog('先修正再預演', c.errors.map(x => `<li class="bad">✕ ${esc(x)}</li>`).join(''), [['關閉', null]]);
  const s = c.stats, path = s.path, speed = Number($('plPreviewSpeed').value) || 4;
  const segs = []; let T = 0;
  for (let i = 1; i < path.length; i++) { const a = path[i - 1], b = path[i]; const d = distance(a, b), dz = Math.abs(b.alt - a.alt); const dur = Math.max(0.5, (d / (mission.hoverSpeed || 5)) + dz / (b.alt > a.alt ? limits.climbRate : limits.descentRate)); segs.push({ a, b, t0: T, dur }); T += dur; }
  Object.assign(preview, { on: true, t: 0, rec: [], segs, T, last: performance.now(), speed });
  $('plPreview').textContent = '■ 停止預演'; msg(`本機模擬預演中（${speed}× 速度，非 SITL、非真機）`);
  const tick = now => {
    preview.t += (now - preview.last) / 1000 * preview.speed; preview.last = now;
    const sg = preview.segs.find(x => preview.t < x.t0 + x.dur) || preview.segs.at(-1);
    const f = Math.min(1, (preview.t - sg.t0) / sg.dur);
    preview.pos = { lat: sg.a.lat + (sg.b.lat - sg.a.lat) * f, lon: sg.a.lon + (sg.b.lon - sg.a.lon) * f, alt: sg.a.alt + (sg.b.alt - sg.a.alt) * f };
    const batt = Math.max(0, 100 - preview.t / (limits.flightMinutes * 60) * 100);
    if (!preview.rec.length || preview.t - preview.rec.at(-1).t >= 1) preview.rec.push({ t: +preview.t.toFixed(1), lat: +preview.pos.lat.toFixed(7), lon: +preview.pos.lon.toFixed(7), alt: +preview.pos.alt.toFixed(1), batteryPct: +batt.toFixed(1) });
    $('plPreviewInfo').textContent = `${fmtTime(preview.t)}／${fmtTime(preview.T)}｜高度 ${preview.pos.alt.toFixed(1)} m｜估算電量 ${batt.toFixed(0)}%`;
    drawOverlay();
    if (preview.t >= preview.T) return stopPreview('預演完成，可存成回放檔');
    preview.raf = requestAnimationFrame(tick);
  };
  preview.raf = requestAnimationFrame(tick);
});
function stopPreview(text) { cancelAnimationFrame(preview.raf); preview.on = false; $('plPreview').textContent = '▶ 本機預演'; $('plReplay').disabled = !preview.rec.length; msg(text, 'ok'); drawOverlay(); }
$('plReplay').addEventListener('click', () => {
  const rep = { format: 'fde-gcs-replay', version: 1, source: 'local-preview（本機運動學估算，非 SITL、非真機）', generator: 'FDE-GCS', createdAt: new Date().toISOString(), missionTitle: mission.title, limits, samples: preview.rec };
  download(`${(mission.title || 'mission').replace(/[\\/:*?"<>|]/g, '_')}.replay.json`, JSON.stringify(rep, null, 2), 'application/json');
});

// ---------- 雲端任務（P4）：存到伺服器、列表、開啟、刪除；教師評分與複製 ----------
const API = '/gcs/api/missions/';
const CLOUD_KEY = 'fde-gcs-planner-cloud-v1';
// 目前畫面上的任務對應到哪一筆雲端任務（只有自己的才會記，別人的開啟後再存會變成新的一筆）
let cloudId = (() => { try { return Number(localStorage.getItem(CLOUD_KEY)) || null; } catch { return null; } })();
function setCloudId(id) { cloudId = id; try { id ? localStorage.setItem(CLOUD_KEY, String(id)) : localStorage.removeItem(CLOUD_KEY); } catch { /* 私密模式 */ } }
async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-CSRFToken': document.body.dataset.csrf || '' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `伺服器回應 ${r.status}`);
  return j;
}
const REVIEW = { PASS: ['PASS', 'ok'], NG: ['NG', 'bad'], '': ['待評分', ''] };
async function refreshCloud() {
  const list = $('plCloudList');
  try {
    const { missions } = await api(API);
    if (!missions.length) { list.innerHTML = '<li class="pl-empty">還沒有雲端任務。</li>'; return; }
    list.innerHTML = missions.map(m => {
      const [rv, cls] = REVIEW[m.review_status] || REVIEW[''];
      const who = m.is_mine ? '我的' : esc(m.owner);
      const btns = [`<button type="button" class="pl-icon" data-cloud="open" data-id="${m.id}" title="開啟" aria-label="開啟">開</button>`];
      if (m.can_review) btns.push(`<button type="button" class="pl-icon" data-cloud="PASS" data-id="${m.id}" aria-label="評 PASS">✓</button>`, `<button type="button" class="pl-icon danger" data-cloud="NG" data-id="${m.id}" aria-label="評 NG">✕</button>`);
      if (!m.is_mine) btns.push(`<button type="button" class="pl-icon" data-cloud="copy" data-id="${m.id}" title="複製到我的任務" aria-label="複製">複</button>`);
      if (m.is_mine) btns.push(`<button type="button" class="pl-icon danger" data-cloud="delete" data-id="${m.id}" title="刪除" aria-label="刪除">刪</button>`);
      return `<li class="${m.id === cloudId ? 'sel' : ''}"><span class="pl-row"><b>${who}</b>${esc(m.title)}<small class="${cls}">${m.item_count} 項｜${rv}${m.review_note ? '：' + esc(m.review_note) : ''}</small></span>${btns.join('')}</li>`;
    }).join('');
  } catch (err) { list.innerHTML = `<li class="pl-empty warn">無法讀取雲端任務：${esc(err.message)}</li>`; }
}
$('plCloudSave').addEventListener('click', async () => {
  try {
    const body = { content: toBackup(mission) };
    let r;
    try { r = cloudId ? await api(`${API}${cloudId}/`, 'PUT', body) : null; } catch { r = null; }   // 原本那筆被刪或不是自己的 → 改存成新的一筆
    if (!r) r = await api(API, 'POST', body);
    setCloudId(r.mission.id);
    msg(`已存到雲端（${r.mission.title}）`, 'ok'); refreshCloud();
  } catch (err) { msg(`存到雲端失敗：${err.message}`, 'bad'); }
});
$('plCloudRefresh').addEventListener('click', refreshCloud);
$('plCloudList').addEventListener('click', async e => {
  const b = e.target.closest('[data-cloud]'); if (!b) return;
  const id = Number(b.dataset.id), act = b.dataset.cloud;
  try {
    if (act === 'open') {
      const { mission: m } = await api(`${API}${id}/`);
      mission = fromBackup(m.content).mission; selected = null; fitView();
      setCloudId(m.is_mine ? id : null);
      $('plTitle').value = mission.title; $('plHomeAmsl').value = mission.home.amsl; $('plHomeVerified').checked = !!mission.home.amslVerified;
      commit(m.is_mine ? `已開啟雲端任務「${m.title}」` : `已開啟 ${m.owner} 的任務（唯讀原件；存檔會另存成你自己的一筆）`);
    } else if (act === 'PASS' || act === 'NG') {
      await api(`${API}${id}/review/`, 'POST', { result: act }); msg(`已評為 ${act}`, 'ok');
    } else if (act === 'copy') {
      const r = await api(`${API}${id}/copy/`, 'POST', {}); msg(`已複製到我的任務：${r.mission.title}`, 'ok');
    } else if (act === 'delete') {
      if (!confirm('刪除這筆雲端任務？（已匯出的檔案不受影響）')) return;
      await api(`${API}${id}/`, 'DELETE', {}); if (id === cloudId) setCloudId(null); msg('已刪除雲端任務', 'ok');
    }
    refreshCloud();
  } catch (err) { msg(`操作失敗：${err.message}`, 'bad'); }
});
$('plCloudTitle').textContent = ROLE === 'teacher' ? '雲端任務（我的＋班級學員）' : '雲端任務（我的）';

// ---------- SITL 任務預演（P3）：教師控制票 → WebSocket 連本機 SITL Gateway → 上傳任務到第 1 架並執行 ----------
// 只連 Gateway（Gateway 只連 127.0.0.1 的 SITL，沒有真機路徑）；任務項由 formats.js 的 itemToMav 轉換，Gateway 會再檢查一次。
const SITL_ON = document.body.dataset.sitl === '1';
let sitlWs = null, sitlPending = null;
function sitlInfo(text, kind = '') { const el = $('plSitlInfo'); el.textContent = text; el.dataset.kind = kind; }
function sitlButtons(connected) { $('plSitlSend').disabled = !SITL_ON; $('plSitlRtl').disabled = !connected; }
async function sitlConnect() {
  if (sitlWs && sitlWs.readyState === WebSocket.OPEN) return sitlWs;
  const res = await fetch('/gcs/api/sitl/ticket/', { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': document.body.dataset.csrf || '' }, body: JSON.stringify({ scope: 'control' }) });
  const t = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(t.error === 'teacher_only' ? '只有教師能送任務到 SITL' : `取得控制票失敗（${t.error || res.status}）`);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${t.gateway_url}/?ticket=${encodeURIComponent(t.ticket)}`);
    const timer = setTimeout(() => { ws.close(); reject(new Error('連不到 SITL Gateway（教室電腦是否已啟動多機仿真？）')); }, 5000);
    ws.onopen = () => { clearTimeout(timer); sitlWs = ws; sitlButtons(true); resolve(ws); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('連不到 SITL Gateway（教室電腦是否已啟動多機仿真？）')); };
    ws.onclose = () => { sitlWs = null; sitlPos = null; sitlButtons(false); drawOverlay(); };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'ack' && sitlPending) { const p = sitlPending; sitlPending = null; m.ok ? p.resolve(m) : p.reject(new Error(m.error || '指令被拒絕')); }
      if (m.type === 'fleet') {
        const v = m.vehicles && m.vehicles[0];
        sitlPos = v && v.online && v.lat ? { lat: v.lat, lon: v.lon } : null;
        if (v) sitlInfo(`${m.job ? m.job.text : ''}｜第 1 架：${v.online ? `${v.mode}、高度 ${Number(v.alt_m).toFixed(1)} m、電量 ${v.battery_pct ?? '—'}%` : '未連線'}`, m.job && !m.job.ok ? 'bad' : '');
        drawOverlay();
      }
    };
  });
}
function sitlSend(action, args) {
  return new Promise((resolve, reject) => {
    sitlPending = { resolve, reject };
    sitlWs.send(JSON.stringify({ type: 'cmd', action, args }));
    setTimeout(() => { if (sitlPending && sitlPending.resolve === resolve) { sitlPending = null; reject(new Error('Gateway 沒有回應')); } }, 10000);
  });
}
$('plSitlSend').addEventListener('click', async () => {
  // 與匯出相同的飛行前檢查（不查民航局空域：SITL 是本機模擬）
  const c = preflightCheck(mission, limits);
  if (!c.ok) return showDialog('先修正再送到 SITL', c.errors.map(x => `<li class="bad">✕ ${esc(x)}</li>`).join(''), [['關閉', null]]);
  let items;
  try { items = mission.items.map(it => { const x = itemToMav(it, mission.home); return { command: x.command, frame: x.frame, params: x.params }; }); }
  catch (err) { return showDialog('任務無法轉換', `<li class="bad">${esc(err.message)}</li>`, [['關閉', null]]); }
  showDialog('送到 SITL 預演？', `<li>會把 ${items.length} 項任務上傳到<b>本機模擬機第 1 架</b>，自動解鎖、起飛並以 AUTO 執行。</li><li class="warn">這是 SITL 模擬，不會連到真機。SITL 的 Home 以模擬器設定為準，航點與 Home 距離需在 2 km 內。</li>`, [['送出', async () => {
    try {
      sitlInfo('連線 SITL Gateway…'); await sitlConnect();
      const ack = await sitlSend('mission_preview', { items });
      sitlInfo(ack.text || '已送出', 'ok'); msg('已送到 SITL 預演（第 1 架）', 'ok');
    } catch (err) { sitlInfo(err.message, 'bad'); msg(`SITL 預演失敗：${err.message}`, 'bad'); }
  }], ['取消', null]]);
});
$('plSitlRtl').addEventListener('click', async () => {
  try { await sitlSend('rtl', {}); sitlInfo('已下達返航（全部 SITL）', 'ok'); } catch (err) { sitlInfo(err.message, 'bad'); }
});
sitlButtons(false);

// ---------- 啟動 ----------
$('plTitle').value = mission.title; $('plHomeAmsl').value = mission.home.amsl; $('plHomeVerified').checked = !!mission.home.amslVerified;
$('plRole').textContent = ROLE === 'teacher' ? '教師' : '學員';
setupMap(); renderList(); renderStats(); redraw(); refreshCloud();
window.__fdePlanner = { get mission() { return mission; }, get limits() { return limits; } };   // 供自動化測試讀取
