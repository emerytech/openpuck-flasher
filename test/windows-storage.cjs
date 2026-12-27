// Windows CI only. Verify Electron's real DPAPI-backed safeStorage inside
// a disposable profile, including reopening the data from a new process.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { protection } = require('../desktop/store.cjs');
const assert = require('node:assert/strict');
app.whenReady().then(async () => {
  const value = 'synthetic-OpenPuck-connection';
  const file = path.join(app.getPath('userData'), 'fixture.bin');
  const codec = protection(safeStorage);
  if (process.argv.includes('--create-fixture')) {
    const data = await codec.encode(value);
    assert(!data.includes(value));
    fs.writeFileSync(file, data, {flag:'wx'});
  } else {
    assert.equal(await codec.decode(fs.readFileSync(file)), value);
    console.log('PASS Windows protected data read in a new process');
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
