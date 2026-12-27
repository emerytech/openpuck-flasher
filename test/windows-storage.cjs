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
    assert.equal(await codec.decode(data), value);
    console.log("PASS in-session Windows encryption");
    fs.writeFileSync(file, data, {flag:'wx'});
  } else {
    assert(await safeStorage.isAsyncEncryptionAvailable());
    const data = fs.readFileSync(file);
    assert.equal((await safeStorage.decryptStringAsync(data)).result, value);
    assert.equal(await codec.decode(data), value);
    console.log('PASS Windows protected data read in a new process');
  }
  // Let Chromium flush the profile key to Local State before the next launch.
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
