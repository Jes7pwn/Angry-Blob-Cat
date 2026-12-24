# 🦀 Tauri preview (Stage 1 of the Rust plan)

> [!tip] Quick tip
> Quit the normal Angry Blob Cat first (tray → Quit), then start **Angry Blob Cat Tauri Preview**.
> Both use the same settings folder (`%APPDATA%\desktop-assistant`), so your models, memories and keys are already there.

```
┌──────────── Tauri (src-tauri, Rust) ─────────────┐
│ windows · tray · hotkeys · dialogs · links        │
│ abc:// serves the app's pages from its folder     │
└──────▲───────────────────────────────┬───────────┘
       │ abc_invoke (window.assistant)  │ JSON lines over stdin/stdout
┌──────┴────────┐               ┌──────▼─────────────────────────────┐
│ the screens   │               │ hidden Node helper (src/host)       │
│ (unchanged)   │               │ runs the SAME main.js as Electron,  │
└───────────────┘               │ with a pretend "electron"           │
                                └─────────────────────────────────────┘
```

## What's in it (Stages 1, 2 and 3)

| Works | Not yet |
| --- | --- |
| Chat window, Settings, streaming answers, tools | Clicking a Windows notification (it shows, but a click does nothing) |
| Floating cat window and its click menu (no browser right-click menu, except spelling fixes in text boxes) | |
| Tray icon and its menu | |
| Ctrl+Shift+Space and the Stop hotkey | |
| Yes/No pop-ups, folder and file pickers | |
| Opening links and files | |
| Saved keys (Claude, GitHub, Google, Discord, Meshy) | |
| One copy at a time | |
| 🎵 Music window (own saved sign-in in `Partitions\tauri-ytmusic`, apart from the normal app) | |
| 🧊 3D viewer (`abc3d://` pages served by main.js) | |
| 📸 Screenshots (`screen_look`) and window pictures for computer control | |
| 🔔 Windows notifications | |
| 🎨 Glass look (Mica / Acrylic) | |
| 📎 Dropping files onto the chat keeps their real paths | |
| 🚀 Start with Windows (Settings → General; opens hidden in the tray) | |
| ⬆️ Auto-update from GitHub Releases (Settings → Updates → Check for updates) | |
| 💬 Rust runs the chat loop: asks llama.cpp, streams the answer, runs the tool rounds | |
| 🦙 Rust starts and stops llama-server (chat :9931, memory search :9932); they end with the app even after a crash | |

### How part 2 works

```
executeJavaScript(code) ──► Rust eval_with_callback ──► the page's value comes back
                                  (a promise parks its answer in window.__abcEval; Rust checks every 40 ms)
abc3d://app/x ──► Rust (main.rs page_scheme) ──► Node protocol.handle ──► Response ──► the page
desktopCapturer ──► Rust xcap ──► raw pixels in a temp file ──► src/host/bitmap.js (resize, PNG)
file dropped ──► Tauri gets the paths ──► page gets drop event with file.path
```

### How Stage 2 works (llama-server)

```
llama-server.js ──► src/local/procs.js ──► op proc.spawn ──► Rust procs.rs
                                                               │  starts llama-server.exe
                                                               │  output → llama-server.log / llama-embed.log
                                                               └─ puts it in its own Windows job ("kill on close")
server ends ──► Rust watcher ──► event proc-exit {id, code} ──► llama-server.js sees exitCode
Stop / Quit ──► op proc.kill ──► end the job: the server AND the model processes it started
App crashes ──► Windows closes the job ──► the servers end too (no VRAM left in use)
```

The normal Electron app still starts the servers with Node (`child_process` + `taskkill`).

### How Stage 3 works (the chat loop)

```
runChat (main.js) ─► builds the prompt, memory, pictures ─► op chat.run ─► Rust chat.rs
   ┌──────────────────────────── each round (up to 8 tool rounds) ───────────────────────┐
   │ Rust asks "chat-round"  ─► Node: which tools to offer                               │
   │ Rust POSTs /v1/chat/completions (stream) ─► event chat-token ─► chat window         │
   │ no tool calls ─► the answer goes back to runChat                                    │
   │ each tool call: Rust asks "chat-tool" ─► Node runs it (Yes/No pop-ups too) ─► result│
   └─────────────────────────────────────────────────────────────────────────────────────┘
model failed ─► Rust asks "chat-backup" ─► Node picks the backup model (or none)
Stop / time cap ─► op chat.cancel ─► Rust drops the connection and ends the rounds
```

Rust also hides and rescues tool calls typed as text and remembers refused thinking
levels ("medium" on Qwen). ☁️ Claude and OpenAI-compatible servers still use the Node loop.

## Files

| File | What it does |
| --- | --- |
| `src-tauri/src/main.rs` | Starts Tauri, the `abc://` page server and the Node helper |
| `src-tauri/src/host.rs` | Talks to the Node helper (one JSON message per line) |
| `src-tauri/src/ops.rs` | Everything the helper can ask for: windows, tray, dialogs, links |
| `src-tauri/src/chat.rs` | The chat loop: rounds, streaming from llama.cpp, tool-call rescue, thinking-level fix |
| `src-tauri/src/procs.rs` | Starts and stops the llama-servers, each in a Windows job object |
| `src-tauri/src/capture.rs` | Screenshots of screens and windows (xcap, Windows only) |
| `src-tauri/src/oscrypt.rs` | Unlocks the saved-keys key with Windows DPAPI (same as Electron) |
| `src/host/node-host.js` | The helper: loads `main.js` with the pretend Electron |
| `src/host/electron-shim.js` | The pretend Electron (`app`, `BrowserWindow`, `ipcMain`, …) |
| `src/host/webview-bridge.js` | Runs `preload.js` unchanged inside each Tauri window, replays file drops |
| `src/host/rust.js` | Lets app modules use Rust in the preview (the chat loop asks back here) |
| `src/local/procs.js` | Starts/stops the llama-servers: Node in Electron, Rust in the preview |
| `src/host/bitmap.js` | Screenshot pictures: shrink and save as PNG (Electron's NativeImage) |
| `scripts/tauri-stage.js` | Copies the app + its npm packages for the installer |

## Releases and updates

```
tag vX.Y.Z ─► build-windows.yml ─► Electron installer + latest.yml        (normal app updates)
                    └─ preview job ─► Tauri installer + .sig + latest-tauri.json (preview updates)
```

1. The preview installer on a Release is signed with the `TAURI_SIGNING_PRIVATE_KEY` secret.
   The matching public key is in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.
2. The private key file lives on David's PC (`%USERPROFILE%\.tauri\angry-blob-cat-updater.key`). Keep a backup:
   without it, installed previews can't take new updates (a new key needs one manual reinstall).
3. The preview checks `releases/latest/download/latest-tauri.json`. "Update now" stops llama-server, then runs the new installer, which reopens the app.

## Building

1. **On GitHub:** the "Build Tauri preview" workflow makes `Angry Blob Cat Tauri Preview_x.y.z_x64-setup.exe` under the run's Artifacts.
2. **On your PC (needs Rust):** `npm run tauri:dev` runs it straight from the repo.

The log is `%APPDATA%\desktop-assistant\tauri-host.log` (a fresh one each start).
