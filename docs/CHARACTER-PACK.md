# 🎞️ Your own animated character (character pack)

**Quick tip:** draw only **`idle`, `thinking`, `talking` and `sleep`** first. Load the folder, see it working, then add more moods one at a time. Anything missing borrows a close picture.

A character pack is **a folder with one picture per mood**. Each picture can be an animated **GIF, WebP or APNG** (or a still PNG/JPG). The app shows one at a time and swaps them as the cat's mood changes.

```
My Character Pack/
├── idle.gif        ← required, everything else is optional
├── thinking.gif
├── talking.gif
├── sleep.webp
├── angry.gif
├── ...
├── avatar.png      ← small still picture next to chat messages (optional)
└── pack.json       ← { "name": "Your character", "flip": true }
```

## 🪄 Only have still pictures? (v0.30)

Drew one **still** PNG per mood? Settings → Theme → **🪄 Animate my still pictures…** → pick that folder. In about 15 seconds every picture gets a fitting motion and the pack loads by itself:

| Moods | Motion |
|-------|--------|
| idle, reading, stare | gentle breathing |
| talking | switches between `talking.png` (mouth open) and `idle.png` (closed) |
| sleep | slow breathing + rising z z Z |
| happy | little hops · love: bounce · startled, noted: one jump |
| angry, grabbed | shaking · dizzy: wobble |
| thinking, grooming | head tilt · purr, vibing, painting: sway · plotting: lean |
| typing, tinkering | small taps · detective, lookaround: peeking side to side |
| walk / walk-left | bouncy run cycle · focus: perfectly still |

The animated copies are saved as looping `.webp` files in a new folder next to yours, named `<your folder> (animated)`. An `avatar.png` (head and shoulders of idle) is made too. Names like `scooting.png`, `scoot-left.png` and `scoot-right.png` are understood as `walk-left` / `walk`.

Tune the motions in `src/pack-animate.js` (the `MOTIONS` list), or run it without the app:
`node scripts/make-pack-from-stills.js "<stills folder>" "<output folder>" "Name"`

## Steps

1. ⚙ Settings → **Theme** → **🎞️ Your own animated character** → **Save template folder…**
   You get a folder of placeholder GIFs, one per mood, with the mood's name written on each.
2. Replace the placeholders with your own pictures. **Keep the file names.** Delete any you don't want.
3. Click **Load my pack…** and pick the folder.
4. The preview grid shows every mood. **Dimmed tiles** borrow another picture (the label says which, like `love → happy`).

To change a picture later: edit it in your folder, then click **Load my pack…** again. **Remove pack** goes back to the drawn cat.

## Drawing rules (so it looks right)

| Rule | Why |
|------|-----|
| Square canvas, 256-512 px | Shown at about 140 px; bigger only makes files heavier |
| Transparent background | It floats on your desktop |
| Same position and size in every file | Switching moods doesn't make it jump |
| Smooth loop (last frame flows into the first) | Each picture repeats forever |
| `walk` faces **right** | The app mirrors it for walking left (`"flip": false` in pack.json turns that off) |
| Under 15 MB per file, 120 MB total | Fewer frames or a smaller size if it's over |

## Every mood, when it shows, and what it borrows

"base" = the current main picture: `idle`, `thinking` or `talking`.

### Main (draw these first)
| File | When | If missing, uses |
|------|------|------------------|
| `idle` | Doing nothing (required) | — |
| `thinking` | Waiting for the model to answer | idle |
| `talking` | The answer is being written | idle |
| `sleep` | After 3 quiet minutes (eyes closed, Zzz) | base |
| `walk` | Roaming around the desktop (facing right) | base |
| `walk-left` | Roaming to the left, if you drew that direction yourself | walk (mirrored) |

### Reactions (a few seconds)
| File | When | If missing, uses |
|------|------|------------------|
| `grabbed` | You hold the floating character | startled |
| `angry` | Held over 1.5 s, or "bad cat", "stupid"… | base |
| `dizzy` | Shaken back and forth | grabbed |
| `happy` | "treat", "snack", "fish" | base |
| `love` | "thanks", "good cat", "love you" | happy |
| `purr` | "pet", "boop", fast mouse wiggles over it | happy |
| `startled` | "boo", "!!!", a reminder going off | base |
| `waking` | Hovered or clicked while asleep | base |
| `yawn` | Right before falling asleep | sleep |

### While using tools
| File | Tools | If missing, uses |
|------|-------|------------------|
| `reading` | Reading email, notes, files, flashcards | base |
| `detective` | Web search, looking at pictures or your screen | reading |
| `typing` | Writing or running code | base |
| `tinkering` | PC, GitHub, math, apps, reminders | typing |
| `vibing` | Music, media keys | happy |
| `painting` | Drawing pictures or videos | tinkering |
| `noted` | Saving a memory | base |
| `plotting` | Making events, tasks, notes, email drafts | base |

### Idle moods (random when bored)
| File | Look | If missing, uses |
|------|------|------------------|
| `stare` | Watching your mouse | base |
| `lookaround` | Glancing around | base |
| `grooming` | Cleaning itself | base |
| `focus` | Focus mode (/focus): holds still | base |

### Other
| File | Where | If missing, uses |
|------|-------|------------------|
| `avatar` | Little picture next to each chat message | idle |

## Naming tips
- Case doesn't matter: `Idle.GIF` works.
- Spaces/underscores become dashes, and a number in front is ignored: `01_idle.gif` → `idle`. Handy for keeping files in order.
- Unknown names are ignored (so `notes.txt` or `old_idle.gif` won't break anything).

## Making the animations
- **Aseprite / Pixelorama** (pixel art): File → Export → GIF.
- **Procreate**: Animation Assist → Share → Animated GIF/PNG.
- **Photoshop**: Timeline → Export → Save for Web (GIF).
- **The cat itself**: draw a picture, then `/animate <the motion>` makes a video and can save a GIF. Use a plain background, then remove it.

## How it works (for the curious)
The app already decides one mood at a time (see the priority list in `src/renderer/buddy-moods.js`):
```
focus > reaction > tool mood > sleep > idle mood > walk > idle / thinking / talking
```
With a pack loaded, `src/renderer/buddy.js` watches those mood names and swaps the picture, following the "If missing, uses" column. The same picture keeps playing if the mood changes but the file doesn't, so animations don't restart.
