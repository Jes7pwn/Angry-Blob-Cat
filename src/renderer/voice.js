// voice.js
// ------------------------------------------------------------
// Everything you HEAR, plus the microphone:
//
//   1. Sound effects   window.voice.playSound('reply')
//   2. Talking         window.voice.speak(text)   (Windows' own voices)
//   2b. Voice lines    window.voice.playCue('purr')  (your own clips, voice-lines\purr\)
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
function refresh() { settingsCache = null; soundCache.clear(); cueList = null; }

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

// ---------- Voice lines: your own clips ("Mrrp") ----------
//
//   voice-lines\purr\*.wav  ─► playCue('purr')   when you pet the cat
//   voice-lines\mrrp\*.wav  ─► "Fine. *mrrp* I'll do it."
//                              = say "Fine." ─► play mrrp clip ─► say "I'll do it."
//   The same cue plays at most once per 20 s (Settings), so petting isn't a noise machine.
//   Clips in an answer skip that wait: the cat put them there on purpose.

let cueList = null;      // { purr: ['purr1.wav'], ... } from main.js, re-read every minute
let cueListAt = 0;
const cueLast = new Map(); // cue -> when it last played
let cueAudio = null;     // the clip playing right now (Stop stops it)

async function cues() {
  if (!cueList || Date.now() - cueListAt > 60000) {
    cueList = (await window.assistant.voiceLines?.()) || {};
    cueListAt = Date.now();
  }
  return cueList;
}

// Plays one random clip of a cue. Resolves true when it played (wait: when it has finished).
async function playCue(name, { force = false, cooldown = true, wait = false, run = null } = {}) {
  const s = await cfg();
  const vl = s.voiceLines || {};
  if (!force && vl.enabled === false) return false;
  const cue = String(name || '').toLowerCase();
  if (!(await cues())[cue]) return false;
  const now = Date.now();
  if (cooldown && !force && now - (cueLast.get(cue) || 0) < (vl.cooldown ?? 20) * 1000) return false;
  cueLast.set(cue, now);
  const c = await window.assistant.voiceLineClip(cue);
  if (!c?.url || (run !== null && run !== talkRun)) return false;
  const audio = new Audio(c.url);
  audio.volume = Math.min(1, Math.max(0, (s.alerts?.volume ?? 0.6) + 0.2));
  if (run !== null) cueAudio = audio;
  const finished = new Promise((resolve) => {
    const end = (ok) => { if (cueAudio === audio) cueAudio = null; resolve(ok); };
    audio.onended = () => end(true);
    audio.onerror = () => end(false);
    audio.onpause = () => { if (!audio.ended) end(false); };
  });
  try { await audio.play(); } catch { if (cueAudio === audio) cueAudio = null; return false; }
  return wait ? finished : true;
}

// A mood's clip (purr, grabbed, greet...). Stays quiet while the cat is talking,
// and right after another clip, so two moods at once don't talk over each other.
let lastMoodCue = 0;
async function moodCue(name) {
  if (isSpeaking() || Date.now() - lastMoodCue < 1500) return false;
  const known = await cues().catch(() => ({}));
  if (!known[String(name || '').toLowerCase()]) return false;
  lastMoodCue = Date.now();
  return playCue(name);
}

// "Hmph. *mrrp* Done." -> [{ text: 'Hmph.' }, { cue: 'mrrp' }, { text: 'Done.' }]
// Only names that have a voice-lines folder count; *anything else* stays text.
// Tags: *mrrp*  or  [mrrp]
function splitCues(text, known) {
  const out = [];
  const src = String(text || '');
  const re = /\*{1,2}([a-z0-9][a-z0-9_-]{0,31})\*{1,2}|\[([a-z0-9][a-z0-9_-]{0,31})\](?!\()/gi;
  let at = 0;
  for (const m of src.matchAll(re)) {
    const cue = (m[1] || m[2]).toLowerCase();
    if (!known || !known[cue]) continue;
    if (m.index > at) out.push({ text: src.slice(at, m.index) });
    out.push({ cue });
    at = m.index + m[0].length;
  }
  if (at < src.length) out.push({ text: src.slice(at) });
  return out;
}

// override / character: used by Settings' "Test voice" to try values before saving.
let saying = ''; // what the cat is saying right now (wake.js must not wake up from its own voice)
const isSaying = (words) => isSpeaking() && words.test(saying);

async function speak(text, { force = false, override = null, character = null } = {}) {
  const s = await cfg();
  const v0 = { ...s.voice, ...(override || {}) };
  const who = character || s.character;
  const pitch = v0.pitch || CHARACTER_PITCH[who] || 1;
  if (!force && !s.voice.speak) return;
  stopSpeaking();
  saying = String(text || '');
  const run = talkRun;
  const known = s.voiceLines?.enabled === false ? {} : await cues().catch(() => ({}));
  if (run !== talkRun) return { ok: true, stopped: true };
  const parts = splitCues(text, known)
    .map((p) => (p.cue ? p : { text: speakable(p.text) }))
    .filter((p) => p.cue || p.text);
  if (!parts.length) return;

  let style = v0.style === 'words' || v0.style === 'piper' ? v0.style : window.babble ? 'babble' : 'words';
  let result = { ok: true };
  for (const part of parts) {
    if (run !== talkRun) return { ok: true, stopped: true };
    if (part.cue) {
      onTalk(true);
      await playCue(part.cue, { cooldown: false, wait: true, run });
      if (run === talkRun) onTalk(false);
      continue;
    }
    if (style === 'babble') {
      await window.babble.speak(part.text, {
        pitch,
        speed: v0.rate || 1,
        shorten: !!v0.shorten,
        volume: Math.min(1, Math.max(0, s.alerts.volume + 0.2)),
        onStart: () => onTalk(true),
        onEnd: () => onTalk(false)
      });
    } else if (style === 'piper') {
      // Your own voice: Piper. If it can't speak, the Windows voice takes over.
      const r = await speakPiper(part.text, v0, run);
      if (r.stopped) return r;
      if (!r.ok) {
        console.warn('Piper voice failed, using the Windows voice:', r.error);
        result = r; // { ok: false, error } so "Test voice" can show why
        style = 'words';
        await speakWindows(part.text, v0, pitch, run);
      }
    } else {
      await speakWindows(part.text, v0, pitch, run);
    }
  }
  return result;
}

// Real words: a Windows voice. Resolves when it has finished (or was stopped).
let windowsDone = null;
function speakWindows(words, v0, pitch, run = talkRun) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis || run !== talkRun) return resolve();
    const u = new SpeechSynthesisUtterance(words);
    const v = voices().find((x) => x.name === v0.name);
    if (v) u.voice = v;
    u.rate = v0.rate || 1;
    u.pitch = pitch;
    const end = () => { if (windowsDone === end) windowsDone = null; onTalk(false); resolve(); };
    windowsDone = end;
    u.onstart = () => onTalk(true);
    u.onend = end;
    u.onerror = end;
    speechSynthesis.speak(u);
  });
}

// ---------- Piper: your own voice ----------
//
//   "Hi! I'm Neko. How are you?"
//      -> sentences: ["Hi! I'm Neko.", "How are you?"]
//      -> piper makes sentence 1 -> plays it, while piper makes sentence 2
//   So the voice starts after the first sentence, not after the whole answer.

let talkRun = 0;         // bumps on stop, so an old answer stops talking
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
    if (run !== talkRun) return resolve(false);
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

async function speakPiper(words, v0, run = talkRun) {
  const parts = sentences(words);
  const override = { piperModel: v0.piperModel, piperExe: v0.piperExe, rate: v0.rate };
  const make = (i) => window.assistant.piperSay(parts[i], override);
  let next = make(0);
  let talking = false;
  try {
    for (let i = 0; i < parts.length; i++) {
      const r = await next;
      if (run !== talkRun) return { ok: true, stopped: true };
      if (!r?.ok) return talking ? { ok: true } : { ok: false, error: r?.error || 'Piper did not answer.' };
      if (i + 1 < parts.length) next = make(i + 1); // make the next sentence while this one plays
      if (!talking) { talking = true; onTalk(true); }
      const played = await playClip(r.audio, run);
      if (!played) return { ok: true, stopped: run !== talkRun };
    }
    return { ok: true };
  } finally {
    if (talking && run === talkRun) onTalk(false);
  }
}

function isSpeaking() {
  return !!(window.speechSynthesis?.speaking || window.babble?.isSpeaking() || piperAudio || cueAudio);
}

function stopSpeaking() {
  talkRun++;
  if (piperAudio) { piperAudio.pause(); piperAudio = null; }
  if (cueAudio) { cueAudio.pause(); cueAudio = null; }
  window.babble?.stop();
  if (window.speechSynthesis) speechSynthesis.cancel();
  windowsDone?.();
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
  isSaying,
  voices,
  sentences,
  speakable,
  splitCues,
  playCue,
  moodCue,
  cues,
  setTalkHandler: (fn) => { onTalk = fn; },
  startListening,
  stopListening,
  isListening,
  CHARACTER_PITCH
};
