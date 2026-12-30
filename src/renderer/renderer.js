// renderer.js
// ------------------------------------------------------------
// Runs inside the chat window (a web page). It:
//   1. shows your messages and the assistant's replies
//   2. sends the conversation to main.js through window.assistant
//   3. fills in the reply as each new piece arrives
//
// Flow of one message:
//   you press Enter
//     -> add your bubble
//     -> window.assistant.send(history)      (goes to main.js, then llama.cpp)
//     -> onToken(piece) fires many times     (reply grows on screen)
//     -> send() finishes                     (save reply to history)
// ------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const inputEl = $('input');
const modelEl = $('model');

// The conversation so far. The model has no memory of its own,
// so we send the whole list every time.
let history = [];
let busy = false;

// ---------- Drawing messages ----------
//
// Each message is a "row":
//
//   assistant:  [avatar] ┌ 🔧 Checking your calendar ✓ ┐   <- tool chips
//                        │ formatted Markdown answer    │   <- bubble
//                        └ Copy                         ┘   <- actions
//
//   you:                          ┌ your text ┐
//                                 └───────────┘

let avatarImage = null; // your custom picture, if you chose one

// Jump to the newest message. followBottom() does it only while you're already near the
// bottom, so you can scroll up and read while an answer is still being written.
let atBottom = true;
messagesEl.addEventListener('scroll', () => {
  atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 60;
});
function scrollToBottom() {
  atBottom = true;
  messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'instant' });
}
function followBottom() { if (atBottom) scrollToBottom(); }

function addRow(role, text = '') {
  messagesEl.querySelector('.empty')?.remove();
  const row = document.createElement('div');
  row.className = `row ${role}`;
  const content = document.createElement('div');
  content.className = 'content';
  const bubble = document.createElement('div');
  bubble.className = `msg ${role}`;

  if (role === 'assistant') {
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    window.createBuddy(avatar, avatarImage, currentCharacter).setState('idle');
    avatar.classList.add('static'); // a still picture, not animated
    const tools = document.createElement('div');
    tools.className = 'tools';
    content.append(tools, bubble);
    row.append(avatar, content);
    if (text) window.renderMarkdown(bubble, text);
  } else {
    bubble.textContent = text; // your text and errors are shown exactly as typed
    content.append(bubble);
    row.append(content);
  }
  messagesEl.appendChild(row);
  scrollToBottom();
  return { row, bubble, tools: row.querySelector('.tools') };
}

// Three bouncing dots while waiting for the first words.
function showTyping(bubble) {
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
}

// Small action bar under a finished answer.
function addActions(row, text) {
  const bar = document.createElement('div');
  bar.className = 'actions';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.title = 'Copy this answer';
  copy.addEventListener('click', () => {
    window.assistant.copyText(text);
    copy.textContent = 'Copied ✓';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  });
  // 🔊 Read this answer aloud (works even when "Read answers aloud" is off).
  const listen = document.createElement('button');
  listen.type = 'button';
  listen.textContent = '🔊 Listen';
  listen.title = 'Read this answer aloud (click again to stop)';
  listen.addEventListener('click', () => {
    if (window.voice.isSpeaking()) window.voice.stopSpeaking();
    else window.voice.speak(text, { force: true });
  });
  bar.append(copy, listen);
  row.querySelector('.content').append(bar);
}

// 🎨 Pictures from draw_image, shown above the answer with 3 buttons:
//
//   ┌──────────────┐
//   │   picture    │   click = open full size
//   └──────────────┘
//   [Open] [Folder] [Copy]
function addPictures(row, { prompt, pics }) {
  const box = document.createElement('div');
  box.className = `pics${pics.length > 1 ? ' many' : ''}`;
  for (const { file, dataUrl, video, gif } of pics) {
    const pic = document.createElement('div');
    pic.className = 'pic';
    let img;
    if (video) {
      // 🎬 A video from animate_image: plays on a loop, muted, with controls.
      img = document.createElement('video');
      Object.assign(img, { src: dataUrl, autoplay: true, loop: true, muted: true, controls: true, playsInline: true });
      img.title = prompt;
      img.addEventListener('loadeddata', followBottom);
    } else {
      img = document.createElement('img');
      img.src = dataUrl;
      img.alt = prompt;
      img.title = `${prompt}\n\nClick to open full size`;
      img.addEventListener('click', () => window.assistant.imageAction('open', file));
      img.addEventListener('load', followBottom);
    }
    const buttons = document.createElement('div');
    buttons.className = 'pic-buttons';
    const actions = video
      ? [['Open', 'open', 'Play it in your video player', file], ['Folder', 'folder', 'Show the file in its folder', file],
        ...(gif ? [['GIF', 'folder', 'Show the GIF version in its folder', gif]] : [])]
      : [['Open', 'open', 'Open in your photo viewer', file], ['Folder', 'folder', 'Show the file in its folder', file], ['Copy', 'copy', 'Copy the picture (paste it anywhere)', file]];
    for (const [label, action, tip, target] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = tip;
      b.addEventListener('click', async () => {
        await window.assistant.imageAction(action, target);
        if (action === 'copy') { b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); }
      });
      buttons.append(b);
    }
    pic.append(img, buttons);
    box.append(pic);
  }
  const content = row.querySelector('.content');
  content.insertBefore(box, content.querySelector('.msg'));
  followBottom();
}

// 🎬 A video finished in the background: it arrives as its own message,
// even if you've been chatting about other things meanwhile.
let pendingNotes = [];
window.assistant.onMedia(({ prompt, pics, error, seconds }) => {
  if (error) {
    addBubble('error', `🎬 The video "${prompt.slice(0, 60)}" failed: ${error}`);
    return;
  }
  const { row, bubble } = addRow('assistant', '');
  window.renderMarkdown(bubble, `🎬 Hmph. Your video is ready${seconds ? ` (took ${seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`})` : ''}.`);
  addPictures(row, { prompt, pics });
  // Let the model know it finished (added after the current answer, if one is streaming).
  pendingNotes.push({ role: 'assistant', content: `(The video "${prompt}" finished rendering and is now shown in the chat.)` });
  if (!busy) { history.push(...pendingNotes); pendingNotes = []; saveChat(); }
});

// Errors use the same row style as you, but in red.
function addBubble(role, text) {
  return addRow(role, text).bubble;
}

function showEmpty() {
  const name = (window.CHARACTERS[currentCharacter] || window.CHARACTERS.cat).name;
  messagesEl.innerHTML = `<p class="empty">Hi, I'm ${name}.<br>Press Ctrl+Shift+Space anytime to summon me.</p>`;
  const old = readChat(OLD_CHAT);
  if (old.length) {
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.id = 'undoNew';
    undo.textContent = '↩ Bring back the last chat';
    undo.addEventListener('click', () => { switchChat(old); localStorage.removeItem(OLD_CHAT); });
    messagesEl.querySelector('.empty').append(document.createElement('br'), undo);
  }
  showSetupCard();
}

// ---------- 💾 The chat survives a restart ----------
//
//   answer finished ─► saved on this PC (the app's own data folder, newest 200 messages)
//   app starts      ─► the chat is back
//   New             ─► the old chat is set aside; "↩ Bring back the last chat" undoes it
//
// Attached files are remembered by name only.
const CHAT = 'abc-chat';
const OLD_CHAT = 'abc-chat-old';
function readChat(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((m) => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role)) : [];
  } catch { return []; }
}
function writeChat(key, list) {
  const plain = list.slice(-200).map(({ role, content, attachments }) => ({
    role, content: attachments?.length ? `${content}\n📎 ${attachments.map((a) => a.name).join(', ')}`.trim() : content
  }));
  try { localStorage.setItem(key, JSON.stringify(plain)); } catch { /* storage full: this chat just isn't saved */ }
}
const saveChat = () => writeChat(CHAT, history);

function drawChat() {
  if (!history.length) { showEmpty(); return; }
  messagesEl.replaceChildren();
  for (const m of history) {
    const { row } = addRow(m.role, m.content);
    if (m.role === 'assistant' && m.content) addActions(row, m.content);
  }
}
// Put another chat (or an empty one) on screen. An answer still being written belongs to the
// chat you left: it is stopped, and send() sees the new number and throws it away.
let chatId = 0;
function switchChat(next) {
  chatId++;
  if (busy) { window.assistant.stop(); window.voice.stopSpeaking(); }
  history = next;
  pendingNotes = [];
  saveChat();
  drawChat();
}

// ---------- 🩺 llama.cpp isn't running: say so, with the two buttons that fix it ----------
//
//   llama.cpp is off ─► does the Main model need it? ─► yes: wait 12 s, show the card
//                                                    └► no (⚡ Strata, cloud): no card
let aiDown = false;
let setupTimer = null;
function onAiUpDown(up) {
  aiDown = !up;
  clearTimeout(setupTimer);
  if (up) document.querySelector('.setup-card')?.remove();
  else setupTimer = setTimeout(showSetupCard, 12000); // a normal start takes a few seconds
}
// Another Main model was picked: the card may have to go, or to come.
async function mainModelChanged() {
  if (!aiDown) return;
  const { up, needed } = await window.assistant.localAiStatus();
  if (!needed) document.querySelector('.setup-card')?.remove();
  else onAiUpDown(up);
}
async function showSetupCard() {
  const { needed } = await window.assistant.localAiStatus();
  if (!needed || !aiDown || busy || history.length || document.querySelector('.setup-card')) return;
  const card = document.createElement('div');
  card.className = 'setup-card';
  const text = document.createElement('p');
  text.innerHTML = '<b>Quick tip:</b> llama.cpp isn\'t running, so I can\'t answer yet.';
  const start = document.createElement('button');
  start.type = 'button';
  start.textContent = '▶ Start it';
  start.addEventListener('click', async () => {
    text.textContent = '⏳ Starting llama.cpp…';
    const r = await window.assistant.localAiRestart();
    text.textContent = r.ok ? '✅ Started.' : `❌ ${r.message}`;
    showManaged();
  });
  const setup = document.createElement('button');
  setup.type = 'button';
  setup.textContent = '🦙 Open setup';
  setup.addEventListener('click', async () => { await openSettings(); showTab('models'); });
  const buttons = document.createElement('div');
  buttons.className = 'row left';
  buttons.append(start, setup);
  card.append(text, buttons);
  messagesEl.append(card);
}

// While Neko answers, the typing box stays open (see "Typing while Neko answers" below).
// Send turns into "Queue", and Stop shows up next to it.
function setBusy(on) {
  busy = on;
  $('send').textContent = on ? 'Queue' : 'Send';
  $('send').title = on ? 'Ask this next, right after the current answer (Enter). Ctrl+Enter = stop and ask it now.' : '';
  $('stop').hidden = !on;
  inputEl.placeholder = on
    ? 'Type to ask next… (Ctrl+Enter = stop and ask now)'
    : 'Ask me anything… (/ for commands)';
}

// ---------- ✍️ Typing while Neko answers ----------
//
//   Neko is answering ──► you type + Enter ──► 📝 queued (chip above the box)
//                                                   │
//          ┌────────────────────────────────────────┼──────────────────────────────┐
//          ▼                                        ▼                              ▼
//   answer finishes                       ⚡ Ask now / Ctrl+Enter              ⏹ Stop
//   ─► queued message is sent next        ─► stop the answer,                 ─► stop the answer,
//      (one at a time, in order)             then send it right away             queued text goes back
//                                                                                into the box (not sent)
let queue = [];          // messages waiting for the current answer: { text, files }
let skipQueue = false;   // true after ⏹ Stop: don't auto-send anything

function drawQueue() {
  const tray = $('queueTray');
  tray.hidden = !queue.length;
  tray.replaceChildren(...queue.map((q, i) => {
    const chip = document.createElement('div');
    chip.className = 'queue-chip';
    const label = document.createElement('span');
    label.className = 'queue-text';
    label.textContent = `📝 ${i === 0 ? 'Next' : `#${i + 1}`}: ${q.text || '(files only)'}${q.files.length ? `  📎${q.files.length}` : ''}`;
    label.title = q.text;
    const now = document.createElement('button');
    now.textContent = '⚡ Ask now';
    now.title = busy ? 'Stop the current answer and ask this right away' : 'Send this now';
    now.addEventListener('click', () => askNow(i));
    const drop = document.createElement('button');
    drop.textContent = '✕';
    drop.title = 'Don\'t send this one';
    drop.addEventListener('click', () => { queue.splice(i, 1); drawQueue(); });
    chip.append(label, now, drop);
    return chip;
  }));
}

function enqueue(item) {
  queue.push(item);
  drawQueue();
}

// ⚡ Stop the current answer, then send queued message i first.
function askNow(i) {
  const [item] = queue.splice(i, 1);
  if (!item) return;
  queue.unshift(item);
  drawQueue();
  if (busy) { window.assistant.stop(); window.voice.stopSpeaking(); } // send() sends it when the answer stops
  else nextFromQueue();
}

// ⏹ Stop: stop everything. Queued messages go back into the box so nothing is lost or sent by surprise.
function stopAnswer() {
  if (queue.length) {
    const typed = inputEl.value.trim();
    inputEl.value = [...queue.map((q) => q.text), typed].filter(Boolean).join('\n\n');
    window.attach.putBack(queue.flatMap((q) => q.files));
    queue = [];
    drawQueue();
  }
  skipQueue = true;
  window.assistant.stop();
  window.voice.stopSpeaking();
}

function nextFromQueue() {
  const stopped = skipQueue;
  skipQueue = false;
  if (stopped || busy || !queue.length) return;
  const item = queue.shift();
  drawQueue();
  send(item);
}

// ---------- Sending a message ----------

// send()       = what's in the typing box (Enter / Send button)
// send(item)   = a queued message, or one from the mini chat box: { text, files }
async function send(item) {
  const fromBox = !item;
  const text = fromBox ? inputEl.value.trim() : (item.text || '').trim();
  const itemFiles = fromBox ? null : (item.files || []);
  if (!text && !(fromBox ? window.attach.count() : itemFiles.length)) return;
  if (fromBox && window.attach.isBusy()) { addBubble('error', 'Still reading your attachment. One second, then send again.'); return; }
  // ✍️ Neko is still answering: queue it for right after.
  if (busy) {
    if (fromBox) inputEl.value = '';
    enqueue({ text, files: fromBox ? window.attach.take() : itemFiles, fromAction: !!item?.fromAction, spoken: !!item?.spoken });
    return;
  }
  const clearBox = () => { if (fromBox) inputEl.value = ''; };
  const takeFiles = () => (fromBox ? window.attach.take() : itemFiles);

  // 🐾 "/cat": the buddy turns into a cat that follows the mouse, or back.
  if (/^\/cat$/i.test(text)) {
    clearBox();
    const on = await window.assistant.togglePet();
    addBubble('assistant', on ? '🐾 *poof!* Move your mouse, I\'ll chase it. Type /cat again and I\'ll change back.' : '😼 *poof!* I\'m myself again.');
    return;
  }
  // 🎯 "/focus" turns focus mode on/off (the cat holds perfectly still).
  if (/^\/focus$/i.test(text)) {
    clearBox();
    const cfg = await window.assistant.setFocusMode(!(await window.assistant.getSettings()).buddy.focus);
    addBubble('assistant', cfg.focus ? '🎯 Focus mode on. I won\'t move a whisker. Type /focus again to let me wiggle.' : '😼 Focus mode off. Freedom!');
    return;
  }
  // 🎬 "/animate <what happens>" = make a video from the last picture.
  const animateCmd = /^\/animate\s+(.+)/is.exec(text);
  if (animateCmd) {
    clearBox();
    return send({ text: `Animate the last picture (from_image "last"): ${animateCmd[1]}`, files: takeFiles() });
  }
  // 🃏 "/quiz" = review the flashcards that are due today.
  if (/^\/quiz$/i.test(text)) {
    clearBox();
    return send({ text: 'Quiz me on my flashcards that are due today, one question at a time.', files: takeFiles() });
  }
  // 🧑‍🏫 "/coach" turns teaching mode on/off (hints first, lessons, quizzes, progress).
  if (/^\/coach$/i.test(text)) {
    clearBox();
    const s = await window.assistant.getSettings();
    const on = !s.coach.enabled;
    await window.assistant.saveSettings({ coach: { ...s.coach, enabled: on } });
    addBubble('assistant', on
      ? '🧑‍🏫 Coach mode on. I\'ll give hints before answers, explain errors step by step, and quiz you a little. Say "just show me" anytime. Type /coach to stop.'
      : '😼 Coach mode off. Straight answers again.');
    return;
  }
  // ⇄ "/model" swaps Main ⇄ Second. "/model gemma" makes that model Main (old Main → Second).
  const modelCmd = /^\/model(?:\s+(.+))?$/i.exec(text);
  if (modelCmd) {
    clearBox();
    await swapModels(modelCmd[1] ? { pick: modelCmd[1].trim() } : {});
    return;
  }
  // 💭 "/think" / "/nothink" switch thinking on/off ("/think high" picks a level).
  const thinkCmd = /^\/(nothink|think)(?:\s+(off|low|medium|high|xhigh|default|auto))?$/i.exec(text);
  if (thinkCmd) {
    clearBox();
    const s = await window.assistant.getSettings();
    // /nothink = off. /think = back to the last level you used (or medium). /think high = that level.
    const level = thinkCmd[1].toLowerCase() === 'nothink' ? 'off'
      : (thinkCmd[2] || (s.speed.thinking === 'off' ? (s.speed.lastThinking || 'medium') : s.speed.thinking)).toLowerCase();
    const lastThinking = s.speed.thinking !== 'off' ? s.speed.thinking : s.speed.lastThinking;
    await window.assistant.saveSettings({ speed: { ...s.speed, thinking: level, lastThinking } });
    if ($('thinking')) $('thinking').value = level;
    addBubble('assistant', level === 'off'
      ? '⚡ Thinking off. I answer right away now (faster, a bit less careful). Type /think to turn it back on.'
      : level === 'auto'
        ? '💭 Thinking on Auto. Quick for easy messages, slow and careful for hard ones. Type /think low to choose yourself.'
        : `💭 Thinking on (${level}). Slower, more careful answers. Type /nothink to switch it off.`);
    return;
  }
  // ⚡ "/short", "/caveman", "/normal" switch the reply style.
  const styleCmd = /^\/(short|caveman|normal)$/i.exec(text);
  if (styleCmd) {
    clearBox();
    const style = styleCmd[1].toLowerCase();
    const s = await window.assistant.getSettings();
    await window.assistant.saveSettings({ speed: { ...s.speed, style } });
    addBubble('assistant', { normal: '😼 Back to normal answers.', short: '⚡ Short answers from now on.', caveman: '🪨 Me talk short now. Me fast. Type /normal to stop.' }[style]);
    return;
  }
  // 🧩 "/plugins" lists every command; "/plugins folder" opens the folder for your own.
  const pluginsCmd = /^\/plugins(?:\s+(folder|open))?$/i.exec(text);
  if (pluginsCmd) {
    clearBox();
    await window.slash?.refresh();
    if (pluginsCmd[1]) {
      const dir = await window.assistant.openPluginsFolder();
      addBubble('assistant', `📂 Opened your plugins folder:\n\n\`${dir}\`\n\nAdd a **.md** file there (copy *eli5.md* to start). It shows up in the **/** menu the next time you type /.`);
      return;
    }
    const all = window.slash?.commands() || [];
    const row = (c) => `| ${c.emoji} \`/${c.name}${c.args ? ` ${c.args}` : ''}\` | ${c.description}${c.mode === 'toggle' ? (c.on ? ' **(ON)**' : ' *(on/off)*') : ''} |`;
    const mine = all.filter((c) => !c.builtin);
    addBubble('assistant', '🧩 **Plugins** (type **/** in the chat box for this menu)\n\n| Type | What it does |\n|---|---|\n' +
      all.filter((c) => c.builtin).map(row).join('\n') +
      (mine.length ? `\n\n**Yours**\n\n| Type | What it does |\n|---|---|\n${mine.map(row).join('\n')}` : '') +
      '\n\nMake your own: type `/plugins folder` and add a .md file. They work with every model, local ones too.');
    return;
  }
  // 🧩 Your own plugins (src/plugins.js): a "toggle" one typed alone switches on/off.
  // A "once" one (and /btw) goes to the model with the message; main.js adds its instructions.
  const slashCmd = /^\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(text);
  // Not in the list? It may be brand new (a file you just added, or a skill Neko just saved): read it again.
  if (slashCmd && !window.slash?.find(slashCmd[1])) await window.slash?.refresh();
  const plugin = slashCmd && window.slash?.find(slashCmd[1]);
  if (slashCmd && window.slash && !window.slash.find(slashCmd[1])) {
    addBubble('error', `❓ I don't know /${slashCmd[1]}. Type / to see the plugins, or /plugins for the full list.`);
    if (!fromBox && !inputEl.value.trim()) inputEl.value = text; // a queued one goes back in the box to fix
    return;
  }
  // ⚡ "/name" of one of your actions: run it (it doesn't go to the model).
  if (plugin && plugin.mode === 'action') {
    clearBox();
    const ran = await window.assistant.fireAction('slash', plugin.name);
    addBubble('assistant', ran ? `⚡ ${plugin.description}` : `⚡ /${plugin.name} just ran. Give it a few seconds.`);
    return;
  }
  if (plugin && plugin.mode === 'toggle' && !slashCmd[2]) {
    clearBox();
    const r = await window.assistant.togglePlugin(plugin.name);
    await window.slash?.refresh();
    addBubble('assistant', r?.on
      ? `${plugin.emoji} **/${plugin.name} is ON.** ${plugin.description} Type /${plugin.name} again to switch it off.`
      : `😼 /${plugin.name} is off.`);
    return;
  }
  // 💬 "/btw <question>": a side question. Asked with the chat so far, but neither the
  // question nor the answer is saved in it, so the main task carries on undisturbed.
  const side = /^\/btw(\s|$)/i.test(text);
  if (side && !/^\/btw\s+\S/i.test(text)) {
    addBubble('assistant', '💬 Type your side question after it, like: `/btw what does VRAM mean?` I answer it quickly and it won\'t change what we\'re working on.');
    return;
  }
  // 😺 Did you say something the cat reacts to? (thanks, bad cat, treat, good night...)
  const heard = moods?.hear(text);
  if (heard) window.assistant.buddyReact(heard);
  if (/\b(hello|hi|hey|good (morning|afternoon|evening))\b/i.test(text)) window.voice.moodCue('greet'); // 🐱 voice-lines\greet
  if (!item?.fromAction) window.assistant.fireAction('word', text); // ⚡ your "word ..." actions (the message still goes to Neko)

  if (!modelEl.value) {
    // Maybe the Local AI only just started: check once more before complaining.
    const { up } = await window.assistant.checkLocalAi();
    if (up) await loadModels();
  }
  if (!modelEl.value) {
    addBubble('error', 'I can\'t reach llama.cpp yet, or it has no models. Open ⚙ Settings → 🦙 Models to download one (🔧 llama-server setup is there too), then click ↻ at the top.');
    return;
  }

  clearBox();
  window.voice.stopSpeaking(); // a new question interrupts the old answer
  const files = takeFiles(); // 📎 anything attached goes with this message
  const userRow = addRow('user', text);
  if (side) userRow.row.classList.add('aside');
  if (files.length) window.attach.renderList(userRow.bubble, files);
  const userMsg = files.length
    ? { role: 'user', content: text, attachments: files.map(({ id, name, kind }) => ({ id, name, kind })) }
    : { role: 'user', content: text };
  // /btw: the model sees the chat + this question, but the saved chat doesn't change.
  const convo = side ? [...history, userMsg] : history;
  if (!side) history.push(userMsg);

  const myChat = chatId; // changes when you click New meanwhile
  const { row, bubble, tools } = addRow('assistant');
  if (side) row.classList.add('aside');
  showTyping(bubble);
  let reply = '';
  setBusy(true);
  skipQueue = false; // a fresh answer: only a Stop pressed during it counts

  // Re-draw at most once per screen frame, so long replies stay smooth.
  let drawPending = false;
  const draw = () => {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      window.renderMarkdown(bubble, reply, { streaming: true });
      followBottom();
    });
  };

  // Each time main.js forwards a new piece, add it to the bubble.
  const stopListening = window.assistant.onToken((piece) => {
    reply += piece;
    draw();
  });

  // When the assistant uses a tool, add a chip like "🔧 Searching Gmail".
  // Any text it wrote before the tool call is cleared, because the real answer comes after.
  const stopToolListening = window.assistant.onTool((label) => {
    // ✍️ "Writing code: 120 lines" counts up in one chip instead of adding a new one each second.
    const writing = tools.querySelector('.chip.running');
    if (writing && /^✍️/.test(label) && /^✍️/.test(writing.textContent)) { writing.textContent = label; return; }
    tools.querySelectorAll('.chip.running').forEach((c) => c.classList.replace('running', 'done'));
    const chip = document.createElement('span');
    chip.className = 'chip running';
    chip.textContent = label;
    tools.appendChild(chip);
    reply = '';
    showTyping(bubble);
    followBottom();
  });

  // 🎨 A picture finished drawing: show it in this answer.
  const stopImageListening = window.assistant.onImage((data) => addPictures(row, data));

  const result = await window.assistant.send(convo);
  stopListening();
  stopToolListening();
  stopImageListening();
  setBusy(false);
  tools.querySelectorAll('.chip.running').forEach((c) => c.classList.replace('running', 'done'));

  // You clicked New (or brought an old chat back) while this was being answered: it isn't part of this chat.
  if (myChat !== chatId) {
    skipQueue = false;
    nextFromQueue();
    return;
  }

  if (result.ok) {
    // The final text from main.js is the source of truth. (The last streamed
    // pieces can arrive a moment after the result, so we don't rely on them.)
    if (result.text) reply = result.text;
    window.renderMarkdown(bubble, reply || (result.stopped ? '_(stopped)_' : '_(no reply)_'));
    if (reply) addActions(row, reply);
    if ((result.cut || result.more) && !side) addKeepGoing(bubble);
    if (reply && !result.stopped) window.voice.speak(reply, { force: !!item?.spoken }); // only if "Read answers aloud" is on, or you asked with the wake word
    if (!side) {
      for (const m of history) delete m.steps; // 🎒 only the newest answer's tool steps (src/carry.js), never saved to disk
      history.push({ role: 'assistant', content: reply, ...(result.steps ? { steps: result.steps } : {}) });
    }
    if (pendingNotes.length) { history.push(...pendingNotes); pendingNotes = []; }
    saveChat();
  } else {
    // What it wrote before it broke stays readable. The question stays too, with a Retry button.
    if (reply) {
      window.renderMarkdown(bubble, `${reply}\n\n_(cut off here)_`);
      addActions(row, reply);
    } else row.remove();
    if (!side) history.pop(); // not part of the chat until it's answered
    addRetry(friendlyError(result.error), { text, files, spoken: !!item?.spoken }, [userRow.row, row]);
  }
  followBottom();
  inputEl.focus();
  // ✍️ Anything typed during the answer goes next. After an error it waits
  // (⚡ Ask now sends it), so a crashed server doesn't eat the whole queue.
  if (result.ok) nextFromQueue();
  else { skipQueue = false; drawQueue(); }
}

// ❌ The error, plus "↻ Try again": takes the failed try off the screen and sends the same message again.
function addRetry(message, item, rows) {
  const { row, bubble } = addRow('error', message);
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'retry';
  again.textContent = '↻ Try again';
  again.addEventListener('click', () => {
    for (const x of [...rows, row]) x.remove();
    send(item);
  });
  bubble.append(document.createElement('br'), again);
}

// ✂️ The answer ran out of room: one click asks for the rest.
function addKeepGoing(bubble) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'retry';
  more.textContent = '▶ Keep going';
  more.addEventListener('click', () => { more.remove(); send({ text: 'Keep going from exactly where you stopped.', files: [] }); });
  bubble.after(more); // not inside: a late redraw of the answer would wipe it
}

function friendlyError(message) {
  if (/fetch failed|ECONNREFUSED/i.test(message)) {
    return 'I can\'t reach llama.cpp. Open ⚙ Settings → 🦙 Models and click "Restart llama-server" ("Open log" shows why it stopped), then try again.';
  }
  if (/does not support tools/i.test(message)) {
    return 'This model can\'t use tools (Gmail, Calendar, Drive). Pick a model marked 🔧 at the top, or disconnect Google in ⚙ Settings.';
  }
  return `Something went wrong: ${message}`;
}

// ---------- Models ----------

// Each model is marked with what it can do (llama.cpp's /models list):
//   🔧 tools   👀 vision   💭 thinking   ⚠️ no tools   🧠 memory only (embedding model)
function modelLabel({ id, name, capabilities: caps, cloud, provider, service }) {
  const shown = provider === 'openai' ? `${name} (server)` : (id || name);
  name = cloud ? `☁️ ${service ? `${service}: ` : ''}${name}` : shown;
  if (!caps) return name; // another server: we don't know, so no marks
  if (caps.includes('embedding') && !caps.includes('completion')) return `${name}  🧠 memory only`;
  const marks = [caps.includes('tools') ? '🔧' : '⚠️ no tools', caps.includes('vision') ? '👀' : '', caps.includes('thinking') ? '💭' : ''];
  return `${name}  ${marks.filter(Boolean).join(' ')}`;
}
let modelCaps = {}; // id -> capabilities (or null)
const localAiName = 'llama.cpp';
let modelInfos = []; // everything the drop-down lists (also fills the quick/backup model pickers)

let modelsRun = 0; // two reloads at once (⇄ does that): only the newest one fills the list
async function loadModels() {
  const run = ++modelsRun;
  const s = await window.assistant.getSettings();
  try {
    const infos = await window.assistant.modelInfo();
    if (run !== modelsRun) return;
    modelEl.replaceChildren();
    if (infos.length === 0) {
      modelEl.add(new Option('No models yet: download one in ⚙ Settings → 🦙 Models', ''));
      return;
    }
    modelCaps = Object.fromEntries(infos.map((m) => [m.id, m.capabilities]));
    modelInfos = infos;
    // Chat models first; embedding-only models can't chat, so they go last and can't be picked.
    const chatty = (m) => !(m.capabilities && m.capabilities.includes('embedding') && !m.capabilities.includes('completion'));
    for (const m of [...infos.filter(chatty), ...infos.filter((m) => !chatty(m))]) {
      const opt = new Option(modelLabel(m), m.id);
      if (!chatty(m)) opt.disabled = true;
      opt.title = m.capabilities ? `Can do: ${m.capabilities.join(', ')}` : `${localAiName} did not say what this model can do`;
      modelEl.add(opt);
    }
    const names = infos.filter(chatty).map((m) => m.id);
    // Use the saved model if it still exists, otherwise the first LOCAL chat model
    // (preferring one that can use tools). A cloud model is never picked for you.
    const local = infos.filter((m) => chatty(m) && !m.cloud);
    const toolModel = (local.find((m) => m.capabilities?.includes('tools')) || local[0])?.id;
    // llama.cpp still starting, but a cloud service already answered? Keep your local pick and wait for it.
    if (!local.length && s.model && !/^(claude|cloud-[a-z]+):/.test(s.model)) {
      modelEl.add(new Option(`⏳ ${shortName(s.model)} (waiting for ${localAiName})`, s.model), 0);
      names.push(s.model);
    }
    modelEl.value = names.includes(s.model) ? s.model : (toolModel || '');
    if (modelEl.value !== s.model) await window.assistant.saveSettings({ model: modelEl.value });
    showModelWarning();
    showSwapButton(s);
  } catch (err) {
    // Not an error bubble: llama-server is often just still starting. main.js keeps
    // checking and tells us the moment it answers (onLocalAiStatus below).
    if (run === modelsRun) modelEl.replaceChildren(new Option(`⏳ Waiting for ${localAiName}…`, ''));
  }
}

// ⇄ Main + Second model (src/model-slots.js). The button shows only when a Second model is set.
const shortName = (id) => String(id || '').replace(/^(llamacpp|strata|openai|claude|cloud-[a-z]+):/i, '');
function showSwapButton(s) {
  const second = s.routing?.fallbackModel || '';
  const btn = $('swapModel');
  btn.hidden = !second || second === s.model;
  btn.title = `Switch to your Second model: ${shortName(second)}\n(The one now answering becomes Second. Also: /model)`;
}
async function swapModels(opts = {}) {
  const btn = $('swapModel');
  btn.disabled = true;
  try {
    const r = await window.assistant.swapModels(opts);
    if (!r.ok) { addBubble('assistant', `⇄ ${r.error}`); return; }
    addBubble('assistant', `⇄ Now answering: **${shortName(r.main)}**. Second: ${shortName(r.second)}. (The first answer is slower while it loads.)`);
    await loadModels();
  } finally { btn.disabled = false; }
}
$('swapModel').addEventListener('click', () => swapModels());
window.assistant.onModelsChanged(() => { loadModels(); mainModelChanged(); });

// Under the drop-down's tooltip: say plainly when the picked model can't use tools.
function showModelWarning() {
  const caps = modelCaps[modelEl.value];
  modelEl.title = !caps ? 'Pick a model'
    : caps.includes('tools') ? `Can do: ${caps.join(', ')}`
    : 'This model can\'t use tools, so Gmail, files, search and the rest are off while it\'s picked. It will still chat.';
  modelEl.classList.toggle('no-tools', !!caps && !caps.includes('tools'));
}

// main.js keeps checking llama.cpp and tells us when it comes up or goes away.
window.assistant.onLocalAiStatus(({ up }) => {
  onAiUpDown(up);
  if (up) loadModels();
  else { modelEl.replaceChildren(new Option(`⏳ Waiting for ${localAiName}…`, '')); if (strataOn) loadModels(); } // ⚡ Strata can chat without llama.cpp
});

// ↻ button: check again right now.
$('refreshModels').addEventListener('click', async () => {
  const btn = $('refreshModels');
  btn.classList.add('spinning');
  modelEl.replaceChildren(new Option(`Checking ${localAiName}…`, ''));
  await window.assistant.checkLocalAi();
  await loadModels(); // other servers or Claude may answer even while llama.cpp is off
  setTimeout(() => btn.classList.remove('spinning'), 400);
});

// ---------- Settings panel ----------

// Tabs: show the panel whose data-panel matches the clicked tab.
let lastTab = 'general'; // ⚙ opens where you left off
function showTab(name) {
  lastTab = name;
  if ($('settingsFind').value) { $('settingsFind').value = ''; findSetting(''); }
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
  if (name === 'models') refreshModelsTab();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

// 🔎 "Find a setting": shows every box, on any tab, that has all the words you typed.
//    Closed cards that match open by themselves; clearing the box puts everything back.
function findSetting(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const dialog = $('settings');
  dialog.classList.toggle('finding', !!words.length);
  let found = 0;
  for (const panel of document.querySelectorAll('.panel')) {
    const tab = document.querySelector(`.tab[data-tab="${panel.dataset.panel}"]`).textContent;
    panel.dataset.title = tab;
    let hits = 0;
    for (const block of panel.children) {
      const hints = [...block.querySelectorAll('[placeholder], [title]')].map((x) => `${x.placeholder || ''} ${x.title || ''}`).join(' ');
      const text = `${tab} ${block.textContent} ${hints}`.toLowerCase();
      const hit = !words.length || (!block.matches('h3.group') && words.every((w) => text.includes(w)));
      block.classList.toggle('no-match', !hit);
      if (block.matches('details')) {
        if (words.length && hit && !block.open) { block.open = true; block.dataset.found = '1'; }
        if ((!words.length || !hit) && block.dataset.found) { block.open = false; delete block.dataset.found; }
      }
      if (hit) hits++;
    }
    panel.hidden = words.length ? !hits : panel.dataset.panel !== lastTab;
    found += hits;
  }
  $('settingsNone').hidden = !words.length || found > 0;
}
$('settingsFind').addEventListener('input', () => findSetting($('settingsFind').value));

// While Settings is open we keep the edited theme here, and the saved one
// in savedTheme, so "Cancel" can put the old colors back.
let editedTheme = null;
let editedPreset = null;
let savedTheme = null;
let previewBuddy = null;
let editedCharacter = 'cat';

async function openSettings() {
  const s = await window.assistant.getSettings();
  $('hotkey').value = s.hotkey;
  $('startWithWindows').checked = !!s.startWithWindows;
  showLocalAiSettings(s);
  $('systemPrompt').value = s.systemPrompt;
  $('svcGoogle').checked = s.services.google;
  $('svcWeb').checked = s.services.web;
  $('svcObsidian').checked = s.services.obsidian;
  $('svcPc').checked = s.services.pc;
  $('svcCode').checked = s.services.code;
  $('svcMusic').checked = s.services.music;
  $('svcLocalMusic').checked = s.services.localmusic !== false;
  showMusicFolder();
  $('svcSystem').checked = s.services.system;
  fillSearch(s.search);
  $('svcImages').checked = s.services.images;
  $('comfyUrl').value = s.images.comfyUrl;
  $('imagesFreeVram').checked = s.images.freeVram;
  $('videoEnabled').checked = s.video.enabled;
  $('videoQuality').value = s.video.quality;
  $('videoSeconds').value = String(s.video.seconds);
  $('videoGif').checked = s.video.gif;
  $('imagesStatus').textContent = '';
  showImagesInfo(await window.assistant.imagesInfo());
  $('codeEditor').value = s.codeEditor;
  $('preview3dGpu').value = s.preview3dGpu || 'igpu';
  $('svcGithub').checked = s.services.github;
  $('svcDesk').checked = s.services.desk;
  $('svcLearn').checked = s.services.learn;
  $('svcMcp').checked = !!s.services.mcp;
  $('svcControl').checked = !!s.services.control;
  $('svcPreview3d').checked = s.services.preview3d !== false;
  $('svcActions').checked = s.services.actions !== false;
  $('svcSkills').checked = s.services.skills !== false;
  $('svcAgents').checked = s.services.agents !== false;
  $('svcBlender').checked = !!s.services.blender;
  $('svcMeshy').checked = !!s.services.meshy;
  $('blenderExe').value = s.blender?.exePath || '';
  window.assistant.blenderInfo().then(showBlenderInfo);
  showProviderKeys();
  window.assistant.mcpStatus().then(showMcpStatus);
  $('dashEnabled').checked = s.dashboard.enabled;
  $('dashPort').value = String(s.dashboard.port);
  $('dashLan').checked = s.dashboard.lan;
  window.assistant.dashboardInfo().then(showDashboard);
  $('coachPython').value = s.coach.python;
  $('coachTimeout').value = String(s.coach.timeout);
  $('coachEnabled').checked = s.coach.enabled;
  $('coachLevel').value = s.coach.level;
  $('pythonInfo').textContent = 'checking…';
  window.assistant.pythonInfo().then((v) => { $('pythonInfo').textContent = v; });
  window.assistant.githubStatus().then(showGithubStatus);
  $('roam').checked = s.roam;
  $('nookOnTop').checked = !!s.nook.onTop;
  $('petAnimal').value = s.petCursor.animal;
  $('petSize').value = String(s.petCursor.size);
  $('petReactions').checked = s.petCursor.reactions;
  $('petPaw').checked = s.petCursor.paw;
  $('petHotkey').value = s.petCursor.hotkey;
  $('miniAttach').checked = s.miniAttach;
  $('spellcheck').checked = s.spellcheck;
  fillVision(s.vision);
  $('buddyFocus').checked = s.buddy.focus;
  $('buddyIdleMoods').checked = s.buddy.idleMoods;
  $('buddyReactions').checked = s.buddy.reactions;
  $('buddySleepAfter').value = String(s.buddy.sleepAfter);
  $('buddyClick').value = s.buddy.clickAction || 'ask';
  showActions();
  showSkills();
  $('buddySize').value = String(s.buddy.size || 1);
  $('buddySizeLabel').textContent = `${Math.round((s.buddy.size || 1) * 100)}%`;
  $('tasksNote').value = s.obsidian.tasksNote;
  showVault(s.obsidian);
  showPcFolders(s.pcFolders);
  $('settingsNote').textContent = '';
  showGoogleStatus(await window.assistant.googleStatus());
  checkLocalAiBadge();

  // Theme editor with a live preview cat.
  savedTheme = s.theme;
  editedTheme = s.theme;
  editedPreset = s.themePreset;
  editedCharacter = s.character;
  previewBuddy = window.createBuddy($('themePreview'), null, s.character);
  const editor = window.buildThemeEditor({
    grid: $('themeColors'),
    presetSelect: $('themePreset'),
    resetButton: $('themeReset'),
    theme: s.theme,
    presetName: s.themePreset,
    onChange: (theme, preset) => {
      editedTheme = theme;
      editedPreset = preset;
      window.applyTheme(theme); // live preview in this window
    }
  });

  // Character picker. Switching animals also switches to that animal's
  // colors, unless you've made your own custom colors.
  $('character').replaceChildren(
    ...Object.entries(window.CHARACTERS).map(([key, ch]) => new Option(ch.name, key))
  );
  $('character').value = s.character;
  $('character').onchange = () => {
    editedCharacter = $('character').value;
    previewBuddy = window.createBuddy($('themePreview'), null, editedCharacter);
    if (!editor.isCustom()) editor.usePreset(window.CHARACTER_PRESETS[editedCharacter]);
  };

  await fillSoundTab(s);
  fillMemoryTab(s);
  fillDiscordTab(s);
  fillLookEditor(s);

  setModelsStatus('');
  showTab(lastTab);
  setDirty(false);
  $('settings').returnValue = ''; // so closing with Cancel/Esc puts the saved look back
  $('settings').showModal();
}

// ---------- Unsaved changes ----------
//   Cancel or Esc with nothing changed ─► closes
//   ...with changes                    ─► stays open once: "Discard changes" or Save
let dirty = false;
let askedDiscard = false;
function setDirty(on) {
  dirty = on;
  askedDiscard = false;
  $('cancelSettings').textContent = 'Cancel';
  if (on) $('settingsNote').textContent = '';
}
// Not settings: the find box, and boxes with their own button (keys, tokens, a download name).
const NOT_SAVED = '#settingsFind, #customModel, #githubToken, #cloudPick, #cloudKey, #cloudOn, #cloudEffort, #cloudFilter, #openaiKey, #meshyKey, #braveKey, #discordToken';
for (const type of ['input', 'change']) {
  $('settings').addEventListener(type, (e) => { if (e.isTrusted && !e.target.matches(NOT_SAVED)) setDirty(true); });
}
const hasChanges = () => dirty || JSON.stringify([editedTheme, editedLook]) !== JSON.stringify([savedTheme, savedLook]);
// true = OK to close now
function mayClose() {
  if (askedDiscard || !hasChanges()) return true;
  $('saveSettings').focus(); // first: leaving a box fires "change", which resets the next lines
  askedDiscard = true;
  $('settingsNote').textContent = '⚠️ You have changes that aren\'t saved.';
  $('cancelSettings').textContent = 'Discard changes';
  return false;
}
$('cancelSettings').addEventListener('click', () => { if (mayClose()) $('settings').close('cancel'); });
$('settings').addEventListener('cancel', (e) => { if (e.target === $('settings') && !mayClose()) e.preventDefault(); });
// On the whole page: a clicked button that got redrawn takes the keyboard focus out of the window.
document.addEventListener('keydown', (e) => {
  if ($('settings').open && e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); $('saveSettings').click(); }
});
$('settings').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  // Enter in a box with its own button presses that button. Anywhere else in a box, Enter = Save.
  const own = { customModel: 'customDownload', githubToken: 'githubSaveToken', cloudKey: 'cloudSaveKey', openaiKey: 'openaiSaveKey', meshyKey: 'meshySaveKey', braveKey: 'braveSaveKey', discordToken: 'discordSaveToken' }[e.target.id];
  if (own) { e.preventDefault(); $(own).click(); } else if (e.target.id === 'settingsFind') e.preventDefault();
  else if (e.target.id === 'cloudFilter') { e.preventDefault(); e.target.blur(); } // leaving the box saves it
});

// Cancel (or Esc): put the saved colors back.
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') { window.applyTheme(savedTheme); window.applyLook(savedLook, bgUrl); }
});

// ---------- Obsidian vault and PC folders ----------

function showVault(o) {
  $('vaultPath').textContent = o.vault ? `📁 ${o.vault}` : 'No vault chosen yet.';
  if (o.warning) $('vaultPath').textContent += `\n⚠️ ${o.warning}`;
  $('obsidianBadge').textContent = o.vault ? 'Linked' : 'Not linked';
  $('obsidianBadge').className = `badge ${o.vault ? 'ok' : ''}`;
}
$('chooseVault').addEventListener('click', async () => showVault(await window.assistant.chooseVault()));

function showPcFolders(folders) {
  const list = $('pcFolders');
  list.replaceChildren();
  for (const f of folders) {
    const li = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '✕';
    remove.title = 'Remove';
    remove.addEventListener('click', async () => showPcFolders(await window.assistant.removePcFolder(f)));
    li.append(remove, document.createTextNode(f));
    list.appendChild(li);
  }
  if (!folders.length) list.innerHTML = '<li>No folders yet. Try adding Documents or Downloads.</li>';
  $('pcBadge').textContent = folders.length ? `${folders.length} folder${folders.length === 1 ? '' : 's'}` : 'No folders';
  $('pcBadge').className = `badge ${folders.length ? 'ok' : ''}`;
  $('codeBadge').textContent = folders.length ? 'Ready' : 'Python snippets only (add a PC folder for files)';
  $('codeBadge').className = `badge ${folders.length ? 'ok' : 'warn'}`;
}
$('addPcFolder').addEventListener('click', async () => showPcFolders(await window.assistant.addPcFolder()));

// Is llama.cpp answering? Shown as a badge in 🦙 Models.
async function checkLocalAiBadge() {
  const badge = $('localAiBadge');
  try {
    const models = await window.assistant.listModels();
    badge.textContent = `Running · ${models.length} model${models.length === 1 ? '' : 's'}`;
    badge.className = 'badge ok';
  } catch {
    badge.textContent = 'Not running';
    badge.className = 'badge bad';
  }
  showLlamaStatus();
}

// ---------- 🦙 Local AI: llama.cpp ----------
function showLocalAiSettings(s) {
  const l = s.llamacpp || {};
  $('llamaManage').checked = l.manage !== false;
  $('llamaModelsDir').value = l.modelsDir || '';
  $('llamaExe').value = l.exePath || '';
  $('llamaUrl').value = l.url || 'http://127.0.0.1:9931';
  $('llamaCtx').value = l.contextSize || 16384;
  $('llamaExtra').value = l.extraArgs || '';
  $('llamaCache').value = l.cacheDir || '';
  // ⚡ Speed-up (drafter), in the 🦙 Models tab
  $('llamaDraft').value = ['mtp', 'guess', 'model'].includes(l.draft?.mode) ? l.draft.mode : 'off';
  $('llamaDraftModel').value = l.draft?.model || '';
  showDraftRow();
  // The full list arrives when the 🦙 Models tab opens; until then keep the saved choice.
  if (l.embedRepo) { $('embedRepo').replaceChildren(new Option(l.embedRepo, l.embedRepo)); $('embedRepo').value = l.embedRepo; }
}
async function showLlamaStatus() {
  refreshLlamaUpdate().catch(() => {});
  const st = await window.assistant.localAiStatus();
  const lines = [];
  lines.push(st.exe ? `✅ llama-server: ${st.exe}` : `⚠️ llama-server not found. In a terminal run: ${window.onLinux ? 'sudo pacman -S llama-cpp ggml-vulkan   (NVIDIA card: ggml-cuda instead of ggml-vulkan)' : 'winget install llama.cpp'} (or pick it in 🔧 llama-server setup below).`);
  if (st.modelsDir && !st.modelsDirFound) lines.push(`⚠️ Your own models folder is gone, so it's skipped: ${st.modelsDir}\nEmpty that box in 🔧 llama-server setup below, or pick another folder.`);
  else if (st.modelsDir) lines.push(`📁 ${st.models} model${st.models === 1 ? '' : 's'} in your own models folder`);
  if (st.server.running) lines.push(`▶️ Started by the app (process ${st.server.pid})`);
  else if (st.up) lines.push('▶️ Running (started outside the app)');
  if (st.server.error) lines.push(`❌ ${st.server.error}`);
  if (st.gpuWarning) lines.push(`⚠️ ${st.gpuWarning}`);
  $('llamaStatus').textContent = lines.join('\n');
}

// ---------- 🔄 llama.cpp update check ----------
//   Check for a newer llama.cpp ─► "🔄 b7460 is out (Dec 20, 3 days old). You have b7412." + [Update]
//   [Update] ─► asks Yes/No ─► progress lines here ─► "✅ Updated" + [Undo last update]
const sinceText = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
function showLlamaUpdate(view) {
  if (!view) return;
  const r = view.result;
  const lines = [];
  if (view.busy) lines.push('⏳ Updating llama.cpp…');
  else if (r?.message) lines.push(r.message);
  else lines.push('🔄 Update check: not checked yet.');
  if (r?.flavor && !view.busy) lines.push(`Your kind: ${r.flavor.label}${view.lastCheck ? ` · checked ${sinceText(view.lastCheck)}` : ''}`);
  if (view.backup && !view.busy) lines.push(`💾 The previous build${view.backup.from ? ` (b${view.backup.from})` : ''} is kept for Undo.`);
  $('llamaUpdText').textContent = lines.join('\n');
  $('llamaUpdRun').hidden = !(r?.newer && r?.latest && !r.winget) || view.busy;
  if (r?.latest) $('llamaUpdRun').textContent = `Update to ${r.latest.tag}`;
  $('llamaUpdUndo').hidden = !view.backup || view.busy;
  $('llamaUpdCheck').disabled = !!view.busy;
  if (view.prefs) {
    $('llamaUpdAuto').checked = view.prefs.check !== false;
    if (document.activeElement !== $('llamaUpdDays')) $('llamaUpdDays').value = view.prefs.minAgeDays ?? 3;
  }
}
async function refreshLlamaUpdate() { showLlamaUpdate(await window.assistant.llamaUpdateGet()); }
$('llamaUpdCheck').addEventListener('click', async () => {
  $('llamaUpdText').textContent = '🔎 Asking GitHub for the newest llama.cpp builds…';
  $('llamaUpdCheck').disabled = true;
  try { showLlamaUpdate(await window.assistant.llamaUpdateCheck()); } finally { $('llamaUpdCheck').disabled = false; }
});
async function llamaUpdateAction(call) {
  $('llamaUpdRun').hidden = true; $('llamaUpdUndo').hidden = true;
  const r = await call();
  if (r.view) showLlamaUpdate(r.view); else refreshLlamaUpdate();
  if (r.message) $('llamaUpdText').textContent = `${r.ok ? '' : '❌ '}${r.message}`;
  setTimeout(checkLocalAiBadge, 3000);
}
$('llamaUpdRun').addEventListener('click', () => llamaUpdateAction(window.assistant.llamaUpdateRun));
$('llamaUpdUndo').addEventListener('click', () => llamaUpdateAction(window.assistant.llamaUpdateUndo));
const saveLlamaUpdatePrefs = async () => showLlamaUpdate(await window.assistant.llamaUpdatePrefs({
  check: $('llamaUpdAuto').checked, minAgeDays: Number($('llamaUpdDays').value) }));
$('llamaUpdAuto').addEventListener('change', saveLlamaUpdatePrefs);
$('llamaUpdDays').addEventListener('change', saveLlamaUpdatePrefs);
window.assistant.onLlamaUpdateStatus(showLlamaUpdate);
window.assistant.onLlamaUpdateProgress((text) => { $('llamaUpdText').textContent = text; });
$('llamaPickModels').addEventListener('click', async () => {
  const dir = await window.assistant.localAiPickModels();
  if (dir) { $('llamaModelsDir').value = dir; setDirty(true); }
});
// The helper-model box only matters for "Helper model".
function showDraftRow() { $('llamaDraftModelRow').hidden = $('llamaDraft').value !== 'model'; }
$('llamaDraft').addEventListener('change', showDraftRow);
$('llamaPickDraft').addEventListener('click', async () => {
  const file = await window.assistant.localAiPickDraft();
  if (file) { $('llamaDraftModel').value = file; setDirty(true); }
});
$('llamaPickExe').addEventListener('click', async () => {
  const exe = await window.assistant.localAiPickExe();
  if (exe) { $('llamaExe').value = exe; setDirty(true); }
});
$('llamaLog').addEventListener('click', () => window.assistant.localAiOpenLog());
$('llamaLoadLog').addEventListener('click', () => window.assistant.localAiOpenLoadLog());
$('llamaRestart').addEventListener('click', async () => {
  $('llamaStatus').textContent = '⏳ Restarting llama-server…';
  const r = await window.assistant.localAiRestart();
  $('llamaStatus').textContent = r.ok ? `✅ llama-server is running.${/switched/.test(r.message) ? ` ${r.message}` : ''}` : `❌ ${r.message}`;
  showManaged();
  setTimeout(checkLocalAiBadge, 1500);
});

// The app may have switched "Start llama-server for me" on again. Show it, or the next Save
// would switch it off.
async function showManaged() {
  const s = await window.assistant.getSettings();
  $('llamaManage').checked = s.llamacpp?.manage !== false;
  return s;
}

// ---------- ⚡ Strata: the other chat engine ----------
let strataOn = false; // it can answer even when llama.cpp is off
async function showStrata(message) {
  const st = await window.assistant.strataStatus();
  const c = st.settings;
  strataOn = c.on;
  $('strataBadge').textContent = st.busy ? 'Setting up…' : c.on ? (st.up ? 'On' : 'On, starts with your next message') : st.installed ? 'Off' : 'Not installed';
  $('strataBadge').className = `badge ${c.on ? 'ok' : ''}`;
  $('strataInstall').textContent = st.install;
  $('strataInstallStep').hidden = st.installed;
  const pick = $('strataModel').value || c.model;
  $('strataModel').replaceChildren(...st.models.map((m) => new Option(`${m.name} (${m.gb ? `${m.gb} GB, ` : ''}${m.note})`, m.id)));
  $('strataModel').value = st.models.some((m) => m.id === pick) ? pick : st.models[0].id;
  if (!$('strataCtx').value) $('strataCtx').value = c.contextSize;
  if (!$('strataDir').value) $('strataDir').value = st.folder;
  $('strataUse').disabled = !st.installed || st.busy;
  $('strataUse').textContent = c.on ? 'Use these choices' : 'Switch to Strata';
  // Still running after you went back (it didn't stop)? Then the button stays, to try again.
  $('strataOff').hidden = !(c.on || st.stillRuns);
  $('strataOff').textContent = c.on ? 'Back to llama.cpp' : 'Stop Strata';
  $('strataCancel').hidden = !st.starting;
  if (message !== undefined) $('strataText').textContent = message;
}
async function strataAction(call) {
  $('strataUse').disabled = true;
  let r;
  try { r = await call(); } catch (err) { r = { ok: false, message: err.message }; }
  await showStrata(`${r.ok || r.message === 'Nothing was changed.' ? '' : '❌ '}${r.message}`);
  // The switch changed these too. Show it, or the next Save would put the old choices back.
  if (r.message !== 'Nothing was changed.') {
    const s = await showManaged();
    fillModelPicker($('fallbackModel'), s.routing?.fallbackModel, 'Off');
    fillModelPicker($('helperModel'), s.routing?.helperModel, 'Same model as the chat');
  }
  refreshModelsTab();
}
$('strataUse').addEventListener('click', () => strataAction(() => window.assistant.strataUse({
  model: $('strataModel').value, contextSize: $('strataCtx').value, dataDir: $('strataDir').value })));
$('strataOff').addEventListener('click', () => strataAction(window.assistant.strataOff));
$('strataCancel').addEventListener('click', async () => { $('strataCancel').disabled = true; $('strataText').textContent = '⏳ Canceling…'; try { await window.assistant.strataCancel(); } finally { $('strataCancel').disabled = false; } showStrata().catch(() => {}); });
$('strataLog').addEventListener('click', () => window.assistant.strataOpenLog());
$('strataCopy').addEventListener('click', () => navigator.clipboard.writeText($('strataInstall').textContent));
$('strataPickDir').addEventListener('click', async () => { const dir = await window.assistant.strataPickFolder(); if (dir) $('strataDir').value = dir; });
window.assistant.onStrataProgress((text) => { if ($('strataCancel').disabled) return; $('strataText').textContent = `⏳ ${text}`; if ($('strataCancel').hidden) showStrata().catch(() => {}); });
showStrata().catch(() => {});

// ---------- 🦙 Models tab: download, compare, replace ----------
//
//   open the tab ─► localai:models ─► three lists:
//     📦 Your models        Use for chat / quick / backup, 🗑️ delete (downloads only)
//     📥 Get more models    suggestions (src/local/model-catalog.js) with 📥 Download
//     🔁 Old Ollama models  only right after the v0.38 update
//   a download is running ─► ask again every 2 s, so the bar moves
let modelsTimer = null;
const JOB_LABEL = { chat: '💬 Chat', quick: '⚡ Quick', vision: '👀 Vision', embed: '🧠 Memory search', backup: '⇄ Second', memory: '🧠 Memory search' };
const gb = (bytes) => (bytes / 1e9).toFixed(1);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
function progressText(m) {
  if (m.status === 'downloading') {
    const p = m.progress;
    return p && p.total ? `⏬ ${gb(p.done)} / ${gb(p.total)} GB (${Math.floor((p.done / p.total) * 100)}%)` : '⏬ starting…';
  }
  if (m.status === 'incomplete') return '⏸️ paused';
  return '';
}
function progressBar(m) {
  if (m.status !== 'downloading' || !m.progress?.total) return null;
  return el('progress', { max: m.progress.total, value: m.progress.done });
}
// Next to Save, so you see it wherever you scrolled to.
function setModelsStatus(text) { $('modelsStatus').textContent = text || ''; }

async function startDownload(id) {
  setModelsStatus(`📥 Asking llama.cpp to download ${id}…`);
  const r = await window.assistant.localAiDownload(id);
  setModelsStatus(r.ok ? `📥 Downloading ${id}. You can close Settings; it keeps going.` : `❌ ${r.message}`);
  refreshModelsTab();
}
async function useModel(id, job) {
  const s = await window.assistant.getSettings();
  if (job === 'chat') {
    await window.assistant.saveSettings({ model: id });
    await loadModels();
  } else {
    const key = job === 'quick' ? 'quickModel' : 'fallbackModel';
    await window.assistant.saveSettings({ routing: { ...s.routing, [key]: id } });
    if (job === 'backup') showSwapButton({ ...s, routing: { ...s.routing, [key]: id } });
    // Same choice in the drop-down, or the next Save would put the old one back.
    if (job === 'backup') fillModelPicker($('fallbackModel'), id, 'Off');
    else fillModelPicker($('quickModel'), id, 'Off: always use the model at the top');
  }
  setModelsStatus(`✅ ${id} is now your ${JOB_LABEL[job] || job} model.`);
  refreshModelsTab();
}

$('unloadNow').addEventListener('click', async () => {
  $('unloadNote').textContent = '💤 Unloading…';
  await window.assistant.unloadModels();
  $('unloadNote').textContent = '✅ Unloaded. Memory is free until your next message.';
});

// One 🧠 memory-search choice: "Use for memory search" swaps it (the small server restarts
// and downloads it by itself), or shows that it's the one in use.
function memoryRow(c, info) {
  const mem = info.memory || {};
  const inUse = c.id === info.embedRepo;
  const state = !inUse ? '' : mem.ready ? '✅ in use' : mem.starting ? '⏬ downloading / loading…' : '❌ not running';
  return el('div', { className: 'model-row' },
    el('div', { className: 'model-name' }, el('b', { textContent: c.name }), el('span', { className: 'note', textContent: `  ${c.gb} GB  ${state}` })),
    el('div', { className: 'note', textContent: c.note }),
    el('div', { className: 'row left' },
      inUse ? null : el('button', { type: 'button', textContent: '🧠 Use for memory search', onclick: async () => {
        const s = await window.assistant.getSettings();
        await window.assistant.saveSettings({ llamacpp: { ...s.llamacpp, embedRepo: c.id } });
        setModelsStatus(`🧠 Switching memory search to ${c.name}. It downloads by itself, then the memory index rebuilds once.`);
        setTimeout(refreshModelsTab, 1500);
      } }),
      el('a', { href: c.page, target: '_blank', textContent: 'Model page ↗' }),
      el('code', { className: 'note', textContent: c.id })));
}

async function refreshModelsTab() {
  clearTimeout(modelsTimer);
  if (document.querySelector('[data-panel="models"]')?.hidden) return;
  showStrata().catch(() => {});
  let info;
  try { info = await window.assistant.localAiModels(); } catch { return; }
  const s = await window.assistant.getSettings();

  // 📦 Your models
  const badge = $('modelsBadge');
  badge.textContent = info.up ? `${info.models.length} in llama.cpp` : 'llama.cpp not running';
  badge.className = `badge ${info.up ? 'ok' : 'bad'}`;
  const have = info.models.filter((m) => !['downloading', 'incomplete'].includes(m.status));
  const busy = info.models.filter((m) => ['downloading', 'incomplete'].includes(m.status));
  const rows = [];
  for (const m of [...busy, ...have]) {
    const caps = m.capabilities || [];
    const memoryOnly = caps.includes('embedding');
    const marks = memoryOnly ? '🧠 memory only' : [caps.includes('tools') ? '🔧' : '', caps.includes('vision') ? '👀' : ''].join(' ');
    const roles = [s.model === m.name && '💬 chat', s.routing?.quickModel === m.name && '⚡ quick', s.routing?.fallbackModel === m.name && '⇄ second', s.routing?.helperModel === m.name && '🤖 helpers'].filter(Boolean).join(' · ');
    const row = el('div', { className: 'model-row' },
      el('div', { className: 'model-name' }, el('b', { textContent: m.name }), el('span', { className: 'note', textContent: `  ${marks}  ${roles ? `(${roles})` : ''}  ${progressText(m)}` })),
      progressBar(m));
    const btns = el('div', { className: 'row left' });
    if (!memoryOnly && !busy.includes(m)) {
      btns.append(el('button', { type: 'button', textContent: 'Use for chat', onclick: () => useModel(m.name, 'chat') }),
        el('button', { type: 'button', textContent: 'Quick', title: 'Answers short everyday messages', onclick: () => useModel(m.name, 'quick') }),
        el('button', { type: 'button', textContent: '⇄ Second', title: 'Your Second model: switch to it with ⇄ or /model. Also used by itself if the main one fails to load.', onclick: () => useModel(m.name, 'backup') }));
    }
    if (m.status === 'downloading') btns.append(el('button', { type: 'button', textContent: '⏸️ Pause', onclick: async () => { await window.assistant.localAiPause(m.name); refreshModelsTab(); } }));
    if (m.status === 'incomplete') btns.append(el('button', { type: 'button', textContent: '▶️ Resume', onclick: () => startDownload(m.name) }));
    // Only llama.cpp's own downloads ("user/repo:quant") can be deleted here.
    if (m.name.includes('/')) {
      btns.append(el('button', { type: 'button', textContent: '🗑️', title: 'Delete this download', onclick: async () => {
        const r = await window.assistant.localAiRemove(m.name);
        setModelsStatus(r.ok ? `🗑️ Deleted ${m.name}.` : r.message === 'Kept.' ? '' : `❌ ${r.message}`);
        refreshModelsTab();
      } }));
    }
    row.append(btns);
    rows.push(row);
  }
  $('haveList').replaceChildren(...(rows.length ? rows : [el('p', { className: 'note', textContent: info.up
    ? 'No models yet. Download one below.' : 'llama.cpp is not running. Click "Restart llama-server" above ("Open log" shows why it stopped).' })]));

  // 📥 Get more models, grouped by job (a model can show under two jobs)
  const groups = ['chat', 'quick', 'vision', 'embed'];
  const getRows = [];
  for (const job of groups) {
    getRows.push(el('h4', { textContent: JOB_LABEL[job] }));
    for (const c of info.suggestions.filter((x) => x.job === job)) {
      // 🧠 Memory models run in their own small server, which downloads them itself.
      if (job === 'embed') { getRows.push(memoryRow(c, info)); continue; }
      const state = c.status === 'not downloaded' ? '' : c.status === 'downloading' || c.status === 'incomplete' ? progressText(c) : '✅ have it';
      const row = el('div', { className: 'model-row' },
        el('div', { className: 'model-name' },
          el('b', { textContent: c.name }),
          el('span', { className: 'note', textContent: `  ${c.gb} GB  ${c.fits ? '✅ fits' : '⚠️ part in RAM'}  ${c.sees ? '👀' : ''}  ${state}` })),
        el('div', { className: 'note', textContent: c.note }),
        progressBar(c),
        el('div', { className: 'row left' },
          c.status === 'not downloaded' || c.status === 'incomplete'
            ? el('button', { type: 'button', disabled: !info.up, title: info.up ? '' : 'llama.cpp has to be running to download', textContent: c.status === 'incomplete' ? '▶️ Resume' : '📥 Download', onclick: () => startDownload(c.id) })
            : null,
          el('a', { href: c.page, target: '_blank', textContent: 'Model page ↗' }),
          el('code', { className: 'note', textContent: c.id })));
      getRows.push(row);
    }
  }
  $('getList').replaceChildren(...getRows);
  $('customDownload').disabled = !info.up;

  // 🧠 Memory-search choices
  const embeds = info.suggestions.filter((c) => c.job === 'embed');
  const sel = $('embedRepo');
  // Keep a choice you made but haven't saved yet (this list refreshes by itself).
  const cur = sel.dataset.saved === info.embedRepo && sel.value ? sel.value : info.embedRepo;
  sel.dataset.saved = info.embedRepo;
  sel.replaceChildren(...embeds.map((c) => new Option(`${c.name} (${c.gb} GB)`, c.id)),
    ...(embeds.some((c) => c.id === cur) ? [] : [new Option(cur, cur)]));
  sel.value = cur;

  // 🔁 Old Ollama models
  const mig = info.migration || [];
  $('migrateBox').hidden = !mig.length;
  $('migrateList').replaceChildren(...mig.map((m) => {
    const twin = info.suggestions.find((c) => c.id === m.twin);
    return el('div', { className: 'model-row' },
      el('div', { className: 'model-name' },
        el('span', { textContent: `${JOB_LABEL[m.job] || m.job}: ` }), el('s', { textContent: m.old }),
        el('span', { textContent: m.twin ? `  ─►  ${twin?.name || m.twin}` : '  ─►  pick any model above' })),
      m.twin && twin && twin.status === 'not downloaded'
        ? el('div', { className: 'row left' }, el('button', { type: 'button', textContent: `📥 Download (${twin.gb} GB)`, onclick: () => startDownload(m.twin) }))
        : null);
  }));

  // A download is running: look again soon so the bar moves.
  // 🧠 Memory search status line
  const mem = info.memory || {};
  $('memorySearchStatus').textContent = mem.ready ? `✅ Memory search is running${mem.ours ? (mem.inRam ? ' in RAM' : ' on the graphics card') : ''} (${mem.repo}).`
    : mem.starting ? '⏬ Memory search is downloading or loading its model (the first time is ~300 MB)…'
      : `❌ Memory search is not running. ${mem.error || ''}`;
  if (info.models.some((m) => m.status === 'downloading') || mem.starting) modelsTimer = setTimeout(refreshModelsTab, 2000);
}
$('customDownload').addEventListener('click', () => {
  const id = $('customModel').value.trim();
  if (id) startDownload(id);
});
$('llamaPickCache').addEventListener('click', async () => {
  const dir = await window.assistant.localAiPickCache();
  if (dir) { $('llamaCache').value = dir; setDirty(true); }
});
$('migrateDone').addEventListener('click', async () => {
  await window.assistant.saveSettings({ ollamaMigration: null });
  $('migrateBox').hidden = true;
});

// ---------- 🎨 Images (ComfyUI) ----------

function showImagesInfo(info) {
  $('imagesFolder').textContent = `📁 Saves to: ${info.folder}`;
  $('imagesWorkflow').textContent = info.workflow
    ? `📄 Workflow: ${info.workflow}`
    : '🖼️ Model: Z-Image Turbo (built in)';
  $('imagesClearWorkflow').hidden = !info.workflow;
  if (!$('imagesBadge').dataset.tested) {
    $('imagesBadge').textContent = 'Not tested';
    $('imagesBadge').className = 'badge';
  }
}
async function testImages() {
  const badge = $('imagesBadge');
  badge.textContent = 'Testing…';
  $('imagesStatus').textContent = '';
  const r = await window.assistant.imagesTest($('comfyUrl').value.trim());
  badge.dataset.tested = '1';
  badge.textContent = r.ok ? 'Ready' : r.lines.length > 1 ? 'Models missing' : 'Not running';
  badge.className = `badge ${r.ok ? 'ok' : r.lines.length > 1 ? 'warn' : 'bad'}`;
  $('comfyUrl').value = r.url;
  $('imagesStatus').textContent = [...r.lines, '', r.text].join('\n');
}
$('imagesTest').addEventListener('click', testImages);

// 🎶 My music: your own folder of songs (played in your normal music player).
function showMusicFolderInfo(info) {
  const el = $('musicFolderInfo');
  if (!info.folder) { el.textContent = 'No music folder yet.'; return; }
  el.textContent = info.error ? `${info.folder}\n⚠️ ${info.error}`
    : `${info.folder}\n${info.count} song${info.count === 1 ? '' : 's'}${info.playlists ? `, ${info.playlists} playlist${info.playlists === 1 ? '' : 's'}` : ''}. Downloads go to its Downloads folder${info.ytdlp ? '' : ' (yt-dlp is fetched the first time)'}.`;
}
async function showMusicFolder() { showMusicFolderInfo(await window.assistant.musicFolderInfo()); }
$('musicFolderChoose').addEventListener('click', async () => showMusicFolderInfo(await window.assistant.musicFolderChoose()));
$('musicFolderOpen').addEventListener('click', async () => { const err = await window.assistant.musicFolderOpen(); if (err) $('musicFolderInfo').textContent = err; });
$('imagesChooseFolder').addEventListener('click', async () => showImagesInfo(await window.assistant.imagesChooseFolder()));
$('imagesChooseWorkflow').addEventListener('click', async () => showImagesInfo(await window.assistant.imagesChooseWorkflow()));
$('imagesClearWorkflow').addEventListener('click', async () => showImagesInfo(await window.assistant.imagesClearWorkflow()));

// ---------- Google connection ----------

function showGoogleStatus(st) {
  const el = $('googleStatus');
  if (st.error) el.textContent = `Problem: ${st.error}`;
  else if (st.needsReconnect) el.textContent = '⚠️ New features need more permissions. Click "Disconnect", then "Connect Google".';
  else if (st.connected) el.textContent = '✅ Connected. Try: "What\'s on my calendar this week?"';
  else if (st.hasCredentials) el.textContent = 'Credentials added. Now click "Connect Google".';
  else el.textContent = 'Not set up yet. See the README, "Step 2: Google setup".';
  $('googleConnect').disabled = !st.hasCredentials;
  $('googleConnect').hidden = st.connected;
  $('googleCreds').hidden = st.connected;
  $('googleDisconnect').hidden = !st.connected;
  const badge = $('googleBadge');
  badge.textContent = st.connected ? (st.needsReconnect ? 'Reconnect' : 'Linked') : 'Not linked';
  badge.className = `badge ${st.connected && !st.needsReconnect ? 'ok' : st.connected ? 'warn' : ''}`;
}

$('googleCreds').addEventListener('click', async () => {
  showGoogleStatus(await window.assistant.googleImportCredentials());
});
$('googleConnect').addEventListener('click', async () => {
  $('googleStatus').textContent = 'Finish signing in in your web browser…';
  showGoogleStatus(await window.assistant.googleConnect());
});
$('googleDisconnect').addEventListener('click', async () => {
  showGoogleStatus(await window.assistant.googleDisconnect());
});

// "127.0.0.1:9931/" ─► "http://127.0.0.1:9931". '' when it can't be an address.
function cleanAddress(text) {
  const t = text.trim().replace(/\/+$/, '');
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`);
    return /^(localhost|\[.+\]|[\w-]+(\.[\w-]+)+)$/i.test(u.hostname) ? u.href.replace(/\/+$/, '') : '';
  } catch { return ''; }
}
// Something can't be saved: keep Settings open, go to that box and say why.
function showProblem(id, tab, message) {
  showTab(tab);
  const box = $(id);
  const card = box.closest('details');
  if (card) card.open = true;
  box.focus();
  $('settingsNote').textContent = `⚠️ ${message}`;
}
const isEyesFile = (p) => /(^|[\\/])mmproj[^\\/]*$/i.test(p.trim());
const limit = (id, min, max, fallback) => Math.min(max, Math.max(min, Math.round(Number($(id).value) || fallback)));

async function saveSettings(event) {
  event.preventDefault();
  for (const [id, tab, fallback] of [['llamaUrl', 'models', 'http://127.0.0.1:9931'], ['comfyUrl', 'services', 'http://127.0.0.1:8000']]) {
    const url = cleanAddress($(id).value || fallback);
    if (!url) { showProblem(id, tab, `Not saved yet: "${$(id).value}" isn't an address. It looks like ${fallback}`); return; }
    $(id).value = url;
  }
  if ($('llamaDraft').value === 'model' && isEyesFile($('llamaDraftModel').value)) {
    showProblem('llamaDraftModel', 'models', 'Not saved yet: an mmproj file is the part that sees pictures, not a helper model. Pick another file, or set Speed-up to Off.');
    return;
  }
  setTimeout(() => window.slash?.refresh(), 500); // switched services change which words light up
  const { hotkeyOk, settings: saved } = await window.assistant.saveSettings({
    hotkey: $('hotkey').value.trim(),
    startWithWindows: $('startWithWindows').checked,
    llamacpp: {
      ...((await window.assistant.getSettings()).llamacpp || {}),
      manage: $('llamaManage').checked,
      modelsDir: $('llamaModelsDir').value.trim(),
      cacheDir: $('llamaCache').value.trim(),
      ...($('embedRepo').value ? { embedRepo: $('embedRepo').value } : {}),
      exePath: $('llamaExe').value.trim(),
      url: $('llamaUrl').value,
      contextSize: limit('llamaCtx', 2048, 262144, 16384),
      extraArgs: $('llamaExtra').value.trim(),
      draft: { mode: $('llamaDraft').value, model: $('llamaDraftModel').value.trim() }
    },
    systemPrompt: $('systemPrompt').value,
    services: {
      google: $('svcGoogle').checked,
      web: $('svcWeb').checked,
      obsidian: $('svcObsidian').checked,
      pc: $('svcPc').checked,
      code: $('svcCode').checked,
      music: $('svcMusic').checked,
      localmusic: $('svcLocalMusic').checked,
      system: $('svcSystem').checked,
      images: $('svcImages').checked,
      github: $('svcGithub').checked,
      desk: $('svcDesk').checked,
      learn: $('svcLearn').checked,
      mcp: $('svcMcp').checked,
      control: $('svcControl').checked,
      preview3d: $('svcPreview3d').checked,
      actions: $('svcActions').checked,
      skills: $('svcSkills').checked,
      agents: $('svcAgents').checked,
      blender: $('svcBlender').checked,
      meshy: $('svcMeshy').checked
    },
    blender: { ...(await window.assistant.getSettings()).blender, exePath: $('blenderExe').value.trim() },
    dashboard: {
      enabled: $('dashEnabled').checked,
      port: Math.min(65535, Math.max(1024, Number($('dashPort').value) || 4815)),
      lan: $('dashLan').checked
    },
    coach: {
      enabled: $('coachEnabled').checked,
      python: $('coachPython').value.trim(),
      timeout: Math.min(120, Math.max(1, Number($('coachTimeout').value) || 30)),
      level: $('coachLevel').value
    },
    images: { ...(({ folder, ...kept }) => kept)(await window.assistant.imagesInfo()), comfyUrl: $('comfyUrl').value, freeVram: $('imagesFreeVram').checked },
    video: { ...(await window.assistant.getSettings()).video, enabled: $('videoEnabled').checked, quality: $('videoQuality').value,
      seconds: Math.min(5, Math.max(1, Number($('videoSeconds').value) || 4)), gif: $('videoGif').checked },
    codeEditor: $('codeEditor').value,
    preview3dGpu: $('preview3dGpu').value,
    roam: $('roam').checked,
    nook: { onTop: $('nookOnTop').checked },
    petCursor: { animal: $('petAnimal').value, size: Number($('petSize').value) || 1, reactions: $('petReactions').checked, paw: $('petPaw').checked, hotkey: $('petHotkey').value.trim() },
    miniAttach: $('miniAttach').checked,
    spellcheck: $('spellcheck').checked,
    search: readSearch(),
    vision: { ...s0Vision(), model: $('visionModel').value.trim() },
    buddy: { focus: $('buddyFocus').checked, idleMoods: $('buddyIdleMoods').checked, reactions: $('buddyReactions').checked, sleepAfter: Number($('buddySleepAfter').value), size: Number($('buddySize').value) || 1, clickAction: $('buddyClick').value },
    obsidian: { ...(await window.assistant.getSettings()).obsidian, tasksNote: $('tasksNote').value.trim() || 'Tasks.md' },
    theme: editedTheme,
    look: editedLook,
    themePreset: editedPreset,
    character: editedCharacter,
    ...readSoundTab(),
    ...readMemoryTab(),
    ...readDiscordTab()
  });
  showSpellcheck(saved);
  window.voice.refresh(); // use the new sound/voice settings right away
  applyVoiceButtons();
  savedTheme = editedTheme;
  $('settings').returnValue = 'save';
  setDirty(false);
  if (!hotkeyOk) {
    savedLook = editedLook;
    showProblem('hotkey', 'general', `Everything else is saved. "${$('hotkey').value}" doesn't work as a shortcut (or another app uses it), so it stays ${saved.hotkey}. Try one like Control+Alt+A.`);
    return;
  }
  $('settings').close('save');
  loadModels();
  statusNote = '✅ Settings saved.';
  $('buddyStatus').textContent = statusNote;
  setTimeout(() => { statusNote = ''; if (!busy) $('buddyStatus').textContent = greeting(); }, 2500);
}

// ✏️ Red underlines only where you write sentences (the rest of the page says spellcheck="false").
// The right-click menu with the fixes is made in src/spellcheck.js.
function showSpellcheck(s) {
  for (const box of [inputEl, $('systemPrompt')]) box.spellcheck = s.spellcheck;
}
window.assistant.getSettings().then(showSpellcheck);

// ---------- Wire up buttons and keys ----------

$('send').addEventListener('click', () => send()); // not send(event): a click event isn't a queued message
$('stop').addEventListener('click', stopAnswer);
$('newChat').addEventListener('click', () => {
  queue = [];
  drawQueue();
  if (history.length) writeChat(OLD_CHAT, history); // ↩ can bring it back
  switchChat([]);
  window.assistant.chatCleared(); // the mini box forgets the old answer too
  inputEl.focus();
});
// 🗑️ Settings → Memory & Answers → "Delete saved chats" (main.js asks Yes/No first).
$('deleteChats').addEventListener('click', async () => {
  const r = await window.assistant.deleteSavedChats();
  if (!r.ok) { $('deleteChatsNote').textContent = 'Kept.'; return; }
  queue = [];
  drawQueue();
  localStorage.removeItem(OLD_CHAT); // first, so the empty screen doesn't offer "Bring back the last chat"
  switchChat([]);
  localStorage.removeItem(CHAT);
  $('deleteChatsNote').textContent = '✅ Deleted.';
});
$('openSettings').addEventListener('click', openSettings);
// The buddy's click menu → "⚙ Change what a click does…"
// 🏠 An object in the nook puts a start in the chat box. What you were typing is never replaced.
window.assistant.onPrefill((text) => {
  if (!inputEl.value.trim()) {
    inputEl.value = text;
    inputEl.dispatchEvent(new Event('input'));
  }
  inputEl.focus();
  inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
});
$('nookOpen').addEventListener('click', () => window.assistant.openNook());
$('petToggle').addEventListener('click', () => window.assistant.togglePet());
window.assistant.onOpenSettings(async (tab) => { await openSettings(); if (tab) showTab(tab); });

// ---------- 📊 Memory chip + 📥 download bar (under the header) ----------
//   🧠 RAM 41/128 GB · 🎮 VRAM 21.3/24 GB · 💬 UD-IQ4_XS      [====    ] 💤
function shortModel(name) {
  const m = /^[^/]+\/(.+?)(-GGUF)?(:.+)?$/i.exec(String(name || ''));
  return m ? m[1] : String(name || '');
}
function showUsage(snap) {
  if (!snap) return;
  const parts = [`🧠 RAM ${snap.ram.usedGB}/${snap.ram.totalGB} GB`];
  if (snap.vram) parts.push(`🎮 VRAM ${snap.vram.usedGB}/${snap.vram.totalGB} GB`);
  parts.push(snap.loaded.length ? `💬 ${snap.loaded.map(shortModel).join(', ')}` : '💤 no model loaded');
  const dl = snap.downloads || [];
  const total = dl.reduce((n, d) => n + d.total, 0);
  const done = dl.reduce((n, d) => n + d.done, 0);
  if (dl.length) parts.push(`⏬ ${shortModel(dl[0].name)}${dl.length > 1 ? ` +${dl.length - 1}` : ''} ${total ? `${Math.floor((done / total) * 100)}%` : '…'}`);
  $('usageText').textContent = parts.join(' · ');
  $('usageText').title = [snap.vram?.name, 'Memory in use right now. Hover the tray icon or the taskbar button to see it there too.'].filter(Boolean).join('\n');
  $('gpuWarn').hidden = !snap.gpuWarning; // 🎮 there is a card, but the model runs on the CPU
  $('gpuWarn').title = snap.gpuWarning || '';
  const bar = $('usageDownload');
  bar.hidden = !dl.length;
  if (total) { bar.max = total; bar.value = done; } else bar.removeAttribute('value');
  $('usageBar').hidden = false;
}
window.assistant.onUsage(showUsage);
window.assistant.getUsage().then(showUsage).catch(() => {});
$('gpuWarn').addEventListener('click', async () => { await openSettings(); showTab('models'); });
$('usageUnload').addEventListener('click', async () => {
  $('usageText').textContent = '💤 Unloading…';
  await window.assistant.unloadModels();
});
$('saveSettings').addEventListener('click', saveSettings);
modelEl.addEventListener('change', async () => {
  showModelWarning();
  const r = await window.assistant.saveSettings({ model: modelEl.value });
  if (r?.settings) showSwapButton(r.settings);
  mainModelChanged();
});

inputEl.addEventListener('keydown', (e) => {
  if (window.slash?.handleKey(e)) return; // 🧩 the "/" menu is open: arrows, Tab, Enter pick a command
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    // ⚡ Ctrl+Enter while Neko answers: stop the answer and ask this right away.
    if (busy && e.ctrlKey && (inputEl.value.trim() || window.attach.count())) {
      const before = queue.length;
      send(); // queues it at the end...
      if (queue.length > before) askNow(queue.length - 1); // ...then moves it to the front and stops the answer
      return;
    }
    send();
  }
});

// Questions typed into the floating cat's mini chat box arrive here,
// so they join this same conversation.
// ---------- 👀 Vision model setting ----------
let savedVision = { model: 'auto', keepAlive: '5m' };
const s0Vision = () => savedVision;
// The list offers "auto" plus only the models that can see (👀).
//   auto  ─► the chat model if it can see (no second model to load), else any model that can
function fillVision(vision) {
  savedVision = vision;
  $('visionModel').value = vision.model;
  const seers = modelInfos.filter((m) => m.capabilities?.includes('vision') && !m.cloud).map((m) => m.id);
  $('visionModels').replaceChildren(...['auto', ...seers].map((m) => Object.assign(document.createElement('option'), {
    value: m, label: m === 'auto' ? 'Auto: the chat model if it can see' : `${m}  👀`
  })));
  showVisionBadge(vision.model);
}
async function showVisionBadge(model) {
  const badge = $('visionBadge');
  if (!model) { badge.textContent = 'Off'; badge.className = 'badge'; return; }
  badge.textContent = 'checking…'; badge.className = 'badge';
  let st = { model: '', why: 'none' };
  try { st = await window.assistant.visionStatus(model); } catch { /* main process busy */ }
  if ($('visionModel').value.trim() !== model) return; // typed something else meanwhile
  badge.textContent = !st.model ? 'No model can see'
    : st.why === 'chat' ? `Ready: the chat model (${st.model})`
    : `Ready: ${st.model}`;
  badge.className = `badge ${st.model ? 'ok' : 'warn'}`;
}
$('visionModel').addEventListener('change', () => showVisionBadge($('visionModel').value.trim()));

// ---------- 📎 Attachments: button, drag & drop, Ctrl+V pictures ----------
window.attach.setup({ trayEl: $('attachTray'), dropZone: document.body, button: $('attach'), pasteTarget: inputEl });
window.attach.onError = (msg) => addBubble('error', `📎 ${msg}`);

// A question typed in the mini box (maybe with 📎 files) is sent from here,
// so both windows share one conversation.
// While an answer is running it's queued, same as typing here.
window.assistant.onMiniAsk(({ text, files }) => send({ text: text || '', files: files || [] }));

// ---------- Buddy avatar ----------

let buddy;
let currentCharacter = 'cat';
let statusNote = ''; // a short note shown instead of the greeting for a moment
const greeting = () => statusNote || (window.CHARACTERS[currentCharacter] || window.CHARACTERS.cat).greeting;

async function loadBuddy() {
  const s = await window.assistant.getSettings();
  currentCharacter = s.character;
  avatarImage = await window.assistant.getAvatar();
  const design = window.setCustomDesign(await window.assistant.getDesign()); // your own SVG, if any
  showDesignStatus(design);
  showPack(window.setCharacterPack(await window.assistant.getPack())); // 🎞️ your animated character, if any
  buddy = window.createBuddy($('buddy'), avatarImage, s.character);
  $('buddyStatus').textContent = greeting();
  // The moods live on the container, so they survive re-drawing the buddy.
  if (!moods) moods = window.createMoods($('buddy'), { onReaction: (name) => onMood(name) });
  moods.configure(s.buddy);
}
let moods = null;
window.assistant.onBuddyReact((name) => moods?.react(name));
window.assistant.onBuddyConfig((cfg) => {
  moods?.configure(cfg);
  // Resized (Ctrl + wheel) or /focus while Settings is open: show it, or Save would undo it.
  $('buddyFocus').checked = !!cfg.focus;
  $('buddySize').value = String(cfg.size || 1);
  $('buddySizeLabel').textContent = `${Math.round((cfg.size || 1) * 100)}%`;
});
inputEl.addEventListener('input', () => moods?.poke()); // typing wakes him up
window.assistant.onBuddyState(({ state, label, tool }) => {
  buddy?.setState(state);
  moods?.setState(state, tool);
  $('buddyStatus').textContent = label || greeting();
});

// When the theme is saved (from any window), recolor.
window.assistant.onThemeChanged((theme) => window.applyTheme(theme));
window.assistant.onCharacterChanged(loadBuddy);
window.assistant.onAvatarChanged(loadBuddy);
$('chooseAvatar').addEventListener('click', () => window.assistant.chooseAvatar());

// ---------- 🎨 Your own design (SVG) — guide: docs/CUSTOM-DESIGN.md ----------
function showDesignStatus(design) {
  const el = $('designStatus');
  if (!design) el.textContent = 'Using the built-in drawing.';
  else if (design.error) el.textContent = `😾 Your design couldn't be used: ${design.error}`;
  else if (design.missing.length) el.textContent = `✅ Using your design. Heads-up: no part named ${design.missing.join(', ')}, so those animations are skipped.`;
  else el.textContent = '✅ Using your design. All the main parts were found.';
  if (previewBuddy) previewBuddy = window.createBuddy($('themePreview'), null, editedCharacter || currentCharacter);
}
$('saveDesignTemplate').addEventListener('click', async () => {
  const r = await window.assistant.saveDesignTemplate(editedCharacter || currentCharacter);
  if (r.ok) $('designStatus').textContent = `📄 Template saved to ${r.file}. Edit it, then click "Load my design…".`;
});
$('chooseDesign').addEventListener('click', async () => {
  const r = await window.assistant.chooseDesign();
  if (r.error) $('designStatus').textContent = `😾 ${r.error}`;
});
$('resetDesign').addEventListener('click', () => window.assistant.resetDesign());

// ---------- 🎞️ Animated character pack — guide: docs/CHARACTER-PACK.md ----------
// The preview grid shows every state: your file, or (dimmed) what it falls back to.
function showPack(pack, note = '') {
  const grid = $('packGrid');
  grid.replaceChildren();
  if (!pack) {
    $('packStatus').textContent = note || 'No character pack loaded. Using the drawing.';
    return;
  }
  $('designStatus').textContent = '🎞️ Your animated character pack is in use, so the drawing (and any SVG design) is hidden. Remove the pack to see it again.';
  const own = window.PACK_STATES.filter((k) => pack.files[k]);
  $('packStatus').textContent = note || `✅ Using "${pack.name}": ${own.length} of ${window.PACK_STATES.length} pictures. Dimmed tiles borrow another picture.`;
  for (const key of window.PACK_STATES) {
    const hit = window.resolvePack(key, 'idle', pack);
    const tile = document.createElement('figure');
    tile.className = `pack-tile${hit.key === key ? '' : ' borrowed'}`;
    const img = document.createElement('img');
    img.src = hit.src;
    img.alt = key;
    const cap = document.createElement('figcaption');
    cap.textContent = hit.key === key ? key : `${key} → ${hit.key}`;
    tile.append(img, cap);
    grid.append(tile);
  }
}
$('savePackTemplate').addEventListener('click', async () => {
  const r = await window.assistant.savePackTemplate();
  if (r.ok) $('packStatus').textContent = `📁 Template folder made: ${r.folder}. Replace the pictures with yours (same names), then click "Load my pack…".`;
});
$('choosePack').addEventListener('click', async () => {
  const r = await window.assistant.choosePack();
  if (r.error) $('packStatus').textContent = `😾 ${r.error}`;
});
$('resetPack').addEventListener('click', () => window.assistant.resetPack());
$('buddySize').addEventListener('input', () => { $('buddySizeLabel').textContent = `${Math.round(Number($('buddySize').value) * 100)}%`; });
window.assistant.onPackProgress((text) => { $('packStatus').textContent = text; });
$('animatePack').addEventListener('click', async () => {
  $('packStatus').textContent = '🪄 Animating… (about 15 seconds)';
  const r = await window.assistant.animatePack();
  if (r.error) $('packStatus').textContent = `😾 ${r.error}`;
  else if (r.ok) setTimeout(() => { $('packStatus').textContent += ` Animated copies saved in: ${r.folder}`; }, 300);
});
$('resetAvatar').addEventListener('click', () => window.assistant.resetAvatar());
$('minimize').addEventListener('click', () => window.assistant.minimize());

// ---------- Updates ----------
//   checking -> downloading (with %) -> ready -> you click "Update now"

function describeUpdate(st) {
  const mine = `You have version ${st.appVersion}.`;
  switch (st.state) {
    case 'checking': return `${mine} Checking for updates…`;
    case 'none': return `${mine} You're up to date. ✅`;
    case 'downloading': return `${mine} Downloading version ${st.version}… ${st.percent ?? 0}%`;
    case 'ready': return `Version ${st.version} is ready to install.`;
    case 'error': return `${mine} Update check failed: ${st.message}`;
    case 'dev': return `${mine} ${st.message}`;
    default: return `${mine} Click "Check for updates" to look for a new version.`;
  }
}

function showUpdate(st) {
  $('updateStatus').textContent = describeUpdate(st);
  $('installUpdate').hidden = st.state !== 'ready';
  $('updateBanner').hidden = st.state !== 'ready';
  $('updateBannerText').textContent = `✨ Version ${st.version} is ready.`;
}

const installUpdate = () => {
  $('updateBannerText').textContent = 'Installing… Angry Blob Cat will be right back.';
  window.assistant.installUpdate();
};

window.assistant.onUpdateStatus(showUpdate);
$('checkUpdates').addEventListener('click', async () => showUpdate(await window.assistant.checkForUpdates().then(() => window.assistant.updateStatus())));
$('installUpdate').addEventListener('click', installUpdate);
$('updateBannerButton').addEventListener('click', installUpdate);
window.assistant.updateStatus().then(showUpdate);

window.assistant.getSettings().then((s) => window.applyTheme(s.theme));
loadModels();
history = readChat(CHAT); // 💾 carry on where you left off
loadBuddy().then(() => { if (!messagesEl.children.length) drawChat(); });
window.assistant.localAiStatus().then(({ up }) => onAiUpDown(up)).catch(() => {});
// ⚡ An "event start" action runs when the app opens; with none, 🐱 voice-lines\greet says hi.
setTimeout(async () => { if (!(await window.assistant.fireAction('event', 'start'))) window.voice.moodCue('greet'); }, 1200);
inputEl.focus();


// ---------- Sounds, voice and microphone ----------
//
//   main.js says "play the reply sound"  ->  voice.js plays the file
//   answer finished                      ->  voice.js reads it aloud (if on)
//   🎤 click -> recording (red)  -> click again -> Whisper turns it into text
//

// ⚡ An "event done / error / reply" action, or 🐱 a "done" / "error" voice line, plays instead of the beep.
const SOUND_CUES = { action: 'done', error: 'error' };
const SOUND_EVENTS = { reply: 'reply', notify: 'reply', action: 'done', error: 'error' };
window.assistant.onPlaySound(async (name) => {
  if (SOUND_EVENTS[name] && await window.assistant.fireAction('event', SOUND_EVENTS[name])) return;
  if (SOUND_CUES[name] && await window.voice.moodCue(SOUND_CUES[name])) return;
  window.voice.playSound(name);
});

// 😺 A mood started (here or on the floating cat): your "mood <name>" action runs,
// or, with none, the voice-lines\<name> clip plays.
async function onMood(name) {
  if (await window.assistant.fireAction('mood', name).catch(() => false)) return;
  window.voice.moodCue(name);
}

// ⚡ Run an action's steps (main.js picked the action; see src/actions.js).
//   clip mrrp -> your voice line     say "..." -> spoken in Neko's voice
//   react love -> a mood on the cat  notify "..." -> Windows notification
//   prompt "..." -> added to your next message   ask "..." -> sent to Neko like you typed it
//   tool name {json} -> runs one tool (main.js; Yes/No if it changes something)
//   remember "..." -> Memories.md, after you click Yes
// Actions run one after another, never on top of each other.
let actionQueue = Promise.resolve();
// Waits (up to a minute) while Neko is reading an answer aloud, so an action never cuts it off.
async function waitQuiet() {
  for (let i = 0; i < 240 && window.voice.isSpeaking(); i++) await new Promise((r) => setTimeout(r, 250));
}
async function runAction(action) {
  const steps = action.steps || [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.type === 'clip' || step.type === 'say') await waitQuiet();
    try {
      if (step.type === 'clip') await window.voice.playCue(step.arg, { force: true, cooldown: false, wait: true });
      else if (step.type === 'say') await window.voice.speak(step.arg, { force: true });
      else if (step.type === 'react') await window.assistant.buddyReact(step.arg);
      else if (step.type === 'notify') await window.assistant.actionNotify(action.name, step.arg);
      else if (step.type === 'prompt') await window.assistant.actionPrompt(action.name, step.arg);
      else if (step.type === 'ask') send({ text: step.arg, files: [], fromAction: true }); // queued if Neko is busy
      else if (step.type === 'tool') {
        const r = await window.assistant.actionTool(action.name, step.arg, step.args || {});
        addBubble(r.error ? 'error' : 'assistant', `⚡ **${action.name}** · ${r.label}\n\n${r.result.length > 1500 ? `${r.result.slice(0, 1500)}…` : r.result}`);
        if (r.error) break; // a failed step stops the ones after it
      } else if (step.type === 'remember') {
        const r = await window.assistant.actionRemember(action.name, step.arg);
        if (!r.ok) { addBubble('error', `⚡ ${action.name}: not remembered (${r.error})`); break; }
      } else if (['open', 'control', 'play', 'download'].includes(step.type)) {
        // Apps and music: main.js reads the file again and runs the step (Yes/No where needed).
        const r = await window.assistant.actionStep(action.id, i);
        if (r.ask) send({ text: r.ask, files: [], fromAction: true }); // control: Neko does the clicking
        else addBubble(r.error ? 'error' : 'assistant', `⚡ **${action.name}** · ${r.label}\n\n${r.result.length > 1500 ? `${r.result.slice(0, 1500)}…` : r.result}`);
        if (r.error) break;
      }
    } catch (err) { console.warn(`Action "${action.name}" step ${step.type} failed:`, err); }
  }
}
window.assistant.onActionRun((action) => { actionQueue = actionQueue.then(() => runAction(action)); });
// Moods on the floating cat (petting, grabbing...) are played here, so both windows share one cool-down.
window.assistant.onVoiceLine((cue) => onMood(cue));

// Mouth moves while talking (in this window and on the floating cat).
window.voice.setTalkHandler((on) => window.assistant.setTalking(on));

// 🔇 / 🔊 button in the top bar: quick on/off for "Read answers aloud".
async function applyVoiceButtons() {
  const s = await window.assistant.getSettings();
  $('voiceToggle').textContent = s.voice.speak ? '🔊' : '🔇';
  $('voiceToggle').classList.toggle('on', s.voice.speak);
  $('mic').hidden = !s.voiceInput.enabled;
}
$('voiceToggle').addEventListener('click', async () => {
  const s = await window.assistant.getSettings();
  await window.assistant.saveSettings({ voice: { ...s.voice, speak: !s.voice.speak } });
  if (s.voice.speak) window.voice.stopSpeaking();
  window.voice.refresh();
  applyVoiceButtons();
});
applyVoiceButtons();

// 🎤 Microphone. Shared by the main window and the mini chat (mini.js).
//   First click: start recording.  Second click: stop and turn speech into text.
async function micClick() {
  const mic = $('mic');
  if (mic.classList.contains('working')) return; // while Neko answers, what you say gets queued

  // Windows dictation (Win+H): Windows types into the box for us.
  const cfgNow = await window.assistant.getSettings();
  if (cfgNow.voiceInput.engine !== 'whisper') {
    if (window.voice.isDictating()) { window.voice.stopDictating(); mic.classList.remove('recording'); return; }
    mic.classList.add('recording');
    await window.voice.dictate(inputEl, {
      autoSend: cfgNow.voiceInput.autoSend,
      onSend: () => { mic.classList.remove('recording'); send(); },
      onEnd: () => mic.classList.remove('recording'),
      onError: (msg) => { mic.classList.remove('recording'); addBubble('error', msg); }
    });
    return;
  }

  if (!window.voice.isListening()) {
    try {
      window.voice.stopSpeaking();
      await window.voice.startListening();
      mic.classList.add('recording');
      mic.title = 'Listening… click to stop';
    } catch (err) {
      addBubble('error', `Couldn't use the microphone (${err.message}). ${window.onLinux ? 'Check your sound settings: is a microphone picked, and not muted?' : 'Check Windows Settings → Privacy & security → Microphone. Tip: Win+H also lets you dictate into any box.'}`);
    }
    return;
  }
  mic.classList.replace('recording', 'working');
  mic.title = 'Turning your words into text…';
  inputEl.placeholder = '🎧 Listening back…';
  try {
    const text = await window.voice.stopListening({
      onProgress: (pct) => { inputEl.placeholder = `⬇️ Downloading the voice model (first time only)… ${pct}%`; }
    });
    if (!text) addBubble('error', `I didn't catch anything. Try talking a little longer, or check your microphone in ${window.onLinux ? 'your sound settings' : 'Windows Settings → Sound'}.`);
    if (text) {
      inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + text;
      const s = await window.assistant.getSettings();
      if (s.voiceInput.autoSend) send();
      else inputEl.focus();
    }
  } catch (err) {
    addBubble('error', `Voice input didn't work: ${err.message}.${window.onLinux ? '' : ' Tip: press Win+H to use Windows dictation instead.'}`);
  } finally {
    mic.classList.remove('working', 'recording');
    mic.title = 'Talk instead of typing (click to start, click again to stop)';
    setBusy(busy); // puts the normal hint back in the box
  }
}
$('mic').addEventListener('click', micClick);

// 👂 Wake word: "Hey cat, …" (wake.js). The button pauses it: the microphone closes.
const WAKE_LOOK = {
  off: () => '👂 Paused: the microphone is closed. Click to listen again.',
  starting: () => '👂 Getting ready…',
  listening: (note) => `👂 Listening for "${note}". Click to pause (closes the microphone).`,
  heard: () => '👂 I\'m listening. Go on…',
  working: () => '👂 Writing down what you said…',
  error: (note) => `👂 Can't listen: ${note} Trying again every 30 seconds.`
};
let wakeCfg = {};
let sttModel = '';
let wakeTests = 0; // how often it heard you while Settings is open

function showWake(state, note) {
  const text = WAKE_LOOK[state](note);
  $('wakeToggle').className = state;
  $('wakeToggle').title = text;
  $('wakeStatus').textContent = !wakeCfg.enabled ? '' : state === 'listening' ? `✅ ${text.replace(' Click to pause (closes the microphone).', '')} Say it now to test.` : text;
  const yourTurn = state === 'heard' || state === 'working';
  if (yourTurn || statusNote.startsWith('👂')) {
    statusNote = yourTurn ? text : '';
    if (!busy) $('buddyStatus').textContent = greeting();
  }
}

window.wake.setup({
  model: () => sttModel,
  onState: showWake,
  // The 🎤 button is using the microphone, or the cat itself is saying the wake word.
  blocked: () => window.voice.isListening() || window.voice.isDictating() || $('mic').classList.contains('working') || window.voice.isSaying(/\b(cat|neko|kitty)\b/i),
  onHeard: () => {
    window.voice.playSound('wake');
    if ($('settings').open) { // testing: show that it worked, ask nothing
      $('wakeStatus').textContent = `🎉 Heard you! (${++wakeTests})`;
      return false;
    }
    window.voice.stopSpeaking(); // you talk, so the cat stops talking
    window.assistant.buddyReact('startled');
    return true;
  },
  onText: (text) => {
    if (/^(stop|cancel|never ?mind|be quiet|quiet|shush)\W*$/i.test(text)) { if (busy) stopAnswer(); return; }
    send({ text, files: [], spoken: wakeCfg.speak });
  },
  onError: (why) => addBubble('error', `👂 I heard the wake word, but couldn't write down your question: ${why}`)
});

async function applyWake(cfg) {
  wakeCfg = cfg || {};
  sttModel = (await window.assistant.getSettings()).voiceInput.model;
  $('wakeToggle').hidden = !wakeCfg.enabled;
  await window.wake.apply(wakeCfg);
}
window.assistant.onWakeChanged(applyWake);
$('wakeToggle').addEventListener('click', () => window.assistant.wakePause(!wakeCfg.paused));
window.assistant.getSettings().then((s) => applyWake(s.wake));

// ----- Settings → Sounds & Voice tab -----

const SOUND_LABELS = {
  reply: '💬 Answer ready',
  notify: '🔔 Answer ready (while away)',
  wake: '👂 It heard "Hey cat"',
  action: '✅ Action done',
  error: '⚠️ Something went wrong'
};

async function showSoundRows(s) {
  const info = await window.assistant.soundInfo(); // { reply: 'my-ding.mp3' or null, ... }
  $('soundRows').replaceChildren(...Object.keys(SOUND_LABELS).map((name) => {
    const row = document.createElement('div');
    row.className = 'sound-row';
    row.innerHTML = `
      <label class="check"><input type="checkbox" data-event="${name}" /> <span></span></label>
      <span class="file"></span>
      <button type="button" data-do="play" title="Play">▶</button>
      <button type="button" data-do="choose" title="Use your own .mp3 or .wav">Choose…</button>
      <button type="button" data-do="reset" title="Back to the built-in sound">Reset</button>`;
    row.querySelector('span').textContent = SOUND_LABELS[name];
    row.querySelector('input').checked = s.alerts.events[name] !== false;
    row.querySelector('.file').textContent = info[name] ? `🎵 ${info[name]}` : 'built-in';
    row.querySelector('[data-do="play"]').onclick = async () => {
      window.voice.refresh();
      window.voice.playSound(name, { force: true, volume: Number($('volume').value) });
    };
    row.querySelector('[data-do="choose"]').onclick = async () => {
      const r = await window.assistant.chooseSound(name);
      if (r?.error) $('settingsNote').textContent = r.error;
      window.voice.refresh();
      showSoundRows(s);
    };
    row.querySelector('[data-do="reset"]').onclick = async () => {
      await window.assistant.resetSound(name);
      window.voice.refresh();
      showSoundRows(s);
    };
    return row;
  }));
}

function fillVoiceList(selected) {
  const list = window.voice.voices();
  $('voiceName').replaceChildren(
    new Option(window.onLinux ? 'System default voice' : 'Windows default voice', ''),
    ...list.map((v) => new Option(`${v.name} (${v.lang})`, v.name))
  );
  $('voiceName').value = list.some((v) => v.name === selected) ? selected : '';
}

// 🎙️ Piper: the picked .onnx is kept here until you press Save.
let piperModel = '';
let piperExe = ''; // your own piper.exe, set in settings.json only

async function fillSoundTab(s) {
  $('notifyReplies').checked = s.alerts.notifyReplies;
  $('notifyActions').checked = s.alerts.notifyActions;
  $('soundOn').checked = s.alerts.sound;
  $('volume').value = s.alerts.volume;
  await showSoundRows(s);

  $('speakOn').checked = s.voice.speak;
  $('voiceStyle').value = ['words', 'piper'].includes(s.voice.style) ? s.voice.style : 'babble';
  piperModel = s.voice.piperModel || '';
  piperExe = s.voice.piperExe || '';
  showPiper();
  $('shorten').checked = !!s.voice.shorten;
  showVoiceStyle();
  fillVoiceList(s.voice.name);
  // Windows loads its voice list a moment later, so fill it again when ready.
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => fillVoiceList($('voiceName').value || s.voice.name);
  $('voiceRate').value = s.voice.rate;
  $('charPitch').checked = !s.voice.pitch;
  $('voicePitch').value = s.voice.pitch || window.voice.CHARACTER_PITCH[s.character] || 1;
  $('voicePitch').disabled = $('charPitch').checked;

  $('voiceLinesOn').checked = s.voiceLines?.enabled !== false;
  $('voiceLinesCooldown').value = s.voiceLines?.cooldown ?? 20;
  showVoiceLines();

  $('micOn').checked = s.voiceInput.enabled;
  $('autoSend').checked = s.voiceInput.autoSend;
  $('sttModel').value = s.voiceInput.model;
  $('sttEngine').value = window.onLinux || s.voiceInput.engine === 'whisper' ? 'whisper' : 'windows';
  $('sttModelRow').hidden = $('sttEngine').value !== 'whisper' && !s.wake.enabled;

  $('wakeOn').checked = s.wake.enabled;
  $('wakePhrase').value = s.wake.phrase;
  $('wakeSensitivity').value = s.wake.sensitivity;
  $('wakeSpeak').checked = s.wake.speak;
  wakeTests = 0;
}
// Babble has no Windows voice to pick; "words" has no shorten option.
function showVoiceStyle() {
  const style = $('voiceStyle').value;
  const babble = style === 'babble';
  $('voiceNameRow').hidden = style !== 'words';
  $('shortenRow').hidden = !babble;
  $('voiceMore').hidden = style !== 'words';
  $('piperBox').hidden = style !== 'piper';
  // A Piper voice has its own pitch (set it when you make the voice).
  $('charPitch').closest('label').hidden = style === 'piper';
  $('voicePitch').closest('label').hidden = style === 'piper';
  if (style === 'piper') showPiper();
}

async function showPiper() {
  const st = await window.assistant.piperStatus({ piperModel, piperExe });
  $('piperEngine').textContent = st.engine ? '✅ Engine: ready' : '⚠️ Engine: not installed';
  $('piperInstall').hidden = st.engine;
  $('piperModelName').textContent = !st.model ? 'Voice: none picked'
    : st.modelOk ? `✅ Voice: ${st.modelName}${st.sampleRate ? ` (${st.sampleRate} Hz)` : ''}`
    : `⚠️ ${st.modelError}`;
  $('piperModelName').title = st.model || '';
}
$('piperInstall').addEventListener('click', async () => {
  const btn = $('piperInstall');
  btn.disabled = true;
  btn.textContent = '⬇️ Downloading… 0%';
  const r = await window.assistant.piperInstall();
  btn.disabled = false;
  btn.textContent = '⬇️ Get Piper engine';
  if (!r.ok) $('settingsNote').textContent = `Piper download failed: ${r.error}`;
  showPiper();
});
window.assistant.onPiperProgress((pct) => {
  if ($('piperInstall').disabled) $('piperInstall').textContent = `⬇️ Downloading… ${pct}%`;
});
$('piperChoose').addEventListener('click', async () => {
  const r = await window.assistant.piperChoose();
  if (r.canceled) return;
  if (!r.ok) { $('settingsNote').textContent = r.error; return; }
  piperModel = r.model;
  $('settingsNote').textContent = 'Voice picked. Press ▶ Test voice to hear it, then Save.';
  showPiper();
});
$('voiceStyle').addEventListener('change', showVoiceStyle);
// The wake word always uses Whisper, so its model can be picked then too.
for (const id of ['sttEngine', 'wakeOn']) $(id).addEventListener('change', () => { $('sttModelRow').hidden = $('sttEngine').value !== 'whisper' && !$('wakeOn').checked; });
$('charPitch').addEventListener('change', () => { $('voicePitch').disabled = $('charPitch').checked; });

// ⚡ Actions (Settings -> General): one row per .md file in <vault>\Angry Blob Cat\Actions.
//   [✓] Good night   word "good night" · /night  →  react sleep, say "…"   ▶
const describeTrigger = (t) => (t.kind === 'word' ? `word "${t.value}"` : t.kind === 'slash' ? `/${t.value}` : `${t.kind} ${t.value}`) + (t.later ? ' (later)' : '');
const describeStep = (x) => `${x.type}${x.app ? ` ${x.app}:` : ''}${x.admin ? ' (admin)' : ''}${x.arg ? ` ${x.arg.length > 24 ? `${x.arg.slice(0, 24)}…` : x.arg}` : ''}${x.later ? ' (later)' : ''}`;
async function showActions() {
  const r = await window.assistant.listActions();
  const rows = (r.actions || []).map((a) => {
    const row = document.createElement('div');
    row.className = 'sound-row action-row';
    row.innerHTML = '<label class="check"><input type="checkbox" /> <b></b></label> <span class="file"></span> <button type="button" title="Run it now">▶</button>';
    row.querySelector('b').textContent = a.name;
    const box = row.querySelector('input');
    box.checked = a.enabled;
    box.disabled = !a.triggers.length || !a.steps.length; // nothing it could run: fix the file first
    box.onchange = async () => {
      const res = await window.assistant.setActionEnabled(a.id, box.checked);
      if (!res.ok) { $('settingsNote').textContent = res.error; box.checked = !box.checked; }
      window.slash?.refresh();
    };
    row.querySelector('.file').textContent = a.errors.length
      ? `⚠️ ${a.errors[0]}`
      : `${a.triggers.map(describeTrigger).join(' · ')}  →  ${a.steps.map(describeStep).join(', ')}`;
    row.title = `${a.file}${a.errors.length ? `\n${a.errors.join('\n')}` : ''}`;
    row.querySelector('button').onclick = () => window.assistant.testAction(a.id);
    return row;
  });
  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = r.error ? `Can't read the Actions folder: ${r.error}` : 'No actions yet. Press 📂: three examples are made for you (switched off). Tick one to try it.';
    rows.push(p);
  }
  $('actionRows').replaceChildren(...rows);
}
$('actionsOpen').addEventListener('click', async () => { await window.assistant.openActions(); showActions(); });
$('actionsRefresh').addEventListener('click', showActions);

// 📘 Skills (Settings -> General): one row per skill in <vault>\Angry Blob Cat\Skills.
//   [✓] Meeting notes   /meeting-notes · Turn a meeting … into decisions and to-dos.
async function showSkills() {
  const r = await window.assistant.listSkills();
  const rows = (r.skills || []).map((k) => {
    const row = document.createElement('div');
    row.className = 'sound-row action-row';
    row.innerHTML = '<label class="check"><input type="checkbox" /> <b></b></label> <span class="file"></span>';
    row.querySelector('b').textContent = k.name;
    const box = row.querySelector('input');
    box.checked = k.enabled;
    box.onchange = async () => {
      const res = await window.assistant.setSkillEnabled(k.id, box.checked);
      if (!res.ok) $('settingsNote').textContent = res.error;
      await showSkills();
      window.slash?.refresh();
    };
    row.querySelector('.file').textContent = k.needsOk ? `🛡️ Off until you allow it: ${k.flags.join(', ')}` : `/${k.id} · ${k.description}`;
    row.title = `${k.file}${k.when.length ? `\nStarts when you say: ${k.when.join(', ')}` : ''}${k.cut ? '\nLong file: Neko reads the first part only.' : ''}`;
    return row;
  });
  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = r.error ? `Can't read the Skills folder: ${r.error}` : 'No skills yet. Press 📂 to make the six starter skills.';
    rows.push(p);
  }
  $('skillRows').replaceChildren(...rows);
}
$('skillsOpen').addEventListener('click', async () => { await window.assistant.openSkills(); await showSkills(); window.slash?.refresh(); });
$('skillsRefresh').addEventListener('click', async () => { await showSkills(); window.slash?.refresh(); });

// 🐱 Voice lines: one row per voice-lines\<cue>\ folder that has clips in it.
const VOICE_LINE_LABELS = {
  greet: 'app opens / you say hi', purr: 'petting', love: 'thanks / good cat', happy: 'treats', grabbed: 'picked up',
  angry: 'bad cat / held too long', startled: 'boo!', dizzy: 'shaken around', sleep: 'falls asleep', wake: 'wakes up',
  done: 'a task finished', error: 'something went wrong'
};
async function showVoiceLines() {
  window.voice.refresh();
  const found = await window.voice.cues();
  const notes = (await window.assistant.voiceLineNotes().catch(() => ({}))) || {};
  const names = Object.keys(found).sort((a, b) => (a in VOICE_LINE_LABELS ? 0 : 1) - (b in VOICE_LINE_LABELS ? 0 : 1) || a.localeCompare(b));
  if (!names.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = 'No clips yet. Press 📂, drop a clip into a folder (for example purr), then 🔄.';
    $('voiceLineRows').replaceChildren(p);
    return;
  }
  $('voiceLineRows').replaceChildren(...names.map((cue) => {
    const row = document.createElement('div');
    row.className = 'sound-row';
    row.innerHTML = '<b></b> <span></span> <span class="file"></span> <button type="button" title="Play one">▶</button>';
    row.querySelector('b').textContent = cue;
    const label = [VOICE_LINE_LABELS[cue], notes[cue]].filter(Boolean).join(' · ') || `say *${cue}* in answers`;
    row.querySelector('span').textContent = `(${label})`;
    if (!VOICE_LINE_LABELS[cue] && !notes[cue]) row.title = 'Tip: describe when to use it in Soul.md (✏️ button)';
    row.querySelector('.file').textContent = `${found[cue].length} clip${found[cue].length === 1 ? '' : 's'}`;
    row.querySelector('button').onclick = () => window.voice.playCue(cue, { force: true });
    return row;
  }));
}
$('voiceLinesOpen').addEventListener('click', async () => { await window.assistant.openVoiceLines(); showVoiceLines(); });
$('voiceLinesRefresh').addEventListener('click', showVoiceLines);
$('voiceLinesSoul').addEventListener('click', () => window.assistant.editVoiceLinesInSoul());

function readSoundTab() {
  const events = {};
  document.querySelectorAll('#soundRows input[data-event]').forEach((c) => { events[c.dataset.event] = c.checked; });
  return {
    alerts: {
      notifyReplies: $('notifyReplies').checked,
      notifyActions: $('notifyActions').checked,
      sound: $('soundOn').checked,
      volume: Number($('volume').value),
      events
    },
    voice: {
      speak: $('speakOn').checked,
      style: $('voiceStyle').value,
      shorten: $('shorten').checked,
      name: $('voiceName').value,
      piperModel,
      piperExe,
      rate: Number($('voiceRate').value),
      pitch: $('charPitch').checked ? 0 : Number($('voicePitch').value)
    },
    voiceLines: {
      enabled: $('voiceLinesOn').checked,
      cooldown: Math.max(0, Number($('voiceLinesCooldown').value) || 0)
    },
    voiceInput: {
      enabled: $('micOn').checked,
      autoSend: $('autoSend').checked,
      engine: $('sttEngine').value,
      model: $('sttModel').value
    },
    wake: {
      enabled: $('wakeOn').checked,
      phrase: $('wakePhrase').value,
      sensitivity: $('wakeSensitivity').value,
      speak: $('wakeSpeak').checked
    }
  };
}

// ▶ Test voice: uses what's on screen right now, before you save.
$('testVoice').addEventListener('click', () => {
  const name = (window.CHARACTERS[editedCharacter] || window.CHARACTERS.cat).name;
  window.voice.speak(`Hi! I'm ${name}. This is how I sound.`, { force: true, override: readSoundTab().voice, character: editedCharacter })
    .then((r) => { if (r && !r.ok && r.error) $('settingsNote').textContent = `Custom voice didn't work (${r.error}), so you heard the system voice.`; });
});


// ---------- YouTube Music ----------
window.createPlayer($('player'));
$('musicOpen').addEventListener('click', () => window.assistant.musicShow());
$('musicSignIn').addEventListener('click', () => window.assistant.musicShow());


// ---------- Settings → Memory & Answers ----------
function describeMemory(st) {
  const parts = [];
  if (st.state === 'ready') parts.push(`✅ Index ready: ${st.chunks} pieces from ${st.notes} notes.`);
  if (st.state === 'indexing') parts.push(`⏳ ${st.detail || 'Reading notes…'}`);
  if (st.state === 'missing' || st.state === 'error') parts.push(`⚠️ ${st.detail} (Until then, memory uses plain word search.)`);
  if (st.state === 'idle') parts.push('The index builds in the background shortly after the app starts.');
  parts.push(`${st.memories} memories saved.`);
  return parts.join(' ');
}
async function showMemoryStatus() { $('memStatus').textContent = describeMemory(await window.assistant.memoryStatus()); }

// ---------- 🔎 Search, weather, news (Services → Web) ----------
let savedSearch = {};
function fillSearch(sr) {
  savedSearch = sr;
  $('searchEngine').value = sr.engine;
  $('searxngUrl').value = sr.searxngUrl;
  $('weatherPlace').value = sr.place;
  $('weatherUnits').value = sr.units;
  $('newsFeeds').value = sr.feeds.map((f) => `${f.name} | ${f.url}`).join('\n');
  showEngineRows();
}
function showEngineRows() {
  $('braveKeyRow').hidden = $('searchEngine').value !== 'brave';
  $('searxRow').hidden = $('searchEngine').value !== 'searxng';
}
$('searchEngine').addEventListener('change', showEngineRows);
function readSearch() {
  const feeds = $('newsFeeds').value.split('\n').map((line) => {
    const [name, url] = line.includes('|') ? line.split('|').map((x) => x.trim()) : [line.trim(), line.trim()];
    return /^https?:\/\//i.test(url || '') ? { name: name || url, url } : null;
  }).filter(Boolean);
  return { ...savedSearch, engine: $('searchEngine').value, searxngUrl: $('searxngUrl').value.trim() || 'http://127.0.0.1:8080',
    place: $('weatherPlace').value.trim(), units: $('weatherUnits').value, feeds };
}

// ---------- 💬 Discord tab ----------
let discordInvite = '';
function showDiscordStatus(st) {
  if (!st) return;
  discordInvite = st.invite || '';
  const badge = $('discordBadge');
  badge.textContent = st.online ? 'Online' : st.hasToken ? 'Offline' : 'Not set up';
  badge.className = `badge ${st.online ? 'ok' : st.hasToken ? 'warn' : ''}`;
  $('discordStatus').textContent = st.online
    ? `✅ Logged in as ${st.user} · in ${st.guilds} server(s)${st.ownerKnown ? '' : ' · ⚠️ couldn\'t tell who owns the bot: fill in your user id below'}`
    : st.status || '';
  $('discordInvite').disabled = !st.online;
  $('discordTest').disabled = !st.online;
  if (st.presence) $('presenceStatus').textContent = st.presence.connected ? '✅ Connected to the Discord app' : 'Not connected (is Discord open? is it turned on?)';
}
window.assistant.onDiscordStatus(showDiscordStatus);

let savedDiscord = null;
async function fillDiscordTab(s) {
  const d = s.discord;
  savedDiscord = d;
  $('discordToken').value = '';
  $('discordOn').checked = d.enabled;
  $('discordAlertActions').checked = d.alerts.actions;
  $('discordAlertAway').checked = d.alerts.onlyAway;
  $('discordGpuTemp').value = d.alerts.gpuTemp;
  $('discordDiskFree').value = d.alerts.diskFree;
  $('discordBriefing').value = d.alerts.briefing || '';
  $('discordChannels').value = d.channels.join(', ');
  $('discordGuests').checked = d.guests;
  $('discordGuestDMs').checked = d.guestDMs;
  $('discordGuestFiles').checked = d.guestFiles;
  $('discordGuestImages').checked = d.guestImages;
  $('discordOwner').value = d.ownerId;
  $('presenceOn').checked = d.presence.enabled;
  $('presenceAppId').value = d.presence.appId;
  $('presenceImage').value = d.presence.imageKey;
  $('presenceState').value = d.presence.stateText;
  showDiscordStatus(await window.assistant.discordStatus());
}

function readDiscordTab() {
  return {
    discord: {
      ...savedDiscord,
      enabled: $('discordOn').checked,
      ownerId: $('discordOwner').value.trim().replace(/\D/g, ''),
      guests: $('discordGuests').checked,
      guestDMs: $('discordGuestDMs').checked,
      guestFiles: $('discordGuestFiles').checked,
      guestImages: $('discordGuestImages').checked,
      channels: $('discordChannels').value.split(',').map((c) => c.trim().replace(/^#/, '')).filter(Boolean),
      alerts: {
        actions: $('discordAlertActions').checked,
        onlyAway: $('discordAlertAway').checked,
        gpuTemp: Math.max(0, Number($('discordGpuTemp').value) || 0),
        diskFree: Math.max(0, Number($('discordDiskFree').value) || 0),
        briefing: $('discordBriefing').value
      },
      presence: {
        enabled: $('presenceOn').checked,
        appId: $('presenceAppId').value.trim().replace(/\D/g, ''),
        imageKey: $('presenceImage').value.trim(),
        stateText: $('presenceState').value.trim() || 'Grumpy but helpful'
      }
    }
  };
}

// 🌐 Browser dashboard
function showDashboard(st) {
  const lan = st.lan?.length ? ` On your Wi-Fi: ${st.lan.join(' or ')} (open the secret link once on each device).` : '';
  $('dashStatus').textContent = st.running ? `Running at ${st.url}.${lan}` : st.error ? `😾 ${st.error}` : 'Off. Tick the box and click Save to start it.';
  for (const id of ['dashOpen', 'dashCopy', 'dashNewLink']) $(id).disabled = !st.running;
}
window.assistant.onDashboardState(showDashboard);
$('dashOpen').addEventListener('click', async () => showDashboard(await window.assistant.dashboardOpen()));
$('dashCopy').addEventListener('click', async () => {
  if (await window.assistant.dashboardCopyLink()) $('dashStatus').textContent = 'Secret link copied. Paste it into your browser. Keep it private!';
});
$('dashNewLink').addEventListener('click', async () => {
  showDashboard(await window.assistant.dashboardNewLink());
  $('dashStatus').textContent += ' New link made: old links no longer work.';
});

// 🐙 GitHub token
function showGithubStatus(st) {
  $('githubBadge').textContent = st.connected ? `Connected as ${st.user}` : st.error ? 'Token problem' : 'Not connected';
  $('githubBadge').className = `badge ${st.connected ? 'ok' : 'warn'}`;
  $('githubBadge').title = st.error || '';
}
$('githubSaveToken').addEventListener('click', async () => {
  const token = $('githubToken').value.trim();
  if (!token) return;
  $('githubBadge').textContent = 'Checking…';
  showGithubStatus(await window.assistant.githubSaveToken(token));
  $('githubToken').value = '';
});
$('githubForget').addEventListener('click', async () => {
  showGithubStatus(await window.assistant.githubSaveToken(''));
});

$('discordSaveToken').addEventListener('click', async () => {
  const token = $('discordToken').value.trim();
  if (!token) { $('discordStatus').textContent = 'Paste the bot token first (Bot page → Reset Token → Copy).'; return; }
  $('discordOn').checked = true;
  await window.assistant.saveSettings(readDiscordTab()); // turn it on
  $('discordStatus').textContent = '⏳ Connecting…';
  showDiscordStatus(await window.assistant.discordSaveToken(token));
  $('discordToken').value = '';
});
$('discordInvite').addEventListener('click', () => { if (discordInvite) window.open(discordInvite); });
$('discordTest').addEventListener('click', async () => { $('discordStatus').textContent = await window.assistant.discordTest(); });

function fillMemoryTab(s) {
  $('memOn').checked = s.memory.enabled;
  $('memRecall').checked = s.memory.autoRecall;
  $('memVault').checked = s.memory.indexVault;
  $('memModel').value = s.memory.embedModel;
  $('memDevice').value = s.memory.device;
  $('keepAlive').value = String(s.speed.keepAlive);
  $('thinking').value = s.speed.thinking;
  $('replyStyle').value = s.speed.style || 'normal';
  $('historyLimit').value = s.speed.historyLimit;
  $('answerMinutes').value = s.speed.answerMinutes ?? 15;
  $('toolSteps').value = s.speed.toolSteps ?? 24;
  $('warmUp').checked = s.speed.warmUp;
  $('toolPicking').checked = s.speed.toolPicking !== false;
  fillModelsTab(s);
  $('modelDevice').value = s.speed.device === 'ram' ? 'ram' : 'auto'; // an old 'gpu' works the same as 'auto'
  showMemoryStatus();
}

// ---------- 🧩 Models (quick model, backup model, other servers, optional Claude) ----------
function fillModelPicker(el, value, offText) {
  el.replaceChildren(new Option(offText, ''));
  for (const m of modelInfos) {
    if (m.capabilities && m.capabilities.includes('embedding') && !m.capabilities.includes('completion')) continue;
    el.add(new Option(modelLabel(m), m.id));
  }
  if (value && ![...el.options].some((o) => o.value === value)) el.add(new Option(`${value} (not available now)`, value));
  el.value = value || '';
}
async function showProviderKeys() {
  const st = await window.assistant.providersStatus();
  $('weakKeys').hidden = !st.weakKeys;
  $('braveKey').placeholder = st.braveKey ? 'Key saved (type a new one to replace it)' : 'API key';
  $('meshyBadge').textContent = st.meshyKey ? 'Key saved' : 'No key';
  $('meshyBadge').className = `badge ${st.meshyKey ? 'ok' : ''}`;
  $('openaiKey').placeholder = st.openaiKey ? 'Key saved (type a new one to replace it)' : 'API key (most local servers don\'t need one)';
}
function fillModelsTab(s) {
  fillModelPicker($('quickModel'), s.routing?.quickModel, 'Off: always use the model at the top');
  fillModelPicker($('fallbackModel'), s.routing?.fallbackModel, 'Off');
  fillModelPicker($('helperModel'), s.routing?.helperModel, 'Same model as the chat');
  $('openaiOn').checked = !!s.providers?.openai?.enabled;
  $('openaiUrl').value = s.providers?.openai?.baseUrl || '';
  window.assistant.cloudStatus().then(showCloud);
  showProviderKeys();
}
for (const [kind, input, save, forget] of [['openai', 'openaiKey', 'openaiSaveKey', 'openaiForget'], ['meshy', 'meshyKey', 'meshySaveKey', 'meshyForget'], ['brave', 'braveKey', 'braveSaveKey', 'braveForget']]) {
  $(save).addEventListener('click', async () => {
    const key = $(input).value.trim();
    if (!key) return;
    await window.assistant.providersSaveKey(kind, key);
    $(input).value = '';
    showProviderKeys();
  });
  $(forget).addEventListener('click', async () => { await window.assistant.providersSaveKey(kind, ''); showProviderKeys(); });
}

// ---------- ☁️ Cloud services (src/cloud.js): one picker, one saved key per service ----------
let cloudServices = [];
const EFFORT_NAMES = { '': 'Automatic (the service decides)', off: 'Off: answers right away', low: 'Low: fastest, cheapest', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max: slowest, costs most' };
const cloudNow = () => cloudServices.find((c) => c.id === $('cloudPick').value) || cloudServices[0];
function showCloud(services) {
  cloudServices = services;
  const pick = $('cloudPick').value || services.find((c) => c.on)?.id || services[0].id;
  $('cloudPick').replaceChildren(...services.map((c) => new Option(`${c.name}${c.hasKey ? (c.on ? '  ✅ on' : '  🔑 key saved, off') : ''}`, c.id)));
  $('cloudPick').value = pick;
  const on = services.filter((c) => c.on && c.hasKey);
  $('cloudBadge').textContent = on.length > 2 ? `${on.length} on` : on.map((c) => c.name).join(', ') || 'Off';
  $('cloudBadge').className = `badge ${on.length ? 'ok' : ''}`;
  const c = cloudNow();
  $('cloudKeyLink').href = c.keyUrl;
  $('cloudKeyLink').textContent = `open the ${c.name} key page`;
  $('cloudKey').placeholder = c.hasKey ? 'Key saved (type a new one to replace it)' : c.hint;
  $('cloudForget').disabled = $('cloudCheck').disabled = $('cloudOn').disabled = !c.hasKey;
  $('cloudOn').checked = c.on && c.hasKey;
  $('cloudOnText').textContent = `Show ${c.name} models in the model list`;
  $('cloudEffortRow').hidden = !c.efforts.length;
  $('cloudEffort').replaceChildren(...[...(c.id === 'claude' ? [] : ['']), ...c.efforts].map((e) => new Option(EFFORT_NAMES[e], e)));
  $('cloudEffort').value = c.effort;
  $('cloudFilterRow').hidden = !c.canFilter;
  $('cloudFilter').value = c.filter;
  $('cloudNote').textContent = `${c.note ? `${c.note} ` : ''}When ${c.name} answers, your message, the matching memories, tool results and pictures (or their descriptions) are sent to that service. The key is saved encrypted on this PC.`;
}
async function setCloud(changes) {
  const r = await window.assistant.cloudSet(cloudNow().id, changes);
  showCloud(r.services);
  if (!r.ok) { $('cloudResult').textContent = `❌ ${r.error}`; return false; }
  await loadModels();
  // The Quick, Second and Helpers pickers get the new models too, keeping what's picked there.
  fillModelPicker($('quickModel'), $('quickModel').value, 'Off: always use the model at the top');
  fillModelPicker($('fallbackModel'), $('fallbackModel').value, 'Off');
  fillModelPicker($('helperModel'), $('helperModel').value, 'Same model as the chat');
  return true;
}
async function checkCloud() {
  const { id } = cloudNow();
  $('cloudResult').textContent = '⏳ Checking the key…';
  const r = await window.assistant.cloudCheck(id);
  if (cloudNow().id === id) $('cloudResult').textContent = r.text; // you may have picked another one meanwhile
}
$('cloudPick').addEventListener('change', () => { $('cloudResult').textContent = ''; $('cloudKey').value = ''; showCloud(cloudServices); });
$('cloudSaveKey').addEventListener('click', async () => {
  const key = $('cloudKey').value.trim();
  if (!key) return;
  $('cloudKey').value = '';
  if (await setCloud({ key })) checkCloud();
});
$('cloudForget').addEventListener('click', async () => { if (await setCloud({ key: '' })) $('cloudResult').textContent = 'Key forgotten.'; });
$('cloudCheck').addEventListener('click', checkCloud);
$('cloudOn').addEventListener('change', () => setCloud({ on: $('cloudOn').checked }));
$('cloudEffort').addEventListener('change', () => setCloud({ effort: $('cloudEffort').value }));
$('cloudFilter').addEventListener('change', () => setCloud({ filter: $('cloudFilter').value.trim() }));

// ---------- 🧱 Blender ----------
function showBlenderInfo(info) {
  $('blenderBadge').textContent = info?.ok ? `Blender ${info.version}` : 'Not found';
  $('blenderBadge').className = `badge ${info?.ok ? 'ok' : ''}`;
  $('blenderStatus').textContent = info?.ok ? `Using ${info.exe}. Models are saved in ${info.folder}.` : (info?.error || '');
}
$('blenderFind').addEventListener('click', async () => {
  $('blenderStatus').textContent = 'Looking for Blender…';
  showBlenderInfo(await window.assistant.blenderInfo($('blenderExe').value.trim()));
});
$('models3dFolderOpen').addEventListener('click', () => window.assistant.models3dOpenFolder());

// ---------- 🧩 Outside tools (MCP) ----------
function showMcpStatus(st) {
  const list = $('mcpList');
  list.replaceChildren();
  const servers = st?.servers || [];
  const ok = servers.filter((x) => !x.error);
  $('mcpBadge').textContent = !servers.length ? 'Off' : `${ok.length} connected`;
  $('mcpBadge').className = `badge ${ok.length ? 'ok' : servers.length ? 'warn' : ''}`;
  for (const x of servers) {
    const li = document.createElement('li');
    li.textContent = x.error ? `❌ ${x.name}: ${x.error}` : `✅ ${x.name}: ${x.tools} tool${x.tools === 1 ? '' : 's'}`;
    list.append(li);
  }
}
window.assistant.onMcpStatus(showMcpStatus);
$('controlOpenLog').addEventListener('click', () => window.assistant.controlOpenLog());
$('mcpOpenConfig').addEventListener('click', () => window.assistant.mcpOpenConfig());
$('mcpReload').addEventListener('click', async () => {
  $('mcpBadge').textContent = 'Connecting…';
  showMcpStatus(await window.assistant.mcpReload());
});

function readMemoryTab() {
  return {
    providers: {
      openai: { enabled: $('openaiOn').checked, baseUrl: $('openaiUrl').value.trim() || 'http://127.0.0.1:1234/v1' } // Claude and the other cloud services save themselves (setCloud)
    },
    routing: { quickModel: $('quickModel').value, fallbackModel: $('fallbackModel').value, helperModel: $('helperModel').value },
    memory: {
      enabled: $('memOn').checked,
      autoRecall: $('memRecall').checked,
      indexVault: $('memVault').checked,
      embedModel: $('memModel').value.trim() || 'embeddinggemma',
      device: $('memDevice').value || 'auto'
    },
    speed: {
      keepAlive: $('keepAlive').value === '-1' ? -1 : $('keepAlive').value,
      thinking: $('thinking').value,
      style: $('replyStyle').value,
      historyLimit: limit('historyLimit', 6, 200, 30),
      answerMinutes: $('answerMinutes').value === '' ? 15 : Math.max(0, Math.min(240, Number($('answerMinutes').value) || 0)),
      toolSteps: limit('toolSteps', 4, 60, 24),
      warmUp: $('warmUp').checked,
      toolPicking: $('toolPicking').checked,
      device: $('modelDevice').value
    }
  };
}

$('memReindex').addEventListener('click', async () => {
  $('memStatus').textContent = '⏳ Reading your notes…';
  $('memStatus').textContent = describeMemory(await window.assistant.memoryReindex());
});
$('memOpen').addEventListener('click', () => window.assistant.memoryOpenFolder());
$('soulOpen').addEventListener('click', () => window.assistant.soulOpen());


// ---------- ✨ Look (Theme tab): fonts, bubbles, spacing, glass, picture ----------
//   every change is shown right away (live preview); Cancel puts the saved look back.
let savedLook = {};
let editedLook = {};
let bgUrl = '';

async function loadLook() {
  const s = await window.assistant.getSettings();
  savedLook = window.completeLook(s.look);
  bgUrl = await window.assistant.getBackground();
  window.applyLook(savedLook, bgUrl);
}
loadLook();
window.assistant.onLookChanged(loadLook);

// Which control sets which look value, and how to show its number.
const LOOK_CONTROLS = [
  ['lookFont', 'font', 'value'],
  ['lookFontSize', 'fontSize', 'number', (v) => `${v}px`],
  ['lookBubble', 'bubble', 'value'],
  ['lookRadius', 'radius', 'number', (v) => `${v}px`],
  ['lookDensity', 'density', 'value'],
  ['lookGlass', 'glass', 'value'],
  ['lookBuddySize', 'buddySize', 'number', (v) => `${v}px`],
  ['lookDim', 'backgroundDim', 'number', (v) => `${Math.round(v * 100)}%`],
  ['lookBuddyBar', 'buddyBar', 'checked'],
  ['lookAvatars', 'avatars', 'checked'],
  ['lookAnim', 'animations', 'checked'],
  ['lookBg', 'background', 'checked']
];

function showLookValues() {
  for (const [id, key, kind, fmt] of LOOK_CONTROLS) {
    const el = $(id);
    if (kind === 'checked') el.checked = !!editedLook[key];
    else el.value = editedLook[key];
    if (fmt) $(`${id}Val`).textContent = fmt(editedLook[key]);
  }
}

function fillLookEditor(s) {
  if (!$('lookFont').options.length) {
    $('lookFont').replaceChildren(...window.LOOK_FONTS.map(([v, label]) => new Option(label, v)));
  }
  savedLook = window.completeLook(s.look);
  editedLook = { ...savedLook };
  showLookValues();
}

for (const [id, key, kind, fmt] of LOOK_CONTROLS) {
  $(id).addEventListener('input', () => {
    const el = $(id);
    editedLook[key] = kind === 'checked' ? el.checked : kind === 'number' ? Number(el.value) : el.value;
    if (fmt) $(`${id}Val`).textContent = fmt(editedLook[key]);
    window.applyLook(editedLook, bgUrl);
  });
}

$('lookChooseBg').addEventListener('click', async () => {
  if (!(await window.assistant.chooseBackground())) return;
  bgUrl = await window.assistant.getBackground();
  editedLook.background = true;
  showLookValues();
  window.applyLook(editedLook, bgUrl);
});
$('lookClearBg').addEventListener('click', async () => {
  await window.assistant.clearBackground();
  bgUrl = '';
  editedLook.background = false;
  showLookValues();
  window.applyLook(editedLook, bgUrl);
});
$('lookReset').addEventListener('click', () => {
  editedLook = { ...window.LOOK_DEFAULTS };
  showLookValues();
  window.applyLook(editedLook, bgUrl);
});
