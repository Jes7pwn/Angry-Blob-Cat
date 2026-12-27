// images.js
// ------------------------------------------------------------
// 🎨 Image generation with ComfyUI (a free program that runs image
// models on YOUR graphics card). llama.cpp only does text and
// pictures-in, so the cat hands drawing jobs to ComfyUI.
//
//   you: "draw a grumpy cat in a wizard hat"
//     │
//     ▼  gpt-oss calls the draw_image tool
//   1. unload gpt-oss from the graphics card (makes room)
//   2. build a workflow (built-in Z-Image Turbo, or your own file)
//   3. POST it to ComfyUI  /prompt          -> get a "prompt_id"
//   4. ask every second    /history/<id>    -> done yet? which files?
//   5. download the picture /view?filename=...
//   6. save it in your pictures folder and show it in the chat
//   7. tell ComfyUI to let go of the graphics card again (/free)
//
// ComfyUI's "API format" workflow is a list of boxes (nodes):
//   { "27": { class_type: "CLIPTextEncode", inputs: { text: "...", clip: ["30", 0] } }, ... }
// ["30", 0] is a wire: "output 0 of node 30".
// ------------------------------------------------------------

const fs = require('fs');
const modelLog = require('./local/model-log');
const path = require('path');
const crypto = require('crypto');

let ctx = {
  settings: null,                 // settings.js
  picturesPath: () => '',         // Windows "Pictures" folder
  unloadChatModel: async () => {},// makes llama.cpp let go of the graphics card
  getSignal: () => null,          // the Stop button
  onImages: () => {},             // shows finished pictures in the chat
  resolveImage: () => null,       // attachment id / "last" -> { path, width, height }
  jobState: () => {}              // (true) when ComfyUI starts a job, (false) when it ends
};
function configure(options) { ctx = { ...ctx, ...options }; }

const cfg = () => ctx.settings.load().images;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The 3 Z-Image Turbo files (from ComfyUI's own template).
const ZIMAGE = {
  unet: 'z_image_turbo_bf16.safetensors', // folder: models/diffusion_models (11.5 GB)
  clip: 'qwen_3_4b.safetensors',          // folder: models/text_encoders   (7.5 GB)
  vae: 'ae.safetensors'                   // folder: models/vae             (0.3 GB)
};

// Ports ComfyUI uses: the Desktop app normally 8000, the portable version 8188.
const COMMON_PORTS = ['http://127.0.0.1:8000', 'http://127.0.0.1:8188'];

// Only addresses on this PC: pictures never go to someone else's server by accident.
function cleanUrl(url) {
  url = String(url || '').trim().replace(/\/+$/, '') || COMMON_PORTS[0];
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error('The ComfyUI address must be on this PC, like http://127.0.0.1:8000');
  }
  return url;
}

async function comfy(pathname, options = {}, base = cleanUrl(cfg().comfyUrl)) {
  const res = await fetch(base + pathname, { ...options, signal: AbortSignal.timeout(options.timeout || 15000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ComfyUI said ${res.status}: ${body.slice(0, 300)}`);
  }
  return res;
}

const notRunning = (err) => /fetch failed|ECONNREFUSED|timeout|aborted/i.test(`${err.message} ${err.cause?.message || ''}`);

// ---------- Settings -> "Test connection" ----------
// Tries your address, then the usual ports. Also checks the 3 model files.
// Returns { ok, url, text, lines: [...] }
async function test(url) {
  const tries = [...new Set([cleanUrl(url), ...COMMON_PORTS])];
  for (const base of tries) {
    let stats;
    try { stats = await (await comfy('/system_stats', { timeout: 3000 }, base)).json(); } catch { continue; }
    const gpu = stats.devices?.[0];
    const vram = gpu?.vram_total ? ` · ${Math.round(gpu.vram_total / 1024 ** 3)} GB VRAM` : '';
    const lines = [`✅ ComfyUI is running at ${base}${gpu ? ` (${gpu.name.replace(/^cuda:\d+\s*/, '').split(' : ')[0].trim()}${vram})` : ''}`];
    let missing = 0;
    if (!cfg().workflow) {
      const checks = [['diffusion_models', ZIMAGE.unet], ['text_encoders', ZIMAGE.clip], ['vae', ZIMAGE.vae]];
      for (const [folder, file] of checks) {
        let have = [];
        try { have = await (await comfy(`/models/${folder}`, { timeout: 4000 }, base)).json(); } catch { /* older ComfyUI */ }
        const found = have.some((f) => path.basename(String(f)) === file);
        if (!found) missing++;
        lines.push(`${found ? '✅' : '❌'} ${file}  (models\\${folder})`);
      }
    } else {
      lines.push(`📄 Using your workflow: ${path.basename(cfg().workflow)}`);
    }
    const moved = base !== cleanUrl(url) ? ` Found it on a different port, so I switched the address to ${base}.` : '';
    return { ok: missing === 0, url: base, lines, text: missing ? `${missing} model file(s) missing. See the README, "Images" steps 4-6.${moved}` : `Ready to draw!${moved}` };
  }
  return { ok: false, url: cleanUrl(url), lines: ['❌ ComfyUI isn\'t answering.'],
    text: 'Start the ComfyUI app and wait until its window shows the canvas, then Test again. (Desktop app port: 8000, portable: 8188.)' };
}

// ---------- The workflow ----------

// Built-in Z-Image Turbo workflow (same wiring as ComfyUI's template):
//
//   UNETLoader ─► ModelSamplingAuraFlow ─┐
//   CLIPLoader ─► CLIPTextEncode ─┬──────┼─► KSampler ─► VAEDecode ─► SaveImage
//                                 └► ConditioningZeroOut (negative)   ▲
//   EmptySD3LatentImage (size, count) ───┘          VAELoader ────────┘
function zImageWorkflow({ prompt, width, height, count }) {
  return {
    28: { class_type: 'UNETLoader', inputs: { unet_name: ZIMAGE.unet, weight_dtype: 'default' } },
    30: { class_type: 'CLIPLoader', inputs: { clip_name: ZIMAGE.clip, type: 'lumina2', device: 'default' } },
    29: { class_type: 'VAELoader', inputs: { vae_name: ZIMAGE.vae } },
    11: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['28', 0], shift: 3 } },
    27: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['30', 0] } },
    33: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['27', 0] } },
    13: { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: count } },
    3: {
      class_type: 'KSampler',
      inputs: {
        model: ['11', 0], positive: ['27', 0], negative: ['33', 0], latent_image: ['13', 0],
        seed: crypto.randomInt(0, 2 ** 47), steps: 8, cfg: 1, sampler_name: 'res_multistep', scheduler: 'simple', denoise: 1
      }
    },
    8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['29', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'angry-blob-cat' } }
  };
}

// ---------- 🖼️ Changing a picture you sent (image-to-image) ----------
//
// Same model, but instead of starting from random noise it starts from
// YOUR picture, slightly "blurred into noise". strength decides how much:
//
//   0.3 ── small touch-ups (colors, lighting, details), same layout
//   0.6 ── new version: same idea and layout, new look      (default)
//   0.85 ─ loose remake: only the rough shapes and colors stay
//
//   LoadImage ─► ImageScale ─► VAEEncode ─► RepeatLatentBatch ─┐
//   (your picture, uploaded to ComfyUI)                         ▼
//   ...same model, prompt and sampler as above... ─► KSampler (denoise = strength) ─► VAEDecode ─► SaveImage
function zImageEditWorkflow({ prompt, width, height, count, imageName, strength }) {
  const wf = zImageWorkflow({ prompt, width, height, count });
  delete wf[13]; // no empty canvas: we start from your picture
  wf[40] = { class_type: 'LoadImage', inputs: { image: imageName } };
  wf[41] = { class_type: 'ImageScale', inputs: { image: ['40', 0], upscale_method: 'lanczos', width, height, crop: 'center' } };
  wf[42] = { class_type: 'VAEEncode', inputs: { pixels: ['41', 0], vae: ['29', 0] } };
  wf[43] = { class_type: 'RepeatLatentBatch', inputs: { samples: ['42', 0], amount: count } };
  wf[3].inputs.latent_image = ['43', 0];
  wf[3].inputs.denoise = strength;
  return wf;
}

// Keep the picture's shape (portrait/landscape) at about 1 megapixel,
// rounded to multiples of 16 (what the model likes).
function editSize(w, h) {
  if (!w || !h) return [1024, 1024];
  const scale = Math.sqrt((1024 * 1024) / (w * h));
  const r16 = (n) => Math.max(256, Math.min(2048, Math.round((n * scale) / 16) * 16));
  return [r16(w), r16(h)];
}

// Send your picture to ComfyUI's input folder. Returns the name ComfyUI uses.
async function uploadImage(file) {
  const form = new FormData();
  const name = `angry-blob-cat-${path.basename(file)}`;
  form.append('image', new Blob([fs.readFileSync(file)]), name);
  form.append('overwrite', 'true');
  const res = await comfy('/upload/image', { method: 'POST', body: form, timeout: 60000 });
  const info = await res.json();
  return info.subfolder ? `${info.subfolder}/${info.name}` : info.name;
}

// Your own workflow + a picture: put the picture in its "Load Image" box.
function fillEditWorkflow(wf, { imageName, strength }) {
  const load = Object.values(wf).find((n) => n.class_type === 'LoadImage');
  if (!load) throw new Error('Your custom workflow has no "Load Image" box, so it can\'t change pictures. Add one (and VAE Encode), then Export (API) again, or clear the custom workflow to use the built-in one.');
  load.inputs.image = imageName;
  for (const node of Object.values(wf)) {
    if (/KSampler/.test(node.class_type || '') && typeof node.inputs?.denoise === 'number') node.inputs.denoise = strength;
  }
  return wf;
}

// Your own workflow file (Workflow → Export (API) in ComfyUI), for other models.
function loadWorkflowFile(file) {
  let wf;
  try { wf = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    throw new Error(`Couldn't read the workflow file: ${err.message}`);
  }
  if (Array.isArray(wf.nodes)) {
    throw new Error('That workflow was saved in the normal format. In ComfyUI use Workflow → Export (API) and choose that file instead.');
  }
  return wf;
}

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string';

// Where does the prompt go in a custom workflow?
//   a) any text that contains %prompt%
//   b) the text box wired into the sampler's "positive" input
//   c) the first CLIPTextEncode text box
function findPromptNode(wf) {
  for (const [id, node] of Object.entries(wf)) {
    for (const [key, val] of Object.entries(node.inputs || {})) {
      if (typeof val === 'string' && val.includes('%prompt%')) return { id, key, placeholder: true };
    }
  }
  for (const node of Object.values(wf)) {
    const pos = node.inputs?.positive || node.inputs?.conditioning;
    if (!isLink(pos)) continue;
    let id = pos[0];
    for (let hops = 0; hops < 6 && wf[id]; hops++) {
      const inputs = wf[id].inputs || {};
      const textKey = ['text', 'prompt', 'text_g'].find((k) => typeof inputs[k] === 'string');
      if (textKey) return { id, key: textKey };
      const next = Object.values(inputs).find(isLink);
      if (!next) break;
      id = next[0];
    }
  }
  for (const [id, node] of Object.entries(wf)) {
    if (/TextEncode/i.test(node.class_type || '') && typeof node.inputs?.text === 'string') return { id, key: 'text' };
  }
  return null;
}

function fillWorkflow(wf, { prompt, width, height, count }) {
  const spot = findPromptNode(wf);
  if (!spot) throw new Error('Couldn\'t find the prompt box in your workflow. In ComfyUI, type %prompt% in the prompt box, then Export (API) again.');
  const inputs = wf[spot.id].inputs;
  inputs[spot.key] = spot.placeholder ? inputs[spot.key].replace(/%prompt%/g, prompt) : prompt;
  for (const node of Object.values(wf)) {
    const inp = node.inputs || {};
    for (const k of ['seed', 'noise_seed']) if (typeof inp[k] === 'number') inp[k] = crypto.randomInt(0, 2 ** 47);
    if (/Latent/i.test(node.class_type || '') && typeof inp.width === 'number' && typeof inp.height === 'number') {
      inp.width = width;
      inp.height = height;
      if (typeof inp.batch_size === 'number') inp.batch_size = count;
    }
  }
  return wf;
}

function buildWorkflow(job) {
  const file = cfg().workflow;
  if (job.imageName) {
    return file ? fillEditWorkflow(fillWorkflow(loadWorkflowFile(file), job), job) : zImageEditWorkflow(job);
  }
  return file ? fillWorkflow(loadWorkflowFile(file), job) : zImageWorkflow(job);
}

// ---------- Making the picture ----------

const SIZES = { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832], wide: [1344, 768] };

function saveDir() {
  const dir = cfg().saveFolder || path.join(ctx.picturesPath(), 'Angry Blob Cat');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Is this file one of our saved pictures? (Open/Copy buttons only work on those.)
function isOurPicture(file) {
  const rel = path.relative(path.resolve(saveDir()), path.resolve(String(file)));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && /\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(file);
}

// Returns { files: [saved paths], dataUrls: [...], seconds }
// from_image: an attached picture's id (like "img_1a2b"), or "last" = the
// newest picture you sent or I drew. strength: 0.1-1 (see above).
// Tell main.js while ComfyUI is busy (so the chat model can move to RAM in "auto" mode).
async function generate(...args) {
  ctx.jobState(true);
  try { return await generateNow(...args); } finally { ctx.jobState(false); }
}

async function generateNow({ prompt, size = 'square', count = 1, from_image: fromImage, strength }, onProgress = () => {}) {
  prompt = String(prompt || '').trim();
  if (!prompt) throw new Error('Say what to draw.');
  let [width, height] = SIZES[size] || SIZES.square;
  count = Math.min(4, Math.max(1, Math.round(Number(count) || 1)));
  const signal = ctx.getSignal();

  // Starting from a picture? Find it first (before waking up the graphics card).
  let source = null;
  if (fromImage) {
    source = ctx.resolveImage(String(fromImage));
    if (!source) throw new Error(`I can't find the picture "${fromImage}". Attach it again with 📎 (or paste it), then ask.`);
    [width, height] = editSize(source.width, source.height);
    strength = Math.min(1, Math.max(0.1, Number(strength) || 0.6));
  }

  // Is ComfyUI there at all? (A clear message beats a long wait.)
  try { await comfy('/system_stats', { timeout: 4000 }); } catch (err) {
    if (notRunning(err)) throw new Error('ComfyUI isn\'t running. Start the ComfyUI app, then ask again. (Check the address in Settings → Services → 🎨 Images.)');
    throw err;
  }
  const imageName = source ? await uploadImage(source.path) : '';
  const wf = buildWorkflow({ prompt, width, height, count, imageName, strength });

  // Make room on the graphics card: the chat model steps aside while drawing.
  if (cfg().freeVram) await ctx.unloadChatModel().catch(() => {});

  modelLog.write('COMFYUI JOB SENT', 'picture', 'ComfyUI loads its own model now');
  const res = await fetch(cleanUrl(cfg().comfyUrl) + '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: wf, client_id: 'angry-blob-cat' }),
    signal: AbortSignal.timeout(15000)
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok || !answer.prompt_id) {
    const errs = JSON.stringify(answer.node_errors || answer.error || {});
    const missingModel = /value_not_in_list|not in list/i.test(errs);
    throw new Error(missingModel
      ? 'ComfyUI can\'t find the model files. Check Settings → Services → 🎨 Images → Test, and see the README "Images" steps.'
      : `ComfyUI didn't accept the job: ${errs.slice(0, 300)}`);
  }
  const id = answer.prompt_id;

  // Wait for it (up to 5 minutes; the very first picture is slowest because the model loads).
  const started = Date.now();
  let entry = null;
  while (Date.now() - started < 300000) {
    await sleep(1000);
    if (signal?.aborted) {
      comfy('/interrupt', { method: 'POST' }).catch(() => {});
      const e = new Error('Stopped'); e.name = 'AbortError'; throw e;
    }
    onProgress(Math.round((Date.now() - started) / 1000));
    const hist = await (await comfy(`/history/${encodeURIComponent(id)}`)).json();
    entry = hist[id];
    if (entry?.status?.status_str === 'error') {
      const msg = (entry.status.messages || []).find((m) => m[0] === 'execution_error')?.[1]?.exception_message;
      throw new Error(/out of memory|OOM/i.test(msg || '')
        ? 'The graphics card ran out of memory. Close games or other AI apps, or ask for 1 picture at a time.'
        : `ComfyUI hit an error: ${msg || 'unknown'}`);
    }
    if (entry?.status?.completed || (entry?.outputs && Object.keys(entry.outputs).length)) break;
  }
  if (!entry?.outputs) throw new Error('ComfyUI took longer than 5 minutes. It may still finish; check its output folder.');

  // Download every finished picture and save a copy.
  const files = [];
  const dataUrls = [];
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'image';
  for (const out of Object.values(entry.outputs)) {
    for (const img of out.images || []) {
      if (img.type === 'temp') continue; // previews, not the final picture
      const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
      const buf = Buffer.from(await (await comfy(`/view?${q}`, { timeout: 60000 })).arrayBuffer());
      const ext = (path.extname(img.filename) || '.png').toLowerCase();
      const file = path.join(saveDir(), `${stamp}-${slug}${files.length ? `-${files.length + 1}` : ''}${ext}`);
      fs.writeFileSync(file, buf);
      files.push(file);
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : ext.slice(1);
      dataUrls.push(`data:image/${mime};base64,${buf.toString('base64')}`);
    }
  }
  if (!files.length) throw new Error('ComfyUI finished but made no picture. Does your workflow end with a "Save Image" node?');

  // Give the graphics card back to the chat model.
  if (cfg().freeVram) {
    modelLog.write('COMFYUI UNLOAD ASKED', 'picture model', 'the picture is done');
    comfy('/free', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {});
  }
  const result = { files, dataUrls, seconds: Math.round((Date.now() - started) / 1000) };
  // onImages can hand back an id for the new picture, so it can be changed again.
  const shown = ctx.onImages({ ...result, prompt, width, height });
  result.imageId = shown?.imageId || '';
  return result;
}

module.exports = { configure, comfy, notRunning, uploadImage, loadWorkflowFile, test, generate, isOurPicture, saveDir, zImageWorkflow, zImageEditWorkflow, editSize, fillWorkflow, fillEditWorkflow, findPromptNode, cleanUrl, SIZES, ZIMAGE };
