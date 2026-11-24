// FDE-GCS 航線規劃：匯出前空域檢查（串接 FDE 空域查詢工具同一份資料來源）
// 資料：交通部民用航空局 遙控無人機管理資訊系統公開圖層（dronegis.caa.gov.tw，ArcGIS），以 JSONP 由瀏覽器即時查詢。
// 判定：禁限航區「限制區＝黃區」→ 黃區（須申請）；其他禁限航區與臨時禁飛 → 紅區（禁止）；查詢失敗 → unknown（不可當作安全）。
// 本檢查只是協助，不是飛航許可；一切以民航局規定及公告為準。
const CAA = 'https://dronegis.caa.gov.tw/server/rest/services/Hosted/';
const LAYERS = [
  { key: 'uav', path: 'UAV_fs/FeatureServer/3', fields: ['空域名稱', '限制區'] },
  { key: 'temp', path: 'Temporary_Area/FeatureServer/19', fields: ['空域名稱', '限制區'] }
];

let seq = 0;
function jsonp(url, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const cb = `__fdeGcsAs${Date.now()}_${seq++}`;
    const s = document.createElement('script');
    const done = () => { delete window[cb]; s.remove(); clearTimeout(t); };
    const t = setTimeout(() => { done(); reject(new Error('查詢逾時')); }, timeoutMs);
    window[cb] = data => { done(); data && data.error ? reject(new Error(data.error.message || '查詢錯誤')) : resolve(data); };
    s.onerror = () => { done(); reject(new Error('無法連線民航局伺服器')); };
    s.src = `${url}&f=pjson&callback=${cb}`;
    document.head.appendChild(s);
  });
}

/** 判定單一圖層屬性的區域顏色 */
export function zoneOf(layerKey, attrs) {
  if (layerKey === 'uav' && attrs['限制區'] === '黃區') return 'yellow';
  return 'red';
}

/** 查一個點：回傳 { zone: 'red'|'yellow'|'green'|'unknown', names[] } */
export async function checkPoint(lat, lon) {
  const params = new URLSearchParams({ geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', returnGeometry: 'false', outFields: '空域名稱,限制區' });
  let zone = 'green'; const names = []; let failed = false;
  await Promise.all(LAYERS.map(async l => {
    try {
      const r = await jsonp(`${CAA}${l.path}/query?${params}`);
      for (const f of r.features || []) {
        const z = zoneOf(l.key, f.attributes || {});
        names.push(`${(f.attributes || {})['空域名稱'] || '未命名區域'}（${z === 'red' ? '紅區' : '黃區'}）`);
        if (z === 'red' || (z === 'yellow' && zone !== 'red')) zone = z;
      }
    } catch { failed = true; }
  }));
  if (failed && zone === 'green') zone = 'unknown';
  return { zone, names };
}

/** 依任務的飛行點逐一查詢（同座標只查一次） */
export async function checkMission(points, onProgress) {
  const out = []; const cache = new Map();
  for (let i = 0; i < points.length; i++) {
    const p = points[i]; const k = `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
    if (!cache.has(k)) cache.set(k, await checkPoint(p.lat, p.lon));
    const r = cache.get(k);
    if (r.zone !== 'green') out.push({ itemId: p.item, zone: r.zone, name: `${p.label || '航點'}：${r.names.join('、') || '查詢失敗'}` });
    onProgress && onProgress(i + 1, points.length);
  }
  return out;
}
