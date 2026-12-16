//! 🔐 The key that keeps saved passwords and tokens safe (Electron's safeStorage).
//!
//! The Electron app saved the Claude, GitHub, Google, Discord and Meshy keys
//! encrypted with a key kept in `userData\Local State`, itself locked with
//! Windows DPAPI (only your Windows account can unlock it). We unlock the same
//! key here and hand it to the Node helper, so those saved keys still open.
//!
//! ```text
//!   Local State ── os_crypt.encrypted_key = base64("DPAPI" + locked key)
//!        └─► CryptUnprotectData ─► 32-byte AES key ─► Node (AES-256-GCM, "v10")
//! ```
//! No key yet (fresh install)? A new one is made, locked and saved the same way.

use std::path::Path;

#[cfg(windows)]
pub fn key(user_data: &Path) -> Option<String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD;
    let file = user_data.join("Local State");
    let mut state: serde_json::Value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(enc) = state["os_crypt"]["encrypted_key"].as_str() {
        let raw = b64.decode(enc).ok()?;
        let locked = raw.strip_prefix(b"DPAPI")?;
        let key = dpapi::unprotect(locked)?;
        return (key.len() == 32).then(|| b64.encode(key));
    }
    // A brand-new key, saved where Electron would have put it.
    let mut key = [0u8; 32];
    getrandom::getrandom(&mut key).ok()?;
    let locked = dpapi::protect(&key)?;
    let mut stored = b"DPAPI".to_vec();
    stored.extend(locked);
    if !state.is_object() {
        state = serde_json::json!({});
    }
    state["os_crypt"]["encrypted_key"] = serde_json::Value::String(b64.encode(stored));
    std::fs::create_dir_all(user_data).ok()?;
    std::fs::write(&file, state.to_string()).ok()?;
    Some(b64.encode(key))
}

/// Not on Windows: saved keys stay as they are (the preview is built for Windows).
#[cfg(not(windows))]
pub fn key(_user_data: &Path) -> Option<String> {
    None
}

#[cfg(windows)]
mod dpapi {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};

    fn run(input: &[u8], lock: bool) -> Option<Vec<u8>> {
        let blob_in = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
        let mut blob_out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            let ok = if lock {
                CryptProtectData(&blob_in, None, None, None, None, 0, &mut blob_out)
            } else {
                CryptUnprotectData(&blob_in, None, None, None, None, 0, &mut blob_out)
            };
            ok.ok()?;
            let out = std::slice::from_raw_parts(blob_out.pbData, blob_out.cbData as usize).to_vec();
            let _ = LocalFree(Some(HLOCAL(blob_out.pbData as *mut core::ffi::c_void)));
            Some(out)
        }
    }
    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        run(data, false)
    }
    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        run(data, true)
    }
}
