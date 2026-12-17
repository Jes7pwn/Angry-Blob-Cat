// test/memory-pictures.test.js
// 🖼️ "Remember this picture" → kept in <memory folder>/Pictures + a line in Memories.md,
// so "show me the picture I sent" finds it later (by id or by words).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const memory = require('../src/memory');
const tools = require('../src/tools');

const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pics-'));
const chatDir = path.join(vault, 'chat-attachments');
fs.mkdirSync(chatDir);
const chatPic = path.join(chatDir, 'img_d9598512.png');
fs.writeFileSync(chatPic, Buffer.from('89504e470d0a1a0a', 'hex'));
const attachments = { img_d9598512: { id: 'img_d9598512', name: 'cat.png', kind: 'image', path: chatPic } };
const shown = [];
memory.configure({
  settings: { load: () => ({ obsidian: { vault }, memory: { enabled: true, folder: 'Angry Blob Cat' } }) },
  userData: vault,
  getImage: (ref) => (ref === 'last' ? attachments.img_d9598512 : attachments[ref] || null),
  showPicture: (file, caption) => { shown.push({ file, caption }); return 'img_new1'; }
});

test('the memory tools are offered with the memory service', () => {
  const names = tools.definitions({ memory: true }).map((d) => d.function.name);
  assert.ok(names.includes('memory_save_image') && names.includes('memory_show_image'));
});

test('memory_save_image keeps a copy and writes a searchable memory line', () => {
  const out = memory.saveImage({ image: 'last', about: 'Black cat peeking from behind a door, for the avatar collection' });
  assert.match(out, /Kept the picture/);
  const kept = fs.readdirSync(path.join(vault, 'Angry Blob Cat', 'Pictures'));
  assert.strictEqual(kept.length, 1);
  assert.match(kept[0], /black cat peeking .*img_d9598512\.png$/);
  const mem = fs.readFileSync(path.join(vault, 'Angry Blob Cat', 'Memories.md'), 'utf8');
  assert.match(mem, /🖼️ Picture img_d9598512: Black cat peeking/);
  // Saving again doesn't make a second copy or line.
  memory.saveImage({ image: 'img_d9598512', about: 'same picture' });
  assert.strictEqual(fs.readdirSync(path.join(vault, 'Angry Blob Cat', 'Pictures')).length, 1);
  assert.strictEqual(fs.readFileSync(path.join(vault, 'Angry Blob Cat', 'Memories.md'), 'utf8').match(/Picture img_d9598512/g).length, 1);
});

test('the kept copy survives the chat copy being cleaned up', () => {
  fs.unlinkSync(chatPic);
  delete attachments.img_d9598512;
  const out = memory.showImage({ image: 'img_d9598512' });
  assert.match(out, /Showing/);
  assert.ok(memory.isKeptPicture(shown.at(-1).file));
});

test('memory_show_image finds it by words, and lists what is kept when nothing matches', () => {
  memory.showImage({ image: 'the cat behind a door' });
  assert.match(shown.at(-1).file, /img_d9598512/);
  const none = memory.showImage({ image: 'a red sports car' });
  assert.match(none, /No kept picture matches/);
  assert.match(none, /img_d9598512\.png/);
});

test('a bad id gives a clear error, and kept-picture checks stay inside the folder', () => {
  assert.throws(() => memory.saveImage({ image: 'img_ffffffff', about: 'x' }), /can't find the picture/);
  assert.throws(() => memory.saveImage({ image: 'last', about: '' }), /what the picture shows/);
  assert.strictEqual(memory.isKeptPicture(path.join(vault, 'Angry Blob Cat', 'Memories.md')), false);
  assert.strictEqual(memory.isKeptPicture(path.join(vault, 'Angry Blob Cat', 'Pictures', '..', 'x.png')), false);
});

test('pc_look_image: the cat can SEE a picture file in an allowed folder (not just open it)', async () => {
  const pc = require('../src/local/pc');
  const attachmentsMod = require('../src/attachments');
  const allowed = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pcpics-'));
  const pic = path.join(allowed, '0e4dbe51c76c85.jpg');
  fs.writeFileSync(pic, Buffer.from('ffd8ffe000104a464946', 'hex'));
  fs.writeFileSync(path.join(allowed, 'notes.txt'), 'hi');
  pc.configure(() => [allowed]);
  const asked = [];
  attachmentsMod.configure({
    dir: () => vault,
    settings: { load: () => ({ vision: { model: 'auto' } }) },
    describe: async (o) => { asked.push(o); return 'A black cat peeking from behind a door.'; }
  });
  const out = await pc.lookImage({ path: pic, question: 'is it the door cat?' });
  assert.match(out, /What the picture shows: A black cat peeking/);
  assert.match(out, /picture id img_[0-9a-f]+/);
  assert.strictEqual(asked.length, 1);
  assert.ok(asked[0].imageB64.startsWith('/9j/'), 'the real file bytes go to the vision model');
  await assert.rejects(pc.lookImage({ path: path.join(allowed, 'notes.txt') }), /isn't a picture/);
  await assert.rejects(pc.lookImage({ path: path.join(os.tmpdir(), 'elsewhere.png') }), /outside your allowed folders/);
  // A kept memory picture can be looked at even outside the PC folders.
  const kept = fs.readdirSync(path.join(vault, 'Angry Blob Cat', 'Pictures'))[0];
  assert.match(await pc.lookImage({ path: path.join(vault, 'Angry Blob Cat', 'Pictures', kept) }), /What the picture shows/);
  assert.ok(tools.definitions({ pc: true }).some((d) => d.function.name === 'pc_look_image'));
});
