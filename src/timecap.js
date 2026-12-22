// timecap.js
// ------------------------------------------------------------
// ⏱️ A time limit for ONE answer, so a stuck model or tool can never hang the cat.
//
// Idea from a local-AI test (Qwen 4 on 36 game tickets): the same small fix took
// under a minute in one run and 21 minutes in another, and one stuck job blocked
// everything after it for 6 hours. Their rule: "put a time cap on every ticket."
//
//   answer starts ─► clock runs ──────────────► time is up ─► stop the answer
//                        │                                    (model AND the tool
//                        ▼                                     it is waiting on)
//            Yes/No pop-up open? ─► clock PAUSES (your thinking time doesn't count)
//
// Settings → Memory & Answers → "Stop an answer after N minutes" (0 = never).
// ------------------------------------------------------------

// create(minutes, onExpire) ─► { pause, resume, stop, whileWaiting, expired }
function create(minutes, onExpire) {
  const ms = Number(minutes) > 0 ? Number(minutes) * 60000 : 0;
  let left = ms;
  let started = 0;
  let timer = null;
  let expired = false;
  const arm = () => {
    if (!ms || expired || timer) return;
    started = Date.now();
    timer = setTimeout(() => { timer = null; expired = true; onExpire(); }, Math.max(0, left));
  };
  const cap = {
    pause() {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      left -= Date.now() - started;
    },
    resume: arm,
    stop() { clearTimeout(timer); timer = null; },
    get expired() { return expired; },
    // Run `promise` (e.g. the Yes/No pop-up) with the clock paused.
    async whileWaiting(promise) {
      cap.pause();
      try { return await promise; } finally { cap.resume(); }
    }
  };
  arm();
  return cap;
}

// Wait for `promise`, but give up as soon as `signal` is aborted (Stop button or
// time cap). A tool that ignores the signal keeps running in the background, but the
// answer is no longer stuck waiting for it.
function raceSignal(promise, signal) {
  if (!signal) return promise;
  const abortError = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); }
    );
  });
}

const capMessage = (minutes) =>
  `⏱️ I stopped this answer: it ran past the ${minutes}-minute time limit. ` +
  'Anything I finished before that is done. Ask again with a smaller step, or raise the limit in Settings → Memory & Answers.';

module.exports = { create, raceSignal, capMessage };
