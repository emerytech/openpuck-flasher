const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectRelease, check, releasePage } = require('../desktop/utility-update.cjs');

const build = (tag, asset = 'Windows-x64.exe') => ({
  tag_name: 'v' + tag, draft: false, prerelease: tag.includes('-'),
  published_at: '2026-12-01T12:00:00Z',
  assets: ['Couchside-OpenPuck-' + asset, 'SHA256SUMS.txt'].map(name => ({name, state:'uploaded', size:1400})),
});
const choose = (rows, installed = '2.0.0-beta.2') => selectRelease(rows, installed, 'win32', 'x64');
test('compare numerically, include previews only on preview installs, never offer repeats or downgrades', () => {
  const rows = ['2.0.0-beta.3','2.0.0-beta.10','2.0.0-beta.2'].map(x=>build(x));
  assert.equal(choose(rows), '2.0.0-beta.10');
  assert.equal(choose(rows, '2.0.0-beta.10'), undefined);
  rows.push(build('2.0.0'));
  assert.equal(choose(rows), '2.0.0');
  rows.push(build('3.0.0-beta.1'), build('2.0.1'));
  assert.equal(choose(rows, '2.0.0'), '2.0.1');
  assert.equal(choose(rows, '2.0.1'), undefined);
});
test('skip malformed, unpublished, incomplete and mismatched builds', () => {
  const newer = build('3.0.0');
  const rows = [null, {}, {...newer, draft:true}, {...newer, published_at:null},
    {...newer, prerelease:true}, {...newer, assets:[newer.assets[0]]},
    {...newer, assets:[{...newer.assets[0],state:'new'},newer.assets[1]]},
    build('9.0.0-beta.01'),build('9.0.0/../bad'),build('9.0.0?query'),build('9.0.0-alpha.2'),
    build('22.0.0','Linux-x64.AppImage'),build('2.0.0-beta.1')];
  assert.equal(choose(rows),undefined);
  assert.throws(()=>choose({message:'denied'}));
  assert.throws(()=>choose([newer],'dev'));
  assert.equal(choose([newer,...rows]),'3.0.0');
});
test('assets match the running architecture and only open a fixed GitHub release page', () => {
  for (const [os, arch, suffix] of [['darwin','arm64','macOS-Apple-Silicon.dmg'], ['darwin','x64','macOS-Intel.dmg'],['linux','x64','Linux-x64.AppImage']]) {
    const row = {...build('2.0.1',suffix),html_url:'https://example.invalid/'};
    const result = selectRelease([row,build('2.1.0')],'2.0.0',os,arch);
    assert.equal(result,'2.0.1');
    assert.equal(releasePage(result),'https://github.com/emerytech/openpuck-flasher/releases/tag/v2.0.1');
  }
  assert.throws(()=>releasePage('https://example.invalid'));
  assert.throws(()=>releasePage('2.3.4#foo'));
});
test('bounded, version-independent public lookup with network failures kept distinct from current', async t => {
  let reply;
  t.mock.method(globalThis,'fetch',async (url, options) => {
    assert.equal(url,'https://api.github.com/repos/emerytech/openpuck-flasher/releases?per_page=30');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal);
    return reply;
  });
  for (reply of [new Response('[]',{status:403}),new Response('bad'), new Response(' '.repeat(2000001)+'[]')])
    await assert.rejects(check('1.2.3','win32','x64'));
  reply = Response.json([build('2.0.0')]);
  assert.equal(await check('1.2.3','win32','x64'),'2.0.0');
});
