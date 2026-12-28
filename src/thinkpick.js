// thinkpick.js
// ------------------------------------------------------------
// 💭 "Auto" thinking: picks how hard to think for each message.
// Only when YOU choose Auto (Settings → Memory & Answers, or /think auto).
//
//   any other level ───────────────► that level, always (you decide)
//   Auto + your own --reasoning flag ─► your flag decides
//   Auto + a model not listed below ──► Low, the app's normal setting
//   Auto + a model that has levels:
//        "thanks!"                   ─► off    answers right away
//        "play some lofi"            ─► low    a quick think
//        "debug this", code, long    ─► high   slow and careful
//
// Never "xhigh" by itself: it can take many minutes. Type /think xhigh for that.
// ------------------------------------------------------------

const NORMAL = 'low';

// llama.cpp doesn't say which models can think, so we go by name.
const HAS_LEVELS = /qwen-?3(?!\d)|qwen-?4(?!\d)|gpt-?oss|deepseek-?(r1|v3\.[1-9]|v4)/i;
// These Qwen3 kinds either never think or always do.
const FIXED = /qwen-?3.*(instruct|coder|thinking)/i;
// Thinking flags typed in "Extra llama-server flags".
const THINK_FLAG = /(^|\s)(--reasoning(-effort|-budget)?|-rea|--chat-template-kwargs)(?=[\s=]|$)/;

const SMALL_TALK = /^(hi|hey|hello|yo|good (morning|night|evening)|thanks?( you)?( so much| a lot)?|ty|ok(ay)?|cool|nice|great|perfect|awesome|lol|haha|bye|good (cat|kitty))( neko)?$/i;
const HARD = /```|\b(debug(ging)?|traceback|stack trace|refactor|optimi[sz]e|algorithms?|prove|proof|derive|equations?|architecture|step by step|root cause|trade-?offs?|shaders?|webgl|think (hard|harder|carefully|deeply)|why (does|is|do|did|are)n'?t|why (does|do|did) .{0,80}\b(fail|crash|break|error))\b/i;
const LONG = 1200; // letters

// think = the setting. model = the model's name, text = what you asked. Returns a level the model code knows.
function level(think, { model = '', text = '', extraArgs = '', attachments = false } = {}) {
  if (think !== 'auto') return think;
  if (THINK_FLAG.test(String(extraArgs || ''))) return 'default';
  if (!HAS_LEVELS.test(model) || FIXED.test(model)) return NORMAL;
  const t = String(text || '').replace(/’/g, '\'').trim();
  if (t.length > LONG || HARD.test(t)) return 'high';
  if (!attachments && SMALL_TALK.test(t.replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim())) return 'off';
  return NORMAL;
}

module.exports = { level };
