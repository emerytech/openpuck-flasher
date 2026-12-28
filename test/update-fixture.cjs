// Exercise the real main/preload/UI boundary without a network or hardware.
const { app, shell } = require('electron');
// A standalone script would otherwise report the Electron runtime version.
app.getVersion = () => require('../package.json').version;
const updates = require('../desktop/utility-update.cjs');
let calls = 0;
updates.check = async () => {
  if (++calls === 1) throw Error('offline');
  if (calls === 2) return undefined;
  return '2.0.0-beta.10';
};
shell.openExternal = async url => { globalThis.openedRelease = url; };
require('../desktop/core.cjs').discover = async () => [];
require('../desktop/main.cjs');
