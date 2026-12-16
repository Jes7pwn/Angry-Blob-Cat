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

## What's in this part (Stage 1, part 1)

| Works | Not yet (comes in part 2 or 3) |
| --- | --- |
| Chat window, Settings, streaming answers, tools | Glass/see-through look, window opacity |
| Floating cat window and its click menu (no browser right-click menu) | Windows notifications |
| Tray icon and its menu | Screenshots (`screen_look`), window pictures for computer control |
| Ctrl+Shift+Space and the Stop hotkey | Music window (YouTube Music), 3D viewer |
| Yes/No pop-ups, folder and file pickers | Dropping files onto the chat (file paths) |
| Opening links and files | Auto-update, Start with Windows |
| Saved keys (Claude, GitHub, Google, Discord, Meshy) | |
| One copy at a time | |

## Files

| File | What it does |
| --- | --- |
| `src-tauri/src/main.rs` | Starts Tauri, the `abc://` page server and the Node helper |
| `src-tauri/src/host.rs` | Talks to the Node helper (one JSON message per line) |
| `src-tauri/src/ops.rs` | Everything the helper can ask for: windows, tray, dialogs, links |
| `src-tauri/src/oscrypt.rs` | Unlocks the saved-keys key with Windows DPAPI (same as Electron) |
| `src/host/node-host.js` | The helper: loads `main.js` with the pretend Electron |
| `src/host/electron-shim.js` | The pretend Electron (`app`, `BrowserWindow`, `ipcMain`, …) |
| `src/host/webview-bridge.js` | Runs `preload.js` unchanged inside each Tauri window |
| `scripts/tauri-stage.js` | Copies the app + its npm packages for the installer |

## Building

1. **On GitHub:** the "Build Tauri preview" workflow makes `Angry Blob Cat Tauri Preview_x.y.z_x64-setup.exe` under the run's Artifacts.
2. **On your PC (needs Rust):** `npm run tauri:dev` runs it straight from the repo.

The log is `%APPDATA%\desktop-assistant\tauri-host.log` (a fresh one each start).
