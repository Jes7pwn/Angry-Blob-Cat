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
//     -> window.assistant.send(history)      (goes to main.js, then Ollama)
//     -> onToken(piece) fires many times     (reply grows on screen)
//     -> send() finishes                     (save reply to history)
// ------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const inputEl = $('input');
const modelEl = $('model');

// The conversation so far. Ollama has no memory of its own,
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

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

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
      img.addEventListener('loadeddata', scrollToBottom);
    } else {
      img = document.createElement('img');
      img.src = dataUrl;
      img.alt = prompt;
      img.title = `${prompt}\n\nClick to open full size`;
      img.addEventListener('click', () => window.assistant.imageAction('open', file));
      img.addEventListener('load', scrollToBottom);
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
  scrollToBottom();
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
  if (!busy) { history.push(...pendingNotes); pendingNotes = []; }
});

// Errors use the same row style as you, but in red.
function addBubble(role, text) {
  return addRow(role, text).bubble;
}

function showEmpty() {
  const name = (window.CHARACTERS[currentCharacter] || window.CHARACTERS.cat).name;
  messagesEl.innerHTML = `<p class="empty">Hi, I'm ${name}.<br>Press Ctrl+Shift+Space anytime to summon me.</p>`;
}

function setBusy(on) {
  busy = on;
  $('send').hidden = on;
  $('stop').hidden = !on;
  inputEl.disabled = on;
}

// ---------- Sending a message ----------

async function send() {
  const text = inputEl.value.trim();
  if ((!text && !window.attach.count() && !miniFiles) || busy) return;
  if (window.attach.isBusy()) { addBubble('error', 'Still reading your attachment. One second, then send again.'); return; }

  // 🎯 "/focus" turns focus mode on/off (the cat holds perfectly still).
  if (/^\/focus$/i.test(text)) {
    inputEl.value = '';
    const cfg = await window.assistant.setFocusMode(!(await window.assistant.getSettings()).buddy.focus);
    addBubble('assistant', cfg.focus ? '🎯 Focus mode on. I won\'t move a whisker. Type /focus again to let me wiggle.' : '😼 Focus mode off. Freedom!');
    return;
  }
  // 🎬 "/animate <what happens>" = make a video from the last picture.
  const animateCmd = /^\/animate\s+(.+)/is.exec(text);
  if (animateCmd) {
    inputEl.value = `Animate the last picture (from_image "last"): ${animateCmd[1]}`;
    return send();
  }
  // 🃏 "/quiz" = review the flashcards that are due today.
  if (/^\/quiz$/i.test(text)) {
    inputEl.value = 'Quiz me on my flashcards that are due today, one question at a time.';
    return send();
  }
  // 🧑‍🏫 "/coach" turns teaching mode on/off (hints first, lessons, quizzes, progress).
  if (/^\/coach$/i.test(text)) {
    inputEl.value = '';
    const s = await window.assistant.getSettings();
    const on = !s.coach.enabled;
    await window.assistant.saveSettings({ coach: { ...s.coach, enabled: on } });
    addBubble('assistant', on
      ? '🧑‍🏫 Coach mode on. I\'ll give hints before answers, explain errors step by step, and quiz you a little. Say "just show me" anytime. Type /coach to stop.'
      : '😼 Coach mode off. Straight answers again.');
    return;
  }
  // 💭 "/think" / "/nothink" switch thinking on/off ("/think high" picks a level).
  const thinkCmd = /^\/(nothink|think)(?:\s+(off|low|medium|high|default))?$/i.exec(text);
  if (thinkCmd) {
    inputEl.value = '';
    const s = await window.assistant.getSettings();
    // /nothink = off. /think = back to the last level you used (or medium). /think high = that level.
    const level = thinkCmd[1].toLowerCase() === 'nothink' ? 'off'
      : (thinkCmd[2] || (s.speed.thinking === 'off' ? (s.speed.lastThinking || 'medium') : s.speed.thinking)).toLowerCase();
    const lastThinking = s.speed.thinking !== 'off' ? s.speed.thinking : s.speed.lastThinking;
    await window.assistant.saveSettings({ speed: { ...s.speed, thinking: level, lastThinking } });
    if ($('thinking')) $('thinking').value = level;
    addBubble('assistant', level === 'off'
      ? '⚡ Thinking off. I answer right away now (faster, a bit less careful). Type /think to turn it back on.'
      : `💭 Thinking on (${level}). Slower, more careful answers. Type /nothink to switch it off.`);
    return;
  }
  // ⚡ "/short", "/caveman", "/normal" switch the reply style.
  const styleCmd = /^\/(short|caveman|normal)$/i.exec(text);
  if (styleCmd) {
    inputEl.value = '';
    const style = styleCmd[1].toLowerCase();
    const s = await window.assistant.getSettings();
    await window.assistant.saveSettings({ speed: { ...s.speed, style } });
    addBubble('assistant', { normal: '😼 Back to normal answers.', short: '⚡ Short answers from now on.', caveman: '🪨 Me talk short now. Me fast. Type /normal to stop.' }[style]);
    return;
  }
  // 😺 Did you say something the cat reacts to? (thanks, bad cat, treat, good night...)
  const heard = moods?.hear(text);
  if (heard) window.assistant.buddyReact(heard);

  if (!modelEl.value) {
    // Maybe the Local AI only just started: check once more before complaining.
    const { up } = await window.assistant.checkOllama();
    if (up) await loadModels();
  }
  if (!modelEl.value) {
    addBubble('error', localAiName === 'Ollama'
      ? 'I can\'t reach Ollama yet. Make sure it\'s running (llama icon in the tray), then click ↻ at the top. If it is running, check the address in ⚙ Settings → Services.'
      : 'I can\'t reach llama.cpp yet, or it has no models. Open ⚙ Settings → Services → Local AI: pick your models folder (and llama-server.exe if it wasn\'t found), then click ↻ at the top.');
    return;
  }

  inputEl.value = '';
  window.voice.stopSpeaking(); // a new question interrupts the old answer
  const files = miniFiles || window.attach.take(); // 📎 anything attached goes with this message
  miniFiles = null;
  const userRow = addRow('user', text);
  if (files.length) window.attach.renderList(userRow.bubble, files);
  history.push(files.length
    ? { role: 'user', content: text, attachments: files.map(({ id, name, kind }) => ({ id, name, kind })) }
    : { role: 'user', content: text });

  const { row, bubble, tools } = addRow('assistant');
  showTyping(bubble);
  let reply = '';
  setBusy(true);

  // Re-draw at most once per screen frame, so long replies stay smooth.
  let drawPending = false;
  const draw = () => {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      window.renderMarkdown(bubble, reply, { streaming: true });
      scrollToBottom();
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
    tools.querySelectorAll('.chip.running').forEach((c) => c.classList.replace('running', 'done'));
    const chip = document.createElement('span');
    chip.className = 'chip running';
    chip.textContent = label;
    tools.appendChild(chip);
    reply = '';
    showTyping(bubble);
    scrollToBottom();
  });

  // 🎨 A picture finished drawing: show it in this answer.
  const stopImageListening = window.assistant.onImage((data) => addPictures(row, data));

  const result = await window.assistant.send(history);
  stopListening();
  stopToolListening();
  stopImageListening();
  setBusy(false);
  tools.querySelectorAll('.chip.running').forEach((c) => c.classList.replace('running', 'done'));

  if (result.ok) {
    // The final text from main.js is the source of truth. (The last streamed
    // pieces can arrive a moment after the result, so we don't rely on them.)
    if (result.text) reply = result.text;
    window.renderMarkdown(bubble, reply || (result.stopped ? '_(stopped)_' : '_(no reply)_'));
    if (reply) addActions(row, reply);
    if (reply && !result.stopped) window.voice.speak(reply); // only if "Read answers aloud" is on
    history.push({ role: 'assistant', content: reply });
    if (pendingNotes.length) { history.push(...pendingNotes); pendingNotes = []; }
  } else {
    row.remove();
    history.pop(); // forget the message that failed, so you can retry
    addBubble('error', friendlyError(result.error));
  }
  scrollToBottom();
  inputEl.focus();
}

function friendlyError(message) {
  if (/fetch failed|ECONNREFUSED/i.test(message)) {
    return localAiName === 'Ollama'
      ? 'I can\'t reach Ollama. Start the Ollama app (look for the llama icon in your tray), then try again.'
      : 'I can\'t reach llama.cpp. Check ⚙ Settings → Services → Local AI (click "Open log" to see why it stopped), then try again.';
  }
  if (/does not support tools/i.test(message)) {
    return 'This model can\'t use tools (Gmail, Calendar, Drive). Pick a model like gpt-oss:20b at the top, or disconnect Google in ⚙ Settings.';
  }
  return `Something went wrong: ${message}`;
}

// ---------- Models ----------

// Each model is marked with what it can do (Ollama's /api/show, or llama.cpp's /models):
//   🔧 tools   👀 vision   💭 thinking   ⚠️ no tools   🧠 memory only (embedding model)
function modelLabel({ id, name, capabilities: caps, cloud, provider }) {
  const shown = provider === 'openai' ? `${name} (server)` : (id || name);
  name = cloud ? `☁️ ${name}` : shown;
  if (!caps) return name; // older Ollama or another server: we don't know, so no marks
  if (caps.includes('embedding') && !caps.includes('completion')) return `${name}  🧠 memory only`;
  const marks = [caps.includes('tools') ? '🔧' : '⚠️ no tools', caps.includes('vision') ? '👀' : '', caps.includes('thinking') ? '💭' : ''];
  return `${name}  ${marks.filter(Boolean).join(' ')}`;
}
let modelCaps = {}; // id -> capabilities (or null)
let localAiName = 'llama.cpp'; // which Local AI is on: 'llama.cpp' or 'Ollama' (from Settings)
let modelInfos = []; // everything the drop-down lists (also fills the quick/backup model pickers)

async function loadModels() {
  const s = await window.assistant.getSettings();
  localAiName = s.localBackend === 'ollama' ? 'Ollama' : 'llama.cpp';
  modelEl.replaceChildren();
  try {
    const infos = await window.assistant.modelInfo();
    if (infos.length === 0) {
      modelEl.add(new Option(localAiName === 'Ollama' ? 'No models yet: run "ollama pull llama3.2"'
        : 'No models yet: put .gguf files in your models folder (⚙ Settings → Services)', ''));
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
    modelEl.value = names.includes(s.model) ? s.model : (toolModel || '');
    if (modelEl.value !== s.model) await window.assistant.saveSettings({ model: modelEl.value });
    showModelWarning();
  } catch (err) {
    // Not an error bubble: Ollama is often just still starting. main.js keeps
    // checking and tells us the moment it answers (onOllamaStatus below).
    modelEl.add(new Option(`⏳ Waiting for ${localAiName}…`, ''));
  }
}

// Under the drop-down's tooltip: say plainly when the picked model can't use tools.
function showModelWarning() {
  const caps = modelCaps[modelEl.value];
  modelEl.title = !caps ? 'Pick a model'
    : caps.includes('tools') ? `Can do: ${caps.join(', ')}`
    : 'This model can\'t use tools, so Gmail, files, search and the rest are off while it\'s picked. It will still chat.';
  modelEl.classList.toggle('no-tools', !!caps && !caps.includes('tools'));
}

// main.js keeps checking Ollama and tells us when it comes up or goes away.
window.assistant.onOllamaStatus(({ up }) => {
  if (up) loadModels();
  else { modelEl.replaceChildren(new Option(`⏳ Waiting for ${localAiName}…`, '')); }
});

// ↻ button: check again right now.
$('refreshModels').addEventListener('click', async () => {
  const btn = $('refreshModels');
  btn.classList.add('spinning');
  modelEl.replaceChildren(new Option(`Checking ${localAiName}…`, ''));
  await window.assistant.checkOllama();
  await loadModels(); // other servers or Claude may answer even while Ollama is off
  setTimeout(() => btn.classList.remove('spinning'), 400);
});

// ---------- Settings panel ----------

// Tabs: show the panel whose data-panel matches the clicked tab.
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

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
  $('ollamaUrl').value = s.ollamaUrl;
  showLocalAiSettings(s);
  $('systemPrompt').value = s.systemPrompt;
  $('svcGoogle').checked = s.services.google;
  $('svcWeb').checked = s.services.web;
  $('svcObsidian').checked = s.services.obsidian;
  $('svcPc').checked = s.services.pc;
  $('svcCode').checked = s.services.code;
  $('svcMusic').checked = s.services.music;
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
  $('svcGithub').checked = s.services.github;
  $('svcDesk').checked = s.services.desk;
  $('svcLearn').checked = s.services.learn;
  $('svcCrosswalk').checked = s.services.crosswalk;
  $('svcMcp').checked = !!s.services.mcp;
  $('svcControl').checked = !!s.services.control;
  window.assistant.mcpStatus().then(showMcpStatus);
  $('dashEnabled').checked = s.dashboard.enabled;
  $('dashPort').value = String(s.dashboard.port);
  $('dashLan').checked = s.dashboard.lan;
  window.assistant.dashboardInfo().then(showDashboard);
  $('crosswalkInstinct').value = s.crosswalk.instinct;
  $('crosswalkWatch').checked = s.crosswalk.watch;
  $('crosswalkEvery').value = String(s.crosswalk.every);
  $('coachPython').value = s.coach.python;
  $('coachTimeout').value = String(s.coach.timeout);
  $('coachEnabled').checked = s.coach.enabled;
  $('coachLevel').value = s.coach.level;
  $('pythonInfo').textContent = 'checking…';
  window.assistant.pythonInfo().then((v) => { $('pythonInfo').textContent = v; });
  window.assistant.githubStatus().then(showGithubStatus);
  window.assistant.crosswalkStatus().then(showCrosswalkStatus);
  $('roam').checked = s.roam;
  $('miniAttach').checked = s.miniAttach;
  fillVision(s.vision);
  $('buddyFocus').checked = s.buddy.focus;
  $('buddyIdleMoods').checked = s.buddy.idleMoods;
  $('buddyReactions').checked = s.buddy.reactions;
  $('buddySleepAfter').value = String(s.buddy.sleepAfter);
  $('buddySize').value = String(s.buddy.size || 1);
  $('buddySizeLabel').textContent = `${Math.round((s.buddy.size || 1) * 100)}%`;
  $('tasksNote').value = s.obsidian.tasksNote;
  showVault(s.obsidian);
  showPcFolders(s.pcFolders);
  $('settingsNote').textContent = '';
  showGoogleStatus(await window.assistant.googleStatus());
  checkOllama();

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

  showTab('general');
  $('settings').returnValue = ''; // so closing with Cancel/Esc puts the saved look back
  $('settings').showModal();
}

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

// Is the Local AI (llama.cpp or Ollama) answering? Shown as a badge in Services.
async function checkOllama() {
  const badge = $('ollamaBadge');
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

// ---------- 🦙 Local AI: llama.cpp or Ollama ----------
function showLocalAiSettings(s) {
  $('localBackend').value = s.localBackend === 'ollama' ? 'ollama' : 'llamacpp';
  const l = s.llamacpp || {};
  $('llamaManage').checked = l.manage !== false;
  $('llamaModelsDir').value = l.modelsDir || '';
  $('llamaExe').value = l.exePath || '';
  $('llamaUrl').value = l.url || 'http://127.0.0.1:8080';
  $('llamaCtx').value = l.contextSize || 16384;
  $('llamaExtra').value = l.extraArgs || '';
  toggleLocalAiBoxes();
}
function toggleLocalAiBoxes() {
  const llama = $('localBackend').value === 'llamacpp';
  $('llamaBox').hidden = !llama;
  $('ollamaBox').hidden = llama;
}
$('localBackend').addEventListener('change', toggleLocalAiBoxes);
async function showLlamaStatus() {
  if ($('localBackend').value !== 'llamacpp') return;
  const st = await window.assistant.localAiStatus();
  const lines = [];
  lines.push(st.exe ? `✅ llama-server: ${st.exe}` : '⚠️ llama-server not found. In a terminal run: winget install llama.cpp (or click Browse…).');
  if ($('llamaModelsDir').value) lines.push(`📁 ${st.models} model${st.models === 1 ? '' : 's'} in the folder`);
  if (st.server.running) lines.push(`▶️ Started by the app (process ${st.server.pid})`);
  else if (st.up) lines.push('▶️ Running (started outside the app)');
  if (st.server.error) lines.push(`❌ ${st.server.error}`);
  $('llamaStatus').textContent = lines.join('\n');
}
$('llamaPickModels').addEventListener('click', async () => {
  const dir = await window.assistant.localAiPickModels();
  if (dir) $('llamaModelsDir').value = dir;
});
$('llamaPickExe').addEventListener('click', async () => {
  const exe = await window.assistant.localAiPickExe();
  if (exe) $('llamaExe').value = exe;
});
$('llamaLog').addEventListener('click', () => window.assistant.localAiOpenLog());
$('llamaRestart').addEventListener('click', async () => {
  $('llamaStatus').textContent = '⏳ Restarting llama-server…';
  const r = await window.assistant.localAiRestart();
  $('llamaStatus').textContent = r.ok ? '✅ llama-server is running.' : `❌ ${r.message}`;
  setTimeout(checkOllama, 1500);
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

async function saveSettings(event) {
  event.preventDefault();
  const { hotkeyOk } = await window.assistant.saveSettings({
    hotkey: $('hotkey').value.trim(),
    startWithWindows: $('startWithWindows').checked,
    ollamaUrl: $('ollamaUrl').value.trim().replace(/\/$/, ''),
    localBackend: $('localBackend').value,
    llamacpp: {
      ...((await window.assistant.getSettings()).llamacpp || {}),
      manage: $('llamaManage').checked,
      modelsDir: $('llamaModelsDir').value.trim(),
      exePath: $('llamaExe').value.trim(),
      url: $('llamaUrl').value.trim().replace(/\/$/, '') || 'http://127.0.0.1:8080',
      contextSize: Number($('llamaCtx').value) || 16384,
      extraArgs: $('llamaExtra').value.trim()
    },
    systemPrompt: $('systemPrompt').value,
    services: {
      google: $('svcGoogle').checked,
      web: $('svcWeb').checked,
      obsidian: $('svcObsidian').checked,
      pc: $('svcPc').checked,
      code: $('svcCode').checked,
      music: $('svcMusic').checked,
      system: $('svcSystem').checked,
      images: $('svcImages').checked,
      github: $('svcGithub').checked,
      desk: $('svcDesk').checked,
      learn: $('svcLearn').checked,
      crosswalk: $('svcCrosswalk').checked,
      mcp: $('svcMcp').checked,
      control: $('svcControl').checked
    },
    dashboard: {
      enabled: $('dashEnabled').checked,
      port: Math.min(65535, Math.max(1024, Number($('dashPort').value) || 4815)),
      lan: $('dashLan').checked
    },
    crosswalk: {
      instinct: $('crosswalkInstinct').value.trim(),
      watch: $('crosswalkWatch').checked,
      every: Math.min(3600, Math.max(30, Number($('crosswalkEvery').value) || 60))
    },
    coach: {
      enabled: $('coachEnabled').checked,
      python: $('coachPython').value.trim(),
      timeout: Math.min(120, Math.max(1, Number($('coachTimeout').value) || 30)),
      level: $('coachLevel').value
    },
    images: { ...(({ folder, ...kept }) => kept)(await window.assistant.imagesInfo()), comfyUrl: $('comfyUrl').value.trim() || 'http://127.0.0.1:8000', freeVram: $('imagesFreeVram').checked },
    video: { ...(await window.assistant.getSettings()).video, enabled: $('videoEnabled').checked, quality: $('videoQuality').value,
      seconds: Math.min(5, Math.max(1, Number($('videoSeconds').value) || 4)), gif: $('videoGif').checked },
    codeEditor: $('codeEditor').value,
    roam: $('roam').checked,
    miniAttach: $('miniAttach').checked,
    search: readSearch(),
    vision: { ...s0Vision(), model: $('visionModel').value.trim() },
    buddy: { focus: $('buddyFocus').checked, idleMoods: $('buddyIdleMoods').checked, reactions: $('buddyReactions').checked, sleepAfter: Number($('buddySleepAfter').value), size: Number($('buddySize').value) || 1 },
    obsidian: { ...(await window.assistant.getSettings()).obsidian, tasksNote: $('tasksNote').value.trim() || 'Tasks.md' },
    theme: editedTheme,
    look: editedLook,
    themePreset: editedPreset,
    character: editedCharacter,
    ...readSoundTab(),
    ...readMemoryTab(),
    ...readDiscordTab()
  });
  window.voice.refresh(); // use the new sound/voice settings right away
  applyVoiceButtons();
  savedTheme = editedTheme;
  $('settings').returnValue = 'save';
  if (!hotkeyOk) {
    $('settingsNote').textContent = 'Saved, but that shortcut didn\'t work. Try another, like Control+Alt+A.';
    return;
  }
  $('settings').close();
  loadModels();
}

// ---------- Wire up buttons and keys ----------

$('send').addEventListener('click', send);
$('stop').addEventListener('click', () => { window.assistant.stop(); window.voice.stopSpeaking(); });
$('newChat').addEventListener('click', () => {
  history = [];
  showEmpty();
  window.assistant.chatCleared(); // the mini box forgets the old answer too
  inputEl.focus();
});
$('openSettings').addEventListener('click', openSettings);
$('saveSettings').addEventListener('click', saveSettings);
modelEl.addEventListener('change', () => { showModelWarning(); window.assistant.saveSettings({ model: modelEl.value }); });

inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

// Questions typed into the floating cat's mini chat box arrive here,
// so they join this same conversation.
// ---------- 👀 Vision model setting ----------
let savedVision = { model: 'qwen3-vl:8b', keepAlive: '5m' };
const s0Vision = () => savedVision;
function fillVision(vision) {
  savedVision = vision;
  $('visionModel').value = vision.model;
  const installed = [...modelEl.options].map((o) => o.value).filter(Boolean);
  $('visionModels').replaceChildren(...installed.map((m) => Object.assign(document.createElement('option'), { value: m })));
  const has = installed.some((m) => m === vision.model || m === `${vision.model}:latest`);
  const badge = $('visionBadge');
  badge.textContent = !vision.model ? 'Off' : has ? 'Ready' : 'Not installed';
  badge.className = `badge ${has ? 'ok' : vision.model ? 'warn' : ''}`;
}

// ---------- 📎 Attachments: button, drag & drop, Ctrl+V pictures ----------
window.attach.setup({ trayEl: $('attachTray'), dropZone: document.body, button: $('attach'), pasteTarget: inputEl });
window.attach.onError = (msg) => addBubble('error', `📎 ${msg}`);

// A question typed in the mini box (maybe with 📎 files) is sent from here,
// so both windows share one conversation.
let miniFiles = null;
window.assistant.onMiniAsk(({ text, files }) => {
  if (busy) return;
  inputEl.value = text || '';
  miniFiles = files?.length ? files : null;
  send();
});

// ---------- Buddy avatar ----------

let buddy;
let currentCharacter = 'cat';
const greeting = () => (window.CHARACTERS[currentCharacter] || window.CHARACTERS.cat).greeting;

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
  if (!moods) moods = window.createMoods($('buddy'));
  moods.configure(s.buddy);
}
let moods = null;
window.assistant.onBuddyReact((name) => moods?.react(name));
window.assistant.onBuddyConfig((cfg) => moods?.configure(cfg));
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
loadBuddy().then(() => { if (!history.length) showEmpty(); });
inputEl.focus();


// ---------- Sounds, voice and microphone ----------
//
//   main.js says "play the reply sound"  ->  voice.js plays the file
//   answer finished                      ->  voice.js reads it aloud (if on)
//   🎤 click -> recording (red)  -> click again -> Whisper turns it into text
//

window.assistant.onPlaySound((name) => window.voice.playSound(name));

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
  if (busy || mic.classList.contains('working')) return;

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
      addBubble('error', `Couldn't use the microphone (${err.message}). Check Windows Settings → Privacy & security → Microphone. Tip: Win+H also lets you dictate into any box.`);
    }
    return;
  }
  mic.classList.replace('recording', 'working');
  mic.title = 'Turning your words into text…';
  const before = inputEl.placeholder;
  inputEl.placeholder = '🎧 Listening back…';
  try {
    const text = await window.voice.stopListening({
      onProgress: (pct) => { inputEl.placeholder = `⬇️ Downloading the voice model (first time only)… ${pct}%`; }
    });
    if (!text) addBubble('error', 'I didn\'t catch anything. Try talking a little longer, or check your microphone in Windows Settings → Sound.');
    if (text) {
      inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + text;
      const s = await window.assistant.getSettings();
      if (s.voiceInput.autoSend) send();
      else inputEl.focus();
    }
  } catch (err) {
    addBubble('error', `Voice input didn't work: ${err.message}. Tip: press Win+H to use Windows dictation instead.`);
  } finally {
    mic.classList.remove('working', 'recording');
    mic.title = 'Talk instead of typing (click to start, click again to stop)';
    inputEl.placeholder = before;
  }
}
$('mic').addEventListener('click', micClick);

// ----- Settings → Sounds & Voice tab -----

const SOUND_LABELS = {
  reply: '💬 Answer ready',
  notify: '🔔 Answer ready (while away)',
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
    new Option('Windows default voice', ''),
    ...list.map((v) => new Option(`${v.name} (${v.lang})`, v.name))
  );
  $('voiceName').value = list.some((v) => v.name === selected) ? selected : '';
}

async function fillSoundTab(s) {
  $('notifyReplies').checked = s.alerts.notifyReplies;
  $('notifyActions').checked = s.alerts.notifyActions;
  $('soundOn').checked = s.alerts.sound;
  $('volume').value = s.alerts.volume;
  await showSoundRows(s);

  $('speakOn').checked = s.voice.speak;
  $('voiceStyle').value = s.voice.style === 'words' ? 'words' : 'babble';
  $('shorten').checked = !!s.voice.shorten;
  showVoiceStyle();
  fillVoiceList(s.voice.name);
  // Windows loads its voice list a moment later, so fill it again when ready.
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => fillVoiceList($('voiceName').value || s.voice.name);
  $('voiceRate').value = s.voice.rate;
  $('charPitch').checked = !s.voice.pitch;
  $('voicePitch').value = s.voice.pitch || window.voice.CHARACTER_PITCH[s.character] || 1;
  $('voicePitch').disabled = $('charPitch').checked;

  $('micOn').checked = s.voiceInput.enabled;
  $('autoSend').checked = s.voiceInput.autoSend;
  $('sttModel').value = s.voiceInput.model;
  $('sttEngine').value = s.voiceInput.engine === 'whisper' ? 'whisper' : 'windows';
  $('sttModelRow').hidden = $('sttEngine').value !== 'whisper';
}
// Babble has no Windows voice to pick; "words" has no shorten option.
function showVoiceStyle() {
  const babble = $('voiceStyle').value === 'babble';
  $('voiceNameRow').hidden = babble;
  $('shortenRow').hidden = !babble;
  $('voiceMore').hidden = babble;
}
$('voiceStyle').addEventListener('change', showVoiceStyle);
$('sttEngine').addEventListener('change', () => { $('sttModelRow').hidden = $('sttEngine').value !== 'whisper'; });
$('charPitch').addEventListener('change', () => { $('voicePitch').disabled = $('charPitch').checked; });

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
      rate: Number($('voiceRate').value),
      pitch: $('charPitch').checked ? 0 : Number($('voicePitch').value)
    },
    voiceInput: {
      enabled: $('micOn').checked,
      autoSend: $('autoSend').checked,
      engine: $('sttEngine').value,
      model: $('sttModel').value
    }
  };
}

// ▶ Test voice: uses what's on screen right now, before you save.
$('testVoice').addEventListener('click', () => {
  const name = (window.CHARACTERS[editedCharacter] || window.CHARACTERS.cat).name;
  window.voice.speak(`Hi! I'm ${name}. This is how I sound.`, { force: true, override: readSoundTab().voice, character: editedCharacter });
});


// ---------- YouTube Music ----------
window.createPlayer($('player'));
$('musicOpen').addEventListener('click', () => window.assistant.musicShow());
$('musicSignIn').addEventListener('click', () => window.assistant.musicShow());


// ---------- Settings → Memory & Speed ----------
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
  $('braveKey').value = sr.braveKey;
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
  return { ...savedSearch, engine: $('searchEngine').value, braveKey: $('braveKey').value.trim(), searxngUrl: $('searxngUrl').value.trim() || 'http://127.0.0.1:8080',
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

// 🚦 Crosswalk key (same idea as the GitHub token below)
function showCrosswalkStatus(st) {
  $('crosswalkBadge').textContent = st.connected ? `Connected as ${st.user}` : st.error ? 'Key problem' : 'Not connected';
  $('crosswalkBadge').className = `badge ${st.connected ? 'ok' : 'warn'}`;
  $('crosswalkBadge').title = st.error || '';
}
$('crosswalkSaveKey').addEventListener('click', async () => {
  const key = $('crosswalkKey').value.trim();
  if (!key) return;
  $('crosswalkBadge').textContent = 'Checking…';
  showCrosswalkStatus(await window.assistant.crosswalkSaveKey(key));
  $('crosswalkKey').value = '';
});
$('crosswalkForget').addEventListener('click', async () => {
  showCrosswalkStatus(await window.assistant.crosswalkSaveKey(''));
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
  $('keepAlive').value = String(s.speed.keepAlive);
  $('thinking').value = s.speed.thinking;
  $('replyStyle').value = s.speed.style || 'normal';
  $('historyLimit').value = s.speed.historyLimit;
  $('warmUp').checked = s.speed.warmUp;
  $('toolPicking').checked = s.speed.toolPicking !== false;
  fillModelsTab(s);
  $('modelDevice').value = s.speed.device || 'auto';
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
  $('claudeBadge').textContent = st.claudeKey ? 'Key saved' : 'No key';
  $('claudeBadge').className = `badge ${st.claudeKey ? 'ok' : ''}`;
  $('openaiKey').placeholder = st.openaiKey ? 'Key saved (type a new one to replace it)' : 'API key (most local servers don\'t need one)';
}
function fillModelsTab(s) {
  fillModelPicker($('quickModel'), s.routing?.quickModel, 'Off: always use the model at the top');
  fillModelPicker($('fallbackModel'), s.routing?.fallbackModel, 'Off');
  $('openaiOn').checked = !!s.providers?.openai?.enabled;
  $('openaiUrl').value = s.providers?.openai?.baseUrl || '';
  $('claudeOn').checked = !!s.providers?.claude?.enabled;
  $('claudeEffort').value = s.providers?.claude?.effort || 'medium';
  showProviderKeys();
}
for (const [kind, input, save, forget] of [['claude', 'claudeKey', 'claudeSaveKey', 'claudeForget'], ['openai', 'openaiKey', 'openaiSaveKey', 'openaiForget']]) {
  $(save).addEventListener('click', async () => {
    const key = $(input).value.trim();
    if (!key) return;
    await window.assistant.providersSaveKey(kind, key);
    $(input).value = '';
    showProviderKeys();
  });
  $(forget).addEventListener('click', async () => { await window.assistant.providersSaveKey(kind, ''); showProviderKeys(); });
}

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
      openai: { enabled: $('openaiOn').checked, baseUrl: $('openaiUrl').value.trim() || 'http://127.0.0.1:1234/v1' },
      claude: { enabled: $('claudeOn').checked, effort: $('claudeEffort').value }
    },
    routing: { quickModel: $('quickModel').value, fallbackModel: $('fallbackModel').value, quickMaxChars: 160 },
    memory: {
      enabled: $('memOn').checked,
      autoRecall: $('memRecall').checked,
      indexVault: $('memVault').checked,
      embedModel: $('memModel').value.trim() || 'embeddinggemma',
      folder: 'Angry Blob Cat',
      minScore: 0.4
    },
    speed: {
      keepAlive: $('keepAlive').value === '-1' ? -1 : $('keepAlive').value,
      thinking: $('thinking').value,
      style: $('replyStyle').value,
      historyLimit: Math.max(6, Number($('historyLimit').value) || 30),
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
