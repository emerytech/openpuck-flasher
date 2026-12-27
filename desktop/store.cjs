// Only the separately packaged Microsoft Store edition uses this adapter.
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const run = promisify(execFile);
const packaged = require('../package.json').couchsideStore === true;
const options = { encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 4096 };
const helper = () => path.join(process.resourcesPath, 'StoreUsb.exe');

function profile(local, family) {
  if (!/^[A-Z]:\\/i.test(local || '') || !/^[a-z0-9.-]{3,50}_[a-z0-9]{13}$/i.test(family))
    throw new Error('Cannot locate the Microsoft Store profile.');
  return path.win32.join(local, 'Packages', family, 'LocalState', 'Couchside OpenPuck');
}

function setup(app) {
  if (!app.isPackaged || !process.windowsStore) throw new Error('Launch this edition from its installed Windows package.');
  const family = execFileSync(helper(), ['family'], options).trim();
  const folder = profile(process.env.LOCALAPPDATA, family);
  require('node:fs').mkdirSync(folder, { recursive: true });
  app.setPath('userData', folder);
  app.setPath('sessionData', folder);
}

function drives(output) {
  const roots = output.trim().split(/\r?\n/).filter(Boolean);
  if (roots.some(root => !/^[A-Z]:\\$/.test(root))) throw new Error('Invalid drive list.');
  return roots;
}

async function list() {
  return drives((await run(helper(), ['list'], options)).stdout);
}

async function id(root) {
  if (!/^[A-Z]:\\$/.test(root)) throw new Error('Expected a removable drive letter.');
  return (await run(helper(), ['id', root], options)).stdout;
}

// Keep pairing keys out of logs, renderer storage and readable files, including
// the temporary file used when committing a pending two-slot swap.
function protection(storage) {
  return {
    async encode(text) {
      try {
        if (await storage.isAsyncEncryptionAvailable()) {
          const data = await storage.encryptStringAsync(text);
          if (Buffer.isBuffer(data) && data.length) return data;
        }
      } catch { /* No plaintext fallback. */ }
      throw new Error('Windows could not protect the pairing backup. No pairing was written.');
    },
    async decode(data) {
      try {
        if (!(await storage.isAsyncEncryptionAvailable())) throw new Error();
        const { result } = await storage.decryptStringAsync(data);
        if (typeof result === 'string') return result;
      } catch { /* Avoid including data or identifiers in the error. */ }
      throw new Error('Cannot open the saved swap. Use the Windows account that started it.');
    },
  };
}
module.exports = { packaged, profile, setup, drives, list, id, protection };
