# IPC contract

<!-- Made by `node scripts/ipc-contract.js`. Do not edit by hand: `npm test` checks it. -->

Every message between the screens (`src/preload.js` → `window.assistant`) and the engine (`src/main.js` and friends): 194 bridge functions over 191 channels.
Stage 1 of the Rust plan (Tauri) must answer each of these the same way, so nothing on screen notices the change.

```
screens                                   engine
invoke('models:list') ── asks, waits ──► ipcMain.handle('models:list')
on('chat:token')      ◄── pushed ─────── webContents.send('chat:token')
```

## Asks and waits for an answer (156)

The screen calls `ipcRenderer.invoke` and gets a value back. In Tauri: a `#[tauri::command]`.

| Channel | window.assistant | Answered in |
| --- | --- | --- |
| `settings:get` | `getSettings` | src/main.js |
| `settings:save` | `saveSettings` | src/main.js |
| `models:list` | `listModels` | src/main.js |
| `models:info` | `modelInfo` | src/main.js |
| `vision:status` | `visionStatus` | src/main.js |
| `providers:status` | `providersStatus` | src/main.js |
| `mcp:status` | `mcpStatus` | src/main.js |
| `control:openLog` | `controlOpenLog` | src/main.js |
| `mcp:reload` | `mcpReload` | src/main.js |
| `mcp:openConfig` | `mcpOpenConfig` | src/main.js |
| `providers:saveKey` | `providersSaveKey` | src/main.js |
| `cloud:status` | `cloudStatus` | src/main.js |
| `cloud:set` | `cloudSet` | src/main.js |
| `cloud:check` | `cloudCheck` | src/main.js |
| `blender:info` | `blenderInfo` | src/main.js |
| `models3d:openFolder` | `models3dOpenFolder` | src/main.js |
| `localai:check` | `checkLocalAi` | src/main.js |
| `localai:status` | `localAiStatus` | src/main.js |
| `localai:restart` | `localAiRestart` | src/main.js |
| `localai:openLog` | `localAiOpenLog` | src/main.js |
| `localai:openLoadLog` | `localAiOpenLoadLog` | src/main.js |
| `localai:pickExe` | `localAiPickExe` | src/main.js |
| `localai:pickModels` | `localAiPickModels` | src/main.js |
| `localai:pickDraft` | `localAiPickDraft` | src/main.js |
| `strata:status` | `strataStatus` | src/main.js |
| `strata:use` | `strataUse` | src/main.js |
| `strata:off` | `strataOff` | src/main.js |
| `strata:cancel` | `strataCancel` | src/main.js |
| `strata:openLog` | `strataOpenLog` | src/main.js |
| `strata:pickFolder` | `strataPickFolder` | src/main.js |
| `llamaupdate:get` | `llamaUpdateGet` | src/main.js |
| `llamaupdate:check` | `llamaUpdateCheck` | src/main.js |
| `llamaupdate:prefs` | `llamaUpdatePrefs` | src/main.js |
| `llamaupdate:run` | `llamaUpdateRun` | src/main.js |
| `llamaupdate:undo` | `llamaUpdateUndo` | src/main.js |
| `usage:get` | `getUsage` | src/main.js |
| `localai:unload` | `unloadModels` | src/main.js |
| `models:swap` | `swapModels` | src/main.js |
| `buddy:clicked` | `buddyClicked` | src/main.js |
| `nook:open` | `openNook` | src/main.js |
| `pet:toggle` | `togglePet` | src/main.js |
| `localai:models` | `localAiModels` | src/main.js |
| `localai:download` | `localAiDownload` | src/main.js |
| `localai:pause` | `localAiPause` | src/main.js |
| `localai:remove` | `localAiRemove` | src/main.js |
| `localai:pickCache` | `localAiPickCache` | src/main.js |
| `chat:send` | `send` | src/main.js |
| `chat:stop` | `stop` | src/main.js |
| `plugins:list` | `listPlugins` | src/main.js |
| `plugins:toggle` | `togglePlugin` | src/main.js |
| `plugins:openFolder` | `openPluginsFolder` | src/main.js |
| `google:status` | `googleStatus` | src/main.js |
| `google:importCredentials` | `googleImportCredentials` | src/main.js |
| `google:connect` | `googleConnect` | src/main.js |
| `google:disconnect` | `googleDisconnect` | src/main.js |
| `app:minimize` | `minimize` | src/main.js |
| `buddy:expand` | `expand` | src/main.js |
| `buddy:move` | `moveBuddy` | src/main.js |
| `avatar:get` | `getAvatar` | src/main.js |
| `avatar:choose` | `chooseAvatar` | src/main.js |
| `avatar:reset` | `resetAvatar` | src/main.js |
| `discord:status` | `discordStatus` | src/main.js |
| `github:status` | `githubStatus` | src/main.js |
| `github:saveToken` | `githubSaveToken` | src/main.js |
| `dashboard:info` | `dashboardInfo` | src/main.js |
| `dashboard:open` | `dashboardOpen` | src/main.js |
| `dashboard:copyLink` | `dashboardCopyLink` | src/main.js |
| `dashboard:newLink` | `dashboardNewLink` | src/main.js |
| `coach:python` | `pythonInfo` | src/main.js |
| `discord:saveToken` | `discordSaveToken` | src/main.js |
| `discord:test` | `discordTest` | src/main.js |
| `attach:pick` | `attachPick` | src/main.js |
| `attach:file` | `attachFile` | src/main.js |
| `attach:image` | `attachImage` | src/main.js |
| `design:get` | `getDesign` | src/main.js |
| `pack:get` | `getPack` | src/main.js |
| `buddy:resize` | `resizeBuddy` | src/main.js |
| `pack:choose` | `choosePack` | src/main.js |
| `pack:reset` | `resetPack` | src/main.js |
| `pack:saveTemplate` | `savePackTemplate` | src/main.js |
| `pack:animate` | `animatePack` | src/main.js |
| `design:choose` | `chooseDesign` | src/main.js |
| `design:reset` | `resetDesign` | src/main.js |
| `design:saveTemplate` | `saveDesignTemplate` | src/main.js |
| `buddy:react` | `buddyReact` | src/main.js |
| `buddy:focus` | `setFocusMode` | src/main.js |
| `buddy:asleep` | `setBuddyAsleep` | src/main.js |
| `cursor:point` | `cursorPoint` | src/main.js |
| `mini:setChat` | `setMiniChat` | src/main.js |
| `mini:send` | `miniSend` | src/main.js |
| `buddy:touched` | `buddyTouched` | src/main.js |
| `buddy:talking` | `setTalking` | src/main.js |
| `chat:cleared` | `chatCleared` | src/main.js |
| `chat:deleteSaved` | `deleteSavedChats` | src/main.js |
| `obsidian:chooseVault` | `chooseVault` | src/main.js |
| `pc:addFolder` | `addPcFolder` | src/main.js |
| `pc:removeFolder` | `removePcFolder` | src/main.js |
| `cache:match` | `cacheMatch` | src/main.js |
| `cache:put` | `cachePut` | src/main.js |
| `stt:ortWasm` | `ortWasm` | src/main.js |
| `dictation:start` | `startDictation` | src/main.js |
| `wake:start` | `wakeStart` | src/main.js |
| `wake:audio` | `wakeAudio` | src/main.js |
| `wake:stop` | `wakeStop` | src/main.js |
| `wake:pause` | `wakePause` | src/main.js |
| `sound:get` | `getSound` | src/main.js |
| `sound:info` | `soundInfo` | src/main.js |
| `sound:choose` | `chooseSound` | src/main.js |
| `sound:reset` | `resetSound` | src/main.js |
| `actions:fire` | `fireAction` | src/main.js |
| `actions:list` | `listActions` | src/main.js |
| `actions:open` | `openActions` | src/main.js |
| `actions:setEnabled` | `setActionEnabled` | src/main.js |
| `actions:test` | `testAction` | src/main.js |
| `actions:notify` | `actionNotify` | src/main.js |
| `actions:prompt` | `actionPrompt` | src/main.js |
| `actions:tool` | `actionTool` | src/main.js |
| `actions:remember` | `actionRemember` | src/main.js |
| `actions:step` | `actionStep` | src/main.js |
| `skills:list` | `listSkills` | src/main.js |
| `skills:open` | `openSkills` | src/main.js |
| `skills:setEnabled` | `setSkillEnabled` | src/main.js |
| `localmusic:choose` | `musicFolderChoose` | src/main.js |
| `localmusic:info` | `musicFolderInfo` | src/main.js |
| `localmusic:open` | `musicFolderOpen` | src/main.js |
| `voicelines:list` | `voiceLines` | src/main.js |
| `voicelines:clip` | `voiceLineClip` | src/main.js |
| `voicelines:open` | `openVoiceLines` | src/main.js |
| `voicelines:notes` | `voiceLineNotes` | src/main.js |
| `voicelines:editSoul` | `editVoiceLinesInSoul` | src/main.js |
| `voicelines:play` | `playVoiceLine` | src/main.js |
| `voice:piperStatus` | `piperStatus` | src/main.js |
| `voice:piperInstall` | `piperInstall` | src/main.js |
| `voice:piperChoose` | `piperChoose` | src/main.js |
| `voice:piperSay` | `piperSay` | src/main.js |
| `voice:piperStop` | `piperStop` | src/main.js |
| `look:background` | `getBackground` | src/main.js |
| `look:chooseBackground` | `chooseBackground` | src/main.js |
| `look:clearBackground` | `clearBackground` | src/main.js |
| `memory:status` | `memoryStatus` | src/main.js |
| `memory:reindex` | `memoryReindex` | src/main.js |
| `memory:openFolder` | `memoryOpenFolder` | src/main.js |
| `soul:open` | `soulOpen` | src/main.js |
| `music:show` | `musicShow` | src/main.js |
| `music:state` | `musicState` | src/main.js |
| `music:control` | `musicControl` | src/main.js |
| `images:test` | `imagesTest` | src/main.js |
| `images:info` | `imagesInfo` | src/main.js |
| `images:chooseFolder` | `imagesChooseFolder` | src/main.js |
| `images:chooseWorkflow` | `imagesChooseWorkflow` | src/main.js |
| `images:clearWorkflow` | `imagesClearWorkflow` | src/main.js |
| `images:action` | `imageAction` | src/main.js |
| `clipboard:write` | `copyText` | src/main.js |
| `update:status` | `updateStatus` | src/main.js |
| `update:check` | `checkForUpdates` | src/main.js |
| `update:install` | `installUpdate` | src/main.js |

## Pushed by the engine (38)

The engine calls `webContents.send`; the screen listens with `ipcRenderer.on`. In Tauri: `emit` + `listen`.

| Channel | window.assistant | Sent from |
| --- | --- | --- |
| `mcp:status` | `onMcpStatus` | src/main.js |
| `strata:progress` | `onStrataProgress` | src/main.js |
| `llamaupdate:status` | `onLlamaUpdateStatus` | src/main.js |
| `llamaupdate:progress` | `onLlamaUpdateProgress` | src/main.js |
| `usage:update` | `onUsage` | src/main.js |
| `models:changed` | `onModelsChanged` | src/main.js |
| `buddy:morph` | `onBuddyMorph` | src/main.js |
| `chat:prefill` | `onPrefill` | src/main.js |
| `settings:open` | `onOpenSettings` | src/main.js |
| `localai:up` | `onLocalAiStatus` | src/main.js |
| `dashboard:state` | `onDashboardState` | src/main.js |
| `discord:status` | `onDiscordStatus` | src/main.js |
| `pack:progress` | `onPackProgress` | src/main.js |
| `buddy:state` | `onBuddyState` | src/main.js |
| `buddy:react` | `onBuddyReact` | src/main.js |
| `buddy:config` | `onBuddyConfig` | src/main.js |
| `character:changed` | `onCharacterChanged` | src/main.js |
| `theme:changed` | `onThemeChanged` | src/main.js |
| `avatar:changed` | `onAvatarChanged` | src/main.js |
| `mini:start` | `onMiniStart` | src/main.js |
| `mini:token` | `onMiniToken` | src/main.js |
| `mini:done` | `onMiniDone` | src/main.js |
| `mini:ask` | `onMiniAsk` | src/main.js |
| `mini:clear` | `onMiniClear` | src/main.js |
| `buddy:scoot` | `onScoot` | src/main.js |
| `wake:changed` | `onWakeChanged` | src/main.js |
| `sound:play` | `onPlaySound` | src/alerts.js |
| `actions:run` | `onActionRun` | src/main.js |
| `voicelines:play` | `onVoiceLine` | src/main.js |
| `voice:piperProgress` | `onPiperProgress` | src/main.js |
| `look:changed` | `onLookChanged` | src/main.js |
| `music:state` | `onMusicState` | src/main.js |
| `chat:image` | `onImage` | src/main.js |
| `chat:media` | `onMedia` | src/main.js |
| `mini:image` | `onMiniImage` | src/main.js |
| `update:status` | `onUpdateStatus` | src/main.js |
| `chat:tool` | `onTool` | src/main.js |
| `chat:token` | `onToken` | src/main.js |

## Engine channels no screen uses (3)

- `discord:presenceRestart` (src/main.js)
- `discord:restart` (src/main.js)
- `localai:memory` (src/main.js)
