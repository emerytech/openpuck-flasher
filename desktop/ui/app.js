const $ = id => document.getElementById(id);
let currentState;
function showTab(name) {
  for (const tab of ['flash', 'inspect']) { $(tab + '-view').hidden = name !== tab; $(tab + '-tab').classList.toggle('active', name === tab); $(tab + '-tab').setAttribute('aria-selected', String(name === tab)); }
}
$('flash-tab').onclick = () => showTab('flash');
$('inspect-tab').onclick = $('inspect-shortcut').onclick = () => showTab('inspect');
function message(error) { $('flash-error').hidden = false; $('flash-error').textContent = error.message; }
function render(s) {
  currentState = s;
  const busy = ['preparing', 'writing', 'confirming'].includes(s.phase);
  const ready = s.boards.some(b => b.deviceId && b.deviceId === s.selected);
  const titles = { preparing: 'Checking your firmware…', writing: 'A little magic in progress.', confirming: 'Waiting for your puck to return…', success: 'Firmware verified.', unconfirmed: 'Transferred. Let’s check the puck.', error: 'Let’s get this sorted.' };
  const descriptions = { preparing: 'Downloading and validating every firmware block before writing.', writing: 'Keep the board plugged in while firmware is being written.', confirming: 'The board should restart and leave bootloader mode.', success: 'The same receiver reported the expected firmware build. Use Inspect & test to check controller input.', unconfirmed: 'Reconnect the puck and open Inspect & test to confirm it is running.', error: 'The flash was not confirmed. See the details below before retrying.' };
  $('status-title').textContent = titles[s.phase] || (ready ? 'Ready when you are.' : 'Let’s get your puck ready.');
  $('status-detail').textContent = descriptions[s.phase] || (ready ? 'Your board is in bootloader mode. Choose firmware, then flash.' : 'Connect a board with a USB data cable. Double-tap reset to enter bootloader mode.');
  if (!busy && s.phase === 'idle' && s.target) $('status-detail').textContent = ready ? `Matched receiver ${s.target}. Click Flash to continue.` : `Waiting for receiver ${s.target}. Mount its bootloader drive to continue.`;
  $('clear-target').hidden = !s.target;
  $('clear-target').disabled = busy;
  $('board-badge').textContent = busy ? s.phase.toUpperCase() : ready ? 'BOARD CONNECTED' : 'WAITING FOR BOARD';
  $('boards').replaceChildren();
  if (!ready || s.boards.length !== 1) $('boards').add(new Option(s.boards.length ? 'Select a board…' : 'Looking for a connected board…', ''));
  for (const b of s.boards) {
    const option = new Option(`${b.model} · ${b.id} · ${b.serial || 'Unknown USB ID'}`, b.deviceId || '');
    option.disabled = !b.deviceId || (s.target && s.target !== b.serial) || s.boards.filter(other => other.serial === b.serial).length !== 1;
    $('boards').add(option);
  }
  $('boards').value = s.selected;
  $('boards').disabled = busy;
  $('flash').disabled = busy || !ready || (s.mode === 'local' && !s.localName);
  $('flash').textContent = busy ? `${s.phase === 'writing' ? 'Writing ' + s.progress + '%' : s.phase === 'preparing' ? 'Preparing firmware…' : 'Confirming reboot…'}` : 'Flash OpenPuck →';
  $('auto').checked = s.auto; $('auto').disabled = busy || !!s.target || s.mode === 'local';
  document.querySelectorAll('[name=firmware]').forEach(r => { r.checked = r.value === s.mode; r.disabled = busy; });
  $('choose').hidden = s.mode !== 'local'; $('choose').disabled = busy;
  $('local-name').textContent = s.localName || 'Choose an OpenPuck .uf2 file.';
  $('progress').hidden = !busy; $('progress').value = s.progress;
  $('flash-error').hidden = !s.error; $('flash-error').textContent = s.error || '';
  $('scan-error').hidden = !s.scanError; $('scan-error').textContent = s.scanError || '';
  $('count').textContent = s.count;
  $('version').textContent = 'UTILITY ' + s.version;
  $('platform').textContent = ({darwin:'macOS',win32:'Windows',linux:'Linux'})[s.platform] || s.platform;
  $('log').textContent = s.log.map(x => `${x.time}  ${x.message}`).join('\n') || 'Waiting for your first connection.';
  $('log').scrollTop = $('log').scrollHeight;
  window.dispatchEvent(new CustomEvent('flash-state', { detail: s }));
}
$('boards').onchange = () => window.flasher.configure({ selected: $('boards').value }).catch(message);
$('auto').onchange = () => window.flasher.configure({ auto: $('auto').checked }).catch(message);
for (const radio of document.querySelectorAll('[name=firmware]')) radio.onchange = () => window.flasher.configure({ mode: radio.value }).catch(message);
$('choose').onclick = () => window.flasher.chooseFile().catch(message);
$('clear-target').onclick = () => window.flasher.configure({target: null, auto: false}).catch(message);
$('flash').onclick = () => window.flasher.flash(currentState.selected).catch(message);
$('copy').onclick = async () => { try { await window.flasher.copyLog(); $('copy').textContent = 'Copied'; setTimeout(() => $('copy').textContent = 'Copy log', 1500); } catch(e) { message(e); } };
window.flasher.subscribe(render);
window.flasher.state().then(render).catch(message);

// Separate from the scan/render loop so connecting a receiver never triggers
// an app update request or resets the notification.
async function checkUtility() {
  const check = $('check-utility');
  const status = $('utility-status');
  check.disabled = true;
  status.textContent = 'Checking…';
  try {
    const result = await window.flasher.checkUtility();
    if (result.store) {
      $('utility-update').hidden = true;
      return;
    }
    const available = Boolean(result.version);
    status.textContent = available ? 'Utility ' + result.version + ' available' : 'Up to date';
    $('open-utility').hidden = !available;
    check.textContent = 'Check for utility updates';
    check.hidden = available;
  } catch {
    status.textContent = 'Check unavailable';
    check.textContent = 'Retry utility check';
  } finally {
    check.disabled = false;
  }
}
$('check-utility').onclick = checkUtility;
$('open-utility').onclick = async () => {
  try { await window.flasher.openUtility(); }
  catch { $('utility-status').textContent = 'Couldn’t open browser'; }
};
$('utility-update').hidden = false;
checkUtility();
