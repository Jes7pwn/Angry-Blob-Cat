// model-errors.js
// ------------------------------------------------------------
// 🩺 Why didn't the model load? Plain words instead of "llama.cpp answered 500".
//
// When llama-server (router mode) can't load a model, the app only gets back
// "model name=… failed to load". The real reason is in llama-server.log, so we read
// the end of the log and look for lines we know:
//
//   chat fails ─► llama-server.log (last 256 KB) ─► newest lines for THAT model
//                                                    │
//        "unknown model architecture: 'nemochonk'" ──┼─► "Your llama.cpp is too old…"
//        "failed to open GGUF file" / "no such file" ┼─► "The download is missing or didn't finish…"
//        "failed to load model ''"                   ┼─► "llama.cpp can't find its file. Restart…"
//        "invalid magic" / "not a gguf"              ┼─► "That file isn't a GGUF model…"
//        "out of memory" / "failed to allocate"      ┼─► "Not enough graphics memory…"
//        "device lost" (AMD, Intel: Vulkan)          ┼─► "The graphics driver stopped answering…"
//        nothing we know                             └─► the original error, unchanged
// ------------------------------------------------------------

const fs = require('fs');

const UPDATE_LLAMA = 'Update llama.cpp: Settings → 🦙 Models → "Check for a newer llama.cpp" → Update. Or by hand: download the newest Windows zip from github.com/ggml-org/llama.cpp/releases ("cuda" for an NVIDIA card, "vulkan" for an AMD or Intel card) and unzip it over your llama.cpp folder, or run "winget upgrade llama.cpp". Then restart the app.';

// Each rule: a pattern for the log line, and the message (can use the match).
const RULES = [
  {
    // llama.cpp knows the model's name but found no file for it, so it tried to load ''.
    re: /failed to load model,? ''|exactly one out metadata, path_model/i,
    msg: (_m, model) => `${model}: llama.cpp knows the name but can't find its file. Quit the cat from the tray and start it again: it repairs a damaged download record by itself. Still failing? Then the model isn't in your download folder: download it again in Settings → 🦙 Models.`
  },
  {
    re: /unknown model architecture:\s*'([^']+)'/i,
    msg: (m, model) => `${model} needs a newer llama.cpp. Yours doesn't know "${m[1]}" models yet. ${UPDATE_LLAMA}`
  },
  {
    re: /invalid magic|not a gguf|failed to read magic|bad magic/i,
    msg: (_m, model) => `${model}: that file isn't a GGUF model. llama.cpp only runs .gguf files. If the model page only has .safetensors files, pick a "-GGUF" version of it instead.`
  },
  {
    re: /failed to open GGUF file '[^']+'|no such file or directory|file not found|could not find .*\.gguf|tensor data is not within the file bounds|file is truncated|unexpected end of file/i,
    msg: (_m, model) => `${model}: the model file is missing or the download didn't finish. Download it again in Settings → 🦙 Models (or check the folder has a .gguf file in it).`
  },
  {
    re: /out of memory|cudaMalloc failed|failed to allocate|unable to allocate|ErrorOutOfDeviceMemory|memory allocation of size \d+ failed/i,
    msg: (_m, model) => `${model} didn't fit in memory. Try: a smaller quant (Q3/IQ3), a smaller context size, unloading the other model first, or more "--n-cpu-moe" (Settings → 🦙 Models → extra flags) so more of it runs from RAM.`
  },
  {
    // Vulkan builds: "ggml_vulkan: device lost on Vulkan0"
    re: /\bdevice lost\b|ErrorDeviceLost/i,
    msg: (_m, model) => `${model} stopped because the graphics driver stopped answering. Restart the cat and try again. Still happening? Update your graphics driver, or try a smaller context size (Settings → 🦙 Models).`
  }
];

// llama-server writes `failed to open GGUF file ''` once for every model it starts in router
// mode (it's harmless), so that exact line never counts as a reason.
const HARMLESS = /failed to open GGUF file ''/i;

// The newest log lines that belong to one model: from the last time the router started it.
//   "load: spawning server instance with name=<model> on port 65444"  → lines after that,
//   from that port ("[65444] …") or from the router itself.
function linesForModel(logText, model) {
  const lines = String(logText || '').split(/\r?\n/);
  if (!model) return lines.slice(-200);
  let start = -1;
  let port = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /spawning server instance with name=(\S+) on port (\d+)/.exec(lines[i]);
    if (m && m[1] === model) { start = i; port = m[2]; break; }
  }
  if (start < 0) return lines.slice(-200);
  return lines.slice(start).filter((l) => !/^\[\d+\]/.test(l) || l.startsWith(`[${port}]`));
}

// Log text + model name → plain message, or '' when nothing we know is in there.
function diagnose(logText, model) {
  const shown = String(model || 'This model').replace(/^llamacpp:/i, '');
  for (const line of linesForModel(logText, model).reverse()) {
    if (HARMLESS.test(line)) continue;
    for (const r of RULES) {
      const m = r.re.exec(line);
      if (m) return r.msg(m, shown);
    }
  }
  return '';
}

// Why did llama-server itself quit? Its error lines look like
//   "0.00.173.919 E srv  server_run_r: failed to initialize router models: error: '…' does not exist"
// We show the newest one without the time and function name. '' = no error line.
function serverReason(logText) {
  for (const line of String(logText || '').split(/\r?\n/).reverse()) {
    if (HARMLESS.test(line)) continue;
    const m = /^(?:[\d.]+\s+)?E\s+(?:\S+\s+)?(?:\w+:\s+)?(.+)$/.exec(line.trim());
    if (m) return m[1].trim().slice(0, 300);
  }
  return '';
}

// Only the end of the log: it grows over a long day.
function readTail(file, bytes = 256 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, bytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

// Does this error look like "the model didn't load"? (Not: stopped, timed out, a tool failed.)
const LOAD_FAIL = /failed to load|model.*not found|not found.*model|unknown model|answered 5\d\d|exited with status/i;

// The error a chat ended with → a plain message. Leaves other errors alone.
//   explain(err, { model: 'unsloth/…:Q4_K_XL', logFile: '…\\llama-server.log' })
function explain(err, { model, logFile } = {}) {
  const text = String(err?.message || err || '');
  if (err?.cloud || !LOAD_FAIL.test(text)) return text; // a cloud service's error has nothing to do with llama.cpp's log
  const why = logFile ? diagnose(readTail(logFile), String(model || '').replace(/^llamacpp:/i, '')) : '';
  if (why) return why;
  if (/model.*not found|not found.*model/i.test(text)) {
    return `${model || 'That model'} isn't in llama.cpp's list. It may not be downloaded yet, or its folder has no .gguf file. Pick another one, or download it in Settings → 🦙 Models.`;
  }
  return text;
}

module.exports = { diagnose, explain, linesForModel, readTail, serverReason, UPDATE_LLAMA };
