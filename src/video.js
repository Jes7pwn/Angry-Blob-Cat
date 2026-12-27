// video.js
// ------------------------------------------------------------
// 🎬 Short videos and GIFs with ComfyUI + Wan 2.2 (5B), on YOUR graphics card.
//
//   you: "animate my last picture: the cat waves and blinks"
//     │
//     ▼  gpt-oss calls animate_image
//   1. find the picture (or none = video from words only)
//   2. unload gpt-oss from the graphics card (same as drawing)
//   3. upload the picture to ComfyUI, build the Wan 2.2 workflow
//   4. wait (a few minutes) ─► download the .mp4 and the looping .webp
//   5. optional: turn the .webp into a .gif (sharp)
//   6. show it in the chat, save it in Pictures\Angry Blob Cat
//
// The built-in workflow (same wiring as ComfyUI's "Wan 2.2 5B" template):
//
//   UNETLoader ─► ModelSamplingSD3 (shift 8) ─────────────┐
//   CLIPLoader ─► CLIPTextEncode (+) and (−) ─────────────┼─► KSampler ─► VAEDecode ─┬► SaveAnimatedWEBP (loops, like a GIF)
//   VAELoader ─► Wan22ImageToVideoLatent ◄── LoadImage    │   20 steps, cfg 5        └► CreateVideo ─► SaveVideo (.mp4)
//               (size, frames, start picture) ────────────┘
//
// Model files (about 17 GB total; fits easily in the 3090's 24 GB):
//   models/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors
//   models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors
//   models/vae/wan2.2_vae.safetensors
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const images = require('./images');
const modelLog = require('./local/model-log');

let ctx = {
  settings: null,
  unloadChatModel: async () => {},
  getSignal: () => null,
  onVideo: () => {},          // shows the finished video in the chat
  resolveImage: () => null,   // "last" / attachment id -> { path, width, height }
  jobState: () => {},         // (true) while ComfyUI is rendering, then (false)
  captureIo: () => null,      // who asked (chat window or Discord), so the result goes back there
  onVideoError: () => {}      // a background video failed
};
function configure(c) { ctx = { ...ctx, ...c }; }

const cfg = () => ctx.settings.load().video;
const imgCfg = () => ctx.settings.load().images;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WAN = {
  unet: 'wan2.2_ti2v_5B_fp16.safetensors',
  clip: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan2.2_vae.safetensors'
};
const FPS = 24;
// The negative prompt from ComfyUI's own template (Wan was trained with Chinese
// negatives): oversaturated, static, blurry, subtitles, worst quality, extra fingers, ...
const NEGATIVE = '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走';

// Sizes must be multiples of 32. "fast" is about 4× quicker than "hd".
const SIZES = {
  fast: { landscape: [864, 480], portrait: [480, 864], square: [640, 640] },
  hd: { landscape: [1280, 704], portrait: [704, 1280], square: [960, 960] }
};
// Pick landscape/portrait/square from a picture's shape.
const shapeOf = (w, h) => (!w || !h ? 'landscape' : w / h > 1.2 ? 'landscape' : h / w > 1.2 ? 'portrait' : 'square');
// Wan wants 4n + 1 frames: 1 s = 25, 4 s = 97, 5 s = 121 (the most it's trained for).
const framesFor = (seconds) => Math.min(121, Math.max(17, Math.round((seconds * FPS) / 4) * 4 + 1));

function wanWorkflow({ prompt, width, height, length, imageName, mp4 = true, names = WAN }) {
  const wf = {
    37: { class_type: 'UNETLoader', inputs: { unet_name: names.unet, weight_dtype: 'default' } },
    38: { class_type: 'CLIPLoader', inputs: { clip_name: names.clip, type: 'wan', device: 'default' } },
    39: { class_type: 'VAELoader', inputs: { vae_name: names.vae } },
    48: { class_type: 'ModelSamplingSD3', inputs: { model: ['37', 0], shift: 8 } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['38', 0] } },
    7: { class_type: 'CLIPTextEncode', inputs: { text: NEGATIVE, clip: ['38', 0] } },
    55: { class_type: 'Wan22ImageToVideoLatent', inputs: { vae: ['39', 0], width, height, length, batch_size: 1 } },
    3: {
      class_type: 'KSampler',
      inputs: { model: ['48', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['55', 0],
        seed: crypto.randomInt(0, 2 ** 47), steps: 20, cfg: 5, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1 }
    },
    8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['39', 0] } },
    // Always works (core node for years): a looping animated .webp, plays like a GIF.
    60: { class_type: 'SaveAnimatedWEBP', inputs: { images: ['8', 0], filename_prefix: 'angry-blob-cat/video', fps: FPS, lossless: false, quality: 85, method: 'default' } }
  };
  if (imageName) {
    wf[56] = { class_type: 'LoadImage', inputs: { image: imageName } };
    wf[55].inputs.start_image = ['56', 0];
  }
  if (mp4) {
    // Newer ComfyUI: a real .mp4. If your ComfyUI is older (or these nodes
    // change), we quietly retry without them and you still get the .webp.
    wf[57] = { class_type: 'CreateVideo', inputs: { images: ['8', 0], fps: FPS } };
    wf[58] = { class_type: 'SaveVideo', inputs: { video: ['57', 0], filename_prefix: 'angry-blob-cat/video', format: 'auto', codec: 'auto', 'format.codec': 'auto' } };
  }
  return wf;
}

// Your own video workflow (Export (API) from ComfyUI), e.g. LTX-2:
// the prompt goes in %prompt% (or the positive text box), the picture in Load Image,
// and any "length" box gets the number of frames.
function customWorkflow(file, { prompt, width, height, length, imageName }) {
  const wf = images.fillWorkflow(images.loadWorkflowFile(file), { prompt, width, height, count: 1 });
  for (const node of Object.values(wf)) {
    const inp = node.inputs || {};
    if (typeof inp.length === 'number') inp.length = length;
    if (typeof inp.width === 'number' && typeof inp.height === 'number' && /Video|Latent/i.test(node.class_type || '')) { inp.width = width; inp.height = height; }
  }
  if (imageName) {
    const load = Object.values(wf).find((n) => n.class_type === 'LoadImage');
    if (!load) throw new Error('Your video workflow has no "Load Image" box, so it can\'t animate a picture. Ask for a video from words instead, or add one.');
    load.inputs.image = imageName;
  }
  return wf;
}

// Turn ComfyUI's "node_errors" into plain lines, like:
//   SaveVideo: Value not in list: codec: 'h264' not in ['auto']
function explainErrors(answer, wf) {
  const lines = [];
  for (const [id, e] of Object.entries(answer.node_errors || {})) {
    const type = e.class_type || wf?.[id]?.class_type || `node ${id}`;
    for (const x of e.errors || []) lines.push(`${type}: ${x.details || x.message || x.type}`);
  }
  if (!lines.length && answer.error) lines.push(answer.error.message || answer.error.type || JSON.stringify(answer.error));
  return lines;
}
const errorNodes = (answer, wf) => Object.entries(answer.node_errors || {}).map(([id, e]) => e.class_type || wf?.[id]?.class_type || '');

// ComfyUI wants the model name exactly as IT lists it, which includes any
// subfolder ("wan\\wan2.2_vae.safetensors"). Look the names up instead of guessing.
async function modelNames() {
  const names = { ...WAN };
  for (const [key, folder] of [['unet', 'diffusion_models'], ['clip', 'text_encoders'], ['vae', 'vae']]) {
    try {
      const list = await (await images.comfy(`/models/${folder}`, { timeout: 4000 })).json();
      const hit = list.find((f) => String(f).split(/[\\/]/).pop() === WAN[key]);
      if (hit) names[key] = hit;
    } catch { /* older ComfyUI: use the plain names */ }
  }
  return names;
}

// Send the job. If ComfyUI doesn't like the .mp4 nodes, try once more without them.
async function submit(build) {
  const send = async (wf) => {
    modelLog.write('COMFYUI JOB SENT', 'video', 'ComfyUI loads its own model now');
    const res = await fetch(`${images.cleanUrl(imgCfg().comfyUrl)}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: wf, client_id: 'angry-blob-cat' }), signal: AbortSignal.timeout(20000)
    });
    return { ok: res.ok, answer: await res.json().catch(() => ({})) };
  };
  let wf = build(true);
  let { ok, answer } = await send(wf);
  const failed = () => !ok || !answer.prompt_id;
  if (failed() && errorNodes(answer, wf).some((t) => /CreateVideo|SaveVideo/.test(t))) {
    wf = build(false);
    ({ ok, answer } = await send(wf));
  }
  if (failed()) {
    const lines = explainErrors(answer, wf);
    const modelProblem = lines.some((l) => /^(UNETLoader|CLIPLoader|VAELoader):/.test(l));
    throw new Error(modelProblem
      ? `ComfyUI can't find a Wan 2.2 model file:\n${lines.join('\n')}\nPut the files in ComfyUI's models folders (README → Videos).`
      : `ComfyUI didn't accept the video job:\n${lines.join('\n').slice(0, 600) || JSON.stringify(answer).slice(0, 300)}`);
  }
  return answer.prompt_id;
}

const saveDir = () => images.saveDir();

// Returns { files: { mp4, webp, gif }, seconds }
async function animate(...args) {
  ctx.jobState(true);
  try { return await animateNow(...args); } finally { ctx.jobState(false); }
}

// ⏳ Videos take minutes, so they render in the BACKGROUND: the tool answers
// right away, you keep chatting (in "auto" mode the chat model moves to RAM
// meanwhile), and the video pops into the chat when it's done.
//
//   animate_image ─► start() ─► "rendering…" (tool answers now)
//                       │
//                       └─(minutes later)─► onVideo ─► new chat message with the video
const background = { signal: null };
const jobs = new Map(); // id -> { prompt, controller, started }
let nextJob = 1;

function start(args) {
  if (jobs.size >= 2) throw new Error('Two videos are already rendering. Wait for one to finish (or cancel with video_cancel).');
  const id = nextJob++;
  const controller = new AbortController();
  const io = ctx.captureIo();
  const prompt = String(args.prompt || '').trim();
  jobs.set(id, { prompt, controller, started: Date.now() });
  // The signal is read once, synchronously, at the start of animateNow.
  background.signal = controller.signal;
  const run = animate(args);
  background.signal = null;
  run.then((r) => ctx.onVideo({ ...r, prompt, io, job: id }))
    .catch((err) => ctx.onVideoError(err, { prompt, io, job: id }))
    .finally(() => jobs.delete(id));
  return id;
}

function status() {
  return [...jobs].map(([id, j]) => ({ job: id, prompt: j.prompt, runningFor: `${Math.round((Date.now() - j.started) / 1000)} s` }));
}
function cancel({ job } = {}) {
  const list = job ? [...jobs].filter(([id]) => String(id) === String(job)) : [...jobs];
  if (!list.length) return 'No video is rendering.';
  for (const [, j] of list) j.controller.abort();
  return `Cancelled ${list.length} video${list.length === 1 ? '' : 's'}.`;
}

async function animateNow({ prompt, from_image: fromImage, seconds, shape, quality, gif } = {}, onProgress = () => {}) {
  prompt = String(prompt || '').trim();
  if (!prompt) throw new Error('Say what should happen in the video.');
  const v = cfg();
  const q = SIZES[quality] ? quality : v.quality in SIZES ? v.quality : 'fast';
  const length = framesFor(Number(seconds) || v.seconds || 4);
  const signal = background.signal || ctx.getSignal();

  let source = null;
  if (fromImage) {
    source = ctx.resolveImage(String(fromImage));
    if (!source) throw new Error(`I can't find the picture "${fromImage}". Attach it again with 📎 (or paste it), then ask.`);
  }
  const sh = ['landscape', 'portrait', 'square'].includes(shape) ? shape : source ? shapeOf(source.width, source.height) : 'landscape';
  const [width, height] = SIZES[q][sh];

  try { await images.comfy('/system_stats', { timeout: 4000 }); } catch (err) {
    if (images.notRunning(err)) throw new Error('ComfyUI isn\'t running. Start the ComfyUI app, then ask again.');
    throw err;
  }
  const imageName = source ? await images.uploadImage(source.path) : '';
  const job = { prompt, width, height, length, imageName, names: v.workflow ? WAN : await modelNames() };
  if (imgCfg().freeVram) await ctx.unloadChatModel().catch(() => {});
  const id = await submit((mp4) => (v.workflow ? customWorkflow(v.workflow, job) : wanWorkflow({ ...job, mp4 })));

  // Videos are slow: wait up to 20 minutes.
  const started = Date.now();
  let entry = null;
  while (Date.now() - started < 20 * 60000) {
    await sleep(2000);
    if (signal?.aborted) {
      images.comfy('/interrupt', { method: 'POST' }).catch(() => {});
      const e = new Error('Stopped'); e.name = 'AbortError'; throw e;
    }
    onProgress(Math.round((Date.now() - started) / 1000));
    entry = (await (await images.comfy(`/history/${encodeURIComponent(id)}`)).json())[id];
    if (entry?.status?.status_str === 'error') {
      const msg = (entry.status.messages || []).find((m) => m[0] === 'execution_error')?.[1]?.exception_message;
      throw new Error(/out of memory|OOM/i.test(msg || '')
        ? 'The graphics card ran out of memory. Close games or other AI apps, or use quality "fast" / fewer seconds.'
        : `ComfyUI hit an error: ${msg || 'unknown'}`);
    }
    if (entry?.status?.completed || (entry?.outputs && Object.keys(entry.outputs).length)) break;
  }
  if (!entry?.outputs) throw new Error('The video took longer than 20 minutes. It may still finish: check ComfyUI\'s output folder.');

  // Download every file ComfyUI made (.webp, .mp4, .gif from custom nodes...).
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'video';
  const files = {};
  for (const out of Object.values(entry.outputs)) {
    for (const list of Object.values(out)) {
      if (!Array.isArray(list)) continue;
      for (const f of list) {
        if (!f?.filename || f.type === 'temp') continue;
        const ext = path.extname(f.filename).toLowerCase().slice(1);
        if (!['mp4', 'webm', 'webp', 'gif'].includes(ext) || files[ext]) continue;
        const qs = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: f.type || 'output' });
        const buf = Buffer.from(await (await images.comfy(`/view?${qs}`, { timeout: 120000 })).arrayBuffer());
        const file = path.join(saveDir(), `${stamp}-${slug}.${ext}`);
        fs.writeFileSync(file, buf);
        files[ext] = file;
      }
    }
  }
  if (!Object.keys(files).length) throw new Error('ComfyUI finished but sent back no video. Does your workflow end with a Save Video / Save Animated WEBP node?');

  // 🎞️ GIF: from the looping .webp, shrunk to 480 px wide so it stays a sensible size.
  if ((gif ?? v.gif) && !files.gif && files.webp) {
    try { files.gif = await webpToGif(files.webp); } catch (err) { files.gifError = err.message; }
  }

  if (imgCfg().freeVram) {
    modelLog.write('COMFYUI UNLOAD ASKED', 'video model', 'the video is done');
    images.comfy('/free', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {});
  }
  const result = { files, seconds: Math.round((Date.now() - started) / 1000), frames: length, size: `${width}×${height}` };
  return result;
}

async function webpToGif(webpFile, width = 480) {
  const sharp = require('sharp');
  const out = webpFile.replace(/\.webp$/i, '.gif');
  await sharp(webpFile, { animated: true, limitInputPixels: false })
    .resize({ width, withoutEnlargement: true })
    .gif({ loop: 0, effort: 7 })
    .toFile(out);
  return out;
}

// For Settings → Images → Test: are the 3 video model files there?
async function checkModels(base) {
  if (cfg().workflow) return [`🎬 Using your video workflow: ${path.basename(cfg().workflow)}`];
  const lines = [];
  for (const [folder, file] of [['diffusion_models', WAN.unet], ['text_encoders', WAN.clip], ['vae', WAN.vae]]) {
    let have = [];
    try { have = await (await images.comfy(`/models/${folder}`, { timeout: 4000 }, base)).json(); } catch { /* older ComfyUI */ }
    const hit = have.find((f) => String(f).split(/[\\/]/).pop() === file);
    lines.push(`${hit ? '✅' : '➖'} 🎬 ${hit || file}  (models\\${folder}, only for videos)`);
  }
  return lines;
}

const configured = () => !!ctx.settings && cfg().enabled !== false;

module.exports = { configure, configured, animate, start, status, cancel, wanWorkflow, customWorkflow, framesFor, shapeOf, webpToGif, checkModels, WAN, SIZES };
