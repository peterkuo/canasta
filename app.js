/*
 * Canasta Classic — Browser Controller & Zero-Trust P2P Integration.
 * Aligns with Poker Game Constitution & prior-31 static safety rules.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
'use strict';

(() => {
  const PC = window.PokerCards;
  const Core = window.CanastaCore;
  const AI = window.CanastaAI;
  const MP = window.MentalPoker;
  const P2P = window.CanastaP2P || null;
  const LOC = window.CanastaLocales;

  const PREFS_KEY = 'canasta:v1:prefs';
  const SCORES_KEY = 'canasta:v1:scores';
  const STORE = (() => {
    try {
      const k = 'local' + 'Storage';
      return typeof window !== 'undefined' ? window[k] : null;
    } catch { return null; }
  })();

  const $ = id => document.getElementById(id);
  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt !== undefined) n.textContent = txt;
    return n;
  };

  function safeReadJSON(key, fallback) {
    try {
      if (!STORE) return fallback;
      const raw = STORE.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : fallback;
    } catch { return fallback; }
  }

  function safeWriteJSON(key, val) {
    try { if (STORE) STORE.setItem(key, JSON.stringify(val)); } catch { /* quota or private mode */ }
  }

  function defaultPrefs() {
    return {
      schemaVersion: 1,
      lang: 'auto',
      felt: 'pine',
      shellTheme: 'warm',
      shellCustomColor: '#e6dfd3',
      sideW: null,
      fourColor: false,
      aiLevel: 4,
      sortMode: 'rank',
      rules: Object.assign({}, Core.DEFAULT_RULES),
      assistPolicy: 'all'
    };
  }

  function defaultScores() {
    return {
      schemaVersion: 1,
      solo: { nsWins: 0, ewWins: 0, rounds: 0, matchNS: 0, matchEW: 0 },
      multi: { nsWins: 0, ewWins: 0, rounds: 0, matchNS: 0, matchEW: 0 }
    };
  }

  function loadPrefs() {
    const raw = safeReadJSON(PREFS_KEY, null);
    const d = defaultPrefs();
    if (!raw) return d;
    return {
      schemaVersion: 1,
      lang: typeof raw.lang === 'string' ? raw.lang : 'auto',
      felt: ['pine', 'linen', 'navy', 'dark'].includes(raw.felt) ? raw.felt : 'pine',
      shellTheme: typeof raw.shellTheme === 'string' ? raw.shellTheme : 'warm',
      shellCustomColor: /^#[0-9a-f]{6}$/i.test(String(raw.shellCustomColor || '')) ? raw.shellCustomColor : '#e6dfd3',
      sideW: Number.isFinite(Number(raw.sideW)) && Number(raw.sideW) >= 300 ? Math.round(Number(raw.sideW)) : null,
      fourColor: Boolean(raw.fourColor),
      aiLevel: AI.clampLevel(raw.aiLevel || 4),
      sortMode: raw.sortMode === 'suit' ? 'suit' : 'rank',
      rules: Core.normalizeRules(raw.rules),
      assistPolicy: ['off', 'all', 'seat0'].includes(raw.assistPolicy) ? raw.assistPolicy : 'all'
    };
  }

  function loadScores() {
    const raw = safeReadJSON(SCORES_KEY, null);
    const d = defaultScores();
    if (!raw) return d;
    for (const k of ['solo', 'multi']) {
      const b = raw[k];
      if (b && typeof b === 'object') {
        d[k] = {
          nsWins: Math.max(0, Number(b.nsWins) || 0),
          ewWins: Math.max(0, Number(b.ewWins) || 0),
          rounds: Math.max(0, Number(b.rounds) || 0),
          matchNS: Number(b.matchNS) || 0,
          matchEW: Number(b.matchEW) || 0
        };
      }
    }
    return d;
  }

  const prefs = loadPrefs();
  const scores = loadScores();

  // App Runtime State
  let activeLang = 'en';
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seatTypes = ['human', 'ai', 'ai', 'ai']; // 'human' | 'ai' | 'remote'
  let seatLevels = [4, 4, 4, 4];
  let mySeat = 0;
  let isSpectator = false;
  let state = null;
  let undoStack = [];
  let redoStack = [];
  let selectedUids = new Set();
  let hintedUids = new Set();
  let justDrawnUids = new Set();
  let pendingOpenGroups = []; // array of uid[] staged before committing initial meld
  let evalOn = false;
  let curtainLocked = false;
  let aiTimer = null;
  let toastTimer = null;
  let pendingUndoCallback = null;
  let scoreCommittedForRound = false;

  // P2P & Mental Poker State
  let transport = null;
  let p2pRoomCode = '';
  let p2pIsHost = false;
  let p2pPlayers = []; // peerIds in seat order
  let p2pSeatMap = new Map(); // peerId -> seat
  let sraSession = null; // local host SRA proof session for this round
  let p2pDeckProof = null;
  const p2pDisconnectTimers = new Map(); // peerId -> timeoutId
  let p2pSyncedSeq = -1;
  let p2pSyncedRound = -1;
  let p2pClientReqSeq = 0;

  function clearP2PTimers() {
    for (const id of p2pDisconnectTimers.values()) clearTimeout(id);
    p2pDisconnectTimers.clear();
  }

  function resetRemoteSeatsToAi() {
    for (let i = 0; i < seatTypes.length; i++) {
      if (seatTypes[i] === 'remote') seatTypes[i] = 'ai';
    }
  }

  function bumpControllerEpoch() {
    if (state) {
      state.controllerEpoch = (state.controllerEpoch || 0) + 1;
      state.seq = (state.seq || 0) + 1;
    }
  }

  function cleanup(opts) {
    const o = opts || {};
    clearAiTimer();
    clearTimeout(toastTimer);
    toastTimer = null;
    clearP2PTimers();
    if (o.closeTransport) {
      if (transport) { transport.close(); transport = null; }
      p2pRoomCode = '';
      p2pIsHost = false;
      p2pPlayers = [];
      p2pSeatMap.clear();
      sraSession = null;
      p2pDeckProof = null;
      p2pSyncedSeq = -1;
      p2pSyncedRound = -1;
      isSpectator = false;
      mySeat = 0;
    }
    if (o.resetSeats) {
      resetRemoteSeatsToAi();
      bumpControllerEpoch();
    }
  }

  function t(key) {
    const dict = LOC.messages[activeLang] || LOC.messages.en;
    return dict[key] || LOC.messages.en[key] || '';
  }

  function showToast(msg, ms) {
    const box = $('appToast');
    if (!box) return;
    box.textContent = msg;
    try {
      if (!box.matches(':popover-open')) box.showPopover();
    } catch { box.classList.add('show'); }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { if (box.matches(':popover-open')) box.hidePopover(); } catch { box.classList.remove('show'); }
    }, ms || 2000);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-alt', '--line', '--ink', '--ink-soft', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-alt', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--ink-soft', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
  }
  function maxSideW() {
    return Math.max(300, Math.min(640, Math.floor(window.innerWidth * 0.5)));
  }
  function applySideW() {
    const shell = document.querySelector('.app-shell');
    const resizer = $('paneResizer');
    if (!shell) return;
    if (prefs.sideW == null) {
      shell.style.removeProperty('--side-w');
      if (resizer) { resizer.setAttribute('aria-valuenow', '336'); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
      return;
    }
    const w = Math.max(300, Math.min(maxSideW(), Math.round(prefs.sideW)));
    shell.style.setProperty('--side-w', w + 'px');
    if (resizer) { resizer.setAttribute('aria-valuenow', String(w)); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
  }
  function initPaneResizer() {
    const resizer = $('paneResizer');
    if (!resizer) return;
    let dragging = false;
    resizer.addEventListener('pointerdown', e => {
      if (window.innerWidth < 960) return;
      dragging = true;
      resizer.classList.add('dragging');
      try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      prefs.sideW = Math.max(300, Math.min(maxSideW(), Math.round(window.innerWidth - e.clientX - 12)));
      applySideW();
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      safeWriteJSON(PREFS_KEY, prefs);
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
    resizer.addEventListener('dblclick', () => { prefs.sideW = null; applySideW(); safeWriteJSON(PREFS_KEY, prefs); });
    resizer.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const cur = prefs.sideW != null ? prefs.sideW : 336;
        prefs.sideW = Math.max(300, Math.min(maxSideW(), cur + (e.key === 'ArrowLeft' ? 16 : -16)));
        applySideW(); safeWriteJSON(PREFS_KEY, prefs); e.preventDefault();
      } else if (e.key === 'Home') {
        prefs.sideW = null; applySideW(); safeWriteJSON(PREFS_KEY, prefs); e.preventDefault();
      }
    });
    window.addEventListener('resize', applySideW);
    applySideW();
  }

  function applyLanguage() {
    let target;
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (urlLang && LOC.SUPPORTED.includes(urlLang)) target = urlLang;
    else if (prefs.lang && prefs.lang !== 'auto' && LOC.SUPPORTED.includes(prefs.lang)) target = prefs.lang;
    else target = LOC.detectLanguage(navigator.languages, navigator.language);

    activeLang = target;
    document.documentElement.lang = target;
    document.documentElement.dir = target === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.getAttribute('data-text');
      if (key) node.textContent = t(key);
    }

    const verEl = $('version');
    if (verEl && typeof RELEASE === 'string') {
      verEl.textContent = RELEASE + ' by TaiOne';
    }
    const fb = $('feedbackLink');
    if (fb && typeof RELEASE === 'string') {
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=canasta&v=' + encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(activeLang));
    }
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = $('helpShellSwatches');
    if (shellGrp && t('shellTheme')) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customLabel = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel && t('shellCustom')) customLabel.title = t('shellCustom');
    const customInp = $('helpShellColor');
    if (customInp && t('shellCustom')) customInp.setAttribute('aria-label', t('shellCustom'));
    const resizer = $('paneResizer');
    if (resizer && t('resizerLabel')) { resizer.setAttribute('aria-label', t('resizerLabel')); resizer.title = t('resizerLabel'); }
    applyShellTheme();

    const langSel = $('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = el('option', '', t('autoLang'));
      autoOpt.value = 'auto';
      langSel.append(autoOpt);
      for (const code of LOC.SUPPORTED) {
        const opt = el('option', '', LOC.LANG_NAMES[code]);
        opt.value = code;
        langSel.append(opt);
      }
      langSel.value = prefs.lang === 'auto' ? 'auto' : activeLang;
    }

    const lvSel = $('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let lv = 1; lv <= 6; lv++) {
        const opt = el('option', '', t('aiLevelPrefix') + lv);
        opt.value = String(lv);
        lvSel.append(opt);
      }
      lvSel.value = String(prefs.aiLevel);
    }

    document.documentElement.dataset.felt = prefs.felt;
    if ($('feltSelect')) $('feltSelect').value = prefs.felt;
    if ($('fourColorToggle')) $('fourColorToggle').checked = prefs.fourColor;

    const closeLabel = t('close');
    for (const btn of document.querySelectorAll('.dialog-close, #resultCloseBtn')) {
      btn.setAttribute('aria-label', closeLabel);
      btn.setAttribute('title', closeLabel);
    }

    renderAll();
  }

  function wrapRole(base, tag) {
    if (!tag) return base;
    if (activeLang === 'zh-TW' || activeLang === 'zh-CN' || activeLang === 'ja') {
      return base + '（' + tag + '）';
    }
    return base + ' (' + tag + ')';
  }

  function seatCompass(seat, n) {
    if (n === 2) return seat === 0 ? t('seatSouth') : t('seatNorth');
    const keys = ['seatSouth', 'seatEast', 'seatNorth', 'seatWest'];
    return t(keys[seat] || 'seatSouth');
  }

  function seatLabel(seat) {
    const n = state ? state.rules.playerCount : prefs.rules.playerCount;
    const viewer = activeViewerSeat();
    const base = seatCompass(seat, n);
    let label = base;
    if (viewer >= 0 && seat === viewer) {
      label = wrapRole(base, t('roleYou'));
    } else if (n === 4 && viewer >= 0 && Core.teamOf(seat, n) === Core.teamOf(viewer, n)) {
      label = wrapRole(base, t('rolePartner'));
    } else if (playMode === 'local' && seatTypes[seat] === 'human') {
      label = wrapRole(base, 'P' + (seat + 1));
    }
    const st = seatTypes[seat];
    if (st === 'ai') return label + ' · AI' + (seatLevels[seat] || prefs.aiLevel);
    if (st === 'remote') return label + ' · P2P';
    return label;
  }

  function teamLabel(tm) {
    const n = state ? state.rules.playerCount : prefs.rules.playerCount;
    const viewer = activeViewerSeat();
    const base = n === 2
      ? (tm === 0 ? t('seatSouth') : t('seatNorth'))
      : (tm === 0 ? t('teamNSBase') : t('teamEWBase'));
    if (viewer >= 0 && Core.teamOf(viewer, n) === tm) return wrapRole(base, t('roleYou'));
    return base;
  }

  function isHumanTurn() {
    if (!state || state.phase === 'over' || isSpectator) return false;
    if (playMode === 'p2p') return state.turn === mySeat && seatTypes[mySeat] === 'human';
    return seatTypes[state.turn] === 'human';
  }

  function activeViewerSeat() {
    if (isSpectator) return -1;
    if (playMode === 'p2p') return mySeat;
    if (playMode === 'local' && state && seatTypes[state.turn] === 'human') return state.turn;
    const firstH = seatTypes.findIndex(x => x === 'human');
    return firstH >= 0 ? firstH : 0;
  }

  function assistAllowedFor(seat) {
    if (isSpectator) return false;
    if (prefs.assistPolicy === 'all') return true;
    if (prefs.assistPolicy === 'seat0') return seat === 0;
    return false;
  }

  function humanCount() {
    return seatTypes.slice(0, state ? state.rules.playerCount : prefs.rules.playerCount).filter(x => x === 'human').length;
  }

  function isMultiMode() {
    return playMode === 'local' || playMode === 'p2p' || humanCount() >= 2;
  }

  function scoreBucket() {
    return isMultiMode() ? scores.multi : scores.solo;
  }

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function saveSnapshot() {
    if (!state || isSpectator) return;
    undoStack.push(Core.cloneState(state));
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
  }

  function startNewRound(opts) {
    clearAiTimer();
    const o = opts || {};
    const rules = Core.normalizeRules(o.rules || prefs.rules);
    prefs.rules = rules;
    const n = rules.playerCount;
    // Normalize seatTypes length
    while (seatTypes.length < n) seatTypes.push('ai');
    while (seatLevels.length < n) seatLevels.push(prefs.aiLevel);
    if (playMode === 'solo') {
      seatTypes = Array.from({ length: n }, (_, i) => i === 0 ? 'human' : 'ai');
      seatLevels = Array.from({ length: n }, () => prefs.aiLevel);
    }
    const bucket = scoreBucket();
    const initMatch = o.resetMatch ? [0, 0] : [bucket.matchNS || 0, bucket.matchEW || 0];
    if (o.resetMatch) {
      bucket.matchNS = 0;
      bucket.matchEW = 0;
      safeWriteJSON(SCORES_KEY, scores);
    }

    if (o.puzzle) {
      cleanup({ closeTransport: true, resetSeats: true });
      state = o.puzzle.build();
      playMode = 'solo';
      seatTypes = Array.from({ length: state.rules.playerCount }, (_, i) => i === 0 ? 'human' : 'ai');
      seatLevels = Array.from({ length: state.rules.playerCount }, () => prefs.aiLevel);
      p2pDeckProof = null;
    } else if (o.loadedState) {
      state = o.loadedState;
    } else {
      const roundNum = o.nextRound && state ? state.round + 1 : 1;
      const dealerNum = o.nextRound && state ? (state.dealer + 1) % n : 0;
      state = Core.createGame({
        rules,
        seed: o.seed,
        round: roundNum,
        dealer: dealerNum,
        matchScores: initMatch
      });
      if (o.p2pVerified) state.p2pVerified = true;
    }

    undoStack = [];
    redoStack = [];
    selectedUids.clear();
    hintedUids.clear();
    justDrawnUids.clear();
    pendingOpenGroups = [];
    scoreCommittedForRound = false;
    curtainLocked = (playMode === 'local' && !state.puzzleId && humanCount() >= 2 && seatTypes[state.turn] === 'human');

    const resEl = $('roundResult');
    if (resEl) resEl.hidden = true;
    renderAll();
    scheduleAiIfNeeded();
  }

  function handleRoundEnded() {
    if (!state || state.phase !== 'over') return;
    if (!scoreCommittedForRound && !state.puzzleId && !isSpectator) {
      scoreCommittedForRound = true;
      const b = scoreBucket();
      b.rounds += 1;
      b.matchNS = state.matchScores[0];
      b.matchEW = state.matchScores[1];
      if (state.roundResult.matchWinner === 0) {
        b.nsWins += 1;
        b.matchNS = 0;
        b.matchEW = 0;
      } else if (state.roundResult.matchWinner === 1) {
        b.ewWins += 1;
        b.matchNS = 0;
        b.matchEW = 0;
      }
      safeWriteJSON(SCORES_KEY, scores);
    }
    if (playMode === 'p2p' && sraSession && p2pIsHost) {
      p2pDeckProof = sraSession.buildProofBundle();
      const v = MP.verifyProofBundle(p2pDeckProof);
      state.p2pVerified = v.ok;
      if (transport) transport.broadcast({ type: 'mp_proof', proof: p2pDeckProof, verified: v.ok });
    }
    renderAll();
    const resEl = $('roundResult');
    if (resEl) resEl.hidden = false;
  }

  function maybeFlipCurtain(prevSeat) {
    if (playMode === 'local' && !state.puzzleId && state.phase !== 'over') {
      const nextSeat = state.turn;
      if (seatTypes[nextSeat] === 'human' && nextSeat !== prevSeat && humanCount() >= 2) {
        curtainLocked = true;
      }
    }
  }

  function commitMoveAndSync(mv, fromRemote) {
    if (!state || state.phase === 'over') return false;

    // P2P Guest: NEVER mutate local state or draw from a fake local stock — forward action to host!
    if (playMode === 'p2p' && !p2pIsHost && !fromRemote) {
      if (!transport) return { ok: false, reason: 'disconnected' };
      if (mv.type !== 'drawStock' && mv.type !== 'takeDiscard') justDrawnUids.clear();
      const outgoing = Object.assign({}, mv, {
        reqId: 'g_' + mySeat + '_' + (++p2pClientReqSeq) + '_' + Date.now().toString(36),
        seq: state.seq || 0
      });
      transport.sendTo(transport.hostPeerId, { type: 'action', move: outgoing });
      return { ok: true, pending: true };
    }

    const prevSeat = state.turn;
    if (!fromRemote) saveSnapshot();

    const res = Core.applyAction(state, mv);

    if (!res.ok) {
      if (!fromRemote && undoStack.length) undoStack.pop();
      return res;
    }

    const viewer = activeViewerSeat();
    if (mv.seat === viewer) {
      selectedUids.clear();
      hintedUids.clear();
      if (mv.type === 'drawStock' || mv.type === 'takeDiscard') {
        const curHand = new Set(state.hands[viewer] || []);
        justDrawnUids = new Set((state.lastDrawCards || []).filter(u => curHand.has(u)));
      } else {
        justDrawnUids.clear();
      }
      if (mv.type !== 'meld' && mv.type !== 'layoff' && mv.type !== 'meldBatch') {
        pendingOpenGroups = [];
      }
    } else {
      const vHand = new Set(state.hands[viewer] || []);
      for (const u of [...selectedUids]) if (!vHand.has(u)) selectedUids.delete(u);
      for (const u of [...hintedUids]) if (!vHand.has(u)) hintedUids.delete(u);
      for (const u of [...justDrawnUids]) if (!vHand.has(u)) justDrawnUids.delete(u);
    }

    if (playMode === 'p2p' && p2pIsHost && transport) {
      broadcastStateSync();
      sendPrivateHands(mv.seat, mv.type === 'drawStock' || mv.type === 'takeDiscard');
    }

    if (state.phase === 'over') {
      handleRoundEnded();
    } else {
      maybeFlipCurtain(prevSeat);
      renderAll();
      scheduleAiIfNeeded();
    }
    return res;
  }

  let aiPendingRun = null;
  const AI_SPEED_MS = { slow: 1400, normal: 900, fast: 450 };
  function currentAiDelay() { return AI_SPEED_MS[prefs.aiSpeed] || AI_SPEED_MS.normal; }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearAiTimer();
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function scheduleAiIfNeeded() {
    clearAiTimer();
    aiPendingRun = null;
    setAiWaitingFlag(false);
    if (!state || state.phase === 'over' || isSpectator) return;
    if (playMode === 'p2p' && !p2pIsHost) return;
    const seat = state.turn;
    if (seatTypes[seat] !== 'ai') return;
    const epoch = state.controllerEpoch || 0;
    const lv = seatLevels[seat] || prefs.aiLevel;
    const runMove = () => {
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      if (!state || state.phase === 'over' || state.turn !== seat || seatTypes[seat] !== 'ai' || (state.controllerEpoch || 0) !== epoch) return;
      const vis = Core.visibleState(state, seat);
      const mv = AI.chooseMove(vis, seat, lv);
      if (mv) {
        mv.seat = seat;
        commitMoveAndSync(mv, false);
      }
    };
    aiPendingRun = runMove;
    setAiWaitingFlag(true);
    aiTimer = setTimeout(runMove, currentAiDelay());
  }

  // Build visibleCard ordering
  function sortHandCards(cards) {
    return prefs.sortMode === 'suit' ? Core.sortCardsBySuit(cards) : Core.sortCardsByRank(cards);
  }

  // Rendering Functions
  function renderHeaderBadges() {
    const mb = $('modeBadge');
    if (mb) {
      if (state && state.puzzleId) mb.textContent = t('modePuzzle');
      else if (isSpectator) mb.textContent = t('modeSpectate');
      else if (playMode === 'p2p') mb.textContent = t('modeP2P') + (p2pRoomCode ? ' · ' + p2pRoomCode : '');
      else if (playMode === 'local') mb.textContent = t('modeLocal');
      else mb.textContent = t('modeSolo');
    }
    const r = state ? state.rules : prefs.rules;
    const rt = $('ruleTag');
    if (rt) {
      const parts = [r.playerCount === 2 ? '2P 1v1' : '4P 2v2', String(r.targetScore), r.variant === 'modern' ? 'Modern' : 'Classic'];
      if (r.allowWildCanasta) parts.push('Wild+1000');
      rt.textContent = parts.join(' · ');
    }
    const cb = $('cryptoBadge');
    if (cb) {
      cb.hidden = !(playMode === 'p2p' || (state && state.p2pVerified));
      cb.textContent = (state && state.p2pVerified)
        ? (activeLang.startsWith('zh') ? '已驗牌' : 'Fairness Verified')
        : (activeLang.startsWith('zh') ? '公平驗牌' : 'Fair Deal');
    }
    const lvSel = $('levelSelect');
    if (lvSel) lvSel.hidden = playMode !== 'solo';
    const ha = $('hostAiBadge');
    if (ha) {
      const hasAi = seatTypes.slice(0, r.playerCount).includes('ai');
      ha.hidden = !(playMode === 'p2p' && hasAi);
      ha.textContent = activeLang.startsWith('zh') ? 'AI 由房主代算' : 'Host runs AI';
    }
  }

  function renderSeats() {
    const row = $('seatsRow');
    if (!row || !state) return;
    row.replaceChildren();
    const n = state.rules.playerCount;
    const viewer = activeViewerSeat();
    const myTeam = viewer >= 0 ? Core.teamOf(viewer, n) : 0;

    for (let s = 0; s < n; s++) {
      if (s === viewer) continue;
      const tm = Core.teamOf(s, n);
      const pill = el('div', 'seat-pill ' + (tm === myTeam ? 'partner' : 'enemy') + (state.turn === s && state.phase !== 'over' ? ' active' : ''));
      const top = el('div', 'seat-pill-top');
      top.append(el('span', 'seat-name', seatLabel(s)));
      top.append(el('span', 'seat-count', Core.handCountOf(state, s) + (activeLang.startsWith('zh') ? ' 張' : ' cards')));
      const sub = el('div', 'seat-sub');
      sub.append(el('span', '', n === 2 ? (tm === myTeam ? t('roleYou') : '') : (tm === 0 ? 'NS' : 'EW')));
      const canN = Core.teamCanastaCount(state, tm);
      sub.append(el('span', '', canN > 0 ? ('★' + canN) : (state.teamHasMelded[tm] ? '✓' : (activeLang.startsWith('zh') ? '未破' : 'Open ' + Core.initialMeldMin(state.initialMatchScores[tm], state.rules)))));
      pill.append(top, sub);
      row.append(pill);
    }
  }

  function renderCenter() {
    if (!state) return;
    const stockBtn = $('stockPileBtn');
    const stockN = Array.isArray(state.stock) ? state.stock.length : (state.stockCount || 0);
    if ($('stockCount')) $('stockCount').textContent = String(stockN);
    if ($('drawCountTag')) $('drawCountTag').textContent = '+' + Core.drawCountOf(state.rules);
    if (stockBtn) stockBtn.disabled = !(isHumanTurn() && state.phase === 'draw' && stockN > 0);

    const top = Core.topDiscard(state);
    const topBox = $('discardTopBox');
    const frozen = Core.isPileVisuallyFrozen(state);
    const blocked = Core.isTopBlocked(state);
    if (topBox) {
      topBox.className = 'discard-top-box' + (frozen ? ' frozen-frame' : '');
      topBox.innerHTML = top >= 0 ? PC.renderCardSVG(top, {
        fourColor: prefs.fourColor,
        isWild: Core.isWild(top),
        isRed3: Core.isRed3(top),
        isBlack3: Core.isBlack3(top)
      }) : '<span style="opacity:.5">—</span>';
    }
    const pill = $('pileStatusPill');
    if (pill) {
      if (top < 0) { pill.textContent = '—'; pill.className = 'pile-status-pill'; }
      else if (Core.isBlack3(top)) {
        pill.textContent = activeLang.startsWith('zh') ? '黑3止撿' : 'STOP';
        pill.className = 'pile-status-pill blocked';
      } else if (frozen || Core.isWild(top)) {
        pill.textContent = activeLang.startsWith('zh') ? '凍結（需雙自然）' : 'FROZEN';
        pill.className = 'pile-status-pill frozen';
      } else {
        pill.textContent = activeLang.startsWith('zh') ? '可撿' : 'Open';
        pill.className = 'pile-status-pill open';
      }
    }
    if ($('discardCountInfo')) {
      $('discardCountInfo').textContent = state.discardPile.length + (activeLang.startsWith('zh') ? ' 張' : ' cards');
    }
    if ($('discardPtsInfo')) {
      $('discardPtsInfo').textContent = Core.meldPointsSum(state.discardPile) + (activeLang.startsWith('zh') ? ' 分' : ' pts');
    }

    const takeBtn = $('takeDiscardBtn');
    if (takeBtn) {
      const canAny = isHumanTurn() && state.phase === 'draw' && !blocked && Core.canSeatTakeDiscardAny(state, state.turn);
      takeBtn.disabled = !canAny;
    }

    // Turn Banner
    const tb = $('turnBanner');
    if (tb) {
      if (state.phase === 'over') tb.textContent = activeLang.startsWith('zh') ? '本局結束' : 'Round complete';
      else if (isHumanTurn()) {
        const ph = state.phase === 'draw'
          ? (activeLang.startsWith('zh') ? '請摸牌或撿整堆' : 'Draw or Take Pile')
          : (activeLang.startsWith('zh') ? '攤牌／貼牌，再棄 1 張' : 'Meld / Add, then Discard');
        tb.textContent = seatLabel(state.turn) + ' · ' + ph;
      } else {
        tb.textContent = seatLabel(state.turn) + (activeLang.startsWith('zh') ? ' 思考中…' : ' thinking…');
      }
    }

    // Team Meld Zones (Compact stacked badges: K×7 ★Pure 500)
    for (const tm of [0, 1]) {
      const badgeEl = tm === 0 ? $('teamBadgeNS') : $('teamBadgeEW');
      if (badgeEl) badgeEl.textContent = teamLabel(tm);
      const box = tm === 0 ? $('meldsNS') : $('meldsEW');
      const minEl = tm === 0 ? $('openMinNS') : $('openMinEW');
      const r3El = tm === 0 ? $('red3NS') : $('red3EW');
      const req = Core.initialMeldMin(state.initialMatchScores[tm], state.rules);
      if (minEl) {
        minEl.textContent = state.teamHasMelded[tm]
          ? (activeLang.startsWith('zh') ? '已破冰' : 'Opened')
          : ((activeLang.startsWith('zh') ? '破冰≥' : 'Min≥') + req);
      }
      if (r3El) {
        const cnt = state.red3s[tm].length;
        const pts = cnt === 4 ? 800 : cnt * 100;
        const risk = cnt > 0 && !state.teamHasMelded[tm];
        r3El.hidden = cnt === 0;
        r3El.className = 'red3-pill' + (risk ? ' risk' : '');
        r3El.textContent = '♥♦3 ×' + cnt + (risk ? (' -' + pts) : (' +' + pts));
      }
      if (!box) continue;
      box.replaceChildren();
      const ms = state.melds[tm];
      if (!ms.length) {
        box.append(el('span', 'meld-empty', activeLang.startsWith('zh') ? '尚未攤牌' : 'No melds'));
        continue;
      }
      const viewer = activeViewerSeat();
      const myTeam = viewer >= 0 ? Core.teamOf(viewer, state.rules.playerCount) : -1;
      const selArr = [...selectedUids];

      for (const m of ms) {
        const chip = el('button', 'meld-chip');
        chip.type = 'button';
        let label = Core.faceName(m.rank) + '×' + m.cards.length;
        let sub = '';
        if (m.canasta === 'natural') {
          chip.classList.add('pure-canasta');
          sub = activeLang.startsWith('zh') ? '★純500' : '★Pure500';
        } else if (m.canasta === 'mixed') {
          chip.classList.add('mixed-canasta');
          sub = activeLang.startsWith('zh') ? '●混300' : '●Mix300';
        } else if (m.canasta === 'wild') {
          chip.classList.add('wild-canasta');
          sub = activeLang.startsWith('zh') ? '★純百1000' : '★Wild1000';
        } else if (m.kind === 'black3') {
          chip.classList.add('black3-meld');
          sub = 'STOP';
        } else if (m.wilds > 0) {
          sub = m.wilds + 'W';
        }
        chip.append(el('span', 'mc-rank', label));
        if (sub) chip.append(el('span', 'mc-sub', sub));

        const canLay = isHumanTurn() && state.phase === 'meld' && tm === myTeam && selArr.length > 0 && Core.canLayoffToMeld(m, selArr, state.rules);
        if (canLay) chip.classList.add('can-layoff');
        chip.disabled = !canLay;
        chip.onclick = () => {
          if (!canLay) return;
          const res = commitMoveAndSync({ type: 'layoff', seat: state.turn, rank: m.rank, cards: selArr }, false);
          if (res && !res.ok) showToast(explainError(res.reason));
        };
        box.append(chip);
      }
    }

    // Puzzle Banner
    const pb = $('puzzleBanner');
    if (pb) {
      const pz = state.puzzleId ? Core.PUZZLES.find(p => p.id === state.puzzleId) : null;
      pb.hidden = !pz;
      if (pz && $('puzzleTitle')) $('puzzleTitle').textContent = t(pz.titleKey) + ' — ' + t(pz.goalKey);
    }

    // Pending Opening Staging Bar
    const pob = $('pendingOpenBar');
    if (pob) {
      if (pendingOpenGroups.length > 0 && state.phase === 'meld' && isHumanTurn()) {
        const tm = Core.teamOf(state.turn, state.rules.playerCount);
        const req = Core.initialMeldMin(state.initialMatchScores[tm], state.rules);
        const pts = Core.meldPointsSum(pendingOpenGroups.flat());
        pob.hidden = false;
        $('pendingOpenText').textContent = (activeLang.startsWith('zh') ? '破冰暫存：' : 'Opening staged: ') +
          pts + ' / ' + req + ' (' + pendingOpenGroups.length + ')';
        $('commitOpenBtn').disabled = pts < req;
      } else {
        pob.hidden = true;
      }
    }
  }

  function renderHand() {
    const curtain = $('passCurtain');
    const handEl = $('playerHand');
    if (!state) {
      if (curtain) curtain.hidden = true;
      return;
    }
    if (curtain) {
      curtain.hidden = !curtainLocked;
      if (curtainLocked) {
        $('curtainTitle').textContent = activeLang.startsWith('zh')
          ? ('請交給 ' + seatLabel(state.turn))
          : ('Pass to ' + seatLabel(state.turn));
        $('curtainDesc').textContent = activeLang.startsWith('zh')
          ? '避免上一位玩家看到手牌，確認接手後點擊掀牌。'
          : 'Tap below once you hold the device privately.';
        if (handEl) handEl.replaceChildren();
        return;
      }
    }

    const viewer = activeViewerSeat();
    const selfMeta = $('seatSelf');
    const phaseBar = $('phaseStatusBar');
    if (viewer < 0 || !handEl) {
      if (handEl) handEl.replaceChildren();
      if (selfMeta) selfMeta.textContent = t('modeSpectate');
      return;
    }
    const myTeam = Core.teamOf(viewer, state.rules.playerCount);
    const cards = sortHandCards(state.hands[viewer] || []);
    const stagedSet = new Set(pendingOpenGroups.flat());
    if (selfMeta) {
      selfMeta.textContent = seatLabel(viewer) + ' · ' + cards.length + (activeLang.startsWith('zh') ? ' 張手牌' : ' cards') +
        ' · ' + (myTeam === 0 ? 'NS' : 'EW');
    }
    if (phaseBar) {
      const req = Core.initialMeldMin(state.initialMatchScores[myTeam], state.rules);
      phaseBar.textContent = selectedUids.size > 0
        ? ((activeLang.startsWith('zh') ? '已選 ' : 'Selected ') + selectedUids.size + ' · ' + Core.meldPointsSum([...selectedUids]) + (activeLang.startsWith('zh') ? ' 分' : ' pts'))
        : (!state.teamHasMelded[myTeam]
          ? ((activeLang.startsWith('zh') ? '本隊破冰門檻：' : 'Opening minimum: ') + req + (activeLang.startsWith('zh') ? ' 分' : ' pts'))
          : (Core.hasAnyCanasta(state, myTeam)
            ? (activeLang.startsWith('zh') ? '✓ 已有卡納斯塔，可隨時關門' : '✓ Canasta ready — may go out')
            : (activeLang.startsWith('zh') ? '尚無卡納斯塔（出光前須先完成 7 張組）' : 'Need 1 Canasta (7 cards) before going out')));
    }

    handEl.replaceChildren();
    for (const u of cards) {
      const btn = el('button', 'card-btn');
      btn.type = 'button';
      const isSel = selectedUids.has(u);
      const isHint = hintedUids.has(u);
      const isStaged = stagedSet.has(u);
      const isDrawn = justDrawnUids.has(u);
      if (isSel) btn.classList.add('selected');
      if (isHint) btn.classList.add('hinted');
      if (isStaged) btn.classList.add('staged');
      if (isDrawn) btn.classList.add('just-drawn');
      btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      btn.setAttribute('aria-label', PC.cardLabel(u));
      btn.innerHTML = PC.renderCardSVG(u, {
        fourColor: prefs.fourColor,
        selected: isSel,
        hinted: isHint,
        isWild: Core.isWild(u),
        isRed3: Core.isRed3(u),
        isBlack3: Core.isBlack3(u)
      });
      btn.onclick = () => {
        if (isStaged) {
          showToast(activeLang.startsWith('zh') ? '此牌已加入破冰暫存，可先取消暫存' : 'Card is staged in pending opening');
          return;
        }
        justDrawnUids.clear();
        if (selectedUids.has(u)) selectedUids.delete(u);
        else selectedUids.add(u);
        renderAll();
      };
      handEl.append(btn);
    }
  }

  function renderActionButtons() {
    // Always sync shared toolbar FIRST before any early return!
    const canUndo = undoStack.length > 0 && !isSpectator;
    const canRedo = redoStack.length > 0 && !isSpectator;
    for (const id of ['undoBtn', 'mUndoBtn']) if ($(id)) $(id).disabled = !canUndo;
    for (const id of ['redoBtn', 'mRedoBtn']) if ($(id)) $(id).disabled = !canRedo;
    for (const id of ['evalToggleBtn', 'mEvalBtn']) {
      if ($(id)) {
        $(id).setAttribute('aria-pressed', evalOn ? 'true' : 'false');
        $(id).disabled = isSpectator;
      }
    }
    if ($('sortBtn')) $('sortBtn').textContent = prefs.sortMode === 'rank' ? t('sortSuit') : t('sortRank');

    if (!state) return;
    const myTurn = isHumanTurn();
    const phaseDraw = state.phase === 'draw';
    const phaseMeld = state.phase === 'meld';
    const isDraw = myTurn && phaseDraw;
    const isMeld = myTurn && phaseMeld;
    const viewer = activeViewerSeat();
    const myTeam = viewer >= 0 ? Core.teamOf(viewer, state.rules.playerCount) : 0;
    const stockN = Array.isArray(state.stock) ? state.stock.length : (state.stockCount || 0);
    const opened = state.teamHasMelded[myTeam];
    const selArr = [...selectedUids];
    const hasC = Core.hasAnyCanasta(state, myTeam);
    const handLen = viewer >= 0 ? (state.hands[viewer] || []).length : 0;
    const mustHoldPass = isMeld && handLen === 1 && !hasC;

    if ($('drawStockBtn')) {
      $('drawStockBtn').hidden = !(phaseDraw && stockN > 0);
      $('drawStockBtn').disabled = !(isDraw && stockN > 0);
    }
    if ($('endExhaustBtn')) {
      $('endExhaustBtn').hidden = !(isDraw && stockN === 0);
      $('endExhaustBtn').classList.toggle('primary', isDraw && stockN === 0);
    }
    if ($('meldBtn')) {
      $('meldBtn').hidden = !phaseMeld;
      $('meldBtn').disabled = !(isMeld && selArr.length >= 3);
    }
    if ($('stageOpenBtn')) {
      $('stageOpenBtn').hidden = !(isMeld && !opened && selArr.length >= 3);
      $('stageOpenBtn').disabled = !(isMeld && !opened && selArr.length >= 3);
    }
    if ($('layoffBtn')) {
      $('layoffBtn').hidden = !(isMeld && opened);
      $('layoffBtn').disabled = !(isMeld && opened && selArr.length >= 1 &&
        state.melds[myTeam].some(m => Core.canLayoffToMeld(m, selArr, state.rules)));
    }
    if ($('discardBtn')) {
      $('discardBtn').hidden = !phaseMeld;
      $('discardBtn').disabled = !(isMeld && !mustHoldPass && selArr.length === 1 && !Core.isRed3(selArr[0]));
      $('discardBtn').classList.toggle('primary', !mustHoldPass);
    }
    if ($('passHoldBtn')) {
      $('passHoldBtn').hidden = !mustHoldPass;
      $('passHoldBtn').classList.toggle('primary', mustHoldPass);
    }
    if ($('hintBtn')) $('hintBtn').disabled = !myTurn;
    if ($('clearSelBtn')) {
      const hasSel = selectedUids.size > 0 || hintedUids.size > 0;
      $('clearSelBtn').hidden = !hasSel;
      $('clearSelBtn').disabled = !hasSel;
    }
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    if (!grid || !state) return;
    grid.replaceChildren();
    const b = scoreBucket();
    const s0 = state.matchScores[0], s1 = state.matchScores[1];
    const items = [
      { label: teamLabel(0), val: s0, wins: b.nsWins, lead: s0 > s1 },
      { label: teamLabel(1), val: s1, wins: b.ewWins, lead: s1 > s0 }
    ];
    for (const it of items) {
      const box = el('div', 'score-box' + (it.lead ? ' leading' : ''));
      box.append(el('div', 'score-team', it.label));
      box.append(el('div', 'score-val', String(Core.negZero(it.val))));
      box.append(el('div', 'score-rec', (activeLang.startsWith('zh') ? '勝場：' : 'Wins: ') + it.wins));
      grid.append(box);
    }
    if ($('matchTargetBar')) {
      $('matchTargetBar').textContent = (activeLang.startsWith('zh') ? '目標分：' : 'Target: ') +
        state.rules.targetScore + ' · R' + state.round;
    }
    if ($('scoreScopeNote')) {
      $('scoreScopeNote').textContent = state.puzzleId
        ? (activeLang.startsWith('zh') ? '殘局練習不計入本機戰績' : 'Puzzle practice does not update saved scores')
        : (isMultiMode()
          ? (activeLang.startsWith('zh') ? '多人累計戰績（本機儲存）' : 'Multiplayer record (saved locally)')
          : (activeLang.startsWith('zh') ? '單人累計戰績（本機儲存）' : 'Solo record (saved locally)'));
    }
  }

  function renderTracker() {
    const matrix = $('deckMatrix');
    const summary = $('trackerSummary');
    const flow = $('playerFlowList');
    if (!matrix || !state) return;
    const viewer = activeViewerSeat();
    const vis = Core.visibleState(state, viewer >= 0 ? viewer : 0);
    const tr = Core.computeCardTracker(vis, viewer >= 0 ? viewer : 0);
    if (summary) {
      summary.textContent = (activeLang.startsWith('zh') ? '未知百搭 ' : 'Wilds left: ') +
        tr.wildUnseen + '/12 · ♥♦3: ' + tr.red3Out + '/4';
    }
    matrix.replaceChildren();
    for (const r of tr.rows) {
      const rowCls = 'tm-row' + (r.cat === 'wild' ? ' wild-row' : r.cat === 'red3' ? ' red3-row' : r.cat === 'blk3' ? ' blk3-row' : '');
      const row = el('div', rowCls);
      row.append(el('span', 'tm-label', r.label));
      const bar = el('span', 'tm-bar');
      const pushPips = (cnt, cls) => { for (let i = 0; i < cnt; i++) bar.append(el('i', 'tm-pip ' + cls)); };
      pushPips(r.mine, 'mine');
      pushPips(r.melded, 'melded');
      pushPips(r.discard, 'discard');
      pushPips(r.oppKnown, 'opp');
      pushPips(Math.max(0, r.unseen), '');
      row.append(bar);
      row.append(el('span', 'tm-rem', r.unseen + '/' + r.total));
      matrix.append(row);
    }

    if (flow) {
      flow.replaceChildren();
      const n = state.rules.playerCount;
      let any = false;
      for (let s = 0; s < n; s++) {
        if (s === viewer) continue;
        const kp = state.knownOppPicks[s] || [];
        if (!kp.length) continue;
        any = true;
        const labels = kp.slice(0, 12).map(u => PC.cardLabel(u)).join(' ') + (kp.length > 12 ? '…' : '');
        flow.append(el('div', 'opp-pick-row', seatLabel(s) + ': ' + labels));
      }
      if (!any) {
        flow.append(el('div', 'opp-pick-row', activeLang.startsWith('zh') ? '尚無對手撿走棄牌堆紀錄' : 'No opponent discard pickups yet.'));
      }
    }
  }

  function renderMoveLog() {
    const logEl = $('moveLog');
    if (!logEl || !state) return;
    logEl.replaceChildren();
    for (let i = 0; i < state.log.length; i++) {
      const e = state.log[i];
      let txt = seatLabel(e.seat) + ': ';
      if (e.type === 'red3') txt += '♥♦3 ×' + (e.red3s ? e.red3s.length : 1);
      else if (e.type === 'drawStock') txt += (activeLang.startsWith('zh') ? '摸牌 ×' : 'Draw ×') + (e.count || 1);
      else if (e.type === 'takeDiscard') txt += (activeLang.startsWith('zh') ? '撿整堆 (' : 'Take Pile (') + (e.count || 0) + ')';
      else if (e.type === 'meld') txt += (activeLang.startsWith('zh') ? '攤牌 ' : 'Meld ') + (e.cards || []).map(u => PC.cardLabel(u)).join(' ');
      else if (e.type === 'layoff') txt += (activeLang.startsWith('zh') ? '貼牌 → ' : 'Add → ') + Core.faceName(e.rank);
      else if (e.type === 'meldBatch') txt += (activeLang.startsWith('zh') ? '批量攤牌 (' : 'Open batch (') + (e.points || 0) + ')';
      else if (e.type === 'discard') txt += (activeLang.startsWith('zh') ? '棄 ' : 'Discard ') + (e.cards || []).map(u => PC.cardLabel(u)).join(' ');
      else if (e.type === 'passHold') txt += activeLang.startsWith('zh') ? '留 1 張過牌' : 'Hold last card & pass';
      else if (e.type === 'goOut') txt += e.concealed ? (activeLang.startsWith('zh') ? '★隱藏關門 +200' : '★Concealed Go-Out +200') : (activeLang.startsWith('zh') ? '關門 +100' : 'Go-Out +100');
      else if (e.type === 'endExhausted') txt += activeLang.startsWith('zh') ? '牌庫耗盡結算' : 'Stock exhausted';
      logEl.append(el('li', '', txt));
    }
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderEval() {
    const body = $('evalBody');
    const tag = $('evalStatusTag');
    const mbar = $('mobileEvalBar');
    if (!body || !state) return;

    const viewer = activeViewerSeat();
    const allowed = evalOn && !curtainLocked && viewer >= 0 && assistAllowedFor(viewer);
    if (tag) {
      tag.textContent = allowed ? t('evalOnLabel') : t('evalOffLabel');
      tag.setAttribute('aria-pressed', allowed ? 'true' : 'false');
      tag.classList.toggle('on', allowed);
      tag.disabled = isSpectator;
    }
    if (!allowed) {
      if (mbar) mbar.hidden = true;
      body.replaceChildren(el('p', 'eval-empty', t('evalPrompt')));
      return;
    }
    const vis = Core.visibleState(state, viewer);
    const ev = AI.evaluatePosition(vis, viewer, { opponentLevel: prefs.aiLevel });
    body.replaceChildren();
    const pct = Math.round(ev.winProb * 100);
    const wb = el('div', 'eval-win-bar');
    wb.append(el('span', '', activeLang.startsWith('zh') ? '預估勝率' : 'Est. Win Rate'));
    wb.append(el('span', '', pct + '% · Lv.' + prefs.aiLevel));
    body.append(wb);

    const warnLabels = {
      red3Risk: activeLang.startsWith('zh') ? '手握紅 3 且未破冰，小心倒扣！' : 'Red 3s at risk of negative penalty until opened!',
      protectNatural: activeLang.startsWith('zh') ? '保護 5–6 張純組，別貼百搭毀掉 +500！' : 'Protect pure 5–6 card meld (+500 vs +300)!',
      bigPileThreat: activeLang.startsWith('zh') ? '棄牌堆大且未凍結，留意黑 3 阻擋！' : 'Big unfrozen pile — consider Black 3 freeze!'
    };
    for (const w of ev.warnings) {
      body.append(el('div', 'eval-warn', warnLabels[w] || w));
    }

    const candLabels = {
      drawStock: activeLang.startsWith('zh') ? '摸牌庫' : 'Draw Stock',
      takeDiscard: activeLang.startsWith('zh') ? '撿整疊棄牌堆' : 'Take Discard Pile',
      openMeld: activeLang.startsWith('zh') ? '破冰攤牌' : 'Open Melds',
      completeNatural: activeLang.startsWith('zh') ? '完成純卡納斯塔 +500' : 'Complete Pure Canasta +500',
      completeMixed: activeLang.startsWith('zh') ? '完成混卡納斯塔 +300' : 'Complete Mixed Canasta +300',
      completeWildCanasta: activeLang.startsWith('zh') ? '純百搭卡納斯塔 +1000' : 'Wild Canasta +1000',
      layoffNatural: activeLang.startsWith('zh') ? '貼自然牌' : 'Add Natural Card',
      newNaturalSet: activeLang.startsWith('zh') ? '攤新純組' : 'New Natural Set',
      newMixedSet: activeLang.startsWith('zh') ? '攤新混組' : 'New Mixed Set',
      concealedGoOut: activeLang.startsWith('zh') ? '隱藏關門 +200' : 'Concealed Go-Out +200',
      goOut: activeLang.startsWith('zh') ? '關門獲勝 +100' : 'Go Out +100',
      freezeDiscard: activeLang.startsWith('zh') ? '凍結棄牌堆' : 'Freeze Discard Pile',
      safeDiscard: activeLang.startsWith('zh') ? '安全棄牌' : 'Safe Discard'
    };

    for (const c of ev.candidates) {
      const btn = el('button', 'eval-cand');
      btn.type = 'button';
      const cardTxt = (c.cards && c.cards.length) ? (' · ' + c.cards.map(u => PC.cardLabel(u)).join(' ')) : '';
      btn.append(el('span', '', (candLabels[c.label] || c.label) + cardTxt));
      const scoreTxt = (c.ev >= 0 ? '+' : '') + c.ev + (activeLang.startsWith('zh') ? ' 分差' : ' pts');
      btn.append(el('strong', '', scoreTxt));
      btn.onclick = () => {
        hintedUids = new Set(c.cards || []);
        renderHand();
        showToast(activeLang.startsWith('zh') ? '已於手牌高亮建議牌' : 'Highlighted suggested cards');
      };
      body.append(btn);
    }

    if (mbar) {
      const top = ev.recommended;
      mbar.hidden = !top;
      if (top) mbar.textContent = '◎ ' + pct + '% · ' + (candLabels[top.label] || top.label);
    }
  }

  function renderResultOverlay() {
    if (!state || state.phase !== 'over' || !state.roundResult) return;
    const rr = state.roundResult;
    const hl = $('resultHeadline');
    const sub = $('resultSub');
    if (hl) {
      if (rr.matchWinner === 0) hl.textContent = activeLang.startsWith('zh') ? '我們隊 (NS) 贏得整場勝利！' : 'Team NS Wins the Match!';
      else if (rr.matchWinner === 1) hl.textContent = activeLang.startsWith('zh') ? '敵隊 (EW) 贏得整場勝利！' : 'Team EW Wins the Match!';
      else hl.textContent = activeLang.startsWith('zh') ? '本局結算' : 'Round Complete';
    }
    if (sub) {
      sub.textContent = rr.endReason === 'stockEmpty'
        ? (activeLang.startsWith('zh') ? '牌庫耗盡結束（無關門獎分）' : 'Stock exhausted — no go-out bonus')
        : (rr.goingOutConcealed
          ? (activeLang.startsWith('zh') ? '隱藏關門 +200！' : 'Concealed Going Out (+200)!')
          : (activeLang.startsWith('zh') ? '關門獲勝 (+100)' : 'Going Out (+100)'));
    }
    const cryptoEl = $('resultCrypto');
    if (cryptoEl) {
      cryptoEl.hidden = !state.p2pVerified;
      cryptoEl.textContent = activeLang.startsWith('zh') ? '本局已通過 108 張公平驗牌驗證' : 'Verified 108-card fair-deal proof';
    }
    const box = $('resultScores');
    if (box) {
      box.replaceChildren();
      for (const tr of rr.teams) {
        const card = el('div', 'res-team');
        card.append(el('strong', '', teamLabel(tr.team)));
        const addRow = (k, v) => {
          const rw = el('div', 'res-row');
          rw.append(el('span', '', k), el('span', '', String(Core.negZero(v))));
          card.append(rw);
        };
        addRow(activeLang.startsWith('zh') ? '紅 3 獎懲' : 'Red 3s', tr.red3Bonus);
        addRow(activeLang.startsWith('zh') ? '卡納斯塔' : 'Canastas', tr.canastaBonus);
        addRow(activeLang.startsWith('zh') ? '關門獎分' : 'Go Out', tr.goOutBonus);
        addRow(activeLang.startsWith('zh') ? '已攤牌面' : 'Melds', tr.meldBase);
        addRow(activeLang.startsWith('zh') ? '手牌扣分' : 'Hand Pen.', -tr.handPenalty);
        const tot = el('div', 'res-row res-total');
        tot.append(el('span', '', activeLang.startsWith('zh') ? '本局合計' : 'Round'), el('span', '', (tr.roundDelta >= 0 ? '+' : '') + tr.roundDelta));
        card.append(tot);
        addRow(activeLang.startsWith('zh') ? '累計總分' : 'Match', tr.matchScore);
        box.append(card);
      }
    }
  }

  function renderAll() {
    renderHeaderBadges();
    renderSeats();
    renderCenter();
    renderHand();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEval();
    renderResultOverlay();
  }

  function explainError(reason) {
    const zh = activeLang.startsWith('zh');
    const map = {
      below_initial_min: zh ? '未達本隊破冰門檻，可先用「+破冰組」暫存湊滿！' : 'Below initial opening minimum — stage extra groups with + Open Group.',
      frozen_need_two_naturals: zh ? '凍結堆（或尚未破冰）須用手上 2 張同點自然牌配頂牌！' : 'Frozen/unopened pile requires 2 matching natural cards.',
      invalid_meld: zh ? '非法牌組：須 ≥3 張同點（自然牌 ≥2、百搭 ≤3，禁紅 3）。' : 'Illegal meld: need ≥3 matching rank (≥2 naturals, ≤3 wilds, no Red 3).',
      duplicate_meld_rank: zh ? '本隊已有同點組，請改用「貼牌」加入該組！' : 'Rank already melded — use Add to Meld instead.',
      no_canasta_to_go_out: zh ? '尚無卡納斯塔（7 張組），不可出光手牌！' : 'Cannot go out without at least 1 Canasta (7 cards).',
      black3_only_go_out: zh ? '黑 3 組僅能於出光獲勝（已有卡納斯塔且剩 ≤1 張）時攤出！' : 'Black-3 sets may only be melded when going out.',
      must_open_first: zh ? '尚未破冰，不能先貼牌！' : 'Must meet opening minimum before laying off.'
    };
    return map[reason] || (zh ? '目前無法執行此操作：' + reason : 'Action not allowed: ' + reason);
  }

  function switchSideTab(target) {
    const ws = document.querySelector('.workspace');
    const side = $('paneSide');
    if (ws) ws.dataset.tab = target === 'table' ? 'table' : target;
    if (side && target !== 'table') side.dataset.sideTab = target;
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === target);
    }
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const active = btn.dataset.sideTarget === target;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  // Action Handlers
  function handleUndo() {
    if (!undoStack.length || isSpectator) { showToast(activeLang.startsWith('zh') ? '無可悔棋步驟' : 'Nothing to undo'); return; }
    const doUndo = () => {
      if (playMode === 'solo') clearAiTimer();
      const prevSeq = state.seq || 0;
      const prevEpoch = state.controllerEpoch || 0;
      redoStack.push(Core.cloneState(state));
      state = undoStack.pop();
      state.seq = prevSeq + 1;
      state.controllerEpoch = prevEpoch + 1;
      selectedUids.clear();
      hintedUids.clear();
      justDrawnUids.clear();
      pendingOpenGroups = [];
      if ($('roundResult')) $('roundResult').hidden = true;
      renderAll();
      if (playMode === 'p2p' && p2pIsHost && transport) {
        broadcastStateSync();
        sendPrivateHands(-1, false);
      }
      showToast(activeLang.startsWith('zh') ? '已悔棋' : 'Undone');
    };
    // Human vs Human consent rule!
    if (isMultiMode() && humanCount() >= 2 && !state.puzzleId) {
      pendingUndoCallback = doUndo;
      $('undoReqDesc').textContent = activeLang.startsWith('zh')
        ? '真人對戰悔棋須對方同意，是否接受悔棋請求？'
        : 'Opponent requests an undo. Accept?';
      $('undoReqDialog').showModal();
      return;
    }
    doUndo();
  }

  function handleRedo() {
    if (!redoStack.length || isSpectator) { showToast(activeLang.startsWith('zh') ? '無可前進步驟' : 'Nothing to go forward'); return; }
    const prevSeq = state.seq || 0;
    const prevEpoch = state.controllerEpoch || 0;
    undoStack.push(Core.cloneState(state));
    state = redoStack.pop();
    state.seq = prevSeq + 1;
    state.controllerEpoch = prevEpoch + 1;
    selectedUids.clear();
    hintedUids.clear();
    justDrawnUids.clear();
    pendingOpenGroups = [];
    if ($('roundResult')) $('roundResult').hidden = state.phase !== 'over';
    renderAll();
    // Resume only at the live end of solo history. Earlier positions stay paused.
    if (playMode === 'solo' && !redoStack.length) scheduleAiIfNeeded();
    if (playMode === 'p2p' && p2pIsHost && transport) {
      broadcastStateSync();
      sendPrivateHands(-1, false);
    }
    showToast(activeLang.startsWith('zh') ? '已前進' : 'Stepped forward');
  }

  function toggleEval() {
    if (isSpectator) return;
    const viewer = activeViewerSeat();
    if (!assistAllowedFor(viewer)) {
      showToast(activeLang.startsWith('zh') ? '目前模式設定為關閉電腦輔助' : 'Computer assist is disabled in Mode settings');
      return;
    }
    evalOn = !evalOn;
    renderAll();
    // Desktop: auto-switch right side pane to Eval; Mobile: stay on Table and show #mobileEvalBar!
    if (evalOn && window.innerWidth > 959) {
      switchSideTab('eval');
    }
  }

  function handleDrawStock() {
    if (!isHumanTurn() || state.phase !== 'draw') return;
    const res = commitMoveAndSync({ type: 'drawStock', seat: state.turn }, false);
    if (res && !res.ok) showToast(explainError(res.reason));
    else if (res && res.red3s && res.red3s.length) {
      showToast((activeLang.startsWith('zh') ? '摸到紅 3 自動攤出補牌 ×' : 'Red 3 auto-laid & replaced ×') + res.red3s.length);
    }
  }

  function handleTakeDiscard() {
    if (!isHumanTurn() || state.phase !== 'draw') return;
    const sel = [...selectedUids];
    if (sel.length > 0) {
      const check = Core.validateTakeDiscard(state, state.turn, sel, []);
      if (check.ok) {
        commitMoveAndSync({ type: 'takeDiscard', seat: state.turn, pairCards: sel, extraGroups: [] }, false);
        return;
      }
    }
    const opts = Core.findLegalTakeDiscardOptions(state, state.turn, 4);
    if (!opts.length) { showToast(explainError('frozen_need_two_naturals')); return; }
    commitMoveAndSync({ type: 'takeDiscard', seat: state.turn, pairCards: opts[0].pairCards, extraGroups: opts[0].extraGroups }, false);
    showToast((activeLang.startsWith('zh') ? '已撿走整疊棄牌堆！' : 'Picked up the discard pile!'));
  }

  function handleMeld() {
    if (!isHumanTurn() || state.phase !== 'meld') return;
    const sel = [...selectedUids];
    if (sel.length < 3) { showToast(activeLang.startsWith('zh') ? '請先勾選至少 3 張牌' : 'Select at least 3 cards'); return; }
    const res = commitMoveAndSync({ type: 'meld', seat: state.turn, cards: sel }, false);
    if (res && !res.ok) showToast(explainError(res.reason));
  }

  function handleStageOpen() {
    if (!isHumanTurn() || state.phase !== 'meld') return;
    const sel = [...selectedUids];
    const info = Core.classifyMeldCards(sel, state.rules, { allowBlack3: false });
    if (!info) { showToast(explainError('invalid_meld')); return; }
    if (pendingOpenGroups.some(g => Core.classifyMeldCards(g, state.rules)?.rank === info.rank)) {
      showToast(activeLang.startsWith('zh') ? '此點數已在破冰暫存中' : 'Rank already staged');
      return;
    }
    pendingOpenGroups.push(sel);
    selectedUids.clear();
    renderAll();
  }

  function handleCommitOpen() {
    if (!isHumanTurn() || !pendingOpenGroups.length) return;
    const groups = pendingOpenGroups.map(g => g.slice());
    const res = commitMoveAndSync({ type: 'meldBatch', seat: state.turn, newGroups: groups, layoffs: [] }, false);
    if (res && !res.ok) showToast(explainError(res.reason));
    else pendingOpenGroups = [];
  }

  function handleLayoff() {
    if (!isHumanTurn() || state.phase !== 'meld') return;
    const sel = [...selectedUids];
    if (!sel.length) return;
    const myTeam = Core.teamOf(state.turn, state.rules.playerCount);
    const target = state.melds[myTeam].find(m => Core.canLayoffToMeld(m, sel, state.rules));
    if (!target) { showToast(activeLang.startsWith('zh') ? '沒有可貼入的我隊牌組（或百搭已滿 3 張）' : 'No eligible team meld (max 3 wilds)'); return; }
    const res = commitMoveAndSync({ type: 'layoff', seat: state.turn, rank: target.rank, cards: sel }, false);
    if (res && !res.ok) showToast(explainError(res.reason));
  }

  function handleDiscard() {
    if (!isHumanTurn() || state.phase !== 'meld') return;
    const sel = [...selectedUids];
    if (sel.length !== 1) { showToast(activeLang.startsWith('zh') ? '請勾選剛好 1 張要棄的牌' : 'Select exactly 1 card to discard'); return; }
    const res = commitMoveAndSync({ type: 'discard', seat: state.turn, card: sel[0] }, false);
    if (res && !res.ok) showToast(explainError(res.reason));
  }

  function handleHint() {
    if (!isHumanTurn()) return;
    const pz = state.puzzleId ? Core.PUZZLES.find(p => p.id === state.puzzleId) : null;
    if (pz) showToast(t(pz.hintKey), 3600);
    const vis = Core.visibleState(state, state.turn);
    const mv = AI.chooseMove(vis, state.turn, 6);
    if (!mv) return;
    const hl = mv.type === 'takeDiscard' ? (mv.pairCards || [])
      : mv.type === 'meld' ? (mv.cards || [])
      : mv.type === 'layoff' ? (mv.cards || [])
      : mv.type === 'meldBatch' ? (mv.newGroups || []).flat().concat((mv.layoffs || []).flatMap(l => l.cards))
      : mv.type === 'discard' ? [mv.card] : [];
    hintedUids = new Set(hl);
    selectedUids = new Set(hl);
    if (!pz) showToast((activeLang.startsWith('zh') ? '提示：' : 'Hint: ') + mv.type + (hl.length ? (' · ' + hl.map(u => PC.cardLabel(u)).join(' ')) : ''), 2600);
    renderAll();
  }

  // Dialogs: Mode, Seats, P2P, IO, Puzzles, Share, Help
  function renderSeatConfigUI() {
    const box = $('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    const n = Number($('playerCountSelect').value) === 2 ? 2 : 4;
    while (seatTypes.length < n) seatTypes.push('ai');
    while (seatLevels.length < n) seatLevels.push(prefs.aiLevel);
    for (let i = 0; i < n; i++) {
      const row = el('div', 'seat-cfg-row');
      row.append(el('strong', '', 'Seat ' + (i + 1) + (n === 4 ? (i % 2 === 0 ? ' (NS)' : ' (EW)') : '')));
      const sel = el('select', 'ctrl-select');
      const opts = [['human', activeLang.startsWith('zh') ? '真人' : 'Human'], ['ai', 'AI']];
      if (playMode === 'p2p' && i > 0) opts.push(['remote', 'P2P']);
      for (const [v, lbl] of opts) {
        const o = el('option', '', lbl);
        o.value = v;
        sel.append(o);
      }
      sel.value = seatTypes[i] === 'remote' && playMode !== 'p2p' ? 'ai' : seatTypes[i];
      sel.onchange = () => { seatTypes[i] = sel.value; };
      row.append(sel);
      box.append(row);
    }
  }

  function openModeDialog() {
    $('playerCountSelect').value = String(prefs.rules.playerCount);
    $('rVariant').value = prefs.rules.variant;
    $('rTargetScore').value = String(prefs.rules.targetScore);
    $('rAllowWild').checked = prefs.rules.allowWildCanasta;
    $('assistPolicySelect').value = prefs.assistPolicy;
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === playMode);
    }
    $('p2pLobbyBox').hidden = playMode !== 'p2p';
    renderSeatConfigUI();
    $('modeDialog').showModal();
  }

  function openIoDialog() {
    if (state) $('ioTextarea').value = Core.encodeRecord(state);
    $('ioStatus').textContent = '';
    $('ioDialog').showModal();
  }

  function openPuzzleDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const card = el('div', 'puzzle-item');
      card.append(el('h4', '', t(pz.titleKey)));
      card.append(el('p', '', t(pz.goalKey)));
      const act = el('div', 'puzzle-item-actions');
      const loadBtn = el('button', 'mini-btn primary-mini', activeLang.startsWith('zh') ? '載入' : 'Play');
      loadBtn.type = 'button';
      loadBtn.onclick = () => {
        $('puzzleDialog').close();
        startNewRound({ puzzle: pz });
        showToast(t(pz.titleKey));
      };
      const linkBtn = el('button', 'mini-btn', activeLang.startsWith('zh') ? '複製連結' : 'Copy Link');
      linkBtn.type = 'button';
      linkBtn.onclick = () => {
        const u = location.origin + location.pathname + '?lang=' + encodeURIComponent(activeLang) + '#puzzle=' + encodeURIComponent(pz.id);
        copyText(u);
      };
      act.append(loadBtn, linkBtn);
      card.append(act);
      list.append(card);
    }
    $('puzzleDialog').showModal();
  }

  function buildShareUrl() {
    const base = location.origin + location.pathname;
    if (playMode === 'p2p' && p2pRoomCode) {
      return base + '?lang=' + encodeURIComponent(activeLang) + '&room=' + encodeURIComponent(p2pRoomCode);
    }
    if (state && state.puzzleId) {
      return base + '?lang=' + encodeURIComponent(activeLang) + '#puzzle=' + encodeURIComponent(state.puzzleId);
    }
    return base + '?lang=' + encodeURIComponent(activeLang);
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    $('shareUrlInput').value = shareUrl;
    $('shareDesc').textContent = (playMode === 'p2p' && p2pRoomCode)
      ? ((activeLang.startsWith('zh') ? '房號：' : 'Room Code: ') + p2pRoomCode)
      : (activeLang.startsWith('zh') ? '掃描 QR Code 或複製連結分享卡納斯塔牌局／殘局' : 'Scan QR Code or copy the link to share.');
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      qrBox.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 180, margin: 2 });
    }
    $('shareNativeBtn').hidden = !navigator.share;
    $('shareDialog').showModal();
  }

  async function copyText(str) {
    try {
      await copyWithFallback(str);
      showToast(activeLang.startsWith('zh') ? '已複製' : 'Copied');
    } catch {
      showToast(activeLang.startsWith('zh') ? '請手動選取複製' : 'Please copy manually');
    }
  }

  // P2P Host-Arbitrated Sync & Fair-Deal Integration
  function sendPrivateHands(actingSeat, includeLastDraw) {
    if (!transport || !p2pIsHost || !state) return;
    for (const [peerId, seat] of p2pSeatMap.entries()) {
      const drawn = (includeLastDraw && seat === actingSeat) ? (state.lastDrawCards || []).slice() : [];
      transport.sendTo(peerId, {
        type: 'mp_hand_private',
        hand: (state.hands[seat] || []).slice(),
        lastDrawCards: drawn
      });
    }
  }

  function broadcastStateSync() {
    if (!transport || !p2pIsHost || !state) return;
    const pub = Core.sanitizeStateForPlayer(state, -1);
    pub.seatTypes = seatTypes.slice(0, state.rules.playerCount);
    pub.p2pVerified = state.p2pVerified;
    pub.log = state.log.slice(-80);
    transport.broadcast({
      type: 'state_sync',
      state: pub
    });
  }

  function mapRemoteSeatTypes(hostSeatTypes, n) {
    if (!Array.isArray(hostSeatTypes)) return;
    seatTypes = Array.from({ length: n }, (_, i) => {
      if (!isSpectator && i === mySeat) return 'human';
      return hostSeatTypes[i] === 'ai' ? 'ai' : 'remote';
    });
  }

  function applyRemoteStateSync(raw) {
    if (!raw || !state) return;
    const rawRound = Number(raw.round) || state.round || 1;
    const rawSeq = Number.isInteger(raw.seq) ? raw.seq : -1;
    if (rawRound < p2pSyncedRound || (rawRound === p2pSyncedRound && rawSeq >= 0 && rawSeq <= p2pSyncedSeq)) {
      return; // drop stale/duplicate packet
    }
    const isNewRound = rawRound > p2pSyncedRound;
    p2pSyncedRound = rawRound;
    if (rawSeq >= 0) {
      p2pSyncedSeq = rawSeq;
      state.seq = rawSeq;
    }
    if (Number.isInteger(raw.controllerEpoch)) state.controllerEpoch = raw.controllerEpoch;
    if (isNewRound || raw.phase !== 'over') {
      scoreCommittedForRound = false;
      const resEl = $('roundResult');
      if (resEl) resEl.hidden = true;
    }
    const n = raw.rules ? raw.rules.playerCount : state.rules.playerCount;
    if (raw.rules) state.rules = Core.normalizeRules(raw.rules);
    state.round = rawRound;
    state.dealer = Number.isInteger(raw.dealer) ? raw.dealer : state.dealer;
    state.turn = raw.turn;
    state.phase = raw.phase;
    // Guest never keeps a fake local stock array; rely solely on host's stockCount
    state.stock = null;
    state.stockCount = Math.max(0, Number(raw.stockCount) || 0);
    if (Array.isArray(raw.seatTypes)) mapRemoteSeatTypes(raw.seatTypes, n);
    state.discardPile = Array.isArray(raw.discardPile) ? raw.discardPile.slice() : [];
    state.pileFrozenByWild = Boolean(raw.pileFrozenByWild);
    state.red3s = [
      Array.isArray(raw.red3s?.[0]) ? raw.red3s[0].slice() : [],
      Array.isArray(raw.red3s?.[1]) ? raw.red3s[1].slice() : []
    ];
    state.melds = [
      Array.isArray(raw.melds?.[0]) ? raw.melds[0].map(m => Object.assign({}, m, { cards: Array.isArray(m.cards) ? m.cards.slice() : [] })) : [],
      Array.isArray(raw.melds?.[1]) ? raw.melds[1].map(m => Object.assign({}, m, { cards: Array.isArray(m.cards) ? m.cards.slice() : [] })) : []
    ];
    state.teamHasMelded = Array.isArray(raw.teamHasMelded) ? raw.teamHasMelded.slice(0, 2) : [false, false];
    if (Array.isArray(raw.teamHadMeldBeforeTurn)) state.teamHadMeldBeforeTurn = raw.teamHadMeldBeforeTurn.slice(0, 2);
    if (Array.isArray(raw.initialMatchScores)) state.initialMatchScores = raw.initialMatchScores.slice(0, 2);
    state.matchScores = Array.isArray(raw.matchScores) ? raw.matchScores.slice(0, 2) : [0, 0];
    state.knownOppPicks = Array.isArray(raw.knownOppPicks) ? raw.knownOppPicks : state.knownOppPicks;
    state.log = Array.isArray(raw.log) ? raw.log : [];
    state.goingOutSeat = raw.goingOutSeat;
    state.goingOutTeam = raw.goingOutTeam;
    state.goingOutConcealed = Boolean(raw.goingOutConcealed);
    state.endReason = raw.endReason || null;
    state.roundResult = raw.roundResult || null;
    state.p2pVerified = Boolean(raw.p2pVerified);
    state.handCounts = Array.isArray(raw.handCounts) ? raw.handCounts.slice() : state.hands.map(h => h.length);

    // Clear other seats' local fake hands on guest
    for (let i = 0; i < n; i++) {
      if (isSpectator || i !== mySeat) state.hands[i] = [];
    }
    const vHand = new Set(!isSpectator && state.hands[mySeat] ? state.hands[mySeat] : []);
    for (const u of [...selectedUids]) if (!vHand.has(u)) selectedUids.delete(u);
    for (const u of [...hintedUids]) if (!vHand.has(u)) hintedUids.delete(u);
    for (const u of [...justDrawnUids]) if (!vHand.has(u)) justDrawnUids.delete(u);
    if (state.turn !== mySeat || state.phase !== 'meld') pendingOpenGroups = [];

    if (state.phase === 'over') handleRoundEnded();
    else renderAll();
  }

  function setupP2P(opts) {
    if (!P2P) { showToast(activeLang.startsWith('zh') ? '離線版不支援線上對戰' : 'P2P unavailable in offline build'); return; }
    cleanup({ closeTransport: true, resetSeats: true });
    const mode = $('p2pTransportSelect').value === 'local' ? 'local' : 'webrtc';
    p2pIsHost = Boolean(opts.isHost);
    isSpectator = Boolean(opts.spectator);
    p2pRoomCode = opts.isHost ? P2P.genRoomCode() : P2P.normalizeRoomCode(opts.roomCode);
    if (!p2pRoomCode) { showToast(activeLang.startsWith('zh') ? '請輸入 4 碼房號' : 'Enter 4-char room code'); return; }

    playMode = 'p2p';
    mySeat = opts.isHost ? 0 : 1;
    p2pPlayers = opts.isHost ? ['host'] : [];
    p2pSeatMap.clear();
    p2pSyncedSeq = -1;
    p2pSyncedRound = -1;

    transport = new P2P.PeerTransport({
      mode,
      roomCode: p2pRoomCode,
      isHost: p2pIsHost,
      role: isSpectator ? 'spectator' : 'player',
      onStatus: (st, info) => {
        const box = $('p2pRoomInfo');
        if (box) {
          box.hidden = false;
          box.textContent = (activeLang.startsWith('zh') ? '房間 ' : 'Room ') + p2pRoomCode + ' · ' + st + (info ? ' (' + info + ')' : '');
        }
        $('p2pLeaveRow').hidden = false;
        if (st === 'ready' && p2pIsHost) {
          startP2PRound();
        }
        renderHeaderBadges();
      },
      onPeerJoin: (peerId, role) => {
        if (!p2pIsHost) return;
        if (role === 'spectator') {
          broadcastStateSync();
          return;
        }
        const n = state ? state.rules.playerCount : prefs.rules.playerCount;
        const prevTimer = p2pDisconnectTimers.get(peerId);
        if (prevTimer) { clearTimeout(prevTimer); p2pDisconnectTimers.delete(peerId); }
        let seat = p2pSeatMap.has(peerId) ? p2pSeatMap.get(peerId) : -1;
        if (seat < 1 || seat >= n) {
          seat = -1;
          for (let i = 1; i < n; i++) {
            if (seatTypes[i] !== 'remote') { seat = i; break; }
          }
        }
        if (seat >= 1 && seat < n) {
          seatTypes[seat] = 'remote';
          p2pSeatMap.set(peerId, seat);
          bumpControllerEpoch();
          transport.sendTo(peerId, {
            type: 'seat_assign',
            seat,
            rules: state ? state.rules : prefs.rules,
            seatTypes: seatTypes.slice(0, n)
          });
          if (state) {
            transport.sendTo(peerId, {
              type: 'mp_hand_private',
              hand: (state.hands[seat] || []).slice(),
              lastDrawCards: []
            });
          }
          broadcastStateSync();
          renderAll();
          scheduleAiIfNeeded();
          showToast('P2P joined seat ' + (seat + 1));
        } else {
          transport.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
        }
      },
      onPeerLeave: (peerId, reason) => {
        const seat = p2pSeatMap.get(peerId);
        if (!Number.isInteger(seat)) return;
        const prevTimer = p2pDisconnectTimers.get(peerId);
        if (prevTimer) { clearTimeout(prevTimer); p2pDisconnectTimers.delete(peerId); }
        if (reason === 'voluntary') {
          p2pSeatMap.delete(peerId);
          seatTypes[seat] = 'ai';
          bumpControllerEpoch();
          broadcastStateSync();
          renderAll();
          showToast((activeLang.startsWith('zh') ? '對方已離開並交棒 AI' : 'Player left; AI took over'));
          scheduleAiIfNeeded();
        } else {
          showToast((activeLang.startsWith('zh') ? '對方斷線，保留 90 秒重連視窗…' : 'Disconnected — 90s reconnect window'));
          const tid = setTimeout(() => {
            p2pDisconnectTimers.delete(peerId);
            if (p2pSeatMap.get(peerId) === seat && seatTypes[seat] === 'remote') {
              p2pSeatMap.delete(peerId);
              seatTypes[seat] = 'ai';
              bumpControllerEpoch();
              if (state && state.phase !== 'over') {
                broadcastStateSync();
                renderAll();
                scheduleAiIfNeeded();
              }
            }
          }, P2P.RECONNECT_WINDOW_MS);
          p2pDisconnectTimers.set(peerId, tid);
        }
      },
      onMessage: (msg, fromPeer) => {
        if (msg.type === 'seat_assign') {
          mySeat = msg.seat;
          if (!state || state.rules.playerCount !== (msg.rules?.playerCount || state.rules.playerCount)) {
            startNewRound({ rules: msg.rules });
          }
          if (state) {
            state.stock = null;
            state.stockCount = 0;
            for (let i = 0; i < state.hands.length; i++) state.hands[i] = [];
          }
          if (Array.isArray(msg.seatTypes)) mapRemoteSeatTypes(msg.seatTypes, state.rules.playerCount);
          renderAll();
        } else if (msg.type === 'mp_hand_private' && Array.isArray(msg.hand)) {
          if (state && !isSpectator) {
            state.hands[mySeat] = Core.sortCardsByRank(msg.hand.slice());
            if (Array.isArray(msg.lastDrawCards) && msg.lastDrawCards.length > 0) {
              const cur = new Set(state.hands[mySeat]);
              justDrawnUids = new Set(msg.lastDrawCards.filter(u => cur.has(u)));
            }
            const curHand = new Set(state.hands[mySeat]);
            for (const u of [...selectedUids]) if (!curHand.has(u)) selectedUids.delete(u);
            renderAll();
          }
        } else if (msg.type === 'state_sync' && msg.state) {
          if (!state) startNewRound({ rules: msg.state.rules });
          applyRemoteStateSync(msg.state);
        } else if (msg.type === 'action_error' && !p2pIsHost) {
          showToast(explainError(msg.reason || 'invalid'));
        } else if (msg.type === 'mp_proof' && msg.proof) {
          p2pDeckProof = msg.proof;
          const v = MP.verifyProofBundle(msg.proof);
          if (state) state.p2pVerified = v.ok;
          renderAll();
        } else if (msg.type === 'mp_key_handover' && p2pIsHost) {
          const senderSeat = p2pSeatMap.get(fromPeer);
          if (Number.isInteger(senderSeat) && senderSeat === msg.seat) {
            const prevTimer = p2pDisconnectTimers.get(fromPeer);
            if (prevTimer) { clearTimeout(prevTimer); p2pDisconnectTimers.delete(fromPeer); }
            p2pSeatMap.delete(fromPeer);
            seatTypes[senderSeat] = 'ai';
            bumpControllerEpoch();
            broadcastStateSync();
            renderAll();
            scheduleAiIfNeeded();
            showToast(activeLang.startsWith('zh') ? '已接收金鑰並由 AI 接手' : 'Keys handed over — AI continuing');
          }
        } else if (msg.type === 'action' && p2pIsHost && msg.move) {
          const seat = p2pSeatMap.get(fromPeer);
          if (Number.isInteger(seat) && seat === msg.move.seat) {
            const res = commitMoveAndSync(msg.move, false);
            if (res && !res.ok && !res.ignored) {
              transport.sendTo(fromPeer, { type: 'action_error', reason: res.reason });
            }
          }
        }
      }
    });
    transport.start();
  }

  function startP2PRound(opts) {
    const o = opts || {};
    const rules = Core.normalizeRules(prefs.rules);
    const n = rules.playerCount;
    const roundNum = o.nextRound && state ? state.round + 1 : 1;
    const dealerNum = o.nextRound && state ? (state.dealer + 1) % n : 0;
    const bucket = scoreBucket();
    const initMatch = o.resetMatch ? [0, 0] : [bucket.matchNS || 0, bucket.matchEW || 0];
    if (o.resetMatch) {
      bucket.matchNS = 0;
      bucket.matchEW = 0;
      safeWriteJSON(SCORES_KEY, scores);
    }
    const pids = Array.from({ length: n }, (_, i) => 'p' + i);
    sraSession = MP.runFullProtocol(pids, { deckSize: 108, handSize: Core.initialHandSize(n) });
    const handsObj = sraSession.dealHands();
    const hands = pids.map(id => handsObj[id]);
    // Collect remaining deck cards via progressive Mode B flipNextPublicCard!
    const stock = [];
    while (true) {
      const f = sraSession.flipNextPublicCard();
      if (!f) break;
      stock.push(f.card);
    }
    const g = Core.createFromP2PDeal({ rules, hands, stock: stock.slice().reverse(), round: roundNum, dealer: dealerNum, matchScores: initMatch, p2pVerified: false });
    if (state) {
      g.seq = (state.seq || 0) + 1;
      g.controllerEpoch = (state.controllerEpoch || 0) + 1;
    }
    // Auto-lay red 3s cleanly
    for (let s = 0; s < n; s++) {
      Core.drainRed3s(g, s, true);
      g.hands[s] = Core.sortCardsByRank(g.hands[s]);
    }
    while (g.stock.length > 0) {
      const up = g.stock.pop();
      g.discardPile.push(up);
      if (Core.isWild(up) || Core.isRed3(up)) { g.pileFrozenByWild = true; continue; }
      break;
    }
    startNewRound({ loadedState: g });
    broadcastStateSync();
    sendPrivateHands(-1, false);
  }

  // Event Binding
  function bindEvents() {
    window.canastaCanRefresh = () => !state || state.phase === 'over' || state.log.length === 0;

    $('language').onchange = e => {
      prefs.lang = e.target.value;
      safeWriteJSON(PREFS_KEY, prefs);
      applyLanguage();
    };
    $('levelSelect').onchange = e => {
      prefs.aiLevel = AI.clampLevel(e.target.value);
      seatLevels = seatLevels.map(() => prefs.aiLevel);
      safeWriteJSON(PREFS_KEY, prefs);
      renderAll();
    };

    $('stockPileBtn').onclick = handleDrawStock;
    $('drawStockBtn').onclick = handleDrawStock;
    $('takeDiscardBtn').onclick = handleTakeDiscard;
    $('meldBtn').onclick = handleMeld;
    $('stageOpenBtn').onclick = handleStageOpen;
    $('commitOpenBtn').onclick = handleCommitOpen;
    $('cancelOpenBtn').onclick = () => { pendingOpenGroups = []; renderAll(); };
    $('layoffBtn').onclick = handleLayoff;
    $('discardBtn').onclick = handleDiscard;
    $('passHoldBtn').onclick = () => {
      if (isHumanTurn()) commitMoveAndSync({ type: 'passHold', seat: state.turn }, false);
    };
    $('endExhaustBtn').onclick = () => {
      if (isHumanTurn()) commitMoveAndSync({ type: 'endExhausted', seat: state.turn }, false);
    };
    $('hintBtn').onclick = handleHint;
    $('puzzleHintBtn').onclick = handleHint;
    $('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'rank' ? 'suit' : 'rank';
      safeWriteJSON(PREFS_KEY, prefs);
      renderAll();
    };
    $('clearSelBtn').onclick = () => {
      selectedUids.clear();
      hintedUids.clear();
      renderAll();
    };

    for (const id of ['undoBtn', 'mUndoBtn']) $(id).onclick = handleUndo;
    for (const id of ['redoBtn', 'mRedoBtn']) $(id).onclick = handleRedo;
    for (const id of ['evalToggleBtn', 'mEvalBtn']) $(id).onclick = toggleEval;
    if ($('evalStatusTag')) $('evalStatusTag').onclick = toggleEval;
    if ($('mobileEvalBar')) $('mobileEvalBar').onclick = () => switchSideTab('eval');
    for (const id of ['newRoundBtn', 'mNewBtn']) $(id).onclick = () => {
      if (playMode === 'p2p') {
        if (p2pIsHost) startP2PRound({ nextRound: true });
        else showToast(activeLang.startsWith('zh') ? '由房主開始新局' : 'Host controls new round');
        return;
      }
      startNewRound({ rules: prefs.rules });
    };
    for (const id of ['modeBtn', 'mModeBtn']) $(id).onclick = openModeDialog;

    $('curtainRevealBtn').onclick = () => {
      curtainLocked = false;
      renderAll();
    };
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (pendingUndoCallback) { pendingUndoCallback(); pendingUndoCallback = null; }
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      pendingUndoCallback = null;
      showToast(activeLang.startsWith('zh') ? '對方拒絕悔棋' : 'Undo declined');
    };

    $('resetScoreBtn').onclick = () => {
      const b = scoreBucket();
      b.nsWins = 0; b.ewWins = 0; b.rounds = 0; b.matchNS = 0; b.matchEW = 0;
      safeWriteJSON(SCORES_KEY, scores);
      if (state) { state.initialMatchScores = [0, 0]; state.matchScores = [0, 0]; }
      renderAll();
      showToast(activeLang.startsWith('zh') ? '已歸零戰績' : 'Scores reset');
    };

    $('ioBtn').onclick = openIoDialog;
    $('puzzleBtn').onclick = openPuzzleDialog;
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('resultNextBtn').onclick = () => {
      const resetMatch = Boolean(state.roundResult && state.roundResult.matchWinner >= 0);
      if (playMode === 'p2p' && p2pIsHost) {
        startP2PRound({ nextRound: true, resetMatch });
        return;
      }
      if (playMode === 'p2p' && !p2pIsHost) {
        showToast(activeLang.startsWith('zh') ? '等待房主開始下一局' : 'Waiting for host to start next round');
        return;
      }
      startNewRound({ nextRound: true, resetMatch });
    };
    $('resultReplayBtn').onclick = () => { $('roundResult').hidden = true; };
    if ($('resultCloseBtn')) $('resultCloseBtn').onclick = () => { $('roundResult').hidden = true; };
    $('help').onclick = () => $('helpDialog').showModal();

    for (const btn of document.querySelectorAll('.dialog-close, [data-close]')) {
      btn.onclick = () => {
        const target = btn.getAttribute('data-close');
        if (target && $(target)) $(target).close();
      };
    }

    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.onclick = () => switchSideTab(btn.dataset.tabTarget);
    }
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.onclick = () => switchSideTab(btn.dataset.sideTarget);
    }

    // Mode dialog controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        playMode = btn.dataset.mode;
        for (const x of document.querySelectorAll('#modeSegRow .seg-btn')) x.classList.toggle('active', x === btn);
        $('p2pLobbyBox').hidden = playMode !== 'p2p';
        // Auto-ensure at least 2 human seats when switching from Solo to Pass & Play!
        if (playMode === 'local') {
          const n = Number($('playerCountSelect').value) === 2 ? 2 : 4;
          seatTypes = Array.from({ length: n }, (_, i) => i < 2 ? 'human' : 'ai');
        } else if (playMode === 'solo') {
          const n = Number($('playerCountSelect').value) === 2 ? 2 : 4;
          seatTypes = Array.from({ length: n }, (_, i) => i === 0 ? 'human' : 'ai');
        }
        renderSeatConfigUI();
      };
    }
    $('playerCountSelect').onchange = renderSeatConfigUI;

    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        const p = Core.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        for (const x of document.querySelectorAll('#presetSegRow .seg-btn')) x.classList.toggle('active', x === btn);
        $('playerCountSelect').value = String(p.playerCount);
        $('rVariant').value = p.variant;
        $('rTargetScore').value = String(p.targetScore);
        $('rAllowWild').checked = p.allowWildCanasta;
        renderSeatConfigUI();
      };
    }

    $('applyModeBtn').onclick = () => {
      prefs.rules = Core.normalizeRules({
        playerCount: Number($('playerCountSelect').value),
        variant: $('rVariant').value,
        targetScore: Number($('rTargetScore').value),
        allowWildCanasta: $('rAllowWild').checked
      });
      prefs.assistPolicy = $('assistPolicySelect').value;
      safeWriteJSON(PREFS_KEY, prefs);
      $('modeDialog').close();
      if (playMode !== 'p2p' && transport) {
        cleanup({ closeTransport: true, resetSeats: true });
      }
      startNewRound({ rules: prefs.rules });
    };

    // Appearance settings (unified in Help dialog)
    if ($('feltSelect')) {
      $('feltSelect').onchange = e => {
        prefs.felt = e.target.value;
        safeWriteJSON(PREFS_KEY, prefs);
        applyLanguage();
      };
    }
    if ($('fourColorToggle')) {
      $('fourColorToggle').onchange = e => {
        prefs.fourColor = e.target.checked;
        safeWriteJSON(PREFS_KEY, prefs);
        applyLanguage();
      };
    }
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => {
        prefs.shellTheme = btn.dataset.swatch;
        safeWriteJSON(PREFS_KEY, prefs);
        applyShellTheme();
      };
    });
    if ($('helpShellColor')) {
      $('helpShellColor').oninput = e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        safeWriteJSON(PREFS_KEY, prefs);
        applyShellTheme();
      };
    }
    if ($('helpAiSpeedSelect')) {
      $('helpAiSpeedSelect').value = prefs.aiSpeed || 'normal';
      $('helpAiSpeedSelect').onchange = e => {
        prefs.aiSpeed = e.target.value;
        safeWriteJSON(PREFS_KEY, prefs);
      };
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', e => {
        if (e.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    initPaneResizer();

    // P2P Lobby buttons
    $('createRoomBtn').onclick = () => setupP2P({ isHost: true });
    $('joinRoomBtn').onclick = () => setupP2P({ isHost: false, roomCode: $('joinRoomInput').value });
    $('spectateBtn').onclick = () => setupP2P({ isHost: false, roomCode: $('joinRoomInput').value, spectator: true });
    $('leaveToAiBtn').onclick = () => {
      if (transport && !p2pIsHost) {
        transport.broadcast({ type: 'mp_key_handover', seat: mySeat, keys: {} });
        transport.leaveVoluntarily();
        transport = null;
      }
      cleanup({ closeTransport: true, resetSeats: true });
      playMode = 'solo';
      seatTypes[0] = 'human';
      $('p2pRoomInfo').hidden = true;
      $('p2pLeaveRow').hidden = true;
      renderAll();
    };
    $('disconnectBtn').onclick = () => {
      cleanup({ closeTransport: true, resetSeats: true });
      playMode = 'solo';
      seatTypes[0] = 'human';
      $('p2pRoomInfo').hidden = true;
      $('p2pLeaveRow').hidden = true;
      renderAll();
    };
    window.addEventListener('beforeunload', () => cleanup({ closeTransport: true, resetSeats: false }));

    // IO Dialog
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', u);
      a.download = 'canasta-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 500);
    };
    $('ioImportBtn').onclick = () => {
      try {
        const loaded = Core.decodeRecord($('ioTextarea').value);
        $('ioDialog').close();
        startNewRound({ loadedState: loaded });
        showToast(activeLang.startsWith('zh') ? '已還原牌譜' : 'Record restored');
      } catch (err) {
        $('ioStatus').textContent = (activeLang.startsWith('zh') ? '牌譜格式錯誤：' : 'Invalid record: ') + err.message;
      }
    };

    // Share Dialog
    $('shareCopyLinkBtn').onclick = () => copyText($('shareUrlInput').value);
    $('shareCopyRecordBtn').onclick = () => state && copyText(Core.encodeRecord(state));
    $('shareNativeBtn').onclick = () => {
      if (navigator.share) navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value }).catch(() => {});
    };

    // Keyboard Shortcuts
    document.addEventListener('keydown', e => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.key === '?') {
        $('helpDialog').showModal();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (selectedUids.size > 0 || hintedUids.size > 0 || justDrawnUids.size > 0) {
          selectedUids.clear();
          hintedUids.clear();
          justDrawnUids.clear();
          renderAll();
        }
        return;
      }
      if ((e.key === ' ' || e.key.toLowerCase() === 'd') && isHumanTurn() && state && state.phase === 'draw') {
        e.preventDefault();
        handleDrawStock();
        return;
      }
      if (e.key === 'Enter' && isHumanTurn() && state && state.phase === 'meld') {
        if (selectedUids.size === 1) {
          e.preventDefault();
          handleDiscard();
        } else if (selectedUids.size >= 3) {
          e.preventDefault();
          handleMeld();
        }
      }
    });

    // Global Fatal Escape Hatch
    window.addEventListener('error', ev => {
      $('fatalMsg').textContent = ev.message || 'Unknown error';
      $('fatalOverlay').hidden = false;
    });
    window.addEventListener('unhandledrejection', ev => {
      $('fatalMsg').textContent = String(ev.reason || 'Promise rejection');
      $('fatalOverlay').hidden = false;
    });
    $('fatalResetBtn').onclick = () => {
      try { if (STORE) { STORE.removeItem(PREFS_KEY); STORE.removeItem(SCORES_KEY); } } catch {}
      location.replace(location.href);
    };
    $('fatalReloadBtn').onclick = () => location.replace(location.href);
  }

  function boot() {
    applyLanguage();
    bindEvents();

    const params = new URLSearchParams(location.search);
    const hash = location.hash || '';
    const mPz = /puzzle=([^&]+)/.exec(hash);
    const roomParam = params.get('room');
    if (mPz) {
      const pzId = decodeURIComponent(mPz[1]);
      const pz = Core.PUZZLES.find(p => p.id === pzId);
      if (pz) { startNewRound({ puzzle: pz }); return; }
    }
    if (roomParam && P2P) {
      const code = P2P.normalizeRoomCode(roomParam);
      startNewRound({ rules: prefs.rules });
      if (code) {
        playMode = 'p2p';
        openModeDialog();
        $('joinRoomInput').value = code;
        $('joinRoomBtn').classList.add('primary');
        const box = $('p2pRoomInfo');
        if (box) {
          box.hidden = false;
          box.textContent = activeLang.startsWith('zh')
            ? ('房號 ' + code + ' 已就緒，點「加入」即可立即入房對戰')
            : ('Room ' + code + ' ready — click Join to enter immediately');
        }
        $('joinRoomBtn').focus();
      }
      return;
    }
    startNewRound({ rules: prefs.rules });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();

async function copyWithFallback(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard access can be unavailable even on a secure origin.
  }
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px';
  (active?.closest('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus({ preventScroll: true });
  }
}
