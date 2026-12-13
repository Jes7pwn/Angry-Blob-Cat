// test/control.test.js
// 🖱️ Computer control: the pieces that don't need Windows.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const control = require('../src/local/control');
const { sendKeysText, keysToSendKeys, pickElement } = control._test;

test('typed text is escaped so SendKeys types it literally', () => {
  assert.strictEqual(sendKeysText('a+b (c) 100%'), 'a{+}b {(}c{)} 100{%}');
  assert.strictEqual(sendKeysText('line1\nline2'), 'line1{ENTER}line2');
  assert.strictEqual(sendKeysText('{x}[y]^~'), '{{}x{}}{[}y{]}{^}{~}');
});

test('shortcuts become SendKeys codes', () => {
  assert.strictEqual(keysToSendKeys('ctrl+s'), '^s');
  assert.strictEqual(keysToSendKeys('Ctrl+Shift+T'), '^+t');
  assert.strictEqual(keysToSendKeys('alt+f4'), '%{F4}');
  assert.strictEqual(keysToSendKeys('enter'), '{ENTER}');
  assert.strictEqual(keysToSendKeys('shift+tab'), '+{TAB}');
  assert.throws(() => keysToSendKeys('win+r'), /Windows key/);
  assert.throws(() => keysToSendKeys('ctrl+banana'), /don't know/);
});

test('elements are found by exact name first, then by the start of the name', () => {
  const els = [{ name: 'Save as', type: 'MenuItem' }, { name: 'Save', type: 'Button' }, { name: '', id: 'SearchBox', type: 'Edit' }];
  assert.strictEqual(pickElement(els, 'save').type, 'Button');
  assert.strictEqual(pickElement(els, 'save a').name, 'Save as');
  assert.strictEqual(pickElement(els, 'searchbox').id, 'SearchBox');
  assert.strictEqual(pickElement(els, 'nothing'), null);
});

test('off Windows it says so instead of doing anything', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(control.listTool(), /Windows/);
});

test('after Stop, no more actions run in that answer', async () => {
  control.halt();
  await assert.rejects(control.click({ window: 'x', element: 'y' }), /Stopped/);
  control.newAnswer();
});
