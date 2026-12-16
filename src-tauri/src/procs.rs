//! 🦙 Stage 2 of the Rust plan: Rust starts and stops the llama-servers.
//!
//! ```text
//!   main.js ─► llama-server.js ─► src/local/procs.js ─► op "proc.spawn" ─► this file
//!                                                                          │
//!       llama-server.exe (chat, :9931) ◄── started here, output → llama-server.log
//!       llama-server.exe (memory, :9932) ◄─ started here, output → llama-embed.log
//!                                                                          │
//!   procs.js ◄─ event "proc-exit" {id, code} ◄─ a watcher waits for each one to end
//! ```
//!
//! Why Rust and not Node: on Windows each server is put in its own **job object**
//! with "kill on close". Windows closes our handles when the app ends in ANY way
//! (quit, crash, Task Manager), and that ends the server and every model process
//! it started. Before, a crash could leave a llama-server holding your VRAM.
//!
//! Only the llama-servers go in jobs. Apps the cat opens for you (app_open…) are
//! started by Node as before, so they stay open when the cat closes.

use crate::host::SharedHost;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::process::Command;
use tokio::sync::oneshot;

/// The servers Rust is running: id → how to stop it.
#[derive(Default)]
pub struct Procs {
    next: AtomicU64,
    running: Arc<Mutex<HashMap<u64, Running>>>,
}

struct Running {
    stop: Option<oneshot::Sender<()>>,
    #[cfg(windows)]
    job: win::Job,
}

/// Start a program. `args`: { exe, args[], cwd, env{}, log }. Returns { id, pid }.
pub fn spawn(procs: &Procs, h: &SharedHost, a: &Value) -> Result<Value, String> {
    let exe = a["exe"].as_str().unwrap_or("");
    if exe.is_empty() {
        return Err("no program to start".into());
    }
    let mut cmd = Command::new(exe);
    for arg in a["args"].as_array().cloned().unwrap_or_default() {
        cmd.arg(arg.as_str().map(str::to_string).unwrap_or_else(|| arg.to_string()));
    }
    if let Some(cwd) = a["cwd"].as_str().filter(|c| !c.is_empty()) {
        cmd.current_dir(cwd);
    }
    if let Some(env) = a["env"].as_object() {
        for (k, v) in env {
            if let Some(v) = v.as_str() {
                cmd.env(k, v);
            }
        }
    }
    // Its printing goes to the log file (made fresh each start), like before.
    match a["log"].as_str().filter(|l| !l.is_empty()) {
        Some(log) => {
            let file = std::fs::File::create(PathBuf::from(log)).map_err(|e| format!("could not write {log}: {e}"))?;
            let file2 = file.try_clone().map_err(|e| e.to_string())?;
            cmd.stdout(Stdio::from(file)).stderr(Stdio::from(file2));
        }
        None => {
            cmd.stdout(Stdio::null()).stderr(Stdio::null());
        }
    }
    cmd.stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no black console window

    #[cfg(windows)]
    let job = win::Job::new()?; // made first, so a failure leaves nothing running
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let pid = child.id().unwrap_or(0);
    #[cfg(windows)]
    if let Some(handle) = child.raw_handle() {
        // Not fatal if it fails (it's still stopped on quit), but say so in the log.
        if let Err(e) = job.add(handle) {
            eprintln!("[procs] could not put pid {pid} in a job: {e}");
        }
    }

    let id = procs.next.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, rx) = oneshot::channel::<()>();
    procs.running.lock().unwrap().insert(
        id,
        Running {
            stop: Some(tx),
            #[cfg(windows)]
            job,
        },
    );

    // The watcher: waits for the end (or a stop request), then tells Node.
    let h2 = h.clone();
    let running = procs.running.clone();
    tauri::async_runtime::spawn(async move {
        let status = tokio::select! {
            s = child.wait() => s.ok(),
            _ = rx => {
                let _ = child.start_kill();
                child.wait().await.ok()
            }
        };
        // Dropping the entry closes the job: anything it started that is still alive ends too.
        running.lock().unwrap().remove(&id);
        let code = status.and_then(|s| s.code());
        h2.event("proc-exit", json!({ "id": id, "code": code }));
    });
    Ok(json!({ "id": id, "pid": pid }))
}

/// Stop a program and everything it started. Its "proc-exit" event follows.
pub fn kill(procs: &Procs, a: &Value) -> Result<Value, String> {
    let id = a["id"].as_u64().unwrap_or(0);
    let mut map = procs.running.lock().unwrap();
    let Some(run) = map.get_mut(&id) else { return Ok(json!(false)) }; // already gone
    #[cfg(windows)]
    run.job.terminate(); // the whole tree at once (router + its model processes)
    if let Some(tx) = run.stop.take() {
        let _ = tx.send(());
    }
    Ok(json!(true))
}

#[cfg(windows)]
mod win {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// A Windows job object with "kill on close". Kept as a number so it can move between threads.
    pub struct Job(isize);

    impl Job {
        pub fn new() -> Result<Job, String> {
            unsafe {
                let h = CreateJobObjectW(None, windows::core::PCWSTR::null()).map_err(|e| e.to_string())?;
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if let Err(e) = SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) {
                    let _ = CloseHandle(h);
                    return Err(e.to_string());
                }
                Ok(Job(h.0 as isize))
            }
        }
        fn handle(&self) -> HANDLE {
            HANDLE(self.0 as *mut core::ffi::c_void)
        }
        pub fn add(&self, process: std::os::windows::io::RawHandle) -> Result<(), String> {
            unsafe { AssignProcessToJobObject(self.handle(), HANDLE(process as *mut core::ffi::c_void)).map_err(|e| e.to_string()) }
        }
        pub fn terminate(&self) {
            unsafe {
                let _ = TerminateJobObject(self.handle(), 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.handle());
            }
        }
    }
}
