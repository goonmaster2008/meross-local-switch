// Minimal Meross local-protocol client (HTTP :80 /config).
// Sign = md5(messageId + deviceKey + timestamp); the key comes from the Meross
// account (see setup.js) and is stored in config.json.
const http = require('http');
const crypto = require('crypto');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function request(config, method, namespace, payload = {}, timeout = 6000) {
  const messageId = crypto.randomBytes(16).toString('hex');
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    header: {
      from: 'MerossClient',
      messageId,
      method,
      namespace,
      payloadVersion: 1,
      sign: md5(messageId + config.key + timestamp),
      timestamp,
      timestampMs: 0,
      triggerSrc: 'MerossClient',
    },
    payload,
  });

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: config.host,
        port: 80,
        path: '/config',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let message;
          try {
            message = JSON.parse(text);
          } catch {
            reject(
              new Error(
                'the plug sent a binary (encrypted) reply - this firmware needs the AES transport, tell me and I will add it',
              ),
            );
            return;
          }
          const error = message.payload && message.payload.error;
          if (error) {
            reject(
              new Error(
                `plug rejected the request: ${error.code} ${error.detail || ''}`.trim(),
              ),
            );
            return;
          }
          resolve(message.payload);
        });
      },
    );
    req.on('error', (e) => reject(new Error(`cannot reach plug at ${config.host}: ${e.message}`)));
    req.on('timeout', () => req.destroy(new Error(`plug at ${config.host} did not answer in ${timeout} ms`)));
    req.end(body);
  });
}

// This plug (MSS305) resets the TCP connection if ToggleX is asked for without a
// channel, so the channel always travels with the request.
const CHANNEL = 0;

function firstChannel(value) {
  const item = Array.isArray(value) ? value[0] : value;
  if (!item) throw new Error('plug reply had no togglex state');
  return item;
}

async function getState(config) {
  const payload = await request(config, 'GET', 'Appliance.Control.ToggleX', {
    togglex: { channel: CHANNEL },
  });
  const item = firstChannel(payload.togglex);
  return { on: item.onoff === 1, channel: item.channel ?? CHANNEL };
}

async function setPower(config, on) {
  await request(config, 'SET', 'Appliance.Control.ToggleX', {
    togglex: { channel: CHANNEL, onoff: on ? 1 : 0 },
  });
  return getState(config);
}

module.exports = { request, getState, setPower, md5 };
