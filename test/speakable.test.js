// test/speakable.test.js
// What the voice reads aloud (voice.js speakable): no "semicolon, backslash".
const test = require('node:test');
const assert = require('node:assert');

global.window = global.window || {};
require('../src/renderer/voice.js');
const say = (t) => window.voice.speakable(t);

test('code blocks, code-ish inline code and symbols are not read', () => {
  assert.strictEqual(say('Done:\n```js\nconst a = 1;\n```\nBye.'), 'Done, I put some code on screen. Bye.');
  assert.strictEqual(say('Use `const x = a.b();` here; it works -> great!'), 'Use that here, it works, then great!');
  assert.strictEqual(say('I fixed it: the `--data.batch_size` flag was wrong.'), 'I fixed it, the flag was wrong.');
  assert.strictEqual(say('Neko says: \\ ; : / | { } < > wow 😺 ✅'), 'Neko says, wow');
});

test('short plain inline code is still read', () => {
  assert.strictEqual(say('Run `npm install` now.'), 'Run npm install now.');
});

test('links, paths and emails become short words', () => {
  assert.strictEqual(say('See https://github.com/x/y today'), 'See a link today');
  assert.strictEqual(say('Open C:\\Program Files\\Angry Blob Cat\\app.exe now'), 'Open a file path now');
  assert.strictEqual(say('It is in ~/neko/wavs'), 'It is in a file path');
  assert.strictEqual(say('Mail me@test.com'), 'Mail an email address');
});

test('numbers, percent, & and other languages survive', () => {
  assert.strictEqual(say('1/2 at 10:30, 3.5 GB, 1,000,000 items, 50% done & ready.'),
    '1/2 at 10:30, 3.5 GB, 1,000,000 items, 50 percent done and ready.');
  assert.strictEqual(say('¿Qué tal? Ça va très bien!'), 'Qué tal? Ça va très bien!');
  assert.strictEqual(say("Rock-paper-scissors, that's it."), "Rock-paper-scissors, that's it.");
});

test('lists and headings read as separate sentences', () => {
  assert.strictEqual(say('## Steps\n- First item\n- Second item'), 'Steps. First item. Second item');
  assert.strictEqual(say('## Steps\n1. Click **Save**\n2. Restart -> done'), 'Steps. Click Save. Restart, then done');
});
