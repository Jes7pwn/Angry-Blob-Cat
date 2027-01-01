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

const dns = require('dns');
const net = require('net');
const { Agent, fetch } = require('undici'); // Node's own fetch, as a package: it lets us check each connection
const { decodeEntities, stripTags } = require('./htmltext');

const TIMEOUT_MS = 15 * 1000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 8000;

// ---------- Addresses inside your PC or a private network ----------
const V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8],
  ['169.254.0.0', 16],                    // link-local
  ['172.16.0.0', 12], ['192.168.0.0', 16],
  ['100.64.0.0', 10],                     // carrier-grade NAT
  ['224.0.0.0', 3]                        // multicast and reserved
];
const V6 = [
  ['::', 96],                             // ::1 (this PC), :: and old "IPv4 inside IPv6" addresses
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], // private networks
  ['ff00::', 8],                          // multicast
  ['2002::', 16]                          // 6to4 (retired; can hide a private IPv4)
];
const blocked = new net.BlockList();
for (const [ip, bits] of V4) {
  blocked.addSubnet(ip, bits, 'ipv4');    // also matches ::ffff:127.0.0.1, in every spelling
  blocked.addSubnet(`64:ff9b::${ip}`, 96 + bits, 'ipv6'); // NAT64: the same IPv4, written as IPv6
}
for (const [ip, bits] of V6) blocked.addSubnet(ip, bits, 'ipv6');

function isPrivateIp(ip) {
  const plain = String(ip).replace(/%.*$/, ''); // fe80::1%eth0
  const kind = net.isIP(plain);
  return !kind || blocked.check(plain, kind === 6 ? 'ipv6' : 'ipv4'); // not an IP at all: refuse
}

const refuse = () => Object.assign(new Error('Links to your own PC or home network are blocked for safety.'), { refused: true });

// The check before the connection: the kind of link, and addresses written as numbers.
function checkUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new Error(`"${raw}" isn't a valid web address.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https links are allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const name = host.replace(/\.$/, '');
  if (name === 'localhost' || /\.(localhost|local|internal)$/.test(name)) throw refuse();
  if (net.isIP(host) && isPrivateIp(host)) throw refuse();
  return url;
}

// The check while connecting: names are looked up here, ONCE, and the connection goes to exactly
// the addresses we checked. (Looking a name up twice would let a hostile site answer with a
// public address for the check and a private one for the connection: "DNS rebinding".)
//
//   example.com ─► look up ─► every address public? ─► connect to those
//                                   └─ no ─► refused, nothing is sent
function makeLookup(find = dns.lookup) {
  return (host, options, done) => find(host, { ...options, all: true }, (err, list) => {
    if (err) return done(err);
    if (!list.length || list.some((a) => isPrivateIp(a.address))) return done(refuse());
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}
const agent = new Agent({ connect: { lookup: makeLookup() } });

// undici wraps connection errors in "fetch failed": show our own reason instead.
async function get(url, dispatcher) {
  try {
    return await fetch(url, {
      dispatcher,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': 'AngryBlobCat/1.0 (desktop assistant)', Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' }
    });
  } catch (err) {
    throw err.cause?.refused ? err.cause : err;
  }
}

// Turn HTML into readable text.
const SKIP = ['head', 'noscript', 'svg', 'nav', 'footer', 'header', 'aside', 'form']; // menus and other clutter
const ENDS_LINE = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'section', 'article']);

function htmlToText(html) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
  const gap = (name, closing) => {
    if (name === 'br' || (closing && ENDS_LINE.has(name))) return '\n';
    return name === 'li' ? '• ' : ' ';
  };
  const text = decodeEntities(stripTags(html, { skip: SKIP, gap }))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
  return { title: decodeEntities(title).replace(/\s+/g, ' ').trim(), text };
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

// dispatcher: how to connect (the tests bring their own).
async function fetchPage({ url }, { dispatcher = agent } = {}) {
  let current = checkUrl(url);

  // Follow up to 5 redirects ourselves, checking each new address.
  let res;
  for (let hop = 0; hop < 6; hop++) {
    res = await get(current, dispatcher);
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      current = checkUrl(new URL(next, current).toString());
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

module.exports = { fetchPage, isPrivateIp, makeLookup, htmlToText };
