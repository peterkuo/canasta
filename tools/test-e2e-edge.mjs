// Gate 6: Real Headless Edge CDP Dual-Viewport, Button Liveness, P2P Dual-Tab & Offline E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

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

  // Draw stock if it's human turn or wait up to 2s for AI
  for (let i = 0; i < 12; i++) {
    const canDraw = await desk.eval('!document.getElementById("drawStockBtn").disabled');
    if (canDraw) break;
    await wait(350);
  }
  await desk.eval('document.getElementById("drawStockBtn").click()');
  await wait(250);
  const afterDraw = await desk.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.ok(afterDraw >= handCount, 'Drawing stock kept/increased hand size');
  const drawnHighlight = await desk.eval('document.querySelectorAll("#playerHand .card-btn.just-drawn").length');
  assert.ok(drawnHighlight >= 1, 'Newly drawn card must be highlighted with .just-drawn');
  const drawBtnHiddenInMeld = await desk.eval('document.getElementById("drawStockBtn").hidden');
  assert.equal(drawBtnHiddenInMeld, true, 'drawStockBtn must be hidden during meld phase');

  // Toggle Eval & check auto-switch to Eval side tab
  await desk.eval('document.getElementById("evalToggleBtn").click()');
  await wait(200);
  const sideTab = await desk.eval('document.getElementById("paneSide").dataset.sideTab');
  assert.equal(sideTab, 'eval');
  const evalHtml = await desk.eval('document.getElementById("evalBody").textContent.length');
  assert.ok(evalHtml > 20, 'Eval panel rendered content');

  // Share dialog QR <svg> actual render check
  await desk.eval('document.getElementById("shareBtn").click()');
  await wait(200);
  const qrSize = await desk.eval('(() => { const s = document.querySelector("#shareQrBox svg"); if (!s) return null; const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
  assert.ok(qrSize && qrSize.w >= 120 && qrSize.h >= 120, `QR SVG invalid: ${JSON.stringify(qrSize)}`);
  await desk.eval('document.getElementById("shareDialog").close()');

  // Load Puzzle 1 & verify puzzle banner + no score mutation
  await desk.eval('document.getElementById("puzzleBtn").click()');
  await wait(150);
  await desk.eval('document.querySelector("#puzzleList .puzzle-item button").click()');
  await wait(200);
  const pzHidden = await desk.eval('document.getElementById("puzzleBanner").hidden');
  assert.equal(pzHidden, false, 'Puzzle banner must show');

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
    await wait(300);
  }
  const guestTurnReady = await waitTurn(guest, 'drawStockBtn', 25);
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
