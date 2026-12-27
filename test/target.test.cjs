const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { serialFor, windowsScript, macId, linuxId, eligible, verified } = require('../desktop/target.cjs');
const { canConfirmReboot } = require('../desktop/core.cjs');

const id = 'F000000AB00ABCD4', serial = 'FXB99602ABCDE';
const drive = { deviceId: id, serial };
const different = { deviceId: '0000000000000001', serial: 'FXB9960200001' };
test('USB bootloader DEVICEID maps to the firmware serial, preserving leading zeroes', () => {
  assert.equal(serialFor(id.toLowerCase()), serial);
  assert.equal(serialFor(different.deviceId), different.serial);
  for (const value of [null, '', serial, 'F000000AB00ABCD', 'F000000AB00ABCD4F', 'G000000AB00ABCD4']) assert.throws(() => serialFor(value));
});
test('target binding survives USB order changes and blocks unknown or ambiguous serials', () => {
  for (const boards of [[drive,different], [different,drive]]) assert.deepEqual(eligible(boards, serial), [drive]);
  assert.deepEqual(eligible([different], serial), []);
  assert.deepEqual(eligible([{ ...drive, deviceId: different.deviceId }], serial), []);
  assert.deepEqual(eligible([{},drive,{ ...drive, deviceId: '0000000AB00ABCD4' }], serial), []);
});
test('Windows identifies the removable drive via disk and USB parent', () => {
  assert.match(windowsScript('G:\\'),/DeviceID='G:'/);
  assert.match(windowsScript('G:\\'),/DEVPKEY_Device_Parent/);
  for (const value of ['G:', 'G:\\abc', '/media/NICENANO']) assert.throws(() => windowsScript(value));
});
test('macOS resolves the exact BSD disk, skipping hubs and sibling devices', () => {
  const info = '<key>DeviceIdentifier</key>\n <string>disk11s1</string>';
  const registry = `+-o Hub <class IOUSBHostDevice, id 1>
  | "USB Serial Number" = "0000000000000000"
  +-o Boot <class IOUSBHostDevice, id 2>
  | | "USB Serial Number" = "${id}"
  | +-o Disk <class IOMedia, id 3>
  |    "BSD Name" = "disk11s1"
  +-o Sibling <class IOUSBHostDevice, id 4>
    | "USB Serial Number" = "0000000000000001"
    +-o Disk <class IOMedia, id 5>
       "BSD Name" = "disk11s11"`;
  assert.equal(macId(info, registry), id);
  assert.throws(() => macId(info, registry.replace(id,'')));
  assert.throws(() => macId(info, registry.replace('disk11s11','disk11s1')));
  assert.throws(() => macId(info, registry.replace('disk11s1"', 'disk11s2"')));
});
test('Linux matches the exact escaped mount and refuses to use a hub serial', {skip: process.platform === 'win32'}, async t => {
  const sys = await fs.mkdtemp(path.join(os.tmpdir(), 'openpuck-dfu-'));
  t.after(() => fs.rm(sys, { recursive: true, force: true }));
  const disk = path.join(sys, 'hub', 'board');
  await fs.mkdir(path.join(disk, 'disk'), { recursive: true });
  await fs.symlink(path.join(disk, 'disk'), path.join(sys, '8:17'));
  for (const dir of [path.dirname(disk), disk]) {
    for (const key of ['idVendor','idProduct']) await fs.writeFile(path.join(dir, key), '239a');
  }
  await fs.writeFile(path.join(path.dirname(disk), 'serial'), '0000000000000001');
  const text = '1 2 8:17 / /media/BOOT\\040ONE rw - vfat /dev/sdb1 rw\n';
  await assert.rejects(linuxId('/media/BOOT ONE', text, sys));
  await fs.writeFile(path.join(disk, 'serial'), id.toLowerCase() + '\n');
  assert.equal(await linuxId('/media/BOOT ONE', text, sys), id);
  await assert.rejects(linuxId('/media/BOOT', text, sys));
  await assert.rejects(linuxId('/media/BOOT ONE', text + text, sys));
});
test('a clean live status from this receiver and build is mandatory to confirm a flash', () => {
  const good = { serial, build: '0.9.41', dirty: false };
  assert.equal(verified(serial, 'v0.9.41', good), true);
  for (const report of [null, { ...good, dirty: true }, { ...good, build: '0.9.40' }, { ...good, serial: different.serial }]) {
    assert.equal(verified(serial, '0.9.41', report), false);
  }
  assert.equal(verified(serial, undefined, good), false);
  assert.equal(canConfirmReboot({code:'EIO',syscall:'fsync'},99), false);
  assert.equal(canConfirmReboot({code:'EIO',syscall:'write'},100), false);
  assert.equal(canConfirmReboot({code:'EIO',syscall:'fsync'},100), true);
});
