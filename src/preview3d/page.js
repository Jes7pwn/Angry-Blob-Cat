// preview3d/page.js
// ------------------------------------------------------------
// The toolbar around a live page (page.html). The page itself runs in a
// sandboxed iframe and can only send us short messages (page-helper.js):
//
//   iframe ── { abcPage: 'error' | 'blocked' | 'fps' | 'gpu' | 'loaded' | 'pong' | 'lost', text } ──► here
//   src/pagepreview.js ── window.page.open(...) / window.page.report() ──► here
// ------------------------------------------------------------
(function () {
  const $ = (id) => document.getElementById(id);
  const frame = $('frame');
  const MAX = 8; // errors kept: an error in an animation repeats 60 times a second
  let state = null;
  let current = null;
  let onLoaded = null;
  let onPong = null;
  let retry = null;  // the one automatic restart, see 'lost'
  let visits = 0; // times the iframe finished loading something: more than once = the page tried to leave

  function reset() {
    state = { errors: [], blocked: [], fps: 0, gpu: '', loaded: false };
    $('error').hidden = true;
    $('stats').textContent = '';
  }

  window.addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || !e.data || typeof e.data.abcPage !== 'string') return;
    const text = String(e.data.text || '').slice(0, 600);
    switch (e.data.abcPage) {
      // The graphics chip can hiccup when the window opens: start the page again once before calling it an error.
      case 'lost':
        if (!retry) { retry = load().then(() => new Promise((r) => { setTimeout(r, 2000); })); break; }
        // falls through
      case 'error':
        if (state.errors.length < MAX && !state.errors.includes(text)) state.errors.push(text);
        $('error').textContent = `⚠️ ${state.errors.join('\n⚠️ ')}`;
        $('error').hidden = false;
        break;
      case 'blocked': if (state.blocked.length < MAX && !state.blocked.includes(text)) state.blocked.push(text); break;
      case 'fps': state.fps = Number(text) || 0; $('stats').textContent = `${state.fps} fps`; break;
      case 'gpu':
        // "ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 …)" -> the part people know
        state.gpu = ((/^ANGLE \([^,]*, (.+?)(?: \(0x| Direct3D|,|\)$)/.exec(text) || [])[1] || text).slice(0, 60);
        $('gpu').textContent = `🎮 ${state.gpu}`;
        break;
      case 'pong': if (onPong) onPong(true); break;
      case 'loaded': state.loaded = true; if (onLoaded) onLoaded(); break;
      default:
    }
  });

  // Load the page; answers when it has loaded (or after 8 seconds).
  function load() {
    reset();
    visits = 0;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      onLoaded = () => { clearTimeout(timer); resolve(); };
      frame.src = `../page/${current.token}/index.html?${Date.now()}`;
      frame.focus();
    });
  }

  frame.addEventListener('load', () => { visits++; });

  // Is the page still answering? A page in an endless loop never does.
  const alive = () => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    onPong = () => { clearTimeout(timer); resolve(true); };
    frame.contentWindow.postMessage('abcPing', '*');
  });

  window.page = {
    ready: true,
    async open(page) {
      current = page;
      retry = null;
      $('title').textContent = page.title;
      $('code').textContent = page.code;
      await load();
      return true;
    },
    // Hide the red error bar while a screenshot is taken, so it isn't taken for part of the page.
    async quiet(on) {
      $('error').hidden = on || !state.errors.length;
      await new Promise((r) => { setTimeout(r, 300); requestAnimationFrame(() => requestAnimationFrame(r)); });
      return true;
    },
    async report() {
      await retry;
      const left = visits > 1;
      return { ...state, left, frozen: !left && !(await alive()) };
    }
  };

  $('btnReload').onclick = () => { if (current) load(); };
  $('btnFull').onclick = () => frame.requestFullscreen().catch(() => {});
  $('btnCode').onclick = () => { $('codePanel').hidden = !$('btnCode').classList.toggle('on'); };
  $('btnSave').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([current.code], { type: 'text/html' }));
    a.download = `${current.title.replace(/[^\w .-]+/g, '_') || 'page'}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('error').onclick = () => { $('error').hidden = true; };
  reset();
})();
