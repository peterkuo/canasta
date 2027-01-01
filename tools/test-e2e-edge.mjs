// Gate 6: Real Headless Chrome CDP Dual-Viewport, Button Liveness, P2P Dual-Tab & Offline E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = CHROME_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Chrome binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new globalThis.WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails?.text || 'exception');
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(msg.params.args?.map(a => a.value || a.description).join(' ') || 'console.error');
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'canasta-edge-'));
const debugPort = 9522 + Math.floor(Math.random() * 350);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

const openClients = [];

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch {}
  openClients.push(c);
  await wait(350);
  return c;
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);

  // 1. Desktop 1280x800 check + Button Liveness + QR + Eval + Puzzle + Corrupted Storage resilience
  const desk = await openTab(url);
  await desk.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(450);

  const deskOverflow = await desk.eval('document.documentElement.scrollWidth - window.innerWidth');
  assert.ok(deskOverflow <= 1, `Desktop overflow: ${deskOverflow}px`);
  const handCount = await desk.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.ok(handCount >= 11, `Expected >=11 dealt cards, got ${handCount}`);

  // Layout Spec 1: Desktop >= 960px full-height left felt table + topbar tucked inside right sidebar + scaled cards
  const layoutDesk = await desk.eval(`(() => {
    const t = document.querySelector('.pane-table').getBoundingClientRect();
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const c = document.querySelector('#playerHand .card-btn').getBoundingClientRect();
    const d = document.getElementById('discardTopBox').getBoundingClientRect();
    return { tTop: t.top, tRight: t.right, tH: t.height, tbTop: tb.top, tbLeft: tb.left, cardW: c.width, discW: d.width };
  })()`);
  assert.ok(layoutDesk.tTop <= 24, `Left table should align near top: ${layoutDesk.tTop}`);
  assert.ok(Math.abs(layoutDesk.tTop - layoutDesk.tbTop) <= 8, `Table top (${layoutDesk.tTop}) should align with right topbar (${layoutDesk.tbTop})`);
  assert.ok(layoutDesk.tbLeft >= layoutDesk.tRight - 2, `Topbar must sit inside right sidebar: tbLeft=${layoutDesk.tbLeft}, tRight=${layoutDesk.tRight}`);
  assert.ok(layoutDesk.tH >= 720, `Left table should fill desktop height: ${layoutDesk.tH}`);
  assert.ok(layoutDesk.cardW >= 68, `Desktop hand cards should scale up: ${layoutDesk.cardW}`);
  assert.ok(layoutDesk.discW >= 68, `Desktop discard card should scale up: ${layoutDesk.discW}`);

  // Layout Spec 2: Compass seat + (You) label consistent across table, scoreboard & team badge (en + zh-TW)
  await desk.eval('(() => { const s = document.getElementById("language"); s.value = "en"; s.dispatchEvent(new Event("change")); })()');
  await wait(160);
  const enLabels = await desk.eval(`({
    self: document.getElementById('seatSelf').textContent,
    badge: document.getElementById('teamBadgeNS').textContent,
    score: document.getElementById('scoreboardGrid').textContent
  })`);
  assert.match(enLabels.self, /South\s*\(You\)/, `Self seat missing compass+(You) in en: ${enLabels.self}`);
  assert.match(enLabels.badge, /NS\s*\(You\)/, `Team badge missing (You) in en: ${enLabels.badge}`);
  assert.match(enLabels.score, /NS\s*\(You\)/, `Scoreboard missing (You) in en: ${enLabels.score}`);

  // Layout Spec 3: Pointer hit-test across overlapping hand cards (no empty slot / SVG intercept)
  const hitOk = await desk.eval(`(() => {
    const cards = [...document.querySelectorAll('#playerHand .card-btn')];
    if (cards.length < 2) return { ok: false, reason: 'too_few_cards' };
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      const x = i === cards.length - 1 ? r.left + r.width / 2 : r.left + 8;
      const y = r.top + r.height * 0.72;
      const el = document.elementFromPoint(x, y);
      if (el !== cards[i] && !cards[i].contains(el)) {
        return { ok: false, index: i, tag: el?.tagName, cls: el?.className };
      }
      if (el !== cards[i]) {
        return { ok: false, index: i, reason: 'child_intercepted', tag: el?.tagName, cls: el?.className };
      }
    }
    return { ok: true, count: cards.length };
  })()`);
  assert.equal(hitOk.ok, true, `Hand card hit-test failed: ${JSON.stringify(hitOk)}`);

  // Draw stock if it's human turn or wait up to 2s for AI
  for (let i = 0; i < 12; i++) {
    const canDraw = await desk.eval('!document.getElementById("drawStockBtn").disabled');
    if (canDraw) break;
    await desk.eval('document.querySelector(".table-felt")?.click()');
    await wait(250);
  }
  await desk.eval('document.getElementById("drawStockBtn").click()');
  await wait(250);
  const afterDraw = await desk.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.ok(afterDraw >= handCount, 'Drawing stock kept/increased hand size');
  const drawnHighlight = await desk.eval('document.querySelectorAll("#playerHand .card-btn.just-drawn").length');
  assert.ok(drawnHighlight >= 1, 'Newly drawn card must be highlighted with .just-drawn');
  const drawBtnHiddenInMeld = await desk.eval('document.getElementById("drawStockBtn").hidden');
  assert.equal(drawBtnHiddenInMeld, true, 'drawStockBtn must be hidden during meld phase');

  // Toggle Eval & check auto-switch to Eval side tab + Layout Spec 4: #evalStatusTag is a real <button>
  await desk.eval('document.getElementById("evalToggleBtn").click()');
  await wait(200);
  const sideTab = await desk.eval('document.getElementById("paneSide").dataset.sideTab');
  assert.equal(sideTab, 'eval');
  const evalHtml = await desk.eval('document.getElementById("evalBody").textContent.length');
  assert.ok(evalHtml > 20, 'Eval panel rendered content');
  const pillTag = await desk.eval('document.getElementById("evalStatusTag").tagName');
  assert.equal(pillTag, 'BUTTON', '#evalStatusTag must be a real <button>, not a <span>');
  const pillOnBefore = await desk.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")');
  assert.equal(pillOnBefore, 'true');
  await desk.eval('document.getElementById("evalStatusTag").click()');
  await wait(120);
  const pillOffAfter = await desk.eval('({ pressed: document.getElementById("evalStatusTag").getAttribute("aria-pressed"), text: document.getElementById("evalStatusTag").textContent })');
  assert.equal(pillOffAfter.pressed, 'false', '#evalStatusTag click must toggle eval off');
  assert.equal(pillOffAfter.text, 'Off', '#evalStatusTag text must update to Off');
  await desk.eval('document.getElementById("evalStatusTag").click()');
  await wait(120);
  const pillOnAgain = await desk.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")');
  assert.equal(pillOnAgain, 'true', '#evalStatusTag click must toggle eval back on');

  // Share dialog QR <svg> actual render check
  await desk.eval('document.getElementById("shareBtn").click()');
  await wait(200);
  const qrSize = await desk.eval('(() => { const s = document.querySelector("#shareQrBox svg"); if (!s) return null; const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
  assert.ok(qrSize && qrSize.w >= 120 && qrSize.h >= 120, `QR SVG invalid: ${JSON.stringify(qrSize)}`);
  await desk.eval('document.getElementById("shareDialog").close()');

  // Load Puzzle 10, complete go-out legitimately & verify #resultCloseBtn (×) closes overlay
  await desk.eval('document.getElementById("puzzleBtn").click()');
  await wait(150);
  await desk.eval('document.querySelectorAll("#puzzleList .puzzle-item button")[18].click()'); // item 10 Play button (2 btns per item: 0,2,...,18)
  await wait(200);
  const pzHidden = await desk.eval('document.getElementById("puzzleBanner").hidden');
  assert.equal(pzHidden, false, 'Puzzle banner must show');
  await desk.eval('(() => { for (const c of document.querySelectorAll("#playerHand .card-btn")) c.click(); })()');
  await wait(120);
  await desk.eval('document.getElementById("meldBtn").click()');
  await wait(250);
  const resVisible = await desk.eval('!document.getElementById("roundResult").hidden');
  assert.equal(resVisible, true, 'Completing Puzzle 10 must open #roundResult overlay');
  const closeBtnTag = await desk.eval('document.getElementById("resultCloseBtn").tagName');
  assert.equal(closeBtnTag, 'BUTTON', '#resultCloseBtn must be a real button');
  await desk.eval('document.getElementById("resultCloseBtn").click()');
  await wait(120);
  const resClosed = await desk.eval('document.getElementById("roundResult").hidden');
  assert.equal(resClosed, true, 'Clicking × (#resultCloseBtn) must dismiss result overlay');

  // Also check zh-TW compass + (你) labels
  await desk.eval('(() => { const s = document.getElementById("language"); s.value = "zh-TW"; s.dispatchEvent(new Event("change")); })()');
  await wait(180);
  const zhLabels = await desk.eval(`({
    self: document.getElementById('seatSelf').textContent,
    badge: document.getElementById('teamBadgeNS').textContent,
    score: document.getElementById('scoreboardGrid').textContent
  })`);
  assert.match(zhLabels.self, /南家（你）/, `Self seat missing 南家（你） in zh-TW: ${zhLabels.self}`);
  assert.match(zhLabels.badge, /NS（你）/, `Team badge missing NS（你） in zh-TW: ${zhLabels.badge}`);
  assert.match(zhLabels.score, /NS（你）/, `Scoreboard missing NS（你） in zh-TW: ${zhLabels.score}`);

  // IO record roundtrip check
  await desk.eval('document.getElementById("ioBtn").click()');
  await wait(150);
  const recHeader = await desk.eval('document.getElementById("ioTextarea").value.startsWith("CANASTA-RECORD v1")');
  assert.equal(recHeader, true);
  await desk.eval('document.getElementById("ioDialog").close()');

  // Mode switch Solo -> Pass & Play ensures anti-peek curtain appears
  await desk.eval('document.getElementById("modeBtn").click()');
  await wait(150);
  await desk.eval('document.querySelector("#modeSegRow [data-mode=\\"local\\"]").click()');
  await wait(100);
  await desk.eval('document.getElementById("applyModeBtn").click()');
  await wait(250);
  const curtainShown = await desk.eval('!document.getElementById("passCurtain").hidden');
  assert.equal(curtainShown, true, 'Pass & Play must show anti-peek curtain');
  await desk.eval('document.getElementById("curtainRevealBtn").click()');
  await wait(150);
  const curtainGone = await desk.eval('document.getElementById("passCurtain").hidden');
  assert.equal(curtainGone, true);

  assert.equal(desk.errors.length, 0, 'Desktop errors: ' + desk.errors.join('; '));

  // 2. Mobile 390x844 check + 4-tab selection preservation + de / ar RTL zero overflow
  const mob = await openTab(url);
  await mob.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);

  const mobOverflow = await mob.eval('document.documentElement.scrollWidth - window.innerWidth');
  assert.ok(mobOverflow <= 1, `Mobile 390 overflow: ${mobOverflow}px`);
  const mobTopbarAbove = await mob.eval('(() => { const tb = document.querySelector(".topbar").getBoundingClientRect(); const t = document.querySelector(".pane-table").getBoundingClientRect(); return tb.bottom <= t.top + 8; })()');
  assert.equal(mobTopbarAbove, true, 'Mobile topbar must remain stacked above table');

  // Select a card, switch across all 4 mobile tabs, confirm selection preserved!
  await mob.eval('document.querySelector("#playerHand .card-btn").click()');
  await wait(100);
  const selBefore = await mob.eval('document.querySelectorAll("#playerHand .card-btn.selected").length');
  assert.equal(selBefore, 1);
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.eval(`document.getElementById("${tabId}").click()`);
    await wait(100);
  }
  const selAfter = await mob.eval('document.querySelectorAll("#playerHand .card-btn.selected").length');
  assert.equal(selAfter, 1, 'Card selection must survive tab switches');

  // Mobile Eval stays on Table tab and shows #mobileEvalBar
  await mob.eval('document.getElementById("mEvalBtn").click()');
  await wait(200);
  const mobTabAfterEval = await mob.eval('document.querySelector(".workspace").dataset.tab');
  assert.equal(mobTabAfterEval, 'table', 'Mobile Eval toggle must stay on table tab');

  // Also check mobile eval status pill toggle
  await mob.eval('document.getElementById("tabEval").click()');
  await wait(120);
  const mobPillPressed0 = await mob.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")');
  await mob.eval('document.getElementById("evalStatusTag").click()');
  await wait(120);
  const mobPillPressed1 = await mob.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")');
  assert.notEqual(mobPillPressed1, mobPillPressed0, 'Mobile #evalStatusTag must toggle eval state');
  await mob.eval('document.getElementById("tabTable").click()');
  await wait(100);

  // Extreme locales: de (longest strings) & ar (RTL)
  for (const lang of ['de', 'ar']) {
    await mob.eval(`(() => { const s = document.getElementById("language"); s.value = "${lang}"; s.dispatchEvent(new Event("change")); })()`);
    await wait(200);
    const ov = await mob.eval('document.documentElement.scrollWidth - window.innerWidth');
    assert.ok(ov <= 1, `Mobile overflow in ${lang}: ${ov}px`);
    if (lang === 'ar') {
      const dir = await mob.eval('document.documentElement.dir');
      assert.equal(dir, 'rtl');
    }
  }
  assert.equal(mob.errors.length, 0, 'Mobile errors: ' + mob.errors.join('; '));

  // 3. Dual-Tab Same-Browser P2P Test (BroadcastChannel) + ?room= deep link + Guest action sync
  const host = await openTab(url);
  await wait(300);
  await host.eval('(() => { document.getElementById("modeBtn").click(); document.querySelector("#modeSegRow [data-mode=\\"p2p\\"]").click(); document.getElementById("p2pTransportSelect").value = "local"; document.getElementById("createRoomBtn").click(); })()');
  await wait(1200); // SRA 108-card shuffle + deal takes ~650ms
  const roomText = await host.eval('document.getElementById("p2pRoomInfo").textContent');
  const roomMatch = /Room\s+([A-Z0-9]{4})|房間\s+([A-Z0-9]{4})/.exec(roomText);
  assert.ok(roomMatch, `Room not created: ${roomText}`);
  const code = roomMatch[1] || roomMatch[2];
  await host.eval('document.getElementById("modeDialog").close()');

  const guest = await openTab(`${url}?room=${code}`);
  await wait(450);
  const p2pSegActive = await guest.eval('document.querySelector("#modeSegRow [data-mode=\\"p2p\\"]").classList.contains("active")');
  assert.equal(p2pSegActive, true, '?room= deep link must activate P2P mode tab');
  const prefilledCode = await guest.eval('document.getElementById("joinRoomInput").value');
  assert.equal(prefilledCode, code, '?room= deep link must prefill room code');
  await guest.eval('(() => { document.getElementById("p2pTransportSelect").value = "local"; document.getElementById("joinRoomBtn").click(); document.getElementById("modeDialog").close(); })()');
  await wait(600);

  const guestCards = await guest.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.ok(guestCards >= 1, `P2P guest did not receive private hand: ${guestCards}`);
  const hostStock0 = await host.eval('Number(document.getElementById("stockCount").textContent)');
  const guestStock0 = await guest.eval('Number(document.getElementById("stockCount").textContent)');
  assert.equal(guestStock0, hostStock0, `P2P stock count mismatch on join: host=${hostStock0}, guest=${guestStock0}`);

  // Wait for Host (seat 0) or Guest (seat 1) turn; have Host play a turn if Host is first, then Guest plays a full turn!
  const waitTurn = async (tab, btnId, maxTries = 20) => {
    for (let i = 0; i < maxTries; i++) {
      const ready = await tab.eval(`(() => { const b = document.getElementById("${btnId}"); return b && !b.hidden && !b.disabled; })()`);
      if (ready) return true;
      await wait(300);
    }
    return false;
  };
  await host.eval('(() => { const sp = document.getElementById("helpAiSpeedSelect"); if (sp) { sp.value = "fast"; sp.dispatchEvent(new Event("change")); } })()');
  // Wait until either Host (seat 0) or Guest (seat 1) has drawStockBtn active; if Host is up, play Host turn first.
  for (let i = 0; i < 25; i++) {
    const hReady = await host.eval('(() => { const b = document.getElementById("drawStockBtn"); return b && !b.hidden && !b.disabled; })()');
    if (hReady) {
      await host.eval('document.getElementById("drawStockBtn").click()');
      await wait(250);
      await host.eval('(() => { document.querySelector("#playerHand .card-btn").click(); document.getElementById("discardBtn").click(); })()');
      await wait(350);
      break;
    }
    const gReady = await guest.eval('(() => { const b = document.getElementById("drawStockBtn"); return b && !b.hidden && !b.disabled; })()');
    if (gReady) break;
    await host.eval('document.querySelector(".table-felt")?.click()');
    await wait(250);
  }
  let guestTurnReady = false;
  for (let i = 0; i < 30; i++) {
    guestTurnReady = await guest.eval('(() => { const b = document.getElementById("drawStockBtn"); return !!(b && !b.hidden && !b.disabled); })()');
    if (guestTurnReady) break;
    await host.eval('document.querySelector(".table-felt")?.click()');
    await wait(250);
  }
  assert.equal(guestTurnReady, true, 'Guest never became active draw turn in P2P');
  const stockBeforeGuestDraw = await host.eval('Number(document.getElementById("stockCount").textContent)');
  await guest.eval('document.getElementById("drawStockBtn").click()');
  await wait(450);
  const hostStockAfterGuestDraw = await host.eval('Number(document.getElementById("stockCount").textContent)');
  const guestStockAfterGuestDraw = await guest.eval('Number(document.getElementById("stockCount").textContent)');
  assert.ok(hostStockAfterGuestDraw < stockBeforeGuestDraw, `Host stock did not decrement on guest draw: ${stockBeforeGuestDraw} -> ${hostStockAfterGuestDraw}`);
  assert.equal(guestStockAfterGuestDraw, hostStockAfterGuestDraw, `Host/Guest stock diverged after guest draw: host=${hostStockAfterGuestDraw}, guest=${guestStockAfterGuestDraw}`);

  const guestDiscardBefore = await host.eval('document.getElementById("discardCountInfo").textContent');
  await guest.eval('(() => { document.querySelector("#playerHand .card-btn").click(); document.getElementById("discardBtn").click(); })()');
  await wait(450);
  const hostDiscardAfter = await host.eval('document.getElementById("discardCountInfo").textContent');
  const guestDiscardAfter = await guest.eval('document.getElementById("discardCountInfo").textContent');
  assert.notEqual(hostDiscardAfter, guestDiscardBefore, 'Host discard pile did not update after guest discard');
  assert.equal(guestDiscardAfter, hostDiscardAfter, 'Host/Guest discard pile diverged after guest discard');

  assert.equal(host.errors.length, 0, 'P2P host errors: ' + host.errors.join('; '));
  assert.equal(guest.errors.length, 0, 'P2P guest errors: ' + guest.errors.join('; '));

  // 3b. R163 swatches + dark tokens + Online Lobby + resizer + R168/R154
  const r163 = await desk.eval(`(() => {
    const sw = document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]');
    if (!sw) return { ok: false, reason: 'missing swatch' };
    sw.click();
    const tone = document.documentElement.dataset.themeTone;
    const shell = document.documentElement.dataset.shell;
    const pipBg = getComputedStyle(document.querySelector('#deckMatrix .tm-pip')).backgroundColor;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    const resizer = document.getElementById('paneResizer');
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const resizedW = Math.round(document.getElementById('paneSide').getBoundingClientRect().width);
    resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return {
      ok: true, tone, shell, pipBg, resizedW,
      lobbyTitle: document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '',
      firstDialog: document.querySelector('dialog')?.id || '',
      toastDisplay: getComputedStyle(document.getElementById('appToast')).display
    };
  })()`);
  assert.equal(r163.ok, true, r163.reason);
  assert.equal(r163.tone, 'dark');
  assert.equal(r163.shell, 'pineDark');
  assert.notEqual(r163.pipBg, 'rgb(222, 216, 200)');
  assert.ok(r163.resizedW >= 344, 'Sidebar resizer must widen panel, got ' + r163.resizedW);
  assert.ok(r163.lobbyTitle.length > 0, 'Online Lobby title must exist');
  assert.equal(r163.firstDialog, 'helpDialog', 'First <dialog> must be #helpDialog');
  assert.equal(r163.toastDisplay, 'none', '#appToast must default to display:none');

  // 4. file:// offline.html standalone execution check
  const offlineUrl = pathToFileURL(join(rootDir, 'offline.html')).href;
  const off = await openTab(offlineUrl);
  await wait(400);
  const offCards = await off.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.ok(offCards >= 11, `offline.html failed to deal cards: ${offCards}`);
  assert.equal(off.errors.length, 0, 'offline.html errors: ' + off.errors.join('; '));

  console.log(`PASS e2e-edge: desk=0px, mob=0px (de/ar RTL=0px), 4-tab=OK, QR=${qrSize.w}x${qrSize.h}, P2P=${code}, offline=OK, 0 errors`);
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { proc.kill(); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(200);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
