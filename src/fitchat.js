// fitchat.js
// ------------------------------------------------------------
// ✂️ Make a long chat always fit in the model's Context size.
//
// The model can only read so many tokens at once (Settings → 🦙 Models → Context size).
// Tools, instructions, the chat and tool results all share that room:
//
//   ┌──────────────── Context size (e.g. 16384) ────────────────┐
//   │ tool list │ instructions │ older chat │ newest │ room left │
//   └───────────┴──────────────┴─────▲──────┴────────┴─ to answer┘
//                                    │
//   too big?  1. leave out the oldest messages
//             2. leave out old "thinking"
//             3. shorten the longest texts (tool results, code, attached files)
//   still too big? ─► a plain message that says what to change
//
// Before sending we can only ESTIMATE tokens (about 3.7 letters each). llama.cpp then tells us
// the real number, with every answer and when it refuses, so the estimate gets better by itself.
// Nothing here changes the saved chat: only the copy that is sent.
// ------------------------------------------------------------

const LETTERS_PER_TOKEN = 3.7;
const IMAGE_TOKENS = 1200;   // a picture, roughly
const SHORTEST = 1500;       // never cut a text to fewer letters than this
const CUT_NOTE = '\n\n[… the middle of this text was left out, because the chat is too long …]\n\n';

const textTokens = (t) => {
  const s = String(t || '');
  const plain = s.replace(/[^\x00-\x7f]/g, '').length; // emoji, 漢字… cost about one token each
  return plain / LETTERS_PER_TOKEN + (s.length - plain);
};

// Every long text inside one message (OpenAI shape), as { get, set }.
function textsOf(m) {
  const out = [];
  if (typeof m.content === 'string') out.push({ get: () => m.content, set: (v) => { m.content = v; } });
  else if (Array.isArray(m.content)) {
    for (const p of m.content) if (p.type === 'text') out.push({ get: () => p.text, set: (v) => { p.text = v; } });
  }
  for (const c of m.tool_calls || []) {
    // Arguments are JSON text: cut inside its values, so it stays valid JSON.
    let args;
    try { args = JSON.parse(c.function.arguments); } catch { continue; }
    if (!args || typeof args !== 'object') continue;
    for (const k of Object.keys(args)) {
      if (typeof args[k] !== 'string') continue;
      out.push({ get: () => args[k], set: (v) => { args[k] = v; c.function.arguments = JSON.stringify(args); } });
    }
  }
  return out;
}

function messageTokens(m) {
  let n = 6 + textTokens(m.reasoning_content);
  if (Array.isArray(m.content)) for (const p of m.content) n += p.type === 'text' ? textTokens(p.text) : IMAGE_TOKENS;
  else n += textTokens(m.content);
  for (const c of m.tool_calls || []) n += 10 + textTokens(c.function?.name) + textTokens(c.function?.arguments);
  return n;
}
const toolTokens = (tools) => (tools?.length ? textTokens(JSON.stringify(tools)) : 0);
const estimate = (messages, tools) => messages.reduce((n, m) => n + messageTokens(m), toolTokens(tools));

// Keep some room for the answer: an eighth of the context, 512 to 2048 tokens.
const answerRoom = (limit) => Math.min(2048, Math.max(512, limit / 8));

// messages (OpenAI shape) + tools → the same, small enough for `limit` tokens.
//   scale = real tokens ÷ our estimate (1 = not measured yet)
// Returns { messages, dropped, shortened, fits }. The messages you pass in are never changed.
function fit(messages, tools, { limit, scale = 1 } = {}) {
  const same = { messages, dropped: 0, shortened: 0, fits: true };
  if (!(limit > 0)) return same;
  const room = (limit - answerRoom(limit)) / scale - toolTokens(tools);
  let total = estimate(messages);
  if (total <= room) return same;

  const list = structuredClone(messages);
  const isSystem = (m) => m.role === 'system';
  const newestUser = () => list.findLastIndex((m) => m.role === 'user');
  let dropped = 0;
  // 1. The oldest messages. What came after your newest message (tool calls and their results) stays.
  const dropOldest = () => {
    const i = list.findIndex((m) => !isSystem(m));
    if (i < 0 || i >= newestUser()) return false;
    total -= messageTokens(list[i]);
    list.splice(i, 1);
    dropped++;
    return true;
  };
  while (total > room && dropOldest());
  // Don't start with half a conversation: an answer (or tool result) whose question is gone goes too.
  while (dropped && list.find((m) => !isSystem(m))?.role !== 'user' && dropOldest());

  // 2. What it thought before earlier tool calls (the newest one stays).
  const thoughts = list.filter((m) => m.reasoning_content).slice(0, -1);
  for (const m of thoughts) {
    if (total <= room) break;
    total -= textTokens(m.reasoning_content);
    delete m.reasoning_content;
  }

  // 3. The longest texts: keep the start and the end.
  let shortened = 0;
  const texts = list.filter((m) => !isSystem(m)).flatMap(textsOf);
  const cut = new Set();
  while (total > room) {
    const t = texts.filter((x) => !cut.has(x) && x.get().length > SHORTEST + CUT_NOTE.length)
      .sort((a, b) => b.get().length - a.get().length)[0];
    if (!t) break;
    const old = t.get();
    const perLetter = textTokens(old) / old.length;
    const keep = Math.max(SHORTEST, Math.floor(old.length - (total - room) / perLetter - CUT_NOTE.length * 2));
    const head = Math.ceil(keep * 0.7);
    t.set(old.slice(0, head) + CUT_NOTE + old.slice(old.length - (keep - head)));
    cut.add(t);
    shortened++;
    total = estimate(list);
  }
  return { messages: list, dropped, shortened, fits: total <= room };
}

// ---------- What llama.cpp says when it's too much ----------
//   {"error":{"message":"request (20412 tokens) exceeds the available context size (16384 tokens), …",
//             "type":"exceed_context_size_error","n_prompt_tokens":20412,"n_ctx":16384}}
// ⚡ Strata: "request exceeds the context window: prompt (20412 tokens) leaves no room to answer in the context (16384); …"
//        or "… the prompt (15900 tokens) leaves 484 of the 16384-token context, …"
const isOverflow = (text) => /exceed_context_size|exceeds the available context size|exceeds the context window/i.test(String(text || ''));
function overflowNumbers(text) {
  const t = String(text || '');
  const pick = (...res) => { for (const re of res) { const m = re.exec(t); if (m) return Number(m[1]); } return 0; };
  return {
    prompt: pick(/"n_prompt_tokens"\s*:\s*(\d+)/, /request \((\d+) tokens\)/, /prompt \((\d+) tokens\)/),
    limit: pick(/"n_ctx"\s*:\s*(\d+)/, /context size \((\d+) tokens\)/, /in the context \((\d+)\)/, /of the (\d+)-token context/)
  };
}

// Nothing left to leave out: say what to change.
function tooBigMessage({ limit, tools, scale = 1 } = {}) {
  const share = limit ? Math.round((toolTokens(tools) * scale / limit) * 100) : 0;
  const how = ['raise "Context size" in ⚙ Settings → 🦙 Models (it uses more graphics memory)'];
  if (share >= 25) how.push(`tick "Send only the tools a message needs" in Settings → Memory & Answers (your tool list alone fills about ${share}% of it)`);
  how.push('send a shorter message or a smaller file');
  return `This doesn't fit in the model's memory for one chat${limit ? ` (Context size ${limit} tokens)` : ''}, even without the older messages. ` +
    `Try one of these: ${how.map((h, i) => `${i + 1}. ${h}`).join('; ')}.`;
}

// ---------- What we learned per model (until the app restarts) ----------
// key = model + the settings that change its context, so a new Context size starts fresh.
const learned = new Map(); // key → { limit, scale }
const keyOf = (s, name) => [name, s.llamacpp?.url, s.llamacpp?.contextSize, s.llamacpp?.extraArgs].join('|');

// The Context size we asked llama-server for. 0 = we don't know (you run the server yourself).
function settingsLimit(s) {
  const l = s.llamacpp || {};
  if (l.manage === false) return 0;
  const own = [...String(l.extraArgs || '').matchAll(/(?:^|\s)(?:-c|--ctx-size)[\s=]+(\d+)/g)].pop();
  return Number(own ? own[1] : l.contextSize) || 0;
}
function known(s, name) {
  const k = learned.get(keyOf(s, name)) || {};
  return { limit: k.limit || settingsLimit(s), scale: k.scale || 1 };
}
// real = the tokens llama.cpp counted for exactly these messages and tools.
function learn(s, name, { real, limit, messages, tools }) {
  const k = { ...learned.get(keyOf(s, name)) };
  const guess = estimate(messages, tools);
  if (real > 0 && guess > 200) k.scale = Math.min(3, Math.max(0.5, real / guess));
  if (limit > 0) k.limit = limit;
  learned.set(keyOf(s, name), k);
}

// The chip in the chat.
function chip({ dropped, shortened }) {
  const parts = [];
  if (dropped) parts.push(`left out ${dropped} older message${dropped > 1 ? 's' : ''}`);
  if (shortened) parts.push(`shortened ${shortened} long text${shortened > 1 ? 's' : ''}`);
  return parts.length ? `✂️ Long chat: ${parts.join(', ')}` : '';
}

// ---------- One model call that fits ----------
// Works out what to send. `error` = llama.cpp just refused `sent`: learn from it and cut more.
//   → { messages, dropped, shortened }   or it throws the plain "doesn't fit" message
function prepare({ s, name, messages, tools, error, sent }) {
  if (error) {
    const n = overflowNumbers(error);
    learn(s, name, { real: n.prompt, limit: n.limit, messages: sent || messages, tools });
  }
  const { limit, scale } = known(s, name);
  const out = fit(messages, tools, { limit, scale });
  // Refused, and nothing is left to cut: sending the same again can't help.
  if (error && estimate(out.messages) >= estimate(sent || messages)) {
    throw Object.assign(new Error(tooBigMessage({ limit, tools, scale })), { tooBig: true });
  }
  return out;
}

const MAX_TRIES = 4;
// post(messages) → reply, or throws llama.cpp's error.
async function ask({ s, name, messages, tools, onFit = () => {}, post }) {
  let error = '';
  let sent = null;
  for (let i = 1; ; i++) {
    const out = prepare({ s, name, messages, tools, error, sent });
    if (out.dropped || out.shortened) onFit(out);
    sent = out.messages;
    try {
      const reply = await post(sent);
      if (reply?.promptTokens) learn(s, name, { real: reply.promptTokens, messages: sent, tools });
      return reply;
    } catch (err) {
      if (!isOverflow(err?.message)) throw err;
      if (i >= MAX_TRIES) throw Object.assign(new Error(tooBigMessage({ ...known(s, name), tools })), { tooBig: true });
      error = err.message;
    }
  }
}

module.exports = { fit, estimate, isOverflow, overflowNumbers, tooBigMessage, settingsLimit, prepare, ask, chip, _test: { learned } };
