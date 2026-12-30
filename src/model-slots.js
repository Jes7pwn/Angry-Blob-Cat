// model-slots.js
// ------------------------------------------------------------
// ⇄ Two model slots: Main and Second.
//
//   Main   = settings.model                 the one that answers you
//   Second = settings.routing.fallbackModel  ready to swap in, and tried by itself
//                                            if Main fails to load (old name: "backup")
//
//   ⇄ button / "/model"          Main ⇄ Second (they trade places)
//   "/model gemma"               the model with "gemma" in its name becomes Main,
//                                the old Main becomes Second
//
//        ┌──────────┐   ⇄   ┌──────────┐
//        │  Main    │ ◄───► │  Second  │
//        │ answers  │       │ waiting  │
//        └──────────┘       └──────────┘
//
// Any model llama.cpp lists can go in either slot (your models folder + everything in
// the download folder), and so can an openai:…, claude:… or cloud-…: model you switched on.
// This file only works out the new settings; main.js saves them and unloads the old Main.
// ------------------------------------------------------------

const short = (id) => String(id || '').replace(/^(llamacpp|strata|openai|claude|cloud-[a-z]+):/i, '');

// "gemma" → the one model whose name has every word in it. Exact names win.
//   returns { id } or { error }
function findModel(names, query) {
  const q = String(query || '').trim();
  if (!q) return { error: 'Type part of a model name, e.g. /model gemma' };
  const exact = names.find((n) => n === q || short(n) === q);
  if (exact) return { id: exact };
  const words = q.toLowerCase().split(/[\s/_:-]+/).filter(Boolean);
  const hits = names.filter((n) => words.every((w) => n.toLowerCase().includes(w)));
  if (hits.length === 1) return { id: hits[0] };
  if (!hits.length) return { error: `No model matches "${q}". Your models: ${names.map(short).join(', ') || '(none listed: is llama.cpp running?)'}` };
  return { error: `"${q}" matches ${hits.length} models: ${hits.map(short).join(', ')}. Type more of the name.` };
}

// settings + what you asked → { ok, main, second, changes } or { ok: false, error }
//   names: every model id that can be picked right now ([] when llama.cpp is off)
function swap(s, { pick, names = [] } = {}) {
  const main = s.model || '';
  const second = s.routing?.fallbackModel || '';
  let nextMain;
  if (pick) {
    const r = findModel(names, pick);
    if (r.error) return { ok: false, error: r.error };
    nextMain = r.id;
  } else {
    if (!second) return { ok: false, error: 'No Second model yet. Pick one in ⚙ Settings → 🦙 Models ("⇄ Second" next to a model).' };
    nextMain = second;
  }
  if (nextMain === main) return { ok: false, error: `${short(main)} is already your Main model.` };
  // The old Main always becomes Second, so ⇄ takes you straight back.
  const nextSecond = main || second;
  return {
    ok: true,
    main: nextMain,
    second: nextSecond,
    changes: { model: nextMain, routing: { ...(s.routing || {}), fallbackModel: nextSecond } }
  };
}

// A new Main was picked (drop-down, "Use for chat"). Was it your Second? Then they trade places,
// or both slots would hold the same model and there'd be nothing left to ⇄ to.
//   before = the settings now, changes = what is about to be saved → the changes to save
function keepBoth(before, changes) {
  const main = changes?.model;
  const second = changes?.routing?.fallbackModel ?? before.routing?.fallbackModel;
  if (!main || !before.model || main === before.model || main !== second) return changes;
  return { ...changes, routing: { ...(before.routing || {}), ...(changes.routing || {}), fallbackModel: before.model } };
}

module.exports = { swap, keepBoth, findModel, short };
