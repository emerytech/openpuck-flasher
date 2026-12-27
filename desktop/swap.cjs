// A two-slot controller has no spare slot during a full swap. Record only
// the pending operation, and authorize recovery only from its exact midpoint.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

function location(folder, serial, protection) {
  if (typeof serial !== 'string' || !/^[A-Z0-9]{1,16}$/.test(serial)) throw new Error('Invalid controller identity.');
  if (protection) {
    const key = crypto.createHash('sha256').update(serial).digest('hex');
    return path.join(folder, 'pending-swap-' + key + '.encrypted');
  }
  return path.join(folder, 'pending-swap-' + serial + '.json');
}
function valid(r) {
  return Array.isArray(r) && r.length === 24 &&
    r.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) && r.slice(0, 8).some(Boolean);
}
function checksum(serial, target, records) {
  return crypto.createHash('sha256').update(JSON.stringify([serial, target, records])).digest('hex');
}
function validOriginal(target, records) {
  return (target === 0 || target === 1) && Array.isArray(records) && records.length === 2 &&
    records.every(valid) && !records[0].slice(0, 8).every((v, i) => records[1][i] === v);
}
async function pending(folder, { action, serial, target, records }, protection) {
  const file = location(folder, serial, protection);
  if (action === 'clear') {
    await fs.rm(file, { force: true });
    return;
  }
  if (action === 'save') {
    if (!validOriginal(target, records)) throw new Error('Two distinct occupied slots are required.');
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const json = JSON.stringify({ serial, target, records, checksum: checksum(serial, target, records) });
    const bytes = protection ? await protection.encode(json) : json;
    const tmp = file + '.' + crypto.randomUUID();
    const handle = await fs.open(tmp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally { await handle.close(); }
      await fs.rename(tmp, file);
      if (process.platform !== 'win32') {
        const dir = await fs.open(folder, 'r');
        try { await dir.sync(); } finally { await dir.close(); }
      }
    } finally { await fs.rm(tmp, { force: true }); }
    return;
  }
  if (action !== 'read' || !Array.isArray(records) || records.length !== 2 ||
      !records.every(valid) || !records[0].every((v, i) => records[1][i] === v)) return null;
  try {
    const st = await fs.lstat(file);
    if (!st.isFile() || st.size > (protection ? 8192 : 1024)) return null;
    const bytes = await fs.readFile(file);
    const saved = JSON.parse(protection ? await protection.decode(bytes) : bytes.toString('utf8'));
    if (saved?.serial !== serial || !validOriginal(saved.target, saved.records) ||
        saved.checksum !== checksum(serial, saved.target, saved.records) ||
        !saved.records[1 - saved.target].every((v, i) => records[0][i] === v)) return null;
    return { target: saved.target, record: saved.records[saved.target] };
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return null;
    throw err;
  }
}
module.exports = { pending };
