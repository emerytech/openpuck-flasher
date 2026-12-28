// Simulated USB transport: exercises the production inspector without touching a puck.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'openpuck-inspect-test-'));
  const app = await electron.launch({args:['test/flash-fixture.cjs', '--user-data-dir='+profile]});
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(()=>!document.querySelector('#flash').disabled);
    await app.evaluate(({ipcMain})=>{ ipcMain.removeHandler('latest-release');ipcMain.handle('latest-release',()=>({value:{version:'0.9.41',available:true}})); });
    await page.evaluate(()=>{
      const payload=new Uint8Array(195);payload[0]=22;payload[11]=1;payload[12]=250;payload[15]=90;payload.set(new TextEncoder().encode('0.9.40'),39);payload[61]=1;payload[62]=75;payload[63]=45;
      const frame=new Uint8Array([0xa5,195,...payload]);let pending,queue=[];
      window.simulatedCommands=[];
      const device={vendorId:0x28de,productId:0x1304,opened:false,serialNumber:'FXB99602ABCDE',configuration:{interfaces:[{interfaceNumber:4,alternate:{interfaceClass:255,interfaceSubClass:0,endpoints:[{type:'bulk',direction:'in',endpointNumber:5},{type:'bulk',direction:'out',endpointNumber:5}]}}]},
        async open(){this.opened=true;},async close(){this.opened=false;if(pending){pending.reject(new Error('Closed'));pending=null;}},async claimInterface(){},async controlTransferOut(){return{status:'ok'};},
        async transferOut(endpoint,bytes){window.simulatedCommands.push(bytes[0]);if(bytes[0]===1){const r={status:'ok',data:new DataView(frame.buffer)};if(pending){pending.resolve(r);pending=null;}else queue.push(r);}return{status:'ok'};},
        transferIn(){if(queue.length)return Promise.resolve(queue.shift());return new Promise((resolve,reject)=>pending={resolve,reject});}
      };
      Object.defineProperty(navigator,'usb',{value:{async requestDevice(){return device;},addEventListener(){},
        async getDevices(){
          if (window.duplicate) return [device];
          if (!document.querySelector('#board-badge').textContent.includes('CONFIRMING')) return [];
          frame[40] = window.modified ? 1 : 0;
          return [device];
        }}});
    });
    await page.locator('#inspect-tab').click();await page.locator('#connect').click();
    await page.waitForFunction(()=>document.querySelector('#build').textContent==='0.9.40', {}, {timeout:5000}).catch(async e=>{console.log(await page.locator('#inspect-message').textContent());console.log(await page.evaluate(()=>window.simulatedCommands));throw e;});
    assert.equal(await page.locator('#serial').textContent(),'FXB99602ABCDE');
    assert.equal(await page.locator('#rate').textContent(),'90');
    assert.match(await page.locator('#pair-detail').textContent(), /Find USB controller/);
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
    assert.equal(state.target,'FXB99602ABCDE');
    assert.equal(await page.locator('#auto').isDisabled(),true);
    await page.locator('#clear-target').click();
    await page.waitForFunction(()=>document.querySelector('#clear-target').hidden);
    assert.equal((await page.evaluate(()=>window.flasher.state())).target,'');
    await page.locator('#inspect-tab').click();await page.locator('#connect').click();
    await page.waitForFunction(()=>!document.querySelector('#bootloader').disabled);
    await page.locator('#bootloader').click();
    await page.waitForFunction(()=>!document.querySelector('#flash-view').hidden);
    const reinstall=await page.evaluate(()=>window.flasher.state());assert.equal(reinstall.mode,'latest');assert.equal(reinstall.auto,false);assert.equal(reinstall.phase,'idle');
    await page.evaluate(()=>{window.duplicate=true;});
    await page.locator('#flash').click();
    await page.waitForFunction(()=>document.querySelector('#flash-error').textContent.includes('isolate'));
    assert.equal(await page.locator('#count').textContent(),'0');
    await page.evaluate(()=>{window.duplicate=false;window.modified=true;});
    await page.locator('#flash').click();
    await page.waitForFunction(()=>document.querySelector('#status-title').textContent.includes('Transferred'));
    assert.equal(await page.locator('#count').textContent(),'0');
    await page.evaluate(()=>{window.modified=false;});
    await page.locator('#flash').click();
    await page.waitForFunction(()=>document.querySelector('#count').textContent==='1');
    assert.equal((await page.evaluate(()=>window.flasher.state())).target,'');
    console.log('Simulated inspector and flash passed: live status, USB handoff, duplicate serial refusal, modified build refusal and verified reboot. No hardware accessed.');
  } finally {await app.close();fs.rmSync(profile,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
