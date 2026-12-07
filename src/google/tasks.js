// google/tasks.js
// ------------------------------------------------------------
// Google Tasks: the to-do lists you see in Gmail, Calendar and the
// Google Tasks app. These are NOT calendar events, so they need
// their own API.
// Docs: https://developers.google.com/workspace/tasks/reference/rest
//
//   Task lists  ("My Tasks", "Shopping", ...)
//      └── Tasks  (title, notes, due date, done or not)
// ------------------------------------------------------------

const { googleRequest } = require('./auth');

const BASE = 'https://tasks.googleapis.com/tasks/v1';

// Get all your task lists, like "My Tasks".
async function getLists() {
  const data = await googleRequest(`${BASE}/users/@me/lists?maxResults=100`);
  return data.items || [];
}

// Find a list by name (not case-sensitive). No name = your first list ("My Tasks").
async function findList(name) {
  const lists = await getLists();
  if (!lists.length) throw new Error('You have no task lists yet.');
  if (!name) return lists[0];
  const match = lists.find((l) => l.title.toLowerCase() === String(name).toLowerCase());
  if (!match) throw new Error(`No task list called "${name}". Your lists: ${lists.map((l) => l.title).join(', ')}`);
  return match;
}

// Google stores due dates as "2026-12-08T00:00:00.000Z". Only the date part matters.
const dateOnly = (due) => (due ? due.slice(0, 10) : '');

// List tasks. By default: every list, only tasks that aren't done yet.
async function list({ listName, includeCompleted = false }) {
  const lists = listName ? [await findList(listName)] : await getLists();
  const results = [];

  for (const l of lists) {
    const params = new URLSearchParams({
      maxResults: '100',
      showCompleted: String(includeCompleted),
      showHidden: String(includeCompleted)
    });
    const data = await googleRequest(`${BASE}/lists/${encodeURIComponent(l.id)}/tasks?${params}`);
    for (const t of data.items || []) {
      if (!t.title) continue; // skip blank tasks
      results.push({
        id: t.id,
        list: l.title,
        title: t.title,
        due: dateOnly(t.due),
        notes: t.notes || '',
        done: t.status === 'completed'
      });
    }
  }
  if (!results.length) return 'No open tasks. 🎉';

  // Tasks with due dates first, soonest first.
  results.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  return results;
}

// Add a task. `due` is a date like "2026-12-08".
async function create({ title, due, notes = '', listName }) {
  const l = await findList(listName);
  const body = { title, notes };
  if (due) body.due = `${dateOnly(due)}T00:00:00.000Z`;
  const t = await googleRequest(`${BASE}/lists/${encodeURIComponent(l.id)}/tasks`, { method: 'POST', data: body });
  return `Added task "${t.title}"${due ? ` due ${dateOnly(due)}` : ''} to "${l.title}".`;
}

// Mark a task done. Get its id (and list) from tasks_list first.
async function complete({ id, listName }) {
  const l = await findList(listName);
  const t = await googleRequest(`${BASE}/lists/${encodeURIComponent(l.id)}/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    data: { status: 'completed' }
  });
  return `Marked "${t.title}" as done. ✅`;
}

module.exports = { list, create, complete };
