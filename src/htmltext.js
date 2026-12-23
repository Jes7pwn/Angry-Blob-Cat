// htmltext.js
// ------------------------------------------------------------
// Turns HTML from the outside world (web pages, emails, search results, news)
// into plain text for the model. One shared cleaner, so every place is
// equally careful.
//
//   '<script>x()</script><p>Fish &amp; chips</p>'
//        │
//        ▼  stripTags       walks through once: drops <tags>, <!-- comments -->
//        │                  and everything inside <script> and <style>
//        ▼  decodeEntities  "&amp;" ─► "&", each one decoded exactly once
//        │
//   'Fish & chips'
//
// Why walk through instead of a few .replace() calls? Removing one piece can
// push the text around it together into a NEW tag ("<scr<b>ipt>"). Walking
// left to right never looks at joined-up leftovers, so that can't happen.
// ------------------------------------------------------------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// "&lt;" ─► "<". One pass, so "&amp;lt;" becomes the text "&lt;" and not "<".
function decodeEntities(text) {
  return String(text ?? '').replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(dec);
    if (code === 160) return ' '; // &#160; is &nbsp; written as a number
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

// Remove tags.
//   skip   tags whose whole content goes too (script and style always do)
//   gap    what to leave where a tag was; a function gets (name, isClosing)
function stripTags(html, { skip = [], gap = '' } = {}) {
  const src = String(html ?? '');
  const skipped = new Set(['script', 'style', ...skip]);
  const neverCloses = new Set(); // so a page full of unclosed tags stays fast
  const leave = (name, closing) => (typeof gap === 'function' ? gap(name, closing) : gap);
  let out = '';
  let at = 0;
  while (at < src.length) {
    const lt = src.indexOf('<', at);
    if (lt < 0) break;
    out += src.slice(at, lt);

    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      out += leave('', false);
      if (end < 0) return out; // never closed: a browser hides the rest too
      at = end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(src[lt + 1] || '')) { // "a < b" is just text
      out += '<';
      at = lt + 1;
      continue;
    }
    const gt = src.indexOf('>', lt);
    if (gt < 0) return out; // cut off in the middle of a tag
    const [, slash, raw] = /^<(\/?)([a-z][a-z0-9:-]*)?/i.exec(src.slice(lt, Math.min(gt, lt + 60)));
    const name = (raw || '').toLowerCase();
    out += leave(name, Boolean(slash));
    at = gt + 1;

    if (!slash && skipped.has(name) && !neverCloses.has(name)) {
      const close = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi');
      close.lastIndex = at;
      if (close.exec(src)) at = close.lastIndex;
      else if (name === 'script' || name === 'style') return out;
      else neverCloses.add(name);
    }
  }
  return out + src.slice(at);
}

// Remove <!-- notes --> from a Markdown file. An unclosed one is left as it is.
function stripComments(text) {
  const src = String(text ?? '');
  let out = '';
  let at = 0;
  for (;;) {
    const start = src.indexOf('<!--', at);
    const end = start < 0 ? -1 : src.indexOf('-->', start + 4);
    if (end < 0) return out + src.slice(at);
    out += src.slice(at, start);
    at = end + 3;
  }
}

module.exports = { decodeEntities, stripTags, stripComments };
