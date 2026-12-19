// voice.js
// ------------------------------------------------------------
// Everything you HEAR, plus the microphone:
//
//   1. Sound effects   window.voice.playSound('reply')
//   2. Talking         window.voice.speak(text)   (Windows' own voices)
//   3. Microphone      window.voice.startListening() / stopListening()
//
// Talking has three styles:
//   babble -> cute animal gibberish (babble.js), the default
//   words  -> real words with the "Web Speech" voices that come with Windows
//             (Settings -> Time & language -> Speech has more to download)
//   piper  -> your own voice: a Piper .onnx model, run by piper.exe on your PC
//             (src/local/piper.js). If it can't speak, the Windows voice takes over.
// Each character has its own pitch: the cat is higher, the skunk lower.
// ------------------------------------------------------------

const CHARACTER_PITCH = { cat: 1.35, skunk: 0.8 };

let settingsCache = null;
async function cfg() {
  if (!settingsCache) settingsCache = await window.assistant.getSettings();
  return settingsCache;
}
// Call after Settings are saved, so we read the new values.
function refresh() { settingsCache = null; soundCache.clear(); }

// ---------- 1. Sound effects ----------

const soundCache = new Map();

async function playSound(name, { force = false, volume } = {}) {
  const s = await cfg();
  if (!force && (!s.alerts.sound || !s.alerts.events[name])) return;
  if (!soundCache.has(name)) soundCache.set(name, await window.assistant.getSound(name));
  const audio = new Audio(soundCache.get(name));
  audio.volume = Math.min(1, Math.max(0, volume ?? s.alerts.volume));
  audio.play().catch(() => { /* blocked or broken file: stay quiet */ });
}

// ---------- 2. Talking (text-to-speech) ----------

// Turn Markdown into something nice to listen to.
//
//   ```code blocks```        -> "(I put some code on screen.)"
//   `npm` / `Settings`       -> read (short plain words)
//   `C:\x\y.js` / `a=b;`     -> "that" (code-ish bits are skipped)
//   https://… / C:\… / ~/…  -> "a link" / "a file path"
//   😺 → ✅ ; \ { } < > …     -> dropped, so voices don't say "semicolon, backslash"
//   & -> "and",  1/2 stays a number,  "-" between words stays
const CODEY = /[\\/{}()[\]<>;=|$^~*#@`"]|::|=>|->|\w\.\w+\(|^[-.]\w|_\w/;

// Number punctuation survives the clean-up (marked, then put back).
const NUM_MARK = { '/': '\uE000', ':': '\uE001', '.': '\uE002', ',': '\uE003' };
const NUM_BACK = { '\uE000': '/', '\uE001': ':', '\uE002': '.', '\uE003': ',' };

function inlineCode(text) {
  const t = text.trim();
  if (!t) return ' ';
  // Short, plain words (a command, a button name) are fine to read.
  if (t.length <= 24 && !CODEY.test(t)) return t;
  return 'that';
}

function speakable(md) {
  return String(md || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?(```|$)/g, ' (I put some code on screen.) ')
    .replace(/~~~[\s\S]*?(~~~|$)/g, ' (I put some code on screen.) ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' (I put a formula on screen.) ')
    .replace(/`([^`]+)`/g, (_, c, at, all) => {
      const said = inlineCode(c);
      // "the `--flag` option" -> "the option", not "the that option"
      if (said === 'that' && /\b(the|a|an|this|that|your|my|its|our)\s*$/i.test(all.slice(0, at))) return ' ';
      return ` ${said} `;
    })
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links: read the words, not the address
    .replace(/<\/?[a-z][^>]*>/gi, ' ') // html tags
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' a link ')
    .replace(/(?:^|\s)[A-Za-z]:\\(?:[^\s\\]+(?: [^\s\\]+)*\\)+[^\s\\]*/g, ' a file path ')
    .replace(/(?:^|\s)(?:[A-Za-z]:\\|\\\\|~\/|\.{1,2}\/|\/(?:home|usr|mnt|etc|tmp|var|opt)\/)\S*/g, ' a file path ')
    .replace(/\b[\w.-]+@[\w-]+\.[\w.]+\b/g, ' an email address ')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d{1,3}[.)]\s+/gm, '') // "1. Click Save" -> "Click Save"
    .replace(/\s*(?:->|=>|→|⇒)\s*/g, ', then ')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-=*_]{3,}\s*$/gm, ' ')
    .replace(/\|/g, ', ')
    .replace(/\s&\s/g, ' and ')
    .replace(/(\d)\s*%/g, '$1 percent')
    // Line ends become pauses, so list items don't run together.
    .replace(/([^\s.!?,:;])\s*\n+/g, '$1. ')
    // Pauses: ; : — – ( ) [ ] become commas, … a full stop.
    .replace(/[;:](?=\s|$)/g, ',')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*[()[\]]\s*/g, ', ')
    .replace(/…/g, '.')
    // Keep letters (any language), numbers and normal punctuation; drop the rest
    // (emojis, arrows, slashes, brackets, semicolons, backslashes…).
    .replace(/(\d)([/:.,])(?=\d)/g, (_, d, c) => d + NUM_MARK[c]) // 1/2, 10:30, 3.5, 1,000
    .replace(/[^\p{L}\p{N}\p{M}\s.,!?'’\-\uE000-\uE003]/gu, ' ')
    .replace(/[\uE000-\uE003]/g, (m) => NUM_BACK[m])
    .replace(/\s+-+\s+/g, ', ')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/([.,!?])[.,!?]+/g, '$1')
    .replace(/^[.,\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function voices() {
  return window.speechSynthesis ? speechSynthesis.getVoices() : [];
}

let onTalk = () => {}; // lets the buddy move its mouth while speaking

// override / character: used by Settings' "Test voice" to try values before saving.
async function speak(text, { force = false, override = null, character = null } = {}) {
  const s = await cfg();
  const v0 = { ...s.voice, ...(override || {}) };
  const who = character || s.character;
  const pitch = v0.pitch || CHARACTER_PITCH[who] || 1;
  if (!force && !s.voice.speak) return;
  stopSpeaking();
  const words = speakable(text);
  if (!words) return;

  // Animal babble (babble.js): made right here, follows the letters.
  if (v0.style !== 'words' && v0.style !== 'piper' && window.babble) {
    window.babble.speak(words, {
      pitch,
      speed: v0.rate || 1,
      shorten: !!v0.shorten,
      volume: Math.min(1, Math.max(0, s.alerts.volume + 0.2)),
      onStart: () => onTalk(true),
      onEnd: () => onTalk(false)
    });
    return;
  }

  // Your own voice: Piper.
  if (v0.style === 'piper') {
    const r = await speakPiper(words, v0);
    if (r.ok || r.stopped) return r;
    console.warn('Piper voice failed, using the Windows voice:', r.error);
    speakWindows(words, v0, pitch);
    return r; // { ok: false, error } so "Test voice" can show why
  }

  speakWindows(words, v0, pitch);
  return { ok: true };
}

// Real words: a Windows voice.
function speakWindows(words, v0, pitch) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(words);
  const v = voices().find((x) => x.name === v0.name);
  if (v) u.voice = v;
  u.rate = v0.rate || 1;
  u.pitch = pitch;
  u.onstart = () => onTalk(true);
  u.onend = () => onTalk(false);
  u.onerror = () => onTalk(false);
  speechSynthesis.speak(u);
}

// ---------- Piper: your own voice ----------
//
//   "Hi! I'm Neko. How are you?"
//      -> sentences: ["Hi! I'm Neko.", "How are you?"]
//      -> piper makes sentence 1 -> plays it, while piper makes sentence 2
//   So the voice starts after the first sentence, not after the whole answer.

let piperRun = 0;        // bumps on stop, so an old answer stops talking
let piperAudio = null;   // the <audio> playing right now

function sentences(text) {
  const parts = text.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [text];
  const out = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    // Glue very short bits together, and cut very long ones at commas.
    if (out.length && (out[out.length - 1].length < 40 || p.length < 12) && out[out.length - 1].length + p.length < 240) out[out.length - 1] += ` ${p}`;
    else if (p.length > 400) out.push(...(p.match(/.{1,300}(?:[,;:]\s|\s|$)/g) || [p]).map((x) => x.trim()).filter(Boolean));
    else out.push(p);
  }
  return out;
}

function playClip(url, run) {
  return new Promise((resolve) => {
    if (run !== piperRun) return resolve(false);
    const audio = new Audio(url);
    piperAudio = audio;
    audio.volume = Math.min(1, Math.max(0, (settingsCache?.alerts?.volume ?? 0.6) + 0.2));
    const end = (ok) => { if (piperAudio === audio) piperAudio = null; resolve(ok); };
    audio.onended = () => end(true);
    audio.onerror = () => end(false);
    audio.onpause = () => { if (!audio.ended) end(false); };
    audio.play().catch(() => end(false));
  });
}

async function speakPiper(words, v0) {
  const run = ++piperRun;
  const parts = sentences(words);
  const override = { piperModel: v0.piperModel, piperExe: v0.piperExe, rate: v0.rate };
  const make = (i) => window.assistant.piperSay(parts[i], override);
  let next = make(0);
  let talking = false;
  try {
    for (let i = 0; i < parts.length; i++) {
      const r = await next;
      if (run !== piperRun) return { ok: true, stopped: true };
      if (!r?.ok) return talking ? { ok: true } : { ok: false, error: r?.error || 'Piper did not answer.' };
      if (i + 1 < parts.length) next = make(i + 1); // make the next sentence while this one plays
      if (!talking) { talking = true; onTalk(true); }
      const played = await playClip(r.audio, run);
      if (!played) return { ok: true, stopped: run !== piperRun };
    }
    return { ok: true };
  } finally {
    if (talking && run === piperRun) onTalk(false);
  }
}

function isSpeaking() {
  return !!(window.speechSynthesis?.speaking || window.babble?.isSpeaking() || piperAudio);
}

function stopSpeaking() {
  piperRun++;
  if (piperAudio) { piperAudio.pause(); piperAudio = null; }
  window.babble?.stop();
  if (window.speechSynthesis) speechSynthesis.cancel();
  onTalk(false);
}

// ---------- 3. Microphone (speech-to-text) ----------
//
//   startListening()  -> asks Windows for the mic, starts recording
//   stopListening()   -> stops, converts the audio to 16 kHz,
//                        and sends it to Whisper (stt.mjs) -> text

let recorder = null;
let chunks = [];

async function startListening() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.start();
}

function isListening() {
  return recorder?.state === 'recording';
}

async function stopListening({ onProgress } = {}) {
  if (!recorder) return '';
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.stop();
  await done;
  recorder.stream.getTracks().forEach((t) => t.stop()); // turn the mic off
  recorder = null;

  const blob = new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' });
  // Decode and resample to 16,000 samples per second (what Whisper expects).
  const ctx = new AudioContext({ sampleRate: 16000 });
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
  const samples = audio.getChannelData(0);
  ctx.close();
  if (samples.length < 16000 * 0.3) return ''; // shorter than 0.3 s: nothing said

  const s = await cfg();
  if (!window.stt) throw new Error('Voice input is still loading. Try again in a moment.');
  return window.stt.transcribe(samples, { model: s.voiceInput.model, onProgress });
}

// ---------- 4. Windows dictation (Win+H) ----------
//
//   dictate(box)  -> focuses the box, main.js presses Win+H
//                 -> Windows types your words into the box
//   autoSend: once words stop arriving for 2.5 seconds, onSend() runs
//
let dictating = null; // { box, timer, stop }

function isDictating() { return !!dictating; }

function stopDictating() {
  if (!dictating) return;
  clearTimeout(dictating.timer);
  clearTimeout(dictating.giveUp);
  dictating.box.removeEventListener('input', dictating.onInput);
  dictating = null;
}

async function dictate(box, { autoSend = true, onSend, onError, onEnd } = {}) {
  stopDictating();
  stopSpeaking();
  box.focus();
  const startValue = box.value;
  const state = { box };
  state.onInput = () => {
    clearTimeout(state.timer);
    // Words stopped arriving for 2.5 s: you're done talking.
    state.timer = setTimeout(() => {
      if (!box.value.trim() || box.value === startValue) return;
      stopDictating();
      if (autoSend) onSend?.(); else onEnd?.();
    }, 2500);
  };
  box.addEventListener('input', state.onInput);
  state.giveUp = setTimeout(() => { stopDictating(); onEnd?.(); }, 120000); // stop watching after 2 minutes
  dictating = state;
  const r = await window.assistant.startDictation();
  if (!r.ok) { stopDictating(); onError?.(r.error); }
  box.focus();
}

window.voice = {
  dictate,
  isDictating,
  stopDictating,
  refresh,
  playSound,
  speak,
  stopSpeaking,
  isSpeaking,
  voices,
  sentences,
  speakable,
  setTalkHandler: (fn) => { onTalk = fn; },
  startListening,
  stopListening,
  isListening,
  CHARACTER_PITCH
};
