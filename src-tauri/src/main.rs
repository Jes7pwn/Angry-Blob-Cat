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

mod host;
mod ops;
mod oscrypt;

use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::http::{header, Response, StatusCode};
use tauri::{Manager, RunEvent};

pub struct AppRoot(pub PathBuf);
pub struct LogFile(pub PathBuf);

/// window.assistant.something() in any app window lands here.
#[tauri::command]
async fn abc_invoke(window: tauri::WebviewWindow, channel: String, args: Value) -> Result<Value, String> {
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
fn user_data(app: &tauri::AppHandle) -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .or_else(|_| app.path().config_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    base.join("desktop-assistant")
}

/// The abc:// protocol: files from the app folder (and, under __abs/, a full path on this PC).
fn serve(root: &PathBuf, path: &str) -> Response<Vec<u8>> {
    let decoded = percent_encoding::percent_decode_str(path.trim_start_matches('/')).decode_utf8_lossy().into_owned();
    let file = match decoded.strip_prefix("__abs/") {
        Some(abs) => PathBuf::from(if cfg!(windows) { abs.to_string() } else { format!("/{}", abs.trim_start_matches('/')) }),
        None => {
            if decoded.split('/').any(|p| p == "..") {
                return Response::builder().status(StatusCode::FORBIDDEN).body(Vec::new()).unwrap();
            }
            root.join(&decoded)
        }
    };
    match std::fs::read(&file) {
        Ok(bytes) => {
            let mime = mime_guess::from_path(&file).first_or_octet_stream();
            Response::builder()
                .header(header::CONTENT_TYPE, mime.essence_str())
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(bytes)
                .unwrap()
        }
        Err(_) => Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()).unwrap(),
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
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(serve(&root, &path)));
        })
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
            let data = user_data(&handle);
            let log = data.join("tauri-host.log");
            let _ = std::fs::write(&log, ""); // a fresh log each start
            app.manage(AppRoot(root.clone()));
            app.manage(LogFile(log.clone()));
            let hello = json!({
                "displays": ops::screen_info(&handle),
                "osCryptKey": oscrypt::key(&data),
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
