//! 🪟 What the Node helper can ask the Tauri shell to do.
//!
//! Each Electron call main.js makes that needs the real desktop (a window, the
//! tray, a dialog, a link) arrives here as one `op` with JSON `args`:
//!
//! ```text
//!   win.create  win.load  win.show  win.hide  win.bounds  win.emit …
//!   tray.create tray.menu tray.tooltip   shortcut.register
//!   dialog.message dialog.open dialog.save   shell.openUrl shell.openPath
//!   clipboard.readText clipboard.writeText   screen.cursor   app.exit
//! ```

use crate::host::{self, SharedHost};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

type R = Result<Value, String>;
const TRAY_ID: &str = "abc-tray";

fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}
fn f(v: &Value, k: &str) -> Option<f64> {
    v[k].as_f64()
}
fn b(v: &Value, k: &str) -> bool {
    v[k].as_bool().unwrap_or(false)
}
fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn window(app: &AppHandle, args: &Value) -> Result<WebviewWindow, String> {
    let label = s(args, "label");
    app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))
}

/// A page inside the app folder (served by the `abc` protocol) or a web address.
pub fn page_url(url: &Value) -> Result<tauri::Url, String> {
    if let Some(ext) = url["external"].as_str() {
        return page_scheme_url(ext).parse().map_err(err);
    }
    let path = url["protocol"].as_str().unwrap_or("");
    let encoded: String = path
        .split('/')
        .map(|p| percent_encoding::utf8_percent_encode(p, percent_encoding::NON_ALPHANUMERIC).to_string())
        .collect::<Vec<_>>()
        .join("/");
    // WebView2 (Windows) reaches custom protocols as http://<name>.localhost/
    let base = if cfg!(windows) { "http://abc.localhost/" } else { "abc://localhost/" };
    let mut text = format!("{base}{encoded}");
    if let Some(q) = url["query"].as_object() {
        let pairs: Vec<String> = q
            .iter()
            .map(|(k, v)| format!("{}={}", k, percent_encoding::utf8_percent_encode(v.as_str().unwrap_or(""), percent_encoding::NON_ALPHANUMERIC)))
            .collect();
        text.push('?');
        text.push_str(&pairs.join("&"));
    }
    if let Some(h) = url["hash"].as_str() {
        text.push('#');
        text.push_str(h);
    }
    text.parse().map_err(err)
}

/// Schemes main.js serves itself with protocol.handle (registered in main.rs).
pub const PAGE_SCHEMES: &[&str] = &["abc3d"];

/// WebView2 (Windows) only loads custom schemes as http://<scheme>.localhost/…,
/// so abc3d://app/x becomes http://abc3d.localhost/app/x there (and back in main.rs).
pub fn page_scheme_url(url: &str) -> String {
    if cfg!(windows) {
        for sch in PAGE_SCHEMES {
            if let Some(rest) = url.strip_prefix(&format!("{sch}://")) {
                return format!("http://{sch}.localhost/{rest}");
            }
        }
    }
    url.to_string()
}

/// Rewrite every abc3d:// inside code run in a page (the 3D viewer gets file addresses that way).
fn page_scheme_code(code: &str) -> String {
    let mut out = code.to_string();
    if cfg!(windows) {
        for sch in PAGE_SCHEMES {
            out = out.replace(&format!("{sch}://"), &format!("http://{sch}.localhost/"));
        }
    }
    out
}

/// The update found by update.check, and its installer once downloaded.
#[derive(Default)]
pub struct Updates(pub std::sync::Mutex<(Option<tauri_plugin_updater::Update>, Option<Vec<u8>>)>);

/// Pages that navigate on their own (music window): the loads we started ourselves are not "will-navigate".
#[derive(Default)]
pub struct OwnLoads(pub std::sync::Mutex<std::collections::HashSet<String>>);

/// Windows showing an abc3d:// page (3D viewer): they may never leave it.
/// Electron's will-navigate stopped that before it happened, so we stop it here too.
#[derive(Default)]
pub struct Locked(pub std::sync::Mutex<std::collections::HashSet<String>>);

/// True when a page address belongs to the app itself.
pub fn is_app_url(url: &tauri::Url) -> bool {
    url.scheme() == "abc" || url.host_str() == Some("abc.localhost") || url.scheme() == "about" || url.scheme() == "data"
}

/// The bridge script (webview-bridge.js + preload.js) for windows that had a preload.
fn bridge_script(app: &AppHandle) -> String {
    let root: &PathBuf = &app.state::<crate::AppRoot>().0;
    let bridge = std::fs::read_to_string(root.join("src/host/webview-bridge.js")).unwrap_or_default();
    let preload = std::fs::read_to_string(root.join("src/preload.js")).unwrap_or_default();
    format!("{bridge}\n;(function (require) {{\n{preload}\n}})(window.__abcBridge.require);\n")
}

fn logical_bounds(w: &WebviewWindow) -> Value {
    let scale = w.scale_factor().unwrap_or(1.0);
    let pos = w.outer_position().map(|p| p.to_logical::<f64>(scale)).unwrap_or(LogicalPosition::new(0.0, 0.0));
    let size = w.inner_size().map(|p| p.to_logical::<f64>(scale)).unwrap_or(LogicalSize::new(0.0, 0.0));
    json!({ "x": pos.x.round(), "y": pos.y.round(), "width": size.width.round(), "height": size.height.round() })
}

fn parse_color(text: &str) -> Option<tauri::window::Color> {
    let hex = text.trim().strip_prefix('#')?;
    let n = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok();
    match hex.len() {
        6 => Some(tauri::window::Color(n(0)?, n(2)?, n(4)?, 255)),
        8 => Some(tauri::window::Color(n(2)?, n(4)?, n(6)?, n(0)?)), // Electron's #AARRGGBB
        _ => None,
    }
}

fn create_window(app: &AppHandle, h: &SharedHost, args: &Value) -> R {
    let label = s(args, "label");
    let blank: tauri::Url = if cfg!(windows) { "http://abc.localhost/src/host/blank.html" } else { "abc://localhost/src/host/blank.html" }
        .parse()
        .unwrap();
    let mut wb = WebviewWindowBuilder::new(app, &label, WebviewUrl::CustomProtocol(blank))
        .title(s(args, "title"))
        .inner_size(f(args, "width").unwrap_or(800.0), f(args, "height").unwrap_or(600.0))
        .position(f(args, "x").unwrap_or(100.0), f(args, "y").unwrap_or(100.0))
        .decorations(b(args, "decorations"))
        .transparent(b(args, "transparent"))
        .resizable(b(args, "resizable"))
        .always_on_top(b(args, "alwaysOnTop"))
        .skip_taskbar(b(args, "skipTaskbar"))
        .focused(b(args, "focusable"))
        .shadow(b(args, "shadow"))
        .visible(false);
    if let (Some(w), Some(hh)) = (f(args, "minWidth"), f(args, "minHeight")) {
        wb = wb.min_inner_size(w, hh);
    }
    if let Some(c) = args["backgroundColor"].as_str().and_then(parse_color) {
        wb = wb.background_color(c);
    }
    if let Some(icon) = args["icon"].as_str() {
        if let Ok(img) = tauri::image::Image::from_path(icon) {
            wb = wb.icon(img).map_err(err)?;
        }
    }
    let bridge = b(args, "bridge");
    if bridge {
        wb = wb.initialization_script(bridge_script(app));
    } else {
        // Web windows (music, 3D viewer) get normal browser drops, not file paths.
        wb = wb.disable_drag_drop_handler();
    }
    // session.fromPartition('persist:x') → its own saved browser profile.
    if let Some(p) = args["partition"].as_str().filter(|p| !p.is_empty()) {
        let name: String = p.trim_start_matches("persist:").chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
        // Not Electron's Partitions\<name>: that folder is a Chromium profile the normal app is using.
        let dir = crate::user_data_dir(app).join("Partitions").join(format!("tauri-{name}"));
        wb = wb.data_directory(dir);
        let mut extra = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
        if b(args, "autoplay") {
            extra.push_str(" --autoplay-policy=no-user-gesture-required");
        }
        wb = wb.additional_browser_args(&extra);
    }
    if let Some(ua) = args["userAgent"].as_str().filter(|u| !u.is_empty()) {
        wb = wb.user_agent(ua);
    }
    // App windows: links to the web open in your browser; main.js decides (openLinksOutside).
    // Web windows: the page may go anywhere; main.js hears of it and can send it back.
    let h_nav = h.clone();
    let l_nav = label.clone();
    let app_nav = app.clone();
    wb = wb.on_navigation(move |url| {
        let ours = app_nav.state::<OwnLoads>().0.lock().unwrap().remove(&l_nav);
        if is_app_url(url) || PAGE_SCHEMES.iter().any(|sch| url.scheme() == *sch || url.host_str() == Some(&format!("{sch}.localhost"))) {
            return true;
        }
        let locked = app_nav.state::<Locked>().0.lock().unwrap().contains(&l_nav);
        if bridge || (locked && !ours) {
            h_nav.window_event(&l_nav, "navigate", json!({ "url": url.as_str() }));
            return false;
        }
        if !ours {
            h_nav.window_event(&l_nav, "navigate", json!({ "url": url.as_str(), "navigated": true }));
        }
        true
    });
    // window.open / target=_blank: never a new app window; main.js decides (usually your browser).
    let h_new = h.clone();
    let l_new = label.clone();
    wb = wb.on_new_window(move |url, _features| {
        h_new.window_event(&l_new, "navigate", json!({ "url": url.as_str(), "newWindow": true }));
        tauri::webview::NewWindowResponse::Deny
    });
    let h_load = h.clone();
    let l_load = label.clone();
    wb = wb.on_page_load(move |w, payload| {
        if matches!(payload.event(), PageLoadEvent::Finished) && payload.url().path() != "/src/host/blank.html" {
            let _ = w.eval(format!("window.__ABC_LABEL__ = {};", json!(l_load)));
            h_load.window_event(&l_load, "loaded", json!({ "url": payload.url().as_str() }));
        }
    });
    let w = wb.build().map_err(err)?;

    let h_ev = h.clone();
    let l_ev = label.clone();
    let w_ev = w.clone();
    w.on_window_event(move |event| {
        use tauri::WindowEvent::*;
        match event {
            CloseRequested { api, .. } => {
                // main.js decides: hide to the tray, or really close.
                api.prevent_close();
                h_ev.window_event(&l_ev, "close-requested", json!({}));
            }
            DragDrop(dd) => drop_into_page(&w_ev, dd),
            Focused(true) => h_ev.window_event(&l_ev, "focus", json!({})),
            Focused(false) => h_ev.window_event(&l_ev, "blur", json!({})),
            Moved(_) => h_ev.window_event(&l_ev, "moved", json!({ "bounds": logical_bounds(&w_ev) })),
            Resized(_) => {
                if w_ev.is_minimized().unwrap_or(false) {
                    h_ev.window_event(&l_ev, "minimize", json!({}));
                } else {
                    h_ev.window_event(&l_ev, "resized", json!({ "bounds": logical_bounds(&w_ev) }));
                }
            }
            _ => {}
        }
    });
    Ok(json!(true))
}

/// Files dragged onto an app window: Tauri catches the drop (that's how we get the
/// real paths), so we hand the page the same drag events Electron would, with
/// `file.path` set (webview-bridge.js: webUtils.getPathForFile reads it).
fn drop_into_page(w: &WebviewWindow, ev: &tauri::DragDropEvent) {
    use tauri::DragDropEvent::*;
    let (kind, paths, pos) = match ev {
        Enter { paths, position } => ("dragenter", paths.clone(), Some(*position)),
        Over { position } => ("dragover", Vec::new(), Some(*position)),
        Drop { paths, position } => ("drop", paths.clone(), Some(*position)),
        Leave => ("dragleave", Vec::new(), None),
        _ => return,
    };
    let files: Vec<Value> = paths
        .iter()
        .map(|p| json!({ "path": p.to_string_lossy(), "name": p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() }))
        .collect();
    let (x, y) = pos.map(|p| (p.x, p.y)).unwrap_or((-1.0, -1.0));
    let _ = w.eval(format!("window.__abcDrop && window.__abcDrop({}, {}, {}, {});", json!(kind), Value::Array(files), x, y));
}

/// Run code in a page and get its value back, like Electron's executeJavaScript.
/// A promise is waited for: it parks its answer in window.__abcEval, which we read back.
async fn eval_value(w: &WebviewWindow, code: &str) -> R {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let body = code.trim().trim_end_matches(';').trim();
    let start = format!(
        "(() => {{ try {{ const v = ({body}\n); \
         if (v && typeof v.then === 'function') {{ const s = (window.__abcEval = window.__abcEval || {{}}); s[{id}] = {{ wait: 1 }}; \
         v.then((x) => {{ s[{id}] = {{ ok: true, v: x === undefined ? null : x }}; }}, (e) => {{ s[{id}] = {{ ok: false, e: String((e && e.message) || e) }}; }}); return {{ wait: 1 }}; }} \
         return {{ ok: true, v: v === undefined ? null : v }}; }} catch (e) {{ return {{ ok: false, e: String((e && e.message) || e) }}; }} }})()"
    );
    let mut answer = eval_once(w, start).await?;
    let check = format!("(() => {{ const s = window.__abcEval || {{}}; const r = s[{id}]; if (!r) return {{ ok: false, e: 'the page changed before it answered' }}; if (r.wait) return r; delete s[{id}]; return r; }})()");
    let until = std::time::Instant::now() + std::time::Duration::from_secs(120);
    while answer.get("wait").is_some() {
        if std::time::Instant::now() > until {
            return Err("the page took too long to answer".into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(40)).await;
        answer = eval_once(w, check.clone()).await?;
    }
    if answer["ok"].as_bool() == Some(true) {
        Ok(answer["v"].clone())
    } else {
        Err(answer["e"].as_str().unwrap_or("the page's code failed").to_string())
    }
}

async fn eval_once(w: &WebviewWindow, js: String) -> R {
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx = std::sync::Mutex::new(Some(tx));
    w.eval_with_callback(js, move |text| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(text);
        }
    })
    .map_err(err)?;
    let text = tokio::time::timeout(std::time::Duration::from_secs(30), rx)
        .await
        .map_err(|_| "the page did not answer".to_string())?
        .map_err(|_| "the window closed".to_string())?;
    // WebView2 gives "null" for a page that threw before our try (e.g. a syntax error).
    Ok(serde_json::from_str::<Value>(&text).unwrap_or(Value::Null)).map(|v| if v.is_null() { json!({ "ok": false, "e": "the code could not run" }) } else { v })
}

fn displays(app: &AppHandle) -> Value {
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    let list: Vec<Value> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let scale = m.scale_factor();
            let pos = m.position().to_logical::<f64>(scale);
            let size = m.size().to_logical::<f64>(scale);
            let wa = m.work_area();
            let wpos = wa.position.to_logical::<f64>(scale);
            let wsize = wa.size.to_logical::<f64>(scale);
            json!({
                "id": i + 1,
                "primary": primary == Some(*m.position()),
                "scaleFactor": scale,
                "bounds": { "x": pos.x, "y": pos.y, "width": size.width, "height": size.height },
                "workArea": { "x": wpos.x, "y": wpos.y, "width": wsize.width, "height": wsize.height },
                "size": { "width": size.width, "height": size.height },
                "workAreaSize": { "width": wsize.width, "height": wsize.height }
            })
        })
        .collect();
    json!(list)
}

pub fn screen_info(app: &AppHandle) -> Value {
    displays(app)
}

fn build_items(app: &AppHandle, items: &Value) -> Result<Vec<Box<dyn IsMenuItem<Wry>>>, String> {
    let mut out: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    for it in items.as_array().cloned().unwrap_or_default() {
        if it["visible"].as_bool() == Some(false) {
            continue;
        }
        let id = s(&it, "id");
        let label = s(&it, "label");
        let enabled = it["enabled"].as_bool().unwrap_or(true);
        match it["type"].as_str().unwrap_or("normal") {
            "separator" => out.push(Box::new(PredefinedMenuItem::separator(app).map_err(err)?)),
            "checkbox" | "radio" => out.push(Box::new(CheckMenuItem::with_id(app, &id, &label, enabled, b(&it, "checked"), None::<&str>).map_err(err)?)),
            "submenu" => {
                let kids = build_items(app, &it["submenu"])?;
                let refs: Vec<&dyn IsMenuItem<Wry>> = kids.iter().map(|k| k.as_ref()).collect();
                out.push(Box::new(Submenu::with_id_and_items(app, &id, &label, enabled, &refs).map_err(err)?));
            }
            _ => out.push(Box::new(MenuItem::with_id(app, &id, &label, enabled, None::<&str>).map_err(err)?)),
        }
    }
    Ok(out)
}

fn build_menu(app: &AppHandle, items: &Value) -> Result<Menu<Wry>, String> {
    let kids = build_items(app, items)?;
    let refs: Vec<&dyn IsMenuItem<Wry>> = kids.iter().map(|k| k.as_ref()).collect();
    Menu::with_items(app, &refs).map_err(err)
}

pub async fn handle(app: &AppHandle, h: &SharedHost, op: &str, args: Value) -> R {
    match op {
        // ---------- windows ----------
        "win.create" => {
            let (app2, h2, a2) = (app.clone(), h.clone(), args.clone());
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.run_on_main_thread(move || {
                let _ = tx.send(create_window(&app2, &h2, &a2));
            })
            .map_err(err)?;
            rx.await.map_err(err)?
        }
        "win.load" => {
            let w = window(app, &args)?;
            app.state::<OwnLoads>().0.lock().unwrap().insert(s(&args, "label"));
            let ext = args["url"]["external"].as_str().unwrap_or("");
            if PAGE_SCHEMES.iter().any(|sch| ext.starts_with(&format!("{sch}://"))) {
                app.state::<Locked>().0.lock().unwrap().insert(s(&args, "label"));
            }
            w.navigate(page_url(&args["url"])?).map_err(err)?;
            Ok(json!(true))
        }
        "win.emit" => {
            // webContents.send → every ipcRenderer.on listener in that window.
            let w = window(app, &args)?;
            let code = format!("window.__abcEmit && window.__abcEmit({}, {});", json!(s(&args, "channel")), args["args"]);
            w.eval(code).map_err(err)?;
            Ok(Value::Null)
        }
        "win.eval" => {
            // Electron's executeJavaScript: run code in the page, answer with its value.
            let w = window(app, &args)?;
            eval_value(&w, &page_scheme_code(&s(&args, "code"))).await
        }
        "win.show" => {
            let w = window(app, &args)?;
            w.show().map_err(err)?;
            if b(&args, "focus") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            Ok(Value::Null)
        }
        "win.hide" => window(app, &args)?.hide().map(|_| Value::Null).map_err(err),
        "win.focus" => window(app, &args)?.set_focus().map(|_| Value::Null).map_err(err),
        "win.destroy" => window(app, &args)?.destroy().map(|_| Value::Null).map_err(err),
        "win.minimize" => window(app, &args)?.minimize().map(|_| Value::Null).map_err(err),
        "win.restore" => window(app, &args)?.unminimize().map(|_| Value::Null).map_err(err),
        "win.maximize" => window(app, &args)?.maximize().map(|_| Value::Null).map_err(err),
        "win.unmaximize" => window(app, &args)?.unmaximize().map(|_| Value::Null).map_err(err),
        "win.center" => window(app, &args)?.center().map(|_| Value::Null).map_err(err),
        "win.devtools" => {
            #[cfg(debug_assertions)]
            window(app, &args)?.open_devtools();
            Ok(Value::Null)
        }
        "win.bounds" => {
            let w = window(app, &args)?;
            if let (Some(x), Some(y)) = (f(&args, "x"), f(&args, "y")) {
                w.set_position(Position::Logical(LogicalPosition::new(x, y))).map_err(err)?;
            }
            if let (Some(wd), Some(ht)) = (f(&args, "width"), f(&args, "height")) {
                w.set_size(Size::Logical(LogicalSize::new(wd, ht))).map_err(err)?;
            }
            Ok(Value::Null)
        }
        "win.alwaysOnTop" => window(app, &args)?.set_always_on_top(b(&args, "on")).map(|_| Value::Null).map_err(err),
        "win.skipTaskbar" => window(app, &args)?.set_skip_taskbar(b(&args, "on")).map(|_| Value::Null).map_err(err),
        "win.title" => window(app, &args)?.set_title(&s(&args, "title")).map(|_| Value::Null).map_err(err),
        "win.ignoreMouse" => window(app, &args)?.set_ignore_cursor_events(b(&args, "on")).map(|_| Value::Null).map_err(err),
        "win.resizable" => window(app, &args)?.set_resizable(b(&args, "on")).map(|_| Value::Null).map_err(err),
        "win.background" => {
            let w = window(app, &args)?;
            w.set_background_color(parse_color(&s(&args, "color"))).map_err(err)?;
            Ok(Value::Null)
        }
        "win.progress" => {
            use tauri::window::{ProgressBarState, ProgressBarStatus};
            let w = window(app, &args)?;
            let frac = f(&args, "fraction").unwrap_or(-1.0);
            let state = if frac < 0.0 {
                ProgressBarState { status: Some(ProgressBarStatus::None), progress: None }
            } else {
                ProgressBarState { status: Some(ProgressBarStatus::Normal), progress: Some((frac.min(1.0) * 100.0) as u64) }
            };
            w.set_progress_bar(state).map_err(err)?;
            Ok(Value::Null)
        }
        // Opacity and Windows 11 glass come in Stage 1, part 2.
        "win.opacity" => {
            // Only used to get the cat's windows out of a screenshot: 0 = gone, 1 = back (no focus grab).
            let w = window(app, &args)?;
            if f(&args, "opacity").unwrap_or(1.0) < 0.05 {
                w.hide().map_err(err)?;
            } else {
                w.show().map_err(err)?;
            }
            Ok(Value::Null)
        }
        "win.material" => {
            // 🎨 Windows 11 glass behind the window: mica / acrylic / none.
            use tauri::window::{Effect, EffectsBuilder};
            let w = window(app, &args)?;
            let effect = match s(&args, "material").as_str() {
                "mica" => Some(Effect::Mica),
                "acrylic" => Some(Effect::Acrylic),
                "tabbed" => Some(Effect::Tabbed),
                _ => None,
            };
            match effect {
                Some(e) => w.set_effects(EffectsBuilder::new().effect(e).build()).map_err(err)?,
                None => w.set_effects(None).map_err(err)?,
            }
            Ok(Value::Null)
        }

        // ---------- screenshots and notifications ----------
        "capture.sources" => {
            let types: Vec<String> = args["types"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
            let app2 = app.clone();
            tokio::task::spawn_blocking(move || crate::capture::sources(&app2, &types)).await.map_err(err)?
        }
        "notify" => {
            use tauri_plugin_notification::NotificationExt;
            app.notification().builder().title(s(&args, "title")).body(s(&args, "body")).show().map_err(err)?;
            Ok(Value::Null)
        }

        // ---------- screen ----------
        "screen.cursor" => {
            let p = app.cursor_position().map_err(err)?;
            let scale = app.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0);
            Ok(json!({ "x": (p.x / scale).round(), "y": (p.y / scale).round() }))
        }

        // ---------- tray ----------
        "tray.create" => {
            let (app2, h2, icon) = (app.clone(), h.clone(), s(&args, "icon"));
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.run_on_main_thread(move || {
                let mut tb = TrayIconBuilder::with_id(TRAY_ID).show_menu_on_left_click(false);
                if let Ok(img) = tauri::image::Image::from_path(&icon) {
                    tb = tb.icon(img);
                } else if let Some(img) = app2.default_window_icon() {
                    tb = tb.icon(img.clone());
                }
                let h_tray = h2.clone();
                let res = tb
                    .on_tray_icon_event(move |_tray, ev| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                            h_tray.event("tray", json!({ "name": "click" }));
                        } else if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = ev {
                            h_tray.event("tray", json!({ "name": "double-click" }));
                        }
                    })
                    .build(&app2);
                let _ = tx.send(res.map(|_| json!(true)).map_err(err));
            })
            .map_err(err)?;
            rx.await.map_err(err)?
        }
        "tray.menu" => {
            let (app2, items) = (app.clone(), args["items"].clone());
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.run_on_main_thread(move || {
                let res = (|| {
                    let menu = build_menu(&app2, &items)?;
                    let tray = app2.tray_by_id(TRAY_ID).ok_or("no tray")?;
                    tray.set_menu(Some(menu)).map_err(err)
                })();
                let _ = tx.send(res.map(|_| Value::Null));
            })
            .map_err(err)?;
            rx.await.map_err(err)?
        }
        "tray.tooltip" => {
            if let Some(t) = app.tray_by_id(TRAY_ID) {
                t.set_tooltip(Some(s(&args, "text"))).map_err(err)?;
            }
            Ok(Value::Null)
        }
        "tray.icon" => {
            if let (Some(t), Ok(img)) = (app.tray_by_id(TRAY_ID), tauri::image::Image::from_path(s(&args, "icon"))) {
                t.set_icon(Some(img)).map_err(err)?;
            }
            Ok(Value::Null)
        }
        "tray.destroy" => {
            app.remove_tray_by_id(TRAY_ID);
            Ok(Value::Null)
        }
        "menu.popup" => {
            // A menu at the mouse (the cat's click menu). Answers when it closes;
            // the click itself arrives as a "menu" event (main.rs: on_menu_event).
            let w = window(app, &args)?;
            let (app2, items) = (app.clone(), args["items"].clone());
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.run_on_main_thread(move || {
                let res = build_menu(&app2, &items).and_then(|menu| w.popup_menu(&menu).map_err(err));
                let _ = tx.send(res.map(|_| Value::Null));
            })
            .map_err(err)?;
            rx.await.map_err(err)?
        }

        // ---------- hotkeys ----------
        "shortcut.register" => {
            let accel = s(&args, "accelerator");
            let h2 = h.clone();
            let name = accel.clone();
            app.global_shortcut()
                .on_shortcut(accel.as_str(), move |_app, _sc, ev| {
                    if ev.state == ShortcutState::Pressed {
                        h2.event("shortcut", json!({ "accelerator": name }));
                    }
                })
                .map_err(err)?;
            Ok(json!(true))
        }
        "shortcut.unregister" => {
            let _ = app.global_shortcut().unregister(s(&args, "accelerator").as_str());
            Ok(Value::Null)
        }
        "shortcut.unregisterAll" => {
            let _ = app.global_shortcut().unregister_all();
            Ok(Value::Null)
        }

        // ---------- dialogs ----------
        "dialog.message" => {
            let buttons: Vec<String> = args["buttons"].as_array().cloned().unwrap_or_default().iter().filter_map(|v| v.as_str().map(String::from)).collect();
            let kind = match args["type"].as_str() {
                Some("error") => MessageDialogKind::Error,
                Some("warning") => MessageDialogKind::Warning,
                _ => MessageDialogKind::Info,
            };
            let mut d = app.dialog().message(s(&args, "message")).title(s(&args, "title")).kind(kind);
            d = match buttons.len() {
                0 | 1 => d.buttons(MessageDialogButtons::OkCustom(buttons.first().cloned().unwrap_or_else(|| "OK".into()))),
                2 => d.buttons(MessageDialogButtons::OkCancelCustom(buttons[0].clone(), buttons[1].clone())),
                _ => d.buttons(MessageDialogButtons::YesNoCancelCustom(buttons[0].clone(), buttons[1].clone(), buttons[2].clone())),
            };
            let result = tokio::task::spawn_blocking(move || d.blocking_show_with_result()).await.map_err(err)?;
            let picked = match result {
                MessageDialogResult::Custom(text) => buttons.iter().position(|bt| *bt == text).unwrap_or(0),
                MessageDialogResult::Ok | MessageDialogResult::Yes => 0,
                MessageDialogResult::No => 1,
                MessageDialogResult::Cancel => buttons.len().saturating_sub(1),
            };
            Ok(json!({ "response": picked }))
        }
        "dialog.open" => {
            let mut d = app.dialog().file();
            if !s(&args, "title").is_empty() {
                d = d.set_title(s(&args, "title"));
            }
            if !s(&args, "defaultPath").is_empty() {
                d = d.set_directory(s(&args, "defaultPath"));
            }
            for flt in args["filters"].as_array().cloned().unwrap_or_default() {
                let exts: Vec<String> = flt["extensions"].as_array().cloned().unwrap_or_default().iter().filter_map(|e| e.as_str().map(String::from)).collect();
                let refs: Vec<&str> = exts.iter().map(|e| e.as_str()).collect();
                d = d.add_filter(s(&flt, "name"), &refs);
            }
            let (dir, many) = (b(&args, "directory"), b(&args, "multiple"));
            let picked: Vec<String> = tokio::task::spawn_blocking(move || {
                let list = if dir {
                    if many { d.blocking_pick_folders().unwrap_or_default() } else { d.blocking_pick_folder().into_iter().collect() }
                } else if many {
                    d.blocking_pick_files().unwrap_or_default()
                } else {
                    d.blocking_pick_file().into_iter().collect()
                };
                list.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect()
            })
            .await
            .map_err(err)?;
            Ok(json!(picked))
        }
        "dialog.save" => {
            let mut d = app.dialog().file();
            if !s(&args, "title").is_empty() {
                d = d.set_title(s(&args, "title"));
            }
            let def = PathBuf::from(s(&args, "defaultPath"));
            if let Some(name) = def.file_name() {
                d = d.set_file_name(name.to_string_lossy());
            }
            if let Some(dir) = def.parent().filter(|p| !p.as_os_str().is_empty()) {
                d = d.set_directory(dir);
            }
            let picked = tokio::task::spawn_blocking(move || d.blocking_save_file()).await.map_err(err)?;
            Ok(picked.and_then(|p| p.into_path().ok()).map(|p| json!(p.to_string_lossy())).unwrap_or(Value::Null))
        }

        // ---------- links, files, clipboard ----------
        "shell.openUrl" => app.opener().open_url(s(&args, "url"), None::<&str>).map(|_| Value::Null).map_err(err),
        "shell.openPath" => app.opener().open_path(s(&args, "path"), None::<&str>).map(|_| Value::Null).map_err(err),
        "shell.reveal" => app.opener().reveal_item_in_dir(s(&args, "path")).map(|_| Value::Null).map_err(err),
        "clipboard.writeText" => app.clipboard().write_text(s(&args, "text")).map(|_| Value::Null).map_err(err),
        "clipboard.readText" => Ok(json!(app.clipboard().read_text().unwrap_or_default())),

        // ---------- the app ----------
        "app.exit" => {
            app.exit(args["code"].as_i64().unwrap_or(0) as i32);
            Ok(Value::Null)
        }
        "app.relaunch" => {
            app.restart();
        }
        "app.autostart" => {
            use tauri_plugin_autostart::ManagerExt;
            let auto = app.autolaunch();
            if b(&args, "on") { auto.enable().map_err(err)? } else { auto.disable().map_err(err)? }
            Ok(json!(auto.is_enabled().unwrap_or(false)))
        }

        // ---------- 💬 answers from llama.cpp (Stage 3, see chat.rs) ----------
        "chat.llama" => {
            let chats = app.state::<crate::chat::Chats>();
            crate::chat::llama(&chats, h, args).await
        }
        "chat.run" => {
            let chats = app.state::<crate::chat::Chats>();
            crate::chat::run(&chats, h, args).await
        }
        "chat.cancel" => crate::chat::cancel(&app.state::<crate::chat::Chats>(), &args),

        // ---------- 🦙 llama-servers (Stage 2: Rust owns them, see procs.rs) ----------
        "proc.spawn" => crate::procs::spawn(&app.state::<crate::procs::Procs>(), h, &args),
        "proc.kill" => crate::procs::kill(&app.state::<crate::procs::Procs>(), &args),

        // ---------- updates (electron-updater's job in the normal app) ----------
        "update.check" => {
            use tauri_plugin_updater::UpdaterExt;
            let found = app.updater().map_err(err)?.check().await.map_err(err)?;
            let info = found.as_ref().map(|u| json!({ "version": u.version, "releaseNotes": u.body, "releaseDate": u.date.map(|d| d.to_string()) }));
            *app.state::<Updates>().0.lock().unwrap() = (found, None);
            Ok(info.unwrap_or(Value::Null))
        }
        "update.download" => {
            let update = app.state::<Updates>().0.lock().unwrap().0.clone().ok_or("no update was found")?;
            let h2 = h.clone();
            let mut done = 0usize;
            let mut last = 0u64;
            let bytes = update
                .download(
                    move |chunk, total| {
                        done += chunk;
                        let pct = total.map(|t| (done as u64 * 100) / t.max(1)).unwrap_or(0);
                        if pct != last {
                            last = pct;
                            h2.event("update-progress", json!({ "percent": pct, "transferred": done, "total": total }));
                        }
                    },
                    || {},
                )
                .await
                .map_err(err)?;
            let version = update.version.clone();
            app.state::<Updates>().0.lock().unwrap().1 = Some(bytes);
            Ok(json!({ "version": version }))
        }
        "update.install" => {
            // Runs the signed installer (it closes this app and opens the new one).
            let (update, bytes) = {
                let st = app.state::<Updates>();
                let g = st.0.lock().unwrap();
                (g.0.clone(), g.1.clone())
            };
            match (update, bytes) {
                (Some(u), Some(b)) => u.install(b).map(|_| Value::Null).map_err(err),
                _ => Err("no update is downloaded".into()),
            }
        }
        _ => {
            let _ = app.emit("abc-unknown-op", op);
            host::log_line(&app.state::<crate::LogFile>().0, &format!("[tauri] unknown op {op}"));
            Err(format!("'{op}' is not in the Tauri preview yet"))
        }
    }
}
