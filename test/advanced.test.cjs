const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../desktop/ui/pairing.js');
const A = require('../desktop/ui/advanced.js');
const mock = require('./fake-hid.cjs');

function inspector(f) {
  return {
    identity: () => ({ serial: 'PUCK' }),
    async getBonds() {
      const mask = f.receiver.reduce((bits, r, i) => bits | (r.some(Boolean) ? 1 << i : 0), 0);
      return Uint8Array.from([1, mask, ...f.receiver.flat()]);
    },
  };
}

test('four receiver interfaces and empty-slot pairing preserve existing pairings', async () => {
  const f = mock();
  await assert.rejects(A.adopt(f.puck.slice(1), {}, true), /four receiver/);
  const p = await A.adopt(f.puck, { serial: 'PUCK' }, true);
  const c = await A.adopt([f.pad], { serial: 'WIRED' }, false);
  p.slots = await A.read(p);
  c.slots = await A.read(c);
  assert.throws(() => A.changes('pair', p, 2, '', c, 1), /empty slots/);
  assert.throws(() => A.changes('pair', p, 3, '', c, 0), /empty slots/);
  const steps = A.changes('pair', p, 3, '', c, 1);
  await assert.rejects(
    A.apply(steps, async () => {
      throw new Error('backup unavailable');
    }),
    /backup unavailable/,
  );
  assert.deepEqual(f.writes, []);
  let backup;
  await A.apply(steps, async (data) => {
    backup = structuredClone(data);
  });
  assert.equal(backup.length, 2);
  assert.equal(backup[0].slots[3].used, false);
  assert.deepEqual(f.receiver[3].slice(0, 8), f.usb[1].slice(0, 8));
  assert.deepEqual(f.receiver[2], f.bond(7, 'Den'));
  assert.deepEqual(f.usb[0], f.bond(5, 'Valve'));
  await assert.rejects(
    A.apply(steps, async () => {}),
    /changed/,
  );
  p.slots = await A.read(p);
  c.slots = await A.read(c);
  const journal=[];
  await A.apply(A.changes('swap', c, 1), async () => {}, async (op) => journal.push(op.action));
  assert.deepEqual(journal,['save','clear']);
  assert.deepEqual(f.usb[1], f.bond(5, 'Valve'));
  const plan = P.plan('PUCK', 'WIRED', p.slots, await A.read(c));
  assert.equal(plan.controllerSlot, 0);
  assert.equal(plan.puckSlot, 3);
});

test('live controller can be renamed and moved over the radio, receiver clear is one-sided', async () => {
  const f = mock();
  const p = await A.adopt(f.puck, {}, true, inspector(f));
  const c = { serial: 'AIRPAD', via: 'PUCK', devs: [f.puck[2]], puck: false };
  c.slots = await A.read(c);
  p.slots = await A.read(p);
  assert.throws(() => A.changes('rename', c, 0, 'too long or invalid ✨'), /ASCII/);
  assert.throws(() => A.changes('pair', p, 0, '', c, 1), /Already paired/);
  await A.apply(A.changes('rename', c, 0, 'Living room'), async () => {});
  c.slots = await A.read(c);
  const prepared = P.plan('PUCK', 'AIRPAD', p.slots, c.slots);
  assert.deepEqual(prepared.controllerRecord, f.bond(7, 'Living room'));
  assert.deepEqual(prepared.puckRecord, f.bond(7, 'Den'));
  await A.apply(A.changes('swap', c, 0), async () => {});
  assert.deepEqual(f.wireless, [f.empty(), f.bond(7, 'Living room')]);
  await A.apply(A.changes('forget', p, 2), async () => {});
  assert.deepEqual(f.receiver[2], f.empty());
  assert.deepEqual(f.wireless[1], f.bond(7, 'Living room'));
  await assert.rejects(A.read(c), /link changed/);
});

test('a lost write cannot advance to the second slot', async () => {
  const f = mock();
  const c = await A.adopt([f.pad], {}, false);
  c.slots = await A.read(c);
  f.pad.fail = true;
  await assert.rejects(
    A.apply(A.changes('swap', c, 0), async () => {}),
    /incomplete/,
  );
  assert.equal(f.writes.filter(([, op]) => op === 0xee).length, 1);
  assert.deepEqual(f.usb, [f.bond(5, 'Valve'), f.empty()]);
});

test('RF query tolerates a pending GET without sending the SET again', async () => {
  let sets = 0,
    gets = 0;
  const hid = {
    productId: 0x1305,
    async sendFeatureReport() {
      sets++;
    },
    async receiveFeatureReport() {
      if (++gets === 1) throw Object.assign(new Error('pending'), { name: 'NetworkError' });
      return new DataView(new Uint8Array(gets === 2 ? [1, 0, 0] : [1, 0xed, 1, 3]).buffer);
    },
  };
  assert.deepEqual(Array.from(await P.command(hid, 0xed, [], true)), [3]);
  assert.equal(sets, 1);
});

test('shuffled HID interfaces require a unique physical slot match for destructive edits', async () => {
  const f = mock();
  f.receiver[0] = f.bond(3, 'Other');
  const usb = inspector(f);
  const shuffled = [f.puck[2], f.puck[1], f.puck[0], f.puck[3]];
  const rx = await A.adopt(shuffled, {}, true, usb);
  rx.slots = await A.read(rx);
  assert.deepEqual(rx.slots.map((r) => r.physical), [2, undefined, 0, undefined]);
  const change = A.changes('forget', rx, 0);
  usb.identity = () => ({ serial: 'OTHER' });
  await assert.rejects(A.apply(change, async () => {}), /changed/);
  rx.slots = await A.read(rx);
  assert.throws(() => A.changes('forget', rx, 0), /verify/);
  assert.throws(() => A.changes('rename', rx, 0, 'New'), /verify/);
  assert.deepEqual(f.writes, []);
  rx.transport = inspector(f);
  rx.slots = await A.read(rx);
  const target = rx.slots.find((r) => r.physical === 0);
  await A.apply(A.changes('forget', rx, target.slot), async () => {});
  assert.deepEqual(f.receiver[0], f.empty());
  assert.deepEqual(f.receiver[2], f.bond(7, 'Den'));
  assert.deepEqual(f.writes, [[2, 0xa2, 0]]);
});

test('duplicate or unavailable receiver records cannot be destructively edited', async () => {
  const f = mock();
  f.receiver[0] = f.receiver[2].slice();
  const rx = await A.adopt(f.puck, {}, true, inspector(f));
  rx.slots = await A.read(rx);
  assert.throws(() => A.changes('forget', rx, 0), /verify/);
  f.receiver[0] = f.empty();
  rx.transport.getBonds = async () => {throw new Error('not available');};
  rx.slots = await A.read(rx);
  assert.throws(() => A.changes('forget', rx, 2), /verify/);
  assert.deepEqual(f.writes, []);
});

test('unrecognized receiver records cannot be used as empty slots', async () => {
  const f = mock();
  const rx = await A.adopt(f.puck, {}, true, inspector(f));
  f.receiver[0] = f.bond(0, 'Label');
  await assert.rejects(A.read(rx), /Unrecognized/);
  f.receiver[0] = f.empty();
  const other = mock();
  other.receiver[0] = other.bond(4, 'Office');
  rx.transport = inspector(other);
  await assert.rejects(A.read(rx), /changed/);
  assert.deepEqual(f.writes, []);
});
