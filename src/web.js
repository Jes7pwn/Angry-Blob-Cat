// web.js
// ------------------------------------------------------------
// Web fetching: lets the assistant open a web page and read its text.
//
//   model asks: web_fetch { url: "https://example.com/news" }
//        |
//        v
//   1. safety checks (only http/https, no addresses inside your PC or home network)
//   2. download the page (max 15 seconds, max 3 MB)
//   3. turn the HTML into plain text (drop menus, scripts, styles)
//   4. cut it to a size the model can handle
//        |
//        v
//   { title, url, text }  -> back to the model
//
// Why the safety check? A web page could trick the model into asking for
// "http://127.0.0.1:11434/..." or your router's admin page. We refuse any
// address that points at your own PC or private network.
// ------------------------------------------------------------

const dns = require('dns').promises;
const net = require('net');

const TIMEOUT_MS = 15 * 1000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 8000;

// Is this IP address inside your PC or a private network?
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||           // link-local
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      a >= 224                              // multicast and reserved
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

async function checkUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new Error(`"${raw}" isn't a valid web address.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https links are allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Links to your own PC or home network are blocked for safety.');
  }
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('Links to your own PC or home network are blocked for safety.');
  }
  return url;
}

// Turn HTML into readable text.
function htmlToText(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const text = html
    .replace(/<(head|script|style|noscript|svg|nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
  return { title: decodeTitle(title), text };
}

function decodeTitle(t) {
  return t.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
}

// Read the response body, but stop once it gets too big.
async function readLimited(res) {
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { reader.cancel(); break; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchPage({ url }) {
  let current = await checkUrl(url);

  // Follow up to 5 redirects ourselves, checking each new address.
  let res;
  for (let hop = 0; hop < 6; hop++) {
    res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': 'AngryBlobCat/1.0 (desktop assistant)', Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' }
    });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      current = await checkUrl(new URL(next, current).toString());
      continue;
    }
    break;
  }
  if (!res.ok) throw new Error(`The page answered ${res.status} ${res.statusText}.`);

  const type = res.headers.get('content-type') || '';
  if (!/text\/|json|xml/i.test(type)) {
    return `That link is a ${type || 'non-text'} file, which I can't read.`;
  }

  const body = await readLimited(res);
  let { title, text } = /html/i.test(type) ? htmlToText(body) : { title: '', text: body };
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '\n…(cut off)';
  return { url: current.toString(), title, text };
}

module.exports = { fetchPage, isPrivateIp, htmlToText };
