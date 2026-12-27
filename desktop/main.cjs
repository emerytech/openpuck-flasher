const { app, BrowserWindow, ipcMain, dialog, clipboard, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const core = require('./core.cjs');
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let win, localFile, hidSelection, pairing = false, busy = false, scanning = false;
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
let state = { boards: [], phase: 'idle', progress: 0, count: 0, log: [], auto: false, mode: 'latest', selected: '', platform: process.platform, version: app.getVersion() };
const attempted = new Set();
const uiURL = pathToFileURL(path.join(__dirname, 'ui/index.html')).href;
function emit() { if (win && !win.isDestroyed()) win.webContents.send('state', state); }
function log(message) { state.log.push({ time: new Date().toLocaleTimeString(), message }); state.log = state.log.slice(-200); emit(); }
async function scan() {
  if (scanning || busy || pairing) return;
  scanning = true;
  try {
    const previous = new Set(state.boards.map(b => b.id));
    state.boards = await core.discover();
    if (state.boards.some(b => !previous.has(b.id))) { state.phase = 'idle'; state.error = ''; state.progress = 0; }
    state.scanError = '';
    const ids = new Set(state.boards.map(b => b.id));
    for (const id of attempted) if (!ids.has(id)) attempted.delete(id);
    if (!ids.has(state.selected)) state.selected = state.boards.length === 1 ? state.boards[0].id : '';
    emit();
    if (state.auto && state.boards.length === 1 && !attempted.has(state.selected)) await flash();
  } catch (e) { state.scanError = core.friendlyError(e); emit(); }
  finally { scanning = false; }
}
async function flash() {
  if (busy || pairing) return;
  const board = state.boards.find(b => b.id === state.selected);
  if (!board) throw new Error('Select a connected bootloader board.');
  busy = true; attempted.add(board.id);
  state.phase = 'preparing'; state.progress = 0; state.error = ''; emit();
  try {
    const fw = await core.firmware(state.mode, path.join(app.getPath('userData'), 'firmware'), localFile, log);
    const before = await core.puckCount();
    state.phase = 'writing'; log(`Writing ${fw.name} to ${board.id}`);
    let writeError;
    try { await core.writeFirmware(board, fw.data, n => { state.progress = n; emit(); }); }
    catch (e) {
      if (!core.canConfirmReboot(e, state.progress)) throw e;
      writeError = e; log(`Write interrupted (${e.code}). Checking whether the puck rebooted…`);
    }
    state.phase = 'confirming'; emit();
    let gone = false, verified = false;
    for (let i = 0; i < 25; i++) {
      try { await fs.stat(path.join(board.id, 'INFO_UF2.TXT')); gone = false; }
      catch (e) { if (core.bootloaderMissing(e)) gone = true; else throw e; }
      if (gone) {
        const count = await core.puckCount();
        if (state.progress === 100 && before !== null && count !== null && count > before) { verified = true; break; }
      }
      await core.delay(800);
    }
    if (verified) { state.phase = 'success'; state.count++; log('Transfer complete. A new Steam Controller Puck was detected over USB. Use Inspect & test to check firmware and controller input.'); }
    else if (gone && !writeError) { state.phase = 'unconfirmed'; state.auto = false; log('Firmware transferred; bootloader disconnected. Puck identity was not confirmed. Reconnect it and use Inspect & test.'); }
    else throw writeError || new Error('The board is still in bootloader mode. Reconnect it and retry.');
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
    if (typeof config.auto === 'boolean') state.auto = config.auto;
    if (state.boards.some(b => b.id === config.selected)) state.selected = config.selected;
    emit(); return state;
  });
  handle('choose-file', async () => {
    if (busy) return;
    const result = await dialog.showOpenDialog(win, { filters: [{ name: 'UF2 firmware', extensions: ['uf2'] }], properties: ['openFile'] });
    if (!result.canceled) { localFile = result.filePaths[0]; state.localName = path.basename(localFile); state.mode = 'local'; emit(); }
  });
  handle('flash', flash);
  handle('inspect-log', text => { if (typeof text === 'string' && text.length <= 2000) log('Inspect: ' + text); });
  handle('copy-log', () => clipboard.writeText(state.log.map(x => `${x.time} ${x.message}`).join('\n')));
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
