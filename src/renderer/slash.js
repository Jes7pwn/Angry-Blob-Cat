// slash.js
// ------------------------------------------------------------
// 🧩 The chat box's "/" menu and live highlighting.
//
//   ┌──────────────────────────────────────────────┐
//   │ 💬 /btw <question>  Side question…           │ ◄─ menu: shows while you type "/…"
//   │ 🪨 /caveman         Me talk short…           │    ↑ ↓ to move, Tab (or Enter) to pick, Esc to close
//   └──────────────────────────────────────────────┘
//   🧩 /btw: side question, not added to the chat   ◄─ hint line: what will happen
//   ┌──────────────────────────────────────────────┐
//   │ [/btw] what song is [playing]?               │ ◄─ highlights painted BEHIND the text:
//   └──────────────────────────────────────────────┘    purple = plugin, teal = wakes a tool, red = unknown /command
//
// How the highlight works: a <div> sits exactly behind the <textarea> with the
// same font and padding, holding the same text with <mark>s around the words.
// The textarea is see-through, so the marks show behind your typing.
// The words come from main.js (plugins:list), so they match what really picks the tools.
// ------------------------------------------------------------

(() => {
  const input = document.getElementById('input');
  const wrap = document.getElementById('inputWrap');
  const layer = document.getElementById('inputHl');
  const hint = document.getElementById('inputHint');
  const menu = document.getElementById('slashMenu');
  if (!input || !wrap || !layer) return;

  let data = { commands: [], services: [], tools: [] };
  let serviceRes = []; // [{ id, label, re }]
  let toolRe = null;
  let picked = 0;
  let items = [];

  const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const find = (name) => data.commands.find((c) => c.name === name);

  // Ask main.js for the commands and tool words (again after settings change or a new plugin file).
  async function refresh() {
    try { data = await window.assistant.listPlugins(); } catch { return; }
    serviceRes = (data.services || []).map((s) => {
      try { return { id: s.id, label: s.label, re: new RegExp(s.source, `${s.flags.replace('g', '')}g`) }; } catch { return null; }
    }).filter(Boolean);
    const names = (data.tools || []).filter((n) => /^[a-z0-9_]+$/i.test(n));
    toolRe = names.length ? new RegExp(`\\b(${names.join('|')})\\b`, 'g') : null;
    paint();
  }

  // "/name rest" at the very start ─► { name, args, end } (end = where the command word stops)
  function parse(text) {
    const m = /^\/([a-z0-9_-]*)/i.exec(text);
    if (!m) return null;
    return { name: m[1].toLowerCase(), end: m[0].length, rest: text.slice(m[0].length) };
  }

  // Every span to highlight: [start, end, kind, title]
  function spans(text) {
    const out = [];
    const cmd = parse(text);
    if (cmd && cmd.name) {
      const c = find(cmd.name);
      const typing = !/\s/.test(cmd.rest.charAt(0)) && cmd.rest === '' && !c && data.commands.some((x) => x.name.startsWith(cmd.name));
      out.push([0, cmd.end, c ? 'cmd' : typing ? 'cmd-partial' : 'bad', c ? `${c.emoji} ${c.description}` : 'Unknown command']);
    }
    const taken = (a, b) => out.some(([s, e]) => a < e && b > s);
    const scan = (re, kind, label) => {
      if (!re) return;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        const a = m.index; const b = a + m[0].length;
        if (!taken(a, b)) out.push([a, b, kind, label(m[0])]);
      }
    };
    scan(toolRe, 'tool', (w) => `🔧 tool ${w}`);
    for (const s of serviceRes) scan(s.re, 'tool', () => `🔧 wakes ${s.label}`);
    return out.sort((x, y) => x[0] - y[0]);
  }

  // Draw the marks behind the text and update the hint line.
  let lastPainted = null;
  function paint() {
    const text = input.value;
    lastPainted = text;
    const list = spans(text);
    let html = '';
    let at = 0;
    for (const [a, b, kind] of list) {
      html += esc(text.slice(at, a)) + `<mark class="hl-${kind}">${esc(text.slice(a, b))}</mark>`;
      at = b;
    }
    // A trailing space keeps the last empty line the same height as in the textarea.
    layer.innerHTML = `${html + esc(text.slice(at))} `;
    layer.scrollTop = input.scrollTop;

    // Hint line: what this message will do.
    const cmd = parse(text);
    const c = cmd && find(cmd.name);
    const woken = [...new Set(serviceRes.filter((s) => { s.re.lastIndex = 0; return s.re.test(text); }).map((s) => s.label))];
    const parts = [];
    if (c) {
      const state = c.mode === 'toggle' ? (c.on ? ' (now ON: type it again to switch off)' : ' (stays on until you type it again)') : '';
      parts.push(`<span class="hint-cmd">${esc(c.emoji)} /${esc(c.name)}</span> ${esc(c.description)}${esc(state)}`);
    } else if (cmd && cmd.name && !menuOpen()) {
      parts.push(`<span class="hint-bad">❓ /${esc(cmd.name)} isn't a command.</span> Type / to see the list.`);
    }
    if (woken.length && !(c && c.name === 'btw')) parts.push(`<span class="hint-tool">🔧 ${woken.map(esc).join(' · ')}</span>`);
    if (c && c.name === 'btw') parts.push('<span class="hint-tool">no tools, not saved in the chat</span>');
    hint.innerHTML = parts.join(' &nbsp; ');
    hint.hidden = !parts.length;
    drawMenu();
  }

  // ---------- the "/" menu ----------
  function menuOpen() { return !menu.hidden; }
  function drawMenu() {
    const cmd = parse(input.value);
    // Only while typing the command word itself (no space yet).
    if (!cmd || cmd.rest !== '' || input.selectionStart > cmd.end || document.activeElement !== input) { menu.hidden = true; return; }
    items = data.commands.filter((c) => c.name.startsWith(cmd.name));
    // Hide when the word already IS a command and it's the only match (nothing left to pick).
    if (!items.length || (items.length === 1 && items[0].name === cmd.name)) { menu.hidden = true; return; }
    picked = Math.min(picked, items.length - 1);
    menu.innerHTML = items.map((c, i) => `<div class="slash-item${i === picked ? ' picked' : ''}" data-i="${i}" role="option">
      <span class="slash-name">${esc(c.emoji)} /${esc(c.name)}${c.args ? ` <span class="slash-args">${esc(c.args)}</span>` : ''}</span>
      <span class="slash-what">${esc(c.description)}${c.builtin ? '' : ' <span class="slash-yours">yours</span>'}${c.on ? ' <span class="slash-on">ON</span>' : ''}</span>
    </div>`).join('');
    menu.hidden = false;
    menu.querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
  }
  function choose(i) {
    const c = items[i];
    if (!c) return;
    const cmd = parse(input.value);
    input.value = `/${c.name} ${cmd ? input.value.slice(cmd.end).trimStart() : ''}`;
    input.selectionStart = input.selectionEnd = c.name.length + 2;
    menu.hidden = true;
    input.focus();
    paint();
  }
  menu.addEventListener('mousedown', (e) => {
    const row = e.target.closest('.slash-item');
    if (!row) return;
    e.preventDefault(); // keep focus in the textarea
    choose(Number(row.dataset.i));
  });

  // Called first by renderer.js's keydown. Returns true when the menu used the key.
  function handleKey(e) {
    if (!menuOpen()) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      picked = (picked + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      drawMenu();
      e.preventDefault();
      return true;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      // Enter on a word that is already a whole command (e.g. "/short" with "/shorter" also listed) sends it.
      const cmd = parse(input.value);
      if (e.key === 'Enter' && cmd && find(cmd.name)) { menu.hidden = true; return false; }
      choose(picked);
      e.preventDefault();
      return true;
    }
    if (e.key === 'Escape') { menu.hidden = true; e.preventDefault(); return true; }
    return false;
  }

  // Keep the layer lined up with the textarea: same font, padding, border and size.
  function matchStyle() {
    const cs = getComputedStyle(input);
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRadius', 'tabSize']) layer.style[p] = cs[p];
  }

  input.addEventListener('input', () => { picked = 0; paint(); });
  input.addEventListener('scroll', () => { layer.scrollTop = input.scrollTop; });
  input.addEventListener('focus', () => { matchStyle(); paint(); });
  input.addEventListener('blur', () => { menu.hidden = true; });
  input.addEventListener('click', drawMenu);
  input.addEventListener('keyup', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') drawMenu(); });
  new ResizeObserver(matchStyle).observe(input);
  // The chat window also changes the text in code (clears it after sending, fills it from the mini chat).
  setInterval(() => { if (input.value !== lastPainted) paint(); }, 250);
  matchStyle();
  refresh();

  window.slash = { refresh, paint, handleKey, find: (name) => find(String(name || '').toLowerCase()), commands: () => data.commands };
})();
