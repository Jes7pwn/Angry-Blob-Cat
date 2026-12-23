// subagents.js
// ------------------------------------------------------------
// 🤖 Helpers (sub-agents): Neko hands a task to a helper and gets its answer back.
//
//   You: "Compare these 3 laptops for me"
//     Neko ─► agent_run { tasks: ["look up laptop A…", "…B…", "…C…"], model: "main" }
//               ├─ 🤖 helper 1 ─► its own short chat + tools ─► "A: 16 GB, $899…"
//               ├─ 🤖 helper 2 ─►        (all at once)       ─► "B: …"
//               └─ 🤖 helper 3 ─►                            ─► "C: …"
//     Neko ◄── the three answers ── writes you one reply
//
// Each helper:
//   • starts with an EMPTY chat: only its task (so write everything it needs into the task)
//   • runs on Main (the model answering you), Second (⇄ your other model) or Quick
//   • can use the same tools Neko can this message, except agent_run (no helpers of helpers)
//   • still asks YOU Yes/No before anything that changes something
//   • has a few tool rounds (Settings: agents.maxRounds) and stops with the answer's Stop button
//
// Main is fastest: llama-server runs the helpers side by side on the model that's already
// loaded. Second has to load another model next to Main (needs room in VRAM, or it's slow).
// ------------------------------------------------------------

const MAX_TASKS = 4;

const HELPER_PROMPT = [
  'You are a helper (sub-agent) working for Neko, a desktop assistant. Neko gave you ONE task.',
  'Do the task using your tools when they help. Do not ask questions: nobody can answer you. Make sensible guesses and say what you guessed.',
  'When done, reply with ONLY the result Neko needs, short and factual (lists and numbers are good). No greetings, no role-play.'
].join(' ');

// The tool the main model sees.
const TOOL = {
  service: 'agents',
  description: 'Hand work to helpers (sub-agents). Each task runs in its own fresh chat with your tools and comes back as text, ' +
    'so you can split a big job (research several things, compare options, check many files) and run the parts at the same time. ' +
    'Write each task so it makes sense on its own: the helper does NOT see this conversation. ' +
    'model: "main" (default, fastest: same model as you), "second" (the user\'s Second model, loads another model) or "quick".',
  parameters: {
    type: 'object',
    properties: {
      tasks: { type: 'array', items: { type: 'string' }, description: `1 to ${MAX_TASKS} tasks, each complete on its own.` },
      model: { type: 'string', enum: ['main', 'second', 'quick'], description: 'Which model the helpers run on. Default main.' }
    },
    required: ['tasks']
  },
  // main.js runs agent_run itself (it needs the answer's model, tools and Stop button).
  run: () => 'Error: helpers can only run from a chat answer.'
};

// "main" | "second" | "quick" → a model name, or { error }
function pickModel(s, which, current) {
  const w = String(which || 'main').toLowerCase();
  if (w === 'second') {
    const m = s.routing?.fallbackModel;
    return m ? { spec: m } : { error: 'No Second model is set (Settings → 🦙 Models). Use model "main".' };
  }
  if (w === 'quick') {
    const m = s.routing?.quickModel;
    return m ? { spec: m } : { error: 'No Quick model is set. Use model "main".' };
  }
  return { spec: current };
}

// Arguments from the model (object or JSON text) → { tasks: [...], model }
function parseArgs(args) {
  let a = args || {};
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = /^\s*[{[]/.test(a) ? {} : { tasks: [a] }; } } // half a JSON text isn't a task
  let tasks = a.tasks ?? a.task ?? [];
  if (typeof tasks === 'string') tasks = [tasks];
  tasks = (Array.isArray(tasks) ? tasks : []).map((t) => String(t || '').trim()).filter(Boolean);
  return { tasks: tasks.slice(0, MAX_TASKS), dropped: Math.max(0, tasks.length - MAX_TASKS), model: a.model || 'main' };
}

// One helper's whole job. Returns its answer text (never throws, except on Stop).
//   chat(spec, messages, tools) → { content, toolCalls }   (providers.chat, wrapped by main.js)
//   runTool(name, args)         → result text               (tools.runTool with the user's Yes/No)
//   tools                       the OpenAI-style tool list for it (without agent_run)
async function runOne({ task, spec, chat, runTool, tools = [], maxRounds = 4, onStep = () => {} }) {
  const messages = [{ role: 'system', content: HELPER_PROMPT }, { role: 'user', content: task }];
  for (let round = 0; round <= maxRounds; round++) {
    const last = round === maxRounds;
    const reply = await chat(spec, messages, last ? undefined : tools);
    const calls = (reply.toolCalls || []).filter((c) => c?.function?.name !== 'agent_run');
    if (last || !calls.length) return String(reply.content || '').trim() || '(the helper gave no answer)';
    messages.push({ role: 'assistant', content: reply.content || '', thinking: reply.thinking, tool_calls: calls });
    for (const call of calls) {
      onStep(call.function.name);
      const result = await runTool(call.function.name, call.function.arguments);
      messages.push({ role: 'tool', tool_name: call.function.name, tool_call_id: call.id, content: String(result).slice(0, 12000) });
    }
    if (round === maxRounds - 1) {
      messages[messages.length - 1].content += '\n\n[Last step: answer NOW with what you found.]';
    }
  }
  return '(the helper ran out of steps)';
}

// Every helper at once. Returns the text that goes back to the main model.
async function runAll({ s, args, current, chat, runTool, tools, onStatus = () => {}, signal }) {
  const { tasks, dropped, model } = parseArgs(args);
  if (!tasks.length) return 'Error: give agent_run at least one task, e.g. { "tasks": ["Find the release date of …"] }';
  const picked = pickModel(s, model, current);
  if (picked.error) return `Error: ${picked.error}`;
  const maxRounds = Math.max(1, Math.min(8, Number(s.agents?.maxRounds) || 4));
  const helperTools = (tools || []).filter((t) => t.function?.name !== 'agent_run' && t.function?.name !== 'tools_enable');
  const short = (t) => (t.length > 50 ? `${t.slice(0, 47)}…` : t);
  let done = 0;
  onStatus(`🤖 ${tasks.length} helper${tasks.length > 1 ? 's' : ''} working (${model})…`);
  const results = await Promise.all(tasks.map(async (task, i) => {
    const n = i + 1;
    try {
      const text = await runOne({
        task, spec: picked.spec, chat, runTool, tools: helperTools, maxRounds,
        onStep: (tool) => onStatus(`🤖 Helper ${n}: ${tool}`)
      });
      done++;
      onStatus(`🤖 Helper ${n} done (${done}/${tasks.length}): ${short(task)}`);
      return `### Helper ${n}: ${task}\n${text}`;
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) throw err;
      done++;
      return `### Helper ${n}: ${task}\nError: ${err.message}`;
    }
  }));
  const note = dropped ? `\n\n(${dropped} more task${dropped > 1 ? 's were' : ' was'} left out: at most ${MAX_TASKS} at once.)` : '';
  return `${results.join('\n\n')}${note}\n\n[These are your helpers' results. The user hasn't seen them: tell the user what matters in your own words.]`;
}

module.exports = { TOOL, HELPER_PROMPT, MAX_TASKS, pickModel, parseArgs, runOne, runAll };
