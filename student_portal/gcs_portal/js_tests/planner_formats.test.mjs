// FDE-GCS 航線規劃：格式轉換與匯出前檢查測試
// 重點：plan→waypoints→plan 來回一致；匯入錯誤要有行號；不支援的項目要保留並回報，不默默丟棄。
import test from 'node:test';
import assert from 'node:assert/strict';
import { newMission, newItem, offset, stats, preflightCheck, DEFAULT_LIMITS } from '../static/gcs_portal/planner/mission.js';
import { toPlan, fromPlan, toWaypoints, fromWaypoints, toBackup, fromBackup, compareMissions, importAny, ImportError } from '../static/gcs_portal/planner/formats.js';

const HOME = { lat: 24.12345678, lon: 120.65432109, amsl: 85.5, amslVerified: true };
function sample() {
  const m = newMission(HOME);
  const at = (n, e, alt) => ({ ...offset(HOME, n, e), alt });
  m.items.push(newItem('takeoff', { alt: 10 }));
  m.items.push({ ...newItem('speed'), speed: 4 });
  m.items.push({ ...newItem('waypoint', at(50, 0, 20)), hold: 3 });
  m.items.push(newItem('photo'));
  m.items.push({ ...newItem('loiter_time', at(50, 50, 25)), loiterSeconds: 15, radius: 8 });
  m.items.push({ ...newItem('loiter_turns', at(0, 50, 25)), loiterTurns: 2, radius: 12 });
  m.items.push({ ...newItem('servo'), servo: 10, pwm: 1900 });
  m.items.push(newItem('rtl'));
  return m;
}

// QGC 官方文件 Plan 範例（https://docs.qgroundcontrol.com/master/en/qgc-dev-guide/file_formats/plan.html 的 SimpleItem 範例結構）
const OFFICIAL_PLAN = JSON.stringify({
  fileType: 'Plan', groundStation: 'QGroundControl', version: 1,
  geoFence: { circles: [], polygons: [], version: 2 },
  mission: { cruiseSpeed: 15, firmwareType: 12, globalPlanAltitudeMode: 1, hoverSpeed: 5, vehicleType: 2, version: 2,
    plannedHomePosition: [47.3977419, 8.545594, 487.989],
    items: [
      { AMSLAltAboveTerrain: null, Altitude: 50, AltitudeMode: 1, autoContinue: true, command: 22, doJumpId: 1, frame: 3, params: [15, 0, 0, null, 47.3985099, 8.5451002, 50], type: 'SimpleItem' },
      { complexItemType: 'survey', type: 'ComplexItem', version: 5 }
    ] },
  rallyPoints: { points: [], version: 3 }
});

// mavlink.io 官方 WPL 範例的欄位結構（https://mavlink.io/en/file_formats/），緯經度依欄位定義放在第 9、10 欄
const OFFICIAL_WPL = 'QGC WPL 110\n0\t1\t0\t16\t0.149999999999999994\t0\t0\t0\t47.3759999999999977\t8.54800000000000004\t550\t1\n1\t0\t0\t16\t0.149999999999999994\t0\t0\t0\t47.3759999999999977\t8.54800000000000004\t550\t1\n2\t0\t0\t16\t0.149999999999999994\t0\t0\t0\t47.3759999999999977\t8.54800000000000004\t550\t1\n';

test('plan → waypoints → plan 來回一致', () => {
  const m = sample();
  const a = fromPlan(toPlan(m)).mission;
  const b = fromWaypoints(toWaypoints(a).text).mission;
  const c = fromPlan(toPlan(b)).mission;
  assert.deepEqual(compareMissions(m, a), [], 'plan 一輪');
  assert.deepEqual(compareMissions(a, b), [], 'waypoints 一輪');
  assert.deepEqual(compareMissions(m, c), [], '完整來回');
});

test('waypoints → plan → waypoints 文字一致（Home 海拔與 null 例外以外）', () => {
  const w1 = toWaypoints(sample()).text;
  const w2 = toWaypoints(fromPlan(toPlan(fromWaypoints(w1).mission)).mission).text;
  assert.equal(w2, w1);
});

test('.plan 結構符合官方欄位', () => {
  const p = JSON.parse(toPlan(sample()));
  assert.equal(p.fileType, 'Plan'); assert.equal(p.version, 1); assert.equal(p.groundStation, 'FDE-GCS');
  assert.deepEqual(p.mission.plannedHomePosition, [HOME.lat, HOME.lon, HOME.amsl]);
  assert.equal(p.mission.firmwareType, 3); assert.equal(p.mission.vehicleType, 2);
  assert.ok(p.geoFence && p.rallyPoints);
  for (const it of p.mission.items) { assert.equal(it.type, 'SimpleItem'); assert.equal(it.params.length, 7); assert.equal(typeof it.autoContinue, 'boolean'); }
  assert.deepEqual(p.mission.items.map(i => i.doJumpId), p.mission.items.map((_, k) => k + 1));
  assert.equal(p.mission.items[0].command, 22); assert.equal(p.mission.items[0].frame, 3); assert.equal(p.mission.items[0].AltitudeMode, 1);
  assert.equal(p.fdeGcs.generator, 'FDE-GCS'); assert.match(p.fdeGcs.altitudeFrame, /RELATIVE_ALT/);
});

test('WPL：檔頭、第 0 行為 Home（frame 0、海拔）、12 欄 Tab', () => {
  const { text, sidecar } = toWaypoints(sample());
  const rows = text.trim().split('\r\n');
  assert.equal(rows[0], 'QGC WPL 110');
  const home = rows[1].split('\t');
  assert.equal(home.length, 12); assert.equal(home[0], '0'); assert.equal(home[2], '0');
  assert.equal(Number(home[8]), HOME.lat); assert.equal(Number(home[9]), HOME.lon); assert.equal(Number(home[10]), HOME.amsl);
  rows.slice(1).forEach(r => assert.equal(r.split('\t').length, 12));
  assert.equal(rows[2].split('\t')[2], '3', '任務項 frame 3');
  assert.equal(JSON.parse(sidecar).generator, 'FDE-GCS');
});

test('匯入官方 Plan 範例：Home、起飛讀入，複合項目保留並回報', () => {
  const { mission, warnings } = fromPlan(OFFICIAL_PLAN);
  assert.equal(mission.home.lat, 47.3977419); assert.equal(mission.home.amsl, 487.989);
  assert.equal(mission.items.length, 1); assert.equal(mission.items[0].kind, 'takeoff'); assert.equal(mission.items[0].alt, 50);
  assert.equal(mission.unsupported.length, 1);
  assert.ok(warnings.some(w => /ComplexItem.*survey/.test(w)));
});

test('匯入官方 WPL 範例：第 0 行當 Home，後面為航點（frame 0 保留並警告）', () => {
  const { mission, warnings } = fromWaypoints(OFFICIAL_WPL);
  assert.equal(mission.home.lat, 47.376); assert.equal(mission.home.amsl, 550);
  assert.equal(mission.items.length, 2);
  assert.equal(mission.items[0].frame, 0);
  assert.ok(warnings.some(w => /frame 0/.test(w)));
});

test('匯入錯誤要指出行號或位置', () => {
  assert.throws(() => fromWaypoints('QGC WPL 110\n0\t1\t0\t16\t0\t0\t0\t0\t24\t120\t0\t1\n1\t0\t3\t16\t0\t0\t0\t0\t24\tabc\t20\t1\n'), e => e instanceof ImportError && /第 3 行/.test(e.message) && /第 10 欄/.test(e.message));
  assert.throws(() => fromWaypoints('QGC WPL 110\n0\t1\t0\t16\t0\t0\n'), /第 2 行.*12 欄/);
  assert.throws(() => fromWaypoints('hello'), /第 1 行/);
  assert.throws(() => fromWaypoints('QGC WPL 120\n'), /WPL 120/);
  assert.throws(() => fromPlan('{\n "fileType": "Plan",\n oops\n}'), /第 3 行/);
  assert.throws(() => fromPlan('{"fileType":"Mission"}'), /fileType/);
  assert.throws(() => fromPlan(JSON.stringify({ fileType: 'Plan', version: 1, mission: { items: [{ type: 'SimpleItem', command: 16, frame: 3, params: [1, 2] }], plannedHomePosition: [1, 2, 3] } })), /mission\.items\[0\].*7 個/);
});

test('不支援的指令保留在 unsupported，不默默丟棄', () => {
  const { mission, warnings } = fromWaypoints('QGC WPL 110\n0\t1\t0\t16\t0\t0\t0\t0\t24\t120\t0\t1\n1\t0\t3\t177\t1\t3\t0\t0\t0\t0\t0\t1\n');
  assert.equal(mission.items.length, 0); assert.equal(mission.unsupported.length, 1);
  assert.ok(warnings.some(w => /MAV_CMD 177/.test(w)));
});

test('frame 5/6/11 舊同義值轉成 0/3/10', () => {
  const { mission } = fromWaypoints('QGC WPL 110\n0\t1\t0\t16\t0\t0\t0\t0\t24\t120\t0\t1\n1\t0\t6\t16\t0\t0\t0\t0\t24.001\t120.001\t20\t1\n');
  assert.equal(mission.items[0].frame, 3);
});

test('JSON 備份完整保存（含編隊預留欄位）', () => {
  const m = sample(); m.formation = { vehicles: [{ id: 'B2', offsetN: 0, offsetE: 5 }] };
  const r = fromBackup(toBackup(m)).mission;
  assert.deepEqual(compareMissions(m, r), []);
  assert.deepEqual(r.formation, m.formation);
  assert.throws(() => fromBackup('{"format":"x"}'), /format/);
});

test('importAny 依副檔名判斷', () => {
  assert.equal(importAny('a.plan', toPlan(sample())).format, 'plan');
  assert.equal(importAny('a.waypoints', toWaypoints(sample()).text).format, 'waypoints');
  assert.equal(importAny('a.json', toBackup(sample())).format, 'backup');
  assert.throws(() => importAny('a.kml', ''), /無法判斷/);
});

test('統計：航程、時間、高度、離 Home 距離', () => {
  const s = stats(sample());
  assert.ok(s.horiz > 150 && s.horiz < 260, `航程 ${s.horiz}`);
  assert.equal(s.maxAlt, 25);
  assert.ok(Math.abs(s.maxHome - Math.hypot(50, 50)) < 1);
  assert.ok(s.time > 0 && s.profile.length > 3);
});

test('匯出前檢查：預設值（120 m、起飛／返航、距離、電池、紅黃區）', () => {
  const ok = preflightCheck(sample());
  assert.equal(ok.ok, true, ok.errors.join('；'));
  const high = sample(); high.items[2].alt = 130;
  assert.ok(preflightCheck(high).errors.some(e => /超過上限 120/.test(e)));
  const noTo = sample(); noTo.items.shift();
  assert.ok(preflightCheck(noTo).errors.some(e => /起飛/.test(e)));
  const noRtl = sample(); noRtl.items.pop();
  assert.ok(preflightCheck(noRtl).errors.some(e => /返航.*降落/.test(e)));
  const far = sample(); Object.assign(far.items[2], offset(HOME, 600, 0));
  assert.ok(preflightCheck(far).errors.some(e => /離起點最遠/.test(e)));
  const long = sample(); long.items[4].loiterSeconds = 900;
  assert.ok(preflightCheck(long).errors.some(e => /電池/.test(e)));
  assert.ok(preflightCheck(sample(), DEFAULT_LIMITS, [{ zone: 'red', name: '機場' }]).errors.some(e => /紅區/.test(e)));
  const y = preflightCheck(sample(), DEFAULT_LIMITS, [{ zone: 'yellow', name: '限航' }]);
  assert.equal(y.ok, true); assert.equal(y.needConfirm.length, 1);
  const noHome = sample(); noHome.home = { lat: 0, lon: 0, amsl: 0 };
  assert.ok(preflightCheck(noHome).errors.some(e => /起點/.test(e)));
});
