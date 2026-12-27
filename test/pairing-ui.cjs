// Simulated USB transport: exercises the production inspector without touching a puck.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'openpuck-pairing-test-'));
  const app = await electron.launch({args:['.', '--user-data-dir='+profile]});
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(()=>document.querySelector('#version').textContent.includes('2.0.0'));
    await app.evaluate(({ipcMain})=>{ ipcMain.removeHandler('latest-release');ipcMain.handle('latest-release',()=>({value:{version:'0.9.41',available:true}})); });
    await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('hid-selection');ipcMain.handle('hid-selection',()=>({value:{serial:'CTRLTEST',productId:0x1302}}));ipcMain.removeHandler('pair-backup');ipcMain.handle('pair-backup',()=>({value:true}));});
    await page.evaluate(()=>{
      const payload=new Uint8Array(195);payload[0]=22;payload[11]=1;payload[12]=250;payload[15]=90;payload.set(new TextEncoder().encode('0.9.40'),39);payload[61]=1;payload[62]=75;payload[63]=45;
      const frame=new Uint8Array([0xa5,195,...payload]);let pending,queue=[];const bondTable=new Uint8Array(98);bondTable[0]=1;window.savedSettings={};window.pairCommands=[];const deliver=r=>{if(pending){pending.resolve(r);pending=null;}else queue.push(r);};
      window.simulatedCommands=[];
      const device={opened:false,serialNumber:'PUCKTEST',configuration:{interfaces:[{interfaceNumber:4,alternate:{interfaceClass:255,interfaceSubClass:0,endpoints:[{type:'bulk',direction:'in',endpointNumber:5},{type:'bulk',direction:'out',endpointNumber:5}]}}]},
        async open(){this.opened=true;},async close(){this.opened=false;if(pending){pending.reject(new Error('Closed'));pending=null;}},async claimInterface(){},async controlTransferOut(){return{status:'ok'};},
        async transferOut(endpoint,bytes){window.simulatedCommands.push(bytes[0]);if(bytes[0]===9)deliver({status:'ok',data:new DataView(new Uint8Array([0xa7,98,...bondTable]).buffer)});if(bytes[0]===13){bondTable[1]|=1<<bytes[1];bondTable.set(bytes.slice(3),2+bytes[1]*24);}if(bytes[0]===1){const r={status:'ok',data:new DataView(frame.buffer)};if(pending){pending.resolve(r);pending=null;}else queue.push(r);}return{status:'ok'};},
        transferIn(){if(queue.length)return Promise.resolve(queue.shift());return new Promise((resolve,reject)=>pending={resolve,reject});}
      };
      let lastCommand;
      const ctrl={opened:false,async open(){this.opened=true;},async close(){this.opened=false;},async sendFeatureReport(id,bytes){lastCommand=bytes;window.pairCommands.push(bytes[0]);if(bytes[0]===0xee){const body=Array.from(bytes.slice(2,2+bytes[1]));const end=body.indexOf(0);const key=new TextDecoder().decode(new Uint8Array(body.slice(0,end)));window.savedSettings[key]=body.slice(end+1);}},async receiveFeatureReport(){let result=[];if(lastCommand[0]===0xae)result=[1,...new TextEncoder().encode('CTRLTEST')];else if(lastCommand[0]===0xed){const key=new TextDecoder().decode(lastCommand.slice(2,2+lastCommand[1])).replace(/\0.*$/,'');result=window.savedSettings[key]||[];}return new DataView(new Uint8Array([1,lastCommand[0],result.length,...result]).buffer);}};
      Object.defineProperty(navigator,'hid',{value:{async requestDevice(){return[ctrl];}}});
      Object.defineProperty(navigator,'usb',{value:{async requestDevice(){return device;},addEventListener(){}}});
    });
    await page.locator('#inspect-tab').click();await page.locator('#connect').click();
    await page.waitForFunction(()=>document.querySelector('#build').textContent==='0.9.40', {}, {timeout:5000}).catch(async e=>{console.log(await page.locator('#inspect-message').textContent());console.log(await page.evaluate(()=>window.simulatedCommands));throw e;});
    await page.locator('#prepare-pair').click();
    await page.waitForFunction(()=>!document.querySelector('#pair').hidden);
    assert.match(await page.locator('#pair-detail').textContent(),/controller CTRLTEST → puck PUCKTEST/);
    await page.locator('#pair').click();
    await page.waitForFunction(()=>document.querySelector('#pair-detail').textContent.includes('verified and saved'));
    const result=await page.evaluate(()=>({settings:window.savedSettings,commands:window.pairCommands,usb:window.simulatedCommands}));
    assert.equal(result.settings['esb/bond'].length,24);assert.deepEqual(result.settings['user/wireless_transport'],[2]);assert.ok(result.commands.includes(0x95));assert.ok(result.usb.includes(0x0e));
    // A second pairing of the same devices must leave both records untouched.
    await page.evaluate(()=>{ window.pairCommands=[]; window.simulatedCommands=[]; });
    await page.locator('#prepare-pair').click();
    await page.waitForFunction(()=>!document.querySelector('#pair').hidden);
    await page.locator('#pair').click();
    await page.waitForFunction(()=>document.querySelector('#pair-detail').textContent.includes('verified and saved'));
    const repeated=await page.evaluate(()=>({settings:window.savedSettings,commands:window.pairCommands,usb:window.simulatedCommands}));
    assert.equal(repeated.usb.includes(0x0d),false);
    assert.equal(repeated.commands.filter(op=>op===0xee).length,1); // transport only
    assert.deepEqual(repeated.settings,result.settings);
    await page.locator('#disconnect').click();
    assert.match(await page.locator('#pair-detail').textContent(),/verified and saved/);
    console.log('Simulated pairing passed: discover, read slots, exact identities, readback, commit, selected transport, reboot. No real devices accessed.');
  } finally {await app.close();fs.rmSync(profile,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
