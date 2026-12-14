// Live check against the real plug: reads state, flips it, flips it back.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { getState, setPower } = require('./meross');

(async () => {
  const config = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8').replace(/^\uFEFF/, ''),
  );

  const before = await getState(config);
  assert.strictEqual(typeof before.on, 'boolean');
  console.log(`read state        ok  (currently ${before.on ? 'ON' : 'OFF'})`);

  const flipped = await setPower(config, !before.on);
  assert.strictEqual(flipped.on, !before.on, 'plug did not switch');
  console.log(`switch to ${flipped.on ? 'ON' : 'OFF'}        ok`);

  const restored = await setPower(config, before.on);
  assert.strictEqual(restored.on, before.on, 'plug did not switch back');
  console.log(`restored ${restored.on ? 'ON' : 'OFF'}        ok  (your plug is back as it was)`);
  console.log('\nALL CHECKS PASSED');
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
