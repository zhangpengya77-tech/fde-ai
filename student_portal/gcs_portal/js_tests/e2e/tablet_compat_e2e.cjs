// FDE-GCS 平板版 P0 端到端測試（開發用）：Chromium 以平板解析度＋觸控模擬開啟 /gcs/compat/
// 驗證：表格有資料、模式清單有 6 項、無水平捲動、按鈕觸控區 ≥48px、複製（或退回文字框）可用；並截圖。
// 注意：這是桌面 Chromium 的模擬，Web Serial 等結果代表桌面 Chromium，不代表實體平板。
// 用法：node tablet_compat_e2e.cjs <base_url> <截圖資料夾>
const path = require('path');
const { chromium } = require(process.env.PW_MODULE || 'playwright');

const [baseUrl, shotDir] = process.argv.slice(2);
const VIEWS = [
  ['C10_橫屏_1920x1200', { width: 1920, height: 1200 }, 1, true],
  ['平板_1280x800', { width: 1280, height: 800 }, 1.5, true],
  ['平板直屏_800x1280', { width: 800, height: 1280 }, 2, true],
  ['手機_390x844', { width: 390, height: 844 }, 3, true],
  ['電腦_1440x900', { width: 1440, height: 900 }, 1, false]
];

(async () => {
  const browser = await chromium.launch();
  const results = []; let fail = 0;
  const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '　' + detail : ''}`); };
  for (const [name, viewport, dpr, touch] of VIEWS) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch && viewport.width < 900 });
    const page = await ctx.newPage(); const errs = [];
    page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${baseUrl}/gcs/compat/`);
    await page.waitForSelector('#compatRows tr[data-key]');
    const n = await page.locator('#compatRows tr[data-key]').count();
    check(`${name}：偵測表有資料`, n >= 15, `${n} 列`);
    check(`${name}：模式清單 6 項`, await page.locator('#compatPlan li').count() === 6);
    check(`${name}：無水平捲動`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
    const small = await page.evaluate(() => [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.height < 48 || r.width < 48; }).length);
    check(`${name}：按鈕觸控區 ≥48px`, small === 0, `過小 ${small} 個`);
    const touchRow = await page.getAttribute('#compatRows tr[data-key="touch"]', 'data-status');
    check(`${name}：觸控偵測與模擬一致`, touchRow === (touch ? 'yes' : 'no'), touchRow);
    await page.click('#compatCopy');
    await page.waitForTimeout(300);
    const msg = await page.textContent('#compatMsg');
    check(`${name}：複製結果（或文字框備援）`, /已複製|長按/.test(msg), msg);
    check(`${name}：無 JavaScript 錯誤`, errs.length === 0, errs.slice(0, 2).join(' | '));
    await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage: true });
    await ctx.close();
  }
  await browser.close();
  console.log(`\n結果：${results.length - fail}／${results.length} 通過`);
  process.exit(fail ? 1 : 0);
})();
