# 🐧 Angry Blob Cat on CachyOS (and other Linux)

> **Quick tip:** on CachyOS, download the **`.pacman`** file, not the `.AppImage`. It installs like any other app and brings what it needs.

```mermaid
flowchart LR
    A["1. llama.cpp<br/>(the brain)"] --> B["2. Angry Blob Cat<br/>(the body)"] --> C["3. Pick a model"] --> D["4. Set a show/hide key"]
```

## Install on CachyOS / Arch

1. Open a terminal and install llama.cpp:

   ```bash
   sudo pacman -S llama-cpp ggml-vulkan
   ```

   `llama-cpp` is the program. `ggml-vulkan` is the part that runs it on your graphics card (**AMD**, Intel or NVIDIA). On an **NVIDIA** card, `ggml-cuda` instead is faster.
2. Download **Angry-Blob-Cat-x.y.z-x86_64.pacman** from [Releases](https://github.com/Jes7pwn/Angry-Blob-Cat/releases).
3. Install it:

   ```bash
   cd ~/Downloads
   sudo pacman -U Angry-Blob-Cat-*-x86_64.pacman
   ```

4. Open **Angry Blob Cat** from your app menu.
5. Go to **⚙ Settings → 🦙 Models** and download a model, or pick the folder where your `.gguf` files are.
6. Optional: tick **⚙ Settings → General → Start when I log in**, then **Save**.

**To uninstall:** `sudo pacman -R angry-blob-cat`. Your settings stay in `~/.config/desktop-assistant`.

## Set a key that shows and hides the cat

**Ctrl + Shift + Space** may not work everywhere on Wayland, because Wayland lets only the desktop itself listen for keys. If it does nothing, let the desktop do it:

1. KDE: open **System Settings → Keyboard → Shortcuts → Add New → Command or Script**.
2. Type this command: `angry-blob-cat --toggle`
3. Click the new entry, then **Add**, and press the keys you want.
4. Click **Apply**.

## Other Linux (Ubuntu, Fedora…)

1. Download **Angry-Blob-Cat-x.y.z-x86_64.AppImage**.
2. Right-click it → Properties → allow it to run as a program (or `chmod +x` it).
3. Double-click it. Nothing happens? Install FUSE 2 (`fuse2` on Arch, `libfuse2t64` on Ubuntu).
4. Get llama.cpp from [its releases](https://github.com/ggml-org/llama.cpp/releases): the `ubuntu` download with `vulkan` (AMD, Intel) or `cuda` (NVIDIA). Unpack it and pick its `llama-server` in **🦙 Models → 🔧 llama-server setup**.

## What works, and how

| Feature | On Linux it uses |
|---|---|
| 🐈 Floating cat: walk, drag, stay on top | An X11 window, shown through XWayland on a Wayland desktop |
| 🚀 Open apps | Your app menu, Flatpaks included |
| ⏯️ Play, pause, next | `playerctl` (any player or browser) |
| 🔊 Volume | PipeWire (`wpctl`), or PulseAudio (`pactl`) |
| 👀 Look at my screen | `spectacle` (KDE), `grim` (Hyprland, Sway, Niri) or `gnome-screenshot` |
| 🖥️ Hardware and network checks | Built-in sensors, `lsblk`, `ss`, `nmcli`, `nvidia-smi` (NVIDIA) or the `amdgpu` driver's own numbers (AMD) |
| 🎤 Talk instead of typing | Whisper on your PC (downloads once) |
| 🗣️ Real words voice | `speech-dispatcher` + `espeak-ng`. Your own Piper voice works too |
| 🔄 App updates | The app downloads the new version, asks for your password, and pacman installs it |
| 🦙 llama.cpp updates | With your system: `sudo pacman -Syu` |

**Not on Linux:** 🖱️ Computer control (clicking and typing in other apps), the NVIDIA driver reset, Mica/Acrylic glass, and starting apps as administrator. They're built on parts of Windows, so they're hidden.

## If something's wrong

| You see | Do this |
|---|---|
| "llama-server not found" | Run step 1 again, then restart the app |
| **⚠️ On the CPU** above the chat, or very slow answers | Run `llama-server --list-devices`. It says `(none)`? Install `ggml-vulkan` (AMD, Intel) or `ggml-cuda` (NVIDIA), then restart the app |
| "llama-server was stopped by the system (SIGKILL)" | The PC ran out of RAM. Pick a smaller model or context size |
| The cat has a black box around it | Turn on your desktop's compositor (always on with KDE on Wayland) |
| No emojis, only squares | `sudo pacman -S noto-fonts-emoji` (only needed for the AppImage) |
| Blurry with 125% or 150% scaling | KDE: **System Settings → Display → Legacy applications (X11): Apply scaling themselves** |

### Extras

- **Why X11?** Wayland doesn't let an app choose where its window goes, so a cat in a Wayland window couldn't walk. The app sees Wayland and starts itself with `--ozone-platform=x11`. To try native Wayland anyway: `ABC_WAYLAND=1 "/opt/Angry Blob Cat/angry-blob-cat"` (the cat then stays where the desktop puts it).
- **Moving over from Windows:** Soul.md, Memories.md and your notes come along if you use the same Obsidian vault. Settings can be copied from `%APPDATA%\desktop-assistant\settings.json`, but pick your folders again. Keys and sign-ins don't copy: they're locked to the Windows PC.
- **Keys and sign-ins** are encrypted with KWallet or GNOME Keyring. With neither, they're saved unencrypted in `~/.config/desktop-assistant`, a folder only your user can open, and Settings shows a 🔓 warning. Turn a keyring on and restart the app: it locks them by itself.
