(function(root) {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const serial = bytes => decoder.decode(new Uint8Array(bytes)).replace(/\0.*$/, '');
  const equal = (a,b) => a.length === b.length && a.every((v,i) => v === b[i]);
  function serialBytes(value) {
    if (!/^[A-Z0-9]{1,16}$/.test(value)) throw new Error('Device serial is missing or unsupported; pairing stopped.');
    const bytes = new Uint8Array(16); bytes.set(encoder.encode(value)); return bytes;
  }
  function bonds(payload) {
    if (payload.length !== 98 || payload[0] !== 1 || payload[1] > 15) throw new Error('The puck returned an unsupported pairing table.');
    return Array.from({length:4},(_,slot)=>({slot,used:!!(payload[1] & (1<<slot)),record:Array.from(payload.slice(2+slot*24,26+slot*24))}));
  }
  function plan(puckSerial, controllerSerial, puckBonds, controllerBonds, random) {
    serialBytes(puckSerial); serialBytes(controllerSerial);
    const matches = puckBonds.flatMap(p => controllerBonds
      .filter(c => p.used && c.used && equal(p.record.slice(0,8), c.record.slice(0,8))).map(c => [p,c]));
    if (matches.length > 1) throw new Error('Multiple matching records. Review Advanced pairing.');
    // Display names can be edited on either side. An unmatched label is
    // insufficient evidence to reuse a pairing, even if it looks like a serial.
    function free(rows, id) {
      if (rows.some(r => r.used && serial(r.record.slice(8)) === id))
        throw new Error('A name matches but the pairing does not. Review Advanced pairing before making changes.');
      return rows.find(r => !r.used);
    }
    const [p,c] = matches[0] || [free(puckBonds, controllerSerial), free(controllerBonds, puckSerial)];
    if (!p) throw new Error('All four puck slots are occupied. No existing pairing was changed.');
    if (!c) throw new Error('Both controller slots are occupied. No existing pairing was changed. Choose a slot to replace in Steam, or use another controller.');
    const key = p.used ? p.record.slice(0,8) : Array.from(random);
    if (key.length !== 8 || key.every(x=>x===0)) throw new Error('Invalid pairing key.');
    return {existing:p.used,puckSerial,controllerSerial,puckSlot:p.slot,controllerSlot:c.slot,puckRecord:p.used?p.record:[...key,...serialBytes(controllerSerial)],controllerRecord:c.used?c.record:[...key,...serialBytes(puckSerial)],beforePuck:p.record,beforeController:c.record};
  }
  async function bounded(promise) {
    let timer;
    try { return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Controller command timed out. Close Steam and reconnect the controller.')),4000);})]); }
    finally {clearTimeout(timer);}
  }
  async function command(device, opcode, payload = [], read = false, rid = 1) {
    if (payload.length > 61) throw new Error('Controller command is too long.');
    const data = new Uint8Array(63); data[0]=opcode;data[1]=payload.length;data.set(payload,2);
    const relay = rid === 1 && [0x1304,0x1305].includes(device.productId);
    let armed = false;
    for (let attempt=0;attempt<(read?(relay?25:3):1);attempt++) {
      if (!armed) await bounded(device.sendFeatureReport(rid,data));
      armed = true;
      await pause(30);
      if (!read) return;
      let response;
      try { response = await bounded(device.receiveFeatureReport(rid)); }
      catch (e) { if (relay && e.name === 'NetworkError') continue; throw e; }
      const bytes = new Uint8Array(response.buffer,response.byteOffset,response.byteLength);
      const offset = bytes[0] === opcode ? 0 : bytes[0] === rid && bytes[1] === opcode ? 1 : -1;
      if (offset >= 0 && bytes.length >= offset+2 && bytes[offset+1] <= bytes.length-offset-2) return bytes.slice(offset+2,offset+2+bytes[offset+1]);
      if (bytes.slice(bytes[0] === rid ? 1 : 0).some(Boolean)) armed = false;
    }
    throw new Error('Unexpected controller reply. Close Steam and reconnect the controller.');
  }
  const keyName = slot => encoder.encode(slot ? 'esb/bond_2\0' : 'esb/bond\0');
  async function readController(device) {
    const result=[];
    for (let slot=0;slot<2;slot++) {
      const response=await command(device,0xed,keyName(slot),true);
      if (response.length !== 0 && response.length !== 24) throw new Error('Unrecognized controller bond record. Pairing stopped.');
      const record=new Uint8Array(24);record.set(response);
      result.push({slot,used:record.slice(0,8).some(x=>x!==0),record:Array.from(record)});
    }
    return result;
  }
  async function writeSetting(device, key, value) {
    await command(device,0xee,[...key,...value]);
    await pause(60);
    await command(device,0xef,key);
    await pause(100);
    const readBack=await command(device,0xed,key,true);
    const normalized=new Uint8Array(value.length);if(readBack.length!==value.length && !(readBack.length===0 && value.every(x=>!x)))throw new Error('Controller verification returned unexpected data.');normalized.set(readBack);
    if (!equal(Array.from(normalized),Array.from(value))) throw new Error('Controller pairing read-back did not match. Stop and reconnect before retrying.');
  }
  function sameTable(a,b) {
    return a.length===b.length && a.every((row,i)=>row.used===b[i].used && equal(row.record,b[i].record));
  }
  function attach(transport) {
    let controller, prepared, busy=false, paired=false;
    const status = text => { document.getElementById('pair-detail').textContent=text; window.flasher.inspectLog(text).catch(()=>{}); };
    const cleanup = async () => { const old=controller;controller=null;prepared=null;if(old?.opened)await old.close().catch(()=>{});document.getElementById('pair').hidden=true;document.getElementById('cancel-pair').hidden=true; };
    const setBusy = value => {busy=value;transport.setBusy(value);document.getElementById('prepare-pair').disabled=value||!transport.identity();document.getElementById('pair').disabled=value||!transport.identity();document.getElementById('cancel-pair').disabled=value;};
    document.getElementById('prepare-pair').onclick=async()=>{
      if(busy||!transport.identity())return;
      await cleanup();paired=false;setBusy(true);
      try {
        const picked=await navigator.hid.requestDevice({filters:[0x1301,0x1302,0x1303,0x1205].map(productId=>({vendorId:0x28de,productId,usagePage:0xff00}))});
        const metadata=await window.flasher.hidSelection();
        if(!picked.length||!metadata)throw new Error('No USB controller found. Power it on and use a USB data cable.');
        const identity=transport.identity();if(!identity)throw new Error('Reconnect the puck.');
        let controllerSerial, controllerBonds, lastError;
        for(const candidate of picked) {
          try {
            await candidate.open();
            const reply=await command(candidate,0xae,[1],true);
            controllerSerial=serial(reply.slice(1));
            if(controllerSerial!==metadata.serial)throw new Error('Controller serial verification failed.');
            controllerBonds=await readController(candidate);controller=candidate;break;
          }catch(e){lastError=e;await candidate.close().catch(()=>{});}
        }
        if(!controller)throw lastError||new Error('No controller command interface is available.');
        const puckBonds=bonds(await transport.getBonds());
        prepared=plan(identity.serial,controllerSerial,puckBonds,controllerBonds,crypto.getRandomValues(new Uint8Array(8)));
        prepared.backup={puckSerial:identity.serial,controllerSerial,puckBonds,controllerBonds,wirelessTransport:Array.from(await command(controller,0xed,encoder.encode('user/wireless_transport\0'),true))};
        status(`Ready: controller ${controllerSerial} → puck ${identity.serial}. Puck slot ${prepared.puckSlot+1}, controller slot ${prepared.controllerSlot+1}. Other pairing slots stay unchanged.`);
        document.getElementById('pair').hidden=false;document.getElementById('cancel-pair').hidden=false;
      }catch(e){await cleanup();status(e.message.includes('open the device') ? 'Could not open the controller. Quit Steam and other controller tools, then retry. On macOS, check Input Monitoring if access is still denied.' : e.message);}finally{setBusy(false);}
    };
    document.getElementById('cancel-pair').onclick=async()=>{if(!busy){await cleanup();status('Pairing canceled. No records were changed.');}};
    document.getElementById('pair').onclick=async()=>{
      if(busy||!prepared||!controller)return;
      setBusy(true);let locked=false,wrote=false;
      try {
        await window.flasher.pairLock(true);locked=true;
        const identity=transport.identity();if(identity?.serial!==prepared.puckSerial)throw new Error('The connected puck changed. Find the controller again.');
        const freshPuck=bonds(await transport.getBonds()),freshController=await readController(controller);
        if(serial((await command(controller,0xae,[1],true)).slice(1)) !== prepared.controllerSerial ||
          !sameTable(freshPuck,prepared.backup.puckBonds) || !sameTable(freshController,prepared.backup.controllerBonds))throw new Error('A pairing slot changed. Read the devices again before pairing.');
        await window.flasher.backupPairing(prepared.backup);
        status('Saving pairing records. Keep both USB cables connected…');
        wrote=true;
        if(!prepared.existing)await transport.send([0x0d,prepared.puckSlot,1,...prepared.puckRecord]);
        const check=bonds(await transport.getBonds());
        freshPuck[prepared.puckSlot]={used:true,record:prepared.puckRecord};
        if(!sameTable(check,freshPuck))throw new Error('Puck pairing read-back did not match.');
        if(!prepared.existing)await writeSetting(controller,keyName(prepared.controllerSlot),prepared.controllerRecord);
        await writeSetting(controller,encoder.encode('user/wireless_transport\0'),[prepared.controllerSlot+2]);
        freshController[prepared.controllerSlot]={used:true,record:prepared.controllerRecord};
        if(!sameTable(await readController(controller),freshController))throw new Error('Controller slots changed unexpectedly.');
        // Commit only after both records match. Reboot is expected to end the USB session.
        await transport.send([0x0e,0xff]);
        await command(controller,0x95,[0x52,0xaf,0x27,0xa4]).catch(()=>{});
        paired=true;
        status('Pairing records verified and saved. Unplug only the controller’s USB cable, leave the puck plugged in, then Connect puck and run the wireless check.');
        await cleanup();
      }catch(e){status((wrote?'Pairing is incomplete; records may have been partially written. Original records were saved locally. Reconnect both devices and review Advanced pairing. ':'')+e.message);}
      finally{if(locked)await window.flasher.pairLock(false).catch(()=>{});setBusy(false);}
    };
    root.advancedPairing.attach({cleanup,setBusy,transport,blocked:()=>busy||transport.blocked()});
    return {
      get busy(){ return busy; },
      connected(){
        if (!busy && !prepared && !paired) status('Close Steam, plug in your controller with a USB data cable, then choose Find USB controller.');
      },
      disconnected(){
        if (!busy) { cleanup(); if (!paired) status('Connect the puck to pair a USB controller.'); }
      }
    };
  }
  const api={bonds,plan,command,readController,writeSetting,attach,serial,serialBytes,equal,keyName,sameTable};
  if(typeof module!=='undefined')module.exports=api;else root.puckPairing=api;
})(globalThis);
