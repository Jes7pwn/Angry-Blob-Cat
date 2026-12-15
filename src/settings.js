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
const { app } = require('electron');

// The values used the very first time, before you change anything.
const DEFAULTS = {
  // 🦙 Local AI: the program on this PC that runs the models (src/localai.js).
  //   'llamacpp' (default) = llama.cpp's llama-server, started by the app (src/local/llama-server.js)
  //   'ollama'             = Ollama (its own tray app)
  localBackend: 'llamacpp',
  // llama.cpp settings
  //   url         where llama-server listens
  //   manage      true = the app starts/stops llama-server; false = you run it yourself
  //   exePath     llama-server.exe ('' = look in PATH and the usual install folders)
  //   modelsDir   your folder of .gguf models ('' = llama.cpp's download cache)
  //   contextSize how much chat the model reads at once (tokens). More = more memory.
  //   modelsMax   how many models may be loaded together (chat + vision + memory search)
  //   extraArgs   more llama-server flags, e.g. "--flash-attn on"
  llamacpp: { url: 'http://127.0.0.1:8080', manage: true, exePath: '', modelsDir: '', contextSize: 16384, modelsMax: 3, extraArgs: '' },
  ollamaUrl: 'http://127.0.0.1:11434', // where Ollama listens on your PC
  model: '',                            // empty = pick the first model the Local AI has
  hotkey: 'Control+Shift+Space',        // shortcut that shows/hides the window
  startWithWindows: false,             // open quietly (as the buddy) when you log in
  services: { google: true, web: true, obsidian: true, pc: true, code: true, music: true, images: false, system: true, github: false, desk: true, learn: true, mcp: false, control: false, preview3d: true }, // the service linker: which services are on
  obsidian: { vault: '', tasksNote: 'Tasks.md' }, // your vault folder, and where new to-dos go
  // 🎨 Images: ComfyUI on this PC draws pictures.
  //   comfyUrl   where ComfyUI listens (Desktop app 8000, portable 8188)
  //   saveFolder where pictures are saved ('' = Pictures\Angry Blob Cat)
  //   workflow   '' = built-in Z-Image Turbo, or your own "Export (API)" .json
  //   freeVram   unload the chat model while drawing (needed on 24 GB with gpt-oss:20b)
  images: { comfyUrl: 'http://127.0.0.1:8000', saveFolder: '', workflow: '', freeVram: true },
  // 🎬 Videos (src/video.js): Wan 2.2 5B in ComfyUI. quality fast = 864×480, hd = 1280×704. gif = also make a .gif
  video: { enabled: true, quality: 'fast', seconds: 4, gif: false, workflow: '' },
  // 🧠 Memory: Personality.md + Memories.md in your vault ("Angry Blob Cat" folder),
  // and meaning-search (RAG) over your notes with a small embedding model
  // (llama.cpp: the closest name in your models folder, e.g. embeddinggemma-300M-Q8_0).
  memory: { enabled: true, folder: 'Angry Blob Cat', autoRecall: true, indexVault: true, embedModel: 'embeddinggemma', minScore: 0.4 },
  // ⚡ Speed
  //   keepAlive    keep the chat model loaded this long after answering (no reload wait)
  //   thinking     'off' | 'low' | 'medium' | 'high' | 'default' (gpt-oss, Qwen and other thinking models; see ollama.js thinkValue)
  //   lastThinking the level /think goes back to after /nothink
  //   historyLimit only send the newest N messages of a long chat
  //   warmUp       load the model when the app starts
  speed: { keepAlive: '30m', thinking: 'low', lastThinking: 'low', historyLimit: 30, warmUp: true, style: 'normal', device: 'auto', toolPicking: true }, // style: normal | short | caveman; toolPicking: send only the tools a message needs (src/toolpick.js)
  // device: where the chat model runs. gpu = graphics card (fastest), ram = system RAM on the CPU (slower,
  // leaves the graphics card free), auto = graphics card, but RAM while ComfyUI is drawing or animating.
  // 🧩 Models (src/providers.js). The default is ALWAYS a local model (llama.cpp or Ollama).
  //   openai  another OpenAI-compatible server (LM Studio :1234, vLLM :8000)
  //   claude  ☁️ optional cloud model; off until you turn it on and save a key (encrypted in claude-key.bin)
  providers: {
    openai: { enabled: false, baseUrl: 'http://127.0.0.1:1234/v1' },
    claude: { enabled: false, effort: 'medium' }   // effort: low | medium | high | xhigh | max
  },
  // 🚦 Routing: quickModel answers short everyday messages; fallbackModel is tried when a model fails.
  //   '' = off. Values are model ids as in the drop-down ("qwen3:4b", "openai:…", "claude:…").
  routing: { quickModel: '', fallbackModel: '', quickMaxChars: 160 },
  // 🖱️ Computer control (src/local/control.js): the hotkey that stops it at once.
  control: { stopHotkey: 'Control+Shift+Backspace' },
  pcFolders: [],                        // folders the PC tools may look in (and code tools may write in)
  codeEditor: 'vscode',                 // 'vscode', 'zed' or 'system' (Windows' default app)
  roam: true,
  // 😺 Moods: focus = hold perfectly still; sleepAfter = minutes before napping (0 = never)
  miniAttach: true,
  // 🧑‍💻 Coding coach: teach mode (hints before answers), Python path ('' = find it), run time limit
  coach: { enabled: false, python: '', timeout: 30, level: 'beginner' },
  // 🌐 Browser dashboard (src/dashboard.js): a private web page at http://127.0.0.1:<port>.
  //    lan = also let phones/PCs on your Wi-Fi open it (off: only this PC)
  dashboard: { enabled: false, port: 4815, lan: false },
  // 🔎 Web search, weather and news (src/search.js)
  search: {
    engine: 'duckduckgo',                 // duckduckgo | searxng | brave
    searxngUrl: 'http://127.0.0.1:8080',
    braveKey: '',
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
  buddy: { focus: false, sleepAfter: 3, idleMoods: true, reactions: true, size: 1 }, // size: floating buddy scale, 0.75-4
  // 👀 The model that looks at pictures you attach (gpt-oss can't see). '' = off,
  // 'auto' = the chat model if it can see (Qwen-VL .gguf + mmproj), else any model that can
  vision: { model: 'auto', keepAlive: '5m' },                           // let the floating cat scoot around when idle
  // Notifications and sounds
  alerts: {
    notifyReplies: true,   // Windows notification when an answer finishes while you're away
    notifyActions: true,   // Windows notification when an action finishes (draft, file, task...)
    sound: true,           // play sound effects at all
    volume: 0.6,
    events: { reply: true, notify: true, action: true, error: true }
  },
  // The character's voice.
  //   style 'babble' = cute animal gibberish made from tiny letter sounds (built in, no download)
  //   style 'words'  = real words, read by a Windows voice
  // pitch 0 = the character's own pitch. shorten = babble only the first and last letter of each word.
  voice: { speak: false, style: 'babble', name: '', rate: 1, pitch: 0, shorten: false },
  // Voice input (speech-to-text, runs on your PC)
  // engine 'windows' = Windows dictation (Win+H), 'whisper' = Whisper model on this PC
  voiceInput: { enabled: true, autoSend: true, engine: 'windows', model: 'onnx-community/whisper-base' },
  // 🎨 Look (Theme tab): fonts, bubbles, spacing, glass, background picture. See src/renderer/look.js.
  look: {},
  theme: null,                          // colors from the theme editor (null = default preset)
  themePreset: 'Midnight Blob',
  character: 'cat',                     // which animal: 'cat' or 'skunk'
  systemPrompt:
    'You are a chibi blob desktop buddy who is secretly a very helpful personal assistant on the user\'s ' +
    'Windows PC. Stay in character a little, but always be kind and genuinely helpful. ' +
    'Give clear, step-by-step answers. Put the most useful tip first. ' +
    'When explaining code, explain what each part does in plain words.'
};

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// Read settings from disk. If the file is missing or broken, use the defaults.
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    // "localhost" can mean the IPv6 address ::1 in Node.js, but Ollama on Windows only
    // listens on 127.0.0.1, so "localhost" can fail even while Ollama runs. Use the number.
    if (saved.llamacpp?.url) saved.llamacpp.url = String(saved.llamacpp.url).replace(/\/\/localhost(?=[:/]|$)/i, '//127.0.0.1');
    if (saved.ollamaUrl) saved.ollamaUrl = String(saved.ollamaUrl).replace(/\/\/localhost(?=[:/]|$)/i, '//127.0.0.1');
    // 🚦 Crosswalk was removed: drop its old saved settings so they don't linger.
    delete saved.crosswalk;
    if (saved.services) delete saved.services.crosswalk;
    // 👀 The old default vision model was an Ollama name. On llama.cpp, "auto" finds the
    // model that can see (often the chat model itself) instead.
    if (saved.vision?.model === 'qwen3-vl:8b' && saved.localBackend !== 'ollama') saved.vision.model = 'auto';
    // saved values win over defaults; services are merged so new ones get their default
    return { ...DEFAULTS, ...saved, services: { ...DEFAULTS.services, ...(saved.services || {}) },
      obsidian: { ...DEFAULTS.obsidian, ...(saved.obsidian || {}) },
      alerts: { ...DEFAULTS.alerts, ...(saved.alerts || {}), events: { ...DEFAULTS.alerts.events, ...(saved.alerts?.events || {}) } },
      images: { ...DEFAULTS.images, ...(saved.images || {}) },
      video: { ...DEFAULTS.video, ...(saved.video || {}) },
      voice: { ...DEFAULTS.voice, ...(saved.voice || {}) },
      memory: { ...DEFAULTS.memory, ...(saved.memory || {}) },
      speed: { ...DEFAULTS.speed, ...(saved.speed || {}) },
      llamacpp: { ...DEFAULTS.llamacpp, ...(saved.llamacpp || {}) },
      buddy: { ...DEFAULTS.buddy, ...(saved.buddy || {}) },
      vision: { ...DEFAULTS.vision, ...(saved.vision || {}) },
      search: { ...DEFAULTS.search, ...(saved.search || {}) },
      coach: { ...DEFAULTS.coach, ...(saved.coach || {}) },
      dashboard: { ...DEFAULTS.dashboard, ...(saved.dashboard || {}) },
      providers: {
        openai: { ...DEFAULTS.providers.openai, ...(saved.providers?.openai || {}) },
        claude: { ...DEFAULTS.providers.claude, ...(saved.providers?.claude || {}) }
      },
      routing: { ...DEFAULTS.routing, ...(saved.routing || {}) },
      control: { ...DEFAULTS.control, ...(saved.control || {}) },
      discord: { ...DEFAULTS.discord, ...(saved.discord || {}),
        alerts: { ...DEFAULTS.discord.alerts, ...(saved.discord?.alerts || {}) },
        presence: { ...DEFAULTS.discord.presence, ...(saved.discord?.presence || {}) } },
      voiceInput: { ...DEFAULTS.voiceInput, ...(saved.voiceInput || {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}

// Merge new values into the current settings and write them to disk.
function save(changes) {
  const before = load();
  const next = { ...before, ...changes };
  // 💭 Remember the last real thinking level, so /think can go back to it after /nothink.
  if (changes.speed) {
    const t = next.speed.thinking;
    next.speed = { ...next.speed, lastThinking: t && t !== 'off' ? t : (changes.speed.lastThinking || before.speed.lastThinking || 'low') };
  }
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2));
  return next;
}

module.exports = { load, save, DEFAULTS };
