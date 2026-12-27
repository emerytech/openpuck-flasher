(() => {
  let device, endpointIn, endpointOut, status, lastSeen = 0, readerEpoch = 0, timer, testing, release, updateAllowed = false, flashBusy = false, pairingBusy = false, bondRequest;
  let pairingUI;
  const say = text => { $('inspect-message').textContent = text; window.flasher.inspectLog(text).catch(() => {}); };
  const controls = () => {
    const connected = !!device && !!status && Date.now() - lastSeen < 3000;
    $('connect').disabled = !!device || (flashBusy || pairingBusy);
    $('disconnect').hidden = !device; $('disconnect').disabled = pairingBusy;
    $('pair').disabled = !connected || flashBusy || pairingBusy || !!testing;
    $('prepare-pair').disabled = !connected || flashBusy || pairingBusy || !!testing;
    $('test').disabled = !connected || !!testing || (flashBusy || pairingBusy);
    $('rumble').disabled = !connected || status.protocol < 21 || flashBusy || pairingBusy || !!testing;
    $('check-update').disabled = !connected || flashBusy || pairingBusy || !!testing;
    $('bootloader').disabled = !connected || flashBusy || pairingBusy || !!testing;
    $('update').disabled = !connected || !updateAllowed || flashBusy || pairingBusy || !!testing;
  };
  async function send(bytes) {
    if (!device?.opened) throw new Error('The puck is disconnected.');
    const result = await device.transferOut(endpointOut, new Uint8Array(bytes));
    if (result.status !== 'ok') throw new Error('The puck did not accept the command.');
  }
  function paint(s) {
    if (!status) pairingUI?.connected();
    if (!status) window.flasher.inspectLog(`Connected ${device?.serialNumber || 'unknown serial'}; build ${s.build || 'unknown'}${s.dirty ? ' (modified)' : ''}; protocol ${s.protocol}`).catch(() => {});
    status = s; lastSeen = Date.now();
    $('connection').textContent = 'OPENPUCK CONNECTED';
    $('build').textContent = (s.build || 'Unknown build') + (s.dirty ? ' (modified)' : '');
    $('serial').textContent = device?.serialNumber || 'Not reported';
    const linked = s.slots.some(x => x.connected) || s.connected;
    $('link').textContent = linked ? 'Controller online' : 'No controller';
    $('rate').textContent = s.newReports;
    $('slots').replaceChildren();
    for (const slot of s.slots) { const element = document.createElement('span'); element.textContent = `Slot ${slot.slot} · ${slot.connected ? 'Online' : 'Offline'}${slot.connected && slot.battery ? ' · ' + slot.battery + '%' : ''}${slot.connected && slot.rssi ? ' · ' + slot.rssi + ' dBm' : ''}`; $('slots').append(element); }
    if (testing) { testing.responses++; if (linked) testing.linked++; if (linked && s.newReports > 0) testing.active++; }
    controls();
  }
  async function disconnect(reason = 'Disconnected. Connect a puck to inspect it.') {
    if (bondRequest) { bondRequest.reject(new Error('Puck disconnected during pairing.')); bondRequest = null; }
    pairingUI?.disconnected();
    const old = device; device = null; status = null; updateAllowed = false; release = null; readerEpoch++; clearInterval(timer);
    if (testing) { testing = null; $('test-result').textContent = 'Check interrupted: puck disconnected. No pass recorded.'; }
    if (old?.opened) await old.close().catch(() => {});
    $('connection').textContent = 'NOT CONNECTED';
    for (const id of ['build', 'serial', 'link', 'rate']) $(id).textContent = '—';
    $('slots').replaceChildren(); say(reason); controls();
  }
  async function readLoop(epoch) {
    const frames = new window.puckProtocol.Frames(payload => { if (bondRequest) { bondRequest.resolve(payload); bondRequest=null; } });
    try {
      while (device && readerEpoch === epoch) {
        const r = await device.transferIn(endpointIn, 256);
        if (epoch !== readerEpoch) break;
        if (r.status !== 'ok' || !r.data) throw new Error('USB status read failed.');
        for (const s of frames.push(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength))) paint(s);
      }
    } catch (e) { if (epoch === readerEpoch) await disconnect('Connection lost: ' + e.message); }
  }
  async function getBonds() {
    if (bondRequest) throw new Error('A pairing read is already pending.');
    return new Promise((resolve,reject) => {
      const timeout=setTimeout(()=>{bondRequest=null;reject(new Error('Puck did not return its pairing table.'));},4000);
      bondRequest={resolve:value=>{clearTimeout(timeout);resolve(value);},reject:error=>{clearTimeout(timeout);reject(error);}};
      send([0x09]).catch(error=>{if(bondRequest){bondRequest.reject(error);bondRequest=null;}});
    });
  }
  pairingUI=window.puckPairing.attach({send,getBonds,blocked:()=>!!testing||flashBusy,identity:()=>status&&device&&Date.now()-lastSeen<3000?{serial:device.serialNumber}:null,setBusy:value=>{pairingBusy=value;controls();}});
  async function openPort(usb) {
    await usb.open();
    if (!usb.configuration) await usb.selectConfiguration(1);
    const iface = usb.configuration.interfaces.find(i => i.alternate.interfaceClass === 255 && i.alternate.interfaceSubClass !== 0x5d && ['in','out'].every(direction => i.alternate.endpoints.some(e => e.type === 'bulk' && e.direction === direction)));
    if (!iface) throw new Error('No OpenPuck configuration interface. Use Steam / Lizard mode; use Advanced pairing below for a Valve puck.');
    const input = iface.alternate.endpoints.find(e => e.type === 'bulk' && e.direction === 'in').endpointNumber;
    const output = iface.alternate.endpoints.find(e => e.type === 'bulk' && e.direction === 'out').endpointNumber;
    await usb.claimInterface(iface.interfaceNumber);
    const control = await usb.controlTransferOut({requestType:'class',recipient:'interface',request:0x22,value:1,index:iface.interfaceNumber});
    if (control.status !== 'ok') throw new Error('Could not open the OpenPuck status channel.');
    return { input, output };
  }
  window.flasher.onProbe(async ({ serial, inspect }) => {
    const matches = (await navigator.usb.getDevices()).filter(d =>
      d.vendorId === 0x28de && d.productId === 0x1304 && d.serialNumber === serial);
    if (!inspect || matches.length !== 1) return { matches: matches.length };
    const usb = matches[0];
    if (usb.opened || usb === device) return null;
    let timer;
    const read = async () => {
      const { input, output } = await openPort(usb);
      if ((await usb.transferOut(output, new Uint8Array([1]))).status !== 'ok') return null;
      const frames = new window.puckProtocol.Frames();
      for (let i = 0; i < 8; i++) {
        const r = await usb.transferIn(input, 256);
        if (r.status !== 'ok' || !r.data) return null;
        const status = frames.push(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength))[0];
        if (status) return { serial: usb.serialNumber, build: status.build, dirty: status.dirty };
      }
      return null;
    };
    try {
      return await Promise.race([read(), new Promise(resolve => { timer = setTimeout(() => resolve(null), 1700); })]);
    } finally {
      clearTimeout(timer);
      await usb.close().catch(() => {});
    }
  });
  $('connect').onclick = async () => {
    try {
      await window.flasher.configure({ auto: false });
      device = await navigator.usb.requestDevice({ filters: [{ vendorId: 0x28de, productId: 0x1304 }] });
      controls();
      const port = await openPort(device);
      endpointIn = port.input; endpointOut = port.output;
      lastSeen = Date.now(); const epoch = ++readerEpoch;
      readLoop(epoch); await send([1]);
      let polling = false;
      timer = setInterval(async () => {
        if (polling || epoch !== readerEpoch) return;
        if (Date.now() - lastSeen > 4000) { await disconnect('No status response for four seconds. Reconnect the puck; no test pass recorded.'); return; }
        polling = true;
        try { await send([1]); } catch (e) { await disconnect(e.message); } finally { polling = false; }
      }, 500);
      say('Reading live OpenPuck status. Turn on a paired controller to test the wireless link.');
      $('release').textContent = 'Check the latest release against the build reported by this puck.';
    } catch (e) { await disconnect('Could not connect: ' + e.message + ' Close other configurators. On Linux, check USB permissions.'); }
  };
  $('disconnect').onclick = () => disconnect();
  navigator.usb?.addEventListener('disconnect', event => { if (event.device === device) disconnect('The puck was unplugged.'); });
  $('test').onclick = async () => {
    if (!status || testing) return;
    const run = { responses:0, linked:0, active:0 }; testing = run; controls();
    for (let remaining = 10; remaining > 0; remaining--) {
      if (testing !== run) return;
      $('test-result').textContent = `Checking… ${remaining}s remaining. Move sticks and press buttons.`;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (testing !== run) return;
    testing = null;
    const usbPass = run.responses >= 15 && Date.now() - lastSeen < 1500;
    const radioPass = run.active >= 15;
    $('test-result').textContent = `${usbPass ? 'USB status: passed' : 'USB status: incomplete'} (${run.responses} replies). ${radioPass ? 'Wireless input stream: active throughout most samples.' : 'Wireless input stream: not confirmed; turn on a paired controller and retry.'} Buttons and axes still need a functional check in your game.`;
    window.flasher.inspectLog($('test-result').textContent).catch(() => {});
    controls();
  };
  $('rumble').onclick = async () => {
    try { if (!status || status.protocol < 21) return; await send([0x16]); say('Rumble command sent. Confirm that you felt the vibration; software cannot verify the motors.'); } catch (e) { say(e.message); }
  };
  $('check-update').onclick = async () => {
    const epoch = readerEpoch; updateAllowed = false; controls(); $('release').textContent = 'Checking the Couchside fork release…';
    try {
      const latest = await window.flasher.latest();
      if (epoch !== readerEpoch || !status) return;
      release = latest;
      const comparison = window.puckProtocol.compareVersions(status.build, release.version, status.dirty);
      updateAllowed = release.available && comparison === 'older';
      $('release').textContent = comparison === 'older' ? `Update available: ${status.build} → ${release.version}.` : comparison === 'current' ? `Up to date: ${status.build}.` : comparison === 'newer' ? `This puck (${status.build}) is newer than the latest release (${release.version}). No downgrade suggested.` : `Latest release: ${release.version}. This puck reports a custom or unrecognized build (${status.build || 'unknown'}); update need cannot be determined. Use Flash firmware for a deliberate manual update.`;
      if (!release.available) $('release').textContent += ' No standard UF2 asset is available.';
    } catch (e) { $('release').textContent = e.message; }
    controls();
  };
  async function enterBootloader(mode) {
    try {
      if (!status || !device || flashBusy || pairingBusy || testing || Date.now()-lastSeen >= 3000) return;
      const receiver = device;
      await window.flasher.configure({ mode, auto: false, target: receiver.serialNumber });
      if (device !== receiver) throw new Error('The selected puck disconnected.');
      await send([0x0c]);
      await disconnect('Puck requested bootloader mode. Select its board under Flash firmware and click Flash to install the latest standard release.');
      showTab('flash');
    } catch (e) { say('Could not enter bootloader mode: ' + e.message); }
  }
  $('update').onclick = () => { if(updateAllowed) return enterBootloader('latest'); };
  $('bootloader').onclick = () => enterBootloader('latest');
  window.addEventListener('flash-state', event => { flashBusy = ['preparing','writing','confirming'].includes(event.detail.phase); controls(); });
  window.addEventListener('beforeunload', () => { if (device?.opened) device.close(); });
})();
