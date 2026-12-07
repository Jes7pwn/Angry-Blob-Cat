# Desktop Assistant

A personal assistant that lives on your Windows desktop and runs on a **free local AI model** through [Ollama](https://ollama.com). Nothing you type leaves your PC.

<img width="480" height="680" alt="image" src="https://github.com/user-attachments/assets/e634b339-90d2-4025-99b7-0b7234ffde59" />


## Quick tip first

Press **Ctrl + Shift + Space** anywhere in Windows to show or hide the assistant. Closing the window hides it to the tray. To quit, right-click the purple tray icon and choose **Quit**.

## Setup (one time)

1. **Make sure Ollama is running.** Look for the llama icon in your system tray. If it isn't there, open "Ollama" from the Start menu.
2. **Download a model** (skip this if you already have one). Open PowerShell and run:
   ```powershell
   ollama pull llama3.2
   ```
   To see the models you already have, run `ollama list`.
3. **Get the code** (in PowerShell, from the folder where you keep projects):
   ```powershell
   git clone https://github.com/Jes7pwn/desktop-assistant.git
   cd desktop-assistant
   ```
4. **Install the parts it needs:**
   ```powershell
   npm install
   ```
5. **Start the assistant:**
   ```powershell
   npm start
   ```

## How it works

```
 [ You ]
    |  type a message
    v
 [ Chat window ]  src/renderer/   (a web page: HTML + CSS + JS)
    |  window.assistant.send(...)
    v
 [ preload.js ]   the safe bridge between the page and Node.js
    |  IPC message
    v
 [ main.js ]      the boss: window, tray icon, hotkey
    |  HTTP request
    v
 [ ollama.js ] ---> Ollama on your PC (127.0.0.1:11434)
                    sends the reply back a few words at a time
```

| File | What it does |
|------|--------------|
| `src/main.js` | Opens the window, makes the tray icon, registers the hotkey, passes messages to Ollama |
| `src/preload.js` | Gives the web page a short, safe list of functions (`window.assistant`) |
| `src/ollama.js` | Talks to Ollama and reads the streamed reply |
| `src/settings.js` | Saves your settings to `%APPDATA%\desktop-assistant\settings.json` |
| `src/renderer/` | The chat window you see and type in |

## Settings (the ⚙ button)

- **Show/hide shortcut**, for example `Control+Alt+A`
- **Ollama address**, if you run Ollama on another computer
- **Personality**: the instructions the model follows on every message

## Roadmap

1. ✅ Desktop chat window (this version)
2. Gmail, Google Calendar and Google Drive
3. Obsidian notes and to-dos, plus PC files
4. Coding coach mode and memory
