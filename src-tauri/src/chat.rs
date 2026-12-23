//! 💬 Stage 3 of the Rust plan: Rust runs the chat loop.
//!
//! ```text
//!   main.js runChat ─► op "chat.run" {id, url, body, maxRounds}      (part 2)
//!        │
//!        │   ┌──────────────── one round ────────────────┐
//!        └─► │ ask "chat-round" ─► Node: tools to offer  │
//!            │ ask "chat-fit"   ─► Node: cut to fit, or ok│
//!            │ POST llama-server /v1/chat/completions    │──► event "chat-token" ─► chat window
//!            │ no tool calls? ─► done, answer to Node    │
//!            │ each call: ask "chat-tool" ─► Node runs it│
//!            └──── add the results, next round ──────────┘
//!   model failed? ask "chat-backup" ─► Node picks the backup model (or none)
//!   Stop / time cap ─► op "chat.cancel" {id} ─► Rust drops the connection
//! ```
//!
//! Node keeps what needs the app: the system prompt, memory, pictures and the
//! tools themselves (with their Yes/No pop-ups). "chat.llama" is one model call
//! (part 1), still used by other parts of the app (describe a picture…).

use crate::host::SharedHost;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::watch;

type R = Result<Value, String>;

#[derive(Default)]
pub struct Chats {
    cancels: Arc<Mutex<HashMap<u64, watch::Sender<bool>>>>,
    /// Thinking levels a model's template turned down: "model|level" → level to use ("" = none).
    effort_fix: Arc<Mutex<HashMap<String, String>>>,
}

/// Stop an answer (all its rounds).
pub fn cancel(chats: &Chats, a: &Value) -> R {
    let id = a["id"].as_u64().unwrap_or(0);
    if let Some(tx) = chats.cancels.lock().unwrap().get(&id) {
        let _ = tx.send(true);
    }
    Ok(Value::Null)
}

/// Resolves once Stop was pressed for this answer.
async fn stopped(rx: &mut watch::Receiver<bool>) {
    loop {
        if *rx.borrow() {
            return;
        }
        if rx.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Registers the answer so chat.cancel can reach it; unregisters when dropped.
fn register(chats: &Chats, id: u64) -> (watch::Receiver<bool>, Finally) {
    let (tx, rx) = watch::channel(false);
    chats.cancels.lock().unwrap().insert(id, tx);
    let cancels = chats.cancels.clone();
    (rx, Finally(Box::new(move || {
        cancels.lock().unwrap().remove(&id);
    })))
}

fn client() -> Result<reqwest::Client, String> {
    // reqwest here has no TLS provider of its own: use ring (the updater does the same).
    #[allow(deprecated)] // the updater plugin uses the same provider
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    // The local server must never go through a proxy.
    reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
}

fn chat_url(a: &Value) -> String {
    format!("{}/v1/chat/completions", a["url"].as_str().unwrap_or("http://127.0.0.1:9931").trim_end_matches('/'))
}

fn names_of(tools: &Value) -> Vec<String> {
    tools.as_array().map(|v| v.iter().filter_map(|t| t["function"]["name"].as_str().map(String::from)).collect()).unwrap_or_default()
}

/// One answer from llama.cpp. `a`: { id, url, body, toolNames }.
pub async fn llama(chats: &Chats, h: &SharedHost, a: Value) -> R {
    let id = a["id"].as_u64().unwrap_or(0);
    let tool_names: Vec<String> = a["toolNames"].as_array().map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let (mut rx, _done) = register(chats, id);
    let c = client()?;
    ask_model(&c, &chat_url(&a), a["body"].clone(), &tool_names, h, id, &chats.effort_fix, &mut rx).await
}

/// The whole answer: model, tools, model again… (up to maxRounds tool rounds).
/// `a`: { id, url, body (no tools), maxRounds }. Returns { content, finished }.
pub async fn run(chats: &Chats, h: &SharedHost, a: Value) -> R {
    let id = a["id"].as_u64().unwrap_or(0);
    let max_rounds = a["maxRounds"].as_u64().unwrap_or(6);
    let (mut rx, _done) = register(chats, id);
    let c = client()?;
    let url = chat_url(&a);
    let mut body = a["body"].clone();
    let mut backup_used = false;
    for round in 0..=max_rounds {
        // Node says which tools to offer this round (none on the last one).
        let offer = tokio::select! { r = h.ask("chat-round", json!({ "id": id, "round": round })) => r?, _ = stopped(&mut rx) => return Err(ABORTED.into()) };
        match offer["tools"].as_array() {
            Some(t) if !t.is_empty() => body["tools"] = offer["tools"].clone(),
            _ => {
                if let Some(o) = body.as_object_mut() {
                    o.remove("tools");
                }
            }
        }
        // A written call for any switched-on tool may run, not only the ones offered (Node checks it's on).
        let mut names = names_of(&body["tools"]);
        if let Some(known) = offer["known"].as_array() {
            for n in known.iter().filter_map(|x| x.as_str()) {
                if !names.iter().any(|m| m == n) {
                    names.push(n.to_string());
                }
            }
        }
        // The last round: the "answer now in words" nudge goes on the newest tool result.
        if let Some(note) = offer["note"].as_str().filter(|n| !n.is_empty()) {
            add_to_last_tool_result(&mut body, note);
        }
        let reply = match ask_fitted(&c, &url, &body, &names, h, id, &chats.effort_fix, &mut rx).await {
            Ok(r) => r,
            Err(e) if e == ABORTED || backup_used => return Err(e),
            Err(e) => {
                // 🔁 The backup model (Node picks it, or says there is none), once per answer.
                backup_used = true;
                let pick = tokio::select! { r = h.ask("chat-backup", json!({ "id": id, "error": e })) => r?, _ = stopped(&mut rx) => return Err(ABORTED.into()) };
                if pick.is_null() {
                    return Err(e);
                }
                body["model"] = pick["model"].clone();
                set_sampling(&mut body, &pick["sampling"]);
                if pick["stripImages"].as_bool() == Some(true) {
                    strip_images(&mut body);
                }
                if pick["tools"].as_bool() == Some(false) {
                    if let Some(o) = body.as_object_mut() {
                        o.remove("tools");
                    }
                }
                let names = names_of(&body["tools"]);
                ask_fitted(&c, &url, &body, &names, h, id, &chats.effort_fix, &mut rx).await?
            }
        };
        let calls = reply["toolCalls"].as_array().cloned().unwrap_or_default();
        if calls.is_empty() {
            return Ok(json!({ "content": reply["content"], "finished": true, "strayTool": reply["strayTool"], "cut": reply["cut"] }));
        }
        // What the model wrote for each call: broken JSON stays text, so Node can say what's wrong.
        let written: Vec<Value> = calls.iter().map(|c| c["function"]["arguments"].clone()).collect();
        // Remember what the model asked for, then run each tool (in Node).
        let calls: Vec<Value> = calls
            .iter()
            .enumerate()
            .map(|(j, c)| {
                let cid = c["id"].as_str().filter(|x| !x.is_empty()).map(String::from).unwrap_or_else(|| format!("call_{round}_{j}"));
                json!({ "id": cid, "type": "function", "function": { "name": c["function"]["name"], "arguments": args_object(&c["function"]["arguments"]).to_string() } })
            })
            .collect();
        let mut said = json!({ "role": "assistant", "content": reply["content"].as_str().unwrap_or(""), "tool_calls": calls });
        // What it thought before the call goes back too, so Qwen4 carries on where it was.
        if let Some(t) = reply["thinking"].as_str().filter(|t| !t.is_empty()) {
            said["reasoning_content"] = json!(t);
        }
        push(&mut body, said);
        for (call, args) in calls.iter().zip(&written) {
            let ask = h.ask("chat-tool", json!({ "id": id, "call": { "id": call["id"], "name": call["function"]["name"], "arguments": args_or_text(args) } }));
            let result = tokio::select! { r = ask => r?, _ = stopped(&mut rx) => return Err(ABORTED.into()) };
            let content = match result {
                Value::String(s) => s,
                Value::Null => String::new(),
                v => v.to_string(),
            };
            push(&mut body, json!({ "role": "tool", "tool_call_id": call["id"], "content": content }));
        }
    }
    Ok(json!({ "content": "", "finished": false }))
}

/// Add text to the newest message when it is a tool result (no extra system message:
/// Qwen's template only allows the system message at the start).
fn add_to_last_tool_result(body: &mut Value, note: &str) {
    let Some(last) = body["messages"].as_array_mut().and_then(|l| l.last_mut()) else { return };
    if last["role"] != "tool" {
        return;
    }
    let text = format!("{}{note}", last["content"].as_str().unwrap_or(""));
    last["content"] = json!(text);
}

fn push(body: &mut Value, msg: Value) {
    if let Some(list) = body["messages"].as_array_mut() {
        list.push(msg);
    }
}

/// The backup model can't see: pictures become a note.
fn strip_images(body: &mut Value) {
    let Some(list) = body["messages"].as_array_mut() else { return };
    for m in list.iter_mut() {
        let Some(parts) = m["content"].as_array() else { continue };
        let mut text: String = parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n");
        if parts.iter().any(|p| p["type"] == "image_url") {
            text.push_str("\n(The picture can't be shown to the backup model.)");
        }
        m["content"] = json!(text);
    }
}

/// llama.cpp says the prompt is longer than the Context size.
fn is_overflow(e: &str) -> bool {
    e.contains("exceed_context_size") || e.contains("exceeds the available context size")
}

/// ✂️ One model call that fits: Node (src/fitchat.js) leaves out the oldest messages when the chat
/// is too long. If llama.cpp still refuses, Node hears the real numbers and cuts more.
/// `body` keeps every message; only the copy that is sent gets shorter.
#[allow(clippy::too_many_arguments)]
async fn ask_fitted(
    client: &reqwest::Client,
    url: &str,
    body: &Value,
    tool_names: &[String],
    h: &SharedHost,
    id: u64,
    effort_fix: &Mutex<HashMap<String, String>>,
    rx: &mut watch::Receiver<bool>,
) -> R {
    let mut error = Value::Null;
    let mut sent = Value::Null;
    let mut tries = 1;
    loop {
        let ask = h.ask("chat-fit", json!({ "id": id, "model": body["model"], "messages": body["messages"], "tools": body["tools"], "error": error, "sent": sent }));
        let fit = tokio::select! { r = ask => r?, _ = stopped(rx) => return Err(ABORTED.into()) };
        if let Some(why) = fit["error"].as_str() {
            return Err(why.to_string());
        }
        let mut to_send = body.clone();
        if fit["messages"].is_array() {
            to_send["messages"] = fit["messages"].clone();
        }
        match ask_model(client, url, to_send.clone(), tool_names, h, id, effort_fix, rx).await {
            Err(e) if is_overflow(&e) && tries < 4 => {
                tries += 1;
                error = json!(e);
                sent = to_send["messages"].take();
            }
            r => return r,
        }
    }
}

/// One model call: post, stream the pieces to the chat, return { content, thinking, toolCalls }.
#[allow(clippy::too_many_arguments)]
async fn ask_model(
    client: &reqwest::Client,
    url: &str,
    mut body: Value,
    tool_names: &[String],
    h: &SharedHost,
    id: u64,
    effort_fix: &Mutex<HashMap<String, String>>,
    rx: &mut watch::Receiver<bool>,
) -> R {
    let model = body["model"].as_str().unwrap_or("").to_string();
    let fix_key = format!("{model}|{}", body["reasoning_effort"].as_str().unwrap_or(""));
    if let Some(level) = effort_fix.lock().unwrap().get(&fix_key).cloned() {
        set_effort(&mut body, &level);
    }
    let post = |b: &Value| client.post(url).json(b).send();

    let mut res = tokio::select! { r = post(&body) => r.map_err(net_err)?, _ = stopped(rx) => return Err(ABORTED.into()) };
    if !res.status().is_success() && body.get("reasoning_effort").is_some() {
        // The model's template doesn't take this thinking level: ask once more with the closest one.
        let status = res.status().as_u16();
        let text = res.text().await.unwrap_or_default();
        let low = text.to_lowercase();
        if !(low.contains("reason") || low.contains("think") || low.contains("template")) {
            return Err(format!("llama.cpp answered {status}: {text}"));
        }
        let level = closest_effort(body["reasoning_effort"].as_str().unwrap_or(""), &text);
        effort_fix.lock().unwrap().insert(fix_key, level.clone()); // no more failed first tries
        set_effort(&mut body, &level);
        res = tokio::select! { r = post(&body) => r.map_err(net_err)?, _ = stopped(rx) => return Err(ABORTED.into()) };
    }
    if !res.status().is_success() {
        let status = res.status().as_u16();
        return Err(format!("llama.cpp answered {status}: {}", res.text().await.unwrap_or_default()));
    }

    let mut reader = StreamReader::default();
    // Raw <tool_call> text never shows in the chat (even on a round with no tools).
    let mut filter = ToolTextFilter::default();
    let mut send = |piece: &str| {
        let shown = filter.push(piece);
        if !shown.is_empty() {
            h.event("chat-token", json!({ "id": id, "piece": shown }));
        }
    };
    let mut stream = res.bytes_stream();
    loop {
        let chunk = tokio::select! { c = stream.next() => c, _ = stopped(rx) => return Err(ABORTED.into()) };
        match chunk {
            Some(Ok(bytes)) => reader.feed(&bytes, &mut send)?,
            Some(Err(e)) => return Err(net_err(e)),
            None => break,
        }
    }
    reader.finish(&mut send)?;
    let mut reply = reader.reply();
    if reply["toolCalls"].as_array().is_some_and(|c| c.is_empty()) {
        let content = reply["content"].as_str().unwrap_or("").to_string();
        // Cut off in the middle of a written call? Half a file must not be saved: don't run it.
        let rescued = if reply["cut"] == true { None } else { rescue_tool_calls(&content, tool_names) };
        if let Some((before, calls)) = rescued {
            reply["content"] = json!(before);
            reply["toolCalls"] = json!(calls);
            reply["rescued"] = json!(true);
        } else if let Some((before, stray)) = cut_stray_tool_text(&content) {
            // A written call we can't run: cut it, so the answer doesn't end on raw tags.
            reply["content"] = json!(before);
            reply["strayTool"] = json!(stray);
        }
    }
    Ok(reply)
}

pub const ABORTED: &str = "AbortError";

fn net_err(e: reqwest::Error) -> String {
    format!("Could not reach llama.cpp: {e}")
}

struct Finally(Box<dyn FnMut() + Send>);
impl Drop for Finally {
    fn drop(&mut self) {
        (self.0)()
    }
}

/// The backup model gets its own sampling, not the first model's (src/llamacpp.js samplingFields).
fn set_sampling(body: &mut Value, sampling: &Value) {
    let Some(obj) = body.as_object_mut() else { return };
    for k in ["temperature", "top_p", "top_k", "min_p", "presence_penalty"] {
        match sampling.get(k) {
            Some(v) if !v.is_null() => obj.insert(k.into(), v.clone()),
            _ => obj.remove(k),
        };
    }
}

fn set_effort(body: &mut Value, level: &str) {
    if let Some(obj) = body.as_object_mut() {
        if level.is_empty() {
            obj.remove("reasoning_effort"); // "enable_thinking": false stays, so Off stays off
        } else {
            obj.insert("reasoning_effort".into(), json!(level));
        }
    }
}

/// "…supported levels: low, high, xhigh" → the closest level it does take (one up first), or "".
pub fn closest_effort(wanted: &str, error_text: &str) -> String {
    if wanted.eq_ignore_ascii_case("none") {
        return String::new(); // thinking off is never swapped for a real level
    }
    let low = error_text.to_lowercase();
    let Some(at) = low.find("supported level") else { return String::new() };
    let rest = &low[at..];
    let Some(colon) = rest.find(':') else { return String::new() };
    let list: String = rest[colon + 1..].trim_start().chars().take_while(|c| c.is_ascii_lowercase() || *c == ',' || *c == ' ').collect();
    let ok: Vec<&str> = list.split([',', ' ']).map(str::trim).filter(|x| !x.is_empty()).collect();
    let order = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    let Some(at) = order.iter().position(|o| *o == wanted.to_lowercase()) else { return String::new() };
    if ok.is_empty() {
        return String::new();
    }
    for d in 1..order.len() as isize {
        for i in [at as isize + d, at as isize - d] {
            if i >= 0 && (i as usize) < order.len() && ok.contains(&order[i as usize]) {
                return order[i as usize].to_string();
            }
        }
    }
    String::new()
}

// ---------- the stream: "data: {json}" lines ----------

#[derive(Default)]
pub struct StreamReader {
    buffer: Vec<u8>,
    content: String,
    thinking: String,
    calls: Vec<(String, String, String)>, // by index: id, name, arguments text
    cut: bool,                            // it stopped because it ran out of room
}

impl StreamReader {
    pub fn feed(&mut self, bytes: &[u8], on_token: &mut impl FnMut(&str)) -> Result<(), String> {
        self.buffer.extend_from_slice(bytes);
        while let Some(nl) = self.buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=nl).collect();
            self.line(&String::from_utf8_lossy(&line), on_token)?;
        }
        Ok(())
    }
    pub fn finish(&mut self, on_token: &mut impl FnMut(&str)) -> Result<(), String> {
        let rest = std::mem::take(&mut self.buffer);
        self.line(&String::from_utf8_lossy(&rest), on_token)
    }
    fn line(&mut self, line: &str, on_token: &mut impl FnMut(&str)) -> Result<(), String> {
        let line = line.trim();
        let Some(data) = line.strip_prefix("data:") else { return Ok(()) };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" {
            return Ok(());
        }
        let part: Value = serde_json::from_str(data).map_err(|e| format!("llama.cpp sent something unreadable: {e}"))?;
        if !part["error"].is_null() {
            return Err(part["error"]["message"].as_str().map(String::from).unwrap_or_else(|| part["error"].to_string()));
        }
        if part["choices"][0]["finish_reason"] == "length" {
            self.cut = true;
        }
        let delta = &part["choices"][0]["delta"];
        if let Some(t) = delta["reasoning_content"].as_str().or(delta["reasoning"].as_str()) {
            self.thinking.push_str(t);
        }
        if let Some(c) = delta["content"].as_str().filter(|c| !c.is_empty()) {
            self.content.push_str(c);
            on_token(c);
        }
        for tc in delta["tool_calls"].as_array().cloned().unwrap_or_default() {
            let i = tc["index"].as_u64().map(|i| i as usize).unwrap_or(self.calls.len());
            if self.calls.len() <= i {
                self.calls.resize(i + 1, Default::default());
            }
            let c = &mut self.calls[i];
            if let Some(id) = tc["id"].as_str().filter(|x| !x.is_empty()) {
                c.0 = id.to_string();
            }
            if let Some(n) = tc["function"]["name"].as_str() {
                c.1.push_str(n);
            }
            if let Some(a) = tc["function"]["arguments"].as_str() {
                c.2.push_str(a);
            }
        }
        Ok(())
    }
    pub fn reply(&self) -> Value {
        let calls: Vec<Value> = self
            .calls
            .iter()
            .filter(|c| !c.1.is_empty() || !c.2.is_empty() || !c.0.is_empty())
            .map(|(id, name, args)| {
                let mut call = Map::new();
                if !id.is_empty() {
                    call.insert("id".into(), json!(id));
                }
                call.insert("function".into(), json!({ "name": name, "arguments": args_or_text(&json!(args)) }));
                Value::Object(call)
            })
            .collect();
        json!({ "content": self.content, "thinking": self.thinking, "toolCalls": calls, "cut": self.cut })
    }
}

/// Arguments the model wrote: an object, or the text itself when it isn't valid JSON.
fn args_or_text(a: &Value) -> Value {
    match a {
        Value::String(s) if !s.is_empty() => serde_json::from_str::<Value>(s).unwrap_or_else(|_| a.clone()),
        _ => args_object(a),
    }
}

/// Arguments as an object: an object stays, JSON text is read, anything else is {}.
fn args_object(a: &Value) -> Value {
    match a {
        Value::Object(_) => a.clone(),
        Value::String(s) => match serde_json::from_str::<Value>(if s.is_empty() { "{}" } else { s }) {
            Ok(v @ Value::Object(_)) => v,
            Ok(v) if !v.is_null() => v,
            _ => json!({}),
        },
        _ => json!({}),
    }
}

// ---------- 🛟 tool calls written as plain text ----------
//
//   Qwen "XML":   <tool_call><function=blender_run><parameter=code>import bpy…</parameter>…</function></tool_call>
//   Hermes JSON:  <tool_call>{"name": "web_search", "arguments": {"query": "…"}}</tool_call>
//
// Closing tags may be missing. Only names of tools we offered count.

fn tool_text_start(text: &str) -> Option<usize> {
    [text.find("<tool_call>"), text.find("<function=")].into_iter().flatten().min()
}

fn name_at(s: &str) -> Option<(&str, &str)> {
    let end = s.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '.' || c == '-')).unwrap_or(s.len());
    if end == 0 || !s[end..].starts_with('>') {
        return None;
    }
    Some((&s[..end], &s[end + 1..]))
}

fn parse_value(raw: &str) -> Value {
    let v = raw.strip_prefix("\r\n").or(raw.strip_prefix('\n')).unwrap_or(raw);
    let v = v.strip_suffix("\r\n").or(v.strip_suffix('\n')).unwrap_or(v);
    let t = v.trim();
    let simple = matches!(t, "true" | "false" | "null") || t.starts_with('[') || t.starts_with('{') || is_number(t);
    if simple {
        if let Ok(j) = serde_json::from_str::<Value>(t) {
            return j;
        }
    }
    json!(v)
}

fn is_number(t: &str) -> bool {
    let t = t.strip_prefix('-').unwrap_or(t);
    let (a, b) = t.split_once('.').unwrap_or((t, "0"));
    !a.is_empty() && !b.is_empty() && a.chars().all(|c| c.is_ascii_digit()) && b.chars().all(|c| c.is_ascii_digit())
}

fn cut_at<'a>(s: &'a str, marks: &[&str]) -> &'a str {
    let end = marks.iter().filter_map(|m| s.find(m)).min().unwrap_or(s.len());
    &s[..end]
}

/// The calls written in `content`, and the text before them. None = nothing to rescue.
pub fn rescue_tool_calls(content: &str, tool_names: &[String]) -> Option<(String, Vec<Value>)> {
    let start = tool_text_start(content)?;
    let known = |n: &str| tool_names.iter().any(|t| t == n);
    let mut calls: Vec<(String, Value)> = Vec::new();

    // Qwen XML: each <function=name> … up to the next <function= or the end.
    let pieces: Vec<&str> = content.split("<function=").skip(1).collect();
    for piece in pieces {
        let Some((name, body)) = name_at(piece) else { continue };
        if !known(name) {
            continue;
        }
        let body = cut_at(body, &["</function>"]);
        let body = cut_at(body, &["</tool_call>"]);
        let mut args = Map::new();
        let mut rest = body;
        while let Some(p) = rest.find("<parameter=") {
            rest = &rest[p + "<parameter=".len()..];
            let Some((pname, after)) = name_at(rest) else { continue };
            let value = cut_at(after, &["</parameter>", "<parameter="]);
            args.insert(pname.to_string(), parse_value(value));
            rest = &after[value.len()..];
        }
        calls.push((name.to_string(), Value::Object(args)));
    }

    // Hermes JSON inside <tool_call> … </tool_call> (closing tag optional).
    if calls.is_empty() {
        let mut from = 0;
        while let Some(p) = content[from..].find("<tool_call>") {
            let after = from + p + "<tool_call>".len();
            from = after;
            let ws = content[after..].len() - content[after..].trim_start().len();
            let open = after + ws;
            if !content[open..].starts_with('{') {
                continue;
            }
            // The shortest {…} followed by </tool_call> or the end.
            let mut found = None;
            for (i, ch) in content[open..].char_indices() {
                if ch != '}' {
                    continue;
                }
                let end = open + i + 1;
                let tail = content[end..].trim_start();
                if tail.is_empty() || tail.starts_with("</tool_call>") {
                    found = Some(end);
                    break;
                }
            }
            let Some(end) = found else { continue };
            from = end;
            if let Ok(j) = serde_json::from_str::<Value>(&content[open..end]) {
                let name = j["name"].as_str().or(j["function"]["name"].as_str()).unwrap_or("").to_string();
                if known(&name) {
                    let raw = [&j["arguments"], &j["parameters"], &j["function"]["arguments"]].into_iter().find(|v| !v.is_null()).cloned().unwrap_or(json!({}));
                    calls.push((name, args_object(&raw)));
                }
            }
        }
    }
    if calls.is_empty() {
        return None;
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let out = calls.into_iter().enumerate().map(|(i, (name, args))| json!({ "id": format!("rescued_{stamp:x}_{i}"), "function": { "name": name, "arguments": args } })).collect();
    Some((content[..start].trim().to_string(), out))
}

/// Written tool-call text that can't run: (the text before it, the tool's name). None = there is none.
pub fn cut_stray_tool_text(content: &str) -> Option<(String, String)> {
    let start = tool_text_start(content)?;
    let rest = &content[start..];
    let name = rest
        .find("<function=")
        .and_then(|p| name_at(&rest[p + "<function=".len()..]))
        .map(|(n, _)| n.to_string())
        .or_else(|| {
            let p = rest.find("\"name\"")?;
            let after = rest[p + 6..].trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
            Some(after[..after.find('"')?].to_string())
        })
        .unwrap_or_else(|| "a tool".to_string());
    Some((content[..start].trim().to_string(), name))
}

/// While streaming, hold text back once a written tool call starts
/// (a half-typed "<tool" waits a moment too).
#[derive(Default)]
pub struct ToolTextFilter {
    all: String,
    shown: usize,
    stopped: bool,
}

impl ToolTextFilter {
    /// Add a piece; returns the text that may be shown now.
    pub fn push(&mut self, piece: &str) -> String {
        self.all.push_str(piece);
        if self.stopped {
            return String::new();
        }
        let mut up_to = self.all.len();
        if let Some(hit) = tool_text_start(&self.all) {
            up_to = hit;
            self.stopped = true;
        } else if let Some(lt) = self.all.rfind('<') {
            let tail = &self.all[lt..];
            if "<tool_call>".starts_with(tail) || "<function=".starts_with(tail) {
                up_to = lt;
            }
        }
        if up_to > self.shown {
            let out = self.all[self.shown..up_to].to_string();
            self.shown = up_to;
            return out;
        }
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NAMES: &[&str] = &["blender_run", "web_search"];
    fn names() -> Vec<String> {
        NAMES.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn qwen_xml_is_rescued() {
        let text = "Sure, running it.\n<tool_call>\n<function=blender_run>\n<parameter=code>\nimport bpy\nprint(1)\n</parameter>\n<parameter=timeout>\n120\n</parameter>\n</function>\n</tool_call>";
        let (content, calls) = rescue_tool_calls(text, &names()).unwrap();
        assert_eq!(content, "Sure, running it.");
        assert_eq!(calls[0]["function"]["name"], "blender_run");
        assert_eq!(calls[0]["function"]["arguments"]["code"], "import bpy\nprint(1)");
        assert_eq!(calls[0]["function"]["arguments"]["timeout"], 120);
    }

    #[test]
    fn missing_closing_tags_still_work() {
        let (_, calls) = rescue_tool_calls("<function=web_search><parameter=query>cats", &names()).unwrap();
        assert_eq!(calls[0]["function"]["arguments"]["query"], "cats");
    }

    #[test]
    fn hermes_json_is_rescued() {
        let (_, calls) = rescue_tool_calls("<tool_call>\n{\"name\": \"web_search\", \"arguments\": {\"query\": \"meshy\"}}\n</tool_call>", &names()).unwrap();
        assert_eq!(calls[0]["function"]["name"], "web_search");
        assert_eq!(calls[0]["function"]["arguments"]["query"], "meshy");
    }

    #[test]
    fn unknown_tools_and_plain_text_are_left_alone() {
        assert!(rescue_tool_calls("Hello!", &names()).is_none());
        assert!(rescue_tool_calls("<function=rm_rf><parameter=path>/</parameter>", &names()).is_none());
    }

    #[test]
    fn stray_tool_text_is_cut() {
        // What David saw: a call for a tool that wasn't offered, and nothing else.
        let (before, name) = cut_stray_tool_text("<tool_call>\n<function=obsidian_status>\n\n</tool_call>").unwrap();
        assert_eq!((before.as_str(), name.as_str()), ("", "obsidian_status"));
        let (before, name) = cut_stray_tool_text("Hmm.\n<tool_call>{\"name\": \"web_search\"}</tool_call>").unwrap();
        assert_eq!((before.as_str(), name.as_str()), ("Hmm.", "web_search"));
        assert!(cut_stray_tool_text("Hello!").is_none());
    }

    #[test]
    fn known_tool_without_parameters_is_rescued() {
        let known = vec!["obsidian_status".to_string()];
        let (content, calls) = rescue_tool_calls("<tool_call>\n<function=obsidian_status>\n\n</tool_call>", &known).unwrap();
        assert_eq!(content, "");
        assert_eq!(calls[0]["function"]["name"], "obsidian_status");
        assert_eq!(calls[0]["function"]["arguments"], json!({}));
    }

    #[test]
    fn last_round_note_goes_on_the_tool_result() {
        let mut body = json!({ "messages": [{ "role": "user", "content": "hi" }, { "role": "tool", "tool_call_id": "a", "content": "result" }] });
        add_to_last_tool_result(&mut body, " NOTE");
        assert_eq!(body["messages"][1]["content"], "result NOTE");
        let mut body = json!({ "messages": [{ "role": "user", "content": "hi" }] });
        add_to_last_tool_result(&mut body, " NOTE");
        assert_eq!(body["messages"][0]["content"], "hi");
    }

    #[test]
    fn filter_hides_tool_text() {
        let mut f = ToolTextFilter::default();
        let mut shown = String::new();
        for p in ["Let me ", "check. <to", "ol_call><function=web_search>", " more"] {
            shown += &f.push(p);
        }
        assert_eq!(shown, "Let me check. ");
        let mut g = ToolTextFilter::default();
        let mut shown2 = String::new();
        for p in ["a < b and ", "b > c"] {
            shown2 += &g.push(p);
        }
        assert_eq!(shown2, "a < b and b > c");
        let mut k = ToolTextFilter::default();
        let mut shown3 = String::new();
        for p in ["Sure, ", "baking now. <", "tool", "_call>\n<function=blender_run>", "<parameter=code>x"] {
            shown3 += &k.push(p);
        }
        assert_eq!(shown3, "Sure, baking now. ");
    }

    #[test]
    fn stream_pieces_tool_calls_and_thinking() {
        let mut r = StreamReader::default();
        let mut toks = Vec::new();
        let mut on = |t: &str| toks.push(t.to_string());
        let sse = concat!(
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hmm\"}}]}\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c1\",\"function\":{\"name\":\"web_search\",\"arguments\":\"{\\\"q\"}}]}}]}\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\":\\\"x\\\"}\"}}]}}]}\n",
            "data: [DONE]\n"
        );
        // Split mid-line to check the buffering.
        let (a, b) = sse.as_bytes().split_at(37);
        r.feed(a, &mut on).unwrap();
        r.feed(b, &mut on).unwrap();
        r.finish(&mut on).unwrap();
        let reply = r.reply();
        assert_eq!(toks, vec!["Hel", "lo"]);
        assert_eq!(reply["content"], "Hello");
        assert_eq!(reply["thinking"], "hmm");
        assert_eq!(reply["toolCalls"][0]["id"], "c1");
        assert_eq!(reply["toolCalls"][0]["function"]["arguments"]["q"], "x");
    }

    #[test]
    fn a_cut_off_answer_says_so() {
        let mut r = StreamReader::default();
        r.feed(b"data: {\"choices\":[{\"delta\":{\"content\":\"Once\"}}]}\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n", &mut |_| {}).unwrap();
        assert_eq!(r.reply()["cut"], true);
        assert_eq!(StreamReader::default().reply()["cut"], false);
    }

    #[test]
    fn broken_arguments_stay_text() {
        assert_eq!(args_or_text(&json!("{\"q\":\"x\"}")), json!({ "q": "x" }));
        assert_eq!(args_or_text(&json!("")), json!({}));
        assert_eq!(args_or_text(&json!("{\"channel\":\"gen")), json!("{\"channel\":\"gen"));
        // What goes back into the chat is always valid JSON.
        assert_eq!(args_object(&json!("{\"channel\":\"gen")).to_string(), "{}");
    }

    #[test]
    fn overflow_is_recognized() {
        assert!(is_overflow("llama.cpp answered 400: {\"error\":{\"type\":\"exceed_context_size_error\"}}"));
        assert!(!is_overflow("llama.cpp answered 500: failed to load"));
    }

    #[test]
    fn stream_error_is_reported() {
        let mut r = StreamReader::default();
        let e = r.feed(b"data: {\"error\":{\"message\":\"context full\"}}\n", &mut |_| {}).unwrap_err();
        assert_eq!(e, "context full");
    }

    #[test]
    fn off_stays_off_and_backup_gets_its_own_sampling() {
        let mut body = json!({ "reasoning_effort": "none", "chat_template_kwargs": { "enable_thinking": false }, "temperature": 0.7, "presence_penalty": 1.5 });
        set_effort(&mut body, "");
        assert!(body.get("reasoning_effort").is_none());
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);
        set_sampling(&mut body, &json!({ "temperature": 1 }));
        assert_eq!(body["temperature"], 1);
        assert!(body.get("presence_penalty").is_none());
        set_sampling(&mut body, &json!({}));
        assert!(body.get("temperature").is_none());
    }

    #[test]
    fn closest_effort_matches_node() {
        let t = "reasoning_effort \"medium\" is not supported by the chat template, supported levels: low, high, xhigh";
        assert_eq!(closest_effort("medium", t), "high");
        assert_eq!(closest_effort("max", t), "xhigh");
        assert_eq!(closest_effort("none", t), "");
        assert_eq!(closest_effort("minimal", t), "low");
        assert_eq!(closest_effort("medium", "template error without a list"), "");
    }

    #[test]
    fn backup_without_eyes_gets_a_note_instead_of_pictures() {
        let mut body = json!({ "messages": [
            { "role": "user", "content": [{ "type": "text", "text": "what is this?" }, { "type": "image_url", "image_url": { "url": "data:image/png;base64,AA" } }] },
            { "role": "assistant", "content": "plain" }
        ] });
        strip_images(&mut body);
        assert_eq!(body["messages"][0]["content"], "what is this?\n(The picture can't be shown to the backup model.)");
        assert_eq!(body["messages"][1]["content"], "plain");
        assert_eq!(args_object(&json!({ "q": 1 })).to_string(), "{\"q\":1}");
        assert_eq!(args_object(&json!("{}")).to_string(), "{}");
    }
}
