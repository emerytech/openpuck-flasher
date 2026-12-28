const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'openpuck-update-'));
  const app = await electron.launch({ args: ['test/update-fixture.cjs', '--user-data-dir=' + profile] });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.setViewportSize({width:760,height:650});
    await page.getByText('Check unavailable').waitFor();
    assert.equal(await page.locator('#flash-error').isVisible(),false);
    assert.equal(await page.locator('#open-utility').isVisible(),false);
    await page.locator('input[value=pinned]').check();
    await page.locator('#inspect-tab').click();
    await page.locator('#check-utility').click();
    await page.locator('#utility-status').getByText('Up to date').waitFor();
    assert.equal(await page.locator('#version').textContent(), 'UTILITY ' + require('../package.json').version);
    await page.getByRole('button',{name:'Check for utility updates'}).click();
    await page.getByText('Utility 2.0.0-beta.10 available').waitFor();
    assert.equal(await app.evaluate(()=>globalThis.openedRelease),undefined);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    await fs.mkdir('qa',{recursive:true});
    await page.screenshot({path:'qa/update.png'});
    await page.locator('#open-utility').click();
    await page.waitForFunction(()=>document.querySelector('#inspect-view').hidden===false);
    assert.equal(await app.evaluate(()=>globalThis.openedRelease),'https://github.com/emerytech/openpuck-flasher/releases/tag/v2.0.0-beta.10');
    assert.equal(await page.locator('#update').isDisabled(),true);
    assert.equal(await page.locator('input[value=pinned]').isChecked(),true);
    assert.equal(await page.locator('#auto').isChecked(),false);
    console.log('Launch, offline, retry, utility download, narrow header and unchanged firmware controls passed.');
  } finally {
    await app.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{ console.error(e); process.exitCode=1; });
