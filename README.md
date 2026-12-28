# Logbook

One log for many small apps, readable from any device. The repo is public, and nearly everything in it is sealed.

- **Sealed by default.** Every event is encrypted before it leaves the computer, including which app it came from.
- **Public by exception.** An event is readable here only if the sender marks it public *and* its app and event are listed in `public-apps.json`. Even then only the app, event, day and version show.
- **Counts, not contents.** Names, addresses, phone numbers and free text are refused even inside sealed files, because public ciphertext can't be recalled.

[ARCHITECTURE.md](ARCHITECTURE.md) explains the design and what an observer can still learn.

## Set up

Needs Node 20 or later. Clone outside iCloud, Documents and Desktop, for example into `~/Library/Application Support/Logbook/repo`.

```bash
node bin/logbook.js setup desk          # first computer: creates the keys
node bin/logbook.js setup travel public.json   # any other: needs only the public key
./install.sh                            # macOS: checks every 15 minutes
```

Move `read.key.json` into your password manager and delete the file. It's the only thing that opens the log. There's no recovery.

## Choose what to watch

`~/Library/Application Support/Logbook/sources.json` lists files your apps already write. It stays on your computer. [examples/sources.json](examples/sources.json) shows the three kinds: `jsonl` counts new lines, `json` copies chosen fields, `folder` totals a list across files. A value not listed in `values` is logged as `other`.

An app or script can also log directly. This does nothing on a computer where Logbook isn't set up:

```bash
node bin/logbook.js emit my-app finished count=12
node bin/logbook.js emit app-store released version=1.4 --public
```

## Read it

- **Phone or browser:** serve this folder with GitHub Pages on a subdomain of its own, open it, and paste the read key once per device.
- **Terminal:** `node bin/logbook.js read --key read.key.json --days 7`

## Test

```bash
npm test && npm run check
```
