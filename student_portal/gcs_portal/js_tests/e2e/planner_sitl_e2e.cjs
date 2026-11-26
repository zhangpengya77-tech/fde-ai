// FDE-GCS 航線規劃 P3 端到端（需真的 SITL＋Gateway，不用模擬）：教師在規劃頁按「送到 SITL 預演」→ 第 1 架 AUTO 飛完 → 返航
// 用法：node planner_sitl_e2e.cjs <base_url> <sessionid> <任務檔 .waypoints> <截圖資料夾>
const path = require('path');
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const [baseUrl, sessionId, wpFile, shotDir] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch(); let fail = 0;
  const check = (n, ok, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '　' + d : ''}`); };
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1200 }, hasTouch: true });
  await ctx.addCookies([{ name: 'sessionid', value: sessionId, domain: new URL(baseUrl).hostname, path: '/' }]);
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept().catch(() => {}));
  // 空域查詢與本測試無關（SITL 不查空域），擋掉外部請求即可
  await page.route('https://dronegis.caa.gov.tw/**', r => r.abort());
  await page.goto(`${baseUrl}/gcs/plan/`);
  check('教師頁面開放 SITL 按鈕', !(await page.locator('#plSitlSend').isDisabled()));
  await page.setInputFiles('#plImportFile', wpFile); await page.waitForTimeout(500);
  if (await page.locator('#plDialog[open]').count()) await page.click('#plDialog[open] button');
  check('匯入 SITL Home 附近的任務', (await page.evaluate(() => window.__fdePlanner.mission.items.length)) === 5);
  await page.click('#plSitlSend'); await page.waitForSelector('#plDialog[open]');
  check('送出前會再確認', /本機模擬機第 1 架/.test(await page.textContent('#plDialog')));
  await page.click('#plDialog[open] button:not(.ghost)');
  const seen = new Set(); let auto = false, maxAlt = 0, sitlMarker = false;
  for (let i = 0; i < 240; i++) {
    const t = await page.textContent('#plSitlInfo');
    seen.add(t.split('｜')[0]);
    const m = /AUTO、高度 ([\d.]+)/.exec(t); if (m) { auto = true; maxAlt = Math.max(maxAlt, Number(m[1])); }
    if (await page.locator('#plSvg .pl-sitl').count()) sitlMarker = true;
    if (auto && maxAlt > 14) break;
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: path.join(shotDir, 'planner_sitl_preview.png') });
  check('地圖顯示 SITL 即時位置', sitlMarker);
  check('第 1 架進入 AUTO 並爬到任務高度 15 m', auto && maxAlt > 14, `最高 ${maxAlt} m`);
  check('畫面顯示工作狀態', [...seen].some(s => /SITL 任務預演/.test(s)), [...seen].slice(-3).join(' / '));
  await page.click('#plSitlRtl'); await page.waitForTimeout(3000);
  check('SITL 返航指令送出', /返航|RTL/.test(await page.textContent('#plSitlInfo')), await page.textContent('#plSitlInfo'));
  check('無 JavaScript 錯誤', errs.length === 0, errs.join(' | '));
  await browser.close(); process.exit(fail ? 1 : 0);
})();
