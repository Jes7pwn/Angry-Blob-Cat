// preload.js
// ------------------------------------------------------------
// A small, safe bridge. The chat page can't touch Node.js directly
// (that would be a security risk). Instead, this file hands the page
// a short list of functions under `window.assistant`, and each one
// just passes a message to main.js.
// ------------------------------------------------------------

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('assistant', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (changes) => ipcRenderer.invoke('settings:save', changes),
  listModels: () => ipcRenderer.invoke('models:list'),
  modelInfo: () => ipcRenderer.invoke('models:info'),
  visionStatus: (model) => ipcRenderer.invoke('vision:status', model),
  providersStatus: () => ipcRenderer.invoke('providers:status'),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  controlOpenLog: () => ipcRenderer.invoke('control:openLog'),
  mcpReload: () => ipcRenderer.invoke('mcp:reload'),
  mcpOpenConfig: () => ipcRenderer.invoke('mcp:openConfig'),
  onMcpStatus: (fn) => ipcRenderer.on('mcp:status', (_e, st) => fn(st)),
  providersSaveKey: (kind, key) => ipcRenderer.invoke('providers:saveKey', kind, key),
  // ☁️ Cloud services: what's on, change one ({ key, on, effort, filter }), test its key
  cloudStatus: () => ipcRenderer.invoke('cloud:status'),
  cloudSet: (id, changes) => ipcRenderer.invoke('cloud:set', id, changes),
  cloudCheck: (id) => ipcRenderer.invoke('cloud:check', id),
  blenderInfo: (exePath) => ipcRenderer.invoke('blender:info', exePath),
  models3dOpenFolder: () => ipcRenderer.invoke('models3d:openFolder'),
  checkLocalAi: () => ipcRenderer.invoke('localai:check'),
  // 🦙 Local AI (llama.cpp)
  localAiStatus: () => ipcRenderer.invoke('localai:status'),
  localAiRestart: () => ipcRenderer.invoke('localai:restart'),
  localAiOpenLog: () => ipcRenderer.invoke('localai:openLog'),
  localAiOpenLoadLog: () => ipcRenderer.invoke('localai:openLoadLog'),
  localAiPickExe: () => ipcRenderer.invoke('localai:pickExe'),
  localAiPickModels: () => ipcRenderer.invoke('localai:pickModels'),
  localAiPickDraft: () => ipcRenderer.invoke('localai:pickDraft'),
  // ⚡ Strata (the other chat engine): what's there, switch to it, switch back
  strataStatus: () => ipcRenderer.invoke('strata:status'),
  strataUse: (choice) => ipcRenderer.invoke('strata:use', choice),
  strataOff: () => ipcRenderer.invoke('strata:off'),
  strataCancel: () => ipcRenderer.invoke('strata:cancel'),
  strataOpenLog: () => ipcRenderer.invoke('strata:openLog'),
  strataPickFolder: () => ipcRenderer.invoke('strata:pickFolder'),
  onStrataProgress: (callback) => ipcRenderer.on('strata:progress', (_event, text) => callback(text)),
  // 🔄 llama.cpp update check: last answer, Check now, settings, Update, Undo last update
  llamaUpdateGet: () => ipcRenderer.invoke('llamaupdate:get'),
  llamaUpdateCheck: () => ipcRenderer.invoke('llamaupdate:check'),
  llamaUpdatePrefs: (prefs) => ipcRenderer.invoke('llamaupdate:prefs', prefs),
  llamaUpdateRun: () => ipcRenderer.invoke('llamaupdate:run'),
  llamaUpdateUndo: () => ipcRenderer.invoke('llamaupdate:undo'),
  onLlamaUpdateStatus: (callback) => ipcRenderer.on('llamaupdate:status', (_event, view) => callback(view)),
  onLlamaUpdateProgress: (callback) => ipcRenderer.on('llamaupdate:progress', (_event, text) => callback(text)),
  // 📊 Memory use (chip under the header) and 💤 unload
  getUsage: () => ipcRenderer.invoke('usage:get'),
  onUsage: (callback) => ipcRenderer.on('usage:update', (_event, snap) => callback(snap)),
  unloadModels: () => ipcRenderer.invoke('localai:unload'),
  // ⇄ Main + Second model: swap them ({}), or make one Main by name ({ pick: 'gemma' })
  swapModels: (opts) => ipcRenderer.invoke('models:swap', opts || {}),
  onModelsChanged: (callback) => ipcRenderer.on('models:changed', (_event, st) => callback(st)),
  // 🐱 Clicking the floating buddy: main.js asks (or follows the setting). Returns 'mini' or ''.
  buddyClicked: () => ipcRenderer.invoke('buddy:clicked'),
  // 🏠 The nook, and the text an object there puts in the chat box
  openNook: () => ipcRenderer.invoke('nook:open'),
  // 🐾 Cat cursor mode on/off, and the buddy shrinking into (or growing out of) the smoke
  togglePet: () => ipcRenderer.invoke('pet:toggle'),
  onBuddyMorph: (callback) => ipcRenderer.on('buddy:morph', (_event, into) => callback(into)),
  onPrefill: (callback) => ipcRenderer.on('chat:prefill', (_event, text) => callback(text)),
  onOpenSettings: (callback) => ipcRenderer.on('settings:open', (_event, tab) => callback(tab)),
  onLocalAiStatus: (callback) => ipcRenderer.on('localai:up', (_event, st) => callback(st)),
  // 📥 Settings → 🦙 Models
  localAiModels: () => ipcRenderer.invoke('localai:models'),
  localAiDownload: (id) => ipcRenderer.invoke('localai:download', id),
  localAiPause: (id) => ipcRenderer.invoke('localai:pause', id),
  localAiRemove: (id) => ipcRenderer.invoke('localai:remove', id),
  localAiPickCache: () => ipcRenderer.invoke('localai:pickCache'),
  send: (messages) => ipcRenderer.invoke('chat:send', messages),
  stop: () => ipcRenderer.invoke('chat:stop'),
  // 🧩 Slash-command plugins (src/plugins.js)
  listPlugins: () => ipcRenderer.invoke('plugins:list'),
  togglePlugin: (name) => ipcRenderer.invoke('plugins:toggle', name),
  openPluginsFolder: () => ipcRenderer.invoke('plugins:openFolder'),

  // Google connection
  googleStatus: () => ipcRenderer.invoke('google:status'),
  googleImportCredentials: () => ipcRenderer.invoke('google:importCredentials'),
  googleConnect: () => ipcRenderer.invoke('google:connect'),
  googleDisconnect: () => ipcRenderer.invoke('google:disconnect'),

  // Buddy avatar and minimize mode
  minimize: () => ipcRenderer.invoke('app:minimize'),
  expand: () => ipcRenderer.invoke('buddy:expand'),
  moveBuddy: (dx, dy) => ipcRenderer.invoke('buddy:move', dx, dy),
  getAvatar: () => ipcRenderer.invoke('avatar:get'),
  chooseAvatar: () => ipcRenderer.invoke('avatar:choose'),
  resetAvatar: () => ipcRenderer.invoke('avatar:reset'),
  // 💬 Discord
  discordStatus: () => ipcRenderer.invoke('discord:status'),
  githubStatus: () => ipcRenderer.invoke('github:status'),
  githubSaveToken: (token) => ipcRenderer.invoke('github:saveToken', token),
  dashboardInfo: () => ipcRenderer.invoke('dashboard:info'),
  dashboardOpen: () => ipcRenderer.invoke('dashboard:open'),
  dashboardCopyLink: () => ipcRenderer.invoke('dashboard:copyLink'),
  dashboardNewLink: () => ipcRenderer.invoke('dashboard:newLink'),
  onDashboardState: (callback) => ipcRenderer.on('dashboard:state', (_event, st) => callback(st)),
  pythonInfo: () => ipcRenderer.invoke('coach:python'),
  discordSaveToken: (token) => ipcRenderer.invoke('discord:saveToken', token),
  discordTest: () => ipcRenderer.invoke('discord:test'),
  onDiscordStatus: (callback) => ipcRenderer.on('discord:status', (_event, st) => callback(st)),
  // 📎 Attachments (files, PDFs, pictures)
  attachPick: () => ipcRenderer.invoke('attach:pick'),
  attachFile: (filePath) => ipcRenderer.invoke('attach:file', filePath),
  attachImage: (pic) => ipcRenderer.invoke('attach:image', pic),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  // 🎨 Your own buddy design (SVG)
  getDesign: () => ipcRenderer.invoke('design:get'),
  getPack: () => ipcRenderer.invoke('pack:get'),
  resizeBuddy: (step) => ipcRenderer.invoke('buddy:resize', step),
  choosePack: () => ipcRenderer.invoke('pack:choose'),
  resetPack: () => ipcRenderer.invoke('pack:reset'),
  savePackTemplate: () => ipcRenderer.invoke('pack:saveTemplate'),
  animatePack: () => ipcRenderer.invoke('pack:animate'),
  onPackProgress: (callback) => ipcRenderer.on('pack:progress', (_e, text) => callback(text)),
  chooseDesign: () => ipcRenderer.invoke('design:choose'),
  resetDesign: () => ipcRenderer.invoke('design:reset'),
  saveDesignTemplate: (animal) => ipcRenderer.invoke('design:saveTemplate', animal),
  onBuddyState: (callback) => ipcRenderer.on('buddy:state', (_event, data) => callback(data)),
  // 😺 Moods: reactions, focus mode, sleeping, and where the mouse is (for staring)
  buddyReact: (name) => ipcRenderer.invoke('buddy:react', name),
  onBuddyReact: (callback) => ipcRenderer.on('buddy:react', (_event, name) => callback(name)),
  onBuddyConfig: (callback) => ipcRenderer.on('buddy:config', (_event, cfg) => callback(cfg)),
  setFocusMode: (on) => ipcRenderer.invoke('buddy:focus', on),
  setBuddyAsleep: (on) => ipcRenderer.invoke('buddy:asleep', on),
  cursorPoint: () => ipcRenderer.invoke('cursor:point'),
  onCharacterChanged: (callback) => ipcRenderer.on('character:changed', () => callback()),
  onThemeChanged: (callback) => ipcRenderer.on('theme:changed', (_event, theme) => callback(theme)),
  onAvatarChanged: (callback) => ipcRenderer.on('avatar:changed', () => callback()),

  // Mini chat box and roaming (floating cat window)
  setMiniChat: (open) => ipcRenderer.invoke('mini:setChat', open),
  miniSend: (text, files) => ipcRenderer.invoke('mini:send', text, files),
  buddyTouched: () => ipcRenderer.invoke('buddy:touched'),
  setTalking: (on) => ipcRenderer.invoke('buddy:talking', on),
  onMiniStart: (callback) => ipcRenderer.on('mini:start', () => callback()),
  onMiniToken: (callback) => ipcRenderer.on('mini:token', (_event, piece) => callback(piece)),
  onMiniDone: (callback) => ipcRenderer.on('mini:done', (_event, result) => callback(result)),
  onMiniAsk: (callback) => ipcRenderer.on('mini:ask', (_event, data) => callback(data)),
  onMiniClear: (callback) => ipcRenderer.on('mini:clear', () => callback()),
  chatCleared: () => ipcRenderer.invoke('chat:cleared'),
  deleteSavedChats: () => ipcRenderer.invoke('chat:deleteSaved'), // 🗑️ asks first; { ok, files }
  onScoot: (callback) => ipcRenderer.on('buddy:scoot', (_event, data) => callback(data)),

  // Obsidian and PC folders
  chooseVault: () => ipcRenderer.invoke('obsidian:chooseVault'),
  addPcFolder: () => ipcRenderer.invoke('pc:addFolder'),
  removePcFolder: (folder) => ipcRenderer.invoke('pc:removeFolder', folder),

  // Voice input model files
  cacheMatch: (url) => ipcRenderer.invoke('cache:match', url),
  cachePut: (url, data) => ipcRenderer.invoke('cache:put', url, data),
  ortWasm: () => ipcRenderer.invoke('stt:ortWasm'),
  startDictation: () => ipcRenderer.invoke('dictation:start'),

  // 👂 Wake word ("Hey cat"): wakeAudio gets 0.1 s of sound, answers true when it heard the phrase
  wakeStart: (options) => ipcRenderer.invoke('wake:start', options),
  wakeAudio: (samples) => ipcRenderer.invoke('wake:audio', samples),
  wakeStop: () => ipcRenderer.invoke('wake:stop'),
  wakePause: (paused) => ipcRenderer.invoke('wake:pause', paused),
  onWakeChanged: (callback) => ipcRenderer.on('wake:changed', (_event, wake) => callback(wake)),

  // Sounds
  getSound: (name) => ipcRenderer.invoke('sound:get', name),
  soundInfo: () => ipcRenderer.invoke('sound:info'),
  chooseSound: (name) => ipcRenderer.invoke('sound:choose', name),
  resetSound: (name) => ipcRenderer.invoke('sound:reset', name),
  onPlaySound: (callback) => ipcRenderer.on('sound:play', (_event, name) => callback(name)),

  // ⚡ Actions (your own .md rules in <vault>\Angry Blob Cat\Actions)
  fireAction: (kind, value) => ipcRenderer.invoke('actions:fire', kind, value),
  listActions: () => ipcRenderer.invoke('actions:list'),
  openActions: () => ipcRenderer.invoke('actions:open'),
  setActionEnabled: (id, on) => ipcRenderer.invoke('actions:setEnabled', id, on),
  testAction: (id) => ipcRenderer.invoke('actions:test', id),
  actionNotify: (title, body) => ipcRenderer.invoke('actions:notify', title, body),
  actionPrompt: (name, text) => ipcRenderer.invoke('actions:prompt', name, text),
  actionTool: (name, tool, args) => ipcRenderer.invoke('actions:tool', name, tool, args),
  actionRemember: (name, fact) => ipcRenderer.invoke('actions:remember', name, fact),
  actionStep: (id, index) => ipcRenderer.invoke('actions:step', id, index),
  // 📘 Skills (how-to guides in <vault>\Angry Blob Cat\Skills)
  listSkills: () => ipcRenderer.invoke('skills:list'),
  openSkills: () => ipcRenderer.invoke('skills:open'),
  setSkillEnabled: (id, on) => ipcRenderer.invoke('skills:setEnabled', id, on),
  musicFolderChoose: () => ipcRenderer.invoke('localmusic:choose'),
  musicFolderInfo: () => ipcRenderer.invoke('localmusic:info'),
  musicFolderOpen: () => ipcRenderer.invoke('localmusic:open'),
  onActionRun: (callback) => ipcRenderer.on('actions:run', (_event, action) => callback(action)),

  // 🐱 Voice lines (your own "Mrrp" clips, voice-lines\<cue>\)
  voiceLines: () => ipcRenderer.invoke('voicelines:list'),
  voiceLineClip: (cue) => ipcRenderer.invoke('voicelines:clip', cue),
  openVoiceLines: () => ipcRenderer.invoke('voicelines:open'),
  voiceLineNotes: () => ipcRenderer.invoke('voicelines:notes'), // { mrrp: 'when I agree grudgingly' } from Soul.md
  editVoiceLinesInSoul: () => ipcRenderer.invoke('voicelines:editSoul'),
  playVoiceLine: (cue) => ipcRenderer.invoke('voicelines:play', cue),
  onVoiceLine: (callback) => ipcRenderer.on('voicelines:play', (_event, cue) => callback(cue)),

  // 🎙️ Custom voice (Piper)
  piperStatus: (override) => ipcRenderer.invoke('voice:piperStatus', override),
  piperInstall: () => ipcRenderer.invoke('voice:piperInstall'),
  piperChoose: () => ipcRenderer.invoke('voice:piperChoose'),
  piperSay: (text, override) => ipcRenderer.invoke('voice:piperSay', text, override),
  piperStop: () => ipcRenderer.invoke('voice:piperStop'),
  onPiperProgress: (callback) => ipcRenderer.on('voice:piperProgress', (_event, pct) => callback(pct)),

  // Look (fonts, bubbles, glass, background picture)
  getBackground: () => ipcRenderer.invoke('look:background'),
  chooseBackground: () => ipcRenderer.invoke('look:chooseBackground'),
  clearBackground: () => ipcRenderer.invoke('look:clearBackground'),
  onLookChanged: (callback) => ipcRenderer.on('look:changed', (_event, look) => callback(look)),

  // Memory
  memoryStatus: () => ipcRenderer.invoke('memory:status'),
  memoryReindex: () => ipcRenderer.invoke('memory:reindex'),
  memoryOpenFolder: () => ipcRenderer.invoke('memory:openFolder'),
  soulOpen: () => ipcRenderer.invoke('soul:open'),

  // YouTube Music player
  musicShow: () => ipcRenderer.invoke('music:show'),
  musicState: () => ipcRenderer.invoke('music:state'),
  musicControl: (action) => ipcRenderer.invoke('music:control', action),
  onMusicState: (callback) => ipcRenderer.on('music:state', (_event, st) => callback(st)),

  // 🎨 Images (ComfyUI)
  imagesTest: (url) => ipcRenderer.invoke('images:test', url),
  imagesInfo: () => ipcRenderer.invoke('images:info'),
  imagesChooseFolder: () => ipcRenderer.invoke('images:chooseFolder'),
  imagesChooseWorkflow: () => ipcRenderer.invoke('images:chooseWorkflow'),
  imagesClearWorkflow: () => ipcRenderer.invoke('images:clearWorkflow'),
  imageAction: (action, file) => ipcRenderer.invoke('images:action', action, file),
  onImage: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('chat:image', listener);
    return () => ipcRenderer.removeListener('chat:image', listener);
  },
  onMedia: (callback) => ipcRenderer.on('chat:media', (_event, data) => callback(data)),
  onMiniImage: (callback) => ipcRenderer.on('mini:image', (_event, data) => callback(data)),

  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),

  // Updates
  updateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (callback) => ipcRenderer.on('update:status', (_event, st) => callback(st)),

  // Called each time the assistant starts using a tool, like "Searching Gmail".
  onTool: (callback) => {
    const listener = (_event, label) => callback(label);
    ipcRenderer.on('chat:tool', listener);
    return () => ipcRenderer.removeListener('chat:tool', listener);
  },

  // Called for every new piece of the reply. Returns a function that
  // stops listening, so we don't stack up old listeners.
  onToken: (callback) => {
    const listener = (_event, piece) => callback(piece);
    ipcRenderer.on('chat:token', listener);
    return () => ipcRenderer.removeListener('chat:token', listener);
  }
});
