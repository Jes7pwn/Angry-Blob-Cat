// wake.js
// ------------------------------------------------------------
// 👂 "Hey cat": talk to the cat without touching anything.
//
//   🎤 microphone ─► 0.1 s bits ─► main.js (local/wakeword.js): "Hey cat"?
//                                      │ no  ─► the bit is forgotten after 1.5 s
//                                      ▼ yes
//        🔔 sound ─► keep the bits until you stop talking (1.2 s of quiet)
//                                      ▼
//        Whisper (stt.mjs) writes it down ─► "Hey cat, what's the weather?"
//                                      ▼ cut off "Hey cat"
//        send("what's the weather?") ─► the cat answers out loud
//
// Everything stays on your PC. The microphone is only open while this is on
// and not paused (the 👂 button in the top bar pauses it).
// ------------------------------------------------------------

const BITS_PER_SECOND = 10;
const KEEP_BEFORE = 15;                    // 1.5 s from before the wake-up, so no word is lost
const WAIT_FOR_WORDS = 5 * BITS_PER_SECOND; // you said "Hey cat" and then nothing
const QUIET_ENDS = 12;                     // 1.2 s of quiet = you're done
const LONGEST = 25 * BITS_PER_SECOND;

// How loud a bit is (0 = silence, 1 = as loud as it gets).
function loudness(bit) {
  let sum = 0;
  for (const v of bit) sum += v * v;
  return Math.sqrt(sum / (bit.length || 1));
}

// Decides when you've finished talking.
//   room = loudness of the last bits before the wake-up, to learn how noisy your room is.
//   next(loudness) → 'wait' | 'done' (you stopped talking) | 'nothing' (you never started)
function endDetector(room = []) {
  const sorted = [...room].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.2)] || 0;
  const talking = Math.max(0.006, noise * 2.5);
  let bits = 0;
  let loud = 0;
  let quiet = 0;
  return {
    next(level) {
      bits++;
      if (level > talking) { quiet = 0; if (bits > 3) loud++; } // the first 0.3 s can be the end of "cat"
      else quiet++;
      if (loud >= 2 && quiet >= QUIET_ENDS) return 'done';
      if (loud < 2 && bits >= WAIT_FOR_WORDS) return 'nothing';
      return bits >= LONGEST ? 'done' : 'wait';
    }
  };
}

// "Hey, Kat. What's the weather?" → "What's the weather?"
// Whisper can spell the phrase its own way, so close spellings count too.
const SAID = {
  cat: "(?:cat|kat|cats|cap|cad|kate|matt|that)",
  neko: "(?:neko|necko|nekko|nico|niko|nikko|neco|nicole|nika|necko's)",
  kitty: "(?:kitty|kiddy|kitties|kiddie|katie)"
};
function stripWake(text, phrase = 'cat') {
  const clean = String(text || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|[♪*]/g, ' ') // "[BLANK_AUDIO]", "(music)"
    .replace(/\s+/g, ' ').trim();
  const re = new RegExp(`^(?:.{0,24}?\\b(?:hey|hay|hi)|\\W*(?:he|a|say))\\b[\\s,.!-]*${SAID[phrase] || SAID.cat}\\b[\\s,.!?…-]*`, 'i');
  const rest = clean.replace(re, '');
  return /[\p{L}\p{N}]/u.test(rest) ? rest : '';
}

const join = (bits) => {
  const all = new Float32Array(bits.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of bits) { all.set(b, at); at += b.length; }
  return all;
};

let on = null;       // { stream, ctx, phrase } while the microphone is open
let run = 0;         // goes up on every start/stop, so an old start can't finish late
let before = [];     // the last 1.5 s: [{ bit, level }]
let capture = null;  // { bits, end } while you're asking something
let working = false; // Whisper is writing your words down
let hooks = {};
let retry = null;

// state: 'off' | 'starting' | 'listening' | 'heard' | 'working' | 'error'
function show(state, note = '') { hooks.onState?.(state, note); }

async function stop() {
  run++;
  clearTimeout(retry);
  const old = on;
  on = null;
  capture = null;
  before = [];
  if (old) {
    old.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); // turns the microphone off
    old.ctx.close().catch(() => {});
  }
  await window.assistant.wakeStop();
}

// Match the settings: { enabled, paused, phrase, sensitivity }.
async function apply(cfg) {
  await stop();
  if (!cfg?.enabled || cfg.paused) { show('off'); return; }
  const mine = run;
  show('starting');
  let stream = null;
  let ctx = null;
  try {
    const r = await window.assistant.wakeStart({ phrase: cfg.phrase, sensitivity: cfg.sensitivity });
    if (mine !== run) return;
    if (!r.ok) throw new Error(r.error);
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule('wake-worklet.js');
    if (mine !== run) throw new Error('stopped');
    const tap = new AudioWorkletNode(ctx, 'wake-tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    tap.port.onmessage = (e) => { if (mine === run) hear(e.data, cfg); };
    ctx.createMediaStreamSource(stream).connect(tap);
    on = { stream, ctx };
    // Microphone unplugged: try again in a bit.
    stream.getTracks().forEach((t) => { t.onended = () => { if (mine === run) lost(cfg, 'The microphone was unplugged.'); }; });
    show('listening', r.label);
    // Get Whisper ready now (the first time it downloads), so your first question doesn't wait for it.
    window.stt?.load({ model: hooks.model?.(), onProgress: (pct) => { if (mine === run && !capture) show('listening', `${r.label} (⬇️ getting the voice model: ${pct}%)`); } })
      .then(() => { if (mine === run && !capture && !working) show('listening', r.label); })
      .catch(() => { /* tried again when you ask something */ });
    on.label = r.label;
  } catch (err) {
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    if (mine === run) lost(cfg, /not ?found|requested device/i.test(`${err.name} ${err.message}`) ? 'No microphone found.' : err.message);
  }
}

function lost(cfg, why) {
  stop().then(() => {
    const mine = run;
    show('error', why);
    retry = setTimeout(() => { if (mine === run) apply(cfg); }, 30000);
  });
}

// One bit of sound (0.1 s) from the microphone.
async function hear(bit, cfg) {
  const mine = run;
  const level = loudness(bit);
  if (capture) {
    capture.bits.push(bit);
    const state = capture.end.next(level);
    if (state !== 'wait') finish(state, cfg);
    return;
  }
  before.push({ bit, level });
  if (before.length > KEEP_BEFORE) before.shift();
  if (working || hooks.blocked?.()) return; // the 🎤 button is using the microphone, or still writing
  const heard = await window.assistant.wakeAudio(Int16Array.from(bit, (v) => Math.max(-1, Math.min(1, v)) * 32767));
  if (!heard || mine !== run || capture || working) return;
  if (hooks.onHeard?.() === false) return; // Settings is open: only testing
  // The room was quiet before you spoke: the oldest bits say how noisy it is.
  capture = { bits: before.map((b) => b.bit), end: endDetector(before.map((b) => b.level)) };
  before = [];
  show('heard');
}

async function finish(state, cfg) {
  const mine = run;
  const { bits } = capture;
  capture = null;
  const listening = () => { if (mine === run) show('listening', on?.label); };
  if (state === 'nothing') { listening(); return; }
  working = true;
  show('working');
  try {
    const text = stripWake(await window.stt.transcribe(join(bits), { model: hooks.model?.() }), cfg.phrase);
    if (mine === run && text) hooks.onText?.(text);
  } catch (err) {
    hooks.onError?.(err.message);
  } finally {
    working = false;
    listening();
  }
}

if (typeof window !== 'undefined') window.wake = { setup: (h) => { hooks = h; }, apply, stop, busy: () => !!capture || working };
if (typeof module !== 'undefined') module.exports = { loudness, endDetector, stripWake };
