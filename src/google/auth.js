// google/auth.js
// ------------------------------------------------------------
// Signs you in to Google so the assistant can use Gmail, Calendar
// and Drive for you.
//
// How Google sign-in works for a desktop app ("OAuth"):
//
//   1. App opens Google's sign-in page in your browser
//   2. You approve the permissions (Gmail, Calendar, Drive)
//   3. Google sends your browser back to a tiny web server this
//      app runs on your own PC (http://127.0.0.1:<port>)
//   4. The app trades the one-time "code" for "tokens"
//      (a token is like a key card: it lets the app in, nothing more)
//   5. Tokens are saved ENCRYPTED on your PC, so you only sign in once
//
// Your password never touches this app. You can revoke access anytime
// at https://myaccount.google.com/permissions
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const http = require('http');
const { app, shell, safeStorage } = require('electron');
const { OAuth2Client } = require('google-auth-library');

// What we ask Google for. Each "scope" is one permission.
const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',  // read and search email
  'https://www.googleapis.com/auth/gmail.compose',   // create drafts (we never auto-send)
  'https://www.googleapis.com/auth/calendar.events', // read and add calendar events
  'https://www.googleapis.com/auth/drive.readonly',  // search and read Drive files
  'https://www.googleapis.com/auth/tasks'            // read, add and complete Google Tasks
];

const credentialsPath = () => path.join(app.getPath('userData'), 'google-credentials.json');
const tokenPath = () => path.join(app.getPath('userData'), 'google-token.bin');

let client = null; // the signed-in Google client, once we have one

// ---------- The credentials file from Google Cloud ----------

// Copy the JSON file you downloaded from Google Cloud into the app's folder.
function importCredentials(filePath) {
  const json = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!json.installed?.client_id) {
    throw new Error('That file is not a "Desktop app" OAuth client. See the README, Step 2 setup.');
  }
  fs.mkdirSync(path.dirname(credentialsPath()), { recursive: true });
  fs.writeFileSync(credentialsPath(), JSON.stringify(json));
}

function readCredentials() {
  try {
    return JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')).installed;
  } catch {
    return null;
  }
}

// ---------- Saving tokens safely ----------
// safeStorage uses Windows' own encryption (DPAPI), tied to your Windows login.

function saveTokens(tokens) {
  const text = JSON.stringify(tokens);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text);
  fs.writeFileSync(tokenPath(), data);
}

function loadTokens() {
  try {
    const data = fs.readFileSync(tokenPath());
    const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(data) : data.toString();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function makeClient(creds, redirectUri) {
  const c = new OAuth2Client({
    clientId: creds.client_id,
    clientSecret: creds.client_secret,
    redirectUri
  });
  // When Google refreshes the access token, save the new one.
  c.on('tokens', (fresh) => saveTokens({ ...loadTokens(), ...fresh }));
  return c;
}

// ---------- Public functions ----------

function status() {
  const tokens = loadTokens();
  // Google tells us which permissions you approved (tokens.scope).
  // If we've added a new feature since you connected, some will be missing.
  const granted = tokens?.scope ? tokens.scope.split(' ') : SCOPES;
  const missing = SCOPES.filter((s) => !granted.includes(s));
  return {
    hasCredentials: !!readCredentials(),
    connected: !!tokens,
    needsReconnect: !!tokens && missing.length > 0
  };
}

// Returns a ready Google client, or null if you haven't connected yet.
function getClient() {
  if (client) return client;
  const creds = readCredentials();
  const tokens = loadTokens();
  if (!creds || !tokens) return null;
  client = makeClient(creds, 'http://127.0.0.1');
  client.setCredentials(tokens);
  return client;
}

// Runs the browser sign-in (steps 1 to 5 at the top of this file).
async function connect() {
  const creds = readCredentials();
  if (!creds) throw new Error('Add your Google credentials file first.');

  // Start a one-time local web server on a free port.
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}`;
  const c = makeClient(creds, redirectUri);

  // PKCE: an extra secret that proves the code comes back to the same app.
  const { codeVerifier, codeChallenge } = await c.generateCodeVerifierAsync();
  const authUrl = c.generateAuthUrl({
    access_type: 'offline', // gives a "refresh token" so you stay signed in
    prompt: 'consent',
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge
  });

  // Wait for Google to send the browser back to us (give up after 5 minutes).
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Sign-in timed out.')), 5 * 60 * 1000);
    server.on('request', (req, res) => {
      const url = new URL(req.url, redirectUri);
      const gotCode = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      if (!gotCode && !error) { res.writeHead(404); res.end(); return; } // e.g. favicon
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h2>All set! You can close this tab and go back to your assistant.</h2>');
      clearTimeout(timer);
      if (error) reject(new Error(`Google said: ${error}`));
      else resolve(gotCode);
    });
    shell.openExternal(authUrl);
  }).finally(() => server.close());

  const { tokens } = await c.getToken({ code, codeVerifier });
  saveTokens(tokens);
  client = null; // rebuild on next use
  return status();
}

function disconnect() {
  try { fs.unlinkSync(tokenPath()); } catch { /* already gone */ }
  client = null;
  return status();
}

// Small helper the Gmail/Calendar/Drive files use to call Google's REST APIs.
async function googleRequest(url, options = {}) {
  const c = getClient();
  if (!c) throw new Error('Google is not connected. Open ⚙ Settings and click "Connect Google".');
  try {
    const res = await c.request({ url, ...options });
    return res.data;
  } catch (err) {
    const code = err.response?.status;
    if (code === 403 && /insufficient|scope/i.test(err.message)) {
      throw new Error('Missing permission. Open ⚙ Settings, click "Disconnect", then "Connect Google" and tick every box.');
    }
    if (code === 403 && /has not been used|disabled/i.test(err.message)) {
      throw new Error('This Google API is turned off in your Google Cloud project. See the README, Step 2 setup, part B.');
    }
    if (code === 401 || /invalid_grant/i.test(err.message)) {
      throw new Error('Your Google sign-in expired. Open ⚙ Settings, click "Disconnect", then "Connect Google".');
    }
    throw err;
  }
}

module.exports = { SCOPES, importCredentials, status, connect, disconnect, getClient, googleRequest };
