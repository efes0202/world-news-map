// End-to-end smoke test with Playwright. Usage:
//   PLAYWRIGHT=/workspace/ww2-test/node_modules/playwright-core node tests/e2e.mjs        (live GDELT)
//   MOCK=1 ...                                                                           (GDELT answers faked locally)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || '/workspace/ww2-test/node_modules/playwright-core');
const SHOTS = process.env.SHOTS || '/workspace/world-news-map-shots';
const MOCK = !!process.env.MOCK;
const TAG = MOCK ? 'mock' : 'live';
fs.mkdirSync(SHOTS, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(0);
const base = 'http://127.0.0.1:' + server.address().port + '/';

const results = []; const problems = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond, extra }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' - ' + extra : '')); };

function mockHandler(route) {
  const u = new URL(route.request().url()); const q = u.searchParams.get('query') || ''; const mode = u.searchParams.get('mode');
  const now = new Date(); const fmt = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const mk = (i, domain, lang, ctry, title) => ({ url: 'https://' + domain + '/a/' + i, url_mobile: '', title, seendate: fmt(new Date(now - i * 600000)), socialimage: '', domain, language: lang, sourcecountry: ctry });
  const body = { 'Access-Control-Allow-Origin': '*' };
  if (mode === 'timelinetone') return route.fulfill({ status: 200, headers: { ...body, 'content-type': 'application/json' }, body: JSON.stringify({ timeline: [{ series: 'Average Tone', data: [{ date: 'x', value: -3.4 }, { date: 'y', value: -2.6 }] }] }) });
  const doms = [['nytimes.com', 'English', 'United States'], ['foxnews.com', 'English', 'United States'], ['bbc.com', 'English', 'United Kingdom'], ['rt.com', 'English', 'Russia'], ['lemonde.fr', 'French', 'France'], ['demorgen.be', 'Dutch', 'Belgium'], ['vrt.be', 'Dutch', 'Belgium'], ['unknownblog.xyz', 'English', 'Canada'], ['dailymail.co.uk', 'English', 'United Kingdom'], ['haaretz.com', 'English', 'Israel']];
  const topic = /ukraine|tariff/i.test(q);
  const arts = []; for (let i = 0; i < 40; i++) { const [d, l, c] = doms[i % doms.length]; arts.push(mk(i, d, l, c, (topic ? 'Ukraine ceasefire talks ' + (i % 3 ? 'stall' : 'advance') + ' as sanctions debate grows ' : 'Local council approves budget plan ') + i)); }
  route.fulfill({ status: 200, headers: { ...body, 'content-type': 'application/json' }, body: JSON.stringify({ articles: arts }) });
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function newPage(viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, ...extra });
  const page = await ctx.newPage();
  page.on('console', m => { if (['error'].includes(m.type())) problems.push('console.' + m.type() + ': ' + m.text()); });
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  if (MOCK) await page.route('**/api.gdeltproject.org/**', mockHandler);
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, TAG + '-' + name + '.png') });
async function waitNews(page, timeout = 150000) {
  await page.waitForFunction(() => document.querySelectorAll('.article').length > 0 || document.querySelector('.banner.err') || document.querySelector('.banner.warn'), null, { timeout });
}
async function pickCountry(page, name) {
  await page.fill('#finder', name); await page.dispatchEvent('#finder', 'change');
  await page.waitForSelector('#panel.open');
}

try {
  /* ---------- desktop ---------- */
  const d = await newPage({ width: 1440, height: 900 });
  await d.goto(base, { waitUntil: 'load' });
  await d.waitForFunction(() => window.__wnm && window.__wnm.ready);
  ok('map renders >100 countries', (await d.locator('path.country').count()) > 100);
  await shot(d, 'desktop-01-map');
  for (const [name, ...rest] of [['Belgium'], ['United States of America'], ['Ukraine']]) {
    await pickCountry(d, name);
    await waitNews(d);
    const n = await d.locator('.article').count();
    const warn = await d.locator('#panel-body .banner').allTextContents();
    ok('country ' + name + ' shows articles', n > 0, n + ' articles' + (warn.length ? ' | banner: ' + warn[0].slice(0, 120) : ''));
    await d.waitForTimeout(900);
    await shot(d, 'desktop-02-' + name.split(' ')[0].toLowerCase());
  }
  // compare
  await d.click('#nav-compare');
  await d.fill('#cmp-input', 'Ukraine');
  await d.click('.cmp-form button[type=submit]');
  await d.waitForFunction(() => document.querySelector('#cmp-out .stats') || document.querySelector('#cmp-out .banner.err'), null, { timeout: 180000 });
  const err = await d.locator('#cmp-out .banner.err').count();
  ok('compare returns coverage', err === 0, err ? await d.locator('#cmp-out .banner.err').first().innerText() : await d.locator('#cmp-out .stats').innerText().then(t => t.replace(/\n/g, ' ')));
  if (!err) {
    ok('coverage bar rendered', (await d.locator('#cmp-out .bar i').count()) > 0);
    ok('blindspot card rendered', (await d.locator('#cmp-out .card:has-text("lindspot")').count()) > 0);
    ok('AI not-connected state shown without key', (await d.locator('text=AI summary: not connected').count()) === 1);
    ok('extractive keywords shown', (await d.locator('text=Keywords (automatic count, not AI)').count()) > 0);
    // let the progressive extras finish (live can be slow) up to a limit, then screenshot
    await d.waitForFunction(() => !document.querySelector('#cmp-out .progress'), null, { timeout: MOCK ? 60000 : 120000 }).catch(() => {});
    await d.waitForTimeout(500);
    await shot(d, 'desktop-03-compare');
    await d.locator('#panel-body').evaluate(el => (el.scrollTop = 600));
    await shot(d, 'desktop-04-compare-groups');
    await d.click('.seg button:nth-child(2)');
    await shot(d, 'desktop-05-compare-by-country');
  }
  // AI code path against a MOCKED OpenAI-compatible endpoint (no real key exists yet)
  if (!err) {
    let auth = null;
    await d.route('https://llm.example.test/v1/chat/completions', r => { auth = r.request().headers()['authorization']; r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { content: '- MOCK summary bullet one\n- MOCK summary bullet two' } }] }) }); });
    await d.evaluate(() => localStorage.setItem('wnm:ai:v1', JSON.stringify({ baseUrl: 'https://llm.example.test/v1', model: 'test', key: 'sk-test-key' })));
    await d.locator('#panel-body').evaluate(el => (el.scrollTop = 0));
    await d.click('.seg button:nth-child(2)'); await d.click('.seg button:nth-child(1)');
    await d.waitForSelector('button:has-text("Generate AI summaries")');
    await d.click('button:has-text("Generate AI summaries")');
    await d.waitForSelector('.persp.ai li', { timeout: 30000 });
    ok('AI path: summaries rendered from OpenAI-compatible endpoint (mocked)', (await d.locator('.persp.ai li').count()) >= 2 && auth === 'Bearer sk-test-key');
    await shot(d, 'desktop-05b-ai-summaries-mocked');
    await d.evaluate(() => localStorage.removeItem('wnm:ai:v1'));
  }
  // settings dialog
  await d.click('#btn-ai');
  await d.waitForSelector('#dlg-ai[open]');
  await shot(d, 'desktop-06-ai-settings');
  await d.fill('#ai-key', 'sk-test-123'); await d.click('#ai-save');
  ok('key stored in localStorage only', await d.evaluate(() => JSON.parse(localStorage.getItem('wnm:ai:v1')).key === 'sk-test-123'));
  await d.click('#btn-ai'); await d.click('#ai-remove');
  ok('key removable', await d.evaluate(() => !localStorage.getItem('wnm:ai:v1')));
  await d.context().close();

  /* ---------- phone ---------- */
  const m = await newPage({ width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await m.goto(base, { waitUntil: 'load' });
  await m.waitForFunction(() => window.__wnm && window.__wnm.ready);
  await shot(m, 'phone-01-map');
  const noHScroll = await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  ok('phone: no horizontal scroll', noHScroll);
  await pickCountry(m, 'Belgium');
  await waitNews(m);
  await m.waitForTimeout(900);
  const box = await m.locator('#panel').boundingBox();
  ok('phone: panel is a bottom sheet', box && box.y > 200 && Math.round(box.width) === 390, JSON.stringify(box));
  await shot(m, 'phone-02-belgium-sheet');
  await m.click('#sheet-handle'); await m.waitForTimeout(400);
  await shot(m, 'phone-03-belgium-expanded');
  await m.click('#nav-compare');
  await m.fill('#cmp-input', 'Ukraine'); await m.click('.cmp-form button[type=submit]');
  await m.waitForFunction(() => document.querySelector('#cmp-out .stats') || document.querySelector('#cmp-out .banner.err'), null, { timeout: 180000 });
  await m.waitForFunction(() => !document.querySelector('#cmp-out .progress'), null, { timeout: MOCK ? 60000 : 120000 }).catch(() => {});
  await shot(m, 'phone-04-compare');
  await m.locator('#panel-body').evaluate(el => (el.scrollTop = 700));
  await shot(m, 'phone-05-compare-groups');
  await m.context().close();
} catch (e) {
  ok('test run completed without exception', false, e.message);
} finally {
  await browser.close(); server.close();
}
const realProblems = problems.filter(p => !/fonts\.g|favicon/.test(p));
ok('no console/page errors', realProblems.length === 0, realProblems.slice(0, 5).join(' || '));
console.log('\n' + results.filter(r => r.pass).length + '/' + results.length + ' checks passed');
process.exit(results.every(r => r.pass) ? 0 : 1);
