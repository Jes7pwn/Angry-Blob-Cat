// discord.js
// ------------------------------------------------------------
// 💬 Discord: talk to the cat from your phone, get alerts, use it in
// your server. The cat logs in as a BOT (its own account, made by you
// at discord.com/developers). It's an OUTGOING connection, so there's
// nothing to open on your router.
//
//   📱 Discord app ─► Discord ◄── bot connection ── 🖥️ this app ─► llama.cpp, tools, memory
//
// Who can do what:
//   YOU (the app's owner)  DMs, @mentions, slash commands: everything the
//                          chat window can do. Actions ask with ✅/❌ buttons.
//   GUESTS (others)        only if "guests" is on, only in allowed channels:
//                          chat (+ drawing if allowed). Never files/email/PC.
//
// Also here:  alerts to your DM (actions done, GPU too hot, drive full),
//             reminders ("remind me at 5 to stretch"), a morning briefing,
//             and tools so the cat can read/post in your server's channels.
//
// The bot token is stored encrypted (Windows DPAPI) in discord-token.bin,
// never in settings.json.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage, powerMonitor } = require('electron');

let D = null; // the discord.js library, loaded only when the bot is turned on
let client = null;
let ownerId = '';
let state = { online: false, status: 'Off', user: '', invite: '', guilds: 0 };

let ctx = {
  settings: null,
  runChat: async () => ({ ok: false, error: 'not ready' }),
  isBusy: () => false,
  attachments: null,
  system: null,
  onStatus: () => {},       // tells the Settings page
  onAppId: () => {},        // Rich Presence uses the same application
  focusMode: () => {},      // /focus
  runTool: async () => ''   // runs one of the app's tools directly (music)
};
function configure(c) { ctx = { ...ctx, ...c }; }
const cfg = () => ctx.settings.load().discord;
const setState = (next) => { state = { ...state, ...next }; ctx.onStatus(state); };

// ---------- The token (encrypted on disk) ----------
const tokenFile = () => path.join(app.getPath('userData'), 'discord-token.bin');
function saveToken(token) {
  const t = String(token || '').trim();
  if (!t) { try { fs.unlinkSync(tokenFile()); } catch { /* none */ } return; }
  fs.writeFileSync(tokenFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t));
}
function loadToken() {
  try {
    const buf = fs.readFileSync(tokenFile());
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString();
  } catch { return ''; }
}
const hasToken = () => fs.existsSync(tokenFile());

// ---------- Conversations ----------
// Each DM / channel has its own short conversation (separate from the chat window).
const chats = new Map(); // key -> [{ role, content, attachments? }]
const MAX_TURNS = 30;
function historyFor(key) {
  if (!chats.has(key)) chats.set(key, []);
  return chats.get(key);
}

// Only one answer at a time (the graphics card runs one model at once),
// so Discord messages wait in line.
let line = Promise.resolve();
const queue = (job) => { const p = line.then(job, job); line = p.catch(() => {}); return p; };

// Discord messages can be at most 2000 characters: split long answers at line breaks.
function splitMessage(text, max = 1900) {
  const parts = [];
  let rest = String(text || '').trim() || '…';
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    let part = rest.slice(0, cut);
    // Don't leave a ``` code block open across two messages.
    if ((part.match(/```/g) || []).length % 2 === 1) { part += '\n```'; rest = '```\n' + rest.slice(cut); } else rest = rest.slice(cut);
    parts.push(part);
    rest = rest.trimStart();
  }
  parts.push(rest);
  return parts;
}

// ---------- Attachments from Discord -> the 📎 system ----------
async function download(url, file) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
async function takeAttachments(message) {
  const { nativeImage } = require('electron');
  const list = [];
  const notes = [];
  for (const a of message.attachments.values()) {
    if (a.size > 25 * 1024 * 1024) { notes.push(`${a.name}: over 25 MB, skipped`); continue; }
    try {
      const tmp = path.join(os.tmpdir(), `abc-discord-${crypto.randomBytes(4).toString('hex')}-${path.basename(a.name || 'file')}`);
      if (/^image\//.test(a.contentType || '')) {
        // Ask Discord's image proxy for a PNG of at most 1536 px (works for webp/gif too).
        const big = Math.max(a.width || 0, a.height || 0);
        const url = `${a.proxyURL}${a.proxyURL.includes('?') ? '&' : '?'}format=png${big > 1536 ? `&width=${Math.round((a.width * 1536) / big)}&height=${Math.round((a.height * 1536) / big)}` : ''}`;
        await download(url, tmp).catch(() => download(a.url, tmp));
        let img = nativeImage.createFromPath(tmp);
        if (img.isEmpty()) throw new Error('unsupported picture type');
        const size = img.getSize();
        if (Math.max(size.width, size.height) > 1536) img = img.resize(size.width >= size.height ? { width: 1536 } : { height: 1536 });
        const s2 = img.getSize();
        list.push(ctx.attachments.addImage({ name: a.name, dataUrl: img.toDataURL(), width: s2.width, height: s2.height }));
      } else {
        await download(a.url, tmp);
        const entry = await ctx.attachments.addFile(tmp);
        entry.name = a.name;
        list.push(entry);
      }
      fs.unlink(tmp, () => {});
    } catch (err) {
      notes.push(`${a.name}: ${err.message}`);
    }
  }
  return { list: list.map(({ id, name, kind }) => ({ id, name, kind })), notes };
}

// ---------- ✅ / ❌ buttons for actions ----------
function buttonAsker(channel) {
  return async (text) => {
    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = D;
    const id = crypto.randomBytes(4).toString('hex');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`yes-${id}`).setLabel('Yes, do it').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`no-${id}`).setLabel('No').setEmoji('❌').setStyle(ButtonStyle.Danger)
    );
    const msg = await channel.send({ content: `🐾 **Can I do this?**\n${text.slice(0, 1800)}`, components: [row] });
    try {
      // Only YOU can press them, and you have 5 minutes.
      const click = await msg.awaitMessageComponent({ filter: (i) => i.user.id === ownerId && i.customId.endsWith(id), time: 5 * 60000 });
      const yes = click.customId.startsWith('yes');
      await click.update({ content: `${yes ? '✅ Approved' : '❌ Declined'}: ${text.slice(0, 1700)}`, components: [] });
      return yes;
    } catch {
      await msg.edit({ content: `⌛ No answer in 5 minutes, so I didn't do it: ${text.slice(0, 1700)}`, components: [] }).catch(() => {});
      return false;
    }
  };
}

// ---------- Answering a message ----------
async function answer({ key, channel, userText, files = [], guest, where, replyTo }) {
  if (ctx.isBusy()) await channel.send('⏳ Busy with another answer, you\'re next…').catch(() => {});
  return queue(async () => {
    const history = historyFor(key);
    history.push(files.length ? { role: 'user', content: userText, attachments: files } : { role: 'user', content: userText });
    while (history.length > MAX_TURNS) history.shift();

    // "…is typing" every 8 s while working (Discord shows it for 10 s).
    channel.sendTyping().catch(() => {});
    const typing = setInterval(() => channel.sendTyping().catch(() => {}), 8000);
    let status = null;
    const pictures = [];
    try {
      const result = await ctx.runChat([...history], {
        from: 'discord',
        guest,
        askUser: guest ? async () => false : buttonAsker(channel),
        onTool: async (label) => {
          const text = `🔧 ${label}…`;
          status = status ? await status.edit(text).catch(() => status) : await channel.send(text).catch(() => null);
        },
        onImages: (filesDrawn) => pictures.push(...filesDrawn),
        // 🎬 Videos finish later (in the background): post them to this channel when ready.
        onBackgroundFiles: (files) => channel.send({ content: '🎬 Hmph. Your video is ready.', files: files.slice(0, 2).map((f) => new D.AttachmentBuilder(f)) })
          .catch(() => channel.send('🎬 The video is ready, but it was too big for Discord. It\'s saved on the PC.').catch(() => {})),
        onVideoError: (msg) => channel.send(`😾 The video failed: ${msg}`).catch(() => {}),
        extraSystem: `You are replying on Discord (${where}). Keep answers short and chat-like; Discord shows Markdown. ` +
          (guest ? 'This person is a GUEST, not your owner: be friendly, but you have no access to the owner\'s PC, files, email or calendar, and must never share private info about the owner.'
            : 'This is your owner, from their phone.')
      });
      status?.delete().catch(() => {});
      const text = result.ok ? (result.text || (pictures.length ? '' : '(no reply)')) : `😾 ${result.error}`;
      if (result.ok && result.text) history.push({ role: 'assistant', content: result.text });
      const parts = splitMessage(text || '🎨');
      for (let i = 0; i < parts.length; i++) {
        const payload = { content: parts[i] };
        if (i === parts.length - 1 && pictures.length) payload.files = pictures.slice(0, 4).map((f) => new D.AttachmentBuilder(f));
        if (i === 0 && replyTo) await replyTo.reply({ ...payload, allowedMentions: { repliedUser: false } });
        else await channel.send(payload);
      }
    } finally {
      clearInterval(typing);
    }
  });
}

// Is this message for us, and from whom?
async function onMessage(message) {
  if (message.author.bot) return;
  const c = cfg();
  const isOwner = message.author.id === ownerId;
  const isDM = !message.guildId;
  if (isDM) {
    if (!isOwner) {
      if (c.guests && c.guestDMs) return handle(message, { guest: true, where: 'a DM with a guest' });
      return; // strangers are ignored
    }
    return handle(message, { guest: false, where: 'a private DM with your owner' });
  }
  // In a server: only when @mentioned (or replied to), in an allowed channel.
  const mentioned = message.mentions.users.has(client.user.id) ||
    (message.reference && (await message.fetchReference().catch(() => null))?.author?.id === client.user.id);
  if (!mentioned) return;
  const allowed = !c.channels.length || c.channels.includes(message.channelId) || c.channels.includes(message.channel?.name);
  if (!allowed) return;
  if (!isOwner && !c.guests) return;
  return handle(message, { guest: !isOwner, where: `the #${message.channel?.name || 'channel'} channel of the "${message.guild?.name}" server` });
}

async function handle(message, { guest, where }) {
  let text = message.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  // Quick commands typed as text (also available as slash commands).
  if (/^!?new$/i.test(text)) { chats.delete(keyOf(message)); return message.reply('🧹 Fresh start. What do you need?'); }
  const { list, notes } = !guest || cfg().guestFiles ? await takeAttachments(message) : { list: [], notes: [] };
  if (notes.length) await message.channel.send(`📎 Couldn't use: ${notes.join('; ')}`).catch(() => {});
  if (!text && !list.length) return;
  const name = message.member?.displayName || message.author.globalName || message.author.username;
  if (guest) text = `[${name} says]: ${text}`;
  return answer({ key: keyOf(message), channel: message.channel, userText: text || '(see attachments)', files: list, guest, where, replyTo: message.guildId ? message : null })
    .catch((err) => message.channel.send(`😾 ${err.message}`).catch(() => {}));
}
// DMs: one conversation per person. Servers: one per channel.
const keyOf = (message) => (message.guildId ? `ch:${message.channelId}` : `dm:${message.author.id}`);

// ---------- Slash commands ----------
//   /ask  /draw  /status  /music  /focus  /new
function commandList() {
  const { SlashCommandBuilder, InteractionContextType } = D;
  const everywhere = [InteractionContextType.Guild, InteractionContextType.BotDM];
  return [
    new SlashCommandBuilder().setName('ask').setDescription('Ask Angry Blob Cat something').setContexts(everywhere)
      .addStringOption((o) => o.setName('question').setDescription('Your question').setRequired(true)),
    new SlashCommandBuilder().setName('draw').setDescription('Draw a picture (ComfyUI on the owner\'s PC)').setContexts(everywhere)
      .addStringOption((o) => o.setName('prompt').setDescription('What to draw').setRequired(true)),
    new SlashCommandBuilder().setName('status').setDescription('PC hardware status (owner only)').setContexts(everywhere),
    new SlashCommandBuilder().setName('music').setDescription('Control the music (owner only)').setContexts(everywhere)
      .addStringOption((o) => o.setName('action').setDescription('What to do').setRequired(true)
        .addChoices({ name: 'play…', value: 'play' }, { name: 'pause', value: 'pause' }, { name: 'resume', value: 'resume' },
          { name: 'next', value: 'next' }, { name: 'previous', value: 'previous' }, { name: 'what\'s playing', value: 'now' }))
      .addStringOption((o) => o.setName('search').setDescription('Song, artist or playlist (for play)')),
    new SlashCommandBuilder().setName('focus').setDescription('Turn the cat\'s focus mode on/off (owner only)').setContexts(everywhere),
    new SlashCommandBuilder().setName('new').setDescription('Start a fresh conversation here').setContexts(everywhere)
  ].map((c) => c.toJSON());
}

async function onInteraction(i) {
  if (!i.isChatInputCommand()) return;
  const c = cfg();
  const isOwner = i.user.id === ownerId;
  const ownerOnly = ['status', 'music', 'focus'];
  if (!isOwner && (ownerOnly.includes(i.commandName) || !c.guests)) {
    return i.reply({ content: '😾 Hmph. That\'s only for my owner.', flags: D.MessageFlags.Ephemeral });
  }
  const key = i.guildId ? `ch:${i.channelId}` : `dm:${i.user.id}`;
  if (i.commandName === 'new') { chats.delete(key); return i.reply('🧹 Fresh start.'); }
  if (i.commandName === 'focus') { const on = ctx.focusMode(); return i.reply(on ? '🎯 Focus mode on. Not moving a whisker.' : '😼 Focus mode off.'); }
  if (i.commandName === 'status') {
    await i.deferReply();
    const hw = await ctx.system.hardwareStatus().catch((e) => ({ error: e.message }));
    const gpu = Array.isArray(hw.gpu) ? hw.gpu.map((g) => `🎮 **${g.name}**: ${g.temperatureC} °C · ${g.loadPercent}% load · VRAM ${g.vram} · ${g.power}`).join('\n') : `🎮 ${hw.gpu}`;
    const temps = typeof hw.cpuTemperature === 'string' ? hw.cpuTemperature : hw.cpuTemperature?.sensors?.slice(0, 3).join(', ');
    return i.editReply(hw.error ? `😾 ${hw.error}` : [`🧠 **CPU**: ${hw.cpu.loadPercent}% load (${hw.cpu.cores} threads)`, `🌡️ ${temps}`,
      `💾 **RAM**: ${hw.memory.used} of ${hw.memory.total} (${hw.memory.percent}%)`, gpu, `⏱️ Up ${hw.upTime}`].join('\n'));
  }
  if (i.commandName === 'music') {
    const action = i.options.getString('action');
    const search = i.options.getString('search') || '';
    await i.deferReply();
    try {
      let r;
      if (action === 'play') r = await ctx.runTool('music_play', { query: search || 'my supermix' });
      else if (action === 'now') r = await ctx.runTool('music_now_playing', {});
      else r = await ctx.runTool('music_control', { action });
      return i.editReply(`🎵 ${String(r).slice(0, 1800)}`);
    } catch (err) { return i.editReply(`😾 ${err.message}`); }
  }
  // /ask and /draw go through the normal chat engine.
  const text = i.commandName === 'draw' ? `Draw this picture: ${i.options.getString('prompt')}` : i.options.getString('question');
  await i.reply(`💭 ${text.slice(0, 1900)}`);
  const channel = i.channel || (await i.user.createDM());
  return answer({ key, channel, userText: isOwner ? text : `[${i.user.globalName || i.user.username} says]: ${text}`, guest: !isOwner,
    where: i.guildId ? `the #${i.channel?.name || 'channel'} channel (slash command)` : 'a DM (slash command)' })
    .catch((err) => channel.send(`😾 ${err.message}`).catch(() => {}));
}

// ---------- Start / stop ----------
// One start at a time (Save token and Save settings can both ask at once).
let starting = Promise.resolve();
function start() {
  starting = starting.then(realStart, realStart);
  return starting;
}
async function realStart() {
  await stop();
  const token = loadToken();
  if (!cfg().enabled || !token) { setState({ online: false, status: token ? 'Off' : 'No bot token yet' }); return state; }
  D = D || require('discord.js');
  const { Client, GatewayIntentBits, Partials, Events, PermissionFlagsBits, OAuth2Scopes } = D;
  setState({ status: 'Connecting…' });
  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel] // needed to receive DMs
  });
  client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => console.warn('discord message:', e.message)));
  client.on(Events.InteractionCreate, (i) => onInteraction(i).catch((e) => console.warn('discord command:', e.message)));
  client.on(Events.Error, (e) => setState({ status: `Error: ${e.message}` }));
  client.on(Events.GuildCreate, () => setState({ guilds: client.guilds.cache.size }));
  client.once(Events.ClientReady, async (c) => {
    // The owner = whoever made the bot at discord.com/developers (that's you).
    const application = await c.application.fetch();
    ownerId = cfg().ownerId || application.owner?.ownerId || application.owner?.id || '';
    ctx.onAppId(application.id);
    const invite = c.generateInvite({
      scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
      permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AddReactions]
    });
    await c.application.commands.set(commandList()).catch((e) => console.warn('slash commands:', e.message));
    setState({ online: true, status: 'Online', user: c.user.tag, invite, guilds: c.guilds.cache.size, ownerKnown: !!ownerId });
    startTimers();
  });
  try {
    await client.login(token);
  } catch (err) {
    const msg = /intent/i.test(err.message) ? 'Turn on "Message Content Intent" (Bot page at discord.com/developers), then try again.'
      : /token/i.test(err.message) ? 'That bot token didn\'t work. Copy it again (Bot → Reset Token).' : err.message;
    setState({ online: false, status: `❌ ${msg}` });
    client = null;
  }
  return state;
}

async function stop() {
  stopTimers();
  if (client) { try { await client.destroy(); } catch { /* already gone */ } }
  client = null;
  setState({ online: false, status: 'Off' });
}

const isOnline = () => !!client?.isReady();
const getStatus = () => ({ ...state, hasToken: hasToken() });

// ---------- 🔔 Alerts, warnings, reminders, morning briefing ----------
async function dmOwner(content, files = []) {
  if (!isOnline() || !ownerId) return false;
  const user = await client.users.fetch(ownerId);
  await user.send({ content: content.slice(0, 1900), files: files.map((f) => new D.AttachmentBuilder(f)) });
  return true;
}

// kind: 'action' (something finished in the app) | 'picture'
// "Only when I'm away": you haven't touched mouse/keyboard for 3 minutes.
function alert(kind, text, file) {
  const c = cfg();
  if (!isOnline() || !c.alerts.actions) return;
  if (c.alerts.onlyAway && powerMonitor.getSystemIdleTime() < 180) return;
  dmOwner(text, file ? [file] : []).catch(() => {});
}

let timers = [];
const lastWarned = {};
function warnOnce(key, text, hours = 1) {
  if (Date.now() - (lastWarned[key] || 0) < hours * 3600000) return;
  lastWarned[key] = Date.now();
  dmOwner(text).catch(() => {});
}

// Reminders are saved, so they survive a restart.
const remindersFile = () => path.join(app.getPath('userData'), 'reminders.json');
function loadReminders() { try { return JSON.parse(fs.readFileSync(remindersFile(), 'utf8')); } catch { return []; } }
function saveReminders(list) { fs.writeFileSync(remindersFile(), JSON.stringify(list, null, 1)); }

async function checkReminders() {
  const list = loadReminders();
  const due = list.filter((r) => r.at <= Date.now());
  if (!due.length) return;
  for (const r of due) await dmOwner(`⏰ **Reminder:** ${r.text}`).catch(() => {});
  saveReminders(list.filter((r) => r.at > Date.now()));
}

async function checkHardware() {
  const a = cfg().alerts;
  if (!a.gpuTemp) return;
  const gpus = await ctx.system.gpuInfo().catch(() => null);
  for (const g of Array.isArray(gpus) ? gpus : []) {
    if (g.temperatureC >= a.gpuTemp) warnOnce(`gpu-${g.name}`, `🔥 **GPU is hot:** ${g.name} at ${g.temperatureC} °C (${g.loadPercent}% load). Your warning level is ${a.gpuTemp} °C.`);
  }
}
async function checkDisks() {
  const a = cfg().alerts;
  if (!a.diskFree) return;
  const r = await ctx.system.storage().catch(() => null);
  for (const d of r?.drives || []) {
    if (100 - d.usedPercent <= a.diskFree) warnOnce(`disk-${d.drive}`, `💽 **Drive ${d.drive} is almost full:** ${d.free} free of ${d.size}.`, 12);
  }
}

let briefedOn = '';
async function checkBriefing() {
  const at = cfg().alerts.briefing; // "07:30" or ""
  if (!/^\d{1,2}:\d{2}$/.test(at || '')) return;
  const now = new Date();
  const [h, m] = at.split(':').map(Number);
  const today = now.toDateString();
  if (briefedOn === today || now.getHours() < h || (now.getHours() === h && now.getMinutes() < m)) return;
  if (now.getHours() > h + 2) { briefedOn = today; return; } // PC was off: skip today rather than send it at night
  briefedOn = today;
  const user = await client.users.fetch(ownerId);
  const channel = await user.createDM();
  await answer({ key: `dm:${ownerId}`, channel, where: 'a private DM (scheduled morning briefing)',
    userText: 'Give me my morning briefing: today\'s calendar events and due to-dos (check the tools you have), anything important you remember, ' +
      'and the weather (weather_get). Short, friendly, in character.' });
}

function startTimers() {
  stopTimers();
  const safe = (fn) => () => fn().catch((e) => console.warn('discord timer:', e.message));
  timers.push(setInterval(safe(checkReminders), 20000));
  timers.push(setInterval(safe(checkHardware), 2 * 60000));
  timers.push(setInterval(safe(checkDisks), 30 * 60000));
  timers.push(setInterval(safe(checkBriefing), 60000));
  safe(checkReminders)();
}
function stopTimers() { timers.forEach(clearInterval); timers = []; }

// ---------- 🛠️ Tools the cat can use (owner only) ----------

// "#general", "general", a channel id, or "server/general".
function findChannel(spec) {
  if (!isOnline()) throw new Error('Discord isn\'t connected.');
  const raw = String(spec || '').trim();
  const [serverPart, chanPart] = raw.includes('/') ? raw.split('/') : ['', raw];
  const want = chanPart.replace(/^#/, '').toLowerCase();
  const all = [...client.channels.cache.values()].filter((c) => c.isTextBased?.() && c.guild && c.viewable !== false);
  const hits = all.filter((c) => c.id === want || (c.name?.toLowerCase() === want && (!serverPart || c.guild.name.toLowerCase().includes(serverPart.toLowerCase()))));
  if (!hits.length) throw new Error(`No channel "${raw}" in my servers. Use discord_list_channels to see them.`);
  if (hits.length > 1) throw new Error(`"${raw}" is in several servers: ${hits.map((c) => `${c.guild.name}/${c.name}`).join(', ')}. Say "server/channel".`);
  return hits[0];
}

async function listChannels() {
  if (!isOnline()) throw new Error('Discord isn\'t connected.');
  return client.guilds.cache.map((g) => ({
    server: g.name,
    channels: g.channels.cache.filter((c) => c.isTextBased?.() && !c.isThread?.()).map((c) => `#${c.name}`)
  }));
}

async function readChannel({ channel, limit = 30 }) {
  const ch = findChannel(channel);
  const n = Math.min(100, Math.max(1, Number(limit) || 30));
  const msgs = [...(await ch.messages.fetch({ limit: n })).values()].reverse();
  return {
    channel: `${ch.guild.name}/#${ch.name}`,
    messages: msgs.map((m) => `[${m.createdAt.toLocaleString()}] ${m.member?.displayName || m.author.username}: ${m.content.slice(0, 500)}` +
      (m.attachments.size ? ` (📎 ${[...m.attachments.values()].map((a) => a.name).join(', ')})` : ''))
  };
}

async function sendMessage({ channel, text }) {
  const ch = findChannel(channel);
  const parts = splitMessage(text);
  for (const p of parts) await ch.send({ content: p, allowedMentions: { parse: [] } }); // never pings @everyone
  return `Posted in ${ch.guild.name}/#${ch.name}.`;
}

// when: "in 20 minutes", "at 17:30", "tomorrow 9:00", or an ISO date.
function parseWhen(when) {
  const w = String(when || '').trim().toLowerCase();
  const now = new Date();
  let m;
  if ((m = /^in\s+(\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hr|hours?|d|days?)$/.exec(w))) {
    const n = Number(m[1]);
    const unit = m[2][0];
    return new Date(now.getTime() + n * { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 }[unit]);
  }
  if ((m = /^(tomorrow\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(w))) {
    let h = Number(m[2]);
    if (m[4] === 'pm' && h < 12) h += 12;
    if (m[4] === 'am' && h === 12) h = 0;
    const d = new Date(now);
    d.setHours(h, Number(m[3] || 0), 0, 0);
    if (m[1]) d.setDate(d.getDate() + 1);
    else if (d <= now) d.setDate(d.getDate() + 1); // "at 9" and it's already 10 -> tomorrow
    return d;
  }
  const d = new Date(when);
  if (!Number.isNaN(d.getTime())) return d;
  throw new Error('I couldn\'t understand the time. Use "in 20 minutes", "at 17:30", "tomorrow 9:00" or a date like 2026-12-24 18:00.');
}

async function remindMe({ when, text }) {
  if (!isOnline()) throw new Error('Discord isn\'t connected, so I can\'t send reminders there.');
  const at = parseWhen(when);
  if (at.getTime() < Date.now() - 60000) throw new Error('That time is in the past.');
  const list = loadReminders();
  list.push({ at: at.getTime(), text: String(text || '').slice(0, 500) });
  saveReminders(list);
  return `Reminder set for ${at.toLocaleString()} (sent to the owner's Discord DMs). The app must be running then.`;
}

async function sendTest() {
  return (await dmOwner('👋 Hmph. Test message from Angry Blob Cat. Discord works!'))
    ? 'Sent! Check your Discord DMs.' : 'Couldn\'t send: is the bot online, and have you shared a server with it (or DMed it once)?';
}

// For the app's own tests only: pretend to be connected.
function __test(fakeClient, owner) { D = D || require('discord.js'); client = fakeClient; ownerId = owner; }

module.exports = {
  __test, onMessage, onInteraction,
  configure, start, stop, isOnline, getStatus, saveToken, hasToken, alert, dmOwner, sendTest,
  listChannels, readChannel, sendMessage, remindMe, parseWhen, splitMessage
};
