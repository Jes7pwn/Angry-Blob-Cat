// google/drive.js
// ------------------------------------------------------------
// Google Drive actions: search for files and read their text.
// Read-only: the assistant can't change or delete anything in Drive.
// Docs: https://developers.google.com/drive/api/reference/rest/v3
// ------------------------------------------------------------

const { googleRequest } = require('./auth');

const BASE = 'https://www.googleapis.com/drive/v3/files';
const MAX_TEXT = 6000;

// Google's own file types can be "exported" as plain text or CSV.
const EXPORTS = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain'
};

// Search file names and contents.
async function search({ query, max = 10 }) {
  // Drive search language: put the words in quotes and escape any quotes inside.
  const safe = String(query).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const params = new URLSearchParams({
    q: `(name contains '${safe}' or fullText contains '${safe}') and trashed = false`,
    pageSize: String(Math.min(max, 25)),
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
    orderBy: 'modifiedTime desc'
  });
  const data = await googleRequest(`${BASE}?${params}`);
  if (!data.files?.length) return 'No files found.';
  return data.files.map((f) => ({
    id: f.id,
    name: f.name,
    type: f.mimeType.replace('application/vnd.google-apps.', 'google-'),
    modified: f.modifiedTime,
    link: f.webViewLink
  }));
}

// Read the text of one file (ids come from search).
async function read({ id }) {
  const fileId = encodeURIComponent(id);
  const meta = await googleRequest(`${BASE}/${fileId}?fields=name,mimeType`);

  let text;
  if (EXPORTS[meta.mimeType]) {
    text = await googleRequest(`${BASE}/${fileId}/export?mimeType=${encodeURIComponent(EXPORTS[meta.mimeType])}`, {
      responseType: 'text'
    });
  } else if (meta.mimeType.startsWith('text/') || meta.mimeType === 'application/json') {
    text = await googleRequest(`${BASE}/${fileId}?alt=media`, { responseType: 'text' });
  } else {
    return `"${meta.name}" is a ${meta.mimeType} file. I can only read Google Docs, Sheets, Slides and text files for now.`;
  }

  text = String(text);
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '\n…(cut off)';
  return { name: meta.name, text };
}

module.exports = { search, read };
