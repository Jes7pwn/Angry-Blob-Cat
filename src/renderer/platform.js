// platform.js
// ------------------------------------------------------------
// 🐧 One set of windows for Windows and Linux. The page is written for Windows; on Linux
// this file swaps the few words that differ, right when the page opens:
//
//   data-linux="…"              ─► this text instead
//   data-linux-placeholder="…"  ─► this grey hint text in an input box instead
//   data-windows-only           ─► not on this PC: taken out of the page's view
//
// In code:  window.onLinux ? 'Linux words' : 'Windows words'
// ------------------------------------------------------------
window.onLinux = /linux/i.test(navigator.platform);

if (window.onLinux) {
  for (const el of document.querySelectorAll('[data-linux]')) el.textContent = el.dataset.linux;
  for (const el of document.querySelectorAll('[data-linux-placeholder]')) el.placeholder = el.dataset.linuxPlaceholder;
  for (const el of document.querySelectorAll('[data-windows-only]')) {
    // An <option> can't be hidden everywhere, so it's removed. The rest stays (hidden), because
    // Settings still reads and saves those boxes.
    if (el.tagName === 'OPTION') el.remove(); else el.style.display = 'none';
  }
}
