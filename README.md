# Meross plug web switch

Turns a Meross smart plug on and off from a browser, talking only to the plug on your
own LAN (port 80, Meross local protocol). No cloud, no app, no dependencies - just
Node.js.

```
┌─────────┐   signed JSON over HTTP   ┌────────────┐
│ browser │ ──────────────► │ server.js │ ──────────► │  Meross plug  │
└─────────┘   127.0.0.1:8087 └────────────┘  192.168.x.x:80 └───────────────┘
```

## Requirements

- Node.js 24 or newer (uses the built-in `fetch` and the single-executable builder).
- Your Meross account e-mail/password, **once**, to read the account key.
- The plug's local IP address (from your router, or the Meross app).

## One-time setup

```
node setup.js
```

It asks for the plug's IP, your e-mail and password. It logs into the Meross cloud
**once**, reads the account key - the plug's local key - checks it works against the
plug, logs the token out again, and saves only the key + device id to `config.json`.
The password is never written anywhere.

Why a cloud login is needed: the plug only accepts requests signed with
`md5(messageId + key + timestamp)`, and that key belongs to the Meross account. The
classic "reuse the signature from the device's own reply" trick does not work here -
the firmware resets the connection when a message id is repeated.

## Everyday use

```
node server.js
```

Then open <http://127.0.0.1:8087> - a big on/off button, and it re-reads the plug every
5 seconds so the page and the phone app stay in sync.

To get a double-clickable app instead:

```
node build.js
```

That writes `MerossPlug.exe` (about 95 MB, the Node runtime is embedded) which starts
the server and opens the browser. It looks for `config.json` next to itself.

Check the whole path against the real plug (switches it twice and puts it back):

```
node selftest.js
```

⚠ `selftest.js` really switches the plug off and on - do not run it while something
important is powered by it.

## Files

| file          | what it does                                             |
|---------------|----------------------------------------------------------|
| `meross.js`   | Meross local protocol: signed `POST /config` to the plug  |
| `setup.js`    | one-time cloud login, writes `config.json`                |
| `server.js`   | the web page + `/api/state` and `/api/power`              |
| `build.js`    | glues the sources into `MerossPlug.exe`                   |
| `selftest.js` | live end-to-end check                                     |
| `config.json` | device host, uuid, name and key (created by setup)        |

`build.js` is a tiny text assembler, not a bundler: it hoists and de-duplicates
`require` lines, then hands the single script to `node --build-sea`.

## API

```
GET  /api/state          -> {"on":true,"channel":0}
POST /api/power          <- {"on":false}
```

## Notes and gotchas found while writing this

- **MSS305 / firmware 8.x**: a `GET Appliance.Control.ToggleX` without a channel makes
  the firmware drop the TCP connection with no reply. The channel always has to be in
  the payload: `{"togglex":{"channel":0}}`.
- A duplicate `messageId` gets the connection reset (anti-replay), so every request
  needs a fresh id and a fresh timestamp.
- The plug handles one request at a time, so requests are queued.
- `config.json` holds the account key, which is the same key for every Meross device on
  that account - keep it private. `setup.js` prints only the first and last 4 characters.
- The server binds to `127.0.0.1` and has no authentication. To reach it from another
  device, change the `listen` call to `0.0.0.0` - only on a network you trust.
- `MerossPlug.exe` is unsigned; Windows SmartScreen may warn on first run.

## License

No license file yet - add one (MIT is a common choice) if you want others to reuse this.
