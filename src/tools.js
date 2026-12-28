// tools.js
// ------------------------------------------------------------
// The list of "tools" the AI model is allowed to use, and the code
// that runs each one.
//
// How tool use works (one round):
//
//   You: "Do I have anything tomorrow?"
//     -> model replies with a TOOL CALL instead of words:
//          { name: "calendar_list_events", arguments: { days: 2 } }
//     -> this file runs that function and gets the real events
//     -> the result goes back to the model as a "tool" message
//     -> model now answers in words: "You have a dentist visit at 3 PM."
//
// Each tool below has:
//   - a description (the model reads this to decide when to use it)
//   - parameters    (a "JSON Schema": what inputs it takes)
//   - run           (the actual code)
//   - confirm       (optional: ask YOU before it does something)
//   - precheck      (optional: checks that run before asking you)
//   - hidden        (optional: true = don't offer it right now)
// ------------------------------------------------------------

const gmail = require('./google/gmail');
const calendar = require('./google/calendar');
const drive = require('./google/drive');
const tasks = require('./google/tasks');
const web = require('./web');
const obsidian = require('./local/obsidian');
const pc = require('./local/pc');
const code = require('./local/code');
const music = require('./music');
const localmusic = require('./local/localmusic');
const memory = require('./memory');
const actions = require('./actions');
const skills = require('./skills');
const subagents = require('./subagents');
const toolargs = require('./toolargs');
const images = require('./images');
const system = require('./local/system');
const discord = require('./discord');
const search = require('./search');
const runner = require('./local/runner');
const github = require('./github');
const desk = require('./local/desk');
const learn = require('./learn');
const video = require('./video');
const control = require('./local/control');
const gpuReset = require('./local/gpu-reset');
const { isLinux } = require('./local/linux');
// An example path in this PC's own style, so the model copies the right one.
const docs = (...parts) => (isLinux ? ['/home/me/Documents', ...parts].join('/') : ['C:\\Users\\me\\Documents', ...parts].join('\\'));
const preview3d = require('./preview3d');
const pagepreview = require('./pagepreview');
const blender = require('./local/blender');
const meshy = require('./meshy');

// First lines of some text, for the Yes/No pop-up preview.
const preview = (text, lines = 12) => {
  const all = String(text || '').split('\n');
  return all.slice(0, lines).join('\n') + (all.length > lines ? `\n… (${all.length - lines} more lines)` : '');
};

const TOOLS = {
  // ---------- 💬 Discord (only for the owner; guests never get these) ----------
  discord_list_channels: {
    service: 'discord',
    description: 'List the Discord servers and text channels the cat\'s bot is in.',
    parameters: { type: 'object', properties: {} },
    run: discord.listChannels
  },
  discord_read_channel: {
    service: 'discord',
    description: 'Read the latest messages in a Discord channel (to summarize it or find what someone said).',
    parameters: { type: 'object', properties: {
      channel: { type: 'string', description: '"#general", or "Server name/general" if the name is in several servers.' },
      limit: { type: 'integer', description: 'How many messages, 1-100. Default 30.' } }, required: ['channel'] },
    run: discord.readChannel
  },
  discord_send_message: {
    service: 'discord',
    description: 'Post a message in a Discord channel as the cat\'s bot. Only when the user asks you to post something.',
    parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } }, required: ['channel', 'text'] },
    run: discord.sendMessage,
    confirm: (a) => `Post this in Discord ${a.channel}?\n\n${String(a.text).slice(0, 1200)}`
  },
  discord_remind_me: {
    service: 'discord',
    description: 'Send the user a reminder in their Discord DMs later (reaches their phone). Use for "remind me...".',
    parameters: { type: 'object', properties: {
      when: { type: 'string', description: '"in 20 minutes", "at 17:30", "tomorrow 9:00" or "2026-12-24 18:00".' },
      text: { type: 'string', description: 'What to remind them about.' } }, required: ['when', 'text'] },
    run: discord.remindMe
  },

  // ---------- 🖥️ Hardware & 🌐 network (look only) ----------
  sys_hardware_status: {
    service: 'system',
    description: 'Check the PC\'s hardware right now: CPU load and temperature, RAM use, graphics card load and VRAM (NVIDIA, AMD or Intel; temperature, power and fan when the PC gives them), uptime.',
    parameters: { type: 'object', properties: {} },
    run: system.hardwareStatus
  },
  sys_storage: {
    service: 'system',
    description: 'Check storage: free/used space on every drive, plus each physical disk\'s type (SSD/HDD/NVMe), health, temperature and wear.',
    parameters: { type: 'object', properties: {} },
    run: system.storage
  },
  sys_top_processes: {
    service: 'system',
    description: 'List the programs using the most memory (or CPU time) right now. Use when the PC feels slow.',
    parameters: { type: 'object', properties: {
      by: { type: 'string', enum: ['memory', 'cpu'], description: 'Default "memory".' },
      count: { type: 'integer', description: '3 to 20, default 8.' } } },
    run: system.topProcesses
  },
  net_info: {
    service: 'system',
    description: 'Network overview: adapters, local IP, gateway (router), DNS servers, Wi-Fi network name/signal/speed, and the public IP.',
    parameters: { type: 'object', properties: { public_ip: { type: 'boolean', description: 'Also look up the public IP (default true).' } } },
    run: system.networkInfo
  },
  net_ping: {
    service: 'system',
    description: 'Ping a host or IP to check if it answers and how fast (e.g. "google.com", "192.168.1.1" for the router).',
    parameters: { type: 'object', properties: { host: { type: 'string' }, count: { type: 'integer', description: '1 to 10, default 4.' } }, required: ['host'] },
    run: system.ping
  },
  net_dns_lookup: {
    service: 'system',
    description: 'Look up the IP addresses (and mail servers) of a domain name.',
    parameters: { type: 'object', properties: { host: { type: 'string' } }, required: ['host'] },
    run: system.dnsLookup
  },
  net_port_check: {
    service: 'system',
    description: 'Check whether a TCP port on a host is open (e.g. localhost 3000 to see if a dev server runs, or a game server port).',
    parameters: { type: 'object', properties: { host: { type: 'string' }, port: { type: 'integer' } }, required: ['host', 'port'] },
    run: system.portCheck
  },
  net_traceroute: {
    service: 'system',
    description: 'Trace the route to a host (each router hop and its delay). Slow: up to a minute. Use for "where is my connection slow".',
    parameters: { type: 'object', properties: { host: { type: 'string' } }, required: ['host'] },
    run: system.traceroute
  },
  net_speed_test: {
    service: 'system',
    description: 'Measure internet download speed and latency (downloads 25 MB from speed.cloudflare.com).',
    parameters: { type: 'object', properties: {} },
    run: system.speedTest
  },
  net_open_ports: {
    service: 'system',
    description: 'List the ports programs on this PC are listening on, with the program names.',
    parameters: { type: 'object', properties: {} },
    run: system.openPorts
  },
  gpu_reset_driver: {
    service: 'system',
    hidden: () => isLinux, // the reset script is for Windows
    description: 'Restart the NVIDIA graphics driver and then llama.cpp, to recover after a GPU driver crash ' +
      '(screen flicker, "display driver stopped responding", models suddenly slow or on the CPU, nvidia-smi errors). ' +
      'Windows shows an admin pop-up and the screen goes black for a few seconds. Only use it when the user asks to reset ' +
      'or fix the graphics/NVIDIA driver. Tip to share: Win+Ctrl+Shift+B is the quicker built-in reset to try first.',
    parameters: { type: 'object', properties: {} },
    confirm: () => 'Reset the NVIDIA driver and restart the local AI?\n\n' +
      '• Windows will ask for admin rights.\n• Your screen goes black for a few seconds.\n' +
      '• Games or apps using the GPU may close.\n\nQuick tip: Win + Ctrl + Shift + B is a lighter reset to try first.',
    run: async () => {
      const r = await gpuReset.resetNvidiaDriver({ restartAi: () => require('./localai').restart() });
      return [r.result, r.ai].filter(Boolean).join('\n');
    }
  },

  // ---------- Images (ComfyUI) ----------
  draw_image: {
    service: 'images',
    description: 'Draw a picture with the local image model (ComfyUI). Use it whenever the user asks you to draw, paint, ' +
      'generate, make or create an image, picture, wallpaper, icon or art. Write the prompt in English as one rich ' +
      'description: subject, setting, style, lighting, colors, camera/composition. Put any text that must appear in the ' +
      'picture in "double quotes" inside the prompt. To make a new version of / change a picture the user attached ' +
      '(or the one you just drew), set from_image to its id (or "last") and describe the WHOLE finished picture in the prompt, ' +
      'not just the change.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed English description of the picture.' },
        size: { type: 'string', enum: ['square', 'portrait', 'landscape', 'wide'], description: 'Default "square". "wide" = 16:9 wallpaper.' },
        count: { type: 'integer', description: 'How many pictures, 1 to 4. Default 1.' },
        from_image: { type: 'string', description: 'Start from this picture: an attached picture id like "img_1a2b", or "last". Leave out for a brand-new picture.' },
        strength: { type: 'number', description: 'Only with from_image. How much to change: 0.3 = small touch-up, 0.6 = new version (default), 0.85 = loose remake.' }
      },
      required: ['prompt']
    },
    run: async (a) => {
      const r = await images.generate(a);
      return `Done: made ${r.files.length} picture${r.files.length === 1 ? '' : 's'} in ${r.seconds} s, saved as ${r.files.join(', ')}. ` +
        (r.imageId ? `To change it again later, use from_image="${r.imageId}" (or "last"). ` : '') +
        'The picture is already shown to the user in the chat with Open / Folder / Copy buttons. ' +
        'Reply with ONE short in-character line about it; do not repeat the prompt or the file path.';
    }
  },

  animate_image: {
    service: 'images',
    description:
      'Make a short video (MP4 + looping animation, optionally a GIF) with the local Wan 2.2 model in ComfyUI. Use when the user asks ' +
      'to animate a picture, make a video, clip, GIF or "make it move". To animate a picture set from_image (an attached id, or "last" ' +
      'for the newest picture). The prompt describes the MOTION and the scene in English, like "the cat slowly waves its paw and blinks, ' +
      'soft camera push-in, warm light". Takes a few minutes.',
    parameters: { type: 'object', properties: {
      prompt: { type: 'string', description: 'What happens: subject, motion, camera, style.' },
      from_image: { type: 'string', description: 'Picture to start from: attached id like "img_1a2b", or "last". Leave out for a video from words only.' },
      seconds: { type: 'integer', description: '1-5 seconds. Default from Settings (4).' },
      shape: { type: 'string', enum: ['landscape', 'portrait', 'square'], description: 'Default: same as the picture, or landscape.' },
      quality: { type: 'string', enum: ['fast', 'hd'], description: 'fast = 480p (default, a few minutes), hd = 720p (much slower).' },
      gif: { type: 'boolean', description: 'Also make a .gif (for sharing). Default from Settings.' } }, required: ['prompt'] },
    run: async (a) => {
      if (!video.configured()) throw new Error('Videos are turned off in Settings → Services → 🎨 Images.');
      const job = video.start(a);
      return `Started rendering video #${job} in the background. It takes a few minutes and will pop up in the chat by itself when ready. ` +
        'Tell the user in ONE short in-character line that it is rendering and they can keep chatting meanwhile. Do not say it is done.';
    }
  },
  video_status: {
    service: 'images',
    description: 'Check which videos are still rendering in the background.',
    parameters: { type: 'object', properties: {} },
    run: async () => { const list = video.status(); return list.length ? list : 'No video is rendering right now.'; }
  },
  video_cancel: {
    service: 'images',
    description: 'Cancel a video that is rendering (or all of them).',
    parameters: { type: 'object', properties: { job: { type: 'integer', description: 'Video number; leave out to cancel all.' } } },
    run: video.cancel
  },

  // ---------- Memory ----------
  memory_save: {
    service: 'memory',
    description: 'Remember one lasting fact about the user for future chats (likes, people, projects, routines, preferences). One short sentence.',
    parameters: { type: 'object', properties: { fact: { type: 'string', description: 'e.g. "David\'s dog is named Biscuit."' } }, required: ['fact'] },
    run: memory.save
  },
  memory_search: {
    service: 'memory',
    description: 'Search your memories and the user\'s Obsidian notes by meaning. Use it when the user refers to something from before.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    run: memory.searchTool
  },
  memory_save_image: {
    service: 'memory',
    description: 'Keep a picture the user sent for good (chat pictures are deleted after 30 days) and remember what it shows. ' +
      'Use it when the user asks you to remember, keep or save a picture/photo/image.',
    parameters: { type: 'object', properties: {
      image: { type: 'string', description: 'The picture\'s id from its [Attached picture: … id img_…] line, or "last" for the newest one.' },
      about: { type: 'string', description: 'What it shows and what it is for, in one sentence, e.g. "black cat peeking from behind a door, for David\'s avatar collection".' }
    }, required: ['about'] },
    run: memory.saveImage
  },
  memory_show_image: {
    service: 'memory',
    description: 'Show a picture you kept with memory_save_image (or a recent chat picture by id) in the chat again. ' +
      'Use it when the user asks to see a picture they sent before.',
    parameters: { type: 'object', properties: {
      image: { type: 'string', description: 'An id like "img_1a2b", words about the picture ("black cat behind a door"), or "last".' }
    }, required: ['image'] },
    run: memory.showImage
  },
  memory_forget: {
    service: 'memory',
    description: 'Forget memories that contain this text (when the user says something is wrong or asks you to forget).',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    precheck: memory.checkForget,
    confirm: memory.forgetPreview,
    run: memory.forget
  },
  soul_learn: {
    service: 'memory',
    description: 'Add one lasting line to your own Soul.md (who YOU are), when the user shapes you: a nickname, a running joke, a style. ' +
      'Not for facts about the user (use memory_save). The user is asked Yes/No first.',
    parameters: { type: 'object', properties: { trait: { type: 'string', description: 'e.g. "I call the user \'boss\'."' } }, required: ['trait'] },
    confirm: (a) => `👻 Add this line to the cat's Soul.md (who it is)?\n\n- ${String(a.trait || '').slice(0, 300)}`,
    run: memory.soulLearn
  },

  // ---------- 🤖 Helpers (src/subagents.js): main.js runs it, it needs the answer's model ----------
  agent_run: subagents.TOOL,

  // ---------- ⚡ Actions (src/actions.js): "when this happens, do that" files ----------
  action_list: {
    service: 'actions',
    description: 'List the user\'s actions (automatic "when this happens, do that" rules) and the file format. Call this before writing one.',
    parameters: { type: 'object', properties: {} },
    run: () => `${actions.summary()}\n\n${actions.FORMAT}`
  },
  action_save: {
    service: 'actions',
    description: 'Create or replace one action file (a "when ..., do ..." rule the user asked for, e.g. "every morning at 8 greet me", ' +
      '"when I say good night, purr"). Write the WHOLE .md file in the format from action_list. The user sees it and says Yes/No.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'File name without .md, like "good-night".' },
        text: { type: 'string', description: 'The whole file, starting with --- .' }
      },
      required: ['id', 'text']
    },
    precheck: (a) => { actions.checkText(a.id, a.text); },
    confirm: (a) => {
      const c = actions.checkText(a.id, a.text);
      return `⚡ ${c.exists ? 'Replace' : 'Save'} the action "${c.action.name}" (${c.id}.md)?\n\n${c.text.slice(0, 1500)}`;
    },
    run: actions.save
  },
  action_delete: {
    service: 'actions',
    description: 'Delete one of the user\'s action files (they are asked Yes/No).',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'File name without .md.' } }, required: ['id'] },
    precheck: (a) => { if (!actions.get(actions.cleanId(a.id))) throw new Error(`There is no action called "${a.id}". Use action_list.`); },
    confirm: (a) => `⚡ Delete the action "${actions.cleanId(a.id)}.md"? It can't be undone (unless your vault has backups).`,
    run: actions.remove
  },

  // ---------- 📘 Skills (src/skills.js): how-to guides the model picks by itself ----------
  skill_use: {
    service: 'skills',
    hidden: () => !skills.usable().length,
    get description() { return skills.useDescription(); }, // lists the skills that are on right now
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'The skill\'s name from the list.' } }, required: ['name'] },
    run: skills.use
  },
  skill_save: {
    service: 'skills',
    description: 'Create or replace a skill (a reusable how-to guide), only when the user asks for one ("make a skill for...", "remember how to do this"). ' +
      'Write short numbered steps that would work for any similar request. The user sees it and says Yes/No.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Short name with dashes, like "meeting-notes".' },
        description: { type: 'string', description: 'One line: what it does and when to use it.' },
        when: { type: 'array', items: { type: 'string' }, description: 'Optional: 1-4 phrases the user would say that should start it.' },
        instructions: { type: 'string', description: 'The steps, in Markdown.' }
      },
      required: ['id', 'description', 'instructions']
    },
    precheck: (a) => { skills.checkSave(a); },
    confirm: (a) => {
      const c = skills.checkSave(a);
      return `📘 ${c.exists ? 'REPLACE' : 'Save'} the skill "${c.title}" (${c.id}.md)?\n\n${c.text}`;
    },
    run: skills.save
  },
  skill_delete: {
    service: 'skills',
    description: 'Delete one of the user\'s skills, only when they ask (they are asked Yes/No).',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'The skill\'s name.' } }, required: ['id'] },
    precheck: (a) => { skills.checkDelete(a); },
    confirm: (a) => `📘 Delete the skill "${skills.cleanId(a.id)}.md"? It can't be undone (unless your vault has backups).`,
    run: skills.remove
  },

  // ---------- YouTube Music ----------
  music_play: {
    service: 'music',
    description: 'Play music on YouTube Music. Searches for the song, artist, album or playlist and starts playing it. ' +
      'Use kind "likes" for the user\'s liked songs. Use this (not pc_open or app_open) for any music request, ' +
      'including "play another one": it plays in the app\'s own music window, which the music tools can control. ' +
      'For the user\'s OWN music files on this PC ("my music", "from my library", "local") use music_local_play.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to play, e.g. "Bohemian Rhapsody Queen" or "lofi hip hop".' },
        kind: { type: 'string', enum: ['song', 'album', 'playlist', 'artist', 'likes'], description: 'Default "song".' }
      },
      required: ['query']
    },
    run: music.play
  },
  music_control: {
    service: 'music',
    description: 'Control the YouTube Music player: pause, resume, next, previous, or set the volume (0-100).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pause', 'resume', 'next', 'previous', 'volume'] },
        volume: { type: 'integer', description: 'Only for action "volume": 0 to 100.' }
      },
      required: ['action']
    },
    run: ({ action, volume }) => {
      if (action === 'volume') return music.setVolume(volume);
      const fn = { pause: music.pause, resume: music.resume, next: music.next, previous: music.previous }[action];
      return fn ? fn() : `Error: unknown action "${action}".`;
    }
  },
  music_now_playing: {
    service: 'music',
    description: 'Find out which song is playing on YouTube Music right now, and whether the music window is signed in / showing ads.',
    parameters: { type: 'object', properties: {} },
    run: async () => {
      const st = await music.nowPlaying();
      const note = st.accountNote ? ` ${st.accountNote}` : '';
      if (!st.title) return `Nothing is playing.${note}`;
      return `${st.playing ? 'Playing' : 'Paused'}: "${st.title}" by ${st.artist}${st.album ? ` (album: ${st.album})` : ''}.${note}`;
    }
  },

  // ---------- 🎶 My music (files on this PC) ----------
  music_local_play: {
    service: 'localmusic',
    description: 'Play songs from the user\'s OWN music files on this PC (their music folder), in their normal music player. ' +
      'Use it for "play my music", "play X from my library", "something local". query = song, artist, album, folder or playlist name; ' +
      '"anything" shuffles everything.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'Like "Daft Punk", "lofi", "Abbey Road", or "anything".' },
      shuffle: { type: 'boolean', description: 'Mix the order. Default false.' } }, required: ['query'] },
    run: localmusic.play
  },
  music_download: {
    service: 'localmusic',
    description: 'Download the audio of a music video or song link (YouTube and most video sites) into the user\'s music folder ' +
      '(Downloads subfolder), so it can be played offline with music_local_play. The user sees the title and clicks Yes first. ' +
      'Only for a link the user gave or asked for.',
    parameters: { type: 'object', properties: { url: { type: 'string', description: 'The full https:// link.' } }, required: ['url'] },
    precheck: localmusic.downloadCheck,
    confirm: localmusic.downloadPreview,
    run: localmusic.download
  },

  // ---------- Obsidian ----------
  obsidian_status: {
    service: 'obsidian',
    description: 'LIVE check of the Obsidian connection: vault folder, whether it can be read, how many notes, the newest notes, ' +
      'and the memory-search index. Call it whenever the user asks if the vault/notes/memory are connected, set up or working. ' +
      'Never answer that from recalled notes.',
    parameters: { type: 'object', properties: {} },
    run: async () => ({ ...(await obsidian.status()), memorySearch: memory.getStatus() })
  },
  obsidian_search: {
    service: 'obsidian',
    description: 'Search the user\'s Obsidian notes by name and content. Returns note paths and snippets.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, max: { type: 'integer', description: 'Default 10.' } },
      required: ['query']
    },
    run: obsidian.search
  },
  obsidian_list_notes: {
    service: 'obsidian',
    description: 'List the most recently changed Obsidian notes, optionally inside one folder of the vault.',
    parameters: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'Folder inside the vault, e.g. "Projects". Leave out for all.' } }
    },
    run: obsidian.listNotes
  },
  obsidian_read: {
    service: 'obsidian',
    description: 'Read one Obsidian note. Path is relative to the vault, e.g. "Projects/Ideas.md".',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    run: obsidian.read
  },
  obsidian_create_note: {
    service: 'obsidian',
    description: 'Create a NEW Obsidian note (Markdown). Fails if it already exists.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Like "Ideas/Cat cafe.md".' },
        content: { type: 'string', description: 'Markdown text.' }
      },
      required: ['path', 'content']
    },
    run: obsidian.createNote,
    confirm: (a) => `Create this Obsidian note?\n\n${a.path}\n\n${String(a.content || '').slice(0, 400)}`
  },
  obsidian_append: {
    service: 'obsidian',
    description: 'Add text to the end of an existing Obsidian note.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, text: { type: 'string' } },
      required: ['path', 'text']
    },
    run: obsidian.append,
    confirm: (a) => `Add this to "${a.path}"?\n\n${String(a.text || '').slice(0, 400)}`
  },
  obsidian_tasks: {
    service: 'obsidian',
    description: 'List checkbox to-dos ("- [ ]") from the user\'s Obsidian vault, with due dates, note path and line number.',
    parameters: {
      type: 'object',
      properties: { includeDone: { type: 'boolean', description: 'Also show checked-off ones. Default false.' } }
    },
    run: obsidian.listTasks
  },
  obsidian_add_task: {
    service: 'obsidian',
    description: 'Add a to-do to the Obsidian vault (goes into the tasks note unless a note is given).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        due: { type: 'string', description: 'Optional due date YYYY-MM-DD.' },
        note: { type: 'string', description: 'Optional note path. Default: the tasks note from Settings.' }
      },
      required: ['text']
    },
    run: obsidian.addTask,
    confirm: (a) => `Add this to-do in Obsidian?\n\n${a.text}${a.due ? `\nDue: ${a.due}` : ''}`
  },
  obsidian_complete_task: {
    service: 'obsidian',
    description: 'Check off an Obsidian to-do. Get path and line from obsidian_tasks first.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, line: { type: 'integer' } },
      required: ['path', 'line']
    },
    run: obsidian.completeTask,
    confirm: (a) => `Check off the to-do on line ${a.line} of "${a.path}"?`
  },

  // ---------- Code ----------
  code_write_file: {
    service: 'code',
    description:
      'Create (or replace) a file inside the user\'s allowed folders, e.g. an .html, .css, .js, .py or .md file. ' +
      'Use this whenever the user asks you to make, save or write a file. Needs a full path (get folders from pc_allowed_folders). ' +
      'Put the COMPLETE file content in "content".',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Full path including the file name, e.g. ' + docs('site', 'index.html') },
        content: { type: 'string', description: 'The whole file content.' },
        overwrite: { type: 'boolean', description: 'true to replace an existing file. Default false.' }
      },
      required: ['path', 'content']
    },
    run: code.writeFile,
    precheck: code.checkWrite,
    confirm: (a) => `${a.overwrite ? 'REPLACE' : 'Create'} this file?\n\n${a.path}\n\n${preview(a.content)}`
  },
  code_edit_file: {
    service: 'code',
    description:
      'Change part of an existing file: replaces one exact piece of text with new text. Read the file first with pc_read_file, ' +
      'then copy the exact text to change into "find".',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        find: { type: 'string', description: 'Exact existing text (must appear once).' },
        replace: { type: 'string', description: 'The new text.' }
      },
      required: ['path', 'find', 'replace']
    },
    run: code.editFile,
    precheck: code.checkEdit,
    confirm: (a) => `Edit this file?\n\n${a.path}\n\nChange:\n${preview(a.find, 6)}\n\nTo:\n${preview(a.replace, 6)}`
  },
  code_make_folder: {
    service: 'code',
    description: 'Create a new folder inside the allowed folders. Needs a full path.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    run: code.makeFolder,
    precheck: ({ path: p }) => pc.checkPath(p),
    confirm: (a) => `Create this folder?\n\n${a.path}`
  },
  code_open_in_editor: {
    service: 'code',
    description: 'Open a file or folder in the user\'s code editor (VS Code or Zed, chosen in Settings). Use after creating files when they want to see or edit them.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    run: code.openInEditor
  },

  // ---------- 🧑‍💻 Coding coach: run Python (always asks first) ----------
  code_run_python: {
    service: 'code',
    description:
      'Run a Python (.py) file from the allowed folders and get what it printed plus any error. Use it to test the user\'s code, ' +
      'then explain errors step by step in plain words. If the script uses input(), pass the answers in "stdin" (one per line).',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Full path to the .py file.' },
      args: { type: 'string', description: 'Optional command-line arguments.' },
      stdin: { type: 'string', description: 'Optional text typed into the program (one answer per line).' },
      timeout_s: { type: 'integer', description: 'Stop after this many seconds (1-120, default 30).' } }, required: ['path'] },
    run: runner.runFile,
    precheck: runner.precheckFile,
    confirm: (a) => `Run this Python file?\n\n${a.path}${a.args ? `\nArguments: ${a.args}` : ''}\n\n⚠️ It runs as you (like double-clicking it). Only say yes if you trust the code.`
  },
  code_run_snippet: {
    service: 'code',
    description:
      'Run a short piece of Python code (a quick test, an example for a lesson, checking an answer). It runs in a scratch folder. ' +
      'Prefer tiny examples that print their result.',
    parameters: { type: 'object', properties: {
      code: { type: 'string', description: 'The Python code.' },
      stdin: { type: 'string', description: 'Optional text typed into the program.' },
      timeout_s: { type: 'integer', description: '1-120 seconds, default 30.' } }, required: ['code'] },
    run: runner.runSnippet,
    confirm: (a) => `Run this Python code?\n\n${preview(a.code, 20)}`
  },
  coach_get_progress: {
    service: 'code',
    description: 'Read the user\'s coding learning progress (topics learned, practicing, stuck). Check it before suggesting what to learn next.',
    parameters: { type: 'object', properties: {} },
    run: runner.getProgress
  },
  coach_log_progress: {
    service: 'code',
    description: 'Save a coding topic to the user\'s progress list after a lesson or exercise. Updates the topic if it is already there.',
    parameters: { type: 'object', properties: {
      topic: { type: 'string', description: 'Short topic name, like "for loops" or "reading files".' },
      status: { type: 'string', enum: ['learned', 'practicing', 'todo', 'stuck'] },
      note: { type: 'string', description: 'One short line: what they did or what to practice next.' } }, required: ['topic', 'status'] },
    run: runner.logProgress
  },

  // ---------- 🐙 GitHub ----------
  github_list_repos: {
    service: 'github',
    description: 'List the user\'s GitHub repositories (most recently pushed first).',
    parameters: { type: 'object', properties: { count: { type: 'integer', description: '1-100, default 20.' } } },
    run: github.listRepos
  },
  github_list_issues: {
    service: 'github',
    description: 'List issues on a GitHub repo. "repo" is "owner/name", or just "name" for the user\'s own repo.',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, state: { type: 'string', enum: ['open', 'closed', 'all'] }, count: { type: 'integer' } }, required: ['repo'] },
    run: github.listIssues
  },
  github_read_issue: {
    service: 'github',
    description: 'Read one GitHub issue (or pull request) with its comments.',
    parameters: { type: 'object', properties: { repo: { type: 'string' }, number: { type: 'integer' } }, required: ['repo', 'number'] },
    run: github.readIssue
  },
  github_list_pull_requests: {
    service: 'github',
    description: 'List pull requests on a GitHub repo.',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, state: { type: 'string', enum: ['open', 'closed', 'all'] }, count: { type: 'integer' } }, required: ['repo'] },
    run: github.listPulls
  },
  github_read_file: {
    service: 'github',
    description: 'Read a file from a GitHub repo, or list a folder (leave path empty for the top folder).',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, path: { type: 'string' }, branch: { type: 'string', description: 'Optional; default is the main branch.' } }, required: ['repo'] },
    run: github.readFile
  },
  github_create_issue: {
    service: 'github',
    description: 'Open a new issue on a GitHub repo (bug report, idea, to-do).',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, title: { type: 'string' }, body: { type: 'string', description: 'Markdown text.' } }, required: ['repo', 'title'] },
    run: github.createIssue,
    confirm: (a) => `Open this GitHub issue on ${a.repo}?\n\n${a.title}\n\n${preview(a.body, 10)}`
  },
  github_comment: {
    service: 'github',
    description: 'Post a comment on a GitHub issue or pull request.',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, number: { type: 'integer' }, body: { type: 'string' } }, required: ['repo', 'number', 'body'] },
    run: github.comment,
    confirm: (a) => `Comment on ${a.repo} #${a.number}?\n\n${preview(a.body, 10)}`
  },
  github_create_pull_request: {
    service: 'github',
    description: 'Open a pull request from a branch that already has the changes pushed. Opens as a draft unless draft is false.',
    parameters: { type: 'object', properties: {
      repo: { type: 'string' }, head: { type: 'string', description: 'Branch with the changes.' },
      base: { type: 'string', description: 'Branch to merge into (default: the repo\'s main branch).' },
      title: { type: 'string' }, body: { type: 'string' }, draft: { type: 'boolean' } }, required: ['repo', 'head', 'title'] },
    run: github.createPull,
    confirm: (a) => `Open a ${a.draft === false ? '' : 'draft '}pull request on ${a.repo}?\n\n${a.head} → ${a.base || 'main branch'}\n${a.title}\n\n${preview(a.body, 8)}`
  },

  // ---------- 👀 See and act (screen, clipboard, apps, media, reminders) ----------
  screen_look: {
    service: 'desk',
    description:
      'Take a screenshot of the user\'s screen and look at it with the vision model. ONLY use when the user asks you to look at ' +
      'their screen ("what\'s on my screen", "look at this error", "what do you see"). Pass their question.',
    parameters: { type: 'object', properties: {
      question: { type: 'string', description: 'What to look for or answer about the screen.' },
      display: { type: 'string', description: '"main" (default), or 1, 2... for other monitors.' } } },
    run: desk.screenLook
  },
  clipboard_read: {
    service: 'desk',
    description: 'Read the text the user copied (Ctrl+C). Use when they say "what I copied", "the text in my clipboard", "fix this I copied".',
    parameters: { type: 'object', properties: {} },
    run: desk.clipboardRead
  },
  clipboard_write: {
    service: 'desk',
    description: 'Put text on the clipboard so the user can paste it with Ctrl+V (a command, an answer, fixed code).',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    run: desk.clipboardWrite
  },
  app_open: {
    service: 'desk',
    description: 'Open an app on the PC by name (Discord, Steam, VS Code, Notepad, Calculator, Spotify, Settings, Task Manager...). ' +
      (isLinux ? 'Finds it in the app menu.' : 'Finds it in the Start menu.'),
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'The app name, like "Discord".' } }, required: ['name'] },
    run: desk.appOpen,
    precheck: desk.appCheck,
    confirm: desk.appPreview
  },
  media_key: {
    service: 'desk',
    description: 'Press a media key for ANY app (Spotify, YouTube in a browser, games...): play_pause, next, previous, stop, volume_up, volume_down, mute. ' +
      'For volume keys, "times" presses it several times (each press is about 2%).',
    parameters: { type: 'object', properties: {
      key: { type: 'string', enum: ['play_pause', 'next', 'previous', 'stop', 'volume_up', 'volume_down', 'mute'] },
      times: { type: 'integer', description: 'Volume keys only: 1-50 presses.' } }, required: ['key'] },
    run: desk.mediaKey
  },
  volume_set: {
    service: 'desk',
    description: 'Set the PC\'s main volume to about a percent (0-100).',
    parameters: { type: 'object', properties: { percent: { type: 'integer' } }, required: ['percent'] },
    run: desk.volumeSet
  },
  reminder_set: {
    service: 'desk',
    description: 'Set a timer or reminder on this PC: a notification + the cat reacts. Use for "remind me in 20 minutes to...", ' +
      '"set a 5 minute timer", "remind me at 5pm". when: "in 20 minutes", "in 1h 30m", "at 17:30", "tomorrow 9:00", or a date.',
    parameters: { type: 'object', properties: {
      when: { type: 'string' }, text: { type: 'string', description: 'What to remind them about.' } }, required: ['when', 'text'] },
    run: desk.reminderSet
  },
  reminder_list: {
    service: 'desk',
    description: 'List the timers and reminders set on this PC.',
    parameters: { type: 'object', properties: {} },
    run: desk.reminderList
  },
  reminder_cancel: {
    service: 'desk',
    description: 'Cancel a PC reminder by its number (from reminder_list).',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: desk.reminderCancel
  },

  // ---------- 🧮 Learn and calculate ----------
  math_calculate: {
    service: 'learn',
    description:
      'EXACT calculator. ALWAYS use it for any arithmetic, percentages, powers, roots, trig, unit conversions ("5 inch to cm", ' +
      '"72 degF to degC", "60 mi/h to km/h") and for plugging numbers into a formula (put them in "variables"). Never do math in your head. ' +
      'Syntax: + - * / ^ sqrt() sin(30 deg) log(x) log10() pi e  15% * 80  matrices [1,2;3,4].',
    parameters: { type: 'object', properties: {
      expression: { type: 'string', description: 'Like "sqrt(a^2 + b^2)" or "250 * 1.07^5".' },
      variables: { type: 'object', description: 'Optional values for letters in the expression, like {"a": 3, "b": 4}.' } }, required: ['expression'] },
    run: learn.calculate
  },
  currency_convert: {
    service: 'learn',
    description: 'Convert money between currencies with today\'s European Central Bank rate (USD, EUR, GBP, JPY, CAD, AUD, MXN, ...).',
    parameters: { type: 'object', properties: {
      amount: { type: 'number' }, from: { type: 'string', description: '3-letter code like USD.' }, to: { type: 'string' } }, required: ['from', 'to'] },
    run: learn.convertCurrency
  },
  flashcard_add: {
    service: 'learn',
    description: 'Save a flashcard for spaced-repetition review (a formula, a word, a Python fact...). Keep the question short and the answer short.',
    parameters: { type: 'object', properties: {
      question: { type: 'string' }, answer: { type: 'string' },
      deck: { type: 'string', description: 'Group, like "Math", "Physics", "Python". Default "General".' } }, required: ['question', 'answer'] },
    run: learn.addCard
  },
  flashcard_due: {
    service: 'learn',
    description: 'Get the flashcards due for review today, to quiz the user (one question at a time).',
    parameters: { type: 'object', properties: { count: { type: 'integer' }, deck: { type: 'string' } } },
    run: learn.dueCards
  },
  flashcard_grade: {
    service: 'learn',
    description: 'After the user answers a flashcard: again = they forgot, hard = got it with effort, good = got it, easy = instantly. This schedules the next review.',
    parameters: { type: 'object', properties: {
      id: { type: 'string' }, grade: { type: 'string', enum: ['again', 'hard', 'good', 'easy'] } }, required: ['id', 'grade'] },
    run: learn.gradeCard
  },
  flashcard_stats: {
    service: 'learn',
    description: 'How many flashcards there are per deck, how many are due today, how many are learned.',
    parameters: { type: 'object', properties: {} },
    run: learn.cardStats
  },

  // ---------- PC ----------
  pc_allowed_folders: {
    service: 'pc',
    description: 'List the folders on the user\'s PC that you are allowed to look in. Call this first before other pc_ tools.',
    parameters: { type: 'object', properties: {} },
    run: pc.allowedFolders
  },
  pc_list_folder: {
    service: 'pc',
    description: 'List files and folders in one allowed folder (or a folder inside it). Needs a full path.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Full path, e.g. ' + docs() } }, required: ['path'] },
    run: pc.listFolder
  },
  pc_search_files: {
    service: 'pc',
    description: 'Find files or folders by name inside the allowed folders.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the file name.' },
        path: { type: 'string', description: 'Optional: only search inside this full path.' }
      },
      required: ['query']
    },
    run: pc.searchFiles
  },
  pc_read_file: {
    service: 'pc',
    description: 'Read a file inside the allowed folders: text, code (.py, .js...), csv, json, PDF or Word (.docx). Needs a full path. ' +
      'A long text file comes in parts: call again with from_line for the next part.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, from_line: { type: 'integer', description: 'Optional: start at this line (default 1).' } }, required: ['path'] },
    run: pc.readFile
  },
  pc_look_image: {
    service: 'pc',
    description: 'LOOK at a picture file (png, jpg, webp, gif, bmp) inside the allowed folders, your drawings folder or kept memory ' +
      'pictures, and get a description of what is in it. Use it to check or find a picture by what it shows. ' +
      'pc_read_file can\'t read pictures and pc_open only shows them to the user, not to you. Needs a full path.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Full path of the picture file.' },
      question: { type: 'string', description: 'Optional: what to look for, e.g. "is this a black cat behind a door?"' }
    }, required: ['path'] },
    run: pc.lookImage
  },
  pc_open: {
    service: 'pc',
    description: 'Open a file or folder (inside allowed folders) in its normal app, or open an https link in the browser.',
    parameters: { type: 'object', properties: { target: { type: 'string', description: 'Full path or https:// link.' } }, required: ['target'] },
    run: pc.open,
    confirm: (a) => `Open this?\n\n${a.target}`
  },
  pc_system_info: {
    service: 'pc',
    description: 'Get info about the PC: ' + (isLinux ? 'Linux' : 'Windows') + ' version, CPU, memory use, free disk space, battery, uptime.',
    parameters: { type: 'object', properties: {} },
    run: pc.systemInfo
  },

  web_search: {
    service: 'web',
    description: 'Search the web for current information (news, prices, releases, how-tos, anything after your training data or that you are unsure about). ' +
      'Returns titles, links and snippets; then open the best results with web_fetch.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'Search words, like you would type into a search engine.' },
      count: { type: 'integer', description: 'How many results, 1-10. Default 6.' } }, required: ['query'] },
    run: search.webSearch
  },
  weather_get: {
    service: 'web',
    description: 'Current weather and the forecast (up to 7 days) for a place. Leave place empty for the user\'s home town.',
    parameters: { type: 'object', properties: {
      place: { type: 'string', description: 'City name, e.g. "Philadelphia" or "Tokyo, Japan". Empty = home town.' },
      days: { type: 'integer', description: '1-7, default 3.' } } },
    run: search.weather
  },
  news_headlines: {
    service: 'web',
    description: 'Latest headlines from the user\'s news feeds (RSS). feed = part of a feed name (e.g. "tech", "world", "games") or an RSS link; empty = the first few feeds.',
    parameters: { type: 'object', properties: { feed: { type: 'string' }, count: { type: 'integer', description: '1-20, default 8.' } } },
    run: search.news
  },
  web_fetch: {
    service: 'web',
    description:
      'Open a web page and read its text. Use it when the user gives a link, or asks about something on a specific website. Only http/https links.',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The full web address, starting with https://' } },
      required: ['url']
    },
    run: web.fetchPage
  },

  gmail_search: {
    description:
      'Search the user\'s Gmail. Uses Gmail search syntax, e.g. "is:unread", "from:bob newer_than:3d", "subject:invoice". Returns ids, senders, subjects and snippets.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Gmail search query. Use "in:inbox" for recent inbox mail.' },
        max: { type: 'integer', description: 'How many emails to return (1-15). Default 5.' }
      },
      required: ['query']
    },
    run: gmail.search
  },

  gmail_read: {
    description: 'Read the full text of one email. Get the id from gmail_search first.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The email id from gmail_search.' } },
      required: ['id']
    },
    run: gmail.read
  },

  gmail_create_draft: {
    description:
      'Create an email DRAFT in Gmail for the user to review and send. This never sends the email.',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient email address.' },
        subject: { type: 'string' },
        body: { type: 'string', description: 'Plain-text email body.' }
      },
      required: ['to', 'subject', 'body']
    },
    run: gmail.createDraft,
    confirm: (a) => `Create a Gmail draft?\n\nTo: ${a.to}\nSubject: ${a.subject}\n\n${a.body}`
  },

  calendar_list_events: {
    description: 'List upcoming events on the user\'s Google Calendar.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'How many days ahead to look. Default 7.' }
      }
    },
    run: calendar.listEvents
  },

  calendar_create_event: {
    description:
      'Add an event or reminder to the user\'s Google Calendar. Times are local, like "2026-12-08T15:00:00".',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'Start, local time, format YYYY-MM-DDTHH:MM:SS' },
        end: { type: 'string', description: 'End, same format. Optional (defaults to 30 minutes).' },
        description: { type: 'string' }
      },
      required: ['title', 'start']
    },
    run: calendar.createEvent,
    confirm: (a) => `Add this to your calendar?\n\n${a.title}\nStarts: ${a.start}${a.end ? `\nEnds: ${a.end}` : ''}`
  },

  tasks_list: {
    description:
      'List the user\'s Google Tasks (to-dos). These are separate from calendar events. Use this for questions about tasks, to-dos or what they need to do.',
    parameters: {
      type: 'object',
      properties: {
        listName: { type: 'string', description: 'Only this task list, e.g. "My Tasks". Leave out for all lists.' },
        includeCompleted: { type: 'boolean', description: 'Also show finished tasks. Default false.' }
      }
    },
    run: tasks.list
  },

  tasks_create: {
    description: 'Add a to-do to the user\'s Google Tasks. Use this for tasks/to-dos; use calendar_create_event only for timed events.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        due: { type: 'string', description: 'Due date, format YYYY-MM-DD. Optional.' },
        notes: { type: 'string' },
        listName: { type: 'string', description: 'Which task list. Leave out for the default list.' }
      },
      required: ['title']
    },
    run: tasks.create,
    confirm: (a) => `Add this task?\n\n${a.title}${a.due ? `\nDue: ${a.due}` : ''}${a.listName ? `\nList: ${a.listName}` : ''}`
  },

  tasks_complete: {
    description: 'Mark one of the user\'s Google Tasks as done. Get the id and list name from tasks_list first.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The task id from tasks_list.' },
        listName: { type: 'string', description: 'The task\'s list name from tasks_list.' }
      },
      required: ['id']
    },
    run: tasks.complete,
    confirm: () => 'Mark this task as done?'
  },

  drive_search: {
    description: 'Search the user\'s Google Drive by file name and contents.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to look for.' },
        max: { type: 'integer', description: 'How many files (1-25). Default 10.' }
      },
      required: ['query']
    },
    run: drive.search
  },

  drive_read: {
    description: 'Read the text of a Google Doc, Sheet, Slides or text file. Get the id from drive_search first.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The file id from drive_search.' } },
      required: ['id']
    },
    run: drive.read
  },

  // ---------- 🖱️ Computer control (src/local/control.js, Windows, off by default) ----------
  // Looking is free; every click, typing and key press asks Yes/No first.
  window_list: {
    service: 'control',
    description: 'List the open app windows (title, app name, handle). Use this first to find the window to work in.',
    parameters: { type: 'object', properties: {} },
    run: control.listTool
  },
  window_look: {
    service: 'control',
    description: 'Take a screenshot of ONE app window and describe it (buttons, text, errors). Use when the user asks about an app, or before clicking.',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Window title, app name, or handle from window_list' },
        question: { type: 'string', description: 'Optional: what to look for' }
      },
      required: ['window']
    },
    run: control.look
  },
  window_elements: {
    service: 'control',
    description: 'List the buttons, text boxes, menus and links inside a window, by name. Use these names with ui_click and ui_type.',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Window title, app name, or handle' },
        filter: { type: 'string', description: 'Optional: only elements whose name or type contains this' }
      },
      required: ['window']
    },
    run: control.elements
  },
  window_focus: {
    service: 'control',
    description: 'Bring a window to the front.',
    parameters: { type: 'object', properties: { window: { type: 'string', description: 'Window title, app name, or handle' } }, required: ['window'] },
    run: control.focus
  },
  ui_click: {
    service: 'control',
    description: 'Click a button or spot in a window (the user is asked first). Prefer "element" (a name from window_elements). ' +
      'x/y are pixels in the window_look screenshot, only when there is no element name.',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Window title, app name, or handle' },
        element: { type: 'string', description: 'Name of the button/box/menu item to click' },
        x: { type: 'number', description: 'Only without element: x in the window_look screenshot' },
        y: { type: 'number', description: 'Only without element: y in the window_look screenshot' },
        double: { type: 'boolean', description: 'Double-click' },
        right: { type: 'boolean', description: 'Right-click' }
      },
      required: ['window']
    },
    precheck: async (args) => { args._preview = await control.clickPreview(args); },
    confirm: (args) => args._preview,
    run: control.click
  },
  ui_type: {
    service: 'control',
    description: 'Type text into a window (the user is asked first). Give "element" to click a text box first. Never for passwords.',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Window title, app name, or handle' },
        text: { type: 'string', description: 'The text to type' },
        element: { type: 'string', description: 'Optional: name of the text box to type into' },
        enter: { type: 'boolean', description: 'Press Enter after typing' }
      },
      required: ['window', 'text']
    },
    precheck: async (args) => { args._preview = await control.typePreview(args); },
    confirm: (args) => args._preview,
    run: control.type
  },
  ui_key: {
    service: 'control',
    description: 'Press a key or shortcut in a window, like "ctrl+s", "enter", "alt+f4", "shift+tab" (the user is asked first).',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Window title, app name, or handle' },
        keys: { type: 'string', description: 'Keys joined with +, e.g. ctrl+s' }
      },
      required: ['window', 'keys']
    },
    precheck: async (args) => { args._preview = await control.keyPreview(args); },
    confirm: (args) => args._preview,
    run: control.key
  },

  // ---------- 🧊 3D previews (src/preview3d.js): a window you can spin with the mouse ----------
  preview_3d_scene: {
    service: 'preview3d',
    description: 'Open a 3D preview window on the user\'s screen that shows a three.js scene you write. ' +
      'Use it when the user wants to SEE something in 3D (a shape, object, molecule, planet, room, idea, math surface). ' +
      '"code" is the BODY of an async JavaScript function (no import lines, no new renderer, no requestAnimationFrame). ' +
      'Ready to use: THREE, scene (lights + grid already in it), camera, renderer, controls (OrbitControls), ' +
      'addons {RoundedBoxGeometry, ConvexGeometry, ParametricGeometry, TeapotGeometry, SimplexNoise, ImprovedNoise, BufferGeometryUtils}, ' +
      'onFrame((time, delta) => {...}) for animation, fit() to aim the camera. The camera is aimed for you if you leave it. ' +
      'No internet: build everything from code. If the result says there was an error, fix the code and call again.',
    parameters: { type: 'object', properties: {
      code: { type: 'string', description: 'three.js code, e.g. const m = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 128, 16), new THREE.MeshStandardMaterial({ color: "hotpink" })); scene.add(m); onFrame((t) => { m.rotation.y = t; });' },
      title: { type: 'string', description: 'Short window title, like "Torus knot"' },
      background: { type: 'string', description: 'Optional background colour, like "#101018" or "skyblue"' }
    }, required: ['code'] },
    run: preview3d.showScene
  },
  preview_3d_file: {
    service: 'preview3d',
    description: 'Open a 3D model file from the user\'s allowed PC folders in a 3D preview window (spin, pan, zoom, animations play). ' +
      'Formats: .glb .gltf .obj .stl .ply .fbx .3mf. Find files first with pc_search_files if you need the full path.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Full path to the 3D file' },
      title: { type: 'string', description: 'Optional window title' }
    }, required: ['path'] },
    run: preview3d.showFile
  },
  preview_3d_close: {
    service: 'preview3d',
    description: 'Close every open preview window (3D and web pages).',
    parameters: { type: 'object', properties: {} },
    run: preview3d.closeAll
  },

  // ---------- 🌐 Live web pages (src/pagepreview.js): a full page in a locked window ----------
  page_preview_show: {
    service: 'preview3d',
    description: 'Run a COMPLETE web page you write in a live window next to the chat. Use it for visual or interactive things: WebGL2 shaders, ' +
      'fluid or particle simulations, ray-marched scenes, three.js worlds, canvas games, animated pages, with their own sliders and buttons. ' +
      'Put one self-contained file in "html" (inline CSS and JS). No internet: make textures, sounds and models in code. ' +
      'three.js r187 is built in: <script type="module"> with import * as THREE from "three" and add-ons like ' +
      '"three/addons/controls/OrbitControls.js" or "three/addons/postprocessing/UnrealBloomPass.js". ' +
      'Fill the window, handle resize, cap devicePixelRatio at 1.5, and finish every function. ' +
      'It is saved for the user without asking. You get back errors with line numbers, the speed, and a page name for page_preview_edit. ' +
      'To reopen a saved page give only "page"; for a page in the user\'s allowed folders give only "path".',
    parameters: { type: 'object', properties: {
      title: { type: 'string', description: 'Short name, like "Black hole"' },
      html: { type: 'string', description: 'The whole page, starting with <!DOCTYPE html>' },
      page: { type: 'string', description: 'Name of a saved page: reopen it, or replace it when you also send html' },
      path: { type: 'string', description: 'Full path of an .html file in the allowed folders (a copy is opened)' },
      base: { type: 'string', enum: pagepreview.bases(), description: 'Instead of html: start from a copy of a good-looking three.js scene (light, shadows, sky, glow, grass, clouds are done). Then edit it into what the user wants.' }
    } },
    run: pagepreview.show
  },
  page_preview_edit: {
    service: 'preview3d',
    description: 'Change part of a page made with page_preview_show, then run it again and get its errors. Much faster than sending the whole page. ' +
      'Replaces one exact piece of text. Read the page first if you are not sure of the exact text.',
    parameters: { type: 'object', properties: {
      page: { type: 'string', description: 'The page name, like "black-hole"' },
      find: { type: 'string', description: 'Exact existing text (must appear once)' },
      replace: { type: 'string', description: 'The new text' }
    }, required: ['page', 'find', 'replace'] },
    run: pagepreview.edit
  },
  page_preview_look: {
    service: 'preview3d',
    description: 'SEE a page made with page_preview_show: takes a screenshot and gets honest notes on light, colours, framing and mistakes. ' +
      'Use it after the page runs without errors when looks matter, and whenever the user says it looks bad, plain or wrong. ' +
      'Pictures the user put in the References folder are compared as style examples.',
    parameters: { type: 'object', properties: {
      page: { type: 'string', description: 'The page name, like "black-hole"' },
      goal: { type: 'string', description: 'What it should show and the mood, like "cosy island at sunset"' },
      like: { type: 'string', description: 'Optional: one reference picture\'s file name, or "none"' }
    }, required: ['page'] },
    run: pagepreview.look
  },
  page_preview_read: {
    service: 'preview3d',
    description: 'Read the code of a page made with page_preview_show. Long pages come in parts: use from_line (error messages tell you the line).',
    parameters: { type: 'object', properties: {
      page: { type: 'string', description: 'The page name, like "black-hole"' },
      from_line: { type: 'integer', description: 'Start at this line (default 1)' }
    }, required: ['page'] },
    run: pagepreview.read
  },

  // ---------- 🧱 Blender, hidden (src/local/blender.js): build and edit 3D, see it in the 3D viewer ----------
  blender_run: {
    service: 'blender',
    description: 'Run a Blender Python (bpy) script in Blender running hidden in the background, to BUILD or CHANGE a 3D model. ' +
      'Use it for real modelling: modifiers (bevel, subdivision, array, boolean), materials and colours, text, curves, ' +
      'editing an imported model, or preparing a model to export or 3D print. ' +
      'Every call builds on the same saved scene (the "workshop"), so you can make changes step by step. ' +
      'new: true starts from an EMPTY scene (no cube, camera or light). ' +
      'Ready to use: bpy, bmesh, mathutils, Vector, math. Use bpy.data / bpy.ops; give objects clear names. print() output comes back to you. ' +
      'Afterwards the scene opens in the cat\'s 3D viewer, and you get a list of the objects. ' +
      'render: true also draws a picture that shows in the chat (slower). If there is an error, fix the script and call again. ' +
      'Blender runs WITHOUT a window, so operators that need "the active object" (bake, modifier_apply, shade_smooth, fluid/cloth bakes) ' +
      'must set it first: bpy.context.view_layer.objects.active = ob; ob.select_set(True). Prefer bpy.data and modifier settings over bpy.ops. ' +
      'Long jobs (fluid or cloth bakes, big renders): set "seconds" (default 180, max 900).',
    parameters: { type: 'object', properties: {
      code: { type: 'string', description: 'Python for Blender, e.g. bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=(0,0,1)); ob = bpy.context.object; ob.name = "Head"; mat = bpy.data.materials.new("Skin"); mat.diffuse_color = (1, 0.8, 0.6, 1); ob.data.materials.append(mat)' },
      new: { type: 'boolean', description: 'true = start from an empty scene first' },
      render: { type: 'boolean', description: 'true = also render a picture and show it in the chat' },
      title: { type: 'string', description: 'Short title for the 3D window, like "Low-poly tree"' },
      seconds: { type: 'number', description: 'Time limit in seconds for long jobs like bakes (default 180, max 900)' }
    }, required: ['code'] },
    precheck: async (args) => blender.checkRun(args),
    confirm: (args) => blender.codePreview(args),
    run: blender.run
  },
  blender_import: {
    service: 'blender',
    description: 'Bring a 3D file (.glb .gltf .obj .stl .ply .fbx .blend) into the hidden Blender scene, so blender_run can change it. ' +
      'The file must be in the user\'s allowed PC folders or the cat\'s 3D folder (where Meshy models are saved). ' +
      'new: true clears the scene first. Shows the result in the 3D viewer.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Full path to the 3D file' },
      new: { type: 'boolean', description: 'true = clear the scene first (default false: add to what is there)' }
    }, required: ['path'] },
    run: blender.importFile
  },
  blender_export: {
    service: 'blender',
    description: 'Save the hidden Blender scene as a file: glb, gltf, fbx, obj, stl (for 3D printing) or blend. ' +
      'path is optional: with no path it goes into the cat\'s 3D folder; a full path must be inside the user\'s allowed PC folders.',
    parameters: { type: 'object', properties: {
      format: { type: 'string', enum: ['glb', 'gltf', 'fbx', 'obj', 'stl', 'blend'] },
      path: { type: 'string', description: 'Optional full path, like ' + docs('tree.stl') }
    } },
    precheck: async (args) => { args._target = blender.exportTarget(args).full; },
    confirm: (args) => `🧱 Save the Blender scene to:\n${args._target}`,
    run: blender.exportScene
  },
  blender_open_window: {
    service: 'blender',
    description: 'Open the real Blender app window with the current scene (or a .blend / 3D file), when the user wants to work on it by hand.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Optional file to open instead of the current scene' }
    } },
    run: blender.openWindow
  },

  // ---------- ☁️ Meshy AI (src/meshy.js): words or a picture -> 3D model. Cloud, costs credits, opt-in ----------
  meshy_text_to_3d: {
    service: 'meshy',
    description: 'Make a detailed, textured 3D model from a description with Meshy AI (a paid cloud service; it asks the user first). ' +
      'Use it for organic or detailed things (characters, animals, props, furniture) that would be hard to build by hand. ' +
      'Takes 1-5 minutes. The .glb is saved in the cat\'s 3D folder and opens in the 3D viewer; blender_import can then change it. ' +
      'Write the prompt in English, describing shape, style and colours.',
    parameters: { type: 'object', properties: {
      prompt: { type: 'string', description: 'What to make, e.g. "a chubby orange cat wizard with a blue hat, cartoon style"' },
      texture: { type: 'boolean', description: 'Colour it (default true). false = plain grey shape' },
      texture_prompt: { type: 'string', description: 'Optional extra words just for the colours/texture' },
      pbr: { type: 'boolean', description: 'Also make metal/roughness/normal maps (more realistic)' },
      polycount: { type: 'number', description: 'Optional target number of polygons, e.g. 5000 for low-poly' }
    }, required: ['prompt'] },
    precheck: async (args) => { meshy.textBody(args); },
    confirm: meshy.confirmText,
    run: meshy.textTo3d
  },
  meshy_image_to_3d: {
    service: 'meshy',
    description: 'Turn a picture (.png .jpg .webp, from the user\'s allowed PC folders or the 3D folder) into a 3D model with Meshy AI ' +
      '(paid cloud service; the picture is uploaded; it asks first). Takes 1-5 minutes; opens in the 3D viewer.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Full path to the picture' },
      texture: { type: 'boolean', description: 'Colour it from the picture (default true)' },
      pbr: { type: 'boolean', description: 'Also make metal/roughness/normal maps' }
    }, required: ['path'] },
    precheck: async (args) => { meshy.imageBody(args); },
    confirm: meshy.confirmImage,
    run: meshy.imageTo3d
  },
  meshy_check: {
    service: 'meshy',
    description: 'Pick up a Meshy job that was still running (use the task_id from the earlier answer). Downloads and shows it when done. Costs nothing.',
    parameters: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] },
    run: meshy.check
  },
  meshy_balance: {
    service: 'meshy',
    description: 'How many Meshy credits the user has left. Costs nothing.',
    parameters: { type: 'object', properties: {} },
    run: meshy.balance
  }
};

// Friendly labels shown in the chat while a tool runs.
const LABELS = {
  web_search: '🔎 Searching the web',
  weather_get: '🌤️ Checking the weather',
  news_headlines: '📰 Reading the news',
  discord_list_channels: '💬 Looking at Discord',
  discord_read_channel: '💬 Reading Discord',
  discord_send_message: '💬 Posting on Discord',
  discord_remind_me: '⏰ Setting a reminder',
  sys_hardware_status: '🌡️ Checking the hardware',
  sys_storage: '💽 Checking the drives',
  sys_top_processes: '📊 Checking what\'s running',
  net_info: '🌐 Checking the network',
  net_ping: '📡 Pinging',
  net_dns_lookup: '🔎 Looking up the address',
  net_port_check: '🚪 Checking the port',
  net_traceroute: '🛰️ Tracing the route',
  net_speed_test: '⚡ Testing the internet speed',
  gpu_reset_driver: '🛠️ Resetting the NVIDIA driver',
  net_open_ports: '🚪 Listing open ports',
  memory_save: '🧠 Remembering that',
  memory_search: '🧠 Searching my memory',
  memory_forget: '🧠 Forgetting that',
  memory_save_image: '🖼️ Keeping your picture',
  memory_show_image: '🖼️ Finding your picture',
  soul_learn: '👻 Updating my Soul.md',
  agent_run: '🤖 Sending out helpers',
  action_list: '⚡ Reading your actions',
  action_save: '⚡ Saving an action',
  skill_use: '📘 Reading a skill',
  skill_save: '📘 Saving a skill',
  skill_delete: '📘 Deleting a skill',
  action_delete: '⚡ Deleting an action',
  draw_image: '🎨 Drawing your picture',
  music_play: '🎵 Finding your music',
  music_control: '🎵 Using the music player',
  music_now_playing: '🎵 Checking what\'s playing',
  music_local_play: '🎶 Playing your music',
  music_download: '⬇️ Downloading music',
  gmail_search: 'Searching Gmail',
  gmail_read: 'Reading an email',
  gmail_create_draft: 'Creating a Gmail draft',
  calendar_list_events: 'Checking your calendar',
  calendar_create_event: 'Adding a calendar event',
  tasks_list: 'Checking your tasks',
  tasks_create: 'Adding a task',
  tasks_complete: 'Completing a task',
  drive_search: 'Searching Google Drive',
  drive_read: 'Reading a Drive file',
  web_fetch: 'Reading a web page',
  obsidian_status: '🔌 Checking your vault',
  obsidian_search: 'Searching your notes',
  obsidian_list_notes: 'Looking through your notes',
  obsidian_read: 'Reading a note',
  obsidian_create_note: 'Writing a new note',
  obsidian_append: 'Adding to a note',
  obsidian_tasks: 'Checking your Obsidian to-dos',
  obsidian_add_task: 'Adding a to-do',
  obsidian_complete_task: 'Checking off a to-do',
  code_write_file: 'Writing a file',
  code_edit_file: 'Editing a file',
  code_make_folder: 'Making a folder',
  code_open_in_editor: 'Opening your code editor',
  code_run_python: '🐍 Running your Python file',
  screen_look: '👀 Looking at your screen',
  math_calculate: '🧮 Calculating',
  animate_image: '🎬 Starting a video',
  video_status: '🎬 Checking the video',
  video_cancel: '🎬 Cancelling the video',
  currency_convert: '💱 Checking exchange rates',
  flashcard_add: '🃏 Making a flashcard',
  flashcard_due: '🃏 Getting your flashcards',
  flashcard_grade: '🃏 Scheduling the next review',
  flashcard_stats: '🃏 Counting your cards',
  clipboard_read: '📋 Reading your clipboard',
  clipboard_write: '📋 Copying to your clipboard',
  app_open: '🚀 Opening an app',
  media_key: '⏯️ Pressing a media key',
  volume_set: '🔊 Setting the volume',
  reminder_set: '⏰ Setting a reminder',
  reminder_list: '⏰ Checking reminders',
  reminder_cancel: '⏰ Cancelling a reminder',
  code_run_snippet: '🐍 Running some Python',
  coach_get_progress: '📈 Checking your progress',
  coach_log_progress: '📈 Saving your progress',
  github_list_repos: '🐙 Looking at your repos',
  github_list_issues: '🐙 Reading issues',
  github_read_issue: '🐙 Reading an issue',
  github_list_pull_requests: '🐙 Reading pull requests',
  github_read_file: '🐙 Reading a file on GitHub',
  github_create_issue: '🐙 Opening an issue',
  github_comment: '🐙 Commenting',
  github_create_pull_request: '🐙 Opening a pull request',
  pc_allowed_folders: 'Checking which folders I can see',
  pc_list_folder: 'Looking in a folder',
  pc_search_files: 'Searching your files',
  pc_read_file: 'Reading a file',
  pc_look_image: '👀 Looking at a picture',
  pc_open: 'Opening something',
  pc_system_info: 'Checking your PC',
  window_list: '🪟 Looking at your open windows',
  window_look: '👀 Looking at a window',
  window_elements: '🧱 Finding buttons and boxes',
  window_focus: '🪟 Switching windows',
  ui_click: '🖱️ Clicking',
  ui_type: '⌨️ Typing',
  ui_key: '🎹 Pressing keys',
  preview_3d_scene: '🧊 Building a 3D preview',
  preview_3d_file: '🧊 Opening the 3D model',
  preview_3d_close: '🧊 Closing the previews',
  page_preview_show: '🌐 Running the page',
  page_preview_edit: '🌐 Changing the page',
  page_preview_look: '👀 Looking at the page',
  page_preview_read: '🌐 Reading the page',
  blender_run: '🧱 Building in Blender',
  blender_import: '🧱 Bringing the model into Blender',
  blender_export: '🧱 Saving from Blender',
  blender_open_window: '🧱 Opening Blender',
  meshy_text_to_3d: '☁️ Meshy is making your model (1-5 min)',
  meshy_image_to_3d: '☁️ Meshy is turning the picture into 3D (1-5 min)',
  meshy_check: '☁️ Checking on Meshy',
  meshy_balance: '☁️ Checking Meshy credits'
};

// Which service (in Settings -> Services) each tool belongs to.
// Tools without a "service" field are Google tools.
// 🧩 Outside tools (MCP servers, src/mcp.js) live here, in the same shape as TOOLS.
// main.js refills this whenever servers connect or disconnect.
let EXTERNAL = {};
function setExternal(entries) { EXTERNAL = { ...(entries || {}) }; }
const getTool = (name) => (Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name] : EXTERNAL[name]);
const label = (name) => LABELS[name] || getTool(name)?.label || name;

const serviceOf = (name) => getTool(name)?.service || 'google';

// Turn our list into the OpenAI-style tool format the models expect.
// `enabled` is like { google: true, web: false }: only those services' tools are offered.
function definitions(enabled) {
  return [...Object.entries(TOOLS), ...Object.entries(EXTERNAL)]
    .filter(([name, t]) => enabled[serviceOf(name)] && !t.hidden?.())
    .map(([name, t]) => ({
    type: 'function',
    function: { name, description: t.description, parameters: t.parameters }
  }));
}

// Run one tool call from the model. `askUser(text)` returns true/false.
// Always returns a string, because that's what goes back to the model.
async function runTool(name, args, askUser, enabled) {
  const tool = getTool(name);
  if (!tool) return `Error: there is no tool called "${name}".`;
  if (!enabled[serviceOf(name)]) return `Error: the ${serviceOf(name)} service is turned off in Settings -> Services.`;
  // 🧾 Broken, missing or wrong inputs go back to the model (src/toolargs.js), before any Yes/No pop-up.
  const checked = toolargs.check(tool.parameters, args);
  if (checked.error) return `Error: ${name} did not run: ${checked.error}`;
  args = checked.args;

  // precheck: catch problems (wrong folder, file exists...) before asking you.
  if (tool.precheck) {
    try { await tool.precheck(args); } catch (err) { return `Error: ${err.message}`; }
  }
  if (tool.confirm && !(await askUser(tool.confirm(args)))) {
    return 'The user said no, so this was not done. Ask them what they would like to change.';
  }
  try {
    const result = await tool.run(args);
    return typeof result === 'string' ? result : JSON.stringify(result, null, 1);
  } catch (err) {
    return `Error: ${err.message}`;
  }
}

// "Actions" are tools that change something (they all ask first).
// When one succeeds, you get a notification and the "action" sound.
const isAction = (name) => !!getTool(name)?.confirm;

module.exports = { definitions, runTool, LABELS, label, isAction, TOOLS, serviceOf, getTool, setExternal };
