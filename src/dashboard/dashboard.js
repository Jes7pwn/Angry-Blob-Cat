// dashboard.js (runs in your BROWSER, not in the app)
// ------------------------------------------------------------
// The browser dashboard page: chat with the cat + status cards.
//
//   you type ─► POST /api/chat ─► the app thinks ─► /api/events streams back:
//        "user"   your message (also shown in other open tabs)
//        "tool"   🔧 a tool started
//        "token"  the next piece of the answer
//        "ask"    a Yes/No card (e.g. "Post this on Crosswalk?")
//        "done"   the answer is finished (with any pictures)
//
// EventSource = the browser's built-in way to read Server-Sent Events.
// It reconnects by itself if the app restarts.
// ------------------------------------------------------------

// markdown.js (from the app) calls window.assistant.copyText for its Copy buttons.
window.assistant = {
  copyText: (text) => navigator.clipboard?.writeText(text).catch(() => {})
};

window.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  const messages = $('messages');
  const input = $('input');
  let answerEl = null;   // the reply bubble being written right now
  let answerText = '';
  let toolEl = null;     // the "🔧 …" line under it
  let busy = false;

  // ---------- 🐱 The cat in the header ----------
  let character = 'cat';
  let cat = window.createBuddy ? window.createBuddy($('cat'), null, character) : { setState() {} };

  // ---------- 💬 Messages ----------
  function bubble(role, text) {
    const row = document.createElement('div');
    row.className = `msg ${role}`;
    const body = document.createElement('div');
    body.className = 'body';
    if (role === 'assistant') window.renderMarkdown(body, text);
    else body.textContent = text;
    row.append(body);
    messages.append(row);
    scrollDown();
    return body;
  }
  function note(text, kind = '') {
    const el = document.createElement('div');
    el.className = `note ${kind}`;
    el.textContent = text;
    messages.append(el);
    scrollDown();
    return el;
  }
  const scrollDown = () => { messages.scrollTop = messages.scrollHeight; };

  function setBusy(on) {
    busy = on;
    $('send').disabled = on;
    $('stop').hidden = !on;
    cat.setState(on ? 'thinking' : 'idle');
  }

  // ---------- ✅❌ Yes/No cards ----------
  const askCards = new Map();
  function askCard({ id, text }) {
    if (askCards.has(id)) return;
    const card = document.createElement('div');
    card.className = 'ask';
    const p = document.createElement('pre');
    p.textContent = text;
    const yes = document.createElement('button');
    yes.type = 'button'; yes.className = 'yes'; yes.textContent = '✅ Yes, do it';
    const no = document.createElement('button');
    no.type = 'button'; no.className = 'no'; no.textContent = '❌ No';
    const answer = async (ok) => {
      yes.disabled = no.disabled = true;
      await post('/api/answer', { id, yes: ok });
    };
    yes.addEventListener('click', () => answer(true));
    no.addEventListener('click', () => answer(false));
    const row = document.createElement('div');
    row.className = 'ask-buttons';
    row.append(yes, no);
    card.append(p, row);
    messages.append(card);
    askCards.set(id, card);
    scrollDown();
  }
  function asked({ id, yes, timeout }) {
    const card = askCards.get(id);
    if (!card) return;
    card.querySelector('.ask-buttons').replaceChildren(
      Object.assign(document.createElement('span'), { className: 'answered', textContent: timeout ? '⌛ No answer in 5 minutes, so No.' : yes ? '✅ You said yes.' : '❌ You said no.' })
    );
  }

  // ---------- 📡 Talking to the app ----------
  async function post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  const events = new EventSource('/api/events');
  events.onopen = () => { $('live').textContent = 'connected'; $('live').className = 'live on'; };
  events.onerror = () => { $('live').textContent = 'app closed? reconnecting…'; $('live').className = 'live off'; };
  const on = (type, fn) => events.addEventListener(type, (e) => fn(JSON.parse(e.data || '{}')));

  on('user', ({ text }) => {
    // Another tab (or this one) sent a message: show it once.
    if (!messages.lastElementChild?.dataset.pending) bubble('user', text);
    else delete messages.lastElementChild.dataset.pending;
    setBusy(true);
    answerEl = null; answerText = ''; toolEl = null;
  });
  on('tool', ({ label }) => {
    toolEl = note(`🔧 ${label}…`, 'tool');
  });
  on('token', ({ piece }) => {
    if (!answerEl) answerEl = bubble('assistant', '');
    answerText += piece;
    window.renderMarkdown(answerEl, answerText, { streaming: true });
    scrollDown();
  });
  on('ask', askCard);
  on('asked', asked);
  on('done', ({ ok, text, error, stopped, pictures = [] }) => {
    if (!ok) note(`😾 ${error}`, 'error');
    else if (stopped) note('(stopped)');
    else {
      if (!answerEl && text) answerEl = bubble('assistant', text);
      else if (answerEl) window.renderMarkdown(answerEl, text || answerText);
    }
    for (const src of pictures) {
      const img = document.createElement('img');
      img.src = src; img.alt = 'Picture the cat made'; img.className = 'pic';
      messages.append(img);
    }
    answerEl = null; answerText = ''; toolEl = null;
    setBusy(false);
    scrollDown();
    loadStatus();
  });
  on('cleared', () => { messages.replaceChildren(); askCards.clear(); hello(); });

  // ---------- ⌨️ Sending ----------
  async function send() {
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    const body = bubble('user', text);
    body.parentElement.dataset.pending = '1'; // the "user" event will confirm it
    try {
      await post('/api/chat', { text });
    } catch (e) {
      delete body.parentElement.dataset.pending;
      note(`😾 ${e.message}`, 'error');
    }
  }
  $('form').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  $('stop').addEventListener('click', () => post('/api/stop').catch(() => {}));
  $('newChat').addEventListener('click', () => post('/api/new').catch((e) => note(`😾 ${e.message}`, 'error')));
  $('refresh').addEventListener('click', () => loadStatus());

  // ---------- 📊 Status cards ----------
  function card(title, rows) {
    const box = document.createElement('div');
    box.className = 'card';
    const h = document.createElement('h3');
    h.textContent = title;
    box.append(h);
    for (const r of rows) {
      const line = document.createElement('div');
      line.className = `row ${r.state || ''}`;
      const k = document.createElement('span');
      k.className = 'k';
      k.textContent = r.k;
      const v = document.createElement('span');
      v.className = 'v';
      v.textContent = r.v ?? '';
      line.append(k, v);
      box.append(line);
    }
    return box;
  }
  async function loadStatus() {
    let s;
    try { s = await (await fetch('/api/status')).json(); } catch { return; }
    if (s.error) return;
    $('name').textContent = s.name || 'Angry Blob Cat';
    // Show the same animal as the app (cat, skunk…).
    if (s.character && s.character !== character && window.createBuddy) {
      character = s.character;
      cat = window.createBuddy($('cat'), null, character);
      cat.setState(busy ? 'thinking' : 'idle');
    }
    document.title = `${s.name || 'Angry Blob Cat'} · Dashboard`;
    const yesNo = (b) => (b ? 'on' : 'off');
    const cards = [
      card('🧠 Brain', [
        { k: 'Model', v: s.model },
        { k: s.ollama?.name || 'Local AI', v: s.ollama?.online ? 'running' : 'not reachable', state: s.ollama?.online ? 'good' : 'bad' },
        { k: 'Runs on', v: s.device },
        { k: 'Right now', v: s.busy ? 'thinking…' : 'idle' }
      ]),
      card('🔌 Services', (s.services || []).map((x) => ({ k: x.label, v: yesNo(x.on), state: x.on ? 'good' : 'dim' }))),
      card('🔗 Connections', (s.connections || []).map((x) => ({ k: x.label, v: x.value, state: x.ok ? 'good' : 'dim' }))),
      card('⏰ Reminders', (s.reminders || []).length ? s.reminders.map((r) => ({ k: r.when, v: r.text })) : [{ k: 'None set', v: '' }]),
      card('🎬 Videos rendering', (s.videos || []).length ? s.videos.map((v) => ({ k: v.runningFor, v: v.prompt })) : [{ k: 'None', v: '' }]),
      card('ℹ️ App', [{ k: 'Version', v: s.version }, { k: 'Updates', v: s.update }])
    ];
    $('cards').replaceChildren(...cards);
  }

  // ---------- 🚀 Start ----------
  function hello() {
    note('Hmph. You found my browser window. Ask me anything.');
  }
  (async () => {
    try {
      const { history, busy: nowBusy } = await (await fetch('/api/history')).json();
      if (!history?.length) hello();
      for (const m of history || []) bubble(m.role, m.content);
      if (nowBusy) setBusy(true);
    } catch { hello(); }
    loadStatus();
    setInterval(loadStatus, 30000);
    input.focus();
  })();
});
