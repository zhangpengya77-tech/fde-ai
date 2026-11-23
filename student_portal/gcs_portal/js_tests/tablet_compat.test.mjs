// FDE-GCS 平板版：相容性偵測純函式測試（模擬不同瀏覽器環境，確認不會假裝支援）
import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, capabilityPlan, parseUserAgent } from '../static/gcs_portal/tablet/compat_detect.js';

const UA_ANDROID_WV = 'Mozilla/5.0 (Linux; Android 11; iFLY Build/RP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Safari/537.36';
const UA_QQ = 'Mozilla/5.0 (Linux; U; Android 11; zh-cn; C10 Build/RP1A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/89.0.4389.72 MQQBrowser/13.6 Mobile Safari/537.36';
const UA_IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function env({ ua, serial = false, usb = false, secure = true, gl2 = true, sw = true, wake = false, touch = 10, fs = true, bip = false, storageOk = true } = {}) {
  const nav = { userAgent: ua, maxTouchPoints: touch, geolocation: {} };
  if (serial) nav.serial = {};
  if (usb) nav.usb = {};
  if (sw) nav.serviceWorker = {};
  if (wake) nav.wakeLock = {};
  const e = {
    navigator: nav, isSecureContext: secure, WebSocket: function () {}, PointerEvent: function () {},
    document: { fullscreenEnabled: fs, createElement: () => ({ getContext: t => (t === 'webgl2' && gl2 ? {} : null) }) },
    screen: { width: 1920, height: 1200, orientation: { type: 'landscape-primary' } }, innerWidth: 1920, innerHeight: 1110, devicePixelRatio: 1.5,
    localStorage: { setItem() { if (!storageOk) throw new Error('blocked'); }, removeItem() {} }
  };
  if (bip) e.onbeforeinstallprompt = null;
  return e;
}
const st = (rows, k) => rows.find(r => r.key === k).status;

test('UA 解析：Android WebView、QQ 瀏覽器、iPad Safari', () => {
  assert.deepEqual(parseUserAgent(UA_ANDROID_WV), { browser: 'Chrome', chromiumMajor: 95, isWebView: true, android: '11' });
  assert.equal(parseUserAgent(UA_QQ).browser, 'QQ 瀏覽器');
  assert.equal(parseUserAgent(UA_IPAD).browser, 'Safari（iPad／iPhone）');
  assert.equal(parseUserAgent('').browser, '無法判讀');
});

test('沒有 Web Serial 的平板：真機模式不提供，模擬與回放仍提供', () => {
  const rows = detect(env({ ua: UA_ANDROID_WV }));
  assert.equal(st(rows, 'webserial'), 'no');
  const plan = capabilityPlan(rows);
  assert.equal(plan.realDevice, false);
  assert.equal(plan.simulation, true);
  assert.equal(plan.replay, true);
});

test('有 Web Serial 但不是 HTTPS：真機模式仍不提供', () => {
  const rows = detect(env({ ua: UA_ANDROID_WV, serial: true, secure: false }));
  assert.equal(capabilityPlan(rows).realDevice, false);
  assert.equal(st(rows, 'secure'), 'no');
});

test('電腦 Chrome（有 Web Serial、HTTPS）：真機模式提供', () => {
  const rows = detect(env({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36', serial: true, touch: 0 }));
  assert.equal(capabilityPlan(rows).realDevice, true);
  assert.equal(st(rows, 'touch'), 'no');
});

test('不支援的項目一律標「不支援／未知」，不假裝支援', () => {
  const rows = detect(env({ ua: UA_QQ, gl2: false, sw: false, wake: false, fs: false, storageOk: false }));
  for (const k of ['webgl2', 'serviceworker', 'wakelock', 'fullscreen', 'storage']) assert.equal(st(rows, k), 'no', k);
  assert.equal(st(rows, 'pwa'), 'unknown');
  const plan = capabilityPlan(rows);
  assert.equal(plan.wakeLock, false); assert.equal(plan.fullscreen, false); assert.equal(plan.offlineShell, false);
});

test('Chromium 有 beforeinstallprompt：PWA 標支援', () => {
  assert.equal(st(detect(env({ ua: UA_ANDROID_WV, bip: true })), 'pwa'), 'yes');
});

test('螢幕與 dpr 正確列出', () => {
  const rows = detect(env({ ua: UA_ANDROID_WV }));
  assert.match(rows.find(r => r.key === 'screen').value, /1920×1200/);
  assert.equal(rows.find(r => r.key === 'dpr').value, '1.5');
  assert.equal(rows.find(r => r.key === 'orientation').value, '橫屏');
});
