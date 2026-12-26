# Rules for anyone changing this app (people and coding agents)

## 🔐 Rule 1: never save a secret in plaintext

**Quick tip:** if someone could use it to get into an account or into Neko, it's a secret. Save it with `src/secrets.js`.

A secret is: an API key, token, password, sign-in, cookie, OAuth client secret, or a private link that logs someone in.

```
new secret ─► secrets.save('name.bin', text) ─► encrypted file (Windows DPAPI / Linux keyring)
app needs it ─► secrets.read('name.bin') ─► memory only, for as long as it's used
```

When you add a feature that needs a secret:

1. Save it with `secrets.save()` and get it with `secrets.read()`. Don't call `safeStorage` yourself.
2. Add its file name to `SAVED_SECRETS` in `src/main.js`.
3. Never put it in `settings.json`, `localStorage`, a `.txt` or `.json` file, a log, an error message, or the Obsidian vault.
4. Never send a saved secret back to a window. Send only "saved: yes or no" (see `keyStatus` in `src/main.js`).
5. In Settings, use a password box with its own **Save key** and **Forget** buttons (copy the Meshy one).
6. If an older version saved it readable, move it with `secrets.moveIn()`, which deletes the old copy only after the new one reads back.
7. Add a case to `test/secrets.test.js`. Use fake values only, never a real key, in tests, docs and commits.
8. If something can't be encrypted, say so in the README's Privacy section and in the pull request.

`npm test` fails if `safeStorage` is used elsewhere, if a setting is named like a secret, or if cookie encryption is switched off.

**Don't turn off `electronFuses.enableCookieEncryption` in `package.json`.** It locks the YouTube Music sign-in, and turning it off again makes saved cookies unreadable.

### Extras

- `npm start` runs without the cookie lock, on the same data folder as the installed app. Expect to sign in to YouTube Music again after switching between them.
- Known exceptions: a Linux PC with no keyring (the app warns), and private data that isn't a secret, such as chats and the memory index.
