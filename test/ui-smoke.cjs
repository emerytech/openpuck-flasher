const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
(async () => {
  await fs.mkdir('qa', {recursive:true});
  const application = await electron.launch({args:['.'],env:{...process.env,ELECTRON_ENABLE_LOGGING:'1'}});
  try {
    const page = await application.firstWindow();
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>document.querySelector('#version').textContent.includes('2.0.0'));
    assert.equal(await page.locator('#flash').isDisabled(),true);
    assert.equal(await page.locator('input[value=latest]').isChecked(),true);
    await page.screenshot({path:'qa/flash-mac.png',fullPage:true});
    await page.locator('input[value=local]').check();
    await page.waitForFunction(()=>!document.querySelector('#choose').hidden);
    assert.equal(await page.locator('#flash').isDisabled(),true);
    await page.locator('input[value=pinned]').check();
    await page.locator('#inspect-tab').click();
    assert.equal(await page.locator('#test').isDisabled(),true);
    assert.equal(await page.locator('#update').isDisabled(),true);
    await page.screenshot({path:'qa/inspect-mac.png',fullPage:true});
    await page.evaluate(()=>Object.defineProperty(navigator,'usb',{value:{requestDevice:async()=>{throw new DOMException('No device selected','NotFoundError');},addEventListener(){}}}));
    await page.locator('#connect').click();
    await page.waitForFunction(()=>document.querySelector('#inspect-message').textContent.includes('Could not connect'));
    assert.equal(await page.locator('#test').isDisabled(),true);
    await page.setViewportSize({width:760,height:700});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    await page.screenshot({path:'qa/inspect-compact.png',fullPage:true});
    assert.deepEqual(errors,[]);
    console.log('Electron UI smoke passed: safe idle, source switching, inspect controls, no-device handling, compact layout, no renderer errors.');
  } finally { await application.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
