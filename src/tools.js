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
// ------------------------------------------------------------

const gmail = require('./google/gmail');
const calendar = require('./google/calendar');
const drive = require('./google/drive');
const tasks = require('./google/tasks');
const web = require('./web');

const TOOLS = {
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
  }
};

// Friendly labels shown in the chat while a tool runs.
const LABELS = {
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
  web_fetch: 'Reading a web page'
};

// Which service (in Settings -> Services) each tool belongs to.
// Tools without a "service" field are Google tools.
const serviceOf = (name) => TOOLS[name]?.service || 'google';

// Turn our list into the format Ollama expects.
// `enabled` is like { google: true, web: false }: only those services' tools are offered.
function definitions(enabled) {
  return Object.entries(TOOLS)
    .filter(([name]) => enabled[serviceOf(name)])
    .map(([name, t]) => ({
    type: 'function',
    function: { name, description: t.description, parameters: t.parameters }
  }));
}

// Run one tool call from the model. `askUser(text)` returns true/false.
// Always returns a string, because that's what goes back to the model.
async function runTool(name, args, askUser, enabled) {
  const tool = TOOLS[name];
  if (!tool) return `Error: there is no tool called "${name}".`;
  if (!enabled[serviceOf(name)]) return `Error: the ${serviceOf(name)} service is turned off in Settings -> Services.`;
  // Some models send arguments as a JSON string instead of an object.
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  args = args || {};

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

module.exports = { definitions, runTool, LABELS };
