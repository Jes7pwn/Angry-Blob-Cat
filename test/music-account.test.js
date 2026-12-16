// test/music-account.test.js
// The music window says when it's signed out or playing ads,
// because a signed-out YouTube Music plays ads even with Premium.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const { accountNote } = require('../src/music');

test('signed out: tells you to sign in', () => {
  assert.match(accountNote({ signedIn: false, premium: false, ad: false }), /NOT signed in/);
});
test('signed in but an ad plays: wrong account', () => {
  assert.match(accountNote({ signedIn: true, premium: false, ad: true }), /does not have Premium/);
});
test('signed in, offered Upgrade: not Premium', () => {
  assert.match(accountNote({ signedIn: true, premium: false, ad: false }), /Upgrade/);
});
test('signed in, no ad, no Upgrade: nothing to say', () => {
  assert.strictEqual(accountNote({ signedIn: true, premium: null, ad: false }), '');
  assert.strictEqual(accountNote({ signedIn: null, premium: null, ad: false }), '');
  assert.strictEqual(accountNote(undefined), '');
});

const { isMusicUrl } = require('../src/music');
test('only music.youtube.com links go to the music window', () => {
  assert.ok(isMusicUrl('https://music.youtube.com/'));
  assert.ok(isMusicUrl('https://music.youtube.com/watch?v=abc'));
  assert.ok(isMusicUrl('https://music.youtube.com'));
  assert.ok(!isMusicUrl('https://www.youtube.com/watch?v=abc'));
  assert.ok(!isMusicUrl('https://music.youtube.com.evil.example/'));
  assert.ok(!isMusicUrl('http://music.youtube.com/'));
});
