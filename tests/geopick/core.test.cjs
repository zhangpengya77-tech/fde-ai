// FDE-GeoPick 網頁版核心測試：node --test tests/geopick/core.test.cjs
// 真實樣本取自桌面版 D:\FDE-GeoPick\tests\samples（DJI Avata 360 / FCA188）；不存在時略過該項
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../../live/geopick/geopick-core.js");

const SAMPLES = "D:/FDE-GeoPick/tests/samples";
const has = (f) => fs.existsSync(path.join(SAMPLES, f));

test("合成方括號格式", () => {
  const t = C.parseSrt(`1
00:00:00,000 --> 00:00:00,033
<font size="28">FrameCnt: 1, DiffTime: 33ms
[iso: 100] [latitude: 24.681866] [longitude: 120.969918] [rel_alt: 30.000 abs_alt: 150.200] [gb_yaw: 12.3 gb_pitch: -90.0 gb_roll: 0.0]</font>
`);
  const r = t.records[0];
  assert.deepStrictEqual([r.lat, r.lon, r.rel_alt, r.abs_alt, r.gimbal_pitch, r.gimbal_yaw], [24.681866, 120.969918, 30, 150.2, -90, 12.3]);
});

test("舊式 GPS(經度,緯度,高度)", () => {
  const t = C.parseSrt("1\n00:00:01,000 --> 00:00:02,000\nGPS(120.9699,24.6819,18)\n");
  assert.deepStrictEqual([t.records[0].lat, t.records[0].lon, t.records[0].abs_alt], [24.6819, 120.9699, 18]);
});

test("全部 0,0 要報錯；非 SRT 要報錯", () => {
  assert.throws(() => C.parseSrt("1\n00:00:00,000 --> 00:00:01,000\n[latitude: 0.000000] [longitude: 0.000000]\n"), /沒有 GPS/);
  assert.throws(() => C.parseSrt("這不是字幕"), /沒有任何 SRT/);
});

test("依時間查詢與超出範圍", () => {
  const t = C.parseSrt("1\n00:00:01,000 --> 00:00:02,000\nGPS(120.97,24.68,1)\n\n2\n00:00:02,000 --> 00:00:03,000\nGPS(120.98,24.69,1)\n");
  assert.strictEqual(C.srtAt(t, 1.5).lat, 24.68);
  assert.strictEqual(C.srtAt(t, 2.5).lat, 24.69);
  assert.strictEqual(C.srtAt(t, 10), null);
});

test("距離與方位", () => {
  assert.ok(Math.abs(C.haversine(51.5074, -0.1278, 48.8566, 2.3522) - 343556) < 300);
  assert.ok(Math.abs(C.bearing(24.68, 120.97, 24.69, 120.97) - 0) < 0.01);
  assert.ok(Math.abs(C.bearing(24.68, 120.97, 24.68, 120.98) - 90) < 0.01);
});

test(".plan 結構（ArduPilot）", () => {
  const p = C.makePlan({ lat: 24.6818661, lon: 120.9699182, source: "SRT", source_file: "a.MP4", warnings: [] }, 15, 30, "ardupilot");
  assert.strictEqual(p.fileType, "Plan");
  assert.strictEqual(p.mission.firmwareType, 3);
  const it = p.mission.items[0];
  assert.deepStrictEqual([it.command, it.frame, it.params[0], it.params[4], it.params[5], it.params[6]], [16, 3, 30, 24.6818661, 120.9699182, 15]);
});

test("CSV 欄位跳脫", () => {
  const row = C.csvRow({ lat: 1, lon: 2, source: 'a,"b"', warnings: ["x", "y"] });
  assert.ok(row.includes('"a,""b"""') && row.includes("x；y"));
});

test("真實 Avata 360 SRT（0022）", { skip: !has("DJI_20261107122638_0022_D.SRT") }, () => {
  const text = fs.readFileSync(path.join(SAMPLES, "DJI_20261107122638_0022_D.SRT"), "utf8");
  const t = C.parseSrt(text, "0022");
  assert.strictEqual(t.fixes.length, t.records.length);
  const r0 = C.srtAt(t, 0);
  assert.deepStrictEqual([r0.lat, r0.lon, r0.rel_alt, r0.abs_alt, r0.gimbal_pitch], [24.683039, 120.96798, 14.7, 101.25, -28.1]);
  assert.ok(Math.abs(C.srtFps(text) - 62.5) < 0.1);           // DiffTime 16ms
  const r35 = C.srtAt(t, 34.968);
  assert.deepStrictEqual([r35.lat, r35.lon], [24.681946, 120.969681]);  // 與桌面版真實點選結果一致
});

test("真實 Avata 360 SRT（全程未定位 0011）要報錯", { skip: !has("DJI_20261121104801_0011_D.SRT") }, () => {
  const text = fs.readFileSync(path.join(SAMPLES, "DJI_20261121104801_0011_D.SRT"), "utf8");
  assert.throws(() => C.parseSrt(text), /沒有 GPS/);
});

test("真實 Avata 360 照片 EXIF／XMP", { skip: !has("DJI_20261121104033_0007_D.JPG") }, () => {
  const buf = fs.readFileSync(path.join(SAMPLES, "DJI_20261121104033_0007_D.JPG"));
  const f = C.readPhotoGps(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.ok(Math.abs(f.lat - 24.6819375) < 1e-6 && Math.abs(f.lon - 120.9702294) < 1e-6);
  assert.strictEqual(f.rel_alt, 5.2);
  assert.strictEqual(f.gimbal_pitch, -19.8);
});
