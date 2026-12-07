// voice.js
// ------------------------------------------------------------
// Everything you HEAR, plus the microphone:
//
//   1. Sound effects   window.voice.playSound('reply')
//   2. Talking         window.voice.speak(text)   (Windows' own voices)
//   3. Microphone      window.voice.startListening() / stopListening()
//
// Talking uses the "Web Speech" voices that come with Windows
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
  const v0 = override || s.voice;
  const who = character || s.character;
  if (!window.speechSynthesis || (!force && !s.voice.speak)) return;
  stopSpeaking();
  const words = speakable(text);
  if (!words) return;
  const u = new SpeechSynthesisUtterance(words);
  const v = voices().find((x) => x.name === v0.name);
  if (v) u.voice = v;
  u.rate = v0.rate || 1;
  u.pitch = v0.pitch || CHARACTER_PITCH[who] || 1;
  u.onstart = () => onTalk(true);
  u.onend = () => onTalk(false);
  u.onerror = () => onTalk(false);
  speechSynthesis.speak(u);
}

function stopSpeaking() {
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

window.voice = {
  refresh,
  playSound,
  speak,
  stopSpeaking,
  voices,
  setTalkHandler: (fn) => { onTalk = fn; },
  startListening,
  stopListening,
  isListening,
  CHARACTER_PITCH
};
