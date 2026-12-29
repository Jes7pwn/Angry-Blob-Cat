// mini.js
// ------------------------------------------------------------
// Runs inside the small floating cat window.
//   - click the cat   -> ask: small chat / big chat / big + maximized
//                        (or what Settings → General → "Clicking the buddy" says)
//   - drag the cat    -> move it anywhere on screen
//   - "⤢ Full chat"   -> open the big chat window
//
// The mini chat shares the SAME conversation as the big window:
//
//   mini box --(text)--> main.js --(text)--> big chat window sends it
//   mini box <--(reply pieces)-- main.js <--(reply pieces)-- llama.cpp
//
// How we tell a click from a drag:
//   mouse down  -> remember where the pointer started
//   mouse move  -> moved more than a few pixels? it's a drag:
//                  ask main.js to move the window by that much
//   mouse up    -> never became a drag? it was a click
// ------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const buddyEl = $('buddy');
const labelEl = $('label');
const chatEl = $('chat');
const replyEl = $('reply');
const askEl = $('ask');
let buddy;
let reply = '';
let moods = null;

async function start() {
  const s = await window.assistant.getSettings();
  window.setCustomDesign(await window.assistant.getDesign()); // your own SVG, if you loaded one
  window.setCharacterPack(await window.assistant.getPack()); // 🎞️ your animated character, if you loaded one
  buddy = window.createBuddy(buddyEl, await window.assistant.getAvatar(), s.character);
  // 😺 Moods (sleeping, plotting, staring at your mouse...). See buddy-moods.js.
  if (!moods) moods = window.createMoods(buddyEl, {
    onSleepChange: (on) => window.assistant.setBuddyAsleep(on),
    // 🐱 Your "Mrrp" clips are played by the chat window (one shared cool-down, see voice.js).
    onReaction: (name) => window.assistant.playVoiceLine(name)
  });
  moods.configure(s.buddy);
  applySize(s.buddy);
}
window.assistant.onBuddyReact((name) => moods?.react(name));
window.assistant.onBuddyConfig((cfg) => { moods?.configure(cfg); applySize(cfg); });

// 📏 Buddy size (Settings → General, or Ctrl + mouse wheel right here).
function applySize(cfg) {
  document.documentElement.style.setProperty('--buddy-scale', String(Math.min(4, Math.max(0.75, Number(cfg?.size) || 1))));
}
buddyEl.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  window.assistant.resizeBuddy(e.deltaY < 0 ? 1 : -1);
}, { passive: false });

// ---------- Following what the assistant does ----------

window.assistant.onBuddyState(({ state, label, tool }) => {
  buddy?.setState(state);
  moods?.setState(state, tool);
  // Show the label under the cat only when the chat box is closed.
  labelEl.hidden = !label || !chatEl.hidden;
  labelEl.textContent = label || '';
  if (state === 'thinking' && label && !chatEl.hidden) replyEl.textContent = `🔧 ${label}`;
});

window.assistant.onAvatarChanged(start);
window.assistant.onCharacterChanged(start);
window.assistant.getSettings().then((s) => window.applyTheme(s.theme));
window.assistant.onThemeChanged((theme) => window.applyTheme(theme));

// A new reply is starting (from either window): clear the old one.
let answering = false; // true while Neko is answering (you can still type: it gets queued)
const ASK_HINT = askEl.placeholder;
window.assistant.onMiniStart(() => {
  answering = true;
  askEl.placeholder = ASK_HINT;
  reply = '';
  replyEl.textContent = '…';
  $('miniPic').hidden = true;
});

// 🎨 A picture was drawn: show a small preview. Click it to open the full picture.
let miniPicFile = '';
window.assistant.onMiniImage(({ pic }) => {
  if (!pic) return;
  miniPicFile = pic.file;
  $('miniPic').src = pic.dataUrl;
  $('miniPic').hidden = false;
});
$('miniPic').addEventListener('click', () => window.assistant.imageAction('open', miniPicFile));

// Reply pieces arrive here as they stream in.
let drawPending = false;
window.assistant.onMiniToken((piece) => {
  reply += piece;
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(() => {
    drawPending = false;
    window.renderMarkdown(replyEl, reply, { streaming: true });
    replyEl.scrollTop = replyEl.scrollHeight;
  });
});
window.assistant.onMiniDone(({ text, error }) => {
  answering = false;
  if (error) replyEl.textContent = `😾 ${error}`;
  else if (text) window.renderMarkdown(replyEl, text);
  askEl.disabled = false;
  askEl.focus();
});

// ---------- Roaming: squish while scooting ----------

window.assistant.onScoot(({ moving, dir }) => {
  buddyEl.classList.toggle('scooting', moving);
  buddyEl.classList.toggle('left', dir === 'left');
});

// ---------- Mini chat box ----------

function setChatOpen(open) {
  chatEl.hidden = !open;
  labelEl.hidden = true;
  window.assistant.setMiniChat(open); // main.js resizes the window
  if (open) setTimeout(() => askEl.focus(), 50);
}

// ---------- 📎 Attachments in the mini box (Settings → General, optional) ----------
window.attach.setup({ trayEl: $('miniTray'), dropZone: chatEl, button: $('miniAttach'), pasteTarget: askEl });
window.attach.onError = (msg) => { replyEl.textContent = `📎 ${msg}`; };
async function showMiniOptions() {
  const s = await window.assistant.getSettings();
  $('miniAttach').hidden = !s.miniAttach;
  askEl.spellcheck = s.spellcheck; // ✏️ red underlines (fixes: right-click, src/spellcheck.js)
}
showMiniOptions();
window.assistant.onThemeChanged(showMiniOptions); // Settings were saved

// "New" chat in the big window: forget the old answer here too.
window.assistant.onMiniClear(() => {
  reply = '';
  replyEl.textContent = 'Ask me something!';
  $('miniPic').hidden = true;
  window.attach.take();
});

$('askForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = askEl.value.trim();
  if (!text && !window.attach.count()) return;
  if (window.attach.isBusy()) { replyEl.textContent = '📎 Still reading your file, one second…'; return; }
  const files = window.attach.take();
  askEl.value = '';
  // ✍️ Still answering? The big window queues it and asks it right after this answer.
  if (answering) askEl.placeholder = '📝 Got it, I\'ll ask that next…';
  else {
    reply = '';
    replyEl.textContent = '…';
  }
  window.assistant.miniSend(text, files).then((r) => {
    if (!r.ok) replyEl.textContent = `😾 ${r.error}`;
  });
});

askEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setChatOpen(false);
});
// 🐾 Cat cursor mode: shrink into the smoke, or grow back out of it.
window.assistant.onBuddyMorph((into) => {
  if (into === 'cat' && !chatEl.hidden) setChatOpen(false);
  $('buddyWrap').classList.toggle('to-cat', into === 'cat');
  $('buddyWrap').classList.toggle('from-cat', into !== 'cat');
});
$('closeChat').addEventListener('click', () => setChatOpen(false));
$('openFull').addEventListener('click', () => {
  setChatOpen(false);
  window.assistant.expand();
});

// ---------- Click vs. drag on the cat ----------

let startX = 0;
let startY = 0;
let dragging = false;
let pressed = false;

// 😾 Being carried around:
//   picked up ........ ">.<" squeezed eyes, dangling, sweat drop
//   held > 1.5 s ..... gets ANGRY 💢
//   shaken back and forth (4+ quick turns) ... dizzy @@ when let go
let grabStart = 0;
let lastDirX = 0;
let turns = [];
let angryTimer = null;
buddyEl.addEventListener('pointerdown', (e) => {
  pressed = true;
  dragging = false;
  startX = e.screenX;
  startY = e.screenY;
  try { buddyEl.setPointerCapture(e.pointerId); } catch { /* keep going */ } // keep getting moves even outside the window
  window.assistant.buddyTouched(); // stops roaming for a while
});

buddyEl.addEventListener('pointermove', (e) => {
  if (!pressed) return;
  const dx = e.screenX - startX;
  const dy = e.screenY - startY;
  if (!dragging && Math.abs(dx) + Math.abs(dy) < 4) return; // tiny wiggle = still a click
  if (!dragging) {
    // Just picked up.
    grabStart = Date.now();
    turns = [];
    lastDirX = 0;
    moods?.react('grabbed', 999);
    clearTimeout(angryTimer);
    angryTimer = setTimeout(() => { if (pressed) moods?.react('angry', 999); }, 1500);
  }
  // Count quick left/right turns (that's shaking him).
  const dirX = Math.sign(dx);
  if (dirX && lastDirX && dirX !== lastDirX && Math.abs(dx) > 3) turns.push(Date.now());
  if (dirX) lastDirX = dirX;
  turns = turns.filter((t) => Date.now() - t < 1200);
  dragging = true;
  window.assistant.moveBuddy(dx, dy);
  startX = e.screenX;
  startY = e.screenY;
});

buddyEl.addEventListener('pointerup', () => {
  if (pressed && !dragging) {
    moods?.poke(); // a click wakes him up
    if (!chatEl.hidden) setChatOpen(false); // small chat open: a click closes it
    else window.assistant.buddyClicked().then((how) => { if (how === 'mini') setChatOpen(true); });
  }
  if (pressed && dragging) {
    clearTimeout(angryTimer);
    if (turns.length >= 4) moods?.react('dizzy');
    else if (Date.now() - grabStart > 1500) moods?.react('angry', 2);
    else { moods?.endReaction('grabbed'); moods?.poke(); }
  }
  pressed = false;
});

start();


// ---------- 🎤 Talk instead of typing ----------
//   click: start recording (red)  ->  click again: Whisper writes it into the box -> sent
const micEl = $('mic');
async function showMic() {
  window.voice.refresh();
  const s = await window.assistant.getSettings();
  micEl.hidden = !s.voiceInput.enabled;
}
showMic();
window.assistant.onThemeChanged(showMic); // Settings were saved

micEl.addEventListener('click', async () => {
  if (askEl.disabled || micEl.classList.contains('working')) return;

  // Windows dictation (Win+H)
  const s = await window.assistant.getSettings();
  if (s.voiceInput.engine !== 'whisper') {
    if (window.voice.isDictating()) { window.voice.stopDictating(); micEl.classList.remove('recording'); return; }
    micEl.classList.add('recording');
    await window.voice.dictate(askEl, {
      autoSend: s.voiceInput.autoSend,
      onSend: () => { micEl.classList.remove('recording'); $('askForm').requestSubmit(); },
      onEnd: () => micEl.classList.remove('recording'),
      onError: (msg) => { micEl.classList.remove('recording'); replyEl.textContent = `😾 ${msg}`; }
    });
    return;
  }

  if (!window.voice.isListening()) {
    try {
      await window.voice.startListening();
      micEl.classList.add('recording');
    } catch (err) {
      replyEl.textContent = `😾 Couldn't use the microphone (${err.message}).${window.onLinux ? '' : ' Tip: Win+H dictates too.'}`;
    }
    return;
  }
  micEl.classList.replace('recording', 'working');
  try {
    const text = await window.voice.stopListening({
      onProgress: (pct) => { replyEl.textContent = `⬇️ Downloading the voice model (first time only)… ${pct}%`; }
    });
    if (!text) replyEl.textContent = '😾 I didn\'t catch anything. Try again a bit longer.';
    if (text) {
      askEl.value = text;
      $('askForm').requestSubmit();
    }
  } catch (err) {
    replyEl.textContent = `😾 Voice input didn't work: ${err.message}`;
  } finally {
    micEl.classList.remove('working', 'recording');
  }
});


// ---------- YouTube Music mini player ----------
window.createPlayer($('player'));


// ---------- ✨ Look: same font and roundness as the main window ----------
async function loadLook() {
  const s = await window.assistant.getSettings();
  window.applyLook(s.look);
}
loadLook();
window.assistant.onLookChanged(loadLook);
