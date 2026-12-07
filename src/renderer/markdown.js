// markdown.js
// ------------------------------------------------------------
// Turns the model's Markdown into nicely formatted, SAFE HTML.
//
//   "## Steps\n1. **Open** it\n```js\nlet x = 1\n```"
//        |
//        v  marked      (Markdown -> HTML)
//        v  DOMPurify   (removes anything dangerous, like <script>)
//        v  highlight   (colors the code)
//        v  extras      (code header with language + Copy button)
//        |
//   <h2>Steps</h2><ol><li><strong>Open</strong> it</li></ol><pre>…</pre>
//
// Why DOMPurify? The model's text could contain HTML (for example,
// copied from a web page it read). Cleaning it stops that HTML from
// running scripts inside the app.
//
// Libraries (loaded in index.html / mini.html before this file):
//   marked      https://marked.js.org
//   DOMPurify   https://github.com/cure53/DOMPurify
//   highlight.js https://highlightjs.org
// ------------------------------------------------------------

/* global marked, DOMPurify, hljs */

marked.setOptions({
  gfm: true,    // GitHub-style Markdown: tables, ~~strike~~, task lists
  breaks: true  // a single Enter makes a new line (models write like this)
});

// Open links in your browser, not inside the app.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function toSafeHtml(text) {
  const html = marked.parse(text || '');
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'button', 'img', 'iframe'], FORBID_ATTR: ['style'] });
}

// Give each code block a header with its language and a Copy button,
// and color it with highlight.js.
function decorateCode(root) {
  root.querySelectorAll('pre > code').forEach((code) => {
    const pre = code.parentElement;
    if (pre.parentElement?.classList.contains('code-block')) return; // already done

    const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1] || '';
    if (lang && hljs.getLanguage(lang)) {
      code.innerHTML = hljs.highlight(code.textContent, { language: lang }).value;
    } else {
      code.innerHTML = hljs.highlightAuto(code.textContent).value;
    }
    code.classList.add('hljs');

    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-head';
    const label = document.createElement('span');
    label.textContent = lang || 'code';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'copy';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => {
      window.assistant.copyText(code.textContent);
      copy.textContent = 'Copied ✓';
      setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
    });
    head.append(label, copy);
    pre.replaceWith(wrap);
    wrap.append(head, pre);
  });
}

// Put formatted Markdown into an element.
//   streaming = true while the reply is still arriving: we skip the
//   (slower) code coloring until the reply is complete.
function renderMarkdown(el, text, { streaming = false } = {}) {
  el.innerHTML = toSafeHtml(text);
  el.classList.add('md');
  if (!streaming) decorateCode(el);
}

window.renderMarkdown = renderMarkdown;
