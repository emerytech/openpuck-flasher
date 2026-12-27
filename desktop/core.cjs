const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const PIN = Object.freeze({ name: 'OpenPuck-0.9.40-standard.uf2', sha: 'ee2de6a415f87cacc2999893fd7803462a6d76f1ad4acbcd7962f0115575f478', url: 'https://github.com/emerytech/openpuck/releases/download/0.9.40/OpenPuck-0.9.40-standard.uf2' });
const delay = ms => new Promise(r => setTimeout(r, ms));

function verify(data, sha) {
  if (data.length < 300000 || data.length > 4000000 || data.length % 512) throw new Error('Firmware size is invalid. Choose a complete OpenPuck UF2 file.');
  const blocks = data.length / 512;
  const seen = new Set(), addresses = new Set();
  for (let i = 0; i < blocks; i++) {
    const b = data.subarray(i * 512, (i + 1) * 512);
    const flags = b.readUInt32LE(8), address = b.readUInt32LE(12), size = b.readUInt32LE(16), number = b.readUInt32LE(20);
    if (b.readUInt32LE(0) !== 0x0a324655 || b.readUInt32LE(4) !== 0x9e5d5157 || b.readUInt32LE(508) !== 0x0ab16f30) throw new Error(`Invalid UF2 block ${i + 1}. Download the firmware again.`);
    if (!(flags & 0x2000) || (flags & ~0x2000) !== 0 || b.readUInt32LE(28) !== 0xada52840) throw new Error('Firmware is not a supported nRF52840 application UF2.');
    if (size !== 256 || address % 256 || address < 0x26000 || address + size > 0xed000 || number >= blocks || addresses.has(address) || seen.has(number) || b.readUInt32LE(24) !== blocks) throw new Error('Firmware has invalid addresses, duplicate blocks, or missing blocks.');
    seen.add(number); addresses.add(address);
  }
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  if (sha && hash !== sha) throw new Error('Firmware checksum mismatch. Nothing was written.');
  return hash;
}

function parseLinuxMounts(text) {
  return text.trim().split('\n').filter(Boolean).map(line => line.split(' ')[1]?.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))).filter(Boolean);
}
async function mountRoots(platform = process.platform) {
  if (platform === 'win32') {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk | Where-Object {$_.DriveType -eq 2} | Select-Object -ExpandProperty DeviceID'], { timeout: 8000, windowsHide: true });
    return stdout.trim().split(/\r?\n/).filter(x => /^[A-Z]:$/i.test(x)).map(x => x + '\\');
  }
  if (platform === 'darwin') return (await fs.readdir('/Volumes')).map(x => path.join('/Volumes', x));
  return parseLinuxMounts(await fs.readFile('/proc/mounts', 'utf8')).filter(p => p.startsWith('/media/') || p.startsWith('/run/media/') || p.startsWith('/mnt/'));
}
async function identify(root) {
  const marker = path.join(root, 'INFO_UF2.TXT');
  const st = await fs.lstat(marker);
  if (!st.isFile() || st.isSymbolicLink() || st.size > 8192) throw new Error('Invalid board marker.');
  const info = await fs.readFile(marker, 'utf8');
  if (!/UF2 Bootloader/i.test(info) || !/Board-ID:\s*nRF52840-(?:nicenano|feather|pca10056)\b/i.test(info)) throw new Error('Unsupported board.');
  const real = await fs.realpath(root);
  if (real !== path.resolve(root)) throw new Error('Board mount must not be a symbolic link.');
  const stat = await fs.stat(root);
  return { id: real, name: path.basename(real) || real, model: info.match(/Model:\s*([^\r\n]+)/)?.[1] || 'nRF52840', info, device: String(stat.dev) };
}
async function discover() {
  const roots = await mountRoots();
  const results = await Promise.allSettled(roots.map(identify));
  return results.filter(r => r.status === 'fulfilled').map(r => r.value);
}
async function puckCount() {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await run('/usr/sbin/ioreg', ['-p', 'IOUSB', '-l', '-w', '0'], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
      return (stdout.match(/"USB Product Name" = "Steam Controller Puck"/g) || []).length;
    }
    if (process.platform === 'win32') {
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-PnpDevice -PresentOnly | Where-Object {$_.InstanceId -like 'USB\\VID_28DE&PID_1304\\*'}).Count"], { timeout: 8000, windowsHide: true });
      const count = Number(stdout.trim());
      return Number.isFinite(count) ? count : null;
    }
    const devices = await fs.readdir('/sys/bus/usb/devices');
    const matches = await Promise.all(devices.map(async d => {
      try { const [v, p] = await Promise.all(['idVendor', 'idProduct'].map(f => fs.readFile(`/sys/bus/usb/devices/${d}/${f}`, 'utf8'))); return v.trim() === '28de' && p.trim() === '1304'; } catch { return false; }
    }));
    return matches.filter(Boolean).length;
  } catch { return null; }
}
async function linuxControllerSerial(productId, root = '/sys/bus/usb/devices') {
  if (![0x1301,0x1302,0x1303,0x1205].includes(productId)) return null;
  const matches = [];
  for (const name of await fs.readdir(root)) {
    const folder = path.join(root, name);
    try {
      const [vendor, product] = await Promise.all(['idVendor','idProduct'].map(f => fs.readFile(path.join(folder,f),'utf8')));
      if (vendor.trim().toLowerCase() !== '28de' || parseInt(product.trim(),16) !== productId) continue;
      let serial = '';
      try { serial = (await fs.readFile(path.join(folder,'serial'),'utf8')).trim(); } catch {}
      matches.push(serial);
    } catch {}
  }
  return matches.length === 1 && /^[A-Z0-9]{1,16}$/.test(matches[0]) ? matches[0] : null;
}
function bootloaderMissing(error, platform = process.platform) {
  return ['ENOENT','ENODEV','ENXIO'].includes(error.code) ||
    (platform === 'win32' && error.code === 'EINVAL' && error.syscall === 'stat');
}
function canConfirmReboot(error, progress, platform = process.platform) {
  return ['EIO', 'ENODEV', 'ENOENT', 'ENXIO'].includes(error.code) ||
    (platform === 'win32' && progress === 100 && error.code === 'UNKNOWN' && error.syscall === 'fsync');
}
function friendlyError(error, platform = process.platform) {
  if (['EACCES', 'EPERM'].includes(error.code)) return platform === 'darwin'
    ? 'macOS blocked access. Enable Removable Volumes for Couchside OpenPuck Flasher in System Settings → Privacy & Security → Files and Folders, then reopen the app.'
    : platform === 'linux' ? 'The board is not writable. Mount it through your file manager as your current user, then retry.' : 'Windows blocked the write. Close any program using the board and check drive access, then retry.';
  if (error.code === 'EROFS') return 'The board is mounted read-only. Reconnect it in bootloader mode and retry.';
  if (error.code === 'ENOSPC') return 'The board reported no space. Reconnect it in bootloader mode; do not format the drive.';
  return error.message || String(error);
}
async function fetchBytes(url, limit = 4000000) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Couchside-OpenPuck-Flasher' }, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}). Check your connection and retry.`);
  let size = 0; const parts = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Download exceeds the allowed size.');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}
async function firmware(mode, cache, localFile, log) {
  if (mode === 'local') {
    if (!localFile) throw new Error('Choose a local UF2 file first.');
    if ((await fs.stat(localFile)).size > 4000000) throw new Error('Firmware file is too large.');
    const data = await fs.readFile(localFile); verify(data); return { data, name: path.basename(localFile) };
  }
  let asset = PIN;
  if (mode === 'latest') {
    const release = JSON.parse((await fetchBytes('https://api.github.com/repos/emerytech/openpuck/releases/latest', 2000000)).toString());
    const a = release.assets?.find(a => /^OpenPuck-[\w.-]+-standard\.uf2$/.test(a.name));
    if (!a || !a.browser_download_url.startsWith('https://github.com/emerytech/openpuck/releases/download/')) throw new Error('No supported firmware found in the latest release.');
    asset = { name: a.name, url: a.browser_download_url, sha: a.digest?.startsWith('sha256:') ? a.digest.slice(7) : undefined };
  }
  await fs.mkdir(cache, { recursive: true });
  const cached = path.join(cache, asset.name);
  try { const data = await fs.readFile(cached); verify(data, asset.sha); log(`Verified cached ${asset.name}`); return { data, name: asset.name }; } catch {}
  log(`Downloading ${asset.name}`);
  const data = await fetchBytes(asset.url); verify(data, asset.sha);
  await fs.writeFile(cached + '.tmp', data); await fs.rename(cached + '.tmp', cached);
  return { data, name: asset.name };
}
async function writeFirmware(board, data, progress) {
  verify(data);
  const current = await identify(board.id);
  if (current.device !== board.device || current.info !== board.info) throw new Error('The connected board changed. Select it again.');
  // Exclusive creation avoids following an existing file/symlink on removable media.
  const target = path.join(board.id, `CS${crypto.randomBytes(3).toString('hex').toUpperCase()}.UF2`);
  const file = await fs.open(target, 'wx');
  let written = 0;
  try {
    while (written < data.length) {
      const { bytesWritten } = await file.write(data, written, Math.min(16384, data.length - written), written);
      if (!bytesWritten) throw new Error('The board stopped accepting firmware.');
      // Reboot confirmation trusts 100%. A single pending block must leave it below that.
      written += bytesWritten; progress(Math.floor(written / data.length * 100));
    }
    await file.sync();
  } finally { await file.close().catch(() => {}); }
}
module.exports = { linuxControllerSerial, bootloaderMissing, canConfirmReboot, PIN, verify, parseLinuxMounts, identify, discover, puckCount, friendlyError, firmware, writeFirmware, delay };
