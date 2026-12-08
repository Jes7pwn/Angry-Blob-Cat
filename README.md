# Angry Blob Cat 😾

A grumpy-but-helpful chibi cat blob that lives on your Windows desktop. It's a personal assistant that runs and runs on a **free local AI model** through [Ollama](https://ollama.com). Nothing you type leaves your PC.

<img width="480" height="680" alt="image" src="https://github.com/user-attachments/assets/e634b339-90d2-4025-99b7-0b7234ffde59" />


## Quick tip first

Press **Ctrl + Shift + Space** anywhere in Windows to open the assistant, or shrink it back to the floating buddy. Closing the window hides it to the tray. To quit, right-click the purple tray icon and choose **Quit**.

## Chat formatting

Answers are shown as real **Markdown**: headings, bold and italics, numbered and bullet lists, checkboxes, tables, quotes and links (links open in your browser). Code blocks get **colors**, a **language label** and a **Copy** button. Hover over an answer to **Copy** the whole thing.

Each answer has your character's face next to it, **tool chips** above it (like "✓ Checking your calendar"), and bouncing dots while it thinks. The mini chat box uses the same formatting.

Safety: answers are cleaned with DOMPurify before they're shown, so HTML from a web page can't run scripts in the app. Pictures from answers are blocked.

## Characters

Pick your buddy in **⚙ Settings → Theme → Character**:

| Character | Look | Personality | Starting colors |
|-----------|------|-------------|-----------------|
| **Angry Blob Cat** | Cat ears that twitch, grumpy brows, whiskers | Grumpy but lovable ("hmph", "mrrp") | Midnight Blob |
| **Stinky Blob Skunk** | Round ears, white head stripe, huge fluffy tail that sways (faster while talking) | Smug and laid-back, light "stinky" jokes | Stinky Night |

Switching animals also switches to that animal's colors, unless you've made custom colors. Every preset works with every animal.

**Adding your own animal:** in `src/renderer/buddy.js`, draw an SVG that uses the same class names (`blob`, `ear`, `eyes`, `eye`, `mouth-w`, `mouth-open`, `dots`…) so the animations and theme colors work. Then add it to `CHARACTERS`, and add its personality to `PERSONAS` in `src/main.js`.

## Settings: General, Services, Theme, Sounds & Voice, Updates

Click **⚙** to open Settings. It has 4 tabs:

| Tab | What's there |
|-----|--------------|
| **General** | Start with Windows, the show/hide shortcut, and the cat's personality |
| **Services** | The **service linker**: Ollama status, Google, Web, 🎵 YouTube Music, 🎨 Images, Obsidian, PC and Code, each with an On switch. A service that's switched off can't be used at all. |
| **Theme** | Pick your **character**, then the **theme editor**: 7 presets (Midnight Blob, Angry Red, Sakura, Mint Matcha, Stinky Night, Lavender Skunk, Shadow Cat), or pick every color yourself. A preview cat changes as you go. **Cancel** puts the old colors back. |
| **Updates** | Your version, and **Check for updates** / **Update now** |

## Obsidian (notes and to-dos)

**Setup:** ⚙ Settings → Services → Obsidian → **Choose vault folder** (the folder that has a hidden `.obsidian` folder inside). Then **Save**.

Try: "What to-dos do I have in Obsidian?", "Find my notes about the cat cafe", "Make a note called Ideas/Blob merch with 3 ideas", "Add a to-do: buy cat food by Friday".

- To-dos are normal Obsidian checkboxes: `- [ ] Buy cat food 📅 2026-12-09`. The 📅 date also works with the "Tasks" community plugin.
- New to-dos go into `Tasks.md` (you can change it in Settings).
- It asks **Yes/No** before it creates a note, adds to one, or checks off a to-do. It can't delete notes.
- It can only touch files inside your vault folder.

## PC tools

**Setup:** ⚙ Settings → Services → PC → **Add folder** (for example Documents and Downloads). Then **Save**.

| ✅ It can | ❌ It can't |
|-----------|-------------|
| List folders, search file names, read text files | Delete, move or change files |
| Open a file, folder or https link (asks first) | Run programs or commands |
| Check memory, disk space, battery, uptime | Look outside the folders you added |

Try: "What's in my Downloads?", "Find my resume", "How much disk space do I have?"

## Code tools

**Setup:** ⚙ Settings → Services → add at least one **PC** folder, turn **Code** on, and pick your **Code editor** (VS Code, Zed, or Windows default). Then **Save**.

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
- It can't delete files or run code.

## 🎨 Images (draw pictures with ComfyUI)

**Quick tip first:** after setup, just ask: *"draw a grumpy cat in a wizard hat"*. The first picture takes longer (about 30 to 60 seconds) because the model loads; after that it's much faster.

Ollama can't draw pictures on Windows yet, so the cat hands drawing jobs to **ComfyUI**, a free program that runs image models on your graphics card. Nothing leaves your PC.

```
you: "draw a grumpy cat in a wizard hat"
  └─► gpt-oss calls the draw_image tool (prompt, size, count)
        └─► the cat unloads gpt-oss from the graphics card (makes room)
              └─► ComfyUI (127.0.0.1:8000) draws with Z-Image Turbo
                    └─► picture shows in the chat  [Open] [Folder] [Copy]
                          and is saved in Pictures\Angry Blob Cat
```

**Model: Z-Image Turbo** (built in). It needs about 16 GB of graphics memory, so it fits a 24 GB card like the RTX 3090. It's fast (8 steps), photo-quality, and good at text inside pictures.

### Setup (one time, about 20 minutes, mostly downloading)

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

### What you can ask

| Say | What happens |
|-----|--------------|
| "draw a cozy cabin in the snow at night" | 1 square picture |
| "make me a wide desktop wallpaper of a neon city" | 16:9 picture (1344×768) |
| "draw 4 different logo ideas for a cat cafe" | 4 pictures at once |
| "a phone wallpaper of a sleeping fox" | tall picture (832×1216) |

Under each picture: **Open** (your photo viewer), **Folder** (shows the file), **Copy** (paste it anywhere). Click the picture to open it full size.

### Settings

| Setting | What it does |
|---------|--------------|
| ComfyUI address | Where ComfyUI listens. **Test connection** fixes the port for you. |
| Save folder | Default `Pictures\Angry Blob Cat`. |
| Use my own workflow… | For other models: in ComfyUI use **Workflow → Export (API)** and choose that `.json`. The cat puts your prompt in the box that says `%prompt%` (or the main prompt box), and sets a new random seed and the size. |
| Unload the chat model while drawing | Keep it on. gpt-oss:20b (~13 GB) and Z-Image (~16 GB) don't fit on 24 GB together. The next answer reloads gpt-oss (a few seconds). |

**Troubleshooting**
- *"ComfyUI isn't running"*: start the ComfyUI app and wait for the canvas, then ask again.
- *"can't find the model files"*: run **Test connection** and download any ❌ file (step 5).
- *"ran out of memory"*: close games or LM Studio, and ask for 1 picture at a time.

## Notifications, sounds & voice

**Quick tip:** click 🔇 in the top bar to turn on "read answers aloud" (it becomes 🔊). Click 🎤 next to Send, talk, then click 🎤 again.

```
answer finishes ──► are you looking at the chat window?
                      ├─ yes ─► 💬 "reply" sound
                      └─ no  ─► Windows notification + 🔔 "notify" sound
action finishes (draft, file, task…) ─► notification + ✅ "action" sound
something fails ─► ⚠️ "error" sound
```

1. Open ⚙ **Settings → Sounds & Voice**.
2. **Notifications:** turn the two pop-up kinds on or off.
3. **Sounds:** each sound has ▶ (play), **Choose…** (your own .mp3 or .wav, up to 5 MB) and **Reset** (back to the built-in one). Your files are copied to `%APPDATA%\desktop-assistant\sounds`.
4. **Voice:** pick a **Style**:
   - 🐾 **Animal babble** (default): cute gibberish, one tiny sound per letter, like animal-voice games. It's made by math in `src/renderer/babble.js` (no recordings, no download). "Shorter babble" only says the first and last letter of each word.
   - 🗣️ **Real words**: uses the voices built into Windows. For both styles, set speed and keep "character's own pitch" on for a squeaky cat or a deep skunk. Get more voices in Windows Settings → Time & language → Speech.
5. **Voice input (🎤):** pick **Listen with**:
   - **Windows dictation** (default): 🎤 presses Win+H for you, Windows types your words, and when you stop talking for 2.5 seconds it sends (if "Send automatically" is on).
   - **Whisper on this PC**: runs [Whisper](https://huggingface.co/onnx-community/whisper-base) on your own PC. The first time you click 🎤 it downloads the model once (Tiny about 40 MB, Base about 80 MB, Small about 250 MB) into `%APPDATA%\desktop-assistant\models`. After that it works offline.
   - "Send automatically" sends what you said right away. Turn it off to check the text first.
   - Backup plan: press **Win+H** in any text box to use Windows' own dictation.

The floating cat's mini chat has a 🎤 too, and both cats move their mouths while talking.

## Look (Theme tab)

**Quick tip:** Settings → Theme → ✨ Look. Every change shows right away. Cancel undoes it, Save keeps it.

- **Font:** Nunito or Quicksand (both come with the app), or a Windows font.
- **Text size**, **corner roundness** and **spacing** (compact, cozy, roomy).
- **Bubble style:** rounded, speech bubble (with tail), square or minimal.
- **Window glass (Windows 11):** Mica or Acrylic lets your blurred desktop show through.
- **Background picture** behind the chat, with a "picture fade" slider so text stays readable.
- **Buddy size**, hide the buddy bar, hide the little faces, and turn animations off.
- More color presets: Ocean Glass, Sunset Peach, Cyber Neon and Coffee Cat.

How it works: `src/renderer/look.js` turns your choices into CSS variables and classes on the page, and the "LOOK LAYER" at the end of `style.css` uses them.

## Memory & speed

**Quick tip:** run `ollama pull embeddinggemma` once. Then just talk: "remember that my dog is Biscuit".

```
every message the model gets ONE text:
  personality file + newest 40 memories     (same each time → Ollama reuses it → faster)
  the chat so far (newest 30 messages)
  your message + time + matching notes      (RAG: found by meaning)
```

1. **Where memory lives:** `<your vault>/Angry Blob Cat/`
   - `Memories.md`: one fact per line. Edit or delete lines in Obsidian.
   - `Personality - Angry Blob Cat.md` (one per character): traits and running jokes. It's added to every prompt, and the cat adds lines under "Learned".
2. **Tools the cat uses:** `memory_save`, `memory_search`, `memory_forget`, `personality_learn`.
3. **RAG (search by meaning):** every note is cut into chunks and turned into an "embedding" (numbers for its meaning) by `embeddinggemma` in Ollama. These are saved in `%APPDATA%\desktop-assistant\memory-index.json` and updated every 15 minutes (changed notes only). Before each answer, the closest chunks are added to your message. If the model isn't installed, it falls back to word search.
4. **Speed (Settings → Memory & Speed):**
   - Keep the model loaded (30 min) so there's no reload wait.
   - gpt-oss thinking set to **Low**.
   - Send only the newest 30 messages.
   - Warm the model up when the app starts.
   - The exact time and the notes go at the END of the prompt, so the start stays the same and Ollama can reuse its work.

## YouTube Music

**Quick tip:** click 🎵 in the top bar and sign in to YouTube Music once. Then just ask: "play some lofi", "pause", "next song", "play my liked songs".

```
you: "play Daft Punk"
  └─► music_play ─► hidden YouTube Music window searches and plays it
                          │
     player bar ◄─────────┘  (full chat AND the mini chat on the floating cat)
     [cover] One More Time · Daft Punk   ⏮ ⏸ ⏭ 🎵
```

1. The music plays in a hidden window running the real music.youtube.com website (like YouTube Music desktop apps). Closing that window only hides it, so music keeps playing.
2. Your sign-in is saved in its own private profile, separate from the rest of the app.
3. The assistant's music tools: `music_play` (song, album, playlist, artist or your likes), `music_control` (pause, resume, next, previous, volume) and `music_now_playing`.
4. Turn it off in Settings → Services → 🎵 YouTube Music.
5. If YouTube changes its website, the play/next buttons may need updating in `src/music.js`.

## Web fetching

With **Web** switched on in Services, you can paste a link and ask about it: "Summarize https://…". The cat opens the page, reads the text, and answers.

For safety it only opens `http`/`https` links, and it **refuses addresses inside your PC or home network** (like `localhost`, `192.168.x.x`, or your router). That stops a web page from tricking it into poking at your own machine. Pages are limited to 3 MB and 15 seconds.

## Buddy avatar and minimize mode

- Angry Blob Cat sits at the top of the chat: a chibi blob with cat ears, big shiny eyes and grumpy little eyebrows. It **bobs, blinks and twitches its ears** when idle, shows **thinking dots** while it works, and **moves its mouth** while answering.
- Click **–** (or the window's minimize button, or press the hotkey) to shrink the assistant into a **floating cat** that stays on top of your other windows.
  - **Click** the cat to open a **mini chat box** above it. Type and press Enter. It's the same conversation as the big window. **Esc** or **✕** closes it, **⤢ Full chat** opens the big window.
  - **Drag** the cat to move it. It remembers where you put it.
  - **Roaming:** when it's idle for a while, the cat **scoots** left and right in little squishy hops. Touching it makes it sit still for 30 seconds. Turn this off in ⚙ Settings → General → **Let the cat roam**.
- The buddy is a placeholder. To use your own picture or animated GIF: **⚙ Settings → Theme → Choose avatar image**. **Use Angry Blob Cat** switches back.

```
 [ Chat window ]  --click "–"-------->  [ floating cat ]  (always on top)
                                          |  click
                                          v
 [ Chat window ]  <--"⤢ Full chat"---  [ mini chat box ]
```

## Install it as a Windows program

**Quick tip first:** the easy way is to download **Angry-Blob-Cat-Setup-x.y.z.exe** from the [Releases page](https://github.com/Jes7pwn/Angry-Blob-Cat/releases) and run it. You still need Ollama running.

1. Download the newest **Setup .exe** from **Releases**.
2. Run it. Windows may show **"Windows protected your PC"** because the app isn't signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Choose where to install it and click **Install**.
4. Open **Angry Blob Cat** from the Start menu or the desktop shortcut.
5. Optional: in **⚙ Settings**, tick **Start with Windows**. It will then open quietly as the floating buddy when you log in.

Your settings, Google sign-in and avatar carry over from the `npm start` version, because both use `%APPDATA%\desktop-assistant`.

**To uninstall:** Windows Settings → Apps → Installed apps → Angry Blob Cat → Uninstall.

### How the installer gets built

```
 you push code to GitHub
        |
        v
 GitHub Actions (a Windows computer GitHub lends us)
   npm ci  ->  npm run check  ->  electron-builder
        |
        v
 Angry-Blob-Cat-Setup-x.y.z.exe
   - every push: on the Actions run page, under "Artifacts"
   - tags like v0.4.0: on the Releases page
```

### Updates

The installed app checks for a new version **10 seconds after it starts, then every 4 hours**. When it finds one, it downloads it in the background and shows a **✨ Version x.y.z is ready · Update now** bar. Click **Update now**: the app closes, installs the update, and reopens. You can also check anytime in **⚙ Settings → Updates → Check for updates**.

### Making a new release (so the updater sees it)

1. Change `"version"` in `package.json`, for example from `0.5.0` to `0.5.1`, and push.
2. On GitHub, open **Releases → Draft a new release**.
3. Type the tag **`v` + that version**, for example `v0.5.1`. It **must match** `package.json`, or the build stops with an error.
4. Click **Publish release**. About 5 minutes later, GitHub attaches 3 files: the Setup `.exe`, its `.blockmap`, and `latest.yml`. The updater reads `latest.yml`.

To build the installer on your own PC instead: `npm install`, then `npm run dist`. The installer appears in the `dist` folder.

## Run from the code (for development)

1. **Make sure Ollama is running.** Look for the llama icon in your system tray. If it isn't there, open "Ollama" from the Start menu.
2. **Download a model** (skip this if you already have one). Open PowerShell and run:
   ```powershell
   ollama pull gpt-oss:20b
   ```
   Tools (Gmail, Calendar, Drive) need a model that supports tool calling, like `gpt-oss:20b`, `qwen3` or `llama3.1`. To see the models you already have, run `ollama list`.
3. **Get the code** (in PowerShell, from the folder where you keep projects):
   ```powershell
   git clone https://github.com/Jes7pwn/Angry-Blob-Cat.git
   cd Angry-Blob-Cat
   ```
4. **Install the parts it needs:**
   ```powershell
   npm install
   ```
5. **Start the assistant:**
   ```powershell
   npm start
   ```

## Step 2: Google setup (Gmail, Calendar, Tasks, Drive)

**Quick tip first:** Google shows the credentials file **only once**, when you create it. Click **Download JSON** right away and save it somewhere easy, like `Documents`.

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
13. In the assistant, click **⚙**, then **1. Add credentials file**, and pick the JSON file.
14. Click **2. Connect Google**. Your browser opens.
15. Choose your account. Google warns **"Google hasn't verified this app."** That's expected, because it's your own app. Click **Continue**.
16. Tick all the permission boxes and click **Continue**. When the page says "All set," go back to the assistant.

**Try it:** "What's on my calendar this week?", "What tasks are due soon?", "Add a task to call the bank on Friday", "Any unread emails from today?", "Find my notes about taxes in Drive."

**Good to know**
- The assistant can **create drafts** but can **never send** email. You review and send drafts in Gmail.
- If you connected before Tasks was added, Settings shows ⚠️. Turn on the Tasks API (part B), then click **Disconnect** and **Connect Google** again.
- Before it creates a draft, calendar event or task, or marks a task done, a pop-up asks you **Yes** or **No**.
- Your sign-in is saved encrypted with Windows' own protection, in `%APPDATA%\desktop-assistant\`.
- While the Google app is in "Testing" mode, Google signs you out every 7 days. If tools stop working, click **Disconnect**, then **Connect Google** again.
- To remove access completely, visit [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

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
 [ main.js ]      the boss: window, tray icon, hotkey, tool loop
    |  HTTP request
    v
 [ ollama.js ] ---> Ollama on your PC (127.0.0.1:11434)
    ^               sends words back, OR asks to use a tool
    |
    |  tool result
 [ tools.js ] ----> google/gmail.js, calendar.js, drive.js ---> Google
```

**The tool loop, step by step**
1. You ask: "Do I have anything tomorrow?"
2. The model answers with a tool request: `calendar_list_events { days: 2 }`
3. `tools.js` runs it and gets your real events from Google
4. The events go back to the model
5. The model answers in words: "You have a dentist visit at 3 PM."


| File | What it does |
|------|--------------|
| `src/main.js` | Opens the window, makes the tray icon, registers the hotkey, passes messages to Ollama |
| `src/preload.js` | Gives the web page a short, safe list of functions (`window.assistant`) |
| `src/ollama.js` | Talks to Ollama and reads the streamed reply |
| `src/local/obsidian.js` | Obsidian notes and to-dos |
| `src/local/code.js` | Code tools: write/edit files, open in VS Code or Zed |
| `src/local/pc.js` | PC tools (allowed folders only) |
| `src/local/safepath.js` | Stops paths from escaping allowed folders |
| `src/web.js` | Web fetching, with the safety checks |
| `src/renderer/theme.js` | Theme presets and the theme editor |
| `src/tools.js` | The list of tools the model may use, and the code that runs each one |
| `src/google/auth.js` | Google sign-in, and saving your sign-in encrypted |
| `src/google/gmail.js` | Search, read, and draft emails |
| `src/google/calendar.js` | List and add calendar events |
| `src/google/tasks.js` | List, add, and complete Google Tasks |
| `src/google/drive.js` | Search and read Drive files |
| `build/icon.ico` | The app icon used by the installer and the .exe |
| `.github/workflows/build-windows.yml` | Builds the installer on GitHub |
| `src/settings.js` | Saves your settings to `%APPDATA%\desktop-assistant\settings.json` |
| `src/renderer/` | The chat window you see and type in |
| `src/renderer/buddy.js`, `buddy.css` | The buddy avatar and its animations (idle, thinking, talking) |
| `src/renderer/mini.*` | The small floating buddy window |

## Settings (the ⚙ button)

- **Show/hide shortcut**, for example `Control+Alt+A`
- **Ollama address**, if you run Ollama on another computer
- **Personality**: the instructions the model follows on every message

## Roadmap

1. ✅ Desktop chat window
2. ✅ Gmail, Google Calendar, Google Tasks and Google Drive
3. ✅ Obsidian notes and to-dos, plus PC files (this version)
4. Coding coach mode and memory
5. ✅ Image generation with ComfyUI (v0.15.0)
6. Maybe later: web search
