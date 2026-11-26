// -*- coding: utf-8 -*-
// FDE-GeoPick 網頁版：純計算核心（不碰畫面，瀏覽器與 Node 測試共用）
// 移植自桌面版 D:\FDE-GeoPick\src（srt_parser.py、geo.py、exif_reader.py、exporter.py）
// SRT 格式已用 DJI Avata 360（FCA188）真實樣本驗證：
//   [latitude: x] [longitude: y] [rel_alt: a abs_alt: b] [gb_yaw: … gb_pitch: … gb_roll: …]
(function (root) {
  "use strict";

  const R_EARTH = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;

  // ---------------- SRT 解析 ----------------
  const NUM = "([-+]?\\d+(?:\\.\\d+)?)";
  const KV = {
    lat: new RegExp("\\b(?:latitude|lat)\\s*[:=]\\s*" + NUM, "i"),
    lon: new RegExp("\\b(?:longitude|longtitude|lon|long|lng)\\s*[:=]\\s*" + NUM, "i"),
    rel_alt: new RegExp("\\b(?:rel_alt|relative_alt(?:itude)?|height|h)\\s*[:=]\\s*" + NUM, "i"),
    abs_alt: new RegExp("\\b(?:abs_alt|absolute_alt(?:itude)?|altitude|alt)\\s*[:=]\\s*" + NUM, "i"),
    gimbal_pitch: new RegExp("\\bgb_pitch\\s*[:=]\\s*" + NUM, "i"),
    gimbal_yaw: new RegExp("\\bgb_yaw\\s*[:=]\\s*" + NUM, "i"),
  };
  const GPS_TUPLE = new RegExp("GPS\\s*\\(\\s*" + NUM + "\\s*,\\s*" + NUM + "(?:\\s*,\\s*" + NUM + ")?", "i");
  const TIME = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;

  function secs(h, m, s, ms) {
    return +h * 3600 + +m * 60 + +s + +(ms + "00").slice(0, 3) / 1000;
  }

  function validFix(lat, lon) {
    // 0,0 是 DJI 未定位時的填值，視為無效
    return lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  }

  function parseBlockText(text) {
    const out = {};
    for (const k of Object.keys(KV)) {
      const m = KV[k].exec(text);
      if (m) out[k] = parseFloat(m[1]);
    }
    if (out.lat == null || out.lon == null) {
      const m = GPS_TUPLE.exec(text);
      if (m) {
        const a = parseFloat(m[1]), b = parseFloat(m[2]);
        const swap = Math.abs(a) <= 90 && Math.abs(b) > 90;      // 舊格式為（經度, 緯度）
        out.lat = swap ? a : b;
        out.lon = swap ? b : a;
        if (m[3] && out.abs_alt == null) out.abs_alt = parseFloat(m[3]);
      }
    }
    return out;
  }

  class SrtError extends Error {}

  // 解析 SRT 全文；完全沒有座標時丟出 SrtError（不靜默略過）
  function parseSrt(text, name) {
    name = name || "SRT";
    text = text.replace(/^\uFEFF/, "").replace(/<[^>]+>/g, " ").replace(/\r\n?/g, "\n");
    const blocks = text.trim().split(/\n\s*\n/);
    const records = [];
    const warnings = [];
    for (const b of blocks) {
      const lines = b.split("\n").filter((l) => l.trim());
      const ti = lines.findIndex((l) => TIME.test(l));
      if (ti < 0) continue;
      const g = TIME.exec(lines[ti]);
      const idx = ti > 0 && /^\d+$/.test(lines[ti - 1].trim()) ? +lines[ti - 1] : records.length + 1;
      const body = lines.slice(ti + 1).join("\n");
      const f = parseBlockText(body);
      const rec = { index: idx, t_start: secs(g[1], g[2], g[3], g[4]), t_end: secs(g[5], g[6], g[7], g[8]),
        lat: null, lon: null, rel_alt: null, abs_alt: null, gimbal_pitch: null, gimbal_yaw: null };
      if (validFix(f.lat, f.lon)) { rec.lat = f.lat; rec.lon = f.lon; }
      for (const k of ["rel_alt", "abs_alt", "gimbal_pitch", "gimbal_yaw"]) if (f[k] != null) rec[k] = f[k];
      records.push(rec);
    }
    if (!records.length) throw new SrtError(`${name} 沒有任何 SRT 時間區塊（不是字幕檔或格式不符）`);
    const fixes = records.filter((r) => r.lat != null);
    if (!fixes.length) throw new SrtError(`${name} 有 ${records.length} 個區塊，但全部沒有 GPS 座標（座標為 0，可能在室內或 GPS 未定位）`);
    if (fixes.length < records.length) warnings.push(`${records.length - fixes.length}/${records.length} 個區塊沒有有效座標`);
    return { name, records, fixes, starts: fixes.map((r) => r.t_start), warnings };
  }

  // 依時間查最接近的有座標紀錄；相差超過 maxGap 秒回傳 null
  function srtAt(track, t, maxGap) {
    maxGap = maxGap == null ? 1.0 : maxGap;
    const s = track.starts;
    if (!s.length) return null;
    let lo = 0, hi = s.length;                         // 二分搜尋：最後一個 t_start <= t
    while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid] <= t) lo = mid + 1; else hi = mid; }
    const cands = [lo - 1, lo].filter((i) => i >= 0 && i < s.length).map((i) => track.fixes[i]);
    const gap = (r) => (r.t_start <= t && t <= r.t_end ? 0 : Math.min(Math.abs(t - r.t_start), Math.abs(t - r.t_end)));
    const best = cands.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    return gap(best) <= maxGap ? best : null;
  }

  // 從 SRT 的 DiffTime（每幀毫秒）估算幀率
  function srtFps(text) {
    const m = /DiffTime:\s*(\d+)\s*ms/i.exec(text);
    return m && +m[1] > 0 ? 1000 / +m[1] : null;
  }

  // ---------------- 照片 EXIF／DJI XMP ----------------
  // 只讀 GPS 相關欄位；DJI XMP 是純文字，直接用正規表示式取
  function readPhotoGps(buf) {
    const u8 = new Uint8Array(buf);
    const txt = new TextDecoder("latin1").decode(u8.subarray(0, Math.min(u8.length, 256 * 1024)));
    const x = (k) => {
      const m = new RegExp(`drone-dji:${k}\\s*=\\s*"([-+]?\\d+(?:\\.\\d+)?)"`).exec(txt);
      return m ? parseFloat(m[1]) : null;
    };
    let lat = x("GpsLatitude"), lon = x("GpsLongitude") ?? x("GpsLongtitude");
    let src = "DJI XMP";
    if (lat == null || lon == null) {
      const e = exifGps(u8);
      if (e) { lat = e.lat; lon = e.lon; src = "EXIF"; }
    }
    if (!validFix(lat, lon)) throw new SrtError("照片沒有可用的 GPS 座標（EXIF 與 DJI XMP 都沒有，可能在室內拍攝）");
    return { lat, lon, rel_alt: x("RelativeAltitude"), abs_alt: x("AbsoluteAltitude"),
      gimbal_pitch: x("GimbalPitchDegree"), gimbal_yaw: x("GimbalYawDegree"), source: `照片 ${src}` };
  }

  // 最小 EXIF GPS 讀取（JPEG APP1 → TIFF → GPS IFD）
  function exifGps(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint16(0) !== 0xffd8) return null;
    let p = 2;
    while (p + 4 < u8.length) {
      const marker = dv.getUint16(p), len = dv.getUint16(p + 2);
      if (marker === 0xffe1 && dv.getUint32(p + 4) === 0x45786966) {
        const t = p + 10, le = dv.getUint16(t) === 0x4949;
        const g16 = (o) => dv.getUint16(t + o, le), g32 = (o) => dv.getUint32(t + o, le);
        const ifd0 = g32(4);
        let gpsOff = null;
        for (let i = 0, n = g16(ifd0); i < n; i++) {
          const e = ifd0 + 2 + i * 12;
          if (g16(e) === 0x8825) gpsOff = g32(e + 8);
        }
        if (gpsOff == null) return null;
        const tags = {};
        for (let i = 0, n = g16(gpsOff); i < n; i++) {
          const e = gpsOff + 2 + i * 12, tag = g16(e), cnt = g32(e + 4), voff = g32(e + 8);
          if (tag === 1 || tag === 3) tags[tag] = String.fromCharCode(u8[t + e + 8]);
          if (tag === 2 || tag === 4) {
            const v = [];
            for (let k = 0; k < cnt; k++) v.push(g32(voff + k * 8) / (g32(voff + k * 8 + 4) || 1));
            tags[tag] = v[0] + v[1] / 60 + v[2] / 3600;
          }
        }
        if (tags[2] == null || tags[4] == null) return null;
        return { lat: tags[1] === "S" ? -tags[2] : tags[2], lon: tags[3] === "W" ? -tags[4] : tags[4] };
      }
      p += 2 + len;
    }
    return null;
  }

  // ---------------- 地理計算 ----------------
  function haversine(lat1, lon1, lat2, lon2) {
    const p1 = rad(lat1), p2 = rad(lat2), dp = p2 - p1, dl = rad(lon2 - lon1);
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function bearing(lat1, lon1, lat2, lon2) {
    const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
    const x = Math.sin(dl) * Math.cos(p2);
    const y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (deg(Math.atan2(x, y)) + 360) % 360;
  }

  // ---------------- 匯出 ----------------
  // QGC .plan：ArduPilot（F450 已確認），單一航點＋懸停秒數，高度相對起飛點
  function makePlan(r, altM, holdS, firmware) {
    const fw = { ardupilot: 3, px4: 12 }[firmware || "ardupilot"] ?? 0;
    const home = r.aircraft_lat != null ? [r.aircraft_lat, r.aircraft_lon, 0] : [r.lat, r.lon, 0];
    return {
      fileType: "Plan", version: 1, groundStation: "QGroundControl",
      geoFence: { circles: [], polygons: [], version: 2 },
      rallyPoints: { points: [], version: 2 },
      mission: {
        version: 2, firmwareType: fw, vehicleType: 2, cruiseSpeed: 8, hoverSpeed: 3,
        globalPlanAltitudeMode: 1, plannedHomePosition: home,
        items: [{ type: "SimpleItem", autoContinue: true, command: 16, doJumpId: 1, frame: 3,
          params: [+holdS, 0, 0, null, +r.lat.toFixed(8), +r.lon.toFixed(8), +altM],
          Altitude: +altM, AltitudeMode: 1, AMSLAltAboveTerrain: null }],
      },
      fdeGeoPick: { source: r.source, source_file: r.source_file, srt_file: r.srt_file, media_time_s: r.media_time_s,
        exported_at: r.exported_at, confirmed_by: r.confirmed_by, reviewer: r.reviewer, warnings: r.warnings,
        client: "FDE-GeoPick 網頁版" },
    };
  }

  const CSV_KEYS = ["exported_at", "lat", "lon", "alt_m", "source", "source_file", "srt_file", "media_time_s",
    "pixel", "gimbal_pitch", "confirmed_by", "reviewer", "warnings"];

  function csvRow(r) {
    const esc = (v) => { v = v == null ? "" : Array.isArray(v) ? v.join("；") : String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    return CSV_KEYS.map((k) => esc(r[k])).join(",");
  }

  const api = { parseSrt, srtAt, srtFps, parseBlockText, readPhotoGps, haversine, bearing, makePlan, csvRow,
    CSV_KEYS, SrtError, validFix };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GeoPickCore = api;
})(typeof window !== "undefined" ? window : globalThis);
