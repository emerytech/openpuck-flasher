const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { verify, identify: identifyVolume, writeFirmware: writeBoard, friendlyError, parseLinuxMounts } = require('../desktop/core.cjs');
const { parseStatus, compareVersions, Frames } = require('../desktop/ui/protocol.js');
const id = '0A0B0C0D10203040';
async function identify(root) { return {...await identifyVolume(root), deviceId: id}; }
function writeFirmware(board, data, progress) { return writeBoard(board, data, progress, async () => id); }
function uf2(count = 600) {
  const data = Buffer.alloc(count * 512);
  for (let i=0;i<count;i++) { const b=data.subarray(i*512,(i+1)*512); [0x0a324655,0x9e5d5157,0x2000,0x26000+i*256,256,i,count,0xada52840].forEach((n,j)=>b.writeUInt32LE(n,j*4)); b.writeUInt32LE(0x0ab16f30,508); }
  return data;
}
test('full UF2 validation accepts nRF52840 app and computes hash',()=>assert.match(verify(uf2()),/^[0-9a-f]{64}$/));
for (const [name, offset, value] of [['overlapping flash address',512+12,0x26000],['wrong family',28,0],['late corrupt magic',512,0],['duplicate block number',512+20,0],['inconsistent count',24,601],['bootloader write',12,0xf4000],['settings write',12,0xed000],['invalid size',16,512],['unknown flags',8,0x2001]]) test(`reject ${name}`,()=>{const b=uf2();b.writeUInt32LE(value,offset);assert.throws(()=>verify(b));});
test('reject truncated image and wrong checksum',()=>{assert.throws(()=>verify(uf2().subarray(0,-512))); assert.throws(()=>verify(uf2(),'bad'));});
test('Linux mount escaping',()=>assert.deepEqual(parseLinuxMounts('/dev/sda /media/user/NICE\\040NANO vfat rw 0 0\n'),['/media/user/NICE NANO']));
test('permission errors are actionable on each platform',()=>{for(const platform of ['darwin','win32','linux']) assert.match(friendlyError({code:'EACCES'},platform),/access|Access|writable/); assert.match(friendlyError({code:'EACCES'},'darwin'),/Removable Volumes/);});
async function boardFixture(t) { const root=await fs.mkdtemp(path.join(os.tmpdir(),'openpuck-test-'));const real=await fs.realpath(root); t.after(()=>fs.rm(root,{recursive:true,force:true})); await fs.writeFile(path.join(real,'INFO_UF2.TXT'),'UF2 Bootloader 0.6.0\nModel: nice!nano\nBoard-ID: nRF52840-nicenano\n');return real; }
test('fake bootloader write preserves exact bytes and reports progress',async t=>{const root=await boardFixture(t),board=await identify(root),data=uf2(),progress=[]; await writeFirmware(board,data,n=>progress.push(n));const file=(await fs.readdir(root)).find(n=>n.startsWith('CS'));assert.deepEqual(await fs.readFile(path.join(root,file)),data);assert.equal(progress.at(-1),100);});
test('the last UF2 block must be written before reboot can count as success', async t => {
  const root = await boardFixture(t), board = await identify(root), progress = [];
  // 19 full chunks of 32 blocks, then one final block. The partial total rounds to 100%.
  await writeFirmware(board, uf2(609), n => progress.push(n));
  assert.equal(progress.at(-2), 99);
  assert.equal(progress.at(-1), 100);
  assert.equal(progress.filter(n => n === 100).length, 1);
});
test('changed board is rejected before writing',async t=>{const root=await boardFixture(t),board=await identify(root);await fs.appendFile(path.join(root,'INFO_UF2.TXT'),'changed');await assert.rejects(writeFirmware(board,uf2(),()=>{}),/changed/);assert.equal((await fs.readdir(root)).length,1);});
test('symlink marker rejected',async t=>{const root=await boardFixture(t);await fs.rename(path.join(root,'INFO_UF2.TXT'),path.join(root,'info'));await fs.symlink(path.join(root,'info'),path.join(root,'INFO_UF2.TXT'));await assert.rejects(identify(root));});
function payload(){const p=new Uint8Array(195);p[0]=22;p[11]=1;p[12]=250;p[15]=90;p.set(new TextEncoder().encode('0.9.40'),39);p[61]=1;p[62]=75;p[63]=45;return p;}
test('status offsets decode build, rate, and each slot',()=>{const s=parseStatus(payload());assert.equal(s.build,'0.9.40');assert.equal(s.reports,250);assert.deepEqual(s.slots[0],{slot:1,connected:true,battery:75,rssi:-45});});
test('fragmented and coalesced status frames',()=>{const frame=new Uint8Array([0xa5,195,...payload()]),f=new Frames();assert.equal(f.push(frame.slice(0,64)).length,0);assert.equal(f.push(frame.slice(64)).length,1);assert.equal(f.push(new Uint8Array([...frame,...frame])).length,2);});
test('unknown and development versions never suggest an automatic downgrade',()=>{assert.equal(compareVersions('abcdef','0.9.41'),'unknown');assert.equal(compareVersions('0.9.40','0.9.41',true),'unknown');assert.equal(compareVersions('0.9.40','0.9.41'),'older');assert.equal(compareVersions('0.10.0','0.9.41'),'newer');assert.equal(compareVersions('v0.9.40','0.9.40'),'current');assert.equal(compareVersions('0.9.40-beta','0.9.40'),'unknown');});

 test('Windows final fsync disconnect requires a complete transfer before confirmation', () => {
  const { canConfirmReboot } = require('../desktop/core.cjs');
  const e = {code:'UNKNOWN',syscall:'fsync'};
  assert.equal(canConfirmReboot(e,100,'win32'),true);
  assert.equal(canConfirmReboot(e,99,'win32'),false);
  assert.equal(canConfirmReboot({...e,syscall:'write'},100,'win32'),false);
  assert.equal(canConfirmReboot({...e,code:'EACCES'},100,'win32'),false);
  assert.equal(canConfirmReboot(e,100,'darwin'),false);
});

test('Windows missing-volume stat result does not hide permission or write errors', () => {
  const { bootloaderMissing } = require('../desktop/core.cjs');
  assert.equal(bootloaderMissing({code:'EINVAL',syscall:'stat'},'win32'),true);
  assert.equal(bootloaderMissing({code:'EINVAL',syscall:'write'},'win32'),false);
  assert.equal(bootloaderMissing({code:'EACCES',syscall:'stat'},'win32'),false);
  assert.equal(bootloaderMissing({code:'EINVAL',syscall:'stat'},'linux'),false);
});

test('Linux HID serial fallback requires exactly one matching USB controller', async t => {
  const {linuxControllerSerial} = require('../desktop/core.cjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'openpuck-usb-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const add=async(name,product,serial)=>{const d=path.join(root,name);await fs.mkdir(d);await fs.writeFile(path.join(d,'idVendor'),'28de\n');await fs.writeFile(path.join(d,'idProduct'),product);if(serial!==null)await fs.writeFile(path.join(d,'serial'),serial);};
  await add('1-1','1304','PUCK');await add('2-1','1302','CTRL123\n');
  assert.equal(await linuxControllerSerial(0x1302,root),'CTRL123');
  assert.equal(await linuxControllerSerial(0x1304,root),null);
  await add('3-1','1302',null);
  assert.equal(await linuxControllerSerial(0x1302,root),null);
});

test('a different USB serial at the same mount is refused before writing', async t => {
  const root = await boardFixture(t), board = await identify(root);
  await assert.rejects(writeBoard(board, uf2(), () => {}, async () => '0B0B0C0D10203040'), /changed/);
  await assert.rejects(writeBoard(await identifyVolume(root), uf2(), () => {}), /changed/);
  assert.deepEqual(await fs.readdir(root), ['INFO_UF2.TXT']);
});
