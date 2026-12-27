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

// Use the current Windows account's DPAPI key directly. An interrupted first
// launch must be recoverable even before Chromium flushes a new profile.
const limit = 128 * 1024;
function transfer(executable, operation, data) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, [operation], { ...options, encoding: 'buffer', maxBuffer: limit },
      (error, bytes) => error ? reject(error) : resolve(bytes));
    child.stdin.on('error', reject);
    child.stdin.end(data);
  });
}

function protection(executable = helper(), send = transfer) {
  async function convert(operation, input, failure) {
    if (Buffer.isBuffer(input) && input.length && input.length <= limit) {
      try {
        const data = await send(executable, operation, input);
        if (Buffer.isBuffer(data) && data.length && data.length <= limit) return data;
      } catch { /* Never pass helper diagnostics or pairing data to the renderer. */ }
    }
    throw new Error(failure);
  }
  return {
    encode: text => convert('protect', Buffer.from(text, 'utf8'),
      'Windows could not protect the pairing backup. No pairing was written.'),
    async decode(data) {
      const bytes = await convert('unprotect', data,
        'Cannot open the saved swap. Use the Windows account that started it.');
      return bytes.toString('utf8');
    },
  };
}
module.exports = { packaged, profile, setup, drives, list, id, protection };
