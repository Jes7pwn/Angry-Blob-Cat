// local/code.js
// ------------------------------------------------------------
// Code tools: let the assistant CREATE and EDIT files, and open
// them in your code editor. Same rule as the PC tools: only inside
// the folders you allowed in Settings -> Services -> PC.
//
//   "make me a simple html page in Documents\site"
//        |
//        v
//   code_write_file  { path: "C:\...\site\index.html", content: "<!DOCTYPE html>..." }
//        |   pop-up: "Create this file?"  [Yes] [No]
//        v
//   file saved  ->  code_open_in_editor  ->  VS Code / Zed opens it
//
// Safety:
//   - always asks before writing (shows a preview)
//   - before replacing or editing a file, a backup copy is saved in
//     %APPDATA%\desktop-assistant\backups
//   - can't delete anything, can't run code
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const { checkPath } = require('./pc');

const MAX_WRITE = 1024 * 1024; // 1 MB is plenty for code

let getEditor = () => 'vscode';
function configure(fn) { getEditor = fn; }

// Copy a file into the backups folder before we change it.
function backup(file) {
  const dir = path.join(app.getPath('userData'), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const copy = path.join(dir, `${stamp}_${path.basename(file)}`);
  fs.copyFileSync(file, copy);
  return copy;
}

// ---------- Tools ----------

// Checks that run BEFORE you're asked Yes/No, so you're never asked about
// something that would fail anyway.
function checkWrite({ path: p, content = '', overwrite = false }) {
  const file = checkPath(p);
  if (Buffer.byteLength(String(content)) > MAX_WRITE) throw new Error('That file would be bigger than 1 MB.');
  if (fs.existsSync(file)) {
    if (fs.statSync(file).isDirectory()) throw new Error('That path is a folder. Add a file name, like index.html.');
    if (!overwrite) throw new Error(`"${path.basename(file)}" already exists. Call again with overwrite: true to replace it, or use code_edit_file.`);
  }
  return file;
}

function checkEdit({ path: p, find }) {
  const file = checkPath(p);
  if (!fs.existsSync(file)) throw new Error('That file doesn\'t exist. Use code_write_file to create it.');
  const text = fs.readFileSync(file, 'utf8');
  const count = find ? text.split(find).length - 1 : 0;
  if (count === 0) throw new Error('I couldn\'t find that exact text in the file. Read it again with pc_read_file and copy the text exactly.');
  if (count > 1) throw new Error(`That text appears ${count} times. Include more surrounding lines so it only matches once.`);
  return { file, text };
}

async function writeFile(args) {
  const file = checkWrite(args);
  const content = args.content ?? '';
  let note = '';
  if (fs.existsSync(file)) note = ` (old version backed up to ${backup(file)})`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(content));
  return `Saved ${file}${note}.`;
}

// Replace one exact piece of text in a file.
async function editFile({ path: p, find, replace = '' }) {
  const { file, text } = checkEdit({ path: p, find });
  const saved = backup(file);
  fs.writeFileSync(file, text.replace(find, () => replace));
  return `Edited ${file} (backup at ${saved}).`;
}

async function makeFolder({ path: p }) {
  const dir = checkPath(p);
  fs.mkdirSync(dir, { recursive: true });
  return `Folder ready: ${dir}`;
}

// ---------- Opening in a code editor ----------
//
// We look for the editor's program in the usual install places first.
// If it's not there, we try the command your editor adds to PATH
// ("code" for VS Code, "zed" for Zed).

// 🐧 On Linux there are no fixed places: each "commands" name is tried in order
// (Arch calls them "code" for Code OSS, "codium" for VSCodium and "zeditor" for Zed).

const isLinux = os.platform() === 'linux';
const EDITORS = {
  vscode: {
    name: 'VS Code',
    exes: [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe')
    ],
    command: 'code',
    commands: ['code', 'code-oss', 'codium', 'code-insiders']
  },
  zed: {
    name: 'Zed',
    exes: [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Zed', 'Zed.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Zed', 'Zed.exe')
    ],
    command: 'zed',
    commands: ['zeditor', 'zed']
  }
};

function launch(exe, args, useShell) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', shell: useShell, windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

async function openInEditor({ path: p }) {
  const target = checkPath(p);
  if (!fs.existsSync(target)) throw new Error('That file or folder doesn\'t exist yet.');
  const choice = getEditor();
  const editor = EDITORS[choice];

  if (!editor) {
    const err = await shell.openPath(target); // the PC's default app
    if (err) throw new Error(err);
    return `Opened ${path.basename(target)} with its default app.`;
  }

  if (isLinux) {
    for (const cmd of editor.commands) {
      try { await launch(cmd, [target], false); return `Opened ${path.basename(target)} in ${editor.name}.`; } catch { /* not installed: try the next name */ }
    }
    throw new Error(`I couldn't find ${editor.name}. Install it, or pick another editor in ⚙ Settings -> Services -> Code.`);
  }

  const exe = editor.exes.find((e) => e && fs.existsSync(e));
  if (exe) {
    await launch(exe, [target], false);
    return `Opened ${path.basename(target)} in ${editor.name}.`;
  }

  // Fallback: the PATH command. It runs through the shell on Windows, so we
  // refuse paths with characters the shell treats as special.
  if (/["%&|^<>!]/.test(target)) throw new Error(`Couldn't find ${editor.name}, and that path has special characters I won't pass to the shell.`);
  try {
    const useShell = os.platform() === 'win32'; // Windows needs the shell to run "code.cmd"
    await launch(editor.command, [useShell ? `"${target}"` : target], useShell);
    return `Opened ${path.basename(target)} in ${editor.name}.`;
  } catch {
    throw new Error(`I couldn't find ${editor.name}. Install it, or pick another editor in ⚙ Settings -> Services -> Code.`);
  }
}

module.exports = { configure, checkWrite, checkEdit, writeFile, editFile, makeFolder, openInEditor };
