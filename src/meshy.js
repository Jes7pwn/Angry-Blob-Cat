// meshy.js
// ------------------------------------------------------------
// ☁️ Meshy AI: turn words or a picture into a 3D model.
//
// Meshy is a CLOUD service that costs credits, so (like the Claude model)
// it is opt-in: off until you turn it on AND save your Meshy key
// (encrypted on disk in meshy-key.bin, never in settings.json).
//
//   "make me a cute robot"             "turn this photo into 3D"
//        │                                   │
//        ▼                                   ▼
//   meshy_text_to_3d (asks Yes/No:       meshy_image_to_3d (asks Yes/No:
//   "this spends Meshy credits")         "this uploads your picture")
//        │                                   │
//        └───────────► api.meshy.ai ◄────────┘
//                         │  wait 1-5 minutes (checks every few seconds)
//                         ▼
//   download the .glb into your 3D folder (Documents\Angry Blob Cat 3D)
//        ├─► 🧊 opens in the cat's 3D viewer
//        ├─► 🖼️ its thumbnail shows in the chat
//        └─► blender_import can bring it into Blender to change it
//
// If waiting takes too long, the job keeps going at Meshy: meshy_check
// picks it up again (we never start a second, paid job by ourselves).
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');

const API = 'https://api.meshy.ai/openapi/v2';
const MAX_WAIT_MS = 10 * 60 * 1000;     // then hand back the task id for meshy_check
const MAX_PROMPT = 800;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

let ctx = {
  getKey: () => '',                     // providers.readKey('meshy')
  folder: () => path.join(os.homedir(), 'Documents', 'Angry Blob Cat 3D'),
  checkPath: (p) => p,                  // pc.checkPath for pictures you send
  show: null,                           // preview3d.showFile
  onPicture: null,                      // (file, caption) shows the thumbnail in the chat
  getSignal: () => null,                // the chat's Stop button
  fetch: (...a) => fetch(...a),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms))
};
function configure(c) { ctx = { ...ctx, ...c }; }

function workFolder() {
  const dir = ctx.folder();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ---------- 🌐 Talking to Meshy ----------
async function api(method, route, body) {
  const key = ctx.getKey();
  if (!key) throw new Error('no Meshy key saved yet. Get one at https://www.meshy.ai/developers/keys and paste it in Settings → Services → ☁️ Meshy.');
  const res = await ctx.fetch(`${API}${route}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: ctx.getSignal() || undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const why = data?.message || text.slice(0, 300) || res.statusText;
    if (res.status === 401) throw new Error(`Meshy says the key is wrong (${why}). Paste a new key in Settings → Services → ☁️ Meshy.`);
    if (res.status === 402) throw new Error(`not enough Meshy credits (${why}). meshy_balance shows what's left.`);
    if (res.status === 429) throw new Error(`Meshy is busy or you have too many jobs running (${why}). Try again in a minute.`);
    throw new Error(`Meshy answered ${res.status}: ${why}`);
  }
  const retry = Number(res.headers?.get?.('retry-after'));
  return { data, retryAfter: Number.isFinite(retry) && retry > 0 ? retry : 5 };
}

const slug = (text) => String(text || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'model';

async function download(url, file) {
  const res = await ctx.fetch(url, { signal: ctx.getSignal() || undefined });
  if (!res.ok) throw new Error(`could not download the model (${res.status}). The link lasts 3 days after the job finishes.`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

// Wait for a job, then download and show it.
async function finish(id, { name, firstWait = 5 } = {}) {
  const started = Date.now();
  let wait = firstWait;
  let task = null;
  for (;;) {
    await ctx.sleep(Math.min(30, Math.max(2, wait)) * 1000);
    const got = await api('GET', `/tasks/${encodeURIComponent(id)}`);
    task = got.data;
    wait = got.retryAfter;
    if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(task?.status)) break;
    if (Date.now() - started > MAX_WAIT_MS) {
      return `Meshy is still working on it (${task?.progress ?? 0}% done). It keeps going on Meshy's side: ` +
        `call meshy_check with task_id "${id}" in a few minutes. Do NOT start a new job (that would spend credits again).`;
    }
  }
  if (task.status !== 'SUCCEEDED') {
    return `Meshy could not make it (${task.status}): ${task.task_error?.message || 'no reason given'}.`;
  }
  const urls = task.output?.model_urls || {};
  const url = urls.glb || Object.values(urls)[0];
  if (!url) return `Meshy finished, but sent no model file. Task id: ${id}.`;
  const ext = urls.glb ? 'glb' : (Object.keys(urls)[0] || 'glb');
  const base = `meshy-${slug(name || task.input?.prompt || task.type)}-${String(id).slice(0, 8)}`;
  const file = await download(url, path.join(workFolder(), `${base}.${ext}`));

  const lines = [`Meshy made the model${task.consumed_credits != null ? ` (used ${task.consumed_credits} credits)` : ''}.`,
    `Saved: ${file}${task.output?.face_count ? ` (${task.output.face_count} faces)` : ''}`];
  if (task.output?.thumbnail_url && ctx.onPicture) {
    try {
      const thumb = await download(task.output.thumbnail_url, path.join(workFolder(), `${base}.png`));
      ctx.onPicture(thumb, name || 'Meshy model');
    } catch { /* the model matters more than its picture */ }
  }
  if (ctx.show) {
    try { lines.push(await ctx.show({ path: file, title: name || 'Meshy model' })); } catch (err) { lines.push(`(The 3D viewer did not open: ${err.message})`); }
  }
  lines.push('To change it, bring it into Blender with blender_import (if Blender is on).');
  return lines.join('\n');
}

// ---------- 🧰 Tools ----------

function textBody({ prompt, texture = true, texture_prompt, pbr = false, polycount }) {
  const p = String(prompt || '').trim();
  if (!p) throw new Error('say what to make in "prompt", like "a cute cartoon robot with round eyes".');
  if (p.length > MAX_PROMPT) throw new Error(`the prompt is too long (${p.length} characters, max ${MAX_PROMPT}).`);
  const body = { prompt: p, target_formats: ['glb'], should_texture: texture !== false };
  if (texture !== false && texture_prompt) body.texture_prompt = String(texture_prompt).slice(0, MAX_PROMPT);
  if (texture !== false && pbr) body.enable_pbr = true;
  const n = Number(polycount);
  if (Number.isFinite(n) && n > 0) { body.should_remesh = true; body.target_polycount = Math.round(Math.min(300000, Math.max(100, n))); }
  return body;
}

function imageBody({ path: p, texture = true, pbr = false }) {
  const full = readableImage(p);
  const type = IMAGE_TYPES[path.extname(full).toLowerCase()];
  if (!type) throw new Error(`Meshy takes .png .jpg .jpeg .webp pictures, not ${path.extname(full) || 'this file'}.`);
  const size = fs.statSync(full).size;
  if (size > MAX_IMAGE_BYTES) throw new Error(`that picture is ${(size / 1e6).toFixed(1)} MB; Meshy takes up to 20 MB.`);
  const body = { image_url: `data:${type};base64,${fs.readFileSync(full).toString('base64')}`, target_formats: ['glb'], should_texture: texture !== false };
  if (texture !== false && pbr) body.enable_pbr = true;
  return { body, full };
}

function readableImage(p) {
  const raw = String(p || '').trim().replace(/^"|"$/g, '');
  if (!raw) throw new Error('give the full path of the picture in "path".');
  const full = path.resolve(raw);
  const { isInside } = require('./local/safepath');
  if (isInside(workFolder(), full) && fs.existsSync(full)) return full;
  const ok = ctx.checkPath(full);
  if (!fs.existsSync(ok) || !fs.statSync(ok).isFile()) throw new Error(`"${raw}" is not a file.`);
  return ok;
}

const confirmText = ({ prompt }) => `☁️ Ask Meshy (cloud, uses your Meshy credits) to make a 3D model of:\n\n"${String(prompt || '').slice(0, 300)}"\n\nIt takes about 1-5 minutes.`;
const confirmImage = ({ path: p }) => `☁️ Upload this picture to Meshy (cloud, uses your Meshy credits) and turn it into a 3D model?\n\n${p}\n\nIt takes about 1-5 minutes.`;

async function textTo3d(args = {}) {
  const body = textBody(args);
  const { data, retryAfter } = await api('POST', '/text-to-3d', body);
  const id = data?.id || data?.result;
  if (!id) throw new Error('Meshy did not start the job (no task id came back).');
  return finish(id, { name: args.name || body.prompt, firstWait: retryAfter });
}

async function imageTo3d(args = {}) {
  const { body, full } = imageBody(args);
  const { data, retryAfter } = await api('POST', '/image-to-3d', body);
  const id = data?.id || data?.result;
  if (!id) throw new Error('Meshy did not start the job (no task id came back).');
  return finish(id, { name: args.name || path.basename(full, path.extname(full)), firstWait: retryAfter });
}

async function check({ task_id: id } = {}) {
  if (!id) throw new Error('give the task_id from the earlier answer.');
  return finish(String(id), { firstWait: 2 });
}

async function balance() {
  const { data } = await api('GET', '/balance');
  const when = data?.monthly_resets_at ? ` Monthly credits refresh on ${new Date(data.monthly_resets_at).toLocaleDateString()}.` : '';
  return `Meshy credits left: ${data?.balance ?? '?'} (monthly ${data?.monthly_credits ?? '?'}, kept ${data?.permanent_credits ?? '?'}).${when}`;
}

module.exports = { configure, textTo3d, imageTo3d, check, balance, textBody, imageBody, confirmText, confirmImage, slug, API };
