// FDE-GCS 航線規劃：任務檔匯入／匯出（QGC .plan、ArduPilot QGC WPL 110 .waypoints、FDE JSON 備份）
// 依官方文件實作（見 docs/fde-gcs/FDE_GCS_PLAN_FORMAT_P0.md）；尚待離線版 QGC 實機驗證，不宣稱已相容。
// 原則：匯入失敗要指出位置（行號或 JSON 路徑）；看不懂的項目放進 mission.unsupported，不默默丟資料。
import { CMD, FRAME, KINDS, VERSION, newMission } from './mission.js';

const MAV_FRAME_MISSION = 2;                 // 非座標指令（DO_*）使用；common.xml MAV_FRAME_MISSION
const FRAME_SYNONYM = { 5: 0, 6: 3, 11: 10 }; // *_INT 舊同義值 → 新值
const KIND_BY_CMD = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v.cmd, k]));
const num = v => (v === null || v === undefined || Number.isNaN(v) ? null : Number(v));

export class ImportError extends Error {
  constructor(message, where) { super(where ? `${where}：${message}` : message); this.where = where; }
}

// ---------- 任務項 ↔ MAVLink 指令 ----------
/** 回傳 { command, frame, params[7] }；params 中 null 代表「不指定」（.plan 可存 null，WPL 寫 0） */
export function itemToMav(it, home) {
  const f = it.frame ?? FRAME.RELATIVE;
  switch (it.kind) {
    case 'takeoff': return { command: CMD.TAKEOFF, frame: f, params: [0, 0, 0, null, home.lat, home.lon, it.alt] };
    case 'waypoint': return { command: CMD.WAYPOINT, frame: f, params: [Math.round(it.hold || 0), 0, 0, null, it.lat, it.lon, it.alt] };
    case 'loiter_time': return { command: CMD.LOITER_TIME, frame: f, params: [it.loiterSeconds || 0, 0, it.radius || 0, 0, it.lat, it.lon, it.alt] };
    case 'loiter_turns': return { command: CMD.LOITER_TURNS, frame: f, params: [it.loiterTurns || 1, 0, it.radius || 0, 0, it.lat, it.lon, it.alt] };
    case 'rtl': return { command: CMD.RTL, frame: f, params: [0, 0, 0, 0, 0, 0, 0] };
    case 'land': return { command: CMD.LAND, frame: f, params: [0, 0, 0, 0, it.lat || 0, it.lon || 0, 0] };
    case 'photo': return { command: CMD.DIGICAM, frame: MAV_FRAME_MISSION, params: [0, 0, 0, 0, 1, 0, 0] };
    case 'speed': return { command: CMD.CHANGE_SPEED, frame: MAV_FRAME_MISSION, params: [1, it.speed || 5, -1, 0, 0, 0, 0] };
    case 'servo': return { command: CMD.SET_SERVO, frame: MAV_FRAME_MISSION, params: [it.servo || 9, it.pwm || 1500, 0, 0, 0, 0, 0] };
    default: throw new Error(`未知的任務項種類：${it.kind}`);
  }
}

/** MAVLink 指令 → 任務項；不支援時回傳 null */
export function mavToItem(command, frame, p, n) {
  const kind = KIND_BY_CMD[command];
  if (!kind) return null;
  const fr = FRAME_SYNONYM[frame] ?? frame;
  const it = { id: `im${n}`, kind, lat: num(p[4]) ?? 0, lon: num(p[5]) ?? 0, alt: num(p[6]) ?? 0, hold: 0, speed: null, loiterSeconds: 30, loiterTurns: 1, radius: 10, servo: 9, pwm: 1500 };
  if (KINDS[kind].nav) it.frame = fr;
  if (kind === 'waypoint') it.hold = num(p[0]) ?? 0;
  if (kind === 'loiter_time') { it.loiterSeconds = num(p[0]) ?? 0; it.radius = num(p[2]) ?? 0; }
  if (kind === 'loiter_turns') { it.loiterTurns = num(p[0]) ?? 1; it.radius = num(p[2]) ?? 0; }
  if (kind === 'speed') it.speed = num(p[1]);
  if (kind === 'servo') { it.servo = num(p[0]); it.pwm = num(p[1]); }
  return it;
}

function frameWarnings(m) {
  const w = [];
  m.items.forEach((it, n) => {
    if (it.frame === FRAME.GLOBAL) w.push(`第 ${n + 1} 項使用海拔高度（frame 0），已保留原值，未換算成相對高度`);
    if (it.frame === FRAME.TERRAIN) w.push(`第 ${n + 1} 項使用地形相對高度（frame 10），ArduPilot Copter 任務不支援，已保留原值`);
  });
  return w;
}

function meta(m) {
  return { generator: 'FDE-GCS', version: VERSION, exportedAt: new Date().toISOString(),
    altitudeFrame: 'MAV_FRAME_GLOBAL_RELATIVE_ALT (3)，相對 Home', homeAmslVerified: !!m.home.amslVerified };
}

// ---------- QGC .plan ----------
export function toPlan(m) {
  let jump = 1;
  const items = m.items.map(it => {
    const mav = itemToMav(it, m.home);
    const o = { type: 'SimpleItem', autoContinue: true, command: mav.command, doJumpId: jump++, frame: mav.frame, params: mav.params };
    if (KINDS[it.kind].nav && it.kind !== 'rtl') {
      o.AltitudeMode = mav.frame === FRAME.GLOBAL ? 2 : mav.frame === FRAME.TERRAIN ? 4 : 1;
      o.Altitude = mav.params[6];
      o.AMSLAltAboveTerrain = null;
    }
    return o;
  });
  const plan = {
    fileType: 'Plan', version: 1, groundStation: 'FDE-GCS', fdeGcs: meta(m),
    mission: { version: 2, firmwareType: 3, vehicleType: 2, cruiseSpeed: 15, hoverSpeed: m.hoverSpeed || 5, globalPlanAltitudeMode: 1,
      plannedHomePosition: [m.home.lat, m.home.lon, m.home.amsl || 0], items },
    geoFence: { version: 2, circles: m.geoFence.circles || [], polygons: m.geoFence.polygons || [] },
    rallyPoints: { version: 3, points: m.rallyPoints || [] }
  };
  return JSON.stringify(plan, null, 2);
}

/** JSON 解析錯誤轉成行號 */
function parseJson(text) {
  try { return JSON.parse(text); }
  catch (e) {
    const pos = Number((e.message.match(/position (\d+)/) || [])[1]);
    const line = Number.isFinite(pos) ? text.slice(0, pos).split('\n').length : null;
    throw new ImportError(`不是有效的 JSON（${e.message}）`, line ? `第 ${line} 行` : null);
  }
}

export function fromPlan(text) {
  const j = parseJson(text);
  const warnings = [];
  if (j.fileType !== 'Plan') throw new ImportError('fileType 必須是 "Plan"', 'fileType');
  if (j.version !== 1) warnings.push(`.plan version 為 ${j.version}，本工具依版本 1 讀取`);
  const mi = j.mission;
  if (!mi || !Array.isArray(mi.items)) throw new ImportError('缺少 mission.items', 'mission');
  const hp = mi.plannedHomePosition;
  if (!Array.isArray(hp) || hp.length < 3 || hp.slice(0, 3).some(v => typeof v !== 'number')) throw new ImportError('plannedHomePosition 必須是［緯度, 經度, 海拔］', 'mission.plannedHomePosition');
  const m = newMission({ lat: hp[0], lon: hp[1], amsl: hp[2], amslVerified: !!(j.fdeGcs && j.fdeGcs.homeAmslVerified) });
  m.hoverSpeed = typeof mi.hoverSpeed === 'number' ? mi.hoverSpeed : 5;
  mi.items.forEach((x, n) => {
    const where = `mission.items[${n}]`;
    if (x.type !== 'SimpleItem') { m.unsupported.push({ where, reason: `不支援的項目類型 ${x.type}${x.complexItemType ? `（${x.complexItemType}）` : ''}`, raw: x }); return; }
    if (!Array.isArray(x.params) || x.params.length !== 7) throw new ImportError('params 必須有 7 個值', where);
    const it = mavToItem(x.command, x.frame, x.params, n);
    if (!it) { m.unsupported.push({ where, reason: `不支援的指令 MAV_CMD ${x.command}`, raw: x }); return; }
    if (it.kind === 'takeoff') { it.lat = m.home.lat; it.lon = m.home.lon; }
    m.items.push(it);
  });
  if (j.geoFence) m.geoFence = { circles: j.geoFence.circles || [], polygons: j.geoFence.polygons || [] };
  if (j.rallyPoints) m.rallyPoints = j.rallyPoints.points || [];
  warnings.push(...frameWarnings(m));
  m.unsupported.forEach(u => warnings.push(`${u.where}：${u.reason}（已保留原文，不會匯出）`));
  return { mission: m, warnings };
}

// ---------- ArduPilot QGC WPL 110 ----------
const fmtNum = v => {
  const x = v === null || v === undefined || Number.isNaN(v) ? 0 : v;   // WPL 沒有 null，寫 0
  return Number.isInteger(x) ? String(x) : String(Number(x.toFixed(9)));
};

export function toWaypoints(m) {
  const rows = ['QGC WPL 110'];
  const h = m.home;
  // 第 0 行＝Home（MAV_FRAME_GLOBAL，海拔高度）；QGC 讀 WPL 110 時把第 0 行當計畫 Home
  rows.push([0, 1, FRAME.GLOBAL, CMD.WAYPOINT, 0, 0, 0, 0, h.lat, h.lon, h.amsl || 0, 1].map(fmtNum).join('\t'));
  const nullNotes = [];
  m.items.forEach((it, n) => {
    const mav = itemToMav(it, h);
    mav.params.forEach((p, k) => { if (p === null) nullNotes.push(`第 ${n + 1} 項 param${k + 1}`); });
    rows.push([n + 1, 0, mav.frame, mav.command, ...mav.params, 1].map(fmtNum).join('\t'));
  });
  const lost = [];
  if ((m.geoFence.circles || []).length || (m.geoFence.polygons || []).length) lost.push('地理圍欄');
  if ((m.rallyPoints || []).length) lost.push('集結點');
  // WPL 沒有註解語法：metadata 另存成同名 .json 說明檔
  const sidecar = JSON.stringify({ ...meta(m), file: 'QGC WPL 110', note: '第 0 行為 Home（海拔高度）；任務項高度相對 Home', lostInWpl: lost, nullParamsWrittenAsZero: nullNotes }, null, 2);
  return { text: rows.join('\r\n') + '\r\n', sidecar, lost, nullNotes };
}

export function fromWaypoints(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const head = (lines[0] || '').trim();
  if (!/^QGC WPL 110$/.test(head)) {
    if (/^QGC WPL 120$/.test(head)) throw new ImportError('這是舊版 QGC WPL 120（沒有 Home 行），本工具只讀 WPL 110', '第 1 行');
    throw new ImportError(`檔頭必須是「QGC WPL 110」，讀到「${head.slice(0, 40)}」`, '第 1 行');
  }
  let m = null; const warnings = []; let expect = 0;
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i]; if (!raw.trim()) continue;
    const where = `第 ${i + 1} 行`;
    const c = raw.trim().split(/\t/);
    if (c.length !== 12) throw new ImportError(`應有 12 欄（以 Tab 分隔），讀到 ${c.length} 欄`, where);
    const v = c.map(Number);
    const bad = v.findIndex(x => !Number.isFinite(x));
    if (bad >= 0) throw new ImportError(`第 ${bad + 1} 欄不是數字：「${c[bad]}」`, where);
    const [index, , frame, command, ...rest] = v;
    if (index !== expect) warnings.push(`${where}：序號是 ${index}，預期 ${expect}（依檔案順序讀取）`);
    expect++;
    const p = rest.slice(0, 7);
    if (!m) {   // 第 0 行＝Home
      if (Math.abs(p[4]) > 90 || Math.abs(p[5]) > 180) throw new ImportError('Home 緯經度超出範圍', where);
      m = newMission({ lat: p[4], lon: p[5], amsl: p[6], amslVerified: false });
      if (frame !== FRAME.GLOBAL) warnings.push(`${where}：Home 行的 frame 是 ${frame}，一般為 0（海拔）`);
      continue;
    }
    const it = mavToItem(command, frame, p, i);
    if (!it) { m.unsupported.push({ where, reason: `不支援的指令 MAV_CMD ${command}`, raw: raw }); continue; }
    if (KINDS[it.kind].nav && (Math.abs(it.lat) > 90 || Math.abs(it.lon) > 180)) throw new ImportError('緯經度超出範圍（請確認第 9 欄是緯度、第 10 欄是經度）', where);
    if (it.kind === 'takeoff') { it.lat = m.home.lat; it.lon = m.home.lon; }
    m.items.push(it);
  }
  if (!m) throw new ImportError('檔案只有檔頭，沒有 Home 行', '第 2 行');
  warnings.push(...frameWarnings(m));
  m.unsupported.forEach(u => warnings.push(`${u.where}：${u.reason}（已保留原文，不會匯出）`));
  warnings.push('WPL 不含 Home 海拔是否核實的資訊，已標為「未核實」');
  return { mission: m, warnings };
}

// ---------- FDE JSON 備份（完整保存，含預留的編隊欄位）----------
export function toBackup(m) { return JSON.stringify({ ...m, fdeGcs: meta(m) }, null, 2); }
export function fromBackup(text) {
  const j = parseJson(text);
  if (j.format !== 'fde-gcs-mission') throw new ImportError('不是 FDE-GCS 任務備份（format 不符）', 'format');
  if (!j.home || !Array.isArray(j.items)) throw new ImportError('缺少 home 或 items', 'home／items');
  j.items.forEach((it, n) => { if (!KINDS[it.kind]) throw new ImportError(`不認識的任務項種類 ${it.kind}`, `items[${n}]`); });
  const m = { ...newMission(j.home), ...j }; delete m.fdeGcs;
  return { mission: m, warnings: [] };
}

/** 依副檔名或內容自動判斷格式 */
export function importAny(name, text) {
  const n = name.toLowerCase();
  if (n.endsWith('.plan')) return { format: 'plan', ...fromPlan(text) };
  if (n.endsWith('.waypoints') || n.endsWith('.txt') || text.startsWith('QGC WPL')) return { format: 'waypoints', ...fromWaypoints(text) };
  if (n.endsWith('.json')) return { format: 'backup', ...fromBackup(text) };
  throw new ImportError('無法判斷檔案格式（支援 .plan、.waypoints、.json）', name);
}

/** 比較兩份任務（來回轉換驗證用）：回傳差異清單；空陣列＝一致 */
export function compareMissions(a, b, tolDeg = 1e-7, tolAlt = 0.01) {
  const d = [];
  const near = (x, y, t) => Math.abs((x ?? 0) - (y ?? 0)) <= t;
  if (!near(a.home.lat, b.home.lat, tolDeg) || !near(a.home.lon, b.home.lon, tolDeg)) d.push('Home 位置不同');
  if (!near(a.home.amsl, b.home.amsl, tolAlt)) d.push('Home 海拔不同');
  if (a.items.length !== b.items.length) d.push(`任務項數量 ${a.items.length} ≠ ${b.items.length}`);
  a.items.forEach((x, i) => {
    const y = b.items[i]; if (!y) return;
    const tag = `第 ${i + 1} 項`;
    if (x.kind !== y.kind) { d.push(`${tag} 種類 ${x.kind} ≠ ${y.kind}`); return; }
    if (KINDS[x.kind].nav && x.kind !== 'rtl') {
      if (x.kind !== 'takeoff' && (!near(x.lat, y.lat, tolDeg) || !near(x.lon, y.lon, tolDeg))) d.push(`${tag} 位置不同`);
      if (x.kind !== 'land' && !near(x.alt, y.alt, tolAlt)) d.push(`${tag} 高度 ${x.alt} ≠ ${y.alt}`);
      if ((x.frame ?? 3) !== (y.frame ?? 3)) d.push(`${tag} 高度參考系 ${x.frame ?? 3} ≠ ${y.frame ?? 3}`);
    }
    if (x.kind === 'waypoint' && Math.round(x.hold || 0) !== Math.round(y.hold || 0)) d.push(`${tag} 停留秒數不同`);
    if (x.kind === 'loiter_time' && (!near(x.loiterSeconds, y.loiterSeconds, 1e-6) || !near(x.radius, y.radius, 1e-6))) d.push(`${tag} 盤旋參數不同`);
    if (x.kind === 'loiter_turns' && (!near(x.loiterTurns, y.loiterTurns, 1e-6) || !near(x.radius, y.radius, 1e-6))) d.push(`${tag} 盤旋參數不同`);
    if (x.kind === 'speed' && !near(x.speed, y.speed, 1e-6)) d.push(`${tag} 速度不同`);
    if (x.kind === 'servo' && (x.servo !== y.servo || x.pwm !== y.pwm)) d.push(`${tag} 舵機參數不同`);
  });
  return d;
}
