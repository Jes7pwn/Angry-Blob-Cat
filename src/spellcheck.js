// spellcheck.js
// ------------------------------------------------------------
// ✏️ Fix typos in the chat box with a right-click.
//
//   you type "wrold" ─► Chromium underlines it in red (built in, runs on this PC)
//        right-click ─► this menu:   world          ◄─ click = the word is replaced
//                                    ➕ Add "wrold" to the dictionary
//                                    Cut / Copy / Paste / Select all
//
// Your text never leaves the PC. The word list for your Windows language is
// downloaded once (about 0.5 MB, from Google, like Chrome does) and then kept.
// The on/off switch (Settings → General) is in the page: see showSpellcheck in
// renderer.js and mini.js. In the Tauri preview, WebView2 brings its own menu
// (src/host/webview-bridge.js lets it through in text boxes).
// ------------------------------------------------------------

// Words the dictionary doesn't know but this app uses all the time.
const OUR_WORDS = ['Neko'];

// What was right-clicked ─► the menu's rows. No Electron in here, so it's easy to test.
function menuFor(params, { replace, learn }) {
  if (!params.isEditable) return [];
  const rows = [];
  const word = params.misspelledWord;
  if (word) {
    const fixes = (params.dictionarySuggestions || []).slice(0, 5);
    for (const fix of fixes) rows.push({ label: fix, click: () => replace(fix) });
    if (!fixes.length) rows.push({ label: 'No suggestions', enabled: false });
    // In a menu label a single & would vanish (Windows uses it to mark a shortcut letter).
    rows.push({ type: 'separator' }, { label: `➕ Add "${word.replace(/&/g, '&&')}" to the dictionary`, click: () => learn(word) }, { type: 'separator' });
  }
  const can = params.editFlags || {};
  rows.push(
    { role: 'cut', enabled: !!can.canCut },
    { role: 'copy', enabled: !!can.canCopy },
    { role: 'paste', enabled: !!can.canPaste },
    { type: 'separator' },
    { role: 'selectAll', enabled: !!can.canSelectAll }
  );
  return rows;
}

// Give one window the right-click menu.
function attach(win) {
  const { Menu } = require('electron');
  const page = win.webContents;
  for (const word of OUR_WORDS) page.session.addWordToSpellCheckerDictionary(word);
  page.on('context-menu', (_event, params) => {
    const rows = menuFor(params, {
      replace: (fix) => page.replaceMisspelling(fix),
      learn: (word) => page.session.addWordToSpellCheckerDictionary(word)
    });
    if (rows.length) Menu.buildFromTemplate(rows).popup({ window: win });
  });
}

module.exports = { attach, menuFor };
