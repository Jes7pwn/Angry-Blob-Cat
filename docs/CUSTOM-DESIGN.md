# 🎨 Draw your own buddy

**Quick tip:** start from the template, and only change *shapes and colors*. Don't rename or delete the parts. If you keep the names, every animation keeps working: blinking, talking, Zzz, >.<, the laptop, and the rest.

```
 ┌──────────────┐   ┌────────────────────┐   ┌──────────────┐   ┌────────────────┐
 │ 1. Save the  │──►│ 2. Edit it in       │──►│ 3. Save as   │──►│ 4. Load it in  │
 │   template   │   │ Inkscape / Figma /  │   │    .svg      │   │    the app     │
 │  (Settings)  │   │ VS Code             │   │              │   │  (Settings)    │
 └──────────────┘   └────────────────────┘   └──────────────┘   └────────────────┘
```

---

## Contents

1. [Get the template](#1-get-the-template)
2. [Know the parts](#2-know-the-parts)
3. [Edit it (pick a tool)](#3-edit-it-pick-a-tool)
4. [Load it into the app](#4-load-it-into-the-app)
5. [Colors: theme vs. your own](#5-colors-theme-vs-your-own)
6. [Moved the eyes? Update the mood spots](#6-moved-the-eyes-update-the-mood-spots)
7. [Troubleshooting](#7-troubleshooting)
8. [Going back](#8-going-back)

---

## 1. Get the template

1. Open Angry Blob Cat.
2. Click **⚙ Settings → Theme**.
3. (Optional) Pick the animal you want to start from in the character picker (cat or skunk).
4. In **🎨 Your own design**, click **Save template…**.
5. Choose where to save it (Documents is the default), then click **Save**.
6. File Explorer opens with your new file selected, for example `my-cat-design.svg`.

The templates are also in the code at `assets/templates/cat-template.svg` and `skunk-template.svg`.

---

## 2. Know the parts

Each shape in the template has a **name**. The app finds parts by their name, so it knows what to blink, bob or open while talking.

```
               dots (thinking ● ● ●, outside "body")
   ear-left  ┐               ┌ ear-right        each ear = ear-outer + ear-inner
            /\     data-top /\
           /  \_____ ● ____/  \
          |   brow       brow  |   ← brows (group) / brow (each line)
          |  ( eye )   ( eye ) |   ← eyes (group): eye + shine
          |cheek  mouth-w cheek|   ← mouth-w = normal mouth
   whiskers ─      mouth-open ─  ← mouth-open = talking mouth (hidden until it talks)
           \_______blob_______/    ← blob = the main body shape
                 shadow
   ── everything except "dots" sits inside the group named "body" ──
```

| Name | What it is | What the app does with it |
|------|------------|---------------------------|
| `body` | Group holding the whole buddy | Bobs and squishes. **Required.** |
| `blob` | Main body shape | Theme **Body** color |
| `ear-left`, `ear-right` | One group per ear | Twitches, pivoting at the bottom |
| `ear-outer`, `ear-inner` | Ear shapes | Body color / **Inner** color |
| `brows` / `brow` | Eyebrow group / each eyebrow | Rises while thinking |
| `eyes` | Group with the pupils and sparkles | Blinks, looks up, follows your mouse. **Required.** |
| `eye` / `shine` | Pupil / white sparkle | **Eyes** color / white |
| `cheek` | Blush | **Cheeks** color |
| `whiskers` | Whisker group | Thin lines |
| `mouth-w` | Normal mouth | Hidden while talking. **Required.** |
| `mouth-open` | Talking mouth | Flaps while talking |
| `dots` | 3 thinking dots | Float while thinking (keep it **outside** `body`) |
| `tail`, `tail-outer`, `tail-stripe` | Tail group / shapes | Sways (skunk) |
| `stripe`, `nose`, `eye-ring`, `shadow` | Extras | Colors only |

**A name can be a `class` *or* an `id`.** The app also accepts small differences:

- `id="Eye 2"`, `id="eye_1"`, `id="eye-copy"` all count as **eye**.
- Capital letters, spaces and underscores are fine.

You can **add anything new**, such as a hat, horns or freckles. Put it inside the `body` group so it bobs along. Shapes without a known name just stay the way you drew them.

---

## 3. Edit it (pick a tool)

### Option A: Inkscape (free, recommended for drawing)

1. Install **Inkscape** from inkscape.org, then open your `my-cat-design.svg`.
2. Open **Object → Layers and Objects** (Ctrl+Shift+L). You'll see the parts by name.
3. **Change a shape:** click it (Ctrl+click picks a shape inside a group), then:
   - Press **N** (node tool) to drag its points around.
   - Or **delete it and draw a new one**. If you do, give the new shape the old name: **Object → Object Properties** (Ctrl+Shift+O) → **ID** = `blob` (for example) → **Set**.
4. **Change a color:** select a shape, then click a color in the palette at the bottom. (See section 5 about theme colors.)
5. **Add new stuff:** draw it, then drag it inside the **body** group in the Layers panel.
6. **Save:** **File → Save As… → "Plain SVG (*.svg)"**. Plain SVG keeps the file small and clean.

### Option B: Figma

1. In Figma, **drag the .svg file onto the canvas**.
2. **Rename the layers** to the part names (`blob`, `eyes`, `eye`, `mouth-w`…). Figma turns layer names into ids.
3. Edit shapes and colors as usual.
4. Select the top frame → **Export → SVG** → open the **⋯** settings → turn on **"Include 'id' attribute"** → **Export**.

### Option C: VS Code (text, great for learning SVG)

1. Open the .svg in VS Code. An SVG is just text, for example:
   ```xml
   <ellipse class="eye" cx="49" cy="76" rx="10" ry="12"/>
   ```
   `cx`/`cy` = center (x right, y **down**), `rx`/`ry` = width/height radius.
2. Install the **"SVG Preview"** extension to see it live while you type.
3. Try small changes first: bigger eyes (`rx="12" ry="14"`), a rounder blob, a new hat:
   ```xml
   <!-- a tiny party hat: paste inside the body group -->
   <path d="M60 30 L70 4 L80 30 Z" style="fill:#ffd166"/>
   ```

> **Drawing size:** the template is 140 × 136 units (`viewBox="0 -6 140 136"`). Keep it that size so your buddy fits the window. Drawing outside that box gets cut off.

---

## 4. Load it into the app

1. **⚙ Settings → Theme → 🎨 Your own design → Load my design…**
2. Pick your .svg file.
3. Both buddies (top of the chat and the floating one) change right away.
4. Read the line under the buttons:
   - ✅ **"All the main parts were found"**: everything animates.
   - ⚠️ **"no part named eyes…"**: it still shows, but that animation is skipped. Go back and name that part (section 2).
   - 😾 **"couldn't be used"**: the file isn't a valid SVG. Try saving as **Plain SVG** again.
5. Click **Save** to close Settings.

Changed the file again? Click **Load my design…** again. The app keeps its own copy, so edits to your file don't show until you reload it.

**Loading a design removes an avatar picture**, if you had one, because a picture would cover your drawing.

---

## 5. Colors: theme vs. your own

```
 shape has a part name, no own color ──► uses the THEME colors (change them in Settings → Theme)
 shape has style="fill:#ff8800" ──────► always YOUR color (the theme can't change it)
 shape has no part name ───────────────► whatever color you drew
```

- The template's colors (purple and pink) are just a preview. In the app, **theme colors win** for named parts, so the 🎨 presets and the color pickers still recolor your design.
- Want a part to **always** be your color? Put the color in `style="fill:…"`. Inkscape does this for you whenever you click a palette color.
- To go back to the theme color, remove the `fill:` part from that shape's `style`.

---

## 6. Moved the eyes? Update the mood spots

The mood faces and props (Zzz, >.<, glasses, laptop, headphones, "heh") are added by the app at spots you list on the very first `<svg …>` line:

```xml
<svg … data-left-eye="49 76" data-right-eye="91 76" data-mouth="70 95" data-top="70 28">
```

| Spot | Meaning |
|------|---------|
| `data-left-eye` | Center of the left eye: `x y` |
| `data-right-eye` | Center of the right eye |
| `data-mouth` | Center of the mouth |
| `data-top` | Top middle of the head (Zzz, light bulb and "heh" go here) |

**How to find a number:** in Inkscape, click the eye. The toolbar shows **X**, **Y**, **W** and **H**.

- center x = X + W ÷ 2
- center y = Y + H ÷ 2

Make sure the units are **px**, and the document is still 140 × 136.

In VS Code, just read the `cx`/`cy` of the eye.

If you leave these out, the app guesses from the cat's positions.

---

## 7. Troubleshooting

| Problem | Fix |
|---------|-----|
| Nothing blinks / bobs | The `eyes` or `body` name is missing. Check the status line in Settings. |
| The whole buddy is black | Named shapes use theme colors. Check **Settings → Theme** colors, or give the shapes your own `style="fill:…"`. |
| Mood faces in the wrong place | Update the `data-…` spots (section 6). |
| Buddy is tiny or cut off | Keep the `viewBox` at `0 -6 140 136` and draw inside it. |
| Pictures inside the SVG don't show | Pictures from the internet are blocked for safety. Embedded pictures (data URLs) work. |
| "Bigger than 2 MB" | Save as **Plain SVG**, or remove embedded photos. |
| Fonts / `<style>` ignored | For safety, the app removes `<style>` blocks, scripts and links. Put colors in each shape's `style="…"` instead. |

---

## 8. Going back

**⚙ Settings → Theme → 🎨 Your own design → Use the built-in drawing.** Your .svg file stays wherever you saved it.

---

### For the curious: what the app does with your file

```
your .svg ─► DOMPurify cleans it (no scripts, <style>, links)
          ─► ids like "Eye 2" become class "eye"
          ─► no "body" group? everything gets wrapped in one
          ─► mood faces/props added at your data-… spots
          ─► shown in both windows; buddy.css animates it by class name
```

The code is in `src/renderer/buddy.js` (`prepareDesign`), and the animations are in `src/renderer/buddy.css`.
