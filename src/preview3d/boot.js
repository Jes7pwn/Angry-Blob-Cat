// preview3d/boot.js
// ------------------------------------------------------------
// Runs BEFORE viewer.js. If viewer.js (or a three.js file it needs) fails
// to load, nothing else would answer the app, and the cat could only say
// "could not start". This tiny stand-in remembers WHAT failed, so the
// error names the missing file or the real problem.
// viewer.js replaces window.preview when it starts fine.
// ------------------------------------------------------------
(function () {
  const problems = [];
  const note = (text) => { if (text && !problems.includes(text) && problems.length < 5) problems.push(text); };
  // Capture phase also sees files that fail to load (<script> errors don't bubble).
  window.addEventListener('error', (e) => {
    const src = e.target && e.target !== window && (e.target.src || e.target.href);
    note(src ? `could not load ${String(src).replace(/^abc3d:\/\/app/, '')}` : (e.error && e.error.message) || e.message);
  }, true);
  window.addEventListener('unhandledrejection', (e) => note(e.reason && (e.reason.message || String(e.reason))));
  const fail = async () => ({ ok: false, error: `the 3D viewer did not start: ${problems.join(' | ') || 'unknown reason'}` });
  window.preview = { ready: false, boot: true, runScene: fail, openUrl: fail, errors: () => problems.slice(), problems: () => problems.slice() };
  // After the page has loaded, the stand-in can answer (viewer.js would have replaced it by now).
  window.addEventListener('load', () => { if (window.preview && window.preview.boot) window.preview.ready = true; });
})();
