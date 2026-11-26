// FDE-GCS 手機版面檢查（學員身分）：地面站首頁、航線規劃、平板相容頁
// 2026-11-27：使用者在 iPhone 上看到工具列按鈕文字互相重疊、首頁頁首被擠成細長條，原本只檢查「按鈕 ≥48px」沒抓到，
// 這裡改成檢查：文字是否溢出按鈕、按鈕彼此是否重疊、頁首按鈕文字是否被擠到斷成多行、是否水平捲動。
// 用法：node mobile_layout_e2e.cjs <base_url> <學員 sessionid> <截圖資料夾>
const path = require('path');
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const [baseUrl, sid, shotDir] = process.argv.slice(2);
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
(async () => {
  const b = await chromium.launch(); let fail = 0;
  const check = (n, ok, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '　' + d : ''}`); };
  for (const [dev, opt] of [['iPhone 390', { viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA }], ['Android 412', { viewport: { width: 412, height: 915 } }], ['平板直屏 800', { viewport: { width: 800, height: 1280 } }]]) {
    const ctx = await b.newContext({ ...opt, isMobile: true, hasTouch: true });
    await ctx.addCookies([{ name: 'sessionid', value: sid, domain: new URL(baseUrl).hostname, path: '/' }]);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.route('https://dronegis.caa.gov.tw/**', r => r.abort());
    for (const [page, url, sel] of [['地面站首頁', '/gcs/', '.gcs-header-links a, .gcs-header .gcs-chip, .gcs-desktop-only a'], ['航線規劃', '/gcs/plan/', '.pl-tabs a, .pl-chip, .pl-toolbar .pl-btn, .pl-actions .pl-btn']]) {
      await p.goto(baseUrl + url); await p.waitForTimeout(1200);
      const r = await p.evaluate(s => {
        const els = [...document.querySelectorAll(s)].filter(e => e.getBoundingClientRect().width);
        // 文字溢出：內容寬度大於元件本身
        const overflow = els.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 8));
        // 被擠到斷成三行以上（細長條）
        // 用文字實際排版的行數判斷（按鈕本身為了觸控會比較高，不能只看高度）
        const lines = e => { const rg = document.createRange(); rg.selectNodeContents(e); return new Set([...rg.getClientRects()].filter(r => r.width).map(r => Math.round(r.top))).size; };
        const squeezed = els.filter(e => e.textContent.trim().length > 2 && lines(e) >= 3).map(e => e.textContent.trim().slice(0, 8));
        // 同一列的元件互相重疊
        const rects = els.map(e => e.getBoundingClientRect());
        let overlap = 0;
        for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], c = rects[j];
          if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1 && !els[i].contains(els[j]) && !els[j].contains(els[i])) overlap++;
        }
        return { n: els.length, overflow, squeezed, overlap, hscroll: document.documentElement.scrollWidth > innerWidth + 1 };
      }, sel);
      check(`${dev}｜${page}：按鈕文字沒有溢出`, r.overflow.length === 0, r.overflow.join('、'));
      check(`${dev}｜${page}：按鈕沒有被擠成細長條`, r.squeezed.length === 0, r.squeezed.join('、'));
      check(`${dev}｜${page}：按鈕彼此不重疊`, r.overlap === 0, `重疊 ${r.overlap} 組（共 ${r.n} 個）`);
      check(`${dev}｜${page}：無水平捲動`, !r.hscroll);
      await p.screenshot({ path: path.join(shotDir, `mobile_${page}_${dev.replace(/\s/g, '')}.png`) });
    }
    await p.goto(baseUrl + '/gcs/'); 
    if (await p.locator('.gcs-desktop-only a').isVisible()) {
      await p.click('.gcs-desktop-only a'); await p.waitForURL(/\/gcs\/plan\//);
      check(`${dev}｜首頁「前往航線規劃」可用`, /\/gcs\/plan\//.test(p.url()));
    }
    check(`${dev}｜無 JavaScript 錯誤`, errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }
  await b.close(); console.log(fail ? `\n失敗 ${fail} 項` : '\n全部通過'); process.exit(fail ? 1 : 0);
})();
