// preview3d/page-helper.js
// Runs INSIDE the model's page, before its own code (src/pagepreview.js puts it there on one line).
// Only whole-line comments here, and every statement ends with ; because the lines get joined.
// It tells the toolbar page about errors, blocked links and speed. It can't reach the app.
(function () {
  var tell = function (type, text) { parent.postMessage({ abcPage: type, text: String(text).slice(0, 600) }, '*'); };
  var where = function (file, line) { return line ? ' (line ' + line + (file && !/\/index\.html/.test(file) ? ' of ' + file.split('/').pop() : '') + ')' : ''; };
  var show = function (x) { if (x instanceof Error) { return x.name + ': ' + x.message; } if (x && typeof x === 'object') { try { return JSON.stringify(x); } catch (e) { return String(x); } } return String(x); };
  addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window && t.tagName) {
      var url = t.src || t.href || '';
      if (/^https?:/.test(url) && !/^http:..abc3d.localhost/.test(url)) { return; }
      tell('error', url ? 'could not load <' + t.tagName.toLowerCase() + '> ' + url.slice(0, 200) : 'an import in <script type="module"> could not be loaded: check its path');
      return;
    }
    tell('error', (e.message || 'script error') + where(e.filename, e.lineno));
  }, true);
  var badFonts = function () { return Array.from(document.fonts || []).filter(function (f) { return f.status === 'error'; }).map(function (f) { return 'the font "' + f.family.replace(/["']/g, '') + '"'; }).join(', '); };
  addEventListener('unhandledrejection', function (e) {
    var fonts = e.reason && e.reason.name === 'NetworkError' ? badFonts() : '';
    if (fonts) { tell('blocked', fonts); return; }
    tell('error', show(e.reason));
  });
  // For a file next to the page the browser only says "abc3d", so say what kind of file it was.
  var kinds = { font: 'a font', img: 'a picture', connect: 'a data file (fetch)', style: 'a stylesheet', media: 'a sound or video', script: 'a script', worker: 'a worker script' };
  addEventListener('securitypolicyviolation', function (e) {
    var kind = String(e.effectiveDirective).split('-')[0];
    if (kind === 'font') { setTimeout(function () { tell('blocked', badFonts() || 'a font'); }, 300); return; }
    var ours = /^(abc3d|http:..abc3d.localhost)/.test(e.blockedURI);
    tell('blocked', ours ? kinds[kind] || 'a file (' + e.effectiveDirective + ')' : e.blockedURI);
  });
  addEventListener('webglcontextlost', function () { tell('lost', 'the graphics chip gave up on this page (WebGL context lost): it is probably too heavy'); }, true);
  addEventListener('message', function (e) { if (e.source === parent && e.data === 'abcPing') { tell('pong', ''); } });
  addEventListener('load', function () { tell('loaded', ''); });
  var real = console.error;
  console.error = function () {
    var a = Array.prototype.slice.call(arguments);
    tell('error', a.map(show).join(' '));
    real.apply(console, a);
  };
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    var m = new Map();
    var box = { getItem: function (k) { return m.has(String(k)) ? m.get(String(k)) : null; }, setItem: function (k, v) { m.set(String(k), String(v)); }, removeItem: function (k) { m.delete(String(k)); }, clear: function () { m.clear(); }, key: function (i) { return Array.from(m.keys())[i] || null; }, get length() { return m.size; } };
    try { Object.defineProperty(window, name, { value: box, configurable: true }); } catch (e) { real.call(console, e); }
  });
  ['WebGLRenderingContext', 'WebGL2RenderingContext'].forEach(function (name) {
    var P = window[name] && window[name].prototype;
    if (!P) { return; }
    var link = P.linkProgram;
    P.linkProgram = function (program) {
      link.call(this, program);
      if (this.getProgramParameter(program, this.LINK_STATUS) || this.isContextLost()) { return; }
      var gl = this;
      var logs = (gl.getAttachedShaders(program) || []).map(function (s) { return gl.getShaderInfoLog(s); }).filter(Boolean);
      tell('error', 'shader error: ' + (logs.join(' ') || gl.getProgramInfoLog(program)));
    };
  });
  var get = HTMLCanvasElement.prototype.getContext;
  var gpuTold = false;
  HTMLCanvasElement.prototype.getContext = function (kind) {
    var c = get.apply(this, arguments);
    if (/webgl/.test(kind)) {
      if (!c) { tell('error', 'could not start ' + kind + ' on this canvas'); }
      else if (!gpuTold) { gpuTold = true; var d = c.getExtension('WEBGL_debug_renderer_info'); if (d) { tell('gpu', c.getParameter(d.UNMASKED_RENDERER_WEBGL)); } }
    }
    return c;
  };
  var frames = 0;
  var since = performance.now();
  var raf = window.requestAnimationFrame.bind(window);
  var count = function (now) {
    frames++;
    if (now - since >= 1000) { tell('fps', Math.round(frames * 1000 / (now - since))); frames = 0; since = now; }
    raf(count);
  };
  raf(count);
})();
