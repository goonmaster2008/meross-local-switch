// One-time setup: logs into the Meross cloud with your account, reads the
// account key (which is also the plug's local key), checks it works against
// the plug on your LAN, then keeps only the key + device ids in config.json.
// The password is used for one request and never stored.
const fs = require('fs');
const path = require('path');

const crypto = require('crypto');
const { getState, md5 } = require('./meross');

const SECRET = '23x17ahWarFH6w29';
const REGIONS = [
  { url: 'https://iot.meross.com', cc: 'eu' },
  { url: 'https://iotx-eu.meross.com', cc: 'eu' },
  { url: 'https://iotx-us.meross.com', cc: 'us' },
  { url: 'https://iotx-ap.meross.com', cc: 'ap' },
];
const CONFIG = path.join(__dirname, 'config.json');

async function api(base, endpoint, params, token) {
  const timestamp = Date.now();
  const nonce = crypto.randomBytes(16).toString('hex');
  const encoded = Buffer.from(JSON.stringify(params)).toString('base64');
  const res = await fetch(base + endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Basic ${token}` } : {}),
    },
    body: JSON.stringify({
      params: encoded,
      sign: md5(SECRET + timestamp + nonce + encoded),
      timestamp,
      nonce,
    }),
  });
  if (!res.ok) throw new Error(`Meross API returned HTTP ${res.status}`);
  return res.json();
}

// Own prompt so the password can be typed without echoing (readline would echo it).
function readLine(question, hidden = false) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error('run this in a normal terminal window'));
    let value = '';
    const done = (result) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      resolve(result);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(value);
        if (ch === '\u0003') {
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1);
            if (!hidden) process.stdout.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          if (!hidden) process.stdout.write(ch);
        }
      }
    };
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
  });
}

async function login(ask, askHidden) {
  const email = (await ask('Meross account e-mail: ')).trim();
  const password = await askHidden('Meross password (not shown, not saved): ');
  const hashed = md5(password);
  let mfa;
  let sawBadCredentials = false;

  for (const { url, cc } of REGIONS) {
    const params = {
      email,
      password: hashed,
      accountCountryCode: cc,
      encryption: 1,
      agree: 0,
    };
    if (mfa) params.mfaCode = mfa;

    const reply = await api(url, '/v1/Auth/signIn', params);
    if (reply.apiStatus === 0) return reply.data;
    if (reply.apiStatus === 1030) {
      const domain = reply.data && reply.data.domain;
      if (!domain) throw new Error('Meross told us to use another region but gave no address');
      const retry = await api(domain, '/v1/Auth/signIn', params);
      if (retry.apiStatus === 0) return retry.data;
      throw new Error(`login failed on the region Meross redirected us to (${retry.apiStatus})`);
    }
    if (reply.apiStatus === 1033) {
      mfa = (await ask('Two-factor code from your e-mail/app: ')).trim();
      const retry = await api(url, '/v1/Auth/signIn', { ...params, mfaCode: mfa });
      if (retry.apiStatus === 0) return retry.data;
      if (retry.apiStatus === 1032) throw new Error('the two-factor code was not accepted');
      throw new Error(`login failed after the two-factor code (${retry.apiStatus})`);
    }
    if ([1002, 1004, 1008].includes(reply.apiStatus)) {
      sawBadCredentials = true;
      continue;
    }
    if (reply.apiStatus === 1301) {
      throw new Error('Meross refuses to issue more login tokens - wait a few minutes and run this again');
    }
    if (reply.apiStatus === 1028) throw new Error('too many attempts - wait a minute and try again');
    throw new Error(`login failed (apiStatus ${reply.apiStatus})`);
  }

  if (sawBadCredentials) throw new Error('wrong e-mail or password');
  throw new Error('could not reach any Meross login server');
}

async function main() {
  const ask = (q) => readLine(q);
  const askHidden = (q) => readLine(q, true);

  // Re-running skips the cloud: the key is already saved and Meross limits logins per account.
  if (fs.existsSync(CONFIG)) {
    const saved = JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^\uFEFF/, ''));
    if (saved.key) {
      console.log('Using the key already saved in config.json (delete that file to log in again).');
      return verify(saved);
    }
  }

  console.log('Meross plug setup - connects to the Meross cloud once, then everything stays local.\n');
  const host = (await ask('Local IP address of the plug (from your router): ')).trim();
  if (!/^[\w.-]+$/.test(host)) throw new Error('that does not look like an IP address or hostname');
  const session = await login(ask, askHidden);

  const apiBase = session.domain || 'https://iot.meross.com';
  if (!session.key) throw new Error('Meross login did not return an account key');
  const list = await api(apiBase, '/v1/Device/devList', {}, session.token);
  if (list.apiStatus !== 0 || !Array.isArray(list.data)) {
    throw new Error(`could not list the devices on this account (apiStatus ${list.apiStatus})`);
  }

  const devices = list.data;
  let device = devices.length === 1 ? devices[0] : null;
  if (!device) {
    console.log('\nDevices on this account:');
    devices.forEach((d, i) => console.log(`  ${i + 1}) ${d.devName}  ${d.uuid}`));
    const pick = Number((await ask('Which one is the plug? number: ')).trim());
    device = devices[pick - 1];
    if (!device) throw new Error('no such device');
  }

  await api(apiBase, '/v1/Profile/Logout', {}, session.token).catch(() => {});

  const config = {
    host,
    uuid: device.uuid,
    name: device.devName || 'Meross plug',
    key: session.key,
  };
  fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2));
  console.log(`\nDevice : ${config.name} (${config.uuid})`);
  console.log(`Key    : ${session.key.slice(0, 4)}...${session.key.slice(-4)}  (saved to config.json)`);

  return verify(config);
}

async function verify(config) {
  try {
    const state = await getState(config);
    console.log(`Plug   : reachable at ${config.host}, currently ${state.on ? 'ON' : 'OFF'}`);
    console.log('\nDone. Start the web page with:  node server.js');
  } catch (e) {
    console.error(`\nKey saved, but the plug refused the test request: ${e.message}`);
    console.error('The login worked; the device just wants a different request shape. Send me that line.');
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('\nSetup failed:', e.message);
  process.exit(1);
});
