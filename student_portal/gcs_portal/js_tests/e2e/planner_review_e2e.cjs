// FDE-GCS 航線規劃 P4 端到端：學員存到雲端 → 教師看到（只顯示平台代號）→ 評 PASS → 複製 → 學員看到 PASS；學員看不到教師複本
// 用法：node planner_review_e2e.cjs <base_url> <教師 sessionid> <學員 sessionid> <學員平台代號> <任務檔> <截圖資料夾>
const path = require('path');
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const [baseUrl, tSess, sSess, pub, wpFile, shotDir] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch(); let fail = 0; const errs = [];
  const check = (n, ok, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '　' + d : ''}`); };
  const open = async (sid, vp) => {
    const ctx = await browser.newContext({ viewport: vp, hasTouch: true });
    await ctx.addCookies([{ name: 'sessionid', value: sid, domain: new URL(baseUrl).hostname, path: '/' }]);
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept().catch(() => {}));
    await p.route('https://dronegis.caa.gov.tw/**', r => r.abort());
    await p.goto(`${baseUrl}/gcs/plan/`); await p.waitForSelector('#plMap'); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForSelector('#plMap');
    return p;
  };
  const rows = p => p.locator('#plCloudList li').allTextContents();

  // 學員：平板直屏
  const s = await open(sSess, { width: 800, height: 1280 });
  check('學員頁面角色是學員', (await s.textContent('#plRole')) === '學員');
  check('學員看不到 SITL 按鈕可用', await s.locator('#plSitlSend').isDisabled());
  await s.setInputFiles('#plImportFile', wpFile); await s.waitForTimeout(500);
  if (await s.locator('#plDialog[open]').count()) await s.click('#plDialog[open] button');
  await s.fill('#plTitle', '學員作業－方形航線'); await s.dispatchEvent('#plTitle', 'change');
  await s.click('#plCloudSave'); await s.waitForTimeout(800);
  check('學員存到雲端', (await rows(s)).some(t => /學員作業－方形航線/.test(t) && /我的/.test(t) && /待評分/.test(t)), (await rows(s)).join(' / '));

  // 教師：C10 橫屏
  const t = await open(tSess, { width: 1920, height: 1200 });
  await t.waitForTimeout(800);
  const tr = await rows(t);
  check('教師看到學員任務（顯示平台代號、不顯示 Email）', tr.some(x => x.includes(pub) && /學員作業/.test(x)) && !tr.join('').includes('@'), tr.join(' / '));
  const row = t.locator('#plCloudList li', { hasText: '學員作業－方形航線' }).first();
  check('教師有 PASS／NG／複製，沒有刪除', await row.locator('[data-cloud="PASS"]').count() === 1 && await row.locator('[data-cloud="NG"]').count() === 1 && await row.locator('[data-cloud="copy"]').count() === 1 && await row.locator('[data-cloud="delete"]').count() === 0);
  await row.locator('[data-cloud="PASS"]').click(); await t.waitForTimeout(800);
  check('教師評 PASS', (await rows(t)).some(x => /學員作業/.test(x) && /PASS/.test(x)));
  await t.locator('#plCloudList li', { hasText: pub }).first().locator('[data-cloud="copy"]').click(); await t.waitForTimeout(800);
  check('教師複製到自己名下', (await rows(t)).some(x => /我的/.test(x) && /複製－學員作業/.test(x)));
  await t.locator('#plCloudList li', { hasText: pub }).first().locator('[data-cloud="open"]').click(); await t.waitForTimeout(600);
  check('教師開啟學員任務（5 項）', (await t.evaluate(() => window.__fdePlanner.mission.items.length)) === 5);
  await t.screenshot({ path: path.join(shotDir, 'planner_teacher_review.png') });

  // 學員：重新整理後看到 PASS，看不到教師複本
  await s.click('#plCloudRefresh'); await s.waitForTimeout(800);
  const sr = await rows(s);
  check('學員看到 PASS', sr.some(x => /學員作業/.test(x) && /PASS/.test(x)), sr.join(' / '));
  check('學員看不到教師的複本', !sr.some(x => /複製－/.test(x)));
  await s.screenshot({ path: path.join(shotDir, 'planner_student_pass.png') });
  check('無 JavaScript 錯誤', errs.length === 0, errs.join(' | '));
  await browser.close(); process.exit(fail ? 1 : 0);
})();
