// babble.js
// ------------------------------------------------------------
// The "animal babble" voice: cute gibberish that follows the
// letters of the answer, one tiny sound per letter.
//
// The idea (same trick as animalese-style voices):
//
//   "hi there"
//    h  i  _  t  h  e  r  e
//    │  │  │  │  │  │  │  │
//   [ay][ai][ ][ee][ay][ee][ar][ee]   <- each letter = a quick
//                                      "letter name" sound
//   play them back-to-back, fast and high  ->  babble!
//
// Every sound here is MADE BY MATH right in the app (no recordings),
// so there's nothing to download and nothing borrowed.
//
// How one letter sound is made (about 75 milliseconds long):
//
//   1. Consonant start  (optional)  "t", "s", "m"...  -> a puff of noise or a hum
//   2. Vowel            the vowel of the letter's name -> a buzz shaped by two
//                       "formants" (the resonances that make "ee" sound different from "oo")
//   3. Fade in / fade out so it doesn't click
// ------------------------------------------------------------

(() => {
  const RATE = 44100;          // samples per second
  const LETTER_SECONDS = 0.075; // how long each letter sound lasts

  // Two formant frequencies (Hz) per vowel. Low F1 + high F2 = "ee", low both = "oo".
  const VOWELS = {
    ee: [290, 2300],
    eh: [530, 1850],
    ay: [470, 2050],
    ah: [730, 1100],
    oh: [460, 850],
    oo: [330, 900]
  };

  // Each letter: [how it starts, which vowel], like saying its name quickly.
  //   pop  = short burst (b, d, k, p, t...)
  //   hiss = noisy (s, f, sh...)
  //   hum  = voiced, closed mouth (m, n)
  //   glide = smooth slide into the vowel (l, r, w, y)
  //   ''   = starts with the vowel itself
  const LETTERS = {
    a: ['', 'ay'], b: ['pop', 'ee'], c: ['hiss', 'ee'], d: ['pop', 'ee'], e: ['', 'ee'],
    f: ['hiss', 'eh'], g: ['pop', 'ee'], h: ['hiss', 'ay'], i: ['', 'ah'], j: ['pop', 'ay'],
    k: ['pop', 'ay'], l: ['glide', 'eh'], m: ['hum', 'eh'], n: ['hum', 'eh'], o: ['', 'oh'],
    p: ['pop', 'ee'], q: ['pop', 'oo'], r: ['glide', 'ah'], s: ['hiss', 'eh'], t: ['pop', 'ee'],
    u: ['glide', 'oo'], v: ['hiss', 'ee'], w: ['glide', 'oo'], x: ['hiss', 'eh'], y: ['glide', 'ah'],
    z: ['hiss', 'ee']
  };

  // A tiny random-number maker that gives the SAME "random" numbers for the
  // same text, so a sentence always babbles the same way.
  function seededRandom(seed) {
    let x = seed || 1;
    return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 10000) / 10000; };
  }
  function hash(text) {
    let h = 2166136261;
    for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0;
  }

  // Write one letter sound into `out`, starting at sample `start`.
  //   f0 = the voice's note (Hz). Higher = squeakier.
  function writeLetter(out, start, length, letter, f0, rand) {
    const [onset, vowelName] = LETTERS[letter];
    const [F1, F2] = VOWELS[vowelName];
    const onsetLen = onset ? Math.floor(length * (onset === 'pop' ? 0.18 : 0.3)) : 0;

    // How loud each harmonic is: harmonics near a formant get louder.
    // (A harmonic is a multiple of f0: f0, 2*f0, 3*f0...)
    const harmonics = [];
    for (let k = 1; k * f0 < 5000; k++) {
      const f = k * f0;
      const amp = Math.exp(-(((f - F1) / 180) ** 2)) + 0.7 * Math.exp(-(((f - F2) / 260) ** 2)) + 0.15 / k;
      harmonics.push([k, amp]);
    }
    const total = harmonics.reduce((sum, [, a]) => sum + a, 0) || 1;

    let lastNoise = 0;
    for (let i = 0; i < length; i++) {
      const t = i / RATE;
      // Little downward slide, like how syllables end.
      const glide = 1 + 0.06 * (1 - i / length) + (onset === 'glide' ? -0.08 * Math.max(0, 1 - i / (length * 0.4)) : 0);
      let voiced = 0;
      for (const [k, amp] of harmonics) voiced += amp * Math.sin(2 * Math.PI * k * f0 * glide * t);
      voiced /= total;

      let sample;
      if (i < onsetLen) {
        const noise = rand() * 2 - 1;
        if (onset === 'hiss') {
          // Hissy: the CHANGE between noise samples is high-pitched noise.
          sample = (noise - lastNoise) * 0.25;
        } else if (onset === 'pop') {
          // A short burst that fades fast.
          sample = noise * 0.5 * (1 - i / onsetLen);
        } else if (onset === 'hum') {
          // Closed-mouth hum: just the low part of the buzz.
          sample = Math.sin(2 * Math.PI * f0 * t) * 0.5;
        } else {
          sample = voiced; // glide
        }
        lastNoise = noise;
      } else {
        sample = voiced;
      }

      // Fade in (4 ms) and out (last 25%) so letters don't click.
      const fadeIn = Math.min(1, i / (RATE * 0.004));
      const fadeOut = Math.min(1, (length - i) / (length * 0.25));
      out[start + i] += sample * fadeIn * fadeOut * 0.8;
    }
  }

  // Turn text into one sound buffer.
  //   pitch  : 1 = normal, 1.35 = cat (squeaky), 0.8 = skunk (deeper)
  //   speed  : 1 = normal, 1.5 = faster
  //   shorten: only babble the first and last letter of each word
  //   maxLetters: stop after this many letters, so long answers don't babble forever
  function render(text, { pitch = 1, speed = 1, shorten = false, maxLetters = 300 } = {}) {
    let clean = String(text || '').toLowerCase();
    if (shorten) clean = clean.replace(/[a-z]+/g, (w) => (w.length > 2 ? w[0] + w[w.length - 1] : w));

    const rand = seededRandom(hash(clean));
    const letterLen = Math.floor((RATE * LETTER_SECONDS) / speed);
    const baseF0 = 230 * pitch;

    // Count the sound "slots": letters make sound, spaces/punctuation make pauses.
    const slots = [];
    for (const ch of clean) {
      if (slots.filter((s) => s !== 'gap').length >= maxLetters) break;
      if (LETTERS[ch]) slots.push(ch);
      else if (/[.!?]/.test(ch)) slots.push('gap', 'gap', 'gap'); // end of sentence: longer pause
      else if (/[\s,;:]/.test(ch) && slots[slots.length - 1] !== 'gap') slots.push('gap');
    }

    const out = new Float32Array(slots.length * letterLen + RATE * 0.05);
    slots.forEach((slot, n) => {
      if (slot === 'gap') return;
      // A little random wobble in the note makes it sound alive.
      const f0 = baseF0 * (0.92 + rand() * 0.2);
      writeLetter(out, n * letterLen, letterLen, slot, f0, rand);
    });
    return { samples: out, sampleRate: RATE };
  }

  // ---------- Playing it ----------

  let ctx = null;
  let current = null; // the sound that's playing now (so Stop can stop it)

  function stop() {
    if (current) {
      current.onended = null;
      try { current.stop(); } catch { /* already stopped */ }
      const done = current.done;
      current = null;
      done?.();
    }
  }

  // Returns a Promise that finishes when the babble ends (or is stopped).
  function speak(text, { volume = 0.8, onStart, onEnd, ...options } = {}) {
    stop();
    const { samples, sampleRate } = render(text, options);
    if (!ctx) ctx = new AudioContext();
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(ctx.destination);

    return new Promise((resolve) => {
      source.done = () => { onEnd?.(); resolve(); };
      source.onended = () => { if (current === source) current = null; source.done(); };
      current = source;
      ctx.resume().then(() => { onStart?.(); source.start(); });
    });
  }

  window.babble = { speak, stop, render, isSpeaking: () => !!current };
})();
