# Angry Blob Cat 😾

A grumpy-but-helpful chibi cat (called **Neko**) that lives on your Windows or Linux desktop. It's a personal assistant that runs on a **free AI model on your own PC** through [llama.cpp](https://github.com/ggml-org/llama.cpp), so your chats stay on your PC.

<table>
<tr>
<td><img src="docs/images/chat.png" width="380" alt="The chat window: the cat answers with a numbered list and a code block"></td>
<td align="center"><img src="docs/images/buddy.png" width="130" alt="The floating cat buddy"><br><sub>The floating buddy<br>(click it for a chat)</sub></td>
</tr>
</table>

> [!TIP]
> **Quick tip:** press **Ctrl + Shift + Space** anywhere in Windows to open the cat, or to shrink it back to the floating buddy. Closing the window only hides it to the tray. To quit, right-click the tray icon → **Quit**.

Current version: **0.46.0**

---

## ⚡ Quick start (about 10 minutes)

```mermaid
flowchart LR
    A["1. Install llama.cpp<br/>(the brain)"] --> B["2. Install Angry Blob Cat<br/>(the body)"]
    B --> C["3. Download a model<br/>(🦙 Models tab)"]
    C --> D["4. Say hi"]
    D --> E["5. Turn on services<br/>(Settings → Services)"]
```

> 🐧 **On CachyOS, Arch or another Linux?** Follow **[docs/LINUX.md](docs/LINUX.md)** instead of these steps.

1. **Install llama.cpp.** Open PowerShell and run:
   ```powershell
   winget install llama.cpp
   ```
2. **Install the app.** Download the newest **Angry-Blob-Cat-Setup-x.y.z.exe** from [Releases](https://github.com/Jes7pwn/Angry-Blob-Cat/releases) and run it. If Windows says *"Windows protected your PC"*, click **More info → Run anyway**.
3. **Get a model.** In the app: **⚙ Settings → 🦙 Models → 📥 Download** on a chat model (for example **Qwen3.8 27B**), wait for the bar, then click **Use for chat**.
4. **Say hi.** Type in the box at the bottom and press **Enter**.
5. **Turn on what you want** in **⚙ Settings → Services** (Google, Obsidian, 3D, Blender, Discord…). Each one has its own section below.

That's it. The cat starts llama.cpp for you, and the memory-search model (EmbeddingGemma, ~300 MB) downloads by itself the first time.

---

## Contents

1. [⚡ Quick start](#-quick-start-about-10-minutes)
2. [How it fits together](#how-it-fits-together) (diagram)
3. [What it can do](#what-it-can-do)
4. [Getting started (full steps)](#getting-started-full-steps)
5. [Everyday use](#everyday-use): chat, buddy, RAM/VRAM readout, moods, characters
6. [Settings at a glance](#settings-at-a-glance)
7. **The brain:** [🦙 Local AI and the Models tab](#-local-ai-llamacpp-and-the-models-tab) · [⚡ Strata engine](#-strata-engine-optional) · [🧩 Model extras](#-model-extras-main--second-model-quick-model-cloud-services) · [🧠 Memory & speed](#-memory--speed) · [📎 Attachments & vision](#-attachments-files-pdfs-pictures)
8. **3D:** [🧊 3D previews](#-3d-previews) · [🧱 Blender and Meshy](#-blender-and-meshy-ai) · [🏠 The nook](#-the-nook-a-3d-room-on-your-desktop) · [🐾 Cat cursor mode](#-cat-cursor-mode)
9. **Connect things:** [🧩 Outside tools (MCP)](#-outside-tools-mcp) · [📓 Obsidian](#-obsidian-notes-and-to-dos) · [📧 Google](#-google-gmail-calendar-tasks-drive) · [🌐 Web](#-web-search-pages-weather-news) · [🎵 YouTube Music](#-youtube-music) · [💬 Discord](#-discord) · [🌐 Browser dashboard](#-browser-dashboard)
10. **Your PC:** [💻 PC files](#-pc-tools) · [🧑‍💻 Code, Python, GitHub](#-code-tools) · [👀 Desk](#-desk-screen-clipboard-apps-media-reminders) · [🤖 Computer control](#-computer-control) · [📈 System, network & GPU reset](#-system-network-and-gpu-reset)
11. **Make things:** [🎨 Images & 🎬 videos](#-images-draw-pictures-with-comfyui) · [🧮 Learn](#-learn-calculator-formulas-flashcards)
12. [Sounds, voice & dictation](#sounds-voice--dictation) · [Look & themes](#look--themes)
13. [Privacy & safety](#privacy--safety) · [Troubleshooting](#troubleshooting) · [Updates & releases](#updates--releases)
14. [For developers](#for-developers) · [Roadmap](#roadmap) · [Credits](#credits)

---

## How it fits together

**Quick tip:** everything in the green box runs on your PC. The two ☁️ cloud parts are **off** until you turn them on and add a key.

```mermaid
flowchart TB
    you(["You"]) --> chat["💬 Chat window / 🐱 floating buddy<br/>🌐 browser dashboard / 💬 Discord"]
    chat --> loop["Neko's tool loop<br/>(src/main.js)"]
    subgraph pc["🖥️ Your PC (default)"]
        loop --> llama["🦙 llama-server :9931<br/>chat + vision models"]
        loop --> embed["🧠 llama-server :9932<br/>EmbeddingGemma memory search"]
        loop --> tools["🔧 Tools<br/>files, code, Obsidian, desk,<br/>system, computer control"]
        loop --> three["🧊 3D viewer + 🧱 hidden Blender"]
        loop --> mcp["🧩 MCP servers<br/>(mcp.json)"]
        loop --> comfy["🎨 ComfyUI<br/>pictures and videos"]
    end
    subgraph cloud["☁️ Opt-in only"]
        claude["OpenAI, Claude, Gemini…<br/>(your own key)"]
        meshy["Meshy AI 3D"]
    end
    loop -. "only if you turn it on" .-> claude
    loop -. "only if you add a key" .-> meshy
    style pc fill:#e8f7ec,stroke:#3a9a5b,color:#111
    style cloud fill:#fff4e5,stroke:#d08a2c,color:#111,stroke-dasharray: 5 5
```

**How one message is answered:**

1. You type a message.
2. The cat adds its personality, your newest memories and notes that match by meaning.
3. llama.cpp answers in words, **or** asks to use a tool (like `calendar_list_events`).
4. If the tool changes something, a **Yes/No** pop-up asks you first.
5. The tool's result goes back to the model, and it answers (up to 8 tool rounds per message).

**Model policy:** the cat always starts on a model on your PC. Cloud models (☁️ OpenAI, Claude, Gemini and more) and cloud services (☁️ Meshy) are opt-in, are never picked for you, and say so before they send anything.

---

## What it can do

**Quick tip:** anything that changes something (drafts, events, files, notes, scripts, clicks) **asks Yes/No first**.

### 🧠 The brain

| | Feature | Try saying |
|--|---------|---------|
| 🦙 | Local models through llama.cpp, with a **🦙 Models** tab to download, compare, switch and delete them | Settings → 🦙 Models |
| ⚡ | Strata: another engine for the chat model, on or off with one button | Settings → 🦙 Models → ⚡ Strata engine |
| 👀 | Vision: models that can see read your pictures and screenshots | "What's wrong in this screenshot?" |
| 🧠 | Memory and personality saved in your vault, with search by meaning (EmbeddingGemma on its own small server) | "Remember that my dog is Biscuit" |
| 📊 | RAM / VRAM readout under the chat, in the tray and on the taskbar, plus 💤 unload | "Where did my VRAM go?" |
| ⚡ | Short or caveman replies, thinking on/off | `/short` · `/caveman` · `/nothink` · `/think` |
| 🧩 | Slash-command plugins: a **/** menu, side questions, your own plugins, and highlighted plugin and tool words as you type | `/btw what is VRAM?` · `/plugins` |
| 📘 | Skills: how-to guides Neko picks by itself, and writes for you when you ask | "Help me choose a mouse" · "Make a skill for cleaning my inbox" |
| 🧩 | ⇄ Main + Second model, 🤖 helpers (sub-agents), quick model, other local servers, optional ☁️ cloud services (OpenAI, Claude, Gemini, OpenRouter, Mistral, DeepSeek, Groq, Grok) | ⇄ in the chat header · Settings → 🦙 Models |

### 🧊 3D

| | Feature | Try saying |
|--|---------|---------|
| 🧊 | 3D preview windows you spin with the mouse, for scenes the cat builds or your .glb/.obj/.stl files | "Show me a low-poly planet with a moon in 3D" |
| ✥ | Move, turn and resize objects in the viewer, then 💾 save them back to Blender | **✥ Edit** in a 3D window |
| 🧱 | Blender, hidden: the cat models in Blender in the background and shows the result in its viewer | "Make a low-poly tree in Blender, then save it as STL" |
| ☁️ | Meshy AI (opt-in, uses credits): words or a picture become a detailed 3D model | "Use Meshy to make a chubby cat wizard" |

### 🔌 Connect things

| | Feature | Try saying |
|--|---------|---------|
| 🧩 | Outside tools from MCP servers (files, databases, notes apps…) | Settings → Services → 🧩 Outside tools |
| 📓 | Obsidian notes and `- [ ]` to-dos, plus a live "is my vault connected?" check | "Add a to-do: buy cat food by Friday" |
| 📧 | Gmail (search, read, **drafts only**), Calendar, Tasks, Drive | "What's on my calendar this week?" |
| 🌐 | Web search, web pages, weather, news | "Summarize https://…" · "Weather this weekend?" |
| 🎵 | YouTube Music with a player bar | "Play some lofi" / "next song" |
| 💬 | Discord: chat from your phone, alerts, reminders, server bot, Rich Presence | DM the bot · `/ask` |
| 🌐 | Browser dashboard: chat with the cat in Chrome/Edge/Firefox | Settings → General → 🌐 Browser dashboard |

### 💻 Your PC

| | Feature | Try saying |
|--|---------|---------|
| 💻 | Look at files in folders you allow | "What's in my Downloads?" |
| 🧑‍💻 | Create and edit code, run Python, coach mode, GitHub issues and PRs | "Run my game.py and explain the error" · `/coach` |
| 👀 | Look at your screen, clipboard, open apps, media keys/volume, ⏰ timers and reminders | "Remind me in 20 minutes to stretch" |
| 🖱️ | Computer control: click, type and press keys in one app (asks every time, **Ctrl+Shift+Backspace** stops it) | "Click Save in Notepad" |
| 🌡️ | Hardware and network checks: temps, drives, busy apps, Wi-Fi, ping, speed test | "How hot is my GPU?" |
| 🛠️ | NVIDIA driver reset from the tray, the chat, or a Desktop script | "Reset my NVIDIA driver" |

### 🎨 Make things

| | Feature | Try saying |
|--|---------|---------|
| 🎨 | Draw pictures with ComfyUI, and make new versions of a picture | "Draw a grumpy cat in a wizard hat" |
| 🎬 | Animate a picture or make a short video / GIF (Wan 2.2) | `/animate the cat waves` |
| 🧮 | Exact calculator, units and currency, formula explainer, flashcards | "Explain E = mc²" · `/quiz` |
| 📎 | Attach code, PDFs, Word files and pictures | 📎 button, drag & drop, or Ctrl+V |

### 🐱 The cat itself

| | Feature | How |
|--|---------|---------|
| 🐱 | Floating buddy that roams when idle; click it for a small or big chat | **–** button |
| 😺 | Moods: sleeps, yawns, purrs, gets dizzy, wears props while using tools | Pet it with the mouse |
| 🎞️ | Your own drawn or animated character | Settings → Theme |
| 🏠 | The nook: a 3D room on your desktop whose objects open the app's features | Tray menu → 🏠 The nook |
| 🐾 | Cat cursor mode: the buddy turns into a small 3D cat or skunk that runs after your mouse | Tray menu → 🐾 Cat cursor mode, or `/cat` |
| 🗣️ | Animal-babble voice, real Windows voices, or your own Piper voice, 🎤 dictation | 🔇 / 🎤 buttons |
| 🔊 | Voice lines: your own clips ("Mrrp", a purr) for moods and inside spoken answers | Settings → Sounds & Voice |
| ✨ | Themes, fonts, bubble styles, glass, background picture | Settings → Theme |

---

## Getting started (full steps)

**Quick tip:** you need 2 things: **llama.cpp** and the **Angry Blob Cat** installer. The cat starts llama.cpp and downloads models for you.

### 1. Install llama.cpp

1. In PowerShell, install llama.cpp once:
   ```powershell
   winget install llama.cpp
   ```
2. **AMD or Intel card?** You're done: that is the Vulkan build, which works on AMD, Intel and NVIDIA cards. Don't pick a `cuda` download.
3. **NVIDIA card?** For the fastest speed, download the Windows `cuda` zip from [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases), unzip it, and pick its `llama-server.exe` later with **Browse…** (Settings → 🦙 Models → 🔧 llama-server setup).

### 2. Install the app

1. Download the newest **Angry-Blob-Cat-Setup-x.y.z.exe** from the [Releases page](https://github.com/Jes7pwn/Angry-Blob-Cat/releases).
2. Run it. If Windows shows **"Windows protected your PC"** (the app isn't signed with a paid certificate), click **More info**, then **Run anyway**.
3. Pick an install folder and click **Install**. Open **Angry Blob Cat** from the Start menu.
4. Optional: **⚙ Settings → General → Start with Windows** opens it quietly as the floating buddy when you log in.

**To uninstall:** Windows Settings → Apps → Installed apps → Angry Blob Cat → Uninstall. Your settings and memory stay in `%APPDATA%\desktop-assistant`.

### 3. Download a model

1. Open **⚙ Settings → 🦙 Models**.
2. Under **📥 Get more models**, click **📥 Download** on a chat model. **Qwen3.8 27B** (17.7 GB) fits all on a 24 GB card and can see pictures.
3. Wait for the bar under **📦 Your models**.
4. Click **Use for chat**.

<img src="docs/images/models-tab.png" width="560" alt="The Models tab: llama.cpp status, then your models with Use for chat, Quick and Second buttons">

Already have `.gguf` files? **Settings → 🦙 Models → 🔧 llama-server setup → Your own models folder → Browse…**. A model that can see goes **in its own folder** with its `mmproj-….gguf` file.

### 4. First-run checklist

- [ ] Pick your model in the drop-down at the top of the chat.
- [ ] **⚙ Settings → Services**: turn on what you want and follow its setup below.
- [ ] **⚙ Settings → Theme**: pick a character and colors.
- [ ] **⚙ Settings → Sounds & Voice**: turn the voice on or off.

---

## Everyday use

### Chat

<img src="docs/images/chat-tools.png" width="400" alt="Chat with a table answer, a tool chip that says Building a 3D preview, and the RAM/VRAM line under the header">

- Answers show as real **Markdown**: headings, lists, checkboxes, tables, quotes and links (links open in your browser).
- Code blocks get **colors**, a **language label** and a **Copy** button.
- Hover over an answer for **Copy** and **🔊 Listen**.
- **Tool chips** above an answer show what the cat did, like "✓ Checking your calendar".
- **New** starts a fresh chat. **Stop** cancels an answer.
- **Spellcheck** (v0.72): right-click a word with a red underline and pick the right spelling, or **➕ Add to the dictionary**. Works in the mini chat too. Turn it off in **Settings → General**. Your text is checked on this PC; only the word list is downloaded, once.

### 🧩 Slash-command plugins

**Quick tip:** type **/** in the chat box. A menu pops up. Use ↑ ↓ and **Tab** (or click) to pick one.

<img src="docs/images/slash-menu.png" width="320" alt="The / menu above the chat box listing /btw, /caveman, /short and more"> <img src="docs/images/slash-highlight.png" width="320" alt="The chat box with /btw highlighted purple and the words song, playing and youtube music highlighted teal">

While you type, the chat box colors the words that matter:

```
 [/btw] what [song] is [playing] on [youtube music]?
   │            └──────────┴───────────┴── teal: these words bring in a tool (🎵 YouTube Music)
   └── purple: a plugin           red wavy line: a /command that doesn't exist
```

The line above the box says what will happen (which plugin, which tools).

1. **`/btw <question>`** asks a side question. The cat answers briefly, without tools, and the question and answer are **not saved in the chat** (they show with a dashed border). So the main task stays on track.
2. **Built-ins:** `/caveman`, `/short`, `/normal`, `/think`, `/nothink`, `/coach`, `/quiz`, `/animate`, `/focus`, `/cat`.
3. **`/plugins`** lists everything. **`/plugins folder`** opens the folder for your own (`%APPDATA%\desktop-assistant\plugins`).
4. **Make your own:** add a `.md` file to that folder. Two examples are there already:

```markdown
---
name: eli5            # the command: /eli5
emoji: 🧸
description: Explain like I'm five
mode: once            # once = only that message · toggle = on/off, stays on
---
Explain the answer like the user is five years old...
```

```
 /eli5 how do magnets work   ──►  "how do magnets work" + the file's instructions  ──►  model
 /steps  (mode: toggle)      ──►  ON: the instructions go with every message until you type /steps again
```

Plugins are only extra instructions, so they work with **every model**: your local llama.cpp models, another server, or Claude. They also work from the mini chat.

### 📘 Skills: how-to guides Neko picks by itself

**Quick tip:** Settings → General → 📘 Skills → **📂 Open Skills folder**. Six starter skills are made. Then just ask: "help me choose a mouse".

<img src="docs/images/skills-settings.png" width="560" alt="Settings, Skills: the starter skills with a tick each, and one downloaded skill that is off until you allow it">

```
 you ask ──► does it fit a skill? ── yes ──► Neko reads that skill ──► does the task that way
                     │                       (chat shows "📘 Skill: …")
                     └── no ──► normal answer
```

**Make one**

1. Say: "make a skill for writing patch notes".
2. Neko writes it and shows you the whole file.
3. Click **Yes**. It works from your next message.

**Or write it yourself** in your vault, in `Angry Blob Cat\Skills`:

```markdown
---
name: Compare and pick
description: Help choose between products and end with one clear pick.   ← how Neko knows when to use it
when: ["help me choose", "help me pick"]                               ← optional: these words always start it
---
1. Say your pick first, in one sentence.
2. ...
```

**Good to know**

1. `/compare-and-pick` in the chat box uses a skill by hand.
2. Downloaded skills work too: drop in a `.md` file, or a folder with a `SKILL.md`. Neko reads only the text. Scripts inside are never run.
3. 🛡️ Neko checks every file for risky wording ("ignore your rules", "silently upload", "don't ask the user"). A flagged file stays **off** until you allow it, and must be allowed again if it changes. The check catches common tricks, not all of them, so read a downloaded skill before you add it.
4. A skill can't skip a Yes/No. Every tool still asks like before.
5. Neko reads the first 8,000 characters of a skill. Shorter is better for a local model.
6. Skills work in this PC's chat only, not from Discord or the browser dashboard.

| | Plugin | Skill | Action |
|--|--|--|--|
| Starts when | you type `/name` | your request fits | something happens (a time, a word, a mood) |
| Does | changes how one answer sounds | guides a whole task | runs steps |

### Buddy, mini chat and roaming

```
 [ Chat window ]  --click "–"-------->  [ floating cat ]  (always on top)
                                          |  click
                                          v
 [ Chat window ]  <--"⤢ Full chat"---  [ mini chat box ]  (same conversation)
```

- The buddy **bobs, blinks and twitches its ears** when idle, shows **thinking dots** while it works, and **moves its mouth** while talking.
- **Click** the floating cat and it asks what you want: **small chat** (the mini chat, with 🎤, 📎 and the music player), **big chat**, or **big chat, maximized**. Pick a default in **Settings → General → Clicking the buddy**. Clicking **New** in the big window clears the mini chat too. **Drag** the cat to move it; it remembers the spot.
- **Roaming:** when it's idle, the cat **scoots** around in little hops. Touching it makes it sit still for 30 seconds. Turn it off in **Settings → General**.
- **Your own picture:** **Settings → Theme → Choose avatar image** (PNG, GIF, JPG, WEBP or SVG; animated GIFs work).

### 💾 Your chat stays (v0.64)

1. Close or update the app: the chat is back when it opens (newest 200 messages, saved only on this PC).
2. **New** starts fresh. Changed your mind? Click **↩ Bring back the last chat**.
3. An answer failed? Click **↻ Try again** under the error. Queued messages wait.

### 📊 RAM / VRAM readout and 💤 unload

**Quick tip:** click **💤** when a game or ComfyUI needs the graphics card. The model loads again on your next message.

1. Under the chat header: `🧠 RAM 41/128 GB · 🎮 VRAM 21.3/24 GB · 💬 the loaded model`, plus a bar while a model downloads.
2. Hover the tray icon or the taskbar button to see the same numbers. The taskbar button turns into a progress bar while a model downloads.
3. **💤** (next to the numbers, in the tray menu, or in Settings → 🦙 Models) unloads every model now.
4. **⚠️ On the CPU** shows up there when your PC has a graphics card but llama.cpp can't use it. Click it to see why and how to fix it.
5. **Settings → 🦙 Models → ⚡ Speed and memory → "💤 Unload the model after it sits idle for"** sets the automatic unload timer (1 minute to never).

### Moods and reactions

<img width="200" alt="The cat in its detective mood, with a magnifying glass" src="https://github.com/user-attachments/assets/7356b879-2eff-4798-8b25-95e06b17600d" />

**Quick tip:** type **`/focus`** in the chat (or use the tray menu) to make the cat hold perfectly still. Type it again to undo.

Only one mood shows at a time. The strongest one wins:

```
 1. 🎯 Focus mode ........ headband, no movement at all
 2. Reactions (seconds) .. >.< grabbed · 💢 angry · @@ dizzy · ✨ happy · 💕 love · ! startled · ♪ purr
 3. Using a tool ......... 👓 reading · 🔍 detective · ⌨️ typing · 🔧 tinkering · 🎧 vibing · 🖌️ painting · 💡 noted · 😈 plotting
 4. 💤 Asleep ............ eyes closed, Zzz
 5. Idle moods (random) .. 😈 plotting · ⌨️ typing on a laptop · 🔧 tinkering · 🔴 staring at your mouse · 👅 grooming · 👀 looking around · 🥱 yawn
 6. Normal ............... bob and blink
```

| What you do | What the cat does |
|-------------|-------------------|
| Leave it alone for a few minutes (half as long after 11 PM) | Yawns, then **falls asleep** (Zzz). The sleeping cat doesn't roam. |
| Hover over it, click it, type, or send a message | **Wakes up** with a stretch |
| Drag the floating cat | **Holds still, >.< face** and a sweat drop |
| Keep holding it more than 1.5 s | Gets **angry** 💢 |
| Shake it left and right while dragging | **Dizzy** @@ when you let go |
| Wiggle the mouse over it (petting) | **Purrs** ♪ |
| Say "thanks", "good cat", "love you" | 💕 hearts |
| Say "treat", "fish", "snack" | ✨ happy hop |
| Say "pet" or "pat" | Purrs |
| Say "bad cat", "stupid", "shut up" | 💢 angry |
| Say "good night" or "nap" | Falls asleep after answering |
| Say "boo" or "!!!" | Startled ! |
| An action finishes (event made, file written…) | ✨ happy |
| Something fails | Startled ! |

Turn idle moods, reactions, sleep time and focus mode on or off in **Settings → General → 😺 Moods**.

### 🔊 Voice lines (your own "Mrrp")

**Quick tip:** Settings → Sounds & Voice → 🐱 Voice lines → **📂 Open voice-lines folder**, drop a clip into the **purr** folder, press 🔄, then pet the cat.

Each folder is one moment. The folder name says when it plays:

```
%APPDATA%\desktop-assistant\voice-lines\
  greet\     hi.wav               app opens, or you say "hi"
  purr\      purr1.wav purr2.ogg  petting (2+ clips = one picked at random)
  grabbed\   mrrp.wav             you pick up the floating cat
  angry\  startled\  dizzy\  love\  happy\  sleep\  wake\
  done\      yay.wav              a task finished (plays instead of the beep)
  error\     hiss.wav             something went wrong (instead of the beep)
  mrrp\      mrrp.mp3             any other name: used inside answers
```

1. Make short clips: **0.3 to 3 seconds**, `.wav`, `.mp3` or `.ogg`, no silence at the start.
2. Drop them into the folders (empty folders are made for you the first time you press 📂).
3. Press **🔄**. Each folder with clips shows up with a **▶** to try it.

**Inside answers:** with **Read answers aloud** on, the cat is told which clips you have. It can write `*mrrp*`, and while it talks, that word becomes your clip:

```
"Fine. *mrrp* I'll check it."  ─►  says "Fine."  ─►  plays mrrp\  ─►  says "I'll check it."
```

**Tell it when to use each clip (Soul.md):** press **✏️ Describe clips in Soul.md**. It opens Soul.md in your vault with a **Voice lines** section. Write one line per clip:

```
## Voice lines
- mrrp: when I agree grudgingly, or you ask for "one more thing"
- hiss: something broke, or you mention Mondays
```

The cat reads this before every chat, so changing a line changes how it uses that clip. You don't need to update the app. The Settings list shows each line next to its clip.

No spam: the same mood clip plays at most once every 20 seconds (change it in Settings), mood clips stay quiet while the cat is talking, and the volume follows the sound-effects volume.

### ⚡ Actions: "when this happens, do that"

**Quick tip:** Settings → General → ⚡ Actions → **📂 Open Actions folder**. Three examples are made (switched off). Tick **Good night**, then type `/night`.

Each action is one .md file in your vault, in `Angry Blob Cat\Actions`, so you can edit it in Obsidian next to Soul.md:

```
---
name: Good night
when: word "good night"      ← what starts it
also: slash /night           ← more triggers (one, or a "- " list)
do:                          ← steps, top to bottom
  - react sleep
  - clip purr
  - say "Night. Don't stay up too late."
enabled: true
cooldown: 3                  ← seconds before it can run again
---
Notes for people go here.
```

| Trigger | Starts when |
|---------|-------------|
| `mood purr` | the cat purrs, is grabbed, angry, dizzy, startled, happy, love, sleep, wake |
| `word "good night"` | your message has those words (it still goes to Neko too) |
| `event start` / `reply` / `done` / `error` | the app opens, an answer finishes, a task finishes, something fails |
| `slash /night` | you type /night (it shows in the **/** menu and is not sent to Neko) |
| `tool gmail_send` | Neko just used that tool in a chat on this PC |
| `time 08:00` · `time 7:30pm weekdays` · `time 9am sat, sun` | once a day at that time. If the PC was asleep or the app closed, it still runs when it's back within the hour, and is skipped after that |
| `every 30m` · `every 2h` · `every 1h30m` | over and over, counting from when the app started |

| Step | Does |
|------|------|
| `clip mrrp` | plays your voice line (voice-lines\mrrp\) |
| `say "..."` | speaks it in Neko's voice, even with "Read answers aloud" off |
| `react love` | shows a mood on the cat |
| `notify "..."` | a Windows notification |
| `prompt "..."` | extra instructions added to your next message to Neko |
| `ask "..."` | sends it to Neko as if you typed it (waits if Neko is busy) |
| `tool sys_storage {"key": "value"}` | runs one tool and shows the result; switched-off services stay off, and a tool that changes something still asks Yes/No |
| `remember "..."` | saves it to Memories.md after you click Yes |
| `open Discord` | opens an app from your Start menu (Desk service) |
| `open "MSI Afterburner" admin` | opens it as administrator: only apps in the file's `allow-admin:` list, then Yes/No, then Windows' own UAC box |
| `control Notepad "type hello"` | hands the task to Computer control, which clicks and types in that window (Computer control must be on) |
| `play local "daft punk"` | plays songs from your own music folder in your normal music player; `play local` alone shuffles everything |
| `download music https://...` | saves the audio of a music video into your music folder's Downloads, after a Yes/No that shows the title |

1. A mood or event action **replaces** the default clip or beep for it, so you decide what happens.
2. Mistakes show in Settings with a ⚠️, and that file doesn't run. ▶ runs an action now, to try it.
3. Actions run on this PC only. Discord and the browser dashboard can't start them.
4. A step that fails (a tool error, a No) stops the steps after it.
5. An `ask` or `control` step can't follow a `tool` trigger, because it would loop forever.
6. Time triggers run while the app is open, hidden, or shown as the floating cat. A daily one never runs twice on the same day, even after a restart.
7. Admin apps need a list you write yourself, at the top of the file: `allow-admin: ["MSI Afterburner"]`. Neko can't write that line, and a name that isn't on the list never runs.

**🎶 My music (your own files).** Settings → Services → 🎶 My music → **Choose music folder…**. Then ask "play Daft Punk from my music", or use `play local` in an action. Songs are found by folder and file names (Artist\Album\Song.mp3 works well), and your own .m3u playlists by name. "Download this song: <link>" saves the audio into the folder's **Downloads** with [yt-dlp](https://github.com/yt-dlp/yt-dlp), which the app fetches from GitHub the first time (Yes/No first). Only download music you have the right to keep.

**Ask Neko to write one.** Say "every weekday at 9, remind me to drink water" in the chat. Neko writes the file and shows it to you in a Yes/No box; nothing is saved until you click Yes. Neko can also list your actions and delete one (with a Yes/No too). It only works in chats on this PC. Turn it off in Settings → Services → ⚡ Actions.

### Draw your own buddy

Want your own design that still blinks, talks, sleeps and makes the >.< face? Use **⚙ Settings → Theme → 🎨 Your own design**:

1. **Save template…** saves an SVG of the current animal.
2. Edit it in Inkscape, Figma or VS Code. Keep the part names (`body`, `blob`, `eyes`, `mouth-w`…).
3. **Load my design…** puts it in both windows.

Full step-by-step guide: **[docs/CUSTOM-DESIGN.md](docs/CUSTOM-DESIGN.md)**. The templates are in `assets/templates/`.

### Your own animated character

**Quick tip:** draw just `idle`, `thinking`, `talking` and `sleep` first. Every other mood borrows a close picture until you add it.

Replace the drawn cat completely with your own character: **one animated GIF / WebP / PNG per mood** in a folder.

1. ⚙ Settings → Theme → **🎞️ Your own animated character** → **Save template folder…** (placeholder GIFs with each mood's name).
2. Replace the pictures with yours, keeping the names (`idle.gif`, `angry.webp`…). Only `idle` is required.
3. **Load my pack…** → pick the folder. The preview grid shows all 27 moods (dimmed = borrowed).

```
 mood changes (sleep, angry, typing…) ─► the app picks that file
                                          missing? ─► love → happy → idle
```

Full list of moods, when each shows, drawing rules and naming tips: **[docs/CHARACTER-PACK.md](docs/CHARACTER-PACK.md)**.

**Too small?** Settings → General → **Floating buddy size** (75% to 400%), or hold **Ctrl** and scroll the mouse wheel over the floating buddy. For sizes over 200%, draw at 512 px so it stays sharp.

**Only still pictures?** **🪄 Animate my still pictures…** gives each one a fitting motion (breathing, hops, shaking, talking mouth, Zzz…) and loads it.

### Characters

| Character | Look | Personality | Starting colors |
|-----------|------|-------------|-----------------|
| **Angry Blob Cat** | Cat ears that twitch, grumpy brows, whiskers | Grumpy but lovable ("hmph", "mrrp") | Midnight Blob |
| **Stinky Blob Skunk** | Round ears, white stripe, big fluffy tail | Smug and laid-back, light "stinky" jokes | Stinky Night |

Switching animals also switches colors, unless you made custom colors. Each character has its own personality file in memory.

---

## Settings at a glance

**Quick tip:** type a word in **🔎 Find a setting…** at the top. Matching boxes from every tab show up. **Enter** or **Ctrl+S** saves, and closing with unsaved changes asks first.

<img src="docs/images/services.png" width="520" alt="Settings, Services: a short list of cards with On switches, grouped by job, and Save always in view">

| Tab | What's there |
|-----|--------------|
| **General** | Start with Windows, roaming, 😺 moods (focus mode, sleep time), the show/hide shortcut, and the base personality (system prompt) |
| **🦙 Models** | Everything about the brain: download, compare, switch and delete llama.cpp models, Second / Quick / Vision model, speed, and the llama-server setup. See [Local AI](#-local-ai-llamacpp-and-the-models-tab). |
| **Services** | The **service linker**: Google, Web, 🎵 YouTube Music, 🎨 Images, Obsidian, PC, Code and more. Each has an **On** switch; click its name to open its setup. A service that's off can't be used at all. |
| **Theme** | Character, 11 color presets or your own colors, and ✨ **Look** (fonts, bubbles, glass, background). Live preview; **Cancel** undoes it. |
| **Sounds & Voice** | Notifications, sounds, voice style, and 🎤 voice input |
| **Memory & Answers** | Memory on/off, search by meaning, index status, thinking, reply style and the time limit |
| **Updates** | Your version, **Check for updates** and **Update now** |

---

## 🦙 Local AI: llama.cpp and the Models tab

**Quick tip:** open **⚙ Settings → 🦙 Models**, click **📥 Download** on a model, wait for the bar, then **Use for chat**. llama.cpp does the downloading.

```
 Angry Blob Cat ──► 🦙 llama-server :9931 (started by the cat, "router mode")
                      ├─ 📥 downloads (Hugging Face, saved in the Download folder)
                      ├─ 📁 your own models folder (*.gguf, optional)
                    + 🧠 llama-server :9932 = memory search (EmbeddingGemma, downloads itself the first time)
```

**llama.cpp is the standard local engine** ([⚡ Strata](#-strata-engine-optional) is an extra you can switch on). Ollama was removed in v0.38 because llama.cpp is faster, and llama.cpp can download models itself, so nothing is lost.

**What happens when the app opens**
1. The cat checks whether llama.cpp answers at `http://127.0.0.1:9931` (llama.cpp's own default port).
2. If nothing answers, it finds `llama-server.exe` (your Browse… pick, then PATH, then the usual install folders) and starts it in **router mode**: one server, many models, each loaded when a message needs it.
3. It writes `llama-presets.ini` in the app's settings folder each time: your context size, RAM mode, "keep loaded" time, and the 🧠 memory-search model.
4. When the app closes, it stops the server (and the model processes under it).
5. Already running your own `llama-server`? Untick **Start llama-server for me** and the cat just connects to it. The small memory-search server (:9932) still runs, as long as the cat can find `llama-server.exe`.

**🦙 Models tab**

| Part | What it does |
|---|---|
| 🔁 Your old Ollama models | Shows once after the update: each old Ollama pick and its llama.cpp twin, with **📥 Download** |
| 📦 Your models | Everything llama.cpp has. **Use for chat / Quick / ⇄ Second**, ⏸️ pause a download, 🗑️ delete a download |
| 📥 Get more models | Suggestions sized for a 24 GB card (below), plus a box for any Hugging Face name like `unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL` |
| 🧠 Memory search | Whether memory search is running, and **Use for memory search** to swap EmbeddingGemma. It runs in its own small llama-server on port 9932 (log: `llama-embed.log`). **Memory search runs on** (v0.87) picks where: *Automatic* (RAM while ⚡ Strata is on, otherwise the graphics card), *Graphics card*, or *RAM* (uses up to 8 processor threads) |
| 🔀 Which model does what | ⇄ Second, ⚡ Quick and 👀 Vision model |
| ⚡ Speed and memory | Speed-up, idle unload, graphics card or RAM |

**Suggested models (checked 2026-12-21)**

| Job | Model | Download | Size | Fits 24 GB? | 👀 |
|---|---|---|---|---|---|
| 💬 Chat | Qwen3.8 27B | `unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL` | 17.7 GB | ✅ | ✅ |
| 💬 Chat | Qwen3.6 35B-A3B | `unsloth/Qwen3.6-35B-A3B-GGUF:UD-Q4_K_XL` | 22.4 GB | ✅ tight | ✅ |
| 💬 Chat | Gemma 4 26B-A4B | `unsloth/gemma-4-26B-A4B-it-GGUF:UD-Q4_K_XL` | 17.0 GB | ✅ | ✅ |
| 💬 Chat | Qwen4 35B-A3B | `unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS` | 32 GB | part in RAM | ✅ |
| ⚡ Quick | Qwen3.5 4B | `unsloth/Qwen3.5-4B-GGUF:UD-Q4_K_XL` | 2.9 GB | ✅ | ✅ |
| ⚡ Quick / 👀 | Qwen3.5 9B | `unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL` | 6.0 GB | ✅ | ✅ |
| ⚡ Quick | gpt-oss 20B | `unsloth/gpt-oss-20b-GGUF:Q4_K_M` | 11.6 GB | ✅ | ❌ |
| 🧠 Memory | EmbeddingGemma 2 | `unsloth/embeddinggemma-2-GGUF:Q8_0` | 0.31 GB | ✅ | |
| 🧠 Memory | EmbeddingGemma 300M | `ggml-org/embeddinggemma-300M-GGUF:Q8_0` | 0.33 GB | ✅ | |

The list lives in `src/local/model-catalog.js`.

**📊 Memory use and 💤 unloading:** see [RAM / VRAM readout](#-ram--vram-readout-and--unload).

**🔧 llama-server setup (at the bottom of the Models tab)**

| Setting | What it does |
|---|---|
| Download folder | Where downloads go. A Hugging Face cache folder (with `hub` inside, like `D:\hf-cache`) works |
| Your own models folder | Optional `.gguf` files. A folder inside it = one model (a vision model + its `mmproj`, or a split model). If the folder is missing, the app skips it and says so |
| llama-server.exe | Found by itself. **Browse…** to pick another build: `cuda` only for NVIDIA, `vulkan` for any card, `rocm` for AMD |
| Context size | How much chat the model reads at once. More = more graphics memory |
| Extra flags | Used for **every** model. Any other llama-server flag, for example `--flash-attn on` |
| Restart llama-server / Open log (top of the tab) | For when it won't start: the log says why |

**What happened to my Ollama settings?** (once, at the first start of v0.38)

| Before | After |
|---|---|
| Quick or backup model = an Ollama name (`gpt-oss:20b`) | Off, until you pick a llama.cpp model. The 🔁 box offers its twin |
| Vision = an Ollama name (`qwen3-vl:8b`) | `auto` (the chat model, if it can see) |
| Chat model = an Ollama name | Kept: the closest llama.cpp name is used |
| Memory model `embeddinggemma` | Same name, now made by llama.cpp |
| `ollama:` prefix | Ignored: the closest llama.cpp name is used |

**🔧 Models that write tool calls as text (v0.44)**

Some local models (Qwen, for example) sometimes *write* a tool call as text, like `<tool_call><function=blender_run>…`, instead of sending a real one. The cat spots this, runs the tool anyway, and hides the raw text from the chat. Nothing to set up.

**⚡ Speed-up: the drafter (v0.45)**

**Quick tip:** on Unsloth's Qwen4, pick 🦙 Models → **⚡ Speed-up** → **Built-in helper** → Save. On other models pick **Guess from the chat**. Nothing to download.

Something small **guesses** the next few words, and your big model only **checks** them. Checking many words at once is much faster than writing them one by one. In a test with Qwen 4 35B in llama.cpp, a helper model took code from 55 to 86-104 words per second.

```
Neko ──▶ llama-server ──┬─ your chat model (checks the guesses)
                        └─ the guesser      (cheap guesses)   ⇒ faster replies
```

| Choice | What guesses | Download? | Best for |
|---|---|---|---|
| Off | nothing | no | the old behaviour |
| **Built-in helper** (v0.64, experimental) | the helper inside Unsloth's Qwen4 files ("MTP") | no | Qwen4 |
| **Guess from the chat** | text already in the chat (n-gram) | no | editing code, repeating notes |
| **Helper model** | a small model of the **same family** (a small Qwen for a big Qwen), a `.gguf` file or a Hugging Face name | yes | the biggest speed-up |

**Built-in helper** guesses only 1 word ahead: 2 or more can crash NVIDIA cards ([llama.cpp issue 33673](https://github.com/ggml-org/llama.cpp/issues/33673), open in December 2026). If answers stop halfway, switch it off. It needs a recent llama.cpp and is ignored for models without one.

Behind the scenes it goes into `llama-presets.ini`: `spec-type = draft-mtp`, `spec-type = ngram-mod`, or `model-draft = …` in your chat model's section (`spec-type = draft-simple` for a plain small model; MTP, DFlash and EAGLE helpers are recognised by llama.cpp itself). Saving restarts llama-server. If it fails to start, set it back to Off and open the log.

**🎲 Qwen4 settings the cat sets for you (v0.64)**

1. **Sampling** as Qwen recommends, with a different set when thinking is off. Type your own `--temp` (or similar) in Extra flags and yours is used instead.
2. **Its thoughts between tool steps** go back to the model, so it carries on instead of starting over.
3. **Thinking levels:** Qwen4 knows Low and High. Medium becomes High, so pick **Low** for speed.

---

## ⚡ Strata engine (optional)

**Quick tip:** it's one button each way. If Strata isn't better on your PC, press **Back to llama.cpp**. Nothing gets deleted.

[Strata](https://github.com/Niko1221/Strata) is another free program that runs AI models on your own PC. It keeps the busiest parts of the model on the graphics card and the rest in normal memory (RAM).

```
            ┌─ ⚡ Strata (:9941) ────── your chat model ─┐
 your chat ─┤          only one at a time              ├─► graphics card
            └─ 🦙 llama.cpp (:9931) ── your chat model ─┘

 memory search ─► 🦙 llama.cpp (:9932), always
```

1. Open **Settings → 🦙 Models → ⚡ Strata engine**.
2. No Strata yet? Copy the install line shown there, paste it into PowerShell (a terminal on Linux) and press Enter.
3. Pick a model. **"you already have it"** means it uses the Qwen4 files llama.cpp downloaded.
4. Press **Switch to Strata**. It shows the download size and any warnings, and asks Yes/No.
5. Wait for **✅ Strata answers now**. The first start downloads its engine, so it can take a while. Changed your mind? Press **Cancel** (v0.87.1).
6. To go back, press **Back to llama.cpp**, or use **⇄** in the chat header to swap for a moment.

**What changes while Strata is your Main model**

| | On Strata |
|--|--|
| Tools, pictures, thinking on/off | Work the same way |
| Quick model from llama.cpp | Rests. Two chat models don't fit on one card, and swapping for each message would be slow |
| Helpers (sub-agents) | Two work at a time and the rest wait, because Strata's chat memory holds about two full chats (v0.87.1) |
| Speed-up and Extra flags | Not used. Those are llama.cpp settings |
| Memory search | Stays on llama.cpp, because Strata can't do it. It moves to RAM, so Strata gets the whole graphics card (v0.87) |
| Updates | By hand: type `strata update` in PowerShell. The cat switches off Strata's own automatic updates |

### Extras

- **Is it faster?** On one Linux PC with an RTX 3090, Strata's testers measured 180 tokens (pieces of words) per second against 113 for llama.cpp with the same Qwen4 file. The two tests weren't identical, so [compare on your own PC](https://github.com/Niko1221/Strata/blob/main/docs/bench-results/2026-12-04-community-rtx-3090-qwen4-35b-a3b-ud-q4-k-xl/README.md).
- **RAM:** Strata leans on normal memory more than llama.cpp does. 64 GB is comfortable for Qwen4 35B.
- **Won't start?** Press **Open log** (`strata.log`). The reason is also shown under the buttons.
- **Stuck?** If Strata prints nothing for 15 minutes while starting, the cat stops waiting and says so. **Cancel** works at any time.
- **"Strata still has its model on the graphics card"?** The cat won't load a second big model next to it. Try again in a moment, or press **Back to llama.cpp**. If Strata didn't stop, that button becomes **Stop Strata**.
- **Is llama-server off?** **Back to llama.cpp** switches **Start llama-server for me** on again (v0.87.2). So do **Start it** in the chat and **Restart llama-server** in Settings, unless a llama-server of your own is running (v0.87.3).
- **Why did it unload or restart?** [📒 Load history](#-local-ai-llamacpp-and-the-models-tab) gives the reason, for example a crash or changed choices.
- **AMD and Intel cards, and Linux:** Strata supports them, but they are untested with this app.

---

## 🧩 Model extras: Main + Second model, quick model, cloud services

**Quick tip:** the cat always starts on a model on your PC. Everything below is optional.

1. **Marks in the drop-down.** The app asks your Local AI what each model can do: 🔧 tools · 👀 pictures · 💭 thinks first · ⚠️ no tools · 🧠 memory only (can't be picked). A model without 🔧 still chats; it just can't use Gmail, files, search and the rest.
2. **Fewer tools per message.** Only the tools a message is about are sent (words like "calendar", "song", "GPU" wake them). The cat can ask for the rest with `tools_enable`. Turn it off with **Send only the tools a message needs**.
3. **Quick model.** A small fast model answers short everyday messages (no attachment, no special tools). Everything else goes to the model at the top.
4. **⇄ Second model.** Click **⇄ Second** next to a model in 🦙 Models. Then click **⇄** next to the model drop-down, or type `/model`, to swap Main and Second. `/model gemma` makes the model with "gemma" in its name Main. The old Main is unloaded first, so the new one gets the whole graphics card. If Main fails to load, Second finishes the answer by itself.
   - **Any model works:** everything in your models folder and in the download folder (for example `D:\hf-cache`) can go in either slot.
   - **When a model won't load,** the cat reads `llama-server.log` and says why in plain words: *needs a newer llama.cpp*, *download missing or unfinished*, *can't find its file*, *not a GGUF file*, or *didn't fit in memory*.
   - **Damaged download record:** a crash can blank the tiny `refs\main` file that tells llama.cpp where a model is. The cat repairs it before it starts llama.cpp, so you don't download the model again.
   - **📒 Load history:** every model load and unload is written to `model-loads.log` with its date and time, also when llama.cpp does it by itself. Open it in **Settings → 🦙 Models → 📒 Load history**. Each line is saved to the disk at once, so it's still there after a crash. It holds model names and reasons, never chat text or keys.
5. **🤖 Helpers (sub-agents).** For big jobs ("compare these 3 laptops"), the cat can send out up to 4 helpers at once with `agent_run`. Each one gets a fresh chat with only its task, gets the tools its task needs, can read and follow your 📘 skills and Obsidian notes, and reports back. Then the cat writes you one answer. Pick their model in **Settings → 🦙 Models → Helpers run on**: leave it on *Same model as the chat*, or pick another one, like ☁️ DeepSeek (a ☁️ model gets the task and what its tools read). If that model fails before a helper has done anything, the chat's model does the task instead. They still ask you Yes/No before changing anything, and **Stop** stops them too. Turn them off in **Settings → Services → 🤖 Helpers**.
6. **Other servers.** Open **🖥️ Another server on this PC**, tick **Also use an OpenAI-compatible server** and enter its address: LM Studio `http://127.0.0.1:1234/v1`, llama.cpp `http://127.0.0.1:8080/v1`, vLLM `http://127.0.0.1:8000/v1`. Its models show as `name (server)`.
7. **☁️ Cloud services (optional).** All off by default. In **Settings → 🦙 Models → ☁️ Cloud services**: pick a service, open its key page, paste the key, press **Save key**. Its models appear in the model list with ☁️ and the service's name. They're never picked for you.

   | Service | Good to know |
   |---|---|
   | **OpenAI** | Needs API credit. A ChatGPT Plus plan doesn't include it. You can set how hard it thinks. |
   | **Claude** | You can set how hard it thinks. |
   | **Google Gemini** | Its key is separate from the Gmail/Calendar sign-in. |
   | **OpenRouter** | One key for models from many companies. Lists the 40 newest that can use tools; type words in **Only show** to find others. |
   | **DeepSeek** | Flash is cheap, fast and can see pictures. Pro costs more and can't. You can set how hard it thinks, or turn thinking off. |
   | **Mistral**, **Groq**, **Grok (xAI)** | Nothing extra to set. |

   - Every service keeps **its own encrypted key**, so you can have several on at once and use ⇄ between them.
   - **Check** tests the key without sending a chat.
   - When a cloud model answers, your message, matching memories, tool results and pictures (or their descriptions) go to that company, and it costs money on your account there.
   - **A service that isn't in the list?** Many copy OpenAI's API: enter its address and key under **🖥️ Another server on this PC**. An address outside your home network is marked ☁️ too.

```
 your message ─► short and plain? ── yes ─► quick model (if set)
                      │ no
                      ▼
                Main model ── fails to load? ─► Second model (if set)
                    ▲  ⇄ / "/model" swaps them  ▼
```

---

## 🧠 Memory & speed

**Quick tip:** nothing to install: llama.cpp downloads the memory model (EmbeddingGemma) by itself the first time. Then just talk: "remember that my dog is Biscuit".

<img src="docs/images/memory-answers.png" width="520" alt="Settings, Memory and Answers: memory switches, index status, thinking and reply style">

A local model forgets everything when a chat ends. "Memory" means saving notes and pasting the useful ones back into the prompt:

```
every message the model gets ONE text:
┌────────────────────────────────────────────────────┐
│ Soul.md (who the cat is) + newest 40 memories      │ ← same each time → llama.cpp reuses it → faster
│ the chat so far (newest 30 messages)               │
│ your message + time + notes that match by meaning  │ ← RAG
└────────────────────────────────────────────────────┘
```

1. **Where it lives:** `<your vault>/Angry Blob Cat/` (or `%APPDATA%\desktop-assistant\memory` without a vault):
   - `Memories.md`: one fact per line. Edit or delete lines in Obsidian.
   - `Soul.md` (v0.46): who the cat **is**: its name (Neko), how it talks, the rules it keeps. It goes at the very top of every chat. You write it; the cat can only add a line under "## Learned" with `soul_learn`, and you get a Yes/No pop-up first. Notes inside `<!-- -->` are for you and are never sent to the cat. **Settings → 🧠 Memory → 👻 Open Soul.md** opens it.
     ```
     Soul.md      ─► who Neko IS     (name, tone, rules; rarely changes; you write it)
     Memories.md  ─► what Neko KNOWS (facts about you; grows; the cat writes it)
     ```
     The first time, Soul.md is made from a default soul, your Settings personality (if you changed it) and the lines from the old `Personality - Angry Blob Cat.md` (that file isn't read anymore; delete it when you like). If Soul.md is missing or empty, the Settings personality box is the backup. `memory_save` refuses facts like "User's name is Neko", because that's the cat's name.
2. **Tools:** `memory_save`, `memory_search`, `memory_forget`, `soul_learn`, `memory_save_image`, `memory_show_image`.
   - ⚠️ **Facts that disagree (v0.78.1):** the cat keeps both, warns itself in every chat, and asks you which one is right. It never deletes one by itself.

     ```
     "I like tea" + "I don't like tea" ─► both stay in Memories.md ─► flagged ─► you pick ─► Yes/No ─► the wrong one goes
     ```

     It uses simple word rules (yes/no opposites, and things you have one of: name, home, work, birthday, age, favorites), so unusual wording can slip past. If both facts are true, reword one in Obsidian and the flag goes away.
   - 🖼️ **Pictures (v0.54):** pictures you send in the chat are only kept 30 days. Say "remember this picture" and the cat keeps a copy in `<your vault>/Angry Blob Cat/Pictures/` plus a `🖼️ Picture img_…` line in Memories.md. "Show me the cat picture I sent" finds it again (by id or by words) and shows it in the chat.
     ```
     you send a picture ─► "remember it" ─► memory_save_image ─► Pictures/2026-12-17 black cat … img_d9598512.png
                                                              └► Memories.md: 🖼️ Picture img_d9598512: black cat …
     "show me that picture" ─► memory_show_image ─► picture card in the chat (Open / Folder / Copy)
     ```
   - 👀 `pc_look_image` lets the cat **see** a picture file in your allowed PC folders (the vision model describes it), not just open it for you.
3. **RAG (search by meaning):**
   ```
   your notes ──► chunks ──► EmbeddingGemma (llama-server :9932) turns each into numbers (its meaning)
              ──► saved in %APPDATA%\desktop-assistant\memory-index.json
   question  ──► its numbers ──► closest chunks ──► added to your message
   ```
   The index updates every 15 minutes (changed notes only). Without the embedding model, it falls back to word search.
4. **Speed (Settings → 🦙 Models and Memory & Answers):** keep the model loaded (30 min), thinking **Low**, send only the newest 30 messages, and warm the model up at start.
   - **⏱️ Stop an answer after 15 minutes** (v0.45): a stuck model or tool can't hang the cat anymore. Time waiting for your Yes/No doesn't count. 0 = never. Tests of local models found the same small job can take 1 minute in one run and 21 in another, so a limit is a safety net.
   - **✂️ Long chats always fit** (v0.69): when a chat is bigger than the model's **Context size**, the oldest messages are left out of what's sent, then very long texts are shortened. A chip says so: "✂️ Long chat: left out 6 older messages". Your saved chat doesn't change. See it often? Raise **Context size** in 🦙 Models, or tick **Send only the tools a message needs** (every tool switched on takes a lot of room).
   - **✂️ Cut-off answers say so** (v0.70): when the model runs out of room halfway, the answer ends with "Cut off here" and a **▶ Keep going** button.
   - **🔧 24 tool steps per message** (v0.80, was 8): big jobs, like changing a long code file, stop less often. When the steps run out, press **▶ Keep going**: the cat now remembers what its tools found, so it carries on instead of reading everything again. Change the number (4 to 60) in Memory & Answers. On a cloud model, more steps can cost more.
5. **💭 Thinking:** *Off*, *Low*, *Medium*, *High*, *Extra high* (for hard jobs, Qwen4) or *Model's default*. Works with gpt-oss, Qwen (like `qwen3.8`), DeepSeek and other models that think before answering. **Off** answers right away and is the fastest. gpt-oss can't fully stop thinking, so it uses Low instead. Switch it quickly with **`/nothink`** and **`/think`**. `/think` goes back to your last level, and `/think high` picks a level. If a model doesn't understand levels (only on/off), or can't think at all, the app notices and adjusts by itself.

   ```
   /nothink ──► answers right away ⚡      /think ──► thinks first, then answers 💭
   ```

   **Auto (v0.79, off unless you pick it):** type **`/think auto`** and the cat picks a level for each message. Any other level you choose always wins.

   ```
   "thanks!"          ──► off   answers right away
   "play some lofi"   ──► low   a quick think
   "debug this code"  ──► high  slow and careful
   ```

   It works by looking for certain words, code and long messages, so it can guess wrong. It never uses *Extra high* by itself. It picks levels for Qwen3, Qwen4, gpt-oss and DeepSeek running on this PC; other local models get Low. Cloud services keep their own setting. If you typed a `--reasoning` flag in Extra flags, that flag decides.
6. **Reply style:** *Normal*, *Short* (1-3 sentences) or *Caveman* ("Me fix bug. Bug gone."). Fewer words means the answer finishes sooner, because the model writes one word at a time. Code, paths and numbers stay complete. Switch it quickly by typing **`/short`**, **`/caveman`** or **`/normal`** in the chat.
7. **Run the chat model on** (in 🦙 Models): where the chat model lives while it answers.

   | Choice | Where | Speed with a 20B model (rough guess) | Good for |
   |--------|-------|--------------------------------------|----------|
   | **Graphics card** (default) | GPU; the model steps aside while ComfyUI draws or renders | ~80-120+ words/s | Fastest answers |
   | RAM only | System RAM, on the CPU | ~10-25 words/s | Keeping the GPU 100% free (games, ComfyUI) |

   Behind the scenes: **RAM** starts llama-server with 0 GPU layers (`n-gpu-layers = 0`). **Graphics card** unloads the models while ComfyUI draws; they load again for the next answer. "A3B"-style models (only ~3 billion parameters active per word) run fairly well on a CPU. With 128 GB of RAM, even bigger models fit in RAM (slowly).

---

## 📎 Attachments (files, PDFs, pictures)

**Quick tip:** press **Ctrl+V** in the typing box to attach a screenshot. Then ask "what's wrong in this error?" or "make a watercolor version".

```
 📎 / drag & drop / Ctrl+V
        │
        ├─ .py .js .txt .md .csv .json .ipynb ... ─► the text goes with your message
        ├─ .pdf ─────────────────────────────────► its text is pulled out, page by page
        ├─ .docx (Word) ─────────────────────────► its text is pulled out
        └─ pictures (png jpg webp gif bmp) ──────► 👀 a vision model looks at it and
                                                    tells the chat model what's in it
                                                         │
                         "make it night time" ───────────┴─► 🎨 ComfyUI makes a new version
```

### Attach something

1. Click **📎** (left of the typing box, or in the floating cat's mini chat) and pick one or more files. Or **drag files** onto the window, or **Ctrl+V** a picture.
2. Each file shows as a chip above the typing box, like `🐍 game.py 2 KB ✕`. Click **✕** to remove one.
3. Type your question (or nothing) and press **Send**.

Limits: 25 MB per file. Very long files are cut after about 40,000 characters (roughly 10,000 words). A ⚠️ on a chip means the file couldn't be read, for example a scanned PDF with no text in it.

### Pictures: one-time setup

Most suggested chat models can see (👀), so pictures go straight to them. If yours can't (gpt-oss), a small model that can see looks first and describes what's there.

1. **⚙ Settings → 🦙 Models → 📥 Download** Qwen3.5 9B (6 GB, once).
2. **⚙ Settings → 🦙 Models → 👀 Vision model**: leave it on `auto`; the badge should say **Ready**. Leave it empty to turn this off.

### Make new versions of a picture

Needs **🎨 Images** set up (see [Images](#-images-draw-pictures-with-comfyui)). It uses the same Z-Image Turbo model, so no extra download is needed.

1. Attach the picture (📎 or Ctrl+V).
2. Ask for the change: "make a watercolor version", "make it night time", "turn this sketch into a 3D render".
3. The cat calls `draw_image` with your picture as the starting point. Keep going with "now make it pinker": it starts from the last picture each time.

How much it changes (the cat picks; you can ask for "a small change" or "a loose remake"):

| strength | Result |
|----------|--------|
| 0.3 | Small touch-ups. Same layout, new colors and details |
| 0.6 | New version. Same idea and layout, new look (default) |
| 0.85 | Loose remake. Only the rough shapes and colors stay |

> This is **image-to-image**: great for style changes and redraws. For exact edits ("remove the cup, keep everything else"), an edit model like Qwen-Image-Edit does better. Load its ComfyUI workflow with **Use my own workflow…**. The app fills in your picture's **Load Image** box and the prompt.

**PC files too:** with **PC** turned on, the cat can also read PDFs and Word files in your allowed folders ("summarize C:\Users\me\Documents\report.pdf").

Copies of attachments are kept in `%APPDATA%\desktop-assistant\attachments` for 30 days, so the chat can still use them later in the conversation. Nothing is uploaded: the vision model and ComfyUI run on your PC.

---

## 🧊 3D previews

> **Quick tip:** ask *"show me a solar system in 3D"* and a window opens. Drag to spin, right-drag to pan, scroll to zoom. Drop any .glb .obj .stl file onto the window to look at it.

<img src="docs/images/3d-preview.png" width="560" alt="A 3D preview window with a pink knot and a yellow rounded cube on a grid, and the toolbar: Fit, Spin, Wire, Grid, Bg, Save, Code">

Turn it on: ⚙ Settings → Services → **🧊 3D previews** (on by default). Works only from this PC's chat windows (not Discord or the browser dashboard).

```
 you: "show me a DNA helix in 3D"
   │
   ▼
 model writes a small three.js scene ──► preview_3d_scene { title, code }
   │
   ▼
 🧊 a new window opens (up to 4 at once; the oldest closes)
   │  error in the code? the window shows it AND the model gets it,
   │  so it fixes its code and tries again by itself
   ▼
 toolbar:  ✥ Edit · ⟲ Fit (F) · ↻ Spin (S) · ▦ Wire (W) · ▤ Grid (G) · ◐ Bg (B) · 📷 Save PNG (P) · { } Code (C)
```

1. **Scenes from words** (`preview_3d_scene`): the model writes three.js code; the window gives it `THREE`, `scene`, `camera`, `controls`, `onFrame(fn)` for animation and a few add-ons (rounded boxes, noise, teapot...).
2. **Your 3D files** (`preview_3d_file`): .glb .gltf .obj (+ .mtl) .stl .ply .fbx .3mf from your allowed PC folders. Animations in .glb/.fbx play by themselves.
3. **Close them** (`preview_3d_close`), or just close the windows.

Safety: the window is sandboxed, has no Node.js and **no internet** (a Content-Security-Policy blocks every outside address), can't navigate away, and can only read the one file you asked for (and the textures next to it) inside your allowed folders. Big files: up to 200 MB.

**Which graphics chip draws it?** Settings → Services → 🧊 3D previews. The default is the **built-in graphics** in your CPU (Radeon / Intel), so the graphics card's memory stays free for the model.

### 🌐 Live web pages

> **Quick tip:** type `/think xhigh`, then ask *"make a ray-marched black hole in WebGL with mass and tilt sliders"*. Type `/think low` afterwards for fast everyday answers.

<img src="docs/images/page-preview.png" width="560" alt="A live page preview: a black hole drawn with WebGL, a panel with Mass, Tilt and Glow sliders, and the toolbar: Reload, Full, Save, Code">

```
 you: "make a fluid simulation with sliders"
   │
   ▼
 model writes one full web page ──► page_preview_show { title, html }
   │                                    │ saved in  Documents\Angry Blob Cat 3D\Pages
   ▼                                    ▼
 fixes only the broken part ◄── errors (with line numbers), shader errors,
 page_preview_edit              blocked links, speed, "is it blank?"
   │
   ▼
 🌐 the page runs live:  ⟲ Reload · ⛶ Full · 💾 Save · { } Code
```

1. **Make one:** ask for anything visual: shaders, particles, three.js worlds, canvas games, animated pages.
2. **Change it:** say what to change ("slower, and more blue"). The model edits the saved page instead of writing it all again.
3. **Open it again:** *"open my black hole page"*. The version before the last change is next to it as `.html.bak`.
4. **Make it prettier:** say *"start from the cosy island and make it a snowy village"* (a good-looking scene that comes with the app), or *"look at it and make it look better"*.
5. **Show it your taste:** drop one or two pictures you like into `Documents\Angry Blob Cat 3D\References`. The model compares its page with the newest two.
6. **Page made of several files?** A page here is one single file, so a font or picture next to it can't load. The report says which kind of file is missing, and if the page still drew.
7. **Slow?** Pick the graphics card in "Draw 3D with" and restart the app. It shares memory with the model.

<img src="docs/images/page-base.png" width="560" alt="The cosy island base: a floating island at sunset with a cottage, glowing windows, pine trees, flowers, clouds and chimney smoke">

```
 page_preview_look:  📸 screenshot + your References ──► 👀 vision model ──► "too dark, flat grass"
                            ▲                                                      │
                            └────────── page_preview_edit fixes the worst ◄────────┘   (twice at most)
```

Looking needs a model that can see (Settings → 🦙 Models → 👀 Vision). The pictures stay on this PC, unless you picked a cloud model for vision.

Safety: the page runs in a locked box: no internet, no files, no pop-ups and no way to reach the app. three.js (with its add-ons, like bloom) comes from inside the app, so links to the usual three.js download sites still work. Other online libraries and fonts are blocked, and the model is told. The 🦀 Tauri preview can't take pictures yet, so the "is it blank?" check and looking don't work there.

---

## 🧱 Blender and Meshy AI

> **Quick tip:** install Blender (free, blender.org), turn on ⚙ Settings → Services → **🧱 Blender**, then ask *"make a low-poly tree in Blender"*. No Blender window opens: the tree appears in the cat's 3D viewer.

```
 you: "make a low-poly tree"           you: "use Meshy to make a cat wizard"
   │                                      │  (asks: this spends Meshy credits)
   ▼                                      ▼
 blender_run (asks Yes/No,            meshy_text_to_3d ──► api.meshy.ai (1-5 min)
 shows the script)                        │
   │                                      ▼
   ▼                                  meshy-cat-wizard-….glb in your 3D folder
 Blender runs HIDDEN                      │
 (blender.exe -b workshop.blend)          │  "now make its hat red"
   │  saves workshop.blend                ▼
   │  exports workshop.glb ◄──────── blender_import + blender_run
   ▼
 🧊 the cat's 3D viewer opens it   (+ render: true shows a picture in the chat)
```

1. **Turn on 🧱 Blender** in Settings → Services. Click **Check**: it finds `C:\Program Files\Blender Foundation\Blender x.y\blender.exe` by itself, or paste the path.
2. **Ask for a model.** Each step builds on the same scene (the "workshop"); say "start over" for an empty scene.
3. **Save it:** "save it as STL for printing" (`blender_export`: glb, gltf, fbx, obj, stl, blend).
4. **Move things yourself:** in the 3D viewer click **✥ Edit**, click an object, then drag the arrows. **1** ↔ Move · **2** ⟳ Turn · **3** ⤢ Size · **Ctrl+Z** undo · **Esc** let go. Click **💾 Save to Blender** (or Ctrl+S) and the hidden Blender scene gets the new places, so the cat's next step builds on them.
   ```
   ✥ Edit ─► click object ─► drag arrows ─► 💾 Save to Blender ─► workshop.blend updated
   ```
   <img src="docs/images/3d-edit-move.png" width="520" alt="3D viewer in Edit mode: a ball selected with move arrows, the Move / Turn / Size / Undo / Save to Blender bar, and a note: Saved to Blender, 1 object moved">

   You can move things in any 3D window (Meshy models, your own files); 💾 only shows in Blender windows.
5. **Take over by hand:** "open it in Blender" (`blender_open_window`) opens the real Blender window.
6. **Meshy (optional, cloud):** turn on ☁️ Meshy AI, paste your key from meshy.ai → Developers → API keys, **Save key**. Then "use Meshy to make …" or "turn this photo into 3D" (`meshy_text_to_3d`, `meshy_image_to_3d`, `meshy_balance`). If it takes longer than 10 minutes, `meshy_check` picks the same job up again (never a second paid job).

Everything is saved in **Documents\Angry Blob Cat 3D** (📁 Open 3D folder in Settings). Both work only from this PC's chat windows.

Safety: a Blender script is Python running as you, so every `blender_run` asks Yes/No and shows the whole script, with a 3-minute limit. Files come only from your allowed PC folders or the 3D folder. Meshy is off until you save a key, and each new model asks first because it spends credits; your prompt or picture is sent to Meshy.

**Prefer no code?** Meshy also has a remote MCP server. Add it to [mcp.json](#-outside-tools-mcp): `"meshy": { "url": "https://mcp.meshy.ai/mcp", "headers": { "Authorization": "Bearer msy_…" } }`.

---

## 🏠 The nook (a 3D room on your desktop)

> **Quick tip:** right-click the tray icon → **🏠 The nook**, then click the jukebox. Your character walks to it and your music opens.

<img src="docs/images/nook.png" width="330" alt="The nook: a brick alley room behind a round arch, with a jukebox, desk, easel, shelves and the skunk standing inside">

```
 you click the jukebox ─► your cat walks to it ─► the room says one word: "music"
                                                     │
                          not on the app's list? ◄───┤
                              nothing happens        ▼
                          switched off? ─► Settings opens     on? ─► YouTube Music opens
```

1. **Open it:** tray menu, the buddy's click menu, or ⚙ Settings → General → 🏠 The nook. If it was open when you quit, it opens again next time.
2. **Move it:** drag the nook anywhere. **Ctrl + mouse wheel** makes it bigger or smaller.
3. **Use it:** click an object. Some open a window (chat, music, Settings). Others put a start in the chat box, like *"Search the web for "*, and you finish it. Nothing is sent by itself.
4. **Change it:** move the mouse over the nook and press **Decorate**.
   - Drag objects and edge pieces. Click one to turn, resize, recolor, copy, swap or remove it, or to choose what it opens.
   - **Isometric** and **Top** help you place things. **Move view** or right-drag slides the view.
   - **When objects touch:** Stop, Push or Overlap. This only matters while decorating.
   - Pick the frame's shape, colors, edges and sign, the wallpaper, or a see-through back wall.
   - **Ready-made rooms:** Old library, Green bookshop, Brick alley and **Moonlit Study** (v0.81: dark green walls, an arched window with the moon, a balcony with vines and an armchair with a sleeping cat). Each inside keeps its own objects, so you can switch back anytime.

   <img src="docs/images/nook-moonlit.png" width="330" alt="Moonlit Study: a dark green two-floor library behind a pointed arch, with a moonlit window, telescope, bookshelves, vines and a black cat asleep in a green armchair">

5. **Add your own files:** choose **Upload…** in any list. PNG, JPG, WebP, GIF, AVIF, MP4, WebM and .glb, up to 64 MB each.
   - A GIF pixel is fully clear or fully solid. Animated WebP and WebM (VP9) also keep soft, half-clear edges.
   - **Open templates** gives you pictures with the right sizes to draw on, two .glb starters and a guide.

6. **Pick who lives there:** the nook shows the character you use in the app. Change it in ⚙ Settings → Theme and the nook follows right away.

```
 animated character pack ─► if none: your own picture ─► if none: your SVG design ─► if none: the cat or skunk
                                              │
                                              ▼
                 256 x 256 pixels, few colors, ordered dithering ─► stands in the room
```

**Animations (v0.82):** Decorate → **Animations**.

| Choice | What moves |
|---|---|
| **Same as Windows** (normal) | Everything, unless "Animation effects" is off in Windows |
| **On** | Everything, whatever Windows says: twinkling stars and lights, swaying plants, blinking little cats, a breathing cat on the armchair |
| **Character only** | Your character and your own GIFs, not the room. Easier on the graphics chip |
| **Off** | Only your own GIFs and videos |

When nothing happens for a while, your character does something by itself, like yawning or grooming. A pack does this only with the moods it has pictures for.

Your character copies what the app is doing: it thinks and talks with the chat, dances while YouTube Music plays, and naps after you unload the model. A mood your pack has no picture for uses the closest one it has. A plain picture just hops along.

### Extras

- **Safe by design:** the room has no internet, no Node.js and no way to call the app, except a short list of requests. An imported 3D model can't run anything.
- **Where it's kept:** `%APPDATA%\desktop-assistant\nook` (`design.json`, `files`, `templates`), as normal files.
- The clear strip around the frame (for the glow and hanging pieces) catches mouse clicks, so it can cover part of a desktop icon.
- It draws on the graphics chip you chose for 🧊 3D previews, and draws nothing while hidden.
- **Neko** can live there with any character: Decorate → Character → Neko.
- Not there yet: a back view of the characters, and objects that run one of your ⚡ Actions.

---

## 🐾 Cat cursor mode

> **Quick tip:** type **`/cat`** in the chat, then move your mouse. Type it again to change back.

<img src="docs/images/cat-cursor.png" width="720" alt="The black cat and the skunk: running, swatting, pouncing, pushing yarn, purring, on its back, and the skunk running and with its tail up">

```
 your buddy ─► puff of smoke ─► a 3D cat hops out and runs after your mouse
      ▲                                      │
      └──── puff ◄──── it runs home ◄──── /cat again
```

1. **Turn it on:** `/cat`, the tray menu, the buddy's click menu, **Ctrl + Shift + Alt + C**, or ⚙ Settings → General → 🐾 Cat cursor mode. If it was on when you quit, it comes back next time.
2. **Move your mouse:** it keeps right up with the pointer, walking or running, and stops with a paw on it. The rest of the cat stays beside the pointer, so you can see what you click.
3. **Play with it:**

   | You | The cat |
   |--|--|
   | left click | left paw |
   | right click | right paw |
   | click the wheel | rears up, both paws |
   | drag something | pushes a ball of yarn |
   | scroll | rolls like a ball |
   | wiggle the mouse a little | purrs and turns around, with hearts |
   | shake the mouse hard | spins and falls on its back (the skunk lifts its tail…) |
   | do nothing | sits after 3 seconds, then licks a paw, meows, stretches, and lies down to sleep after 45 |
   | wake it up | lifts its head, gets up, and stretches (move far and it hurries) |
   | ask it something | sits and waits with a loading wheel on its forehead, then hops when the answer is done |

4. **Change it:** animal (cat, skunk, or the same as your character), size, reactions on or off, the shortcut, and on Windows a **paw instead of the arrow**.
5. **Chat while the cat is out:** press your normal show/hide shortcut or click the tray icon.

### Extras

- Clicks go straight through the cat, and it never takes the keyboard from the window you're in.
- **Private:** for the reactions, the app sees mouse buttons and the wheel while the cat is out. It never sees the keyboard, and saves and sends nothing. With reactions and the paw off, that helper doesn't run at all.
- **Linux:** clicks and scrolling need `xinput` (CachyOS: `sudo pacman -S xorg-xinput`). Without it the cat still follows. On Wayland it only knows where the mouse is over some windows.
- **The models are ours:** `scripts/make-pets.mjs` builds both from numbers, so change a number and run it again. The .glb files have a skeleton with a neck, a bending back, ankles and a smooth tail, plus 20 moves, and open in Blender.
- The idea comes from [Cat Cursor](https://www.catcursor.space/). No code or art from it is used here.

---

## 🧩 Outside tools (MCP)

**Quick tip:** most MCP servers' READMEs show a `"mcpServers"` block. Paste it into **mcp.json** and click **Reconnect**.

1. **⚙ Settings → Services → 🧩 Outside tools (MCP)** → turn it **On**.
2. Click **Open mcp.json**. It's in `%APPDATA%\desktop-assistant\mcp.json`:
   ```json
   {
     "mcpServers": {
       "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Users\\you\\Notes"] },
       "remote": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } }
     }
   }
   ```
3. Save it, then click **Reconnect**. Each server shows ✅ with its tool count, or ❌ with the problem.
4. Look at mcp.json again: your keys now say `🔒saved:…`, because the real ones were encrypted. To change a key, type the new one over that text and click **Reconnect**.

- Tools ask **Yes/No** first unless the server marks them read-only. Add `"askEveryTime": true` to a server to always ask, or `"disabled": true` to skip it.
- A server's tools are sent when you mention its name ("search my **files**…"); otherwise the cat can ask for them.
- What a tool returns is treated as information, never as orders.

```mermaid
flowchart LR
    json["mcp.json<br/>(in %APPDATA%\desktop-assistant)"] --> rc["Reconnect"]
    rc --> s1["files server<br/>(runs on your PC)"]
    rc --> s2["remote server<br/>(url + key)"]
    s1 --> t["tools named mcp_files_…"]
    s2 --> t2["tools named mcp_remote_…"]
```

---

## 📓 Obsidian (notes and to-dos)

**Setup:** ⚙ Settings → Services → Obsidian → **Choose vault folder** (the folder with a hidden `.obsidian` folder inside). Then **Save**.

**Check it:** ask "Is my Obsidian vault connected?". The cat runs **obsidian_status**, a live check of the folder, note count and memory index, instead of answering from old notes.

Try: "What to-dos do I have in Obsidian?", "Find my notes about the cat cafe", "Make a note called Ideas/Blob merch with 3 ideas", "Add a to-do: buy cat food by Friday".

- To-dos are normal checkboxes: `- [ ] Buy cat food 📅 2026-12-09`. The 📅 date works with the "Tasks" community plugin too.
- New to-dos go into `Tasks.md` (change it in Settings).
- It asks **Yes/No** before it creates a note, adds to one, or checks off a to-do. It can't delete notes, and it stays inside your vault.

---

## 📧 Google (Gmail, Calendar, Tasks, Drive)

**Quick tip:** Google shows the credentials file **only once**, when you create it. Click **Download JSON** right away and save it somewhere easy, like `Documents`.

This takes about 10 minutes, one time. You're making your own private "app" in Google so the assistant can ask for permission to use your account.

**A. Make a Google Cloud project**
1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with your Gmail account.
2. Click the project picker at the top left, then **New project**. Name it `Desktop Assistant` and click **Create**.
3. Make sure the new project is selected in the project picker.

**B. Turn on the four APIs**
4. Open each link and click **Enable** (check the project name at the top first):
   - [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
   - [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
   - [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
   - [Google Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com)

**C. Set up the sign-in screen**
5. Go to [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**.
6. App name: `Desktop Assistant`. Support email: your Gmail. Click **Next**.
7. Audience: choose **External**. Click **Next**.
8. Contact email: your Gmail. Click **Next**, agree, then **Create**.
9. Open **Audience** in the left menu. Under **Test users**, click **Add users**, type your Gmail address and click **Save**.

**D. Make the credentials file**
10. Open **Clients** in the left menu, then click **Create client**.
11. Application type: **Desktop app**. Name: `Desktop Assistant`. Click **Create**.
12. Click **Download JSON** and save the file.

**E. Connect the assistant**
13. In the assistant, open **⚙ Settings → Services → Google**, click **1. Add credentials file**, and pick the JSON file.
14. Click **2. Connect Google**. Your browser opens.
15. Choose your account. Google warns **"Google hasn't verified this app."** That's expected, because it's your own app. Click **Continue**.
16. Tick all the permission boxes and click **Continue**. When the page says "All set," go back to the assistant.

**Try it:** "What's on my calendar this week?", "What tasks are due soon?", "Add a task to call the bank on Friday", "Any unread emails from today?", "Find my notes about taxes in Drive."

**Good to know**
- The assistant can **create drafts** but can **never send** email. You review and send drafts in Gmail.
- If you connected before Tasks was added, Settings shows ⚠️. Turn on the Tasks API (part B), then click **Disconnect** and **Connect Google** again.
- Before it creates a draft, calendar event or task, or marks a task done, a pop-up asks you **Yes** or **No**.
- Your sign-in and a copy of the credentials file are saved encrypted with Windows' own protection, in `%APPDATA%\desktop-assistant\`. After connecting, you can delete the JSON file you downloaded.
- While the Google app is in "Testing" mode, Google signs you out every 7 days. If tools stop working, click **Disconnect**, then **Connect Google** again.
- To remove access completely, visit [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

---

## 🌐 Web: search, pages, weather, news

**Quick tip:** set your **home town** in **Settings → Services → 🌐 Web**, then just ask "what's the weather?"

```
 "what's new in llama.cpp?" ─► web_search ─► top results ─► web_fetch the best 1-2 ─► answer + sources
 "weather this weekend?" ─► weather_get (Open-Meteo, free, no key)
 "tech news?" ───────────► news_headlines (your RSS feeds)
```

| Tool | What it does |
|------|--------------|
| `web_search` | Searches the web. **DuckDuckGo** by default (free, no account). For the most reliable results, switch to **Brave Search** (free API key, 2,000 searches a month) or your own **SearXNG** server. |
| `web_fetch` | Opens a page and reads its text (links you give it, or search results). |
| `weather_get` | Now plus up to 7 days, °F or °C (automatic from your Windows region). |
| `news_headlines` | Latest headlines from your feeds. The defaults are Hacker News, BBC World, The Verge and PC Gamer. Add your own as `Name | RSS link`, one per line. |

**Safety:** `web_fetch` refuses addresses inside your PC or home network, so a web page can't trick the cat into poking your router or llama.cpp. It connects only to the address it checked.

**If DuckDuckGo says "robot check":** wait a minute, or switch to Brave: get a free key at [api-dashboard.search.brave.com](https://api-dashboard.search.brave.com), choose Brave in Settings, and paste the key.

---

## 🎵 YouTube Music

**Quick tip:** click 🎵 in the top bar and sign in to YouTube Music once. Then ask: "play some lofi", "pause", "next song", "play my liked songs".

```
you: "play Daft Punk"
  └─► music_play ─► hidden YouTube Music window searches and plays it
                          │
     player bar ◄─────────┘  (full chat AND the mini chat)
     [cover] One More Time · Daft Punk   ⏮ ⏸ ⏭ 🎵
```

1. Music plays in a hidden window running the real music.youtube.com website. Closing that window only hides it, so music keeps playing.
2. Your sign-in is saved in its own private profile, separate from the rest of the app.
3. Tools: `music_play` (song, album, playlist, artist or your likes), `music_control` (pause, resume, next, previous, volume) and `music_now_playing`.
4. If YouTube changes its website, the buttons may need updating in `src/music.js`.

---

## 💬 Discord

**Quick tip:** after setup, just DM the bot from the Discord app on your phone. It's the same cat, with the same tools and memory, as long as your PC is on.

```
 📱 Discord (phone) ──► Discord ◄── bot connection (outgoing only) ── 🖥️ Angry Blob Cat ─► llama.cpp, tools, memory
```

### Setup (once, about 10 minutes)

1. Go to **[discord.com/developers/applications](https://discord.com/developers/applications)** → **New Application** → name it "Angry Blob Cat".
2. **Bot** page → **Reset Token** → **Copy**.
3. Same page: turn on **Message Content Intent** → **Save Changes**. (It's free, with no review, for bots in under 100 servers.)
4. In the app: **⚙ Settings → Discord** → paste the token → **Save token & connect**. The badge turns **Online**. The token is stored encrypted, never in settings.json.
5. Click **Invite the bot to my server** and pick your server. (No server? In Discord: **+** → *Create My Own* → *For me and my friends*.)
6. In Discord, click the bot in the member list → **Message** → "hi". Or click **Send me a test DM**.

The bot belongs to **you**: the person who made the application is the owner, and everyone else is ignored unless you allow guests.

### What it can do

| Feature | How |
|---------|-----|
| **Chat from anywhere** | DM the bot. Send pictures, PDFs or .py files too (same as 📎). Drawn pictures come back as images. |
| **Approve actions** | Writing files, calendar events and posts show **✅ Yes / ❌ No** buttons. Only you can press them, and they time out after 5 minutes. |
| **Alerts** | "Action done" / "picture ready" DMs (optionally only when you're away from the PC), GPU too hot, drive almost full. |
| **Reminders** | "Remind me at 5pm to stretch" (in the app or Discord) → a DM at 5. Saved, so they survive a restart. |
| **Morning briefing** | Pick a time. You get calendar, to-dos and weather as a DM. |
| **In your server** | @mention the cat (or reply to it) in allowed channels. |
| **Slash commands** | `/ask`, `/draw`, `/status` (temps), `/music`, `/focus`, `/new` (fresh conversation). |
| **Guests** (off by default) | Friends can chat with it (and optionally `/draw`), but **never** reach your PC, files, email, calendar or memory. |
| **Discord as a tool** | "Summarize #general", "what did Sam say about the game?", "post this in #announcements" (asks first, never pings @everyone). |
| **Rich Presence** | Your profile shows "Playing Angry Blob Cat: 🎨 Drawing your picture / 🎵 song". Turn it on in the Discord tab. Needs the Discord desktop app open. For the picture, upload the icon as **cat** under *Rich Presence → Art Assets*. |

Each DM and each channel has its own short conversation, separate from the chat window. Type **new** (or `/new`) to start fresh. Only one answer runs at a time, so messages wait in line.

**Not included, on purpose:** using *your own* Discord account (a "self-bot" breaks Discord's rules and can get you banned), and voice channels.

---

## 🌐 Browser dashboard

**Quick tip:** right-click the tray icon and pick **🌐 Open in browser**. It works once you've turned the dashboard on (steps below).

```
 🖥️ Angry Blob Cat ── tiny private web server ── http://127.0.0.1:4815
                                                     │  (only this PC)
                                                     ▼
 🌐 browser tab:  ┌ status cards ┐┌ chat (live) ─────────────────┐
                  │ 🧠 model     ││ you: hello                   │
                  │ 🔌 services  ││ 🐱: Hmph. Fine…              │
                  │ ⏰ reminders ││ [✅ Yes] [❌ No]  approvals    │
                  └──────────────┘└──────────────────────────────┘
```

### Turn it on

1. Open **Settings → General → 🌐 Browser dashboard**.
2. Tick **Turn on the browser dashboard** and click **Save**. The note should say **Running at http://127.0.0.1:4815/**.
3. Click **🌐 Open in browser**. Your default browser opens and logs in by itself.
4. Bookmark **http://127.0.0.1:4815/**. Your browser stays logged in for 30 days.

### What's on it

| Part | What it shows |
|---|---|
| 💬 Chat | The same cat, tools and memory. Answers stream in live. Risky actions show a **✅ Yes / ❌ No** card, just like the app. |
| 🧠 Brain | Model, whether llama.cpp is running, GPU/RAM, idle or thinking |
| 🔌 Services | Which services are on |
| 🔗 Connections | Google, GitHub, Discord |
| ⏰ Reminders · 🎬 Videos | Reminders you've set, and videos rendering now |
| ℹ️ App | Version and update status |

**Good to know:**

- The browser has **its own conversation**, the way Discord does. Click **＋ New** to start fresh.
- **Only this PC** can open it. The server listens on `127.0.0.1` only.
- **The secret link** (`…/?key=…`) logs a browser in. Don't share it. If it ever leaks, click **Make a new link**, and every old link and logged-in tab stops working.
- **Phone on your Wi-Fi:** tick **Also let my phone / other PCs on my Wi-Fi open it**. Then use **Copy secret link**, swap `127.0.0.1` for your PC's address shown in Settings, and open it on the phone. Only do this on a home network you trust, because the connection is plain http. Windows may ask to allow the app through the firewall.
- **Port already used?** Pick another port (for example 4816) and click Save.

---

## 💻 PC tools

**Setup:** ⚙ Settings → Services → PC → **Add folder** (for example Documents and Downloads). Then **Save**.

| ✅ It can | ❌ It can't |
|-----------|-------------|
| List folders, search file names, read text files | Delete, move or change files |
| Open a file, folder or https link (asks first) | Run programs or commands |
| Check memory, disk space, battery, uptime | Look outside the folders you added |

Try: "What's in my Downloads?", "Find my resume", "How much disk space do I have?"

---

## 🧑‍💻 Code tools

**Setup:** add at least one **PC** folder, turn **Code** on, and pick your **Code editor** (VS Code, Zed, or Windows default). Then **Save**.

Try: "Make a simple HTML page about my cat in Documents\\site and open it in VS Code."

| Tool | What it does |
|------|--------------|
| `code_write_file` | Creates a file (or replaces one, if you agree) |
| `code_edit_file` | Changes one exact piece of text in a file |
| `code_make_folder` | Creates a folder |
| `code_open_in_editor` | Opens a file or folder in VS Code / Zed |

```
 you: "make index.html in Documents\site"
        |
        v
 model writes the code -> code_write_file
        |
        v
 pop-up: "Create this file?" + preview   [Yes] [No]
        |
        v
 saved -> "Want me to open it?" -> VS Code / Zed opens it
```

Safety:
- Only inside your **PC folders**. Paths that try to climb out are refused.
- **Asks Yes/No** before every write, with a preview. Problems (wrong folder, file already exists) are caught **before** it asks.
- Before replacing or editing a file, the old version is copied to `%APPDATA%\desktop-assistant\backups`.
- It can't delete files.

### 🐍 Run Python and 🧑‍🏫 coach mode

**Quick tip:** type **/coach** to turn teaching mode on or off. Say "just show me" when you want the full answer.

**Setup (once):**
1. Install Python from python.org and tick **"Add python.exe to PATH"** in the installer.
2. ⚙ Settings → Services → **Code**. The line "🐍 Python:" should show a version, like `Python 3.13.1`.
3. If it says not found, type the full path to `python.exe` in **Python program**, then **Save**.

Try: "Run C:\Users\me\Documents\py\game.py and explain any error", or "Test this: print(5 // 2)".

| Tool | What it does |
|------|--------------|
| `code_run_python` | Runs a .py file from your PC folders. Text for `input()` can be passed in |
| `code_run_snippet` | Runs a short piece of code in a scratch folder (works even with no PC folders) |
| `coach_get_progress` / `coach_log_progress` | Reads and saves your topics in **Coding Progress.md** (in the memory folder) |

```
 you: "run game.py"
        |
        v
 pop-up: "Run this Python file?"   [Yes] [No]
        |
        v
 python runs it (stops after 30 s) -> output + errors
        |
        v
 crashed? the cat reads the LAST lines of the error:
   what it means -> which line -> why -> the fix
```

**Coach mode** (/coach, or the checkbox under Code) changes how the cat answers:
1. A hint or the next small step first, the full answer if you ask again.
2. One idea at a time, numbered steps, code commented line by line.
3. A short practice task or 2-question quiz after a lesson, which it can run to check.
4. Your progress list: ✅ learned · 🔄 practicing · ⬜ to do · 🆘 stuck. Old topics come back for review, because repetition helps memory.

Safety, honestly: it **always asks first** and shows what will run, only runs files inside your PC folders, and stops after the time limit (Settings, max 120 s). It is **not a sandbox**: the script runs as you, like double-clicking it, so only say yes to code you trust.

### 🐙 GitHub

**Setup:**
1. github.com → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Pick your repos. Permissions: **Contents** read, **Issues** read & write, **Pull requests** read & write.
3. Copy the token → ⚙ Settings → Services → **GitHub** → paste → **Save token** → turn **On** → **Save**.

The badge shows "Connected as <your name>". The token is saved encrypted on your PC (`github-token.bin`), never in settings.json.

| Tool | Asks first? |
|------|-------------|
| `github_list_repos`, `github_list_issues`, `github_read_issue`, `github_list_pull_requests`, `github_read_file` | No (look only) |
| `github_create_issue`, `github_comment`, `github_create_pull_request` (opens as a draft) | Yes |

Try: "What issues are open on angry-blob-cat?" or "Open an issue on angry-blob-cat: the mini chat button overlaps on small screens." It can't delete, merge or push code.

---

## 👀 Desk: screen, clipboard, apps, media, reminders

**Quick tip:** say "remind me in 20 minutes to stretch". A Windows notification pops up and the cat jumps.

Turn it on: ⚙ Settings → Services → **👀 Desk** (on by default). Looking at your screen also needs a model that can see (👀), see [Attachments](#-attachments-files-pdfs-pictures).

| Say | Tool | Asks first? |
|-----|------|-------------|
| "What's on my screen?" / "Explain this error I'm looking at" | `screen_look` | No (only when you ask) |
| "Fix the code I copied" | `clipboard_read` | No |
| "Copy that command for me" | `clipboard_write` | No |
| "Open Discord" / "open VS Code" | `app_open` | **Yes**, shows the exact shortcut |
| "Pause" / "next song" / "turn it up a bit" / "mute" | `media_key` | No |
| "Set the volume to 30" | `volume_set` | No |
| "Remind me at 5pm to call mom" / "set a 10 minute timer" | `reminder_set` | No |
| "What reminders do I have?" / "cancel reminder 2" | `reminder_list` / `reminder_cancel` | No |

How "look at my screen" works:

```
 you: "what's this error?"
        |
        v
 the cat's windows turn invisible for a moment
        |
        v
 screenshot of your main screen (shrunk to 1536 px)
        |
        v
 vision model on YOUR PC describes it -> the cat explains
        |
        v
 saved as "the last picture", so "make a cartoon of my screen" works too
```

Good to know:
- Screenshots never leave your PC. They go to your local llama.cpp only.
- Media keys work for any player (Spotify, YouTube in a browser, games), like the keys on a keyboard. Each volume press is about 2%.
- "Set volume to N" turns it all the way down first, then up, so it's about right, not exact.
- Reminders live in `local-reminders.json`. The app must be running (the tray is fine). If the PC was asleep, a missed one pops up as soon as it wakes. For reminders on your phone, say "remind me **on Discord**".
- Apps are found in your Start menu and desktop shortcuts. Nicknames like "vs code" and "chrome" work.

---

## 🤖 Computer control

**Quick tip:** press **Ctrl + Shift + Backspace** any time to stop it at once (or tray → **🛑 Stop computer control**).

Off by default: **⚙ Settings → Services → 🖱️ Computer control**. Windows only, and only from this PC (never from Discord or the browser dashboard).

| Tool | What it does | Asks first? |
|------|--------------|-------------|
| `window_list` | Which apps are open | No |
| `window_look` | Screenshot of ONE app, described by the vision model | No |
| `window_elements` | That app's buttons, boxes and menus, by name (Windows UI Automation) | No |
| `window_focus` | Bring an app to the front | No |
| `ui_click` | Click a button by name (or a spot) | **Yes, every time** |
| `ui_type` | Type text, optionally into a named box | **Yes, every time** |
| `ui_key` | Press a shortcut like Ctrl+S | **Yes, every time** |

**How "click Save in Notepad" works:**
1. `window_list` finds Notepad.
2. `window_elements` finds a button named "Save".
3. The pop-up asks: *Click "Save" (Button) in "notes.txt - Notepad"?*
4. **Yes** → a red bar appears at the top of the screen → Notepad comes to the front → click.
5. The action is written to `control-log.txt` (**Open the action log** in Settings).

It never types into password boxes and never controls its own windows.

**🚧 Terminals (v0.45):** in Command Prompt, PowerShell or Windows Terminal, typed text *runs*. So the cat refuses to type anything with `>` `<` `|` `&` `;` `` ` `` `$(` or a new line there (those write files or chain more commands), and the Yes/No pop-up shows a ⚠️ for plain commands. It can't tell a terminal inside VS Code apart from the editor, so keep an eye on that one.

**🐤 Canary test (v0.45):** `npm test` runs `test/fence.test.js`, which tries the ways *out* on purpose: `../` paths, a new file inside a shortcut folder that points outside your allowed folders, shell tricks typed into a terminal, and commands hidden in host names. Every one must be refused. v0.45 closed the shortcut-folder hole: before, a *new* file could be written through a junction to somewhere outside.

---

## 📈 System, network and GPU reset

**Setup:** nothing. It's on by default (**Settings → Services → 🖥️ System & network**). It only *looks*: nothing is changed, closed or installed. The one exception is the NVIDIA driver reset, which always asks first.

| Ask | Tool | What you get |
|-----|------|--------------|
| "How hot is my GPU?" / "Check my hardware" | `sys_hardware_status` | CPU load and temp, RAM, GPU load and VRAM (NVIDIA, AMD, Intel), uptime. GPU temp and power: NVIDIA, and AMD on Linux |
| "How full are my drives?" / "Is my SSD healthy?" | `sys_storage` | Free space per drive, disk type, health, temperature, wear |
| "Why is my PC slow?" | `sys_top_processes` | Top apps by memory or CPU |
| "What's my IP?" / "Is my Wi-Fi OK?" | `net_info` | Adapters, IP, router, DNS, Wi-Fi name/signal/speed, public IP |
| "Ping my router" / "Is google up?" | `net_ping` | Replies and delay |
| "Look up example.com" | `net_dns_lookup` | IP addresses and mail servers |
| "Is localhost 3000 open?" | `net_port_check` | Open or closed |
| "Where is my connection slow?" | `net_traceroute` | Every hop (takes up to a minute) |
| "Run a speed test" | `net_speed_test` | Download speed and latency (25 MB from speed.cloudflare.com) |
| "What ports are open on my PC?" | `net_open_ports` | Listening ports and their programs |
| "Reset my NVIDIA driver" | `gpu_reset_driver` | Restarts the graphics driver and your Local AI (asks Yes/No and admin first; see below) |

**CPU temperature:** Windows has no simple built-in reading. Install the free **[LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor)** and leave it running (Options → *Run On Windows Startup*), and the cat reads its sensors. NVIDIA temperature works without it. Some disk temperatures need the app to run as admin.

### 🔧 When the NVIDIA driver crashes

**Quick tip:** press **Win + Ctrl + Shift + B** first. That's Windows' own graphics-driver reset (the screen blinks and you hear a beep). If the screen comes back but models are slow, stuck on the CPU, or `nvidia-smi` says *No devices were found*, use the full reset below.

**Three ways to run the full reset** (pick whichever still works):

1. **Tray icon** → **🛠️ GPU** → **Reset NVIDIA driver…** (works even if the model can't answer).
2. **Ask the cat:** "reset my NVIDIA driver" (tool `gpu_reset_driver`, asks Yes/No first).
3. **Double-click `reset-nvidia-driver.cmd`** on your Desktop. Put it there once with tray → **🛠️ GPU** → **Copy reset script to Desktop**. This one works even when the app is frozen.

**What happens:**

```
 you click Reset
      │
      ▼
 Yes/No pop-up ──No──► nothing changes
      │Yes
      ▼
 Windows UAC pop-up (admin) ──No──► nothing changes
      │Yes
      ▼
 pnputil /restart-device <NVIDIA card>     ◄─ screen black 2-5 s
      │ (if that fails: disable + enable the card)
      ▼
 wait until nvidia-smi sees the card (up to 20 s)
      │
      ▼
 restart your Local AI as you (not admin):
   llama.cpp ─► restart llama-server ─► wait for port 9931
      │
      ▼
 done: next chat loads the model on the GPU again
```

Games or apps using the GPU may close. If the script says it can't restart the card, or Windows wants a reboot, restart the PC.

---

## 🎨 Images (draw pictures with ComfyUI)

**Quick tip:** after setup, just ask: *"draw a grumpy cat in a wizard hat"*. The first picture takes longer (about 30 to 60 seconds) because the model loads; after that it's much faster.

llama.cpp only reads and writes text (and looks at pictures), so the cat hands drawing jobs to **ComfyUI**, a free program that runs image models on your graphics card. Nothing leaves your PC.

```
you: "draw a grumpy cat in a wizard hat"
  └─► the chat model calls the draw_image tool (prompt, size, count)
        └─► the cat unloads the chat model from the graphics card (makes room)
              └─► ComfyUI (127.0.0.1:8000) draws with Z-Image Turbo
                    └─► picture shows in the chat  [Open] [Folder] [Copy]
                          and is saved in Pictures\Angry Blob Cat
```

**Model: Z-Image Turbo** (built in). It needs about 16 GB of graphics memory, so it fits a 24 GB card like the RTX 3090. It's fast (8 steps), photo-quality, and good at text inside pictures.

#### Setup (one time, about 20 minutes, mostly downloading)

1. **Download Comfy Desktop** from [comfy.org/download](https://www.comfy.org/download): click **DOWNLOAD DESKTOP** (Windows x64) and run the `.exe`.
2. On the setup screen, check two rows:
   - **Hardware** should show your **NVIDIA** card. If not, click **Change**, pick NVIDIA, then **Save changes**.
   - **Location** is where it installs. The models need about **20 GB**, so if C: is tight, click **Change** and pick a bigger drive.
3. Click **Install** and wait. ComfyUI opens with a big canvas of boxes.
4. In ComfyUI, open **Templates** (left sidebar, or **Workflow → Browse Templates**), search **"Z-Image Turbo"** and open the **text to image** one.
5. ComfyUI says the workflow is **missing models** (a pop-up, or the **Errors** tab on the right). Click the download link for each of the 3 files. Watch them with the **Downloads** button in the title bar:

   | File | Size | Model folder |
   |------|------|--------------|
   | `z_image_turbo_bf16.safetensors` | 11.5 GB | `diffusion_models` |
   | `qwen_3_4b.safetensors` | 7.5 GB | `text_encoders` |
   | `ae.safetensors` | 0.3 GB | `vae` |

   *No download links?* Get the files from [Comfy-Org/z_image_turbo on Hugging Face](https://huggingface.co/Comfy-Org/z_image_turbo/tree/main/split_files) and put each one in its model folder. Desktop's shared models folder is `%LOCALAPPDATA%\Comfy-Desktop\ComfyUI-Shared\models` (Desktop settings → **Folders** shows the exact one). Then restart ComfyUI.
6. Optional check: click **Run** in ComfyUI. If a picture appears, the model works.
7. In Angry Blob Cat: **⚙ Settings → Services → 🎨 Images**. Turn it **On** and click **Test connection**. You want 4 green ✅ lines. (It finds the port by itself: the Desktop app uses 8000, the portable version 8188.)
8. Click **Save**. Done!

**Every day:** ComfyUI must be running when you ask for a picture. If it isn't, the cat tells you.

#### What you can ask

| Say | What happens |
|-----|--------------|
| "draw a cozy cabin in the snow at night" | 1 square picture |
| "make me a wide desktop wallpaper of a neon city" | 16:9 picture (1344×768) |
| "draw 4 different logo ideas for a cat cafe" | 4 pictures at once |
| "a phone wallpaper of a sleeping fox" | tall picture (832×1216) |

Under each picture: **Open** (your photo viewer), **Folder** (shows the file), **Copy** (paste it anywhere). Click the picture to open it full size.

#### Images settings

| Setting | What it does |
|---------|--------------|
| ComfyUI address | Where ComfyUI listens. **Test connection** fixes the port for you. |
| Save folder | Default `Pictures\Angry Blob Cat`. |
| Use my own workflow… | For other models: in ComfyUI use **Workflow → Export (API)** and choose that `.json`. The cat puts your prompt in the box that says `%prompt%` (or the main prompt box), and sets a new random seed and the size. |
| Unload the chat model while drawing | Keep it on. A 20-27B chat model (~13-18 GB) and Z-Image (~16 GB) don't fit on 24 GB together. The next answer reloads the chat model (a few seconds). |

**Troubleshooting**
- *"ComfyUI isn't running"*: start the ComfyUI app and wait for the canvas, then ask again.
- *"can't find the model files"*: run **Test connection** and download any ❌ file (step 5).
- *"ran out of memory"*: close games, or click 💤 first, and ask for 1 picture at a time.

### 🎬 Videos and GIFs

**Quick tip:** draw something first, then type **/animate the cat waves and blinks**. That animates your last picture.

**Setup (once, about 17 GB of downloads):**
1. Easiest way: in ComfyUI Desktop open **Workflow → Browse Templates → Video → "Wan 2.2 5B"**. It offers to download the 3 files. Run it once there to check it works.
2. Or download them yourself into ComfyUI's `models` folder:

| File | Folder | Size |
|------|--------|------|
| `wan2.2_ti2v_5B_fp16.safetensors` | `models\diffusion_models` | ~10 GB |
| `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | `models\text_encoders` | ~6.7 GB |
| `wan2.2_vae.safetensors` | `models\vae` | ~1.4 GB |

3. ⚙ Settings → Services → 🎨 Images → **Test connection**. The 🎬 lines should show ✅.

**Try:**

| Say | What you get |
|-----|--------------|
| "animate my last picture: the cat slowly waves and blinks" | That picture comes to life (picture-to-video) |
| "make a 5 second video of rain on a neon street, slow camera pan" | A video from words only |
| "make it a GIF" / tick "Also make a .gif" in Settings | A 480 px looping GIF for Discord or chats |
| "same, but in HD" | 720p instead of 480p (much slower) |

```
 you: /animate the cat waves
        |
        v
 the chat model steps off the graphics card (it would not fit next to Wan)
        |
        v
 ComfyUI + Wan 2.2: your picture is frame 1, the words say what moves
        |
        v
 .mp4 + looping .webp (+ .gif) saved in Pictures\Angry Blob Cat
        |
        v
 plays in the chat on a loop, with Open / Folder / GIF buttons
```

Good to know:
- **Videos render in the background**: the cat answers right away, you keep chatting, and the video pops in as its own message when it's done. Say "is my video done?" or "cancel the video" anytime.
- **Time on a 3090** (a guess until you try it): "fast" 480p, 4 s is roughly 2 to 4 minutes; "hd" 720p, 5 s can be 10+ minutes. The first video is slower because the model loads.
- **Describe the motion**, not just the scene: "slowly turns its head and smiles, gentle wind, camera pushes in".
- **Max 5 seconds** per clip (121 frames at 24 fps). That's what Wan 2.2 is trained for.
- If your ComfyUI is older and doesn't have the "Save Video" node, you still get the looping .webp (it plays like a GIF).
- **LTX-2 or another model?** Export your own video workflow (API format) and set `video.workflow` in settings.json to its path. The prompt goes where `%prompt%` is, the picture in "Load Image", and the frame count in any `length` box.

---

## 🧮 Learn: calculator, formulas, flashcards

**Quick tip:** after the cat explains a formula, say "make it a flashcard". Then type **/quiz** once a day and it comes back right before you'd forget it.

Turn it on: ⚙ Settings → Services → **🧮 Learn** (on by default).

| Say | Tool |
|-----|------|
| "What's 18% tip on 64.50?" / "sqrt(2) to 30 digits" | `math_calculate` (exact, 64-digit precision, never guessed) |
| "5 inches in cm" / "72 °F in Celsius" / "60 mph in km/h" | `math_calculate` (units built in) |
| "25 dollars in euros" | `currency_convert` (European Central Bank rate of the day, from frankfurter.dev, free, no key) |
| "Explain the Pythagorean theorem" | the formula explainer (below) |
| "Make a flashcard for that" | `flashcard_add` |
| /quiz or "quiz me" | `flashcard_due` → one question at a time → `flashcard_grade` |
| "How are my flashcards going?" | `flashcard_stats` |

### The formula explainer

Every formula is explained in the same 7 steps, so it becomes a habit to read:

```
 1. the formula          a² + b² = c²
 2. symbol table         a, b = the short sides · c = the long side (hypotenuse)
 3. the idea             "the two small squares add up to the big square"
 4. worked example       a = 3, b = 4  ->  c = √(9 + 16) = 5   (calculated, not guessed)
 5. memory trick         3-4-5 triangle
 6. practice question    a = 6, b = 8, c = ?
 7. "Save as a flashcard?"
```

### How spaced repetition works

```
 new card -> tomorrow -> got it? -> 3 days -> 8 days -> 20 days -> 50 days ...
                           |
                           +-- forgot? -> back to tomorrow
```

After each answer you (or the cat) pick how it went: **again** (forgot), **hard**, **good**, **easy**. Good answers stretch the wait, so you spend time only on what you're about to forget. A card is "learned" once its wait is 3+ weeks.

Cards live in **Flashcards.md** in the memory folder (your Obsidian vault's "Angry Blob Cat" folder, if you set one), grouped by `## Deck`. The format matches the Obsidian **Spaced Repetition** community plugin, so you can also review there:

```
## Math
Pythagorean theorem: a² + b² = ?::c² (c = the long side)
<!--SR:!2026-12-12,3,250-->
```

(`2026-12-12` = next review, `3` = days between reviews, `250` = ease. Don't worry about editing these; the cat updates them.)

---

## Sounds, voice & dictation

**Quick tip:** click 🔇 in the top bar to turn on "read answers aloud" (it becomes 🔊). Click 🎤 next to Send and just talk.

```
answer finishes ──► are you looking at the chat window?
                      ├─ yes ─► 💬 "reply" sound
                      └─ no  ─► Windows notification + 🔔 "notify" sound
action finishes (draft, file, task…) ─► notification + ✅ "action" sound
something fails ─► ⚠️ "error" sound
```

All of this is in **⚙ Settings → Sounds & Voice**:

1. **Notifications:** turn the two pop-up kinds on or off.
2. **Sounds:** each sound has ▶ (play), **Choose…** (your own .mp3 or .wav, up to 5 MB) and **Reset**. Your files are copied to `%APPDATA%\desktop-assistant\sounds`.
3. **Voice style:**
   - 🐾 **Animal babble** (default): cute gibberish, one tiny sound per letter. It's made by math in `src/renderer/babble.js` (no recordings). "Shorter babble" only says the first and last letter of each word.
   - 🗣️ **Real words**: the voices built into Windows. Get more in Windows Settings → Time & language → Speech.
   - 🎙️ **My own voice (Piper .onnx)**: a custom voice you made, running 100% on your PC's CPU (no VRAM). See [Your own voice (Piper)](#your-own-voice-piper) below.
   - Babble and Windows voices have speed and pitch. "Character's own pitch" makes the cat squeaky and the skunk deep. A Piper voice has speed only (its pitch is baked into the voice).
4. **🎤 Voice input**, under **Listen with**:
   - **Windows dictation** (default): 🎤 presses Win+H for you, Windows types your words, and 2.5 seconds after you stop talking it sends (if "Send automatically" is on).
   - **Whisper on this PC**: offline after a one-time model download (40 to 250 MB).
   - Backup plan: press **Win+H** in any text box.
5. **👂 Wake word:** talk without touching anything. See [Hey cat](#hey-cat-wake-word) below.

### Hey cat (wake word)

**Quick tip:** say it in one go: **"Hey cat, what time is it?"** You don't have to wait for the sound.

1. Open **⚙ Settings → Sounds & Voice → 👂 Wake word** and tick **Listen for the wake word**.
2. Press **Save**. The first time, the Whisper speech model downloads (about 80 MB for "Base").
3. Open the same page again and say "Hey cat". The line says **🎉 Heard you!** when it works.
4. Close Settings, say "Hey cat" and ask your question. Stop talking for about a second and it's sent.

```
🎤 mic (open while 👂 is on)
   └─► tiny model on your PC: "Hey cat"? ── no ─► forgotten after 1.5 s
                                         └─ yes ─► 🔔 ─► your question ─► Whisper ─► text ─► the cat ─► 🔊
```

| You want | Do this |
|---|---|
| Close the microphone for a while | Click 👂 in the top bar, or the tray menu. Click again to listen |
| Interrupt a spoken answer | Say "Hey cat": it stops talking and listens |
| Stop an answer that's being written | "Hey cat, stop" |
| It doesn't hear you | **How easily it wakes up → More easily**, or use "Hey kitty" (it was heard best in tests) |
| It wakes up by mistake | **Less easily** |

It uses the processor only (no VRAM): roughly a tenth of one core and 250 MB of RAM. No sound leaves your PC or is saved. The model in `assets/wakeword` comes from [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0).

### Your own voice (Piper)

**Quick tip:** you need **two files with the same name**, `neko.onnx` and `neko.onnx.json`, in the same folder. Then pick the `.onnx` in Settings.

```
answer ─► cut into sentences ─► piper.exe (on your PC) ─► .wav ─► 🔊 + the cat's mouth moves
                                   ▲ makes sentence 2 while sentence 1 plays
```

1. Make the voice with your voice tool, exported as a **Piper** voice ("medium" quality = 22,050 Hz is a good choice).
2. Open **⚙ Settings → Sounds & Voice** and set **Style** to **🎙️ My own voice (Piper .onnx)**.
3. Click **⬇️ Get Piper engine** (one time, about 22 MB, saved in `%APPDATA%\desktop-assistant\piper`).
4. Click **📂 Choose .onnx…** and pick your voice. It shows ✅ and the sample rate when both files are found.
5. Press **▶ Test voice**, then **Save**.

![Piper voice settings](docs/images/piper-voice.png)

- What gets read aloud is cleaned first: code blocks become "I put some code on screen", code-ish bits, emojis and symbols (`; \ / { } <>`) are skipped, and links, file paths and emails become "a link", "a file path", "an email address". This works for every voice style.
- If the voice can't speak (missing `.onnx.json`, file moved), the Windows voice reads the answer instead, and **Test voice** tells you why.
- Already have Piper installed? Put its path in `settings.json` as `voice.piperExe`.
- Training your own Piper voice needs 16-bit mono WAV clips at 22,050 Hz (1 to 15 seconds each) plus a `metadata.csv` with `clipname|exact words` lines. A few hundred clips are enough when you start from an existing Piper voice.

---

## Look & themes

**Quick tip:** Settings → Theme → ✨ Look. Every change shows right away. **Cancel** undoes it, **Save** keeps it.

- **Colors:** 11 presets (Midnight Blob, Angry Red, Sakura, Mint Matcha, Stinky Night, Lavender Skunk, Ocean Glass, Sunset Peach, Cyber Neon, Coffee Cat, Shadow Cat), or pick every color yourself.
- **Font:** Nunito or Quicksand (both come with the app), or a Windows font. Plus text size.
- **Bubbles:** rounded, speech bubble (with tail), square or minimal, with a corner roundness slider.
- **Spacing:** compact, cozy or roomy.
- **Window glass (Windows 11):** Mica or Acrylic lets your blurred desktop show through.
- **Background picture** behind the chat, with a "picture fade" slider so text stays readable.
- **Buddy size**, hide the buddy bar, hide the little faces, and turn animations off.

How it works: `theme.js` sets color variables, `look.js` sets the other style variables and classes, and the "LOOK LAYER" at the end of `style.css` uses them.

---

## Privacy & safety

**Quick tip:** if you never turn on a ☁️ cloud service or ☁️ Meshy, no AI company sees your chats.

```mermaid
flowchart LR
    subgraph stays["Stays on your PC"]
        a["Chats, memories, notes"]
        b["Screenshots and pictures<br/>(local vision model)"]
        c["Files, code, Blender scenes"]
    end
    subgraph online["Goes online only when you use it"]
        d["Google APIs"]
        e["Web pages and search"]
        f["YouTube Music, Discord"]
        g["Model downloads<br/>(Hugging Face)"]
    end
    subgraph optin["☁️ Opt-in cloud AI"]
        h["Cloud model (OpenAI, Claude, Gemini…): your message,<br/>memories, tool results and pictures go to that company"]
        i["Meshy: your prompt or picture<br/>goes to Meshy"]
    end
```

1. **The AI runs on your PC** (llama.cpp, or [⚡ Strata](#-strata-engine-optional) if you switch it on; both listen on this PC only). That's the default and it always starts that way.
2. **Asks Yes/No** before drafts, events, tasks, notes, file writes, Python, Blender scripts, Meshy jobs, forgetting memories (it shows which ones), MCP tools that change things, and every computer-control click or keypress.
3. It **never sends email** (drafts only), and it can't delete files.
4. **Checks a tool's inputs first** (v0.69): broken, missing or wrong inputs go back to the model to fix, and never reach a tool or its Yes/No pop-up.
5. **Your chats** are saved only on this PC, as plain text in the app's own data folder: the chat on screen (newest 200 messages) and the one before it. **Settings → Memory & Answers → 🗑️ Delete saved chats** removes both, plus the copies of files you attached (those also go by themselves after 30 days).
6. File tools stay inside the folders you allowed. Paths that try to escape are refused.
7. Edited files are backed up first to `%APPDATA%\desktop-assistant\backups`.
8. **Keys and sign-ins are encrypted** (v0.74) with Windows' own protection, never in `settings.json`: Google, GitHub, Discord, Meshy, Brave Search, every cloud service (OpenAI, Claude, Gemini, OpenRouter, Mistral, DeepSeek, Groq, Grok), other AI servers, keys in `mcp.json`, the dashboard link, and the YouTube Music sign-in. Older readable copies are locked and deleted at the first start.
   - **Still readable:** your chats, attached files, reminders, file backups, your nook design and the pictures you add to it, and `memory-index.json` (pieces of your notes). So don't paste a key into the chat.
   - **What encryption can't stop:** a harmful program running under your own Windows login.
9. Answers are cleaned (DOMPurify) before they're shown, so a web page can't run scripts in the app. What tools and MCP servers return is treated as information, never as orders.

---

## Troubleshooting

**Quick tip:** most problems with the brain are explained in the log: **Settings → 🦙 Models → Open log**.

| Problem | Fix |
|---------|-----|
| "⏳ Waiting for llama.cpp…" | 1. Open **⚙ Settings → 🦙 Models**. 2. If it says llama-server wasn't found, run `winget install llama.cpp` or pick it in **🔧 llama-server setup**. 3. Click **↻** next to the model list. 4. Still stuck? **Open log**. |
| No models in the drop-down | **⚙ Settings → 🦙 Models → 📥 Download** one, then **Use for chat**. |
| Tools don't get used | Pick a model with 🔧 in the drop-down, and check the service is **On** in Settings → Services. |
| The chat shows `<tool_call>` text | Update to v0.44 or newer: the cat now runs tool calls the model writes as text. |
| Memory says the model is missing | **⚙ Settings → 🦙 Models → 🧠 Memory search**. The first start downloads EmbeddingGemma (~300 MB, needs internet once). Still ❌? Open `llama-embed.log` in `%APPDATA%\desktop-assistant`. |
| "Is my vault connected?" gives an old answer | Ask again: the cat runs `obsidian_status`, a live check. Make sure 📓 Obsidian is **On**. |
| **⚠️ On the CPU** above the chat | llama.cpp can't use your graphics card. Click it for the fix. AMD card: you need the Vulkan build, not CUDA ([install steps](#1-install-llamacpp)). |
| Models are slow or stuck on the CPU | Press **Win + Ctrl + Shift + B**. Still bad? NVIDIA card: tray → **🛠️ GPU → Reset NVIDIA driver…** ([details](#-when-the-nvidia-driver-crashes)). |
| Blender says it can't be found | Settings → Services → 🧱 Blender → **Check**, or paste the path to `blender.exe`. |
| An MCP server shows ❌ | Read the error next to it, fix `mcp.json`, then **Reconnect**. |
| Google stopped working | In "Testing" mode Google signs you out every 7 days: **Disconnect**, then **Connect Google**. |
| 🎤 does nothing | Use **Windows dictation** in Settings → Sounds & Voice, and allow the microphone in Windows privacy settings. |
| Music won't start | Click 🎵 and make sure you're signed in. An ad may be playing first. |
| Games or the PC crash after a model unloads | 1. Open **⚙ Settings → 🦙 Models → 📒 Load history**. 2. Look at the last lines before `NEKO STARTED`. 3. Compare their times with **Event Viewer → Windows Logs → System**. |
| Pictures fail | Start ComfyUI first, then **Test connection** in Settings → Services → 🎨 Images. |
| Glass looks solid | Mica/Acrylic need Windows 11 with transparency effects on (Settings → Personalization → Colors). |

---

## Updates & releases

The installed app checks for a new version **10 seconds after it starts, then every 4 hours**. When it finds one, it downloads it in the background and shows **✨ Version x.y.z is ready · Update now**. You can also check in **⚙ Settings → Updates**.

**Making a new release (so the updater sees it):**

1. Change `"version"` in `package.json` (for example `0.17.0` → `0.17.1`) and push.
2. On GitHub: **Releases → Draft a new release**.
3. Tag: **`v` + that version**, like `v0.17.1`. It **must match** `package.json`, or the build stops.
4. Click **Publish release**. About 5 minutes later GitHub attaches the Setup `.exe`, its `.blockmap` and `latest.yml` (the updater reads `latest.yml`).

```
 push / release on GitHub
        |
        v
 GitHub Actions (Windows)  npm ci → npm run check → electron-builder
        |
        v
 Angry-Blob-Cat-Setup-x.y.z.exe
   - every push: "Artifacts" on the Actions run page
   - releases (v-tags): attached to the Release
```

Your settings, sign-ins and memory live in `%APPDATA%\desktop-assistant`, so they survive updates and reinstalls.

---

## For developers

### Run from the code

```powershell
git clone https://github.com/Jes7pwn/Angry-Blob-Cat.git
cd Angry-Blob-Cat
npm install
npm start
```

- `npm run check` checks every JS file for syntax errors.
- `npm test` runs the smoke tests (every tool, the folder fence, tool picking, providers, MCP, computer control helpers).
- `npm run check:tools` checks if **your** model picks the right tool. Open the app first so llama-server is running. It asks about 30 made-up questions and only reads which tool the model asks for: nothing is ever run.

  ```
  "Set the volume to 30 percent" ─► model asks for volume_set {percent: 30} ─► ✅
  "Hello!"                       ─► model asks for no tool                  ─► ✅
  ```

  Add `-- --all` to send every tool (like with **Send only the tools a message needs** switched off), `-- --think high` for another level, or `-- --runs 3` to ask everything 3 times. Add your own made-up questions in `test/tool-cases.js`.
- `npm run check:speed` measures how fast **your** model runs, and which llama-server settings help. It changes one thing at a time and compares it with normal:

  ```
  normal ─┬─► sleeps when unused      ─► how long does waking up take?
          ├─► 1, 2 or 4 slots         ─► how fast are 4 questions at once?
          └─► speed-up (guess ahead)  ─► how many tokens per second?
  ```

  1. Close Angry Blob Cat, so the model isn't in memory twice.
  2. Run `npm run check:speed` to see the plan. Nothing starts yet.
  3. Run `npm run check:speed -- --yes`. It loads and unloads the model several times, so save your work first if your PC has ever frozen while a model was unloading.

  Your settings are only read, never changed. Use `-- --yes --only idle` (or `parallel`, `speed-up`) for one part. The result has no paths, flags or chat text, so it is safe to share.
- `npm run test:e2e` (Linux) opens the real app window with a stand-in for llama-server and checks a whole chat: follow-ups, tools, bad inputs, long chats, errors, deleting chats. GitHub runs it on every pull request.
- `npm run dist` builds the installer into `dist` (needs Windows).
- `npm run dist:linux` builds the `.pacman` and `.AppImage` into `dist` (needs Linux, with `bsdtar`: package `libarchive` on Arch, `libarchive-tools` on Ubuntu).

### How it works

```mermaid
flowchart TB
    r["Chat window<br/>src/renderer/"] -- "window.assistant.send()" --> p["preload.js<br/>(safe bridge)"]
    p -- IPC --> m["main.js<br/>windows, tray, hotkey, tool loop"]
    m -- "personality + memories" --> mem["memory.js"]
    m --> prov["providers.js"]
    prov --> llama["llama-server :9931<br/>(llama.cpp, router mode)"]
    prov -. opt-in .-> cl["☁️ OpenAI, Claude, Gemini…"]
    llama -- "words OR a tool request" --> m
    m --> tp["toolpick.js<br/>(which tools to send)"]
    m --> t["tools.js"]
    t --> svc["google/* · local/* · web.js · music.js<br/>images.js · preview3d.js · blender.js · meshy.js · mcp.js"]
    t -- "tool result" --> m
```

**The tool loop, step by step**

1. You ask: "Do I have anything tomorrow?"
2. `toolpick.js` picks which services' tools to send (here: Calendar).
3. The model answers with a tool request: `calendar_list_events { days: 2 }`. If it *writes* the call as text instead, `providers.js` rescues it.
4. `tools.js` runs it (asking Yes/No first if it changes something).
5. The result goes back to the model.
6. The model answers in words (up to 8 tool rounds per message).

### File map

| File | What it does |
|------|--------------|
| `src/main.js` | Windows, tray, hotkey, system prompt, tool loop, all IPC handlers |
| `src/preload.js` | The short, safe list of functions the page can call (`window.assistant`) |
| `src/llamacpp.js` | 🦙 Talks to llama.cpp's llama-server: models, chat, thinking, memory search, load/unload |
| `src/localai.js` | One place for "the Local AI" (llama.cpp): status, warm-up, unload, memory search, vision, restart, 📥 download/delete models |
| `src/local/usage.js` | 📊 RAM / VRAM numbers for the chat, tray and taskbar |
| `src/local/gpu.js` | 🎮 AMD, Intel and NVIDIA cards: name, memory and load, and the "On the CPU" warning |
| `src/local/model-catalog.js` | 📚 Suggested models for the 🦙 Models tab, and old Ollama names ─► llama.cpp twins |
| `src/local/llama-server.js` | Finds, starts and stops llama-server (router mode) and writes `llama-presets.ini` |
| `src/tools.js` | Every tool the model can use, and the code that runs it |
| `src/settings.js` | Settings in `%APPDATA%\desktop-assistant\settings.json` |
| `src/memory.js` | Memories, personality files, RAG index and search |
| `src/memfacts.js` | Spots memories that repeat, disagree, or are about the cat instead of you |
| `src/alerts.js` | Notifications and which sound to play |
| `src/music.js` | Hidden YouTube Music window and its controls |
| `src/images.js` | ComfyUI picture drawing |
| `src/local/linux.js`, `src/local/linux-system.js` | 🐧 Linux: apps, media keys, volume, screenshots, login start, hardware and network checks |
| `src/renderer/platform.js` | 🐧 Swaps the Windows words in the windows for Linux ones |
| `src/dictation.js` | Presses Win+H for Windows dictation |
| `src/web.js` | Web fetching with safety checks |
| `src/local/safe-download.js` | 🔏 Downloads llama.cpp, Piper and yt-dlp, and refuses a file whose fingerprint (SHA-256) is wrong |
| `src/updater.js` | Auto-updates from GitHub Releases |
| `src/google/*.js` | Google sign-in, Gmail, Calendar, Tasks, Drive |
| `src/local/obsidian.js` · `pc.js` · `code.js` · `safepath.js` | Obsidian, PC files, code files, and the folder fence |
| `src/renderer/renderer.js` · `index.html` · `style.css` | The chat window and Settings |
| `src/renderer/markdown.js` | Markdown + DOMPurify + code colors |
| `src/renderer/buddy.js` · `buddy.css` | Characters (SVG), mood faces and props, and their animations |
| `assets/templates/*.svg` · `docs/CUSTOM-DESIGN.md` | Templates and guide for drawing your own buddy |
| `src/pack-animate.js` · `scripts/make-pack-from-stills.js` | 🪄 Still pictures → animated pack (sharp) |
| `assets/templates/character-pack/` · `docs/CHARACTER-PACK.md` · `scripts/make-pack-template.js` | 🎞️ Animated character pack template, guide, and the placeholder maker |
| `src/search.js` | 🔎 Web search (DuckDuckGo/Brave/SearXNG), weather (Open-Meteo), news (RSS) |
| `src/local/runner.js` | 🐍 Runs Python (asks first, time limit) and keeps Coding Progress.md |
| `src/github.js` | 🐙 GitHub API with your encrypted token |
| `src/dashboard.js` + `src/dashboard/` | 🌐 Browser dashboard: private local web server (secret link, cookie, host/origin checks) and the page |
| `src/video.js` | 🎬 Videos/GIFs with Wan 2.2 in ComfyUI (picture → video, words → video) |
| `src/learn.js` | 🧮 Calculator (mathjs), currency, 🃏 spaced-repetition flashcards |
| `src/preview3d.js` + `src/preview3d/` | 🧊 3D preview windows: locked-down `abc3d://` window, three.js viewer, scene code and 3D files |
| `src/nook.js` + `src/nook/` | 🏠 The nook: the see-through window, the list of what objects may open, saved designs and files; the 3D room page |
| `src/petcursor.js` + `src/petcursor/` | 🐾 Cat cursor mode: the see-through window, `brain.js` (where it goes, what it does), `pose.js` (the moves), `pet.js` (the drawing), the two .glb models |
| `src/local/mousewatch.js` | 🖱️ Tells the cat about clicks and the wheel (mouse only), and shows the paw pointer |
| `scripts/make-pets.mjs` | 🐈‍⬛ Builds `cat.glb`, `skunk.glb` and `paw.cur` from numbers |
| `src/carry.js` | 🎒 "Keep going": hands the last answer's tool results to the next message (memory only) |
| `src/pagepreview.js` + `src/preview3d/page*` | 🌐 Live web pages in a locked iframe: runs the model's page, collects its errors and speed, edits it |
| `src/local/blender.js` + `src/local/blender-runner.py` | 🧱 Hidden Blender: finds blender.exe, runs scripts on the workshop .blend, exports .glb for the viewer |
| `src/meshy.js` | ☁️ Meshy AI: text/picture to 3D, waits for the job, downloads the .glb into the 3D folder |
| `src/local/desk.js` | 👀 Screenshot → vision, clipboard, open apps, media keys, ⏰ PC reminders |
| `src/discord.js` · `src/discord-presence.js` | 💬 Discord bot (DMs, servers, slash commands, alerts, reminders) and Rich Presence |
| `src/local/gpu-reset.js` · `reset-nvidia-driver.ps1` | 🛠️ NVIDIA driver reset (tray, tool and Desktop script) |
| `src/local/system.js` | 🖥️ Hardware and 🌐 network checks (PowerShell, nvidia-smi, ping...) |
| `src/cloud.js` | ☁️ OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Groq and Grok: their addresses, model lists, message shapes and errors |
| `src/providers.js` | 🧩 One interface for llama.cpp, OpenAI-compatible servers and optional ☁️ cloud models; quick model routing; rescues tool calls written as text |
| `src/toolpick.js` | ⚡ Picks which services' tools to send with each message (`tools_enable` for the rest) |
| `src/thinkpick.js` | 💭 Auto thinking: picks a level for each message |
| `src/timecap.js` | ⏱️ Time limit for one answer (paused during Yes/No), and unsticking a hung tool |
| `src/fitchat.js` | ✂️ Cuts a long chat to the model's Context size, and learns the real size from llama.cpp |
| `src/toolargs.js` | 🧾 Checks a tool's inputs before the tool or its Yes/No pop-up |
| `src/secrets.js` | 🔐 The one place that saves keys and sign-ins, encrypted (rules in `AGENTS.md`) |
| `src/mcp.js` | 🧩 MCP client: connects the servers in mcp.json and turns their tools into `mcp_<server>_<tool>` |
| `src/local/control.js` | 🖱️ Computer control: windows, UI Automation elements, click/type/keys, Stop, action log |
| `test/` | Smoke tests (`npm test`, Node's built-in test runner) |
| `src/attachments.js` · `src/renderer/attach.js` | 📎 Reading attached files (pdf.js, mammoth), the vision model, and the attach chips |
| `src/renderer/buddy-moods.js` | Picks the mood: sleep, idle moods, reactions, tool moods, focus mode |
| `src/renderer/theme.js` · `look.js` | Colors, and fonts/bubbles/glass/background |
| `src/renderer/voice.js` · `babble.js` · `stt.mjs` | Sounds, talking, babble voice, Whisper |
| `src/local/piper.js` | 🎙️ Your own voice: downloads and runs piper.exe |
| `src/renderer/player.js` | The music player bar |
| `src/renderer/mini.*` | The floating buddy and its mini chat |
| `.github/workflows/build-windows.yml` | Builds the Windows installer and the Linux packages on GitHub |

**Adding your own animal:** in `src/renderer/buddy.js`, draw an SVG that uses the same class names (`blob`, `ear`, `eyes`, `eye`, `mouth-w`, `mouth-open`, `dots`…) so the animations and colors work. Add it to `CHARACTERS`, and add its personality to `PERSONAS` in `src/main.js`.

---

## Roadmap

**Done**

1. ✅ Desktop chat window, tray, hotkey, installer and auto-updates
2. ✅ Gmail, Google Calendar, Google Tasks and Google Drive
3. ✅ Obsidian, PC files and code tools
4. ✅ Notifications, sounds, voice and dictation
5. ✅ YouTube Music
6. ✅ Pictures and videos with ComfyUI
7. ✅ Memory, personality and speed
8. ✅ Moods and animations, your own buddy design
9. ✅ Attachments (code, PDF, Word, pictures) and picture remakes
10. ✅ Hardware and network tools, NVIDIA driver reset
11. ✅ Discord and the browser dashboard
12. ✅ Web search, weather and news
13. ✅ Coding coach: run Python, explain errors, GitHub
14. ✅ Desk: screen, clipboard, apps, media keys, reminders
15. ✅ Calculator, formula explainer and flashcards
16. ✅ MCP servers, computer control, quick and backup models
17. ✅ llama.cpp only, with the 🦙 Models tab and memory search on its own server
18. ✅ 3D previews, ✥ Edit, hidden Blender and Meshy
19. ✅ RAM / VRAM readout, 💤 unload, live Obsidian check, tool calls written as text
20. ✅ Your own Piper voice and the "Hey cat" wake word
21. ✅ Live web pages with WebGL, that the model can fix by itself

**Next (proposed)**

| Theme | Tools |
|-------|-------|
| 📄 Make documents | Create Word/Excel/PowerPoint/PDF files, read scanned PDFs (OCR via the vision model) |
| ⏱️ Automations | Scheduled routines ("every Friday, summarize my week"), send email with approval |

---

## Credits

- Buddy idea inspired by [capri-desktop](https://github.com/lachydotmcg/capri-desktop). The characters and art here are original.
- Babble voice idea inspired by [animalese.js](https://github.com/Acedio/animalese.js). The sounds here are synthesized, not copied.
- Fonts: [Nunito](https://fonts.google.com/specimen/Nunito) and [Quicksand](https://fonts.google.com/specimen/Quicksand), SIL Open Font License, via Fontsource.
- Built with Electron, llama.cpp, marked, DOMPurify, highlight.js and Transformers.js.

License: MIT
