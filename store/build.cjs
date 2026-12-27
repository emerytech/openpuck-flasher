// Build from the source tree on Windows. Never run an installer, sign or submit.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { manifest, rehearsal } = require('./manifest.cjs');
const { build, Platform, Arch } = require('electron-builder');
const asar = require('@electron/asar');
const sharp = require('sharp');

const root = path.dirname(__dirname);
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit', windowsHide: true });
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const list = dir => fs.readdirSync(dir, {recursive:true}).filter(n => fs.statSync(path.join(dir,n)).isFile()).sort();

function makeAppx() {
  const bin = path.join(process.env['ProgramFiles(x86)'], 'Windows Kits', '10', 'bin');
  const sdk = fs.readdirSync(bin).filter(n => /^10\.0\.\d+\.0$/.test(n))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map(n => path.join(bin,n,'x64','makeappx.exe')).find(fs.existsSync);
  if (!sdk) throw new Error('Install the Windows SDK for x64.');
  return sdk;
}

async function prepare(dir, xml) {
  const files = path.join(dir, 'files');
  const app = path.join(files, 'app');
  const assets = path.join(files, 'Assets');
  fs.mkdirSync(assets, {recursive:true});
  fs.writeFileSync(path.join(files,'AppxManifest.xml'), xml);
  for (const size of [44,50,150]) {
    const name = size === 50 ? 'StoreLogo' : `Square${size}x${size}Logo`;
    await sharp(path.join(root, 'desktop/assets/icon.png')).resize(size).png().toFile(path.join(assets, name+'.png'));
  }
  const output = path.join(dir, 'electron');
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  await build({
    projectDir: root, targets: Platform.WINDOWS.createTarget('dir', Arch.x64), publish: 'never',
    config: {
      extends: null, appId: 'tv.couchside.openpuck.store',
      productName: 'Couchside OpenPuck Flasher',
      directories: { output }, icon: 'desktop/assets/icon.png',
      files: ['desktop/**/*', 'package.json', 'docs/STORE-PRIVACY.md'],
      extraMetadata: { couchsideStore: true },
      win: { target: 'dir' },
    }
  });
  fs.cpSync(path.join(output,'win-unpacked'), app, {recursive:true,errorOnExist:true,force:false});
  const resources = path.join(app,'resources');
  run(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(__dirname,'usb/build.ps1'),'-OutDir',resources]);
  for (const file of ['Couchside OpenPuck Flasher.exe','resources/StoreUsb.exe','resources/app.asar','LICENSE.electron.txt','LICENSES.chromium.html']) {
    if (!fs.statSync(path.join(app,file)).size) throw new Error('Empty payload '+file);
  }
  if (list(app).some(n => /(^|[\\/])(elevate\.exe|app-update\.yml)$|\.(ps1|cmd|pfx|pem)$/i.test(n)))
    throw new Error('Unexpected tool or credential in Store payload.');
  const archive = path.join(resources, 'app.asar');
  if (JSON.parse(asar.extractFile(archive, 'package.json')).couchsideStore !== true) throw new Error('Store flag missing');
  for (const n of ['docs/STORE-PRIVACY.md', ...list(path.join(root,'desktop')).map(f => path.join('desktop',f))]) {
    if (!asar.extractFile(archive, path.normalize(n)).equals(fs.readFileSync(path.join(root,n)))) throw new Error('Unexpected packaged source '+n);
  }
  return files;
}

async function main(args) {
  const test = args.length === 1 && args[0] === '--test';
  if (!test && (args.length !== 2 || args[0] !== '--identity'))
    throw new Error('Use --test for a rehearsal or --identity <path-to-json> for Partner Center.');
  const identity = test ? rehearsal : JSON.parse(fs.readFileSync(args[1], 'utf8'));
  const xml = manifest(identity, test);
  if (process.platform !== 'win32') throw new Error('Run on a Windows x64 build host.');
  const tool = makeAppx();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'OpenPuck-'));
  try {
    const files = await prepare(tmp, xml);
    const name = `OpenPuck-${test ? 'TEST-ONLY' : 'Store'}-${identity.version}-x64.msix`;
    const file = path.join(tmp, name);
    const unpack = path.join(tmp, 'check');
    run(tool, ['pack','/d',files,'/p',file,'/h','SHA256']);
    run(tool, ['unpack','/p',file,'/d',unpack]);
    const payload = list(files);
    for (const n of payload) {
      if (sha(path.join(files,n)) !== sha(path.join(unpack,n))) throw new Error('MSIX round trip failed for '+n);
    }
    // Exercise the actual extracted helper across abrupt and normal exits.
    const electron = require('electron');
    const fixture = [path.join(root, 'test/windows-storage.cjs'), '--user-data-dir=' + path.join(tmp, 'QA Profile'),
      '--helper=' + path.join(unpack, 'app/resources/StoreUsb.exe')];
    run(electron, [...fixture, '--create-fixture']);
    run(electron, fixture);
    const dest = path.join(root, 'dist', test ? 'store-test' : 'store');
    fs.mkdirSync(dest,{recursive:true});
    const hash = sha(file);
    fs.copyFileSync(file, path.join(dest,name));
    fs.writeFileSync(path.join(dest,name+'.sha256'), hash+'  '+name+'\n');
    console.log(`Verified ${payload.length} files. ${name} SHA256 ${hash}`);
    if (test) console.log('Test identity only. Do not submit or distribute.');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
main(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
