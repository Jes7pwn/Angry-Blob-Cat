//! 🦀 Angry Blob Cat: the Tauri shell (Stage 1 of the Rust plan).
//!
//! ```text
//!   ┌──────────── Tauri (this program) ────────────┐
//!   │ windows · tray · hotkeys · dialogs · links    │
//!   │ abc:// serves the app's pages from its folder │
//!   └──────▲──────────────────────────────┬────────┘
//!          │ abc_invoke (window.assistant) │ stdin/stdout, JSON lines
//!   ┌──────┴───────┐               ┌──────▼────────────────────────┐
//!   │ the screens  │               │ Node helper: the same main.js │
//!   │ (unchanged)  │               │ as the Electron app           │
//!   └──────────────┘               └───────────────────────────────┘
//! ```
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod chat;
mod host;
mod ops;
mod oscrypt;
mod procs;

use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::http::{header, Response, StatusCode};
use tauri::{Manager, RunEvent};

pub struct AppRoot(pub PathBuf);
pub struct LogFile(pub PathBuf);

/// window.assistant.something() in any app window lands here.
#[tauri::command]
async fn abc_invoke(window: tauri::WebviewWindow, channel: String, args: Value) -> Result<Value, String> {
    // Only the app's own pages get window.assistant. The 3D viewer runs model-written
    // code on its own abc3d:// page, so it must not reach main.js (it can't in Electron either).
    let own_page = window.url().map(|u| u.scheme() == "abc" || u.host_str() == Some("abc.localhost")).unwrap_or(false);
    if !own_page {
        return Err("Not allowed from this page".into());
    }
    let host = host::get(window.app_handle());
    host.invoke(window.label(), &channel, args).await
}

/// Where the app's files are: next to the program when installed, the repo while developing.
fn app_root(app: &tauri::AppHandle) -> PathBuf {
    if let Some(dir) = std::env::var("ABC_APP_ROOT").ok().filter(|d| !d.is_empty()) {
        return PathBuf::from(dir);
    }
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    }
    app.path().resource_dir().map(|d| d.join("app")).unwrap_or_else(|_| PathBuf::from("."))
}

/// Windows hands back resource paths as `\\?\C:\...`. Node.js can't start a script
/// from such a path (it crashed with "EISDIR: lstat 'C:'"), so we use the plain form.
fn plain(path: PathBuf) -> PathBuf {
    dunce::simplified(&path).to_path_buf()
}

fn node_path(app: &tauri::AppHandle) -> PathBuf {
    if let Some(p) = std::env::var("ABC_NODE").ok().filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    if !cfg!(debug_assertions) {
        if let Ok(dir) = app.path().resource_dir() {
            let exe = dir.join("node").join(if cfg!(windows) { "node.exe" } else { "node" });
            if exe.exists() {
                return exe;
            }
        }
    }
    PathBuf::from("node")
}

/// Same folder as the Electron app: %APPDATA%\desktop-assistant (main.js sets it the same way).
pub fn user_data_dir(app: &tauri::AppHandle) -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .or_else(|_| app.path().config_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    base.join("desktop-assistant")
}

/// The abc:// protocol: files from the app folder (and, under __abs/, a file in the
/// userData folder, such as your background picture).
///
/// Only the app's own pages may read it. Other pages (YouTube in the music window,
/// the 3D viewer) can't, so they can't read the app's files or yours.
fn serve(root: &PathBuf, data: &PathBuf, path: &str, origin: Option<&str>) -> Response<Vec<u8>> {
    let deny = || Response::builder().status(StatusCode::FORBIDDEN).body(Vec::new()).unwrap();
    if let Some(o) = origin {
        if !(o == "http://abc.localhost" || o == "abc://localhost") {
            return deny();
        }
    }
    let decoded = percent_encoding::percent_decode_str(path.trim_start_matches('/')).decode_utf8_lossy().into_owned();
    if decoded.split(['/', '\\']).any(|p| p == "..") {
        return deny();
    }
    let file = match decoded.strip_prefix("__abs/") {
        Some(abs) => {
            let f = PathBuf::from(if cfg!(windows) { abs.to_string() } else { format!("/{}", abs.trim_start_matches('/')) });
            let inside = dunce::canonicalize(&f).ok().zip(dunce::canonicalize(data).ok()).map_or(false, |(f, d)| f.starts_with(d));
            if !inside {
                return deny();
            }
            f
        }
        None => root.join(&decoded),
    };
    match std::fs::read(&file) {
        Ok(bytes) => {
            let mime = mime_guess::from_path(&file).first_or_octet_stream();
            Response::builder().header(header::CONTENT_TYPE, mime.essence_str()).body(bytes).unwrap()
        }
        Err(_) => Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()).unwrap(),
    }
}

/// One request for a scheme main.js serves (protocol.handle): hand it to Node, send back its answer.
async fn page_scheme(h: &host::SharedHost, scheme: &str, request: tauri::http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD;
    // Windows: http://abc3d.localhost/app/x → abc3d://app/x (the address main.js expects).
    let uri = request.uri();
    let url = format!("{scheme}://{}{}", uri.path().trim_start_matches('/'), uri.query().map(|q| format!("?{q}")).unwrap_or_default());
    let url = if cfg!(windows) { url } else { uri.to_string() };
    let headers: serde_json::Map<String, serde_json::Value> = request
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), json!(v))))
        .collect();
    let req = json!({ "method": request.method().as_str(), "url": url, "headers": headers, "body": b64.encode(request.body()) });
    match h.protocol(req).await {
        Ok(res) => {
            let mut b = Response::builder().status(res["status"].as_u64().unwrap_or(200) as u16);
            if let Some(map) = res["headers"].as_object() {
                for (k, v) in map {
                    if let Some(v) = v.as_str() {
                        b = b.header(k.as_str(), v);
                    }
                }
            }
            let body = b64.decode(res["body"].as_str().unwrap_or("")).unwrap_or_default();
            b.body(body).unwrap_or_else(|_| Response::builder().status(StatusCode::INTERNAL_SERVER_ERROR).body(Vec::new()).unwrap())
        }
        Err(e) => Response::builder().status(StatusCode::INTERNAL_SERVER_ERROR).body(e.into_bytes()).unwrap(),
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            // Opening the app again just shows the window (main.js: 'second-instance').
            if let Some(h) = app.try_state::<host::SharedHost>() {
                h.event("second-instance", json!({ "argv": argv, "cwd": cwd }));
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("abc", |ctx, request, responder| {
            let root = ctx.app_handle().state::<AppRoot>().0.clone();
            let data = user_data_dir(ctx.app_handle());
            let path = request.uri().path().to_string();
            let origin = request.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()).map(String::from);
            std::thread::spawn(move || responder.respond(serve(&root, &data, &path, origin.as_deref())));
        })
        // abc3d:// (the 3D viewer): main.js serves it with protocol.handle, so ask Node.
        .register_asynchronous_uri_scheme_protocol("abc3d", |ctx, request, responder| {
            let Some(h) = ctx.app_handle().try_state::<host::SharedHost>().map(|h| h.inner().clone()) else {
                return responder.respond(Response::builder().status(StatusCode::SERVICE_UNAVAILABLE).body(Vec::new()).unwrap());
            };
            tauri::async_runtime::spawn(async move {
                responder.respond(page_scheme(&h, "abc3d", request).await);
            });
        })
        .plugin(tauri_plugin_notification::init())
        // Start with Windows: a "Run" entry that opens the cat hidden in the tray.
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        // Updates: latest-tauri.json on the newest GitHub Release, signed with David's key.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ops::Updates::default())
        .manage(ops::OwnLoads::default())
        .manage(ops::Locked::default())
        .manage(procs::Procs::default())
        .manage(chat::Chats::default())
        .invoke_handler(tauri::generate_handler![abc_invoke])
        // Every menu click (tray menu and the cat's click menu) goes to main.js.
        .on_menu_event(|app, ev| {
            if let Some(h) = app.try_state::<host::SharedHost>() {
                h.event("menu", json!({ "id": ev.id().0 }));
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let root = plain(app_root(&handle));
            let data = user_data_dir(&handle);
            let log = data.join("tauri-host.log");
            let _ = std::fs::write(&log, ""); // a fresh log each start
            app.manage(AppRoot(root.clone()));
            app.manage(LogFile(log.clone()));
            let autostart = {
                use tauri_plugin_autostart::ManagerExt;
                handle.autolaunch().is_enabled().unwrap_or(false)
            };
            let hello = json!({
                "displays": ops::screen_info(&handle),
                "osCryptKey": oscrypt::key(&data),
                "autostart": autostart,
                "argv": std::env::args().skip(1).collect::<Vec<_>>()
            });
            let host = tauri::async_runtime::block_on(host::start(&handle, host::Paths { node: plain(node_path(&handle)), app_root: root, log }, hello));
            app.manage(host);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not build the Tauri app");

    app.run(|app, event| match event {
        // Hiding the last window must not quit: the cat lives in the tray.
        RunEvent::ExitRequested { api, code, .. } if code.is_none() => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(h) = app.try_state::<host::SharedHost>() {
                h.event("quit", json!({}));
            }
        }
        _ => {}
    });
}
