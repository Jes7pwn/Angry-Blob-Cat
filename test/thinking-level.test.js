// test/thinking-level.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('thinking level: a model that refuses "medium" gets the closest level it takes', () => {
  const { closestEffort } = require('../src/providers');
  const err = 'reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh';
  assert.strictEqual(closestEffort('medium', err), 'high');
  assert.strictEqual(closestEffort('max', err), 'xhigh');
  assert.strictEqual(closestEffort('minimal', err), 'low');
  assert.strictEqual(closestEffort('medium', 'template error without a list'), '');
});
