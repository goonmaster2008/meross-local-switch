// Local web switch for the Meross plug. Run: node server.js  ->  http://127.0.0.1:8087
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const sea = require('node:sea');
const { getState, setPower } = require('./meross');

const PORT = 8087;
// Inside the built .exe __dirname is not the folder the exe lives in, so config.json
// is looked for next to the executable.
const BASE = sea.isSea() ? path.dirname(process.execPath) : __dirname;
const CONFIG_FILE = path.join(BASE, 'config.json');
const URL = `http://127.0.0.1:${PORT}`;

if (!fs.existsSync(CONFIG_FILE)) {
  console.error(`config.json is missing - run "node setup.js" first (looked in ${BASE}).`);
  process.exit(1);
}
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));

function openBrowser() {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [URL], { detached: true, stdio: 'ignore' }).unref();
  }
}

// The plug answers one request at a time; queue them so double clicks cannot overlap.
let queue = Promise.resolve();
const serially = (task) => (queue = queue.then(task, task));

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Meross plug</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 16px/1.5 system-ui, -apple-system, Segoe UI, sans-serif;
    background: radial-gradient(120% 120% at 50% 0%, #1d2330 0%, #0d1017 60%);
    color: #e8ecf4;
  }
  main { text-align: center; padding: 32px; }
  h1 { font-size: 15px; font-weight: 500; letter-spacing: .12em; text-transform: uppercase; color: #8b97ab; margin: 0 0 28px; }
  #btn {
    width: 230px; height: 230px; border-radius: 50%; cursor: pointer; border: 1px solid #2c3446;
    background: #151a24; color: #6d7a90; font: inherit; font-size: 26px; letter-spacing: .04em;
    display: grid; place-items: center; transition: transform .12s, box-shadow .25s, background .25s, color .25s;
    box-shadow: inset 0 0 0 1px #1e2532;
  }
  #btn:hover:not(:disabled) { transform: scale(1.02); }
  #btn:active:not(:disabled) { transform: scale(.98); }
  #btn:focus-visible { outline: 2px solid #6ea8ff; outline-offset: 6px; }
  #btn[data-on="true"] {
    background: radial-gradient(circle at 50% 35%, #ffd479 0%, #f0a423 55%, #c47f00 100%);
    color: #3b2a00; border-color: #ffd479;
    box-shadow: 0 0 60px -8px #f0a42388, inset 0 0 30px #ffecb355;
  }
  #btn:disabled { cursor: progress; opacity: .75; }
  #status { margin-top: 26px; font-size: 14px; color: #7d8aa0; min-height: 21px; }
  #status.err { color: #ff8a8a; }
  .hint { margin-top: 6px; font-size: 12px; color: #566072; }
</style>
</head>
<body>
<main>
  <h1>__NAME__</h1>
  <button id="btn" data-on="false" aria-pressed="false">OFF</button>
  <div id="status">starting...</div>
  <div class="hint">__HOST__</div>
</main>
<script>
const btn = document.getElementById('btn');
const status = document.getElementById('status');
let busy = false;

function render(on) {
  btn.dataset.on = String(on);
  btn.textContent = on ? 'ON' : 'OFF';
  btn.setAttribute('aria-pressed', String(on));
}

function note(text, isError) {
  status.textContent = text;
  status.className = isError ? 'err' : '';
}

async function refresh() {
  if (busy) return;
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'cannot read plug');
    render(d.on);
    note('responding normally');
  } catch (e) {
    note(e.message, true);
  }
}

btn.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  btn.disabled = true;
  const want = btn.dataset.on !== 'true';
  note(want ? 'switching on...' : 'switching off...');
  try {
    const r = await fetch('/api/power', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: want }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'the plug did not answer');
    render(d.on);
    note('responding normally');
  } catch (e) {
    note(e.message, true);
    await refresh();
  } finally {
    busy = false;
    btn.disabled = false;
  }
});

refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
</script>
</body>
</html>`;

const page = PAGE.replace('__NAME__', escapeHtml(config.name || 'Meross plug')).replace(
  '__HOST__',
  `${escapeHtml(config.host)} &middot; local, no cloud`,
);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page);
    return;
  }

  if (req.method === 'GET' && url === '/api/state') {
    serially(() => getState(config))
      .then((state) => send(res, 200, state))
      .catch((e) => send(res, 502, { error: e.message }));
    return;
  }

  if (req.method === 'POST' && url === '/api/power') {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1000) req.destroy();
    });
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(res, 400, { error: 'body must be JSON like {"on":true}' });
      }
      if (typeof body.on !== 'boolean') return send(res, 400, { error: '"on" must be true or false' });
      serially(() => setPower(config, body.on))
        .then((state) => send(res, 200, state))
        .catch((e) => send(res, 502, { error: e.message }));
    });
    return;
  }

  send(res, 404, { error: 'not found' });
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // Already running from an earlier double-click: just show the page again.
    console.log(`Already running at ${URL} - opening it.`);
    openBrowser();
    process.exit(0);
  }
  console.error('server error:', e.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Meross plug page: ${URL}  (plug ${config.host}, ${config.name || config.uuid})`);
  console.log('Leave this window open while you use the page. Close it to stop.');
  openBrowser();
});
