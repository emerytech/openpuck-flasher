// Alternate Electron entry point for inspect-ui. Never enumerate hardware,
// fetch firmware, or allow the normal writer to touch any volume.
const { app } = require('electron');
const core = require('../desktop/core.cjs');
const path = require('node:path');
const { serialFor } = require('../desktop/target.cjs');
const deviceId = 'F000000AB00ABCD4';
const board = { id: path.join(app.getPath('userData'), 'simulated-drive'), model: 'Test', serial: serialFor(deviceId), deviceId };
core.discover = async () => [board];
core.firmware = async () => ({ name: 'simulated.uf2', version: '0.9.40' });
core.writeFirmware = async (selected, data, progress) => {
  if (selected !== board || data) throw new Error('Invalid simulated write.');
  progress(100);
};
require('../desktop/main.cjs');
