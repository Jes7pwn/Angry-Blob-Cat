// buddy-moods.js
// ------------------------------------------------------------
// The buddy's moods: what it does when it's bored, how it reacts
// to you, and what it looks like while using each tool.
// It only switches a "mood-..." class on the buddy; buddy.css
// draws the faces and props (laptop, Zzz, headphones...).
//
//   which mood wins? (top = strongest)
//
//   1. focus mode ON ............ holds perfectly still (headband)
//   2. reaction (a few seconds) . grabbed >.<  angry 💢  dizzy @@
//                                 happy ✨  love 💕  startled !  purr ♪
//   3. working on a tool ........ reading 👓  detective 🔍  typing ⌨️
//                                 tinkering 🔧  vibing 🎧  painting 🖌️
//                                 noted 💡  plotting 😈
//   4. asleep ................... eyes closed, Zzz (after a few quiet minutes)
//   5. idle mood (random) ....... plotting, typing, tinkering, stare 🔴,
//                                 grooming 👅, look around 👀, yawn 🥱
//   6. nothing .................. normal bob and blink
//
// Waking up: hover over the buddy, click it, type, or send a message.
// ------------------------------------------------------------

(() => {
  // Which mood each tool shows while it runs.
  const TOOL_MOODS = [
    [/^(gmail_read|drive_read|obsidian_read|pc_read_file|web_fetch|obsidian_list_notes|obsidian_tasks|tasks_list|calendar_list_events|gmail_search|page_preview_read)$/, 'reading'],
    [/search/, 'detective'],
    [/^(code_(write|edit)|page_preview_(show|edit))/, 'typing'],
    [/^(code_make_folder|code_open_in_editor|pc_system_info|pc_open|pc_list_folder|pc_allowed_folders)$/, 'tinkering'],
    [/^music_/, 'vibing'],
    [/^(draw_image|animate_image)$/, 'painting'],
    [/^(image_look|screen_look|page_preview_look)$/, 'detective'],   // 👀 looking at a picture or your screen
    [/^code_run_/, 'typing'],
    [/^(math_calculate|currency_convert)$/, 'tinkering'],
    [/^flashcard_/, 'reading'],                       // 🐍 running Python
    [/^(github_|coach_|clipboard_|app_open|reminder_)/, 'tinkering'],
    [/^(media_key|volume_set)$/, 'vibing'],
    [/^(memory_save|soul_learn|memory_forget)$/, 'noted'],
    [/^(calendar_create_event|tasks_create|tasks_complete|obsidian_add_task|obsidian_complete_task|obsidian_create_note|obsidian_append|gmail_create_draft)$/, 'plotting']
  ];

  // Words in YOUR message that get a reaction (checked in order).
  const TERMS = [
    [/\b(thank(s| you)|thx|ty|good (cat|kitty|boy|girl|job|skunk)|love you|you'?re (the best|awesome|cute)|cutie)\b/i, 'love'],
    [/\b(bad (cat|kitty|skunk)|stupid|dumb|useless|shut up|hate you|idiot)\b/i, 'angry'],
    [/\b(pet|pat|scritch|scratch|head ?pat|boop)\b/i, 'purr'],
    [/\b(treat|fish|tuna|snack|food|cookie)\b/i, 'happy'],
    [/\b(good ?night|go to sleep|nap time|take a nap|sleep)\b/i, 'sleep'],
    [/\b(wake up|hello|hi|hey|good morning)\b/i, 'wake'],
    [/\b(boo|surprise)\b|!!!/i, 'startled'],
    [/\b(music|song|playlist|play some)\b/i, 'vibing']
  ];

  // Random idle moods: [name, chance weight, seconds min, seconds max]
  const IDLE_MOODS = [
    ['', 30, 10, 20],            // just bob and blink
    ['plotting', 10, 6, 10],
    ['stare', 12, 8, 14],
    ['lookaround', 12, 5, 8],
    ['grooming', 9, 4, 7],
    ['tinkering', 8, 6, 10],
    ['typing', 7, 6, 10],
    ['yawn', 5, 1.5, 1.5]
  ];

  const REACTION_SECONDS = { grabbed: 999, angry: 3, dizzy: 3, happy: 2.2, love: 3, startled: 1.6, purr: 3, waking: 1.5, vibing: 6 };

  function pickWeighted(list) {
    const total = list.reduce((n, m) => n + m[1], 0);
    let r = Math.random() * total;
    for (const m of list) { r -= m[1]; if (r <= 0) return m; }
    return list[0];
  }

  // container: the element that holds the buddy (has class "buddy")
  // options.onSleepChange(asleep): lets main.js stop roaming while asleep
  // options.onReaction(name): a reaction just started (purr, grabbed, angry, sleep, wake...)
  //                           -> voice.js plays your voice-lines\<name>\ clip, if you have one
  window.createMoods = function createMoods(container, options = {}) {
    let state = 'idle';          // idle | thinking | talking (from main.js)
    let toolMood = '';
    let reaction = '';
    let reactionTimer = null;
    let idleMood = '';
    let idleTimer = null;
    let asleep = false;
    let focus = false;
    let cfg = { sleepAfter: 3, idleMoods: true, reactions: true };
    let lastActive = Date.now();
    let stareTimer = null;
    let wantSleep = false;       // you said "good night": nap once the answer is done

    // Show exactly one mood class (the strongest one right now).
    function render() {
      let mood = '';
      if (focus) mood = 'focus';
      else if (reaction) mood = reaction;
      else if (state === 'thinking' && toolMood) mood = toolMood;
      else if (state === 'idle' && asleep) mood = 'sleep';
      else if (state === 'idle') mood = idleMood;
      for (const c of [...container.classList]) if (c.startsWith('mood-')) container.classList.remove(c);
      if (mood) container.classList.add(`mood-${mood}`);
      if (mood === 'stare') startStare(); else stopStare();
    }

    // ----- eyes follow the mouse (stare) -----
    async function stareStep() {
      const p = await window.assistant.cursorPoint().catch(() => null);
      const svg = container.querySelector('svg');
      if (!p || !svg) return;
      const r = svg.getBoundingClientRect();
      const cx = window.screenX + r.left + r.width / 2;
      const cy = window.screenY + r.top + r.height / 2;
      const dx = p.x - cx;
      const dy = p.y - cy;
      const len = Math.hypot(dx, dy) || 1;
      container.style.setProperty('--look-x', `${((dx / len) * Math.min(5, len / 20)).toFixed(1)}px`);
      container.style.setProperty('--look-y', `${((dy / len) * Math.min(4, len / 25)).toFixed(1)}px`);
    }
    function startStare() { if (!stareTimer) stareTimer = setInterval(stareStep, 120); }
    function stopStare() { clearInterval(stareTimer); stareTimer = null; }

    // ----- random idle moods -----
    function scheduleIdle(ms) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(nextIdle, ms);
    }
    function nextIdle() {
      // Fall asleep after a few quiet minutes (sooner late at night).
      const hour = new Date().getHours();
      const sleepMs = cfg.sleepAfter * 60000 * (hour >= 23 || hour < 6 ? 0.5 : 1);
      if (cfg.sleepAfter > 0 && state === 'idle' && !asleep && Date.now() - lastActive > sleepMs) {
        idleMood = 'yawn';
        render();
        setTimeout(() => { setAsleep(true); }, 1500);
        scheduleIdle(30000);
        return;
      }
      if (!cfg.idleMoods || asleep || state !== 'idle') { idleMood = ''; render(); scheduleIdle(15000); return; }
      const [name, , min, max] = pickWeighted(IDLE_MOODS);
      idleMood = name;
      render();
      scheduleIdle((min + Math.random() * (max - min)) * 1000);
    }

    function setAsleep(on) {
      if (asleep === on) return;
      asleep = on;
      if (on) idleMood = '';
      options.onSleepChange?.(on);
      if (on) options.onReaction?.('sleep');
      render();
    }

    // ----- public -----
    const api = {
      configure(next) {
        cfg = { ...cfg, ...next };
        focus = !!next.focus;
        if (focus) { setAsleep(false); clearTimeout(reactionTimer); reaction = ''; idleMood = ''; }
        render();
      },
      setState(next, tool = '') {
        state = next;
        toolMood = '';
        if (tool) for (const [re, mood] of TOOL_MOODS) if (re.test(tool)) { toolMood = mood; break; }
        if (next !== 'idle') { api.poke(); idleMood = ''; }
        if (next === 'idle' && wantSleep) { wantSleep = false; lastActive = 0; scheduleIdle(2500); }
        render();
      },
      // Something happened: show a reaction for a few seconds.
      react(name, seconds) {
        if (focus || !cfg.reactions) return;
        if (name === 'sleep') { wantSleep = true; if (state === 'idle') { wantSleep = false; lastActive = 0; nextIdle(); } return; }
        if (name === 'wake') { api.poke(); return; }
        if (reaction !== name) options.onReaction?.(name === 'waking' ? 'wake' : name);
        clearTimeout(reactionTimer);
        reaction = name;
        render();
        const s = seconds ?? REACTION_SECONDS[name] ?? 2.5;
        if (s < 900) reactionTimer = setTimeout(() => { reaction = ''; render(); }, s * 1000);
      },
      endReaction(name) {
        if (reaction !== name) return;
        clearTimeout(reactionTimer);
        reaction = '';
        render();
      },
      // You did something: wake up (with a yawn and stretch) and stay awake.
      poke() {
        lastActive = Date.now();
        if (asleep) {
          setAsleep(false);
          api.react('waking');
        }
        scheduleIdle(20000 + Math.random() * 15000);
      },
      // Check your message for words the buddy reacts to.
      hear(text) {
        api.poke();
        for (const [re, name] of TERMS) if (re.test(text)) return name;
        return '';
      },
      isAsleep: () => asleep
    };

    // Waking up by hovering over the buddy. Moving the mouse around a lot
    // over it (like petting) makes it purr.
    let petDistance = 0;
    let petTimer = null;
    let lastXY = null;
    container.addEventListener('mouseenter', () => api.poke());
    container.addEventListener('mousemove', (e) => {
      if (lastXY) petDistance += Math.hypot(e.clientX - lastXY[0], e.clientY - lastXY[1]);
      lastXY = [e.clientX, e.clientY];
      clearTimeout(petTimer);
      petTimer = setTimeout(() => { petDistance = 0; lastXY = null; }, 1500);
      if (petDistance > 500 && reaction !== 'purr' && reaction !== 'grabbed') { petDistance = 0; api.react('purr'); }
    });

    scheduleIdle(15000);
    return api;
  };
})();
