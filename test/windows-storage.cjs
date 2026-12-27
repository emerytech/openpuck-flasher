// Run in two Electron processes against the exact native helper from the MSIX.
// The first exits immediately, without a graceful Chromium profile flush.
const { app } = require('electron');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { protection } = require('../desktop/store.cjs');
const { pending } = require('../desktop/swap.cjs');
const assert = require('node:assert/strict');

// Feed raw bytes with the same runtime as the app. PowerShell's redirected
// StandardInput stream may add an encoding preamble before the first byte.
function checkBinaryPipe(helper) {
  function call(command, input, expected = 0) {
    const result = spawnSync(helper, command, { input, windowsHide:true, timeout:15000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, 'Unexpected exit for '+command[0]+' ('+input.length+' bytes)');
    assert.equal(result.stderr.length, 0);
    assert.equal(result.stdout.length > 0, expected === 0);
    return result.stdout;
  }
  const sample = Buffer.from(Array.from({length:65536}, (_,i) => i % 256));
  const sealed = call(['protect'], sample);
  assert(!sealed.equals(sample));
  assert(call(['unprotect'], sealed).equals(sample));
  call(['protect'], Buffer.alloc(0), 1);
  call(['unprotect'], Buffer.from([1,2,3]), 1);
  call(['protect'], Buffer.alloc(131073), 1);
  call(['protect'], Buffer.alloc(131072), 1);
  call(['protect','extra'], Buffer.alloc(0), 2);
  console.log('PASS binary DPAPI cross-process backup and invalid input rejection');
}

app.whenReady().then(async () => {
  const helper = process.argv.find(a => a.startsWith('--helper=')).slice('--helper='.length);
  const codec = protection(helper);
  const dir = path.join(app.getPath('userData'), 'recovery');
  const records = [Array(24).fill(41), Array(24).fill(82)];
  const serial = 'TESTPAD';
  if (process.argv.includes('--create-fixture')) {
    checkBinaryPipe(helper);
    await pending(dir, {action:'save', serial, target:1, records}, codec);
    app.exit(0);
    return;
  }
  const [file] = await fs.readdir(dir);
  const bytes = await fs.readFile(path.join(dir,file));
  assert(!bytes.includes(serial));
  const read = {action:'read', serial, records:[records[0],records[0]]};
  assert.deepEqual(await pending(dir,read,codec), {target:1,record:records[1]});
  await assert.rejects(codec.decode(bytes.subarray(0, 20)),/Cannot open/);
  const large = 'synthetic Ω '.repeat(1500);
  assert.equal(await codec.decode(await codec.encode(large)),large);
  await pending(dir,{action:'clear',serial},codec);
  assert.deepEqual(await fs.readdir(dir),[]);
  console.log('PASS Windows pairing backup and recovery after abrupt exit');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
