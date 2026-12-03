// TV host: owns the game state, draws the board, and talks to the phones.
import {
  createGame, applyAction, publicView, victoryPoints, countPieces, longestConduit, actor,
  RESOURCES, RESOURCE_INFO, PLAYER_COLORS, PLAYER_COLOR_NAMES, COSTS, ITEM_NAMES, WIN_POINTS, LIMITS,
  MIN_PLAYERS, MAX_PLAYERS, BIG_GAME, SUPPLY_OFFSET, LAYOUT_SIZES,
} from './engine.js';
import { renderBoard, esc } from './render.js';
import { iconSvg } from './icons.js';
import { createHost, makeRoomCode, netMode, relayOverride } from './net.js';
import { createSound, MODES, MODE_LABELS } from './sound.js';

// The TV page is worked with Edge's pointer on an Xbox (stick moves it, A
// clicks), and with a mouse and keyboard on a PC; the phones do the rest.
const ON_XBOX = /xbox/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
const TV_HINT = ON_XBOX
  ? 'On the TV: the left stick moves the pointer, A clicks'
  : 'On this screen: click the buttons · M turns the sound off and on';

const SAVE_KEY = 'hexfront:host';
const SOUND_KEY = 'hexfront:sound';
const root = document.getElementById('app');

const app = {
  mode: netMode(),
  room: null,
  net: null,
  seats: [], // { clientId, name, color, conn }
  game: null,
  previews: {}, // pid -> { kind, id, item }
  status: { text: 'Starting…', ok: false },
  notice: null, // { text, at }: recent connection event, shown for a few seconds
  supplyWaitMs: 15000, // how long a supply run waits for an offline phone before skipping it
};
let noticeTimer = null;
let supplySkipTimer = null;

// ---------- persistence ----------

function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      room: app.room,
      mode: app.mode,
      seats: app.seats.map(({ clientId, name, color }) => ({ clientId, name, color })),
      game: app.game,
      savedAt: Date.now(),
    }));
  } catch { /* storage full or blocked: the game still runs */ }
}

function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    // Saves from before the relay existed say 'peer'; they resume fine in the default mode.
    if (s && s.room && (s.mode === app.mode || (s.mode === 'peer' && app.mode === 'auto'))) return s;
  } catch { /* ignore */ }
  return null;
}

// ---------- networking ----------

function openRoom(room) {
  app.room = room;
  app.net = createHost(room, app.mode, {
    onReady: () => render(),
    onMessage,
    onLeave,
    onStatus: (text, ok) => { app.status = { text, ok }; renderStatus(); },
    onNotice: (text) => {
      app.notice = { text, at: Date.now() };
      renderStatus();
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { app.notice = null; renderStatus(); }, 12000);
    },
  });
  render();
}

function send(seat, msg) {
  if (seat.conn) app.net.send(seat.conn, msg);
}

function broadcast() {
  app.seats.forEach((seat, i) => {
    if (!seat.conn) return;
    if (app.game) {
      send(seat, { t: 'state', view: publicView(app.game, i), connected: app.seats.map((s) => !!s.conn) });
    } else {
      send(seat, {
        t: 'lobby',
        room: app.room,
        you: i,
        players: app.seats.map((s) => ({ name: s.name, color: s.color, connected: !!s.conn })),
      });
    }
  });
}

const seatOfConn = (conn) => app.seats.findIndex((s) => s.conn === conn);
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);

function onMessage(conn, msg) {
  if (!msg || typeof msg !== 'object') return;
  // A phone we do not know (for example after the TV page reloaded) is asked to join again.
  if (msg.t !== 'join' && seatOfConn(conn) < 0) {
    app.net.send(conn, { t: 'who' });
    return;
  }
  switch (msg.t) {
    case 'join': return handleJoin(conn, msg);
    case 'start': {
      if (app.game) return;
      if (app.seats.length < MIN_PLAYERS) return app.net.send(conn, { t: 'error', error: `Need at least ${MIN_PLAYERS} players` });
      startGame();
      return;
    }
    case 'leave': {
      const i = seatOfConn(conn);
      if (i < 0 || app.game) return;
      app.seats.splice(i, 1);
      app.seats.forEach((s, k) => { s.color = PLAYER_COLORS[k]; });
      app.net.send(conn, { t: 'left' });
      save(); broadcast(); render();
      return;
    }
    case 'act': {
      const pid = seatOfConn(conn);
      if (pid < 0 || !app.game) return;
      const before = soundSnapshot(app.game, pid);
      const res = applyAction(app.game, pid, msg.action);
      if (!res.ok) { app.net.send(conn, { t: 'error', error: res.error }); return; }
      actionSounds(before, app.game, pid, msg.action);
      delete app.previews[pid];
      checkSupplyRun(before.phase !== 'supply');
      save(); broadcast(); render();
      return;
    }
    case 'preview': {
      const pid = seatOfConn(conn);
      if (pid < 0 || !app.game) return;
      const tgt = msg.target;
      if (tgt && ['vertex', 'edge', 'hex'].includes(tgt.kind) && Number.isInteger(tgt.id)) {
        app.previews[pid] = { kind: tgt.kind, id: tgt.id, item: tgt.item };
      } else {
        delete app.previews[pid];
      }
      renderBoardOnly();
      return;
    }
    case 'newGame': {
      if (seatOfConn(conn) < 0 || !app.game || app.game.phase !== 'gameover') return;
      backToLobby();
      return;
    }
    default:
  }
}

function handleJoin(conn, msg) {
  const clientId = String(msg.clientId || '').slice(0, 40);
  const name = cleanName(msg.name) || 'Player';
  if (!clientId) return;
  let seat = app.seats.find((s) => s.clientId === clientId);
  if (!seat && app.game) {
    // A player whose phone lost its saved id can retake a free seat by using the same name.
    seat = app.seats.find((s) => !s.conn && s.name.toLowerCase() === name.toLowerCase());
    if (seat) seat.clientId = clientId;
  }
  let joinCue = null;
  if (!seat) {
    if (app.game) {
      app.net.send(conn, { t: 'denied', reason: 'A game is already running. To retake a seat, join with the same name as a disconnected player.' });
      return;
    }
    if (app.seats.length >= MAX_PLAYERS) {
      app.net.send(conn, { t: 'denied', reason: `This room already has ${MAX_PLAYERS} players.` });
      return;
    }
    seat = { clientId, name, color: PLAYER_COLORS[app.seats.length], conn: null };
    app.seats.push(seat);
    joinCue = 'join';
  } else if (seat.conn !== conn) {
    joinCue = 'rejoin';
  }
  // Drop any other seat still bound to this connection.
  app.seats.forEach((s) => { if (s !== seat && s.conn === conn) s.conn = null; });
  seat.conn = conn;
  if (!app.game) seat.name = name;
  if (app.game) checkSupplyRun();
  app.net.send(conn, { t: 'joined', seat: app.seats.indexOf(seat) });
  if (joinCue) cue(joinCue);
  save(); broadcast(); render();
}

function onLeave(conn) {
  const i = seatOfConn(conn);
  if (i < 0) return;
  app.seats[i].conn = null;
  delete app.previews[i];
  checkSupplyRun();
  broadcast(); render();
}

// A supply run is optional, so one owed to a player whose phone is offline must not
// stall the table: the TV skips it after a short wait, and at once if they were already gone.
function checkSupplyRun(wasOffline = false) {
  const g = app.game;
  const pid = g && g.phase === 'supply' ? g.supply.pid : null;
  const offline = pid !== null && !app.seats[pid]?.conn;
  if (!offline) {
    clearTimeout(supplySkipTimer);
    supplySkipTimer = null;
    return;
  }
  if (supplySkipTimer) return;
  const skip = () => {
    supplySkipTimer = null;
    const now = app.game;
    if (!now || now.phase !== 'supply' || now.supply.pid !== pid || app.seats[pid]?.conn) return;
    now.log.push({ seq: ++now.seq, text: `${now.players[pid].name} is offline, so their supply run was skipped` });
    applyAction(now, pid, { type: 'endTurn' });
    if (now.log.length > 60) now.log.splice(0, now.log.length - 60);
    cue('turn');
    save(); broadcast(); render();
  };
  supplySkipTimer = setTimeout(skip, wasOffline ? 0 : app.supplyWaitMs);
}

function startGame() {
  app.game = createGame({
    players: app.seats.map((s) => ({ name: s.name, color: s.color })),
    seed: Math.floor(Math.random() * 2 ** 31),
  });
  app.previews = {};
  cue('start');
  save(); broadcast(); render();
}

function backToLobby() {
  app.game = null;
  app.previews = {};
  save(); broadcast(); render();
}

// ---------- rendering ----------

function controllerUrl() {
  const u = new URL('play.html', location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', app.room);
  if (app.mode !== 'auto') u.searchParams.set('net', app.mode);
  const relay = relayOverride();
  if (relay) u.searchParams.set('relay', relay);
  return u.toString();
}

function qrSvg(text) {
  if (typeof window.qrcode !== 'function') return '<div class="qr-missing">QR unavailable</div>';
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: 'Scan to join' });
}

const resIcon = (r) => `<span class="res" style="--rc:${RESOURCE_INFO[r].color};--ri:${RESOURCE_INFO[r].ink}">${iconSvg(r)}</span>`;
const costHtml = (cost) => Object.entries(cost).flatMap(([r, n]) => Array(n).fill(resIcon(r))).join('');

function render() {
  if (!app.room) return;
  if (app.game) renderGame();
  else renderLobby();
  refreshSoundUi();
}

function renderStatus() {
  document.querySelectorAll('[data-status]').forEach((el) => {
    el.textContent = app.status.text;
    el.classList.toggle('ok', app.status.ok);
    el.classList.toggle('warn', !app.status.ok);
  });
  document.querySelectorAll('[data-notice]').forEach((el) => {
    el.textContent = app.notice ? app.notice.text : '';
  });
}

function renderLobby() {
  const url = controllerUrl();
  const big = app.seats.length >= BIG_GAME;
  const slots = Array.from({ length: MAX_PLAYERS }, (_, i) => i).map((i) => {
    const s = app.seats[i];
    if (!s) return `<li class="slot empty"><span class="swatch"></span><span>Open seat</span></li>`;
    return `<li class="slot" style="--pc:${s.color}" title="${PLAYER_COLOR_NAMES[i]}"><span class="swatch"></span><span class="pname">${esc(s.name)}</span>
      ${s.conn ? '' : '<span class="badge">offline</span>'}</li>`;
  }).join('');
  root.innerHTML = `
  <div class="tv lobby">
    <header class="title">
      <h1 class="logo">HEX<span>FRONT</span></h1>
      <p class="tagline">Stake your claims across the asteroid belt</p>
    </header>
    <div class="lobby-grid">
      <section class="card join-card">
        <div class="qr">${qrSvg(url)}</div>
        <div class="join-text">
          <div class="label">Scan with your phone camera, or open</div>
          <div class="url">${esc(url.replace(/^https?:\/\//, '').replace(/\?.*$/, ''))}</div>
          <div class="label">and enter room code</div>
          <div class="room-code">${esc(app.room)}</div>
          <div class="status-text net-status" data-status role="status"></div>
          <div class="notice" data-notice aria-live="polite"></div>
        </div>
      </section>
      <section class="card seats">
        <h2>Players ${app.seats.length}/${MAX_PLAYERS}</h2>
        <ul class="slots">${slots}</ul>
        <button id="startBtn" class="tv-btn primary" ${app.seats.length >= MIN_PLAYERS ? '' : 'disabled'}>Start game</button>
        <p class="hint">${big
    ? `${app.seats.length} players: the belt grows to ${LAYOUT_SIZES.large.tiles} tiles and every turn ends with a supply run.`
    : `${MIN_PLAYERS} to ${MAX_PLAYERS} players. With ${BIG_GAME} or more the belt is bigger.`} Anyone can also tap Start on their phone.</p>
      </section>
    </div>
    <section class="card rules">
      <div class="rules-head">
        <h3>How to win</h3>
        <div class="costs">
          <span>${ITEM_NAMES.conduit} ${costHtml(COSTS.conduit)}</span>
          <span>${ITEM_NAMES.outpost} ${costHtml(COSTS.outpost)}</span>
          <span>${ITEM_NAMES.colony} ${costHtml(COSTS.colony)}</span>
        </div>
      </div>
      <p>First to <b>${WIN_POINTS} points</b>. Outposts score 1, colonies 2, and the longest conduit network (5+) scores 2.
      Dice rolls pay every outpost touching a tile with that number. A roll of 7 sends the raiders: big hands lose half, and the roller moves the raiders to block a tile and steal a card.</p>
      <p>With ${BIG_GAME} or ${MAX_PLAYERS} players the belt grows to ${LAYOUT_SIZES.large.tiles} tiles with ${LAYOUT_SIZES.large.beacons} beacons, and after each turn the player ${SUPPLY_OFFSET} seats on gets a <b>supply run</b>: build and trade with the bank, but no dice and no player trades.
      Tap <b>?</b> on a phone for the full rules.</p>
    </section>
    <footer class="footer">
      <button id="fsBtn" class="tv-btn small">Full screen</button>
      <button id="newRoomBtn" class="tv-btn small">New room code</button>
      ${soundButton()}
      <span class="hint tv-hint">${TV_HINT}</span>
    </footer>
  </div>`;
  renderStatus();
  document.getElementById('startBtn').onclick = () => { if (app.seats.length >= MIN_PLAYERS) startGame(); };
  document.getElementById('fsBtn').onclick = goFullscreen;
  document.getElementById('newRoomBtn').onclick = () => {
    app.net?.close();
    app.seats = [];
    openRoom(makeRoomCode());
    save();
  };
}

function phaseText(g) {
  const cur = g.players[g.current];
  const name = esc(cur.name);
  switch (g.phase) {
    case 'setup': return `${name}: place ${g.setup.step === 'outpost' ? 'an outpost' : 'a conduit'}`;
    case 'roll': return `${name}: roll the dice`;
    case 'main': return `${name}: build, trade, or end turn`;
    case 'discard': {
      const who = Object.keys(g.discards).map((p) => esc(g.players[p].name)).join(', ');
      return `Raid! Waiting for ${who} to dump cards`;
    }
    case 'moveRaider': return `${name}: move the raiders`;
    case 'steal': return `${name}: pick who to raid`;
    case 'supply': return `${esc(g.players[g.supply.pid].name)}: supply run, build or bank trade`;
    default: return '';
  }
}

function diceHtml(g) {
  if (!g.dice) return '<div class="dice idle"><span class="die">?</span><span class="die">?</span></div>';
  const sum = g.dice[0] + g.dice[1];
  return `<div class="dice ${sum === 7 ? 'seven' : ''}"><span class="die">${g.dice[0]}</span><span class="die">${g.dice[1]}</span><span class="sum">= ${sum}</span></div>`;
}

function gainsHtml(g) {
  if (!g.production || g.production.roll === 7) return '';
  const rows = Object.entries(g.production.gains).map(([pid, bag]) => {
    const items = Object.entries(bag).map(([r, n]) => `<span class="gain">+${n}${resIcon(r)}</span>`).join('');
    return `<div class="gain-row" style="--pc:${g.players[pid].color}"><span class="swatch"></span>${esc(g.players[pid].name)} ${items}</div>`;
  }).join('');
  return rows || '<div class="gain-row muted">Nobody produced</div>';
}

function playersHtml(g) {
  const many = g.players.length > 4;
  return g.players.map((p) => {
    const c = countPieces(g, p.id);
    const cards = RESOURCES.reduce((s, r) => s + p.hand[r], 0);
    const isCur = p.id === actor(g) && g.phase !== 'gameover';
    const online = !!app.seats[p.id]?.conn;
    const tag = g.phase === 'supply' && p.id === g.current ? ' <span class="badge turn-done">turn done</span>'
      : g.phase === 'supply' && p.id === g.supply.pid ? ' <span class="badge supply">supply run</span>' : '';
    return `<li class="prow ${isCur ? 'current' : ''}" style="--pc:${p.color}">
      <span class="swatch"></span>
      <span class="pname">${esc(p.name)}${online ? '' : ' <span class="badge">offline</span>'}${tag}</span>
      <span class="vp">${victoryPoints(g, p.id)}</span>
      <span class="pstats">${cards} cards · net ${longestConduit(g, p.id)}${g.longest.holder === p.id ? ' <b class="longest">LONGEST</b>' : ''}${many ? ''
        : ` · ${LIMITS.outpost - c.outpost}/${LIMITS.colony - c.colony}/${LIMITS.conduit - c.conduit} left`}</span>
    </li>`;
  }).join('');
}

function tradeHtml(g) {
  const t = g.trade;
  if (!t) return '';
  const bag = (b) => Object.entries(b).filter(([, n]) => n > 0).map(([r, n]) => `${n}${resIcon(r)}`).join(' ');
  const declined = t.declined.map((p) => esc(g.players[p].name)).join(', ');
  return `<div class="trade-box" style="--pc:${g.players[t.from].color}">
    <div class="trade-title">${esc(g.players[t.from].name)} offers</div>
    <div class="trade-line">${bag(t.give)} <span class="arrow">for</span> ${bag(t.want)}</div>
    ${declined ? `<div class="muted">Declined: ${declined}</div>` : ''}
  </div>`;
}

function previewList(g) {
  return Object.entries(app.previews).map(([pid, p]) => ({ ...p, color: g.players[pid].color }));
}

function boardSvg(g) {
  return renderBoard(g, {
    previews: previewList(g),
    flashRoll: g.phase === 'main' && g.production ? g.production.roll : null,
  });
}

function renderBoardOnly() {
  const el = document.getElementById('board');
  if (el && app.game) el.innerHTML = boardSvg(app.game);
}

function renderGame() {
  const g = app.game;
  const cur = g.players[actor(g)];
  const url = controllerUrl();
  const over = g.phase === 'gameover';
  const many = g.players.length > 4;
  const log = g.log.slice(many ? -4 : -7).reverse().map((l) => `<li>${esc(l.text)}</li>`).join('');
  root.innerHTML = `
  <div class="tv game${many ? ' many' : ''}">
    <main class="board-area">
      <div id="board" class="board">${boardSvg(g)}</div>
      <div class="legend">
        ${RESOURCES.map((r) => `<span>${resIcon(r)} ${RESOURCE_INFO[r].name}</span>`).join('')}
        <span class="sep"></span>
        <span>${ITEM_NAMES.conduit} ${costHtml(COSTS.conduit)}</span>
        <span>${ITEM_NAMES.outpost} ${costHtml(COSTS.outpost)}</span>
        <span>${ITEM_NAMES.colony} ${costHtml(COSTS.colony)}</span>
      </div>
    </main>
    <aside class="side">
      <div class="turn-banner" style="--pc:${cur.color}">
        <div class="turn-label">${g.phase === 'setup' ? 'Setup' : g.phase === 'supply' ? `Turn ${g.turn} · supply run` : `Turn ${g.turn}`}</div>
        <div class="turn-text">${phaseText(g)}</div>
      </div>
      <div class="roll-area">${diceHtml(g)}<div class="gains">${gainsHtml(g)}</div></div>
      <ul class="players">${playersHtml(g)}</ul>
      ${tradeHtml(g)}
      <ol class="log">${log}</ol>
      <div class="mini-join">
        <div class="mini-qr">${qrSvg(url)}</div>
        <div class="mini-text">Rejoin: room <b>${esc(app.room)}</b><br><span class="status-text" data-status></span><br><span class="notice" data-notice></span>
          <div class="side-tools">${soundButton()}</div></div>
      </div>
    </aside>
    ${over ? `<div class="overlay"><div class="winner" style="--pc:${g.players[g.winner].color}">
        <div class="crown">★</div>
        <h1>${esc(g.players[g.winner].name)} wins!</h1>
        <ol class="final">${g.players.slice().sort((a, b) => victoryPoints(g, b.id) - victoryPoints(g, a.id))
          .map((p) => `<li style="--pc:${p.color}"><span class="swatch"></span>${esc(p.name)} <b>${victoryPoints(g, p.id)}</b></li>`).join('')}</ol>
        <div class="row"><button id="againBtn" class="tv-btn primary">Play again</button>${soundButton()}</div>
      </div></div>` : ''}
  </div>`;
  renderStatus();
  const again = document.getElementById('againBtn');
  if (again) again.onclick = backToLobby;
}

// ---------- TV niceties ----------

function goFullscreen() {
  const el = document.documentElement;
  (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
}

let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not supported or not allowed */ }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake);

// ---------- sound ----------
// Music and effects come from js/sound.js and only play on the TV. Browsers start
// audio only after an input on this page (a phone's message doesn't count), so any
// press, click or key here unlocks it; until then a small chip says how.

const sound = createSound();
const cues = {}; // how often each effect was asked for (tests and debugging)
let lastOnMode = 'on'; // what M switches back to
let pressLocked = null; // was the sound still locked when the current press began?
let pressAt = 0;
let absorbedPress = false;
let soundChip = null;

function loadSoundMode() {
  try {
    const m = localStorage.getItem(SOUND_KEY);
    if (MODES.includes(m)) return m;
  } catch { /* storage blocked */ }
  return 'on';
}

function setSoundMode(mode) {
  if (mode !== 'off') lastOnMode = mode;
  sound.setMode(mode);
  try { localStorage.setItem(SOUND_KEY, mode); } catch { /* storage blocked */ }
  if (mode !== 'off') sound.unlock();
  refreshSoundUi();
}

function cue(name, arg) {
  cues[name] = (cues[name] || 0) + 1;
  sound.play(name, arg);
}

const handTotal = (hand) => RESOURCES.reduce((n, r) => n + (hand[r] || 0), 0);

function soundSnapshot(g, pid) {
  return { current: g.current, phase: g.phase, holder: g.longest.holder, hand: handTotal(g.players[pid].hand) };
}

// Effects for an action the engine accepted, worked out from the action and the new state.
function actionSounds(before, g, pid, action) {
  try {
    let lag = 0.35; // when the follow-up cues (winner, longest network, next turn) start
    switch (action.type) {
      case 'build':
        cue(action.item);
        if (action.item === 'colony') lag = 0.5;
        break;
      case 'roll': {
        const sum = g.dice[0] + g.dice[1];
        cue('roll', { sum });
        if (sum === 7) {
          cue('raid', { delay: 0.6 });
        } else {
          const cards = Object.values(g.production.gains).reduce((n, bag) => n + handTotal(bag), 0);
          cue('production', { cards, delay: 0.7 });
        }
        lag = 1.2;
        break;
      }
      case 'discard': cue('discard'); break;
      case 'moveRaider':
        cue('raiders');
        // Only one player next to the raiders: the engine stole straight away.
        if (handTotal(g.players[pid].hand) > before.hand) cue('steal', { delay: 0.5 });
        lag = 0.8;
        break;
      case 'steal': cue('steal'); break;
      case 'bankTrade': cue('bank'); break;
      case 'offerTrade': cue('offer'); break;
      case 'acceptTrade': cue('accept'); break;
      case 'declineTrade':
      case 'cancelTrade': cue('decline'); break;
      case 'endTurn': lag = 0; break;
      default:
    }
    if (g.phase === 'gameover') {
      cue('gameover', { delay: lag });
      return;
    }
    if (g.longest.holder !== before.holder && g.longest.holder !== null) {
      cue('longest', { delay: lag });
      lag += 0.7;
    }
    if (g.current !== before.current || (g.phase === 'supply' && before.phase !== 'supply')) cue('turn', { delay: lag });
  } catch { /* a sound must never break the game */ }
}

function soundButton() {
  return `<button class="tv-btn small sound-btn" data-sound-toggle data-mode="${sound.mode}">${MODE_LABELS[sound.mode]}</button>`;
}

const soundLocked = () => sound.available() && sound.mode !== 'off' && !sound.running();

function refreshSoundUi() {
  document.querySelectorAll('[data-sound-toggle]').forEach((b) => {
    b.textContent = MODE_LABELS[sound.mode];
    b.dataset.mode = sound.mode;
  });
  // The chip lives outside #app so re-renders leave it alone.
  if (!soundChip && document.body) {
    soundChip = document.createElement('div');
    soundChip.className = 'sound-chip';
    soundChip.setAttribute('data-sound-chip', '');
    soundChip.setAttribute('role', 'status');
    soundChip.textContent = ON_XBOX ? 'Press A on the TV to turn on sound' : 'Click or press any key to turn on sound';
    document.body.appendChild(soundChip);
  }
  if (soundChip) soundChip.hidden = !soundLocked();
}

// Any input on the TV page: try to start the audio, until the browser lets it run.
function onGesture(e) {
  if (e.type === 'pointerdown' || e.type === 'keydown') {
    pressLocked = soundLocked();
    pressAt = Date.now();
  }
  if (soundLocked()) sound.unlock();
}
['pointerdown', 'touchend', 'keydown', 'click'].forEach((type) => document.addEventListener(type, onGesture, true));

// The sound button, on every screen (delegated, since renders replace the markup).
document.addEventListener('click', (e) => {
  const btn = e.target && e.target.closest && e.target.closest('[data-sound-toggle]');
  if (!btn) return;
  const locked = Date.now() - pressAt < 1500 && pressLocked !== null ? pressLocked : soundLocked();
  pressLocked = null;
  if (locked && !absorbedPress) {
    // This press is what turns the sound on; later presses change the setting.
    absorbedPress = true;
    sound.unlock();
    refreshSoundUi();
    return;
  }
  setSoundMode(MODES[(MODES.indexOf(sound.mode) + 1) % MODES.length]);
});

// M mutes and unmutes.
document.addEventListener('keydown', (e) => {
  if ((e.key !== 'm' && e.key !== 'M') || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const t = e.target;
  if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
  setSoundMode(sound.mode === 'off' ? lastOnMode : 'off');
});

// Once the page has had an input, browsers let a suspended context resume without a new one.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && soundLocked()) sound.unlock();
});

sound.setMode(loadSoundMode());
if (sound.mode !== 'off') lastOnMode = sound.mode;
sound.onChange = refreshSoundUi;
sound.unlock(); // plays at once where the browser allows autoplay; otherwise the first input does it
refreshSoundUi();

// ---------- boot ----------

function boot() {
  const saved = loadSaved();
  if (saved && (saved.game ? saved.game.phase !== 'gameover' : saved.seats.length > 0)) {
    root.innerHTML = `
    <div class="tv resume">
      <h1 class="logo">HEX<span>FRONT</span></h1>
      <div class="card">
        <h2>${saved.game ? 'A game is still in progress' : 'A lobby is still open'}</h2>
        <p>Room <b>${esc(saved.room)}</b> · ${saved.seats.map((s) => esc(s.name)).join(', ')}${saved.game ? ` · turn ${saved.game.turn}` : ''}</p>
        <div class="row">
          <button id="resumeBtn" class="tv-btn primary">Resume</button>
          <button id="freshBtn" class="tv-btn">Start fresh</button>
        </div>
        <p class="hint">Phones reconnect on their own when you resume.</p>
      </div>
    </div>`;
    document.getElementById('resumeBtn').onclick = () => {
      app.seats = saved.seats.map((s) => ({ ...s, conn: null }));
      app.game = saved.game;
      openRoom(saved.room);
    };
    document.getElementById('freshBtn').onclick = () => {
      localStorage.removeItem(SAVE_KEY);
      openRoom(makeRoomCode());
      save();
    };
    return;
  }
  openRoom(makeRoomCode());
  save();
}

boot();
keepAwake();

// Exposed for automated tests and debugging in the browser console.
window.hexfront = { app, sound, cues };
