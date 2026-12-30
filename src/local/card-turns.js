// card-turns.js
// ------------------------------------------------------------
// 🚦 Whose turn is it on the graphics card? ⚡ Strata and 🦙 llama.cpp can't both have a big
// model there, so every local chat request takes a turn first:
//
//   request ─► take('strata') ─┬─ card free, or Strata has it already ─► go
//                              └─ llama.cpp is answering ─► wait for it ─► go
//   answer done ─► release() ─► the next in line goes
//
// Requests for the SAME engine run side by side, up to its limit:
//   llama.cpp  no limit here (it has its own)
//   Strata     2. All its answers share one pool of chat memory (the "KV pool"), which holds
//              about 2 full chats. A third long one makes it refuse with "out of physical pages".
// ------------------------------------------------------------

const LIMIT = { strata: 2, llamacpp: Infinity };
const PATIENCE = 90000; // how often a waiting request asks "is this still going somewhere?"

function create({ limit = LIMIT, patience = PATIENCE } = {}) {
  let holder = '';   // the engine that has the card now
  let running = 0;
  let alone = false; // the one running wants no company
  const line = [];   // waiting, first come first served

  const fits = (w) => !running || (holder === w.engine && !alone && !w.alone && running < limit[w.engine]);
  function next() {
    while (line.length && fits(line[0])) {
      const w = line.shift();
      holder = w.engine; running++; alone = w.alone;
      w.go();
    }
  }
  // → release()   signal = the Stop button.
  // giveUp() → '' (keep waiting) or the sentence to stop with; asked every `patience` ms.
  function take(engine, { signal, alone: solo = false, giveUp = () => '' } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason); return; }
      const w = { engine, alone: solo };
      const tidy = () => { clearInterval(timer); signal?.removeEventListener('abort', stop); };
      const leave = (err) => { tidy(); const i = line.indexOf(w); if (i >= 0) line.splice(i, 1); reject(err); next(); };
      const stop = () => leave(signal.reason);
      const timer = setInterval(() => { const why = giveUp(); if (why) leave(new Error(why)); }, patience);
      signal?.addEventListener('abort', stop, { once: true });
      w.go = () => {
        tidy();
        let done = false;
        resolve(() => { if (done) return; done = true; running--; if (!running) { holder = ''; alone = false; } next(); });
      };
      line.push(w);
      next();
    });
  }
  return { take, running: (engine) => (holder === engine ? running : 0) };
}

module.exports = { create, ...create() };
