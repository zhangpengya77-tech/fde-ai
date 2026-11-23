// FDE-GCS 平板版：瀏覽器能力偵測（純函式，不碰 DOM 以外的狀態，可在 node 測試）
// 只做「功能偵測」，不靠 UA 猜測支援與否；UA 只用來顯示與輔助判讀 WebView 版本。
// 每一列：{ key, name, status: 'yes'|'no'|'unknown', value, note }
// 平板版之後的 UI 降級（隱藏真機入口、提示 Wake Lock 不可用等）都讀這份結果，不得假裝支援。

export const STATUS_TEXT = { yes: '支援', no: '不支援', unknown: '未知' };

/** 從 UA 解析 Chromium／WebView 版本與瀏覽器種類（只供顯示，不作為支援判斷依據） */
export function parseUserAgent(ua = '') {
  const chrome = ua.match(/Chrome\/(\d+)[\d.]*/);
  const isWebView = /; wv\)/.test(ua) || /Version\/\d+\.\d+ Chrome\//.test(ua);
  const browsers = [
    ['QQ 瀏覽器', /MQQBrowser|QQBrowser/], ['UC 瀏覽器', /UCBrowser/], ['華為瀏覽器', /HuaweiBrowser/],
    ['小米瀏覽器', /XiaoMi\/MiuiBrowser/], ['Edge', /Edg(A|iOS)?\//], ['Samsung 瀏覽器', /SamsungBrowser/],
    ['Firefox', /Firefox\/|FxiOS/], ['Safari（iPad／iPhone）', /(iPad|iPhone).*Safari/], ['Chrome', /Chrome\//]
  ];
  const hit = browsers.find(([, re]) => re.test(ua));
  const android = ua.match(/Android (\d+(?:\.\d+)?)/);
  return {
    browser: hit ? hit[0] : '無法判讀',
    chromiumMajor: chrome ? Number(chrome[1]) : null,
    isWebView,
    android: android ? android[1] : null
  };
}

/** 偵測所有能力；env 預設為瀏覽器的 window，測試時可傳入假的物件 */
export function detect(env = globalThis) {
  const nav = env.navigator || {};
  const doc = env.document || {};
  const scr = env.screen || {};
  const secure = env.isSecureContext === true;
  const rows = [];
  const add = (key, name, status, value = '', note = '') => rows.push({ key, name, status, value, note });
  const secureNote = secure ? '' : '此網址不是 HTTPS／localhost，瀏覽器會停用此功能';

  add('secure', '安全連線（HTTPS／localhost）', secure ? 'yes' : 'no', secure ? '是' : '否', secure ? '' : 'Web Serial、WebUSB、Service Worker、Wake Lock 都需要安全連線');
  // 真機連線：只看 API 是否存在；存在也不代表能連上飛控（需使用者授權＋驅動）
  add('webserial', 'Web Serial（USB 序列埠連飛控）', 'serial' in nav ? 'yes' : 'no', '', 'serial' in nav ? '有 API；實際能否連飛控仍需授權與實測' : (secureNote || '此瀏覽器沒有 Web Serial；真機請用電腦 Chrome／Edge'));
  add('webusb', 'WebUSB', 'usb' in nav ? 'yes' : 'no', '', 'usb' in nav ? '有 API；本版不用 WebUSB 連飛控' : (secureNote || '此瀏覽器沒有 WebUSB'));
  add('websocket', 'WebSocket（SITL 閘道遙測）', typeof env.WebSocket === 'function' ? 'yes' : 'no', '', '模擬模式的必要條件');

  // WebGL2：實際建立繪圖環境才算支援
  let gl2 = 'unknown', glNote = '';
  try {
    const c = doc.createElement ? doc.createElement('canvas') : null;
    if (c && c.getContext) { gl2 = c.getContext('webgl2') ? 'yes' : 'no'; if (gl2 === 'no') glNote = '3D 畫面會改用 2D 顯示'; }
    else glNote = '無法建立 canvas';
  } catch (e) { gl2 = 'no'; glNote = `建立失敗：${e.message}`; }
  add('webgl2', 'WebGL2（3D 顯示）', gl2, '', glNote);

  add('serviceworker', 'Service Worker（離線殼）', 'serviceWorker' in nav ? 'yes' : 'no', '', 'serviceWorker' in nav ? '' : (secureNote || '無法提供離線殼'));
  // PWA 安裝：Chromium 會觸發 beforeinstallprompt；iPad Safari 只能手動「加入主畫面」
  const ui = parseUserAgent(nav.userAgent || '');
  const pwa = 'onbeforeinstallprompt' in env ? 'yes' : 'unknown';   // 沒有安裝提示事件時無法確定，只能標未知
  add('pwa', 'PWA 安裝（加入主畫面）', pwa, '', pwa === 'yes' ? '瀏覽器提供安裝提示' : '沒有自動安裝提示；可改用瀏覽器選單「加入主畫面／書籤」');
  const fs = doc.fullscreenEnabled === true || doc.webkitFullscreenEnabled === true;
  add('fullscreen', '全螢幕', fs ? 'yes' : (doc.fullscreenEnabled === false ? 'no' : 'unknown'), '', fs ? '' : '無法用按鈕進入全螢幕');
  add('wakelock', '螢幕常亮（Wake Lock）', 'wakeLock' in nav ? 'yes' : 'no', '', 'wakeLock' in nav ? '' : (secureNote || '請在平板設定把自動鎖定時間調長'));
  const touchPoints = Number(nav.maxTouchPoints || 0);
  const touch = touchPoints > 0 || 'ontouchstart' in env;
  add('touch', '觸控', touch ? 'yes' : 'no', `最多 ${touchPoints} 點`, touch ? '' : '沒有偵測到觸控（可能是電腦）');
  add('pointer', '指標事件（Pointer Events）', typeof env.PointerEvent === 'function' ? 'yes' : 'no', '', '地圖拖曳、搖桿需要');
  add('geolocation', '定位（地面站自身位置）', 'geolocation' in nav ? 'yes' : 'no', '', '需使用者允許；本版不強制使用');
  let storage = 'unknown';
  try { env.localStorage.setItem('__fde_gcs_t', '1'); env.localStorage.removeItem('__fde_gcs_t'); storage = 'yes'; } catch { storage = 'no'; }
  add('storage', '本機儲存（任務、設定）', storage, '', storage === 'yes' ? '' : '私密模式或被封鎖：任務無法暫存');

  const dpr = Number(env.devicePixelRatio || 1);
  add('screen', '螢幕尺寸', 'yes', `${scr.width || '?'}×${scr.height || '?'}（可視 ${env.innerWidth || '?'}×${env.innerHeight || '?'}）`, '');
  add('dpr', 'devicePixelRatio', 'yes', String(dpr), `實體約 ${Math.round((scr.width || 0) * dpr)}×${Math.round((scr.height || 0) * dpr)}`);
  const orient = scr.orientation && scr.orientation.type ? scr.orientation.type : ((env.innerWidth || 0) >= (env.innerHeight || 0) ? 'landscape' : 'portrait');
  add('orientation', '目前方向', 'yes', orient.startsWith('landscape') ? '橫屏' : '直屏', '');
  add('ua', 'User-Agent', 'yes', nav.userAgent || '（空白）', '');
  add('browser', '瀏覽器／WebView', ui.browser === '無法判讀' ? 'unknown' : 'yes',
    `${ui.browser}${ui.chromiumMajor ? `｜Chromium ${ui.chromiumMajor}` : ''}${ui.isWebView ? '｜WebView' : ''}${ui.android ? `｜Android ${ui.android}` : ''}`,
    '由 UA 推測，僅供參考');
  return rows;
}

/** 依偵測結果決定平板版可提供的模式（之後 P1/P2 UI 直接使用） */
export function capabilityPlan(rows) {
  const ok = k => rows.find(r => r.key === k)?.status === 'yes';
  return {
    simulation: ok('websocket'),                       // A 模擬模式
    replay: true,                                      // B 回放模式：只需讀取使用者選的檔案，任何瀏覽器都可
    realDevice: ok('webserial') && ok('secure'),       // C 真機模式：只有真的有 Web Serial 才顯示
    fullscreen: ok('fullscreen'),
    wakeLock: ok('wakelock'),
    offlineShell: ok('serviceworker') && ok('secure')
  };
}
