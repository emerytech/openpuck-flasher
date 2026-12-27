const fs = require('node:fs/promises');
const path = require('node:path');
const run = require('node:util').promisify(require('node:child_process').execFile);

function deviceId(text) {
  const id = String(text).trim().toUpperCase();
  if (!/^[0-9A-F]{16}$/.test(id)) throw new Error('Cannot identify the bootloader. Reconnect it and retry.');
  return id;
}

// nRF52 UF2 exposes both DEVICEID words. Match the Steam serial in OpenPuck/identity.cpp.
function serialFor(id) {
  id = deviceId(id);
  const suffix = (parseInt(id.slice(0, 8), 16) ^ parseInt(id.slice(8), 16)) & 0xfffff;
  return 'FXB99602' + suffix.toString(16).toUpperCase().padStart(5, '0');
}

function powerShell() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function windowsScript(root) {
  if (!/^[a-z]:\\$/i.test(root)) throw new Error('Expected a removable drive letter.');
  // Follow the selected USBSTOR disk past at most one composite MI_nn interface.
  return String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$drive = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='@DRIVE@:'"
$disks = @($drive | Get-CimAssociatedInstance -Association Win32_LogicalDiskToPartition |
    Get-CimAssociatedInstance -Association Win32_DiskDriveToDiskPartition)
if ($disks.Count -ne 1 -or $disks[0].PNPDeviceID -notlike 'USBSTOR\*') { exit 1 }
$id = $disks[0].PNPDeviceID
for ($i=0; $i -lt 2; $i++) {
    $id = (Get-PnpDeviceProperty -InstanceId $id -KeyName DEVPKEY_Device_Parent).Data
    if ($id -match '^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}\\([0-9A-F]{16})$') {
        $Matches[1]; exit 0
    }
    if ($id -notmatch '^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}&MI_[0-9A-F]{2}\\') { break }
}
exit 1
`.replace('@DRIVE@', root[0]);
}

async function linuxId(root, mountInfo, sys = '/sys/dev/block') {
  const entries = mountInfo.split('\n').map(line => line.split(' ')).filter(fields =>
    fields[4]?.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))) === root);
  if (entries.length !== 1 || !/^\d+:\d+$/.test(entries[0][2]) || entries[0][3] !== '/') throw new Error('Expected one mounted drive.');
  let parent = await fs.realpath(path.join(sys, entries[0][2]));
  while (parent !== '/') {
    const names = await fs.readdir(parent);
    if (names.includes('idVendor') && names.includes('idProduct')) return deviceId(await fs.readFile(path.join(parent, 'serial'), 'ascii'));
    parent = path.dirname(parent);
  }
  throw new Error('Cannot locate the USB drive.');
}

// ioreg -r can include the same device below its hub and again as a root.
// Match the exact mounted BSD disk to its nearest USB ancestor, never a sibling.
function macId(info, registry) {
  const disk = info.match(/<key>DeviceIdentifier<\/key>\s*<string>(disk\d+(?:s\d+)?)<\/string>/)?.[1];
  if (!disk) throw new Error('Expected a mounted USB disk.');
  const stack = [], ids = new Set();
  for (const line of registry.split('\n')) {
    const node = /^([ |]*)\+-o /.exec(line);
    if (node) {
      while (stack.length && stack.at(-1).depth >= node[1].length) stack.pop();
      stack.push({ depth: node[1].length, usb: /<class (?:IOUSBHostDevice|IOUSBDevice)\b/.test(line) });
    } else if (stack.length) {
      const serial = /"USB Serial Number" = "([^"]+)"/.exec(line);
      if (serial && stack.at(-1).usb) stack.at(-1).serial = serial[1];
      if (line.includes('"BSD Name" = "' + disk + '"')) ids.add(deviceId(stack.findLast(n => n.usb)?.serial));
    }
  }
  if (ids.size !== 1) throw new Error('Cannot identify the bootloader disk.');
  return [...ids][0];
}

async function readId(root) {
  const opts = { timeout: 8000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 };
  try {
    if (process.platform === 'win32') {
      const store = require('./store.cjs');
      if (store.packaged) return deviceId(await store.id(root));
      return deviceId((await run(powerShell(), ['-NoProfile', '-NonInteractive', '-Command', windowsScript(root)], opts)).stdout);
    }
    if (process.platform === 'darwin') {
      const info = await run('/usr/sbin/diskutil', ['info', '-plist', root], opts);
      const registry = await run('/usr/sbin/ioreg', ['-p', 'IOService', '-r', '-c', 'IOUSBHostDevice', '-l', '-w', '0'], opts);
      return macId(info.stdout, registry.stdout);
    }
    return await linuxId(root, await fs.readFile('/proc/self/mountinfo', 'utf8'));
  } catch {
    throw new Error('Cannot identify this USB bootloader. Reconnect the board and mount its drive.');
  }
}

function eligible(boards, target) {
  return boards.filter(b => b.deviceId && b.serial === serialFor(b.deviceId) && (!target || b.serial === target)
    && boards.filter(other => other.serial === b.serial).length === 1);
}

function verified(serial, version, report) {
  return !!version && report?.serial === serial && report.dirty === false &&
    !!report.build && report.build.replace(/^v/, '') === version.replace(/^v/, '');
}

module.exports = { serialFor, powerShell, windowsScript, linuxId, macId, readId, eligible, verified };
