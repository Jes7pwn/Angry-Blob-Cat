// mini.js
// ------------------------------------------------------------
// Runs inside the small floating buddy window.
//   - click the buddy      -> open the chat window again
//   - drag the buddy       -> move it anywhere on screen
//
// How we tell a click from a drag:
//   mouse down  -> remember where the pointer started
//   mouse move  -> if it moved more than a few pixels, it's a drag:
//                  ask main.js to move the window by that much
//   mouse up    -> if it never became a drag, it was a click
// ------------------------------------------------------------

const buddyEl = document.getElementById('buddy');
const labelEl = document.getElementById('label');
let buddy;

async function start() {
  buddy = window.createBuddy(buddyEl, await window.assistant.getAvatar());
}

// Follow what the assistant is doing (idle / thinking / talking).
window.assistant.onBuddyState(({ state, label }) => {
  buddy?.setState(state);
  labelEl.hidden = !label;
  labelEl.textContent = label || '';
});

// When you pick a new avatar image in Settings, redraw.
window.assistant.onAvatarChanged(start);

// Use the saved theme colors, and follow changes.
window.assistant.getSettings().then((s) => window.applyTheme(s.theme));
window.assistant.onThemeChanged((theme) => window.applyTheme(theme));

let startX = 0;
let startY = 0;
let dragging = false;
let pressed = false;

buddyEl.addEventListener('pointerdown', (e) => {
  pressed = true;
  dragging = false;
  startX = e.screenX;
  startY = e.screenY;
  buddyEl.setPointerCapture(e.pointerId); // keep getting moves even outside the window
});

buddyEl.addEventListener('pointermove', (e) => {
  if (!pressed) return;
  const dx = e.screenX - startX;
  const dy = e.screenY - startY;
  if (!dragging && Math.abs(dx) + Math.abs(dy) < 4) return; // tiny wiggle = still a click
  dragging = true;
  window.assistant.moveBuddy(dx, dy);
  startX = e.screenX;
  startY = e.screenY;
});

buddyEl.addEventListener('pointerup', () => {
  if (pressed && !dragging) window.assistant.expand();
  pressed = false;
});

start();
