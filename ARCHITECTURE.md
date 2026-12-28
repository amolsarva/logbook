# Architecture

```
 app's own files ──watch──┐
                          ├─► spool/ ─► checks ─► seal ─► git push ─► this repo ─► viewer (key on your device)
 script ──────────emit────┘   (local)            (public key)          (public)     terminal
```

| Part | Job |
|---|---|
| `lib/watch.js` | Turns files that apps already keep into counts. The apps aren't changed and don't know about it |
| `lib/schema.js` | Decides what an event may contain, and what may be public |
| `lib/seal.js` | Encryption, shared by the command line and the viewer. Web Crypto only, no dependencies |
| `bin/logbook.js` | `setup`, `emit`, `ship`, `read`, `check` |
| `index.html`, `viewer.js` | Static viewer. Reads this repo through GitHub and unseals in the browser |
| `log/YYYY/MM/DD/` | `<random>.sealed`, and `<random>.json` for public records |

## Decisions

- **Git is the server.** No host to run, and every platform can read it. The price is delay: up to three hours, or `ship --now`.
- **Writers can't read.** Each file is sealed to a P-256 public key with a one-time key (ECDH, HKDF-SHA-256, AES-256-GCM). A computer that writes the log doesn't hold the key that opens it.
- **One file per event in the spool, one random name per file in the repo.** Several computers never conflict. Event ids come from what was read, so a crash can't count something twice.
- **Private apps are never named here.** Unlisted means sealed. The list of what's watched stays on each computer.

## What an observer can learn

| Hidden | Visible |
|---|---|
| Which apps, which events, how many | That sealed logs exist, and which key they're for |
| Which computer | When some computer was awake, to about three hours. GitHub also records the push time |
| Busy or quiet: each slot is one 8 KB file, and overflow waits for the next | `ship --now` adds an extra file, which says something happened |
| Time zone and git identity: commits are in UTC under a fixed name | The GitHub account that pushed |

## Limits

- **It's permanent.** Anyone may have copied the repo. If the read key leaks, everything sealed to it is readable, and deleting files doesn't help. That's why contents are refused, not just encrypted. P-256 would also not survive a large quantum computer.
- **The checks catch shapes, not meaning.** A lone lowercase first name looks like any other word. Use `values` for anything that comes from data.
- **Trust in the viewer is trust in this repo.** Whoever can push here can change the page that holds your key. Protect the account with a passkey.
- **Give the viewer its own subdomain.** Pages on one domain share storage, so a script on any of them could use the key.
- **Phones and hosted apps can't write yet.** They'd import `seal()` and need a token limited to this repo.

## Changing the key

On one computer, move the Logbook settings folder aside and run `setup` again, then copy the new `public.json` to the others. Keep the old read key for old files. The viewer holds one key at a time.
