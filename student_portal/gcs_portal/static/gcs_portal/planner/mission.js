// FDE-GCS 航線規劃：任務資料模型、幾何、統計與匯出前檢查（純函式，可在 node 測試）
// 高度一律「相對 Home」（MAV_FRAME_GLOBAL_RELATIVE_ALT＝3），見 docs/fde-gcs/FDE_GCS_PLAN_FORMAT_P0.md
// 網頁版只做規劃／教學／模擬預演；不提供真機解鎖、起飛、參數寫入。

export const VERSION = 'FDE-GCS Planner 1.0';
export const FRAME = { GLOBAL: 0, RELATIVE: 3, TERRAIN: 10 };
export const CMD = { WAYPOINT: 16, LOITER_TURNS: 18, LOITER_TIME: 19, RTL: 20, LAND: 21, TAKEOFF: 22, CHANGE_SPEED: 178, SET_SERVO: 183, DIGICAM: 203, DO_JUMP: 177 };

// 任務項種類（畫面用名稱）；servo 只預留、不連真機
export const KINDS = {
  takeoff: { name: '起飛', cmd: CMD.TAKEOFF, nav: true },
  waypoint: { name: '航點', cmd: CMD.WAYPOINT, nav: true },
  loiter_time: { name: '盤旋（秒）', cmd: CMD.LOITER_TIME, nav: true },
  loiter_turns: { name: '盤旋（圈）', cmd: CMD.LOITER_TURNS, nav: true },
  photo: { name: '拍照', cmd: CMD.DIGICAM, nav: false },
  speed: { name: '改變速度', cmd: CMD.CHANGE_SPEED, nav: false },
  servo: { name: '舵機／投放（預留）', cmd: CMD.SET_SERVO, nav: false },
  rtl: { name: '返航', cmd: CMD.RTL, nav: true },
  land: { name: '降落', cmd: CMD.LAND, nav: true }
};

// 預設值（使用者 2026-11-24 同意用預設值；畫面上可調）
export const DEFAULT_LIMITS = Object.freeze({
  maxAltRel: 120,        // 高度上限 m（相對 Home）
  maxDistHome: 500,      // 離起點最遠 m
  maxRoute: 3000,        // 總航程 m
  flightMinutes: 12,     // 一顆電池可用飛行時間（分鐘，保守）
  reservePct: 30,        // 保留比例 %
  climbRate: 2.5,        // 爬升 m/s（估時用）
  descentRate: 1.5       // 下降 m/s
});

export function newMission(home = { lat: 24.0, lon: 120.0, amsl: 0, amslVerified: false }) {
  return {
    format: 'fde-gcs-mission', version: 1,
    title: '未命名任務',
    home: { ...home },
    hoverSpeed: 5,          // m/s，多旋翼預設前進速度
    items: [],
    geoFence: { circles: [], polygons: [] },   // 只存在 .plan
    rallyPoints: [],
    formation: null,        // 多機／編隊預留：{ vehicles:[{ id, offsetN, offsetE }] }（本期不做畫面）
    unsupported: []         // 匯入時遇到、本版不支援的項目（保留原文，不默默丟棄）
  };
}

let seq = 1;
export function newItem(kind, at = {}) {
  const base = { id: `it${Date.now().toString(36)}${(seq++).toString(36)}`, kind, lat: at.lat ?? 0, lon: at.lon ?? 0, alt: at.alt ?? 20,
    hold: 0, speed: null, loiterSeconds: 30, loiterTurns: 1, radius: 10, servo: 9, pwm: 1500 };
  if (kind === 'takeoff') base.alt = at.alt ?? 10;
  return base;
}

// ---------- 幾何（WGS84 球面近似，教學規劃精度足夠）----------
const R = 6371008.8;
const rad = d => d * Math.PI / 180;
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
export function offset(p, north, east) {
  const lat = p.lat + (north / R) * 180 / Math.PI;
  const lon = p.lon + (east / (R * Math.cos(rad(p.lat)))) * 180 / Math.PI;
  return { lat, lon };
}

/** 依任務項推出飛行路徑點（含起飛垂直段、RTL 回 Home、LAND 位置） */
export function flightPath(m) {
  const pts = [{ lat: m.home.lat, lon: m.home.lon, alt: 0, label: 'Home' }];
  let cur = pts[0];
  for (const it of m.items) {
    const k = KINDS[it.kind]; if (!k || !k.nav) continue;
    let p;
    if (it.kind === 'takeoff') p = { lat: cur.lat, lon: cur.lon, alt: it.alt };
    else if (it.kind === 'rtl') p = { lat: m.home.lat, lon: m.home.lon, alt: cur.alt, rtl: true };
    else if (it.kind === 'land') p = { lat: it.lat || cur.lat, lon: it.lon || cur.lon, alt: 0 };
    else p = { lat: it.lat, lon: it.lon, alt: it.alt };
    p.item = it.id; p.label = KINDS[it.kind].name;
    pts.push(p); cur = p;
    if (it.kind === 'rtl') { pts.push({ lat: m.home.lat, lon: m.home.lon, alt: 0, label: '返航降落', item: it.id }); cur = pts.at(-1); }
  }
  return pts;
}

/** 統計：水平航程、預估時間、最高高度、離 Home 最遠、高度剖面 */
export function stats(m, lim = DEFAULT_LIMITS) {
  const path = flightPath(m);
  let horiz = 0, time = 0, maxAlt = 0, maxHome = 0, speed = m.hoverSpeed || 5;
  const profile = [{ d: 0, alt: 0 }];
  const speedAt = new Map();
  m.items.forEach(it => { if (it.kind === 'speed' && it.speed > 0) speedAt.set(it.id, it.speed); });
  let idx = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    // 改變速度：在此航段之前出現的 DO_CHANGE_SPEED 生效
    while (idx < m.items.length && m.items[idx].id !== b.item) { const it = m.items[idx]; if (speedAt.has(it.id)) speed = speedAt.get(it.id); idx++; }
    const h = distance(a, b), dz = b.alt - a.alt;
    horiz += h;
    time += h / Math.max(0.1, speed) + (dz > 0 ? dz / lim.climbRate : -dz / lim.descentRate);
    const it = m.items.find(x => x.id === b.item);
    if (it) time += it.kind === 'waypoint' ? (it.hold || 0) : it.kind === 'loiter_time' ? (it.loiterSeconds || 0) : it.kind === 'loiter_turns' ? (2 * Math.PI * (it.radius || 0) * (it.loiterTurns || 0)) / Math.max(0.1, speed) : 0;
    maxAlt = Math.max(maxAlt, b.alt);
    maxHome = Math.max(maxHome, distance(m.home, b));
    profile.push({ d: horiz, alt: b.alt });
  }
  const budget = lim.flightMinutes * 60 * (1 - lim.reservePct / 100);
  return { horiz, time, maxAlt, maxHome, profile, path, batteryUse: budget > 0 ? time / budget : Infinity, budgetSeconds: budget };
}

/**
 * 匯出前檢查：回傳 { ok, errors[], warnings[], needConfirm[] }
 * airspace：[{ itemId, zone: 'red'|'yellow'|'green'|'unknown', name }]（由空域查詢結果傳入）
 */
export function preflightCheck(m, lim = DEFAULT_LIMITS, airspace = []) {
  const errors = [], warnings = [], needConfirm = [];
  const s = stats(m, lim);
  if (!m.home || !(Math.abs(m.home.lat) <= 90 && Math.abs(m.home.lon) <= 180) || (m.home.lat === 0 && m.home.lon === 0)) errors.push('沒有有效的起點（Home）');
  if (!m.items.some(i => i.kind === 'takeoff')) errors.push('任務沒有「起飛」項');
  if (!m.items.some(i => i.kind === 'rtl' || i.kind === 'land')) errors.push('任務沒有「返航」或「降落」項');
  else { const lastNav = [...m.items].reverse().find(i => KINDS[i.kind]?.nav); if (lastNav && !['rtl', 'land'].includes(lastNav.kind)) warnings.push('最後一個飛行項不是返航或降落'); }
  m.items.forEach((it, n) => {
    const no = `第 ${n + 1} 項（${KINDS[it.kind]?.name || it.kind}）`;
    if (KINDS[it.kind]?.nav && !['rtl', 'land'].includes(it.kind) && it.alt > lim.maxAltRel) errors.push(`${no} 高度 ${it.alt} m 超過上限 ${lim.maxAltRel} m`);
    if (KINDS[it.kind]?.nav && !['rtl', 'land', 'takeoff'].includes(it.kind) && it.alt <= 0) errors.push(`${no} 高度必須大於 0`);
    if (it.kind === 'servo') warnings.push(`${no} 舵機／投放為預留功能，離線版地面站載入後請自行確認輸出設定`);
  });
  if (s.maxHome > lim.maxDistHome) errors.push(`離起點最遠 ${Math.round(s.maxHome)} m，超過上限 ${lim.maxDistHome} m`);
  if (s.horiz > lim.maxRoute) errors.push(`總航程 ${Math.round(s.horiz)} m，超過上限 ${lim.maxRoute} m`);
  if (s.batteryUse > 1) errors.push(`預估飛行 ${fmtTime(s.time)}，超過電池可用時間（${lim.flightMinutes} 分鐘扣除 ${lim.reservePct}% 保留＝${fmtTime(s.budgetSeconds)}）`);
  else if (s.batteryUse > 0.8) warnings.push(`預估用掉可用電量 ${Math.round(s.batteryUse * 100)}%，接近上限`);
  if (!m.home.amslVerified) warnings.push('Home 海拔未核實（相對高度任務不受影響，但 AMSL 換算可能有誤）');
  for (const a of airspace) {
    if (a.zone === 'red') errors.push(`航點位於紅區（禁止飛航）：${a.name || ''}，禁止匯出`);
    else if (a.zone === 'yellow') needConfirm.push(`航點位於黃區（須申請）：${a.name || ''}。匯出前請確認已依民航局規定申請`);
    else if (a.zone === 'unknown') warnings.push('有航點的空域查詢失敗，請自行到民航局空域查詢確認');
  }
  if (m.unsupported.length) warnings.push(`有 ${m.unsupported.length} 個匯入時不支援的項目，匯出時不會包含`);
  return { ok: errors.length === 0, errors, warnings, needConfirm, stats: s };
}

export function fmtTime(sec) {
  if (!isFinite(sec)) return '—';
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
}
