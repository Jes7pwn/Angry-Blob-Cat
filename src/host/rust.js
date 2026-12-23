// rust.js
// ------------------------------------------------------------
// 🦀 The Rust side of the Tauri preview, for app modules that can use it.
// In the normal Electron app nothing is plugged in, so `ready()` is false and
// every module keeps doing things the Node way.
//
//   providers.js ─► chatStream() ─► op chat.llama ─► Rust asks llama.cpp
//   chat window  ◄─ onToken      ◄─ event chat-token {id, piece}
//   Stop         ─► signal abort ─► op chat.cancel
//
//   main.js runChat ─► runAnswer() ─► op chat.run   (Rust runs the tool rounds)
//        Rust asks back: chat-round  ─► which tools to offer this round
//                        chat-tool   ─► run this tool call, give its result
//                        chat-fit    ─► is it too long for the Context size? the shorter messages, or null
//                        chat-backup ─► the model failed: the backup model, or null
// ------------------------------------------------------------

let host = null;
const tokenSinks = new Map(); // answer id → onToken
const answers = new Map();    // answer id → { round, tool, backup } (Rust asks back)
let nextId = 1;

const use = (h) => { host = h; };
const ready = () => !!host;

// From the shim: Rust sent an event.
function onEvent(name, data) {
  if (name === 'chat-token') tokenSinks.get(data?.id)?.(String(data.piece ?? ''));
}

const abortError = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });

// One answer from llama.cpp, streamed by Rust. Resolves { content, thinking, toolCalls }.
function chatStream({ url, body, toolNames = [], onToken = () => {}, signal }) {
  if (signal?.aborted) return Promise.reject(abortError());
  const id = nextId++;
  tokenSinks.set(id, onToken);
  return new Promise((resolve, reject) => {
    const onAbort = () => { host.call('chat.cancel', { id }).catch(() => {}); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    host.call('chat.llama', { id, url, body, toolNames }).then(resolve, (err) => {
      reject(err?.message === 'AbortError' ? abortError() : err);
    }).finally(() => { tokenSinks.delete(id); signal?.removeEventListener('abort', onAbort); });
  });
}

// Rust asks the app something during an answer (node-host.js → here).
async function answer(kind, data) {
  const a = answers.get(data?.id);
  if (!a) throw new Error(`no answer ${data?.id}`);
  if (kind === 'chat-round') {
    // round(n) gives the tools to offer, or { tools, known, note }:
    //   known = every switched-on tool's name (a written call for one of them still runs)
    //   note  = added to the last tool result (the "last tool step, answer now" nudge)
    const r = await a.round(data.round);
    if (!r || Array.isArray(r)) return { tools: r || null };
    return { tools: r.tools || null, known: r.known || [], note: r.note || '' };
  }
  if (kind === 'chat-fit') {
    if (!a.fit) return null;
    try { return a.fit(data) || null; } catch (err) { return { error: err.message }; } // the plain "doesn't fit" message
  }
  if (kind === 'chat-tool') return String(await a.tool(data.call));
  if (kind === 'chat-backup') return (await a.backup(data.error)) || null;
  throw new Error(`unknown ask ${kind}`);
}

// The whole answer, tool rounds included, run by Rust. Resolves { content, finished }.
//   round(n)      → tool definitions to offer (or null), or { tools, known, note }
//   fit(data)     → { messages } that fit the Context size, or null (data: model, messages, tools, error, sent)
//   tool(call)    → the tool's result text      call = { id, name, arguments }
//   backup(error) → { model, tools, stripImages } or null
function runAnswer({ url, body, maxRounds, onToken = () => {}, round, tool, fit, backup = async () => null, signal }) {
  if (signal?.aborted) return Promise.reject(abortError());
  const id = nextId++;
  tokenSinks.set(id, onToken);
  answers.set(id, { round, tool, fit, backup });
  return new Promise((resolve, reject) => {
    const onAbort = () => { host.call('chat.cancel', { id }).catch(() => {}); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    host.call('chat.run', { id, url, body, maxRounds }).then(resolve, (err) => {
      reject(err?.message === 'AbortError' ? abortError() : err);
    }).finally(() => { tokenSinks.delete(id); answers.delete(id); signal?.removeEventListener('abort', onAbort); });
  });
}

module.exports = { use, ready, onEvent, chatStream, runAnswer, answer };
