const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { manifest, rehearsal } = require('../store/manifest.cjs');
const store = require('../desktop/store.cjs');
const { pending } = require('../desktop/swap.cjs');

test('MSIX product identity is explicit and rehearsal packages are unmistakable', () => {
  assert.throws(() => manifest(rehearsal), /test identity/);
  const xml = manifest(rehearsal, true);
  assert.match(xml, /packaging test/);
  assert.match(xml, /TrustLevel="mediumIL"/);
  assert.match(xml, /runFullTrust/);
  assert.doesNotMatch(xml, /allowElevation|\.ps1|<Extensions/);
  const fields = {name:'Company.App', publisher:'CN=Company', publisherDisplayName:'A & B', version:'2.1.0.0'};
  assert.match(manifest(fields), /A &amp; B/);
  assert.doesNotMatch(manifest(fields), /packaging test/i);
  for (const bad of [{version:'0.0.0.0'}, {version:'1.2.3.1'}, {version:'1.65536.0.0'},
    {version:'1.2.3-beta.1'}, {name:'A <x>'}, {name:'unsafe/path'}, {publisher:'wrong'}, {publisherDisplayName:''}, {extra:'unexpected'}])
    assert.throws(() => manifest({...fields,...bad}));
});

test('restrict package profile and drive discovery to the native helper contract', () => {
  const local = 'C:\\Users\\Tester\\AppData\\Local';
  const family = 'Couchside.Test_0123456789abc';
  assert.equal(store.profile(local,family), local+'\\Packages\\'+family+'\\LocalState\\Couchside OpenPuck');
  for (const f of ['', '..', 'bad\\name_0123456789abc', 'A_B']) assert.throws(() => store.profile(local,f));
  assert.throws(() => store.profile('relative',family));
  assert.deepEqual(store.drives('E:\\\r\nF:\\\r\n'), ['E:\\','F:\\']);
  assert.deepEqual(store.drives(''), []);
  assert.throws(() => store.drives('E:\\bad'));
  assert.equal(store.packaged,false);
});

test('encrypted swaps persist only protected bytes, restore the exact midpoint and clear', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'store-pair-'));
  t.after(() => fs.rm(dir,{force:true,recursive:true}));
  const serial = 'TESTPAD';
  const records = [Array(24).fill(11),Array(24).fill(22)];
  const save = { serial, target: 1, records, action:'save' };
  const read = { serial, records:[records[0],records[0]], action:'read' };
  let memory;
  const protection = store.protection('fixture', async (exe, verb, data) => {
    assert.equal(exe, 'fixture');
    if (verb === 'protect') { memory=data; return Buffer.from('opaque'); }
    assert.equal(verb,'unprotect');
    assert.equal(data.toString(),'opaque');
    return memory;
  });
  const unavailable = async () => { throw new Error('private data'); };
  for (const bad of [unavailable, async()=>null, async()=>Buffer.alloc(0), async()=>Buffer.alloc(131073)]) {
    await assert.rejects(pending(dir,save,store.protection('fixture',bad)),/could not protect/);
    assert.deepEqual(await fs.readdir(dir),[]);
  }
  await pending(dir,save,protection);
  const [name] = await fs.readdir(dir);
  assert.match(name,/^pending-swap-[a-f0-9]{64}\.encrypted$/);
  assert.equal(await fs.readFile(path.join(dir,name),'utf8'),'opaque');
  await assert.rejects(pending(dir,read,store.protection('fixture',unavailable)), /Cannot open/);
  assert.equal(await pending(dir,{...read,serial:'OTHER'},protection),null);
  assert.equal(await pending(dir,{...read,records:[records[1],records[1]]},protection),null);
  assert.deepEqual(await pending(dir,read,protection), {target:1,record:records[1]});
  await pending(dir,{action:'clear',serial},protection);
  assert.deepEqual(await fs.readdir(dir),[]);
});
