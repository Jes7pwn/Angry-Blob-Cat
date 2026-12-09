// discord-presence.js
// ------------------------------------------------------------
// 🎮 Rich Presence: your Discord profile shows what the cat is doing,
// like a game would:
//
//    ┌──────────────────────────────────┐
//    │ 🐱  Playing Angry Blob Cat       │
//    │     🎨 Drawing your picture      │   <- details (what it's doing)
//    │     😼 grumpy but helpful        │   <- state
//    │     12:04 elapsed                │
//    └──────────────────────────────────┘
//
// It talks to the Discord APP running on this PC (a local connection,
// no bot or token needed). It uses your Discord application's id, which
// the bot fills in automatically, or you can paste it in Settings.
// Discord allows about 1 update every 15 seconds, so changes are batched.
// ------------------------------------------------------------

let RPC = null;
let client = null;
let ready = false;
let started = Date.now();
let pending = null;
let lastSent = 0;
let timer = null;
let retry = null;
let appId = '';

let ctx = { settings: null };
function configure(c) { ctx = { ...ctx, ...c }; }
const cfg = () => ctx.settings.load().discord.presence;

async function connect() {
  clearTimeout(retry);
  if (!cfg().enabled || !appId) return;
  if (client) return;
  RPC = RPC || require('@xhayper/discord-rpc');
  client = new RPC.Client({ clientId: appId, transport: { type: 'ipc' } });
  client.on('ready', () => { ready = true; started = Date.now(); flush(true); });
  client.on('disconnected', () => { ready = false; client = null; retry = setTimeout(connect, 60000); });
  try {
    await client.login();
  } catch {
    // Discord isn't open on this PC: try again in a minute.
    ready = false;
    client = null;
    retry = setTimeout(connect, 60000);
  }
}

async function disconnect() {
  clearTimeout(retry);
  clearTimeout(timer);
  if (client) { try { await client.user?.clearActivity(); await client.destroy(); } catch { /* gone */ } }
  client = null;
  ready = false;
}

function flush(force = false) {
  clearTimeout(timer);
  if (!ready || !pending) return;
  const wait = 15000 - (Date.now() - lastSent);
  if (wait > 0 && !force) { timer = setTimeout(() => flush(true), wait); return; }
  lastSent = Date.now();
  const p = pending;
  client.user?.setActivity({
    details: p.details.slice(0, 120),
    state: p.state.slice(0, 120),
    startTimestamp: started,
    largeImageKey: cfg().imageKey || undefined, // upload a picture named like this under Rich Presence → Art Assets
    largeImageText: 'Angry Blob Cat',
    instance: false
  }).catch(() => {});
}

// Called whenever the buddy's state changes.
function update({ state, label, music }) {
  if (!cfg().enabled) return;
  const details = music ? `🎵 ${music}` : state === 'idle' ? (label || '😼 Napping on your desktop') : label || 'Thinking…';
  const next = { details, state: cfg().stateText || 'Grumpy but helpful' };
  if (pending && pending.details === next.details && pending.state === next.state) return;
  pending = next;
  flush();
}

function setAppId(id) {
  const next = String(id || cfg().appId || '').trim();
  if (next === appId) return;
  appId = next;
  disconnect().then(connect);
}

async function restart() {
  appId = String(cfg().appId || appId || '').trim();
  await disconnect();
  await connect();
}

const status = () => ({ connected: ready, appId });

module.exports = { configure, update, setAppId, restart, disconnect, status };
