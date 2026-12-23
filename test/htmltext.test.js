// Cleaning HTML from emails, web pages, search results and news feeds.
const test = require('node:test');
const assert = require('node:assert');
const { decodeEntities, stripTags, stripComments } = require('../src/htmltext');
const { htmlToText } = require('../src/web');
const { plain, parseFeed } = require('../src/search');

test('script and style content never gets through, however it is written', () => {
  for (const html of [
    'a<script>evil()</script>b', 'a<SCRIPT src="x">evil()</SCRIPT >b', 'a<script>evil()</script\n foo>b',
    'a<style>evil</style>b', 'a<!-- evil -->b', 'a<!-- > evil -->b'
  ]) assert.strictEqual(stripTags(html), 'ab', html);
  assert.strictEqual(stripTags('a<script>evil() never closed'), 'a');
  assert.strictEqual(stripTags('a<!-- evil never closed'), 'a');
});

test('leftovers never join up into a new tag', () => {
  for (const html of ['<scr<script>x</script>ipt>evil()', '<<script>script>evil()</script>', '<scr<b>ipt>evil()</script>']) {
    assert.doesNotMatch(stripTags(html), /<\/?[a-z]/i, html);
  }
});

test('a "<" that is not a tag stays', () => {
  assert.strictEqual(stripTags('if a < b and c > d'), 'if a < b and c > d');
  assert.strictEqual(stripTags('I <3 cats'), 'I <3 cats');
});

test('each entity is decoded exactly once', () => {
  assert.strictEqual(decodeEntities('&amp;lt; &lt; &AMP; &#39;&#x27;&apos; &#160;.'), "&lt; < & '''  .");
  assert.strictEqual(decodeEntities('&bogus; &#0; &#9999999;'), '&bogus; &#0; &#9999999;');
  assert.strictEqual(plain('How to write <b>&amp;lt;</b> in HTML'), 'How to write &lt; in HTML');
});

test('web pages: menus go, lines and bullets stay', () => {
  const { title, text } = htmlToText('<html><head><title>Tom &amp; Jerry</title><style>x</style></head><body><nav>Menu</nav>'
    + '<h1>Hi</h1><ul><li>one</li><li>two</li></ul><p>a<br>b &lt;div&gt;</p><footer>foot</footer></body></html>');
  assert.strictEqual(title, 'Tom & Jerry');
  assert.doesNotMatch(text, /Menu|foot|Jerry/);
  assert.match(text, /Hi\n\s*• one\n\s*• two\n/);
  assert.match(text, /a\nb <div>/);
});

test('news feeds: both layers are unpacked', () => {
  const item = (t, d) => `<item><title>${t}</title><link>https://x.y/?a=1&amp;b=2</link><description>${d}</description></item>`;
  const [a, b] = parseFeed(`<rss>${item('It&amp;#39;s &quot;on&quot;', '&lt;p&gt;Tom &amp;amp; Jerry&lt;/p&gt;')}${item('<![CDATA[Fish &amp; <b>chips</b>]]>', '<![CDATA[<p>ok</p>]]>')}</rss>`);
  assert.strictEqual(a.title, 'It\'s "on"');
  assert.strictEqual(a.summary, 'Tom & Jerry');
  assert.strictEqual(a.link, 'https://x.y/?a=1&b=2');
  assert.strictEqual(b.title, 'Fish & chips');
  assert.strictEqual(b.summary, 'ok');
});

test('Markdown comments go, an unclosed one stays', () => {
  assert.strictEqual(stripComments('a<!-- x -->b<!-- y\nz -->c'), 'abc');
  assert.strictEqual(stripComments('a <!-- open'), 'a <!-- open');
});

test('a huge broken page stays fast', () => {
  const start = Date.now();
  for (const bit of ['<script', '<nav>', '<', '<!--', '<p>', '<script></script>', '&amp']) stripTags(bit.repeat(200000), { skip: ['nav'] });
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});
