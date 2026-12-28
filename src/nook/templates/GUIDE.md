# Nook templates

**Quick tip:** put the template on its own layer, draw under it, and hide the template before you save.

## How to use any template

1. Open the template in your art app (Photoshop, Krita, Aseprite and so on).
2. Draw on a new layer below it. Stay inside the orange line for anything important.
3. Hide the template layer.
4. Save as PNG so the clear parts stay clear.
5. Move the mouse over the nook, press **Decorate**, then choose **Upload** in the list named below.

## Which template goes where

| File | Size | Where it goes |
|---|---|---|
| whole-frame.png | 1024 x 1753 | Design the window, Frame picture |
| edge-side-piece.png | 256 x 512 | Click an edge piece, Swap for |
| edge-corner-piece.png | 512 x 512 | Add your file to the edge, then Flip for the right corner |
| wallpaper-back-wall.png | 1024 x 1600 | Wallpaper, Back wall |
| wallpaper-side-wall.png | 1344 x 1600 | Wallpaper, All walls |
| wallpaper-repeat-tile.png | 512 x 512 | Wallpaper, Repeat as tiles |
| window-and-screen-square.png | 512 x 512 | Window, arcade, calendar: Picture inside |
| screen-wide.png | 1000 x 600 | Desk: Picture inside |
| chalkboard.png | 1030 x 680 | Chalkboard: Picture inside |
| easel.png | 740 x 600 | Easel: Picture inside |
| cut-out-character-or-prop.png | 512 x 768 | Add your file, Place it, Standing |
| character-one-frame.png | 256 x 256 | Your own character: draw on it, name it idle.png, then load it in the app under Settings, Theme |
| character-sheet.png | 2048 x 2048 | Not used yet: the app takes one animated picture per mood instead of a sheet |
| object-3d-starter.glb | about 1 unit | Add your file |
| edge-3d-starter.glb | about 1 unit | Add your file to the edge |

## 3D models

1. Open the starter in Blender with File, Import, glTF. The arrow shows the front.
2. Replace the shapes. Keep the bottom at height 0.
3. Export as **glTF Binary (.glb)** so textures are packed inside.

## Moving pictures

- **GIF:** each pixel is fully clear or fully solid. Best for pixel art.
- **Animated WebP or WebM (VP9 with alpha):** soft, half-clear edges work. Best for glow, smoke and rain on glass.
- Keep the longest side at 1024 pixels or less. Larger pictures are shrunk, except videos.
