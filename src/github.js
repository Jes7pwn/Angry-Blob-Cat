// github.js
// ------------------------------------------------------------
// 🐙 GitHub: look at your repos, issues and pull requests, and (after
// asking you) open issues, comment, or open a pull request.
//
//   you: "what issues are open on angry-blob-cat?"
//      │
//      ▼
//   github_list_issues ──► api.github.com (with YOUR token) ──► list
//
// Setup (Settings → Services → GitHub):
//   1. github.com → Settings → Developer settings → Personal access tokens
//      → Fine-grained tokens → Generate new token
//   2. Pick your repos. Permissions: Contents (read), Issues (read & write),
//      Pull requests (read & write), Metadata (read).
//   3. Paste it in the app. It's saved encrypted (Windows DPAPI) in
//      github-token.bin, never in settings.json.
//
// Anything that writes to GitHub (issue, comment, pull request) asks first.
// Nothing here can delete, merge, or push code.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const API = 'https://api.github.com';
let ctx = { settings: null };
function configure(c) { ctx = { ...ctx, ...c }; }

// ---------- 🔐 Token ----------
const tokenFile = () => path.join(app.getPath('userData'), 'github-token.bin');
function saveToken(token) {
  const t = String(token || '').trim();
  if (!t) { try { fs.unlinkSync(tokenFile()); } catch { /* none */ } me = null; return; }
  fs.writeFileSync(tokenFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t));
  me = null;
}
function loadToken() {
  try {
    const buf = fs.readFileSync(tokenFile());
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString();
  } catch { return ''; }
}
const hasToken = () => fs.existsSync(tokenFile());

// ---------- 📡 One API call ----------
async function call(method, route, body) {
  const token = loadToken();
  if (!token) throw new Error('GitHub isn\'t connected. Add a token in Settings → Services → GitHub.');
  const res = await fetch(`${API}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'angry-blob-cat',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const why = data?.message || res.statusText;
    if (res.status === 401) throw new Error('GitHub says the token is wrong or expired. Make a new one in Settings → Services → GitHub.');
    if (res.status === 403 || res.status === 404) throw new Error(`GitHub said "${why}". The repo may be private and not included in your token, or the token is missing that permission.`);
    throw new Error(`GitHub error ${res.status}: ${why}`);
  }
  return data;
}

// Who you are (cached), so "my-repo" can become "you/my-repo".
let me = null;
async function whoAmI() {
  if (!me) me = (await call('GET', '/user')).login;
  return me;
}
async function repoName(repo) {
  const r = String(repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
  if (!r) throw new Error('Which repo? Like "owner/name".');
  return r.includes('/') ? r : `${await whoAmI()}/${r}`;
}

const short = (t, n = 400) => { const s = String(t || '').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const day = (d) => String(d || '').slice(0, 10);

// ---------- 👀 Look (no asking needed) ----------
async function status() {
  if (!hasToken()) return { connected: false };
  try { return { connected: true, user: await whoAmI() }; } catch (e) { return { connected: false, error: e.message }; }
}

async function listRepos({ count = 20 } = {}) {
  const n = Math.min(100, Math.max(1, Number(count) || 20));
  const list = await call('GET', `/user/repos?sort=pushed&per_page=${n}`);
  return list.map((r) => ({ repo: r.full_name, private: r.private, description: short(r.description, 120), language: r.language, openIssues: r.open_issues_count, updated: day(r.pushed_at), url: r.html_url }));
}

async function listIssues({ repo, state = 'open', count = 20 }) {
  const name = await repoName(repo);
  const n = Math.min(100, Math.max(1, Number(count) || 20));
  const st = ['open', 'closed', 'all'].includes(state) ? state : 'open';
  const list = await call('GET', `/repos/${name}/issues?state=${st}&per_page=${n}`);
  // GitHub returns pull requests in the issues list too: keep just issues.
  const issues = list.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, state: i.state, by: i.user?.login, labels: i.labels.map((l) => l.name), comments: i.comments, opened: day(i.created_at), url: i.html_url }));
  return issues.length ? issues : `No ${st} issues on ${name}.`;
}

async function readIssue({ repo, number }) {
  const name = await repoName(repo);
  const i = await call('GET', `/repos/${name}/issues/${Number(number)}`);
  const comments = i.comments ? await call('GET', `/repos/${name}/issues/${Number(number)}/comments?per_page=30`) : [];
  return {
    number: i.number, title: i.title, state: i.state, by: i.user?.login, opened: day(i.created_at), url: i.html_url,
    body: short(i.body, 4000),
    comments: comments.map((c) => ({ by: c.user?.login, on: day(c.created_at), text: short(c.body, 800) }))
  };
}

async function listPulls({ repo, state = 'open', count = 20 }) {
  const name = await repoName(repo);
  const n = Math.min(100, Math.max(1, Number(count) || 20));
  const st = ['open', 'closed', 'all'].includes(state) ? state : 'open';
  const list = await call('GET', `/repos/${name}/pulls?state=${st}&per_page=${n}`);
  const prs = list.map((p) => ({ number: p.number, title: p.title, state: p.merged_at ? 'merged' : p.state, by: p.user?.login, from: p.head?.ref, into: p.base?.ref, draft: p.draft, opened: day(p.created_at), url: p.html_url }));
  return prs.length ? prs : `No ${st} pull requests on ${name}.`;
}

// Read a file (or list a folder) from a repo, on its main branch or any branch.
async function readFile({ repo, path: p = '', branch = '' }) {
  const name = await repoName(repo);
  const clean = String(p || '').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  const data = await call('GET', `/repos/${name}/contents/${clean}${branch ? `?ref=${encodeURIComponent(branch)}` : ''}`);
  if (Array.isArray(data)) return { folder: p || '/', items: data.map((f) => `${f.type === 'dir' ? '📁' : '📄'} ${f.path}`) };
  if (data.type !== 'file') return `"${p}" is a ${data.type}, not a file.`;
  if (data.size > 300000) return `That file is ${Math.round(data.size / 1024)} KB, too big to read here. Open it: ${data.html_url}`;
  const text = Buffer.from(data.content || '', 'base64').toString('utf8');
  return { file: data.path, url: data.html_url, text: text.length > 20000 ? `${text.slice(0, 20000)}\n…(cut)` : text };
}

// ---------- ✍️ Write (these ask first) ----------
async function createIssue({ repo, title, body = '' }) {
  const name = await repoName(repo);
  if (!String(title || '').trim()) throw new Error('The issue needs a title.');
  const i = await call('POST', `/repos/${name}/issues`, { title, body });
  return `Opened issue #${i.number}: ${i.html_url}`;
}

async function comment({ repo, number, body }) {
  const name = await repoName(repo);
  if (!String(body || '').trim()) throw new Error('The comment is empty.');
  const c = await call('POST', `/repos/${name}/issues/${Number(number)}/comments`, { body });
  return `Commented: ${c.html_url}`;
}

async function createPull({ repo, head, base = '', title, body = '', draft = true }) {
  const name = await repoName(repo);
  if (!head) throw new Error('Which branch has the changes ("head")?');
  if (!String(title || '').trim()) throw new Error('The pull request needs a title.');
  const into = base || (await call('GET', `/repos/${name}`)).default_branch;
  const p = await call('POST', `/repos/${name}/pulls`, { head, base: into, title, body, draft: draft !== false });
  return `Opened ${p.draft ? 'draft ' : ''}pull request #${p.number} (${head} → ${into}): ${p.html_url}`;
}

module.exports = {
  configure, saveToken, hasToken, status, repoName,
  listRepos, listIssues, readIssue, listPulls, readFile, createIssue, comment, createPull
};
