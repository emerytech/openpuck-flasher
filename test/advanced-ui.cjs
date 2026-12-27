const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const fakeHid = require('./fake-hid.cjs');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'openpuck-advanced-'));
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + profile] });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(9000);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('hid-selection');
      ipcMain.handle('hid-selection', () => ({ value: {} }));
    });
    await page.evaluate('window.fixture=(' + fakeHid.toString() + ')()');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'hid', {
        value: {
          async requestDevice({ filters }) {
            return filters[0].productId === 0x1304 ? window.fixture.puck : [window.fixture.pad];
          },
        },
      });
    });
    await page.locator('#inspect-tab').click();
    const advanced = page.locator('#advanced > summary');
    await advanced.click();
    await page.locator('#add-receiver').click();
    const cards = page.locator('.bond-card');
    const receiver = cards.filter({ hasText: 'Receiver PUCK' });
    const wireless = cards.filter({ hasText: 'Wireless controller AIRPAD' });
    await wireless.waitFor();
    assert.equal(await page.locator('#pair-select select').count(), 0);
    await page.locator('#add-controller').click();
    const pad = cards.filter({ hasText: 'USB controller WIRED' });
    await pad.waitFor();
    assert.equal(await cards.count(), 3);
    const expanded = () => cards.evaluateAll((ns) => ns.map((n) => n.open));
    assert.deepEqual(await expanded(), [false, false, false]);
    assert.equal(await page.locator('.bond-row:visible').count(), 0);
    assert.deepEqual(await cards.locator('summary small').allTextContents(), [
      'Live entry 3 · 3 free',
      'Via PUCK entry 3 · Selected slot 1 · 1 free',
      'Selected slot 1 · 1 free',
    ]);
    await page.locator('#advanced').evaluate((n) => n.scrollIntoView());
    if (process.env.PUCK_QA) await page.locator('#advanced').screenshot({ path: 'qa/desktop-advanced.png' });
    const backupCount = () => fs.readdirSync(path.join(profile, 'pairing-backups')).length;
    const button = (scope, name) => scope.getByRole('button', { name, exact: true });
    const status = async (text) =>
      page.waitForFunction((t) => document.querySelector('#advanced-status').textContent.includes(t), text);
    const accept = () => page.once('dialog', (dialog) => dialog.accept());
    await receiver.locator('summary').click();
    assert.equal(await button(receiver, 'Forget').count(), 0);
    assert.equal(await button(receiver, 'Rename').count(), 0);
    assert.match(await receiver.textContent(), /read-only until verified/);
    await wireless.locator('summary').press('Enter');
    await pad.locator('summary').click();
    assert.deepEqual(await expanded(), [true, true, true]);
    await wireless.locator('summary').press('Space');
    assert.deepEqual(await expanded(), [true, false, true]);
    await page.locator('#refresh-pairings').click();
    await status('Expand a device');
    assert.deepEqual(await expanded(), [true, false, true]);
    assert.ok(await pad.locator('input').isVisible());
    assert.ok(await wireless.locator('input').isHidden());
    page.once('dialog', (dialog) => dialog.dismiss());
    await button(pad, 'Forget').click();
    assert.equal(await page.evaluate(() => window.fixture.writes.length), 0);
    await pad.locator('input').fill('Original');
    accept();
    await button(pad, 'Rename').click();
    await status('Name verified');
    assert.deepEqual(await expanded(), [true, false, true]);
    assert.equal(await pad.locator('input').inputValue(), 'Original');
    await receiver.locator('summary').click();
    await pad.locator('summary').click();
    assert.deepEqual(await expanded(), [false, false, false]);
    await page
      .getByLabel('Controller slot', { exact: true })
      .selectOption({ label: 'USB controller WIRED · slot 2' });
    await page.getByLabel('Receiver slot', { exact: true }).selectOption({ label: 'Receiver PUCK · entry 4' });
    accept();
    await button(page, 'Pair selected slots').click();
    await status('Both slots verified');
    assert.deepEqual(await expanded(), [false, false, false]);
    assert.equal(await receiver.locator('small').textContent(), 'Live entry 3 · 2 free');
    assert.equal(await pad.locator('small').textContent(), 'Selected slot 1 · 0 free');
    await pad.locator('summary').click();
    await page.evaluate(() => {
      const pad = window.fixture.pad;
      const send = pad.sendFeatureReport;
      let writes = 0;
      pad.sendFeatureReport = async function(id, data) {
        if (data[0] === 0xee && ++writes === 2) throw new Error('Simulated interruption');
        return send.call(this, id, data);
      };
    });
    accept();
    await button(pad, 'Swap slots').click();
    await status('Swap incomplete');
    await page.locator('#refresh-pairings').click();
    await status('Expand a device');
    await pad.locator('summary').click();
    assert.equal(await button(pad, 'Forget').count(), 0);
    assert.equal(await button(pad, 'Swap slots').count(), 0);
    accept();
    await button(pad, 'Restore interrupted swap').click();
    await status('Original controller slots restored');
    assert.deepEqual(await pad.locator('input').evaluateAll((ns) => ns.map((n) => n.value)), ['Original', 'PUCK']);
    accept();
    await button(pad, 'Swap slots').click();
    await status('Slots verified');
    assert.deepEqual(await pad.locator('input').evaluateAll((ns) => ns.map((n) => n.value)), [
      'PUCK',
      'Original',
    ]);
    accept();
    await button(pad, 'Forget').first().click();
    await status('Slot cleared');
    accept();
    await button(pad, 'Move to empty slot').click();
    await status('Slots verified');
    assert.equal(await pad.locator('input').inputValue(), 'Original');
    assert.equal(backupCount(), 7);
    await advanced.click();
    await page.waitForFunction(
      () => !window.fixture.pad.opened && !window.fixture.puck.some((d) => d.opened),
    );
    console.log(
      'PASS simulated desktop discovery, independent disclosures, refresh, cancellation, rename, slot selection, swap, forget, move, backups, cleanup',
    );
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
