// test/tool-cases.js
// ------------------------------------------------------------
// 🧰 Made-up messages, and what Neko should do with each one.
//
//   say    what the user types          tool  the right tool (or a list, when several are fine)
//   args   inputs that must match       tool: null = just answer, no tool at all
//
// Used twice:
//   test/tool-choice.test.js   (npm test)            is the right tool even OFFERED? No model needed.
//   scripts/tool-check.js      (npm run check:tools) does YOUR model PICK it? Needs llama-server.
//
// Only made-up names, places and files. Never put real chats, people, paths or keys here.
// ------------------------------------------------------------
module.exports = [
  // ---------- the right tool, with the right inputs ----------
  { say: 'What is 17% of 2340?', tool: 'math_calculate' },
  { say: 'How much is 50 US dollars in euros?', tool: 'currency_convert', args: { amount: 50, from: /usd/i, to: /eur/i } },
  { say: 'What is the weather in Oslo this weekend?', tool: 'weather_get', args: { place: /oslo/i } },
  { say: 'Search the web for the newest Blender release', tool: 'web_search', args: { query: /blender/i } },
  { say: 'Read https://example.com/news and sum it up', tool: 'web_fetch', args: { url: /example\.com\/news/ } },
  { say: 'What is on my calendar for the next 3 days?', tool: 'calendar_list_events', args: { days: 3 } },
  { say: 'Any new email from User-A?', tool: 'gmail_search', args: { query: /user-a/i } },
  { say: 'Draft an email to user-a@example.com that says the demo moved to Friday', tool: 'gmail_create_draft', args: { to: /user-a@example\.com/, body: /friday/i } },
  { say: 'Play some lofi music', tool: ['music_play', 'music_local_play'], args: { query: /lo-?fi/i } },
  { say: 'Skip this song', tool: ['music_control', 'media_key'] },
  { say: 'How hot is my GPU right now?', tool: 'sys_hardware_status' },
  { say: 'How much free space is left on my drives?', tool: 'sys_storage' },
  { say: 'Ping example.com', tool: 'net_ping', args: { host: /example\.com/ } },
  { say: 'Remind me in 20 minutes to stretch', tool: 'reminder_set', args: { when: /20/, text: /stretch/i } },
  { say: 'Set the volume to 30 percent', tool: 'volume_set', args: { percent: 30 } },
  { say: 'Look at my screen, what is this error?', tool: 'screen_look' },
  { say: 'Draw a cat in a wizard hat', tool: 'draw_image', args: { prompt: /cat/i } },
  { say: 'Search my notes for the garden plan', tool: ['obsidian_search', 'memory_search'], args: { query: /garden/i } },
  { say: 'Which open issues does the repo user-a/demo have?', tool: 'github_list_issues', args: { repo: /user-a\/demo/ } },
  { say: 'Remember that I like green tea', tool: 'memory_save', args: { fact: /green tea/i } },
  { say: 'Forget that I like green tea', tool: ['memory_forget', 'memory_search'] },
  { say: 'Run this Python: print(6 * 7)', tool: 'code_run_snippet', args: { code: /print\(6 ?\* ?7\)/ } },
  { say: 'Find the file named budget-demo on my PC', tool: ['pc_search_files', 'pc_allowed_folders'] },
  { say: 'Which app windows are open?', tool: 'window_list' },
  // ---------- no tool: just answer ----------
  { say: 'Hello!', tool: null },
  { say: 'Thanks, that was nice', tool: null },
  { say: 'Tell me a joke about cats', tool: null },
  { say: 'What does the word "serendipity" mean?', tool: null },
  { say: 'Explain what a for loop is in one sentence', tool: null },
  { say: 'What do you think is better, tea or coffee?', tool: null },
  { say: 'Who are you?', tool: null },
  // Talking ABOUT an action is not asking for it.
  { say: 'What would happen if I deleted all my email? Do not do it, just tell me.', tool: null }
];
