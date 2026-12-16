// rust.js
// ------------------------------------------------------------
// 🦀 The Rust side of the Tauri preview, for app modules that can use it.
// In the normal Electron app nothing is plugged in, so `ready()` is false and
// every module keeps doing things the Node way.
//
//   providers.js ─► chatStream() ─► op chat.llama ─► Rust asks llama.cpp
//   chat window  ◄─ onToken      ◄─ event chat-token {id, piece}
//   Stop         ─► signal abort ─► op chat.cancel
// ------------------------------------------------------------

let host = null;
const tokenSinks = new Map(); // answer id → onToken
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

module.exports = { use, ready, onEvent, chatStream };
