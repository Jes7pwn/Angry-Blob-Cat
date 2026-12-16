// attach.js
// ------------------------------------------------------------
// 📎 Attaching files to your next message, three ways:
//
//   1. click 📎            -> pick files (you can pick several)
//   2. drag files onto the chat window
//   3. Ctrl+V a picture   (a screenshot, or "Copy image" in a browser)
//
//   file ─► main.js (attachments.js) reads it and keeps a copy
//        ─► a chip appears above the typing box:  [🐍 game.py 2 KB ✕]
//        ─► Send: the chips go with your message
//
// Pictures are shrunk here first (max 1536 px on the long side), because
// a huge photo is slow for the vision model and ComfyUI and adds nothing.
// ------------------------------------------------------------

(() => {
  const MAX_SIDE = 1536;
  const ICONS = { py: '🐍', pdf: '📕', docx: '📝', js: '🟨', ts: '🟦', json: '🧾', csv: '📊', md: '📃', html: '🌐', ipynb: '📓' };
  let pending = []; // attachments waiting for the next Send: { id, name, kind, size, thumb? }
  let tray;
  let onChange = () => {};

  const sizeText = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const iconFor = (a) => (a.kind === 'image' ? '🖼️' : ICONS[a.name.split('.').pop().toLowerCase()] || '📄');

  // Read a Blob/File into a data URL (blob: links aren't allowed by the page's safety rules).
  const toDataUrl = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Couldn\'t read that picture.'));
    r.readAsDataURL(blob);
  });

  // Shrink a picture to MAX_SIDE and turn it into a PNG (or JPEG for big photos).
  async function shrink(dataUrl) {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
    let out = canvas.toDataURL('image/png');
    if (out.length > 6 * 1024 * 1024) out = canvas.toDataURL('image/jpeg', 0.9); // photos: much smaller as JPEG
    // A small preview for the chip and the chat bubble.
    const t = Math.min(1, 160 / Math.max(width, height));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(width * t));
    small.height = Math.max(1, Math.round(height * t));
    small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
    return { dataUrl: out, width, height, thumb: small.toDataURL('image/jpeg', 0.8) };
  }

  async function addImageData(name, dataUrl) {
    const pic = await shrink(dataUrl);
    const entry = await window.assistant.attachImage({ name, dataUrl: pic.dataUrl, width: pic.width, height: pic.height });
    if (entry.error) throw new Error(entry.error);
    pending.push({ ...entry, thumb: pic.thumb });
  }

  // A file on your PC (from 📎 or drag & drop).
  async function addPath(filePath) {
    const r = await window.assistant.attachFile(filePath);
    if (r.error) throw new Error(r.error);
    if (r.image) return addImageData(r.name, r.image); // pictures come back to be shrunk here
    pending.push(r);
  }

  async function addBlob(blob, name) {
    if (!/^image\//.test(blob.type)) throw new Error('Only pictures can be pasted. Use 📎 for other files.');
    await addImageData(name || `pasted-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`, await toDataUrl(blob));
  }

  // Run an add, show a busy chip meanwhile, and report problems.
  async function run(label, job) {
    const busy = { id: `busy-${Math.random()}`, name: `${label}…`, kind: 'busy', size: 0 };
    pending.push(busy);
    draw();
    try { await job(); } catch (err) { window.attach.onError?.(err.message || String(err)); }
    pending = pending.filter((a) => a !== busy);
    draw();
  }

  function draw() {
    if (!tray) return;
    tray.replaceChildren();
    tray.hidden = pending.length === 0;
    for (const a of pending) {
      const chip = document.createElement('span');
      chip.className = `attach-chip${a.kind === 'busy' ? ' busy' : ''}`;
      chip.title = a.note || a.name;
      if (a.thumb) {
        const img = document.createElement('img');
        img.src = a.thumb;
        img.alt = '';
        chip.append(img);
      } else {
        chip.append(document.createTextNode(a.kind === 'busy' ? '⏳ ' : `${iconFor(a)} `));
      }
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = a.name;
      chip.append(name);
      if (a.kind !== 'busy') {
        const info = document.createElement('small');
        info.textContent = a.pages ? `${a.pages} p.` : sizeText(a.size);
        if (a.note) info.textContent += ' ⚠️';
        const x = document.createElement('button');
        x.type = 'button';
        x.textContent = '✕';
        x.title = 'Remove';
        x.addEventListener('click', () => { pending = pending.filter((p) => p !== a); draw(); });
        chip.append(info, x);
      }
      tray.append(chip);
    }
    onChange(pending.length);
  }

  window.attach = {
    // tray: where chips go; dropZone: where files can be dropped; button: 📎
    setup({ trayEl, dropZone, button, pasteTarget, changed }) {
      tray = trayEl;
      onChange = changed || onChange;
      button?.addEventListener('click', async () => {
        const paths = await window.assistant.attachPick();
        for (const p of paths || []) await run('Reading', () => addPath(p));
      });

      // Drag & drop: show a glow while a file is over the window.
      let depth = 0;
      dropZone.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth++; dropZone.classList.add('dropping'); } });
      dropZone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) dropZone.classList.remove('dropping'); });
      dropZone.addEventListener('dragover', (e) => { e.preventDefault(); });
      dropZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        depth = 0;
        dropZone.classList.remove('dropping');
        for (const file of [...(e.dataTransfer?.files || [])]) {
          const p = window.assistant.pathForFile(file);
          await run('Reading', () => (p ? addPath(p) : addBlob(file, file.name)));
        }
      });

      // Ctrl+V a picture into the typing box.
      pasteTarget?.addEventListener('paste', async (e) => {
        const items = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && /^image\//.test(i.type));
        if (!items.length) return; // normal text paste
        e.preventDefault();
        for (const item of items) await run('Adding picture', () => addBlob(item.getAsFile()));
      });
    },
    // The attachments for this message, then empty the tray.
    take() {
      const list = pending.filter((a) => a.kind !== 'busy');
      pending = pending.filter((a) => a.kind === 'busy');
      draw();
      return list;
    },
    // Put files back in the tray (a queued message that went back to the typing box).
    putBack(list) {
      pending.unshift(...list);
      draw();
    },
    count: () => pending.filter((a) => a.kind !== 'busy').length,
    isBusy: () => pending.some((a) => a.kind === 'busy'),
    // Show what was attached inside your chat bubble.
    renderList(container, list) {
      const box = document.createElement('div');
      box.className = 'attached';
      for (const a of list) {
        const item = document.createElement('span');
        item.className = 'attach-chip sent';
        item.title = a.name;
        if (a.thumb) {
          const img = document.createElement('img');
          img.src = a.thumb;
          img.alt = a.name;
          item.append(img);
        } else {
          item.append(document.createTextNode(`${iconFor(a)} ${a.name}`));
        }
        box.append(item);
      }
      container.prepend(box);
    },
    onError: null
  };
})();
