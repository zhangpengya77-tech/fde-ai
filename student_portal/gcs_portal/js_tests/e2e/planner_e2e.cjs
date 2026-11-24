// FDE-GCS 航線規劃端到端測試（開發用）：Chromium 以平板解析度＋觸控模擬操作 /gcs/plan/
// 流程：起飛 → 點地圖新增 3 個航點 → 返航 → 拖曳航點 → 匯出 .plan／.waypoints／JSON → 再匯入 → 錯誤檔匯入 → 紅區／黃區 → 本機預演與回放檔
// 民航局空域查詢在測試中以「模擬回應」取代（page.route），只驗證判定邏輯；真實空域查詢需人工在網路上確認。
// 用法：node planner_e2e.cjs <base_url> <sessionid> <截圖資料夾> <匯出檔資料夾>
const fs = require('fs'); const path = require('path');
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const [baseUrl, sessionId, shotDir, exportDir] = process.argv.slice(2);

let zone = '';   // 模擬民航局回應：'' 綠區、'紅區'、'黃區'
async function mockCaa(page) {
  await page.route('https://dronegis.caa.gov.tw/**', route => {
    const cb = new URL(route.request().url()).searchParams.get('callback');
    const isUav = route.request().url().includes('UAV_fs');
    const feats = zone && isUav ? [{ attributes: { '空域名稱': '測試空域', '限制區': zone } }] : [];
    route.fulfill({ contentType: 'application/javascript', body: `${cb}(${JSON.stringify({ features: feats })})` });
  });
}

(async () => {
  const browser = await chromium.launch();
  const results = []; let fail = 0;
  const check = (n, ok, d = '') => { results.push({ n, ok }); if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '　' + d : ''}`); };
  const host = new URL(baseUrl).hostname;

  // ---------- 主流程：C10 橫屏 1920×1200＋觸控 ----------
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1200 }, hasTouch: true, acceptDownloads: true });
  await ctx.addCookies([{ name: 'sessionid', value: sessionId, domain: host, path: '/' }]);
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  await mockCaa(page);
  await page.goto(`${baseUrl}/gcs/plan/`);
  await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.waitForSelector('#plMap');
  check('規劃頁載入（教師）', (await page.textContent('#plRole')) === '教師');

  await page.click('[data-add="takeoff"]');
  await page.click('[data-add="waypoint"]');
  const box = await page.locator('#plMap').boundingBox();
  for (const [dx, dy] of [[120, -60], [220, 40], [60, 140]]) await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
  await page.click('[data-add="waypoint"]');   // 結束新增
  await page.click('[data-add="rtl"]');
  const kinds = await page.evaluate(() => window.__fdePlanner.mission.items.map(i => i.kind));
  check('新增起飛＋3 航點＋返航', kinds.join(',') === 'takeoff,waypoint,waypoint,waypoint,rtl', kinds.join(','));
  check('地圖上有 3 個航點標記', await page.locator('.pl-wp').count() === 3);

  // 拖曳第 1 個航點
  const before = await page.evaluate(() => ({ ...window.__fdePlanner.mission.items[1] }));
  const wp = await page.locator('.pl-wp').first().boundingBox();
  await page.mouse.move(wp.x + wp.width / 2, wp.y + wp.height / 2); await page.mouse.down();
  await page.mouse.move(wp.x + 80, wp.y + 60, { steps: 8 }); await page.mouse.up();
  const after = await page.evaluate(() => ({ ...window.__fdePlanner.mission.items[1] }));
  check('拖曳航點會改變位置', before.lat !== after.lat || before.lon !== after.lon);

  check('統計有航程與時間', /m/.test(await page.textContent('#plStats')) && /分/.test(await page.textContent('#plStats')));
  await page.screenshot({ path: path.join(shotDir, 'planner_C10_1920x1200.png') });

  // 匯出（綠區）
  zone = '';
  const grab = async (sel, n) => { const dls = []; const h = d => dls.push(d); page.on('download', h); await page.click(sel);
    // 匯出前若跳出「匯出提醒」（例如 Home 海拔未核實），按下確認鈕再等待下載
    for (let i = 0; i < 60 && dls.length < n; i++) { if (await page.locator('#plDialog[open] button:not(.ghost)').count()) await page.click('#plDialog[open] button:not(.ghost)'); await page.waitForTimeout(200); } page.off('download', h); return dls; };
  let dls = await grab('[data-export="plan"]', 1);
  const planPath = path.join(exportDir, 'FDE-GCS_範例任務.plan'); if (dls[0]) await dls[0].saveAs(planPath);
  check('匯出 .plan', dls.length === 1 && JSON.parse(fs.readFileSync(planPath, 'utf8')).fileType === 'Plan');
  dls = await grab('[data-export="waypoints"]', 2);
  const wpPath = path.join(exportDir, 'FDE-GCS_範例任務.waypoints');
  for (const d of dls) await d.saveAs(path.join(exportDir, d.suggestedFilename().endsWith('.json') ? 'FDE-GCS_範例任務.waypoints.json' : 'FDE-GCS_範例任務.waypoints'));
  check('匯出 .waypoints＋說明檔', dls.length === 2 && fs.readFileSync(wpPath, 'utf8').startsWith('QGC WPL 110'));
  dls = await grab('[data-export="json"]', 1);
  check('匯出 JSON 備份', dls.length === 1);

  // 紅區：禁止匯出
  zone = '紅區';
  await page.click('[data-export="plan"]'); await page.waitForSelector('#plDialog[open]');
  check('紅區禁止匯出', /不能匯出/.test(await page.textContent('#plDialog')) && /紅區/.test(await page.textContent('#plDialog')));
  await page.screenshot({ path: path.join(shotDir, 'planner_red_zone.png') });
  await page.click('#plDialog button');
  // 黃區：要再確認
  zone = '黃區';
  await page.click('[data-export="plan"]'); await page.waitForSelector('#plDialog[open]');
  check('黃區要求二次確認', /黃區/.test(await page.textContent('#plDialog')) && /我已確認/.test(await page.textContent('#plDialog')));
  await page.click('#plDialog button.ghost');
  zone = '';

  // 匯入剛匯出的 .waypoints
  await page.click('#plNew').catch(() => {});
  page.once('dialog', d => d.accept());
  await page.setInputFiles('#plImportFile', wpPath); await page.waitForTimeout(400);
  if (await page.locator('#plDialog[open]').count()) await page.click('#plDialog button');
  const n2 = await page.evaluate(() => window.__fdePlanner.mission.items.length);
  check('匯入 .waypoints 還原 5 項', n2 === 5, String(n2));
  // 匯入錯誤檔
  const bad = path.join(exportDir, '_bad.waypoints'); fs.writeFileSync(bad, 'QGC WPL 110\n0\t1\t0\t16\t0\t0\t0\t0\t24\t120\t0\t1\n1\t0\t3\t16\t0\t0\t0\t0\t24\tX\t20\t1\n');
  await page.setInputFiles('#plImportFile', bad); await page.waitForSelector('#plDialog[open]');
  check('錯誤檔顯示行號與欄位', /第 3 行/.test(await page.textContent('#plDialog')) && /第 10 欄/.test(await page.textContent('#plDialog')));
  check('錯誤匯入不改動原任務', (await page.evaluate(() => window.__fdePlanner.mission.items.length)) === 5);
  await page.click('#plDialog button'); fs.unlinkSync(bad);

  // 雲端任務（P4）：存到雲端 → 列表出現 → 改名再存（同一筆更新）→ 新任務 → 從雲端開啟還原 → 刪除
  // 先前留下的一次性 dialog 監聽會和這裡衝突：統一改成一個「確認對話框一律接受」的監聽
  page.removeAllListeners('dialog'); page.on('dialog', d => d.accept().catch(() => {}));
  const cloudCount = () => page.locator('#plCloudList [data-cloud="open"]').count();
  const before0 = await cloudCount();
  await page.fill('#plTitle', 'E2E雲端任務'); await page.dispatchEvent('#plTitle', 'change');
  await page.click('#plCloudSave'); await page.waitForFunction(n => document.querySelectorAll('#plCloudList [data-cloud="open"]').length > n, before0);
  check('存到雲端後列表多一筆', (await cloudCount()) === before0 + 1);
  await page.click('#plCloudSave'); await page.waitForTimeout(600);
  check('再存一次是更新同一筆（不重複）', (await cloudCount()) === before0 + 1);
  await page.click('#plNew'); await page.waitForTimeout(400);
  check('新任務已清空', (await page.evaluate(() => window.__fdePlanner.mission.items.length)) === 0);
  await page.locator('#plCloudList li', { hasText: 'E2E雲端任務' }).locator('[data-cloud="open"]').first().click(); await page.waitForTimeout(600);
  check('從雲端開啟還原 5 項', (await page.evaluate(() => window.__fdePlanner.mission.items.length)) === 5);
  await page.locator('#plCloudList li', { hasText: 'E2E雲端任務' }).locator('[data-cloud="delete"]').first().click(); await page.waitForTimeout(600);
  check('刪除雲端任務', (await cloudCount()) === before0);

  // 本機預演＋回放檔
  await page.selectOption('#plPreviewSpeed', '8');
  await page.click('#plPreview');
  await page.waitForFunction(() => !document.querySelector('#plReplay').disabled, null, { timeout: 120000 }).catch(() => {});
  check('本機預演完成', !(await page.locator('#plReplay').isDisabled()));
  dls = await grab('#plReplay', 1);
  if (dls[0]) await dls[0].saveAs(path.join(exportDir, 'FDE-GCS_範例任務.replay.json'));
  const rep = dls[0] ? JSON.parse(fs.readFileSync(path.join(exportDir, 'FDE-GCS_範例任務.replay.json'), 'utf8')) : {};
  check('回放檔有軌跡、高度、電量', rep.format === 'fde-gcs-replay' && rep.samples.length > 5 && 'batteryPct' in rep.samples[0]);
  check('網頁沒有真機控制', await page.locator('text=Web Serial').count() === 0 && !(await page.evaluate(() => 'gcsConnect' in window)));
  check('主流程無 JavaScript 錯誤', errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();

  // ---------- 版面：其他解析度 ----------
  for (const [name, vp, touch] of [['1280x800', { width: 1280, height: 800 }, true], ['直屏_800x1280', { width: 800, height: 1280 }, true], ['手機_390x844', { width: 390, height: 844 }, true], ['電腦_1440x900', { width: 1440, height: 900 }, false]]) {
    const c = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch && vp.width < 900 });
    await c.addCookies([{ name: 'sessionid', value: sessionId, domain: host, path: '/' }]);
    const p = await c.newPage(); await mockCaa(p);
    await p.goto(`${baseUrl}/gcs/plan/`); await p.waitForSelector('#plMap');
    check(`${name}：無水平捲動`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
    const small = await p.evaluate(() => [...document.querySelectorAll('.pl-btn,.pl-icon,.pl-row,.pl-tabs a')].filter(b => { const r = b.getBoundingClientRect(); return r.width && (r.height < 48 || r.width < 48); }).length);
    check(`${name}：觸控區 ≥48px`, small === 0, `過小 ${small}`);
    await p.screenshot({ path: path.join(shotDir, `planner_${name}.png`) });
    await c.close();
  }
  await browser.close();
  console.log(`\n結果：${results.length - fail}／${results.length} 通過`);
  process.exit(fail ? 1 : 0);
})();
