//! 📸 Screenshots for screen_look and computer control (Electron's desktopCapturer).
//!
//! ```text
//!   Node: desktopCapturer.getSources({ types })
//!     └─► capture.sources ─► xcap grabs each screen / window
//!           └─► raw RGBA bytes in a temp file ─► Node reads it, makes a picture, deletes it
//! ```
//! A file instead of JSON, because a 4K screen is 33 MB of pixels.

#[cfg(windows)]
use serde_json::json;
use serde_json::Value;

#[cfg(windows)]
pub fn sources(app: &tauri::AppHandle, types: &[String]) -> Result<Value, String> {
    use xcap::{Monitor, Window};
    let dir = std::env::temp_dir();
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let mut out = Vec::new();
    let save = |name: String, img: xcap::image::RgbaImage| -> Result<(String, u32, u32), String> {
        let file = dir.join(name);
        std::fs::write(&file, img.as_raw()).map_err(|e| e.to_string())?;
        Ok((file.to_string_lossy().into_owned(), img.width(), img.height()))
    };

    if types.iter().any(|t| t == "screen") {
        // Our display ids (1, 2, …) follow Tauri's monitor list; match xcap's by position.
        let ours: Vec<(i32, i32)> = app
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| (m.position().x, m.position().y))
            .collect();
        for (i, m) in Monitor::all().map_err(|e| e.to_string())?.into_iter().enumerate() {
            let pos = (m.x().unwrap_or(0), m.y().unwrap_or(0));
            let display_id = ours.iter().position(|p| *p == pos).map(|n| n + 1).unwrap_or(i + 1);
            let Ok(img) = m.capture_image() else { continue };
            let (file, w, h) = save(format!("abc-shot-{stamp}-s{i}.rgba"), img)?;
            out.push(json!({
                "id": format!("screen:{i}:0"),
                "name": m.friendly_name().or_else(|_| m.name()).unwrap_or_else(|_| format!("Screen {}", i + 1)),
                "display_id": display_id,
                "file": file, "width": w, "height": h
            }));
        }
    }

    if types.iter().any(|t| t == "window") {
        for w in Window::all().map_err(|e| e.to_string())? {
            if w.is_minimized().unwrap_or(true) || w.width().unwrap_or(0) < 2 || w.height().unwrap_or(0) < 2 {
                continue;
            }
            let Ok(id) = w.id() else { continue };
            let Ok(img) = w.capture_image() else { continue };
            let (file, wd, ht) = save(format!("abc-shot-{stamp}-w{id}.rgba"), img)?;
            out.push(json!({
                // Electron's form: window:<HWND>:0 (control.js finds a window by its handle).
                "id": format!("window:{id}:0"),
                "name": w.title().unwrap_or_default(),
                "file": file, "width": wd, "height": ht
            }));
        }
    }
    Ok(Value::Array(out))
}

#[cfg(not(windows))]
pub fn sources(_app: &tauri::AppHandle, _types: &[String]) -> Result<Value, String> {
    Err("screenshots are only in the Windows build".into())
}
