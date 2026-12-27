const { contextBridge, ipcRenderer } = require('electron');
const call = async (name, value) => { const result = await ipcRenderer.invoke(name, value); if (result.error) throw new Error(result.error); return result.value; };
contextBridge.exposeInMainWorld('flasher', {
  pendingSwap: request => call('pending-swap', request),
  backupPairing: data => call('pair-backup', data), hidSelection: () => call('hid-selection'), pairLock: value => call('pair-lock', value), inspectLog: text => call('inspect-log', text), state: () => call('get-state'), configure: value => call('configure', value), chooseFile: () => call('choose-file'), flash: () => call('flash'), copyLog: () => call('copy-log'), latest: () => call('latest-release'),
  subscribe: callback => { const listener = (_, state) => callback(state); ipcRenderer.on('state', listener); return () => ipcRenderer.removeListener('state', listener); }
});
