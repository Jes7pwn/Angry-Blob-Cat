// google/gmail.js
// ------------------------------------------------------------
// Gmail actions the assistant can use. Each function calls Gmail's
// web API and returns short, plain results the model can read.
// The assistant can CREATE DRAFTS but can never SEND email.
// Docs: https://developers.google.com/gmail/api/reference/rest
// ------------------------------------------------------------

const { googleRequest } = require('./auth');
const { decodeEntities, stripTags } = require('../htmltext');

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_BODY = 4000; // keep long emails short so the model isn't overloaded

// Gmail sends text in "base64url" (letters, numbers, - and _). Turn it into normal text.
function decode(data) {
  return Buffer.from(data, 'base64url').toString('utf8');
}

function header(message, name) {
  const h = message.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

// Emails are made of nested "parts". Look through all of them for one type of text.
function findPart(part, mimeType) {
  if (!part) return '';
  if (part.mimeType === mimeType && part.body?.data) return decode(part.body.data);
  for (const child of part.parts || []) {
    const text = findPart(child, mimeType);
    if (text) return text;
  }
  return '';
}

// Prefer the plain-text version. If there's only HTML, strip the tags.
function findBody(payload) {
  const plain = findPart(payload, 'text/plain');
  if (plain) return plain;
  const html = findPart(payload, 'text/html');
  return decodeEntities(stripTags(html, { skip: ['head'], gap: ' ' })).replace(/\s+/g, ' ');
}

// Search using normal Gmail search words, like "is:unread" or "from:amazon newer_than:7d".
async function search({ query = 'in:inbox', max = 5 }) {
  const params = new URLSearchParams({ q: query, maxResults: String(Math.min(max, 15)) });
  const list = await googleRequest(`${BASE}/messages?${params}`);
  if (!list.messages) return 'No emails found.';

  const results = [];
  for (const { id } of list.messages) {
    const m = await googleRequest(
      `${BASE}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
    );
    results.push({
      id,
      from: header(m, 'From'),
      subject: header(m, 'Subject'),
      date: header(m, 'Date'),
      unread: m.labelIds?.includes('UNREAD') || false,
      snippet: m.snippet
    });
  }
  return results;
}

// Read one whole email by its id (ids come from search).
async function read({ id }) {
  const m = await googleRequest(`${BASE}/messages/${encodeURIComponent(id)}?format=full`);
  let body = findBody(m.payload).trim();
  if (body.length > MAX_BODY) body = body.slice(0, MAX_BODY) + '\n…(cut off)';
  return {
    from: header(m, 'From'),
    to: header(m, 'To'),
    subject: header(m, 'Subject'),
    date: header(m, 'Date'),
    body
  };
}

// Make a draft in your Gmail Drafts folder. You review and send it yourself.
async function createDraft({ to, subject, body }) {
  // An email is just text with headers on top, then a blank line, then the body.
  const raw = [
    `To: ${to}`,
    // Subjects with emoji or accents must be encoded, or they show up garbled.
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body
  ].join('\r\n');

  const draft = await googleRequest(`${BASE}/drafts`, {
    method: 'POST',
    data: { message: { raw: Buffer.from(raw).toString('base64url') } }
  });
  return `Draft saved (id ${draft.id}). It's in your Gmail Drafts folder, ready for you to review and send.`;
}

module.exports = { search, read, createDraft };
