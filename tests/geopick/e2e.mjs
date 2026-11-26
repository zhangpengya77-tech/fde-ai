// FDE-GeoPick 網頁版端到端測試：node tests/geopick/e2e.mjs
// 以本機靜態伺服器（埠 8275）開 /live/geopick/，用真實 Avata 360 LRF＋SRT 走完整流程（桌機＋手機尺寸）
// 需要：Playwright（沿用 live-camera 的安裝）、本機 Google Chrome（播放 H.264）、E 槽真實素材
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.BL_PLAYWRIGHT || "D:/FDE-AI-UAS-v2.0-live-camera/node_modules/playwright");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LRF = "E:/1151121AI體驗/亞太飛行空拍素材2026 11/DJI_20261107122638_0022_D.LRF";
const SRT = "E:/1151121AI體驗/亞太飛行空拍素材2026 11/DJI_20261107122638_0022_D.SRT";
const OUT = path.join(root, "tests/geopick/_out");
fs.mkdirSync(OUT, { recursive: true });

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(8275);

let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? "✅" : "❌"} ${m}`); };

const browser = await chromium.launch({ channel: "chrome" });
for (const [label, vp] of [["桌機", { width: 1440, height: 900 }], ["手機", { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp, acceptDownloads: true, isMobile: label === "手機", hasTouch: label === "手機" });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto("http://127.0.0.1:8275/live/geopick/");
  ok(await page.isVisible("#pickBtn"), `${label}：頁面載入、人工點選按鈕可見`);

  // 還沒載入就點畫面 → 要有提示
  await page.click("#stage");
  ok((await page.textContent("#status")).includes("請先選擇"), `${label}：未載入時點畫面有提示`);

  // 使用者實際遇到的情況：先只選影片 → 紅字提示補選 → 用「補選 SRT」補上（影片不重選）
  await page.setInputFiles("#fileInput", [LRF]);
  await page.waitForFunction(() => /已載入|❌/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
  ok((await page.textContent("#warn")).includes("選 SRT 飛行紀錄"), `${label}：只選影片時提示選 SRT`);
  await page.evaluate(() => { document.getElementById("status").textContent = ""; });
  await page.setInputFiles("#srtInput", [SRT]);
  // 影片先就緒，SRT（上萬筆）稍後才解析完；等狀態列出現「已載入」或錯誤
  await page.waitForFunction(() => /已載入|❌/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
  const stTxt = await page.textContent("#status");
  ok(stTxt.includes("已載入") && stTxt.includes(".SRT"), `${label}：載入 LRF＋SRT（${stTxt.trim()}）`);

  await page.evaluate(() => { const v = document.getElementById("video"); v.currentTime = 34.968; });
  await page.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 34.968) < 0.05 && !document.getElementById("video").seeking);
  await page.click("#stage");
  ok((await page.textContent("#status")).includes("人工點選"), `${label}：未開點選模式時有提示`);
  await page.click("#pickBtn");
  ok((await page.getAttribute("#pickBtn", "aria-pressed")) === "true", `${label}：人工點選開啟`);
  const box = await page.locator("#stage").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const coord = await page.textContent("#oCoord");
  ok(coord.trim() === "24.6819460, 120.9696810", `${label}：座標與 SRT 原文一致（${coord.trim()}）`);
  const warn = await page.textContent("#warn");
  ok(warn.includes("鏡頭沒有朝正下方") && warn.includes("GPS 精度不明"), `${label}：紅字警告（斜拍、GPS 精度）`);

  // 匯出：確認框未填姓名不可按確認
  await page.click("#exportBtn");
  await page.waitForSelector("#confirm[open]");
  ok(await page.isDisabled("#cOk"), `${label}：確認框未填姓名與勾選時不可確認`);
  await page.fill("#cOp", "甲（測試）");
  await page.fill("#cRv", "乙（測試）");
  await page.check("#cChk");
  const downloads = [];
  page.on("download", (d) => downloads.push(d));
  await page.click("#cOk");
  await page.waitForTimeout(2500);
  const names = downloads.map((d) => d.suggestedFilename());
  ok(["plan", "json", "csv", "jpg"].every((e) => names.some((n) => n.endsWith(e))), `${label}：匯出 4 個檔（${names.join("、")}）`);
  const planDl = downloads.find((d) => d.suggestedFilename().endsWith(".plan"));
  if (planDl) {
    const p = path.join(OUT, `${label}.plan`);
    await planDl.saveAs(p);
    const plan = JSON.parse(fs.readFileSync(p, "utf8"));
    const it = plan.mission.items[0];
    ok(plan.mission.firmwareType === 3 && it.params[4] === 24.681946 && it.params[5] === 120.969681 && it.params[0] === 30,
      `${label}：.plan 內容正確（ArduPilot、座標、懸停 30 s）`);
  }
  await page.screenshot({ path: path.join(OUT, `${label}.png`), fullPage: label === "手機" });
  ok(errs.length === 0, `${label}：沒有頁面錯誤${errs.length ? "：" + errs.join(" | ") : ""}`);
  await ctx.close();
}

// 使用者實際遇到的情況二：先只選 SRT（沒有影片）→ 再只選影片 → SRT 要保留、座標可算
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:8275/live/geopick/");
  await page.setInputFiles("#srtInput", [SRT]);
  await page.waitForFunction(() => /已載入 SRT|❌/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
  ok((await page.textContent("#status")).includes("接著請按"), "先選 SRT：提示接著選影片");
  await page.setInputFiles("#fileInput", [LRF]);
  await page.waitForFunction(() => /已載入：.*SRT/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
  await page.evaluate(() => { document.getElementById("video").currentTime = 34.968; });
  await page.waitForFunction(() => !document.getElementById("video").seeking && Math.abs(document.getElementById("video").currentTime - 34.968) < 0.05);
  await page.click("#pickBtn");
  const b = await page.locator("#stage").boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  ok((await page.textContent("#oCoord")).trim() === "24.6819460, 120.9696810", "先 SRT 後影片：SRT 保留、座標正確");
  await ctx.close();
}

// 使用者實際遇到的情況三（iPhone）：選照片後照片要真的顯示在畫面框內，且「尚未載入」文字要消失
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:8275/live/geopick/");
  const JPG = "D:/FDE-GeoPick/tests/samples/DJI_20261121104033_0007_D.JPG";
  await page.setInputFiles("#fileInput", [JPG]);
  await page.waitForFunction(() => /已載入|❌/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
  const vis = await page.evaluate(() => {
    const s = document.getElementById("stage").getBoundingClientRect();
    const p = document.getElementById("photo").getBoundingClientRect();
    const e = getComputedStyle(document.getElementById("empty")).display;
    const v = getComputedStyle(document.getElementById("video")).display;
    return { inside: p.height > 50 && p.top >= s.top - 1 && p.bottom <= s.bottom + 1, empty: e, video: v };
  });
  ok(vis.inside && vis.empty === "none" && vis.video === "none", `手機照片：照片顯示在畫面框內、提示文字與空影片已隱藏（${JSON.stringify(vis)}）`);
  await page.click("#pickBtn");
  const b = await page.locator("#stage").boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  ok((await page.textContent("#oCoord")).startsWith("24.68193"), `手機照片：點選取得照片座標（${(await page.textContent("#oCoord")).trim()}）`);
  await ctx.close();
}

// 📱 手機現場回報（模擬手機定位＋假相機）
{
  const pb = await chromium.launch({ channel: "chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const ctx = await pb.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true,
    geolocation: { latitude: 24.682, longitude: 120.97, accuracy: 6 }, permissions: ["geolocation", "camera"] });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto("http://127.0.0.1:8275/live/geopick/");

  // A. 回報目前位置
  await page.click("#reportBtn");
  await page.waitForFunction(() => /已取得手機位置|❌/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
  ok((await page.textContent("#oCoord")).trim() === "24.6820000, 120.9700000", `手機回報：取得目前位置（${(await page.textContent("#oCoord")).trim()}）`);
  ok((await page.textContent("#oSrc")).includes("±6 m"), "手機回報：顯示精度 ±6 m");
  await page.click("#exportBtn");
  await page.waitForSelector("#confirm[open]");
  await page.fill("#cOp", "地面人員甲");
  await page.check("#cChk");
  const dls = [];
  page.on("download", (d) => dls.push(d));
  await page.click("#cOk");
  await page.waitForTimeout(2000);
  const planDl = dls.find((d) => d.suggestedFilename().endsWith(".plan"));
  let planOk = false;
  if (planDl) { const p = path.join(OUT, "手機回報.plan"); await planDl.saveAs(p); const pl = JSON.parse(fs.readFileSync(p, "utf8")); planOk = pl.mission.items[0].params[4] === 24.682 && pl.mission.items[0].params[5] === 120.97; }
  ok(planOk && dls.length === 4, `手機回報：無影像也能確認並匯出 .plan（${dls.length} 個檔）`);

  // B. 錄影＋GPS 軌跡：錄影中移動位置（模擬走到目標旁）
  await page.click("#recBtn");
  await page.waitForFunction(() => /錄影中/.test(document.getElementById("status").textContent), null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  await ctx.setGeolocation({ latitude: 24.6825, longitude: 120.9705, accuracy: 25 });
  await page.waitForTimeout(2000);
  await page.click("#recBtn");
  await page.waitForFunction(() => /錄影完成|❌/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
  const recSt = await page.textContent("#status");
  ok(recSt.includes("錄影完成"), `錄影＋GPS：完成（${recSt.trim()}）`);
  ok(await page.isVisible("#dlRecBtn"), "錄影＋GPS：出現下載錄影與軌跡按鈕");
  // 跳到影片尾端點選 → 應取得移動後的位置，並因 ±25 m 出現精度差警告
  await page.evaluate(() => { const v = document.getElementById("video"); v.currentTime = Math.max(0, (isFinite(v.duration) ? v.duration : 3) - 0.2); });
  await page.waitForTimeout(800);
  await page.click("#pickBtn");
  const b = await page.locator("#stage").boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const c2 = (await page.textContent("#oCoord")).trim();
  const w2 = await page.textContent("#warn");
  ok(c2 === "24.6825000, 120.9705000" && w2.includes("拿手機的人") && w2.includes("精度差"), `錄影＋GPS：點選取得當時手機位置與警告（${c2}）`);
  const dls2 = [];
  page.on("download", (d) => dls2.push(d));
  await page.click("#dlRecBtn");
  await page.waitForTimeout(2000);
  const srtDl = dls2.find((d) => /\.SRT$/i.test(d.suggestedFilename()));
  let srtOk = false;
  if (srtDl) {
    const p = path.join(OUT, "手機軌跡.SRT");
    await srtDl.saveAs(p);
    const C2 = require("../../live/geopick/geopick-core.js");
    const t = C2.parseSrt(fs.readFileSync(p, "utf8"), "手機軌跡");      // 產生的 SRT 要能被同一個解析器（也是桌面版格式）讀回
    srtOk = t.fixes.length >= 2 && t.fixes.some((r) => r.lat === 24.6825);
  }
  ok(srtOk && dls2.length === 2, `錄影＋GPS：下載影片＋SRT，SRT 可被解析器讀回（${dls2.map((d) => d.suggestedFilename()).join("、")}）`);
  await page.screenshot({ path: path.join(OUT, "手機回報.png") });
  ok(errs.length === 0, `手機回報：沒有頁面錯誤${errs.length ? "：" + errs.join(" | ") : ""}`);
  await pb.close();
}

// 首頁入口：桌機按鈕列與手機「功能」選單都要有「救援座標」，且排在空域查詢後面
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const links = [...html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => m[2]);
const i1 = links.indexOf("空域查詢"), i2 = links.indexOf("救援座標");
ok(i2 === i1 + 1 && links.lastIndexOf("救援座標") === links.lastIndexOf("空域查詢") + 1, "首頁：桌機與手機入口都在空域查詢下方");
await page.close();

await browser.close();
server.close();
console.log(`\n通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
