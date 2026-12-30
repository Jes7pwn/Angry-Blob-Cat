// toolpick.js
// ------------------------------------------------------------
// ⚡ Send fewer tools per message.
//
// With every service on, the model would get ~89 tool descriptions with
// EVERY message. A local model reads all of them each time: answers start
// slower, and it picks the wrong tool more often. So we only send the
// services this message is probably about.
//
//   "What's on my calendar tomorrow?"
//        │
//        ▼
//   1. Core services are always sent:  web · memory · learn · skills  (small, useful anywhere)
//   2. Words in your last few messages wake other services:
//        "calendar" ─► google     "song" ─► music     "GPU" ─► system ...
//   3. Anything you turned on but we didn't pick is still ONE call away:
//        the model can call  tools_enable { service: "github" }
//        and gets those tools in the next round.
//
// Turn it off in Settings → Memory & Answers → "Send only the tools a message needs".
// ------------------------------------------------------------

// Always offered (when switched on): small, and useful for almost any question.
// Skills must always be there: their list is how the model knows it has them.
const CORE = ['web', 'memory', 'learn', 'skills'];

// Words that wake each service. Matched case-insensitively against your newest
// messages, so a follow-up like "now make it pink" still has the drawing tools.
const KEYWORDS = {
  google: /\b(e-?mails?|gmail|inbox|mail|calendar|events?|meetings?|appointments?|schedule|busy|free time|tomorrow|tonight|this week|next week|tasks?|to-?dos?|drive|google|docs?|spreadsheets?|drafts?)\b/i,
  obsidian: /\b(obsidian|notes?|vault|to-?dos?|tasks?|journal|ideas?)\b/i,
  pc: /\b(files?|folders?|downloads?|documents?|desktop|pdf|open|read|find|look in)\b|\.[a-z0-9]{2,4}\b/i,
  code: /\b(code|coding|script|python|py|html|css|javascript|js|program|function|bug|error|traceback|crash|run|coach|lesson|save (it|this)|make (a|an) (file|page|script))\b/i,
  music: /\b(music|songs?|play(ing)?|playlist|album|artist|band|lofi|lo-fi|skip|next song|pause|resume|youtube music)\b/i,
  images: /\b(draw|drawing|pictures?|images?|paint|painting|wallpaper|art|animate|animation|videos?|gifs?|photos?|make it|make him|make her|render)\b/i,
  system: /\b(cpu|gpu|ram|temps?|temperature|hot|fans?|disk|drives?|storage|space|process(es)?|slow|lag|wi-?fi|network|ping|internet|speed ?test|ip|dns|ports?|router|hardware)\b/i,
  discord: /\b(discord|server|channel|phone|dm)\b/i,
  github: /\b(github|repo|repository|issues?|pull requests?|pr|prs|commits?|branch)\b/i,
  desk: /\b(screen|screenshot|clipboard|copied|paste|apps?|launch|open|volume|louder|quieter|mute|pause|play|media|remind|reminders?|timer|alarm|minutes?|hours?)\b/i,
  learn: /\b(calculate|math|convert|currency|formula|equation|flashcards?|quiz|study|units?)\b|\d\s*[-+*/^x×÷]\s*\d/i,
  control: /\b(click|type (it |this )?in(to)?|fill in|press|windows?|buttons?|menus?|tabs?|switch to|focus|in (the )?app)\b/i,
  preview3d: /\b(3d|3-d|three\.?js|glb|gltf|stl|obj|ply|fbx|3mf|mesh|meshes|polygons?|low-?poly|sculpt|spin it|rotate it|orbit|scene|cube|sphere|torus|pyramid|molecules?|planets?|solar system|preview|webgl2?|shaders?|glsl|html|web ?pages?|canvas|simulat(e|ion|or)|particles?|fluid|ray-?march(ed|ing|er)?|black hole|fish ?tank|aquarium|graphics|visual(s|i[sz]e|i[sz]ation)?|interactive|page|game)\b/i,
  blender: /\b(blender|bpy|3d|3-d|model(l)?ing|models?|mesh|meshes|modifiers?|bevel|subdivide|sculpt|low-?poly|materials?|stl|3d print(ing)?|glb|fbx|obj|export|render|workshop)\b/i,
  meshy: /\b(meshy|3d|3-d|models?|text to 3d|image to 3d|photo to 3d|character|figurine|credits?)\b/i,
  web: /\b(search|look up|news|weather|latest|current|price|https?|www)\b/i,
  agents: /\b(helpers?|sub-?agents?|agents?|in parallel|at the same time|delegate|hand (it|this|that|these|them) (to|off|over)|split (it|this|the work)|compare|research)\b/i,
  actions: /\b(actions?|automat(e|ic|ically|ion)|whenever|every (morning|day|night|evening|hour|\d+ ?(m|min|minutes?|h|hours?))|each time|when i (say|type|pet)|trigger|routine)\b/i,
  localmusic: /\b(my (music|songs?|library|playlists?|albums?)|local (music|songs?|files?)|music (folder|library|files?)|mp3s?|flac|offline|download(ed|ing)?|save (the |this |that )?(song|audio|music|track))\b/i,
  memory: /\b(remember|forget|recall|my name|you know|preferences?|personality|soul)\b/i
};

// How many of your newest messages to read for keywords (follow-ups keep their tools).
const LOOK_BACK = 3;

// Pick which of the switched-on services to send for this message.
//   enabled:   { google: true, web: false, ... } from Settings (what is allowed)
//   userTexts: your newest messages, oldest first
// Returns a new object with only the picked services set to true.
function pick(enabled, userTexts = []) {
  const text = userTexts.slice(-LOOK_BACK).join('\n');
  const picked = {};
  for (const [service, on] of Object.entries(enabled)) {
    if (!on) continue;
    if (CORE.includes(service) || KEYWORDS[service]?.test(text)) picked[service] = true;
  }
  // 🧩 Outside tool servers (mcp_<name>) wake when you mention their name ("files", "notion"...).
  // Otherwise they wait behind tools_enable, so a big server doesn't slow every answer.
  for (const [service, on] of Object.entries(enabled)) {
    if (!on || !service.startsWith('mcp_')) continue;
    const words = service.slice(4).split('_').filter((w) => w.length > 2);
    if (words.some((w) => new RegExp(`\\b${w}`, 'i').test(text))) picked[service] = true;
  }
  // Other services with no keyword list (new ones) are always sent, so nothing silently disappears.
  for (const [service, on] of Object.entries(enabled)) {
    if (on && !KEYWORDS[service] && !service.startsWith('mcp_')) picked[service] = true;
  }
  return picked;
}

// The switched-on services whose tools are named in a text, like a skill's steps ("page_preview_look").
function named(enabled, text, serviceOf) {
  const found = {};
  for (const word of new Set(String(text || '').match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g))) {
    const service = serviceOf(word);
    if (service && enabled[service]) found[service] = true;
  }
  return found;
}

// The model called tools_enable: add that service for the next round. Returns what to tell it.
function enable(enabled, active, args) {
  let a = args || {};
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
  const want = String(a.service || '');
  if (!Object.hasOwn(enabled, want) || !enabled[want]) return `Error: "${want}" is not switched on. Switched-on services: ${Object.keys(enabled).filter((k) => enabled[k]).join(', ')}.`;
  active[want] = true;
  return `The ${want} tools are now available. Use them.`;
}

// Switched on, but not sent this time.
function leftOut(enabled, picked) {
  return Object.keys(enabled).filter((s) => enabled[s] && !picked[s]);
}

// The one extra tool that lets the model ask for a service we left out.
function enableToolDefinition(missing) {
  return {
    type: 'function',
    function: {
      name: 'tools_enable',
      description: 'Ask for more tools. Only some tools were sent with this message to keep answers fast. ' +
        `These services are switched on but their tools were not sent: ${missing.join(', ')}. ` +
        'If you need one of them to answer, call this first; its tools arrive in the next round.',
      parameters: {
        type: 'object',
        properties: { service: { type: 'string', enum: missing, description: 'Which service to turn on for this answer' } },
        required: ['service']
      }
    }
  };
}

module.exports = { pick, named, enable, leftOut, enableToolDefinition, CORE, KEYWORDS };
