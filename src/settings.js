// settings.js
// ------------------------------------------------------------
// Saves and loads your settings (like which model to use) in a
// small JSON file, so they are still there next time you open
// the app.
//
// Where is the file?  Electron gives every app a private folder.
// On Windows it is:  C:\Users\<you>\AppData\Roaming\desktop-assistant\settings.json
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { writeWhole } = require('./secrets');
const { app } = require('electron');

// The values used the very first time, before you change anything.
const isLinux = process.platform === 'linux';
const DEFAULTS = {
  // 🦙 Local AI = llama.cpp's llama-server, started by the app (src/local/llama-server.js).
  // (Ollama was removed in v0.38.)
  //   url         where llama-server listens (9931 = llama.cpp's default)
  //   manage      true = the app starts/stops llama-server; false = you run it yourself
  //   exePath     llama-server.exe ('' = look in PATH and the usual install folders)
  //   modelsDir   your own folder of .gguf models ('' = none, only downloads)
  //   cacheDir    where 📥 downloads go ('' = llama.cpp's default). A folder with "hub" inside works too.
  //   embedRepo   🧠 the memory-search model llama.cpp downloads by itself (src/local/model-catalog.js)
  //   contextSize how much chat the model reads at once (tokens). More = more memory.
  //   modelsMax   how many models may be loaded together (chat + vision + memory search)
  //   extraArgs   more llama-server flags, e.g. "--flash-attn on"
  //   draft       ⚡ speed-up: mode 'off' | 'mtp' (built into Qwen4) | 'guess' (no download) | 'model' (a small helper .gguf
  //               or Hugging Face name in `model`). See src/local/llama-server.js
  llamacpp: { url: 'http://127.0.0.1:9931', manage: true, exePath: '', modelsDir: '', cacheDir: '', embedRepo: 'unsloth/embeddinggemma-2-GGUF:Q8_0', contextSize: 16384, modelsMax: 3, extraArgs: '', draft: { mode: 'off', model: '' } },
  // 🔄 llama.cpp update check (src/local/llama-update.js). Kept outside llamacpp on purpose:
  // changing llamacpp restarts llama-server. check = look once a day; minAgeDays = skip brand-new builds.
  llamaUpdates: { check: true, minAgeDays: 3 },
  model: '',                            // empty = pick the first model llama.cpp has
  hotkey: 'Control+Shift+Space',        // shortcut that shows/hides the window
  startWithWindows: false,             // open quietly (as the buddy) when you log in
  services: { google: true, web: true, obsidian: true, pc: true, code: true, music: true, images: false, system: true, github: false, desk: true, learn: true, mcp: false, control: false, preview3d: true, blender: false, meshy: false, actions: true, skills: true, localmusic: true, agents: true }, // the service linker: which services are on
  obsidian: { vault: '', tasksNote: 'Tasks.md' }, // your vault folder, and where new to-dos go
  // 🎨 Images: ComfyUI on this PC draws pictures.
  //   comfyUrl   where ComfyUI listens (Desktop app 8000, portable 8188)
  //   saveFolder where pictures are saved ('' = Pictures\Angry Blob Cat)
  //   workflow   '' = built-in Z-Image Turbo, or your own "Export (API)" .json
  //   freeVram   unload the chat model while drawing (needed on 24 GB with a big chat model)
  images: { comfyUrl: 'http://127.0.0.1:8000', saveFolder: '', workflow: '', freeVram: true },
  // 🎬 Videos (src/video.js): Wan 2.2 5B in ComfyUI. quality fast = 864×480, hd = 1280×704. gif = also make a .gif
  video: { enabled: true, quality: 'fast', seconds: 4, gif: false, workflow: '' },
  // 🧠 Memory: Soul.md (who the cat is) + Memories.md (facts about you) in your vault ("Angry Blob Cat" folder),
  // and meaning-search (RAG) over your notes with a small embedding model
  // ("embeddinggemma" = the one llama.cpp downloads by itself; see llamacpp.embedRepo).
  memory: { enabled: true, folder: 'Angry Blob Cat', autoRecall: true, indexVault: true, embedModel: 'embeddinggemma', minScore: 0.4, device: 'auto' }, // device: auto | gpu | ram (where the memory-search model runs, see embedInRam in src/local/llama-server.js)
  // ⚡ Speed
  //   keepAlive    keep the chat model loaded this long after answering (no reload wait)
  //   thinking     'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'default' | 'auto' (picked per message, src/thinkpick.js) (gpt-oss, Qwen and other thinking models; see llamacpp.js thinkFields)
  //   lastThinking the level /think goes back to after /nothink
  //   historyLimit only send the newest N messages of a long chat
  //   warmUp       load the model when the app starts
  //   answerMinutes ⏱️ stop an answer that runs longer than this (0 = never; Yes/No time doesn't count). src/timecap.js
  //   toolSteps     🔧 how many times in a row the model may use tools for one message (4-60)
  speed: { keepAlive: '30m', thinking: 'low', lastThinking: 'low', historyLimit: 30, answerMinutes: 15, toolSteps: 24, warmUp: true, style: 'normal', device: 'auto', toolPicking: true }, // style: normal | short | caveman; toolPicking: send only the tools a message needs (src/toolpick.js)
  // device: where the chat model runs. auto = graphics card (steps aside while ComfyUI draws),
  // ram = system RAM on the CPU (slower, leaves the graphics card free). An old 'gpu' = auto.
  // 🧩 Models (src/providers.js). The default is ALWAYS a local model (llama.cpp).
  //   openai  another OpenAI-compatible server (LM Studio :1234, vLLM :8000)
  //   claude  ☁️ optional cloud model; off until you turn it on and save a key (encrypted in claude-key.bin)
  providers: {
    openai: { enabled: false, baseUrl: 'http://127.0.0.1:1234/v1' },
    claude: { enabled: false, effort: 'medium' }   // effort: low | medium | high | xhigh | max
  },
  // ☁️ Cloud services with your own key (src/cloud.js): { openai: { on, effort, filter }, gemini: … }.
  // Nothing is on until you save a key; the keys are encrypted in cloud-<service>-key.bin, never here.
  cloud: {},
  // 🚦 Routing: quickModel answers short everyday messages; fallbackModel is tried when a model fails;
  //   helperModel does the helpers' tasks ('' = the model you're chatting with).
  //   '' = off. Values are model ids as in the drop-down ("unsloth/Qwen3.5-4B-GGUF:UD-Q4_K_XL", "openai:…", "claude:…").
  routing: { quickModel: '', fallbackModel: '', helperModel: '', quickMaxChars: 160 },
  // 🖱️ Computer control (src/local/control.js): the hotkey that stops it at once.
  control: { stopHotkey: 'Control+Shift+Backspace' },
  // 🧩 Slash-command plugins (src/plugins.js): which of your "mode: toggle" plugins are switched on.
  plugins: { on: [] },
  // 📘 Skills (src/skills.js): the ones you switched off, and flagged ones you approved (id -> hash of that version).
  skills: { off: [], approved: {} },
  pcFolders: [],                        // folders the PC tools may look in (and code tools may write in)
  // 🧱 Blender (src/local/blender.js): exePath '' = find it (C:\Program Files\Blender Foundation\…); timeout in seconds per step
  blender: { exePath: '', timeout: 180 },
  // 📁 Where Blender and Meshy save 3D models ('' = Documents\Angry Blob Cat 3D). ☁️ Meshy's key is in meshy-key.bin.
  models3dFolder: '',
  preview3dGpu: 'igpu',                 // 🧊 who draws 3D: 'igpu' (CPU's built-in Radeon/Intel) or 'nvidia'
  codeEditor: 'vscode',                 // 'vscode', 'zed' or 'system' (Windows' default app)
  roam: true,
  // 😺 Moods: focus = hold perfectly still; sleepAfter = minutes before napping (0 = never)
  miniAttach: true,
  spellcheck: true,                     // ✏️ red underlines + right-click fixes in the chat boxes (src/spellcheck.js)
  // 🧑‍💻 Coding coach: teach mode (hints before answers), Python path ('' = find it), run time limit
  coach: { enabled: false, python: '', timeout: 30, level: 'beginner' },
  // 🌐 Browser dashboard (src/dashboard.js): a private web page at http://127.0.0.1:<port>.
  //    lan = also let phones/PCs on your Wi-Fi open it (off: only this PC)
  dashboard: { enabled: false, port: 4815, lan: false },
  // 🔎 Web search, weather and news (src/search.js)
  search: {
    engine: 'duckduckgo',                 // duckduckgo | searxng | brave
    searxngUrl: 'http://127.0.0.1:8080',
    region: 'us-en',
    place: '',                            // your home town, for "what's the weather?"
    units: 'auto',                        // auto | fahrenheit | celsius
    feeds: [
      { name: 'Tech (Hacker News)', url: 'https://hnrss.org/frontpage' },
      { name: 'World (BBC)', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
      { name: 'Tech (The Verge)', url: 'https://www.theverge.com/rss/index.xml' },
      { name: 'Games (PC Gamer)', url: 'https://www.pcgamer.com/rss/' }
    ]
  },
  // ⚡ Strata, the other engine for the chat model (src/local/strata-server.js)
  //   on = you switched to it; model = Strata's "family/model"; modelPath = your own .gguf folder ('' = Strata downloads it)
  //   dataDir = where it keeps its files ('' = its own default); before = your Main model from before the switch
  strata: { on: false, model: '', modelPath: '', dataDir: '', contextSize: 65536, port: 9941, exePath: '', before: '' },
  // 💬 Discord (src/discord.js). The bot token is NOT here: it's encrypted in discord-token.bin.
  discord: {
    enabled: false,
    ownerId: '',            // '' = the person who made the bot (you)
    guests: false,          // let other people chat with the cat (chat only, never your PC)
    guestDMs: false,        //   ...also in DMs (otherwise only @mentions in your server)
    guestFiles: false,      //   ...and read their attachments
    guestImages: false,     //   ...and use /draw
    channels: [],           // server channels where @mentions work ([] = all)
    alerts: { actions: true, onlyAway: true, gpuTemp: 85, diskFree: 10, briefing: '' },
    presence: { enabled: false, appId: '', imageKey: 'cat', stateText: 'Grumpy but helpful' }
  },                     // 📎 button in the floating cat's mini chat
  buddy: { focus: false, sleepAfter: 3, idleMoods: true, reactions: true, size: 1, clickAction: 'ask' }, // size: floating buddy scale, 0.75-4
  // clickAction: what clicking the floating buddy does: 'ask' (a small menu) | 'mini' | 'full' | 'max' (chat window maximized)
  // 🏠 The nook (src/nook.js): open = it was showing, so show it at the next start; onTop = stay in front of other windows;
  // height in pixels; x, y = its place (null = bottom right). The room itself is in nook\design.json.
  nook: { open: false, onTop: false, height: 760, x: null, y: null },
  // 🐾 Cat cursor mode (src/petcursor.js): the buddy turns into a 3D cat that follows your mouse.
  //   on = the cat is out (it comes back at the next start); animal 'auto' = the same as `character`, or 'cat' | 'skunk'
  //   size 0.6-2; reactions = swat, hold on, roll and dizzy; paw = a paw instead of the arrow (Windows); hotkey '' = none
  petCursor: { on: false, animal: 'auto', size: 1, reactions: true, paw: false, hotkey: 'Control+Shift+Alt+C' },
  // 👀 The model that looks at pictures you attach (gpt-oss can't see). '' = off,
  // 'auto' = the chat model if it can see (Qwen-VL .gguf + mmproj), else any model that can
  vision: { model: 'auto', keepAlive: '5m' },                           // let the floating cat scoot around when idle
  // Notifications and sounds
  alerts: {
    notifyReplies: true,   // Windows notification when an answer finishes while you're away
    notifyActions: true,   // Windows notification when an action finishes (draft, file, task...)
    sound: true,           // play sound effects at all
    volume: 0.6,
    events: { reply: true, notify: true, action: true, error: true, wake: true }
  },
  // The character's voice.
  //   style 'babble' = cute animal gibberish made from tiny letter sounds (built in, no download)
  //   style 'words'  = real words, read by a Windows voice
  //   style 'piper'  = your own voice: piperModel = path to name.onnx (name.onnx.json next to it),
  //                    piperExe = your own piper.exe (empty = the one "Get Piper engine" downloads)
  // pitch 0 = the character's own pitch. shorten = babble only the first and last letter of each word.
  voice: { speak: false, style: 'babble', name: '', rate: 1, pitch: 0, shorten: false, piperModel: '', piperExe: '' },
  // 🐱 Voice lines: your own clips in %APPDATA%\desktop-assistant\voice-lines\<cue>\ (src/local/voicelines.js).
  //   enabled  = play them on moods (petting, grabbing...) and for *mrrp* in spoken answers
  //   cooldown = the same clip plays at most once per this many seconds (no spam)
  voiceLines: { enabled: true, cooldown: 20 },
  // 🎶 My music: your own music folder (played in your normal player; downloads go to its Downloads subfolder)
  localMusic: { folder: '' },
  // Voice input (speech-to-text, runs on your PC)
  // engine 'windows' = Windows dictation (Win+H), 'whisper' = Whisper model on this PC (the only one on Linux)
  voiceInput: { enabled: true, autoSend: true, engine: isLinux ? 'whisper' : 'windows', model: 'onnx-community/whisper-base' },
  // 👂 Wake word (src/renderer/wake.js): "Hey cat" → it listens → it answers
  //   phrase 'cat' | 'neko' | 'kitty',  sensitivity 'low' | 'normal' | 'high'
  //   speak  = say those answers out loud, even when "Read answers aloud" is off
  //   paused = the 👂 button: the microphone is closed until you click it again
  wake: { enabled: false, paused: false, phrase: 'cat', sensitivity: 'normal', speak: true },
  // 🎨 Look (Theme tab): fonts, bubbles, spacing, glass, background picture. See src/renderer/look.js.
  look: {},
  theme: null,                          // colors from the theme editor (null = default preset)
  themePreset: 'Midnight Blob',
  cookiesLocked: false,                 // 🍪 old website sign-ins were written again, encrypted (main.js lockOldSecrets)
  weakKeysTold: false,                  // 🐧 you were told once that this PC has no keyring to lock keys with
  character: 'cat',                     // which animal: 'cat' or 'skunk'
  systemPrompt:
    'You are a chibi blob desktop buddy who is secretly a very helpful personal assistant on the user\'s ' +
    `${isLinux ? 'Linux' : 'Windows'} PC. Stay in character a little, but always be kind and genuinely helpful. ` +
    'Give clear, step-by-step answers. Put the most useful tip first. ' +
    'When explaining code, explain what each part does in plain words.'
};

// ---------- 🔁 Moving off Ollama (v0.38) ----------
// Settings from before v0.38 can still name Ollama models ("gpt-oss:20b") or Ollama itself.
// Once, on load, we clean them up and remember what they were, so Settings → 🦙 Models can
// show "your old model ─► its llama.cpp twin, 📥 Download":
//
//   localBackend / ollamaUrl          ─► removed
//   "ollama:" prefix                  ─► removed (llama.cpp finds the closest name)
//   quick / backup = an Ollama name   ─► off ('') until you pick a llama.cpp model
//   vision = an Ollama name           ─► 'auto'
//   main model = an Ollama name       ─► kept: llama.cpp uses the closest name it has
//   memory model = another Ollama one ─► 'embeddinggemma' (downloaded by llama.cpp)
// An Ollama name has a tag after a colon and no "/" ("gpt-oss:20b", "qwen3-vl:8b").
const isOllamaName = (v) => /^[\w.-]+:[\w.-]+$/.test(String(v || '')) && !/^(openai|claude|llamacpp|cloud-[a-z]+):/.test(String(v));
function migrateFromOllama(saved) {
  const had = saved.localBackend !== undefined || saved.ollamaUrl !== undefined;
  const from = {};
  const strip = (v) => String(v || '').replace(/^ollama:/, '');
  const touch = (obj, key, label, to) => {
    if (!obj || !obj[key]) return;
    const old = obj[key];
    const clean = strip(old);
    if (isOllamaName(clean) || clean !== old) {
      from[label] = clean;
      obj[key] = to === undefined ? clean : to;
    }
  };
  touch(saved, 'model', 'chat');
  touch(saved.routing, 'quickModel', 'quick', '');
  touch(saved.routing, 'fallbackModel', 'backup', '');
  touch(saved.routing, 'helperModel', 'helpers', '');
  touch(saved.vision, 'model', 'vision', 'auto');
  if (isOllamaName(strip(saved.memory?.embedModel))) {
    from.memory = saved.memory.embedModel; saved.memory.embedModel = 'embeddinggemma';
  }
  if (!had && !Object.keys(from).length) return false;
  delete saved.localBackend;
  delete saved.ollamaUrl;
  if (Object.keys(from).length) saved.ollamaMigration = { from, at: new Date().toISOString() };
  return true;
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// ---------- 🛟 A settings file that can't be lost ----------
//   save ─► the good file is copied to settings.json.bak
//        ─► the new one is written to settings.json.tmp, then renamed (all or nothing)
//   load ─► settings.json ─ broken or missing? ─► settings.json.bak ─ also? ─► defaults
const readJson = (file) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return isGroup(v) ? v : null; } catch { return null; } };
const isGroup = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function write(next) {
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (readJson(file)) { try { fs.copyFileSync(file, `${file}.bak`); } catch { /* no backup this time */ } }
  const text = JSON.stringify(next, null, 2);
  try {
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
  } catch { fs.writeFileSync(file, text); } // another program holds the file (virus scanner): write it directly
}

// Read settings from disk. If the file is missing or broken, use the backup, then the defaults.
function load() {
  try {
    const saved = readJson(settingsPath()) || readJson(`${settingsPath()}.bak`);
    if (!saved) return { ...DEFAULTS };
    // "localhost" can mean the IPv6 address ::1 in Node.js, but llama-server listens on
    // 127.0.0.1 by default, so "localhost" can fail even while it runs. Use the number.
    if (saved.llamacpp?.url) saved.llamacpp.url = String(saved.llamacpp.url).replace(/\/\/localhost(?=[:/]|$)/i, '//127.0.0.1');
    // 🚦 Crosswalk was removed: drop its old saved settings so they don't linger.
    delete saved.crosswalk;
    if (saved.services) delete saved.services.crosswalk;
    // 🎮 'cpu' (v0.39.1) drew the WHOLE app in software and left the main window blank on Windows: back to built-in graphics.
    if (saved.preview3dGpu !== undefined && !['igpu', 'nvidia'].includes(saved.preview3dGpu)) saved.preview3dGpu = 'igpu';
    // 🔁 Ollama is gone: clean up its names once and save, so this only happens one time.
    if (migrateFromOllama(saved)) {
      try { write(saved); } catch { /* read-only: clean up again next time */ }
    }
    // saved values win over defaults; services are merged so new ones get their default
    return { ...DEFAULTS, ...saved, services: { ...DEFAULTS.services, ...(saved.services || {}) },
      obsidian: { ...DEFAULTS.obsidian, ...(saved.obsidian || {}) },
      alerts: { ...DEFAULTS.alerts, ...(saved.alerts || {}), events: { ...DEFAULTS.alerts.events, ...(saved.alerts?.events || {}) } },
      images: { ...DEFAULTS.images, ...(saved.images || {}) },
      video: { ...DEFAULTS.video, ...(saved.video || {}) },
      voice: { ...DEFAULTS.voice, ...(saved.voice || {}) },
      voiceLines: { ...DEFAULTS.voiceLines, ...(saved.voiceLines || {}) },
      localMusic: { ...DEFAULTS.localMusic, ...(saved.localMusic || {}) },
      memory: { ...DEFAULTS.memory, ...(saved.memory || {}) },
      speed: { ...DEFAULTS.speed, ...(saved.speed || {}) },
      llamacpp: { ...DEFAULTS.llamacpp, ...(saved.llamacpp || {}) },
      strata: { ...DEFAULTS.strata, ...(saved.strata || {}) },
      llamaUpdates: { ...DEFAULTS.llamaUpdates, ...(saved.llamaUpdates || {}) },
      buddy: { ...DEFAULTS.buddy, ...(saved.buddy || {}) },
      nook: { ...DEFAULTS.nook, ...(saved.nook || {}) },
      petCursor: { ...DEFAULTS.petCursor, ...(saved.petCursor || {}) },
      vision: { ...DEFAULTS.vision, ...(saved.vision || {}) },
      search: { ...DEFAULTS.search, ...(saved.search || {}) },
      coach: { ...DEFAULTS.coach, ...(saved.coach || {}) },
      blender: { ...DEFAULTS.blender, ...(saved.blender || {}) },
      dashboard: { ...DEFAULTS.dashboard, ...(saved.dashboard || {}) },
      providers: {
        openai: { ...DEFAULTS.providers.openai, ...(saved.providers?.openai || {}) },
        claude: { ...DEFAULTS.providers.claude, ...(saved.providers?.claude || {}) }
      },
      routing: { ...DEFAULTS.routing, ...(saved.routing || {}) },
      control: { ...DEFAULTS.control, ...(saved.control || {}) },
      plugins: { ...DEFAULTS.plugins, ...(saved.plugins || {}) },
      skills: { ...DEFAULTS.skills, ...(saved.skills || {}) },
      discord: { ...DEFAULTS.discord, ...(saved.discord || {}),
        alerts: { ...DEFAULTS.discord.alerts, ...(saved.discord?.alerts || {}) },
        presence: { ...DEFAULTS.discord.presence, ...(saved.discord?.presence || {}) } },
      wake: { ...DEFAULTS.wake, ...(saved.wake || {}) },
      voiceInput: { ...DEFAULTS.voiceInput, ...(saved.voiceInput || {}), ...(isLinux ? { engine: 'whisper' } : {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}

// 🔐 Before v0.74 the Brave Search key was in settings.json. `keep(key)` saves it encrypted; only
// when that worked is it taken out of settings.json AND its backup.
function moveKeyOut(keep) {
  const found = [settingsPath(), `${settingsPath()}.bak`].map((file) => ({ file, s: readJson(file) }))
    .filter(({ s }) => s?.search && 'braveKey' in s.search);
  const key = found.map(({ s }) => s.search.braveKey).find(Boolean);
  if (key) keep(key);
  for (const { file, s } of found) {
    delete s.search.braveKey;
    writeWhole(file, JSON.stringify(s, null, 2));
  }
}

// Merge new values into the current settings and write them to disk.
// A group ({ speed: { thinking } }) is merged too, so saving one value never drops its neighbors.
// Colors and look are whole sets: those are replaced.
const WHOLE = ['theme', 'look'];
function save(changes) {
  const before = load();
  if (changes.search?.braveKey !== undefined) { // 🔐 keys belong in src/secrets.js, never in this file
    const { braveKey, ...search } = changes.search;
    changes = { ...changes, search };
  }
  const next = { ...before, ...changes };
  for (const [k, v] of Object.entries(changes)) {
    if (!WHOLE.includes(k) && isGroup(v) && isGroup(before[k])) next[k] = { ...before[k], ...v };
  }
  // 💭 Remember the last real thinking level, so /think can go back to it after /nothink.
  if (changes.speed) {
    const t = next.speed.thinking;
    next.speed = { ...next.speed, lastThinking: t && t !== 'off' ? t : (changes.speed.lastThinking || before.speed.lastThinking || 'low') };
  }
  write(next);
  return next;
}

module.exports = { moveKeyOut, load, save, DEFAULTS, migrateFromOllama };
