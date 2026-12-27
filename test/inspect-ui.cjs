// Simulated USB transport: exercises the production inspector without touching a puck.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'openpuck-inspect-test-'));
  const app = await electron.launch({args:['.', '--user-data-dir='+profile]});
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(()=>document.querySelector('#version').textContent.includes('2.0.0'));
    await app.evaluate(({ipcMain})=>{ ipcMain.removeHandler('latest-release');ipcMain.handle('latest-release',()=>({value:{version:'0.9.41',available:true}})); });
    await page.evaluate(()=>{
      const payload=new Uint8Array(195);payload[0]=22;payload[11]=1;payload[12]=250;payload[15]=90;payload.set(new TextEncoder().encode('0.9.40'),39);payload[61]=1;payload[62]=75;payload[63]=45;
      const frame=new Uint8Array([0xa5,195,...payload]);let pending,queue=[];
      window.simulatedCommands=[];
      const device={opened:false,serialNumber:'SIMULATED-QA',configuration:{interfaces:[{interfaceNumber:4,alternate:{interfaceClass:255,interfaceSubClass:0,endpoints:[{type:'bulk',direction:'in',endpointNumber:5},{type:'bulk',direction:'out',endpointNumber:5}]}}]},
        async open(){this.opened=true;},async close(){this.opened=false;if(pending){pending.reject(new Error('Closed'));pending=null;}},async claimInterface(){},async controlTransferOut(){return{status:'ok'};},
        async transferOut(endpoint,bytes){window.simulatedCommands.push(bytes[0]);if(bytes[0]===1){const r={status:'ok',data:new DataView(frame.buffer)};if(pending){pending.resolve(r);pending=null;}else queue.push(r);}return{status:'ok'};},
        transferIn(){if(queue.length)return Promise.resolve(queue.shift());return new Promise((resolve,reject)=>pending={resolve,reject});}
      };
      Object.defineProperty(navigator,'usb',{value:{async requestDevice(){return device;},addEventListener(){}}});
    });
    await page.locator('#inspect-tab').click();await page.locator('#connect').click();
    await page.waitForFunction(()=>document.querySelector('#build').textContent==='0.9.40', {}, {timeout:5000}).catch(async e=>{console.log(await page.locator('#inspect-message').textContent());console.log(await page.evaluate(()=>window.simulatedCommands));throw e;});
    assert.equal(await page.locator('#serial').textContent(),'SIMULATED-QA');
    assert.equal(await page.locator('#rate').textContent(),'90');
    await page.locator('#test').click();
    await page.waitForFunction(()=>document.querySelector('#test-result').textContent.includes('USB status: passed'),{},{timeout:15000});
    await page.locator('#check-update').click();
    await page.waitForFunction(()=>!document.querySelector('#update').disabled);
    await page.locator('#rumble').click();
    assert.ok((await page.evaluate(()=>window.simulatedCommands)).includes(0x16));
    await page.screenshot({path:'qa/inspect-simulated.png',fullPage:true});
    await page.locator('#update').click();
    await page.waitForFunction(()=>!document.querySelector('#flash-view').hidden);
    assert.ok((await page.evaluate(()=>window.simulatedCommands)).includes(0x0c));
    const state=await page.evaluate(()=>window.flasher.state());assert.equal(state.mode,'latest');assert.equal(state.auto,false);assert.equal(state.phase,'idle');
    await page.locator('#inspect-tab').click();await page.locator('#connect').click();
    await page.waitForFunction(()=>!document.querySelector('#bootloader').disabled);
    await page.locator('#bootloader').click();
    await page.waitForFunction(()=>!document.querySelector('#flash-view').hidden);
    const reinstall=await page.evaluate(()=>window.flasher.state());assert.equal(reinstall.mode,'latest');assert.equal(reinstall.auto,false);assert.equal(reinstall.phase,'idle');
    console.log('Simulated inspector passed: status, timed check, latest comparison, rumble command, bootloader handoff; no flash performed.');
  } finally {await app.close();fs.rmSync(profile,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
