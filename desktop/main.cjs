const { app, shell, BrowserWindow, ipcMain, dialog, clipboard, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const core = require('./core.cjs');
const target = require('./target.cjs');
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let win, localFile, hidSelection, pairing = false, busy = false, scanning = false;
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
let state = { boards: [], phase: 'idle', progress: 0, count: 0, log: [], auto: false, mode: 'latest', selected: '', platform: process.platform, version: app.getVersion() };
const attempted = new Set();
const uiURL = pathToFileURL(path.join(__dirname, 'ui/index.html')).href;
function emit() { if (win && !win.isDestroyed()) win.webContents.send('state', state); }
function log(message) { state.log.push({ time: new Date().toLocaleTimeString(), message }); state.log = state.log.slice(-200); emit(); }
function selection() {
  const valid = target.eligible(state.boards, state.target);
  if (!valid.some(b => b.deviceId === state.selected)) state.selected = valid.length === 1 ? valid[0].deviceId : '';
  state.scanError = state.boards.some(b => !b.deviceId) ? 'Cannot identify a bootloader drive. Reconnect and mount it to enable writing.' :
    state.boards.length && !valid.length ? 'No unique matching receiver. Check your selected board and disconnect any others.' : '';
}
async function scan() {
  if (scanning || busy || pairing) return;
  scanning = true;
  try {
    const boards = await core.discover();
    if (busy || pairing) return;
    const previous = new Set(state.boards.map(b => b.deviceId));
    state.boards = boards;
    if (boards.some(b => !previous.has(b.deviceId))) { state.phase = 'idle'; state.error = ''; state.progress = 0; }
    selection();
    emit();
    if (state.auto && boards.length === 1 && state.selected && !attempted.has(state.selected)) await flash(state.selected);
  } catch (e) { state.boards = []; state.selected = ''; state.scanError = core.friendlyError(e); emit(); }
  finally { scanning = false; }
}
// Ask the trusted inspector for a fresh WebUSB inventory or build report.
// USB device counts alone cannot identify the receiver that just rebooted.
let challenge, nextId = 0;
function probe(serial, inspect) {
  return new Promise(resolve => {
    const id = ++nextId;
    const finish = report => { clearTimeout(timer); challenge = null; resolve(report); };
    const timer = setTimeout(() => finish(null), 2500);
    challenge = { id, finish };
    win.webContents.send('probe', { id, serial, inspect });
  });
}
async function flash(expectedId) {
  if (busy || pairing) return;
  const board = target.eligible(state.boards, state.target).find(b => b.deviceId === expectedId && expectedId === state.selected);
  if (!board) throw new Error('Select a connected bootloader board.');
  busy = true; attempted.add(expectedId);
  state.phase = 'preparing'; state.progress = 0; state.error = ''; emit();
  try {
    const fw = await core.firmware(state.mode, path.join(app.getPath('userData'), 'firmware'), localFile, log);
    const before = await probe(board.serial, false);
    if (before?.matches !== 0) throw new Error('Cannot isolate the selected receiver. Disconnect any other pucks and retry.');
    state.phase = 'writing'; log(`Writing ${fw.name} to ${board.serial} on ${board.id}`);
    try { await core.writeFirmware(board, fw.data, n => { state.progress = n; emit(); }); }
    catch (e) {
      if (!core.canConfirmReboot(e, state.progress)) throw e;
      log(`Board disconnected during sync (${e.code}). Checking the running firmware…`);
    }
    if (state.progress !== 100) throw new Error('The transfer was incomplete. Reconnect and retry.');
    state.phase = 'confirming'; emit();
    let gone = false;
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      try { await fs.stat(path.join(board.id, 'INFO_UF2.TXT')); gone = false; }
      catch (e) { if (core.bootloaderMissing(e)) gone = true; else throw e; }
      if (gone) {
        if (!fw.version) break;
        const report = await probe(board.serial, true);
        if (target.verified(board.serial, fw.version, report)) {
          state.phase = 'success'; state.count++; state.target = ''; state.selected = '';
          log(`Verified ${board.serial} running OpenPuck ${report.build}.`); return;
        }
        if (report?.build || report?.matches > 1) break;
      }
      await core.delay(700);
    }
    if (!gone) throw new Error('The board is still in bootloader mode. Reconnect it and retry.');
    state.phase = 'unconfirmed'; state.auto = false; state.selected = '';
    log(`Transfer ended. Could not verify ${board.serial} running ${fw.version || 'a local image'}. Use Inspect & test before retrying.`);
  } catch (e) { state.phase = 'error'; state.error = core.friendlyError(e); state.auto = false; log(state.error); }
  finally { busy = false; emit(); }
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame.url !== uiURL) throw new Error('Untrusted request.');
    try { return { value: await fn(...args) }; } catch (e) { return { error: core.friendlyError(e) }; }
  });
}
if (primaryInstance) app.whenReady().then(() => {
  const ses = session.defaultSession;
  const trusted = details => details.requestingUrl?.startsWith(uiURL) || ['file://', 'file:///'].includes(details.securityOrigin);
  ses.setPermissionCheckHandler((contents, permission, origin, details) => contents === win?.webContents && ['usb', 'hid'].includes(permission) && trusted(details));
  ses.setPermissionRequestHandler((contents, permission, callback) => callback(contents === win?.webContents && ['usb', 'hid'].includes(permission)));
  ses.setDevicePermissionHandler(details => details.origin === 'file://' && details.device.vendorId === 0x28de && ((details.deviceType === 'usb' && details.device.productId === 0x1304) || (details.deviceType === 'hid' && [0x1301,0x1302,0x1303,0x1205,0x1304,0x1305].includes(details.device.productId))));
  ses.on('select-hid-device', async (event, details, callback) => {
    event.preventDefault(); hidSelection = null;
    const allowed = details.deviceList.filter(d => d.vendorId === 0x28de &&
      ([0x1304,0x1305].includes(d.productId) || ([0x1301,0x1302,0x1303,0x1205].includes(d.productId) && !/puck|dongle/i.test(d.name))));
    const resolved = await Promise.all(allowed.map(async d => ({...d, serialNumber: d.serialNumber || (process.platform === 'linux' ? await core.linuxControllerSerial(d.productId).catch(()=>null) : null)})));
    // Linux can omit a HID serial. The receiver is identified again via
    // report 2 before use. Keep distinct picker IDs in that case.
    const candidates = resolved.filter(d => d.serialNumber || [0x1304,0x1305].includes(d.productId));
    const devices = [...new Map(candidates.map(d => [d.serialNumber || d.deviceId, d])).values()];
    if (!devices.length) { callback(''); return; }
    let index = 0;
    if (devices.length > 1) index = (await dialog.showMessageBox(win, {message:'Choose a receiver or controller',buttons:[...devices.map(d => `${d.name} · ${d.serialNumber || d.deviceId}`),'Cancel'],cancelId:devices.length})).response;
    const chosen = devices[index];
    if (!chosen) { callback(''); return; }
    hidSelection = {serial:chosen.serialNumber, productId:chosen.productId, name:chosen.name};
    callback(chosen.deviceId);
  });
  ses.on('select-usb-device', async (event, details, callback) => {
    event.preventDefault();
    const devices = details.deviceList.filter(d => d.vendorId === 0x28de && d.productId === 0x1304);
    if (devices.length === 0) { callback(''); return; }
    if (devices.length === 1) { callback(devices[0].deviceId); return; }
    const result = await dialog.showMessageBox(win, { message: 'Choose an OpenPuck', buttons: [...devices.map(d => `${d.productName} · ${d.serialNumber || d.deviceId}`), 'Cancel'], cancelId: devices.length });
    callback(devices[result.response]?.deviceId || '');
  });
  win = new BrowserWindow({ width: 1120, height: 840, minWidth: 760, minHeight: 650, backgroundColor: '#0b1220', title: 'Couchside OpenPuck Flasher', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (url !== uiURL) event.preventDefault(); });
  win.on('close', event => { if (busy || pairing) { event.preventDefault(); log('Wait for the firmware operation to finish before closing.'); } });
  handle('get-state', () => state);
  handle('hid-selection', () => hidSelection);
  handle('pending-swap', async request => {
    if (!pairing) throw new Error('Pairing is not active.');
    return require('./swap.cjs').pending(path.join(app.getPath('userData'), 'pairing-backups'), request);
  });
  handle('pair-backup', async data => {
    if (!pairing) throw new Error('Pairing is not active.');
    const json = JSON.stringify(data, null, 2);
    if (json.length > 20000) throw new Error('Invalid pairing backup.');
    const folder = path.join(app.getPath('userData'), 'pairing-backups');
    await fs.mkdir(folder, {recursive:true});
    await fs.writeFile(path.join(folder, Date.now() + '.json'), json, {flag:'wx',mode:0o600});
    log('Saved original pairing records locally before pairing.');
  });
  handle('pair-lock', value => { if (busy) throw new Error('A flash is in progress.'); pairing = value === true; state.auto = false; emit(); });
  handle('configure', config => {
    if (busy || pairing) throw new Error('Wait for the current device operation to finish.');
    if (['pinned', 'latest', 'local'].includes(config.mode)) state.mode = config.mode;
    if ('target' in config) {
      if (config.target !== null && !/^FXB99602[A-F0-9]{5}$/.test(config.target)) throw new Error('Cannot identify this receiver for a firmware update.');
      state.target = config.target || ''; state.phase = 'idle'; state.auto = false; state.error = '';
      selection();
    }
    if (typeof config.auto === 'boolean') state.auto = !state.target && state.mode !== 'local' && config.auto;
    if (state.mode === 'local') state.auto = false;
    if (target.eligible(state.boards, state.target).some(b => b.deviceId === config.selected)) state.selected = config.selected;
    emit(); return state;
  });
  handle('choose-file', async () => {
    if (busy) return;
    const result = await dialog.showOpenDialog(win, { filters: [{ name: 'UF2 firmware', extensions: ['uf2'] }], properties: ['openFile'] });
    if (!result.canceled) { localFile = result.filePaths[0]; state.localName = path.basename(localFile); state.mode = 'local'; state.auto = false; emit(); }
  });
  handle('flash', flash);
  handle('probe-report', result => { if (challenge && challenge.id === result.id) challenge.finish(result.report); });
  handle('inspect-log', text => { if (typeof text === 'string' && text.length <= 2000) log('Inspect: ' + text); });
  handle('copy-log', () => clipboard.writeText(state.log.map(x => `${x.time} ${x.message}`).join('\n')));
  // Independent from receiver firmware. Store installs use Store updates.
  const updates = require('./utility-update.cjs');
  let available, checking;
  handle('check-utility', () => {
    if (process.windowsStore || require('../package.json').couchsideStore) return { store: true };
    if (!checking) {
      checking = updates.check(app.getVersion()).then(version => {
        available = version;
        return { version };
      }).finally(() => { checking = null; });
    }
    return checking;
  });
  handle('open-utility', async () => {
    if (!available) throw Error('No utility update available.');
    await shell.openExternal(updates.releasePage(available));
  });
  handle('latest-release', async () => {
    const response = await fetch('https://api.github.com/repos/emerytech/openpuck/releases/latest', { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Couchside-OpenPuck-Flasher' } });
    if (!response.ok) throw new Error(`Release check failed (${response.status}).`);
    const r = await response.json();
    return { version: r.tag_name, name: r.name, available: r.assets?.some(a => /^OpenPuck-[\w.-]+-standard\.uf2$/.test(a.name)) || false };
  });
  win.loadURL(uiURL);
  setInterval(scan, 2000); scan();
});
app.on('window-all-closed', () => app.quit());
