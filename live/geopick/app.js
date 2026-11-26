// -*- coding: utf-8 -*-
// FDE-GeoPick 網頁版：畫面與操作流程
// 與桌面版相同規則：座標來源 SRT → 照片 → 手動；任何輸出前必須通過確認框；不發送任何指令給飛機
(function () {
  "use strict";
  const C = window.GeoPickCore;
  const $ = (id) => document.getElementById(id);
  const video = $("video"), photo = $("photo"), overlay = $("overlay"), stage = $("stage");
  const NADIR_PITCH = -70;                 // 雲台俯角比這個「淺」→ 紅字警告鏡頭沒朝正下方

  const st = { kind: null, mediaName: "", track: null, srtName: null, fps: 30, photoFix: null,
    picking: false, result: null, marker: null, url: null };

  // ---------------- 載入檔案 ----------------
  // 主選檔與「補選 SRT」共用同一套流程（只選 SRT 且已有影片時，只補 SRT 不重載影片）
  for (const id of ["fileInput", "srtInput"]) {
    $(id).addEventListener("change", (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      handleFiles(files);
    });
  }

  async function handleFiles(files) {
    if (!files.length) return;
    const isSrt = (f) => /\.srt$/i.test(f.name);
    const media = files.find((f) => !isSrt(f));
    const srts = files.filter(isSrt);
    // 實測使用者常一次只選一個檔：先選影片或先選 SRT 都要能接續，不可互相清掉
    //  - 只選 SRT、已有影片 → 補上 SRT，不重載影片
    //  - 只選影片、先前只載入了 SRT（沒有影片）→ 保留那份 SRT
    const addSrtOnly = !media && st.kind === "video";
    const keepTrack = media && !srts.length && !st.kind && st.track ? { track: st.track, srtName: st.srtName } : null;
    if (addSrtOnly) {
      st.loadWarn = st.loadWarn.filter((w) => !/沒有選到 SRT|SRT 解析失敗|不同名/.test(w));
      st.result = null; st.marker = null; drawOverlay();
    } else reset();
    try {
      if (media) await loadMedia(media);
      if (keepTrack) {
        Object.assign(st, keepTrack);
        if (keepTrack.srtName.replace(/\.[^.]+$/, "").toLowerCase() !== media.name.replace(/\.[^.]+$/, "").toLowerCase())
          st.loadWarn.push(`SRT 檔名（${keepTrack.srtName}）與影片（${media.name}）不同名，請確認是同一趟飛行`);
      }
      if (!media && !st.kind && srts.length) {
        // 只有 SRT、還沒有影片：解析後提示接著選影片
        const text = await srts[0].text();
        try {
          st.track = C.parseSrt(text, srts[0].name);
          st.srtName = srts[0].name;
          setStatus(`✅ 已載入 SRT：${st.srtName}（${st.track.records.length} 筆）。👉 接著請按「① 選影片」選同名的 .LRF 影片`, true);
        } catch (err) {
          setStatus(`❌ SRT 解析失敗：${err.message}`, true);
        }
        renderPanel();
        return;
      }
      // 優先找同名 SRT；只選了一個 SRT 就直接用
      const stem = (media ? media.name : st.mediaName).replace(/\.[^.]+$/, "").toLowerCase() || null;
      const srt = srts.find((f) => f.name.replace(/\.[^.]+$/, "").toLowerCase() === stem) || (srts.length === 1 ? srts[0] : null);
      if (srt) {
        const text = await srt.text();
        try {
          st.track = C.parseSrt(text, srt.name);
          st.srtName = srt.name;
          // 逐幀固定以 30fps 計算：LRF 預覽檔為 29.97fps，而 SRT 依 4K 原片可能是 60fps，不能直接拿來當步長
          if (srt.name.replace(/\.[^.]+$/, "").toLowerCase() !== stem && st.kind === "video")
            st.loadWarn.push(`SRT 檔名（${srt.name}）與影片不同名，請確認是同一趟飛行`);
          st.loadWarn.push(...st.track.warnings);
        } catch (err) {
          st.loadWarn.push(`SRT 解析失敗：${err.message}`);
        }
      } else if (st.kind === "video" && !st.track) {
        st.loadWarn.push("沒有選到 SRT：請按「② 選 SRT 飛行紀錄」選同名的 .SRT 檔（影片不用重選），或改用手動輸入");
      }
      setStatus(`✅ 已載入：${st.mediaName}${st.srtName ? `＋${st.srtName}（${st.track.records.length} 筆）` : ""}`);
    } catch (err) {
      setStatus(`❌ ${err.message}`, true);
    }
    renderPanel();
  }

  function reset() {
    if (st.url) URL.revokeObjectURL(st.url);
    Object.assign(st, { kind: null, mediaName: "", track: null, srtName: null, fps: 30, photoFix: null,
      result: null, marker: null, url: null, loadWarn: [] });
    video.hidden = photo.hidden = true;
    video.removeAttribute("src");
    $("empty").hidden = false;
    drawOverlay();
  }

  function loadMedia(file) {
    st.mediaName = file.name;
    st.url = URL.createObjectURL(file);
    const isImg = /^image\//.test(file.type) || /\.jpe?g$/i.test(file.name);
    $("empty").hidden = true;
    if (isImg) {
      st.kind = "photo";
      photo.hidden = false;
      photo.src = st.url;
      return file.arrayBuffer().then((buf) => {
        try { st.photoFix = C.readPhotoGps(buf); } catch (err) { st.loadWarn.push(err.message); }
        return new Promise((ok) => { photo.onload = ok; if (photo.complete) ok(); });
      }).then(() => { $("seek").max = 0; $("timeLabel").textContent = "照片"; drawOverlay(); });
    }
    st.kind = "video";
    video.hidden = false;
    return new Promise((ok, bad) => {
      video.onloadedmetadata = () => { $("seek").max = video.duration; updTime(); drawOverlay(); ok(); };
      video.onerror = () => bad(new Error(`瀏覽器無法播放 ${file.name}（4K HEVC 原片常見）。請改選同名的 .LRF 預覽檔`));
      video.src = st.url;
    });
  }

  // ---------------- 播放與逐幀 ----------------
  const frameDur = () => 1 / (st.fps || 30);
  $("prev").onclick = () => { video.pause(); video.currentTime = Math.max(0, video.currentTime - frameDur()); };
  $("next").onclick = () => { video.pause(); video.currentTime = Math.min(video.duration || 0, video.currentTime + frameDur()); };
  $("play").onclick = () => { if (st.kind !== "video") return; video.paused ? video.play() : video.pause(); };
  video.addEventListener("play", () => { $("play").textContent = "⏸ 暫停"; });
  video.addEventListener("pause", () => { $("play").textContent = "▶ 播放"; });
  video.addEventListener("timeupdate", () => { if (document.activeElement !== $("seek")) $("seek").value = video.currentTime; updTime(); drawOverlay(); });
  video.addEventListener("seeked", () => { updTime(); drawOverlay(); });
  $("seek").addEventListener("input", (e) => { if (st.kind === "video") { video.pause(); video.currentTime = +e.target.value; } });

  function updTime() {
    if (st.kind !== "video") return;
    const t = video.currentTime;
    $("timeLabel").textContent = `${t.toFixed(2)} / ${(video.duration || 0).toFixed(2)} s（第 ${Math.round(t * st.fps)} 幀）`;
  }

  // ---------------- 點選 ----------------
  $("pickBtn").onclick = () => {
    st.picking = !st.picking;
    $("pickBtn").setAttribute("aria-pressed", st.picking);
    stage.classList.toggle("picking", st.picking);
    if (st.picking) { video.pause(); setStatus("點選模式：請點畫面上的目標"); }
  };

  // 影像實際顯示範圍（object-fit: contain 會留黑邊）
  function contentRect() {
    const el = st.kind === "photo" ? photo : video;
    const w = st.kind === "photo" ? photo.naturalWidth : video.videoWidth;
    const h = st.kind === "photo" ? photo.naturalHeight : video.videoHeight;
    const r = el.getBoundingClientRect();
    if (!w || !h) return null;
    const s = Math.min(r.width / w, r.height / h);
    return { x: r.left + (r.width - w * s) / 2, y: r.top + (r.height - h * s) / 2, s, w, h };
  }

  stage.addEventListener("click", (e) => {
    if (!st.kind) return setStatus("👉 請先選擇影片或照片", true);
    if (!st.picking) return setStatus("👉 要先按「🎯 人工點選」（變紫色），再點畫面上的目標", true);
    const cr = contentRect();
    const px = (e.clientX - cr.x) / cr.s, py = (e.clientY - cr.y) / cr.s;
    if (px < 0 || py < 0 || px >= cr.w || py >= cr.h) return setStatus("👉 點到畫面外的黑邊了，請點在影像上", true);
    pick(Math.round(px), Math.round(py));
  });

  function pick(px, py) {
    const t = st.kind === "video" ? video.currentTime : 0;
    const warns = [];
    let src = null, lat, lon, alt = null, pitch = null;
    if (st.track) {
      const r = C.srtAt(st.track, t);
      if (r) {
        lat = r.lat; lon = r.lon; alt = r.rel_alt; pitch = r.gimbal_pitch; src = "SRT";
      } else warns.push(`${t.toFixed(2)} 秒附近沒有有效 SRT 座標（相差超過 1 秒或未定位）`);
    }
    if (!src && st.photoFix) {
      ({ lat, lon } = st.photoFix); alt = st.photoFix.rel_alt; pitch = st.photoFix.gimbal_pitch; src = st.photoFix.source;
    }
    if (!src) {
      const mLat = parseFloat($("mLat").value), mLon = parseFloat($("mLon").value);
      if (!C.validFix(mLat, mLon)) return setStatus("❌ SRT 與照片都沒有座標，請先在右側「手動輸入座標」填寫後再點選", true);
      lat = mLat; lon = mLon; src = "手動輸入";
      warns.push("座標為手動輸入，請再次核對");
    }
    if (pitch != null && pitch > NADIR_PITCH)
      warns.unshift(`鏡頭沒有朝正下方（雲台俯角 ${pitch.toFixed(0)}°${alt != null ? `，高度 ${alt.toFixed(0)} m` : ""}）：畫面中的目標不在飛機正下方，座標可能偏差數十公尺。請讓 Avata 懸停在目標正上方、鏡頭朝下再點選`);
    warns.push("GPS 精度不明（SRT／EXIF 未提供衛星數），誤差可能達數公尺");
    st.result = { lat, lon, alt_m: alt, source: src, method: "飛機正下方（假設 Avata 懸停於目標正上方、鏡頭朝下）",
      source_file: st.mediaName, srt_file: st.srtName, media_time_s: +t.toFixed(3), pixel: `${px},${py}`,
      gimbal_pitch: pitch, aircraft_lat: lat, aircraft_lon: lon, warnings: warns, exported_at: "", confirmed_by: "", reviewer: "" };
    st.marker = { px, py, t };
    drawOverlay();
    renderPanel();
    setStatus("✅ 已取得座標；複製或匯出前會先跳出確認框");
  }

  // ---------------- 畫面 ----------------
  function drawOverlay() {
    const r = stage.getBoundingClientRect();
    overlay.width = r.width * devicePixelRatio;
    overlay.height = r.height * devicePixelRatio;
    const g = overlay.getContext("2d");
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const m = st.marker;
    if (!m || !st.kind || (st.kind === "video" && Math.abs(video.currentTime - m.t) > frameDur())) return;
    const cr = contentRect();
    if (!cr) return;
    const x = cr.x - r.left + m.px * cr.s, y = cr.y - r.top + m.py * cr.s;
    g.strokeStyle = "#ff3b3b"; g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, 14, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(x - 24, y); g.lineTo(x + 24, y); g.moveTo(x, y - 24); g.lineTo(x, y + 24); g.stroke();
  }
  window.addEventListener("resize", drawOverlay);

  function renderPanel() {
    const r = st.result;
    $("oCoord").textContent = r ? `${r.lat.toFixed(7)}, ${r.lon.toFixed(7)}` : "—";
    $("oAlt").textContent = r ? (r.alt_m != null ? `${r.alt_m.toFixed(1)} m（相對起飛點）` : "未知") : "—";
    $("oSrc").textContent = r ? `${r.source}｜${r.method}` : "—";
    $("oA").textContent = r ? `${r.aircraft_lat.toFixed(7)}, ${r.aircraft_lon.toFixed(7)}` : "—";
    $("oPitch").textContent = r && r.gimbal_pitch != null ? `${r.gimbal_pitch.toFixed(1)}°（-90° 為正下方）` : "—";
    $("oTime").textContent = r ? `${r.media_time_s.toFixed(2)} s／像素 ${r.pixel}` : "—";
    const list = [...(st.loadWarn || [])];
    if (st.kind === "video" && !st.track) list.unshift("SRT 缺失或無法解析");
    if (!st.kind && st.track) list.unshift("已有 SRT，但還沒選影片：請按「① 選影片」選同名的 .LRF 影片");
    // 兩顆按鈕旁的載入狀態（打勾＝已選）
    $("ldVideo").textContent = st.kind ? `✅ ① 影片：${st.mediaName}` : "① 影片：尚未選擇";
    $("ldSrt").textContent = st.track ? `✅ ② SRT：${st.srtName}` : (st.kind === "photo" ? "② SRT：照片不需要" : "② SRT：尚未選擇");
    $("ldVideo").className = st.kind ? "ok" : "todo";
    $("ldSrt").className = st.track || st.kind === "photo" ? "ok" : "todo";
    if (r) list.push(...r.warnings);
    $("warn").innerHTML = [...new Set(list)].map((w) => `<li>${esc(w)}</li>`).join("");
  }

  function setStatus(msg, warn) {
    const el = $("status");
    el.textContent = msg;
    el.style.color = warn ? "#f5a524" : "";
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ---------------- 確認框（輸出前必經） ----------------
  function snapshot() {
    const el = st.kind === "photo" ? photo : video;
    const w = st.kind === "photo" ? photo.naturalWidth : video.videoWidth;
    const h = st.kind === "photo" ? photo.naturalHeight : video.videoHeight;
    const cv = document.createElement("canvas");
    const k = Math.min(1, 1280 / w);
    cv.width = w * k; cv.height = h * k;
    const g = cv.getContext("2d");
    g.drawImage(el, 0, 0, cv.width, cv.height);
    const [px, py] = st.result.pixel.split(",").map(Number);
    g.strokeStyle = "#ff3b3b"; g.lineWidth = 4;
    g.beginPath(); g.arc(px * k, py * k, 22, 0, Math.PI * 2); g.stroke();
    return cv.toDataURL("image/jpeg", 0.9);
  }

  function confirmOutput(action) {
    return new Promise((resolve) => {
      if (!st.result) { setStatus("👉 請先按「🎯 人工點選」並點目標", true); return resolve(false); }
      if (st.kind === "video") video.pause();
      const r = st.result, d = $("confirm");
      st.shot = snapshot();
      $("cTitle").textContent = `確認座標後才能${action}`;
      $("cShot").src = st.shot;
      $("cCoord").textContent = `${r.lat.toFixed(7)}, ${r.lon.toFixed(7)}`;
      $("cMeta").textContent = `來源：${r.source}（${r.source_file}，${r.media_time_s.toFixed(2)} s）`;
      $("cWarn").innerHTML = r.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
      $("cChk").checked = false;
      const upd = () => { $("cOk").disabled = !($("cChk").checked && $("cOp").value.trim()); };
      $("cChk").onchange = $("cOp").oninput = upd;
      upd();
      d.onclose = () => {
        if (d.returnValue !== "ok") return resolve(false);
        r.confirmed_by = $("cOp").value.trim();
        r.reviewer = $("cRv").value.trim();
        if (!r.reviewer && !r.warnings.includes("輸出時未填寫復核人員")) r.warnings.push("輸出時未填寫復核人員");
        r.exported_at = new Date().toISOString();
        resolve(true);
      };
      d.returnValue = "";
      d.showModal();
    });
  }

  $("copyBtn").onclick = async () => {
    if (!(await confirmOutput("複製"))) return;
    const txt = `${st.result.lat.toFixed(7)}, ${st.result.lon.toFixed(7)}`;
    try { await navigator.clipboard.writeText(txt); setStatus(`✅ 已複製：${txt}`); }
    catch { window.prompt("瀏覽器不允許自動複製，請手動複製：", txt); }
  };

  $("exportBtn").onclick = async () => {
    if (!(await confirmOutput("匯出"))) return;
    const r = st.result;
    // 檔名用本地時間（台灣），exported_at 欄位仍保留 ISO 標準時間
    const d = new Date(), p2 = (n) => String(n).padStart(2, "0");
    const local = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    const stem = `GeoPick_${local}_${r.source_file.replace(/\.[^.]+$/, "")}`;
    const plan = C.makePlan(r, +$("altM").value || 15, +$("holdS").value || 30, "ardupilot");
    download(`${stem}.plan`, JSON.stringify(plan, null, 4), "application/json");
    download(`${stem}.json`, JSON.stringify(r, null, 1), "application/json");
    download(`${stem}.csv`, "﻿" + C.CSV_KEYS.join(",") + "\n" + C.csvRow(r) + "\n", "text/csv");
    download(`${stem}_截圖.jpg`, dataUrlToBlob(st.shot));
    setStatus("✅ 已匯出 .plan／JSON／CSV／截圖（瀏覽器下載資料夾）");
  };

  function download(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: `${type};charset=utf-8` });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function dataUrlToBlob(u) {
    const [h, b] = u.split(",");
    const bin = atob(b);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: h.slice(5, h.indexOf(";")) });
  }

  reset();
})();
