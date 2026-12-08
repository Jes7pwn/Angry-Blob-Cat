// voice.js
// ------------------------------------------------------------
// Everything you HEAR, plus the microphone:
//
//   1. Sound effects   window.voice.playSound('reply')
//   2. Talking         window.voice.speak(text)   (Windows' own voices)
//   3. Microphone      window.voice.startListening() / stopListening()
//
// Talking has two styles:
//   babble -> cute animal gibberish (babble.js), the default
//   words  -> real words with the "Web Speech" voices that come with Windows
// (Settings -> Time & language -> Speech has more to download).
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
function speakable(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' (I put some code on screen.) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links: read the words, not the address
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[*_~#]/g, '')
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
  if (v0.style !== 'words' && window.babble) {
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

  // Real words: a Windows voice.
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

function isSpeaking() {
  return !!(window.speechSynthesis?.speaking || window.babble?.isSpeaking());
}

function stopSpeaking() {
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
  setTalkHandler: (fn) => { onTalk = fn; },
  startListening,
  stopListening,
  isListening,
  CHARACTER_PITCH
};
