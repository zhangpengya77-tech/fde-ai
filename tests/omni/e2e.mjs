// 全驅動飛行實驗室｜端到端瀏覽器測試（電腦版＋手機版，真的在網頁裡飛關卡）
// 用法（專案根目錄）：node tests/omni/e2e.mjs [截圖資料夾]
// 自帶只讀靜態伺服器 127.0.0.1:8281（避開正式站埠）；不連任何正式服務。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.BL_PLAYWRIGHT || 'D:/FDE-AI-UAS-v2.0-live-camera/node_modules/playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.resolve(process.argv[2] || 'D:/FDE-AI-Omni-Reference/e2e');
fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(process.env.OM_PORT || 8281);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let f = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${PORT}/live/omni/`;

const results = []; const logs = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '　' + detail : ''}`); };
const browser = await chromium.launch({ args: process.env.OM_SOFTGL ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] })   // 預設用實體 GPU（擬真畫面在軟體繪圖下只有 1～3 fps）;
const watch = (p) => { p.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); }); };
const missionState = (page) => page.evaluate(() => window.__omni.state.mission);
/** 等關卡結束（成功或失敗），最多 timeoutMs */
async function waitMission(page, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const m = await missionState(page);
    if (m && m.status !== 'running') return m;
    await page.waitForTimeout(250);
  }
  return missionState(page);
}

try {
  // ===== 電腦版 =====
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); watch(page);
  await page.goto(BASE); await page.waitForSelector('canvas'); await page.waitForTimeout(1200);
  check('頁面載入、3D 畫布出現', await page.locator('canvas').count() === 1);
  check('關卡按鈕 5 個（自由飛行＋4 關）', await page.locator('#om-missions button').count() === 5);
  check('預設機型為全驅動', (await page.evaluate(() => window.__omni.state.mode)) === 'omni');
  const hover0 = await page.evaluate(() => window.__omni.state);
  check('起飛後定點懸停（高度約 2 公尺）', Math.abs(hover0.p[2] - 2) < 0.3, `高度 ${hover0.p[2].toFixed(2)}`);
  await page.screenshot({ path: path.join(OUT, '01_desktop_free.png') });

  await page.click('[data-mission=side90]'); await page.click('[data-preset=side]');
  const side = await waitMission(page, 20000);
  check('關卡：側身 90° 懸停', side?.status === 'success', side?.message);
  await page.screenshot({ path: path.join(OUT, '02_side90.png') });

  await page.click('[data-mission=flip720]'); await page.waitForTimeout(800); await page.click('[data-preset=flip720]');
  const flip = await waitMission(page, 20000);
  check('關卡：原地 720° 翻滾', flip?.status === 'success', flip?.message);

  await page.click('[data-mission=slot]'); await page.waitForTimeout(800); await page.click('[data-preset=side]'); await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__omni.testInput = { fwd: 0.8 }; });
  const slot = await waitMission(page, 20000);
  await page.evaluate(() => { window.__omni.testInput = null; });
  check('關卡：側身穿越窄縫', slot?.status === 'success', slot?.message);
  await page.screenshot({ path: path.join(OUT, '03_slot.png') });

  await page.click('[data-mission=noTilt]'); await page.waitForTimeout(800);
  // 軟體繪圖較慢時模擬時間比真實時間少，所以改成「推到接近目標才放開」，不用固定秒數
  await page.evaluate(() => { window.__omni.testInput = { fwd: 1 }; });
  await page.waitForFunction(() => window.__omni.state.p[0] > 8.5, null, { timeout: 30000 });
  await page.evaluate(() => { window.__omni.testInput = {}; });
  const noTiltOmni = await waitMission(page, 20000);
  await page.evaluate(() => { window.__omni.testInput = null; });
  check('關卡：不傾斜平移（全驅動成功）', noTiltOmni?.status === 'success', noTiltOmni?.message);

  await page.click('[data-mode=quad]'); await page.waitForTimeout(500);
  check('切到一般四軸：姿態按鈕停用並顯示說明', await page.locator('[data-preset=side]').isDisabled() && await page.locator('#om-quad-note').isVisible());
  await page.evaluate(() => { window.__omni.testInput = { fwd: 1 }; }); await page.waitForTimeout(2600);
  await page.evaluate(() => { window.__omni.testInput = {}; });
  const noTiltQuad = await waitMission(page, 20000);
  await page.evaluate(() => { window.__omni.testInput = null; });
  check('對照：一般四軸平移必須傾斜（關卡失敗）', noTiltQuad?.status === 'failed', noTiltQuad?.message);
  await page.screenshot({ path: path.join(OUT, '04_quad_tilt.png') });

  await page.click('#om-help-btn');
  check('原理說明可開啟', await page.locator('#om-help').isVisible() && (await page.textContent('#om-help')).includes('滿秩'));
  await page.click('#om-help-close');

  await page.click('[data-mode=omni]'); await page.click('[data-mission]'); // 自由飛行
  await page.keyboard.down('KeyD'); await page.waitForTimeout(1200); await page.keyboard.up('KeyD');
  const afterKey = await page.evaluate(() => window.__omni.state);
  check('鍵盤 D 往右平移', afterKey.p[1] < -1, `y=${afterKey.p[1].toFixed(2)}`);
  await ctx.close();

  // ===== 手機版 =====
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(BASE); await mp.waitForSelector('canvas'); await mp.waitForTimeout(1200);
  check('手機：觸控搖桿顯示', await mp.locator('.om-stick').first().isVisible());
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('手機：沒有左右捲動', !overflow);
  // 右搖桿往上推 1.2 秒 → 往前飛
  const box = await mp.locator('[data-stick=right]').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await mp.evaluate(({ cx, cy }) => {
    const el = document.querySelector('[data-stick=right]');
    const ev = (type, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: cx, clientY: y, bubbles: true }));
    el.setPointerCapture = () => {};
    ev('pointerdown', cy); ev('pointermove', cy - 60);
    window.__stickEnd = () => ev('pointerup', cy - 60);
  }, { cx, cy });
  await mp.waitForTimeout(1200);
  await mp.evaluate(() => window.__stickEnd());
  const after = await mp.evaluate(() => window.__omni.state);
  check('手機：右搖桿往前飛', after.p[0] > 1, `x=${after.p[0].toFixed(2)}`);
  await mp.click('[data-preset=side]'); await mp.waitForTimeout(2500);
  await mp.screenshot({ path: path.join(OUT, '05_mobile_side.png') });
  await m.close();

  // ===== 入口開關（預設關閉、?omni=1 才顯示） =====
  const src = fs.readFileSync(path.join(root, 'src/programs.js'), 'utf8');
  check('主站入口已開啟（OMNI_LAB_ENTRY = true）', /const OMNI_LAB_ENTRY = true;/.test(src) && src.includes('/live/omni/'));
} finally {
  await browser.close(); server.close();
  const errors = logs.filter((l) => !/favicon/.test(l));
  check('沒有頁面錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} 通過；截圖：${OUT}`);
  process.exitCode = failed ? 1 : 0;
}
