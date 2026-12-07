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

// Turn text into safe HTML pieces. Text between ``` marks becomes a code box.
// We use textContent (never innerHTML) so the model can't inject HTML.
function renderText(el, text) {
  el.replaceChildren();
  const parts = text.split('```');
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      // Inside a code block. Drop the language name on the first line, if any.
      const pre = document.createElement('pre');
      pre.textContent = part.replace(/^[a-zA-Z0-9_+-]*\n/, '');
      el.appendChild(pre);
    } else if (part) {
      // Trim blank lines next to code boxes so there are no big gaps.
      const trimmed = part.replace(i > 0 ? /^\n+/ : /^$/, '').replace(i < parts.length - 1 ? /\n+$/ : /^$/, '');
      el.appendChild(document.createTextNode(trimmed));
    }
  });
}

function addBubble(role, text = '') {
  messagesEl.querySelector('.empty')?.remove();
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  renderText(el, text);
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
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
  if (!text || busy) return;
  if (!modelEl.value) {
    addBubble('error', 'No model selected. Open a terminal and run:  ollama pull llama3.2');
    return;
  }

  inputEl.value = '';
  addBubble('user', text);
  history.push({ role: 'user', content: text });

  const bubble = addBubble('assistant', '…');
  let reply = '';
  setBusy(true);

  // Each time main.js forwards a new piece, add it to the bubble.
  const stopListening = window.assistant.onToken((piece) => {
    reply += piece;
    renderText(bubble, reply);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  });

  // When the assistant uses a tool, show a small grey line like "🔧 Searching Gmail…".
  // Any text it wrote before the tool call is cleared, because the real answer comes after.
  const stopToolListening = window.assistant.onTool((label) => {
    const line = document.createElement('div');
    line.className = 'tool';
    line.textContent = `🔧 ${label}…`;
    messagesEl.insertBefore(line, bubble);
    reply = '';
    renderText(bubble, '…');
  });

  const result = await window.assistant.send(history);
  stopListening();
  stopToolListening();
  setBusy(false);

  if (result.ok) {
    // The final text from main.js is the source of truth. (The last streamed
    // pieces can arrive a moment after the result, so we don't rely on them.)
    if (result.text) reply = result.text;
    renderText(bubble, reply || (result.stopped ? '(stopped)' : '(no reply)'));
    history.push({ role: 'assistant', content: reply });
  } else {
    bubble.remove();
    history.pop(); // forget the message that failed, so you can retry
    addBubble('error', friendlyError(result.error));
  }
  inputEl.focus();
}

function friendlyError(message) {
  if (/fetch failed|ECONNREFUSED/i.test(message)) {
    return 'I can\'t reach Ollama. Start the Ollama app (look for the llama icon in your tray), then try again.';
  }
  if (/does not support tools/i.test(message)) {
    return 'This model can\'t use tools (Gmail, Calendar, Drive). Pick a model like gpt-oss:20b at the top, or disconnect Google in ⚙ Settings.';
  }
  return `Something went wrong: ${message}`;
}

// ---------- Models ----------

async function loadModels() {
  const s = await window.assistant.getSettings();
  modelEl.replaceChildren();
  try {
    const models = await window.assistant.listModels();
    if (models.length === 0) {
      modelEl.add(new Option('No models yet: run "ollama pull llama3.2"', ''));
      return;
    }
    models.forEach((name) => modelEl.add(new Option(name, name)));
    // Use the saved model if it still exists, otherwise the first one.
    modelEl.value = models.includes(s.model) ? s.model : models[0];
    if (modelEl.value !== s.model) await window.assistant.saveSettings({ model: modelEl.value });
  } catch (err) {
    modelEl.add(new Option('Ollama not running', ''));
    addBubble('error', friendlyError(String(err.message || err)));
  }
}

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
  $('systemPrompt').value = s.systemPrompt;
  $('svcGoogle').checked = s.services.google;
  $('svcWeb').checked = s.services.web;
  $('svcObsidian').checked = s.services.obsidian;
  $('svcPc').checked = s.services.pc;
  $('roam').checked = s.roam;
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

  showTab('general');
  $('settings').showModal();
}

// Cancel (or Esc): put the saved colors back.
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') window.applyTheme(savedTheme);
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
}
$('addPcFolder').addEventListener('click', async () => showPcFolders(await window.assistant.addPcFolder()));

// Is Ollama answering? Shown as a badge in Services.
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
}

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
    systemPrompt: $('systemPrompt').value,
    services: {
      google: $('svcGoogle').checked,
      web: $('svcWeb').checked,
      obsidian: $('svcObsidian').checked,
      pc: $('svcPc').checked
    },
    roam: $('roam').checked,
    obsidian: { ...(await window.assistant.getSettings()).obsidian, tasksNote: $('tasksNote').value.trim() || 'Tasks.md' },
    theme: editedTheme,
    themePreset: editedPreset,
    character: editedCharacter
  });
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
$('stop').addEventListener('click', () => window.assistant.stop());
$('newChat').addEventListener('click', () => { history = []; showEmpty(); inputEl.focus(); });
$('openSettings').addEventListener('click', openSettings);
$('saveSettings').addEventListener('click', saveSettings);
modelEl.addEventListener('change', () => window.assistant.saveSettings({ model: modelEl.value }));

inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

// Questions typed into the floating cat's mini chat box arrive here,
// so they join this same conversation.
window.assistant.onMiniAsk((text) => {
  if (busy) return;
  inputEl.value = text;
  send();
});

// ---------- Buddy avatar ----------

let buddy;
let currentCharacter = 'cat';
const greeting = () => (window.CHARACTERS[currentCharacter] || window.CHARACTERS.cat).greeting;

async function loadBuddy() {
  const s = await window.assistant.getSettings();
  currentCharacter = s.character;
  buddy = window.createBuddy($('buddy'), await window.assistant.getAvatar(), s.character);
  $('buddyStatus').textContent = greeting();
}
window.assistant.onBuddyState(({ state, label }) => {
  buddy?.setState(state);
  $('buddyStatus').textContent = label || greeting();
});

// When the theme is saved (from any window), recolor.
window.assistant.onThemeChanged((theme) => window.applyTheme(theme));
window.assistant.onCharacterChanged(loadBuddy);
window.assistant.onAvatarChanged(loadBuddy);
$('chooseAvatar').addEventListener('click', () => window.assistant.chooseAvatar());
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
