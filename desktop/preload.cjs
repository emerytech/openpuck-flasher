const { contextBridge, ipcRenderer } = require('electron');
const call = async (name, value) => { const result = await ipcRenderer.invoke(name, value); if (result.error) throw new Error(result.error); return result.value; };
contextBridge.exposeInMainWorld('flasher', {
  checkUtility: () => call('check-utility'),
  openUtility: () => call('open-utility'),
  pendingSwap: request => call('pending-swap', request),
  backupPairing: data => call('pair-backup', data), hidSelection: () => call('hid-selection'), pairLock: value => call('pair-lock', value), inspectLog: text => call('inspect-log', text), state: () => call('get-state'), configure: value => call('configure', value), chooseFile: () => call('choose-file'), flash: deviceId => call('flash', deviceId), copyLog: () => call('copy-log'), latest: () => call('latest-release'),
  onProbe: callback => { ipcRenderer.on('probe', async (_, request) => {
    let report = null;
    try { report = await callback(request); } catch {}
    await call('probe-report', { id: request.id, report });
  }); },
  subscribe: callback => { const listener = (_, state) => callback(state); ipcRenderer.on('state', listener); return () => ipcRenderer.removeListener('state', listener); }
});
