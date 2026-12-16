//! 🦀 The hidden Node.js helper (src/host/node-host.js).
//!
//! ```text
//!   Rust (this file) ──stdin──►  Node: hello, invoke, ask, reply, event
//!   Rust (this file) ◄─stdout──  Node: call, reply, ready
//!   Node's console.log ──stderr──► tauri-host.log in the userData folder
//! ```
//! One JSON message per line. Each `invoke` and `call` carries an id, so
//! answers can come back in any order.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::sync::atomic::AtomicBool;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{mpsc, oneshot};

pub struct Host {
    tx: mpsc::UnboundedSender<String>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    next: AtomicU64,
}

pub type SharedHost = Arc<Host>;

impl Host {
    /// Send one message to Node.
    pub fn send(&self, msg: Value) {
        let _ = self.tx.send(format!("{msg}\n"));
    }

    /// A window called window.assistant.something: ask main.js and wait for the answer.
    pub async fn invoke(&self, label: &str, channel: &str, args: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.send(json!({ "t": "invoke", "id": id, "label": label, "channel": channel, "args": args }));
        rx.await.unwrap_or_else(|_| Err("The Node helper stopped".into()))
    }

    /// A request for a page of a scheme main.js serves itself (protocol.handle, e.g. abc3d://).
    pub async fn protocol(&self, req: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.send(json!({ "t": "protocol", "id": id, "req": req }));
        rx.await.unwrap_or_else(|_| Err("The Node helper stopped".into()))
    }

    /// Ask the app's own code for something during an answer (Stage 3: which tools, run a tool…).
    /// Node answers with a `reply`, like an invoke.
    pub async fn ask(&self, kind: &str, data: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.send(json!({ "t": "ask", "id": id, "kind": kind, "data": data }));
        rx.await.unwrap_or_else(|_| Err("The Node helper stopped".into()))
    }

    /// Tell Node something happened (a window moved, a tray item was clicked…).
    pub fn event(&self, name: &str, data: Value) {
        self.send(json!({ "t": "event", "name": name, "data": data }));
    }

    pub fn window_event(&self, label: &str, name: &str, mut data: Value) {
        if let Value::Object(map) = &mut data {
            map.insert("label".into(), json!(label));
            map.insert("name".into(), json!(name));
        }
        self.event("window", data);
    }
}

pub struct Paths {
    pub node: PathBuf,
    pub app_root: PathBuf,
    pub log: PathBuf,
}

/// Start Node with node-host.js. Calls from Node are handed to `on_call`.
pub async fn start(app: &AppHandle, paths: Paths, hello: Value) -> SharedHost {
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let host = Arc::new(Host { tx, pending: Mutex::new(HashMap::new()), next: AtomicU64::new(1) });

    let script = paths.app_root.join("src").join("host").join("node-host.js");
    let mut cmd = Command::new(&paths.node);
    cmd.arg(&script)
        .current_dir(&paths.app_root)
        .env("ABC_PACKAGED", if cfg!(debug_assertions) { "0" } else { "1" })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // No black console window for the helper.
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            log_line(&paths.log, &format!("[tauri] could not start Node ({}): {e}", paths.node.display()));
            eprintln!("could not start Node ({}): {e}", paths.node.display());
            std::process::exit(1);
        }
    };
    let mut stdin: ChildStdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    // Writer: everything queued with send() goes to Node's stdin, in order.
    tauri::async_runtime::spawn(async move {
        while let Some(line) = rx.recv().await {
            if stdin.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            let _ = stdin.flush().await;
        }
    });

    // Node's console output → the log file (and our stderr while developing).
    let log = paths.log.clone();
    let tail: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new())); // the last lines, for the error box
    let tail2 = tail.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            eprintln!("{line}");
            log_line(&log, &line);
            let mut t = tail2.lock().unwrap();
            // Keep the first "Error" line (the reason), then the most recent lines.
            if t.first().map_or(true, |f| !f.contains("Error")) && line.contains("Error") {
                t.insert(0, line.clone());
            }
            t.push(line);
            if t.len() > 8 {
                let at = if t[0].contains("Error") { 1 } else { 0 };
                t.remove(at);
            }
        }
    });
    let ready = Arc::new(AtomicBool::new(false));
    let ready2 = ready.clone();
    let log_path = paths.log.clone();

    // Reader: Node's messages.
    let h = host.clone();
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            match msg["t"].as_str() {
                Some("reply") => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    if let Some(tx) = h.pending.lock().unwrap().remove(&id) {
                        let res = if msg["ok"].as_bool() == Some(true) {
                            Ok(msg["value"].clone())
                        } else {
                            Err(msg["error"].as_str().unwrap_or("failed").to_string())
                        };
                        let _ = tx.send(res);
                    }
                }
                Some("ready") => ready2.store(true, Ordering::Relaxed),
                Some("call") => {
                    let id = msg["id"].clone();
                    let op = msg["op"].as_str().unwrap_or("").to_string();
                    let args = msg["args"].clone();
                    let h2 = h.clone();
                    let app3 = app2.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = crate::ops::handle(&app3, &h2, &op, args).await;
                        h2.send(match res {
                            Ok(value) => json!({ "t": "reply", "id": id, "ok": true, "value": value }),
                            Err(error) => json!({ "t": "reply", "id": id, "ok": false, "error": error }),
                        });
                    });
                }
                _ => {}
            }
        }
        // Node is gone: so is the app. If it stopped while starting, say why instead of vanishing.
        let status = child.wait().await;
        if !ready2.load(Ordering::Relaxed) {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await; // let the last log lines arrive
            let lines = tail.lock().unwrap().join("\n");
            let text = format!(
                "The hidden helper stopped while starting ({}).\n\n{}\n\nThe full log is in:\n{}",
                status.map(|s| s.to_string()).unwrap_or_else(|e| e.to_string()),
                if lines.is_empty() { "(it printed nothing)".to_string() } else { lines },
                log_path.display()
            );
            let d = app2.dialog().message(text).title("Angry Blob Cat Tauri Preview").kind(MessageDialogKind::Error);
            let _ = tokio::task::spawn_blocking(move || d.blocking_show()).await;
        }
        app2.exit(0);
    });

    host.send(json!({ "t": "hello", "pid": std::process::id() }).as_object().map(|o| {
        let mut o = o.clone();
        if let Value::Object(extra) = hello {
            o.extend(extra);
        }
        Value::Object(o)
    }).unwrap());
    host
}

pub fn log_line(file: &PathBuf, line: &str) {
    use std::io::Write;
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{line}");
    }
}

/// The host, from anywhere that has the app.
pub fn get(app: &AppHandle) -> SharedHost {
    app.state::<SharedHost>().inner().clone()
}
