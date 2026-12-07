// google/calendar.js
// ------------------------------------------------------------
// Google Calendar actions: list what's coming up, and add events
// (which also works for reminders: an event with a time and title).
// Docs: https://developers.google.com/calendar/api/v3/reference
// ------------------------------------------------------------

const { googleRequest } = require('./auth');

const BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary';

// Your PC's time zone, for example "America/New_York".
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// List events from now until `days` days ahead.
async function listEvents({ days = 7, max = 15 }) {
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    timeMin: now.toISOString(),
    timeMax: until.toISOString(),
    singleEvents: 'true', // show each repeat of a repeating event
    orderBy: 'startTime',
    maxResults: String(Math.min(max, 50)),
    timeZone: timeZone()
  });
  const data = await googleRequest(`${BASE}/events?${params}`);
  if (!data.items?.length) return `Nothing on your calendar in the next ${days} days.`;

  return data.items.map((e) => ({
    title: e.summary || '(no title)',
    start: e.start.dateTime || e.start.date, // all-day events only have a date
    end: e.end.dateTime || e.end.date,
    location: e.location || ''
  }));
}

// Add an event. start/end look like "2026-12-08T15:00:00" (local time).
async function createEvent({ title, start, end, description = '' }) {
  if (!end) {
    // No end time given: make it 30 minutes long.
    const s = new Date(start);
    end = new Date(s.getTime() + 30 * 60 * 1000).toISOString();
  }
  const event = await googleRequest(`${BASE}/events`, {
    method: 'POST',
    data: {
      summary: title,
      description,
      start: { dateTime: start, timeZone: timeZone() },
      end: { dateTime: end, timeZone: timeZone() },
      reminders: { useDefault: true }
    }
  });
  return `Added "${event.summary}" to your calendar: ${event.htmlLink}`;
}

module.exports = { listEvents, createEvent };
